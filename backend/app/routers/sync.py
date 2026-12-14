"""Async sync trigger (202 Accepted) and sync history inspection."""

from __future__ import annotations

import json
import os

from fastapi import APIRouter, BackgroundTasks, HTTPException, Query, Request

from ..config import GCS_BUCKET
from ..db import get_connection, utc_now_iso
from ..services.cloud_ops import (
    SESSION_COOKIE_NAME,
    is_cloud_run_env,
    verify_admin_token,
    verify_session_cookie,
)
from ..services.sync_service import SyncLockedError, create_pending_run, is_sync_locked, run_sync

router = APIRouter(prefix="/api", tags=["sync"])


def _is_public_cloud_mode() -> bool:
    return is_cloud_run_env() or bool(os.environ.get("VALUETEMP_GCS_BUCKET", GCS_BUCKET).strip())


def _is_admin_request(request: Request) -> bool:
    if verify_session_cookie(request.cookies.get(SESSION_COOKIE_NAME)) is not None:
        return True
    x_tok = request.headers.get("x-admin-token", "").strip()
    if x_tok and verify_admin_token(x_tok):
        return True
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        tok = auth[7:].strip()
        if verify_admin_token(tok):
            return True
    return False


def _sanitize_run(item: dict, is_admin: bool) -> dict:
    if not _is_public_cloud_mode() or is_admin:
        item["detail"] = json.loads(item["detail_json"]) if item.get("detail_json") else None
        return item
    item["detail_json"] = None
    item["detail"] = None
    if item.get("error_message"):
        item["error_message"] = "관리자 콘솔(/admin)에서 상세 로그를 확인하세요."
    return item


def _run_background_sync(market: str, run_id: int) -> None:
    try:
        run_sync(
            job_name="sync",
            market=market,
            trigger_source="ui",
            existing_run_id=run_id,
        )
    except SyncLockedError:
        conn = get_connection()
        try:
            conn.execute(
                "UPDATE sync_runs SET status = 'skipped_locked', finished_at = ? WHERE id = ?",
                (utc_now_iso(), run_id),
            )
        finally:
            conn.close()
    except Exception as exc:
        conn = get_connection()
        try:
            conn.execute(
                "UPDATE sync_runs SET status = 'failed', finished_at = ?, error_message = COALESCE(error_message, ?) WHERE id = ? AND status = 'running'",
                (utc_now_iso(), str(exc), run_id),
            )
        finally:
            conn.close()


@router.post("/sync", status_code=202)
def trigger_sync(
    request: Request,
    background_tasks: BackgroundTasks,
    market: str = Query(default="all", pattern="^(all|us|kr|macro)$"),
) -> dict:
    if _is_public_cloud_mode() and not _is_admin_request(request):
        raise HTTPException(
            status_code=401,
            detail="클라우드 수동 동기화는 관리자 인증이 필요합니다. 관리자 콘솔(/admin)에서 실행해 주세요.",
        )
    if is_sync_locked():
        raise HTTPException(status_code=409, detail="다른 동기화 배치가 이미 실행 중입니다.")
    run_id = create_pending_run(market=market, trigger_source="ui")
    background_tasks.add_task(_run_background_sync, market, run_id)
    return {"run_id": run_id, "market": market, "status": "accepted"}


@router.get("/sync/runs")
def list_sync_runs(request: Request, limit: int = Query(default=20, ge=1, le=100)) -> dict:
    is_admin = _is_admin_request(request)
    conn = get_connection()
    try:
        rows = conn.execute(
            """
            SELECT id, job_name, market, trigger_source, started_at, finished_at,
                   status, rows_upserted, detail_json, error_message
            FROM sync_runs
            ORDER BY id DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
        runs = [_sanitize_run(dict(r), is_admin) for r in rows]
        return {"runs": runs}
    finally:
        conn.close()


@router.get("/sync/runs/{run_id}")
def get_sync_run(request: Request, run_id: int) -> dict:
    is_admin = _is_admin_request(request)
    conn = get_connection()
    try:
        row = conn.execute(
            """
            SELECT id, job_name, market, trigger_source, started_at, finished_at,
                   status, rows_upserted, detail_json, error_message
            FROM sync_runs
            WHERE id = ?
            """,
            (run_id,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail=f"Sync run {run_id} not found")
        return _sanitize_run(dict(row), is_admin)
    finally:
        conn.close()
