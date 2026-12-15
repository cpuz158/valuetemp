"""Admin token magic-link auth, pipeline health diagnostics, schedule manager, and log API."""

from __future__ import annotations

import json
import os
import time
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from threading import Lock, Thread

from fastapi import APIRouter, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse
from pydantic import BaseModel, Field

from ..config import DB_PATH, FRONTEND_DIST_DIR, GCP_PROJECT, GCP_REGION, GCS_BUCKET, INSTRUMENTS, MACRO_INDICATORS, PUBLIC_BASE_URL
from ..db import get_connection, init_db, utc_now_iso, write_transaction
from ..services.cloud_ops import (
    SESSION_COOKIE_NAME,
    SESSION_TTL_SECONDS,
    build_cron_expr,
    compute_next_run_kst,
    create_session_cookie,
    get_or_create_admin_token,
    is_cloud_run_env,
    is_token_env_pinned,
    mask_token,
    parse_days_csv,
    rotate_admin_token,
    sync_schedule_to_cloud_scheduler,
    verify_admin_token,
    verify_session_cookie,
)
from ..services.health_check import run_pipeline_health_check
from ..services.sync import (
    SyncLockedError,
    is_sync_locked,
    release_async_sync_reservation,
    reserve_async_sync_run,
    run_sync,
)

router = APIRouter(tags=["admin"])

_FAILED_LOGINS_LOCK = Lock()
_FAILED_LOGINS: dict[str, list[float]] = defaultdict(list)
_RATE_WINDOW_SEC = 60.0
_RATE_MAX_FAILS = 6
_MAX_TRACKED_IPS = 1024


def _client_ip(request: Request) -> str:
    # Behind Cloud Run GCLB, the real client IP is appended on the right; locally trust direct socket peer.
    if is_cloud_run_env():
        fwd = request.headers.get("x-forwarded-for", "")
        parts = [p.strip() for p in fwd.split(",") if p.strip()]
        if parts:
            return parts[-1]
    return request.client.host if request.client else "unknown"


def _prune_failed_logins_locked(now: float) -> None:
    stale = [k for k, ts_list in _FAILED_LOGINS.items() if not any(now - t < _RATE_WINDOW_SEC for t in ts_list)]
    for k in stale:
        _FAILED_LOGINS.pop(k, None)
    if len(_FAILED_LOGINS) > _MAX_TRACKED_IPS:
        for k in list(_FAILED_LOGINS.keys())[: len(_FAILED_LOGINS) - _MAX_TRACKED_IPS]:
            _FAILED_LOGINS.pop(k, None)


def _check_rate_limit(ip: str) -> None:
    now = time.time()
    with _FAILED_LOGINS_LOCK:
        recent = [t for t in _FAILED_LOGINS.get(ip, []) if now - t < _RATE_WINDOW_SEC]
        if recent:
            _FAILED_LOGINS[ip] = recent
        else:
            _FAILED_LOGINS.pop(ip, None)
        if len(recent) >= _RATE_MAX_FAILS:
            raise HTTPException(status_code=429, detail="인증 실패 횟수 초과. 1분 후 다시 시도하세요.")


def _record_failed_login(ip: str) -> None:
    now = time.time()
    with _FAILED_LOGINS_LOCK:
        _prune_failed_logins_locked(now)
        _FAILED_LOGINS[ip].append(now)


def verify_header_token_with_rate_limit(request: Request) -> str | None:
    """Validate X-Admin-Token or Authorization: Bearer headers with per-IP brute-force rate limiting."""
    x_tok = request.headers.get("x-admin-token", "").strip()
    auth = request.headers.get("authorization", "")
    bearer_tok = auth[7:].strip() if auth.lower().startswith("bearer ") else ""
    if not x_tok and not bearer_tok:
        return None
    ip = _client_ip(request)
    _check_rate_limit(ip)
    if x_tok and verify_admin_token(x_tok):
        return "x_admin_token"
    if bearer_tok and verify_admin_token(bearer_tok):
        return "bearer"
    _record_failed_login(ip)
    return None


def _is_https_request(request: Request) -> bool:
    proto = request.headers.get("x-forwarded-proto", "")
    return proto == "https" or request.url.scheme == "https"


