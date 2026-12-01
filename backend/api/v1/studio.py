"""Unified creative workspace. Legacy projects are adapted, never overwritten."""
import asyncio

import httpx
import threading
import json
import uuid
from pathlib import Path
from typing import Optional, Literal
from urllib.parse import quote, urlparse
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, Query
from fastapi.responses import FileResponse, Response
from starlette.background import BackgroundTask
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool
from sqlalchemy.orm import Session
from backend.api.v1.gate_errors import gate_refusal
from backend.core.database import get_db
from backend.core.sentry_setup import capture_studio_exception
from backend.models.project import Project
from backend.models.clip import Clip
from backend.schemas.project import ProjectCreate, ProjectType
from backend.services.project_service import ProjectService
from backend.services.platform_strategy import list_platform_strategies
from backend.services.studio import store, jobs, intelligence, media_library, media_providers
from backend.services.studio.edit_plans import OneClickEdit
from backend.services.studio.models import Draft, CreateDraft, DuplicateDraft, ExportDraftRequest, RewriteRequest, Preferences, Language, Scene, ImportOptions, ConfirmPlan, AppendPlatformsRequest, PostCopy, GenerationOptions

router = APIRouter()
from backend.services.studio.source_preview import supported_url, inspect_upload


@router.get('/caption-fonts')
def caption_fonts():
    from backend.services.studio.caption_preview import font_choices
    return font_choices()


@router.post('/caption-preview')
def caption_preview(options: GenerationOptions):
    from backend.services.studio.caption_preview import render_preview
    return Response(call(render_preview, options), media_type='video/mp4',
                    headers={'Cache-Control': 'private, no-store'})


@router.post('/inspect-file')
def inspect_file(video: UploadFile = File(...)):
    try:
        return inspect_upload(video.file, video.filename)
    except ValueError as error:
        raise HTTPException(422, str(error)) from None


class LayoutDetectBody(BaseModel):
    model_config = ConfigDict(extra='forbid')
    token: str = Field(min_length=32, max_length=32)
    duration: float = Field(gt=0, allow_inf_nan=False)
    key: Optional[str] = Field(default=None, max_length=220)


@router.post('/layout-detect')
def layout_detect(body: LayoutDetectBody):
    """Plan 2: a real frame of the uploaded video, the detected camera box and the remembered layout."""
    from backend.services.studio import facecam_detect
    return call(facecam_detect.wizard_layout, body.token, body.duration, body.key)


class LayoutMemoryBody(BaseModel):
    model_config = ConfigDict(extra='forbid')
    key: str = Field(min_length=1, max_length=220)
    clip_type: Literal['stream', 'gaming', 'commentary'] = 'stream'
    camera: Optional[tuple[float, float, float, float]] = None
    gameplay: Optional[tuple[float, float, float, float]] = None
    share: float = Field(default=.5, ge=.05, le=.95, allow_inf_nan=False)


@router.get('/layout-memory')
def layout_memory(key: str = Query(..., min_length=1, max_length=220)):
    from backend.services.studio import facecam_detect
    return {'key': key, 'layout': facecam_detect.remembered(key)}


@router.put('/layout-memory')
def save_layout_memory(body: LayoutMemoryBody):
    from backend.services.studio import facecam_detect
    return {'key': body.key, 'layout': call(facecam_detect.remember, body.key, body.model_dump(exclude={'key'}))}


def project_or_404(project_id: str, db: Session):
    call(store.directory, project_id)
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(404, '项目不存在')
    return project

from backend.core.failure_attribution import ModelResponseInvalid  

def call(fn, *args, **kwargs):
    try:
        return fn(*args, **kwargs)
    except store.ConflictError as error:
        if getattr(error, 'error_code', None):  # a coded refusal (frontend errorText maps the code)
            raise HTTPException(error.status, {'error_code': error.error_code, 'message': str(error)}) from None
        raise HTTPException(409, str(error)) from None
    except media_providers.Unavailable as error:
        raise HTTPException(503, str(error)) from None
    except FileNotFoundError as error:
        raise HTTPException(404, str(error)) from None
    except ValueError as error:
        from backend.services.studio.readiness import TranscriptionNotReady
        from backend.services.studio.preflight import SourceRejected
        if isinstance(error, (TranscriptionNotReady, SourceRejected)):
            raise gate_refusal(error) from None
        raise HTTPException(422, str(error)) from None

def validate_draft(project_id, draft):
    duration = intelligence._probe(jobs.source(project_id)).get('duration', 0)
    intelligence.validate_scenes(draft.scenes, duration)
    media_library.validate_layers(project_id, draft.media_layers)


class AssetNotes(BaseModel):
    model_config = ConfigDict(extra='forbid')
    notes: str | None = Field(default=None, max_length=1000)
    favorite: bool | None = None
    license_label: str | None = Field(default=None, max_length=240)


@router.get('/{project_id}/media')
def studio_media(project_id: str, db: Session = Depends(get_db)):
    project_or_404(project_id, db)
    return call(media_library.list_assets, project_id)


@router.post('/{project_id}/media')
def upload_studio_media(project_id: str, media: UploadFile = File(...),
                        relative_path: str = Form(default='', max_length=600), db: Session = Depends(get_db)):
    project_or_404(project_id, db)
    path = relative_path.replace('\\', '/')
    if path and (':' in path or any(part in ('', '.', '..') for part in path.split('/'))):
        raise HTTPException(422, 'Invalid folder-relative path.')
    return call(media_library.ingest, project_id, media.file, media.filename,
                provenance={'relative_path': path} if path else None)


def provider_call(fn, *args):
    try:
        return call(fn, *args)
    except httpx.HTTPStatusError as error:
        status = error.response.status_code
        if status == 429:
            raise HTTPException(429, 'Provider rate limit reached. Try again later.') from None
        if status in (401, 403):
            raise HTTPException(503, 'The provider denied access. Check its configuration.') from None
        if status == 404:
            raise HTTPException(404, 'The provider file is no longer available.') from None
        raise HTTPException(502, 'The media provider could not complete the request.') from None
    except (httpx.HTTPError, TypeError, AttributeError):
        raise HTTPException(502, 'The media provider could not complete the request.') from None


@router.get('/{project_id}/media/providers/{provider}')
def search_media_provider(project_id: str, provider: Literal['pexels', 'commons'],
                          q: str = Query(min_length=1, max_length=160), db: Session = Depends(get_db)):
    project_or_404(project_id, db)
    return provider_call(media_providers.search, provider, q)


@router.post('/{project_id}/media/providers/{provider}/{remote_id}')
def import_media_provider(project_id: str, provider: Literal['pexels', 'commons'], remote_id: int,
                          db: Session = Depends(get_db)):
    project_or_404(project_id, db)
    if remote_id <= 0:
        raise HTTPException(422, 'Invalid provider ID.')
    return provider_call(media_providers.import_asset, project_id, provider, remote_id)


@router.patch('/{project_id}/media/{asset_id}')
def update_studio_media(project_id: str, asset_id: str, body: AssetNotes, db: Session = Depends(get_db)):
    project_or_404(project_id, db)
    return call(media_library.update, project_id, asset_id, body.model_dump(exclude_none=True))


@router.post('/{project_id}/media/{asset_id}/relink')
def relink_studio_media(project_id: str, asset_id: str, media: UploadFile = File(...), db: Session = Depends(get_db)):
    project_or_404(project_id, db)
    return call(media_library.ingest, project_id, media.file, media.filename, relink=asset_id)


