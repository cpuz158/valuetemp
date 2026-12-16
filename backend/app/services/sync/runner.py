"""Idempotent ETL orchestration with unified fcntl.flock and SQLite WAL safety."""

from __future__ import annotations

import fcntl
import json
import os
import sqlite3
import threading
from contextlib import contextmanager
from datetime import date, timedelta
from pathlib import Path
from typing import Iterator

from ...config import DB_PATH, INSTRUMENTS, LOCKS_DIR, MACRO_INDICATORS, SEEDS_DIR
from ...db import get_connection, init_db, utc_now_iso, write_transaction
from ..cloud_ops import backup_db_to_gcs
from ...providers import MacroRow, ValuationRow
from ...providers.cnn_fg import fetch_cnn_fg
from ...providers.fred import fetch_fred_series
from ...providers.kr_forward import fetch_kr_forward_per
from ...providers.krx import fetch_kr_official_valuations, fetch_kr_prices
from ...providers.macro_fed import (
    enrich_fed_items,
    fetch_econ_calendar,
    fetch_econ_fred_series,
    fetch_fed_rss_items,
)
from ...providers.sectors import fetch_all_sector_snapshots
from ...providers.seeds import load_annual_seed_csv, load_cnn_fg_archive
from ...providers.vkospi import fetch_vkospi
from ...providers.yahoo import fetch_etf_valuation, fetch_yahoo_macro, fetch_yahoo_prices
from .upserts import (
    _backfill_annual_close_prices,
    _upsert_annual_valuations,
    _upsert_daily_valuations,
    _upsert_econ_calendar,
    _upsert_econ_series,
    _upsert_fed_communications,
    _upsert_macro,
    _upsert_prices,
    _upsert_sector_snapshots,
    _upsert_sentiment,
)
from .valuations import (
    _compute_kr_retained_pbr,
    _ensure_kr_live_valuation_fallback,
    finalize_completed_years,
)


_SYNC_DISPATCH_LOCK = threading.Lock()
_ASYNC_SYNC_PENDING = False


class SyncLockedError(RuntimeError):
    """Raised when another sync process holds the lock for the same market scope."""


