"""Deterministic property-keyframe evaluation shared with FFmpeg expressions."""
from __future__ import annotations

from typing import Iterable


def evaluate_scalar(keyframes: Iterable, time: float, fallback: float) -> float:
    frames = sorted(keyframes, key=lambda frame: float(frame.time if hasattr(frame, 'time') else frame['time']))
    if not frames:
        return float(fallback)
    def read(frame):
        return float(frame.time if hasattr(frame, 'time') else frame['time']), float(frame.value if hasattr(frame, 'value') else frame['value']), getattr(frame, 'easing', 'linear') if hasattr(frame, 'time') else frame.get('easing', 'linear')
    first_time, first_value, _ = read(frames[0])
    if time <= first_time:
        return first_value
    for left, right in zip(frames, frames[1:]):
        t0, v0, _ = read(left)
        t1, v1, easing = read(right)
        if time < t1:
            p = max(0.0, min(1.0, (time - t0) / (t1 - t0)))
            if easing == 'step':
                return v0
            if easing == 'ease_in':
                p *= p
            elif easing == 'ease_out':
                p = 1 - (1 - p) ** 2
            elif easing == 'ease_in_out':
                p = 2 * p * p if p < .5 else 1 - ((-2 * p + 2) ** 2) / 2
            return v0 + (v1 - v0) * p
    return read(frames[-1])[1]


def ffmpeg_scalar_expression(keyframes: Iterable, fallback: float) -> str | None:
    """Return a time-based FFmpeg expression for linear/eased scalar samples."""
    frames = sorted(keyframes, key=lambda frame: float(frame.time if hasattr(frame, 'time') else frame['time']))
    if not frames:
        return None
    def read(frame):
        return float(frame.time if hasattr(frame, 'time') else frame['time']), float(frame.value if hasattr(frame, 'value') else frame['value']), getattr(frame, 'easing', 'linear') if hasattr(frame, 'time') else frame.get('easing', 'linear')
    start_time, start_value, _ = read(frames[0])
    expression = f'{read(frames[-1])[1]:.8f}'
    for left, right in reversed(list(zip(frames, frames[1:]))):
        t0, v0, _ = read(left)
        t1, v1, easing = read(right)
        p = f'((t-{t0:.8f})/{t1-t0:.8f})'
        if easing == 'step':
            value = f'{v0:.8f}'
        elif easing == 'ease_in':
            value = f'({v0:.8f}+({v1-v0:.8f})*{p}*{p})'
        elif easing == 'ease_out':
            value = f'({v0:.8f}+({v1-v0:.8f})*(1-(1-{p})*(1-{p})))'
        elif easing == 'ease_in_out':
            value = f'if(lt({p},0.5),{v0:.8f}+({v1-v0:.8f})*2*{p}*{p},{v0:.8f}+({v1-v0:.8f})*(1-pow(-2*{p}+2,2)/2))'
        else:
            value = f'({v0:.8f}+({v1-v0:.8f})*{p})'
        expression = f'if(lt(t,{t1:.8f}),{value},{expression})'
    return f'if(lt(t,{start_time:.8f}),{start_value:.8f},{expression})'