@router.get('/{project_id}/media/{asset_id}/file')
def read_studio_media(project_id: str, asset_id: str, db: Session = Depends(get_db)):
    project_or_404(project_id, db)
    item, path = call(media_library.resolve, project_id, asset_id)
    return FileResponse(path, media_type=media_library.FORMATS[item['extension']][1])

async def _stage_for_gate(video, first_chunk, ext, *, srt_available: bool, route: str = 'studio', goal: str | None = 'auto'):
    """Stage the upload outside any project and run the one preflight on it, in the threadpool.
    Any refusal or failure removes the staged file, so a refused import leaves no project, state or file."""
    from backend.services.studio import preflight
    from backend.api.v1 import transcription_gate
    staged = await stage_upload(video, first_chunk, ext)
    try:
        subtitle = staged.with_suffix('.srt') if srt_available else None
        if subtitle is not None:
            subtitle.write_bytes(b'')  # the SRT is written into the project later; only its presence counts here
        try:
            await transcription_gate.run(preflight.ResolvedInputs(staged, subtitle, entry=route, goal=goal))
        finally:
            if subtitle is not None:
                subtitle.unlink(missing_ok=True)
    except BaseException:
        staged.unlink(missing_ok=True)
        raise
    return staged

@router.get('/title-presets/{style}/thumbnail')
def title_preset_thumbnail(style: Literal['comic', 'neon', 'arena', 'editorial', 'pixel', 'frosted'], v: int = Query(1, ge=1, le=6)):
    from backend.services.studio.title_art import thumbnail
    return Response(call(thumbnail, style, v), media_type='image/png', headers={'Cache-Control':'public, max-age=86400'})

@router.get('/readiness')
def import_readiness():
    from backend.services.studio import readiness
    return readiness.report()


class InspectUrlBody(BaseModel):
    model_config = ConfigDict(extra='forbid')
    url: str = Field(min_length=8, max_length=2000)
    browser: Optional[Literal['chrome', 'edge', 'firefox', 'safari']] = None
    analysis_mode: Optional[Literal['auto', 'subtitle', 'visual']] = None


# Same-URL inspect shares one threadpool job so rapid paste does not stack workers.
_INSPECT_INFLIGHT: dict[str, asyncio.Task] = {}
_INSPECT_MAP_LOCK = threading.Lock()
INSPECT_WAIT_SEC = 10


def inspect_flight_key(url: str, browser: Optional[str] = None) -> str:
    """Normalize URL + browser for the in-flight map (strip; host lower-cased)."""
    raw = (url or '').strip()
    parsed = urlparse(raw)
    host = (parsed.hostname or '').lower()
    if host:
        netloc = host
        if parsed.port:
            netloc = f'{host}:{parsed.port}'
        # Keep userinfo out (rejected by the handler anyway).
        path = parsed.path or ''
        query = f'?{parsed.query}' if parsed.query else ''
        fragment = f'#{parsed.fragment}' if parsed.fragment else ''
        raw = f'{parsed.scheme.lower()}://{netloc}{path}{query}{fragment}'
    return f'{raw}|{browser or ""}'


def clear_inspect_inflight() -> None:
    """Test helper: drop in-flight map entries."""
    with _INSPECT_MAP_LOCK:
        _INSPECT_INFLIGHT.clear()


async def await_inspect_url(url: str, browser: Optional[str] = None, *, timeout: float = INSPECT_WAIT_SEC):
    """Run jobs.inspect_url once per in-flight key; waiters share the same Task.

    wait_for uses shield so one client's timeout does not cancel the shared
    worker (followers can still receive the result). The worker itself is
    bounded by inspect socket_timeout.
    """
    key = inspect_flight_key(url, browser)
    with _INSPECT_MAP_LOCK:
        task = _INSPECT_INFLIGHT.get(key)
        if task is None or task.done():
            task = asyncio.create_task(
                run_in_threadpool(jobs.inspect_url, url.strip(), browser),
            )
            _INSPECT_INFLIGHT[key] = task

            def _clear(done: asyncio.Future, k: str = key) -> None:
                with _INSPECT_MAP_LOCK:
                    cur = _INSPECT_INFLIGHT.get(k)
                    if cur is done:
                        _INSPECT_INFLIGHT.pop(k, None)

            task.add_done_callback(_clear)
    return await asyncio.wait_for(asyncio.shield(task), timeout=timeout)


@router.post('/inspect-url')
async def inspect_url(body: InspectUrlBody):
    """F4: info-only probe before download. 10 s timeout; cookie/private failures reuse download recovery."""
    from backend.core.failure_codes import user_visible_error
    from backend.pipeline.failures import PipelineFailure
    if not supported_url(body.url):
        raise HTTPException(422, 'Enter a supported HTTPS video URL.')
    from backend.services.studio import planning
    mode = body.analysis_mode
    if mode is None:
        mode = planning.preferred_analysis_mode() or 'auto'
    try:
        meta = await await_inspect_url(body.url.strip(), body.browser)
    except asyncio.TimeoutError:
        raise HTTPException(504, '读取视频信息超时，请稍后重试') from None
    except PipelineFailure as error:
        raise HTTPException(
            422,
            {'error_code': error.code or 'source_blocked', 'message': error.user_message()},
        ) from None
    except Exception as error:
        coded = getattr(error, 'error_code', None) or getattr(error, 'code', None)
        message = user_visible_error(error)
        if coded:
            raise HTTPException(422, {'error_code': coded, 'message': message}) from None
        raise HTTPException(422, message or '无法读取视频信息') from None
    route = planning.preview_route(
        meta.get('duration'),
        bool(meta.get('has_manual_subtitle')),
        meta.get('has_audio'),
        mode,
    )
    return {**meta, **route}



@router.get('/capabilities')
def capabilities():
    return {'visual_analysis': intelligence.ready(), 'visual_model': intelligence.visual_config()[2], 'languages': ['source', 'zh', 'en', 'ja']}


@router.get('/platform-strategies')
def platform_strategies():
    """Public output targets for the quick-generation entry point."""
    return {'strategies': list_platform_strategies()}


from backend.services.studio import vision_settings, analysis_preferences

@router.get('/analysis-preferences')
def get_analysis_preferences():
    return call(analysis_preferences.load)

@router.put('/analysis-preferences')
def save_analysis_preferences(body: analysis_preferences.AnalysisPreferences):
    return call(analysis_preferences.save, body)


@router.get('/vision-settings')
def get_vision_settings():
    return vision_settings.public()

@router.put('/vision-settings')
def save_vision_settings(body: vision_settings.VisionSettingsInput):
    return call(vision_settings.save, body)

@router.post('/vision-settings/test')
def test_vision_settings(body: vision_settings.VisionSettingsInput):
    try:
        return vision_settings.test(body)
    except Exception as error:
        capture_studio_exception(error, 'vision_test', analysis_mode='visual')
        raise HTTPException(502, '视觉连接测试失败，请检查接口地址、密钥和模型是否支持图片输入') from None

