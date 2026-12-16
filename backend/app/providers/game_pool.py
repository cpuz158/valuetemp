"""Curated 135-stock universe (NASDAQ 100, S&P 500, KOSPI) and Yahoo monthly OHLC loader for the Market Card Game."""

from __future__ import annotations

import threading
import time
from collections import OrderedDict
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from curl_cffi import requests as cffi_req


@dataclass(frozen=True)
class GameStock:
    ticker: str
    name_ko: str
    pool: str       # "NDX" | "SPX" | "KOSPI"
    sector_ko: str
    currency: str   # "USD" | "KRW"


GAME_STOCK_POOL: tuple[GameStock, ...] = (
    # --- NASDAQ 100 (45) ---
    GameStock("NVDA", "엔비디아", "NDX", "미국 AI·반도체 대형주", "USD"),
    GameStock("AAPL", "애플", "NDX", "미국 소비자 IT 대형주", "USD"),
    GameStock("MSFT", "마이크로소프트", "NDX", "미국 클라우드·소프트웨어 대형주", "USD"),
    GameStock("AMZN", "아마존", "NDX", "미국 이커머스·클라우드 대형주", "USD"),
    GameStock("GOOGL", "알파벳 (구글)", "NDX", "미국 검색·AI 플랫폼 대형주", "USD"),
    GameStock("META", "메타", "NDX", "미국 소셜미디어·AI 광고 대형주", "USD"),
    GameStock("AVGO", "브로드컴", "NDX", "미국 맞춤형 반도체·인프라 대형주", "USD"),
    GameStock("TSLA", "테슬라", "NDX", "미국 전기차·자율주행 대형주", "USD"),
    GameStock("COST", "코스트코", "NDX", "미국 회원제 유통 대형주", "USD"),
    GameStock("NFLX", "넷플릭스", "NDX", "미국 글로벌 스트리밍 대표주", "USD"),
    GameStock("AMD", "AMD", "NDX", "미국 GPU·서버 반도체 대표주", "USD"),
    GameStock("ASML", "ASML", "NDX", "글로벌 반도체 노광장비 독점주", "USD"),
    GameStock("PEP", "펩시코", "NDX", "미국 식음료 경기방어주", "USD"),
    GameStock("LIN", "린데", "NDX", "글로벌 산업가스 대표주", "USD"),
    GameStock("CSCO", "시스코", "NDX", "미국 네트워크 장비 대표주", "USD"),
    GameStock("TMUS", "T-모바일", "NDX", "미국 통신 서비스 대표주", "USD"),
    GameStock("ADBE", "어도비", "NDX", "미국 크리에이티브 소프트웨어 대표주", "USD"),
    GameStock("QCOM", "퀄컴", "NDX", "미국 모바일·통신 반도체 대표주", "USD"),
    GameStock("TXN", "텍사스 인스트루먼트", "NDX", "미국 아날로그 반도체 대표주", "USD"),
    GameStock("INTU", "인튜이트", "NDX", "미국 세무·회계 소프트웨어 대표주", "USD"),
    GameStock("AMAT", "어플라이드 머티어리얼즈", "NDX", "미국 반도체 전공정 장비주", "USD"),
    GameStock("ISRG", "인튜이티브 서지컬", "NDX", "미국 수술 로봇 헬스케어 대표주", "USD"),
    GameStock("BKNG", "부킹홀딩스", "NDX", "글로벌 온라인 여행 플랫폼 대표주", "USD"),
    GameStock("AMGN", "암젠", "NDX", "미국 대형 바이오 제약주", "USD"),
    GameStock("HON", "허니웰", "NDX", "미국 항공·자동화 산업재 대형주", "USD"),
    GameStock("VRTX", "버텍스 파마슈티컬", "NDX", "미국 희귀질환 바이오 대표주", "USD"),
    GameStock("PANW", "팔로알토 네트웍스", "NDX", "미국 사이버 보안 대표주", "USD"),
    GameStock("ADP", "ADP", "NDX", "미국 기업 급여·HR 서비스주", "USD"),
    GameStock("MU", "마이크론", "NDX", "미국 메모리 반도체 대표주", "USD"),
    GameStock("LRCX", "램리서치", "NDX", "미국 반도체 식각 장비주", "USD"),
    GameStock("KLAC", "KLA", "NDX", "미국 반도체 계측 장비주", "USD"),
    GameStock("SNPS", "시높시스", "NDX", "미국 반도체 설계 소프트웨어주", "USD"),
    GameStock("CDNS", "케이던스", "NDX", "미국 반도체 설계 자동화주", "USD"),
    GameStock("MELI", "메르카도리브레", "NDX", "중남미 이커머스·핀테크 대표주", "USD"),
    GameStock("CRWD", "크라우드스트라이크", "NDX", "미국 클라우드 보안 대표주", "USD"),
    GameStock("ORLY", "오라일리 오토모티브", "NDX", "미국 자동차 부품 유통주", "USD"),
    GameStock("MAR", "메리어트", "NDX", "글로벌 호텔 레저 대표주", "USD"),
    GameStock("CSX", "CSX", "NDX", "미국 철도 물류 인프라주", "USD"),
    GameStock("REGN", "리제네론", "NDX", "미국 혁신 바이오 신약주", "USD"),
    GameStock("PYPL", "페이팔", "NDX", "미국 디지털 결제 핀테크주", "USD"),
    GameStock("SBUX", "스타벅스", "NDX", "글로벌 커피 프랜차이즈 대표주", "USD"),
    GameStock("INTC", "인텔", "NDX", "미국 종합 반도체 기업", "USD"),
    GameStock("MDLZ", "몬델리즈", "NDX", "글로벌 제과·스낵 경기방어주", "USD"),
    GameStock("GILD", "길리어드 사이언스", "NDX", "미국 항바이러스 제약주", "USD"),
    GameStock("CTAS", "신타스", "NDX", "미국 기업용 서비스 대표주", "USD"),

    # --- S&P 500 (45 non-NDX leaders) ---
    GameStock("BRK-B", "버크셔 해서웨이", "SPX", "미국 대표 지주·보험 대형주", "USD"),
    GameStock("JPM", "JP모건 체이스", "SPX", "미국 최대 투자·상업은행", "USD"),
    GameStock("LLY", "일라이 릴리", "SPX", "미국 비만·당뇨 혁신 제약 대형주", "USD"),
    GameStock("V", "비자", "SPX", "글로벌 결제 네트워크 대표주", "USD"),
    GameStock("XOM", "엑슨모빌", "SPX", "미국 최대 종합 에너지주", "USD"),
    GameStock("UNH", "유나이티드헬스", "SPX", "미국 최대 건강보험 헬스케어주", "USD"),
    GameStock("MA", "마스터카드", "SPX", "글로벌 결제 네트워크 대표주", "USD"),
    GameStock("WMT", "월마트", "SPX", "미국 최대 대형마트 유통주", "USD"),
    GameStock("JNJ", "존슨앤드존슨", "SPX", "미국 제약·의료기기 경기방어주", "USD"),
    GameStock("PG", "프록터앤드갬블", "SPX", "미국 생활용품 필수소비재 대표주", "USD"),
    GameStock("HD", "홈디포", "SPX", "미국 주택 인테리어 유통 대형주", "USD"),
    GameStock("ORCL", "오라클", "SPX", "미국 기업용 DB·AI 클라우드주", "USD"),
    GameStock("BAC", "뱅크오브아메리카", "SPX", "미국 대형 상업은행", "USD"),
    GameStock("CVX", "셰브론", "SPX", "미국 대형 석유·가스 에너지주", "USD"),
    GameStock("ABBV", "애브비", "SPX", "미국 면역·항암 대형 제약주", "USD"),
    GameStock("KO", "코카콜라", "SPX", "글로벌 음료 배당 경기방어주", "USD"),
    GameStock("MRK", "머크", "SPX", "미국 항암제·백신 대형 제약주", "USD"),
    GameStock("CRM", "세일즈포스", "SPX", "미국 기업용 CRM 클라우드 대표주", "USD"),
    GameStock("WFC", "웰스파고", "SPX", "미국 대형 소매금융 은행", "USD"),
    GameStock("ACN", "액센츄어", "SPX", "글로벌 IT 컨설팅 대표주", "USD"),
    GameStock("MCD", "맥도날드", "SPX", "글로벌 외식 프랜차이즈 대표주", "USD"),
    GameStock("DIS", "월트 디즈니", "SPX", "미국 미디어·테마파크 대표주", "USD"),
    GameStock("TMO", "써모피셔 사이언티픽", "SPX", "미국 생명과학 분석장비 대표주", "USD"),
    GameStock("ABT", "애보트", "SPX", "미국 진단·의료기기 대표주", "USD"),
    GameStock("GE", "GE 에어로스페이스", "SPX", "미국 항공기 엔진 산업재 대표주", "USD"),
    GameStock("CAT", "캐터필러", "SPX", "글로벌 건설·광산 중장비 대표주", "USD"),
    GameStock("IBM", "IBM", "SPX", "미국 기업용 하이브리드 IT 대형주", "USD"),
    GameStock("GS", "골드만삭스", "SPX", "미국 대표 투자은행", "USD"),
    GameStock("AXP", "아메리칸 익스프레스", "SPX", "미국 프리미엄 카드 금융주", "USD"),
    GameStock("PM", "필립모리스", "SPX", "글로벌 담배·고배당 소비재주", "USD"),
    GameStock("MS", "모건스탠리", "SPX", "미국 자산관리·투자은행", "USD"),
    GameStock("NOW", "서비스나우", "SPX", "미국 기업용 워크플로우 SaaS 대표주", "USD"),
    GameStock("RTX", "RTX (레이시온)", "SPX", "미국 항공·방산 대표주", "USD"),
    GameStock("SPGI", "S&P 글로벌", "SPX", "글로벌 신용평가·금융데이터 대표주", "USD"),
    GameStock("NEE", "넥스트에라 에너지", "SPX", "미국 전력·신재생 유틸리티 대표주", "USD"),
    GameStock("LOW", "로우스", "SPX", "미국 주택 개조 유통 대형주", "USD"),
    GameStock("UBER", "우버", "SPX", "글로벌 모빌리티·배달 플랫폼주", "USD"),
    GameStock("BLK", "블랙록", "SPX", "세계 최대 자산운용사", "USD"),
    GameStock("SCHW", "찰스슈왑", "SPX", "미국 대형 리테일 증권사", "USD"),
    GameStock("UNP", "유니온 퍼시픽", "SPX", "미국 서부 철도 물류 대표주", "USD"),
    GameStock("NKE", "나이키", "SPX", "글로벌 스포츠 의류·신발 대표주", "USD"),
    GameStock("UPS", "UPS", "SPX", "미국 택배·물류 대표주", "USD"),
    GameStock("COP", "코노코필립스", "SPX", "미국 원유 탐사·생산 에너지주", "USD"),
    GameStock("LMT", "록히드마틴", "SPX", "미국 핵심 방위산업 대표주", "USD"),
    GameStock("DE", "디어 앤 컴퍼니", "SPX", "글로벌 농기계·스마트팜 대표주", "USD"),

    # --- KOSPI (45) ---
    GameStock("005930.KS", "삼성전자", "KOSPI", "한국 대표 메모리·종합 IT 대형주", "KRW"),
    GameStock("000660.KS", "SK하이닉스", "KOSPI", "한국 AI 메모리(HBM) 반도체 대표주", "KRW"),
    GameStock("373220.KS", "LG에너지솔루션", "KOSPI", "한국 전기차 배터리 대표주", "KRW"),
    GameStock("207940.KS", "삼성바이오로직스", "KOSPI", "한국 바이오 의약품 위탁생산 대표주", "KRW"),
    GameStock("005380.KS", "현대차", "KOSPI", "한국 글로벌 완성차 대표주", "KRW"),
    GameStock("000270.KS", "기아", "KOSPI", "한국 글로벌 완성차·고수익 대형주", "KRW"),
    GameStock("068270.KS", "셀트리온", "KOSPI", "한국 바이오시밀러 제약 대표주", "KRW"),
    GameStock("105560.KS", "KB금융", "KOSPI", "한국 대표 금융지주·배당주", "KRW"),
    GameStock("055550.KS", "신한지주", "KOSPI", "한국 대형 은행 금융지주", "KRW"),
    GameStock("035420.KS", "NAVER", "KOSPI", "한국 검색·커머스 인터넷 플랫폼 대표주", "KRW"),
    GameStock("005490.KS", "POSCO홀딩스", "KOSPI", "한국 철강·이차전지 소재 지주사", "KRW"),
    GameStock("035720.KS", "카카오", "KOSPI", "한국 메신저·콘텐츠 플랫폼주", "KRW"),
    GameStock("012330.KS", "현대모비스", "KOSPI", "한국 자동차 전장·부품 대형주", "KRW"),
    GameStock("028260.KS", "삼성물산", "KOSPI", "한국 건설·상사·그룹 지주 성격 대형주", "KRW"),
    GameStock("051910.KS", "LG화학", "KOSPI", "한국 석유화학·전지소재 대형주", "KRW"),
    GameStock("006400.KS", "삼성SDI", "KOSPI", "한국 이차전지·전자재료 대형주", "KRW"),
    GameStock("086790.KS", "하나금융지주", "KOSPI", "한국 대형 은행·밸류업 금융주", "KRW"),
    GameStock("003550.KS", "LG", "KOSPI", "한국 대표 대기업 지주사", "KRW"),
    GameStock("032830.KS", "삼성생명", "KOSPI", "한국 최대 생명보험사", "KRW"),
    GameStock("015760.KS", "한국전력", "KOSPI", "한국 전력 유틸리티 공기업", "KRW"),
    GameStock("017670.KS", "SK텔레콤", "KOSPI", "한국 통신·고배당 경기방어주", "KRW"),
    GameStock("030200.KS", "KT", "KOSPI", "한국 통신·인프라 배당주", "KRW"),
    GameStock("033780.KS", "KT&G", "KOSPI", "한국 담배·인삼 고배당 방어주", "KRW"),
    GameStock("009150.KS", "삼성전기", "KOSPI", "한국 MLCC·반도체 기판 부품주", "KRW"),
    GameStock("010130.KS", "고려아연", "KOSPI", "글로벌 비철금속 제련 대표주", "KRW"),
    GameStock("010950.KS", "S-Oil", "KOSPI", "한국 정유·에너지 경기민감주", "KRW"),
    GameStock("011200.KS", "HMM", "KOSPI", "한국 컨테이너 해운 경기민감주", "KRW"),
    GameStock("034730.KS", "SK", "KOSPI", "한국 에너지·ICT 투자형 지주사", "KRW"),
    GameStock("018260.KS", "삼성에스디에스", "KOSPI", "한국 기업용 IT·클라우드 서비스주", "KRW"),
    GameStock("066570.KS", "LG전자", "KOSPI", "한국 글로벌 가전·전장 대표주", "KRW"),
    GameStock("003670.KS", "포스코퓨처엠", "KOSPI", "한국 양극재·음극재 배터리 소재주", "KRW"),
    GameStock("096770.KS", "SK이노베이션", "KOSPI", "한국 정유·배터리 에너지 대형주", "KRW"),
    GameStock("000810.KS", "삼성화재", "KOSPI", "한국 최대 손해보험 배당주", "KRW"),
    GameStock("316140.KS", "우리금융지주", "KOSPI", "한국 대형 은행 금융지주", "KRW"),
    GameStock("024110.KS", "기업은행", "KOSPI", "한국 중소기업 금융·고배당 은행주", "KRW"),
    GameStock("012450.KS", "한화에어로스페이스", "KOSPI", "한국 항공·방산 대표 성장주", "KRW"),
    GameStock("329180.KS", "HD현대중공업", "KOSPI", "한국 글로벌 조선 대형주", "KRW"),
    GameStock("009540.KS", "HD한국조선해양", "KOSPI", "한국 조선 중간지주 대형주", "KRW"),
    GameStock("042660.KS", "한화오션", "KOSPI", "한국 특수선·상선 조선 대형주", "KRW"),
    GameStock("003490.KS", "대한항공", "KOSPI", "한국 대표 항공·화물 운송주", "KRW"),
    GameStock("090430.KS", "아모레퍼시픽", "KOSPI", "한국 K-뷰티 화장품 대표주", "KRW"),
    GameStock("051900.KS", "LG생활건강", "KOSPI", "한국 화장품·생활용품 대표주", "KRW"),
    GameStock("000100.KS", "유한양행", "KOSPI", "한국 대표 제약·신약 개발주", "KRW"),
    GameStock("259960.KS", "크래프톤", "KOSPI", "한국 글로벌 게임 대표주", "KRW"),
    GameStock("004020.KS", "현대제철", "KOSPI", "한국 철강 경기민감주", "KRW"),
)

