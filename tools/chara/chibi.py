"""Chibi badminton characters drawn as SVG (5 poses = heart-rate zones 1..5)."""
import math, sys, json

OL = "#5b4038"   # outline
SKIN = "#ffe3cf"
SKIN_SH = "#f6c9b0"

def P(x, y): return (float(x), float(y))
def f(v): return f"{v:.1f}"

def rot(p, deg, o=(0, 0)):
    a = math.radians(deg); x, y = p[0] - o[0], p[1] - o[1]
    return (o[0] + x * math.cos(a) - y * math.sin(a), o[1] + x * math.sin(a) + y * math.cos(a))

def add(a, b): return (a[0] + b[0], a[1] + b[1])

def limb(pts, w, color, sock=None, sock_color="#fff"):
    d = "M" + " L".join(f"{f(x)} {f(y)}" for x, y in pts)
    s = f'<path d="{d}" fill="none" stroke="{OL}" stroke-width="{w+4.2}" stroke-linecap="round" stroke-linejoin="round"/>'
    s += f'<path d="{d}" fill="none" stroke="{color}" stroke-width="{w}" stroke-linecap="round" stroke-linejoin="round"/>'
    if sock:
        a, b = pts[-2], pts[-1]
        m = (a[0] + (b[0] - a[0]) * (1 - sock), a[1] + (b[1] - a[1]) * (1 - sock))
        s += f'<path d="M{f(m[0])} {f(m[1])} L{f(b[0])} {f(b[1])}" stroke="{sock_color}" stroke-width="{w+0.4}" stroke-linecap="round"/>'
    return s

def shoe(p, ang, accent):
    x, y = p
    return (f'<g transform="translate({f(x)} {f(y)}) rotate({f(ang)})">'
            f'<path d="M-7 -3 Q-7 -8 0 -8 Q6 -8 9 -2 Q12 1 11 4 L-8 4 Q-9 0 -7 -3Z" fill="#fff" stroke="{OL}" stroke-width="2"/>'
            f'<path d="M-8 2 L11 2" stroke="{accent}" stroke-width="2"/>'
            f'<path d="M-1 -6 L4 -4 M0 -3 L5 -1" stroke="#b9b0b5" stroke-width="1.1"/></g>')

def racket(hand, ang, frame, grip):
    # ang: direction from hand to racket head, degrees (0 = right, 90 = down)
    hx, hy = hand
    g = f'<g transform="translate({f(hx)} {f(hy)}) rotate({f(ang)})">'
    g += f'<path d="M-4 0 L20 0" stroke="{OL}" stroke-width="6" stroke-linecap="round"/><path d="M-4 0 L12 0" stroke="{grip}" stroke-width="4" stroke-linecap="round"/>'
    g += f'<path d="M12 0 L26 0" stroke="{frame}" stroke-width="2.2"/>'
    cx = 39
    g += f'<clipPath id="cl{abs(hash((hx,hy,ang)))%99999}"><ellipse cx="{cx}" cy="0" rx="13" ry="10.5"/></clipPath>'
    cid = f"cl{abs(hash((hx,hy,ang)))%99999}"
    g += f'<ellipse cx="{cx}" cy="0" rx="13" ry="10.5" fill="rgba(255,255,255,.75)"/>'
    lines = "".join(f'<path d="M{cx-14+i*3} -12 L{cx-14+i*3} 12"/>' for i in range(10)) + "".join(f'<path d="M{cx-14} {-12+i*3} L{cx+14} {-12+i*3}"/>' for i in range(9))
    g += f'<g clip-path="url(#{cid})" stroke="#c9c2c6" stroke-width=".7">{lines}</g>'
    g += f'<ellipse cx="{cx}" cy="0" rx="13.5" ry="11" fill="none" stroke="{OL}" stroke-width="4.4"/>'
    g += f'<ellipse cx="{cx}" cy="0" rx="13.5" ry="11" fill="none" stroke="{frame}" stroke-width="2.4"/>'
    g += '</g>'
    return g

