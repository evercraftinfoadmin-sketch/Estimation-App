"""Adds the decorative overlay (branches, lights, ornaments, snow) to front.html.
Re-runnable: replaces everything between the DECO markers."""
import importlib.util, io, contextlib, random, math, re

spec = importlib.util.spec_from_file_location("bb", "build_back.py")
bb = importlib.util.module_from_spec(spec)
with contextlib.redirect_stdout(io.StringIO()):
    spec.loader.exec_module(bb)  # also rebuilds back.html (deterministic)
twig, bez = bb.twig, bb.bez
random.seed(11)
P = []
add = P.append

add('''<defs>
<radialGradient id="fglow" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#ffd690" stop-opacity=".85"/><stop offset=".4" stop-color="#ffcf86" stop-opacity=".3"/><stop offset="1" stop-color="#ffcf86" stop-opacity="0"/></radialGradient>
<radialGradient id="fPlum" cx=".33" cy=".3" r=".8"><stop offset="0" stop-color="#c79bc0"/><stop offset=".5" stop-color="#7a3d86"/><stop offset="1" stop-color="#341534"/></radialGradient>
<radialGradient id="fPink" cx=".33" cy=".3" r=".8"><stop offset="0" stop-color="#fff6fa"/><stop offset=".5" stop-color="#e3b9cf"/><stop offset="1" stop-color="#a06c88"/></radialGradient>
<radialGradient id="fCream" cx=".33" cy=".3" r=".8"><stop offset="0" stop-color="#fffdf7"/><stop offset=".55" stop-color="#efe2cc"/><stop offset="1" stop-color="#b59f84"/></radialGradient>
<linearGradient id="fcap" x1="0" x2="1"><stop offset="0" stop-color="#b89a6e"/><stop offset=".5" stop-color="#f1dfbd"/><stop offset="1" stop-color="#a5865c"/></linearGradient>
<filter id="fsh" x="-40%" y="-40%" width="180%" height="180%"><feDropShadow dx="0" dy="4" stdDeviation="4" flood-color="#3e1f3a" flood-opacity=".3"/></filter>
<symbol id="flake" viewBox="-12 -12 24 24"><g stroke="currentColor" stroke-width="1.3" stroke-linecap="round" fill="none">
<path d="M0-10V10M-8.7-5 8.7 5M-8.7 5 8.7-5"/><path d="M-2.5-7.5 0-5 2.5-7.5M-2.5 7.5 0 5 2.5 7.5M-7.7-1.2-4.3-2.5-5.2-5.8M7.7 1.2 4.3 2.5 5.2 5.8M-7.7 1.2-4.3 2.5-5.2 5.8M7.7-1.2 4.3-2.5 5.2-5.8"/></g></symbol>
</defs>''')


def flake(x, y, s, color, op):
    add(f'<use href="#flake" x="{x-12*s:.0f}" y="{y-12*s:.0f}" width="{24*s:.0f}" height="{24*s:.0f}" style="color:{color}" opacity="{op}"/>')


def ornament(x, y, r, g, string_from=None):
    if string_from is not None:
        add(f'<line x1="{x}" y1="{string_from}" x2="{x}" y2="{y-r-6}" stroke="#8a5a7e" stroke-width="1"/>')
    add(f'<g filter="url(#fsh)"><rect x="{x-r*.32:.1f}" y="{y-r-7:.1f}" width="{r*.64:.1f}" height="{r*.42:.1f}" rx="2" fill="url(#fcap)"/>'
        f'<circle cx="{x}" cy="{y}" r="{r}" fill="url(#{g})"/></g>')
    band = "#f6e7ef" if g == "fPlum" else "#8a5a7e"
    add(f'<path d="M{x-r*.95:.1f} {y-r*.1:.1f} Q{x} {y+r*.3:.1f} {x+r*.95:.1f} {y-r*.1:.1f}" stroke="{band}" stroke-width="1.2" fill="none" opacity=".65"/>')
    add(f'<ellipse cx="{x-r*.38:.1f}" cy="{y-r*.4:.1f}" rx="{r*.22:.1f}" ry="{r*.13:.1f}" transform="rotate(-35 {x-r*.38:.1f} {y-r*.4:.1f})" fill="#fff" opacity=".75"/>')


def lights(p0, p1, p2, p3, n, glow=True):
    pts = [bez(p0, p1, p2, p3, i/60) for i in range(61)]
    d = "M%.1f %.1f " % pts[0] + " ".join("L%.1f %.1f" % p for p in pts[1:])
    add(f'<path d="{d}" stroke="#4a2c3e" stroke-width="1.6" fill="none" opacity=".8"/>')
    for i in range(n):
        x, y = bez(p0, p1, p2, p3, (i+.5)/n)
        rot = random.uniform(-18, 18)
        if glow:
            add(f'<circle cx="{x:.1f}" cy="{y+8:.1f}" r="20" fill="url(#fglow)"/>')
        add(f'<g transform="translate({x:.1f} {y:.1f}) rotate({rot:.0f})"><rect x="-2.5" y="-1" width="5" height="5" rx="1" fill="#4a2c3e"/>'
            f'<ellipse cx="0" cy="9" rx="4.2" ry="6.3" fill="#ffd98f"/><ellipse cx="-1.2" cy="7.5" rx="1.3" ry="2.5" fill="#fffaf0"/></g>')