@contextmanager
def acquire_sync_lock(scope: str) -> Iterator[None]:
    """Acquire a single writer lock so overlapping scopes (e.g. all vs us) never race."""
    LOCKS_DIR.mkdir(parents=True, exist_ok=True)
    lock_path = LOCKS_DIR / "sync_writer.lock"
    fh = lock_path.open("a+", encoding="utf-8")
    try:
        try:
            fcntl.flock(fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise SyncLockedError(f"Another sync is already running (requested scope '{scope}')") from exc
        fh.seek(0)
        fh.truncate()
        fh.write(f"{utc_now_iso()} scope={scope}\n")
        fh.flush()
        yield
    finally:
        try:
            fcntl.flock(fh.fileno(), fcntl.LOCK_UN)
        finally:
            fh.close()


def is_sync_locked() -> bool:
    """Non-blocking probe to check whether sync_writer.lock is currently held or reserved in-process."""
    if _ASYNC_SYNC_PENDING:
        return True
    lock_path = LOCKS_DIR / "sync_writer.lock"
    if not lock_path.exists():
        return False
    fh = lock_path.open("a+", encoding="utf-8")
    try:
        try:
            fcntl.flock(fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            fcntl.flock(fh.fileno(), fcntl.LOCK_UN)
            return False
        except BlockingIOError:
            return True
    finally:
        fh.close()


def reserve_async_sync_run(market: str, trigger_source: str = "ui", db_path: Path | None = None) -> int:
    """Atomically verify no sync is active/pending and create a pending sync_runs row."""
    global _ASYNC_SYNC_PENDING
    with _SYNC_DISPATCH_LOCK:
        if is_sync_locked():
            raise SyncLockedError(f"Another sync is already running (requested scope '{market}')")
        _ASYNC_SYNC_PENDING = True
        try:
            return create_pending_run(market=market, trigger_source=trigger_source, db_path=db_path)
        except Exception:
            _ASYNC_SYNC_PENDING = False
            raise


def release_async_sync_reservation() -> None:
    """Release the in-process async sync dispatch flag once the worker finishes or acquires flock."""
    global _ASYNC_SYNC_PENDING
    with _SYNC_DISPATCH_LOCK:
        _ASYNC_SYNC_PENDING = False


def append_run_log(conn: sqlite3.Connection, run_id: int, level: str, source: str, message: str) -> None:
    with write_transaction(conn):
        conn.execute(
            "INSERT INTO sync_run_logs (run_id, ts, level, source, message) VALUES (?, ?, ?, ?, ?)",
            (run_id, utc_now_iso(), level.upper(), source, message),
        )


def _prune_old_run_logs(conn: sqlite3.Connection, keep_runs: int = 200) -> None:
    with write_transaction(conn):
        conn.execute(
            """
            DELETE FROM sync_run_logs
            WHERE run_id NOT IN (
                SELECT id FROM sync_runs ORDER BY id DESC LIMIT ?
            )
            """,
            (keep_runs,),
        )


def _start_run(conn: sqlite3.Connection, job_name: str, market: str, trigger_source: str) -> int:
    with write_transaction(conn):
        cur = conn.execute(
            """
            INSERT INTO sync_runs (job_name, market, trigger_source, started_at, status)
            VALUES (?, ?, ?, ?, 'running')
            """,
            (job_name, market, trigger_source, utc_now_iso()),
        )
        return int(cur.lastrowid)


def _finish_run(
    conn: sqlite3.Connection,
    run_id: int,
    status: str,
    rows_upserted: int,
    detail: dict,
    error_message: str | None = None,
) -> None:
    with write_transaction(conn):
        conn.execute(
            """
            UPDATE sync_runs
            SET finished_at = ?, status = ?, rows_upserted = ?, detail_json = ?, error_message = ?
            WHERE id = ?
            """,
            (
                utc_now_iso(),
                status,
                rows_upserted,
                json.dumps(detail, ensure_ascii=False),
                error_message,
                run_id,
            ),
        )


def _sync_us(conn: sqlite3.Connection, start_date: date, detail: dict, errors: list[str]) -> int:
    total = 0
    for inst in INSTRUMENTS:
        if inst.market != "US":
            continue
        try:
            p_rows = fetch_yahoo_prices(inst.symbol, inst.price_ticker, start_date)
            n = _upsert_prices(conn, p_rows)
            detail[f"price:{inst.symbol}"] = n
            total += n
            as_of = p_rows[-1].trade_date if p_rows else date.today().isoformat()
        except Exception as exc:
            errors.append(f"price:{inst.symbol}: {exc}")
            as_of = date.today().isoformat()

        try:
            v_row = fetch_etf_valuation(inst.symbol, inst.etf_proxy, as_of)
            if v_row:
                n = _upsert_daily_valuations(conn, [v_row])
                detail[f"valuation:{inst.symbol}"] = {
                    "rows": n,
                    "per": v_row.per_ttm,
                    "pbr": v_row.pbr,
                    "per_forward": v_row.per_forward,
                    "source": v_row.source,
                }
                total += n
            else:
                errors.append(f"valuation:{inst.symbol}: no PER/PBR returned")
        except Exception as exc:
            errors.append(f"valuation:{inst.symbol}: {exc}")

    try:
        fg_rows = fetch_cnn_fg(start_date)
        n = _upsert_sentiment(conn, fg_rows)
        detail["sentiment:CNN_FG"] = n
        total += n
    except Exception as exc:
        errors.append(f"sentiment:CNN_FG: {exc}")

    return total


def _sync_kr(conn: sqlite3.Connection, start_date: date, detail: dict, errors: list[str]) -> int:
    total = 0
    for inst in INSTRUMENTS:
        if inst.market != "KR":
            continue
        try:
            p_rows = fetch_kr_prices(inst.symbol, start_date)
            n = _upsert_prices(conn, p_rows)
            detail[f"price:{inst.symbol}"] = n
            total += n
        except Exception as exc:
            errors.append(f"price:{inst.symbol}: {exc}")

        has_krx_official = False
        try:
            v_rows = fetch_kr_official_valuations(inst.symbol, start_date)
            if v_rows:
                has_krx_official = True
                n = _upsert_daily_valuations(conn, v_rows)
                detail[f"valuation:{inst.symbol}"] = {"rows": n, "source": "krx_official"}
                total += n
            else:
                _backfill_annual_close_prices(conn)
                n = _ensure_kr_live_valuation_fallback(conn, inst.symbol)
                detail[f"valuation:{inst.symbol}"] = {"rows": n, "source": "kr_price_implied_fallback"}
                total += n
        except Exception as exc:
            errors.append(f"valuation:{inst.symbol}: {exc}")

        try:
            fwd = fetch_kr_forward_per(inst.symbol)
            if fwd:
                latest_dt_row = conn.execute(
                    "SELECT trade_date, source FROM daily_valuations WHERE symbol = ? ORDER BY trade_date DESC LIMIT 1",
                    (inst.symbol,),
                ).fetchone()
                existing_is_krx_official = bool(
                    latest_dt_row and latest_dt_row["source"] == "krx_official"
                )
                if not latest_dt_row:
                    latest_dt_row = conn.execute(
                        "SELECT trade_date FROM daily_prices WHERE symbol = ? ORDER BY trade_date DESC LIMIT 1",
                        (inst.symbol,),
                    ).fetchone()
                fwd_date = latest_dt_row["trade_date"] if latest_dt_row else date.today().isoformat()
                use_live_ttm = (
                    (not has_krx_official)
                    and (not existing_is_krx_official)
                    and (fwd.get("live_ttm_per") is not None)
                )
                n_fwd = _upsert_daily_valuations(
                    conn,
                    [
                        ValuationRow(
                            symbol=inst.symbol,
                            trade_date=fwd_date,
                            per_ttm=fwd["live_ttm_per"] if use_live_ttm else None,
                            pbr=None,
                            per_forward=fwd["per_forward"],
                            per_forward_alt=fwd["per_forward_alt"],
                            per_forward_meta=fwd["per_forward_meta"],
                            source=(fwd.get("live_ttm_source") or "naver_consensus") if use_live_ttm else "naver_consensus",
                        )
                    ],
                )
                detail[f"forward_per:{inst.symbol}"] = {
                    "rows": n_fwd,
                    "top_cap": fwd["per_forward"],
                    "semi": fwd["per_forward_alt"],
                    "live_ttm": fwd.get("live_ttm_per") if use_live_ttm else None,
                }
                total += n_fwd
                if use_live_ttm:
                    # Recompute KR retained-earnings PBR using the freshly synced live_ttm_per
                    _ensure_kr_live_valuation_fallback(conn, inst.symbol, live_per_override=fwd.get("live_ttm_per"))
        except Exception as exc:
            errors.append(f"forward_per:{inst.symbol}: {exc}")

    try:
        vk_rows = fetch_vkospi(start_date)
        n = _upsert_sentiment(conn, vk_rows)
        detail["sentiment:VKOSPI"] = n
        total += n
    except Exception as exc:
        errors.append(f"sentiment:VKOSPI: {exc}")

    return total


def _sync_macro(conn: sqlite3.Connection, start_date: date, detail: dict, errors: list[str]) -> int:
    total = 0
    for spec in MACRO_INDICATORS:
        rows: list[MacroRow] = []
        try:
            if spec.primary_source == "yahoo":
                rows = fetch_yahoo_macro(spec.key, spec.ticker, start_date)
                if not rows and spec.fred_series:
                    rows = fetch_fred_series(spec.key, spec.fred_series, start_date)
            else:
                if spec.fred_series:
                    rows = fetch_fred_series(spec.key, spec.fred_series, start_date)
            n = _upsert_macro(conn, rows)
            detail[f"macro:{spec.key}"] = n
            total += n
        except Exception as exc:
            if spec.primary_source == "yahoo" and spec.fred_series:
                try:
                    rows = fetch_fred_series(spec.key, spec.fred_series, start_date)
                    n = _upsert_macro(conn, rows)
                    detail[f"macro:{spec.key}"] = f"{n} (fred fallback)"
                    total += n
                    continue
                except Exception as exc2:
                    errors.append(f"macro:{spec.key}: {exc} / fallback {exc2}")
                    continue
            errors.append(f"macro:{spec.key}: {exc}")
    return total


def _sync_sectors(conn: sqlite3.Connection, detail: dict, errors: list[str]) -> int:
    try:
        rows, errs = fetch_all_sector_snapshots()
        errors.extend(errs)
        n = _upsert_sector_snapshots(conn, rows)
        detail["sectors:etfs"] = n
        return n
    except Exception as exc:
        errors.append(f"sectors:etfs: {exc}")
        return 0


def _sync_macro_fed(conn: sqlite3.Connection, detail: dict, errors: list[str]) -> int:
    total = 0
    # 1. FRED monthly/weekly inflation & employment series (10 series)
    try:
        econ_rows, econ_errs = fetch_econ_fred_series()
        errors.extend(econ_errs)
        n_econ = _upsert_econ_series(conn, econ_rows)
        detail["macro_fed:econ_series"] = n_econ
        total += n_econ
    except Exception as exc:
        errors.append(f"macro_fed:econ_series: {exc}")

    # 2. Federal Reserve speeches & FOMC statements RSS -> enrich ONLY new guids with Gemini 4 Hydrogen
    try:
        rss_items, rss_errs = fetch_fed_rss_items(limit_each=14)
        errors.extend(rss_errs)
        existing = {
            r["guid"]: r["model_used"]
            for r in conn.execute("SELECT guid, model_used FROM fed_communications").fetchall()
        }
        has_gemini_key = bool(os.environ.get("GEMINI_API_KEY", "").strip())
        to_enrich = [
            it
            for it in rss_items
            if it["guid"] not in existing or (has_gemini_key and existing.get(it["guid"]) == "rule-fallback")
        ]
        if to_enrich:
            enriched = enrich_fed_items(to_enrich, all_rss_items=rss_items)
            n_fed = _upsert_fed_communications(conn, enriched)
        else:
            n_fed = 0
        detail["macro_fed:fed_new"] = n_fed
        detail["macro_fed:fed_cached"] = len(rss_items) - len(to_enrich)
        total += n_fed
    except Exception as exc:
        errors.append(f"macro_fed:fed_rss: {exc}")

    # 3. Official release calendar (FOMC, BLS CPI/PPI/NFP, BEA PCE, BOK)
    try:
        cal_rows, cal_errs = fetch_econ_calendar()
        errors.extend(cal_errs)
        n_cal = _upsert_econ_calendar(conn, cal_rows)
        detail["macro_fed:calendar"] = n_cal
        total += n_cal
    except Exception as exc:
        errors.append(f"macro_fed:calendar: {exc}")

    return total


def _load_seeds(conn: sqlite3.Connection, detail: dict) -> int:
    total = 0
    for fname in ("us_annual_valuations.csv", "kr_annual_valuations.csv"):
        rows = load_annual_seed_csv(SEEDS_DIR / fname)
        n = _upsert_annual_valuations(conn, rows)
        detail[f"seed:{fname}"] = n
        total += n
    fg_archive = load_cnn_fg_archive(SEEDS_DIR / "cnn_fg_archive.csv")
    n = _upsert_sentiment(conn, fg_archive)
    detail["seed:cnn_fg_archive.csv"] = n
    total += n
    return total


def run_sync(
    *,
    job_name: str = "sync",
    market: str = "all",
    trigger_source: str = "cli",
    start_date: date | None = None,
    include_seeds: bool = False,
    db_path: Path | None = None,
    existing_run_id: int | None = None,
) -> dict:
    """Execute backfill or incremental sync under unified fcntl.flock."""
    path = init_db(db_path or DB_PATH)
    effective_start = start_date or (
        date(2016, 1, 1) if job_name == "backfill" else date.today() - timedelta(days=14)
    )

    with acquire_sync_lock(market):
        conn = get_connection(path)
        run_id = existing_run_id or _start_run(conn, job_name, market, trigger_source)
        detail: dict = {"start_date": effective_start.isoformat()}
        errors: list[str] = []
        total_rows = 0
        try:
            append_run_log(conn, run_id, "INFO", "lock", f"sync_writer.lock 획득 완료 (scope={market}, trigger={trigger_source})")
            if include_seeds:
                n_seed = _load_seeds(conn, detail)
                total_rows += n_seed
                append_run_log(conn, run_id, "OK", "seeds", f"시드 CSV 적재 완료 (+{n_seed}행)")
            if market in ("all", "us"):
                err_before = len(errors)
                n_us = _sync_us(conn, effective_start, detail, errors)
                total_rows += n_us
                us_errs = errors[err_before:]
                append_run_log(
                    conn,
                    run_id,
                    "WARN" if us_errs else "OK",
                    "us_market",
                    f"US 4개 지수·ETF·선행 PER·CNN F&G 적재 (+{n_us}행)" + (f" · 경고 {len(us_errs)}건: {us_errs[0]}" if us_errs else ""),
                )
            if market in ("all", "kr"):
                err_before = len(errors)
                n_kr = _sync_kr(conn, effective_start, detail, errors)
                total_rows += n_kr
                kr_errs = errors[err_before:]
                append_run_log(
                    conn,
                    run_id,
                    "WARN" if kr_errs else "OK",
                    "kr_market",
                    f"KOSPI·KOSDAQ·네이버 컨센서스·VKOSPI 적재 (+{n_kr}행)" + (f" · 경고 {len(kr_errs)}건: {kr_errs[0]}" if kr_errs else ""),
                )
            if market in ("all", "us", "macro"):
                err_before = len(errors)
                n_mac = _sync_macro(conn, effective_start, detail, errors)
                total_rows += n_mac
                mac_errs = errors[err_before:]
                append_run_log(
                    conn,
                    run_id,
                    "WARN" if mac_errs else "OK",
                    "fred_macro",
                    f"매크로 7종(유가·환율·금리·HY·DXY·장단기·기준금리) 적재 (+{n_mac}행)" + (f" · 경고 {len(mac_errs)}건: {mac_errs[0]}" if mac_errs else ""),
                )
            if market in ("all", "us", "sectors"):
                err_before = len(errors)
                n_sec = _sync_sectors(conn, detail, errors)
                total_rows += n_sec
                sec_errs = errors[err_before:]
                append_run_log(
                    conn,
                    run_id,
                    "WARN" if sec_errs else "OK",
                    "sp500_sectors",
                    f"S&P 500 11개 섹터 · 8개 메이저 테마 ETF 스냅샷 적재 (+{n_sec}행)" + (f" · 경고 {len(sec_errs)}건: {sec_errs[0]}" if sec_errs else ""),
                )
            if market in ("all", "us", "macro", "macro_fed"):
                err_before = len(errors)
                n_mf = _sync_macro_fed(conn, detail, errors)
                total_rows += n_mf
                mf_errs = errors[err_before:]
                fed_new = detail.get("macro_fed:fed_new", 0)
                fed_cached = detail.get("macro_fed:fed_cached", 0)
                append_run_log(
                    conn,
                    run_id,
                    "WARN" if mf_errs else "OK",
                    "macro_fed",
                    f"거시(물가·고용 10종)·연준 브리핑(신규 {fed_new}건·캐시 {fed_cached}건)·발표 달력 적재 (+{n_mf}행)"
                    + (f" · 경고 {len(mf_errs)}건: {mf_errs[0]}" if mf_errs else ""),
                )

            _backfill_annual_close_prices(conn)
            # Refresh KR fallback once close prices are attached during initial backfill
            if include_seeds and market in ("all", "kr"):
                for sym in ("KOSPI", "KOSDAQ"):
                    _ensure_kr_live_valuation_fallback(conn, sym)

            promoted = finalize_completed_years(conn)
            detail["finalized_years_promoted"] = promoted
            append_run_log(conn, run_id, "OK", "finalize", f"연말 확정 승격 점검 완료 (신규 승격 {promoted}건)")

            if not errors:
                status = "success"
            elif total_rows > 0:
                status = "partial_success"
            else:
                status = "failed"

            err_text = "; ".join(errors) if errors else None
            _finish_run(conn, run_id, status, total_rows, detail, err_text)

            # Record pending GCS timestamp before snapshot so a Cloud Run restore includes accurate backup metadata
            prev_gcs_row = conn.execute(
                "SELECT value, updated_at FROM app_settings WHERE key = 'last_gcs_backup_at'"
            ).fetchone()
            gcs_bucket_cfg = os.environ.get("VALUETEMP_GCS_BUCKET", "").strip()
            backup_ts = utc_now_iso()
            if gcs_bucket_cfg:
                with write_transaction(conn):
                    conn.execute(
                        "INSERT INTO app_settings (key, value, updated_at) VALUES ('last_gcs_backup_at', ?, ?) "
                        "ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
                        (backup_ts, backup_ts),
                    )
                append_run_log(conn, run_id, "OK", "gcs_backup", f"GCS 스냅샷 업로드 준비 ({backup_ts})")

            gcs_res = backup_db_to_gcs(path)
            if gcs_res.get("uploaded"):
                mb = gcs_res.get("bytes", 0) / (1024 * 1024)
                if not gcs_bucket_cfg:
                    with write_transaction(conn):
                        conn.execute(
                            "INSERT INTO app_settings (key, value, updated_at) VALUES ('last_gcs_backup_at', ?, ?) "
                            "ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
                            (backup_ts, backup_ts),
                        )
                append_run_log(conn, run_id, "OK", "gcs_backup", f"GCS 스냅샷 업로드 완료 ({mb:.1f} MB → gs://{gcs_res['bucket']}/{gcs_res['object']})")
            else:
                if gcs_bucket_cfg:
                    with write_transaction(conn):
                        if prev_gcs_row:
                            conn.execute(
                                "UPDATE app_settings SET value = ?, updated_at = ? WHERE key = 'last_gcs_backup_at'",
                                (prev_gcs_row["value"], prev_gcs_row["updated_at"]),
                            )
                        else:
                            conn.execute("DELETE FROM app_settings WHERE key = 'last_gcs_backup_at'")
                if gcs_res.get("reason") not in ("gcs_not_configured", "no_gcp_metadata_token"):
                    append_run_log(conn, run_id, "WARN", "gcs_backup", f"GCS 스냅샷 업로드 건너뜀: {gcs_res.get('reason')}")
                else:
                    append_run_log(conn, run_id, "INFO", "sqlite_wal", f"로컬 SQLite WAL 커밋 완료 · 총 +{total_rows}행 반영")

            _prune_old_run_logs(conn, keep_runs=200)
            return {
                "run_id": run_id,
                "job_name": job_name,
                "market": market,
                "status": status,
                "rows_upserted": total_rows,
                "detail": detail,
                "errors": errors,
                "gcs_backup": gcs_res,
            }
        except Exception as exc:
            append_run_log(conn, run_id, "ERR", "pipeline", f"치명적 오류: {exc}")
            _finish_run(conn, run_id, "failed", total_rows, detail, str(exc))
            raise
        finally:
            conn.close()


def create_pending_run(market: str, trigger_source: str = "ui", db_path: Path | None = None) -> int:
    path = init_db(db_path or DB_PATH)
    conn = get_connection(path)
    try:
        return _start_run(conn, "sync", market, trigger_source)
    finally:
        conn.close()