def shuttle(p, ang=0, s=1):
    x, y = p
    return (f'<g transform="translate({f(x)} {f(y)}) rotate({f(ang)}) scale({s})">'
            f'<path d="M0 -3 L-6 -14 L6 -14 Z" fill="#fff" stroke="{OL}" stroke-width="1.5" stroke-linejoin="round"/>'
            f'<path d="M-2 -5 L-3 -13 M2 -5 L3 -13 M-4.5 -10 L4.5 -10" stroke="#c9c2c6" stroke-width=".8"/>'
            f'<circle cx="0" cy="-1" r="3.4" fill="#fff" stroke="{OL}" stroke-width="1.5"/></g>')

def sweat(x, y, s=1, ang=0):
    return (f'<g transform="translate({f(x)} {f(y)}) rotate({ang}) scale({s})"><path d="M0 -6 Q5 1 3 4 Q0 7 -3 4 Q-5 1 0 -6Z" fill="#9edcff" stroke="#4a95c8" stroke-width="1.2"/>'
            f'<circle cx="-1" cy="2" r="1" fill="#fff"/></g>')

def flame(x, y, s, ang=0):
    return (f'<g transform="translate({f(x)} {f(y)}) rotate({ang}) scale({s})">'
            f'<path d="M0 -22 Q6 -12 9 -6 Q14 2 8 9 Q3 13 0 13 Q-3 13 -8 9 Q-14 2 -9 -6 Q-7 -2 -4 -2 Q-6 -12 0 -22Z" fill="#ff7a1f" opacity=".92"/>'
            f'<path d="M0 -8 Q4 -2 5 2 Q7 8 2 10 Q0 11 -2 10 Q-7 8 -5 2 Q-4 -2 0 -8Z" fill="#ffd23f"/></g>')

# ---------------- head ----------------

def eyes(z, iris, boy=False):
    s = ""
    for side in (-1, 1):
        ex, ey = side * 11.5, 5
        if z == 5:   # >< squeeze
            s += f'<path d="M{f(ex - side*5)} {ey-5} L{f(ex + side*4)} {ey} L{f(ex - side*5)} {ey+5}" fill="none" stroke="{OL}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>'
            continue
        ry = 7.6 if z != 4 else 6.4
        s += f'<ellipse cx="{f(ex)}" cy="{f(ey)}" rx="6.2" ry="{ry}" fill="{iris}" stroke="{OL}" stroke-width="1.4"/>'
        s += f'<ellipse cx="{f(ex)}" cy="{f(ey+1.5)}" rx="3.4" ry="{ry-3.4}" fill="#2a1a17"/>'
        s += f'<ellipse cx="{f(ex)}" cy="{f(ey+4)}" rx="4" ry="2.2" fill="#fff" opacity=".22"/>'
        s += f'<circle cx="{f(ex - 2)}" cy="{f(ey - 2.8)}" r="2.3" fill="#fff"/><circle cx="{f(ex + 2.4)}" cy="{f(ey + 2.6)}" r="1.1" fill="#fff"/>'
        # upper lash
        top = ey - ry
        lid_y = top + (2.5 if z == 4 else 0.5)
        s += f'<path d="M{f(ex - 7)} {f(lid_y + 2.5)} Q{f(ex)} {f(lid_y - 2.5)} {f(ex + 7)} {f(lid_y + 2)}" fill="none" stroke="{OL}" stroke-width="2.6" stroke-linecap="round"/>'
        if not boy: s += f'<path d="M{f(ex + side*6.5)} {f(lid_y + 2)} l{side*2.2} -1.6" stroke="{OL}" stroke-width="1.8" stroke-linecap="round"/>'
    # brows
    for side in (-1, 1):
        ex = side * 11.5
        if z in (1, 2):
            s += f'<path d="M{f(ex - 4.5)} -7 Q{f(ex)} -9.5 {f(ex + 4.5)} -7" fill="none" stroke="{OL}" stroke-width="{2.4 if boy else 1.6}" stroke-linecap="round"/>'
        else:
            inner, outer = ex - side * 4.5, ex + side * 4.5
            k = {3: 2.5, 4: 4, 5: 4.5}[z]
            s += f'<path d="M{f(inner)} {f(-6 + k/2)} L{f(outer)} {f(-8 - k/2)}" stroke="{OL}" stroke-width="2" stroke-linecap="round"/>'
    return s

