# Deterministic local document extractor for AISEP Skills (PDF / DOCX / XLSX).
# Zero external dependencies required for DOCX/XLSX; uses PyMuPDF (fitz) / pypdf for PDF
# including automatic scanned-PDF detection & page-to-PNG rasterization for multimodal vision.

import json
import os
import sys
import zipfile
import xml.etree.ElementTree as ET


def extract_pdf(file_path, out_dir, max_visual_pages=4, max_chars=60000):
    pages_text = []
    page_count = 0
    visual_images = []
    scanned = False

    try:
        import fitz  # PyMuPDF
        doc = fitz.open(file_path)
        page_count = len(doc)
        total_non_ws = 0
        for idx in range(page_count):
            txt = (doc[idx].get_text("text") or "").strip()
            total_non_ws += len("".join(txt.split()))
            if txt:
                pages_text.append(f"--- Page {idx + 1} ---\n{txt}")
        # Detect scanned PDF (very little extractable text across pages)
        if page_count > 0 and total_non_ws < 40 and max_visual_pages > 0 and out_dir:
            scanned = True
            os.makedirs(out_dir, exist_ok=True)
            render_limit = min(page_count, max_visual_pages)
            for idx in range(render_limit):
                pix = doc[idx].get_pixmap(dpi=144)
                img_name = f"page-{idx + 1}.png"
                img_path = os.path.join(out_dir, img_name)
                pix.save(img_path)
                visual_images.append({"page": idx + 1, "file": img_name, "width": pix.width, "height": pix.height})
        doc.close()
    except ImportError:
        from pypdf import PdfReader
        reader = PdfReader(file_path)
        page_count = len(reader.pages)
        total_non_ws = 0
        for idx, page in enumerate(reader.pages):
            txt = (page.extract_text() or "").strip()
            total_non_ws += len("".join(txt.split()))
            if txt:
                pages_text.append(f"--- Page {idx + 1} ---\n{txt}")
        if page_count > 0 and total_non_ws < 40:
            scanned = True

    combined = "\n\n".join(pages_text)
    truncated = False
    if len(combined) > max_chars:
        combined = combined[:max_chars] + "\n\n[...内容较长已按策略上限截断]"
        truncated = True
    return {
        "ok": True,
        "skill": "pdf-reader",
        "pages": page_count,
        "scanned": scanned,
        "visualImages": visual_images,
        "truncated": truncated,
        "text": combined,
    }


def extract_docx(file_path, max_chars=60000):
    ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
    blocks = []
    with zipfile.ZipFile(file_path, "r") as zf:
        if "word/document.xml" not in zf.namelist():
            return {"ok": False, "error": "INVALID_DOCX"}
        root = ET.fromstring(zf.read("word/document.xml"))
        body = root.find("w:body", ns)
        if body is None:
            body = root
        for child in body:
            tag = child.tag.split("}")[-1]
            if tag == "p":
                texts = [t.text for t in child.findall(".//w:t", ns) if t.text]
                line = "".join(texts).strip()
                if line:
                    blocks.append(line)
            elif tag == "tbl":
                rows_md = []
                for tr in child.findall(".//w:tr", ns):
                    cells = []
                    for tc in tr.findall("./w:tc", ns):
                        ctext = " ".join(
                            "".join(t.text for t in p.findall(".//w:t", ns) if t.text).strip()
                            for p in tc.findall(".//w:p", ns)
                        ).strip()
                        cells.append(ctext.replace("|", "\\|"))
                    if any(cells):
                        rows_md.append("| " + " | ".join(cells) + " |")
                if rows_md:
                    if len(rows_md) >= 1:
                        cols = rows_md[0].count("|") - 1
                        sep = "| " + " | ".join(["---"] * max(1, cols)) + " |"
                        rows_md.insert(1, sep)
                    blocks.append("\n".join(rows_md))
    combined = "\n\n".join(blocks)
    truncated = False
    if len(combined) > max_chars:
        combined = combined[:max_chars] + "\n\n[...内容较长已按策略上限截断]"
        truncated = True
    return {
        "ok": True,
        "skill": "office-reader",
        "paragraphs": len(blocks),
        "truncated": truncated,
        "text": combined,
    }


