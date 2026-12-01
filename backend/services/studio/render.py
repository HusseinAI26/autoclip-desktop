"""Render immutable draft snapshots using the existing ffmpeg layout/subtitle code."""
from backend.core.failure_codes import UserFacingError
import logging
import os
import math
import subprocess
import tempfile
from pathlib import Path
from backend.services.publish_export import ExportRequest, _build_filter, _load_srt_entries, _probe, resolve_cjk_font, slice_srt, subtitle_line_limit
from backend.services.studio.intelligence import text_json, validate_scenes
from backend.services.studio.models import Draft
from backend.services.studio.titles import template_filters
from backend.services.studio import title_art
from backend.services.studio import audio
from backend.services.studio import canvas
from backend.services.studio.store import directory
from backend.services.studio.templates.spec import HTML_TEMPLATE_IDS, STYLE_IDS
from backend.services import render_limits
from backend.utils.ffmpeg_utils import get_ffmpeg_path
from backend.core import project_cancellation

logger = logging.getLogger(__name__)
_SUBTITLE_TRANSLATION_PROMPT = (
    '将 title 和 cues 翻译成指定语言。cues 是带编号 n 的字幕，按编号逐条翻译，'
    '不要合并、拆分或增删条目，不添加事实。'
    '只返回 {"title":"...","cues":[{"n":1,"text":"..."}]}。'
)


def _mask_captions(graph, band):
    """Blur the burned caption band of the source before any layout uses it.

    Every layout reads the source as `[0:v]`; each use gets the masked copy instead. With no
    graph at all, returns a graph whose output label replaces the plain `0:v:0` map.
    """
    top, bottom = (min(max(float(v), 0.0), 1.0) for v in band)
    height = max(0.02, bottom - top)
    uses = graph.count('[0:v]') if graph else 0
    labels = ''.join(f'[masked{k}]' for k in range(max(1, uses)))
    prefix = (f"[0:v]split=2[maskbase][maskband];[maskband]crop=iw:ih*{height:.4f}:0:ih*{top:.4f},gblur=sigma=40:steps=2[maskblur];"
              f"[maskbase][maskblur]overlay=0:main_h*{top:.4f},split={max(1, uses)}{labels}")
    if not uses:  # no video graph (maybe audio only): the masked copy is mapped directly
        return prefix + (';' + graph if graph else ''), '[masked0]'
    parts = graph.split('[0:v]')
    rebuilt = parts[0] + ''.join(f'[masked{k}]' + part for k, part in enumerate(parts[1:]))
    return prefix + ';' + rebuilt, None


def _needs_translation(language, hook, entries):
    """Skip the model call when the hook and captions are already in the target language."""
    from backend.services.studio.packaging import CJK, foreign_for, source_language
    if language not in ('zh', 'en'):
        return True
    if entries and source_language([e.get('text', '') for e in entries]) != language:
        return True
    if hook and (foreign_for('en', hook) if language == 'en' else not CJK.search(hook)):
        return True
    return False


def _cue_number(value, fallback):
    if type(value) is int:
        return value
    if isinstance(value, str) and value.strip().isdigit():
        return int(value.strip())
    return fallback


def _parse_translated_cues(translated, count):
    """Map cue number to text. A list of strings is numbered by position."""
    if not isinstance(translated, dict):
        return None, {}, 0
    title = translated.get('title')
    title = title if isinstance(title, str) and len(title) <= 500 else None
    raw = translated.get('cues')
    if not isinstance(raw, list):
        raw = translated.get('subtitles')
    if not isinstance(raw, list):
        return title, {}, 0
    aligned = {}
    returned = 0
    for index, item in enumerate(raw, start=1):
        if isinstance(item, str):
            number, text = index, item
        elif isinstance(item, dict):
            number = _cue_number(item.get('n', item.get('id', item.get('index'))), index)
            text = item.get('text')
        else:
            continue
        if not isinstance(text, str):
            continue
        returned += 1
        if 1 <= number <= count and number not in aligned:
            aligned[number] = text
    return title, aligned, returned


def _apply_cue_translation(hook, entries, title, aligned):
    if title is not None:
        hook = title
    for index, entry in enumerate(entries, start=1):
        text = aligned.get(index)
        if isinstance(text, str):
            entry['text'] = text
    return hook


def _translate_hook_and_cues(language, hook, entries, warnings):
    """Translate by cue number. One retry, then source text fills any gap."""
    payload = [{'n': index, 'text': entry.get('text', '')} for index, entry in enumerate(entries, start=1)]
    source_count = len(entries)
    best = None
    for _ in range(2):
        title, aligned, returned = _parse_translated_cues(text_json(
            _SUBTITLE_TRANSLATION_PROMPT, {'language': language, 'title': hook, 'cues': payload},
        ), source_count)
        if len(aligned) == source_count and returned == source_count:
            return _apply_cue_translation(hook, entries, title, aligned)
        if best is None or len(aligned) >= len(best[1]):
            best = (title, aligned, returned)
    title, aligned, returned = best
    missing = source_count - len(aligned)
    logger.warning(
        'subtitle translation mismatch source_count=%s returned_count=%s missing_count=%s',
        source_count, returned, missing,
    )
    if missing > 0:
        warnings.append('部分字幕未能翻译，已保留原文')
    return _apply_cue_translation(hook, entries, title, aligned)


def recover_empty_packaging(project_id, draft: Draft, warnings: list[str]) -> Draft:
    pack = draft.packaging
    if not (draft.subtitles and pack and pack.captions_enabled and pack.fallback and not pack.cues and not pack.burned_captions):
        return draft
    # Previously saved fallbacks have no cues. Re-rendering them must recover the source
    # track too; changing only new packaging would leave upgraded projects captionless.
    from backend.services.studio.packaging import draft_lines, source_cues
    from backend.services.studio.models import Packaging
    lines = draft_lines(_load_srt_entries(project_id), [scene.model_dump() for scene in draft.scenes])
    cues = source_cues(lines, pack.audience_language)
    warnings.append('包装未能完整生成，已使用原字幕' if cues else '包装未能完整生成，字幕暂不可用')
    return draft.model_copy(update={'packaging': Packaging.model_validate({**pack.model_dump(), 'cues': cues})})


