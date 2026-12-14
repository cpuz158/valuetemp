"""Seed CSV loader and validator for 10Y annual valuations and CNN F&G archive."""

from __future__ import annotations

import csv
from pathlib import Path

from ..config import INSTRUMENT_MAP, SEEDS_DIR
from . import AnnualValuationRow, SentimentRow


def load_annual_seed_csv(csv_path: Path) -> list[AnnualValuationRow]:
    if not csv_path.exists():
        return []
    rows: list[AnnualValuationRow] = []
    with csv_path.open("r", encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        for rec in reader:
            sym = (rec.get("symbol") or "").strip()
            if not sym:
                continue
            year = int(rec["year"])
            as_of = rec["as_of_date"].strip()
            per_str = (rec.get("per_ttm") or "").strip()
            pbr_str = (rec.get("pbr") or "").strip()
            rows.append(
                AnnualValuationRow(
                    symbol=sym,
                    year=year,
                    as_of_date=as_of,
                    close_price=None,
                    per_ttm=float(per_str) if per_str else None,
                    pbr=float(pbr_str) if pbr_str else None,
                    source=(rec.get("source") or "seed_csv").strip(),
                    source_url=(rec.get("source_url") or "").strip() or None,
                    is_verified=int(rec.get("is_verified") or 1),
                )
            )
    return rows


def load_cnn_fg_archive(csv_path: Path) -> list[SentimentRow]:
    if not csv_path.exists():
        return []
    rows: list[SentimentRow] = []
    with csv_path.open("r", encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        for rec in reader:
            dt = (rec.get("trade_date") or "").strip()
            val_s = (rec.get("value") or "").strip()
            if not dt or not val_s:
                continue
            rows.append(
                SentimentRow(
                    indicator="CNN_FG",
                    trade_date=dt,
                    value=float(val_s),
                    label=(rec.get("label") or "").strip(),
                    source=(rec.get("source") or "seed_cnn_fg_archive").strip(),
                )
            )
    return rows


def verify_seeds(seeds_dir: Path | None = None) -> list[str]:
    """Return a list of validation errors across all seed CSV files (empty = valid)."""
    base = seeds_dir or SEEDS_DIR
    errors: list[str] = []

    expected_symbols = set(INSTRUMENT_MAP.keys())
    seen_years: dict[str, set[int]] = {sym: set() for sym in expected_symbols}

    for fname in ("us_annual_valuations.csv", "kr_annual_valuations.csv"):
        path = base / fname
        if not path.exists():
            errors.append(f"Missing seed file: {path}")
            continue
        rows = load_annual_seed_csv(path)
        for r in rows:
            if r.symbol not in expected_symbols:
                errors.append(f"{fname}: unknown symbol {r.symbol}")
                continue
            if r.year in seen_years[r.symbol]:
                errors.append(f"{fname}: duplicate ({r.symbol}, {r.year})")
            seen_years[r.symbol].add(r.year)
            if r.per_ttm is not None and not (1.0 < r.per_ttm < 150.0):
                errors.append(f"{fname}: out-of-range PER {r.per_ttm} for {r.symbol} {r.year}")
            if r.pbr is not None and not (0.2 < r.pbr < 30.0):
                errors.append(f"{fname}: out-of-range PBR {r.pbr} for {r.symbol} {r.year}")
            if not r.as_of_date.startswith(f"{r.year}-"):
                errors.append(f"{fname}: as_of_date {r.as_of_date} does not match year {r.year}")

    for sym, yrs in sorted(seen_years.items()):
        if len(yrs) < 10:
            errors.append(f"{sym}: expected at least 10 annual seed years, found {len(yrs)}")

    fg_path = base / "cnn_fg_archive.csv"
    if not fg_path.exists():
        errors.append(f"Missing seed file: {fg_path}")
    else:
        fg_rows = load_cnn_fg_archive(fg_path)
        if len(fg_rows) < 15:
            errors.append(f"cnn_fg_archive.csv: expected >= 15 rows, found {len(fg_rows)}")
        for r in fg_rows:
            if not (0.0 <= r.value <= 100.0):
                errors.append(f"cnn_fg_archive.csv: out-of-range value {r.value} on {r.trade_date}")

    return errors
