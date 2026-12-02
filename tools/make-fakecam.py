"""Fabrique une vidéo de caméra factice (/tmp/fakecam.y4m) pour le test de bout en bout :
fond seul, carte A dans le cadre, fond seul, carte B. Écrit aussi /tmp/e2e-cards.json.
Prérequis : données de test (bash tools/dev-setup.sh). Usage : python3 tools/make-fakecam.py
"""
import json

import numpy as np
from PIL import Image, ImageEnhance, ImageFilter

cards = json.load(open("store-fixture/latest/tcg-cards.json"))
A = next(c for c in cards if c["num"] == "OP01-001" and c["variant"] == "")
B = next(c for c in cards if c["num"] == "OP02-001" and c["variant"] == "Parallel")
json.dump({"A": A, "B": B}, open("/tmp/e2e-cards.json", "w"))

W, H = 720, 1280  # flux portrait, comme un téléphone tenu droit
rng = np.random.default_rng(3)


def background():
    base = np.array([96, 82, 70], dtype=np.float32)
    noise = rng.normal(0, 10, (H, W, 1)).astype(np.float32)
    grad = np.linspace(-20, 20, H, dtype=np.float32)[:, None, None]
    return np.clip(base + noise + grad, 0, 255).astype(np.uint8)


# Position du cadre de visée dans le test (fenêtre 390 x 844), reprise de styles.css
# (--panel-h, --bar-h, --band-h) et de Camera.layoutGuide() : la carte filmée doit tomber dans
# le cadre, comme quand on vise avec le téléphone.
VW, VH, PANEL, BAR, BAND, TOP = 390, 844, 176, 128, 100, 12
stage_h = VH - PANEL - BAR
avail = stage_h - BAND - TOP
gh = avail * 0.94
gw = gh * 63 / 88
if gw > VW * 0.7:
    gw, gh = VW * 0.7, VW * 0.7 * 88 / 63
scale = max(VW / W, stage_h / H)  # vidéo affichée en object-fit: cover
off_y = (stage_h - H * scale) / 2
CARD_W, CARD_H = round(gw / scale * 0.97), round(gh / scale * 0.97)
CARD_CY = round((TOP + avail / 2 - off_y) / scale)


def frame(card_id, angle=2.0, dx=8, dy=-6):
    img = Image.fromarray(background())
    if card_id:
        c = Image.open(f"fixtures/img/{card_id}.jpg").convert("RGBA").resize((CARD_W, CARD_H))
        c = c.rotate(angle, expand=True, resample=Image.BICUBIC)
        img.paste(c, ((W - c.width) // 2 + dx, CARD_CY - c.height // 2 + dy), c)
        img = ImageEnhance.Brightness(img).enhance(0.9).filter(ImageFilter.GaussianBlur(0.8))
    return img.convert("RGB")


def yuv(img):
    rgb = np.asarray(img).astype(np.float32)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    y = 0.299 * r + 0.587 * g + 0.114 * b
    u = (-0.168736 * r - 0.331264 * g + 0.5 * b + 128).reshape(H // 2, 2, W // 2, 2).mean(axis=(1, 3))
    v = (0.5 * r - 0.418688 * g - 0.081312 * b + 128).reshape(H // 2, 2, W // 2, 2).mean(axis=(1, 3))
    return b"".join(np.clip(x, 0, 255).astype(np.uint8).tobytes() for x in (y, u, v))


seq = [None] * 10 + [A["id"]] * 25 + [None] * 12 + [B["id"]] * 25
cache = {}
with open("/tmp/fakecam.y4m", "wb") as f:
    f.write(f"YUV4MPEG2 W{W} H{H} F10:1 Ip A1:1 C420jpeg\n".encode())
    for cid in seq:
        if cid not in cache:
            cache[cid] = yuv(frame(cid))
        f.write(b"FRAME\n")
        f.write(cache[cid])
print(f"OK /tmp/fakecam.y4m (A = {A['name']} {A['num']}, B = {B['name']} {B['num']} {B['variant']})")
