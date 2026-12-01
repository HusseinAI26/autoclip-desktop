"""Composite Studio assets on the continuous output clock."""
from backend.core.failure_codes import UserFacingError
from backend.core import project_cancellation
from backend.services.studio import media_library
from backend.utils.ffmpeg_utils import get_ffmpeg_path


def apply(project_id, draft, source, target, width, height, duration, keep_audio):
    inputs = [get_ffmpeg_path(), '-v', 'error', '-filter_complex_threads', '1', '-i', str(source)]
    graph = []
    video = '0:v'
    sounds = []
    used = 0
    for layer in draft.media_layers:
        end = min(layer.start + layer.duration, duration)
        if end - layer.start < .05 or (layer.role == 'sound' and layer.muted):
            continue
        try:
            item, path = media_library.resolve(project_id, layer.asset_id)
        except FileNotFoundError as error:
            raise UserFacingError(str(error)) from None
        is_sound = layer.role == 'sound'
        if not media_library.supports_role(item['kind'], layer.role):
            raise UserFacingError('A media layer references an incompatible asset.')
        used += 1
        demuxer = media_library.FORMATS[item['extension']][0]
        if item['kind'] == 'image':
            inputs += ['-loop', '1', '-framerate', str(draft.output_fps)]
        inputs += ['-protocol_whitelist', 'file', '-f', demuxer, '-i', str(path)]
        length = min(end - layer.start, item['duration'] or duration)
        if is_sound:
            fade = min(layer.fade, length / 2)
            sample_delay = round(layer.start * 48000)
            filters = (f'atrim=duration={length:.9f},asetpts=PTS-STARTPTS,'
                       f'aresample=48000,aformat=channel_layouts=stereo,volume={layer.gain:.6f}')
            if fade:
                filters += f',afade=t=in:d={fade:.6f},afade=t=out:st={length-fade:.6f}:d={fade:.6f}'
            graph.append(f'[{used}:a]{filters},adelay={sample_delay}S:all=1[sound{used}]')
            sounds.append(f'[sound{used}]')
            continue

        fit = f'scale={width}:{height}:force_original_aspect_ratio=increase,crop={width}:{height}'
        left, top = '0', '0'
        if layer.role in ('logo', 'banner'):
            bound_width, bound_height = ((.22, .18) if layer.role == 'logo' else (.9, .22))
            fit = f'scale={int(width*bound_width)}:{int(height*bound_height)}:force_original_aspect_ratio=decrease'
            left = 'W-w-W*.05' if layer.role == 'logo' else '(W-w)/2'
            top = 'H*.05' if layer.role == 'logo' else 'H-h-H*.05'
        if layer.role == 'sticker':
            fit = (f'scale={round(width * layer.sticker_size)}:{round(height * layer.sticker_size)}:'
                   'force_original_aspect_ratio=decrease')
            left = f'W*{layer.sticker_x:.4f}-w/2'
            top = f'H*{layer.sticker_y:.4f}-h/2'
            if layer.sticker_motion == 'bounce':
                top += f'-H*.06*abs(sin(2*PI*(t-{layer.start:.9f})))'
        graph.append(f'[{used}:v]trim=duration={length:.9f},{fit},setsar=1,format=rgba,'
                     f'setpts=PTS-STARTPTS+{layer.start:.9f}/TB[picture{used}]')
        graph.append(f"[{video}][picture{used}]overlay=x={left}:y={top}:eof_action=pass:repeatlast=0:"
                     f"enable='gte(t,{layer.start:.9f})*lt(t,{layer.start+length:.9f})'[media{used}]")
        video = f'media{used}'
    if not graph:
        return False

    if sounds:
        if keep_audio:
            sounds.insert(0, '[0:a]')
        graph.append(''.join(sounds) + f'amix=inputs={len(sounds)}:duration=longest:normalize=0,'
                     'apad,alimiter=limit=.98:level=0:latency=1[mixed]')
    args = inputs + ['-filter_complex', ';'.join(graph), '-map', f'[{video}]' if video != '0:v' else video]
    args += (['-c:v', 'copy'] if video == '0:v' else
             ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-threads', '2'])
    if sounds:
        args += ['-map', '[mixed]', '-c:a', 'aac', '-b:a', '160k']
    elif keep_audio:
        args += ['-map', '0:a', '-c:a', 'copy']
    args += ['-t', f'{duration:.9f}', '-movflags', '+faststart', '-y', str(target)]
    project_cancellation.run(args, check=True, capture_output=True, timeout=max(180, duration * 4))
    return True
