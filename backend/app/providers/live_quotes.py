"""In-memory TTL live quote overlay for indices, macros, and individual stocks.

Zero SQLite writes: historical bars remain in SQLite, while intraday quotes are
fetched from low-latency unauthenticated feeds (Naver Poll/World + Yahoo chart)
and cached in memory with singleflight locking and graceful stale fallback.
"""

from __future__ import annotations

import math
import threading
import time
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import asdict, dataclass
from datetime import datetime, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

from curl_cffi import requests as cffi_req

from .stocks import KR_CODE_RE, normalize_ticker

KST = timezone(timedelta(hours=9))
USER_AGENT = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)

LIVE_CACHE_TTL_SEC = 30
MANUAL_REFRESH_COOLDOWN_SEC = 5
STALE_GRACE_SEC = 180
HTTP_TIMEOUT_SEC = 3.5

STOCK_LIVE_TTL_SEC = 30
STOCK_LIVE_MAX = 200

_NAVER_WORLD_INDEX_MAP: dict[str, tuple[str, str]] = {
    "SPX": ("index", ".INX"),
    "NDX": ("index", ".NDX"),
    "SOX": ("index", ".SOX"),
    "SCHD": ("stock", "SCHD.K"),
}

_YAHOO_FALLBACK_INDEX_MAP: dict[str, str] = {
    "SPX": "^GSPC",
    "NDX": "^NDX",
    "SOX": "^SOX",
    "SCHD": "SCHD",
    "KOSPI": "^KS11",
    "KOSDAQ": "^KQ11",
}

_YAHOO_MACRO_MAP: dict[str, str] = {
    "WTI": "CL=F",
    "US10Y": "^TNX",
    "DXY": "DX-Y.NYB",
    "USDKRW": "KRW=X",
}

_EXTENDED_SESSION_MAP: dict[str, str] = {
    "PRE_MARKET": "PRE",
    "AFTER_MARKET": "POST",
    "OVERNIGHT": "OVERNIGHT",
}

_SESSION_LABEL_KO: dict[str, str] = {
    "REGULAR": "실시간",
    "PRE": "프리마켓",
    "POST": "애프터마켓",
    "OVERNIGHT": "주간거래",
    "CLOSED": "장마감",
}


@dataclass(frozen=True)
class LiveQuote:
    symbol: str
    kind: str  # "index" | "macro" | "stock"
    price: float
    prev_close: float | None
    change: float | None
    change_pct: float | None
    trade_date: str  # Exchange-local YYYY-MM-DD
    traded_at: str  # ISO-8601 KST timestamp
    session: str  # "REGULAR" | "PRE" | "POST" | "OVERNIGHT" | "CLOSED"
    is_live: bool
    source: str
    regular_price: float | None = None

    def to_dict(self) -> dict[str, Any]:
        out = asdict(self)
        out["session_label"] = _SESSION_LABEL_KO.get(self.session, "장마감")
        return out


@dataclass(frozen=True)
class LiveQuoteBundle:
    indices: dict[str, LiveQuote]
    macros: dict[str, LiveQuote]
    fetched_at: str
    ttl_sec: int
    cache_age_sec: float
    any_live: bool
    partial_errors: tuple[str, ...]

    def to_dict(self) -> dict[str, Any]:
        return {
            "indices": {k: q.to_dict() for k, q in self.indices.items()},
            "macros": {k: q.to_dict() for k, q in self.macros.items()},
            "fetched_at": self.fetched_at,
            "ttl_sec": self.ttl_sec,
            "cache_age_sec": round(self.cache_age_sec, 1),
            "any_live": self.any_live,
            "partial_errors": list(self.partial_errors),
        }


def _to_float(val: Any) -> float | None:
    if val is None or isinstance(val, bool) or val == "" or val == "-":
        return None
    if isinstance(val, (int, float)):
        f = float(val)
        return f if math.isfinite(f) else None
    try:
        f = float(str(val).strip().replace(",", "").replace("%", ""))
        return f if math.isfinite(f) else None
    except ValueError:
        return None


