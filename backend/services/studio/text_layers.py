"""Studio text overlays rendered on the output timeline with the bundled ASS renderer."""
import re

from backend.services.publish_export import _escape_filter_path
from backend.services.studio.packaging_render import FONT_DIR, _ass, _esc, _header, _ts


def asset_text(layer, tick=12):
    if layer.kind == 'word_pop':
        words = layer.text.split()
        return _esc(' '.join(words[:max(1, (len(words) * tick + 11) // 12)]))
    if layer.kind in ('bars', 'rising_bars'):
        rows = []
        for line in layer.text.split('\n')[:6]:
            entry = re.fullmatch(r'(.*):\s*([0-9]{1,3})\s*', line)
            if entry is None:
                rows.append(_esc(line.strip()[:24]))
                continue
            label, digits = entry.groups()
            value = min(100, int(digits))
            filled = value * (tick if layer.kind == 'rising_bars' else 12) // 120
            rows.extend((_esc(label.strip()[:24]), '█' * filled + '░' * (10 - filled) + f' {value}%'))
        return r'\N'.join(rows)
    lines = layer.text.splitlines()
    if layer.kind == 'quote':
        lines[0] = '“' + lines[0]
        lines[-1] += '”'
    elif layer.kind in ('list', 'checklist'):
        prefix = '✓ ' if layer.kind == 'checklist' else '• '
        lines = [prefix + line if line else line for line in lines]
    elif layer.kind == 'comparison':
        lines = [line for line in lines if line.strip()]
        if len(lines) > 1:
            lines.insert(1, 'VS')
    elif layer.kind in ('headline', 'tag', 'stamp'):
        lines = [line.upper() for line in lines]
    return r'\N'.join(_esc(line) for line in lines)


def overlay_filter(layers, path, width, height, duration):
    events = []
    for index, layer in enumerate(layers):
        end = min(duration, layer.start + layer.duration)
        if end - layer.start < .05 or not layer.text.strip():
            continue
        x, y = round(width * layer.x), round(height * layer.y)
        size = max(1, round(width * layer.size))
        color = _ass(layer.color[1:])[4:]
        milliseconds = round(min(.25, (end - layer.start) / 2) * 1000)
        alignment = 4 if layer.kind == 'lower_third' else 5
        if layer.motion == 'slide':
            position = rf'\move({x},{y + round(height * .06)},{x},{y},0,{milliseconds})'
        else:
            position = rf'\pos({x},{y})'
        fade = rf'\fad({milliseconds},{milliseconds})' if layer.motion == 'fade' else ''
        if layer.motion == 'blur_in':
            fade += rf'\blur5\t(0,{milliseconds},\blur0)'
        if layer.motion == 'slam':
            fade += rf'\fscx145\fscy145\t(0,{milliseconds},\fscx100\fscy100)'
        spacing = max(1, size // 16) if layer.kind == 'headline' else 0
        overrides = rf'\an{alignment}\q2\fs{size}\fsp{spacing}\1c&H{color}&\bord{max(1, size // 12)}{position}{fade}'
        style = 'StudioCard' if layer.kind in ('tag', 'comment', 'social_post', 'editorial') else 'Title'
        if style == 'StudioCard':
            overrides += rf'\3c&H292219&\bord{max(2, size // 4)}'
        if layer.kind == 'comment':
            overrides += r'\i1'
        if layer.kind == 'stamp':
            overrides += r'\frz12\u1'
        if layer.kind == 'editorial':
            overrides += r'\an4'
        body = asset_text(layer)
        if layer.kind in ('counter', 'rising_bars', 'word_pop'):
            span = min(1, (end - layer.start) / 2)
            count_bounds = [layer.start + span * step / 12 for step in range(13)]
            count_bounds.append(end)
            for step, (left, right) in enumerate(zip(count_bounds, count_bounds[1:])):
                if _ts(left) == _ts(right):
                    continue
                elapsed = left - layer.start
                transition = max(.001, milliseconds / 1000)
                gain = min(1, elapsed / transition)
                slide = round(height * .06 * (1 - gain)) if layer.motion == 'slide' else 0
                alpha = round(255 * (1 - min(gain, (end - left) / transition))) if layer.motion == 'fade' else 0
                counter_style = rf'\an{alignment}\q2\fs{size}\1c&H{color}&\bord{max(1, size // 12)}\pos({x},{y + slide})\alpha&H{alpha:02X}&'
                if step == 12 and layer.motion == 'fade':
                    counter_style += rf'\t({max(0, round((right - left) * 1000) - milliseconds)},{round((right - left) * 1000)},\alpha&HFF&)'
                number = int(layer.counter_target * step / 12)
                shown = rf'{number}\N{body}' if layer.kind == 'counter' else asset_text(layer, step)
                events.append(rf'Dialogue: {index},{_ts(left)},{_ts(right)},Title,,0,0,0,,{{{counter_style}}}{shown}')
        else:
            events.append(f'Dialogue: {index},{_ts(layer.start)},{_ts(end)},{style},,0,0,0,,{{{overrides}}}{body}')
    if not events:
        return None
    header = _header().replace('PlayResX: 1080', f'PlayResX: {width}').replace('PlayResY: 1920', f'PlayResY: {height}')
    base_style = next(line for line in header.splitlines() if line.startswith('Style: Title,'))
    fields = base_style.split(',')
    fields[0] = 'Style: StudioCard'
    fields[15] = '3'
    header = header.replace('[Events]', ','.join(fields) + '\n\n[Events]')
    path.write_text(header + '\n' + '\n'.join(events) + '\n', encoding='utf-8')
    return f"ass='{_escape_filter_path(path)}':fontsdir='{_escape_filter_path(FONT_DIR)}'"
