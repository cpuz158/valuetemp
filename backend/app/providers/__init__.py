"""Normalized domain records returned by all external data providers."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class PriceRow:
    symbol: str
    trade_date: str
    open: float | None
    high: float | None
    low: float | None
    close: float
    volume: float | None
    source: str


@dataclass(frozen=True)
class ValuationRow:
    symbol: str
    trade_date: str
    per_ttm: float | None
    pbr: float | None
    source: str
    per_forward: float | None = None
    per_forward_alt: float | None = None
    per_forward_meta: str | None = None


@dataclass(frozen=True)
class AnnualValuationRow:
    symbol: str
    year: int
    as_of_date: str
    close_price: float | None
    per_ttm: float | None
    pbr: float | None
    source: str
    source_url: str | None
    is_verified: int


@dataclass(frozen=True)
class SentimentRow:
    indicator: str
    trade_date: str
    value: float
    label: str
    source: str


@dataclass(frozen=True)
class MacroRow:
    indicator_key: str
    trade_date: str
    value: float
    source: str
