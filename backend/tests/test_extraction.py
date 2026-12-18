import hashlib
import pathlib
import sys

import pytest

from ai.extraction import documents, observations
from scripts.seed import ROOT

SOURCE = ROOT / "data/synthetic/source-documents"
sys.path.insert(0, str(ROOT / "data/generator"))
import generate  # noqa: E402


def test_generator_is_reproducible_and_labelled(tmp_path):
    first = {k: hashlib.sha256(p.read_bytes()).hexdigest() for k, p in generate.generate(tmp_path / "a").items()}
    second = {k: hashlib.sha256(p.read_bytes()).hexdigest() for k, p in generate.generate(tmp_path / "b").items()}
    assert first == second and len(first) == 10
    for path in (tmp_path / "a").iterdir():
        assert b"SYNTHETIC DEMONSTRATION DATA" in _text(path), path.name


def _text(path: pathlib.Path) -> bytes:
    if path.suffix == ".pdf":
        import pymupdf
        return "".join(p.get_text() for p in pymupdf.open(path)).encode()
    import zipfile
    z = zipfile.ZipFile(path)
    return b"".join(z.read(n) for n in z.namelist() if n.endswith(".xml"))


def passages(name):
    return documents.read(name, (SOURCE / name).read_bytes())


def test_each_format_yields_located_passages_without_notice_or_title():
    xlsx = passages("phc02_2026-R1_checklist.xlsx")
    assert xlsx[0] == {"text": "Water available at point of care: No. Borehole pump not working during the visit.",
                       "location": "Checklist!A4:C4", "observation_type": "checklist_item",
                       "source": {"item": "Water available at point of care", "response": "No",
                                  "note": "Borehole pump not working during the visit."}}
    docx = passages("phc02_2026-R2_report.docx")
    assert [p["location"] for p in docx] == ["paragraph 3", "paragraph 4"]
    pdf = passages("phc02_2026-R3_report.pdf")
    assert pdf[0]["location"] == "page 1, paragraph 3" and pdf[0]["text"].startswith("Staff report that the water supply")
    assert not any("SYNTHETIC" in p["text"] or "supervision report" in p["text"] for p in xlsx + docx + pdf)


def test_structuring_reports_what_records_say():
    r3 = {p["location"]: observations.structure(p)[0] for p in passages("phc02_2026-R3_report.pdf")}
    assert r3["page 1, paragraph 3"]["status"] == "unreliable"
    assert r3["page 1, paragraph 4"]["absent_evidence"] == "repair record or photograph of the water point fix"
    assert r3["page 1, paragraph 4"]["status"] is None  # "was available for review" is not water being available
    claim = observations.structure(passages("phc02_2026-R2_report.docx")[1])[0]
    assert claim["claims_completion"] and claim["absent_evidence"] == "repair invoice, maintenance log or photograph"
    row, confidence = observations.structure(passages("phc02_2026-R1_checklist.xlsx")[1])
    assert (row["topic"], row["status"], confidence) == ("hand_hygiene", "unavailable", 0.95)


def test_long_passages_are_split_not_truncated():
    text = " ".join(f"Sentence number {i} about the water pump." for i in range(80))
    parts = documents._split(text)
    assert len(parts) > 1 and all(len(p) <= documents.MAX_CHARS for p in parts)
    assert " ".join(parts) == text


@pytest.mark.parametrize("name,data", [
    ("scan.pdf", None), ("notes.txt", b"plain text"), ("fake.docx", b"PK\x03\x04not a zip"), ("report.pdf", b"PK\x03\x04")])
def test_unsupported_files_rejected(name, data):
    if data is None:  # a PDF page with no text layer, as a scanned page would be
        import pymupdf
        doc = pymupdf.open()
        doc.new_page()
        data = doc.tobytes()
    with pytest.raises(documents.UnsupportedFile):
        documents.read(name, data)
