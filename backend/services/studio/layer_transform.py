"""Pixel transforms shared by editor previews and rendered title layers."""
import io

from PIL import Image


def scale_rgba_png(data: bytes, scale_x: float, scale_y: float) -> bytes:
    """Scale visible layer pixels around their center without changing the video canvas."""
    scale_x, scale_y = float(scale_x), float(scale_y)
    if abs(scale_x - 1) < .001 and abs(scale_y - 1) < .001:
        return data
    with Image.open(io.BytesIO(data)) as source:
        image = source.convert('RGBA')
    bounds = image.getbbox()
    if not bounds:
        return data
    layer = image.crop(bounds)
    size = (max(1, round(layer.width * scale_x)), max(1, round(layer.height * scale_y)))
    resized = layer.resize(size, Image.Resampling.LANCZOS)
    center_x = (bounds[0] + bounds[2]) / 2
    center_y = (bounds[1] + bounds[3]) / 2
    destination = (round(center_x - resized.width / 2), round(center_y - resized.height / 2))
    result = Image.new('RGBA', image.size)
    result.alpha_composite(resized, dest=destination)
    output = io.BytesIO()
    result.save(output, format='PNG')
    return output.getvalue()


def rotate_rgba_png(data: bytes, angle: float) -> bytes:
    """Rotate visible artwork around its own center while retaining the video canvas."""
    if abs(float(angle)) < .001:
        return data
    with Image.open(io.BytesIO(data)) as source:
        image = source.convert('RGBA')
    bounds = image.getbbox()
    if not bounds:
        return data
    layer = image.crop(bounds)
    rotated = layer.rotate(float(angle), resample=Image.Resampling.BICUBIC, expand=True)
    center_x = (bounds[0] + bounds[2]) / 2
    center_y = (bounds[1] + bounds[3]) / 2
    destination = (round(center_x - rotated.width / 2), round(center_y - rotated.height / 2))
    result = Image.new('RGBA', image.size)
    result.alpha_composite(rotated, dest=destination)
    output = io.BytesIO()
    result.save(output, format='PNG')
    return output.getvalue()
