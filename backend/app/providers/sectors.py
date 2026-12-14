"""S&P 500 11 GICS sector & 8 major theme ETF valuation + momentum collector."""

from __future__ import annotations

import csv
import json
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import date, timedelta
from pathlib import Path

import pandas as pd
import yfinance as yf

from ..config import SECTORS, SEEDS_DIR, SectorSpec
from .yahoo import _fetch_stockanalysis_ratios


@dataclass(frozen=True)
class SectorSnapshotRow:
    ticker: str
    trade_date: str
    close: float | None
    change_1d_pct: float | None
    ret_1m_pct: float | None
    ret_3m_pct: float | None
    ret_ytd_pct: float | None
    drawdown_52w_pct: float | None
    per_ttm: float | None
    per_forward: float | None
    pbr: float | None
    aum_b: float | None
    source: str
    dividend_yield_pct: float | None = None
    sparkline_json: str | None = None


def load_sector_benchmarks(csv_path: Path | None = None) -> dict[str, dict]:
    path = csv_path or (SEEDS_DIR / "sector_benchmarks.csv")
    if not path.exists():
        return {}
    out: dict[str, dict] = {}
    with path.open("r", encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            tk = (row.get("ticker") or "").strip().upper()
            if not tk:
                continue
            out[tk] = {
                "bench_fwd_10y": float(row["bench_fwd_10y"]) if row.get("bench_fwd_10y") else None,
                "bench_fwd_5y": float(row["bench_fwd_5y"]) if row.get("bench_fwd_5y") else None,
                "bench_pbr_10y": float(row["bench_pbr_10y"]) if row.get("bench_pbr_10y") else None,
                "source": (row.get("source") or "").strip(),
            }
    return out


def _extract_close_series(raw_df: pd.DataFrame, ticker: str, multi: bool) -> pd.Series | None:
    if raw_df is None or raw_df.empty:
        return None
    try:
        if multi:
            if isinstance(raw_df.columns, pd.MultiIndex):
                if ticker in raw_df.columns.get_level_values(0):
                    sub = raw_df[ticker]
                    ser = sub["Close"] if "Close" in sub else None
                elif "Close" in raw_df.columns.get_level_values(0):
                    ser = raw_df["Close"][ticker] if ticker in raw_df["Close"] else None
                else:
                    ser = None
            else:
                ser = raw_df["Close"] if "Close" in raw_df else None
        else:
            ser = raw_df["Close"] if "Close" in raw_df else None
        if ser is None:
            return None
        ser = pd.to_numeric(ser, errors="coerce").dropna()
        return ser if not ser.empty else None
    except Exception:
        return None


def _compute_price_metrics(ser: pd.Series | None) -> dict:
    if ser is None or ser.empty:
        return {
            "trade_date": date.today().isoformat(),
            "close": None,
            "change_1d_pct": None,
            "ret_1m_pct": None,
            "ret_3m_pct": None,
            "ret_ytd_pct": None,
            "drawdown_52w_pct": None,
        }
    last_dt = ser.index[-1].date() if hasattr(ser.index[-1], "date") else date.fromisoformat(str(ser.index[-1])[:10])
    last_px = float(ser.iloc[-1])

    def _ret_back(n_bars: int) -> float | None:
        if len(ser) <= n_bars:
            return None
        prev = float(ser.iloc[-(n_bars + 1)])
        return round(((last_px - prev) / prev) * 100.0, 2) if prev > 0 else None

    # YTD return from last trading day of previous calendar year (or first trading day of current year)
    ytd_ret = None
    cur_year = last_dt.year
    prev_yr = ser[ser.index.year < cur_year]
    if not prev_yr.empty and float(prev_yr.iloc[-1]) > 0:
        base_ytd = float(prev_yr.iloc[-1])
        ytd_ret = round(((last_px - base_ytd) / base_ytd) * 100.0, 2)
    else:
        cur_yr = ser[ser.index.year == cur_year]
        if len(cur_yr) >= 2 and float(cur_yr.iloc[0]) > 0:
            base_ytd = float(cur_yr.iloc[0])
            ytd_ret = round(((last_px - base_ytd) / base_ytd) * 100.0, 2)

    tail_52w = ser.iloc[-252:]
    high_52w = float(tail_52w.max()) if not tail_52w.empty else None
    dd_52w = round(((last_px - high_52w) / high_52w) * 100.0, 1) if (high_52w and high_52w > 0) else None

    return {
        "trade_date": last_dt.isoformat(),
        "close": round(last_px, 2),
        "change_1d_pct": _ret_back(1),
        "ret_1m_pct": _ret_back(21),
        "ret_3m_pct": _ret_back(63),
        "ret_ytd_pct": ytd_ret,
        "drawdown_52w_pct": dd_52w,
    }


def _build_sparkline_json(ser: pd.Series | None, spy_ser: pd.Series | None) -> str | None:
    """Build compact ~52-point weekly Base=100 1Y comparison series (sector vs SPY)."""
    if ser is None or ser.empty:
        return None
    tail = ser.iloc[-252:]
    if len(tail) < 5:
        return None
    # Sample every ~5 trading days, always including first and last bar
    step = max(1, len(tail) // 52)
    idxs = list(range(0, len(tail), step))
    if idxs[-1] != len(tail) - 1:
        idxs.append(len(tail) - 1)
    sampled = tail.iloc[idxs]
    base_sec = float(sampled.iloc[0])
    if base_sec <= 0:
        return None

    dates: list[str] = []
    sec_norm: list[float] = []
    spy_norm: list[float | None] = []

    spy_aligned = None
    base_spy = None
    if spy_ser is not None and not spy_ser.empty:
        spy_aligned = spy_ser.reindex(sampled.index, method="ffill")
        valid_spy = spy_aligned.dropna()
        if not valid_spy.empty and float(valid_spy.iloc[0]) > 0:
            base_spy = float(valid_spy.iloc[0])

    for dt_idx, val in sampled.items():
        dt_str = dt_idx.date().isoformat() if hasattr(dt_idx, "date") else str(dt_idx)[:10]
        dates.append(dt_str)
        sec_norm.append(round((float(val) / base_sec) * 100.0, 2))
        if spy_aligned is not None and base_spy:
            sv = spy_aligned.loc[dt_idx]
            spy_norm.append(round((float(sv) / base_spy) * 100.0, 2) if pd.notna(sv) else None)
        else:
            spy_norm.append(None)

    return json.dumps({"dates": dates, "sector": sec_norm, "spy": spy_norm}, separators=(",", ":"))


def fetch_all_sector_snapshots(specs: tuple[SectorSpec, ...] = SECTORS) -> tuple[list[SectorSnapshotRow], list[str]]:
    """Fetch price momentum (1 batched yf.download) + parallel StockAnalysis/yfinance valuation ratios."""
    tickers = [s.ticker for s in specs]
    all_price_tickers = list(dict.fromkeys(tickers + ["SPY"]))
    errors: list[str] = []

    start_dt = (date.today() - timedelta(days=400)).isoformat()
    raw_df = pd.DataFrame()
    try:
        raw_df = yf.download(
            tickers=all_price_tickers,
            start=start_dt,
            interval="1d",
            group_by="ticker",
            auto_adjust=True,
            progress=False,
            threads=True,
        )
    except Exception as exc:
        errors.append(f"sector_prices_batch: {exc}")

    series_map: dict[str, pd.Series | None] = {}
    price_metrics: dict[str, dict] = {}
    for tk in all_price_tickers:
        ser = _extract_close_series(raw_df, tk, multi=len(all_price_tickers) > 1)
        series_map[tk] = ser
        price_metrics[tk] = _compute_price_metrics(ser)
    spy_series = series_map.get("SPY")

    def _fetch_val(tk: str) -> tuple[str, float | None, float | None, float | None, float | None, float | None, str]:
        sa_ttm, sa_fwd = _fetch_stockanalysis_ratios(tk)
        yf_ttm = None
        pbr = None
        aum_b = None
        div_yield = None
        try:
            t_obj = yf.Ticker(tk)
            eh = getattr(t_obj.funds_data, "equity_holdings", None)
            if eh is not None and not eh.empty:
                col = eh.iloc[:, 0]
                pe_inv = col.get("Price/Earnings")
                pb_inv = col.get("Price/Book")
                if pe_inv is not None and float(pe_inv) > 0:
                    yf_ttm = round(1.0 / float(pe_inv), 2)
                if pb_inv is not None and float(pb_inv) > 0:
                    pbr = round(1.0 / float(pb_inv), 2)
            info = t_obj.info or {}
            ta = info.get("totalAssets")
            if ta and float(ta) > 0:
                aum_b = round(float(ta) / 1e9, 2)
            dy = info.get("dividendYield")
            yv = info.get("yield")
            if dy is not None and 0.0 <= float(dy) <= 25.0:
                div_yield = round(float(dy), 2)
            elif yv is not None and 0.0 <= float(yv) <= 0.25:
                div_yield = round(float(yv) * 100.0, 2)
        except Exception:
            pass
        ttm = sa_ttm if sa_ttm is not None else yf_ttm
        src = "stockanalysis+yfinance" if sa_fwd is not None else "yfinance"
        return (tk, ttm, sa_fwd, pbr, aum_b, div_yield, src)

    val_map: dict[str, tuple] = {}
    with ThreadPoolExecutor(max_workers=6) as pool:
        for res in pool.map(_fetch_val, tickers):
            val_map[res[0]] = res

    rows: list[SectorSnapshotRow] = []
    for spec in specs:
        pm = price_metrics.get(spec.ticker, _compute_price_metrics(None))
        _, ttm, fwd, pbr, aum_b, div_yield, src = val_map.get(
            spec.ticker, (spec.ticker, None, None, None, None, None, "none")
        )
        if pm["close"] is None and ttm is None and fwd is None:
            errors.append(f"sector:{spec.ticker}: no data")
            continue
        rows.append(
            SectorSnapshotRow(
                ticker=spec.ticker,
                trade_date=pm["trade_date"],
                close=pm["close"],
                change_1d_pct=pm["change_1d_pct"],
                ret_1m_pct=pm["ret_1m_pct"],
                ret_3m_pct=pm["ret_3m_pct"],
                ret_ytd_pct=pm["ret_ytd_pct"],
                drawdown_52w_pct=pm["drawdown_52w_pct"],
                per_ttm=ttm,
                per_forward=fwd,
                pbr=pbr,
                aum_b=aum_b,
                dividend_yield_pct=div_yield,
                sparkline_json=_build_sparkline_json(series_map.get(spec.ticker), spy_series),
                source=src,
            )
        )

    # Also persist SPY momentum reference under ticker 'SPY' if present so RS vs SPY is exact
    spy_pm = price_metrics.get("SPY")
    if spy_pm and spy_pm["close"] is not None:
        rows.append(
            SectorSnapshotRow(
                ticker="SPY",
                trade_date=spy_pm["trade_date"],
                close=spy_pm["close"],
                change_1d_pct=spy_pm["change_1d_pct"],
                ret_1m_pct=spy_pm["ret_1m_pct"],
                ret_3m_pct=spy_pm["ret_3m_pct"],
                ret_ytd_pct=spy_pm["ret_ytd_pct"],
                drawdown_52w_pct=spy_pm["drawdown_52w_pct"],
                per_ttm=None,
                per_forward=None,
                pbr=None,
                aum_b=None,
                source="yfinance_spy_ref",
            )
        )

    return rows, errors
