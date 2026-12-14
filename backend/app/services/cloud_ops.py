"""Admin token auth, KST cron utilities, GCS SQLite snapshots, and Cloud Scheduler sync."""

from __future__ import annotations

import hashlib
import hmac
import os
import secrets
import sqlite3
import tempfile
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx

from ..config import ADMIN_TOKEN_PATH, DB_PATH, GCP_PROJECT, GCP_REGION, GCS_BUCKET, GCS_DB_OBJECT

KST = timezone(timedelta(hours=9))
SESSION_COOKIE_NAME = "vt_admin_session"
SESSION_TTL_SECONDS = 12 * 3600


def is_token_env_pinned() -> bool:
    return bool(os.environ.get("VALUETEMP_ADMIN_TOKEN", "").strip())


def get_or_create_admin_token(token_path: Path | None = None) -> str:
    env_token = os.environ.get("VALUETEMP_ADMIN_TOKEN", "").strip()
    if env_token:
        return env_token
    path = token_path or ADMIN_TOKEN_PATH
    if path.exists():
        val = path.read_text(encoding="utf-8").strip()
        if len(val) >= 16:
            return val
    path.parent.mkdir(parents=True, exist_ok=True)
    token = f"vt_{secrets.token_urlsafe(32)}"
    path.write_text(token + "\n", encoding="utf-8")
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    return token


def rotate_admin_token(token_path: Path | None = None) -> str:
    if is_token_env_pinned():
        raise ValueError("VALUETEMP_ADMIN_TOKEN 환경 변수로 고정되어 있어 파일 재발급을 건너뜁니다. Cloud Run Secret/환경 변수에서 변경하세요.")
    path = token_path or ADMIN_TOKEN_PATH
    path.parent.mkdir(parents=True, exist_ok=True)
    token = f"vt_{secrets.token_urlsafe(32)}"
    path.write_text(token + "\n", encoding="utf-8")
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    return token


def verify_admin_token(candidate: str | None, token_path: Path | None = None) -> bool:
    if not candidate:
        return False
    expected = get_or_create_admin_token(token_path)
    return hmac.compare_digest(candidate.strip(), expected)