def mouth(z):
    if z == 1:
        return f'<path d="M-4 17 Q0 21 4 17" fill="none" stroke="{OL}" stroke-width="1.8" stroke-linecap="round"/>'
    if z == 2:
        return (f'<path d="M-6 15 Q0 15.5 6 15 Q5 24 0 24 Q-5 24 -6 15Z" fill="#c8455c" stroke="{OL}" stroke-width="1.6" stroke-linejoin="round"/>'
                f'<path d="M-3 21.5 Q0 19 3 21.5 Q2 23.6 0 23.6 Q-2 23.6 -3 21.5Z" fill="#ff8fa3"/>')
    if z == 3:
        return (f'<path d="M-4 18 Q0 16 4 18 Q3 21.5 0 21.5 Q-3 21.5 -4 18Z" fill="#c8455c" stroke="{OL}" stroke-width="1.5" stroke-linejoin="round"/>')
    if z == 4:
        return (f'<rect x="-7.5" y="14.5" width="15" height="7.5" rx="3" fill="#fff" stroke="{OL}" stroke-width="1.6"/>'
                f'<path d="M-7 18.2 L7 18.2 M-3 14.8 L-3 21.8 M1 14.8 L1 21.8 M5 15 L5 21.5" stroke="{OL}" stroke-width=".9"/>')
    return (f'<path d="M-8 14 Q0 12 8 14 Q8 27 0 27 Q-8 27 -8 14Z" fill="#b83a52" stroke="{OL}" stroke-width="1.7" stroke-linejoin="round"/>'
            f'<path d="M-5 23 Q0 19 5 23 Q4 26.4 0 26.4 Q-4 26.4 -5 23Z" fill="#ff8fa3"/>'
            f'<path d="M-6 14.2 Q0 13 6 14.2 L5.5 16 Q0 15 -5.5 16Z" fill="#fff"/>')

def hair_back(style, c):
    if style == "long":
        return (f'<path d="M-34 -6 Q-40 18 -33 36 Q-37 48 -28 56 Q-22 62 -16 56 L16 56 Q22 62 28 56 Q37 48 33 36 Q40 18 34 -6 Q30 -40 0 -40 Q-30 -40 -34 -6Z" fill="{c}" stroke="{OL}" stroke-width="2"/>'
                f'<path d="M-28 30 Q-32 44 -26 54 M28 30 Q32 44 26 54" fill="none" stroke="{OL}" stroke-width="1" opacity=".5"/>')
    if style == "braids":
        s = f'<ellipse cx="0" cy="-4" rx="35" ry="34.5" fill="{c}" stroke="{OL}" stroke-width="2"/>'
        for side in (-1, 1):
            x = side * 27
            for i in range(5):
                s += f'<ellipse cx="{f(x + side * (1 if i % 2 else -1))}" cy="{f(18 + i * 8.5)}" rx="6.2" ry="5.6" fill="{c}" stroke="{OL}" stroke-width="1.8"/>'
            s += f'<path d="M{f(x)} 58 l{side*-1} 9 l{side*2} -1 l{side*1} 6" fill="none" stroke="{c}" stroke-width="4" stroke-linecap="round"/>'
            s += (f'<g transform="translate({f(x)} 58)"><path d="M0 0 L-8 -5 L-8 5Z M0 0 L8 -5 L8 5Z" fill="#ff7fae" stroke="{OL}" stroke-width="1.4" stroke-linejoin="round"/>'
                  f'<circle r="2.6" fill="#ff7fae" stroke="{OL}" stroke-width="1.4"/></g>')
        return s
    if style == "bun":
        return (f'<circle cx="2" cy="-40" r="14" fill="{c}" stroke="{OL}" stroke-width="2"/>'
                f'<path d="M-6 -44 Q2 -50 10 -42" fill="none" stroke="#fff" stroke-width="1.6" opacity=".35"/>'
                f'<ellipse cx="0" cy="-4" rx="35" ry="34.5" fill="{c}" stroke="{OL}" stroke-width="2"/>'
                f'<path d="M-9 -30 Q2 -25 12 -30" fill="none" stroke="#e94b4b" stroke-width="5" stroke-linecap="round"/>'
                f'<path d="M-9 -30 Q2 -25 12 -30" fill="none" stroke="{OL}" stroke-width="1" opacity=".6"/>')
    if style == "buzz":
        return f'<ellipse cx="0" cy="-3" rx="33" ry="32.5" fill="{c}" stroke="{OL}" stroke-width="2"/>'
    return f'<ellipse cx="0" cy="-4" rx="35" ry="34.5" fill="{c}" stroke="{OL}" stroke-width="2"/>'

