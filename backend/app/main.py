"""FastAPI application entrypoint and static SPA serving for ValueTemp."""

from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from .config import FRONTEND_DIST_DIR
from .db import init_db
from .routers import admin, changelog, dca, game, live, macro_fed, overview, sectors, series, stocks, sync, valuations
from .services.cloud_ops import get_or_create_admin_token, restore_db_from_gcs_if_needed
from .services.sync import ensure_annual_seeds_loaded


@asynccontextmanager
async def lifespan(_app: FastAPI):
    restore_db_from_gcs_if_needed()
    init_db()
    ensure_annual_seeds_loaded()
    get_or_create_admin_token()
    yield


app = FastAPI(title="ValueTemp API", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:5173", "http://localhost:5173", "http://127.0.0.1:8000"],
    allow_methods=["GET", "POST", "PUT"],
    allow_headers=["*"],
)

app.include_router(admin.router)
app.include_router(changelog.router)
app.include_router(dca.router)
app.include_router(game.router)
app.include_router(live.router)
app.include_router(macro_fed.router)
app.include_router(overview.router)
app.include_router(sectors.router)
app.include_router(series.router)
app.include_router(stocks.router)
app.include_router(valuations.router)
app.include_router(sync.router)


@app.middleware("http")
async def _security_and_cache_headers(request, call_next):
    response = await call_next(request)
    path = request.url.path
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    if path == "/admin" or path.startswith("/admin/") or path.startswith("/api/admin") or path == "/api/live" or path.startswith("/api/live/"):
        response.headers["Cache-Control"] = "no-store"
        if path == "/admin" or path.startswith("/admin/") or path.startswith("/api/admin"):
            response.headers["Referrer-Policy"] = "no-referrer"
        else:
            response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    else:
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        if path in ("/", "/macro", "/macro/", "/game", "/game/") or path.startswith("/assets/") or path.endswith(".html"):
            response.headers["Cache-Control"] = "no-cache"
    return response


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok"}


if FRONTEND_DIST_DIR.exists():
    _dist_root = FRONTEND_DIST_DIR.resolve()
    assets_dir = _dist_root / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    _admin_html_path = (_dist_root / "admin.html").resolve()
    _macro_html_path = (_dist_root / "macro.html").resolve()
    _game_html_path = (_dist_root / "game.html").resolve()

    @app.get("/macro")
    @app.get("/macro/")
    def serve_macro_page():
        if _macro_html_path.is_file():
            return FileResponse(_macro_html_path)
        return FileResponse(_dist_root / "index.html")

    @app.get("/game")
    @app.get("/game/")
    def serve_game_page():
        if _game_html_path.is_file():
            return FileResponse(_game_html_path)
        return FileResponse(_dist_root / "index.html")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):
        clean = full_path.strip("/")
        if clean == "api" or clean.startswith("api/"):
            raise HTTPException(status_code=404, detail="Not found")
        if clean:
            candidate = (_dist_root / clean).resolve()
            if not candidate.is_relative_to(_dist_root) or candidate == _admin_html_path:
                raise HTTPException(status_code=404, detail="Not found")
            if candidate.is_file():
                return FileResponse(candidate)
        return FileResponse(_dist_root / "index.html")
