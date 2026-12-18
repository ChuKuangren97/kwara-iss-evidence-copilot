"""Write the synthetic source documents listed in data/synthetic/manifests/documents.json.

Text-based PDF, DOCX and XLSX, each headed with the synthetic-data notice. Output is byte-for-byte reproducible
(fixed metadata), so content hashes are stable. Usage: python data/generator/generate.py [output_dir]
"""
import datetime
import io
import json
import pathlib
import re
import sys
import zipfile

ROOT = pathlib.Path(__file__).resolve().parents[2]
FIXED = datetime.datetime(2026, 12, 18, 9, 0, 0)


def _zip_fixed(data: bytes) -> bytes:
    """Rewrite an Office zip with fixed timestamps so the bytes do not depend on when they were generated."""
    src, out = zipfile.ZipFile(io.BytesIO(data)), io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as dst:
        for item in src.infolist():
            info = zipfile.ZipInfo(item.filename, date_time=FIXED.timetuple()[:6])
            info.compress_type = zipfile.ZIP_DEFLATED
            body = src.read(item.filename)
            if item.filename == "docProps/core.xml":  # libraries stamp the save time here; pin it
                body = re.sub(rb"(<dcterms:(?:created|modified)[^>]*>)[^<]*", rb"\g<1>2026-12-18T09:00:00Z", body)
            dst.writestr(info, body)
    return out.getvalue()


def xlsx(title: str, notice: str, rows: list[list[str]]) -> bytes:
    from openpyxl import Workbook
    wb = Workbook()
    ws = wb.active
    ws.title = "Checklist"
    ws.append([notice])
    ws.append([title])
    ws.append(["Item", "Response", "Note"])
    for row in rows:
        ws.append(row)
    wb.properties.created = wb.properties.modified = FIXED
    buf = io.BytesIO()
    wb.save(buf)
    return _zip_fixed(buf.getvalue())


def docx(title: str, notice: str, paragraphs: list[str]) -> bytes:
    from docx import Document
    doc = Document()
    doc.add_paragraph(notice)
    doc.add_heading(title, level=1)
    for text in paragraphs:
        doc.add_paragraph(text)
    doc.core_properties.created = doc.core_properties.modified = FIXED
    buf = io.BytesIO()
    doc.save(buf)
    return _zip_fixed(buf.getvalue())


def pdf(title: str, notice: str, paragraphs: list[str]) -> bytes:
    import pymupdf
    doc = pymupdf.open()
    page = doc.new_page()
    body = "\n\n".join([notice, title, *paragraphs])
    page.insert_textbox(pymupdf.Rect(56, 56, 540, 790), body, fontsize=11, fontname="helv")
    doc.set_metadata({"title": title, "creationDate": "D:20261218090000", "modDate": "D:20261218090000"})
    return doc.tobytes(garbage=4, deflate=True, no_new_id=True)


def generate(out_dir: pathlib.Path) -> dict[str, pathlib.Path]:
    content = json.loads((ROOT / "data/generator/content.json").read_text(encoding="utf-8"))
    manifest = json.loads((ROOT / "data/synthetic/manifests/documents.json").read_text(encoding="utf-8"))["documents"]
    out_dir.mkdir(parents=True, exist_ok=True)
    written = {}
    for doc in manifest:
        spec, notice = content["documents"][doc["key"]], content["notice"]
        name = doc["file_name"]
        if name.endswith(".xlsx"):
            data = xlsx(spec["title"], notice, spec["rows"])
        elif name.endswith(".docx"):
            data = docx(spec["title"], notice, spec["paragraphs"])
        else:
            data = pdf(spec["title"], notice, spec["paragraphs"])
        (out_dir / name).write_bytes(data)
        written[doc["key"]] = out_dir / name
    return written


if __name__ == "__main__":
    target = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "data/synthetic/source-documents"
    for key, path in generate(target).items():
        print(f"{key}: {path.name}")
