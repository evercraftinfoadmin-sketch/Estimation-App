"""Generates back.html — the decorative side of the EverCraft Christmas card."""
import math, random

random.seed(26)
W, H = 1400, 800
P = []  # svg parts


def add(s):
    P.append(s)


def bez(p0, p1, p2, p3, t):
    u = 1 - t
    return tuple(u**3*a + 3*u*u*t*b + 3*u*t*t*c + t**3*d for a, b, c, d in zip(p0, p1, p2, p3))


def bez_d(p0, p1, p2, p3, t):
    u = 1 - t
    return tuple(3*u*u*(b-a) + 6*u*t*(c-b) + 3*t*t*(d-c) for a, b, c, d in zip(p0, p1, p2, p3))


# ---------------- snowy fir branch ----------------
NEEDLE = ["#3f5a4d", "#4b6a5b", "#57786a", "#6b8a7a"]


def twig(p0, p1, p2, p3, scale=1.0, snow=True):
    out = []
    pts = [bez(p0, p1, p2, p3, i/60) for i in range(61)]
    d = "M%.1f %.1f " % pts[0] + " ".join("L%.1f %.1f" % p for p in pts[1:])
    out.append(f'<path d="{d}" stroke="#5e4a55" stroke-width="{2.6*scale:.1f}" fill="none" stroke-linecap="round"/>')
    n = int(46*scale)
    for i in range(n):
        t = 0.02 + 0.98*i/n
        x, y = bez(p0, p1, p2, p3, t)
        dx, dy = bez_d(p0, p1, p2, p3, t)
        a = math.atan2(dy, dx)
        L = (22 - 12*t) * scale * random.uniform(.85, 1.15)
        for side in (-1, 1):
            ang = a + side*math.radians(random.uniform(42, 62))
            ex, ey = x + math.cos(ang)*L, y + math.sin(ang)*L
            c = random.choice(NEEDLE)
            out.append(f'<line x1="{x:.1f}" y1="{y:.1f}" x2="{ex:.1f}" y2="{ey:.1f}" stroke="{c}" stroke-width="{2.1*scale:.2f}" stroke-linecap="round"/>')
    if snow:
        for i in range(int(14*scale)):
            t = random.uniform(.05, .9)
            x, y = bez(p0, p1, p2, p3, t)
            dx, dy = bez_d(p0, p1, p2, p3, t)
            a = math.degrees(math.atan2(dy, dx))
            if a > 90: a -= 180
            if a < -90: a += 180
            rx = random.uniform(10, 20)*scale*(1-.4*t)
            out.append(f'<ellipse cx="{x:.1f}" cy="{y-4*scale:.1f}" rx="{rx:.1f}" ry="{rx*.28:.1f}" transform="rotate({a:.1f} {x:.1f} {y-4*scale:.1f})" fill="#fffdf9" opacity="{random.uniform(.85,1):.2f}"/>')
    return "\n".join(out)


def branch(mirror=False):
    g = []
    # main bough from the top corner
    g.append(twig((-40, 30), (120, 60), (260, 70), (430, 40), 1.25))
    g.append(twig((-30, 150), (60, 130), (150, 110), (250, 70), 1.0))
    g.append(twig((120, 58), (170, 100), (200, 150), (215, 205), .8))
    g.append(twig((280, 62), (320, 80), (350, 100), (380, 130), .6))
    g.append(twig((-20, -10), (100, 0), (220, -5), (330, -20), 1.0))
    tr = f' transform="translate({W} 0) scale(-1 1)"' if mirror else ""
    return f'<g{tr}>' + "\n".join(g) + '</g>'


