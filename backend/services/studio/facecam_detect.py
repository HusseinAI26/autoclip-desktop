"""Find the facecam overlay of a stream: a fixed-edge rectangle that contains a face.

A stream's camera is pasted on top of the gameplay at one place for the whole broadcast. Its
borders therefore stay in the same pixels while the gameplay underneath keeps moving. We sample
frames across the video, keep only the edges that persist in (almost) every sample, find the face
that repeats at one place, and grow a rectangle from that face to the nearest persistent border
on each side (or the frame edge when the camera touches it).

The pure geometry (`box_from_edges`) only needs numpy, so it is unit-tested with synthetic edge
maps. Frame sampling and face detection use the optional OpenCV runtime; without it, detection
reports `None` and the user draws the box in the wizard.
"""
from __future__ import annotations

import base64
import logging
import subprocess
from pathlib import Path
from statistics import median
from typing import Any

logger = logging.getLogger(__name__)

WIDTH = 640  # analysis width; boxes are returned as fractions of the frame
SAMPLES = 16
EDGE = 10.0  # grey-level step that counts as an edge in one frame
RIDGE = .12  # a border line is this much more persistent than the pixels just beside it
FRAME_EDGE = .55  # assumed border strength where the camera touches the frame edge
MIN_SCORE = .42  # weakest acceptable mean border strength of a camera box


def persistence(greys):
    """Per pixel: share of samples with a vertical / horizontal edge, and the grey-level spread over time."""
    import numpy as np
    stack = np.stack([grey.astype(np.float32) for grey in greys])
    gx = (np.abs(stack[:, :, 2:] - stack[:, :, :-2]) > EDGE).mean(axis=0)
    gy = (np.abs(stack[:, 2:, :] - stack[:, :-2, :]) > EDGE).mean(axis=0)
    gx = np.pad(gx, ((0, 0), (1, 1)))
    gy = np.pad(gy, ((1, 1), (0, 0)))
    return gx, gy, stack.std(axis=0)


def ridges(profile):
    """How much each position stands above its neighbourhood (a thin persistent line)."""
    import numpy as np
    out = np.zeros(len(profile), dtype=np.float32)
    for p in range(len(profile)):
        sides = [part.mean() for part in (profile[max(0, p - 7):max(0, p - 2)], profile[p + 3:p + 8]) if len(part)]
        # Against the quieter side: a camera border has busy gameplay on one side only.
        out[p] = profile[p] - (min(sides) if sides else 0.)
    return out


def _candidates(ridge, positions, keep=6):
    """The strongest separate ridge lines among positions."""
    chosen = []
    for p in sorted(positions, key=lambda q: -ridge[q]):
        if ridge[p] < RIDGE or len(chosen) >= keep:
            break
        if all(abs(p - q) > 3 for q in chosen):
            chosen.append(p)
    return chosen


