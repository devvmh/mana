#!/usr/bin/env python3
"""Turn the painted terrain set into the Overworld's terrain textures.

    python3 scripts/terrain-art.py SRC_DIR [OUT_DIR]

SRC_DIR holds the generated 1024 px textures (terrain-*-seamless.png and
transition-*-seamless.png; see docs/sprites.md). Writes WebP files to
apps/client/src/overworld/terrain/:

- ground, water, forest, cliff: seamless fills. Each is colour-matched to its side of the
  matching transition strip so fills and edges agree.
- edge-water, edge-forest, edge-cliff: bands cut from the transition strips, with the
  boundary on the band's midline, faded to transparent at both long edges. The renderer
  lays them along polygon edges (top = outside, the grass; bottom = inside).
- scorch: a round decal of charred, glowing ground for Burn zones.
"""
import glob
import os
import sys

import numpy as np
from PIL import Image


def find(src: str, name: str) -> Image.Image:
    hits = sorted(glob.glob(os.path.join(src, '**', f'{name}*.png'), recursive=True))
    if not hits:
        sys.exit(f'missing {name}*.png in {src}')
    return Image.open(hits[0]).convert('RGB')


def match(img: Image.Image, ref: np.ndarray) -> Image.Image:
    """Per-channel mean/std transfer so img's colours match the reference region."""
    a = np.asarray(img, dtype=np.float32)
    m, s = a.reshape(-1, 3).mean(0), a.reshape(-1, 3).std(0) + 1e-3
    rm, rs = ref.reshape(-1, 3).mean(0), ref.reshape(-1, 3).std(0)
    out = (a - m) / s * rs + rm
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8))


def rows(img: Image.Image, a: float, b: float) -> np.ndarray:
    arr = np.asarray(img, dtype=np.float32)
    h = arr.shape[0]
    return arr[int(h * a) : int(h * b)]


def band(img: Image.Image, boundary: float, half: float) -> Image.Image:
    """A strip centred on the boundary row, faded out toward both long edges."""
    w, h = img.size
    top, bot = int(h * (boundary - half)), int(h * (boundary + half))
    strip = img.crop((0, top, w, bot)).convert('RGBA')
    bh = bot - top
    y = np.arange(bh, dtype=np.float32) / (bh - 1)
    alpha = np.clip(np.minimum(y / 0.38, (1 - y) / 0.38), 0, 1) ** 1.2
    arr = np.asarray(strip).copy()
    arr[..., 3] = (alpha[:, None] * 255).astype(np.uint8)
    return Image.fromarray(arr).resize((1024, round(1024 * bh / w)), Image.LANCZOS)


def scorch(img: Image.Image) -> Image.Image:
    """The charred, ember-lit top of the burning-grass strip as a soft round decal."""
    w, h = img.size
    sq = img.crop((w // 4, 0, w // 4 + int(h * 0.42), int(h * 0.42))).resize((512, 512), Image.LANCZOS)
    arr = np.asarray(sq.convert('RGBA')).copy()
    yy, xx = np.mgrid[0:512, 0:512].astype(np.float32)
    r = np.hypot(xx - 255.5, yy - 255.5) / 256
    arr[..., 3] = (np.clip((1 - r) / 0.35, 0, 1) * 255).astype(np.uint8)
    return Image.fromarray(arr)


def main():
    src = sys.argv[1]
    out = sys.argv[2] if len(sys.argv) > 2 else 'apps/client/src/overworld/terrain'
    os.makedirs(out, exist_ok=True)
    gw = find(src, 'transition-grass-water')
    gf = find(src, 'transition-grass-forest')
    gr = find(src, 'transition-grass-rock')
    files = {
        'ground': match(find(src, 'terrain-grass-4'), rows(gw, 0.0, 0.3)),
        'water': match(find(src, 'terrain-water-2'), rows(gw, 0.6, 1.0)),
        'forest': match(find(src, 'terrain-forest-2'), rows(gf, 0.65, 1.0)),
        'cliff': match(find(src, 'terrain-rock-2'), rows(gr, 0.65, 1.0)),
        'edge-water': band(gw, 0.42, 0.22),
        'edge-forest': band(gf, 0.45, 0.22),
        'edge-cliff': band(gr, 0.46, 0.24),
        'scorch': scorch(find(src, 'transition-burning-grass')),
    }
    for name, img in files.items():
        path = os.path.join(out, f'{name}.webp')
        img.save(path, 'WEBP', quality=80, method=6)
        print(f'{path}: {img.size[0]}x{img.size[1]}, {os.path.getsize(path) // 1024} KB')


if __name__ == '__main__':
    main()