def _require_admin(request: Request, allow_bearer: bool = True) -> dict:
    """Validate Admin session cookie OR (optionally) Authorization: Bearer / X-Admin-Token."""
    cookie_val = request.cookies.get(SESSION_COOKIE_NAME)
    exp = verify_session_cookie(cookie_val)
    if exp is not None:
        return {"auth_type": "cookie", "expires_at": exp}
    if allow_bearer:
        auth_kind = verify_header_token_with_rate_limit(request)
        if auth_kind:
            return {"auth_type": auth_kind, "expires_at": None}
    raise HTTPException(status_code=401, detail="관리자 인증이 필요합니다. 관리자 토큰 링크로 접속하세요.")


def _base_url_for_request(request: Request) -> str:
    if PUBLIC_BASE_URL:
        return PUBLIC_BASE_URL
    host = (request.url.hostname or "").lower()
    if host in ("127.0.0.1", "localhost", "::1"):
        return str(request.base_url).rstrip("/")
    return "http://127.0.0.1:8000"


def _set_session_cookie(response: Response, request: Request) -> int:
    cookie_val, exp = create_session_cookie(SESSION_TTL_SECONDS)
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=cookie_val,
        max_age=SESSION_TTL_SECONDS,
        httponly=True,
        samesite="lax",
        secure=_is_https_request(request),
        path="/",
    )
    return exp


class ScheduleUpdatePayload(BaseModel):
    enabled: bool
    days: list[int] = Field(default_factory=list)
    run_time_kst: str = Field(pattern=r"^\d{2}:\d{2}$")


class ScheduleModePayload(BaseModel):
    mode: str = Field(pattern="^(once|twice)$")


@router.get("/admin/enter")
def admin_enter(request: Request, token: str = Query(default="")):
    ip = _client_ip(request)
    _check_rate_limit(ip)
    if not verify_admin_token(token):
        _record_failed_login(ip)
        return HTMLResponse(
            """
            <!doctype html><html lang="ko"><head><meta charset="utf-8"><title>ValueTemp 관리자 인증 실패</title>
            <style>body{font-family:system-ui,sans-serif;background:#F2EFE7;color:#1B211E;display:grid;place-items:center;min-height:100vh;margin:0}
            .box{background:#FAF8F3;border:1px solid #D9D3C4;border-radius:10px;padding:24px 28px;max-width:420px;line-height:1.6}
            a{color:#2D5A45;font-weight:600}</style></head>
            <body><div class="box"><h2 style="margin-top:0">유효하지 않은 관리자 링크</h2>
            <p>토큰이 만료되었거나 잘못되었습니다. Antigravity 또는 <code>make admin-link</code>로 최신 링크를 발급받아 접속해 주세요.</p>
            <p><a href="/">← 대시보드로 돌아가기</a></p></div></body></html>
            """,
            status_code=401,
        )
    resp = RedirectResponse(url="/admin", status_code=303)
    _set_session_cookie(resp, request)
    return resp


@router.get("/admin")
def serve_admin_console(request: Request):
    exp = verify_session_cookie(request.cookies.get(SESSION_COOKIE_NAME))
    if exp is None:
        return HTMLResponse(
            """
            <!doctype html><html lang="ko"><head><meta charset="utf-8"><title>ValueTemp 관리자 접근 제한</title>
            <style>body{font-family:system-ui,sans-serif;background:#F2EFE7;color:#1B211E;display:grid;place-items:center;min-height:100vh;margin:0}
            .box{background:#FAF8F3;border:1px solid #D9D3C4;border-radius:10px;padding:24px 28px;max-width:440px;line-height:1.6}
            a{color:#2D5A45;font-weight:600}</style></head>
            <body><div class="box"><h2 style="margin-top:0">관리자 전용 페이지</h2>
            <p>이 페이지는 일반 URL로 열 수 없습니다. Antigravity에서 발급된 관리자 토큰 링크(<code>/admin/enter?token=...</code>)를 클릭해 진입해 주세요.</p>
            <p><a href="/">← 대시보드로 돌아가기</a></p></div></body></html>
            """,
            status_code=401,
        )
    admin_html = FRONTEND_DIST_DIR / "admin.html"
    if not admin_html.exists():
        raise HTTPException(status_code=404, detail="Admin UI bundle not found")
    return FileResponse(admin_html, headers={"Cache-Control": "no-cache"})


