"""Step 3 layout selection and picture filters."""
from statistics import median

from backend.services.publish_export import blurred_backdrop


def detect_facecam(scans, *, stream=False):
    """Find a small edge face that repeats at the same position across samples."""
    samples = [sample for scan in scans for _, _, rows in scan['shots'] for sample in rows]
    cells = {}
    for index, sample in enumerate(samples):
        faces = sample['frontal'] + sample['turned'] + sample.get('wide', [])
        for face in faces:
            if not (.02 <= face['w'] <= .15 and .03 <= face.get('h', 0) <= .28):
                continue
            x, y = face['x'], face['y']
            col = 0 if x <= .26 else 2 if x >= .74 else 1
            row = 0 if y <= .30 else 2 if y >= .70 else 1
            if (col, row) != (1, 1):
                cells.setdefault((col, row), []).append((index, face))
    candidates = []
    for faces in cells.values():
        for _, seed in faces:
            matched = {}
            for index, face in faces:
                distance = abs(face['x'] - seed['x']) + abs(face['y'] - seed['y'])
                if distance <= .055 and (index not in matched or distance < matched[index][0]):
                    matched[index] = (distance, face)
            if len(matched) >= max(2, len(samples) * .7):
                candidates.append((len(matched), -sum(d for d, _ in matched.values()),
                                   [face for _, face in matched.values()]))
    if not candidates:
        return None
    _, _, faces = max(candidates, key=lambda item: item[:2])
    x, y, w, h = (median(face[key] for face in faces) for key in ('x', 'y', 'w', 'h'))
    if stream:
        w, h = min(.45, max(w * 4, h * 2.8)), min(.42, h * 3.1)
        left, top = max(0., x - w / 2), max(0., y - h / 2)
        right, bottom = min(1., x + w / 2), min(1., y + h / 2)
        for _, _, neighbors in candidates:
            nx, ny, nw, nh = (median(face[key] for face in neighbors) for key in ('x', 'y', 'w', 'h'))
            if abs(nx - x) <= min(.22, w * .75) and abs(ny - y) <= h * .42:
                left = min(left, max(0., nx - nw * 1.15))
                right = max(right, min(1., nx + nw * 1.15))
                top = min(top, max(0., ny - nh))
                bottom = max(bottom, min(1., ny + nh))
        return left, top, right - left, bottom - top
    else:
        w, h = min(.34, w * 2.6), min(.36, h * 2.3)
    return min(max(0., x - w / 2), 1 - w), min(max(0., y - h / 2), 1 - h), w, h


def select_layout(requested, content_type, confidence, scans, has_track):
    if requested == 'default':
        return 'default', 'requested_default', None
    facecam = detect_facecam(scans, stream=requested == 'stream') if requested in ('auto', 'gaming', 'stream') else None
    if requested == 'stream':
        return ('stream_facecam', 'stable_inset_facecam', facecam) if facecam else ('stream', 'no_reliable_facecam', None)
    if requested == 'gaming' or (requested == 'auto' and (facecam or (content_type == 'gameplay' and confidence >= .75))):
        if facecam:
            return 'gaming_facecam', 'stable_inset_facecam', facecam
        reason = 'gameplay_content_no_facecam' if requested == 'auto' else 'no_reliable_facecam'
        return 'gaming', reason, None
    if has_track and (requested == 'speaker' or (requested == 'auto' and content_type not in ('sport', 'vlog'))):
        return 'speaker', 'speaker_track_detected', None
    return 'default', 'ambiguous_content' if requested == 'auto' else 'no_reliable_speaker', None


def _crop_region(region):
    x, y, width, height = region
    return f"crop='max(2,trunc(iw*{width:.8f}/2)*2)':'max(2,trunc(ih*{height:.8f}/2)*2)':iw*{x:.8f}:ih*{y:.8f}"


def split_heights(h, share):
    """Exact camera / gameplay heights of a vertical split (both even, summing to h)."""
    camera_h = max(2, min(h - 2, round(h * share / 2) * 2))
    return camera_h, h - camera_h


def cover_rect(region, source, size):
    """The centred part of ``region`` that fills an output of ``size`` exactly (no bars).

    region: (x, y, w, h) fractions of the source; source / size: (width, height) pixels.
    The frontend's preview uses the same arithmetic (splitLayout.ts) so preview = file.
    """
    x, y, width, height = region
    sw, sh = source
    target = size[0] / size[1]
    pixel_w, pixel_h = width * sw, height * sh
    if pixel_h <= 0 or pixel_w <= 0:
        return region
    if pixel_w / pixel_h > target:
        new_w = pixel_h * target / sw
        return x + (width - new_w) / 2, y, new_w, height
    new_h = pixel_w / target / sh
    return x, y + (height - new_h) / 2, width, new_h


def gameplay_rect(camera, source, size):
    """A window of the output's aspect over the whole source that leaves the camera out if it can."""
    sw, sh = source
    target = size[0] / size[1]
    if target * sh <= sw:
        width, height, top = target * sh / sw, 1., 0.
    else:
        width, height = 1., sw / target / sh
        top = (1 - height) / 2
    left = (1 - width) / 2
    if camera:
        cx, cy, cw, ch = camera
        overlaps = left < cx + cw and cx < left + width and top < cy + ch and cy < top + height
        if overlaps:
            options = [value for value in (cx + cw, cx - width) if -1e-9 <= value <= 1 - width + 1e-9]
            if options:
                left = min(options, key=lambda value: abs(value - (1 - width) / 2))
    return max(0., min(1 - width, left)), top, width, height


