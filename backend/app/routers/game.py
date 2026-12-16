"""Market Card Game API: deal a blind historical round joining Yahoo monthly prices with SQLite macro/sentiment."""

from __future__ import annotations

import bisect
import calendar
from datetime import date
import random
import sqlite3
import uuid

from fastapi import APIRouter, HTTPException, Query, Response

from ..db import get_connection
from ..providers.game_pool import GAME_STOCK_MAP, GAME_STOCK_POOL, GameStock, fetch_monthly_closes

router = APIRouter(prefix="/api/game", tags=["game"])

SEED_CHOICES_KRW: tuple[int, ...] = (10_000_000, 30_000_000, 50_000_000, 100_000_000, 300_000_000)


def _load_sorted_series(conn: sqlite3.Connection, sql: str, params: tuple) -> tuple[list[str], list[float]]:
    rows = conn.execute(sql, params).fetchall()
    dates = [r[0] for r in rows]
    vals = [float(r[1]) for r in rows]
    return dates, vals


def _lookup_locf(dates: list[str], vals: list[float], target_ym: str, max_age_days: int = 45) -> float | None:
    """Lookup latest observation on or before the end of target_ym (YYYY-MM), rejecting stale gaps."""
    if not dates:
        return None
    yr, mo = int(target_ym[:4]), int(target_ym[5:7])
    last_day = calendar.monthrange(yr, mo)[1]
    target_end = date(yr, mo, last_day)
    target_hi = target_end.isoformat()
    idx = bisect.bisect_right(dates, target_hi) - 1
    if idx < 0:
        return None
    try:
        obs_dt = date.fromisoformat(dates[idx][:10])
    except ValueError:
        return None
    if (target_end - obs_dt).days > max_age_days:
        return None
    return round(vals[idx], 2)


def _build_anonymous_clue(
    mom_pct: float | None,
    dd_52w: float | None,
    sent_key: str,
    sent_val: float | None,
    fed_rate: float | None,
    fed_prev6: float | None,
    wti: float | None,
) -> tuple[str, bool]:
    """Produce a year-free market clue and volatility shock flag."""
    shock = False
    if mom_pct is not None and abs(mom_pct) >= 12.0:
        shock = True
    if sent_key == "CNN_FG" and sent_val is not None and sent_val <= 25:
        shock = True
    if sent_key == "VKOSPI" and sent_val is not None and sent_val >= 30:
        shock = True

    if mom_pct is not None and mom_pct <= -12.0:
        return "이달 주가가 두 자릿수 급락했습니다. 공포 투매인지 분할 매수 기회인지 판단할 시점입니다.", True
    if mom_pct is not None and mom_pct >= 12.0:
        return "한 달 만에 두 자릿수 급등이 나왔습니다. 추격 매수와 일부 수익 실현 사이에서 고민이 커지는 구간입니다.", True
    if sent_key == "CNN_FG" and sent_val is not None and sent_val <= 25:
        return f"시장 심리(공포·탐욕 {sent_val:.0f})가 극단 공포 구간에 들어왔습니다.", True
    if sent_key == "VKOSPI" and sent_val is not None and sent_val >= 30:
        return f"국내 변동성 지수(VKOSPI {sent_val:.1f})가 공포 경계선 위로 치솟았습니다.", True
    if fed_rate is not None and fed_prev6 is not None and (fed_rate - fed_prev6) >= 1.0:
        return "기준금리가 6개월 사이 빠르게 오르는 긴축 구간입니다. 밸류에이션 부담을 점검하세요.", shock
    if fed_rate is not None and fed_prev6 is not None and (fed_rate - fed_prev6) <= -0.75:
        return "기준금리가 뚜렷하게 낮아지는 완화 국면입니다. 유동성 개선 여부를 지켜보세요.", shock
    if wti is not None and wti >= 90:
        return f"국제유가가 배럴당 {wti:.0f}달러를 넘어 물가와 비용 압박이 커졌습니다.", shock
    if dd_52w is not None and dd_52w <= -25:
        return f"최근 1년 고점 대비 {dd_52w:.1f}% 내려온 침체 구간입니다.", shock
    if sent_key == "CNN_FG" and sent_val is not None and sent_val >= 75:
        return f"시장 심리(공포·탐욕 {sent_val:.0f})가 극단 탐욕 구간입니다. 과열 여부를 경계하세요.", shock
    return "큰 거시 충격 없이 실적과 수급 흐름에 따라 움직이는 보통 장세입니다.", shock