@router.get("/api/admin/me")
def admin_me(request: Request) -> dict:
    auth = _require_admin(request, allow_bearer=False)
    tok = get_or_create_admin_token()
    base = _base_url_for_request(request)
    rem_sec = max(0, (auth["expires_at"] or 0) - int(time.time()))
    return {
        "authenticated": True,
        "expires_at": auth["expires_at"],
        "remaining_minutes": rem_sec // 60,
        "masked_magic_url": f"{base}/admin/enter?token={mask_token(tok)}",
        "magic_url": f"{base}/admin/enter?token={tok}",
        "token_env_pinned": is_token_env_pinned(),
        "environment": "cloudrun" if is_cloud_run_env() else "local",
        "gcs_bucket": os.environ.get("VALUETEMP_GCS_BUCKET", GCS_BUCKET).strip() or None,
        "gcp_project": os.environ.get("VALUETEMP_GCP_PROJECT", GCP_PROJECT).strip() or None,
        "gcp_region": os.environ.get("VALUETEMP_GCP_REGION", GCP_REGION).strip() or "asia-northeast3",
    }


@router.post("/api/admin/logout")
def admin_logout() -> dict:
    resp = Response(content=json.dumps({"ok": True}), media_type="application/json")
    resp.delete_cookie(SESSION_COOKIE_NAME, path="/")
    return resp


@router.post("/api/admin/rotate-token")
def admin_rotate_token(request: Request):
    _require_admin(request, allow_bearer=False)
    try:
        new_tok = rotate_admin_token()
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    base = _base_url_for_request(request)
    payload = {
        "rotated": True,
        "masked_magic_url": f"{base}/admin/enter?token={mask_token(new_tok)}",
        "magic_url": f"{base}/admin/enter?token={new_tok}",
    }
    resp = Response(content=json.dumps(payload, ensure_ascii=False), media_type="application/json")
    _set_session_cookie(resp, request)
    return resp


def _load_schedules(conn) -> tuple[str, list[dict]]:
    mode_row = conn.execute("SELECT value FROM app_settings WHERE key = 'schedule_mode'").fetchone()
    mode = mode_row["value"] if mode_row and mode_row["value"] in ("once", "twice") else "once"
    rows = conn.execute(
        "SELECT * FROM pipeline_schedules ORDER BY mode_group ASC, job_key ASC"
    ).fetchall()
    out = []
    for r in rows:
        days = parse_days_csv(r["days_csv"])
        enabled = bool(r["enabled"])
        out.append(
            {
                "job_key": r["job_key"],
                "mode_group": r["mode_group"],
                "name": r["name"],
                "scope_desc": r["scope_desc"],
                "market": r["market"],
                "enabled": enabled,
                "days": days,
                "run_time_kst": r["run_time_kst"],
                "cron_expr": r["cron_expr"],
                "gcp_job_name": r["gcp_job_name"],
                "last_gcp_sync_at": r["last_gcp_sync_at"],
                "next_run_kst": compute_next_run_kst(days, r["run_time_kst"], enabled=enabled),
                "updated_at": r["updated_at"],
            }
        )
    return mode, out


