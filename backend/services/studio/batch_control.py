"""Batch control for the automatic platform exports of one project.

Extraction (screening/production) and file export are separate phases. This module owns the
export phase controls the Clips page offers:

* pause      - no new render starts; a render already running finishes (its safe point).
* resume     - held renders are queued again; versions a restart interrupted are retried.
               Completed files are never rendered again.
* finish     - keep what is ready: queued renders are dropped and their versions become
               on-demand (a platform button produces them later). The running render finishes.
* cancel     - like finish, and the running render is stopped too. Completed files stay.

Every command is idempotent: a repeated click returns the same state. The persisted field is
``generation.batch_control`` (``paused`` / ``finishing`` / ``cancelling``) plus a
``generation.batch_outcome`` summary once a finish/cancel settled.
"""
from __future__ import annotations

from datetime import datetime, timezone

from backend.services.studio import store

STALL_SECONDS = 300
CONTROLS = ('paused', 'finishing', 'cancelling')
ACTIVE = ('queued', 'running', 'preparing')


def _variant_job_ids(data):
    return {item.get('render_job_id') for item in data.get('output_variants', []) if item.get('render_job_id')}


def _batch_jobs(data):
    linked = _variant_job_ids(data)
    return [job for job in data.get('jobs', []) if job.get('variant_links') or job.get('job_id') in linked]


def _parse(value):
    try:
        return datetime.fromisoformat(str(value).replace('Z', '+00:00'))
    except (TypeError, ValueError):
        return None


def batch_state(data, now=None):
    """What the Clips page shows: phase, counts and whether a long render still moves."""
    now = now or datetime.now(timezone.utc)
    analysis = data.get('analysis') if isinstance(data.get('analysis'), dict) else {}
    generation = data.get('generation') if isinstance(data.get('generation'), dict) else {}
    variants = data.get('output_variants', [])
    counts = {key: 0 for key in ('ready', 'outdated', 'running', 'queued', 'failed', 'on_demand', 'interrupted')}
    job_by_id = {job.get('job_id'): job for job in data.get('jobs', [])}
    for item in variants:
        status = item.get('status')
        if status == 'completed':
            counts['outdated' if canvas_outdated(item, job_by_id.get(item.get('render_job_id'))) else 'ready'] += 1
        elif status == 'running':
            counts['running'] += 1
        elif status in ('queued', 'preparing'):
            counts['queued'] += 1
        elif status == 'on_demand':
            counts['on_demand'] += 1
        elif status == 'failed':
            counts['failed'] += 1
            if item.get('error_code') == store.RESTART_CODE:
                counts['interrupted'] += 1
    jobs = _batch_jobs(data)
    running_jobs = [job for job in jobs if job.get('status') == 'running']
    # A variant is 'queued' until its job settles; the job tells whether it is encoding now.
    counts['running'] = len(running_jobs)
    counts['queued'] = max(0, sum(1 for item in variants if item.get('status') in ACTIVE) - len(running_jobs))
    last = max((_parse(job.get('progress_at') or job.get('created_at')) for job in running_jobs), default=None, key=lambda v: v or datetime.min.replace(tzinfo=timezone.utc))
    stalled = bool(last and (now - last).total_seconds() > STALL_SECONDS)
    extracting = analysis.get('status') == 'running' and analysis.get('phase') in ('screening', 'production')
    control = generation.get('batch_control')
    if extracting:
        phase = 'extracting'
    elif control == 'paused':
        phase = 'pausing' if running_jobs else 'paused'
    elif control in ('finishing', 'cancelling'):
        phase = control
    elif running_jobs or counts['queued']:
        phase = 'exporting'
    elif counts['interrupted']:
        phase = 'interrupted'
    else:
        phase = 'idle'
    current = running_jobs[0] if running_jobs else None
    return {
        'phase': phase,
        'control': control,
        'counts': {**counts, 'total': len(variants), 'remaining': counts['queued'] + counts['running']},
        'current': {'job_id': current['job_id'], 'title': current.get('title'), 'percent': current.get('percent', 0)} if current else None,
        'last_progress_at': last.isoformat() if last else None,
        'stalled': stalled,
        'outcome': generation.get('batch_outcome'),
    }


def canvas_outdated(variant, job):
    """A finished file whose picture shape differs from its platform (YouTube made 9:16 before the fix)."""
    from backend.services.platform_strategy import platform_strategy
    result = (job or {}).get('result') or {}
    width, height = result.get('width') or 0, result.get('height') or 0
    try:
        expected = platform_strategy(variant.get('strategy_id') or '').aspect
    except ValueError:
        return False
    if not (width and height) or expected not in ('portrait', 'landscape'):
        return False
    return ('portrait' if height > width else 'landscape') != expected


def held(data, job):
    """True when a paused batch must not start this render. Called at the render's claim."""
    generation = data.get('generation') if isinstance(data.get('generation'), dict) else {}
    if generation.get('batch_control') != 'paused':
        return False
    # variant_links rows start with the variant id and exist before render_job_id is bound.
    linked_ids = {link[0] for link in job.get('variant_links') or [] if link}
    linked = [item for item in data.get('output_variants', [])
              if item.get('id') in linked_ids or item.get('render_job_id') == job.get('job_id')]
    if any(item.get('on_request') for item in linked):
        return False
    return bool(job.get('variant_links')) or bool(linked)


def _require_batch(data):
    if not data.get('output_variants'):
        raise store.ConflictError('This project has no platform export batch.')