def _sign_payload(payload: str, secret: str) -> str:
    return hmac.new(secret.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()


def create_session_cookie(ttl_seconds: int = SESSION_TTL_SECONDS, token_path: Path | None = None) -> tuple[str, int]:
    secret = get_or_create_admin_token(token_path)
    exp = int(time.time()) + ttl_seconds
    nonce = secrets.token_hex(8)
    payload = f"{exp}.{nonce}"
    sig = _sign_payload(payload, secret)
    return f"{payload}.{sig}", exp


def verify_session_cookie(cookie_val: str | None, token_path: Path | None = None) -> int | None:
    """Return expiry unix timestamp if session cookie is valid, else None."""
    if not cookie_val or cookie_val.count(".") != 2:
        return None
    exp_s, nonce, sig = cookie_val.split(".")
    try:
        exp = int(exp_s)
    except ValueError:
        return None
    if exp <= int(time.time()):
        return None
    secret = get_or_create_admin_token(token_path)
    expected_sig = _sign_payload(f"{exp_s}.{nonce}", secret)
    if not hmac.compare_digest(sig, expected_sig):
        return None
    return exp


def mask_token(token: str) -> str:
    if len(token) <= 10:
        return "••••••••"
    return f"{token[:7]}••••••••{token[-4:]}"


def parse_days_csv(days_csv: str) -> list[int]:
    out: list[int] = []
    for part in str(days_csv or "").split(","):
        part = part.strip()
        if not part:
            continue
        val = int(part)
        if 0 <= val <= 6 and val not in out:
            out.append(val)
    return sorted(out)


def build_cron_expr(days: list[int], time_kst: str) -> str:
    hh_s, mm_s = time_kst.strip().split(":")
    hh, mm = int(hh_s), int(mm_s)
    if not (0 <= hh <= 23 and 0 <= mm <= 59):
        raise ValueError("Invalid HH:MM time")
    clean = sorted({d for d in days if 0 <= d <= 6})
    if not clean:
        day_expr = "*"
    elif clean == [1, 2, 3, 4, 5]:
        day_expr = "1-5"
    elif clean == [2, 3, 4, 5, 6]:
        day_expr = "2-6"
    elif clean == [0, 1, 2, 3, 4, 5, 6]:
        day_expr = "*"
    else:
        day_expr = ",".join(str(d) for d in clean)
    return f"{mm} {hh} * * {day_expr}"


def compute_next_run_kst(days: list[int], time_kst: str, enabled: bool = True, now_kst: datetime | None = None) -> str | None:
    if not enabled or not days:
        return None
    now = now_kst or datetime.now(KST)
    hh_s, mm_s = time_kst.strip().split(":")
    hh, mm = int(hh_s), int(mm_s)
    # Convert Python weekday (Mon=0..Sun=6) to cron weekday (Sun=0, Mon=1..Sat=6)
    day_set = set(days)
    for offset in range(0, 8):
        cand_date = (now + timedelta(days=offset)).date()
        cron_dow = (cand_date.weekday() + 1) % 7
        if cron_dow not in day_set:
            continue
        cand_dt = datetime(cand_date.year, cand_date.month, cand_date.day, hh, mm, tzinfo=KST)
        if cand_dt > now:
            ko_dow = ["일", "월", "화", "수", "목", "금", "토"][cron_dow]
            return f"{cand_dt.strftime('%m/%d')}({ko_dow}) {cand_dt.strftime('%H:%M')} KST"
    return None


def _get_gcp_metadata_token(timeout: float = 2.5) -> str | None:
    try:
        r = httpx.get(
            "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token",
            headers={"Metadata-Flavor": "Google"},
            timeout=timeout,
        )
        if r.status_code == 200:
            return r.json().get("access_token")
    except Exception:
        return None
    return None


def is_cloud_run_env() -> bool:
    return bool(os.environ.get("K_SERVICE"))


def restore_db_from_gcs_if_needed(db_path: Path | None = None) -> dict:
    """On Cloud Run cold start, download SQLite snapshot from GCS if local DB is absent."""
    bucket = os.environ.get("VALUETEMP_GCS_BUCKET", GCS_BUCKET).strip()
    obj_name = os.environ.get("VALUETEMP_GCS_OBJECT", GCS_DB_OBJECT).strip() or "market_tracker.db"
    path = db_path or DB_PATH
    if not bucket:
        return {"restored": False, "reason": "gcs_not_configured"}
    if path.exists() and path.stat().st_size > 4096:
        return {"restored": False, "reason": "local_db_exists"}
    token = _get_gcp_metadata_token()
    if not token:
        return {"restored": False, "reason": "no_gcp_metadata_token"}
    url = f"https://storage.googleapis.com/storage/v1/b/{bucket}/o/{obj_name}?alt=media"
    try:
        r = httpx.get(url, headers={"Authorization": f"Bearer {token}"}, timeout=30.0)
        if r.status_code == 200 and len(r.content) > 4096:
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp = path.with_suffix(".db.downloading")
            tmp.write_bytes(r.content)
            tmp.replace(path)
            return {"restored": True, "bytes": len(r.content), "bucket": bucket, "object": obj_name}
        return {"restored": False, "reason": f"http_{r.status_code}"}
    except Exception as exc:
        return {"restored": False, "reason": str(exc)}


def backup_db_to_gcs(db_path: Path | None = None) -> dict:
    """Create a crash-consistent WAL snapshot via VACUUM INTO and upload to GCS."""
    bucket = os.environ.get("VALUETEMP_GCS_BUCKET", GCS_BUCKET).strip()
    obj_name = os.environ.get("VALUETEMP_GCS_OBJECT", GCS_DB_OBJECT).strip() or "market_tracker.db"
    path = db_path or DB_PATH
    if not bucket:
        return {"uploaded": False, "reason": "gcs_not_configured"}
    if not path.exists():
        return {"uploaded": False, "reason": "db_missing"}
    token = _get_gcp_metadata_token()
    if not token:
        return {"uploaded": False, "reason": "no_gcp_metadata_token"}

    snap_file = None
    try:
        with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as tf:
            snap_file = Path(tf.name)
        snap_file.unlink(missing_ok=True)
        conn = sqlite3.connect(str(path), timeout=30.0)
        try:
            escaped = str(snap_file).replace("'", "''")
            conn.execute(f"VACUUM INTO '{escaped}'")
        finally:
            conn.close()
        payload = snap_file.read_bytes()
        url = f"https://storage.googleapis.com/upload/storage/v1/b/{bucket}/o?uploadType=media&name={obj_name}"
        r = httpx.post(
            url,
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/octet-stream",
            },
            content=payload,
            timeout=45.0,
        )
        if r.status_code in (200, 201):
            return {"uploaded": True, "bytes": len(payload), "bucket": bucket, "object": obj_name}
        return {"uploaded": False, "reason": f"http_{r.status_code}: {r.text[:160]}"}
    except Exception as exc:
        return {"uploaded": False, "reason": str(exc)}
    finally:
        if snap_file is not None:
            snap_file.unlink(missing_ok=True)


def sync_schedule_to_cloud_scheduler(gcp_job_name: str, cron_expr: str, enabled: bool) -> dict:
    """PATCH an existing GCP Cloud Scheduler job schedule and pause/resume state when on GCP."""
    project = os.environ.get("VALUETEMP_GCP_PROJECT", GCP_PROJECT).strip()
    region = os.environ.get("VALUETEMP_GCP_REGION", GCP_REGION).strip() or "asia-northeast3"
    if not project:
        return {"synced": False, "mode": "local", "message": "로컬 SQLite에 저장됨 (Cloud Run 배포 후 자동 반영)"}
    token = _get_gcp_metadata_token()
    if not token:
        return {"synced": False, "mode": "local", "message": "SQLite에 저장됨 (GCP 메타데이터 토큰 없음)"}

    base = f"https://cloudscheduler.googleapis.com/v1/projects/{project}/locations/{region}/jobs/{gcp_job_name}"
    headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
    try:
        r_patch = httpx.patch(
            f"{base}?updateMask=schedule,timeZone",
            headers=headers,
            json={"schedule": cron_expr, "timeZone": "Asia/Seoul"},
            timeout=10.0,
        )
        if r_patch.status_code != 200:
            return {"synced": False, "mode": "gcp", "message": f"Cloud Scheduler PATCH 실패 (HTTP {r_patch.status_code})"}
        action = "resume" if enabled else "pause"
        r_action = httpx.post(f"{base}:{action}", headers=headers, json={}, timeout=10.0)
        if r_action.status_code >= 400:
            return {
                "synced": False,
                "mode": "gcp",
                "message": f"Cloud Scheduler {action} 실패 (HTTP {r_action.status_code})",
            }
        return {"synced": True, "mode": "gcp", "message": f"Cloud Scheduler ({gcp_job_name}) 즉시 갱신됨"}
    except Exception as exc:
        return {"synced": False, "mode": "gcp", "message": f"Cloud Scheduler 통신 오류: {exc}"}
