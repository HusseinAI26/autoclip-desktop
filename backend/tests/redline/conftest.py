"""Offline red-line tests never use a developer's settings or telemetry."""
import socket
from threading import local

import pytest


@pytest.fixture(autouse=True)
def redline_isolation(tmp_path, monkeypatch):
    monkeypatch.setenv("AUTOCLIP_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("AUTOCLIP_APP_DIR", str(tmp_path))
    monkeypatch.setenv("LOG_FILE", str(tmp_path / "redline.log"))
    (tmp_path / "privacy.json").write_text(
        '{"analytics":false,"crash_reports":false}', encoding="utf-8")

    original_connect = socket.socket.connect
    original_socketpair = socket.socketpair
    internal = local()

    def socketpair(*args, **kwargs):
        # Windows implements socketpair with a private loopback connection.
        # Limit the exception to the thread and lifetime of the stdlib call.
        internal.socketpair = True
        try:
            return original_socketpair(*args, **kwargs)
        finally:
            internal.socketpair = False

    def connect(sock, address):
        if getattr(internal, "socketpair", False):
            return original_connect(sock, address)
        return offline()

    def offline(*args, **kwargs):
        raise AssertionError("red-line tests must not open network connections")

    monkeypatch.setattr(socket, "socketpair", socketpair)
    monkeypatch.setattr(socket.socket, "connect", connect)
    monkeypatch.setattr(socket.socket, "connect_ex", offline)
