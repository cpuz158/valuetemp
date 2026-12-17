"""On-demand US (Yahoo Finance) & KR (Naver Finance + Yahoo OHLCV) stock lookup with in-memory TTL LRU cache."""

from __future__ import annotations

import math
import re
import threading
import time
import zlib
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from typing import Any

import httpx
import yfinance as yf

TICKER_RE = re.compile(r"^(?:\^[A-Z0-9]{1,8}|[A-Z0-9]{1,8}(?:[.-][A-Z0-9]{1,4})?)$")
KR_CODE_RE = re.compile(r"^(\d[0-9A-Z]{5})(?:\.(KS|KQ))?$")
KR_CODE_PREFIX_RE = re.compile(r"^\d[0-9A-Za-z]{1,5}$")
HANGUL_RE = re.compile(r"[\uac00-\ud7a3]")
STOCK_HISTORY_START = date(1999, 1, 1)

USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"

STOCK_CACHE_TTL_SEC = 900  # 15 minutes
STOCK_CACHE_MAX = 200
NOT_FOUND_CACHE_TTL_SEC = 60  # 1 minute negative cache
NOT_FOUND_CACHE_MAX = 256
SEARCH_CACHE_TTL_SEC = 120  # 2 minutes
SEARCH_CACHE_MAX = 300
INFLIGHT_LOCK_STRIPES = 64


class StockNotFoundError(ValueError):
    """Raised when a ticker cannot be resolved at upstream providers."""


class _TTLLRUCache:
    """Thread-safe in-memory LRU cache with per-entry TTL (zero SQLite writes)."""

    def __init__(self, maxsize: int, ttl_sec: int) -> None:
        self._maxsize = maxsize
        self._ttl_sec = ttl_sec
        self._lock = threading.Lock()
        self._store: OrderedDict[str, tuple[float, Any]] = OrderedDict()

    def get(self, key: str) -> tuple[Any | None, float | None]:
        now = time.monotonic()
        with self._lock:
            entry = self._store.get(key)
            if entry is None:
                return None, None
            ts, val = entry
            age = now - ts
            if age > self._ttl_sec:
                self._store.pop(key, None)
                return None, None
            self._store.move_to_end(key)
            return val, age

    def set(self, key: str, value: Any) -> None:
        now = time.monotonic()
        with self._lock:
            self._store[key] = (now, value)
            self._store.move_to_end(key)
            while len(self._store) > self._maxsize:
                self._store.popitem(last=False)

    def clear(self) -> None:
        with self._lock:
            self._store.clear()


_stock_cache = _TTLLRUCache(maxsize=STOCK_CACHE_MAX, ttl_sec=STOCK_CACHE_TTL_SEC)
_not_found_cache = _TTLLRUCache(maxsize=NOT_FOUND_CACHE_MAX, ttl_sec=NOT_FOUND_CACHE_TTL_SEC)
_search_cache = _TTLLRUCache(maxsize=SEARCH_CACHE_MAX, ttl_sec=SEARCH_CACHE_TTL_SEC)
_INFLIGHT_LOCKS = [threading.Lock() for _ in range(INFLIGHT_LOCK_STRIPES)]


def _get_inflight_lock(key: str) -> threading.Lock:
    """Return a bounded striped lock so arbitrary invalid tickers can never leak memory."""
    return _INFLIGHT_LOCKS[zlib.crc32(key.encode("utf-8")) % INFLIGHT_LOCK_STRIPES]


def normalize_ticker(raw: str) -> str:
    clean = (raw or "").strip().upper()
    if not clean or not TICKER_RE.match(clean):
        raise ValueError("유효하지 않은 티커 형식입니다. 영문 티커(예: NVDA) 또는 6자리 코드(예: 005930)를 입력하세요.")
    m = KR_CODE_RE.match(clean)
    if m:
        return m.group(1)
    return clean