def box_from_edges(gx, gy, face, *, reach=.35):
    """Pick the rectangle around ``face`` whose four sides are the most continuous fixed borders.

    gx / gy: per-pixel persistence (0..1) of vertical / horizontal edges, shape (H, W). A real
    camera border runs the full length of its side in every sample; a line in the room behind
    the streamer is short or broken by the person. Sides on the frame edge count as FRAME_EDGE.
    face: (x, y, w, h) pixels of the repeated face. Returns (left, top, right, bottom) or None.
    """
    import numpy as np
    H, W = gx.shape
    fx, fy, fw, fh = face
    cx, cy = fx + fw / 2, fy + fh / 2
    # Thicken by one pixel: borders are anti-aliased and may move a pixel when scaled.
    vx = np.maximum(gx, np.maximum(np.roll(gx, 1, axis=1), np.roll(gx, -1, axis=1)))
    hy = np.maximum(gy, np.maximum(np.roll(gy, 1, axis=0), np.roll(gy, -1, axis=0)))
    band_rows = slice(max(0, int(fy - fh * 1.5)), min(H, int(fy + fh * 2.5)))
    band_cols = slice(max(0, int(fx - fw * 2.5)), min(W, int(fx + fw * 3.5)))
    col_ridge = ridges(vx[band_rows].mean(axis=0))
    row_ridge = ridges(hy[:, band_cols].mean(axis=1))
    reach_x, reach_y = W * reach, H * reach
    lefts = _candidates(col_ridge, [p for p in range(2, int(fx)) if p >= cx - reach_x]) + ([0] if cx - reach_x <= 0 else [])
    rights = _candidates(col_ridge, [p for p in range(int(fx + fw), W - 2) if p <= cx + reach_x]) + ([W] if cx + reach_x >= W else [])
    tops = _candidates(row_ridge, [p for p in range(2, int(fy)) if p >= cy - reach_y]) + ([0] if cy - reach_y <= 0 else [])
    bottoms = _candidates(row_ridge, [p for p in range(int(fy + fh), H - 2) if p <= cy + reach_y]) + ([H] if cy + reach_y >= H else [])

    def vertical(p, top, bottom):
        if p in (0, W):
            return FRAME_EDGE
        return float(vx[top:bottom, p].mean()) if bottom > top else 0.

    def horizontal(p, left, right):
        if p in (0, H):
            return FRAME_EDGE
        return float(hy[p, left:right].mean()) if right > left else 0.

    best = None
    for left in lefts:
        for right in rights:
            width = right - left
            if width < fw * 1.3 or width > W * .7:
                continue
            for top in tops:
                for bottom in bottoms:
                    height = bottom - top
                    if height < fh * 1.3 or height > H * .7 or width * height > W * H * .35:
                        continue
                    if sum(p in (0, W) for p in (left, right)) + sum(p in (0, H) for p in (top, bottom)) > 2:
                        continue
                    score = (vertical(left, top, bottom) + vertical(right, top, bottom)
                             + horizontal(top, left, right) + horizontal(bottom, left, right)) / 4
                    key = (round(score, 2), width * height)
                    if best is None or key > best[0]:
                        best = (key, (left, top, right, bottom))
    if best is None or best[0][0] < MIN_SCORE:
        return None
    left, top, right, bottom = best[1]
    # A border line within a few pixels of the frame edge is the frame edge.
    left = 0 if left <= W * .012 else left
    top = 0 if top <= H * .012 else top
    right = W if right >= W * .988 else right
    bottom = H if bottom >= H * .988 else bottom
    # A line found by its gradient sits on the camera's last pixel; include it.
    return int(left), int(top), int(right + (0 if right == W else 1)), int(bottom + (0 if bottom == H else 1))


STRIP = 12  # px (at WIDTH) on each side of a candidate camera side when comparing motion
QUIET = .6  # inside a camera side, motion must be below this share of the motion outside
GAP = 8.  # ... and at least this many grey levels lower


def _side_contrast(spread, side, pos, lo, hi):
    """(outside, inside) mean temporal spread in strips beside one side of a box.

    side: 'left' | 'right' | 'top' | 'bottom'; pos: the side's coordinate; lo..hi: its extent.
    """
    H, W = spread.shape
    lo, hi = max(0, int(lo)), int(hi)
    pos = int(pos)
    if side in ('left', 'right'):
        hi = min(H, hi)
        out_a, out_b = (pos - STRIP, pos) if side == 'left' else (pos, pos + STRIP)
        in_a, in_b = (pos, pos + STRIP) if side == 'left' else (pos - STRIP, pos)
        get = lambda a, b: spread[lo:hi, max(0, a):min(W, b)]  # noqa: E731
    else:
        hi = min(W, hi)
        out_a, out_b = (pos - STRIP, pos) if side == 'top' else (pos, pos + STRIP)
        in_a, in_b = (pos, pos + STRIP) if side == 'top' else (pos - STRIP, pos)
        get = lambda a, b: spread[max(0, a):min(H, b), lo:hi]  # noqa: E731
    outside, inside = get(out_a, out_b), get(in_a, in_b)
    if hi <= lo or outside.size == 0 or inside.size == 0:
        return None
    return float(outside.mean()), float(inside.mean())