def gift(x, base, w, h, col, rib):
    add(f'<g filter="url(#fsh)"><rect x="{x}" y="{base-h}" width="{w}" height="{h}" fill="{col}"/>'
        f'<rect x="{x-3}" y="{base-h-10}" width="{w+6}" height="11" fill="{col}"/>'
        f'<rect x="{x+w/2-3.5}" y="{base-h-10}" width="7" height="{h+10}" fill="{rib}"/>'
        f'<path d="M{x+w/2} {base-h-10} C{x+w/2-22} {base-h-30} {x+w/2-26} {base-h-4} {x+w/2} {base-h-10}Z" fill="none" stroke="{rib}" stroke-width="3.5"/>'
        f'<path d="M{x+w/2} {base-h-10} C{x+w/2+22} {base-h-30} {x+w/2+26} {base-h-4} {x+w/2} {base-h-10}Z" fill="none" stroke="{rib}" stroke-width="3.5"/></g>')


# ---------- LEFT PANEL (pink) ----------
# soft watermark snowflakes in the open middle area
flake(640, 520, 3.4, "#ffffff", .55)
flake(770, 400, 1.6, "#ffffff", .7)
flake(500, 470, 1.1, "#c9a3bb", .35)
flake(590, 300, 1.0, "#ffffff", .8)
for _ in range(26):
    x, y = random.uniform(520, 860), random.uniform(260, 600)
    add(f'<circle cx="{x:.0f}" cy="{y:.0f}" r="{random.choice([1.2,1.6,2.2,2.8])}" fill="#fff" opacity="{random.uniform(.5,.95):.2f}"/>')

# bottom-right corner cluster: gifts, then snowy boughs, lights, ornaments
gift(560, 738, 58, 44, "#5b2a68", "#f1dfbd")
gift(626, 738, 42, 32, "#fbf6ef", "#8a5a7e")
add(twig((905, 700), (840, 640), (790, 600), (720, 590), .8))
add(twig((905, 760), (820, 705), (760, 712), (680, 748), 1.05))
add(twig((880, 740), (840, 690), (800, 670), (760, 660), .55))
lights((690, 744), (750, 690), (820, 640), (905, 600), 7)
ornament(758, 688, 17, "fPlum")
ornament(812, 650, 13, "fPink")
ornament(850, 704, 15, "fCream")
ornament(745, 640, 11, "fPink", string_from=596)

# ---------- RIGHT PANEL (white) ----------
for (x, y, s, op) in [(930, 70, 1.0, .35), (1350, 120, 1.3, .3), (1340, 300, .8, .3), (905, 250, .7, .3),
                      (935, 560, 1.1, .3), (1355, 540, .9, .3), (1290, 60, .7, .3)]:
    flake(x, y, s, "#8a5a7e", op)
for _ in range(18):
    x, y = random.choice([random.uniform(895, 975), random.uniform(1310, 1390)]), random.uniform(30, 640)
    add(f'<circle cx="{x:.0f}" cy="{y:.0f}" r="{random.choice([1.2,1.6,2])}" fill="#c9a3bb" opacity="{random.uniform(.35,.6):.2f}"/>')

# garland along the bottom of the info panel
add(twig((860, 775), (960, 722), (1060, 728), (1160, 752), .95))
add(twig((1420, 775), (1320, 722), (1220, 728), (1120, 752), .95))
add(twig((880, 735), (930, 708), (980, 704), (1030, 714), .55))
add(twig((1400, 735), (1350, 708), (1300, 704), (1250, 714), .55))
lights((885, 708), (1000, 770), (1280, 770), (1395, 708), 12, glow=True)
ornament(1012, 734, 11, "fPink")
ornament(1140, 730, 13, "fPlum")
ornament(1268, 734, 11, "fCream")

deco = ('<!--DECO-->\n<svg class="deco" viewBox="0 0 1400 744" aria-hidden="true">\n'
        + "\n".join(p for p in P if p) + '\n</svg>\n<!--/DECO-->')

h = open("front.html").read()
if "<!--DECO-->" in h:
    h = re.sub(r"<!--DECO-->.*?<!--/DECO-->", lambda m: deco, h, flags=re.S)
else:
    h = h.replace('  <footer class="band">', deco + '\n  <footer class="band">')
    h = h.replace("</style>", "  .deco{position:absolute;left:0;top:0;width:1400px;height:744px;pointer-events:none;z-index:1}\n"
                  "  .field,h1,.msg,.wish,.info>*{position:relative;z-index:2}\n  .sig{z-index:2}\n"
                  "  .wish{font-style:italic;font-size:26px;color:var(--mauve);margin-top:34px;display:flex;align-items:center;gap:14px}\n"
                  "  .wish::before{content:\"\";width:46px;height:1px;background:var(--mauve);opacity:.6}\n</style>")
    h = h.replace('Wishing you a warm and happy New Year!</p>',
                  'Wishing you a warm and happy New Year!</p>\n    <div class="wish">With warm wishes,</div>')
open("front.html", "w").write(h)
print("ok")
