"""Assemble one PNG per PDF page with exact aspect ratio and an 18px dark label bar."""
import json
import os
import sys
from reportlab.lib.colors import HexColor, white
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

SEGOE = r"C:\Windows\Fonts\segoeui.ttf"
if not os.path.exists(SEGOE):
    SEGOE = r"C:\Windows\Fonts\arial.ttf"
pdfmetrics.registerFont(TTFont("AuditLabel", SEGOE))

pages_json, out_pdf = sys.argv[1], sys.argv[2]
with open(pages_json, encoding="utf-8") as handle:
    pages = json.load(handle)

# One point per CSS pixel at deviceScaleFactor 1 leaves room for mobile labels.
SCALE = 1.0
HEADER = 18.0
BAR = HexColor("#101c2d")
TEXT = HexColor("#f2f7fb")

c = canvas.Canvas(out_pdf, pagesize=(100, 100))
c.setTitle("PassShift UI Audit")
c.setAuthor("PassShift")
c.setSubject("Curated one-screenshot-per-page UI audit - local fixture preview")

for index, page in enumerate(pages):
    path = page["path"]
    from PIL import Image as PILImage
    with PILImage.open(path) as image:
        w, h = image.size
    page_w = w * SCALE
    page_h = h * SCALE + HEADER
    c.setPageSize((page_w, page_h))
    c.setFillColor(white)
    c.rect(0, 0, page_w, page_h, fill=1, stroke=0)
    c.drawImage(path, 0, 0, width=page_w, height=h * SCALE, mask="auto")
    # 18px dark header bar above the untouched screenshot.
    c.setFillColor(BAR)
    c.rect(0, page_h - HEADER, page_w, HEADER, fill=1, stroke=0)
    c.setFillColor(TEXT)
    c.setFont("AuditLabel", 9)
    c.drawString(8, page_h - 12.6, page["label"])
    c.showPage()

c.save()
print(json.dumps({"pages": len(pages), "bytes": os.path.getsize(out_pdf), "path": out_pdf}))