def _iso_to_kst_and_local_date(raw_iso: str | None) -> tuple[str, str]:
    now_kst = datetime.now(KST)
    if not raw_iso:
        return now_kst.isoformat(timespec="seconds"), now_kst.date().isoformat()
    s = str(raw_iso).strip()
    local_date = s[:10] if len(s) >= 10 and s[4] == "-" and s[7] == "-" else now_kst.date().isoformat()
    try:
        dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=KST)
        return dt.astimezone(KST).isoformat(timespec="seconds"), local_date
    except ValueError:
        return now_kst.isoformat(timespec="seconds"), local_date


def _apply_naver_direction(val: float | None, direction_code: str | None) -> float | None:
    if val is None:
        return None
    code = str(direction_code or "").strip()
    if code in ("4", "5"):
        return -abs(val)
    if code in ("1", "2"):
        return abs(val)
    if code == "3":
        return 0.0
    return val


def parse_naver_poll_indices(payload: dict[str, Any]) -> dict[str, LiveQuote]:
    """Parse polling.finance.naver.com SERVICE_INDEX payload (prices scaled x100)."""
    res = payload.get("result") if isinstance(payload, dict) else None
    if not isinstance(res, dict):
        return {}
    ts_ms = _to_float(res.get("time"))
    dt_kst = datetime.fromtimestamp(ts_ms / 1000.0, KST) if ts_ms and ts_ms > 1_000_000_000_000 else datetime.now(KST)
    traded_at = dt_kst.isoformat(timespec="seconds")
    trade_date = dt_kst.date().isoformat()

    out: dict[str, LiveQuote] = {}
    for area in res.get("areas") or []:
        if not isinstance(area, dict) or area.get("name") != "SERVICE_INDEX":
            continue
        for item in area.get("datas") or []:
            if not isinstance(item, dict):
                continue
            sym = str(item.get("cd") or "").upper()
            if sym not in ("KOSPI", "KOSDAQ"):
                continue
            nv = _to_float(item.get("nv"))
            if nv is None or nv <= 0:
                continue
            price = round(nv / 100.0, 2)
            rf = str(item.get("rf") or "")
            cv_raw = _to_float(item.get("cv"))
            cr_raw = _to_float(item.get("cr"))
            change = _apply_naver_direction(round(cv_raw / 100.0, 2) if cv_raw is not None else None, rf)
            change_pct = _apply_naver_direction(round(cr_raw, 2) if cr_raw is not None else None, rf)
            prev_close = round(price - change, 2) if change is not None else None
            ms = str(item.get("ms") or "").upper()
            session = "REGULAR" if ms == "OPEN" else "CLOSED"
            out[sym] = LiveQuote(
                symbol=sym,
                kind="index",
                price=price,
                prev_close=prev_close,
                change=change,
                change_pct=change_pct,
                trade_date=trade_date,
                traded_at=traded_at,
                session=session,
                is_live=(session != "CLOSED"),
                source="naver_poll",
            )
    return out


