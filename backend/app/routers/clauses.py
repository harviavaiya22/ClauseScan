"""API routes for managing risk and mandatory clause templates."""

from datetime import datetime, timezone
from fastapi import APIRouter, Request, status
from app.database import get_database
from app.models.schemas import ClauseTemplateCreate, ClauseTemplateResponse

router = APIRouter(prefix="/api/v1/clauses", tags=["Clauses"])


@router.post("", response_model=ClauseTemplateResponse, status_code=status.HTTP_201_CREATED)
async def upsert_clause_template(
    payload: ClauseTemplateCreate,
    request: Request,
) -> ClauseTemplateResponse:
    """Add or modify a risk/mandatory clause template and compute its embedding."""
    db = get_database()
    matcher = request.app.state.matcher
    embedding = matcher.embed_text(payload.reference_text)
    now = datetime.now(timezone.utc)

    doc = {
        "title": payload.title,
        "category": payload.category,
        "type": payload.type,
        "reference_text": payload.reference_text,
        "embedding": embedding,
        "weight": payload.weight,
        "created_at": now,
    }

    existing = await db["clause_templates"].find_one(
        {"title": payload.title, "category": payload.category}
    )
    if existing:
        await db["clause_templates"].update_one({"_id": existing["_id"]}, {"$set": doc})
        template_id = str(existing["_id"])
    else:
        result = await db["clause_templates"].insert_one(doc)
        template_id = str(result.inserted_id)

    return ClauseTemplateResponse(
        id=template_id,
        title=payload.title,
        category=payload.category,
        type=payload.type,
        reference_text=payload.reference_text,
        weight=payload.weight,
        created_at=now,
    )


@router.get("", response_model=list[ClauseTemplateResponse])
async def list_clause_templates() -> list[ClauseTemplateResponse]:
    """List all configured clause templates without raw embedding vectors."""
    db = get_database()
    cursor = db["clause_templates"].find({}, {"embedding": 0}).sort("created_at", -1)
    templates: list[ClauseTemplateResponse] = []
    async for doc in cursor:
        templates.append(
            ClauseTemplateResponse(
                id=str(doc["_id"]),
                title=doc["title"],
                category=doc["category"],
                type=doc["type"],
                reference_text=doc["reference_text"],
                weight=doc["weight"],
                created_at=doc["created_at"],
            )
        )
    return templates