def hair_front(style, c):
    hl = '<path d="M-18 -26 Q-4 -34 12 -30" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" opacity=".35"/>'
    if style == "pixie":
        d = ("M-35 8 Q-40 -2 -34 -6 C-38 -38 34 -44 36 -6 Q41 0 35 8 L32 -2 L28 4 L26 -8 "
             "Q16 -8 10 -18 Q4 -8 -6 -12 Q-14 -2 -24 -4 Q-26 2 -30 6 L-31 -1 Z")
        return (f'<path d="{d}" fill="{c}" stroke="{OL}" stroke-width="2" stroke-linejoin="round"/>' + hl +
                f'<path d="M10 -18 Q6 -10 -2 -9 M-6 -12 Q-12 -6 -20 -5" fill="none" stroke="{OL}" stroke-width="1" opacity=".55"/>'
                f'<rect x="17" y="-20" width="12" height="4.5" rx="2" transform="rotate(-25 23 -18)" fill="#ffd23f" stroke="{OL}" stroke-width="1.4"/>')
    if style == "braids":
        d = "M-33 6 C-36 -36 36 -36 33 6 L30 -4 L24 -10 L16 -9 L8 -12 L0 -10 L-8 -12 L-16 -9 L-24 -10 L-30 -4 Z"
        return f'<path d="{d}" fill="{c}" stroke="{OL}" stroke-width="2" stroke-linejoin="round"/>' + hl + f'<path d="M0 -33 L0 -22" stroke="{OL}" stroke-width="1.2"/>'
    if style == "bun":
        d = "M-33 4 C-36 -36 36 -36 33 4 L29 -6 L22 -8 L18 -14 L10 -10 L6 -16 L-2 -10 L-8 -15 L-14 -9 L-22 -11 L-28 -4 Z"
        return f'<path d="{d}" fill="{c}" stroke="{OL}" stroke-width="2" stroke-linejoin="round"/>' + hl
    if style == "long":
        d = "M-34 10 C-38 -36 36 -38 34 6 L30 -6 Q20 -8 12 -16 Q0 -8 -14 -14 Q-22 -8 -28 -8 Q-31 0 -34 10Z"
        return (f'<path d="{d}" fill="{c}" stroke="{OL}" stroke-width="2" stroke-linejoin="round"/>' + hl +
                f'<path d="M-31 -14 Q0 -44 31 -14" fill="none" stroke="{OL}" stroke-width="7.2" stroke-linecap="round"/>'
                f'<path d="M-31 -14 Q0 -44 31 -14" fill="none" stroke="#2f3f78" stroke-width="4.6" stroke-linecap="round"/>')
    if style == "buzz":
        d = "M-31 2 Q-34 -12 -30 -20 C-24 -36 24 -36 30 -20 Q34 -12 31 2 L28 -6 Q26 -14 20 -16 Q0 -22 -20 -16 Q-26 -14 -28 -6 Z"
        dots = "".join(f'<path d="M{x} {y} l1.8 -1.2" stroke="#fff" stroke-width=".9" opacity=".3"/>' for x, y in [(-18,-24),(-8,-28),(4,-29),(14,-26),(22,-20),(-24,-18),(0,-24),(10,-21),(-12,-20)])
        return f'<path d="{d}" fill="{c}" stroke="{OL}" stroke-width="2" stroke-linejoin="round"/>' + dots + hl
    if style == "center":
        d = ("M-34 6 L-40 -4 L-35 -10 L-42 -20 L-33 -24 L-36 -34 L-24 -34 L-20 -44 L-10 -38 L0 -46 L8 -38 L20 -44 L22 -34 "
             "L36 -34 L33 -24 L42 -20 L35 -10 L40 -4 L34 6 L31 -2 Q26 -4 20 -2 Q16 -10 10 -14 Q4 -18 1 -24 "
             "Q-3 -18 -9 -14 Q-16 -10 -20 -2 Q-26 -4 -31 -2 Z")
        return (f'<path d="{d}" fill="{c}" stroke="{OL}" stroke-width="2" stroke-linejoin="round"/>' + hl +
                f'<path d="M1 -24 Q-6 -14 -18 -6 M1 -24 Q8 -14 18 -6" fill="none" stroke="#fff" stroke-width="1" opacity=".3"/>')
    raise ValueError(style)