def parse_naver_poll_stock(payload: dict[str, Any], code: str) -> LiveQuote | None:
    """Parse polling.finance.naver.com SERVICE_ITEM payload for a 6-digit KR stock."""
    res = payload.get("result") if isinstance(payload, dict) else None
    if not isinstance(res, dict):
        return None
    ts_ms = _to_float(res.get("time"))
    dt_kst = datetime.fromtimestamp(ts_ms / 1000.0, KST) if ts_ms and ts_ms > 1_000_000_000_000 else datetime.now(KST)
    traded_at = dt_kst.isoformat(timespec="seconds")
    trade_date = dt_kst.date().isoformat()

    for area in res.get("areas") or []:
        if not isinstance(area, dict) or area.get("name") != "SERVICE_ITEM":
            continue
        for item in area.get("datas") or []:
            if not isinstance(item, dict) or str(item.get("cd") or "") != code:
                continue
            nv = _to_float(item.get("nv"))
            if nv is None or nv <= 0:
                continue
            rf = str(item.get("rf") or "")
            cv_raw = _to_float(item.get("cv"))
            cr_raw = _to_float(item.get("cr"))
            change = _apply_naver_direction(cv_raw, rf)
            change_pct = _apply_naver_direction(round(cr_raw, 2) if cr_raw is not None else None, rf)
            prev_close = _to_float(item.get("sv")) or _to_float(item.get("pcv"))
            if prev_close is None and change is not None:
                prev_close = round(nv - change, 2)
            ms = str(item.get("ms") or "").upper()
            session = "REGULAR" if ms == "OPEN" else "CLOSED"
            regular_price = nv

            if session == "CLOSED":
                nxt = item.get("nxtOverMarketPriceInfo")
                if isinstance(nxt, dict) and str(nxt.get("overMarketStatus") or "").upper() == "OPEN":
                    ov_px = _to_float(nxt.get("overPrice"))
                    if ov_px is not None and ov_px > 0:
                        ov_type = str(nxt.get("tradingSessionType") or "").upper()
                        session = _EXTENDED_SESSION_MAP.get(ov_type, "POST")
                        ov_dir = (nxt.get("compareToPreviousPrice") or {}).get("code")
                        ov_chg = _apply_naver_direction(_to_float(nxt.get("compareToPreviousClosePrice")), ov_dir)
                        ov_pct = _apply_naver_direction(_to_float(nxt.get("fluctuationsRatio")), ov_dir)
                        traded_at, trade_date = _iso_to_kst_and_local_date(nxt.get("localTradedAt"))
                        nv = ov_px
                        change = ov_chg
                        change_pct = round(ov_pct, 2) if ov_pct is not None else change_pct

            return LiveQuote(
                symbol=code,
                kind="stock",
                price=round(nv, 2),
                prev_close=round(prev_close, 2) if prev_close is not None else None,
                change=round(change, 2) if change is not None else None,
                change_pct=round(change_pct, 2) if change_pct is not None else None,
                trade_date=trade_date,
                traded_at=traded_at,
                session=session,
                is_live=(session != "CLOSED"),
                source="naver_poll",
                regular_price=round(regular_price, 2) if session != "REGULAR" else None,
            )
    return None


def parse_naver_world_quote(payload: dict[str, Any], symbol: str, kind: str = "index") -> LiveQuote | None:
    """Parse api.stock.naver.com /index/.../basic or /stock/.../basic payload."""
    if not isinstance(payload, dict):
        return None
    reg_price = _to_float(payload.get("closePrice"))
    if reg_price is None or reg_price <= 0:
        return None
    reg_dir = (payload.get("compareToPreviousPrice") or {}).get("code")
    reg_chg = _apply_naver_direction(_to_float(payload.get("compareToPreviousClosePrice")), reg_dir)
    reg_pct = _apply_naver_direction(_to_float(payload.get("fluctuationsRatio")), reg_dir)
    prev_close = round(reg_price - reg_chg, 4) if reg_chg is not None else None
    traded_at, trade_date = _iso_to_kst_and_local_date(payload.get("localTradedAt"))
    m_status = str(payload.get("marketStatus") or "").upper()

    price = reg_price
    change = reg_chg
    change_pct = reg_pct
    session = "REGULAR" if m_status == "OPEN" else "CLOSED"
    regular_price_out: float | None = None

    if session == "CLOSED":
        over = payload.get("overMarketPriceInfo")
        if isinstance(over, dict) and str(over.get("overMarketStatus") or "").upper() == "OPEN":
            ov_px = _to_float(over.get("overPrice"))
            if ov_px is not None and ov_px > 0:
                ov_type = str(over.get("tradingSessionType") or "").upper()
                session = _EXTENDED_SESSION_MAP.get(ov_type, "OVERNIGHT")
                ov_dir = (over.get("compareToPreviousPrice") or {}).get("code")
                ov_chg = _apply_naver_direction(_to_float(over.get("compareToPreviousClosePrice")), ov_dir)
                ov_pct = _apply_naver_direction(_to_float(over.get("fluctuationsRatio")), ov_dir)
                if ov_chg is None and reg_price > 0:
                    ov_chg = round(ov_px - reg_price, 4)
                if ov_pct is None and reg_price > 0:
                    ov_pct = round(((ov_px - reg_price) / reg_price) * 100.0, 2)
                traded_at, _ = _iso_to_kst_and_local_date(over.get("localTradedAt"))
                price = ov_px
                prev_close = round(reg_price, 4)
                change = ov_chg
                change_pct = ov_pct
                regular_price_out = round(reg_price, 4)

    return LiveQuote(
        symbol=symbol,
        kind=kind,
        price=round(price, 4),
        prev_close=round(prev_close, 4) if prev_close is not None else None,
        change=round(change, 4) if change is not None else None,
        change_pct=round(change_pct, 2) if change_pct is not None else None,
        trade_date=trade_date,
        traded_at=traded_at,
        session=session,
        is_live=(session != "CLOSED"),
        source="naver_world",
        regular_price=regular_price_out,
    )