def _output_offsets(draft: Draft) -> list[float]:
    from backend.services.studio.packaging_render import timeline
    return [row[2] for row in timeline(draft.scenes)]


def _template_report(job, encoder: str) -> dict | None:
    if job is None:
        return None
    return {
        'template': job.template,
        'requested_template': job.requested_template,
        'encoder': encoder,
        'downgraded': job.downgraded,
        'downgrade_reason': job.downgrade_reason,
        'failure_reason': job.failure_reason,
        'outcome': job.outcome,
        'duration_ms': job.duration_ms,
    }


def _decoded_extent(progress_output) -> tuple:
    """(seconds, frames) from ``ffmpeg -progress pipe:1``; end time = last pts + one frame."""
    text = progress_output.decode('utf-8', 'ignore') if isinstance(progress_output, bytes) else str(progress_output or '')
    out_us, frames = None, 0
    for line in text.splitlines():
        key, _, value = line.partition('=')
        try:
            if key == 'out_time_us' and value.strip().lstrip('-').isdigit():
                out_us = int(value)
            elif key == 'frame':
                frames = int(value)
        except ValueError:
            continue
    return (None if out_us is None else max(0, out_us) / 1_000_000), frames


def _tolerance(fps) -> float:
    return max(0.5, 2 / fps if fps and fps > 0 else 0.5)


def _decoded_video_seconds(path, fps, expected) -> float:
    """Fully decode every default stream (video AND audio, ) and return the decoded video
    duration (frames / fps), measured separately from the audio-inclusive progress clock.
    Any decoder error (including a corrupt audio tail) rejects the output. A timeout stays a
    typed TimeoutExpired (error_code=timeout)."""
    try:
        decoded = project_cancellation.run(
            [get_ffmpeg_path(), '-v', 'error', '-xerror', '-nostats', '-progress', 'pipe:1',
             '-i', str(path), '-f', 'null', '-'],
            check=True, capture_output=True, timeout=max(120, (expected or 0) * 2))
    except (subprocess.CalledProcessError, OSError):
        raise UserFacingError('渲染输出无效，请重新导出') from None
    if (decoded.stderr or b'').strip():
        raise UserFacingError('渲染输出无效，请重新导出')
    _seconds, frames = _decoded_extent(decoded.stdout)
    if frames <= 0:
        raise UserFacingError('渲染输出无效，请重新导出')
    return frames / (fps if fps and fps > 0 else 30)


def short_caption_entries(entries, limit=3.0):
    """Plan 3: no caption line stays on screen longer than ~2.5 s, also for older transcripts."""
    from backend.pipeline.quality import to_seconds, to_srt_time
    from backend.utils.word_timing import split_cues
    result = []
    for entry in entries:
        start, end = to_seconds(entry['start_time']), to_seconds(entry['end_time'])
        if end - start <= limit:
            result.append(entry)
            continue
        segment = {'start': start, 'end': end, 'text': entry['text']}
        if entry.get('word_timing'):
            segment['words'] = entry['word_timing']
        for line in split_cues([segment]):
            row = {**entry, 'start_time': to_srt_time(line['start']), 'end_time': to_srt_time(line['end']), 'text': line['text']}
            row.pop('word_timing', None)
            if line.get('words'):
                row['word_timing'] = line['words']
            result.append(row)
    return result


def _uses_custom_captions(options):
    return options is not None and (
        options.clip_type == 'stream' or options.caption_style_configured or options.processing_configured or options.caption_position is not None
        or options.caption_font != 'burbank' or options.caption_mode != 'karaoke'
        or options.highlight_color.upper() != '#FFD700'
    )


def _position_title_plane(source, name, x, y):
    return (
        f";[{source}]fps=30,settb=AVTB,setpts=PTS-STARTPTS,format=rgba,split[{name}plane][{name}offset]"
        f";[{name}plane]lutrgb=a=0[{name}clear]"
        f";[{name}clear][{name}offset]overlay=x='{x}':y='{y}':format=rgb:shortest=1,format=rgba[{name}]"
    )