def box_from_motion(spread, face, *, rounds=3):
    """Grow the camera box from the face to where the moving gameplay starts.

    A frameless camera has no border line, but the room behind the streamer barely changes while
    the gameplay around it changes all the time. ``spread``: per-pixel grey-level standard
    deviation over the samples (H, W). Each side moves to the position, within reach of a
    face-sized first guess, where the motion steps up most sharply from inside to outside. A side
    with no such step snaps to the frame edge when the camera is near it. Returns
    ((left, top, right, bottom), sides_found) or None.
    """
    H, W = spread.shape
    fx, fy, fw, fh = face
    # First guess (the usual webcam shape): 3 face heights tall, 16:10, face 42% down.
    bh = min(H * .6, fh * 3.)
    bw = min(W * .5, bh * 1.6)
    cx = fx + fw / 2
    box = [cx - bw / 2, fy + fh / 2 - bh * .42, cx + bw / 2, fy + fh / 2 + bh * .58]
    found = {}
    for _ in range(rounds):
        left, top, right, bottom = box
        width, height = right - left, bottom - top
        new = list(box)
        for index, side in enumerate(('left', 'top', 'right', 'bottom')):
            vertical = side in ('left', 'right')
            limit = W if vertical else H
            if side == 'left':
                span = range(max(1, int(left - width * .6)), int(fx) - 1)
            elif side == 'right':
                span = range(int(fx + fw) + 1, min(W - 1, int(right + width * .6)))
            elif side == 'top':
                span = range(max(1, int(top - height * .6)), int(fy) - 1)
            else:
                span = range(int(fy + fh) + 1, min(H - 1, int(bottom + height * .6)))
            extent = (top + height * .1, bottom - height * .1) if vertical else (left + width * .1, right - width * .1)
            steps = []
            for pos in span:
                pair = _side_contrast(spread, side, pos, *extent)
                if pair is None:
                    continue
                outside, inside = pair
                if inside < outside * QUIET and outside - inside >= GAP:
                    steps.append((outside - inside, pos))
            # The sharpest step wins (measured: the outermost clear step jumps to HUD lines).
            best = max(steps) if steps else None
            if best is not None:
                new[index] = best[1]
                found[side] = round(best[0], 1)
            else:
                found.pop(side, None)
                edge = 0 if side in ('left', 'top') else limit
                guess = box[index]
                # No motion step: the camera runs to the frame edge when it is close to it.
                if abs(guess - edge) <= limit * .12 or (
                        side in ('left', 'top') and guess <= 0) or (side in ('right', 'bottom') and guess >= limit):
                    new[index] = edge
        new = [max(0., new[0]), max(0., new[1]), min(float(W), new[2]), min(float(H), new[3])]
        if new == box:
            break
        box = new
    left, top, right, bottom = box
    # The face must be inside, and a camera never covers most of the frame.
    if not (left <= fx and top <= fy and right >= fx + fw and bottom >= fy + fh):
        return None
    if (right - left) * (bottom - top) > W * H * .5 or right - left < fw * 1.3 or bottom - top < fh * 1.3:
        return None
    return (int(left), int(top), int(right), int(bottom)), found


def motion_fit(spread, box):
    """How well a box separates calm inside from busy outside: mean step over its inner sides (grey levels).

    Sides on the frame edge are skipped; a box with no inner side scores 0.
    """
    H, W = spread.shape
    left, top, right, bottom = box
    steps = []
    for side, pos, lo, hi, edge in (('left', left, top, bottom, 0), ('right', right, top, bottom, W),
                                    ('top', top, left, right, 0), ('bottom', bottom, left, right, H)):
        if abs(pos - edge) <= 2:
            continue
        pair = _side_contrast(spread, side, pos, lo + (hi - lo) * .1, hi - (hi - lo) * .1)
        if pair:
            steps.append(pair[0] - pair[1])
    return sum(steps) / len(steps) if steps else 0.


def choose_box(gx, gy, spread, face):
    """The camera box from border lines or from the calm-room / busy-gameplay step: (box, method)."""
    edges = box_from_edges(gx, gy, face)
    moved = box_from_motion(spread, face)
    motion = moved[0] if moved else None
    if edges is None:
        return motion, 'motion_step' if motion else None
    if motion is None:
        return edges, 'fixed_edges'
    # Each method can stop short: a curtain line inside the room (edges) or a second streamer
    # moving inside the camera (motion). The union of their sides is the third candidate.
    union = (min(edges[0], motion[0]), min(edges[1], motion[1]), max(edges[2], motion[2]), max(edges[3], motion[3]))
    H, W = spread.shape
    fits = {'fixed_edges': motion_fit(spread, edges), 'motion_step': motion_fit(spread, motion)}
    if (union[2] - union[0]) * (union[3] - union[1]) <= W * H * .35:
        fits['edges_motion'] = motion_fit(spread, union)
    boxes = {'fixed_edges': edges, 'motion_step': motion, 'edges_motion': union}
    logger.debug('facecam candidates %s', {k: (boxes[k], round(v, 1)) for k, v in fits.items()})
    # A line inside the room gives a border with calm on both sides; the real camera side has busy
    # gameplay outside. The border box stays unless another separates them clearly better.
    edge_fit = fits['fixed_edges']
    challenger = max((k for k in fits if k != 'fixed_edges'), key=fits.get)
    if fits[challenger] >= GAP and fits[challenger] > edge_fit * 1.5 + 2:
        return boxes[challenger], challenger
    return edges, 'fixed_edges'