def parse_naver_fx_quote(payload: dict[str, Any]) -> LiveQuote | None:
    """Parse m.stock.naver.com FX_USDKRW productDetail payload."""
    res = payload.get("result") if isinstance(payload, dict) else None
    if not isinstance(res, dict):
        return None
    price = _to_float(res.get("closePrice"))
    if price is None or price <= 0:
        return None
    dir_code = (res.get("fluctuationsType") or {}).get("code")
    change = _apply_naver_direction(_to_float(res.get("fluctuations")), dir_code)
    change_pct = _apply_naver_direction(_to_float(res.get("fluctuationsRatio")), dir_code)
    prev_close = round(price - change, 2) if change is not None else None
    traded_at, trade_date = _iso_to_kst_and_local_date(res.get("localTradedAt"))
    m_status = str(res.get("marketStatus") or "").upper()
    session = "REGULAR" if m_status == "OPEN" else "CLOSED"
    return LiveQuote(
        symbol="USDKRW",
        kind="macro",
        price=round(price, 2),
        prev_close=prev_close,
        change=round(change, 2) if change is not None else None,
        change_pct=round(change_pct, 2) if change_pct is not None else None,
        trade_date=trade_date,
        traded_at=traded_at,
        session=session,
        is_live=(session != "CLOSED"),
        source="naver_fx",
    )


