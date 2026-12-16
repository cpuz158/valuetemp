"""SQLite WAL connection manager and schema initialization."""

from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

from .config import DB_PATH, INSTRUMENTS, MACRO_INDICATORS

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS instruments (
    symbol          TEXT PRIMARY KEY,
    name            TEXT NOT NULL,
    korean_name     TEXT NOT NULL,
    market          TEXT NOT NULL,
    price_ticker    TEXT NOT NULL,
    etf_proxy       TEXT,
    sentiment_key   TEXT NOT NULL,
    currency        TEXT NOT NULL,
    per_methodology TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS daily_prices (
    symbol     TEXT NOT NULL REFERENCES instruments(symbol),
    trade_date TEXT NOT NULL,
    open       REAL,
    high       REAL,
    low        REAL,
    close      REAL NOT NULL,
    volume     REAL,
    source     TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (symbol, trade_date)
);

CREATE TABLE IF NOT EXISTS annual_valuations (
    symbol      TEXT NOT NULL REFERENCES instruments(symbol),
    year        INTEGER NOT NULL,
    as_of_date  TEXT NOT NULL,
    close_price REAL,
    per_ttm     REAL,
    pbr         REAL,
    source      TEXT NOT NULL,
    source_url  TEXT,
    is_verified INTEGER NOT NULL DEFAULT 1,
    updated_at  TEXT NOT NULL,
    PRIMARY KEY (symbol, year)
);

CREATE TABLE IF NOT EXISTS daily_valuations (
    symbol           TEXT NOT NULL REFERENCES instruments(symbol),
    trade_date       TEXT NOT NULL,
    per_ttm          REAL,
    pbr              REAL,
    per_forward      REAL,
    per_forward_alt  REAL,
    per_forward_meta TEXT,
    source           TEXT NOT NULL,
    updated_at       TEXT NOT NULL,
    PRIMARY KEY (symbol, trade_date)
);

CREATE TABLE IF NOT EXISTS sentiment_series (
    indicator  TEXT NOT NULL,
    trade_date TEXT NOT NULL,
    value      REAL NOT NULL,
    label      TEXT,
    source     TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (indicator, trade_date)
);

CREATE TABLE IF NOT EXISTS macro_indicators (
    key            TEXT PRIMARY KEY,
    name           TEXT NOT NULL,
    korean_name    TEXT NOT NULL,
    unit           TEXT NOT NULL,
    category       TEXT NOT NULL,
    primary_source TEXT NOT NULL,
    ticker         TEXT NOT NULL,
    fred_series    TEXT,
    description    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS macro_series (
    indicator_key TEXT NOT NULL REFERENCES macro_indicators(key),
    trade_date    TEXT NOT NULL,
    value         REAL NOT NULL,
    source        TEXT NOT NULL,
    updated_at    TEXT NOT NULL,
    PRIMARY KEY (indicator_key, trade_date)
);

CREATE TABLE IF NOT EXISTS sync_runs (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    job_name       TEXT NOT NULL,
    market         TEXT NOT NULL,
    trigger_source TEXT NOT NULL DEFAULT 'cli',
    started_at     TEXT NOT NULL,
    finished_at    TEXT,
    status         TEXT NOT NULL,
    rows_upserted  INTEGER DEFAULT 0,
    detail_json    TEXT,
    error_message  TEXT
);

CREATE TABLE IF NOT EXISTS sync_run_logs (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id  INTEGER NOT NULL REFERENCES sync_runs(id) ON DELETE CASCADE,
    ts      TEXT NOT NULL,
    level   TEXT NOT NULL,
    source  TEXT NOT NULL,
    message TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pipeline_schedules (
    job_key          TEXT PRIMARY KEY,
    mode_group       TEXT NOT NULL,
    name             TEXT NOT NULL,
    scope_desc       TEXT NOT NULL,
    market           TEXT NOT NULL,
    enabled          INTEGER NOT NULL DEFAULT 1,
    days_csv         TEXT NOT NULL,
    run_time_kst     TEXT NOT NULL,
    cron_expr        TEXT NOT NULL,
    gcp_job_name     TEXT NOT NULL,
    last_gcp_sync_at TEXT,
    updated_at       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sector_snapshots (
    ticker           TEXT NOT NULL,
    trade_date       TEXT NOT NULL,
    close            REAL,
    change_1d_pct    REAL,
    ret_1m_pct       REAL,
    ret_3m_pct       REAL,
    ret_ytd_pct      REAL,
    drawdown_52w_pct REAL,
    per_ttm          REAL,
    per_forward        REAL,
    pbr                REAL,
    aum_b              REAL,
    dividend_yield_pct REAL,
    sparkline_json     TEXT,
    source             TEXT NOT NULL,
    updated_at         TEXT NOT NULL,
    PRIMARY KEY (ticker, trade_date)
);

CREATE TABLE IF NOT EXISTS econ_series (
    series_id  TEXT NOT NULL,
    obs_date   TEXT NOT NULL,
    value      REAL NOT NULL,
    source     TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (series_id, obs_date)
);

CREATE TABLE IF NOT EXISTS fed_communications (
    guid                TEXT PRIMARY KEY,
    kind                TEXT NOT NULL,
    published_at        TEXT NOT NULL,
    speaker_en          TEXT NOT NULL,
    speaker_ko          TEXT NOT NULL,
    role_ko             TEXT NOT NULL,
    stance              TEXT NOT NULL,
    stance_ko           TEXT NOT NULL,
    title_en            TEXT NOT NULL,
    title_ko            TEXT NOT NULL,
    summary_ko          TEXT NOT NULL,
    stock_positive_ko   TEXT NOT NULL,
    stock_negative_ko   TEXT NOT NULL,
    tone                TEXT NOT NULL,
    is_policy_relevant  INTEGER NOT NULL DEFAULT 1,
    diff_from_prev_json TEXT,
    url                 TEXT NOT NULL,
    model_used          TEXT NOT NULL,
    fetched_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS econ_calendar (
    event_key  TEXT PRIMARY KEY,
    category   TEXT NOT NULL,
    region     TEXT NOT NULL,
    us_date    TEXT NOT NULL,
    kst_date   TEXT NOT NULL,
    kst_label  TEXT NOT NULL,
    title_ko   TEXT NOT NULL,
    note       TEXT NOT NULL,
    has_sep    INTEGER NOT NULL DEFAULT 0,
    source_url TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_prices_symbol_date ON daily_prices(symbol, trade_date DESC);
CREATE INDEX IF NOT EXISTS idx_val_symbol_date    ON daily_valuations(symbol, trade_date DESC);
CREATE INDEX IF NOT EXISTS idx_sent_ind_date      ON sentiment_series(indicator, trade_date DESC);
CREATE INDEX IF NOT EXISTS idx_macro_key_date     ON macro_series(indicator_key, trade_date DESC);
CREATE INDEX IF NOT EXISTS idx_run_logs_run_id    ON sync_run_logs(run_id, id ASC);
CREATE INDEX IF NOT EXISTS idx_sector_ticker_date ON sector_snapshots(ticker, trade_date DESC);
CREATE INDEX IF NOT EXISTS idx_econ_series_date   ON econ_series(series_id, obs_date DESC);
CREATE INDEX IF NOT EXISTS idx_fed_comm_pub       ON fed_communications(published_at DESC);
CREATE INDEX IF NOT EXISTS idx_econ_cal_kst       ON econ_calendar(kst_date ASC);
"""


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def get_connection(db_path: Path | None = None) -> sqlite3.Connection:
    path = db_path or DB_PATH
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), timeout=30.0, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout = 5000;")
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA synchronous = NORMAL;")
    return conn


@contextmanager
def write_transaction(conn: sqlite3.Connection) -> Iterator[sqlite3.Connection]:
    conn.execute("BEGIN IMMEDIATE;")
    try:
        yield conn
        conn.execute("COMMIT;")
    except Exception:
        conn.execute("ROLLBACK;")
        raise


def _migrate_schema(conn: sqlite3.Connection) -> None:
    """Idempotently add newly introduced columns to existing SQLite databases."""
    migrations = {
        "daily_valuations": [
            ("per_forward", "REAL"),
            ("per_forward_alt", "REAL"),
            ("per_forward_meta", "TEXT"),
        ],
        "sector_snapshots": [
            ("dividend_yield_pct", "REAL"),
            ("sparkline_json", "TEXT"),
        ],
    }
    pending: list[tuple[str, str, str]] = []
    for table, additions in migrations.items():
        cols = {row["name"] for row in conn.execute(f"PRAGMA table_info({table})").fetchall()}
        for name, col_type in additions:
            if name not in cols:
                pending.append((table, name, col_type))
    if not pending:
        return
    with write_transaction(conn):
        for table, name, col_type in pending:
            conn.execute(f"ALTER TABLE {table} ADD COLUMN {name} {col_type}")


def init_db(db_path: Path | None = None) -> Path:
    path = db_path or DB_PATH
    conn = get_connection(path)
    try:
        conn.execute("PRAGMA journal_mode = WAL;")
        conn.executescript(SCHEMA_SQL)
        _migrate_schema(conn)
        with write_transaction(conn):
            conn.executemany(
                """
                INSERT INTO instruments (
                    symbol, name, korean_name, market, price_ticker,
                    etf_proxy, sentiment_key, currency, per_methodology
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(symbol) DO UPDATE SET
                    name = excluded.name,
                    korean_name = excluded.korean_name,
                    market = excluded.market,
                    price_ticker = excluded.price_ticker,
                    etf_proxy = excluded.etf_proxy,
                    sentiment_key = excluded.sentiment_key,
                    currency = excluded.currency,
                    per_methodology = excluded.per_methodology
                """,
                [
                    (
                        i.symbol,
                        i.name,
                        i.korean_name,
                        i.market,
                        i.price_ticker,
                        i.etf_proxy,
                        i.sentiment_key,
                        i.currency,
                        i.per_methodology,
                    )
                    for i in INSTRUMENTS
                ],
            )
            conn.executemany(
                """
                INSERT INTO macro_indicators (
                    key, name, korean_name, unit, category,
                    primary_source, ticker, fred_series, description
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET
                    name = excluded.name,
                    korean_name = excluded.korean_name,
                    unit = excluded.unit,
                    category = excluded.category,
                    primary_source = excluded.primary_source,
                    ticker = excluded.ticker,
                    fred_series = excluded.fred_series,
                    description = excluded.description
                """,
                [
                    (
                        m.key,
                        m.name,
                        m.korean_name,
                        m.unit,
                        m.category,
                        m.primary_source,
                        m.ticker,
                        m.fred_series,
                        m.description,
                    )
                    for m in MACRO_INDICATORS
                ],
            )
            now = utc_now_iso()
            default_schedules = [
                (
                    "sync_all_daily",
                    "once",
                    "전체 통합 일간 배치 (US + KR + 매크로)",
                    "미국 4개 지수 · 한국 2개 지수 · 선행 PER · CNN F&G · VKOSPI · FRED 7종 + GCS 백업",
                    "all",
                    1,
                    "2,3,4,5,6",
                    "07:40",
                    "40 7 * * 2-6",
                    "valuetemp-daily-all",
                    None,
                    now,
                ),
                (
                    "weekly_audit_once",
                    "once",
                    "연말 확정 승격 · 주간 무결성 점검",
                    "누락 영업일 5일 롤링 보정 · 직전 연도 12월 말일 TTM 자동 승격",
                    "all",
                    1,
                    "6",
                    "09:00",
                    "0 9 * * 6",
                    "valuetemp-weekly-audit",
                    None,
                    now,
                ),
                (
                    "sync_kr_daily",
                    "twice",
                    "한국장 마감 배치 (KR)",
                    "KOSPI · KOSDAQ 가격 · 네이버 컨센서스 선행 PER · VKOSPI + GCS 백업",
                    "kr",
                    1,
                    "1,2,3,4,5",
                    "16:15",
                    "15 16 * * 1-5",
                    "valuetemp-daily-kr",
                    None,
                    now,
                ),
                (
                    "sync_us_daily",
                    "twice",
                    "미국장 마감 배치 (US + 매크로)",
                    "SPX · NDX · SOX · SCHD · StockAnalysis 선행 PER · CNN F&G · FRED 7종 + GCS 백업",
                    "us",
                    1,
                    "2,3,4,5,6",
                    "07:35",
                    "35 7 * * 2-6",
                    "valuetemp-daily-us",
                    None,
                    now,
                ),
                (
                    "weekly_audit_twice",
                    "twice",
                    "연말 확정 승격 · 주간 무결성 점검",
                    "누락 영업일 보정 · 연말 확정치 승격",
                    "all",
                    0,
                    "6",
                    "09:00",
                    "0 9 * * 6",
                    "valuetemp-weekly-audit",
                    None,
                    now,
                ),
            ]
            conn.executemany(
                """
                INSERT OR IGNORE INTO pipeline_schedules (
                    job_key, mode_group, name, scope_desc, market, enabled,
                    days_csv, run_time_kst, cron_expr, gcp_job_name, last_gcp_sync_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                default_schedules,
            )
            conn.execute(
                """
                INSERT OR IGNORE INTO app_settings (key, value, updated_at)
                VALUES ('schedule_mode', 'once', ?)
                """,
                (now,),
            )
    finally:
        conn.close()
    return path