@router.post('/import')
async def import_visual(
    goal: Literal['auto', 'content', 'highlight', 'promo'] = Form('auto'),
    language: Language = Form('source'),
    aspect: Optional[Literal['original', 'portrait', 'landscape']] = Form(None),
    duration: Optional[int] = Form(None, ge=1),
    instruction: str = Form('', max_length=1000),
    platforms: list[str] = Form(['tiktok', 'youtube_shorts']),
    auto_start: bool = Form(False),
    portrait_style: Literal['auto', 'interview', 'podcast'] = Form('auto'),
    html_template: Optional[Literal['editorial', 'street', 'news', 'cinema', 'classic']] = Form(None),
    recommended_template: Optional[Literal['editorial', 'street', 'classic']] = Form(None),
    brand_outro_enabled: bool = Form(True),
    subtitle: Optional[UploadFile] = File(None),
    name: str = Form('智能剪辑', max_length=200),
    url: Optional[str] = Form(None),
    browser: Optional[Literal['chrome', 'edge', 'firefox', 'safari']] = Form(None),
    video: Optional[UploadFile] = File(None),
    source_window_start: Optional[float] = Form(None, ge=0),
    source_window_end: Optional[float] = Form(None, gt=0),
    features: str = Form(''),
    generation_options: Optional[str] = Form(None),
    db: Session = Depends(get_db),
):
    parsed_generation_options = None
    if generation_options is not None:
        try:
            parsed_generation_options = GenerationOptions.model_validate_json(generation_options)
        except ValueError:
            raise HTTPException(422, 'Invalid generation options') from None
    if bool(url) == bool(video):
        raise HTTPException(422, '请提供一个视频链接或文件')
    from backend.services.studio import readiness
    parts_mode = bool(parsed_generation_options and not parsed_generation_options.needs_moment_analysis)
    if not parts_mode:
        call(readiness.ensure_analysis_usable)
    if url:
        if not supported_url(url):
            raise HTTPException(422, 'Enter a supported HTTPS video URL.')
    ext = Path(video.filename or '').suffix.lower() if video else '.mp4'
    if ext not in ('.mp4', '.mov', '.mkv', '.webm', '.avi'):
        raise HTTPException(422, '不支持的视频格式')
    first_chunk = await video.read(1024 * 1024) if video else None
    if video and not first_chunk:
        await video.close()
        raise HTTPException(422, '视频文件为空，请重新选择')
    subtitle_bytes = None
    if subtitle:
        try:
            if Path(subtitle.filename or '').suffix.lower() != '.srt':
                raise HTTPException(422, '字幕文件仅支持 SRT')
            subtitle_bytes = await subtitle.read(2 * 1024 * 1024 + 1)
            if not subtitle_bytes or len(subtitle_bytes) > 2 * 1024 * 1024:
                raise HTTPException(422, '字幕文件为空或超过 2 MB')
        finally:
            await subtitle.close()
    staged = None
    if video and not parts_mode:
        # 1.5.7: block before creating a project when local Whisper is required but missing.
        try:
            staged = await _stage_for_gate(video, first_chunk, ext, srt_available=subtitle_bytes is not None, goal=goal)
        except HTTPException:
            await video.close()
            raise
    try:
        source_window = None
        if source_window_end is not None:
            source_window = {
                'start': float(source_window_start or 0),
                'end': float(source_window_end),
            }
        prefs = call(ImportOptions,
            goal=goal, language=language, aspect=aspect, duration=duration, instruction=instruction,
            platforms=platforms, auto_start=auto_start, portrait_style=portrait_style, html_template=html_template,
            recommended_template=recommended_template,
            branding={'outro_enabled': brand_outro_enabled},
            source_window=source_window,
            generation_options=parsed_generation_options,
        )
        project = ProjectService(db).create_project(ProjectCreate(name=name.strip() or '智能剪辑', project_type=ProjectType.DEFAULT, source_url=url, settings={'creative': {'goal': goal}, 'smart_import': prefs.model_dump(), 'import_staging': not prefs.auto_start, 'creative_browser': browser, 'platforms': prefs.platforms, 'brand_outro_enabled': prefs.branding.outro_enabled}))
    except BaseException:
        if staged is not None:
            staged.unlink(missing_ok=True)
        raise
    pid = str(project.id)
    try:
        # mkdir inside the try: a failure here still runs the staging cleanup below.
        raw = store.directory(pid) / 'raw'
        raw.mkdir(parents=True, exist_ok=True)
        if subtitle_bytes is not None:
            (raw / 'input.srt').write_bytes(subtitle_bytes)
            if not video:
                # Upload carried an SRT but no local video yet (URL path); still stamp origin.
                from backend.services.studio import pipeline_resume
                pipeline_resume.record_srt_origin(store.directory(pid) / 'metadata', 'attached')
        if video:
            path = raw / ('input' + ext)
            if staged is not None:
                import shutil
                shutil.move(str(staged), str(path))
            else:
                with path.open('wb') as target:
                    target.write(first_chunk)
                    while chunk := await video.read(1024 * 1024):
                        target.write(chunk)
            project.video_path = str(path)
            db.commit()
            if subtitle_bytes is not None:
                # P1 #6: user-attached SRT must survive 「从头重做」.
                from backend.services.studio import pipeline_resume
                pipeline_resume.record_srt_origin(
                    store.directory(pid) / 'metadata', 'attached', video=path,
                )
        snapshot = None
        if features and len(features) <= 4000:
            try:
                parsed = json.loads(features)
            except json.JSONDecodeError:
                parsed = None
            if isinstance(parsed, dict):
                snapshot = parsed
        run_id = call(jobs.inspect_project, pid, prefs, url, browser, features=snapshot)
    except Exception:
        project.status = 'failed'
        db.commit()
        raise
    finally:
        if staged is not None:
            staged.unlink(missing_ok=True)  # no-op once moved into the project
        if video:
            await video.close()
    return {'project_id': pid, 'analysis_run_id': run_id}



async def stage_upload(video: UploadFile, first_chunk: bytes, ext: str) -> Path:
    """Write the upload outside any project so a refused import leaves no project behind."""
    staging = store.get_projects_directory().parent / 'import-staging'
    staging.mkdir(parents=True, exist_ok=True)
    path = staging / (uuid.uuid4().hex + ext)
    try:
        with path.open('wb') as target:
            target.write(first_chunk)
            while chunk := await video.read(1024 * 1024):
                target.write(chunk)
    except BaseException:  # includes client disconnect / cancellation mid-upload
        path.unlink(missing_ok=True)
        raise
    return path


@router.post('/template-recommend')
async def template_recommend(
    url: Optional[str] = Form(None),
    header: Optional[UploadFile] = File(None),
):
    """Recommend an editing style from a link or a file header. No download."""
    if url:
        if not supported_url(url):
            raise HTTPException(422, 'Enter a supported HTTPS video URL.')
    blob = None
    if header is not None:
        try:
            blob = await header.read(1024 * 1024)
        finally:
            await header.close()
    if not url and not blob:
        raise HTTPException(422, '请提供一个视频链接或文件')
    from backend.services.studio.template_recommend import recommend_template
    return recommend_template(url=url, header=blob)


@router.get('/{project_id}')
def workspace(project_id: str, db: Session = Depends(get_db)):
    project = project_or_404(project_id, db)
    from backend.services.studio import attempts
    from backend.services.studio import pipeline_resume
    data = attempts.public_workspace(call(store.recover, project_id))
    resume_point = pipeline_resume.resume_point_for_project(project_id)
    from backend.services.studio import batch_control
    return {**data, 'batch': batch_control.batch_state(data), 'resume_point': resume_point, 'material_origin': 'sample' if (project.processing_config or {}).get('example') else 'user', 'example_version': (project.processing_config or {}).get('example_version'), 'jobs': [{k: v for k, v in j.items() if k not in ('instance', 'snapshot')} for j in data['jobs']]}

class ClipFeedbackBody(BaseModel):
    model_config = ConfigDict(extra='forbid')
    draft_ids: list[str] = Field(min_length=1, max_length=20)
    action: Literal['kept', 'removed']