@router.get("/api/admin/status")
def admin_status(request: Request) -> dict:
    _require_admin(request)
    path = DB_PATH
    conn = get_connection(path)
    try:
        mode, schedules = _load_schedules(conn)
        db_size_bytes = path.stat().st_size if path.exists() else 0
        wal_path = PathLike(path)
        wal_bytes = wal_path.stat().st_size if wal_path.exists() else 0

        recent_runs = conn.execute(
            "SELECT id, status, started_at, finished_at, rows_upserted FROM sync_runs ORDER BY id DESC LIMIT 20"
        ).fetchall()
        total_recent = len(recent_runs)
        ok_cnt = sum(1 for r in recent_runs if r["status"] == "success")
        partial_cnt = sum(1 for r in recent_runs if r["status"] == "partial_success")
        fail_cnt = sum(1 for r in recent_runs if r["status"] == "failed")
        durs = []
        for r in recent_runs:
            if r["started_at"] and r["finished_at"]:
                try:
                    t0 = datetime.fromisoformat(r["started_at"])
                    t1 = datetime.fromisoformat(r["finished_at"])
                    dt = (t1 - t0).total_seconds()
                    if 0 <= dt < 3600:
                        durs.append(dt)
                except ValueError:
                    pass
        avg_dur = round(sum(durs) / len(durs), 1) if durs else None

        gcs_row = conn.execute("SELECT value FROM app_settings WHERE key = 'last_gcs_backup_at'").fetchone()
        last_success_row = conn.execute(
            "SELECT finished_at FROM sync_runs WHERE status IN ('success','partial_success') ORDER BY id DESC LIMIT 1"
        ).fetchone()
        hours_since = None
        if last_success_row and last_success_row["finished_at"]:
            try:
                t_last = datetime.fromisoformat(last_success_row["finished_at"])
                hours_since = round((datetime.now(timezone.utc) - t_last).total_seconds() / 3600.0, 1)
            except ValueError:
                pass

        return {
            "lock_busy": is_sync_locked(),
            "db_size_mb": round((db_size_bytes + wal_bytes) / (1024 * 1024), 2),
            "schedule_mode": mode,
            "schedules": schedules,
            "environment": "cloudrun" if is_cloud_run_env() else "local",
            "gcs_bucket": os.environ.get("VALUETEMP_GCS_BUCKET", GCS_BUCKET).strip() or None,
            "last_gcs_backup_at": gcs_row["value"] if gcs_row else None,
            "gcp_project": os.environ.get("VALUETEMP_GCP_PROJECT", GCP_PROJECT).strip() or None,
            "gcp_region": os.environ.get("VALUETEMP_GCP_REGION", GCP_REGION).strip() or "asia-northeast3",
            "metrics": {
                "recent_count": total_recent,
                "success_count": ok_cnt,
                "partial_count": partial_cnt,
                "failed_count": fail_cnt,
                "success_rate_pct": round((ok_cnt / total_recent) * 100.0, 1) if total_recent else 100.0,
                "avg_duration_sec": avg_dur,
                "hours_since_last_success": hours_since,
            },
        }
    finally:
        conn.close()


def PathLike(db_path):
    return db_path.parent / f"{db_path.name}-wal"


@router.get("/api/admin/health-check")
def admin_health_check(request: Request) -> dict:
    """Run live pipeline health diagnostics across SQLite integrity, data freshness, lock, and Cloud Run readiness."""
    _require_admin(request)
    return run_pipeline_health_check(is_locked=is_sync_locked())


@router.put("/api/admin/schedules/mode")
def update_schedule_mode(request: Request, payload: ScheduleModePayload) -> dict:
    _require_admin(request)
    path = init_db()
    conn = get_connection(path)
    try:
        now = utc_now_iso()
        with write_transaction(conn):
            conn.execute(
                "INSERT INTO app_settings (key, value, updated_at) VALUES ('schedule_mode', ?, ?) "
                "ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
                (payload.mode, now),
            )
        mode, schedules = _load_schedules(conn)
        return {"schedule_mode": mode, "schedules": schedules}
    finally:
        conn.close()


