"""Run generation contract checks with the desktop Python and isolated data."""
import argparse
import os
from pathlib import Path
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


class LocalSelection:
    """The restricted runner cannot create the sockets required by asyncio."""

    def pytest_collection_modifyitems(self, config, items):
        selected, deferred = [], []
        for item in items:
            needs_loop = item.name in {
                'test_pipeline_reports_the_cap_as_a_failed_timeout',
                'test_content_pipeline_stops_before_llm_and_transcription',
                'test_await_inspect_same_url_singleflight',
                'test_await_inspect_different_urls_parallel',
            }
            if 'client' in item.fixturenames or needs_loop:
                deferred.append(item)
            else:
                selected.append(item)
        items[:] = selected
        config.hook.pytest_deselected(items=deferred)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--without-http', action='store_true')
    parser.add_argument('--source-preview', action='store_true')
    parser.add_argument('--report', required=True)
    args = parser.parse_args()
    report = Path(args.report).resolve()
    report.parent.mkdir(parents=True, exist_ok=True)
    os.chdir(ROOT)
    ffmpeg = ROOT / 'src-tauri' / 'resources' / 'ffmpeg'
    os.environ['PATH'] = str(ffmpeg) + os.pathsep + os.environ.get('PATH', '')
    os.environ['PYTEST_DISABLE_PLUGIN_AUTOLOAD'] = '1'
    import pytest

    with tempfile.TemporaryDirectory(prefix='autoclip-generation-check-') as folder:
        os.environ['AUTOCLIP_DATA_DIR'] = folder
        Path(folder, 'privacy.json').write_text('{"analytics":false,"crash_reports":false}', encoding='utf-8')
        tests = [
            'backend/tests/test_generation_options.py',
            'backend/tests/test_job_budget.py',
            'backend/tests/test_quality.py',
            'backend/tests/test_studio_planning.py',
            'backend/tests/test_media_precheck.py',
        ]
        if args.source_preview:
            tests = ['backend/tests/test_generation_source.py', 'backend/tests/test_inspect_url.py']
        try:
            return pytest.main([
                '-c', 'backend/pytest.ini', '-o', 'addopts=', '-vv', '-s', '--tb=short',
                f'--junitxml={report}', *tests,
            ], plugins=[LocalSelection()] if args.without_http else [])
        finally:
            # Release the isolated SQLite connection before Windows temp cleanup.
            progress = sys.modules.get('backend.services.simple_progress')
            if progress and isinstance(progress.store, progress.SqliteProgressStore):
                progress.store._conn.close()


if __name__ == '__main__':
    raise SystemExit(main())