@router.get('/{project_id}/originality')
def originality_report(project_id: str, db: Session = Depends(get_db)):
    """Plan 7: originality checks per clip, after YouTube's and Meta's reuse rules."""
    project_or_404(project_id, db)
    from backend.services.studio import originality
    return call(originality.project_report, project_id)


@router.post('/{project_id}/clip-feedback')
def clip_feedback(project_id: str, body: ClipFeedbackBody, db: Session = Depends(get_db)):
    """Plan 7: the user kept (downloaded/posted) or removed these clips; the finder learns from it."""
    project_or_404(project_id, db)
    from backend.services.studio import clip_feedback as feedback, store
    drafts = {d['id']: d for d in store.read(project_id).get('drafts') or []}
    recorded = [feedback.record(project_id, drafts[i], body.action) for i in body.draft_ids if i in drafts]
    return {'recorded': len(recorded), 'summary': feedback.summary()}


@router.get('/{project_id}/source-preview')
def source_preview_status(project_id: str, db: Session = Depends(get_db)):
    project_or_404(project_id, db)
    from backend.services.studio import preview
    return call(preview.status, project_id)

@router.post('/{project_id}/source-preview')
def prepare_source_preview(project_id: str, db: Session = Depends(get_db)):
    project_or_404(project_id, db)
    from backend.services.studio import preview
    return call(preview.start, project_id)

@router.get('/{project_id}/source-preview/video')
def source_preview_video(project_id: str, db: Session = Depends(get_db)):
    project_or_404(project_id, db)
    from backend.services.studio import preview
    return FileResponse(call(preview.ready_file, project_id), media_type='video/mp4')

@router.get('/{project_id}/source')
def source_video(project_id: str, db: Session = Depends(get_db)):
    project_or_404(project_id, db)
    path = call(jobs.source, project_id)
    return FileResponse(path)

@router.get('/{project_id}/source-frame')
def source_frame(project_id: str, t: float = Query(0, ge=0, le=86400), db: Session = Depends(get_db),
                 look: Optional[Literal['original', 'cinematic', 'gaming', 'warm', 'clean', 'mono', 'muted', 'vivid']] = None):
    """Plan 2: one full source frame for the editor's camera / gameplay box editor.

    Plan 3: with ``look`` the frame goes through the export's colour chain (before/after preview).
    """
    import base64
    from backend.services.studio import facecam_detect
    project_or_404(project_id, db)
    url = facecam_detect.frame_jpeg(call(jobs.source, project_id), t)
    if not url:
        raise HTTPException(404, 'No frame at this time')
    data = base64.b64decode(url.split(',', 1)[1])
    if look:
        from backend.services.studio import looks
        data = call(looks.graded_jpeg, data, look)
    return Response(data, media_type='image/jpeg', headers={'Cache-Control': 'private, max-age=600'})


class ExactFrameBody(BaseModel):
    model_config = ConfigDict(extra='forbid')
    draft: Draft
    t: float = Field(default=0, ge=0, le=86400, allow_inf_nan=False)


@router.post('/{project_id}/exact-frame')
def exact_frame(project_id: str, body: ExactFrameBody, db: Session = Depends(get_db)):
    """Plan 3: the current moment rendered by the export engine itself (preview = file)."""
    from backend.services.studio import exact_frame as engine
    project_or_404(project_id, db)
    media_library.validate_layers(project_id, body.draft.media_layers)
    data = call(engine.render_frame, project_id, body.draft, body.t)
    return Response(data, media_type='image/jpeg', headers={'Cache-Control': 'no-store'})


class CommentaryPlanBody(BaseModel):
    model_config = ConfigDict(extra='forbid')
    draft: Draft


@router.post('/{project_id}/commentary-plan')
def commentary_plan(project_id: str, body: CommentaryPlanBody, db: Session = Depends(get_db)):
    """1.7.0: the floating-camera effect plan (intro, beats, focus zoom, arrow, flash) the export
    uses, so the editor previews exactly the file. 404 for other layouts."""
    from backend.services.studio import render
    project_or_404(project_id, db)
    plan = call(render.commentary_preview, project_id, body.draft)
    if plan is None:
        raise HTTPException(404, 'This clip does not use the Commentary layout')
    return plan


class LookPreviewBody(BaseModel):
    model_config = ConfigDict(extra='forbid')
    frame: str = Field(min_length=30, max_length=6_000_000)
    looks: list[Literal['original', 'cinematic', 'gaming', 'warm', 'clean', 'mono', 'muted', 'vivid']] = Field(
        default_factory=lambda: ['original', 'cinematic', 'gaming', 'warm', 'clean'], max_length=8)
    width: int = Field(default=360, ge=80, le=1080)


@router.post('/look-preview')
def look_preview(body: LookPreviewBody):
    """Plan 3: before/after thumbnails of a real frame through the export's own look filters."""
    from backend.services.studio import looks
    return {'previews': call(looks.previews, body.frame, body.looks, body.width)}


class HookPreviewBody(BaseModel):
    text: str = Field(default='This is the hook', min_length=1, max_length=120)
    options: GenerationOptions = Field(default_factory=GenerationOptions)


@router.post('/hook-preview')
def hook_preview(body: HookPreviewBody):
    """Wizard: the hook drawn by the export's own title renderer (transparent 9:16 PNG), before any project exists."""
    from backend.services.studio import title_art
    from backend.services.studio.jobs import HOOK_ARTWORK, _wizard_hook
    fields = _wizard_hook(body.options)
    if fields['title_style'] not in HOOK_ARTWORK:
        raise HTTPException(422, 'Basic styles are drawn as plain text; preview them in the wizard')
    draft = Draft(id='hookpreview', title='Hook preview', hook=body.text, scenes=[Scene(id='s', start=0, end=1)], **fields)
    data = call(title_art.png_bytes, draft.hook, draft.title_style, 540, 960, **title_art.options_for(draft))
    return Response(data, media_type='image/png', headers={'Cache-Control': 'no-store'})


@router.get('/{project_id}/drafts/{draft_id}/thumbnail')
def draft_thumbnail(project_id: str, draft_id: str, revision: int = Query(..., ge=1),
                    job_id: Optional[str] = Query(None, pattern=r'^[a-f0-9]{32}$'), db: Session = Depends(get_db)):
    from backend.services.studio.thumbnails import draft_frame
    project_or_404(project_id, db)
    data = call(draft_frame, project_id, draft_id, revision, job_id)
    # Server memory cache is keyed by actual source stats. Revalidate on navigation.
    return Response(data, media_type='image/jpeg', headers={'Cache-Control': 'private, no-cache'})

@router.post('/{project_id}/title-preview')
def title_preview(project_id: str, body: Draft, db: Session = Depends(get_db), layer: Literal['artwork', 'backdrop'] = 'artwork'):
    from backend.services.studio import canvas, title_art
    project_or_404(project_id, db)
    info = call(intelligence._probe, call(jobs.source, project_id))
    w,h = call(canvas.dimensions, body, info)
    if not w or not h:
        raise HTTPException(422,'无法读取原视频尺寸')
    # Use the same output resolution/font metrics as export; no LLM call or draft mutation.
    w,h = int(w)//2*2, int(h)//2*2
    if layer == 'backdrop':
        from backend.services.studio.title_materials import backdrop_png
        data = call(backdrop_png, body.hook, body.title_style, w, h, **title_art.options_for(body))
    else:
        data = call(title_art.png_bytes, body.hook, body.title_style, w, h, **title_art.options_for(body))
    return Response(data, media_type='image/png', headers={'Cache-Control':'no-store'})