GAME_STOCK_MAP: dict[str, GameStock] = {s.ticker: s for s in GAME_STOCK_POOL}

_CACHE_LOCK = threading.Lock()
_MONTHLY_CACHE: OrderedDict[str, tuple[float, list[tuple[str, float]]]] = OrderedDict()
_INFLIGHT_LOCKS: dict[str, threading.Lock] = {}
_CACHE_MAX = 160
_CACHE_TTL_SEC = 6 * 3600


def _get_ticker_lock(ticker: str) -> threading.Lock:
    with _CACHE_LOCK:
        lock = _INFLIGHT_LOCKS.get(ticker)
        if lock is None:
            lock = threading.Lock()
            _INFLIGHT_LOCKS[ticker] = lock
        return lock


def _resolve_exchange_tz(meta: dict) -> timezone | ZoneInfo:
    tz_name = meta.get("exchangeTimezoneName")
    if isinstance(tz_name, str) and tz_name:
        try:
            return ZoneInfo(tz_name)
        except Exception:
            pass
    offset = meta.get("gmtoffset")
    if isinstance(offset, (int, float)):
        return timezone(timedelta(seconds=int(offset)))
    return timezone.utc


def fetch_monthly_closes(ticker: str) -> list[tuple[str, float]]:
    """Fetch 1999-present completed monthly close series via Yahoo chart API with bounded LRU + singleflight."""
    now = time.monotonic()
    with _CACHE_LOCK:
        cached = _MONTHLY_CACHE.get(ticker)
        if cached and (now - cached[0]) < _CACHE_TTL_SEC:
            _MONTHLY_CACHE.move_to_end(ticker)
            return cached[1]

    ticker_lock = _get_ticker_lock(ticker)
    with ticker_lock:
        now = time.monotonic()
        with _CACHE_LOCK:
            cached = _MONTHLY_CACHE.get(ticker)
            if cached and (now - cached[0]) < _CACHE_TTL_SEC:
                _MONTHLY_CACHE.move_to_end(ticker)
                return cached[1]

        # Explicit period1=1999-01-01 guarantees true 1mo granularity back to dotcom & GFC eras
        p1 = 915148800
        p2 = int(time.time())
        url = f"https://query1.finance.yahoo.com/v8/finance/chart/{ticker}?period1={p1}&period2={p2}&interval=1mo"
        r = cffi_req.get(url, impersonate="chrome", timeout=15)
        r.raise_for_status()
        data = r.json()
        result = (data.get("chart") or {}).get("result") or []
        if not result:
            return []
        res0 = result[0]
        meta = res0.get("meta") or {}
        ex_tz = _resolve_exchange_tz(meta)
        ts_list = res0.get("timestamp") or []
        quote = ((res0.get("indicators") or {}).get("quote") or [{}])[0]
        adj = ((res0.get("indicators") or {}).get("adjclose") or [{}])[0].get("adjclose")
        closes = adj if (isinstance(adj, list) and len(adj) == len(ts_list)) else (quote.get("close") or [])

        # Convert in exchange-local timezone (prevents KST monthly bars shifting back 1 month)
        current_ym = datetime.now(ex_tz).strftime("%Y-%m")
        by_ym: dict[str, tuple[str, float]] = {}
        for ts, px in zip(ts_list, closes):
            if ts is None or px is None:
                continue
            try:
                val = float(px)
            except (TypeError, ValueError):
                continue
            if val <= 0:
                continue
            dt_local = datetime.fromtimestamp(int(ts), tz=ex_tz)
            ym = dt_local.strftime("%Y-%m")
            # Drop incomplete current calendar month so every returned bar is a completed monthly close
            if ym >= current_ym:
                continue
            by_ym[ym] = (dt_local.strftime("%Y-%m-%d"), round(val, 4))

        series = [by_ym[k] for k in sorted(by_ym.keys())]
        if not series:
            return []

        with _CACHE_LOCK:
            _MONTHLY_CACHE[ticker] = (time.monotonic(), series)
            _MONTHLY_CACHE.move_to_end(ticker)
            while len(_MONTHLY_CACHE) > _CACHE_MAX:
                _MONTHLY_CACHE.popitem(last=False)
        return series
