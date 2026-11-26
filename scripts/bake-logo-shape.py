#!/usr/bin/env python3
"""
Marchio OW: dalla maschera PNG ai contorni per l'estrusione 3D.

    public/ow-glyph.png  --(alpha, contorni, smussatura)-->  public/ow-shape.json

Il JSON tiene la gerarchia: ogni gruppo ha un profilo esterno e le sue
controforme (gli occhielli dell'otto). Coordinate centrate in (0,0) col
lato lungo pari a 1, pronte per THREE.Shape.

Dipendenze: numpy, opencv-python-headless, Pillow.
    python3 -m venv .venv && .venv/bin/pip install numpy opencv-python-headless Pillow
    .venv/bin/python scripts/bake-logo-shape.py
"""
import json

import cv2
import numpy as np
from PIL import Image

SRC = "public/ow-glyph.png"
OUT = "public/ow-shape.json"
UPSCALE = 4        # si traccia in grande: i contorni escono meno scalettati
SMOOTH = 9         # finestra della media mobile sul contorno (in punti)
EPSILON = 0.55     # semplificazione in px alla risoluzione originale

alpha = np.array(Image.open(SRC).split()[-1])
mask = (alpha > 127).astype(np.uint8) * 255
big = cv2.resize(mask, None, fx=UPSCALE, fy=UPSCALE, interpolation=cv2.INTER_CUBIC)
big = (big > 127).astype(np.uint8) * 255

# RETR_CCOMP: livello 0 = sagome piene, livello 1 = i loro buchi
contours, hierarchy = cv2.findContours(big, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
hierarchy = hierarchy[0]


def clean(c):
    pts = c[:, 0, :].astype(np.float64)
    if len(pts) < 8:
        return None
    # media mobile circolare: toglie la scala a gradini del pixel
    k = min(SMOOTH, len(pts) // 2 * 2 - 1)
    if k >= 3:
        pad = np.concatenate([pts[-k:], pts, pts[:k]])
        ker = np.ones(k) / k
        pts = np.stack(
            [np.convolve(pad[:, 0], ker, "same"), np.convolve(pad[:, 1], ker, "same")], 1
        )[k:-k]
    simplified = cv2.approxPolyDP(
        pts.astype(np.float32).reshape(-1, 1, 2), EPSILON * UPSCALE, True
    )[:, 0, :]
    return simplified if len(simplified) >= 3 else None


groups = []
for i, h in enumerate(hierarchy):
    if h[3] != -1:  # ha un padre: è un buco, lo prende il suo gruppo
        continue
    if cv2.contourArea(contours[i]) < 50 * UPSCALE**2:
        continue
    outer = clean(contours[i])
    if outer is None:
        continue
    holes = []
    child = h[2]
    while child != -1:
        if cv2.contourArea(contours[child]) >= 50 * UPSCALE**2:
            hole = clean(contours[child])
            if hole is not None:
                holes.append(hole)
        child = hierarchy[child][0]
    groups.append((outer, holes))

allpts = np.concatenate([g[0] for g in groups] + [h for g in groups for h in g[1]])
lo, hi = allpts.min(0), allpts.max(0)
size = (hi - lo).max()
centre = (lo + hi) / 2


def norm(pts):
    # y verso l'alto: in immagine cresce verso il basso
    out = (pts - centre) / size
    return [[round(float(x), 5), round(float(-y), 5)] for x, y in out]


data = {
    "source": SRC,
    "aspect": round(float((hi[0] - lo[0]) / (hi[1] - lo[1])), 4),
    "groups": [{"outer": norm(o), "holes": [norm(h) for h in hs]} for o, hs in groups],
}
with open(OUT, "w") as f:
    json.dump(data, f)

n_pts = sum(len(g["outer"]) + sum(len(h) for h in g["holes"]) for g in data["groups"])
n_holes = sum(len(g["holes"]) for g in data["groups"])
print(f"{OUT}: {len(groups)} sagome, {n_holes} controforme, {n_pts} punti")