@router.get('/{project_id}/candidates')
def candidates(project_id: str, db: Session = Depends(get_db)):
    """Only offer ranges from this project's actual source video."""
    project_or_404(project_id, db)
    info = call(intelligence._probe, call(jobs.source, project_id))
    duration = info.get('duration', 0)
    rows = []
    skipped = 0
    raw_events = call(store.read, project_id)['events']
    raw_clips = db.query(Clip).filter(Clip.project_id == project_id).order_by(Clip.start_time).all()
    sources = [('visual', e) for e in raw_events]
    sources.extend(('legacy', {'id': str(c.id), 'label': c.title[:120], 'start': c.start_time,
                              'end': c.end_time, 'evidence': (c.recommendation_reason or '')[:1000]}) for c in raw_clips)
    for kind, raw in sources:
        try:
            scene = Scene.model_validate(raw)
            intelligence.validate_scenes([scene], duration)
        except ValueError:
            skipped += 1
            continue
        rows.append({**scene.model_dump(), 'id': f'{kind}-{scene.id}', 'kind': kind})
    return {'duration': duration, 'candidates': rows,
            'warnings': [f'{skipped} 个片段时间无效，已从候选中排除'] if skipped else []}

@router.post('/{project_id}/analyze')
def analyze_again(project_id: str, db: Session = Depends(get_db)):
    project = project_or_404(project_id, db)
    config = project.processing_config or {}
    # Legacy visual projects must enter the same screening/confirmation boundary.
    # A stored creative goal describes output, not permission for a new paid scan.
    prefs = ImportOptions.model_validate(config['smart_import']) if 'smart_import' in config else ImportOptions.model_validate(Preferences.model_validate(config.get('creative', {})).model_dump())
    url = None
    try:
        jobs.source(project_id)
    except FileNotFoundError:
        url = (project.project_metadata or {}).get('source_url')
        if not url:
            raise HTTPException(404, '原素材不存在，请重新导入')
    if not url:
        from backend.services.studio import preflight
        video = jobs.source(project_id)
        call(preflight.check, preflight.ResolvedInputs(video, video.parent / 'input.srt', entry='studio', goal=prefs.goal))
    run_id = call(jobs.inspect_project, project_id, prefs, url, (project.processing_config or {}).get('creative_browser'))
    return {'ok': True, 'analysis_run_id': run_id}


@router.post('/{project_id}/cancel')
def cancel_active_run(project_id: str, run_id: str = Query(..., min_length=1, max_length=100), db: Session = Depends(get_db)):
    """Request cooperative cancellation of the exact screening or production run."""
    project_or_404(project_id, db)
    try:
        return call(jobs.cancel_run, project_id, run_id)
    except store.ConflictError as error:
        raise HTTPException(409, str(error)) from None

@router.post('/{project_id}/batch/{action}')
def batch_command(project_id: str, action: Literal['pause', 'resume', 'finish', 'cancel', 'remake'], db: Session = Depends(get_db)):
    """Export-batch control: pause, resume, keep what is ready (finish), cancel the rest, or remake wrong-canvas files."""
    project_or_404(project_id, db)
    from backend.services.studio import batch_control
    command = {'pause': batch_control.pause, 'resume': batch_control.resume,
               'finish': batch_control.finish_with_ready, 'cancel': batch_control.cancel_rest,
               'remake': batch_control.remake_outdated}[action]
    try:
        return call(command, project_id)
    except store.ConflictError as error:
        raise HTTPException(409, str(error)) from None


class RetryCommand(BaseModel):
    """The one retry command (#419): the backend validates the parent and creates the attempt."""
    model_config = ConfigDict(extra='forbid')
    scope: Literal['analysis', 'variant']
    variant_id: Optional[str] = Field(default=None, min_length=1, max_length=100)
    parent_attempt_id: Optional[str] = Field(default=None, pattern=r'^t-[a-z0-9-]{10,100}$')
    idempotency_key: str = Field(min_length=8, max_length=100, pattern=r'^[A-Za-z0-9_.:-]+$')
    fresh: bool = False  # 「从头重做」clears pipeline cache before resume


@router.post('/{project_id}/retry')
def retry_command(project_id: str, body: RetryCommand, db: Session = Depends(get_db)):
    """Returns the attempt receipt. Same idempotency_key -> same receipt, dispatched once."""
    from backend.services.studio import attempts
    project = project_or_404(project_id, db)
    retry = {'parent_attempt_id': body.parent_attempt_id, 'key': body.idempotency_key, 'fresh': bool(body.fresh)}
    if body.scope == 'variant':
        if not body.variant_id:
            raise HTTPException(422, '缺少成片版本')
        variant = call(jobs.retry_variant, project_id, body.variant_id, retry)
        receipt = attempts.by_key(call(store.read, project_id), body.idempotency_key) or attempts.current(call(store.read, project_id))
        return {'attempt': attempts.public(receipt) if receipt else None, 'variant': variant}
    config = project.processing_config or {}
    prefs = ImportOptions.model_validate(config['smart_import']) if 'smart_import' in config else ImportOptions.model_validate(Preferences.model_validate(config.get('creative', {})).model_dump())
    url = None
    try:
        jobs.source(project_id)
    except FileNotFoundError:
        url = (project.project_metadata or {}).get('source_url')
        if not url:
            raise HTTPException(404, '原素材不存在，请重新导入')
    run_id = call(jobs.inspect_project, project_id, prefs, url, config.get('creative_browser'), retry=retry)
    receipt = attempts.by_key(call(store.read, project_id), body.idempotency_key)
    return {'ok': True, 'analysis_run_id': run_id, 'attempt': attempts.public(receipt) if receipt else None}


@router.put('/{project_id}/plan')
def correct_plan(project_id: str, body: ImportOptions, db: Session = Depends(get_db)):
    project = project_or_404(project_id, db)
    # Keep the check, requested preferences and job reservation atomic with other submissions.
    with store.lock:
        if (store.recover(project_id).get('analysis') or {}).get('status') == 'running':
            raise HTTPException(409, '当前分析尚未结束，完成后可修改方案；已有草稿会保留')
        url = None
        try:
            jobs.source(project_id)
        except FileNotFoundError:
            url = (project.project_metadata or {}).get('source_url')
            if not url:
                raise HTTPException(404, '原素材不存在，请重新导入')
        if not url:
            from backend.services.studio import preflight
            video = jobs.source(project_id)
            call(preflight.check, preflight.ResolvedInputs(video, video.parent / 'input.srt', entry='studio', goal=body.goal))
        previous_config = dict(project.processing_config or {})
        project.processing_config = {**previous_config, 'smart_import': body.model_dump()}
        db.commit()
        try:
            run_id = call(jobs.inspect_project, project_id, body, url, previous_config.get('creative_browser'))
        except Exception:
            # A rejected submission must not persist preferences for a plan
            # that was never produced. inspect_project restores the JSON state.
            project.processing_config = previous_config
            db.commit()
            raise
    return {'ok': True, 'analysis_run_id': run_id}

@router.post('/{project_id}/start')
def confirm_and_start(project_id: str, body: ConfirmPlan, db: Session = Depends(get_db)):
    project = project_or_404(project_id, db)
    if 'generation_options' not in body.model_fields_set:
        run_id = call(jobs.confirm_project, project_id, body)
        return {'ok': True, 'analysis_run_id': run_id}
    with store.lock:
        db.refresh(project)
        previous_config = dict(project.processing_config or {})
        options = call(ImportOptions.model_validate, {
            **(previous_config.get('smart_import') or {}),
            'generation_options': body.generation_options,
        })
        project.processing_config = {**previous_config, 'smart_import': options.model_dump()}
        db.commit()
        try:
            run_id = call(jobs.confirm_project, project_id, body)
        except Exception:
            project.processing_config = previous_config
            db.commit()
            raise
    return {'ok': True, 'analysis_run_id': run_id}