def head(ch, z, cx, cy, tilt):
    s = f'<g transform="translate({f(cx)} {f(cy)}) rotate({f(tilt)})">'
    # ears
    for side in (-1, 1):
        s += f'<ellipse cx="{side*30}" cy="6" rx="5" ry="6.5" fill="{SKIN}" stroke="{OL}" stroke-width="1.8"/>'
    s += f'<path d="M-30 0 Q-31 26 0 29 Q31 26 30 0 Q30 -28 0 -29 Q-30 -28 -30 0Z" fill="{SKIN}" stroke="{OL}" stroke-width="2"/>'
    bl = "#ff8fa3" if z < 5 else "#ff5d7a"
    bo = ".55" if z < 4 else ".8"
    s += f'<ellipse cx="-19" cy="14" rx="{6 if z<5 else 7.5}" ry="3.4" fill="{bl}" opacity="{bo}"/><ellipse cx="19" cy="14" rx="{6 if z<5 else 7.5}" ry="3.4" fill="{bl}" opacity="{bo}"/>'
    if z >= 4:
        s += f'<path d="M-23 12 l2 3 M-19 12 l2 3 M17 12 l2 3 M21 12 l2 3" stroke="{OL}" stroke-width=".9" opacity=".6"/>'
    s += eyes(z, ch["iris"], ch.get("boy", False))
    s += mouth(z)
    s += hair_front(ch["hair"], ch["hairc"])
    if ch.get("glasses"):
        pass
    s += "</g>"
    return s

# ---------------- body ----------------

