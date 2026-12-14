# ValueTemp

> **"지금 이 지수는 과거 10년 대비 싼가, 비싼가? 시장은 공포 구간인가, 탐욕 구간인가? 거시환경과 섹터 순환은 어디로 기울고 있는가?"**

**ValueTemp**는 미국·한국 대표 지수 6종, 핵심 매크로 7종, 시장 심리 지표 2종, 그리고 S&P 500 19개 산업 섹터·테마 ETF의 밸류에이션과 시장 온도를 한 화면에서 입체적으로 분석하는 셀프호스트·Cloud Run 경량 웹 애플리케이션입니다.

![ValueTemp 한눈에 보기](docs/valuetemp-overview-sketch.jpg)

---

## 주요 기능

### 1. 지수 × 매크로 · 심리 자유 중첩 분석 (메인 탭)
- **첫 화면 기본 구성**: `S&P 500 (SPX)` + `NASDAQ 100 (NDX)` 정규화(`Base = 100`) 비교로 깔끔하게 시작하며, 매크로·심리지표는 **0개부터 여러 개까지** 클릭 한 번으로 자유롭게 켜고 끌 수 있습니다.
- **매크로 7종 위험·안전 구간 음영 및 상태 배지**: WTI 국제유가, 원/달러 환율, 미국 10년물 국채금리, 하이일드 스프레드(`HY_OAS`), 달러 인덱스(`DXY`), 장단기 금리차(`10Y-2Y`), 미국 기준금리(`FEDFUNDS`)의 위험·안전 구간을 정의해 단독 선택 시 차트 배경 음영을 표시하고, 상단 타일에 `위험` / `안전` 배지를 상시 노출합니다.
- **현행 적정가 곡선 · `+12M` 선행 목표 레인지 · ROE 보정 PBR**:
  - 연도별 EPS/BPS 앵커를 일간 보간한 **동적 적정가 곡선**과 우측 `+12M` 보수·중립·강세 목표 범위를 함께 표시합니다.
  - `PER` / `PBR` 원클릭 전환과 `최근 가중(EWMA 10Y)` · `5년 중앙값` · `10년 중앙값` · `10년 평균` 4개 비교 기준을 지원합니다.
  - `3M | 6M | 1Y | 3Y | 5Y | 10Y | ALL(1999~)` 기간 전환, `선 | 점도표 | 점+추세` 그래프 형태, 6대 역사적 위기 구간(2000 닷컴버블 ~ 2026 이란전쟁) 바로가기, 로그 축, VKOSPI 축 반전을 제공합니다.

### 2. 연말 10년 밸류에이션 · 금리보정 일드갭 · 공포 백테스트
- 2016년 말~2025년 말 확정치와 현재(Live) PER · PBR · 일드갭(`100/PER - 미국 10년물 금리`)을 `±1σ` 밴드와 함께 시각화합니다.
- 과거 공포 구간(`CNN F&G ≤ 25` 또는 `VKOSPI ≥ 28`, 20영업일 쿨다운) 진입 후 **6개월·12개월 실제 평균 수익률과 승률**을 자동 백테스트해 보여줍니다.

### 3. 4사분면 매트릭스 · 현행→선행 할인 덤벨 · 종합 스코어카드
- 6개 지수의 밸류에이션 위치(`Z-Score` / `% 괴리율`)와 시장 심리 위치를 4사분면에 배치하고, 현행 TTM PER에서 선행 12M PER로의 할인·할증 변화를 덤벨 차트로 비교합니다.

### 4. S&P 500 산업 섹터 분석 (19종 메이저 ETF)
- 운용자산(AUM) 1위 메이저 티커 기준 **공식 GICS 11대 Select Sector SPDR**(`XLK`, `XLF`, `XLV`, `XLE`, `XLI`, `XLU`, `XLY`, `XLC`, `XLP`, `XLRE`, `XLB`)과 **세부 메이저 테마 8종**(`SMH`, `CIBR`, `IGV`, `ITA`, `IBB`, `AIQ`, `KRE`, `ITB`)을 분석합니다.
- **밸류에이션 온도계**, **로테이션 4사분면 매트릭스**(`1M | 3M | YTD` vs SPY 상대강도), **실시간 매크로-섹터 우호/부담 매칭**, 정렬 가능한 스코어카드, 클릭 시 중앙 상세 모달(`최근 1년 vs SPY` 미니 차트 포함)을 제공합니다.

