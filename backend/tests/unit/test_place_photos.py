"""Which Commons files become place and destination photos, and how they are credited
(DEST-003, DEST-007, ADR-0038)."""

from __future__ import annotations

from typing import Any

import pytest

from app.modules.destinations.place_photos import (
    credit_name,
    is_wikidata_id,
    photo_from_page,
    pick_photos,
    plain_text,
    small_url,
    user_agent,
    wikidata_id,
)

THUMB = "https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Bemposta.jpg/1280px-Bemposta.jpg"


def page(title: str = "File:Bemposta.jpg", **overrides: Any) -> dict[str, Any]:
    meta = {
        "Artist": {"value": '<a href="//commons.wikimedia.org/wiki/User:G">G&amp;G</a>'},
        "LicenseShortName": {"value": "CC BY-SA 4.0"},
        "ImageDescription": {"value": "<p>The palace,\n seen from the square</p>"},
    }
    meta.update(overrides.pop("meta", {}))
    info = {
        "mime": "image/jpeg",
        "width": 4000,
        "height": 3000,
        "thumburl": THUMB + "?utm_source=commons.wikimedia.org&utm_campaign=imageinfo",
        "thumbwidth": 1280,
        "thumbheight": 960,
        "url": "https://upload.wikimedia.org/wikipedia/commons/a/ab/Bemposta.jpg",
        "descriptionurl": "https://commons.wikimedia.org/wiki/File:Bemposta.jpg",
        "extmetadata": meta,
    }
    info.update(overrides)
    return {"title": title, "imageinfo": [info]}


def test_a_photo_keeps_its_author_licence_page_and_caption_as_plain_text() -> None:
    photo = photo_from_page(page())
    assert photo is not None
    assert photo.author == "G&G"
    assert photo.license == "CC BY-SA 4.0"
    assert photo.page_url == "https://commons.wikimedia.org/wiki/File:Bemposta.jpg"
    assert photo.description == "The palace, seen from the square"
    # Wikimedia's tracking parameters are dropped; the small size is a standard thumbnail step.
    assert photo.url == THUMB
    assert photo.thumb_url.endswith("/330px-Bemposta.jpg")
    assert (photo.width, photo.height) == (1280, 960)


@pytest.mark.parametrize(
    "overrides",
    [
        {"mime": "image/png"},  # logos, coats of arms
        {"mime": "image/svg+xml"},  # maps, plans
        {"width": 500},  # too small to show
        {"thumburl": "https://example.org/x.jpg", "url": "https://example.org/x.jpg"},
        {"descriptionurl": "https://example.org/File:x"},
        {"meta": {"LicenseShortName": {"value": "GFDL"}}},
        {"meta": {"LicenseShortName": {"value": "Fair use"}}},
        {"meta": {"Artist": {"value": ""}}},  # CC BY needs someone to credit
    ],
)
def test_files_that_are_not_free_photos_with_a_credit_are_skipped(
    overrides: dict[str, Any],
) -> None:
    assert photo_from_page(page(**overrides)) is None


def test_resized_copies_come_from_the_thumbnail_host() -> None:
    # Commons now serves resized images from thumb.wikimedia.org (seen 2026-12).
    thumb = THUMB.replace("upload.wikimedia.org", "thumb.wikimedia.org")
    photo = photo_from_page(page(thumburl=thumb + "?utm_source=x"))
    assert photo is not None
    assert photo.url == thumb
    assert photo.thumb_url == thumb.replace("/1280px-", "/330px-")


def test_the_items_own_image_may_be_a_png() -> None:
    # Wikidata editors pick it to show the item (Lisbon's is a PNG photo); in a category, PNGs
    # are mostly coats of arms.
    assert photo_from_page(page(mime="image/png"), lead=True) is not None
    assert photo_from_page(page(mime="image/svg+xml"), lead=True) is None


@pytest.mark.parametrize(
    ("artist", "credited"),
    [
        (
            "Filipe Rocha,user:sacavem (pt) http://pt.wikipedia.org/wiki/Usu%C3%A1rio:Sacavem",
            "Filipe Rocha",
        ),
        ("Tony Hisgett from Birmingham, UK", "Tony Hisgett from Birmingham, UK"),
        ("Pedro (pt) / http://example.org/pedro", "Pedro"),
        ("User:Sacavem", "User:Sacavem"),  # nothing else to credit: keep what was given
    ],
)
def test_credits_name_the_author_without_wiki_markup(artist: str, credited: str) -> None:
    assert credit_name(artist) == credited
    photo = photo_from_page(page(meta={"Artist": {"value": artist}}))
    assert photo is not None
    assert photo.author == credited


def test_public_domain_photos_need_no_author() -> None:
    photo = photo_from_page(
        page(meta={"Artist": {"value": ""}, "LicenseShortName": {"value": "Public domain"}})
    )
    assert photo is not None
    assert photo.author == "Unknown author"


def test_the_items_own_image_comes_first_and_each_file_once() -> None:
    lead = [page("File:Lead.jpg")]
    category = [page("File:A.jpg"), page("File:Lead.jpg"), page("File:B.png", mime="image/png")]
    photos = pick_photos(lead, category, limit=12)
    assert [p.file_title for p in photos] == ["File:Lead.jpg", "File:A.jpg"]
    png_lead = pick_photos([page("File:Lead.png", mime="image/png")], category, limit=12)
    assert [p.file_title for p in png_lead] == ["File:Lead.png", "File:A.jpg", "File:Lead.jpg"]
    assert len(pick_photos(lead, category, limit=1)) == 1


def test_helpers() -> None:
    assert plain_text("<b>x</b>" * 100, limit=10) == "x x x x x…"
    original = "https://upload.wikimedia.org/wikipedia/commons/a/ab/Bemposta%2C_01.jpg"
    # Commons serves an original no wider than the asked size as it is; its thumbnail is built.
    assert small_url(original, 1280) == (
        "https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Bemposta%2C_01.jpg/"
        "330px-Bemposta%2C_01.jpg"
    )
    assert small_url(original, 300) == original
    assert small_url("https://upload.wikimedia.org/other/x.jpg", 1280).endswith("/other/x.jpg")
    assert wikidata_id("wikidata", "Q4885138", {}) == "Q4885138"
    assert wikidata_id("osm", "node/1", {"wikidata": "Q42"}) == "Q42"
    assert wikidata_id("osm", "node/1", {"wikidata": "42; drop"}) is None
    assert is_wikidata_id("Q597")
    assert not is_wikidata_id("Q0")
    assert not is_wikidata_id(None)
    assert not is_wikidata_id("q597")
    # Wikimedia's robot policy wants a contact in the User-Agent.
    assert "(https://example.org)" in user_agent("https://example.org")
