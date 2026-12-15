"""Korean market 12M forward consensus PER via Naver Finance top market-cap constituents.

Computes market-cap-weighted harmonic mean Forward PER (Total Market Cap / Total Forward Earnings):
- KOSPI primary (`per_forward`): Top market-cap common stocks with broker consensus (`cnsPer`)
- KOSPI alt (`per_forward_alt`): Samsung Electronics (005930) + SK Hynix (000660) semiconductor-concentrated Forward PER
- KOSDAQ primary (`per_forward`): Top market-cap common stocks with broker consensus (`cnsPer`)
"""

from __future__ import annotations

import json
import re
from concurrent.futures import ThreadPoolExecutor

from curl_cffi import requests as cffi_req

SEMI_CODES = ("005930", "000660")
# Holding companies whose earnings double-count listed operating subsidiaries in top-cap sums
HOLDING_EXCLUDE_CODES = frozenset({"402340"})  # SK스퀘어 (SK하이닉스 지분법 이익 중복)


def _parse_number(raw: object) -> float | None:
    if raw is None:
        return None
    m = re.search(r"-?[\d,]+(?:\.\d+)?", str(raw))
    if not m:
        return None
    try:
        return float(m.group(0).replace(",", ""))
    except ValueError:
        return None


def _is_preferred_share(name: str, code: str) -> bool:
    clean = (name or "").strip()
    if clean.endswith(("우", "우B", "우(전환)")):
        return True
    if re.search(r"\d+우B?$", clean):
        return True
    if code == "005935":
        return True
    return False


def compute_harmonic_forward_per(
    constituents: list[dict],
    key: str = "cns_per",
    include_losses: bool = False,
) -> float | None:
    """Market-cap weighted harmonic mean PER: sum(mcap) / sum(mcap / per).

    When ``include_losses`` is True, loss-making constituents (negative PER with
    |PER| >= 1.0) contribute negative earnings to the denominator so aggregate
    PER reflects net market earnings rather than profitable-only cherry-picking.
    """
    valid = []
    for c in constituents:
        mcap = c.get("mcap")
        per = c.get(key)
        if mcap is None or float(mcap) <= 0 or per is None:
            continue
        p_val = float(per)
        if 0.5 <= p_val <= 500.0:
            valid.append((float(mcap), p_val))
        elif include_losses and -500.0 <= p_val <= -1.0:
            valid.append((float(mcap), p_val))
    if not valid:
        return None
    total_mcap = sum(m for m, _ in valid)
    total_earnings = sum(m / p for m, p in valid)
    if total_earnings <= 0:
        return None
    return round(total_mcap / total_earnings, 2)