def torso(ch, hip, neck):
    vx, vy = neck[0] - hip[0], neck[1] - hip[1]
    L = math.hypot(vx, vy)
    th = math.degrees(math.atan2(vx, -vy))
    def T(p): return add(rot(p, th), hip)
    sh = ch["shirt"]; body = ch.get("body", "#fff")
    g = f'<g transform="translate({f(hip[0])} {f(hip[1])}) rotate({f(th)})">'
    # bottoms
    if ch["bottom"] == "skirt":
        g += f'<path d="M-15 -6 L15 -6 L21 14 Q0 18 -21 14 Z" fill="{ch["pants"]}" stroke="{OL}" stroke-width="2" stroke-linejoin="round"/>'
        g += f'<path d="M-6 -4 L-9 13 M6 -4 L9 13" stroke="{OL}" stroke-width="1" opacity=".5"/>'
    else:
        g += f'<path d="M-15 -6 L15 -6 L18 13 L2 13 L0 5 L-2 13 L-18 13 Z" fill="{ch["pants"]}" stroke="{OL}" stroke-width="2" stroke-linejoin="round"/>'
        g += f'<path d="M-17 10 L-3 10 M3 10 L17 10" stroke="{ch["accent"]}" stroke-width="1.6"/>'
    # shirt (raglan: white body, coloured sleeves & collar)
    top = -L
    g += (f'<path d="M-15.5 {f(top+3)} Q-16 {f(top)} -10 {f(top)} L10 {f(top)} Q16 {f(top)} 15.5 {f(top+3)} L14.5 -3 Q0 0 -14.5 -3 Z" '
          f'fill="{body}" stroke="{OL}" stroke-width="2" stroke-linejoin="round"/>')
    g += f'<path d="M-15.5 {f(top+3)} Q-16 {f(top)} -10 {f(top)} L-5 {f(top)} L-15 {f(top+15)} Z" fill="{sh}" stroke="{OL}" stroke-width="1.4" stroke-linejoin="round"/>'
    g += f'<path d="M15.5 {f(top+3)} Q16 {f(top)} 10 {f(top)} L5 {f(top)} L15 {f(top+15)} Z" fill="{sh}" stroke="{OL}" stroke-width="1.4" stroke-linejoin="round"/>'
    g += f'<path d="M-5 {f(top)} Q0 {f(top+5)} 5 {f(top)}" fill="{SKIN}" stroke="{OL}" stroke-width="1.6"/>'
    g += f'<path d="M-6 {f(top+0.2)} Q0 {f(top+7)} 6 {f(top+0.2)}" fill="none" stroke="{sh}" stroke-width="2.2"/>'
    if ch.get("logo"):
        g += f'<path d="M3 {f(top+14)} q2 -3 4 0 q2 -3 4 0 q0 3 -4 6 q-4 -3 -4 -6z" fill="{sh}" opacity=".9"/>'
    g += f'<path d="M-14.5 -3 Q0 0 14.5 -3" fill="none" stroke="{sh}" stroke-width="2"/>'
    g += "</g>"
    shoulders = (T((-13, top + 6)), T((13, top + 6)))
    hips = (T((-8.5, 8)), T((8.5, 8)))
    return g, shoulders, hips, th

def sleeve(p, ang, color):
    return f'<g transform="translate({f(p[0])} {f(p[1])}) rotate({f(ang)})"><path d="M-5 -8.5 Q9 -10 12 0 Q9 10 -5 8.5 Q-8 0 -5 -8.5Z" fill="{color}" stroke="{OL}" stroke-width="1.6" stroke-linejoin="round"/></g>'

def angle(a, b): return math.degrees(math.atan2(b[1] - a[1], b[0] - a[0]))

def hand(p):
    return f'<circle cx="{f(p[0])}" cy="{f(p[1])}" r="5.6" fill="{SKIN}" stroke="{OL}" stroke-width="1.8"/>'