def parse_yahoo_chart_quote(payload: dict[str, Any], symbol: str, kind: str) -> LiveQuote | None:
    """Parse query1.finance.yahoo.com v8/finance/chart meta into a LiveQuote."""
    chart = payload.get("chart") if isinstance(payload, dict) else None
    results = chart.get("result") if isinstance(chart, dict) else None
    if not isinstance(results, list) or not results:
        return None
    meta = results[0].get("meta") if isinstance(results[0], dict) else None
    if not isinstance(meta, dict):
        return None
    price = _to_float(meta.get("regularMarketPrice"))
    if price is None or price <= 0:
        return None
    prev_close = _to_float(meta.get("chartPreviousClose")) or _to_float(meta.get("previousClose"))
    change = round(price - prev_close, 4) if prev_close is not None else None
    change_pct = round(((price - prev_close) / prev_close) * 100.0, 2) if (prev_close and prev_close > 0) else None

    ts = _to_float(meta.get("regularMarketTime"))
    tz_name = str(meta.get("exchangeTimezoneName") or "UTC")
    try:
        ex_tz = ZoneInfo(tz_name)
    except Exception:
        ex_tz = timezone.utc

    now_epoch = time.time()
    dt_utc = datetime.fromtimestamp(ts, timezone.utc) if ts else datetime.now(timezone.utc)
    traded_at = dt_utc.astimezone(KST).isoformat(timespec="seconds")
    trade_date = dt_utc.astimezone(ex_tz).date().isoformat()

    session = "CLOSED"
    periods = meta.get("currentTradingPeriod")
    if isinstance(periods, dict):
        reg = periods.get("regular")
        if isinstance(reg, dict):
            s_t = _to_float(reg.get("start"))
            e_t = _to_float(reg.get("end"))
            if s_t and e_t and s_t <= now_epoch <= e_t:
                session = "REGULAR"
    if session == "CLOSED" and ts and (now_epoch - ts) <= 900:
        session = "REGULAR"

    return LiveQuote(
        symbol=symbol,
        kind=kind,
        price=round(price, 4),
        prev_close=round(prev_close, 4) if prev_close is not None else None,
        change=change,
        change_pct=change_pct,
        trade_date=trade_date,
        traded_at=traded_at,
        session=session,
        is_live=(session != "CLOSED"),
        source="yahoo_chart",
    )


def _http_get_json(url: str) -> dict[str, Any]:
    r = cffi_req.get(
        url,
        headers={"User-Agent": USER_AGENT, "Accept": "*/*"},
        impersonate="chrome",
        timeout=HTTP_TIMEOUT_SEC,
    )
    if r.status_code != 200:
        raise RuntimeError(f"HTTP {r.status_code}")
    data = r.json()
    if not isinstance(data, dict):
        raise RuntimeError("Non-object JSON payload")
    return data


def _fetch_kr_indices() -> dict[str, LiveQuote]:
    quotes: dict[str, LiveQuote] = {}
    try:
        url = "https://polling.finance.naver.com/api/realtime?query=SERVICE_INDEX:KOSPI,KOSDAQ"
        quotes = parse_naver_poll_indices(_http_get_json(url))
    except Exception:
        quotes = {}
    if "KOSPI" in quotes and "KOSDAQ" in quotes:
        return quotes
    # Fallback to m.stock.naver.com basic
    for sym in ("KOSPI", "KOSDAQ"):
        if sym in quotes:
            continue
        try:
            raw = _http_get_json(f"https://m.stock.naver.com/api/index/{sym}/basic")
            q = parse_naver_world_quote(raw, sym, kind="index")
            if q:
                quotes[sym] = LiveQuote(**{**asdict(q), "source": "naver_mobile"})
        except Exception:
            pass
    return quotes


def _fetch_us_index(symbol: str) -> LiveQuote | None:
    kind_path, naver_code = _NAVER_WORLD_INDEX_MAP[symbol]
    try:
        raw = _http_get_json(f"https://api.stock.naver.com/{kind_path}/{naver_code}/basic")
        q = parse_naver_world_quote(raw, symbol, kind="index")
        if q:
            return q
    except Exception:
        pass
    yh_sym = _YAHOO_FALLBACK_INDEX_MAP.get(symbol)
    if yh_sym:
        raw = _http_get_json(f"https://query1.finance.yahoo.com/v8/finance/chart/{yh_sym}?range=1d&interval=1m")
        return parse_yahoo_chart_quote(raw, symbol, kind="index")
    return None


def _fetch_macro_quote(key: str) -> LiveQuote | None:
    if key == "USDKRW":
        try:
            raw = _http_get_json(
                "https://m.stock.naver.com/front-api/marketIndex/productDetail?category=exchange&reutersCode=FX_USDKRW"
            )
            q = parse_naver_fx_quote(raw)
            if q:
                return q
        except Exception:
            pass
    yh_sym = _YAHOO_MACRO_MAP.get(key)
    if not yh_sym:
        return None
    raw = _http_get_json(f"https://query1.finance.yahoo.com/v8/finance/chart/{yh_sym}?range=1d&interval=1m")
    return parse_yahoo_chart_quote(raw, key, kind="macro")


