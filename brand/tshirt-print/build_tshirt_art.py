import sys, os
import uharfbuzz as hb
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen
import cairosvg

FD = "/tmp/claude-0/s/816296715801/scratchpad/pkg/package/files/"
OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)

NAVY = "#1C2255"
PURPLE = "#5B3CC4"

_fonts = {}
def font(w):
    if w not in _fonts:
        p = FD + f"montserrat-latin-{w}-normal.woff"
        data = open(p, "rb").read()
        tt = TTFont(p)
        face = hb.Face(tt.reader.file.read() if False else _sfnt(tt))
        _fonts[w] = (tt, hb.Font(face))
    return _fonts[w]

def _sfnt(tt):
    import io
    tt.flavor = None
    b = io.BytesIO(); tt.save(b); return b.getvalue()

def text_path(s, weight, size, tracking=0.0):
    """Return (path_d, width, cap_top, baseline) with baseline at y=0, origin x=0."""
    tt, hf = font(weight)
    upm = tt["head"].unitsPerEm
    buf = hb.Buffer(); buf.add_str(s); buf.guess_segment_properties()
    hb.shape(hf, buf, {"kern": True, "liga": False})
    gs = tt.getGlyphSet(); order = tt.getGlyphOrder()
    sc = size / upm
    pen = SVGPathPen(gs)
    x = 0
    n = len(buf.glyph_infos)
    for i, (info, pos) in enumerate(zip(buf.glyph_infos, buf.glyph_positions)):
        name = order[info.codepoint]
        tp = TransformPen(pen, (sc, 0, 0, -sc, (x + pos.x_offset) * sc, -pos.y_offset * sc))
        gs[name].draw(tp)
        x += pos.x_advance
        if i < n - 1:
            x += tracking * upm
    # ink bounds
    bp = BoundsPen(gs); xx = 0
    for info, pos in zip(buf.glyph_infos, buf.glyph_positions):
        g = gs[order[info.codepoint]]
        tp = TransformPen(bp, (1, 0, 0, 1, xx, 0)); g.draw(tp); xx += pos.x_advance + tracking * upm
    xmin, ymin, xmax, ymax = bp.bounds
    return pen.getCommands(), (xmin * sc, xmax * sc, -ymax * sc, -ymin * sc)

class Doc:
    def __init__(self): self.parts = []
    def text(self, s, weight, size, cx, baseline, fill, tracking=0.0):
        d, (x0, x1, y0, y1) = text_path(s, weight, size, tracking)
        w = x1 - x0
        tx = cx - (x0 + x1) / 2
        self.parts.append(f'<path fill="{fill}" transform="translate({tx:.3f},{baseline:.3f})" d="{d}"/>')
        return tx + x0, tx + x1, baseline + y0, baseline + y1  # ink box
    def raw(self, s): self.parts.append(s)

PHONE = ("M6.62 10.79c1.44 2.83 3.76 5.14 6.59 6.59l2.2-2.2c.27-.27.67-.36 1.02-.24 1.12.37 2.33.57 "
         "3.57.57.55 0 1 .45 1 1V20c0 .55-.45 1-1 1-9.39 0-17-7.61-17-17 0-.55.45-1 1-1h3.5c.55 0 1 "
         ".45 1 1 0 1.25.2 2.45.57 3.57.11.35.03.74-.25 1.02l-2.2 2.2z")

def logo(doc, cx, top, S):
    """Logo lockup. S = width of 'EverCraft' wordmark in units. Returns bottom y."""
    # wordmark size: find font size giving width S
    _, (a, b, _, _) = text_path("EverCraft", 700, 100)
    size = 100 * S / (b - a)
    # roof chevron
    roof_w = S * 0.84
    roof_h = roof_w * 0.31
    sw = S * 0.046
    apex_y = top + sw * 0.75
    base_y = apex_y + roof_h
    doc.raw(f'<polyline fill="none" stroke="{PURPLE}" stroke-width="{sw:.3f}" stroke-linecap="butt" '
            f'stroke-linejoin="miter" stroke-miterlimit="10" points="{cx-roof_w/2:.3f},{base_y:.3f} '
            f'{cx:.3f},{apex_y:.3f} {cx+roof_w/2:.3f},{base_y:.3f}"/>')
    # window 2x2
    ws = S * 0.105; gap = ws * 0.14; pane = (ws - gap) / 2
    wy = apex_y + roof_h * 0.42
    for r in range(2):
        for c in range(2):
            doc.raw(f'<rect fill="{PURPLE}" x="{cx-ws/2 + c*(pane+gap):.3f}" y="{wy + r*(pane+gap):.3f}" '
                    f'width="{pane:.3f}" height="{pane:.3f}"/>')
    # wordmark
    cap = size * 0.70
    baseline = base_y + S * 0.035 + cap
    doc.text("EverCraft", 700, size, cx, baseline, NAVY)
    # HOME IMPROVEMENT
    sub = size * 0.27
    y2 = baseline + size * 0.50
    doc.text("HOME IMPROVEMENT", 500, sub, cx, y2, NAVY, tracking=0.32)
    # rule
    rule_w = S * 1.20; rh = S * 0.016
    ry = y2 + sub * 0.65
    doc.raw(f'<rect fill="{PURPLE}" x="{cx-rule_w/2:.3f}" y="{ry:.3f}" width="{rule_w:.3f}" height="{rh:.3f}"/>')
    return ry + rh, rule_w