# ---------------- defs ----------------
add('''<defs>
<radialGradient id="bg" cx=".5" cy=".42" r=".8">
  <stop offset="0" stop-color="#5a2c5c"/><stop offset=".55" stop-color="#43203f"/><stop offset="1" stop-color="#2a1328"/>
</radialGradient>
<radialGradient id="glow" cx=".5" cy=".5" r=".5">
  <stop offset="0" stop-color="#ffe2a8" stop-opacity=".9"/><stop offset=".35" stop-color="#ffcf86" stop-opacity=".35"/><stop offset="1" stop-color="#ffcf86" stop-opacity="0"/>
</radialGradient>
<radialGradient id="halo" cx=".5" cy=".5" r=".5">
  <stop offset="0" stop-color="#f4d8e6" stop-opacity=".22"/><stop offset="1" stop-color="#f4d8e6" stop-opacity="0"/>
</radialGradient>
<radialGradient id="oPlum" cx=".33" cy=".3" r=".8"><stop offset="0" stop-color="#c79bc0"/><stop offset=".5" stop-color="#7a3d86"/><stop offset="1" stop-color="#341534"/></radialGradient>
<radialGradient id="oPink" cx=".33" cy=".3" r=".8"><stop offset="0" stop-color="#fff6fa"/><stop offset=".5" stop-color="#eac6d8"/><stop offset="1" stop-color="#a9758f"/></radialGradient>
<radialGradient id="oCream" cx=".33" cy=".3" r=".8"><stop offset="0" stop-color="#fffdf7"/><stop offset=".55" stop-color="#efe2cc"/><stop offset="1" stop-color="#b59f84"/></radialGradient>
<linearGradient id="cap" x1="0" x2="1"><stop offset="0" stop-color="#b89a6e"/><stop offset=".5" stop-color="#f1dfbd"/><stop offset="1" stop-color="#a5865c"/></linearGradient>
<linearGradient id="snowG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fffaf4"/><stop offset="1" stop-color="#ecdbe5"/></linearGradient>
<filter id="soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="1.2"/></filter>
<filter id="shadow" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="6" stdDeviation="6" flood-color="#14060f" flood-opacity=".45"/></filter>
</defs>''')

add(f'<rect width="{W}" height="{H}" fill="url(#bg)"/>')
add(f'<ellipse cx="700" cy="380" rx="520" ry="300" fill="url(#halo)"/>')

# ---------------- background snow (bokeh) ----------------
for _ in range(150):
    x, y = random.uniform(0, W), random.uniform(0, H-120)
    if 380 < x < 1020 and 270 < y < 520 and random.random() < .8:
        continue
    r = random.choice([1, 1.3, 1.6, 2, 2.4, 3.2])
    add(f'<circle cx="{x:.0f}" cy="{y:.0f}" r="{r}" fill="#fff" opacity="{random.uniform(.25,.8):.2f}"/>')
for _ in range(14):
    x, y = random.uniform(40, W-40), random.uniform(120, 620)
    if 360 < x < 1040 and 250 < y < 540:
        continue
    s = random.uniform(.6, 1.2)
    add(f'<g transform="translate({x:.0f} {y:.0f}) scale({s:.2f}) rotate({random.uniform(0,30):.0f})" stroke="#fff" stroke-width="1.4" stroke-linecap="round" opacity=".55">'
        '<path d="M0-10V10M-8.7-5 8.7 5M-8.7 5 8.7-5M0-10l-3-3M0-10l3-3M0 10l-3 3M0 10l3 3"/></g>')

# ---------------- hanging ornaments (behind branches) ----------------
ORN = [(165, 205, 26, "oPink"), (300, 150, 20, "oCream"), (420, 120, 17, "oPlum"),
       (1235, 205, 26, "oPlum"), (1100, 150, 20, "oPink"), (980, 120, 17, "oCream")]
for x, y, r, g in ORN:
    add(f'<line x1="{x}" y1="0" x2="{x}" y2="{y-r-8}" stroke="#d9c3a5" stroke-width="1" opacity=".75"/>')
    add(f'<g filter="url(#shadow)"><rect x="{x-r*.32:.1f}" y="{y-r-9:.1f}" width="{r*.64:.1f}" height="{r*.42:.1f}" rx="2" fill="url(#cap)"/>'
        f'<circle cx="{x}" cy="{y}" r="{r}" fill="url(#{g})"/></g>')
    band = "#f6e7ef" if g == "oPlum" else "#8a5a7e"
    add(f'<path d="M{x-r*.96:.1f} {y-r*.12:.1f} Q{x} {y+r*.28:.1f} {x+r*.96:.1f} {y-r*.12:.1f}" stroke="{band}" stroke-width="1.3" fill="none" opacity=".7"/>')
    add(f'<path d="M{x-r*.9:.1f} {y+r*.2:.1f} Q{x} {y+r*.6:.1f} {x+r*.9:.1f} {y+r*.2:.1f}" stroke="{band}" stroke-width=".9" fill="none" opacity=".45"/>')
    add(f'<ellipse cx="{x-r*.38:.1f}" cy="{y-r*.4:.1f}" rx="{r*.22:.1f}" ry="{r*.13:.1f}" transform="rotate(-35 {x-r*.38:.1f} {y-r*.4:.1f})" fill="#fff" opacity=".75"/>')

# ---------------- branches ----------------
add(branch(False))
add(branch(True))