def render_draft(project_id, video, draft: Draft, job_id, progress, *, brand_outro=False, html_template=None, html_fallback=None, features=None, safe_area='xiaohongshu', requested_template=None):
    info = _probe(video)
    validate_scenes(draft.scenes, info.get('duration', 0))
    w, h = canvas.dimensions(draft, info)
    if not w or not h:
        raise UserFacingError('无法读取原视频尺寸')
    w, h = int(w) // 2 * 2, int(h) // 2 * 2
    warnings = []
    draft = recover_empty_packaging(project_id, draft, warnings)
    keep_audio = draft.original_audio and audio.has_audio(video)
    if draft.original_audio and not keep_audio:
        warnings.append('原素材没有音轨，本次导出无声')
    packaged = draft.packaging is not None
    options = draft.generation_options
    custom_captions = _uses_custom_captions(options)
    if options and options.processing_configured:
        if not options.text_hook:
            draft = draft.model_copy(update={'hook': ''})
        if not options.captions:
            draft = draft.model_copy(update={'subtitles': False})
        if options.social_banner and (options.caption_position or (.5, .74))[1] > .82:
            options = options.model_copy(update={'caption_position': ((options.caption_position or (.5, .74))[0], .79)})
            draft = draft.model_copy(update={'generation_options': options})
    retimed = any(scene.speed != 1 or scene.gap_before_frames or scene.gap_after_frames for scene in draft.scenes)
    if retimed and (html_template or html_fallback):
        warnings.append('Timed edits use classic subtitles in this export.')
        html_template, html_fallback = None, None
    if custom_captions and html_template:
        html_template, html_fallback = None, None
    # Template packaging carries its own captions and title; the legacy subtitle/title path stays off.
    entries = []
    if draft.subtitles and (not packaged or custom_captions):
        if draft.caption_cues is None:
            entries = _load_srt_entries(project_id)
        else:
            from backend.pipeline.quality import to_srt_time
            entries = [
                {'start_time': to_srt_time(cue.start), 'end_time': to_srt_time(cue.end), 'text': cue.text,
                 **({'word_timing': [word.model_dump() for word in cue.words]} if cue.words else {})}
                for cue in sorted(draft.caption_cues, key=lambda cue: cue.start)
            ]
    # Only transmit the subtitle rows used by this draft, never unrelated transcript text.
    from backend.pipeline.quality import to_seconds
    entries = [e.copy() for e in entries if any(to_seconds(e['start_time']) < s.end and to_seconds(e['end_time']) > s.start for s in draft.scenes)]
    if custom_captions and entries:
        from backend.services.studio.packaging_html import load_project_word_timing
        timed = load_project_word_timing(project_id) or []
        by_range = {(round(row['start'], 3), round(row['end'], 3)): row for row in timed}
        for entry in entries:
            key = round(to_seconds(entry['start_time']), 3), round(to_seconds(entry['end_time']), 3)
            words = by_range.get(key, {})
            if not entry.get('word_timing') and ' '.join(words.get('text', '').split()) == ' '.join(entry['text'].split()):
                entry['word_timing'] = words.get('words')
    entries = short_caption_entries(entries)
    hook = '' if (packaged and not custom_captions) or not draft.title_visible else draft.hook
    if hook and draft.origin == 'manual' and draft.title_style == 'plain' and hook.strip() == (draft.title or '').strip():
        # Legacy manual drafts copied the publish title into the hook; never burn it as a white headline.
        hook = ''
    if draft.language != 'source' and (hook or entries) and _needs_translation(draft.language, hook, entries):
        previous_texts = [entry['text'] for entry in entries]
        hook = _translate_hook_and_cues(draft.language, hook, entries, warnings)
        for entry, previous in zip(entries, previous_texts):
            if entry['text'] != previous:
                entry.pop('word_timing', None)
    font = resolve_cjk_font()
    if hook and draft.title_style not in title_art.STYLES and not font:
        raise UserFacingError('缺少中文字体，无法烧录开头文字，请安装 Noto Sans CJK')
    if draft.subtitles and not entries and (not packaged or custom_captions):
        warnings.append('原素材没有可用字幕，本次未烧录字幕')
    # Fail a spent model budget before starting encode; ffmpeg/HTML capture are local work.
    project_cancellation.checkpoint(project_id)
    from backend.core.job_budget import pause_clip_job_budget
    with pause_clip_job_budget():
        return _encode_draft(
            project_id, video, draft, job_id, progress, info, w, h, warnings, keep_audio,
            entries, hook, font, brand_outro=brand_outro, html_template=html_template,
            html_fallback=html_fallback, features=features, safe_area=safe_area,
            requested_template=requested_template,
        )


class StockRetry(Exception):
    pass


def commentary_cache(project_id):
    """Where a draft's commentary effect plan is kept (shared by the export and the editor preview)."""
    return directory(project_id) / 'metadata' / 'commentary'


def _commentary_words(project_id):
    """Word timings of the source transcript (for the \"this / here\" focus moments), or none."""
    from backend.utils.word_timing import load_word_timing
    segments = load_word_timing(directory(project_id) / 'metadata' / 'input.srt') or []
    return [word for segment in segments for word in segment.get('words') or []]


def _encode_with_fallback(head, tail, w, h, quality, timeout):
    """One whole-file re-encode on the hardware encoder; libx264 when that fails (plan 5)."""
    from backend.services import video_encoder

    def build(name):
        return [*head, *video_encoder.quality_args(w, h, quality, name), *tail]

    def run(full):
        return project_cancellation.run(full, capture_output=True, timeout=timeout)

    proc = video_encoder.run_with_fallback(build, run)
    if proc.returncode:
        raise subprocess.CalledProcessError(proc.returncode, proc.args, stderr=proc.stderr)
    return proc