def fetch_kr_forward_per(symbol: str, top_n: int | None = None) -> dict | None:
    """Fetch live Naver Finance broker consensus 12M forward PER for KOSPI or KOSDAQ.

    - KOSPI: top 30 market-cap stocks, holding-company double-counting excluded,
      net earnings basis (losses included).
    - KOSDAQ: top 60 market-cap stocks (2 pages) to widen broker consensus coverage,
      profitable-only basis matching KRX official KOSDAQ PER methodology.
    """
    market = symbol.upper()
    if market not in ("KOSPI", "KOSDAQ"):
        return None

    target_n = top_n if top_n is not None else (60 if market == "KOSDAQ" else 30)
    session = cffi_req.Session(impersonate="chrome")
    stocks: list[dict] = []
    page_size = 30
    pages = max(1, (target_n + page_size - 1) // page_size)
    for page in range(1, pages + 1):
        resp = session.get(
            f"https://m.stock.naver.com/api/stocks/marketValue/{market}?page={page}&pageSize={page_size}",
            timeout=12,
        )
        if resp.status_code != 200:
            break
        batch = resp.json().get("stocks", [])
        if not batch:
            break
        stocks.extend(batch)
    stocks = stocks[:target_n]
    if not stocks:
        return None

    candidates = []
    seen_codes: set[str] = set()
    for st in stocks:
        code = str(st.get("itemCode") or "").strip()
        name = str(st.get("stockName") or "").strip()
        mcap = _parse_number(st.get("marketValue"))
        if not code or code in seen_codes or not mcap or mcap <= 0:
            continue
        if _is_preferred_share(name, code):
            continue
        seen_codes.add(code)
        candidates.append({"code": code, "name": name, "mcap": mcap})

    def _fetch_one(item: dict) -> dict | None:
        try:
            r = session.get(
                f"https://m.stock.naver.com/api/stock/{item['code']}/integration",
                timeout=8,
            )
            if r.status_code != 200:
                return None
            payload = r.json()
            infos = {x.get("code"): x.get("value") for x in payload.get("totalInfos", [])}
            cns_raw = _parse_number(infos.get("cnsPer"))
            ttm_raw = _parse_number(infos.get("per"))
            cns_per = (
                round(cns_raw, 2)
                if (cns_raw is not None and -500.0 <= cns_raw <= 500.0 and not (-1.0 < cns_raw < 0.5))
                else None
            )
            ttm_per = (
                round(ttm_raw, 2)
                if (ttm_raw is not None and -500.0 <= ttm_raw <= 500.0 and not (-1.0 < ttm_raw < 0.5))
                else None
            )
            if cns_per is None and ttm_per is None:
                return None
            cns_date = (payload.get("consensusInfo") or {}).get("createDate")
            return {
                "code": item["code"],
                "name": item["name"],
                "mcap": item["mcap"],
                "cns_per": cns_per,
                "ttm_per": ttm_per,
                "consensus_date": cns_date,
            }
        except Exception:
            return None

    with ThreadPoolExecutor(max_workers=8) as pool:
        fetched = [row for row in pool.map(_fetch_one, candidates) if row is not None]

    valid = [row for row in fetched if row["cns_per"] is not None]
    if not valid:
        return None

    # Exclude holding-company double counting (e.g., SK스퀘어 -> SK하이닉스) for KOSPI
    excluded_holdings = [v["name"] for v in valid if market == "KOSPI" and v["code"] in HOLDING_EXCLUDE_CODES]
    normalized_rows = [v for v in valid if not (market == "KOSPI" and v["code"] in HOLDING_EXCLUDE_CODES)]
    if not normalized_rows:
        normalized_rows = valid

    fetched_norm = [v for v in fetched if not (market == "KOSPI" and v["code"] in HOLDING_EXCLUDE_CODES)]

    # KOSDAQ uses KRX-aligned profitable-only basis; KOSPI uses net-earnings (losses included)
    include_losses = market == "KOSPI"
    loss_names = [v["name"] for v in normalized_rows if v["cns_per"] < 0]
    active_rows = normalized_rows if include_losses else [v for v in normalized_rows if v["cns_per"] > 0]
    if not active_rows:
        active_rows = normalized_rows

    top_cap_per = compute_harmonic_forward_per(active_rows, key="cns_per", include_losses=include_losses)
    if top_cap_per is None:
        top_cap_per = compute_harmonic_forward_per(active_rows, key="cns_per", include_losses=False)
    if top_cap_per is None:
        return None

    # Live TTM PER across all scanned top-cap constituents (matching KRX profitable-only for KOSDAQ)
    all_ttm_rows = [v for v in fetched_norm if v["ttm_per"] is not None]
    top_cap_ttm_per = compute_harmonic_forward_per(all_ttm_rows, key="ttm_per", include_losses=False)

    # Matched-pair implied 12M EPS growth (constituents having both valid positive TTM and Forward PER)
    matched = [
        v
        for v in active_rows
        if v.get("ttm_per") is not None
        and 0.5 <= float(v["ttm_per"]) <= 500.0
        and v.get("cns_per") is not None
        and 0.5 <= float(v["cns_per"]) <= 500.0
    ]
    matched_ttm = compute_harmonic_forward_per(matched, key="ttm_per", include_losses=False) if matched else None
    matched_fwd = compute_harmonic_forward_per(matched, key="cns_per", include_losses=False) if matched else None
    implied_eps_growth_pct = (
        round(((matched_ttm / matched_fwd) - 1.0) * 100.0, 1)
        if (matched_ttm and matched_fwd and matched_fwd > 0)
        else None
    )

    total_mcap = sum(v["mcap"] for v in active_rows)
    latest_cns_date = max((v["consensus_date"] for v in active_rows if v.get("consensus_date")), default=None)

    per_forward_alt: float | None = None
    semi_ttm_per: float | None = None
    semi_weight_pct: float | None = None
    ex_semi_per: float | None = None
    ex_semi_ttm_per: float | None = None
    semi_stocks_summary: list[dict] = []

    if market == "KOSPI":
        semi_rows = [v for v in active_rows if v["code"] in SEMI_CODES]
        non_semi_rows = [v for v in active_rows if v["code"] not in SEMI_CODES]
        if semi_rows:
            per_forward_alt = compute_harmonic_forward_per(semi_rows, key="cns_per", include_losses=False)
            semi_ttm_per = compute_harmonic_forward_per(semi_rows, key="ttm_per", include_losses=False)
            semi_mcap = sum(v["mcap"] for v in semi_rows)
            semi_weight_pct = round((semi_mcap / total_mcap) * 100.0, 1) if total_mcap > 0 else None
            semi_stocks_summary = [
                {"code": v["code"], "name": v["name"], "per": v["cns_per"], "ttm_per": v["ttm_per"]}
                for v in semi_rows
            ]
        if non_semi_rows:
            ex_semi_per = compute_harmonic_forward_per(non_semi_rows, key="cns_per", include_losses=True)
            ex_semi_ttm_per = compute_harmonic_forward_per(non_semi_rows, key="ttm_per", include_losses=True)

    # Balanced live TTM PER (Plan 1):
    # - KOSPI: non-semiconductor top-cap TTM PER (~12.5x) avoids both stale 2025-frozen EPS (16.1x)
    #          and semiconductor peak-cycle distortion (6.3x)
    # - KOSDAQ: top-60 profitable-only TTM PER (~22x) matches KRX profitable-only methodology
    if market == "KOSPI" and ex_semi_ttm_per is not None:
        live_ttm_per = ex_semi_ttm_per
        live_ttm_source = "naver_ex_semi_ttm"
    elif market == "KOSDAQ" and top_cap_ttm_per is not None:
        live_ttm_per = top_cap_ttm_per
        live_ttm_source = "naver_top60_ttm"
    else:
        live_ttm_per = None
        live_ttm_source = None

    meta = {
        "source": "naver_consensus",
        "market": market,
        "top_cap_count": len(active_rows),
        "top_cap_scanned": len(candidates),
        "top_cap_per": top_cap_per,
        "top_cap_ttm_per": top_cap_ttm_per,
        "live_ttm_per": live_ttm_per,
        "live_ttm_source": live_ttm_source,
        "matched_ttm_per": matched_ttm,
        "matched_fwd_per": matched_fwd,
        "implied_eps_growth_pct": implied_eps_growth_pct,
        "profitable_only": not include_losses,
        "semi_per": per_forward_alt,
        "semi_ttm_per": semi_ttm_per,
        "semi_weight_pct": semi_weight_pct,
        "ex_semi_per": ex_semi_per,
        "ex_semi_ttm_per": ex_semi_ttm_per,
        "excluded_holdings": excluded_holdings,
        "loss_included": loss_names if include_losses else [],
        "loss_excluded": [] if include_losses else loss_names,
        "semi_stocks": semi_stocks_summary,
        "top_sample": [
            {"code": v["code"], "name": v["name"], "per": v["cns_per"]}
            for v in active_rows[:5]
        ],
        "consensus_date": latest_cns_date,
    }

    return {
        "per_forward": top_cap_per,
        "per_forward_alt": per_forward_alt,
        "per_forward_meta": json.dumps(meta, ensure_ascii=False),
        "live_ttm_per": live_ttm_per,
        "live_ttm_source": live_ttm_source,
    }
