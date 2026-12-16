"""ValueTemp CLI for seed verification, 10Y backfill, incremental sync, and DB inspection."""

from __future__ import annotations

import argparse
import json
import sys
from datetime import date

from .app.config import PUBLIC_BASE_URL
from .app.db import get_connection, init_db
from .app.providers.seeds import verify_seeds
from .app.services.cloud_ops import get_or_create_admin_token, rotate_admin_token
from .app.services.sync import SyncLockedError, finalize_completed_years, run_sync


def cmd_verify_seeds() -> int:
    errors = verify_seeds()
    if errors:
        print("SEED VERIFICATION FAILED:")
        for e in errors:
            print(f"  - {e}")
        return 1
    print("SEED VERIFICATION PASSED (all 6 indices >= 10 years, CNN F&G archive valid).")
    return 0


def cmd_status() -> int:
    path = init_db()
    conn = get_connection(path)
    try:
        tables = [
            "instruments",
            "daily_prices",
            "annual_valuations",
            "daily_valuations",
            "sentiment_series",
            "macro_indicators",
            "macro_series",
            "sync_runs",
        ]
        counts = {t: conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in tables}
        latest_prices = [
            dict(r)
            for r in conn.execute(
                "SELECT symbol, MAX(trade_date) AS last_date, COUNT(*) AS rows FROM daily_prices GROUP BY symbol ORDER BY symbol"
            ).fetchall()
        ]
        latest_macro = [
            dict(r)
            for r in conn.execute(
                "SELECT indicator_key, MAX(trade_date) AS last_date, COUNT(*) AS rows FROM macro_series GROUP BY indicator_key ORDER BY indicator_key"
            ).fetchall()
        ]
        latest_sent = [
            dict(r)
            for r in conn.execute(
                "SELECT indicator, MAX(trade_date) AS last_date, COUNT(*) AS rows FROM sentiment_series GROUP BY indicator ORDER BY indicator"
            ).fetchall()
        ]
        print(
            json.dumps(
                {
                    "db_path": str(path),
                    "counts": counts,
                    "prices": latest_prices,
                    "macro": latest_macro,
                    "sentiment": latest_sent,
                },
                ensure_ascii=False,
                indent=2,
            )
        )
        return 0
    finally:
        conn.close()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="valuetemp-cli")
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("verify-seeds", help="Validate historical seed CSV files.")
    sub.add_parser("status", help="Print SQLite row counts and latest dates.")

    p_backfill = sub.add_parser("backfill", help="Run initial 10-year backfill and seed load.")
    p_backfill.add_argument("--start", default="2016-01-01", help="Start date YYYY-MM-DD.")
    p_backfill.add_argument("--market", choices=["all", "us", "kr", "macro"], default="all")

    p_sync = sub.add_parser("sync", help="Run incremental daily sync (rolling 14 days).")
    p_sync.add_argument("--market", choices=["all", "us", "kr", "macro", "sectors", "macro_fed"], default="all")
    p_sync.add_argument("--trigger", choices=["cli", "cron", "ui"], default="cli")

    sub.add_parser("finalize-year", help="Idempotently promote completed years into annual_valuations.")
    p_link = sub.add_parser("admin-link", help="Print the 1-click admin magic link.")
    p_link.add_argument("--base-url", default=PUBLIC_BASE_URL or "http://127.0.0.1:8000")
    p_rot = sub.add_parser("rotate-admin-token", help="Rotate local admin token and print new magic link.")
    p_rot.add_argument("--base-url", default=PUBLIC_BASE_URL or "http://127.0.0.1:8000")

    args = parser.parse_args(argv)

    if args.command == "verify-seeds":
        return cmd_verify_seeds()
    if args.command == "status":
        return cmd_status()
    if args.command == "admin-link":
        tok = get_or_create_admin_token()
        print(f"{args.base_url.rstrip('/')}/admin/enter?token={tok}")
        return 0
    if args.command == "rotate-admin-token":
        tok = rotate_admin_token()
        print(f"{args.base_url.rstrip('/')}/admin/enter?token={tok}")
        return 0
    if args.command == "finalize-year":
        conn = get_connection(init_db())
        try:
            promoted = finalize_completed_years(conn)
            print(json.dumps({"promoted": promoted}))
            return 0
        finally:
            conn.close()

    try:
        if args.command == "backfill":
            res = run_sync(
                job_name="backfill",
                market=args.market,
                trigger_source="cli",
                start_date=date.fromisoformat(args.start),
                include_seeds=True,
            )
        else:
            res = run_sync(
                job_name="sync",
                market=args.market,
                trigger_source=args.trigger,
                include_seeds=False,
            )
        print(json.dumps(res, ensure_ascii=False, indent=2))
        return 0 if res["status"] in ("success", "partial_success") else 1
    except SyncLockedError as exc:
        print(f"SKIPPED (locked): {exc}", file=sys.stderr)
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