def _overlaps(a, b):
    return a[0] < b[0] + b[2] and b[0] < a[0] + a[2] and a[1] < b[1] + b[3] and b[1] < a[1] + a[3]


def split_plan(draft, w, h, source=(1920, 1080)):
    """Where each part of a camera/gameplay split comes from: the same numbers drive the export
    and the editor preview."""
    options = draft.generation_options
    stream = draft.clip_layout == 'stream_facecam'
    share = options.stream_camera_share if options and options.clip_type in ('stream', 'gaming') else (.5 if stream else .30)
    camera_h, game_h = split_heights(h, share)
    camera = cover_rect(draft.facecam_region, source, (w, camera_h))
    manual_game = options.stream_gameplay_region if options else None
    game = (cover_rect(manual_game, source, (w, game_h)) if manual_game
            else gameplay_rect(draft.facecam_region, source, (w, game_h)))
    return {'share': share, 'camera_h': camera_h, 'game_h': game_h, 'camera': camera, 'game': game,
            'hide_camera': _overlaps(game, draft.facecam_region)}


def _pixel_crop(region, source):
    sw, sh = source
    x, y, width, height = region
    cw = max(2, int(round(width * sw / 2)) * 2)
    ch = max(2, int(round(height * sh / 2)) * 2)
    cx = min(max(0, int(round(x * sw))), max(0, sw - cw))
    cy = min(max(0, int(round(y * sh))), max(0, sh - ch))
    return f'crop={cw}:{ch}:{cx}:{cy}'


def picture_filter(draft, w, h, source=None):
    """Return a picture graph with [base] output, leaving audio and caption clocks alone."""
    if draft.aspect != 'portrait' or draft.clip_layout in (None, 'speaker'):
        return None
    if draft.clip_layout in ('gaming_facecam', 'stream_facecam'):
        source = tuple(int(v) for v in source) if source and all(source) else (1920, 1080)
        plan = split_plan(draft, w, h, source)
        camera_h, game_h = plan['camera_h'], plan['game_h']
        # Both parts are cut to their exact output shape: no bars, no letterbox, no blur fill.
        camera = f"{_pixel_crop(plan['camera'], source)},scale={w}:{camera_h},setsar=1"
        game = f"{_pixel_crop(plan['game'], source)},scale={w}:{game_h},setsar=1"
        if plan['hide_camera']:
            # The gameplay window could not avoid the original camera: cover it so it never shows twice.
            x, y, _, _ = draft.facecam_region
            return (
                f'[0:v]split=3[camera][game][inset];'
                f'[camera]{camera}[camerabase];'
                f'[inset]{_crop_region(draft.facecam_region)},gblur=sigma=30:steps=3[hidden];'
                f'[game][hidden]overlay=x=W*{x:.8f}:y=H*{y:.8f}:shortest=1[clean];'
                f'[clean]{game}[gamebase];'
                f'[camerabase][gamebase]vstack=inputs=2[base]'
            )
        return (
            f'[0:v]split=2[camera][game];'
            f'[camera]{camera}[camerabase];'
            f'[game]{game}[gamebase];'
            f'[camerabase][gamebase]vstack=inputs=2[base]'
        )
    if draft.clip_layout in ('gaming', 'stream'):
        gameplay = draft.generation_options.stream_gameplay_region if draft.clip_layout == 'stream' and draft.generation_options else None
        gameplay_crop = f'{_crop_region(gameplay)},' if gameplay else ''
        return f'[0:v]{gameplay_crop}{fit_on_blur(w, h, "full")};[fullbase]null[base]'
    # Crop the central foreground while retaining peripheral context in the backdrop.
    return (
        f'[0:v]split[defaultbg][defaultfg];[defaultbg]{blurred_backdrop(w, h)}[defaultblur];'
        f"[defaultfg]crop='max(2,trunc(min(iw,ih*4/3)/2)*2)':ih,scale={w}:{h}:"
        f'force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1[defaultcenter];'
        f'[defaultblur][defaultcenter]overlay=(W-w)/2:(H-h)/2:shortest=1,setsar=1[base]'
    )


def fit_on_blur(w, h, label):
    return (
        f'split[{label}bg][{label}fg];[{label}bg]{blurred_backdrop(w, h)}[{label}blur];'
        f'[{label}fg]scale={w}:{h}:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1[{label}fit];'
        f'[{label}blur][{label}fit]overlay=(W-w)/2:(H-h)/2:shortest=1,setsar=1[{label}base]'
    )



def cut_silent_spans(scenes, find_silence, *, minimum=.2, guard=.08):
    """Use one set of source-clock intervals for video, audio, and captions."""
    result = []
    frame = 1 / 30
    for scene in scenes:
        start, end = scene['start'], scene['end']
        cursor = start
        spans = []
        for left, right in sorted(find_silence(start, end)):
            # Preserve a short guard around speech and snap inward to full frames.
            a = start + int(max(0, left + guard - start) * 30 + .999999) * frame
            z = start + int(max(0, min(end, right - guard) - start) * 30) * frame
            if z - max(cursor, a) < minimum:
                continue
            if a - cursor >= frame:
                spans.append((cursor, a))
            cursor = z
        if end - cursor >= frame:
            spans.append((cursor, end))
        if not spans or spans == [(start, end)]:
            result.append(scene)
            continue
        for index, (left, right) in enumerate(spans):
            result.append({**scene, 'id': f"{scene['id'][:85]}-cut-{index}",
                           'start': left, 'end': right, 'crop_track': None})
    return result
