"""Pydantic schemas for ClauseScan API requests and responses."""

from datetime import datetime
from typing import Literal, Optional
from pydantic import BaseModel, Field


ClauseType = Literal["RISK", "MANDATORY"]
RiskLevel = Literal["LOW", "MEDIUM", "HIGH"]
SeverityLevel = Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"]


class ClauseTemplateCreate(BaseModel):
    """Schema for creating or updating a clause template."""

    title: str = Field(..., min_length=2, description="Human-readable template title.")
    category: str = Field(..., min_length=2, description="Legal category (e.g., Unlimited Liability).")
    type: ClauseType = Field(..., description="Whether the template is a RISK or MANDATORY clause.")
    reference_text: str = Field(..., min_length=10, description="Reference legal wording to embed.")
    weight: float = Field(default=1.0, ge=0.1, le=5.0, description="Risk weight multiplier.")


class ClauseTemplateResponse(ClauseTemplateCreate):
    """Response schema for a stored clause template."""

    id: str
    created_at: datetime


class FlaggedClause(BaseModel):
    """A contract clause flagged for elevated risk."""

    category: str
    clause_text: str
    matched_template: str
    similarity: float
    severity: SeverityLevel


class MissingMandatory(BaseModel):
    """A mandatory provision absent from the contract."""

    category: str
    template_title: str
    highest_similarity_found: float


class ContractAnalysisResponse(BaseModel):
    """Response payload matching the required analyze API specification."""

    contract_id: str
    filename: str
    contract_risk_score: float
    risk_level: RiskLevel
    clauses_flagged: list[FlaggedClause]
    missing_mandatory: list[MissingMandatory]
    created_at: datetime


class ContractListItem(BaseModel):
    """Summary item for paginated contract listings."""

    contract_id: str
    filename: str
    contract_risk_score: float
    risk_level: RiskLevel
    flagged_count: int
    missing_count: int
    created_at: datetime


class ContractListResponse(BaseModel):
    """Paginated list of analyzed contracts."""

    total: int
    page: int
    page_size: int
    items: list[ContractListItem]


class CategoryStat(BaseModel):
    """Aggregation result for a flagged risk category."""

    category: str = Field(..., alias="_id")
    occurrence_count: int
    avg_similarity: float


class ContractStatsResponse(BaseModel):
    """Aggregate analytics across all analyzed contracts."""

    total_contracts: int
    average_risk_score: float
    flagged_category_breakdown: list[CategoryStat]