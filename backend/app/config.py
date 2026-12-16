"""Single source of truth for ValueTemp paths, instruments, and macro registries."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[2]


def _load_local_dotenv() -> None:
    """Load key=value pairs from project .env when not already set in the environment."""
    env_path = PROJECT_ROOT / ".env"
    if not env_path.is_file():
        return
    try:
        for raw in env_path.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            key = k.strip()
            val = v.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = val
    except OSError:
        pass


_load_local_dotenv()

DATA_DIR = Path(os.environ.get("VALUETEMP_DATA_DIR", str(PROJECT_ROOT / "data")))
DB_PATH = Path(os.environ.get("VALUETEMP_DB_PATH", str(DATA_DIR / "market_tracker.db")))
SEEDS_DIR = DATA_DIR / "seeds"
LOCKS_DIR = DATA_DIR / ".locks"
ADMIN_TOKEN_PATH = DATA_DIR / ".admin_token"
FRONTEND_DIST_DIR = PROJECT_ROOT / "frontend" / "dist"

# Optional Cloud Run / GCP & Gemini settings (empty in local mode)
GCS_BUCKET = os.environ.get("VALUETEMP_GCS_BUCKET", "").strip()
GCS_DB_OBJECT = os.environ.get("VALUETEMP_GCS_OBJECT", "market_tracker.db").strip() or "market_tracker.db"
GCP_PROJECT = os.environ.get("VALUETEMP_GCP_PROJECT", "").strip()
GCP_REGION = os.environ.get("VALUETEMP_GCP_REGION", "asia-northeast3").strip() or "asia-northeast3"
PUBLIC_BASE_URL = os.environ.get("VALUETEMP_PUBLIC_URL", "").strip().rstrip("/")
GEMINI_MODEL = os.environ.get("VALUETEMP_GEMINI_MODEL", "gemini-4-hydrogen").strip() or "gemini-4-hydrogen"


@dataclass(frozen=True)
class InstrumentSpec:
    symbol: str
    name: str
    korean_name: str
    market: str
    price_ticker: str
    etf_proxy: str
    sentiment_key: str
    currency: str
    per_methodology: str


@dataclass(frozen=True)
class MacroSpec:
    key: str
    name: str
    korean_name: str
    unit: str
    category: str
    primary_source: str
    ticker: str
    fred_series: str | None
    description: str


INSTRUMENTS: tuple[InstrumentSpec, ...] = (
    InstrumentSpec(
        symbol="SPX",
        name="S&P 500",
        korean_name="미국 대형주 500",
        market="US",
        price_ticker="^GSPC",
        etf_proxy="SPY",
        sentiment_key="CNN_FG",
        currency="USD",
        per_methodology="SPY ETF Trailing TTM (Morningstar weighted harmonic)",
    ),
    InstrumentSpec(
        symbol="NDX",
        name="NASDAQ 100",
        korean_name="미국 기술 대형 100",
        market="US",
        price_ticker="^NDX",
        etf_proxy="QQQ",
        sentiment_key="CNN_FG",
        currency="USD",
        per_methodology="QQQ ETF Trailing TTM (Morningstar weighted harmonic)",
    ),
    InstrumentSpec(
        symbol="SOX",
        name="PHLX Semiconductor",
        korean_name="필라델피아 반도체",
        market="US",
        price_ticker="^SOX",
        etf_proxy="SOXX",
        sentiment_key="CNN_FG",
        currency="USD",
        per_methodology="SOXX ETF Trailing TTM (Morningstar weighted harmonic)",
    ),
    InstrumentSpec(
        symbol="SCHD",
        name="Schwab US Dividend",
        korean_name="미국 배당성장 ETF",
        market="US",
        price_ticker="SCHD",
        etf_proxy="SCHD",
        sentiment_key="CNN_FG",
        currency="USD",
        per_methodology="SCHD ETF Trailing TTM (Morningstar weighted harmonic)",
    ),
    InstrumentSpec(
        symbol="KOSPI",
        name="KOSPI",
        korean_name="한국 유가증권시장",
        market="KR",
        price_ticker="^KS11",
        etf_proxy="KRX:1001",
        sentiment_key="VKOSPI",
        currency="KRW",
        per_methodology="KRX 공식 지수 PER (적자기업 제외, 미로그인 시 직전 연말 기준 추정 병기)",
    ),
    InstrumentSpec(
        symbol="KOSDAQ",
        name="KOSDAQ",
        korean_name="한국 코스닥시장",
        market="KR",
        price_ticker="^KQ11",
        etf_proxy="KRX:2001",
        sentiment_key="VKOSPI",
        currency="KRW",
        per_methodology="KRX 공식 지수 PER (적자기업 제외, 미로그인 시 직전 연말 기준 추정 병기)",
    ),
)

INSTRUMENT_MAP: dict[str, InstrumentSpec] = {item.symbol: item for item in INSTRUMENTS}


MACRO_INDICATORS: tuple[MacroSpec, ...] = (
    MacroSpec(
        key="WTI",
        name="WTI Crude Oil",
        korean_name="WTI 국제유가",
        unit="USD/bbl",
        category="energy",
        primary_source="yahoo",
        ticker="CL=F",
        fred_series="DCOILWTICO",
        description="한국 제조·무역수지와 인플레이션 압력에 직결되는 서부텍사스산 원유 선물",
    ),
    MacroSpec(
        key="USDKRW",
        name="USD/KRW",
        korean_name="원/달러 환율",
        unit="KRW",
        category="fx",
        primary_source="yahoo",
        ticker="KRW=X",
        fred_series="DEXKOUS",
        description="외국인 수급과 KOSPI 저평가 바닥 판별의 핵심 환율 지표",
    ),
    MacroSpec(
        key="US10Y",
        name="US 10Y Treasury",
        korean_name="미국 10년물 금리",
        unit="%",
        category="rates",
        primary_source="yahoo",
        ticker="^TNX",
        fred_series="DGS10",
        description="글로벌 주식 PER 할인율 기준이자 SPX 일드갭(ERP) 산출 분모",
    ),
    MacroSpec(
        key="FEDFUNDS",
        name="US Fed Funds Target",
        korean_name="미국 기준금리",
        unit="%",
        category="rates",
        primary_source="fred",
        ticker="DFEDTARU",
        fred_series="DFEDTARU",
        description="미국 연준(FOMC) 공식 기준금리 상단 (2008-12-16 이전 단일 목표금리 DFEDTAR · 이후 상단 DFEDTARU)",
    ),
    MacroSpec(
        key="HY_OAS",
        name="US High Yield OAS",
        korean_name="하이일드 스프레드",
        unit="%p",
        category="credit",
        primary_source="fred",
        ticker="BAMLH0A0HYM2",
        fred_series="BAMLH0A0HYM2",
        description="채권 시장이 반영하는 신용 위험 및 시스템 공포 지표 (ICE BofA HY OAS)",
    ),
    MacroSpec(
        key="DXY",
        name="US Dollar Index",
        korean_name="달러 인덱스",
        unit="pt",
        category="fx",
        primary_source="yahoo",
        ticker="DX-Y.NYB",
        fred_series="DTWEXBGS",
        description="글로벌 강달러 및 신흥국 자금 유출입 방향을 가늠하는 주요 6개국 통화 바스켓",
    ),
    MacroSpec(
        key="US10Y2Y",
        name="US 10Y-2Y Spread",
        korean_name="미국 장단기 금리차",
        unit="%p",
        category="rates",
        primary_source="fred",
        ticker="T10Y2Y",
        fred_series="T10Y2Y",
        description="경기침체 선행 및 역전 해소 시점의 변동성 경계 지표 (10Y minus 2Y)",
    ),
)

MACRO_MAP: dict[str, MacroSpec] = {item.key: item for item in MACRO_INDICATORS}


@dataclass(frozen=True)
class SectorSpec:
    ticker: str
    name: str
    korean_name: str
    tier: str  # "gics" | "theme"
    parent_sector: str | None
    style: str  # "growth" | "cyclical" | "defensive"
    primary_metric: str  # "per" | "pbr"
    top_holdings: str
    teach_plain: str


SECTORS: tuple[SectorSpec, ...] = (
    # Tier 1: S&P 500 Official 11 GICS Select Sector SPDR ETFs (exact 100% partition, $8B~$110B AUM)
    SectorSpec(
        ticker="XLK",
        name="Information Technology",
        korean_name="정보기술 (IT)",
        tier="gics",
        parent_sector=None,
        style="growth",
        primary_metric="per",
        top_holdings="AAPL · MSFT · NVDA",
        teach_plain="S&P 500 시총 비중이 가장 큰 핵심 성장 엔진입니다. 소프트웨어·반도체·하드웨어가 모여 있어 장기 금리가 내릴 때 선행 PER 확장이 가장 강하게 나타납니다.",
    ),
    SectorSpec(
        ticker="XLC",
        name="Communication Services",
        korean_name="커뮤니케이션 (통신·미디어)",
        tier="gics",
        parent_sector=None,
        style="growth",
        primary_metric="per",
        top_holdings="META · GOOGL · NFLX",
        teach_plain="빅테크 디지털 광고·스트리밍 플랫폼과 전통 통신사가 섞여 있습니다. 광고 경기와 AI 투자 효율에 민감하며 빅테크 대비 상대적으로 낮은 PER을 유지하는 경우가 많습니다.",
    ),
    SectorSpec(
        ticker="XLF",
        name="Financials",
        korean_name="금융",
        tier="gics",
        parent_sector=None,
        style="cyclical",
        primary_metric="pbr",
        top_holdings="BRK.B · JPM · V",
        teach_plain="대형 은행·보험·결제 네트워크가 중심입니다. 장단기 금리차가 플러스로 넓어지고 경기 침체 우려가 낮을 때 수익성이 개선되며, PER과 PBR을 함께 보는 것이 정석입니다.",
    ),
    SectorSpec(
        ticker="XLV",
        name="Health Care",
        korean_name="헬스케어 (제약·의료)",
        tier="gics",
        parent_sector=None,
        style="defensive",
        primary_metric="per",
        top_holdings="LLY · UNH · JNJ",
        teach_plain="신약·의료기기·보험으로 구성된 대표 경기방어 섹터입니다. 경기가 둔화돼도 의료 수요가 유지되지만, 미국 약가 규제나 신약 임상 결과에 따라 밸류에이션이 출렁입니다.",
    ),
    SectorSpec(
        ticker="XLY",
        name="Consumer Discretionary",
        korean_name="경기소비재 (이커머스·자동차)",
        tier="gics",
        parent_sector=None,
        style="cyclical",
        primary_metric="per",
        top_holdings="AMZN · TSLA · HD",
        teach_plain="소비자 지갑이 넉넉할 때 잘 팔리는 이커머스·자동차·주택유통·외식 기업들입니다. 고용과 금리, 소비 심리에 민감하게 움직입니다.",
    ),
    SectorSpec(
        ticker="XLP",
        name="Consumer Staples",
        korean_name="필수소비재 (생활·식품·뷰티)",
        tier="gics",
        parent_sector=None,
        style="defensive",
        primary_metric="per",
        top_holdings="COST · WMT · PG",
        teach_plain="식품·마트·생활용품·퍼스널케어(뷰티) 등 불황에도 꼭 사야 하는 기업들입니다. 하락장 방어력이 좋지만, 금리가 높아지면 배당 매력이 줄어 밸류에이션이 눌릴 수 있습니다.",
    ),
    SectorSpec(
        ticker="XLI",
        name="Industrials",
        korean_name="산업재 (기계·항공·인프라)",
        tier="gics",
        parent_sector=None,
        style="cyclical",
        primary_metric="per",
        top_holdings="GE · CAT · RTX",
        teach_plain="전력기기·건설기계·항공우주·물류 기업들입니다. 제조업 리쇼어링, AI 데이터센터 인프라 투자, 국방 예산 확대의 직접 수혜를 받습니다.",
    ),
    SectorSpec(
        ticker="XLE",
        name="Energy",
        korean_name="에너지 (정유·가스)",
        tier="gics",
        parent_sector=None,
        style="cyclical",
        primary_metric="pbr",
        top_holdings="XOM · CVX · COP",
        teach_plain="WTI 국제유가와 천연가스 가격에 실적이 직결되는 대표적인 시클리컬 섹터입니다. 유가가 급등하면 이익이 폭발해 PER이 낮아 보이므로 PBR과 배당·자사주 환원을 같이 봐야 합니다.",
    ),
    SectorSpec(
        ticker="XLB",
        name="Materials",
        korean_name="소재 (화학·금속·광업)",
        tier="gics",
        parent_sector=None,
        style="cyclical",
        primary_metric="pbr",
        top_holdings="LIN · SHW · FCX",
        teach_plain="산업용 가스·특수화학·구리·금 광산 기업들입니다. 글로벌 제조업 경기와 중국 부양책, 달러 약세 여부에 민감하게 반응합니다.",
    ),
    SectorSpec(
        ticker="XLRE",
        name="Real Estate",
        korean_name="부동산 (리츠)",
        tier="gics",
        parent_sector=None,
        style="defensive",
        primary_metric="pbr",
        top_holdings="PLD · AMT · EQIX",
        teach_plain="물류창고·통신타워·데이터센터 리츠가 주력입니다. 감가상각 때문에 회계상 PER이 높게 나오므로 PER보다 PBR과 미국 10년물 국채금리 방향을 함께 보는 것이 정확합니다.",
    ),
    SectorSpec(
        ticker="XLU",
        name="Utilities",
        korean_name="유틸리티 (전력·수도)",
        tier="gics",
        parent_sector=None,
        style="defensive",
        primary_metric="per",
        top_holdings="NEE · SO · CEG",
        teach_plain="전력·가스·수도 공급 기업으로 전통적인 배당 방어주였으나, 최근 AI 데이터센터 전력 수요 급증으로 성장성이 더해졌습니다. 채권금리 하락 시 강세를 보입니다.",
    ),
    # Tier 2: Largest-AUM Major Sub-Industry Theme ETFs ($2.1B~$60.1B AUM)
    SectorSpec(
        ticker="SMH",
        name="Semiconductors",
        korean_name="반도체 (시총 1위)",
        tier="theme",
        parent_sector="XLK",
        style="cyclical",
        primary_metric="per",
        top_holdings="NVDA · TSM · AVGO",
        teach_plain="운용자산 최대 규모($60B+) 반도체 대표 ETF입니다. AI GPU·파운드리·장비 핵심주가 집중되어 있으며, 이익 호황기에는 피크아웃 우려로 선행 PER이 낮아지는 경향이 있습니다.",
    ),
    SectorSpec(
        ticker="CIBR",
        name="Cybersecurity",
        korean_name="사이버보안",
        tier="theme",
        parent_sector="XLK",
        style="growth",
        primary_metric="per",
        top_holdings="CRWD · PANW · CSCO",
        teach_plain="기업 클라우드·네트워크 보안 1위 테마 ETF($18B+)입니다. 보안 예산은 불황에도 줄이기 어려운 구독형 매출 구조라 높은 선행 PER 프리미엄을 받는 편입니다.",
    ),
    SectorSpec(
        ticker="IGV",
        name="Software",
        korean_name="소프트웨어 (SaaS)",
        tier="theme",
        parent_sector="XLK",
        style="growth",
        primary_metric="per",
        top_holdings="MSFT · ORCL · CRM",
        teach_plain="미국 대형 소프트웨어·클라우드 대표 ETF($12B+)입니다. 매출총이익률이 높고 반복 매출이 강하지만, 장기 금리 상승이나 AI 에이전트 대체 우려가 나오면 멀티플 조정이 큽니다.",
    ),
    SectorSpec(
        ticker="ITA",
        name="Aerospace & Defense",
        korean_name="항공우주·방산",
        tier="theme",
        parent_sector="XLI",
        style="cyclical",
        primary_metric="per",
        top_holdings="GE · RTX · LMT",
        teach_plain="미국 핵심 방산·항공엔진 대표 ETF($11.7B+)입니다. 지정학적 긴장과 글로벌 국방비 증액 사이클에서 장기 수주잔고가 늘어나는 특징이 있습니다.",
    ),
    SectorSpec(
        ticker="IBB",
        name="Biotechnology",
        korean_name="바이오테크 (대형주)",
        tier="theme",
        parent_sector="XLV",
        style="growth",
        primary_metric="per",
        top_holdings="GILD · AMGN · VRTX",
        teach_plain="시총가중 대형 바이오 대표 ETF($11.6B+)입니다. 적자 소형주 중심인 XBI와 달리 현금창출력이 검증된 대형 바이오 비중이 높아 선행 PER 비교가 안정적입니다.",
    ),
    SectorSpec(
        ticker="AIQ",
        name="AI & Big Tech",
        korean_name="AI · 빅데이터",
        tier="theme",
        parent_sector="XLK",
        style="growth",
        primary_metric="per",
        top_holdings="NVDA · GOOGL · META",
        teach_plain="AI 인프라와 활용 플랫폼 대형주를 아우르는 최대 AI 테마 ETF($9.1B+)입니다. 기술주와 커뮤니케이션 대형주의 AI 수익화 기대를 함께 반영합니다.",
    ),
    SectorSpec(
        ticker="KRE",
        name="Regional Banks",
        korean_name="미국 지역은행",
        tier="theme",
        parent_sector="XLF",
        style="cyclical",
        primary_metric="pbr",
        top_holdings="MTB · TFC · CFG",
        teach_plain="미국 중소·지역은행 대표 ETF($4.0B+)입니다. 상업용 부동산 신용 위험과 예금 금리, 장단기 금리차에 가장 민감해 PBR 1배 부근이 역사적 안전마진 기준으로 자주 쓰입니다.",
    ),
    SectorSpec(
        ticker="ITB",
        name="Home Construction",
        korean_name="미국 주택건설",
        tier="theme",
        parent_sector="XLY",
        style="cyclical",
        primary_metric="per",
        top_holdings="DHI · LEN · PHM",
        teach_plain="미국 주택건설사 시총 1위 ETF($2.1B+)입니다. 미국 10년물 국채금리와 모기지 금리가 내려갈 때 가장 빠르게 반등하는 대표적인 금리 민감 경기순환 테마입니다.",
    ),
)

SECTOR_MAP: dict[str, SectorSpec] = {item.ticker: item for item in SECTORS}
