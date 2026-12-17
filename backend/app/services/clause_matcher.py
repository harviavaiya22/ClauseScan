"""PDF extraction, clause segmentation, and semantic vector matching service."""

import io
import re
from typing import Any
import numpy as np
from pypdf import PdfReader
from sentence_transformers import SentenceTransformer

LOW_THRESHOLD = 0.45
HIGH_THRESHOLD = 0.65

DEFAULT_TEMPLATES: list[dict[str, Any]] = [
    {
        "title": "Unlimited Indemnification",
        "category": "Unlimited Liability",
        "type": "RISK",
        "reference_text": (
            "The Consultant shall defend, indemnify, and hold harmless the Company against "
            "any and all claims, damages, losses, and expenses without cap or limitation."
        ),
        "weight": 2.5,
    },
    {
        "title": "Broad Indemnity",
        "category": "Indemnity",
        "type": "RISK",
        "reference_text": (
            "Contractor agrees to indemnify and reimburse Client for all third-party liabilities "
            "arising directly or indirectly from services performed."
        ),
        "weight": 1.8,
    },
    {
        "title": "Evergreen Renewal",
        "category": "Auto-Renewal",
        "type": "RISK",
        "reference_text": (
            "This agreement shall renew automatically for successive multi-year periods unless "
            "either party provides written notice of non-renewal at least 180 days prior."
        ),
        "weight": 1.4,
    },
    {
        "title": "Full IP Assignment",
        "category": "IP Assignment",
        "type": "RISK",
        "reference_text": (
            "All work product, inventions, pre-existing tools, and intellectual property created "
            "or used during the engagement shall be exclusively assigned to the Company."
        ),
        "weight": 1.7,
    },
    {
        "title": "Restrictive Non-Compete",
        "category": "Non-Compete",
        "type": "RISK",
        "reference_text": (
            "For three years following termination, the party shall not directly or indirectly "
            "engage in any business competitive with the Company in any territory."
        ),
        "weight": 1.9,
    },
    {
        "title": "Standard Jurisdiction & Governing Law",
        "category": "Governing Law",
        "type": "MANDATORY",
        "reference_text": (
            "This Agreement shall be governed by and construed in accordance with the laws of "
            "the State or jurisdiction agreed upon by both parties."
        ),
        "weight": 1.5,
    },
    {
        "title": "Termination Notice Period",
        "category": "Termination Notice",
        "type": "MANDATORY",
        "reference_text": (
            "Either party may terminate this Agreement for convenience upon thirty (30) days "
            "prior written notice to the other party."
        ),
        "weight": 1.5,
    },
]


class ClauseMatcherService:
    """Service wrapping all-MiniLM-L6-v2 for contract clause risk analysis."""

    def __init__(self, model_name: str = "sentence-transformers/all-MiniLM-L6-v2") -> None:
        """Initialize the matcher and load the sentence-transformer model into memory."""
        self.model = SentenceTransformer(model_name)

    def embed_text(self, text: str) -> list[float]:
        """Generate a normalized dense vector embedding for a single text string."""
        vector = self.model.encode(text, normalize_embeddings=True)
        return vector.tolist()

    def embed_texts(self, texts: list[str]) -> np.ndarray:
        """Generate normalized dense vector embeddings for a batch of strings."""
        return self.model.encode(texts, normalize_embeddings=True)

    @staticmethod
    def extract_text_from_pdf(file_bytes: bytes) -> str:
        """Extract raw text from PDF bytes using pypdf."""
        reader = PdfReader(io.BytesIO(file_bytes))
        pages = [page.extract_text() or "" for page in reader.pages]
        return "\n".join(pages).strip()

    @staticmethod
    def segment_sliding_window(text: str, window_size: int = 2) -> list[str]:
        """Segment contract text into overlapping sliding windows of sentences."""
        cleaned = re.sub(r"\s+", " ", text).strip()
        sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", cleaned) if len(s.strip()) > 20]
        if not sentences:
            return []
        if len(sentences) < window_size:
            return sentences
        return [
            " ".join(sentences[i : i + window_size])
            for i in range(len(sentences) - window_size + 1)
        ]

    @staticmethod
    def _classify_severity(similarity: float, weight: float) -> str:
        """Map similarity and template weight to a severity tier."""
        if similarity >= 0.78 or (similarity >= HIGH_THRESHOLD and weight >= 2.0):
            return "CRITICAL"
        if similarity >= HIGH_THRESHOLD:
            return "HIGH"
        if similarity >= LOW_THRESHOLD:
            return "MEDIUM"
        return "LOW"

    def analyze_contract(
        self,
        raw_text: str,
        templates: list[dict[str, Any]],
    ) -> dict[str, Any]:
        """Match segmented contract clauses against risk and mandatory templates."""
        chunks = self.segment_sliding_window(raw_text, window_size=2)
        if not chunks:
            return {
                "contract_risk_score": 0.0,
                "risk_level": "LOW",
                "clauses_flagged": [],
                "missing_mandatory": [],
            }

        chunk_embeddings = self.embed_texts(chunks)
        clauses_flagged: list[dict[str, Any]] = []
        missing_mandatory: list[dict[str, Any]] = []
        cumulative_score = 0.0

        risk_templates = [t for t in templates if t["type"] == "RISK"]
        mandatory_templates = [t for t in templates if t["type"] == "MANDATORY"]

        for tpl in risk_templates:
            tpl_vec = np.array(tpl["embedding"], dtype=np.float32)
            scores = chunk_embeddings @ tpl_vec
            best_idx = int(np.argmax(scores))
            best_sim = float(scores[best_idx])

            if best_sim >= LOW_THRESHOLD:
                severity = self._classify_severity(best_sim, tpl.get("weight", 1.0))
                clauses_flagged.append(
                    {
                        "category": tpl["category"],
                        "clause_text": chunks[best_idx],
                        "matched_template": tpl["title"],
                        "similarity": round(best_sim, 4),
                        "severity": severity,
                    }
                )
                cumulative_score += best_sim * tpl.get("weight", 1.0) * 14.0

        for tpl in mandatory_templates:
            tpl_vec = np.array(tpl["embedding"], dtype=np.float32)
            scores = chunk_embeddings @ tpl_vec
            best_sim = float(np.max(scores))

            if best_sim < LOW_THRESHOLD:
                missing_mandatory.append(
                    {
                        "category": tpl["category"],
                        "template_title": tpl["title"],
                        "highest_similarity_found": round(best_sim, 4),
                    }
                )
                cumulative_score += tpl.get("weight", 1.0) * 10.0

        final_score = round(min(100.0, cumulative_score), 1)
        risk_level = "HIGH" if final_score >= 65 else "MEDIUM" if final_score >= 35 else "LOW"

        return {
            "contract_risk_score": final_score,
            "risk_level": risk_level,
            "clauses_flagged": clauses_flagged,
            "missing_mandatory": missing_mandatory,
        }