def extract_xlsx(file_path, max_chars=60000):
    ns = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
    sheets_out = []
    sheet_names = []
    with zipfile.ZipFile(file_path, "r") as zf:
        shared = []
        if "xl/sharedStrings.xml" in zf.namelist():
            sroot = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in sroot.findall(".//s:si", ns):
                shared.append("".join(t.text or "" for t in si.findall(".//s:t", ns)))
        wb_names = {}
        if "xl/workbook.xml" in zf.namelist():
            wroot = ET.fromstring(zf.read("xl/workbook.xml"))
            for idx, sh in enumerate(wroot.findall(".//s:sheet", ns), start=1):
                wb_names[idx] = sh.attrib.get("name", f"Sheet{idx}")
        sheet_files = sorted(
            [n for n in zf.namelist() if n.startswith("xl/worksheets/sheet") and n.endswith(".xml")]
        )
        for idx, sf in enumerate(sheet_files, start=1):
            sname = wb_names.get(idx, f"Sheet{idx}")
            sheet_names.append(sname)
            root = ET.fromstring(zf.read(sf))
            rows_md = []
            for row in root.findall(".//s:sheetData/s:row", ns):
                vals = []
                for c in row.findall("./s:c", ns):
                    t = c.attrib.get("t", "")
                    v_el = c.find("./s:v", ns)
                    val = ""
                    if t == "s" and v_el is not None and v_el.text is not None:
                        si_idx = int(v_el.text)
                        val = shared[si_idx] if 0 <= si_idx < len(shared) else ""
                    elif t == "inlineStr":
                        val = "".join(x.text or "" for x in c.findall(".//s:t", ns))
                    elif v_el is not None and v_el.text is not None:
                        val = v_el.text
                    vals.append(str(val).strip().replace("|", "\\|"))
                if any(vals):
                    rows_md.append("| " + " | ".join(vals) + " |")
                if len(rows_md) >= 200:
                    rows_md.append("*(仅展示前 200 行)*")
                    break
            if rows_md:
                cols = max(1, rows_md[0].count("|") - 1)
                rows_md.insert(1, "| " + " | ".join(["---"] * cols) + " |")
                sheets_out.append(f"### 工作表：{sname}\n" + "\n".join(rows_md))

    combined = "\n\n".join(sheets_out)
    truncated = False
    if len(combined) > max_chars:
        combined = combined[:max_chars] + "\n\n[...内容较长已按策略上限截断]"
        truncated = True
    return {
        "ok": True,
        "skill": "office-reader",
        "sheets": sheet_names,
        "truncated": truncated,
        "text": combined,
    }


def main():
    if len(sys.argv) < 3:
        print(json.dumps({"ok": False, "error": "MISSING_ARGS"}, ensure_ascii=False))
        sys.exit(1)
    kind = sys.argv[1].lower()
    file_path = sys.argv[2]
    out_dir = sys.argv[3] if len(sys.argv) > 3 else ""
    max_visual = int(sys.argv[4]) if len(sys.argv) > 4 else 4
    max_chars = int(sys.argv[5]) if len(sys.argv) > 5 else 60000
    try:
        if kind == "pdf":
            res = extract_pdf(file_path, out_dir, max_visual, max_chars)
        elif kind == "docx":
            res = extract_docx(file_path, max_chars)
        elif kind == "xlsx":
            res = extract_xlsx(file_path, max_chars)
        else:
            res = {"ok": False, "error": f"UNSUPPORTED_KIND:{kind}"}
        print(json.dumps(res, ensure_ascii=False))
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
        sys.exit(1)


if __name__ == "__main__":
    main()