def svg(doc, W, H, wi, hi):
    return (f'<?xml version="1.0" encoding="UTF-8"?>\n'
            f'<svg xmlns="http://www.w3.org/2000/svg" width="{wi}in" height="{hi}in" viewBox="0 0 {W:.3f} {H:.3f}">\n'
            + "\n".join(doc.parts) + "\n</svg>\n")

def crop_and_write(doc, name, target_w_in, pad=8):
    # Render once to measure ink bounds, then build tight viewBox
    tmp = svg(doc, 2000, 3000, 20, 30)
    png = cairosvg.svg2png(bytestring=tmp.encode(), output_width=2000, output_height=3000)
    from PIL import Image; import io
    im = Image.open(io.BytesIO(png)); x0, y0, x1, y1 = im.getbbox()
    x0 -= pad; y0 -= pad; x1 += pad; y1 += pad
    W, H = x1 - x0, y1 - y0
    wi = target_w_in; hi = round(target_w_in * H / W, 3)
    body = svg(doc, W, H, wi, hi).replace("<path", "<path", 1)
    body = body.replace(f'viewBox="0 0 {W:.3f} {H:.3f}">', f'viewBox="{x0} {y0} {W} {H}">')
    open(f"{OUT}/{name}.svg", "w").write(body)
    cairosvg.svg2pdf(bytestring=body.encode(), write_to=f"{OUT}/{name}.pdf")
    cairosvg.svg2png(bytestring=body.encode(), write_to=f"{OUT}/{name}-300dpi.png",
                     output_width=round(wi * 300), output_height=round(hi * 300))
    print(name, f'{wi}" x {hi}"')
    return wi, hi

# ---------- BACK ----------
back = Doc(); CX = 1000
bottom, rule_w = logo(back, CX, 100, 820)
y = bottom + 105
back.text("Drywall • Painting • Stucco", 700, 66, CX, y, NAVY)
y += 92
back.text("Water & Mold Remediation", 700, 66, CX, y, NAVY)
y += 100
back.text("LIC # 1133560", 700, 40, CX, y, NAVY, tracking=0.04)
y += 120
# phone line
d, (a, b, c, e) = text_path("(747) 800-6786", 700, 108)
tw = b - a; r = 50; gapx = 28
total = 2 * r + gapx + tw
x0 = CX - total / 2
ccx = x0 + r; ccy = y - 36
s = (2 * r * 0.62) / 24
ox, oy = ccx - 12 * s, ccy - 12 * s
circle = (f"M{ccx-r:.3f},{ccy:.3f}a{r},{r} 0 1,0 {2*r},0a{r},{r} 0 1,0 {-2*r},0z")
from fontTools.svgLib.path import parse_path
pp = SVGPathPen(None); parse_path(PHONE, TransformPen(pp, (s, 0, 0, s, ox, oy)))
back.raw(f'<path fill="{PURPLE}" fill-rule="evenodd" d="{circle} {pp.getCommands()}"/>')  # handset is a knockout
tx = x0 + 2 * r + gapx - a
back.raw(f'<path fill="{NAVY}" transform="translate({tx:.3f},{y:.3f})" d="{d}"/>')
crop_and_write(back, "evercraft-tshirt-BACK-11in", 11)

# ---------- FRONT (left chest) ----------
front = Doc()
logo(front, 1000, 100, 820)
crop_and_write(front, "evercraft-tshirt-FRONT-left-chest-3.5in", 3.5)
