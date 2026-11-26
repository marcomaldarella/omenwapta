#!/usr/bin/env python3
"""
Da PNG del marchio a SVG pulito.

    .venv/bin/python scripts/trace-mark.py <input.png> <output.svg> [--invert]

Traccia i contorni con la gerarchia (RETR_CCOMP): i contorni di primo livello
sono le forme piene, quelli annidati sono le controforme — le O, la P, la A
del lettering, gli occhielli del marchio. Senza gerarchia uscirebbero pieni.
Il tracciato è levigato con una media mobile circolare prima di semplificare,
se no restano i gradini del pixel.

Dipendenze: numpy, opencv-python-headless, Pillow.
"""
import sys

import cv2
import numpy as np
from PIL import Image

UPSCALE = 4  # si traccia in grande: contorni meno scalettati
SMOOTH = 9  # finestra della media mobile, in punti
EPSILON = 0.5  # semplificazione, in px alla risoluzione originale


def load_mask(path, invert):
    im = Image.open(path)
    if im.mode in ("RGBA", "LA") and np.array(im.split()[-1]).min() < 250:
        # c'è una trasparenza vera: il disegno è il canale alpha
        a = np.array(im.split()[-1])
    else:
        # disegno opaco su fondo pieno: il disegno è il più scuro dei due
        a = 255 - np.array(im.convert("L"))
    if invert:
        a = 255 - a
    return (a > 110).astype(np.uint8) * 255


def clean(contour, scale):
    pts = contour[:, 0, :].astype(np.float64)
    if len(pts) < 8:
        return None
    k = min(SMOOTH, len(pts) // 2 * 2 - 1)
    if k >= 3:
        pad = np.concatenate([pts[-k:], pts, pts[:k]])
        ker = np.ones(k) / k
        pts = np.stack(
            [np.convolve(pad[:, 0], ker, "same"), np.convolve(pad[:, 1], ker, "same")], 1
        )[k:-k]
    out = cv2.approxPolyDP(pts.astype(np.float32).reshape(-1, 1, 2), EPSILON * scale, True)
    return out[:, 0, :] if len(out) >= 3 else None


def trace(path, invert):
    mask = load_mask(path, invert)
    big = cv2.resize(mask, None, fx=UPSCALE, fy=UPSCALE, interpolation=cv2.INTER_CUBIC)
    big = (big > 127).astype(np.uint8) * 255
    contours, hierarchy = cv2.findContours(big, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
    hierarchy = hierarchy[0]

    min_area = 40 * UPSCALE**2
    shapes = []
    for i, h in enumerate(hierarchy):
        if h[3] != -1 or cv2.contourArea(contours[i]) < min_area:
            continue
        outer = clean(contours[i], UPSCALE)
        if outer is None:
            continue
        holes = []
        child = h[2]
        while child != -1:
            if cv2.contourArea(contours[child]) >= min_area:
                hole = clean(contours[child], UPSCALE)
                if hole is not None:
                    holes.append(hole)
            child = hierarchy[child][0]
        shapes.append((outer, holes))
    return shapes


def to_svg(shapes, out):
    pts = np.concatenate([s[0] for s in shapes] + [h for s in shapes for h in s[1]])
    lo, hi = pts.min(0), pts.max(0)
    size = hi - lo

    def path(c):
        p = (c - lo)
        return "M" + "L".join(f"{x:.2f},{y:.2f}" for x, y in p) + "Z"

    d = " ".join(path(o) + " " + " ".join(path(h) for h in hs) for o, hs in shapes)
    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size[0]:.2f} {size[1]:.2f}">'
        f'<path fill="currentColor" fill-rule="evenodd" d="{d}"/></svg>'
    )
    with open(out, "w") as f:
        f.write(svg)
    n_holes = sum(len(h) for _, h in shapes)
    print(
        f"{out}: {len(shapes)} forme, {n_holes} controforme, "
        f"{len(pts)} punti, viewBox {size[0]:.0f}x{size[1]:.0f}"
    )


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    if len(args) != 2:
        print(__doc__)
        sys.exit(1)
    to_svg(trace(args[0], "--invert" in sys.argv), args[1])
