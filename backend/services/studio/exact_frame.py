"""Plan 3: one drawing engine for preview and export.

The editor's live canvas is an interactive approximation. "Exact frame" renders the
current moment of the draft through ``render.render_draft`` - the export itself - and
returns that frame, so what the user checks is what the file will contain.
"""
import subprocess
import uuid
from pathlib import Path

from backend.services.studio import audio, jobs, store
from backend.services.studio.models import Draft
from backend.utils.ffmpeg_utils import get_ffmpeg_path

WINDOW = .4


def _moment(draft: Draft, t: float):
    from backend.services.studio.packaging_render import timeline
    rows = timeline(draft.scenes)
    for index, scene in enumerate(draft.scenes):
        offset, length = rows[index][2], audio.scene_duration(scene)
        if t < offset + length or index == len(draft.scenes) - 1:
            inside = min(max(0., t - offset), max(0., length - 1 / 30))
            source = min(scene.start + inside * scene.speed, scene.end - 1 / 30)
            return index, max(scene.start, source)
    raise ValueError('The draft has no scenes')


def still_draft(draft: Draft, t: float) -> Draft:
    """The draft cut down to WINDOW seconds starting at output time ``t``."""
    t = max(0., float(t))
    index, source = _moment(draft, t)
    scene = draft.scenes[index]
    end = min(scene.end, source + WINDOW)
    if end - source < 1 / 30:
        source = max(scene.start, end - WINDOW)
    trimmed = scene.model_copy(update={'start': source, 'end': end, 'freeze_frames': 0, 'gap_before_frames': 0,
                                       'gap_after_frames': 0, 'speed': 1, 'cut_transition_duration': 0,
                                       'video_effect_start': 0, 'video_effect_end': None})
    texts = [layer.model_copy(update={'start': 0, 'duration': max(.05, layer.start + layer.duration - t)})
             for layer in draft.text_layers if layer.start <= t < layer.start + layer.duration]
    media = [layer.model_copy(update={'start': 0, 'duration': max(.05, layer.start + layer.duration - t)})
             for layer in draft.media_layers if layer.role != 'sound' and layer.start <= t < layer.start + layer.duration]
    title_left = draft.title_duration - t
    update = {'scenes': [trimmed], 'text_layers': texts, 'media_layers': media, 'original_audio': False,
              'title_x_keyframes': [], 'title_y_keyframes': [], 'title_rotation_keyframes': [], 'title_opacity_keyframes': []}
    if title_left >= .5:
        update['title_duration'] = min(10., title_left)
    else:
        update['title_visible'] = False
    return draft.model_copy(update=update)


def render_frame(project_id: str, draft: Draft, t: float) -> bytes:
    from backend.services.studio import render
    video = jobs.source(project_id)
    still = still_draft(draft, t)
    job_id = 'exactframe' + uuid.uuid4().hex[:16]
    output = store.directory(project_id) / 'output' / 'studio' / f'{job_id}.mp4'
    try:
        render.render_draft(project_id, video, still, job_id, lambda _value: None)
        done = subprocess.run([get_ffmpeg_path(), '-v', 'error', '-i', str(output), '-frames:v', '1',
                               '-q:v', '2', '-f', 'image2', '-c:v', 'mjpeg', 'pipe:1'],
                              capture_output=True, timeout=60, check=False)
        if done.returncode or not done.stdout:
            raise ValueError('The exact frame could not be drawn')
        return done.stdout
    finally:
        for leftover in Path(output.parent).glob(f'{job_id}*'):
            leftover.unlink(missing_ok=True)
