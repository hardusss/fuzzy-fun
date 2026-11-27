"""Cut the fuzzy mascot out of its plain dark background.

Usage:  python cutout.py new-pose.png another-pose.png
Writes  <name>.png (1024x1024, transparent) and <name>.webp into ./out
Every pose gets the same body height and the same feet baseline,
so swapping images in the app does not make the character jump.
Needs:  pip install pillow numpy scipy
"""
import sys, os, numpy as np
from PIL import Image
from scipy import ndimage as ndi

CANVAS, BODY_H, BASELINE = 1024, 740, 960

def matte(path):
    a = np.asarray(Image.open(path).convert('RGB')).astype(np.float32)
    lum = a.max(axis=2)
    bg = np.median(np.concatenate([a[:12].reshape(-1, 3), a[-12:].reshape(-1, 3)]), axis=0)
    hl = (a[..., 0] > 95) & (lum > 170)             # bright yellowish strands: only real fur has them
    foot = int(np.where(hl.sum(axis=1) > 8)[0].max())
    yy = np.arange(a.shape[0])[:, None]
    xx = np.arange(a.shape[1])[None, :]
    zone = yy > foot - int(a.shape[0] * 0.07)
    # per-row horizontal extent of real fur near the floor; the reflection lies outside of it
    lo = np.full(a.shape[0], np.nan); hi = np.full(a.shape[0], np.nan)
    for y in range(foot - int(a.shape[0] * 0.07), foot + 1):
        xs = np.where(hl[y])[0]
        if len(xs) >= 3:
            lo[y], hi[y] = xs.min(), xs.max()
    idx = np.where(~np.isnan(lo))[0]
    lo = np.interp(np.arange(len(lo)), idx, lo[idx]); hi = np.interp(np.arange(len(hi)), idx, hi[idx])
    lo = ndi.minimum_filter1d(lo, 9); hi = ndi.maximum_filter1d(hi, 9)
    allowed = (xx >= lo[:, None] - 8) & (xx <= hi[:, None] + 8)
    core = np.where(zone, ndi.binary_closing(lum > 150, iterations=3) & allowed, lum > 110)
    core[foot + 3:, :] = False
    lab, n = ndi.label(core)
    sizes = ndi.sum(core, lab, range(1, n + 1))
    main_id = 1 + int(np.argmax(sizes))
    body = lab == main_id
    # keep small separate details above the floor (e.g. the "zzz"), drop specks
    extra = np.zeros_like(body)
    for i, s in enumerate(sizes, start=1):
        if i != main_id and s > 250:
            ys = np.where(lab == i)[0]
            if ys.max() < foot - 60:
                extra |= lab == i
    core = ndi.binary_opening(ndi.binary_fill_holes(body | extra), iterations=1)
    soft = np.clip((lum - 46.0) / (125.0 - 46.0), 0, 1)
    band = np.where(zone, ndi.binary_dilation(core, iterations=7), ndi.binary_dilation(core, iterations=38))
    dist = ndi.distance_transform_edt(~core)
    soft = np.where(zone, soft * np.clip(1 - dist / 7.0, 0, 1), soft)
    alpha = np.where(core, 1.0, soft * band) * np.clip(1 - (yy - (foot + 1)) / 6.0, 0, 1)
    alpha = ndi.gaussian_filter(alpha, 0.6)
    alpha = np.where(ndi.binary_erosion(core, iterations=2) & (yy < foot), 1.0, alpha)
    al = np.clip(alpha, 1e-3, 1)[..., None]
    rgb = np.where(alpha[..., None] > 0.999, a, np.clip((a - (1 - al) * bg) / al, 0, 255))
    img = Image.fromarray(np.dstack([rgb, alpha * 255]).astype(np.uint8), 'RGBA')
    body = ndi.binary_fill_holes(body)
    ys, xs = np.where(body)
    top = int(ys.min())
    lower = body[int(top + (foot - top) * 0.6):foot]
    cx = float(np.where(lower)[1].mean())
    return img, top, foot, cx


if __name__ == '__main__':
    os.makedirs('out', exist_ok=True)
    for path in sys.argv[1:]:
        name = os.path.splitext(os.path.basename(path))[0]
        img, top, foot, cx = matte(path)
        s = BODY_H / (foot - top)
        r = img.resize((round(img.width * s), round(img.height * s)), Image.LANCZOS)
        canvas = Image.new('RGBA', (CANVAS, CANVAS), (0, 0, 0, 0))
        canvas.alpha_composite(r, (round(CANVAS / 2 - cx * s), round(BASELINE - foot * s)))
        canvas.save(f'out/{name}.png')
        canvas.save(f'out/{name}.webp', quality=90, method=6)
        print('out/' + name + '.png')
