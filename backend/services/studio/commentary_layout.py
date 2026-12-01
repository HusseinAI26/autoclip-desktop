"""Commentary layout (clip type 6): a talking-head intro, then a floating camera over the gameplay.

Studied from a reference edit (1920x1080, 60 fps) frame by frame:

* 0 - ~4 s: the streamer's camera fills the screen (word-by-word captions at the bottom).
* Hard cut to the gameplay; the camera pops into the top-left corner with a small overshoot.
* The corner camera has a thick bright-blue (#128DFF) hand-drawn style border with rounded
  corners, and it keeps "breathing": it grows when the voice gets loud and settles in pauses.
* When the speaker points at something ("this guy right here"), the camera hides, the gameplay
  pushes in toward it and a red arrow with a white outline bounces next to it.
* A short red flash marks the loudest moment.

Everything is plain ffmpeg: the pulse is ``sendcmd`` driving a named ``scale`` filter from the clip's
own loudness (one value per 0.1 s), the zoom is an expression on ``scale`` + ``crop``, the border,
rounded mask and arrow are small PNGs drawn once with Pillow. The original camera inside the
gameplay is blurred out so the face never shows twice.
"""
from __future__ import annotations

import array
import logging
import math
import re
import subprocess
from dataclasses import dataclass, field
from pathlib import Path

logger = logging.getLogger(__name__)

LAYOUT = 'commentary_cam'
BORDER_RGB = (18, 141, 255)  # measured from the reference: #128DFF
ARROW_RGB = (236, 43, 43)
STEP = .1  # loudness resolution (s)
PULSE = .09  # the camera grows up to +9 % on the loudest words
# Pointing words: English, Russian and Arabic (Iraqi and standard).
FOCUS_WORDS = {'this', 'that', 'here', 'there', 'look', 'see', 'guy', 'him', 'her', 'it', 'watch',
               'это', 'вот', 'тут', 'здесь', 'смотри', 'гляди', 'там',
               'هذا', 'هذي', 'هاي', 'هنا', 'هناك', 'شوف', 'شوفوا', 'انظر', 'هذاك'}
FOCUS_SECONDS = 1.6
FOCUS_ZOOM = 1.35
MAX_FOCUS = 2


@dataclass
class EffectPlan:
    """Clip-time effects shared by every scene of one draft."""
    total: float
    intro_end: float
    levels: list[float] = field(default_factory=list)  # 0..1, one per STEP of clip time
    focus: list[tuple[float, float, float, float]] = field(default_factory=list)  # start, end, cx, cy (0..1 of gameplay)
    flashes: list[float] = field(default_factory=list)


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


def _focus_times(words, scenes, offsets) -> list[float]:
    """Clip times where the speaker points at something ("this guy", "right here", "look")."""
    times = []
    for word in words:
        text = re.sub(r'[^\w]', '', str(word.get('text', '')).lower(), flags=re.UNICODE)
        if text not in FOCUS_WORDS:
            continue
        start = float(word.get('start', 0))
        for scene, offset in zip(scenes, offsets):
            if scene.start <= start < scene.end:
                times.append(offset + (start - scene.start) / max(.01, getattr(scene, 'speed', 1) or 1))
                break
    return times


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


def plan_effects(video: Path, draft, offsets, durations, words=(), *, run=subprocess.run, ffmpeg: str | None = None) -> EffectPlan:
    """Loudness pulse, focus zooms and the flash for one draft, in clip time."""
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
    focus = []
    for at in _focus_times(words, draft.scenes, offsets):
        start = max(at - .15, intro_end + .3)
        end = min(total - .2, start + FOCUS_SECONDS)
        if end - start < .8 or any(start < other_end + 1.5 for _, other_end, *_ in focus):
            continue
        # Map the clip time back to the source to look for motion there.
        source_at = None
        for scene, offset, duration in zip(draft.scenes, offsets, durations):
            if offset <= start < offset + duration:
                source_at = scene.start + (start - offset)
                break
        found = _motion_centre(video, source_at, ffmpeg, run) if source_at is not None else None
        if found is None:
            continue
        cx, cy = found
        focus.append((round(start, 2), round(end, 2), cx, cy))
        if len(focus) >= MAX_FOCUS:
            break
    flashes = []
    if levels:
        best = max(range(len(levels)), key=lambda i: raw[i] if i < len(raw) else 0)
        at = best * STEP
        if at > intro_end + .5 and not any(s - .3 <= at <= e for s, e, *_ in focus):
            flashes.append(round(at, 2))
    return EffectPlan(total=total, intro_end=intro_end, levels=levels, focus=focus, flashes=flashes)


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
    # Red arrow pointing down-left (tip at the bottom-left corner), white outline.
    size = arrow
    img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    s = size
    shape = [(.04 * s, .96 * s), (.18 * s, .50 * s), (.32 * s, .64 * s), (.80 * s, .16 * s), (.92 * s, .28 * s),
             (.44 * s, .76 * s), (.58 * s, .90 * s)]
    d.polygon(shape, fill=(255, 255, 255, 255))
    inner = [(x + (s * .5 - x) * .12, y + (s * .5 - y) * .12) for x, y in shape]
    d.polygon(inner, fill=ARROW_RGB + (255,))
    arrow_path = folder / f'commentary-arrow-{size}.png'
    img.save(arrow_path)
    return mask_path, ring_path, arrow_path