class EtaReport(BaseModel):
    """First ETA from the desktop progress bar (minutes)."""
    model_config = ConfigDict(extra='forbid')
    eta_initial_min: float = Field(gt=0, le=24 * 60)


@router.put('/{project_id}/eta')
def report_eta(project_id: str, body: EtaReport, db: Session = Depends(get_db)):
    """Persist eta_initial_min onto the open generation so the finished event can carry it."""
    project_or_404(project_id, db)
    minutes = round(float(body.eta_initial_min), 2)
    with store.lock:
        data = call(store.recover, project_id)
        generation = data.get('generation') if isinstance(data.get('generation'), dict) else None
        analysis = data.get('analysis') if isinstance(data.get('analysis'), dict) else None
        running = (generation and generation.get('status') in ('screening', 'production', 'rendering', 'awaiting_confirmation')) \
            or (analysis and analysis.get('status') == 'running')
        if not running or generation is None:
            return {'ok': False, 'reason': 'not_running'}
        if isinstance(generation.get('eta_initial_min'), (int, float)) and not isinstance(generation.get('eta_initial_min'), bool) and generation.get('eta_initial_min') > 0:
            return {'ok': True, 'eta_initial_min': generation['eta_initial_min'], 'kept': True}
        generation['eta_initial_min'] = minutes
        call(store.write, project_id, data)
    return {'ok': True, 'eta_initial_min': minutes, 'kept': False}

@router.post('/{project_id}/platforms')
def append_platforms(project_id: str, body: AppendPlatformsRequest, db: Session = Depends(get_db)):
    project_or_404(project_id, db)
    return call(jobs.append_platform_variants, project_id, body.platforms, body.branding.model_dump())  # 1.5.7: always refused, no attempt


def _variant_job(project_id: str, variant_id: str):
    state = call(store.read, project_id)
    variant = next((item for item in state.get('output_variants', []) if item['id'] == variant_id), None)
    if not variant:
        raise HTTPException(404, '成片版本不存在')
    job = next((j for j in state['jobs'] if j['job_id'] == variant.get('render_job_id')), None)
    if not job or job['status'] != 'completed':
        raise HTTPException(409, '成片尚未生成')
    return variant, job


@router.get('/{project_id}/output-variants/{variant_id}/cover')
def output_variant_cover(project_id: str, variant_id: str, db: Session = Depends(get_db)):
    from backend.services.studio import publish_kit
    project_or_404(project_id, db)
    variant, job = _variant_job(project_id, variant_id)
    path, _ = publish_kit.cover_file(project_id, job['job_id'], variant['strategy_id'])
    if path is None:
        raise HTTPException(404, '封面尚未生成')
    return FileResponse(path, media_type='image/jpeg', headers={'Cache-Control': 'no-store'})


@router.post('/{project_id}/output-variants/{variant_id}/cover/ai')
def redesign_output_variant_cover(project_id: str, variant_id: str, db: Session = Depends(get_db)):
    from backend.services import cover
    project_or_404(project_id, db)
    _variant_job(project_id, variant_id)
    cfg = cover.load_config()
    if not (cfg.enabled and cfg.configured):
        raise HTTPException(409, '请先在设置里开启 AI 封面并选择图像模型')
    if not cfg.allow_send_frame:
        raise HTTPException(409, '请先在设置里允许发送参考帧')
    job = call(jobs.request_ai_cover, project_id, variant_id)
    if job is None:
        raise HTTPException(409, '请先检查 AI 封面设置')
    return job


@router.get('/{project_id}/output-variants/{variant_id}/cover/ai')
def output_variant_cover_job(project_id: str, variant_id: str, db: Session = Depends(get_db)):
    project_or_404(project_id, db)
    _variant_job(project_id, variant_id)
    return call(jobs.ai_cover_status, project_id, variant_id)


@router.put('/{project_id}/output-variants/{variant_id}/post')
def update_output_variant_post(project_id: str, variant_id: str, body: PostCopy, db: Session = Depends(get_db)):
    project_or_404(project_id, db)
    return call(jobs.update_post, project_id, variant_id, body)


@router.get('/{project_id}/output-variants/{variant_id}/kit')
def output_variant_kit(project_id: str, variant_id: str, db: Session = Depends(get_db)):
    from urllib.parse import quote
    from backend.services.platform_strategy import platform_strategy
    from backend.services.studio import publish_kit
    project_or_404(project_id, db)
    variant, job = _variant_job(project_id, variant_id)
    video = store.directory(project_id) / 'output' / 'studio' / f"{job['job_id']}.mp4"
    if not video.is_file():
        raise HTTPException(404, '成片文件已移除')
    cover, _ = publish_kit.cover_file(project_id, job['job_id'], variant['strategy_id'])
    post = variant.get('post') or {'title': (job.get('result') or {}).get('title', '')}
    strategy = platform_strategy(variant['strategy_id'])
    path, name = publish_kit.kit_file(video, cover, post, strategy.label, english=strategy.audience_language == 'en')
    return FileResponse(path, media_type='application/zip', headers={'Content-Disposition': f"attachment; filename*=UTF-8''{quote(name)}"},
                        background=BackgroundTask(path.unlink, missing_ok=True))


@router.post('/{project_id}/output-variants/{variant_id}/produce')
def produce_output_variant(project_id: str, variant_id: str, db: Session = Depends(get_db)):
    project_or_404(project_id, db)
    return call(jobs.produce_variant, project_id, variant_id)


class VariantRange(BaseModel):
    start: float = Field(ge=0)
    end: float = Field(gt=0)


@router.post('/{project_id}/output-variants/{variant_id}/range')
def output_variant_range(project_id: str, variant_id: str, body: VariantRange, db: Session = Depends(get_db)):
    """A shorter range for one platform version (e.g. Shorts <= 180 s); the clip keeps its range."""
    project_or_404(project_id, db)
    return call(jobs.set_variant_range, project_id, variant_id, body.start, body.end)


@router.post('/{project_id}/output-variants/{variant_id}/refresh')
def refresh_output_variant(project_id: str, variant_id: str, db: Session = Depends(get_db)):
    """Re-make a finished file whose canvas does not match its platform; the old file is kept."""
    project_or_404(project_id, db)
    return call(jobs.refresh_variant, project_id, variant_id)


@router.post('/{project_id}/output-variants/{variant_id}/retry')
def retry_output_variant(project_id: str, variant_id: str, db: Session = Depends(get_db)):
    project_or_404(project_id, db)
    return call(jobs.retry_variant, project_id, variant_id, on_request=True)


@router.post('/{project_id}/drafts')
def create_draft(project_id: str, body: CreateDraft, db: Session = Depends(get_db)):
    project_or_404(project_id, db)
    clips = db.query(Clip).filter(Clip.project_id == project_id, Clip.id.in_(body.clip_ids)).all()
    by_id = {str(c.id): c for c in clips}
    if any(cid not in by_id for cid in body.clip_ids):
        raise HTTPException(404, '所选片段不属于当前项目')
    scenes = [Scene(id=uuid.uuid4().hex, label=by_id[cid].title, start=by_id[cid].start_time, end=by_id[cid].end_time) for cid in body.clip_ids]
    project = project_or_404(project_id, db)
    prefs = (project.processing_config or {}).get('creative', {})
    draft = Draft(id=uuid.uuid4().hex, title=body.title, scenes=scenes, origin='legacy', language=prefs.get('language', 'source'), aspect=prefs.get('aspect') or 'original')
    call(validate_draft, project_id, draft)
    store.directory(project_id).mkdir(parents=True, exist_ok=True)
    import hashlib
    import json
    source_key = hashlib.sha256(json.dumps(body.clip_ids).encode()).hexdigest()
    return call(store.open_legacy_editor, project_id, draft, source_key, reuse_existing=body.reuse_existing)