POSES = {
    1: dict(head=(100, 56, 0), neck=(100, 93), hip=(100, 129),
            back=dict(el=(84, 114), ha=(83, 128)), front=dict(el=(118, 114), ha=(124, 125)),
            racket=55, legB=dict(kn=(92, 154), ft=(91, 175)), legF=dict(kn=(108, 154), ft=(110, 175)),
            shoeB=0, shoeF=0, shuttle=((156, 110), -20), shadow=(100, 186, 34)),
    2: dict(head=(103, 56, 5), neck=(102, 92), hip=(98, 127),
            back=dict(el=(82, 108), ha=(76, 98)), front=dict(el=(122, 110), ha=(130, 101)),
            racket=-55, legB=dict(kn=(86, 150), ft=(72, 164)), legF=dict(kn=(114, 144), ft=(110, 166)),
            shoeB=-30, shoeF=10, shuttle=None, shadow=(98, 188, 28), puff=True),
    3: dict(head=(100, 60, 0), neck=(100, 95), hip=(100, 131),
            back=dict(el=(76, 112), ha=(70, 102)), front=dict(el=(128, 106), ha=(134, 90)),
            racket=-72, legB=dict(kn=(80, 155), ft=(73, 178)), legF=dict(kn=(120, 155), ft=(127, 178)),
            shoeB=-6, shoeF=6, shuttle=((60, 48), 25), shadow=(100, 188, 40)),
    4: dict(head=(80, 76, -14), neck=(92, 106), hip=(114, 128),
            back=dict(el=(118, 98), ha=(132, 90)), front=dict(el=(72, 122), ha=(58, 132)),
            racket=150, legB=dict(kn=(138, 153), ft=(158, 176)), legF=dict(kn=(88, 150), ft=(72, 176)),
            shoeB=20, shoeF=-8, shuttle=((26, 112), -60), shadow=(108, 188, 52), speed=True, sweat=True),
    5: dict(head=(98, 64, -8), neck=(100, 98), hip=(104, 133),
            back=dict(el=(76, 94), ha=(66, 80)), front=dict(el=(132, 86), ha=(136, 64)),
            racket=-62, legB=dict(kn=(120, 150), ft=(138, 158)), legF=dict(kn=(94, 156), ft=(100, 174)),
            shoeB=-40, shoeF=-10, shuttle=((178, 30), 210), shadow=(102, 192, 22), flames=True, sweat=True),
}

def draw(ch, z, fx=True):
    p = POSES[z]
    out = []
    if fx and p.get("flames"):
        for (x, y, s, a) in [(30, 150, 1.25, -15), (170, 140, 1.3, 15), (44, 100, .95, -20), (160, 92, 1.0, 20), (58, 186, 1.1, -5), (146, 186, 1.15, 5), (100, 196, .9, 0)]:
            out.append(flame(x, y, s, a))
    if p.get("shadow"):
        x, y, r = p["shadow"]
        out.append(f'<ellipse cx="{x}" cy="{y}" rx="{r}" ry="4" fill="#5b4038" opacity=".12"/>')
    if p.get("speed"):
        for i, (x, y, l) in enumerate([(150, 96, 30), (158, 112, 24), (146, 132, 34), (168, 124, 20)]):
            out.append(f'<path d="M{x} {y} l{l} 0" stroke="#a9b8c8" stroke-width="2" stroke-linecap="round"/>')
    if p.get("puff"):
        out.append(f'<path d="M58 166 q-6 -2 -10 2 M60 174 q-8 -1 -12 3" fill="none" stroke="#c9c2c6" stroke-width="2" stroke-linecap="round"/>')
    tor, (shL, shR), (hpL, hpR), th = torso(ch, P(*p["hip"]), P(*p["neck"]))
    # which shoulder is "back" arm: back arm uses shL, front arm uses shR
    b, fr = p["back"], p["front"]
    out.append(limb([hpL, P(*p["legB"]["kn"]), P(*p["legB"]["ft"])], 11, SKIN, sock=.3))
    out.append(shoe(add(P(*p["legB"]["ft"]), (1, 3)), p["shoeB"], ch["accent"]))
    out.append(limb([shL, P(*b["el"]), P(*b["ha"])], 9.5, SKIN))
    out.append(hand(P(*b["ha"])))
    out.append(sleeve(shL, angle(shL, P(*b["el"])), ch["shirt"]))
    out.append(limb([P(*p["neck"]), add(P(*p["head"][:2]), (0, 18))], 8, SKIN))
    hx0, hy0, tl0 = p["head"]
    out.append(f'<g transform="translate({f(hx0)} {f(hy0)}) rotate({f(tl0)})">' + hair_back(ch["hair"], ch["hairc"]) + '</g>')
    out.append(tor)
    out.append(limb([hpR, P(*p["legF"]["kn"]), P(*p["legF"]["ft"])], 11, SKIN, sock=.3))
    out.append(shoe(add(P(*p["legF"]["ft"]), (1, 3)), p["shoeF"], ch["accent"]))
    hx, hy, tilt = p["head"]
    out.append(head(ch, z, hx, hy, tilt))
    out.append(limb([shR, P(*fr["el"]), P(*fr["ha"])], 9.5, SKIN))
    out.append(sleeve(shR, angle(shR, P(*fr["el"])), ch["shirt"]))
    out.append(racket(P(*fr["ha"]), p["racket"], ch["frame"], ch["grip"]))
    out.append(hand(P(*fr["ha"])))
    if p.get("shuttle"):
        (sx, sy), sa = p["shuttle"]
        out.append(shuttle((sx, sy), sa, 1.1))
    if p.get("sweat"):
        out.append(sweat(hx + 40, hy - 18, 1.2, 15))
        out.append(sweat(hx - 40, hy - 10, 1.0, -15))
        if z == 5:
            out.append(sweat(hx + 34, hy + 6, .9, 30))
    if z == 3:
        out.append(f'<path d="M{hx+38} {hy-30} l5 -6 M{hx+42} {hy-22} l7 -2" stroke="{OL}" stroke-width="1.8" stroke-linecap="round"/>')
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="-40 -40 280 280" width="560" height="560">' + "".join(out) + "</svg>")

