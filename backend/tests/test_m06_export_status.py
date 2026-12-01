from backend.services.studio import jobs, store
from backend.tests.test_studio import client, root, source  # noqa: F401


def test_cancel_queued_export_preserves_completed_video_and_skips_worker(client, source, monkeypatch):
    queued = []

    class Deferred:
        def submit(self, function, *args, **kwargs):
            kwargs.pop('_io_receipt', None)
            queued.append((function, args, kwargs))

    monkeypatch.setattr(jobs, 'render_executor', Deferred())
    def must_not_render(*args, **kwargs):
        raise AssertionError('Cancelled work reached rendering')
    monkeypatch.setattr(jobs, 'render_draft', must_not_render)
    draft = client.post('/studio/p1/drafts', json={'title': 'Export test', 'clip_ids': ['c1']}).json()
    export_url = f"/studio/p1/drafts/{draft['id']}/export"
    job = client.post(export_url).json()
    job_id = job['job_id']
    def seed(data):
        queued_snapshot = next(item for item in data['jobs'] if item['job_id'] == job_id)
        for identifier, status in [('finished', 'completed'), ('running', 'running'), ('broken', 'failed')]:
            data['jobs'].append({**queued_snapshot, 'job_id': identifier, 'status': status})
    store.change('p1', seed)
    folder = store.directory('p1') / 'output' / 'studio'
    folder.mkdir(parents=True, exist_ok=True)
    (folder / 'finished.mp4').write_bytes(source.read_bytes())
    base = '/studio/p1/exports'
    assert client.post(f'{base}/running/cancel').status_code == 409
    assert client.post(f'{base}/missing/cancel').status_code == 404
    assert client.post(f'{base}/{job_id}/cancel').status_code == 204
    assert client.post(f'{base}/{job_id}/cancel').status_code == 204
    worker, args, kwargs = queued.pop()
    worker(*args, **kwargs)
    state = {item['job_id']: item['status'] for item in client.get('/studio/p1').json()['jobs']}
    assert state == {job_id: 'cancelled', 'finished': 'completed', 'running': 'running', 'broken': 'failed'}
    assert client.get(f'{base}/{job_id}/video').status_code == 409
    assert client.get(f'{base}/broken/video').status_code == 409
    assert client.get(f'{base}/finished/video').content == source.read_bytes()


def test_cancel_active_screening_run_is_scoped_idempotent_and_terminal(client):
    for phase in ('screening', 'production'):
        run_id = f'm06-{phase}-run'
        def seed(data):
            data['analysis'] = {'run_id': run_id, 'status': 'running', 'phase': phase, 'instance': store.INSTANCE, 'created_at': store.now()}
        store.change('p1', seed)
        active = store.read('p1')['analysis']
        assert (active['run_id'], active['status'], active['phase']) == (run_id, 'running', phase)

        response = client.post('/studio/p1/cancel', params={'run_id': run_id})
        assert response.status_code == 200, response.text
        assert response.json() == {'status': 'cancelling'}
        assert client.post('/studio/p1/cancel', params={'run_id': run_id}).json() == {'status': 'cancelling'}
        assert client.post('/studio/p1/cancel', params={'run_id': 'stale-run'}).status_code == 409

        try:
            jobs._check_run_cancelled('p1', run_id)
        except jobs.RunCancelled:
            pass
        else:
            raise AssertionError('The worker checkpoint did not observe cancellation')
        jobs._settle_cancelled_run('p1', run_id)
        assert client.get('/studio/p1').json()['analysis']['status'] == 'cancelled'


def test_cancel_active_run_rejects_rendering_and_completed_runs(client):
    def seed(data):
        data['analysis'] = {'run_id': 'render-run', 'status': 'running', 'phase': 'rendering'}
    store.change('p1', seed)
    assert client.post('/studio/p1/cancel', params={'run_id': 'render-run'}).status_code == 409
    def complete(data):
        data['analysis'].update(status='completed', phase='production')
    store.change('p1', complete)
    assert client.post('/studio/p1/cancel', params={'run_id': 'render-run'}).status_code == 409

