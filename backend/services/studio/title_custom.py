"""Draw editable text and its optional background into the shared title canvas."""

from PIL import Image, ImageDraw, ImageFont
from backend.core.failure_codes import UserFacingError

from backend.services.studio.models import TitleTypography
from backend.services.studio.title_art import FONTS, lines_for


def custom_artwork(text, width, height, scale, y, accent, family, typography=None):
    if width < 16 or height < 16 or width * height > 16777216:
        raise UserFacingError('The canvas is too large or too small for title artwork.')
    style = typography or TitleTypography()
    canvas = Image.new('RGBA', (width, height))
    if not text.strip():
        return canvas
    unit = min(width, height) / 100
    size = max(6, round(unit * style.size * scale))
    latin = all(ord(character) < 0x250 for character in text)
    if not latin or family == 'sans':
        font_path = 'NotoSansSC.ttf'
    elif family == 'condensed':
        font_path = 'BarlowCondensed-BlackItalic.ttf' if style.italic else 'BarlowCondensed-Black.ttf'
    else:
        font_path = 'DMSans-Italic.ttf' if style.italic else 'DMSans-Regular.ttf'
    font = ImageFont.truetype(str(FONTS / font_path), size)
    synthetic_italic = style.italic and font_path == 'NotoSansSC.ttf'
    if font_path == 'NotoSansSC.ttf':
        font.set_variation_by_axes([750 if style.bold else 400])
    padding = round(unit * style.padding)
    stroke = max(1, round(size * .025)) if style.bold and font_path != 'NotoSansSC.ttf' else 0
    lines = lines_for(text, font, max(12, width * .86 - 2 * padding - 2 * stroke))
    text = '\n'.join(lines)
    if not text:
        return canvas
    spacing = round(size * style.spacing / 100)
    box = ImageDraw.Draw(canvas).multiline_textbbox((0, 0), text, font=font, spacing=spacing,
                                                    align=style.align, stroke_width=stroke)
    # Pillow 11+ returns fractional text boxes; Image.new needs whole pixels (the Custom style crashed).
    box = (int(box[0] // 1), int(box[1] // 1), int(-(-box[2] // 1)), int(-(-box[3] // 1)))
    ink = Image.new('RGBA', (max(1, box[2] - box[0]), max(1, box[3] - box[1] + (3 * stroke + 3))))
    draw = ImageDraw.Draw(ink)
    draw.multiline_text((-box[0], -box[1]), text, font=font, spacing=spacing,
                        align=style.align, fill=style.fill, stroke_width=stroke)
    if style.underline:
        y_line = ink.height - 2
        draw.line((0, y_line, ink.width - 1, y_line), fill=style.fill, width=max(1, stroke))
    if synthetic_italic:
        shear = .20
        extra = round(ink.height * shear)
        ink = ink.transform((ink.width + extra, ink.height), Image.Transform.AFFINE,
                            (1, shear, -extra, 0, 1, 0), Image.Resampling.BICUBIC)
    max_height = max(1, round(height * .75))
    max_width = max(1, round(width * .90) - 2 * padding)
    ink.thumbnail((max_width, max_height), Image.Resampling.LANCZOS)
    left = (width - ink.width) // 2
    top = min(round(height * y), height - ink.height)
    if style.plate:
        offset = round(unit * style.plate_offset)
        ImageDraw.Draw(canvas).rounded_rectangle(
            (left - padding, top - padding + offset, left + ink.width + padding, top + ink.height + padding + offset),
            radius=round(unit * style.radius), fill=accent or '#181818',
            outline=style.fill, width=round(unit * style.border),
        )
    canvas.alpha_composite(ink, (left, top))
    return canvas