def _fetch_fresh_bundle() -> tuple[dict[str, LiveQuote], dict[str, LiveQuote], list[str]]:
    indices: dict[str, LiveQuote] = {}
    macros: dict[str, LiveQuote] = {}
    errors: list[str] = []

    with ThreadPoolExecutor(max_workers=8) as pool:
        futs: dict[Any, tuple[str, str]] = {}
        futs[pool.submit(_fetch_kr_indices)] = ("kr_indices", "KOSPI,KOSDAQ")
        for sym in _NAVER_WORLD_INDEX_MAP:
            futs[pool.submit(_fetch_us_index, sym)] = ("index", sym)
        for mkey in _YAHOO_MACRO_MAP:
            futs[pool.submit(_fetch_macro_quote, mkey)] = ("macro", mkey)

        for fut in as_completed(futs):
            group, label = futs[fut]
            try:
                res = fut.result()
                if group == "kr_indices" and isinstance(res, dict):
                    indices.update(res)
                elif group == "index" and isinstance(res, LiveQuote):
                    indices[label] = res
                elif group == "macro" and isinstance(res, LiveQuote):
                    macros[label] = res
            except Exception as exc:
                errors.append(f"{label}: {type(exc).__name__}")

    return indices, macros, errors


_bundle_lock = threading.Lock()
_cached_bundle: LiveQuoteBundle | None = None
_cached_mono: float = 0.0
_last_good_indices: dict[str, tuple[float, LiveQuote]] = {}
_last_good_macros: dict[str, tuple[float, LiveQuote]] = {}


def clear_live_cache() -> None:
    """Clear in-memory caches (used in tests)."""
    global _cached_bundle, _cached_mono
    with _bundle_lock:
        _cached_bundle = None
        _cached_mono = 0.0
        _last_good_indices.clear()
        _last_good_macros.clear()
    with _stock_live_lock:
        _stock_live_cache.clear()


def get_live_quotes(force_refresh: bool = False) -> LiveQuoteBundle:
    """Return cached 30s TTL live quotes; concurrent callers share a single refresh."""
    global _cached_bundle, _cached_mono

    now_mono = time.monotonic()
    with _bundle_lock:
        if _cached_bundle is not None:
            age = now_mono - _cached_mono
            if not force_refresh and age < LIVE_CACHE_TTL_SEC:
                return LiveQuoteBundle(
                    indices=_cached_bundle.indices,
                    macros=_cached_bundle.macros,
                    fetched_at=_cached_bundle.fetched_at,
                    ttl_sec=LIVE_CACHE_TTL_SEC,
                    cache_age_sec=age,
                    any_live=_cached_bundle.any_live,
                    partial_errors=_cached_bundle.partial_errors,
                )
            if force_refresh and age < MANUAL_REFRESH_COOLDOWN_SEC:
                return LiveQuoteBundle(
                    indices=_cached_bundle.indices,
                    macros=_cached_bundle.macros,
                    fetched_at=_cached_bundle.fetched_at,
                    ttl_sec=LIVE_CACHE_TTL_SEC,
                    cache_age_sec=age,
                    any_live=_cached_bundle.any_live,
                    partial_errors=_cached_bundle.partial_errors,
                )

        # Hold singleflight lock during refresh (bounded by 3.5s HTTP timeout)
        fresh_idx, fresh_mac, errors = _fetch_fresh_bundle()
        done_mono = time.monotonic()

        for k, q in fresh_idx.items():
            _last_good_indices[k] = (done_mono, q)
        for k, q in fresh_mac.items():
            _last_good_macros[k] = (done_mono, q)

        merged_idx: dict[str, LiveQuote] = {}
        for k, (ts_m, q) in list(_last_good_indices.items()):
            if done_mono - ts_m <= STALE_GRACE_SEC:
                merged_idx[k] = q
            else:
                _last_good_indices.pop(k, None)

        merged_mac: dict[str, LiveQuote] = {}
        for k, (ts_m, q) in list(_last_good_macros.items()):
            if done_mono - ts_m <= STALE_GRACE_SEC:
                merged_mac[k] = q
            else:
                _last_good_macros.pop(k, None)

        any_live = any(q.is_live for q in merged_idx.values()) or any(q.is_live for q in merged_mac.values())
        bundle = LiveQuoteBundle(
            indices=merged_idx,
            macros=merged_mac,
            fetched_at=datetime.now(KST).isoformat(timespec="seconds"),
            ttl_sec=LIVE_CACHE_TTL_SEC,
            cache_age_sec=0.0,
            any_live=any_live,
            partial_errors=tuple(errors),
        )
        _cached_bundle = bundle
        _cached_mono = done_mono
        return bundle