@router.put("/api/admin/schedules/{job_key}")
def update_schedule(request: Request, job_key: str, payload: ScheduleUpdatePayload) -> dict:
    _require_admin(request)
    invalid_days = [d for d in payload.days if not (0 <= d <= 6)]
    if invalid_days:
        raise HTTPException(status_code=422, detail=f"요일 값은 0(일)~6(토) 사이여야 합니다: {invalid_days}")
    clean_days = sorted(set(payload.days))
    if payload.enabled and not clean_days:
        raise HTTPException(status_code=422, detail="활성화된 스케줄은 최소 1개 이상의 요일을 선택해야 합니다.")
    try:
        cron_expr = build_cron_expr(clean_days, payload.run_time_kst) if clean_days else build_cron_expr([1, 2, 3, 4, 5], payload.run_time_kst)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    path = init_db()
    conn = get_connection(path)
    try:
        row = conn.execute("SELECT * FROM pipeline_schedules WHERE job_key = ?", (job_key,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail=f"Unknown schedule job_key: {job_key}")

        gcp_sync = sync_schedule_to_cloud_scheduler(row["gcp_job_name"], cron_expr, payload.enabled)
        now = utc_now_iso()
        days_csv = ",".join(str(d) for d in clean_days)
        last_gcp_at = now if gcp_sync.get("synced") else row["last_gcp_sync_at"]
        with write_transaction(conn):
            conn.execute(
                """
                UPDATE pipeline_schedules
                SET enabled = ?, days_csv = ?, run_time_kst = ?, cron_expr = ?,
                    last_gcp_sync_at = ?, updated_at = ?
                WHERE job_key = ?
                """,
                (1 if payload.enabled else 0, days_csv, payload.run_time_kst, cron_expr, last_gcp_at, now, job_key),
            )
        _, schedules = _load_schedules(conn)
        updated = next(s for s in schedules if s["job_key"] == job_key)
        return {"schedule": updated, "gcp_sync": gcp_sync}
    finally:
        conn.close()


@router.post("/api/admin/run")
def admin_trigger_run(
    request: Request,
    market: str = Query(default="all", pattern="^(all|us|kr|macro)$"),
    mode: str = Query(default="async", pattern="^(async|blocking)$"),
    trigger: str = Query(default="manual", pattern="^(manual|cloud_scheduler)$"),
):
    """Trigger a pipeline sync via Admin UI (async) or Cloud Scheduler webhook (blocking)."""
    _require_admin(request, allow_bearer=True)
    if mode == "blocking":
        if is_sync_locked():
            raise HTTPException(status_code=409, detail="다른 배치가 이미 실행 중입니다 (sync_writer.lock).")
        try:
            res = run_sync(job_name="sync", market=market, trigger_source=trigger, include_seeds=False)
            return res
        except SyncLockedError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

    try:
        run_id = reserve_async_sync_run(market=market, trigger_source=trigger)
    except SyncLockedError as exc:
        raise HTTPException(status_code=409, detail="다른 배치가 이미 실행 중입니다 (sync_writer.lock).") from exc

    def _worker() -> None:
        try:
            run_sync(
                job_name="sync",
                market=market,
                trigger_source=trigger,
                include_seeds=False,
                existing_run_id=run_id,
            )
        except SyncLockedError:
            conn = get_connection()
            try:
                with write_transaction(conn):
                    conn.execute(
                        "UPDATE sync_runs SET status='failed', finished_at=?, error_message=? WHERE id=?",
                        (utc_now_iso(), "Another sync is already running", run_id),
                    )
            finally:
                conn.close()
        except Exception as exc:
            conn = get_connection()
            try:
                with write_transaction(conn):
                    conn.execute(
                        "UPDATE sync_runs SET status='failed', finished_at=?, error_message=COALESCE(error_message, ?) WHERE id=? AND status='running'",
                        (utc_now_iso(), str(exc), run_id),
                    )
            finally:
                conn.close()
        finally:
            release_async_sync_reservation()

    Thread(target=_worker, daemon=True).start()
    return Response(
        content=json.dumps({"run_id": run_id, "market": market, "status": "running"}),
        media_type="application/json",
        status_code=202,
    )


def _derive_logs_from_detail(run: dict, detail: dict) -> list[dict]:
    """Synthesize readable step logs for historical sync_runs created before sync_run_logs existed."""
    ts = (run.get("started_at") or "")[11:19] or "00:00:00"
    out = [{"ts": ts, "level": "INFO", "source": "lock", "message": f"sync_writer.lock 획득 (scope={run['market']}, trigger={run['trigger_source']})"}]
    if "price:SPX" in detail:
        out.append({"ts": ts, "level": "OK", "source": "yfinance", "message": f"US 가격 적재 (SPX +{detail.get('price:SPX')}, NDX +{detail.get('price:NDX')}, SOX +{detail.get('price:SOX')}, SCHD +{detail.get('price:SCHD')})"})
    if "valuation:NDX" in detail and isinstance(detail["valuation:NDX"], dict):
        vn = detail["valuation:NDX"]
        out.append({"ts": ts, "level": "OK", "source": "us_valuation", "message": f"US ETF 밸류에이션 (NDX TTM {vn.get('per')}x / 선행 {vn.get('per_forward', '—')}x)"})
    if "sentiment:CNN_FG" in detail:
        out.append({"ts": ts, "level": "OK", "source": "cnn_fg", "message": f"CNN Fear & Greed +{detail['sentiment:CNN_FG']}행 적재"})
    if "price:KOSPI" in detail:
        fwd = detail.get("forward_per:KOSPI")
        extra = f" · 선행 PER 시총상위 {fwd.get('top_cap')}x / 삼전·하닉 {fwd.get('semi')}x" if isinstance(fwd, dict) else ""
        out.append({"ts": ts, "level": "OK", "source": "kr_market", "message": f"KOSPI +{detail.get('price:KOSPI')}행 · KOSDAQ +{detail.get('price:KOSDAQ')}행{extra}"})
    if "sentiment:VKOSPI" in detail:
        out.append({"ts": ts, "level": "OK", "source": "vkospi", "message": f"VKOSPI +{detail['sentiment:VKOSPI']}행 적재"})
    if "macro:WTI" in detail:
        out.append({"ts": ts, "level": "OK", "source": "fred_macro", "message": f"매크로 적재 (WTI +{detail.get('macro:WTI')}, US10Y +{detail.get('macro:US10Y')}, HY_OAS +{detail.get('macro:HY_OAS')}, USDKRW +{detail.get('macro:USDKRW')})"})
    if run.get("error_message"):
        out.append({"ts": ts, "level": "WARN", "source": "error", "message": str(run["error_message"])})
    out.append({"ts": ts, "level": "OK" if run["status"] == "success" else "WARN", "source": "sqlite_wal", "message": f"총 +{run.get('rows_upserted') or 0}행 적재 완료 (연말 승격 {detail.get('finalized_years_promoted', 0)}건)"})
    return out


def _derive_source_badges(run: dict, detail: dict) -> list[dict]:
    err_str = str(run.get("error_message") or "").lower()
    badges = []
    if "price:SPX" in detail:
        badges.append({"name": "yfinance US", "status": "ok"})
    if isinstance(detail.get("valuation:NDX"), dict) and detail["valuation:NDX"].get("per_forward"):
        badges.append({"name": "StockAnalysis 선행", "status": "ok"})
    if "sentiment:CNN_FG" in detail:
        badges.append({"name": "CNN F&G", "status": "warn" if "cnn_fg" in err_str else "ok"})
    if "price:KOSPI" in detail:
        badges.append({"name": "KRX/Naver KR", "status": "ok"})
    if "forward_per:KOSPI" in detail:
        badges.append({"name": "Naver 선행 PER", "status": "ok"})
    if "sentiment:VKOSPI" in detail:
        badges.append({"name": "VKOSPI", "status": "warn" if "vkospi" in err_str else "ok"})
    if "macro:WTI" in detail:
        badges.append({"name": "FRED 매크로", "status": "warn" if "macro:" in err_str else "ok"})
    if not badges:
        badges.append({"name": run["status"], "status": "warn" if run["status"] != "success" else "ok"})
    else:
        badges.append({"name": "SQLite WAL", "status": "ok"})
    return badges


@router.get("/api/admin/runs")
def admin_list_runs(
    request: Request,
    limit: int = Query(default=25, ge=1, le=100),
    status: str = Query(default="all", pattern="^(all|success|issues)$"),
) -> dict:
    _require_admin(request)
    conn = get_connection(DB_PATH)
    try:
        where = ""
        if status == "success":
            where = "WHERE status = 'success'"
        elif status == "issues":
            where = "WHERE status != 'success'"
        rows = conn.execute(
            f"SELECT * FROM sync_runs {where} ORDER BY id DESC LIMIT ?",
            (limit,),
        ).fetchall()
        run_ids = [r["id"] for r in rows]
        logs_by_run: dict[int, list[dict]] = defaultdict(list)
        if run_ids:
            placeholders = ",".join("?" for _ in run_ids)
            log_rows = conn.execute(
                f"SELECT run_id, ts, level, source, message FROM sync_run_logs WHERE run_id IN ({placeholders}) ORDER BY id ASC",
                run_ids,
            ).fetchall()
            for lr in log_rows:
                logs_by_run[lr["run_id"]].append(
                    {
                        "ts": lr["ts"],
                        "level": lr["level"],
                        "source": lr["source"],
                        "message": lr["message"],
                    }
                )

        out = []
        for r in rows:
            item = dict(r)
            detail = {}
            if item.get("detail_json"):
                try:
                    detail = json.loads(item["detail_json"])
                except json.JSONDecodeError:
                    detail = {}
            item["detail"] = detail
            dur = None
            if item.get("started_at") and item.get("finished_at"):
                try:
                    dur = round(
                        (datetime.fromisoformat(item["finished_at"]) - datetime.fromisoformat(item["started_at"])).total_seconds(),
                        1,
                    )
                except ValueError:
                    dur = None
            item["duration_sec"] = dur
            item["sources"] = _derive_source_badges(item, detail)
            item["logs"] = logs_by_run.get(item["id"]) or _derive_logs_from_detail(item, detail)
            out.append(item)
        return {"runs": out}
    finally:
        conn.close()
