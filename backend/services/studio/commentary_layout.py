"""Commentary layout (clip type 6): a talking-head intro, then a floating camera over the gameplay.

Studied from a reference edit (1920x1080, 60 fps) frame by frame:

* 0 - ~4 s: the streamer's camera fills the screen (word-by-word captions at the bottom).
* Hard cut to the gameplay; the camera pops into the top-left corner with a small overshoot.
* The corner camera has a thick bright-blue (#128DFF) hand-drawn style border with rounded
  corners, and it "beats": it grows on the moments that hold the viewer and settles in between.
* When the speaker points at something ("this guy right here"), the camera hides, the gameplay
  pushes in toward it and a red arrow with a white outline bounces next to it.
* A short red flash marks the loudest reaction.

1.7.0: the beats are not every loudness wiggle any more. They sit on the words the configured
text model marks as the stressed word / punchline (word lists without a model), on laughs and on
the strongest reaction peaks, each with its reason. Everything the picture does is decided once
in an ``EffectPlan`` (cached per draft) and read by both the ffmpeg graph and the editor's live
preview (``to_dict`` -> POST /studio/{project}/commentary-plan), so the preview equals the file.

Everything is plain ffmpeg: the pulse is ``sendcmd`` driving a named ``scale`` filter with one
size per output frame, the zoom is an expression on ``scale`` + ``crop``, the border, rounded mask
and arrow are small PNGs drawn once with Pillow. The original camera inside the gameplay is blurred
out so the face never shows twice.
"""
from __future__ import annotations

import array
import hashlib
import json
import logging
import math
import re
import subprocess
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Callable, Optional

from backend.services.studio.focus_words import POINT_WORDS as FOCUS_WORDS
from backend.services.studio import focus_words as fw

logger = logging.getLogger(__name__)

LAYOUT = 'commentary_cam'
PLAN_VERSION = 2
BORDER_RGB = (18, 141, 255)  # measured from the reference: #128DFF
ARROW_RGB = (236, 43, 43)
FLASH_RGBA = (224, 32, 32, .32)
STEP = .1  # loudness resolution (s)
FPS = 30  # every cut is 30 fps (audio.scene_duration); the pulse has one size per frame
PULSE = .12  # a beat grows the camera by up to +12 %
ATTACK, HOLD, RELEASE = .08, .1, .5  # beat envelope (s): grow into the word, hold, ease back
FOCUS_SECONDS = 1.6
FOCUS_ZOOM = 1.35
MAX_FOCUS = 2
FLASH_SECONDS = .14
BEAT_GAP = 1.2
# Beat strength by reason: the joke lands hardest, then a shout/reaction, a laugh, a stressed word.
STRENGTH = {'punchline': 1., 'reaction': .9, 'laugh': .85, 'emphasis': .75}