_stock_live_lock = threading.Lock()
_stock_live_cache: OrderedDict[str, tuple[float, LiveQuote]] = OrderedDict()


def _fetch_single_stock_live(clean_ticker: str) -> LiveQuote | None:
    if KR_CODE_RE.match(clean_ticker):
        code = clean_ticker[:6]
        try:
            raw = _http_get_json(f"https://polling.finance.naver.com/api/realtime?query=SERVICE_ITEM:{code}")
            q = parse_naver_poll_stock(raw, code)
            if q:
                return q
        except Exception:
            pass
        raw_basic = _http_get_json(f"https://m.stock.naver.com/api/stock/{code}/basic")
        q2 = parse_naver_world_quote(raw_basic, code, kind="stock")
        return LiveQuote(**{**asdict(q2), "source": "naver_mobile"}) if q2 else None

    # US / global ticker: try Naver world suffixes for fast extended-hours support, then Yahoo chart
    if "." not in clean_ticker and not clean_ticker.startswith("^"):
        for suffix in (".O", "", ".K"):
            try:
                raw = _http_get_json(f"https://api.stock.naver.com/stock/{clean_ticker}{suffix}/basic")
                q = parse_naver_world_quote(raw, clean_ticker, kind="stock")
                if q:
                    return q
            except Exception:
                continue

    raw_yh = _http_get_json(f"https://query1.finance.yahoo.com/v8/finance/chart/{clean_ticker}?range=1d&interval=1m")
    return parse_yahoo_chart_quote(raw_yh, clean_ticker, kind="stock")


def get_live_stock_quote(raw_ticker: str, force_refresh: bool = False) -> dict[str, Any] | None:
    """Return 30s TTL live quote for a single stock ticker (KR 6-digit or US ticker)."""
    clean = normalize_ticker(raw_ticker)
    now_mono = time.monotonic()
    with _stock_live_lock:
        entry = _stock_live_cache.get(clean)
        if entry is not None:
            ts_m, q = entry
            age = now_mono - ts_m
            if (not force_refresh and age < STOCK_LIVE_TTL_SEC) or (
                force_refresh and age < MANUAL_REFRESH_COOLDOWN_SEC
            ):
                _stock_live_cache.move_to_end(clean)
                return {**q.to_dict(), "cache_age_sec": round(age, 1), "ttl_sec": STOCK_LIVE_TTL_SEC}

    try:
        quote = _fetch_single_stock_live(clean)
    except Exception:
        quote = None

    if quote is None:
        return None

    with _stock_live_lock:
        _stock_live_cache[clean] = (time.monotonic(), quote)
        _stock_live_cache.move_to_end(clean)
        while len(_stock_live_cache) > STOCK_LIVE_MAX:
            _stock_live_cache.popitem(last=False)
    return {**quote.to_dict(), "cache_age_sec": 0.0, "ttl_sec": STOCK_LIVE_TTL_SEC}