# ---------------- string lights ----------------
def lights(p0, p1, p2, p3, n):
    pts = [bez(p0, p1, p2, p3, i/80) for i in range(81)]
    d = "M%.1f %.1f " % pts[0] + " ".join("L%.1f %.1f" % p for p in pts[1:])
    add(f'<path d="{d}" stroke="#1d0d1a" stroke-width="2" fill="none" opacity=".75"/>')
    for i in range(n):
        t = (i+.5)/n
        x, y = bez(p0, p1, p2, p3, t)
        add(f'<circle cx="{x:.1f}" cy="{y+9:.1f}" r="26" fill="url(#glow)"/>')
    for i in range(n):
        t = (i+.5)/n
        x, y = bez(p0, p1, p2, p3, t)
        rot = random.uniform(-14, 14)
        add(f'<g transform="translate({x:.1f} {y:.1f}) rotate({rot:.0f})">'
            f'<rect x="-3" y="-1" width="6" height="6" rx="1" fill="#2a1626"/>'
            f'<ellipse cx="0" cy="11" rx="5" ry="7.5" fill="#ffe6b5"/>'
            f'<ellipse cx="-1.5" cy="9" rx="1.6" ry="3" fill="#fff" opacity=".9"/></g>')

lights((-20, 70), (220, 190), (480, 205), (700, 118), 11)
lights((700, 118), (920, 205), (1180, 190), (1420, 70), 11)

# ---------------- ground ----------------
add(f'<path d="M0 690 C220 650 420 672 700 668 C980 664 1180 648 1400 686 V800 H0Z" fill="#e9d6e1" opacity=".25"/>')
add(f'<path d="M0 712 C260 680 460 700 700 694 C940 688 1150 676 1400 708 V800 H0Z" fill="url(#snowG)"/>')

# ---------------- modern trees ----------------
def tree(cx, base, h, w, col, snow=True, lightsOn=False, star=False):
    tiers = 4
    s = [f'<g filter="url(#shadow)">']
    s.append(f'<rect x="{cx-w*.06:.1f}" y="{base-h*.08:.1f}" width="{w*.12:.1f}" height="{h*.1:.1f}" fill="#4a2c3e"/>')
    for k in range(tiers):
        top = base - h + k*h*.2
        bot = base - h*.06 - (tiers-1-k)*h*.18
        ww = w*(.45 + .55*(k+1)/tiers)
        s.append(f'<path d="M{cx:.1f} {top:.1f} L{cx+ww/2:.1f} {bot:.1f} Q{cx} {bot+h*.035:.1f} {cx-ww/2:.1f} {bot:.1f}Z" fill="{col}"/>')
        if snow:
            s.append(f'<path d="M{cx:.1f} {top:.1f} L{cx+ww*.2:.1f} {top+(bot-top)*.38:.1f} Q{cx+ww*.08:.1f} {top+(bot-top)*.3:.1f} {cx:.1f} {top+(bot-top)*.42:.1f} Q{cx-ww*.08:.1f} {top+(bot-top)*.3:.1f} {cx-ww*.2:.1f} {top+(bot-top)*.38:.1f}Z" fill="#fffaf5" opacity=".92"/>')
    s.append('</g>')
    if lightsOn:
        for _ in range(int(h/9)):
            fy = random.uniform(.15, .9)
            y = base - h + fy*h*.92
            half = w*.42*fy
            x = cx + random.uniform(-half, half)
            s.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="7" fill="url(#glow)"/><circle cx="{x:.1f}" cy="{y:.1f}" r="1.8" fill="#fff1d2"/>')
    if star:
        y = base - h - 10
        pts = " ".join(f"{cx+math.cos(math.radians(-90+36*i))*(9 if i%2==0 else 4):.1f},{y+math.sin(math.radians(-90+36*i))*(9 if i%2==0 else 4):.1f}" for i in range(10))
        s.append(f'<circle cx="{cx}" cy="{y}" r="20" fill="url(#glow)"/><polygon points="{pts}" fill="#fbe7c1"/>')
    return "\n".join(s)