def repeated_face(faces_per_frame, W, H, *, max_width=.2):
    """The small face that appears at one place in most samples: (x, y, w, h) pixels."""
    flat = [(i, f) for i, faces in enumerate(faces_per_frame) for f in faces if f[2] <= W * max_width]
    best = None
    for _, seed in flat:
        sx, sy = seed[0] + seed[2] / 2, seed[1] + seed[3] / 2
        hits = {}
        for index, face in flat:
            d = abs(face[0] + face[2] / 2 - sx) / W + abs(face[1] + face[3] / 2 - sy) / H
            if d <= .05 and (index not in hits or d < hits[index][0]):
                hits[index] = (d, face)
        if best is None or len(hits) > len(best):
            best = hits
    if not best or len(best) < max(2, len(faces_per_frame) * .5):
        return None
    faces = [face for _, face in best.values()]
    return tuple(median(face[k] for face in faces) for k in range(4))


def _ffmpeg():
    from backend.utils.ffmpeg_utils import get_ffmpeg_path
    return get_ffmpeg_path()


def sample_times(duration, start=0., end=None, count=SAMPLES):
    end = duration if end is None else min(duration, end)
    span = max(0., end - start)
    if span <= 0:
        return [max(0., start)]
    return [start + span * (i + .5) / count for i in range(count)]


def grab_grey(video: Path, time: float, width=WIDTH):
    """One decoded frame as a grey numpy array (H, W), or None."""
    import numpy as np
    try:
        data = subprocess.run([
            _ffmpeg(), '-v', 'error', '-ss', f'{max(0., time):.3f}', '-i', str(video), '-frames:v', '1',
            '-vf', f'scale={width}:-2', '-f', 'rawvideo', '-pix_fmt', 'bgr24', 'pipe:1',
        ], capture_output=True, timeout=30, check=False).stdout
    except (OSError, subprocess.SubprocessError):
        return None
    if not data:
        return None
    pixels = len(data) // 3
    height = pixels // width
    if height <= 0:
        return None
    return np.frombuffer(data[:width * height * 3], dtype=np.uint8).reshape(height, width, 3)


def frame_jpeg(video: Path, time: float, width=960) -> str | None:
    """A real frame as a data URL for the wizard's layout editor."""
    try:
        image = subprocess.run([
            _ffmpeg(), '-v', 'error', '-ss', f'{max(0., time):.3f}', '-i', str(video), '-frames:v', '1',
            '-vf', f'scale={width}:-2', '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1',
        ], capture_output=True, timeout=30, check=False).stdout
    except (OSError, subprocess.SubprocessError):
        return None
    return 'data:image/jpeg;base64,' + base64.b64encode(image).decode('ascii') if image else None


def _faces(cv2, frame):
    from backend.services.studio import framing
    h, w = frame.shape[:2]
    with framing._detector_lock:
        detector = framing._detector(cv2, w, h, .6)
        _, found = detector.detect(frame)
    return [tuple(float(v) for v in face[:4]) for face in (found if found is not None else [])]


def detect(video: Path, duration: float, *, start=0., end=None) -> dict[str, Any] | None:
    """Detect the facecam box. Returns {'camera': (x, y, w, h) fractions, 'frame_time', 'method'} or None."""
    try:
        from backend.services.studio import framing
        cv2 = framing.load_cv2()
        if cv2 is None or not framing.MODEL.exists():
            return None
        frames = [(t, grab_grey(video, t)) for t in sample_times(duration, start, end)]
        frames = [(t, f) for t, f in frames if f is not None]
        if len(frames) < 3:
            return None
        H, W = frames[0][1].shape[:2]
        frames = [(t, f) for t, f in frames if f.shape[:2] == (H, W)]
        faces = [_faces(cv2, f) for _, f in frames]
        face = repeated_face(faces, W, H)
        if face is None:
            return None
        greys = [cv2.cvtColor(f, cv2.COLOR_BGR2GRAY) for _, f in frames]
        gx, gy, spread = persistence(greys)
        box, method = choose_box(gx, gy, spread, face)
        if box is None:
            # No visible border: a generous box around the repeated face.
            fx, fy, fw, fh = face
            bw, bh = min(W * .4, fw * 4), min(H * .45, fh * 3)
            left = max(0, fx + fw / 2 - bw / 2)
            top = max(0, fy + fh / 2 - bh * .45)
            box = (left, top, min(W, left + bw), min(H, top + bh))
            method = 'face_only'
        left, top, right, bottom = box
        # The frame where the camera's face is found best represents the layout.
        best = max(range(len(frames)), key=lambda i: len(faces[i]))
        return {
            'camera': (round(left / W, 4), round(top / H, 4),
                       round((right - left) / W, 4), round((bottom - top) / H, 4)),
            'frame_time': round(frames[best][0], 3),
            'method': method,
        }
    except Exception as error:  # detection must never block generation
        logger.warning('Facecam detection failed: %s', type(error).__name__)
        return None


