"""API routes for analyzing, listing, inspecting, and deleting contracts."""

from datetime import datetime, timezone
from typing import Optional
from bson import ObjectId
from bson.errors import InvalidId
from fastapi import APIRouter, File, HTTPException, Query, Request, UploadFile, status
from app.database import get_database
from app.models.schemas import (
    CategoryStat,
    ContractAnalysisResponse,
    ContractListItem,
    ContractListResponse,
    ContractStatsResponse,
    RiskLevel,
)

router = APIRouter(prefix="/api/v1/contracts", tags=["Contracts"])

MAX_FILE_SIZE_BYTES = 3 * 1024 * 1024  # 3 MB
MIN_EXTRACTED_CHARS = 200


@router.post("/analyze", response_model=ContractAnalysisResponse, status_code=status.HTTP_200_OK)
async def analyze_contract_pdf(
    request: Request,
    file: UploadFile = File(...),
) -> ContractAnalysisResponse:
    """Validate an uploaded PDF, score clause risks, and persist the analysis."""
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only PDF files are accepted.",
        )

    file_bytes = await file.read()
    if len(file_bytes) > MAX_FILE_SIZE_BYTES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="PDF file exceeds the 3 MB size limit.",
        )

    matcher = request.app.state.matcher
    try:
        raw_text = matcher.extract_text_from_pdf(file_bytes)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file is corrupted or not a valid PDF.",
        ) from exc

    if len(raw_text) < MIN_EXTRACTED_CHARS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Extracted text is too short ({len(raw_text)} chars; minimum {MIN_EXTRACTED_CHARS}).",
        )

    db = get_database()
    templates = await db["clause_templates"].find({}).to_list(length=500)
    analysis = matcher.analyze_contract(raw_text, templates)
    now = datetime.now(timezone.utc)

    record = {
        "filename": file.filename,
        "risk_score": analysis["contract_risk_score"],
        "risk_level": analysis["risk_level"],
        "clauses_flagged": analysis["clauses_flagged"],
        "missing_mandatory": analysis["missing_mandatory"],
        "created_at": now,
    }
    result = await db["contracts"].insert_one(record)

    return ContractAnalysisResponse(
        contract_id=str(result.inserted_id),
        filename=file.filename,
        contract_risk_score=analysis["contract_risk_score"],
        risk_level=analysis["risk_level"],
        clauses_flagged=analysis["clauses_flagged"],
        missing_mandatory=analysis["missing_mandatory"],
        created_at=now,
    )


@router.get("/stats", response_model=ContractStatsResponse)
async def get_contract_stats() -> ContractStatsResponse:
    """Aggregate average risk score and flagged clause category frequencies."""
    db = get_database()
    total_contracts = await db["contracts"].count_documents({})

    avg_cursor = db["contracts"].aggregate(
        [{"$group": {"_id": None, "avg_score": {"$avg": "$risk_score"}}}]
    )
    avg_result = await avg_cursor.to_list(length=1)
    avg_score = round(avg_result[0]["avg_score"], 2) if avg_result and avg_result[0]["avg_score"] is not None else 0.0

    # Required $unwind aggregation pipeline
    pipeline = [
        {"$unwind": "$clauses_flagged"},
        {
            "$group": {
                "_id": "$clauses_flagged.category",
                "occurrence_count": {"$sum": 1},
                "avg_similarity": {"$avg": "$clauses_flagged.similarity"},
            }
        },
        {"$sort": {"occurrence_count": -1}},
    ]
    breakdown_raw = await db["contracts"].aggregate(pipeline).to_list(length=100)
    breakdown = [
        CategoryStat(
            _id=item["_id"],
            occurrence_count=item["occurrence_count"],
            avg_similarity=round(item["avg_similarity"], 4),
        )
        for item in breakdown_raw
    ]

    return ContractStatsResponse(
        total_contracts=total_contracts,
        average_risk_score=avg_score,
        flagged_category_breakdown=breakdown,
    )


@router.get("", response_model=ContractListResponse)
async def list_contracts(
    risk_level: Optional[RiskLevel] = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=100),
) -> ContractListResponse:
    """List analyzed contracts with optional risk_level filter and pagination."""
    db = get_database()
    query: dict = {"risk_level": risk_level} if risk_level else {}
    total = await db["contracts"].count_documents(query)
    skip = (page - 1) * page_size

    cursor = (
        db["contracts"]
        .find(query)
        .sort("created_at", -1)
        .skip(skip)
        .limit(page_size)
    )
    items: list[ContractListItem] = []
    async for doc in cursor:
        items.append(
            ContractListItem(
                contract_id=str(doc["_id"]),
                filename=doc["filename"],
                contract_risk_score=doc["risk_score"],
                risk_level=doc["risk_level"],
                flagged_count=len(doc.get("clauses_flagged", [])),
                missing_count=len(doc.get("missing_mandatory", [])),
                created_at=doc["created_at"],
            )
        )

    return ContractListResponse(total=total, page=page, page_size=page_size, items=items)


@router.get("/{contract_id}", response_model=ContractAnalysisResponse)
async def get_contract_detail(contract_id: str) -> ContractAnalysisResponse:
    """Retrieve full clause-by-clause analysis for a single contract."""
    try:
        obj_id = ObjectId(contract_id)
    except InvalidId as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid contract ID format.") from exc

    db = get_database()
    doc = await db["contracts"].find_one({"_id": obj_id})
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Contract not found.")

    return ContractAnalysisResponse(
        contract_id=str(doc["_id"]),
        filename=doc["filename"],
        contract_risk_score=doc["risk_score"],
        risk_level=doc["risk_level"],
        clauses_flagged=doc.get("clauses_flagged", []),
        missing_mandatory=doc.get("missing_mandatory", []),
        created_at=doc["created_at"],
    )


@router.delete("/{contract_id}", status_code=status.HTTP_200_OK)
async def delete_contract(contract_id: str) -> dict[str, str]:
    """Delete an analyzed contract record by ID."""
    try:
        obj_id = ObjectId(contract_id)
    except InvalidId as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid contract ID format.") from exc

    db = get_database()
    result = await db["contracts"].delete_one({"_id": obj_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Contract not found.")

    return {"message": "Contract deleted successfully.", "contract_id": contract_id}