### 5. 투명한 기준 공개 · 변경사항 · 관리자 콘솔
- **`적정가 기준` 모달**: 현행 PER, `+12M` 선행 보정 계수, ROE 보정 정당 PBR, 매크로 7종 위험·안전 기준표를 앱 안에서 바로 확인할 수 있습니다.
- **`변경사항` 메뉴**: [changes.md](changes.md)를 파싱해 버전별 업데이트 내역을 인앱 모달로 제공합니다.
- **관리자 콘솔 (`/admin`)**: 1클릭 토큰 매직 링크(`HttpOnly` HMAC 서명 쿠키) 인증, 5종 파이프라인 헬스체크, Cloud Scheduler 주기 편집, 수동 실행 및 단계별 실행 로그 뷰어를 제공합니다.
- **Kyoto Cedar & Sumi 디자인 시스템**: 월별 일출·일몰 시각에 따른 자동 라이트/다크 전환, 데스크톱·모바일(`390px`) 반응형, URL 상태 공유(`링크 복사`), 개인 관심 임계치 설정을 지원합니다.

---

## 대상 데이터 및 수집 소스 (100% 무료 공개 소스)

| 영역 | 대상 | 수집 소스 |
| :--- | :--- | :--- |
| **미국 4개 지수** | `SPX`, `NDX`, `SOX`, `SCHD` | 가격 `yfinance` · 확정/선행 PER 동일 소스 `StockAnalysis` · PBR `yfinance` · 10년 말일 시드 CSV |
| **한국 2개 지수** | `KOSPI`, `KOSDAQ` | 가격 `yfinance` · 선행/실측 TTM PER `네이버 금융` 시총가중 조화평균(지주사 중복 제외·적자/흑자 정렬) · 당기 유보이익 반영 PBR |
| **시장 심리 2종** | `CNN Fear & Greed`, `VKOSPI` | CNN DataViz API + 공개 아카이브 CSV · Investing.com(`VKOSPI`) |
| **핵심 매크로 7종** | `WTI`, `USDKRW`, `US10Y`, `HY_OAS`, `DXY`, `US10Y2Y`, `FEDFUNDS` | FRED 공식 시계열(`DFEDTAR`+`DFEDTARU` FOMC 상단 포함) + `yfinance` 보완 |
| **S&P 500 섹터 19종** | GICS 11종 + 메이저 테마 8종 (`+ SPY`) | `StockAnalysis` + `yfinance` + 5Y/10Y 벤치마크 시드 CSV |

---

## 적정가 산출 기준 요약

1. **현행 PER 적정가**: `현재가 × (선택 기준선 PER ÷ 현재 확정 TTM PER)` (기본 기준선: `최근 가중 EWMA 10Y`, 감쇠 `0.75`)
2. **`+12M` 선행 목표 레인지**:
   - **미국 4종 · 코스닥 · 코스피 비반도체**: `현행 적정가 × (1 + clamp(이익성장률 × 보수계수, -15%, 상한))`을 중립값으로 삼고 `±8%`(보수·강세) 표시
     - 보수계수 / 상한: `SPX` 45%(`+14%`), `NDX` 45%(`+18%`), `SOX` 30%(`+22%`), `SCHD` 35%(`+10%`), `KOSDAQ` 70%(`+15%`)
   - **코스피 (`시총상위` · `삼전·하닉 편중`)**: 반도체 사이클 피크아웃 특성을 반영한 증권가 타깃 배수(`6.0~8.5배` / `5.0~7.0배`) 적용
3. **ROE 보정 정당 PBR**: `정당 PBR = 기준 PBR × clamp(√(현재 ROE ÷ 기준 ROE), 0.75, 1.45)` (한국 지수는 당해 경과 유보이익을 BPS에 가산)

---

## 기술 스택 & 디렉터리 구조

- **Backend & ETL**: Python 3.12, FastAPI, Uvicorn, SQLite 3 (`WAL` + `BEGIN IMMEDIATE` + `fcntl.flock`), `httpx`, `curl_cffi`, `yfinance`, `pandas`, `numpy`
- **Frontend**: Vanilla TypeScript-free SPA (HTML / CSS / JS), Apache ECharts 5.6 (FastAPI 정적 서빙, 단일 프로세스 실행)
- **Cloud Ops (선택)**: Docker, Google Cloud Run (`--max-instances=1`), Google Cloud Storage (SQLite `VACUUM INTO` 스냅샷 영속화), Cloud Scheduler