def pause(project_id):
    def mutate(data):
        _require_batch(data)
        generation = data['generation']
        if generation.get('batch_control') in ('finishing', 'cancelling'):
            raise store.ConflictError('The batch is already stopping.')
        generation['batch_control'] = 'paused'
        generation['batch_control_at'] = store.now()
        generation.pop('batch_outcome', None)
        return batch_state(data)
    return store.change(project_id, mutate)


def resume(project_id):
    """Queue held renders again and retry versions a restart interrupted. Completed ones stay."""
    from backend.services.studio import jobs
    held_jobs = []

    def mutate(data):
        _require_batch(data)
        generation = data['generation']
        if generation.get('batch_control') in ('finishing', 'cancelling'):
            raise store.ConflictError('The batch is stopping; start the remaining versions from their buttons.')
        generation.pop('batch_control', None)
        generation.pop('batch_control_at', None)
        generation.pop('batch_outcome', None)
        for job in _batch_jobs(data):
            if job.get('status') == 'queued' and job.pop('held', False):
                held_jobs.append(dict(job))
        return [item['id'] for item in data['output_variants']
                if item.get('status') == 'failed' and item.get('error_code') == store.RESTART_CODE]
    interrupted = store.change(project_id, mutate)
    for job in held_jobs:
        jobs.resubmit_render(project_id, job)
    for variant_id in interrupted:
        try:
            jobs.retry_variant(project_id, variant_id)
        except Exception:  # noqa: BLE001 - one stale version must not block the others
            jobs.logger.warning('Batch resume skipped variant %s', variant_id, exc_info=True)
    return batch_state(store.read(project_id))


def _stop_rest(project_id, control):
    from backend.services.studio import jobs

    def mutate(data):
        _require_batch(data)
        generation = data['generation']
        if generation.get('batch_control') == control:
            return [], batch_state(data)  # repeated click
        generation['batch_control'] = control
        generation['batch_control_at'] = store.now()
        running = []
        dropped = 0
        job_by_id = {job['job_id']: job for job in data.get('jobs', [])}
        for item in data['output_variants']:
            if item.get('status') not in ACTIVE:
                continue
            job = job_by_id.get(item.get('render_job_id'))
            if job and job.get('status') == 'running':
                running.append(job['job_id'])
                continue
            if job and job.get('status') == 'queued':
                job.update(status='cancelled', cancel_reason='batch_' + control)
                job.pop('held', None)
            item.update(status='on_demand', stopped_by=control)
            for key in ('render_job_id', 'render_dispatch_claimed', 'render_dispatch_instance', 'error', 'error_code'):
                item.pop(key, None)
            dropped += 1
        generation['batch_outcome'] = {'kind': control, 'left': dropped, 'at': store.now()}
        if not running:
            _settle_stop(data)
        return running, batch_state(data)
    running, state = store.change(project_id, mutate)
    if control == 'cancelling':
        for job_id in running:
            jobs.request_render_stop(project_id, job_id)
    jobs.sync_project_completion(project_id)
    return state


def _settle_stop(data):
    """Close the batch once nothing renders any more: a partial result with clear counts."""
    from backend.services.studio import jobs
    generation = data['generation']
    control = generation.pop('batch_control', None)
    generation.pop('batch_control_at', None)
    outcome = generation.setdefault('batch_outcome', {'kind': control, 'left': 0})
    variants = data.get('output_variants', [])
    job_by_id = {job.get('job_id'): job for job in data.get('jobs', [])}
    # Same rule as batch_state: a file on the wrong canvas is not a ready file.
    outcome['ready'] = sum(1 for item in variants if item.get('status') == 'completed'
                           and not canvas_outdated(item, job_by_id.get(item.get('render_job_id'))))
    outcome['left'] = sum(1 for item in variants if item.get('stopped_by'))
    outcome['settled_at'] = store.now()
    jobs._finish_generation(data)
    if outcome['left'] and generation.get('status') == 'completed':
        generation['status'] = 'partial'


def after_render(data):
    """Called whenever a batch render settles: finish a pending stop when nothing runs any more."""
    generation = data.get('generation') if isinstance(data.get('generation'), dict) else {}
    if generation.get('batch_control') not in ('finishing', 'cancelling'):
        return
    if any(job.get('status') == 'running' for job in _batch_jobs(data)):
        return
    _settle_stop(data)


def finish_with_ready(project_id):
    return _stop_rest(project_id, 'finishing')


def cancel_rest(project_id):
    return _stop_rest(project_id, 'cancelling')


def remake_outdated(project_id):
    """Re-make every finished file whose canvas does not match its platform, in one command.

    Each file goes through jobs.refresh_variant (old file kept in export history). Not a button
    click per file: a paused batch holds them like any batch work. A repeated click finds nothing
    left to remake, so it starts nothing twice."""
    from backend.services.studio import jobs
    data = store.read(project_id)
    _require_batch(data)
    job_by_id = {job.get('job_id'): job for job in data.get('jobs', [])}
    targets = [item['id'] for item in data['output_variants'] if item.get('status') == 'completed'
               and canvas_outdated(item, job_by_id.get(item.get('render_job_id')))]
    started = 0
    for variant_id in targets:
        try:
            jobs.refresh_variant(project_id, variant_id, on_request=False)
            started += 1
        except jobs.UserFacingError:
            continue  # already started by a concurrent click: nothing to do
        except Exception:  # noqa: BLE001 - one stale version must not block the others
            jobs.logger.warning('Batch remake skipped variant %s', variant_id, exc_info=True)
    return {**batch_state(store.read(project_id)), 'remake_started': started}
