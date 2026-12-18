"""Structure passages into observations: topic, status, completion claims and evidence stated as absent.

Deterministic keyword rules (method "rules-v1"). They describe what a record *says*, never whether it is true.
"""
import re

METHOD = "rules-v1"
TOPICS = {
    "water_supply": ("water", "borehole", "pump", "well"),
    "hand_hygiene": ("hand-washing", "hand washing", "handwashing"),
    "cold_chain": ("cold chain", "refrigerator", "vaccine"),
    "record_keeping": ("register", "registers", "record keeping"),
}
_ABSENT = re.compile(r"\bno ([^.;]+?) (?:was|were) (?:provided|available|seen|presented)", re.I)
_CLAIM = re.compile(r"\b(?:recorded|marked|reported) as (?:completed|complete|done)\b", re.I)
_YES, _NO = {"yes", "y", "true", "available"}, {"no", "n", "false", "not available"}


def topic_of(text: str) -> str | None:
    lower = text.lower()
    hits = [t for t, words in TOPICS.items() if any(re.search(rf"\b{re.escape(w)}\b", lower) for w in words)]
    # Hand-washing mentions water too; the more specific topic wins.
    return "hand_hygiene" if "hand_hygiene" in hits else (hits[0] if hits else None)


def _status(text: str) -> str | None:
    lower = text.lower()
    if re.search(r"\bunreliable\b|\bintermittent\b|\bfails\b", lower):
        return "unreliable"
    if re.search(r"\bunavailable\b|\bnot available\b|\bno (?:running )?water\b|\bhad failed\b|\bnot working\b", lower):
        return "unavailable"
    if re.search(r"\bavailable\b", lower):
        return "available"
    return None


def structure(passage: dict) -> tuple[dict, float]:
    """Returns (structured observation, extraction confidence). Confidence describes extraction, never truth."""
    text, src = passage["text"], passage["source"]
    absent = _ABSENT.search(text)
    obs = {"topic": topic_of(src.get("item") or text), "status": None, "claims_completion": bool(_CLAIM.search(text)),
           "absent_evidence": absent.group(1).strip() if absent else None}
    if passage["observation_type"] == "checklist_item":
        response = src.get("response", "").strip().lower()
        positive = response in _YES
        if obs["topic"] in ("water_supply", "hand_hygiene") and (positive or response in _NO):
            obs["status"] = "available" if positive else "unavailable"
        obs["response"] = src.get("response")
        return obs, 0.95 if response in _YES | _NO else 0.6
    if obs["absent_evidence"] is None or obs["claims_completion"]:
        obs["status"] = _status(text) if obs["topic"] else None
    return obs, 0.8 if obs["topic"] else 0.6
