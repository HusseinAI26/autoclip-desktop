"""Caption preview and locally available faces shared with the exporter."""
import os
import subprocess
from functools import lru_cache
from pathlib import Path
from tempfile import TemporaryDirectory

from PIL import ImageFont

from backend.pipeline.quality import to_srt_time
from backend.services.studio.models import Scene
from backend.services.studio.packaging_render import FONT_DIR, _CAPTION_FONTS, _header, positioned_caption_events


_LABELS = {
    'burbank': 'Burbank Big Condensed Black', 'futura': 'Futura-Bold', 'figtree': 'Figtree',
    'gnomon': 'Gnomon', 'avocado': 'Avocado', 'luckiest_guy': 'Luckiest Guy',
    'montserrat': 'Montserrat', 'oswald': 'Oswald', 'poppins': 'Poppins',
    'dm_sans': 'DM Sans', 'dm_sans_italic': 'DM Sans Italic', 'dm_serif': 'DM Serif Display',
    'dm_serif_italic': 'DM Serif Display Italic', 'bebas_neue': 'Bebas Neue',
    'anton': 'Anton', 'bangers': 'Bangers', 'impact': 'Impact',
}


@lru_cache(maxsize=1)
def _local_fonts():
    locations = [FONT_DIR]
    if os.name == 'nt' and os.getenv('WINDIR'):
        locations.append(Path(os.environ['WINDIR']) / 'Fonts')
    available = set()
    for root in locations:
        if not root.is_dir():
            continue
        for file in root.iterdir():
            if file.suffix.lower() not in {'.otf', '.ttf'}:
                continue
            try:
                name, style = ImageFont.truetype(str(file), 18).getname()
            except OSError:
                continue
            style = style.casefold()
            if name == 'Gnomon*' and style == 'foreground':
                name = 'Gnomon* Foreground'
            available.add((name.casefold(), 'italic' in style or 'oblique' in style,
                           any(weight in style for weight in ('bold', 'black', 'heavy'))))
    return available


def caption_font(key):
    desired = {'burbank': 'Burbank Big Condensed', 'futura': 'Futura',
               **{name: value for name, value in _CAPTION_FONTS.items() if name not in ('burbank', 'futura')}}
    family, italic = desired[key], key.endswith('_italic')
    installed = _local_fonts()
    bold_only = key in ('burbank', 'futura')
    matching = [bold for name, slanted, bold in installed if name == family.casefold() and slanted == italic]
    available = any(matching) if bold_only else bool(matching)
    alternatives = {'burbank': 'AutoClip Condensed Black', 'futura': 'AutoClip Wide Black'}
    alternative = alternatives.get(key)
    if not available and alternative and any(name == alternative.casefold() for name, _, _ in installed):
        return {'id': key, 'label': alternative + ' (alternative to ' + _LABELS[key] + ')',
                'available': True, 'family': alternative, 'italic': False, 'bold': False}
    return {'id': key, 'label': _LABELS[key], 'available': available,
            'family': family if available else 'Anton', 'italic': italic if available else False,
            'bold': available and (bold_only or all(matching))}


def font_choices():
    return [caption_font(key) for key in _LABELS]


@lru_cache(maxsize=16)
def _render_preview(font, mode, color, position, captions, size=1.0):
    from backend.services.publish_export import _escape_filter_path
    from backend.services.studio.models import GenerationOptions
    from backend.utils.ffmpeg_utils import get_ffmpeg_path

    options = GenerationOptions(caption_font=font, caption_mode=mode, highlight_color=color,
                                caption_position=position, captions=captions, caption_style_configured=True)
    words = [
        {'text': word, 'start': start, 'end': end}
        for word, start, end in [('THIS', .20, .53), ('IS', .56, .79), ('HOW', .81, 1.14),
                                 ('YOUR', 1.17, 1.54), ('CAPTIONS', 1.58, 2.15), ('LOOK', 2.19, 2.58)]
    ]
    rows = [{'text': 'THIS IS HOW YOUR CAPTIONS LOOK', 'start_time': to_srt_time(.20),
             'end_time': to_srt_time(2.58), 'word_timing': words}] if captions else []
    scene = Scene(id='caption-preview', start=0, end=3)
    with TemporaryDirectory(prefix='ac-caption-preview-') as work:
        ass = Path(work) / 'captions.ass'
        ass.write_text(_header() + positioned_caption_events(scene, rows, options, scale=size), encoding='utf-8')
        proc = subprocess.run(
            [get_ffmpeg_path(), '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x20242f:s=360x640:r=30:d=3',
             '-vf', f"ass='{_escape_filter_path(ass)}':fontsdir='{_escape_filter_path(FONT_DIR)}'",
             '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-threads', '1', '-pix_fmt', 'yuv420p',
             '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1'],
            capture_output=True, timeout=20,
        )
        if proc.returncode or not proc.stdout:
            raise ValueError('Caption preview could not be rendered')
        return proc.stdout


def render_preview(options):
    return _render_preview(options.caption_font, options.caption_mode, options.highlight_color,
                           options.caption_position, options.captions, options.caption_size)
