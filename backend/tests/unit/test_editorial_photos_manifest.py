"""The editorial photo list (BL-1.23, DEST-007): one openly licensed, credited photo per post."""

from __future__ import annotations

import re

import pytest

from app.modules.social.editorial_photos import credit, file_name, read_photos
from app.modules.social.seeding import read_document

pytestmark = pytest.mark.req("FEED-001", "DEST-007")

OPEN_LICENCES = re.compile(r"^(CC0|Public domain|CC BY(-SA)? [1-4]\.0( [a-z]{2})?)$")


def _post_keys() -> list[str]:
    keys: list[str] = []
    seen: dict[str, int] = {}
    for entry in read_document()["posts"]:
        index = seen.get(entry["destination"], 0)
        seen[entry["destination"]] = index + 1
        keys.append(f"{entry['destination']}#{index}")
    return keys


def test_every_editorial_post_has_exactly_one_photo() -> None:
    photos = [entry["post"] for entry in read_photos()["photos"]]
    assert sorted(photos) == sorted(_post_keys())
    assert len({file_name(post) for post in photos}) == len(photos)


@pytest.mark.parametrize("entry", read_photos()["photos"], ids=lambda e: e["post"])
def test_each_photo_is_openly_licensed_and_credited(entry: dict[str, str]) -> None:
    assert OPEN_LICENCES.match(entry["license"]), entry["license"]
    assert entry["page"].startswith("https://commons.wikimedia.org/wiki/File:")
    assert entry["download"].startswith("https://upload.wikimedia.org/wikipedia/commons/")
    assert entry["author"].strip()
    assert 10 <= len(entry["alt"]) <= 200
    credit(entry)  # fits MediaAttribution (lengths, URL)