def gift(x, base, w, h, col, rib, lid=None):
    lid = lid or col
    s = [f'<g filter="url(#shadow)">',
         f'<rect x="{x}" y="{base-h}" width="{w}" height="{h}" fill="{col}"/>',
         f'<rect x="{x-4}" y="{base-h-12}" width="{w+8}" height="14" fill="{lid}"/>',
         f'<rect x="{x+w/2-4}" y="{base-h-12}" width="8" height="{h+12}" fill="{rib}"/>',
         f'<rect x="{x}" y="{base-h*.55}" width="{w}" height="6" fill="{rib}" opacity=".85"/>',
         f'<path d="M{x+w/2} {base-h-12} C{x+w/2-26} {base-h-34} {x+w/2-30} {base-h-6} {x+w/2} {base-h-12}Z" fill="none" stroke="{rib}" stroke-width="4"/>',
         f'<path d="M{x+w/2} {base-h-12} C{x+w/2+26} {base-h-34} {x+w/2+30} {base-h-6} {x+w/2} {base-h-12}Z" fill="none" stroke="{rib}" stroke-width="4"/>',
         f'<rect x="{x-4}" y="{base-h-14}" width="{w+8}" height="4" rx="2" fill="#fffaf5" opacity=".9"/>',
         '</g>']
    return "\n".join(s)

# left group
add(tree(110, 712, 250, 150, "#7b4679", lightsOn=True, star=True))
add(tree(225, 706, 170, 110, "#e5c3d5"))
add(tree(30, 716, 150, 100, "#a57198"))
add(tree(320, 702, 120, 80, "#f4ead9"))
add(gift(175, 722, 64, 52, "#f1dfe9", "#7a3d86"))
add(gift(250, 718, 46, 38, "#5b2a68", "#f1dfbd"))
add(gift(62, 728, 54, 34, "#efe3cf", "#b07a9d"))
# right group
add(tree(1290, 712, 250, 150, "#7b4679", lightsOn=True, star=True))
add(tree(1175, 706, 170, 110, "#f4ead9"))
add(tree(1370, 716, 150, 100, "#e5c3d5"))
add(tree(1080, 702, 120, 80, "#a57198"))
add(gift(1160, 722, 64, 52, "#5b2a68", "#f1dfbd"))
add(gift(1104, 718, 46, 38, "#f1dfe9", "#7a3d86"))
add(gift(1286, 728, 54, 34, "#efe3cf", "#7a3d86"))

# snow drifts in front
add('<path d="M0 760 C160 735 330 748 470 742 C560 738 620 752 700 750 C780 752 840 738 930 742 C1070 748 1240 735 1400 760 V800 H0Z" fill="#fffaf5"/>')

svg = "\n".join(P)

html = f'''<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>EverCraft Christmas Card – Side 2</title>
<link rel="stylesheet" href="fonts.css">
<style>
  *{{margin:0;padding:0;box-sizing:border-box}}
  @page{{size:1400px 800px;margin:0}}
  html,body{{width:1400px;height:800px;background:#2a1328}}
  .card{{position:relative;width:1400px;height:800px;overflow:hidden}}
  svg{{position:absolute;inset:0}}
  .frame{{position:absolute;inset:22px;border:1px solid rgba(241,223,189,.28);pointer-events:none}}
  .center{{position:absolute;left:0;right:0;top:268px;text-align:center;color:#fbf2ea}}
  .kicker{{font-family:'Cormorant Garamond',serif;font-weight:600;font-size:19px;letter-spacing:.55em;color:#e8c9d9;padding-left:.55em}}
  .orn{{display:flex;align-items:center;justify-content:center;gap:16px;color:#f1dfbd;margin:14px 0 4px}}
  .orn i{{display:block;width:90px;height:1px;background:linear-gradient(90deg,transparent,#f1dfbd)}}
  .orn i:last-child{{transform:scaleX(-1)}}
  h1{{font-family:'Great Vibes',cursive;font-weight:400;font-size:150px;line-height:1.05;color:#fff7f0;
     text-shadow:0 0 28px rgba(255,214,150,.22),0 4px 18px rgba(20,6,15,.5)}}
  .sub{{font-family:'Cormorant Garamond',serif;font-style:italic;font-size:36px;color:#f3dbe7;margin-top:2px;letter-spacing:.02em}}
  .year{{font-family:'Cormorant Garamond',serif;font-weight:600;font-size:18px;letter-spacing:.6em;color:#d8b9cb;margin-top:18px;padding-left:.6em}}
</style>
</head>
<body>
<div class="card">
<svg viewBox="0 0 {W} {H}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
{svg}
</svg>
<div class="frame"></div>
<div class="center">
  <div class="kicker">SEASON’S GREETINGS</div>
  <div class="orn"><i></i>✦<i></i></div>
  <h1>Merry Christmas</h1>
  <div class="sub">&amp; a warm, happy New Year</div>
  <div class="year">2027</div>
</div>
</div>
</body>
</html>'''

open("back.html", "w").write(html)
print("ok", len(html))
