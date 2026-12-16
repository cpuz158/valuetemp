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

SCENARIO_LABELS_KO: dict[str, str] = {
    "balanced": "밸런스 랜덤",
    "bear": "대하락·생존 모드",
    "dotcom": "닷컴버블 (2000)",
    "gfc2008": "글로벌 금융위기 (2008)",
    "covid2020": "코로나 팬데믹 (2020)",
    "hike2022": "금리 급등 하락장 (2022)",
    "tariff2025": "관세·지정학 충격 (2025~26)",
}


def _window_stats(series: list[tuple[str, float]], start_idx: int, total_turns: int) -> tuple[float, float]:
    """Return (round_return_pct, intra_round_mdd_pct) for series[start_idx : start_idx + total_turns]."""
    sl = series[start_idx : start_idx + total_turns]
    if not sl:
        return 0.0, 0.0
    p0 = sl[0][1]
    pend = sl[-1][1]
    ret_pct = ((pend / p0) - 1.0) * 100.0 if p0 > 0 else 0.0
    peak = p0
    mdd = 0.0
    for _, px in sl:
        if px > peak:
            peak = px
        if peak > 0:
            dd = ((px / peak) - 1.0) * 100.0
            if dd < mdd:
                mdd = dd
    return round(ret_pct, 1), round(mdd, 1)


def _overlaps(start_ym: str, end_ym: str, win_lo: str, win_hi: str) -> bool:
    return start_ym <= win_hi and end_ym >= win_lo


def _classify_era(start_ym: str, end_ym: str, ret_pct: float, mdd_pct: float) -> str:
    if _overlaps(start_ym, end_ym, "2000-03", "2002-09"):
        return "2000 닷컴버블 붕괴 구간"
    if _overlaps(start_ym, end_ym, "2008-01", "2009-03"):
        return "2008 글로벌 금융위기 구간"
    if _overlaps(start_ym, end_ym, "2020-02", "2020-05"):
        return "2020 코로나 급락·반등 구간"
    if _overlaps(start_ym, end_ym, "2022-01", "2022-10"):
        return "2022 금리 급등 하락장"
    if _overlaps(start_ym, end_ym, "2025-02", "2026-06"):
        return "2025~26 관세·지정학 충격 구간"
    if ret_pct <= -10.0:
        return "장기 하락·조정 구간"
    if mdd_pct <= -25.0:
        return "고변동성 출렁임 구간"
    if ret_pct >= 35.0:
        return "강세 추세 구간"
    return "완만한 혼조·횡보 구간"


def _crisis_start_range(scenario: str, total_turns: int) -> tuple[str, str] | None:
    if scenario == "dotcom":
        return ("1999-11", "2001-03")
    if scenario == "gfc2008":
        return ("2007-06", "2008-08")
    if scenario == "covid2020":
        return ("2019-09", "2020-02")
    if scenario == "hike2022":
        return ("2021-09", "2022-03")
    if scenario == "tariff2025":
        if total_turns <= 12:
            return ("2024-11", "2025-07")
        if total_turns <= 24:
            return ("2024-02", "2024-11")
        return ("2023-05", "2023-11")
    return None


def _select_start_index(
    series: list[tuple[str, float]],
    total_turns: int,
    warmup_months: int,
    scenario: str,
    allow_soft_fallback: bool = False,
) -> int | None:
    earliest = warmup_months
    latest = len(series) - total_turns
    if latest < earliest:
        return None

    # Named historical crisis scenarios
    rng = _crisis_start_range(scenario, total_turns)
    if rng is not None:
        lo_ym, hi_ym = rng
        matches = [i for i in range(earliest, latest + 1) if lo_ym <= series[i][0][:7] <= hi_ym]
        if matches:
            return random.choice(matches)
        return None

    # Prefer leaving >= 12M aftermath when history is long enough
    max_pref = latest - 12 if (latest - 12) >= earliest + 3 else latest
    all_indices = list(range(earliest, max_pref + 1))

    if scenario == "bear":
        scored = [(i, *_window_stats(series, i, total_turns)) for i in all_indices]
        tough = [i for i, ret, mdd in scored if ret <= -5.0 or mdd <= -28.0]
        if tough:
            return random.choice(tough)
        if allow_soft_fallback and scored:
            scored.sort(key=lambda x: (x[2], x[1]))
            top_k = max(1, len(scored) // 4)
            return random.choice([x[0] for x in scored[:top_k]])
        return None

    # Default "balanced": 55% tough/crisis/bear windows, 45% general/bull windows across full 1999~2026 history
    crisis_ranges = (
        ("1999-11", "2001-03"),
        ("2007-06", "2008-08"),
        ("2019-09", "2020-02"),
        ("2021-09", "2022-03"),
        ("2024-02", "2025-06"),
    )
    tough_bucket: list[int] = []
    general_bucket: list[int] = []
    for i in all_indices:
        ym = series[i][0][:7]
        ret, mdd = _window_stats(series, i, total_turns)
        in_crisis = any(lo <= ym <= hi for lo, hi in crisis_ranges)
        if in_crisis or ret <= 0.0 or mdd <= -25.0:
            tough_bucket.append(i)
        else:
            general_bucket.append(i)

    if tough_bucket and general_bucket:
        bucket = tough_bucket if random.random() < 0.55 else general_bucket
        return random.choice(bucket)
    if tough_bucket:
        return random.choice(tough_bucket)
    return random.choice(all_indices)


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
    scenario: str = Query(default="balanced", pattern="^(balanced|bear|dotcom|gfc2008|covid2020|hike2022|tariff2025)$"),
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
    start_idx: int | None = None
    max_probe = 22 if scenario in ("dotcom", "gfc2008", "bear") else 10
    for cand in candidates[:max_probe]:
        try:
            pts = fetch_monthly_closes(cand.ticker)
        except Exception:
            continue
        if len(pts) < min_needed:
            continue
        idx = _select_start_index(
            pts,
            total_turns,
            warmup_months,
            scenario,
            allow_soft_fallback=bool(ticker),
        )
        if idx is not None:
            chosen = cand
            series = pts
            start_idx = idx
            break

    if not chosen or start_idx is None or len(series) < min_needed:
        raise HTTPException(
            status_code=503,
            detail="선택한 시나리오 기간에 해당하는 종목 시세를 찾지 못했습니다. 다시 시도해 주세요.",
        )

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
    warmup_prices = [round(px, 4) for _, px in warmup_slice]
    round_ret_pct, round_mdd_pct = _window_stats(series, start_idx, total_turns)
    era_ko = _classify_era(play_slice[0][0][:7], play_slice[-1][0][:7], round_ret_pct, round_mdd_pct)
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
        "scenario": scenario,
        "scenario_ko": SCENARIO_LABELS_KO.get(scenario, "밸런스 랜덤"),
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
            "era_ko": era_ko,
            "round_mdd_pct": round_mdd_pct,
            "start_date": play_slice[0][0][:7],
            "end_date": play_slice[-1][0][:7],
            "dates": [d[:7] for d, _ in play_slice],
            "aftermath": aftermath_payload,
        },
    }