CHARS = {
    "badI": dict(label="ショート", hair="pixie", hairc="#5b3a29", iris="#7a4a2c", shirt="#8cc63f", pants="#3a3236", bottom="skirt", accent="#8cc63f", frame="#6aa82e", grip="#333"),
    "badJ": dict(label="三つ編み", hair="braids", hairc="#2b2430", iris="#4b3550", shirt="#ff8fb8", pants="#ffffff", bottom="shorts", accent="#ff8fb8", frame="#e86a9a", grip="#fff"),
    "badK": dict(label="お団子", hair="bun", hairc="#4a2f24", iris="#6b3b2a", shirt="#e94b4b", pants="#2f3f78", bottom="shorts", accent="#e94b4b", frame="#d83c3c", grip="#333"),
    "badL": dict(label="ロング", hair="long", hairc="#b67d50", iris="#8a5a2c", shirt="#2f3f78", pants="#ffffff", bottom="skirt", accent="#2f3f78", frame="#2f3f78", grip="#fff"),
    "badM": dict(label="坊主", hair="buzz", hairc="#2e2a2c", iris="#5a3a28", shirt="#ff9a3c", pants="#2e2a2c", bottom="shorts", boy=True, accent="#ff9a3c", frame="#e57d1c", grip="#333"),
    "badN": dict(label="ツンツン頭", hair="center", hairc="#2a2f45", iris="#3d4a6b", shirt="#5cb8f0", pants="#ffffff", bottom="shorts", boy=True, accent="#5cb8f0", frame="#3a9ad6", grip="#333"),
}

if __name__ == "__main__":
    import os
    outdir = sys.argv[1]
    os.makedirs(outdir, exist_ok=True)
    for k, ch in CHARS.items():
        for z in range(1, 6):
            open(f"{outdir}/{k}_{z}.svg", "w").write(draw(ch, z))
        open(f"{outdir}/{k}_5nofx.svg", "w").write(draw(ch, 5, fx=False))
    json.dump({k: v["label"] for k, v in CHARS.items()}, open(f"{outdir}/labels.json", "w"), ensure_ascii=False)