@router.get("/pool")
def get_game_pool() -> dict:
    counts = {"ALL": len(GAME_STOCK_POOL), "NDX": 0, "SPX": 0, "KOSPI": 0}
    for s in GAME_STOCK_POOL:
        counts[s.pool] += 1
    return {
        "counts": counts,
        "seed_choices_krw": list(SEED_CHOICES_KRW),
        "stocks": [
            {"ticker": s.ticker, "name_ko": s.name_ko, "pool": s.pool, "sector_ko": s.sector_ko, "currency": s.currency}
            for s in GAME_STOCK_POOL
        ],
    }


@router.get("/deal")
def deal_game_round(
    response: Response,
    pool: str = Query(default="ALL", pattern="^(ALL|NDX|SPX|KOSPI)$"),
    years: int = Query(default=2, ge=1, le=3),
    seed_krw: int | None = Query(default=None, ge=1_000_000, le=1_000_000_000),
    ticker: str | None = Query(default=None, max_length=16),
) -> dict:
    """Deal a blind historical monthly game round backed by real Yahoo prices and SQLite macro/sentiment."""
    response.headers["Cache-Control"] = "no-store"
    total_turns = years * 12
    warmup_months = 12
    min_needed = total_turns + warmup_months + 1

    candidates: list[GameStock]
    if ticker:
        clean_t = ticker.strip().upper()
        st = GAME_STOCK_MAP.get(clean_t)
        if not st:
            raise HTTPException(status_code=404, detail="지원하지 않는 게임 종목입니다.")
        if pool != "ALL" and st.pool != pool:
            raise HTTPException(status_code=400, detail=f"{clean_t} 종목은 {pool} 풀이 아닙니다.")
        candidates = [st]
    else:
        candidates = [s for s in GAME_STOCK_POOL if pool == "ALL" or s.pool == pool]
        random.shuffle(candidates)

    chosen: GameStock | None = None
    series: list[tuple[str, float]] = []
    for cand in candidates[:6]:
        try:
            pts = fetch_monthly_closes(cand.ticker)
        except Exception:
            continue
        if len(pts) >= min_needed:
            chosen = cand
            series = pts
            break

    if not chosen or len(series) < min_needed:
        raise HTTPException(status_code=503, detail="종목 과거 시세를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.")

    # Prefer starting after 2016-06 (sentiment coverage) and leaving >=12M of post-season aftermath
    # when the ticker has enough history to still offer >= 4 distinct start months
    earliest_valid = warmup_months
    latest_valid = len(series) - total_turns
    latest_with_after = latest_valid - 12
    pref_indices = (
        [i for i in range(earliest_valid, latest_with_after + 1) if series[i][0] >= "2016-06-01"]
        if latest_with_after >= earliest_valid + 3
        else []
    )
    if not pref_indices:
        pref_indices = [i for i in range(earliest_valid, latest_valid + 1) if series[i][0] >= "2016-06-01"]
    if pref_indices:
        start_idx = random.choice(pref_indices)
    else:
        start_idx = random.randint(earliest_valid, latest_valid)

    # Load historical macro & sentiment series from local SQLite
    sent_key = "VKOSPI" if chosen.pool == "KOSPI" else "CNN_FG"
    conn = get_connection()
    try:
        sent_dates, sent_vals = _load_sorted_series(
            conn,
            "SELECT trade_date, value FROM sentiment_series WHERE indicator = ? ORDER BY trade_date ASC",
            (sent_key,),
        )
        fed_dates, fed_vals = _load_sorted_series(
            conn,
            "SELECT trade_date, value FROM macro_series WHERE indicator_key = 'FEDFUNDS' ORDER BY trade_date ASC",
            (),
        )
        us10y_dates, us10y_vals = _load_sorted_series(
            conn,
            "SELECT trade_date, value FROM macro_series WHERE indicator_key = 'US10Y' ORDER BY trade_date ASC",
            (),
        )
        wti_dates, wti_vals = _load_sorted_series(
            conn,
            "SELECT trade_date, value FROM macro_series WHERE indicator_key = 'WTI' ORDER BY trade_date ASC",
            (),
        )
        fx_dates, fx_vals = _load_sorted_series(
            conn,
            "SELECT trade_date, value FROM macro_series WHERE indicator_key = 'USDKRW' ORDER BY trade_date ASC",
            (),
        )
    finally:
        conn.close()

    warmup_slice = series[start_idx - warmup_months : start_idx]
    play_slice = series[start_idx : start_idx + total_turns]
    after_slice = series[start_idx + total_turns :]

    # Post-season long-term aftermath (from game end up to latest available month)
    end_px = play_slice[-1][1]
    milestones = []
    for mo_offset, lbl in ((12, "+1년 후"), (36, "+3년 후"), (60, "+5년 후")):
        if len(after_slice) >= mo_offset and end_px > 0:
            m_dt, m_px = after_slice[mo_offset - 1]
            milestones.append(
                {
                    "label": lbl,
                    "date": m_dt[:7],
                    "price": round(m_px, 2),
                    "pct": round(((m_px / end_px) - 1.0) * 100.0, 1),
                }
            )
    if after_slice and end_px > 0:
        lat_dt, lat_px = after_slice[-1]
        lat_ym = lat_dt[:7]
        lat_pct = round(((lat_px / end_px) - 1.0) * 100.0, 1)
        if not milestones or milestones[-1]["date"] != lat_ym:
            milestones.append(
                {
                    "label": f"최근 ({lat_ym})",
                    "date": lat_ym,
                    "price": round(lat_px, 2),
                    "pct": lat_pct,
                }
            )
        after_max_px = max(p for _, p in after_slice)
        after_min_px = min(p for _, p in after_slice)
        after_peak_pct = round(((after_max_px / end_px) - 1.0) * 100.0, 1)
        after_trough_pct = round(((after_min_px / end_px) - 1.0) * 100.0, 1)
    else:
        lat_ym = play_slice[-1][0][:7]
        lat_px = end_px
        lat_pct = None
        after_peak_pct = None
        after_trough_pct = None

    latest_fx = _lookup_locf(fx_dates, fx_vals, lat_ym) or 1300.0
    aftermath_payload = {
        "months": len(after_slice),
        "dates": [d[:7] for d, _ in after_slice],
        "prices": [round(p, 4) for _, p in after_slice],
        "end_price": round(end_px, 4),
        "latest_date": lat_ym,
        "latest_price": round(lat_px, 4),
        "latest_fx": latest_fx,
        "latest_pct": lat_pct,
        "peak_pct": after_peak_pct,
        "trough_pct": after_trough_pct,
        "milestones": milestones,
    }

    # Build warmup prices normalized or native
    warmup_prices = [round(px, 2) for _, px in warmup_slice]
    turns = []
    for k, (dt_str, px) in enumerate(play_slice):
        abs_idx = start_idx + k
        prev_px = series[abs_idx - 1][1] if abs_idx > 0 else px
        mom_pct = round(((px / prev_px) - 1.0) * 100.0, 2) if prev_px > 0 else 0.0
        trail12 = [p for _, p in series[max(0, abs_idx - 11) : abs_idx + 1]]
        peak12 = max(trail12) if trail12 else px
        dd_52w = round(((px / peak12) - 1.0) * 100.0, 2) if peak12 > 0 else 0.0

        ym = dt_str[:7]
        prev6_ym = series[max(0, abs_idx - 6)][0][:7]
        sent_v = _lookup_locf(sent_dates, sent_vals, ym)
        fed_v = _lookup_locf(fed_dates, fed_vals, ym)
        fed_prev6 = _lookup_locf(fed_dates, fed_vals, prev6_ym)
        us10y_v = _lookup_locf(us10y_dates, us10y_vals, ym)
        wti_v = _lookup_locf(wti_dates, wti_vals, ym)
        fx_v = _lookup_locf(fx_dates, fx_vals, ym) or 1300.0

        clue_ko, vol_shock = _build_anonymous_clue(mom_pct, dd_52w, sent_key, sent_v, fed_v, fed_prev6, wti_v)
        yr_no = (k // 12) + 1
        mo_no = (k % 12) + 1
        turns.append(
            {
                "turn": k + 1,
                "label": f"{yr_no}년차 {mo_no}월",
                "price": px,
                "mom_pct": mom_pct,
                "dd_52w_pct": dd_52w,
                "fx": fx_v,
                "sentiment": {"key": sent_key, "value": sent_v},
                "macro": {"fedfunds": fed_v, "us10y": us10y_v, "wti": wti_v, "usdkrw": fx_v},
                "vol_shock": vol_shock,
                "clue_ko": clue_ko,
            }
        )

    chosen_seed = seed_krw if seed_krw is not None else random.choice(SEED_CHOICES_KRW)
    code_no = f"#{random.randint(100, 999)}"

    return {
        "round_id": uuid.uuid4().hex[:10],
        "pool": chosen.pool,
        "years": years,
        "total_turns": total_turns,
        "seed_krw": chosen_seed,
        "currency": chosen.currency,
        "blind_code": code_no,
        "blind_hint": f"{chosen.sector_ko} · {chosen.pool}",
        "warmup_prices": warmup_prices,
        "turns": turns,
        "reveal": {
            "ticker": chosen.ticker,
            "name_ko": chosen.name_ko,
            "pool": chosen.pool,
            "sector_ko": chosen.sector_ko,
            "start_date": play_slice[0][0][:7],
            "end_date": play_slice[-1][0][:7],
            "dates": [d[:7] for d, _ in play_slice],
            "aftermath": aftermath_payload,
        },
    }