def _parse_float(val: Any) -> float | None:
    if val is None or isinstance(val, bool) or val == "" or val == "-":
        return None
    if isinstance(val, (int, float)):
        f = float(val)
        return f if math.isfinite(f) else None
    raw_s = str(val).strip().replace(",", "")
    if not raw_s or raw_s in ("-", ".", "-.", "N/A", "nan", "NaN", "inf", "-inf"):
        return None
    try:
        f = float(raw_s)
        return f if math.isfinite(f) else None
    except ValueError:
        pass
    s = re.sub(r"[^0-9.\-eE+]", "", raw_s)
    if not s or s in ("-", ".", "-."):
        return None
    try:
        f = float(s)
        return f if math.isfinite(f) else None
    except ValueError:
        return None


_CURRENCY_SYMBOL = {
    "USD": "$",
    "EUR": "€",
    "GBP": "£",
    "JPY": "¥",
    "KRW": "₩",
    "CNY": "¥",
    "HKD": "HK$",
    "TWD": "NT$",
}


def _fmt_money_compact(num: float | None, currency: str = "USD") -> str:
    if num is None or not math.isfinite(num):
        return "—"
    sign = "-" if num < 0 else ""
    a = abs(num)
    curr = (currency or "USD").upper()
    sym = _CURRENCY_SYMBOL.get(curr)
    prefix = sym if sym else ""
    suffix = "" if sym else f" {curr}"
    if a >= 1e12:
        return f"{sign}{prefix}{a / 1e12:.2f}T{suffix}"
    if a >= 1e9:
        return f"{sign}{prefix}{a / 1e9:.1f}B{suffix}"
    if a >= 1e6:
        return f"{sign}{prefix}{a / 1e6:.1f}M{suffix}"
    return f"{sign}{prefix}{a:,.0f}{suffix}"


def _fmt_eps_money(eps: float | None, currency: str = "USD") -> str:
    if eps is None or not math.isfinite(eps):
        return "—"
    curr = (currency or "USD").upper()
    sym = _CURRENCY_SYMBOL.get(curr)
    if curr in ("JPY", "KRW"):
        return f"{sym}{round(eps):,}"
    if sym:
        return f"{sym}{eps:.2f}"
    return f"{eps:.2f} {curr}"


def _fmt_usd_compact(num: float | None) -> str:
    return _fmt_money_compact(num, "USD")


def _fmt_krw_eok(num_eok: float | None) -> str:
    """Format Naver annual financial values (given in 억원) into 조/억 string."""
    if num_eok is None or not math.isfinite(num_eok):
        return "—"
    sign = "-" if num_eok < 0 else ""
    a = abs(num_eok)
    if a >= 10000:
        return f"{sign}{a / 10000:.1f}조"
    return f"{sign}{a:,.0f}억"


def _search_naver(q: str, limit: int) -> list[dict]:
    out: list[dict] = []
    seen: set[str] = set()
    try:
        with httpx.Client(headers={"User-Agent": "Mozilla/5.0"}, timeout=5.0) as client:
            r = client.get("https://ac.stock.naver.com/ac", params={"q": q, "target": "stock"})
            if r.status_code != 200:
                return out
            for item in r.json().get("items", []):
                code = str(item.get("code") or "").strip().upper()
                reuters = str(item.get("reutersCode") or "").strip().upper()
                mkt = str(item.get("typeCode") or "").upper()
                nation = str(item.get("nationCode") or "").upper()
                name = str(item.get("name") or code)

                ticker = ""
                market = ""
                exchange = mkt

                if nation == "KOR" or mkt in ("KOSPI", "KOSDAQ"):
                    if not re.match(r"^\d[0-9A-Z]{5}$", code) or mkt not in ("KOSPI", "KOSDAQ"):
                        continue
                    ticker = code
                    market = "KR"
                elif nation == "USA" or mkt in ("NYSE", "NASDAQ", "AMEX", "NYSE ARCA"):
                    cand = re.sub(r"\s+", "-", code)
                    if not TICKER_RE.match(cand):
                        continue
                    ticker = cand
                    market = "US"
                elif reuters and "." in reuters:
                    # Global exchanges (e.g. 7203.T, 0700.HK, 9988.HK) match Yahoo Finance ticker format
                    cand = re.sub(r"\s+", "-", reuters)
                    if not TICKER_RE.match(cand):
                        continue
                    ticker = cand
                    market = nation or "GLOBAL"
                else:
                    continue

                if ticker in seen:
                    continue
                seen.add(ticker)
                out.append(
                    {
                        "ticker": ticker,
                        "name": name,
                        "exchange": exchange or market,
                        "market": market,
                    }
                )
                if len(out) >= limit:
                    break
    except Exception:
        pass
    return out