@dataclass
class EffectPlan:
    """Clip-time effects shared by every scene of one draft (and by the editor preview)."""
    total: float
    intro_end: float
    levels: list[float] = field(default_factory=list)  # 0..1, one per STEP of clip time
    focus: list[tuple[float, float, float, float]] = field(default_factory=list)  # start, end, cx, cy (0..1 of gameplay)
    flashes: list[float] = field(default_factory=list)
    beats: list[dict[str, Any]] = field(default_factory=list)  # {t, strength, reason, word}
    focus_words: list[dict[str, Any]] = field(default_factory=list)  # {start, word, why} per focus window
    words_source: str = 'none'  # 'model' | 'fallback' | 'none'

    def scale_at(self, t: float) -> float:
        """The floating camera's scale at clip time t (pop-in after the intro, then the beats)."""
        pop = 0.
        if self.intro_end and 0 <= t - self.intro_end < .3:  # pop-in with a small overshoot
            p = (t - self.intro_end) / .3
            pop = -.35 * (1 - p) * (1 - p) + .14 * math.sin(math.pi * p)
        beat = 0.
        for item in self.beats:
            d = t - item['t']
            if d < -ATTACK or d >= HOLD + RELEASE:
                continue
            if d < 0:
                e = (d + ATTACK) / ATTACK
                env = e * e * (3 - 2 * e)
            elif d < HOLD:
                env = 1.
            else:
                x = (d - HOLD) / RELEASE
                env = 1 - x * x * (3 - 2 * x)
            beat = max(beat, item['strength'] * env)
        return max(.5, 1 + PULSE * beat + pop)

    def pulse(self) -> list[float]:
        """Scale per output frame for the whole clip (frame k shows clip time k / FPS)."""
        return [round(self.scale_at(k / FPS), 4) for k in range(int(math.ceil(self.total * FPS)) + 1)]

    def to_json(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_json(cls, data: dict[str, Any]) -> 'EffectPlan':
        data = dict(data)
        data['focus'] = [tuple(item) for item in data.get('focus') or []]
        return cls(**{k: v for k, v in data.items() if k in cls.__dataclass_fields__})


# ---------------------------------------------------------------------------
# planning (once per draft)
# ---------------------------------------------------------------------------

def _rms_levels(video: Path, start: float, end: float, ffmpeg: str, run) -> list[float]:
    """Loudness per STEP for one source range (mono 8 kHz, pure Python)."""
    rate = 8000
    try:
        proc = run([ffmpeg, '-v', 'error', '-ss', f'{start:.3f}', '-t', f'{max(0.05, end - start):.3f}', '-i', str(video),
                    '-map', '0:a:0', '-ac', '1', '-ar', str(rate), '-f', 's16le', '-'], capture_output=True, timeout=120)
    except (OSError, subprocess.SubprocessError):
        return []
    if proc.returncode or not proc.stdout:
        return []
    samples = array.array('h')
    samples.frombytes(proc.stdout[:len(proc.stdout) // 2 * 2])
    chunk = int(rate * STEP)
    out = []
    for at in range(0, len(samples), chunk):
        part = samples[at:at + chunk]
        out.append(math.sqrt(sum(value * value for value in part) / max(1, len(part))) if part else 0.)
    return out


def _normalize(values: list[float]) -> list[float]:
    if not values:
        return []
    ordered = sorted(values)
    floor = ordered[int(len(ordered) * .2)]
    peak = ordered[min(len(ordered) - 1, int(len(ordered) * .97))]
    span = max(1e-6, peak - floor)
    smooth, out = 0., []
    for value in values:
        level = min(1., max(0., (value - floor) / span))
        smooth = level if level > smooth else smooth * .7 + level * .3  # fast attack, slower release
        out.append(round(smooth, 3))
    return out


def clip_words(words, scenes, offsets) -> list[dict[str, Any]]:
    """Source word timings -> [{'text', 't'}] in clip time (words outside the scenes are dropped)."""
    out = []
    for word in words:
        start = float(word.get('start', 0))
        for scene, offset in zip(scenes, offsets):
            if scene.start <= start < scene.end:
                out.append({'text': str(word.get('text', '')), 't': offset + (start - scene.start) / max(.01, getattr(scene, 'speed', 1) or 1)})
                break
    return out


def _focus_times(words, scenes, offsets) -> list[float]:
    """Clip times of pointing words ("this guy", "right here", "look") from the fixed lists."""
    return [w['t'] for w in clip_words(words, scenes, offsets) if fw.normalise(w['text']) in FOCUS_WORDS]


def _motion_centre(video: Path, start: float, ffmpeg: str, run) -> tuple[float, float] | None:
    """Where the picture moves most in the next second (64x36 frame differences).

    None when nothing moves (a black or loading screen): there is nothing to point at.
    """
    w, h = 64, 36
    try:
        proc = run([ffmpeg, '-v', 'error', '-ss', f'{max(0., start):.3f}', '-t', '1', '-i', str(video), '-an',
                    '-vf', f'fps=6,scale={w}:{h},format=gray,tblend=all_mode=difference', '-f', 'rawvideo', '-'],
                   capture_output=True, timeout=60)
    except (OSError, subprocess.SubprocessError):
        return .5, .5
    data = proc.stdout or b''
    if proc.returncode or len(data) < w * h:
        return .5, .5
    sx = sy = total = 0.
    for frame in range(len(data) // (w * h)):
        base = frame * w * h
        for y in range(h):
            row = data[base + y * w: base + (y + 1) * w]
            for x, value in enumerate(row):
                if value > 24:
                    sx += x * value
                    sy += y * value
                    total += value
    if total < 1500:  # a few faint pixels: a still or black picture
        return None
    # Keep the zoom window inside the frame.
    clamp = (1 - 1 / FOCUS_ZOOM) / 2
    cx = min(1 - clamp, max(clamp, sx / total / (w - 1)))
    cy = min(1 - clamp, max(clamp, sy / total / (h - 1)))
    return round(cx, 3), round(cy, 3)


def reaction_peaks(levels: list[float], raw: list[float], *, count=3, spacing=1.5) -> list[tuple[float, float]]:
    """(clip time, rank 0..1) of the loudest separate moments: a shout, a cheer, an explosion."""
    if not levels:
        return []
    radius = int(spacing / STEP)
    peaks = []
    for i, level in enumerate(levels):
        if level < .85:
            continue
        window = levels[max(0, i - radius):i + radius + 1]
        if level >= max(window) and not any(abs(i - j) <= radius for j, _ in peaks):
            peaks.append((i, raw[i] if i < len(raw) else level))
    peaks.sort(key=lambda p: -p[1])
    top = peaks[:count]
    loudest = top[0][1] if top else 1
    return [(round(i * STEP, 2), round(value / max(loudest, 1e-6), 3)) for i, value in top]


def _beats(candidates, *, intro_end, hidden, total):
    """Strongest first, spaced, never while the camera is hidden or in the last moment."""
    out = []
    limit = max(1, int(total / 3))
    for item in sorted(candidates, key=lambda c: -c['strength']):
        t = item['t']
        if t < intro_end + .4 or t > total - .4 or any(a - .2 <= t <= b + .2 for a, b in hidden):
            continue
        if any(abs(t - other['t']) < BEAT_GAP for other in out):
            continue
        out.append(item)
        if len(out) >= limit:
            break
    return sorted(out, key=lambda c: c['t'])


def plan_effects(video: Path, draft, offsets, durations, words=(), *, run=subprocess.run, ffmpeg: str | None = None,
                 call: Optional[Callable[[str, Any], Any]] = None) -> EffectPlan:
    """Intro, beats, focus zooms and the flash for one draft, in clip time."""
    if ffmpeg is None:
        from backend.utils.ffmpeg_utils import get_ffmpeg_path
        ffmpeg = get_ffmpeg_path()
    total = sum(durations)
    intro_end = round(min(3.0, max(1.2, total * .2)), 2) if total >= 6 else 0.
    raw = []
    for scene, duration in zip(draft.scenes, durations):
        levels = _rms_levels(video, scene.start, scene.end, ffmpeg, run)
        need = int(round(duration / STEP))
        raw.extend((levels + [0.] * need)[:need])
    levels = _normalize(raw)
    spoken = clip_words(words, draft.scenes, offsets)
    chosen = fw.pick(spoken, total, call)
    picks = chosen['picks']
    focus, focus_meta = [], []
    for item in (p for p in picks if p['kind'] == 'point'):
        start = max(item['t'] - .15, intro_end + .3)
        end = min(total - .2, start + FOCUS_SECONDS)
        if end - start < .8 or any(start < other_end + 1.5 for _, other_end, *_ in focus):
            continue
        # Map the clip time back to the source to look for motion there.
        source_at = None
        for scene, offset, duration in zip(draft.scenes, offsets, durations):
            if offset <= start < offset + duration:
                source_at = scene.start + (start - offset) * (getattr(scene, 'speed', 1) or 1)
                break
        found = _motion_centre(video, source_at, ffmpeg, run) if source_at is not None else None
        if found is None:
            continue
        cx, cy = found
        focus.append((round(start, 2), round(end, 2), cx, cy))
        focus_meta.append({'start': round(start, 2), 'word': item['word'], 'why': item.get('why', '')})
        if len(focus) >= MAX_FOCUS:
            break
    hidden = [(s, e) for s, e, *_ in focus]
    peaks = reaction_peaks(levels, raw)
    candidates = [{'t': p['t'], 'strength': STRENGTH[p['kind']], 'reason': p['kind'], 'word': p['word']}
                  for p in picks if p['kind'] in ('emphasis', 'punchline')]
    candidates += [{'t': t, 'strength': round(STRENGTH['reaction'] * (.7 + .3 * rank), 3), 'reason': 'reaction', 'word': ''}
                   for t, rank in peaks]
    from backend.pipeline.moment_signals import LAUGH
    candidates += [{'t': w['t'], 'strength': STRENGTH['laugh'], 'reason': 'laugh', 'word': w['text'].strip()}
                   for w in spoken if LAUGH.search(w['text'])]
    beats = _beats([{**c, 't': round(c['t'], 2)} for c in candidates], intro_end=intro_end, hidden=hidden, total=total)
    flashes = []
    if peaks:
        at = peaks[0][0]
        if at > intro_end + .5 and not any(s - .3 <= at <= e for s, e, *_ in focus):
            flashes.append(round(at, 2))
    return EffectPlan(total=total, intro_end=intro_end, levels=levels, focus=focus, flashes=flashes, beats=beats,
                      focus_words=focus_meta, words_source=chosen['source'] if spoken else 'none')


def plan_key(draft, words) -> str:
    """Cache key: anything that changes the plan (cut, speed, camera box, words, plan version)."""
    scenes = [(round(s.start, 3), round(s.end, 3), getattr(s, 'speed', 1), getattr(s, 'freeze_frames', 0),
               getattr(s, 'gap_before_frames', 0), getattr(s, 'gap_after_frames', 0)) for s in draft.scenes]
    spoken = [(round(float(w.get('start', 0)), 2), str(w.get('text', ''))) for w in words]
    blob = json.dumps([PLAN_VERSION, scenes, list(draft.facecam_region or ()), spoken], ensure_ascii=False)
    return hashlib.sha1(blob.encode('utf-8')).hexdigest()[:20]


def cached_plan(cache_dir: Path, video: Path, draft, offsets, durations, words, *, run=subprocess.run,
                call_factory: Callable[[], Optional[Callable]] = fw.model_call) -> EffectPlan:
    """The draft's plan from the cache, else planned once (one model call) and saved."""
    path = Path(cache_dir) / f'commentary-plan-{plan_key(draft, words)}.json'
    try:
        return EffectPlan.from_json(json.loads(path.read_text(encoding='utf-8')))
    except (OSError, ValueError, TypeError):
        pass
    plan = plan_effects(video, draft, offsets, durations, words, run=run, call=call_factory() if words else None)
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix('.tmp')
        tmp.write_text(json.dumps(plan.to_json(), ensure_ascii=False), encoding='utf-8')
        tmp.replace(path)
    except OSError:
        logger.warning('Commentary plan cache not writable')
    return plan


# ---------------------------------------------------------------------------
# geometry (shared by the ffmpeg graph and the editor preview)
# ---------------------------------------------------------------------------

def _region_px(region, source):
    sw, sh = source
    x, y, w, h = region
    cw = max(2, int(round(w * sw / 2)) * 2)
    ch = max(2, int(round(h * sh / 2)) * 2)
    cx = min(max(0, int(round(x * sw))), max(0, sw - cw))
    cy = min(max(0, int(round(y * sh))), max(0, sh - ch))
    return cw, ch, cx, cy


def geometry(region, w: int, h: int, source) -> dict[str, Any]:
    """Pixel layout of one output size: camera crop, floating camera spot, arrow, intro fit."""
    source = tuple(int(v) for v in source) if source and all(source) else (1920, 1080)
    sw, sh = source
    landscape = w > h
    cw, ch, cx, cy = _region_px(region, source)
    # Corner camera size keeps the camera's own aspect ratio.
    pw = int(round((.22 if landscape else .44) * w / 2)) * 2
    ph = max(2, int(round(pw * ch / cw / 2)) * 2)
    margin = int(round((.012 if landscape else .03) * w))
    pip_x = pip_y = margin
    if landscape:  # on 16:9 the floating camera sits where the stream's own camera was
        pip_y = int(min(max(margin, cy * h / sh + (ch * h / sh - ph) / 2), h - ph - margin))
        pip_x = int(min(max(margin, cx * w / sw + (cw * w / sw - pw) / 2), w - pw - margin))
    arrow = int(round((.2 if landscape else .26) * min(w, h)))
    return {'w': w, 'h': h, 'source': source, 'landscape': landscape, 'camera': (cw, ch, cx, cy),
            'pip': (pip_x, pip_y, pw, ph), 'arrow': (int(w * .5 + arrow * .15), int(h * .5 - arrow * 1.05), arrow),
            'bob': round(arrow * .06, 1), 'crop_w': int(min(sw, sh * w / h) / 2) * 2,
            'radius': max(6, int(min(pw, ph) * .07)), 'thick': max(4, int(min(pw, ph) * .035))}


def pip_size(geo, scale: float) -> tuple[int, int]:
    """The floating camera's even pixel size at one scale (sendcmd and the preview use this)."""
    _, _, pw, ph = geo['pip']
    return int(round(pw * scale / 2)) * 2, int(round(ph * scale / 2)) * 2


def to_dict(plan: EffectPlan, draft, w: int, h: int, source, offsets) -> dict[str, Any]:
    """Everything the editor needs to draw the same picture as the file (API payload)."""
    geo = geometry(draft.facecam_region, w, h, source)
    sizes = [pip_size(geo, s) for s in plan.pulse()]
    return {
        'version': PLAN_VERSION, 'fps': FPS, 'total': round(plan.total, 3), 'intro_end': plan.intro_end,
        'scene_offsets': [round(o, 3) for o in offsets],
        'pip_sizes': sizes, 'beats': plan.beats, 'flashes': plan.flashes, 'flash_seconds': FLASH_SECONDS,
        'flash_rgba': FLASH_RGBA, 'focus': [{'start': s, 'end': e, 'cx': cx, 'cy': cy, 'zoom': FOCUS_ZOOM,
                                             **(plan.focus_words[i] if i < len(plan.focus_words) else {})}
                                            for i, (s, e, cx, cy) in enumerate(plan.focus)],
        'words_source': plan.words_source, 'border_rgb': BORDER_RGB,
        'geometry': {k: v for k, v in geo.items()},
    }


# ---------------------------------------------------------------------------
# assets (once per render folder)
# ---------------------------------------------------------------------------

def _assets(folder: Path, pw: int, ph: int, arrow: int):
    from PIL import Image, ImageDraw
    radius = max(6, int(min(pw, ph) * .07))
    thick = max(4, int(min(pw, ph) * .035))
    mask = Image.new('L', (pw, ph), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, pw - 1, ph - 1), radius=radius, fill=255)
    mask_path = folder / f'commentary-mask-{pw}x{ph}.png'
    mask.save(mask_path)
    ring = Image.new('RGBA', (pw, ph), (0, 0, 0, 0))
    draw = ImageDraw.Draw(ring)
    # Two slightly offset strokes give the hand-drawn marker edge of the reference.
    draw.rounded_rectangle((0, 0, pw - 1, ph - 1), radius=radius, outline=BORDER_RGB + (255,), width=thick)
    draw.rounded_rectangle((1, 2, pw - 2, ph - 1), radius=radius + 2, outline=BORDER_RGB + (230,), width=max(2, thick // 2))
    ring_path = folder / f'commentary-ring-{pw}x{ph}.png'
    ring.save(ring_path)
    arrow_path = folder / f'commentary-arrow-{arrow}.png'
    arrow_image(arrow).save(arrow_path)
    return mask_path, ring_path, arrow_path


def arrow_image(size: int):
    """Red arrow pointing down-left (tip at the bottom-left corner), white outline."""
    from PIL import Image, ImageDraw
    img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    s = size
    shape = [(.04 * s, .96 * s), (.18 * s, .50 * s), (.32 * s, .64 * s), (.80 * s, .16 * s), (.92 * s, .28 * s),
             (.44 * s, .76 * s), (.58 * s, .90 * s)]
    d.polygon(shape, fill=(255, 255, 255, 255))
    inner = [(x + (s * .5 - x) * .12, y + (s * .5 - y) * .12) for x, y in shape]
    d.polygon(inner, fill=ARROW_RGB + (255,))
    return img


def _movie(path: Path, label: str) -> str:
    escaped = str(path).replace('\\', '/').replace(':', '\\:').replace("'", "\\'")
    return f"movie='{escaped}':loop=0,setpts=N/30/TB,format=rgba[{label}]"


# ---------------------------------------------------------------------------
# one scene's picture graph
# ---------------------------------------------------------------------------

def _between(windows, offset, duration):
    """ffmpeg enable expression for clip-time windows [a, b), shifted into this scene's own time.

    Start included, end excluded, like the preview (``a <= t < b``)."""
    parts = [f'gte(t,{max(0., a - offset):.3f})*lt(t,{b - offset:.3f})' for a, b in windows if b > offset and a < offset + duration]
    return '+'.join(parts) if parts else '0'


def scene_graph(draft, plan: EffectPlan, index: int, offset: float, duration: float, w: int, h: int, source, folder: Path) -> str:
    """Picture graph for one scene, ending in [base] (captions and titles are added after it)."""
    geo = geometry(draft.facecam_region, w, h, source)
    sw, sh = geo['source']
    landscape = geo['landscape']
    cw, ch, cx, cy = geo['camera']
    pip_x, pip_y, pw, ph = geo['pip']
    ax, ay, arrow = geo['arrow']
    mask_path, ring_path, arrow_path = _assets(folder, pw, ph, arrow)

    # 1) Gameplay: the original camera is blurred out, then the frame is fitted (16:9) or cropped (9:16).
    hide = (f'[g0]split[g1][gpatch];[gpatch]crop={cw}:{ch}:{cx}:{cy},gblur=sigma=40:steps=3[gblurred];'
            f'[g1][gblurred]overlay={cx}:{cy}[gclean]')
    if landscape:
        frame = f'[gclean]scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},setsar=1[gframe]'
    else:
        crop_w = geo['crop_w']
        frame = f'[gclean]crop={crop_w}:{sh}:(iw-{crop_w})/2:0,scale={w}:{h},setsar=1[gframe]'
    # 2) Focus push-in: zoom toward the moving subject while a "this / here" window is on.
    zoom_terms = []
    for start, end, fx, fy in plan.focus:
        a, b = start - offset, end - offset
        if b <= 0 or a >= duration:
            continue
        ease = f'min(1,max(0,(t-{a:.3f})/0.25))*min(1,max(0,({b:.3f}-t)/0.2))'
        zoom_terms.append((ease, fx, fy))
    if zoom_terms:
        z = '+'.join(f'{(FOCUS_ZOOM - 1):.3f}*{ease}' for ease, _, _ in zoom_terms)
        fx = '+'.join(f'{fx:.3f}*{ease}' for ease, fx, _ in zoom_terms) or '0'
        fy = '+'.join(f'{fy:.3f}*{ease}' for ease, _, fy in zoom_terms) or '0'
        weight = '+'.join(ease for ease, _, _ in zoom_terms)
        zoom = (f"[gframe]scale=w='trunc({w}*(1+{z})/2)*2':h='trunc({h}*(1+{z})/2)*2':eval=frame,"
                f"crop={w}:{h}:x='(iw-{w})*min(1,max(0,(({fx})+0.5*(1-min(1,{weight})))))':"
                f"y='(ih-{h})*min(1,max(0,(({fy})+0.5*(1-min(1,{weight})))))',setsar=1[gzoom]")
        game_label = 'gzoom'
    else:
        zoom, game_label = '', 'gframe'
    # 3) Flash: a short red wash on the loudest reaction.
    flash = _between([(t, t + FLASH_SECONDS) for t in plan.flashes], offset, duration)
    r, g, b, alpha = FLASH_RGBA
    flash_graph = (f"[{game_label}]drawbox=x=0:y=0:w=iw:h=ih:color=0x{r:02X}{g:02X}{b:02X}@{alpha}:t=fill:enable='{flash}'[gflash]"
                   if flash != '0' else f'[{game_label}]null[gflash]')

    # 4) Floating camera: rounded mask + blue ring, beating on the plan's moments (sendcmd -> scale@pip).
    cmds = folder / f'commentary-{index}.cmd'
    lines = []
    for k in range(int(math.ceil(duration * FPS)) + 1):
        sw_, sh_ = pip_size(geo, plan.scale_at(offset + k / FPS))
        lines.append(f'{k / FPS:.4f} scale@pip{index} w {sw_}, scale@pip{index} h {sh_};')
    cmds.write_text('\n'.join(lines) + '\n', encoding='utf-8')
    cmd_path = str(cmds).replace('\\', '/').replace(':', '\\:').replace("'", "\\'")
    hidden = [(0., plan.intro_end)] + [(s, e) for s, e, *_ in plan.focus]
    show_pip = f"not({_between(hidden, offset, duration)})" if plan.intro_end or plan.focus else '1'
    pip = (f'[c0]crop={cw}:{ch}:{cx}:{cy},scale={pw}:{ph},setsar=1,format=rgba[craw];'
           f'{_movie(mask_path, "cmask")};[cmask]format=gray[cmaskg];'
           f'[craw][cmaskg]alphamerge[cround];{_movie(ring_path, "cring")};'
           f'[cround][cring]overlay=0:0:shortest=1[cframed];'
           f"[cframed]sendcmd=f='{cmd_path}',scale@pip{index}={pw}:{ph}[cpulse];"
           f"[gflash][cpulse]overlay=x={pip_x}:y={pip_y}:eval=frame:shortest=1:enable='{show_pip}'[gpip]")
    # 5) Arrow next to the focus target, bobbing.
    arrow_terms = [(s, e, fx, fy) for s, e, fx, fy in plan.focus if e > offset and s < offset + duration]
    if arrow_terms:
        s, e, fx, fy = arrow_terms[0]
        # After the push-in the target sits near the frame centre; the arrow points at it from the upper right.
        enable = _between([(s + .15, e)], offset, duration)
        arrow_graph = (f"{_movie(arrow_path, 'carrow')};[gpip][carrow]overlay=x={ax}:y='{ay}+{geo['bob']:.1f}*sin(t*9)':"
                       f"shortest=1:enable='{enable}'[gafter]")
        last = 'gafter'
    else:
        arrow_graph, last = '', 'gpip'
    # 6) Intro: the camera fills the screen with a slow push-in before the first cut to gameplay.
    intro = _between([(0., plan.intro_end)], offset, duration) if plan.intro_end else '0'
    if intro != '0' and landscape:
        intro_graph = (f"[i0]crop={cw}:{ch}:{cx}:{cy},scale=w='trunc({w}*(1.06+0.03*t)/2)*2':h='trunc({h}*(1.06+0.03*t)/2)*2':"
                       f"eval=frame:force_original_aspect_ratio=increase,crop={w}:{h},setsar=1[ifull];"
                       f"[{last}][ifull]overlay=0:0:shortest=1:enable='{intro}'[base]")
    elif intro != '0':
        # 9:16: a 16:9 camera box cropped to fill would be a 7x upscale; show it full width over
        # a blurred copy of itself, with the same slow push-in.
        fit_h = int(round(w * ch / cw / 2)) * 2
        intro_graph = (f"[i0]crop={cw}:{ch}:{cx}:{cy},split[ibg][ifg];"
                       f"[ibg]scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},gblur=sigma=28:steps=2,eq=brightness=-0.08,setsar=1[iblur];"
                       f"[ifg]scale=w='trunc({w}*(1.04+0.03*t)/2)*2':h='trunc({fit_h}*(1.04+0.03*t)/2)*2':eval=frame,setsar=1[ifit];"
                       f"[iblur][ifit]overlay=x='(W-w)/2':y='(H-h)/2':eval=frame[ifull];"
                       f"[{last}][ifull]overlay=0:0:shortest=1:enable='{intro}'[base]")
    else:
        intro_graph = f'[{last}]null[base]'

    split = '[0:v]split=3[g0][c0][i0]' if intro != '0' else '[0:v]split=2[g0][c0]'
    parts = [split, hide, frame, zoom, flash_graph, pip, arrow_graph, intro_graph]
    return ';'.join(part for part in parts if part)
