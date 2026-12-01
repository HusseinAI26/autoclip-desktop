import io
import subprocess

from PIL import Image

from backend.services.studio import media_library, render
from backend.services.studio.models import Draft, MediaLayer, Scene
from backend.tests.test_studio import client, root, source  # noqa: F401


def test_media_import_relink_and_export(client, source, root, tmp_path, monkeypatch):
    monkeypatch.delenv('PEXELS_API_KEY', raising=False)
    url = '/studio/p1/media'
    assert client.get(url + '/providers/pexels', params={'q': 'mountains'}).status_code == 503

    def upload(name, data):
        response = client.post(url, files={'media': (name, data)}, data={'relative_path': 'Assets/' + name})
        assert response.status_code == 200, response.text
        return response.json()

    image = io.BytesIO()
    Image.new('RGB', (160, 160), (245, 10, 10)).save(image, 'PNG')
    original = source.read_bytes()
    overlay = upload('brand.png', image.getvalue())
    tone = tmp_path / 'sound.wav'
    subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=1200:duration=1', str(tone)], check=True)
    sound = upload('sound.wav', tone.read_bytes())
    assert overlay['relative_path'] == 'Assets/brand.png'
    assert sound['duration'] == 1
    assert client.patch(url + '/' + sound['id'], json={'favorite': True, 'notes': 'Test tone'}).json()['favorite']

    item_url = url + '/' + overlay['id']
    _, path = media_library.resolve('p1', overlay['id'])
    path.rename(tmp_path / 'moved.png')
    assert client.get(item_url + '/file').status_code == 404
    assert any(item['id'] == overlay['id'] and item['missing'] for item in client.get(url).json())
    assert client.post(item_url + '/relink', files={'media': ('brand.png', b'wrong')}).status_code == 422
    result = client.post(item_url + '/relink', files={'media': ('moved.png', (tmp_path / 'moved.png').read_bytes())})
    assert result.status_code == 200 and result.json()['id'] == overlay['id'] and not result.json()['missing']
    assert client.get(item_url + '/file', headers={'Range': 'bytes=0-7'}).status_code == 206

    draft = Draft(id='media', title='Media proof', subtitles=False, scenes=[Scene(id='first', start=.2, end=2.2)],
                  media_layers=[
                      MediaLayer(id='1' * 32, asset_id=overlay['id'], role='broll', start=.4, duration=.8),
                      MediaLayer(id='3' * 32, asset_id=overlay['id'], role='logo', start=1.3, duration=.5),
                      MediaLayer(id='2' * 32, asset_id=sound['id'], role='sound', start=.6, duration=.8, gain=.8, fade=.1),
                  ])
    render.render_draft('p1', source, draft, 'm10-composite', lambda _: None)
    output = root / 'output' / 'studio' / 'm10-composite.mp4'
    frame = subprocess.check_output(['ffmpeg', '-v', 'error', '-ss', '0.8', '-i', str(output),
                                     '-frames:v', '1', '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
    assert frame[0] > 210 and max(frame[1:]) < 40
    logo = subprocess.check_output(['ffmpeg', '-v', 'error', '-ss', '1.5', '-i', str(output),
                                   '-frames:v', '1', '-vf', 'crop=4:4:284:24,scale=1:1',
                                   '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
    assert logo[0] > 210 and max(logo[1:]) < 40
    import array
    import math
    def strength(at, frequency):
        pcm = array.array('h', subprocess.check_output(['ffmpeg', '-v', 'error', '-ss', str(at), '-i', str(output),
                           '-vn', '-t', '0.1', '-ac', '1', '-ar', '48000', '-f', 's16le', '-']))
        return abs(sum(value * math.sin(i * math.tau * frequency / 48000) for i, value in enumerate(pcm))) / len(pcm)
    assert min(strength(at, 440) for at in (.2, .8, 1.6)) > 100
    assert strength(.8, 1200) > 100
    assert strength(.2, 1200) < 35 and strength(1.6, 1200) < 35
    assert source.read_bytes() == original


def test_provider_search_and_import_keep_license_and_isolate_credentials(client, root, source, monkeypatch):
    import httpx
    from backend.services.studio import media_providers

    original_client = httpx.Client
    monkeypatch.setenv('PEXELS_API_KEY', 'test-key')
    video = {'id': 12, 'url': 'https://www.pexels.com/video/fixture-12/', 'duration': 2,
             'user': {'name': 'Fixture artist'}, 'video_files': [
                 {'link': 'https://videos.pexels.com/fixture.mp4', 'file_type': 'video/mp4',
                  'width': 640, 'height': 360},
             ]}
    audio = {'ns': 6, 'pageid': 34, 'title': 'File:Example.ogg', 'imageinfo': [{
        'descriptionurl': 'https://commons.wikimedia.org/wiki/File:Example.ogg',
        'url': 'https://upload.wikimedia.org/wikipedia/commons/Example.ogg', 'mime': 'audio/ogg',
        'size': 12345, 'extmetadata': {
            'Artist': {'value': '<a>Audio author</a>'}, 'LicenseShortName': {'value': 'CC BY 4.0'},
            'LicenseUrl': {'value': 'https://creativecommons.org/licenses/by/4.0/'},
        },
    }]}
    mp4 = source.read_bytes()

    def provider(request):
        assert request.url.host in ('api.pexels.com', 'videos.pexels.com', 'commons.wikimedia.org')
        if request.url.host == 'api.pexels.com':
            assert request.headers['Authorization'] == 'test-key'
            return httpx.Response(200, json={'videos': [video]} if request.url.path.endswith('/search') else video)
        assert 'Authorization' not in request.headers
        if request.url.host == 'videos.pexels.com':
            return httpx.Response(200, content=mp4)
        return httpx.Response(200, json={'query': {'pages': [audio]}})

    # Keep the FastAPI TestClient intact and simulate just the outgoing provider requests.
    monkeypatch.setattr(media_providers.httpx, 'Client', lambda **kwargs:
                        original_client(transport=httpx.MockTransport(provider), **kwargs))
    base = '/studio/p1/media/providers/'
    result = client.get(base + 'pexels', params={'q': 'nature'})
    assert result.status_code == 200 and result.json()[0]['credit'] == 'Fixture artist'
    imported = client.post(base + 'pexels/12')
    assert imported.status_code == 200, imported.text
    assert imported.json()['license_url'] == media_providers.LICENSE
    assert client.patch('/studio/p1/media/' + imported.json()['id'],
                        json={'license_label': 'made up'}).status_code == 422
    result = client.get(base + 'commons', params={'q': 'piano'})
    assert result.status_code == 200 and result.json()[0]['credit'] == 'Audio author'
    assert result.json()[0]['license_label'] == 'CC BY 4.0'
