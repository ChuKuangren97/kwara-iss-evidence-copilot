"""Read a text-based PDF, DOCX or XLSX into short, located passages. No OCR: a file without text is rejected."""
import io
import re
import zipfile

MAX_CHARS = 1200  # well under the embedding model's 512-token limit; longer passages are split, never truncated
NOTICE = "SYNTHETIC DEMONSTRATION DATA"


class UnsupportedFile(Exception):
    pass


def kind_of(file_name: str, data: bytes) -> str:
    ext = file_name.rsplit(".", 1)[-1].lower() if "." in file_name else ""
    if ext == "pdf" and data.startswith(b"%PDF"):
        return "pdf"
    if ext in ("docx", "xlsx") and data.startswith(b"PK"):
        try:
            names = zipfile.ZipFile(io.BytesIO(data)).namelist()
        except zipfile.BadZipFile:
            raise UnsupportedFile("Corrupt file") from None
        if (ext == "docx" and "word/document.xml" in names) or (ext == "xlsx" and "xl/workbook.xml" in names):
            return ext
    raise UnsupportedFile("Only text-based PDF, DOCX and XLSX files are accepted")


def _is_heading(text: str) -> bool:
    return text.startswith(NOTICE) or (len(text.split()) <= 12 and not text.rstrip().endswith((".", "!", "?")))


def _split(text: str) -> list[str]:
    if len(text) <= MAX_CHARS:
        return [text]
    parts, current = [], ""
    for sentence in re.split(r"(?<=[.!?])\s+", text):
        if current and len(current) + len(sentence) + 1 > MAX_CHARS:
            parts.append(current)
            current = ""
        while len(sentence) > MAX_CHARS:  # a single overlong sentence is cut at word boundaries
            cut = sentence.rfind(" ", 0, MAX_CHARS) or MAX_CHARS
            parts.append(sentence[:cut])
            sentence = sentence[cut:].strip()
        current = f"{current} {sentence}".strip()
    return parts + ([current] if current else [])


def _narrative(paragraphs: list[tuple[str, str]]) -> list[dict]:
    out = []
    for location, text in paragraphs:
        text = " ".join(text.split())
        if not text or _is_heading(text):
            continue
        pieces = _split(text)
        for i, piece in enumerate(pieces, 1):
            out.append({"text": piece, "location": location + (f", part {i}" if len(pieces) > 1 else ""),
                        "observation_type": "narrative_observation", "source": {}})
    return out


def read(file_name: str, data: bytes) -> list[dict]:
    """Passages: {text, location, observation_type, source}. Raises UnsupportedFile."""
    kind = kind_of(file_name, data)
    if kind == "pdf":
        import pymupdf
        doc = pymupdf.open(stream=data, filetype="pdf")
        paras = [(f"page {p.number + 1}, paragraph {i}", block[4])
                 for p in doc for i, block in enumerate(p.get_text("blocks", sort=True), 1) if block[6] == 0]
        passages = _narrative(paras)
    elif kind == "docx":
        from docx import Document
        doc = Document(io.BytesIO(data))
        paras = [(f"paragraph {i}", p.text) for i, p in enumerate(doc.paragraphs, 1)
                 if not p.style.name.lower().startswith(("heading", "title"))]
        passages = _narrative(paras)
    else:
        from openpyxl import load_workbook
        passages = []
        for ws in load_workbook(io.BytesIO(data), read_only=True, data_only=True).worksheets:
            header = None
            for r, row in enumerate(ws.iter_rows(values_only=True), 1):
                cells = ["" if c is None else str(c).strip() for c in row]
                if header is None:
                    if [c.lower() for c in cells[:2]] == ["item", "response"]:
                        header = r
                    continue
                if not cells or not cells[0]:
                    continue
                item, response = cells[0], cells[1] if len(cells) > 1 else ""
                note = cells[2] if len(cells) > 2 else ""
                text = f"{item}: {response}" + (f". {note}" if note else "")
                passages.append({"text": text, "location": f"{ws.title}!A{r}:C{r}", "observation_type": "checklist_item",
                                 "source": {"item": item, "response": response, "note": note}})
    if not passages:
        raise UnsupportedFile("No extractable text: the file may be scanned or empty")
    return passages