def _movie(path: Path, label: str) -> str:
    escaped = str(path).replace('\\', '/').replace(':', '\\:').replace("'", "\\'")
    return f"movie='{escaped}':loop=0,setpts=N/30/TB,format=rgba[{label}]"


# ---------------------------------------------------------------------------
# one scene's picture graph
# ---------------------------------------------------------------------------

def _region_px(region, source):
    sw, sh = source
    x, y, w, h = region
    cw = max(2, int(round(w * sw / 2)) * 2)
    ch = max(2, int(round(h * sh / 2)) * 2)
    cx = min(max(0, int(round(x * sw))), max(0, sw - cw))
    cy = min(max(0, int(round(y * sh))), max(0, sh - ch))
    return cw, ch, cx, cy


def _between(windows, offset, duration):
    """ffmpeg enable expression for clip-time windows, shifted into this scene's own time."""
    parts = [f'between(t,{max(0., a - offset):.3f},{b - offset:.3f})' for a, b in windows if b > offset and a < offset + duration]
    return '+'.join(parts) if parts else '0'


def scene_graph(draft, plan: EffectPlan, index: int, offset: float, duration: float, w: int, h: int, source, folder: Path) -> str:
    """Picture graph for one scene, ending in [base] (captions and titles are added after it)."""
    source = tuple(int(v) for v in source) if source and all(source) else (1920, 1080)
    sw, sh = source
    camera = draft.facecam_region
    landscape = w > h
    cw, ch, cx, cy = _region_px(camera, source)
    # Corner camera size keeps the camera's own aspect ratio.
    pw = int(round((.22 if landscape else .44) * w / 2)) * 2
    ph = max(2, int(round(pw * ch / cw / 2)) * 2)
    margin = int(round((.012 if landscape else .03) * w))
    # On 16:9 the floating camera sits where the stream's own camera was, so it also covers that spot.
    pip_x = margin
    pip_y = margin
    if landscape:
        pip_y = int(min(max(margin, cy * h / sh + (ch * h / sh - ph) / 2), h - ph - margin))
        pip_x = int(min(max(margin, cx * w / sw + (cw * w / sw - pw) / 2), w - pw - margin))
    arrow = int(round((.2 if landscape else .26) * min(w, h)))
    mask_path, ring_path, arrow_path = _assets(folder, pw, ph, arrow)

    # 1) Gameplay: the original camera is blurred out, then the frame is fitted (16:9) or cropped (9:16).
    hide = (f'[g0]split[g1][gpatch];[gpatch]crop={cw}:{ch}:{cx}:{cy},gblur=sigma=40:steps=3[gblurred];'
            f'[g1][gblurred]overlay={cx}:{cy}[gclean]')
    if landscape:
        frame = f'[gclean]scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},setsar=1[gframe]'
    else:
        crop_w = int(min(sw, sh * w / h) / 2) * 2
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
    # 3) Flash: a short red wash on the loudest moment.
    flash = _between([(t, t + .14) for t in plan.flashes], offset, duration)
    flash_graph = f"[{game_label}]drawbox=x=0:y=0:w=iw:h=ih:color=0xE02020@0.32:t=fill:enable='{flash}'[gflash]" if flash != '0' else f'[{game_label}]null[gflash]'

    # 4) Floating camera: rounded mask + blue ring, pulsing with the voice (sendcmd -> scale@pip).
    cmds = folder / f'commentary-{index}.cmd'
    lines = []
    start_step = int(offset / STEP)
    for k in range(int(math.ceil(duration / STEP)) + 1):
        level = plan.levels[start_step + k] if start_step + k < len(plan.levels) else 0.
        clip_t = offset + k * STEP
        pop = 0.
        if plan.intro_end and 0 <= clip_t - plan.intro_end < .3:  # pop-in with a small overshoot
            p = (clip_t - plan.intro_end) / .3
            pop = -.35 * (1 - p) * (1 - p) + .14 * math.sin(math.pi * p)
        scale = max(.5, 1 + PULSE * level + pop)
        lines.append(f'{k * STEP:.2f} scale@pip{index} w {int(round(pw * scale / 2)) * 2}, scale@pip{index} h {int(round(ph * scale / 2)) * 2};')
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
        ax, ay = int(w * .5 + arrow * .15), int(h * .5 - arrow * 1.05)
        enable = _between([(s + .15, e)], offset, duration)
        arrow_graph = (f"{_movie(arrow_path, 'carrow')};[gpip][carrow]overlay=x={ax}:y='{ay}+{arrow * .06:.1f}*sin(t*9)':"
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