def _search_yahoo(q: str, limit: int) -> list[dict]:
    raw_quotes: list[dict] = []
    try:
        s = yf.Search(q, max_results=limit + 4)
        raw_quotes = list(s.quotes or [])
    except Exception:
        raw_quotes = []
    if not raw_quotes:
        try:
            with httpx.Client(headers={"User-Agent": "Mozilla/5.0"}, timeout=5.0) as client:
                r = client.get(
                    "https://query2.finance.yahoo.com/v1/finance/search",
                    params={"q": q, "quotesCount": limit + 4, "newsCount": 0},
                )
                if r.status_code == 200:
                    raw_quotes = list(r.json().get("quotes") or [])
        except Exception:
            raw_quotes = []

    out: list[dict] = []
    for q_item in raw_quotes:
        sym = str(q_item.get("symbol") or "").upper()
        qtype = str(q_item.get("quoteType") or "").upper()
        if not sym or qtype not in ("EQUITY", "ETF"):
            continue
        if not TICKER_RE.match(sym):
            continue
        exch = str(q_item.get("exchDisp") or q_item.get("exchange") or "US")
        is_kr = sym.endswith(".KS") or sym.endswith(".KQ")
        base_code = sym.split(".")[0]
        out.append(
            {
                "ticker": base_code if (is_kr and re.match(r"^\d[0-9A-Z]{5}$", base_code)) else sym,
                "name": str(q_item.get("shortname") or q_item.get("longname") or sym),
                "exchange": "KOSPI" if sym.endswith(".KS") else "KOSDAQ" if sym.endswith(".KQ") else exch,
                "market": "KR" if is_kr else "US",
            }
        )
        if len(out) >= limit:
            break
    return out


def search_stocks(query: str, limit: int = 8) -> dict:
    q = (query or "").strip()
    if not q or len(q) > 60:
        return {"query": q, "results": [], "cached": False}

    cache_key = f"{q.lower()}:{limit}"
    hit, _age = _search_cache.get(cache_key)
    if hit is not None:
        return {"query": q, "results": hit, "cached": True}

    results: list[dict] = []
    is_kr_hint = bool(HANGUL_RE.search(q) or KR_CODE_PREFIX_RE.match(q))

    if is_kr_hint:
        results = _search_naver(q, limit)
    else:
        with ThreadPoolExecutor(max_workers=2) as pool:
            f_kr = pool.submit(_search_naver, q, limit)
            f_us = pool.submit(_search_yahoo, q, limit)
            kr_items = f_kr.result()
            us_items = f_us.result()

        q_upper = q.upper()
        q_lower = q.lower()
        exact_us = [it for it in us_items if it["ticker"].upper() == q_upper]
        prefix_kr = [it for it in kr_items if it["name"].lower().startswith(q_lower)]
        other_us = [it for it in us_items if it["ticker"].upper() != q_upper]
        other_kr = [it for it in kr_items if not it["name"].lower().startswith(q_lower)]

        seen: set[str] = set()
        for bucket in (exact_us, prefix_kr, other_us, other_kr):
            for it in bucket:
                tk = it["ticker"]
                if tk in seen:
                    continue
                seen.add(tk)
                results.append(it)
                if len(results) >= limit:
                    break
            if len(results) >= limit:
                break

    if results:
        _search_cache.set(cache_key, results)
    return {"query": q, "results": results, "cached": False}


def _fetch_yf_daily_history(yf_ticker: str) -> list[dict]:
    """Fetch daily close prices from 1999-01-01 to present from Yahoo Finance."""
    end = date.today() + timedelta(days=1)
    df = yf.Ticker(yf_ticker).history(
        start=STOCK_HISTORY_START.isoformat(),
        end=end.isoformat(),
        auto_adjust=False,
    )
    if df is None or df.empty:
        return []
    rows: list[dict] = []
    for idx, rec in df.iterrows():
        c = _parse_float(rec.get("Close"))
        if c is None or c <= 0:
            continue
        dt_str = idx.strftime("%Y-%m-%d") if hasattr(idx, "strftime") else str(idx)[:10]
        rows.append({"date": dt_str, "close": round(c, 4)})
    return rows