```text
valuetemp/
├── backend/
│   ├── app/
│   │   ├── main.py                # FastAPI 진입점 + 정적 SPA 서빙
│   │   ├── config.py              # 지수·매크로·섹터 단일 정의 레지스트리
│   │   ├── db.py                  # SQLite WAL 스키마 및 마이그레이션
│   │   ├── providers/             # yahoo.py, kr_forward.py, macro.py, cnn_fg.py, vkospi.py, sectors.py
│   │   ├── services/              # analytics.py, sync_service.py, cloud_ops.py
│   │   └── routers/               # overview, series, valuations, sectors, sync, changelog, admin
│   ├── cli.py                     # backfill | sync | verify-seeds | status | admin-link
│   ├── requirements.txt
│   └── tests/                     # pytest 23개 단위·API·보안 회귀 테스트
├── frontend/dist/                 # index.html, admin.html, manifest.json, assets/{styles.css,charts.js,app.js}
├── data/seeds/                    # 10개년 연말 밸류에이션·CNN F&G·섹터 벤치마크 시드 CSV
├── docs/                          # 아키텍처 스케치 다이어그램
├── scripts/                       # start_server.sh, install_scheduler.sh, uninstall_scheduler.sh
├── Dockerfile
├── Makefile
├── DESIGN.md                      # Kyoto Cedar & Sumi 디자인 시스템 명세
└── changes.md                     # 버전별 변경 이력 (인앱 '변경사항' 메뉴 연동)
```

---

## 로컬 실행 방법 (Quickstart)

### 1. 환경 구성 및 초기 데이터 적재
```bash
git clone https://github.com/cpuz158/valuetemp.git
cd valuetemp

# Python 3.12 가상환경 생성 및 패키지 설치 (uv 또는 python3 -m venv 사용)
make setup
# 또는: python3 -m venv .venv && .venv/bin/pip install -r backend/requirements.txt

# 시드 검증 및 초기 백필 + 최신 시황 동기화
make verify-seeds
make backfill
make sync
```

### 2. 서버 실행 및 테스트
```bash
# 포그라운드 실행 (http://127.0.0.1:8000)
make serve

# 백그라운드 분리 실행 (종료: make stop-bg)
bash scripts/start_server.sh

# 관리자 1클릭 매직 링크 확인
make admin-link

# 전체 테스트 실행 (23개 단위·API·보안 테스트)
make test
```

---

## GCP Cloud Run 배포 가이드 (선택)

단일 SQLite 파일을 유지하면서 서버리스로 운영하려면 GCS 버킷과 Cloud Scheduler를 함께 연결합니다.

```bash
# 1. GCS 버킷 생성 및 초기 SQLite 스냅샷 업로드
gcloud storage buckets create gs://<YOUR_BUCKET> --location=asia-northeast3 --project=<YOUR_PROJECT>
python3 -c "import sqlite3; c=sqlite3.connect('data/market_tracker.db'); c.execute(\"VACUUM INTO '/tmp/snap.db'\"); c.close()"
gcloud storage cp /tmp/snap.db gs://<YOUR_BUCKET>/market_tracker.db --project=<YOUR_PROJECT>

# 2. Cloud Run 배포 (SQLite 단일 라이터 안전을 위해 --max-instances=1 권장)
gcloud run deploy valuetemp \
  --source . \
  --project=<YOUR_PROJECT> \
  --region=asia-northeast3 \
  --max-instances=1 \
  --set-env-vars="VALUETEMP_GCS_BUCKET=<YOUR_BUCKET>,VALUETEMP_GCP_PROJECT=<YOUR_PROJECT>,VALUETEMP_GCP_REGION=asia-northeast3,VALUETEMP_ADMIN_TOKEN=<STRONG_TOKEN>,VALUETEMP_PUBLIC_URL=https://<YOUR_RUN_URL>" \
  --allow-unauthenticated
```

- 컨테이너 콜드 스타트 시 GCS에서 최신 `market_tracker.db`를 자동 복원하고, 매 배치 완료 직후 `VACUUM INTO` 클린 스냅샷을 GCS에 자동 백업합니다.
- Cloud Scheduler에서 매일 장 마감 후 `POST /api/admin/run?market=all&mode=blocking&trigger=cloud_scheduler` (`X-Admin-Token` 헤더 포함)를 호출하면 무인으로 매일 데이터가 갱신됩니다.

---

## 변경 이력 및 디자인 문서

- 주요 업데이트 내역: [changes.md](changes.md)
- 디자인 시스템 명세: [DESIGN.md](DESIGN.md)
