"""Fit each character (same scale for its 5 poses), add white sticker border, 200x200 webp, contact sheet."""
import sys
from PIL import Image, ImageFilter
d = sys.argv[1]; keys = sys.argv[2].split(",")
for k in keys:
    ims = [Image.open(f"{d}/{k}_{z}.png").convert("RGBA") for z in range(1, 6)]
    probe = ims[:4] + [Image.open(f"{d}/{k}_5nofx.png").convert("RGBA")]
    boxes = [im.split()[3].point(lambda v: 255 if v > 8 else 0).getbbox() for im in probe]
    x0 = min(b[0] for b in boxes); y0 = min(b[1] for b in boxes); x1 = max(b[2] for b in boxes); y1 = max(b[3] for b in boxes)
    side = max(x1 - x0, y1 - y0) + 14
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    for z, im in enumerate(ims, 1):
        a = im.split()[3]
        border = a.point(lambda v: 255 if v > 20 else 0).filter(ImageFilter.MaxFilter(9)).filter(ImageFilter.GaussianBlur(1.2))
        white = Image.new("RGBA", im.size, (255, 255, 255, 0)); white.putalpha(border)
        im = Image.alpha_composite(white, im)
        box = (int(cx - side / 2), int(cy - side / 2), int(cx + side / 2), int(cy + side / 2))
        canvas = Image.new("RGBA", (box[2] - box[0], box[3] - box[1]), (0, 0, 0, 0))
        canvas.paste(im.crop(box), (0, 0))
        canvas.resize((200, 200), Image.LANCZOS).save(f"{d}/{k}_{z}.webp", "WEBP", quality=88, method=6)
sheet = Image.new("RGB", (1000, 200 * len(keys)), "white")
for r, k in enumerate(keys):
    for z in range(1, 6):
        im = Image.open(f"{d}/{k}_{z}.webp"); sheet.paste(im, (z * 200 - 200, r * 200), im)
sheet.save(f"{d}/sheet.png")