def _fetch_naver_daily_history(code: str) -> list[dict]:
    """Fallback daily close history via Naver Finance siseJson (1999-01-01 to present)."""
    end_str = date.today().strftime("%Y%m%d")
    url = (
        f"https://api.finance.naver.com/siseJson.naver"
        f"?symbol={code}&requestType=1&startTime=19990101&endTime={end_str}&timeframe=day"
    )
    rows: list[dict] = []
    try:
        with httpx.Client(headers={"User-Agent": USER_AGENT}, timeout=8.0) as client:
            r = client.get(url)
            if r.status_code != 200:
                return []
            for m in re.finditer(r'\["(\d{8})",\s*[\d.]+,\s*[\d.]+,\s*[\d.]+,\s*([\d.]+)', r.text):
                ymd, close_s = m.group(1), m.group(2)
                c = _parse_float(close_s)
                if c is None or c <= 0:
                    continue
                rows.append({"date": f"{ymd[:4]}-{ymd[4:6]}-{ymd[6:8]}", "close": round(c, 4)})
    except Exception:
        return []
    return rows


def _fetch_kr_stock(code: str) -> dict:
    headers = {"User-Agent": USER_AGENT}
    with httpx.Client(headers=headers, timeout=8.0) as client:
        r_basic = client.get(f"https://m.stock.naver.com/api/stock/{code}/basic")
        if r_basic.status_code != 200:
            raise StockNotFoundError(f"국내 종목 코드 '{code}'를 찾을 수 없습니다.")
        basic = r_basic.json()
        if not basic or not basic.get("stockName"):
            raise StockNotFoundError(f"국내 종목 코드 '{code}'를 찾을 수 없습니다.")

        exch_type = basic.get("stockExchangeType") or {}
        exch_code = str(exch_type.get("code") or "KS").upper()
        exch_name = "KOSDAQ" if exch_code == "KQ" or str(basic.get("stockExchangeName") or "").upper() == "KOSDAQ" else "KOSPI"
        yf_suffix = "KQ" if exch_name == "KOSDAQ" else "KS"

        def _get_json(url: str) -> dict:
            try:
                res = client.get(url)
                return res.json() if res.status_code == 200 else {}
            except Exception:
                return {}

        with ThreadPoolExecutor(max_workers=3) as pool:
            f_int = pool.submit(_get_json, f"https://m.stock.naver.com/api/stock/{code}/integration")
            f_fin = pool.submit(_get_json, f"https://m.stock.naver.com/api/stock/{code}/finance/annual")
            f_hist = pool.submit(_fetch_yf_daily_history, f"{code}.{yf_suffix}")
            integ = f_int.result()
            fin_raw = f_fin.result()
            history = f_hist.result()

    hist_source = "네이버 금융 + Yahoo 일봉"
    if not history:
        alt_suffix = "KS" if yf_suffix == "KQ" else "KQ"
        history = _fetch_yf_daily_history(f"{code}.{alt_suffix}")
    if not history:
        history = _fetch_naver_daily_history(code)
        hist_source = "네이버 금융"
    if not history:
        raise StockNotFoundError(f"종목 '{code}'의 주가 이력을 가져올 수 없습니다.")

    is_etf = str(basic.get("stockEndType") or "").lower() == "etf"

    infos = {str(x.get("code")): x.get("value") for x in (integ.get("totalInfos") or [])}
    cons = integ.get("consensusInfo") or {}

    live_price = _parse_float(basic.get("closePrice")) or (history[-1]["close"] if history else None)
    if live_price is None:
        raise StockNotFoundError(f"종목 '{code}'의 가격 정보를 가져올 수 없습니다.")

    chg_pct = _parse_float(basic.get("fluctuationsRatio"))
    per_ttm = _parse_float(infos.get("per"))
    if per_ttm is not None and per_ttm <= 0:
        per_ttm = None
    per_fwd = _parse_float(infos.get("cnsPer"))
    if per_fwd is not None and per_fwd <= 0:
        per_fwd = None
    pbr = _parse_float(infos.get("pbr"))
    if pbr is not None and pbr <= 0:
        pbr = None
    target_price = _parse_float(cons.get("priceTargetMean"))
    div_yield = _parse_float(infos.get("dividendYieldRatio"))
    mcap_text = str(infos.get("marketValue") or "—")

    # Parse Naver annual financial table (usually 3 actual + 1 consensus year)
    fin_info = fin_raw.get("financeInfo") or {}
    cols = fin_info.get("trTitleList") or []
    row_by_title = {str(r.get("title")): (r.get("columns") or {}) for r in (fin_info.get("rowList") or [])}

    annual_rows: list[dict] = []
    for col in cols:
        key = str(col.get("key") or "")
        title = str(col.get("title") or key).strip().rstrip(".")
        is_est = str(col.get("isConsensus") or "").upper() == "Y"
        yr_label = f"{title[:4]}E" if is_est else title[:4]

        rev_v = _parse_float((row_by_title.get("매출액", {}).get(key) or {}).get("value"))
        op_v = _parse_float((row_by_title.get("영업이익", {}).get(key) or {}).get("value"))
        eps_v = _parse_float((row_by_title.get("EPS", {}).get(key) or {}).get("value"))
        per_v = _parse_float((row_by_title.get("PER", {}).get(key) or {}).get("value"))
        pbr_v = _parse_float((row_by_title.get("PBR", {}).get(key) or {}).get("value"))
        if per_v is not None and per_v <= 0:
            per_v = None
        if pbr_v is not None and pbr_v <= 0:
            pbr_v = None

        annual_rows.append(
            {
                "label": yr_label,
                "is_estimate": is_est,
                "revenue_text": _fmt_krw_eok(rev_v),
                "op_income_text": _fmt_krw_eok(op_v),
                "eps_text": f"{round(eps_v):,}원" if eps_v is not None else "—",
                "per": round(per_v, 2) if per_v is not None else None,
                "pbr": round(pbr_v, 2) if pbr_v is not None else None,
            }
        )

    # Append live snapshot bar for visual comparison (skip for ETFs with no financial ratios)
    live_eps = _parse_float(infos.get("eps"))
    if annual_rows or per_ttm is not None or pbr is not None:
        annual_rows.append(
            {
                "label": "현재",
                "is_estimate": False,
                "is_live": True,
                "revenue_text": "TTM",
                "op_income_text": "실시간",
                "eps_text": f"{round(live_eps):,}원" if live_eps is not None else "—",
                "per": round(per_ttm, 2) if per_ttm is not None else None,
                "pbr": round(pbr, 2) if pbr is not None else None,
            }
        )

    sector_text = "ETF" if is_etf else exch_name
    ind_list = integ.get("industryCompareInfo") or []
    if ind_list and isinstance(ind_list, list) and isinstance(ind_list[0], dict):
        ind_name = ind_list[0].get("industryName")
        if ind_name:
            sector_text = str(ind_name)

    return {
        "ticker": code,
        "name": str(basic.get("stockName") or code),
        "market": "KR",
        "exchange": exch_name,
        "currency": "KRW",
        "is_etf": is_etf,
        "sector": sector_text,
        "benchmark_symbol": "KOSDAQ" if exch_name == "KOSDAQ" else "KOSPI",
        "sentiment_key": "VKOSPI",
        "source_label": hist_source,
        "price": round(live_price, 2),
        "change_1d_pct": round(chg_pct, 2) if chg_pct is not None else None,
        "market_cap_text": mcap_text,
        "per_ttm": round(per_ttm, 2) if per_ttm is not None else None,
        "per_forward": round(per_fwd, 2) if per_fwd is not None else None,
        "pbr": round(pbr, 2) if pbr is not None else None,
        "target_price": round(target_price, 2) if target_price is not None else None,
        "analyst_count": None,
        "dividend_yield_pct": round(div_yield, 2) if div_yield is not None else None,
        "history": history,
        "annual": annual_rows,
    }