@router.post('/{project_id}/events/{event_id}/draft')
def event_draft(project_id: str, event_id: str, db: Session = Depends(get_db)):
    project = project_or_404(project_id, db)
    prefs = Preferences.model_validate((project.processing_config or {}).get('creative', {}))
    event = next((e for e in store.read(project_id)['events'] if e['id'] == event_id), None)
    if not event:
        raise HTTPException(404, '片段不存在')
    draft = Draft(id=uuid.uuid4().hex, title=event['label'], scenes=[Scene.model_validate(event)], aspect=prefs.aspect, layout='crop' if prefs.aspect == 'portrait' else 'fit', language=prefs.language, subtitles=False, origin='visual-highlight')
    call(validate_draft, project_id, draft)
    return call(store.save_draft, project_id, draft, create=True)

@router.put('/{project_id}/drafts/{draft_id}')
def save(project_id: str, draft_id: str, body: Draft, db: Session = Depends(get_db)):
    project_or_404(project_id, db)
    if draft_id != body.id:
        raise HTTPException(422, '草稿 ID 不匹配')
    call(validate_draft, project_id, body)
    return call(store.save_draft, project_id, body)

@router.post('/{project_id}/drafts/{draft_id}/duplicate')
def duplicate(project_id: str, draft_id: str, body: DuplicateDraft, db: Session = Depends(get_db)):
    project = project_or_404(project_id, db)
    if draft_id != body.draft.id:
        raise HTTPException(422, '来源草稿 ID 不匹配')
    call(validate_draft, project_id, body.draft)
    result = call(store.duplicate_draft, project_id, body)
    project.processing_config = {**(project.processing_config or {}), 'studio_draft_count': len(store.read(project_id)['drafts'])}
    db.commit()
    return result

@router.post('/{project_id}/rewrite')
def rewrite(project_id: str, body: RewriteRequest, db: Session = Depends(get_db)):
    project_or_404(project_id, db)
    if not any(d['id'] == body.draft.id for d in store.read(project_id)['drafts']):
        raise HTTPException(404, '草稿不存在')
    try:
        result = intelligence.text_json('你是剪辑文案编辑。按用户要求优化 title 和 hook，保持事实；依据仅限原文与镜头证据。不能声称已修改镜头、声音或视频，也不能承诺投放效果。返回 {"title":"...","hook":"..."}。', {'instruction': body.instruction, 'language': body.draft.language, 'title': body.draft.title, 'hook': body.draft.hook, 'scenes': [s.model_dump() for s in body.draft.scenes]})
        # (11:09): the model's own reply failed our checks -> MODEL / invalid_response, no raw text.
        # only the reply's own shape is judged (not a dict, a missing key, a field the schema
        # rejects); a TypeError from our own code is not caught here and stays local/unexpected.
        if not isinstance(result, dict):
            raise ModelResponseInvalid('模型返回的改写文案格式无效，请重试')
        try:
            candidate = Draft.model_validate({**body.draft.model_dump(), 'title': result['title'], 'hook': result['hook']})
        except (KeyError, ValueError):  # pydantic's ValidationError is a ValueError
            raise ModelResponseInvalid('模型返回的改写文案格式无效，请重试') from None
    except Exception as error:
        capture_studio_exception(error, 'rewrite')
        raise HTTPException(502, '生成文案失败，请检查模型设置后重试；原稿未改动') from None
    return candidate

@router.post('/{project_id}/edit-plan')
async def propose_edit_plan(project_id: str, body: RewriteRequest, db: Session = Depends(get_db)):
    from backend.services.studio.edit_plans import EditPlan, apply_plan
    project_or_404(project_id, db)
    if not any(d['id'] == body.draft.id for d in store.read(project_id)['drafts']):
        raise HTTPException(404, 'Draft not found.')
    try:
        result = await asyncio.wait_for(asyncio.to_thread(
            intelligence.text_json,
            'Return one JSON object and no prose. Allowed keys: title, hook, subtitles, title_visible, '
            'original_audio, caption_mode (word_pop or karaoke), stock_footage. Include only requested '
            'changes. Do not provide scripts, paths, timing, identifiers, or commands.',
            {'instruction': body.instruction, 'title': body.draft.title, 'hook': body.draft.hook,
             'language': body.draft.language}), timeout=35)
        plan = EditPlan.model_validate(result)
        if plan.cut_silence is not None:
            raise ValueError('Silence cuts are available in One Click Edit.')
        return apply_plan(body.draft, plan)
    except asyncio.TimeoutError:
        raise HTTPException(504, 'The AI provider timed out. You can try again.') from None
    except Exception as error:
        capture_studio_exception(error, 'edit_plan')
        raise HTTPException(502, 'The AI provider failed or returned an invalid edit. No changes were made.') from None


@router.post('/{project_id}/one-click-edit')
def one_click_edit(project_id: str, body: OneClickEdit, db: Session = Depends(get_db)):
    from backend.services.studio.edit_plans import apply_plan
    project_or_404(project_id, db)
    if not any(d['id'] == body.draft.id for d in store.read(project_id)['drafts']):
        raise HTTPException(404, 'Draft not found.')
    video = call(jobs.source, project_id) if body.edit.cut_silence else None
    edit = body.edit
    if edit.title_visible and not body.draft.hook and body.draft.packaging is None:
        edit = edit.model_copy(update={'hook': body.draft.title[:120]})
    candidate = call(apply_plan, body.draft, edit, video)
    if video:
        call(validate_draft, project_id, candidate)
    return candidate


@router.get('/{project_id}/subtitles')
def subtitles(project_id: str, db: Session = Depends(get_db)):
    """Subtitle cues in seconds, for the editor's styled preview overlay."""
    from backend.pipeline.quality import to_seconds
    from backend.services.publish_export import _load_srt_entries
    project_or_404(project_id, db)
    entries = _load_srt_entries(project_id)
    from backend.services.studio.packaging_html import load_project_word_timing
    timed = load_project_word_timing(project_id) or []
    # Plan 3: the editor shows the same short lines the export burns (render.short_caption_entries).
    by_range = {(round(row['start'], 3), round(row['end'], 3)): row for row in timed}
    for entry in entries:
        row = by_range.get((round(to_seconds(entry['start_time']), 3), round(to_seconds(entry['end_time']), 3)))
        if row and ' '.join(row.get('text', '').split()) == ' '.join(entry.get('text', '').split()):
            entry['word_timing'] = row['words']
    from backend.services.studio.render import short_caption_entries
    entries = short_caption_entries(entries)
    cues = [{'start': to_seconds(e['start_time']), 'end': to_seconds(e['end_time']), 'text': e.get('text', '')} for e in entries]
    timed = [{**cue, 'words': e['word_timing']} for cue, e in zip(cues, entries) if e.get('word_timing')]
    return {'cues': cues, 'words': [word for row in timed for word in row['words']], 'timed': timed}

@router.get('/framing/status')
def framing_status():
    from backend.services.studio import framing
    return framing.get_status()

@router.post('/framing/install')
def framing_install():
    from backend.services.studio import framing
    return {**framing.start_install(manual=True), **framing.get_status()}