def _encode_draft(
    project_id, video, draft, job_id, progress, info, w, h, warnings, keep_audio,
    entries, hook, font, *, brand_outro, html_template, html_fallback, features, safe_area,
    requested_template,
):
    """ffmpeg / HTML overlay wall clock. Paused from the clip-job model budget (P1 #8)."""
    packaged = draft.packaging is not None
    overlay_path = None
    overlay_grade = ''
    overlay_job = None
    if html_template in HTML_TEMPLATE_IDS:
        from backend.services.studio import packaging_html
        from backend.services.studio.templates.registry import TemplateRegistryError, get
        try:
            overlay_grade = get(html_template).base.grade or ''
            overlay_job = packaging_html.prepare_overlay(
                project_id, html_template, draft.packaging,
                sum(audio.scene_duration(scene) for scene in draft.scenes),
                features=features, safe_area=safe_area, scenes=draft.scenes,
            )
        except (project_cancellation.ProjectDeleted, project_cancellation.JobStopped):
            raise
        except (TemplateRegistryError, OSError) as error:
            packaging_html.report_overlay_failure(error)
            overlay_job = packaging_html.OverlayJob(None, 'classic', True, 'capture', 'capture', 'downgraded', requested_template=html_template)
        overlay_path = overlay_job.path if overlay_job else None
    elif html_fallback == 'rank':
        from backend.services.studio.packaging_html import OverlayJob
        requested = requested_template if requested_template in HTML_TEMPLATE_IDS else 'classic'
        overlay_job = OverlayJob(None, 'classic', False, 'rank', 'none', 'skipped', requested_template=requested)
    out_dir = directory(project_id) / 'output' / 'studio'
    if not directory(project_id).is_dir():
        raise project_cancellation.ProjectDeleted(project_id)
    out_dir.mkdir(parents=True, exist_ok=True)
    output = out_dir / f'{job_id}.mp4'
    partial = out_dir / f'{job_id}.part.mp4'
    ready = out_dir / f'{job_id}.ready.part.mp4'
    stock_report = None
    loudness_report = None
    cleanup_report = None
    try:
        with tempfile.TemporaryDirectory(prefix='ac-studio-render-', dir=out_dir) as temp:
            from backend.services.studio import processing
            folder = Path(temp)
            options = draft.generation_options
            configured = bool(options and options.processing_configured)
            stock_file = None
            stock_index = next((n for n, scene in enumerate(draft.scenes) if audio.scene_duration(scene) >= 1.5), None)
            if configured and options.stock_footage:
                if stock_index is None:
                    stock_report = {'status': 'skipped', 'reason': 'No scene long enough for stock footage'}
                else:
                    target = folder / 'stock.mp4'
                    from backend.pipeline.quality import to_seconds
                    selected_scene = draft.scenes[stock_index]
                    transcript = entries or _load_srt_entries(project_id)
                    relevant = [row for row in transcript if to_seconds(row['start_time']) < selected_scene.end
                                and to_seconds(row['end_time']) > selected_scene.start]
                    query = processing.stock_query(processing.story_text(relevant, draft.hook or draft.title),
                                                   draft.broll_query)
                    stock_report = processing.fetch_stock(query, target, portrait=h > w)
                    if stock_report['status'] == 'applied':
                        if _probe(target).get('width'):
                            stock_file = target
                        else:
                            stock_report.update(status='skipped', reason='Stock video was unreadable')
                if stock_report['status'] == 'skipped':
                    warnings.append('Stock footage skipped: ' + stock_report['reason'])
            offsets = _output_offsets(draft)
            clip_total = (offsets[-1] + audio.scene_duration(draft.scenes[-1])) if draft.scenes else 0.0
            overlay_retried = False
            # Clip type 6: talking-head intro, floating pulsing camera, focus zoom + arrow, flash.
            commentary_plan = None
            if draft.clip_layout == 'commentary_cam' and draft.facecam_region:
                from backend.services.studio import commentary_layout
                try:
                    commentary_plan = commentary_layout.cached_plan(
                        commentary_cache(project_id), video, draft, offsets, [audio.scene_duration(scene) for scene in draft.scenes],
                        _commentary_words(project_id), run=project_cancellation.run)
                except (project_cancellation.ProjectDeleted, project_cancellation.JobStopped):
                    raise
                except Exception as error:  # noqa: BLE001 - the plain floating camera still renders
                    logger.warning('Commentary effects unavailable: %s', type(error).__name__)
                    commentary_plan = commentary_layout.EffectPlan(total=sum(audio.scene_duration(s) for s in draft.scenes), intro_end=0.)
            from backend.services.studio.packaging_html import HtmlRetry
            while True:
                parts = []
                try:
                    for i, scene in enumerate(draft.scenes):
                        duration = audio.scene_duration(scene)
                        srt = folder / f'{i}.srt'
                        body = slice_srt(entries, scene.start, scene.end, subtitle_line_limit(w, h, draft.subtitle_style))
                        options = draft.generation_options
                        custom_captions = _uses_custom_captions(options)
                        if body and custom_captions:
                            from backend.services.studio import packaging_render
                            srt = srt.with_suffix('.ass')
                            srt.write_text(packaging_render._header() + packaging_render.positioned_caption_events(
                                # Plan 6: the caption canvas is 1080x1920; libass shrinks it to 1080/1920 of a
                                # 16:9 frame's height, so wide files get 1.5x to read like the vertical ones.
                                scene, entries, options, scale=draft.caption_scale * (1.5 if w > h else 1), rotation=draft.caption_rotation), encoding='utf-8')
                        elif body:
                            srt.write_text(body, encoding='utf-8')
                        title = folder / 'title.txt'
                        stream_split = draft.clip_layout == 'stream_facecam'
                        stream_share = options.stream_camera_share if options else .5
                        hook_remaining = max(0., draft.title_duration - offsets[i]) if configured else draft.title_duration
                        paint_plain_hook = bool(hook and draft.title_style == 'plain' and hook_remaining and (configured or i == 0))
                        if hook and (i == 0 or paint_plain_hook):
                            import textwrap
                            title.write_text('\n'.join(textwrap.wrap(hook, width=32 if stream_split or w > h else 14)), encoding='utf-8')
                        spec = {'layout': draft.layout, 'w': w, 'h': h}
                        if stream_split:
                            spec['title_top'] = min(.72, stream_share + .02)
                        req = ExportRequest(project_id, draft.id, layout=draft.layout)
                        from backend.services.studio.clip_layout import picture_filter
                        picture_override = picture_filter(draft, w, h, (info.get('width'), info.get('height')))
                        if commentary_plan is not None:
                            picture_override = commentary_layout.scene_graph(
                                draft, commentary_plan, i, offsets[i], duration, w, h, (info.get('width'), info.get('height')), folder)
                        scene_overlay = overlay_path
                        insert_stock = stock_file is not None and i == stock_index
                        if insert_stock:
                            from backend.services.studio.packaging_render import picture_only
                            picture_override = (picture_override or picture_only(draft, scene, w, h)[0]).removesuffix('[base]')
                            stop = min(duration, 3.45)
                            picture_override += (
                                f"[primary];[stockin]scale={w}:{h}:force_original_aspect_ratio=increase,"
                                f"crop={w}:{h},setsar=1,setpts=PTS-STARTPTS+0.45/TB[broll];"
                                f"[primary][broll]overlay=eof_action=pass:repeatlast=0:enable='between(t,0.45,{stop:.3f})'[base]"
                            )
                        if canvas.needs_decoration(draft, scene):
                            from backend.services.studio.packaging_render import picture_only
                            picture_override = canvas.decorate_picture(
                                picture_override or picture_only(draft, scene, w, h)[0], draft, scene,
                            )
                        color_filter = draft.color_filter
                        if scene.graphic is not None and not packaged and not scene_overlay:
                            from backend.services.publish_export import picture_color_filter
                            from backend.services.studio.packaging_render import picture_only
                            picture_override = picture_override or picture_only(draft, scene, w, h)[0]
                            grade = picture_color_filter(color_filter)
                            if grade:
                                picture_override = picture_override.removesuffix('[base]') + f'[beforegrade];[beforegrade]{grade}[base]'
                            picture_override = canvas.graphic_filter(picture_override, scene.graphic)
                            color_filter = 'original'
                        if scene_overlay:
                            from backend.services.studio import packaging_html, packaging_render
                            if picture_override:
                                picture, label = picture_override, 'base'
                            elif html_template == 'street' and draft.layout == 'crop':
                                picture, label = packaging_render.street_picture(
                                    draft, scene, int(info.get('width') or 0), int(info.get('height') or 0), index=i,
                                )
                            else:
                                picture, label = packaging_render.picture_only(draft, scene, w, h)
                            # Street and editorial paint captions in the template safe zone.
                            # The cover owns the title; this overlay does not burn a headline.
                            from backend.services.publish_export import picture_color_filter
                            look = picture_color_filter(color_filter)
                            if look:  # Plan 3: grade template clips under their overlay
                                picture, label = picture + f';[{label}]{look}[lookgraded]', 'lookgraded'
                            tail, label = packaging_html.composite_tail(
                                label, 1, w, h, '' if look else overlay_grade,
                                template=html_template or '', offset=offsets[i], total=clip_total,
                            )
                            built = (picture + ';' + tail, label)
                        elif packaged and not custom_captions:
                            from backend.services.studio import packaging_render
                            ass_path = folder / f'{i}.ass'
                            ass_path.write_text(packaging_render.scene_ass(draft.packaging, draft.scenes, i), encoding='utf-8')
                            from backend.services.publish_export import picture_color_filter
                            built = packaging_render.scene_video_graph(draft, scene, i, ass_path, w, h, picture=picture_override,
                                                                       color_grade=picture_color_filter(color_filter))
                        else:
                            built = _build_filter(req, spec, srt if body else None, title if paint_plain_hook else None, font, draft.subtitle_style,
                                                  color_filter=color_filter, title_duration=hook_remaining, picture=picture_override,
                                                  caption_scale=draft.caption_scale, caption_rotation=draft.caption_rotation)
                        clip_path = folder / f'{i}.mkv'
                        artwork = None
                        backdrop = None
                        if scene_overlay:
                            pass
                        elif hook and i == 0 and draft.title_style in title_art.STYLES:
                            artwork = folder / 'title-art.png'
                            artwork.write_bytes(title_art.png_bytes(hook, draft.title_style, w, h, **title_art.options_for(draft)))
                            if draft.title_style == 'frosted':
                                from backend.services.studio.title_materials import backdrop_png
                                backdrop = folder / 'backdrop.png'
                                backdrop.write_bytes(backdrop_png(hook, draft.title_style, w, h, **title_art.options_for(draft)))
                        cmd = [get_ffmpeg_path(), '-v', 'error', *render_limits.input_args(), '-ss', str(scene.start)]
                        timed_scene = scene.freeze_frames or scene.speed != 1 or scene.gap_before_frames or scene.gap_after_frames
                        if timed_scene:
                            cmd += ['-t', str(scene.end - scene.start)]
                        cmd += ['-i', str(video)]
                        if scene_overlay:
                            # Overlay is the second input. Scene time is the output offset into that movie.
                            cmd += ['-ss', f'{max(0.0, offsets[i]):.3f}', '-i', str(scene_overlay)]
                        elif artwork:
                            cmd += ['-loop', '1', '-i', str(artwork)]
                        if backdrop:
                            cmd += ['-loop', '1', '-framerate', '30', '-i', str(backdrop)]
                        if insert_stock:
                            stock_input = 1 + int(scene_overlay is not None) + int(artwork is not None) + int(backdrop is not None)
                            cmd += ['-i', str(stock_file)]
                        silence_input = 1 + int(insert_stock) + int(scene_overlay is not None) + int(artwork is not None) + int(backdrop is not None)
                        if keep_audio:
                            cmd += ['-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000']
                        cmd += ['-t', str(duration)]
                        if built is None and hook and i == 0 and draft.title_style != 'plain':
                            # An opening overlay still needs a video graph when no layout or
                            # subtitle filter has consumed the source stream.
                            built = ('[0:v]null[base]', 'base')
                        if configured and options.social_banner:
                            from backend.services.publish_export import _escape_filter_path
                            from backend.services.studio.packaging_render import FONT_DIR
                            banner = folder / 'social.ass'
                            banner.write_text(processing.banner_ass(options.social_handle, duration), encoding='utf-8')
                            base_graph, label = built or ('[0:v]null[base]', 'base')
                            built = (base_graph + f";[{label}]ass='{_escape_filter_path(banner)}':"
                                     f"fontsdir='{_escape_filter_path(FONT_DIR)}'[social]", 'social')
                        graph = None
                        if built:
                            graph, last = built
                            if insert_stock:
                                graph = graph.replace('[stockin]', f'[{stock_input}:v]')
                            graph = graph.replace(':reload=0', ':expansion=none:reload=0').replace(':fontsize=42:', f':fontsize={max(18, round(min(w, h) * .06))}:').replace(f'[fg]scale={w}:-2[fg2]', f'[fg]scale={w}:{h}:force_original_aspect_ratio=decrease[fg2]')
                            if draft.layout == 'crop':
                                from backend.services.studio.framing import layout_filter
                                graph = graph.replace(f'[0:v]scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h}[base]', layout_filter(scene, draft.crop_x, w, h))
                            if artwork:
                                x, y = title_art.overlay_motion(draft.title_style, draft.title_motion, h)
                                from backend.services.studio.keyframes import ffmpeg_scalar_expression
                                animated_title_x = ffmpeg_scalar_expression(draft.title_x_keyframes, draft.title_x)
                                animated_title_y = ffmpeg_scalar_expression(draft.title_y_keyframes, draft.title_y)
                                animated_title_rotation = ffmpeg_scalar_expression(draft.title_rotation_keyframes, draft.title_rotation)
                                animated_title_opacity = ffmpeg_scalar_expression(draft.title_opacity_keyframes, draft.title_opacity) or f'{draft.title_opacity:.8f}'
                                title_filters = 'format=rgba'
                                if animated_title_rotation:
                                    title_filters += f",rotate=angle='({animated_title_rotation}-{draft.title_rotation:.8f})*PI/180':ow=iw:oh=ih:c=none"
                                if draft.title_opacity < 1 or draft.title_opacity_keyframes:
                                    import re
                                    opacity_time_expression = re.sub(r'\bt\b', 'T', animated_title_opacity)
                                    title_filters += f",geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*({opacity_time_expression})'"
                                graph += f';[1:v]{title_filters}[titleart]'
                                x = f"({x})+W/2-w/2+W*(({animated_title_x or f'{draft.title_x:.8f}'})-.5)"
                                y = f"({y})+H/2-h/2+H*(({animated_title_y or f'{draft.title_y:.8f}'})-{draft.title_y:.8f})"
                                if backdrop:
                                    from backend.services.studio.title_materials import blur_sigma
                                    graph += f';[2:v]{title_filters}[backdropart]'
                                    graph += _position_title_plane('backdropart', 'positionedglass', x, y)
                                    graph += (
                                        f";[{last}]fps=30,settb=AVTB,setpts=PTS-STARTPTS,format=gbrp,split[sharp][glasssource]"
                                        f";[glasssource]gblur=sigma={blur_sigma(w)}[blurred]"
                                        f";[positionedglass]alphaextract,format=gbrp[glassmask]"
                                        f";[sharp][blurred][glassmask]maskedmerge=enable='lt(t,{draft.title_duration:g})'[glassbase]"
                                    )
                                    last = 'glassbase'
                                blend_mode = draft.title_blend_mode
                                if blend_mode == 'normal':
                                    graph += f";[{last}][titleart]overlay=x='{x}':y='{y}':enable='lt(t,{draft.title_duration:g})':shortest=1[styled]"
                                else:
                                    graph += _position_title_plane('titleart', 'positionedtitle', x, y)
                                    graph += (
                                        f";[{last}]fps=30,settb=AVTB,setpts=PTS-STARTPTS,format=gbrp,split[blendbase][blendmaskbase]"
                                        f";[positionedtitle]split[blendartsrc][maskartsrc]"
                                        f";[blendartsrc]fps=30,settb=AVTB,setpts=PTS-STARTPTS,format=gbrp[blendart]"
                                        f";[maskartsrc]fps=30,settb=AVTB,setpts=PTS-STARTPTS,alphaextract,format=gray[maskart]"
                                        f";[blendbase][blendart]blend=all_mode={blend_mode}:shortest=1[mixedtitle]"
                                        f";[blendmaskbase][mixedtitle][maskart]maskedmerge=enable='lt(t,{draft.title_duration:g})'[styled]"
                                    )
                                last = 'styled'
                            elif hook and i == 0 and not scene_overlay and draft.title_style != 'plain':
                                titles, last = template_filters(hook, draft.title_style, w, h, folder, font, last, scene.end-scene.start, draft.title_duration)
                                graph += ';' + ';'.join(titles)
                            cmd += ['-map', f'[{last}]']
                        else:
                            cmd += ['-map', '0:v:0']
                        if keep_audio:
                            from backend.services.studio.keyframes import ffmpeg_scalar_expression
                            gain_expression = ffmpeg_scalar_expression(scene.audio_gain_keyframes, scene.audio_gain)
                            if scene.audio_muted:
                                gain_expression = '0'
                            elif gain_expression is None and scene.audio_gain != 1:
                                gain_expression = f'{scene.audio_gain:.8f}'
                            graph = ';'.join(filter(None, [graph, audio.cut_filters(
                                silence_input, duration, scene.speed, scene.gap_before_frames, gain_expression,
                            )]))
                            cmd += ['-map', '[audioout]', '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', '2']
                        else:
                            cmd += ['-an']
                        if draft.caption_mask:
                            graph, masked_map = _mask_captions(graph, draft.caption_mask)
                            if masked_map:
                                cmd[cmd.index('0:v:0') - 1:cmd.index('0:v:0') + 1] = ['-map', masked_map]
                        if timed_scene:
                            video_map = cmd.index('-map') + 1
                            source_label = cmd[video_map]
                            if not source_label.startswith('['):
                                source_label = f'[{source_label}]'
                            moving_frames = round(duration * 30) - scene.freeze_frames - scene.gap_before_frames - scene.gap_after_frames
                            retime = f'{source_label}setpts=(PTS-STARTPTS)/{scene.speed},fps=30,'
                            retime += (f'tpad=stop_mode=clone:stop={moving_frames + scene.freeze_frames},'
                                       f'trim=end_frame={moving_frames},'
                                       f'tpad=stop_mode=clone:stop={scene.freeze_frames},'
                                       f'tpad=start={scene.gap_before_frames}:stop={scene.gap_after_frames}:'
                                       f'color=0x{draft.canvas_background[1:]}[retimed]')
                            graph = ';'.join(filter(None, (graph, retime)))
                            cmd[video_map] = '[retimed]'
                        if graph:
                            cmd += ['-filter_complex', graph]
                        from backend.services import video_encoder

                        pack_name = draft.packaging.template if draft.packaging is not None else None

                        def build(name, base=cmd, clip_path=clip_path, pack_name=pack_name, visual=html_template):
                            # Street vertical and classic interview stay 1080×1920 at ~2 Mbps.
                            # Editorial, news, cinema and podcast keep the shared encoder rate.
                            return [*base, *video_encoder.packaging_h264_args(
                                w, h, visual=visual, packaging=pack_name, name=name,
                            ), '-r', '30', *render_limits.output_args(), '-y', str(clip_path)]

                        def run(full, length=scene.end - scene.start, index=i, total=len(draft.scenes)):
                            full, priority = render_limits.low_priority(full)
                            # Report real encode time while one long scene renders, so the Clips page can
                            # tell a long render from a stuck one (ffmpeg -progress, read by a thread).
                            from backend.services.studio.encode_progress import watched
                            with watched(full, folder / f'{index}.progress', length,
                                         lambda fraction: progress(round(10 + (index + fraction) / total * 80))) as command:
                                return project_cancellation.run(command, capture_output=True, text=True, timeout=max(180, length * 20), **priority)

                        if draft.export_quality == 'high':
                            # Plan 5: High quality on the hardware encoder too (libx264 crf 16 on fallback).
                            def build_high(name, base=cmd, clip_path=clip_path):
                                return [*base, *video_encoder.quality_args(w, h, 'high', name), '-r', '30',
                                        *render_limits.output_args(), '-y', str(clip_path)]
                            proc = video_encoder.run_with_fallback(build_high, run)
                        else:
                            proc = video_encoder.run_with_fallback(build, run)
                        if proc.returncode and insert_stock:
                            stock_file = None
                            stock_report.update(status='skipped', reason='Stock video could not be composited')
                            warnings.append('Stock footage skipped: ' + stock_report['reason'])
                            raise StockRetry()
                        if proc.returncode and scene_overlay:
                            # One classic retry for the whole clip. An encoder miss must not fail the export.
                            from backend.services.studio.packaging_html import OverlayJob
                            overlay_path = None
                            overlay_job = OverlayJob(None, 'classic', True, 'encode', 'encode', 'downgraded', requested_template=html_template or 'classic')
                            raise HtmlRetry()
                        if proc.returncode:
                            raise RuntimeError('渲染镜头失败：' + proc.stderr[-2400:])
                        parts.append(clip_path)
                        progress(round(10 + (i+1) / len(draft.scenes) * 80))
                    break
                except (project_cancellation.ProjectDeleted, project_cancellation.JobStopped):
                    raise
                except StockRetry:
                    continue
                except HtmlRetry:
                    if overlay_retried:
                        raise RuntimeError('渲染镜头失败') from None
                    overlay_retried = True
                except Exception as error:
                    # A hang, filter error or encode error on the HTML path becomes classic.
                    # The classic retry, and a deleted project, still fail the export.
                    if overlay_path is None or overlay_retried:
                        raise
                    from backend.services.studio.packaging_html import OverlayJob
                    packaging_html.report_overlay_failure(error)
                    overlay_path = None
                    overlay_job = OverlayJob(None, 'classic', True, 'capture', 'capture', 'downgraded', requested_template=html_template or 'classic')
                    overlay_retried = True
            concat = folder / 'parts.txt'
            durations = [audio.scene_duration(scene) for scene in draft.scenes]
            # One listing for classic and HTML overlay. Surrounding quotes break paths that contain '.
            from backend.services.studio.packaging_html import concat_quote
            concat.write_text(''.join(f"file {concat_quote(part)}\nduration {duration:.9f}\n" for part, duration in zip(parts, durations)), encoding='utf-8')
            # Encode AAC only once. Per-cut AAC packets add encoder delay and can
            # leave mismatched stream layouts when a selected interval is silent.
            cmd = [get_ffmpeg_path(), '-v', 'error', '-f', 'concat', '-safe', '0', '-i', str(concat), '-map', '0:v:0']
            if draft.output_fps == 30:
                cmd += ['-c:v', 'copy']
            else:
                # Convert the continuous timeline once so that cuts between scenes
                # cannot introduce fractional-frame gaps at rates such as 24 fps.
                cmd += ['-vf', f'fps={draft.output_fps}', '-c:v', 'libx264', '-preset', 'veryfast',
                        '-crf', '18', '-pix_fmt', 'yuv420p', *render_limits.output_args()]
            if keep_audio:
                # Preview and QA both expect -14 LUFS / -1 dBTP. Classic mixes measured
                # around -22 LUFS when this pass was HTML-only. A failed measurement
                # keeps the plain resample.
                # Plan 5: optional noise removal / lower game music runs on the joined mix first.
                from backend.services.studio import audio_cleanup
                cleanup = audio_cleanup.resolve(draft)
                audio_args, audio_map = ['-f', 'concat', '-safe', '0', '-i', str(concat)], '0:a:0'
                if cleanup.active:
                    joined = folder / 'joined-audio.wav'
                    project_cancellation.run([get_ffmpeg_path(), '-v', 'error', *audio_args, '-map', '0:a:0', '-vn',
                                              '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', '2', '-y', str(joined)],
                                             check=True, capture_output=True, timeout=max(120, sum(durations) * 2))
                    cleaned = audio_cleanup.apply_models(cleanup, joined, folder, project_cancellation.run, max(300, sum(durations) * 10))
                    audio_args, audio_map = ['-i', str(cleaned)], '1:a:0'
                    first_map = cmd.index('-map')
                    cmd[first_map:first_map] = ['-i', str(cleaned)]
                    warnings.extend(warning for warning in cleanup.warnings if warning not in warnings)
                    cleanup_report = cleanup.report()
                measured = audio.measure_loudnorm(audio_args, project_cancellation.run, max(120, sum(durations)), cleanup.filter_chain)
                audio_filter = audio.loudnorm_filter(measured, cleanup.filter_chain)
                cmd += ['-map', audio_map, '-af', audio_filter, '-c:a', 'aac', '-b:a', '160k']
            else:
                cmd += ['-an']
            cmd += ['-t', str(sum(durations)), '-movflags', '+faststart', '-y', str(partial)]
            project_cancellation.run(cmd, check=True, capture_output=True, timeout=max(180, sum(durations)*2))
            if draft.media_layers:
                from backend.services.studio import media_layers
                composed = folder / 'composed.mp4'
                if media_layers.apply(project_id, draft, partial, composed, w, h, sum(durations), keep_audio):
                    os.replace(composed, partial)
            from backend.services.studio.cut_transitions import fade_at_cuts, wipe_graph
            filters = fade_at_cuts(draft.scenes, durations)
            if draft.text_layers:
                from backend.services.studio.text_layers import overlay_filter
                text_filter = overlay_filter(draft.text_layers, folder / 'studio-text.ass', w, h, sum(durations))
                if text_filter:
                    filters.append(text_filter)
            wipe = wipe_graph(draft.scenes, durations, draft.output_fps, filters)
            if filters or wipe:
                decorated = folder / 'studio-decorated.mp4'
                graph_args = (['-filter_complex_threads', '1', '-filter_complex', wipe, '-map', '[decorated]', '-map', '0:a?']
                              if wipe else ['-vf', ','.join(filters)])
                _encode_with_fallback(
                    [get_ffmpeg_path(), '-v', 'error', '-i', str(partial), *graph_args],
                    ['-threads', '2', '-c:a', 'copy', '-movflags', '+faststart', '-y', str(decorated)],
                    w, h, 'high' if draft.export_quality == 'high' else 'standard', max(180, sum(durations) * 4))
                os.replace(decorated, partial)
            from backend.services.output_branding import append_outro
            body_seconds = None
            if brand_outro:
                # the outro must not mask a short main body; validate the body alone
                # (<= tolerance) before it is concatenated with the end card.
                body_probe = _probe(partial)
                body_fps = body_probe.get('fps') or 30
                body_seconds = _decoded_video_seconds(partial, body_fps, sum(durations))
                if body_seconds < sum(durations) - _tolerance(body_fps):
                    raise UserFacingError('渲染输出无效，请重新导出')
            outro_report = {}
            outro_applied = append_outro(partial, ready, width=w, height=h, enabled=brand_outro, report=outro_report)
            if draft.export_quality != 'standard':
                encoded = folder / 'delivery.mp4'
                _encode_with_fallback(
                    [get_ffmpeg_path(), '-v', 'error', '-i', str(ready), '-map', '0:v:0', '-map', '0:a:0?'],
                    [*render_limits.output_args(), '-c:a', 'copy', '-movflags', '+faststart', '-y', str(encoded)],
                    w, h, draft.export_quality, max(180, sum(durations) * 20))
                os.replace(encoded, ready)
            # Plan 5: music layers, outro and AAC run after the two-pass loudnorm; the file
            # itself must still measure -14 LUFS and <= -1 dBTP (a silent file measures nothing).
            loudness_report = audio.finalize_loudness(ready, project_cancellation.run, max(120, sum(durations) * 2))
            if brand_outro and not outro_applied:
                warnings.append('品牌片尾未能添加，已保留成片')
        if overlay_job is not None and overlay_job.downgraded and getattr(overlay_job, 'requested_template', None) in HTML_TEMPLATE_IDS:
            from backend.services.packaging_runtime import downgrade_warning
            hint = downgrade_warning(overlay_job.downgrade_reason)
            if hint and hint not in warnings:
                warnings.append(hint)
        validated = _probe(ready)
        duration = validated.get('duration') or 0
        if (not ready.is_file() or ready.stat().st_size == 0 or
                not math.isfinite(duration) or duration <= 0 or
                not validated.get('width') or not validated.get('height')):
            raise UserFacingError('渲染输出无效，请重新导出')
        # probe metadata survives a truncated mp4 (faststart moov up front); only a
        # full decode proves every frame is readable before the file replaces the saved video.
        # a clean cut at a packet boundary decodes without errors but short, so the
        # decoded extent must also match the container and the drafted content.
        # a decode timeout stays a typed TimeoutExpired (error_code=timeout).
        fps = validated.get('fps') or 30
        tolerance = _tolerance(fps)
        decoded_seconds = _decoded_video_seconds(ready, fps, duration)
        if (decoded_seconds < duration - tolerance
                or decoded_seconds < sum(durations) - tolerance
                or (outro_applied and body_seconds is not None and decoded_seconds <= body_seconds)):
            raise UserFacingError('渲染输出无效，请重新导出')
        # with the outro, the total must match body + the outro actually used
        # (|decoded - (body + outro)| <= 0.5 s); container metadata alone can look normal.
        # an applied outro always carries a positive duration; never skip the check.
        outro_seconds = outro_report.get('outro_seconds') if outro_applied else None
        if outro_applied and (not isinstance(outro_seconds, (int, float)) or not math.isfinite(outro_seconds) or outro_seconds <= 0):
            raise UserFacingError('渲染输出无效，请重新导出')
        if (outro_applied and body_seconds is not None
                and abs(decoded_seconds - (body_seconds + outro_seconds)) > 0.5):
            raise UserFacingError('渲染输出无效，请重新导出')
        project_cancellation.publish_export(ready, output)
        result = {'title': draft.title, 'duration': duration, 'width': w, 'height': h, 'warnings': warnings, 'outro_applied': outro_applied}
        if stock_report is not None:
            result['stock_footage'] = stock_report
        if loudness_report is not None:
            result['loudness'] = loudness_report
        if cleanup_report is not None:
            result['audio_cleanup'] = cleanup_report
        if overlay_job is not None:
            from backend.services import video_encoder
            result['template_render'] = _template_report(overlay_job, video_encoder.encoder())
            result['template'] = overlay_job.template
            result['requested_template'] = overlay_job.requested_template
        else:
            requested = requested_template if requested_template in STYLE_IDS else 'classic'
            result['template'] = 'classic'
            result['requested_template'] = requested
        return result
    finally:
        partial.unlink(missing_ok=True)
        ready.unlink(missing_ok=True)


def commentary_preview(project_id, draft):
    """1.7.0: the commentary effect plan the export will use, for the editor's live preview.

    Same cache and the same numbers as ``_encode_draft`` (cached_plan + geometry), so the preview
    draws exactly what the file will show. None when the draft is not a commentary clip."""
    from backend.services.studio import commentary_layout, jobs
    if draft.clip_layout != commentary_layout.LAYOUT or not draft.facecam_region or not draft.scenes:
        return None
    video = jobs.source(project_id)
    info = _probe(video)
    w, h = canvas.dimensions(draft, info)
    offsets = _output_offsets(draft)
    durations = [audio.scene_duration(scene) for scene in draft.scenes]
    plan = commentary_layout.cached_plan(commentary_cache(project_id), video, draft, offsets, durations,
                                         _commentary_words(project_id))
    return commentary_layout.to_dict(plan, draft, w, h, (info.get('width'), info.get('height')), offsets)
