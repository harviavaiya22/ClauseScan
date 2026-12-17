"""FastAPI application entrypoint for ClauseScan."""

from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from app.database import close_mongo_connection, connect_to_mongo, get_database
from app.routers import clauses, contracts
from app.services.clause_matcher import ClauseMatcherService, DEFAULT_TEMPLATES


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Initialize MongoDB, load MiniLM model, and seed default templates."""
    await connect_to_mongo()
    matcher = ClauseMatcherService("sentence-transformers/all-MiniLM-L6-v2")
    app.state.matcher = matcher

    db = get_database()
    count = await db["clause_templates"].count_documents({})
    if count == 0:
        now = datetime.now(timezone.utc)
        seeded = [
            {
                **tpl,
                "embedding": matcher.embed_text(tpl["reference_text"]),
                "created_at": now,
            }
            for tpl in DEFAULT_TEMPLATES
        ]
        await db["clause_templates"].insert_many(seeded)

    yield
    await close_mongo_connection()


app = FastAPI(
    title="ClauseScan API",
    description="Contract Clause Risk & Missing-Provision Analyzer powered by all-MiniLM-L6-v2.",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(clauses.router)
app.include_router(contracts.router)

static_dir = Path(__file__).resolve().parent.parent / "static"
if static_dir.exists():
    app.mount("/", StaticFiles(directory=str(static_dir), html=True), name="static")