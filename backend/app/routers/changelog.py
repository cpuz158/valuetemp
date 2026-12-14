"""Changelog endpoint serving structured entries parsed from changes.md."""

from __future__ import annotations

import re
from datetime import datetime, timezone

from fastapi import APIRouter

from ..config import PROJECT_ROOT

router = APIRouter(prefix="/api", tags=["changelog"])


def parse_changelog_markdown(md_text: str) -> list[dict]:
    """Parse `## version · date · title` sections and `- **bold**: body` bullets, skipping fenced code."""
    entries: list[dict] = []
    current: dict | None = None
    in_fence = False
    for raw_line in md_text.splitlines():
        line = raw_line.strip()
        if line.startswith("```"):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        if line.startswith("## "):
            header = line[3:].strip()
            parts = [p.strip() for p in header.split("·")]
            version = parts[0] if parts else header
            dt = parts[1] if len(parts) >= 2 else ""
            title = " · ".join(parts[2:]) if len(parts) >= 3 else ("" if len(parts) == 2 else header)
            current = {"version": version, "date": dt, "title": title, "items": []}
            entries.append(current)
        elif raw_line.startswith("- ") and current is not None:
            bullet = line[2:].strip()
            m = re.match(r"^\*\*([^*]+?)\*\*\s*[:·-]\s+(.*)$", bullet)
            if m:
                current["items"].append({"lead": m.group(1).strip(), "body": m.group(2).strip()})
            else:
                current["items"].append({"lead": "", "body": bullet})
    return entries


@router.get("/changelog")
def get_changelog() -> dict:
    path = PROJECT_ROOT / "changes.md"
    if not path.exists():
        return {"count": 0, "updated_at": None, "entries": [], "markdown": ""}
    md_text = path.read_text(encoding="utf-8")
    entries = parse_changelog_markdown(md_text)
    mtime = datetime.fromtimestamp(path.stat().st_mtime, tz=timezone.utc).replace(microsecond=0).isoformat()
    return {
        "count": len(entries),
        "updated_at": mtime,
        "entries": entries,
        "markdown": md_text,
    }
