#!/usr/bin/env python3
"""Turn a generated sprite on flat #FF00FF magenta into a game-ready PNG (docs/sprites.md, step 3).

    python3 scripts/key-sprite.py IN.png OUT.png [--size small|medium|medium-large|large] [--frame 256] [--flier | --building]

- Keys out magenta with a soft edge (alpha from distance to magenta) and despills the pink fringe.
  Keeps any transparency the image already has (some generators key the background themselves).
- Trims, scales the subject to its size class (share of frame height), and puts the feet on the
  baseline (7/8 down the frame) so every unit stands at the same height; fliers are centred.
  Buildings (--building) fill the frame and stand on its bottom edge.
"""
import argparse
from PIL import Image

SIZE = {'small': 0.70, 'medium': 0.80, 'medium-large': 0.88, 'large': 0.97}

def key(im: Image.Image) -> Image.Image:
    im = im.convert('RGBA')
    px = im.load()
    w, h = im.size
    for y in range(h):
        for x in range(w):
            r, g, b, a0 = px[x, y]
            if a0 == 0:
                px[x, y] = (0, 0, 0, 0)
                continue
            # "magenta-ness": how far red and blue exceed green
            m = min(r, b) - g
            if m > 150 and r > 180 and b > 180:
                px[x, y] = (0, 0, 0, 0)
            elif m > 40:
                a = max(0, min(255, int(255 * (150 - m) / 110)))
                # despill: pull red/blue down toward green
                r2 = min(r, g + (r - g) * a // 255 + 10)
                b2 = min(b, g + (b - g) * a // 255 + 10)
                px[x, y] = (r2, g, b2, min(a0, a))
    return im

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('src'); ap.add_argument('dst')
    ap.add_argument('--size', default='medium', choices=SIZE)
    ap.add_argument('--frame', type=int, default=256)
    ap.add_argument('--flier', action='store_true')
    ap.add_argument('--building', action='store_true', help='fill the frame, base on the bottom edge')
    a = ap.parse_args()
    im = key(Image.open(a.src))
    im = im.crop(im.getbbox())
    F = a.frame
    target_h = F * SIZE[a.size]
    if a.building:
        target_h = F * 0.97
    s = min(target_h / im.height, (F * (0.97 if a.building else 0.98)) / im.width)
    im = im.resize((max(1, round(im.width * s)), max(1, round(im.height * s))), Image.LANCZOS)
    out = Image.new('RGBA', (F, F), (0, 0, 0, 0))
    x = (F - im.width) // 2
    y = (F - im.height) // 2 if a.flier else (F - 4 - im.height if a.building else round(F * 7 / 8) - im.height)
    out.alpha_composite(im, (x, max(0, y)))
    out.save(a.dst, optimize=True)
    print(f'{a.dst}: {F}x{F}, subject {im.width}x{im.height}')

if __name__ == '__main__':
    main()