# ---------------------------------------------------------------- layout memory (plan 2, item 3)

def _memory_path() -> Path:
    from backend.core.path_utils import get_data_directory
    return get_data_directory() / 'layout-memory.json'


def source_key(*, channel: str | None = None, filename: str | None = None) -> str | None:
    """One key per channel (URL sources) or per recording series (local files).

    File names of one streamer's recordings usually differ only by numbers and dates
    ("speed gta 12-03.mp4", "speed gta 12-04.mp4"), so digits and separators are dropped.
    """
    import re
    if channel and channel.strip():
        return 'channel:' + channel.strip().lower()[:200]
    if filename:
        stem = Path(filename).stem.lower()
        words = re.sub(r'[^a-z\u00c0-\uffff]+', ' ', stem).split()
        if words:
            return 'file:' + ' '.join(words)[:200]
    return None


def _clean_box(value):
    if value is None:
        return None
    x, y, w, h = (float(v) for v in value)
    if not (0 <= x < x + w <= 1 + 1e-6 and 0 <= y < y + h <= 1 + 1e-6):
        raise ValueError('A layout box must stay inside the video frame')
    return [round(x, 5), round(y, 5), round(min(w, 1 - x), 5), round(min(h, 1 - y), 5)]


def load_memory() -> dict[str, Any]:
    import json
    try:
        data = json.loads(_memory_path().read_text(encoding='utf-8'))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def remembered(key: str | None) -> dict[str, Any] | None:
    return load_memory().get(key) if key else None


def remember(key: str, layout: dict[str, Any]) -> dict[str, Any]:
    """Save the user's camera / gameplay boxes and split for this channel or recording series."""
    import json
    import time
    if not key or len(key) > 220:
        raise ValueError('A layout memory key is required')
    share = float(layout.get('share', .5))
    if not .05 <= share <= .95:
        raise ValueError('The camera share must be between 5% and 95%')
    clip_type = layout.get('clip_type') or 'stream'
    if clip_type not in ('stream', 'gaming', 'commentary'):
        raise ValueError('Only Stream, Gaming and Commentary layouts are remembered')
    entry = {'camera': _clean_box(layout.get('camera')), 'gameplay': _clean_box(layout.get('gameplay')),
             'share': round(share, 4), 'clip_type': clip_type, 'saved_at': int(time.time())}
    data = load_memory()
    data[key] = entry
    if len(data) > 200:  # keep the most recent channels only
        for old in sorted(data, key=lambda k: data[k].get('saved_at', 0))[:len(data) - 200]:
            data.pop(old, None)
    path = _memory_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix('.tmp')
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding='utf-8')
    tmp.replace(path)
    return entry


# ---------------------------------------------------------------- wizard source cache

def _cache_root() -> Path:
    from backend.core.path_utils import get_data_directory
    return get_data_directory() / 'inspect-cache'


def keep_inspected(path: Path) -> str:
    """Keep the inspected upload so the wizard can show a real frame and detect the camera.
    Only the two most recent uploads are kept."""
    import shutil
    import uuid
    root = _cache_root()
    root.mkdir(parents=True, exist_ok=True)
    token = uuid.uuid4().hex
    folder = root / token
    folder.mkdir()
    shutil.move(str(path), folder / 'source.media')
    entries = sorted((p for p in root.iterdir() if p.is_dir()), key=lambda p: p.stat().st_mtime, reverse=True)
    for old in entries[2:]:
        shutil.rmtree(old, ignore_errors=True)
    return token


def inspected(token: str) -> Path:
    import re
    if not re.fullmatch(r'[0-9a-f]{32}', token or ''):
        raise ValueError('Unknown preview')
    path = _cache_root() / token / 'source.media'
    if not path.exists():
        raise FileNotFoundError('The preview expired. Choose the video again.')
    return path


def wizard_layout(token: str, duration: float, key: str | None = None) -> dict[str, Any]:
    """Real frame + suggested boxes for wizard step 7: remembered for this source, else detected."""
    video = inspected(token)
    memory = remembered(key)
    found = detect(video, duration)
    frame_time = found['frame_time'] if found else min(duration * .5, max(0., duration - .1))
    result = {'frame': frame_jpeg(video, frame_time), 'frame_time': frame_time,
              'detected': found['camera'] if found else None, 'method': found['method'] if found else None,
              'remembered': memory, 'key': key}
    return result
