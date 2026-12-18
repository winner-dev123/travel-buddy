"""Development object storage kept in a directory (BL-1.08, docs/11): the API and the worker run
as separate processes, so they only see each other's uploads and variants through the disk."""

from __future__ import annotations

from pathlib import Path

import pytest
from starlette.testclient import TestClient

from app.core.time import SystemClock
from app.modules.media.storage import DiskBucket, LocalStorage

pytestmark = pytest.mark.req("POST-004")


def test_two_storages_on_one_directory_share_objects(tmp_path: Path) -> None:
    api = LocalStorage(base_url="http://api", clock=SystemClock(), directory=tmp_path)
    worker = LocalStorage(base_url="http://api", clock=SystemClock(), directory=tmp_path)

    worker.public["m/u1/a/1600.webp"] = (b"webp-bytes", "image/webp")

    assert api.public["m/u1/a/1600.webp"] == (b"webp-bytes", "image/webp")
    assert list(api.public) == ["m/u1/a/1600.webp"]
    assert len(api.public) == 1
    assert "m/u1/a/1600.webp" not in api.private

    response = TestClient(api.asgi_app()).get("/public/m/u1/a/1600.webp")
    assert response.status_code == 200
    assert response.content == b"webp-bytes"
    assert response.headers["content-type"] == "image/webp"


def test_deleting_and_missing_keys(tmp_path: Path) -> None:
    bucket = DiskBucket(tmp_path / "public")
    bucket["a"] = (b"1", "image/jpeg")

    assert bucket.pop("a", None) == (b"1", "image/jpeg")
    assert bucket.pop("a", None) is None
    assert bucket.get("missing") is None
    with pytest.raises(KeyError):
        del bucket["missing"]
    assert list((tmp_path / "public").iterdir()) == []


def test_keys_cannot_escape_the_directory(tmp_path: Path) -> None:
    bucket = DiskBucket(tmp_path / "public")
    bucket["../../outside.txt"] = (b"x", "text/plain")

    assert not (tmp_path / "outside.txt").exists()
    assert list(bucket) == ["../../outside.txt"]
    assert len(list((tmp_path / "public").iterdir())) == 2


def test_without_a_directory_objects_stay_in_memory(tmp_path: Path) -> None:
    storage = LocalStorage(base_url="http://api", clock=SystemClock())
    storage.public["k"] = (b"1", "image/webp")

    assert isinstance(storage.public, dict)
    assert list(tmp_path.iterdir()) == []