def _lookup_price_near(history: list[dict], target_date: str) -> float | None:
    if not history:
        return None
    best: float | None = None
    for row in history:
        if row["date"] <= target_date:
            best = row["close"]
        else:
            break
    return best


def _fetch_us_stock(ticker: str) -> dict:
    tk = yf.Ticker(ticker)
    info = tk.info or {}
    history = _fetch_yf_daily_history(ticker)

    live_price = (
        _parse_float(info.get("regularMarketPrice"))
        or _parse_float(info.get("currentPrice"))
        or _parse_float(info.get("previousClose"))
        or (history[-1]["close"] if history else None)
    )
    if live_price is None or not history:
        raise StockNotFoundError(f"티커 '{ticker}'를 찾을 수 없습니다.")

    exch_raw = str(info.get("exchange") or "US").upper()
    exch_map = {"NMS": "NASDAQ", "NGM": "NASDAQ", "NCM": "NASDAQ", "NYQ": "NYSE", "ASE": "AMEX", "PCX": "NYSE Arca"}
    exch_name = exch_map.get(exch_raw, exch_raw)

    chg_pct = _parse_float(info.get("regularMarketChangePercent"))
    if chg_pct is None and len(history) >= 2 and history[-2]["close"] > 0:
        chg_pct = ((history[-1]["close"] - history[-2]["close"]) / history[-2]["close"]) * 100.0

    per_ttm = _parse_float(info.get("trailingPE"))
    if per_ttm is not None and per_ttm <= 0:
        per_ttm = None
    per_fwd = _parse_float(info.get("forwardPE"))
    if per_fwd is not None and per_fwd <= 0:
        per_fwd = None
    pbr = _parse_float(info.get("priceToBook"))
    if pbr is not None and pbr <= 0:
        pbr = None

    target_price = _parse_float(info.get("targetMeanPrice"))
    analysts = info.get("numberOfAnalystOpinions")
    analyst_cnt = int(analysts) if isinstance(analysts, (int, float)) and analysts > 0 else None

    div_raw = _parse_float(info.get("dividendYield"))
    if div_raw is None:
        etf_yield = _parse_float(info.get("yield"))
        if etf_yield is not None and etf_yield >= 0:
            div_raw = etf_yield * 100.0 if etf_yield <= 1.0 else etf_yield
    # yfinance >= 0.2.5x returns dividendYield already in percentage (e.g. 0.42 for 0.42%)
    div_yield = round(div_raw, 2) if div_raw is not None and div_raw >= 0 else None

    raw_curr = str(info.get("currency") or "USD").strip() or "USD"
    display_curr = raw_curr if raw_curr in ("GBp", "GBX") else raw_curr.upper()
    fin_curr = str(info.get("financialCurrency") or display_curr).strip().upper()
    same_fin_currency = (fin_curr == display_curr.upper()) and display_curr not in ("GBp", "GBX")

    mcap = _parse_float(info.get("marketCap"))
    sector_parts = [p for p in [info.get("sector"), info.get("industry")] if p]
    sector_text = " · ".join(sector_parts[:2]) if sector_parts else exch_name

    # Build recent 4-year annual financials + historical fiscal-year-end PER/PBR
    annual_rows: list[dict] = []
    try:
        inc = tk.income_stmt
        bs = tk.balance_sheet
        if inc is not None and not inc.empty:
            cols = sorted(list(inc.columns))[-4:]
            for col in cols:
                dt_str = col.strftime("%Y-%m-%d") if hasattr(col, "strftime") else str(col)[:10]
                yr = dt_str[:4]

                def _pick_row(df, names):
                    if df is None or df.empty or col not in df.columns:
                        return None
                    for nm in names:
                        if nm in df.index:
                            v = _parse_float(df.at[nm, col])
                            if v is not None:
                                return v
                    return None

                rev = _pick_row(inc, ["Total Revenue", "Operating Revenue"])
                op = _pick_row(inc, ["Operating Income", "Total Operating Income As Reported"])
                eps = _pick_row(inc, ["Diluted EPS", "Basic EPS"])
                net_inc = _pick_row(inc, ["Net Income", "Net Income Common Stockholders"])
                eq = _pick_row(bs, ["Common Stock Equity", "Stockholders Equity"])
                shares = _pick_row(bs, ["Ordinary Shares Number", "Share Issued"])
                if eps is None and net_inc is not None and shares and shares > 0:
                    eps = net_inc / shares

                px_yr = _lookup_price_near(history, dt_str) if same_fin_currency else None
                yr_per = (px_yr / eps) if (px_yr and eps and eps > 0) else None
                bps = (eq / shares) if (eq and shares and shares > 0) else None
                yr_pbr = (px_yr / bps) if (px_yr and bps and bps > 0) else None

                if yr_per is not None and (yr_per <= 0 or yr_per > 500):
                    yr_per = None
                if yr_pbr is not None and (yr_pbr <= 0 or yr_pbr > 200):
                    yr_pbr = None

                annual_rows.append(
                    {
                        "label": yr,
                        "is_estimate": False,
                        "revenue_text": _fmt_money_compact(rev, fin_curr),
                        "op_income_text": _fmt_money_compact(op, fin_curr),
                        "eps_text": _fmt_eps_money(eps, fin_curr),
                        "per": round(yr_per, 2) if yr_per is not None else None,
                        "pbr": round(yr_pbr, 2) if yr_pbr is not None else None,
                    }
                )
    except Exception:
        pass

    is_etf = str(info.get("quoteType") or "").upper() == "ETF"
    live_eps = _parse_float(info.get("trailingEps"))
    if annual_rows or per_ttm is not None or pbr is not None:
        annual_rows.append(
            {
                "label": "현재",
                "is_estimate": False,
                "is_live": True,
                "revenue_text": "TTM",
                "op_income_text": "실시간",
                "eps_text": _fmt_eps_money(live_eps, display_curr),
                "per": round(per_ttm, 2) if per_ttm is not None else None,
                "pbr": round(pbr, 2) if pbr is not None else None,
            }
        )

    return {
        "ticker": ticker,
        "name": str(info.get("shortName") or info.get("longName") or ticker),
        "market": "US",
        "exchange": exch_name,
        "currency": display_curr,
        "is_etf": is_etf,
        "sector": "ETF" if (is_etf and sector_text == exch_name) else sector_text,
        "benchmark_symbol": "NDX" if exch_name == "NASDAQ" else "SPX",
        "sentiment_key": "CNN_FG",
        "source_label": "Yahoo Finance",
        "price": round(live_price, 2),
        "change_1d_pct": round(chg_pct, 2) if chg_pct is not None else None,
        "market_cap_text": _fmt_money_compact(mcap, display_curr),
        "per_ttm": round(per_ttm, 2) if per_ttm is not None else None,
        "per_forward": round(per_fwd, 2) if per_fwd is not None else None,
        "pbr": round(pbr, 2) if pbr is not None else None,
        "target_price": round(target_price, 2) if target_price is not None else None,
        "analyst_count": analyst_cnt,
        "dividend_yield_pct": div_yield,
        "history": history,
        "annual": annual_rows,
    }


def fetch_stock_raw(raw_ticker: str) -> tuple[dict, bool, int]:
    """Return (payload, from_cache, cache_age_sec) with 15-min in-memory TTL LRU cache."""
    norm = normalize_ticker(raw_ticker)
    cached_val, age = _stock_cache.get(norm)
    if cached_val is not None:
        return cached_val, True, int(age or 0)
    nf_msg, _nf_age = _not_found_cache.get(norm)
    if nf_msg is not None:
        raise StockNotFoundError(nf_msg)

    lk = _get_inflight_lock(norm)
    with lk:
        cached_val, age = _stock_cache.get(norm)
        if cached_val is not None:
            return cached_val, True, int(age or 0)
        nf_msg, _nf_age = _not_found_cache.get(norm)
        if nf_msg is not None:
            raise StockNotFoundError(nf_msg)

        try:
            if KR_CODE_RE.match(norm):
                data = _fetch_kr_stock(norm)
            else:
                data = _fetch_us_stock(norm)
        except StockNotFoundError as exc:
            _not_found_cache.set(norm, str(exc))
            raise
        _stock_cache.set(norm, data)
        return data, False, 0


def clear_stock_caches() -> None:
    _stock_cache.clear()
    _not_found_cache.clear()
    _search_cache.clear()