@router.post('/{project_id}/auto-frame')
def auto_frame(project_id: str, body: Draft, db: Session = Depends(get_db)):
    """Centre each scene's crop window on the speaker. Pure analysis: nothing is saved."""
    from backend.services.publish_export import _probe
    from backend.services.studio import framing
    project_or_404(project_id, db)
    scenes = [scene for scene in body.scenes if not scene.framing_locked]
    if not scenes:
        return {"scenes": [], "window_fraction": 0}
    if not framing.is_installed():
        raise HTTPException(409, framing.unavailable_reason())
    video = call(jobs.source, project_id)
    info = _probe(video)
    if not info.get('width') or not info.get('height'):
        raise HTTPException(422, '无法读取原视频尺寸')
    try:
        return framing.auto_frame(video, body.model_copy(update={'scenes': scenes}), int(info['width']), int(info['height']))
    except Exception as error:
        capture_studio_exception(error, 'auto_frame')
        raise HTTPException(502, '自动取景失败，可手动调整取景位置') from None

@router.post('/{project_id}/drafts/{draft_id}/export')
def export(project_id: str, draft_id: str, body: ExportDraftRequest | None = None, db: Session = Depends(get_db)):
    project_or_404(project_id, db)
    state = store.read(project_id)
    raw = next((d for d in state['drafts'] if d['id'] == draft_id), None)
    if not raw:
        raise HTTPException(404, '草稿不存在')
    if body and body.revision != raw['revision']:
        raise HTTPException(409, '草稿已在另一窗口更新，请重新加载后再导出')
    draft = Draft.model_validate(raw)
    call(validate_draft, project_id, draft)
    variant = jobs.export_variant(
        state.get('output_variants', []), draft_id,
        variant_id=body.variant_id if body else None,
        revision=draft.revision, aspect=draft.aspect,
    )
    if variant:
        return call(jobs.export, project_id, draft, brand_outro=bool(variant.get('branding', {}).get('outro_enabled', True)), **jobs.template_export_kwargs(variant))
    return call(jobs.export, project_id, draft)

@router.post('/{project_id}/exports/{job_id}/cancel', status_code=204)
def cancel_queued_export(project_id: str, job_id: str, db: Session = Depends(get_db)):
    project_or_404(project_id, db)
    call(jobs.cancel_queued_export, project_id, job_id)
    return Response(status_code=204)


# Two platform files of one clip must not share a name in the download folder.
DOWNLOAD_PLATFORM_SUFFIX = {
    'youtube_long': ' - YouTube', 'youtube_shorts': ' - Shorts', 'tiktok': ' - TikTok',
    'instagram_reels': ' - Reels', 'douyin': ' - Douyin', 'xiaohongshu': ' - Xiaohongshu',
    'bilibili': ' - Bilibili',
}


@router.get('/{project_id}/exports/{job_id}/video')
def rendered_video(project_id: str, job_id: str, download: bool = False, db: Session = Depends(get_db)):
    project = project_or_404(project_id, db)
    state = store.read(project_id)
    job = next((j for j in state['jobs'] if j['job_id'] == job_id), None)
    if not job:
        raise HTTPException(404, '导出不存在')
    if job['status'] != 'completed':
        raise HTTPException(409, '导出尚未完成')
    path = store.directory(project_id) / 'output' / 'studio' / f'{job_id}.mp4'
    if not path.is_file():
        raise HTTPException(404, '导出文件已移除')
    if not download:
        return FileResponse(path, media_type='video/mp4')
    title = (job.get('title') or (job.get('snapshot') or {}).get('title') or 'Clip').strip() or 'Clip'
    if title.lower().endswith('.mp4'):
        title = title[:-4]
    title = ''.join('_' if char in '/\\:*?"<>|' or ord(char) < 32 else char for char in title)
    linked = {link[0] for link in job.get('variant_links') or [] if link}
    strategy = next((item.get('strategy_id') for item in state.get('output_variants', [])
                     if item.get('render_job_id') == job_id or item.get('id') in linked), None)
    if strategy is None and job.get('draft_id'):
        # A Studio export of a platform version's draft carries no variant link; its draft does.
        strategy = next((item.get('strategy_id') for item in state.get('output_variants', [])
                         if item.get('draft_id') == job['draft_id']), None)
    suffix = DOWNLOAD_PLATFORM_SUFFIX.get(strategy or '', '')
    filename = f"{title.strip(' .') or 'Clip'}{suffix}.mp4"
    return FileResponse(path, media_type='video/mp4', headers={
        'Content-Disposition': f"attachment; filename*=UTF-8''{quote(filename, safe='')}",
        'X-AutoClip-Project': quote(f'{project.name[:80]} [{project_id}]', safe=''),
    })


@router.get('/{project_id}/timeline-preview/{kind}')
def timeline_preview(project_id: str, kind: Literal['frame', 'waveform'],
                     start: float = Query(..., ge=0, le=86400),
                     duration: float = Query(1, gt=0, le=1800), db: Session = Depends(get_db)):
    import subprocess
    from backend.utils.ffmpeg_utils import get_ffmpeg_path
    project_or_404(project_id, db)
    source = call(jobs.source, project_id)
    command = [get_ffmpeg_path(), '-v', 'error', '-ss', str(start), '-i', str(source)]
    if kind == 'frame':
        command += ['-map', '0:v:0', '-vf', 'scale=160:-2', '-frames:v', '1']
    else:
        command += ['-t', str(duration), '-filter_complex',
                    f'[0:a:0]atrim=duration={duration},aformat=channel_layouts=mono,showwavespic=s=320x26:colors=0xa7e0b4[wave]',
                    '-map', '[wave]', '-frames:v', '1']
    try:
        image = subprocess.check_output(command + ['-threads', '1', '-f', 'image2pipe', '-vcodec', 'png', 'pipe:1'],
                                        stderr=subprocess.DEVNULL, timeout=12 if kind == 'frame' else 45)
    except (OSError, subprocess.SubprocessError):
        raise HTTPException(422, 'Preview unavailable for this media range.') from None
    if not image:
        raise HTTPException(404, 'Preview unavailable for this media range.')
    return Response(image, media_type='image/png', headers={'Cache-Control': 'private, max-age=60'})


@router.get('/{project_id}/exports/{job_id}/audio')
def rendered_audio(project_id: str, job_id: str, db: Session = Depends(get_db)):
    import subprocess
    import tempfile
    from backend.utils.ffmpeg_utils import get_ffmpeg_path
    project_or_404(project_id, db)
    job = next((item for item in store.read(project_id)['jobs'] if item['job_id'] == job_id), None)
    if not job or job['status'] != 'completed':
        raise HTTPException(404, 'Completed export not found.')
    video = store.directory(project_id) / 'output' / 'studio' / f'{job_id}.mp4'
    if not video.is_file():
        raise HTTPException(404, 'Export file not found.')
    temporary = tempfile.TemporaryDirectory(prefix='autoclip-audio-')
    output = Path(temporary.name) / 'audio.m4a'
    try:
        subprocess.run([get_ffmpeg_path(), '-v', 'error', '-i', str(video), '-map', '0:a:0',
                        '-c:a', 'aac', str(output)], check=True, stderr=subprocess.DEVNULL, timeout=180)
    except (OSError, subprocess.SubprocessError):
        temporary.cleanup()
        raise HTTPException(422, 'Audio extraction failed or the export has no audio track.') from None
    return FileResponse(output, media_type='audio/mp4', filename=f'{job_id}.m4a',
                        background=BackgroundTask(temporary.cleanup))
