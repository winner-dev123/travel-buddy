"""Staff authoring of guides and audio tours, tour narration and audio tour packages (BL-4.07,
BL-4.08; GUIDE-004, GUIDE-005, GUIDE-006, OFF-001, ADM-007, ADM-009)."""

from __future__ import annotations

import asyncio
import hashlib
import json
import uuid
from collections.abc import Iterator
from typing import Any
from urllib.parse import urlsplit

import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.modules.guides.offline import verify_manifest
from app.modules.guides.packages import build_tour_package
from app.modules.media.processing import process_mp3
from tests.contract_schemas import assert_matches_contract
from tests.integration.conftest import LiveApp, db_scalar
from tests.integration.test_billing import store  # noqa: F401 - dev billing app fixture
from tests.integration.test_destinations import catalog  # noqa: F401 - module-scoped fixture
from tests.integration.test_groups import _premium
from tests.integration.test_identity_flows import _auth
from tests.integration.test_media import _finalize, _request, _upload
from tests.integration.test_moderation import WHY, _admin, _staff
from tests.integration.test_offline_packages import _fetch, _manifest_key
from tests.integration.test_places import _document as _places_document
from tests.integration.test_places import _ingest, _place_id
from tests.integration.test_posts import _destination, _problem, _tick, _user
from tests.unit.test_media_processing import jpeg_with_gps
from tests.voice_clips import LOCATION, id3v2, narration_mp3, voice_clip

pytestmark = pytest.mark.integration

CREDIT = {"text": "Narrated by Ana Souza", "license": "Travel Buddy original"}
DEVICE = "device-tour-0001"


@pytest.fixture(autouse=True)
def _fresh(store: LiveApp) -> Iterator[None]:  # noqa: F811
    clear = (
        "WITH l AS (DELETE FROM offline_package_licenses RETURNING 1), "
        "o AS (DELETE FROM offline_packages RETURNING 1), "
        "s AS (DELETE FROM audio_tour_stops RETURNING 1), "
        "t AS (DELETE FROM audio_tours RETURNING 1), "
        "g AS (DELETE FROM destination_guides RETURNING 1), "
        "p AS (DELETE FROM places RETURNING 1), "
        "h AS (UPDATE destinations SET has_guides = false WHERE has_guides RETURNING 1) "
        "SELECT (SELECT count(*) FROM l) + (SELECT count(*) FROM o) + (SELECT count(*) FROM s) "
        "+ (SELECT count(*) FROM t) + (SELECT count(*) FROM g) + (SELECT count(*) FROM h) "
        "+ count(*) FROM p"
    )
    db_scalar(store.db_url, clear)
    yield
    db_scalar(store.db_url, clear)


def _narration(live: LiveApp, token: str, data: bytes, mime: str = "audio/mpeg") -> str:
    return _upload(live, token, data, purpose="editorial_audio", mime_type=mime, attribution=CREDIT)


def _ready(live: LiveApp, token: str, media_id: str) -> None:
    assert _finalize(live, token, media_id).status_code == 202
    _tick(live)


def _verify_rights(live: LiveApp, token: str, media_id: str) -> None:
    verified = live.client.post(
        f"/v1/admin/media/{media_id}/rights", headers=_admin(token), json={"verified": True}
    )
    assert verified.status_code == 200, verified.text


def _ok(response: Any, schema: str, status: int = 200) -> Any:
    assert response.status_code == status, response.text
    body = response.json()
    assert_matches_contract(body, schema)
    return body


def _codes(response: Any) -> list[tuple[str, str]]:
    _problem(response, 422, "validation_failed")
    return [(e["field"], e["code"]) for e in response.json()["errors"]]


def _audits(live: LiveApp, staff_id: str, resource_type: str) -> list[str]:
    """``action:justification`` of a staff member's audit entries, oldest first."""
    found = db_scalar(
        live.db_url,
        "SELECT string_agg(action || ':' || coalesce(metadata->>'justification', '-'), '|' "
        "ORDER BY occurred_at, id) FROM audit_logs WHERE resource_type = :t AND actor_id = :a",
        t=resource_type,
        a=uuid.UUID(staff_id),
    )
    return str(found or "").split("|")


@pytest.mark.req("GUIDE-005", "DEST-007")
def test_narration_is_uploaded_by_content_staff_kept_private_and_measured(
    store: LiveApp,  # noqa: F811
) -> None:
    staff, _ = _staff(store, "admin")
    member, _ = _user(store)
    moderator, _ = _staff(store, "moderator")
    data = narration_mp3(8, id3=id3v2(b"GEO " + LOCATION))
    body = {"purpose": "editorial_audio", "mime_type": "audio/mpeg", "attribution": CREDIT}
    _problem(_request(store, member, data, **body), 403, "forbidden")
    _problem(_request(store, moderator, data, **body), 403, "forbidden")
    missing = _request(store, staff, data, purpose="editorial_audio", mime_type="audio/mpeg")
    assert _codes(missing) == [("attribution", "required")]
    # Narration is audio; members' voice clips stay M4A.
    _problem(
        _request(store, staff, jpeg_with_gps(), purpose="editorial_audio", attribution=CREDIT),
        415,
        "unsupported_media_type",
    )
    _problem(
        _request(store, member, data, purpose="message", mime_type="audio/mpeg"),
        415,
        "unsupported_media_type",
    )
    _problem(
        _request(store, staff, data, **body, bytes=61 * 1024 * 1024),
        413,
        "payload_too_large",
    )

    media_id = _narration(store, staff, data)
    _ready(store, staff, media_id)
    asset = store.client.get(f"/v1/media/{media_id}", headers=_auth(staff))
    assert asset.status_code == 200, asset.text
    shown = asset.json()
    assert (shown["status"], shown["purpose"]) == ("ready", "editorial_audio")
    assert shown["duration_ms"] == process_mp3(data).duration_ms  # from the file itself
    assert shown["ref"]["kind"] == "audio"
    # Private storage: a short-lived signed link, never a public URL.
    assert "/_dev/storage/private/" in shown["ref"]["url"]
    stored = store.client.get(urlsplit(shown["ref"]["url"]).path)
    assert stored.status_code == 200
    assert stored.content == process_mp3(data).data
    assert LOCATION not in stored.content  # the ID3 tag is gone

    # Rights are verified like editorial images; the platform then owns the file.
    _verify_rights(store, staff, media_id)
    owner = db_scalar(
        store.db_url,
        "SELECT owner_id IS NULL FROM media_assets WHERE id = :m",
        m=uuid.UUID(media_id),
    )
    assert owner is True


@pytest.mark.req("GUIDE-004", "GUIDE-006", "ADM-007", "ADM-009")
def test_staff_draft_publish_version_and_unpublish_a_guide(store: LiveApp) -> None:  # noqa: F811
    staff, staff_id = _staff(store, "admin")
    member, _ = _user(store)
    moderator, _ = _staff(store, "moderator")
    lisbon = _destination(store, "portugal/lisbon")
    _problem(store.client.get("/v1/admin/guides", headers=_auth(member)), 403, "forbidden")
    _problem(store.client.get("/v1/admin/guides", headers=_auth(moderator)), 403, "forbidden")
    draft = {
        "destination_id": lisbon,
        "slug": "lisbon-by-tram",
        "locale": "en",
        "title": "Lisbon by tram",
        "content_license": "Travel Buddy original",
    }
    _problem(
        store.client.post("/v1/admin/guides", headers=_admin(staff, None), json=draft),
        400,
        "justification_required",
    )
    created = _ok(
        store.client.post("/v1/admin/guides", headers=_admin(staff), json=draft), "AdminGuide", 201
    )
    assert (created["status"], created["version"], created["published_at"]) == ("draft", 1, None)
    guide = created["id"]
    _problem(
        store.client.post("/v1/admin/guides", headers=_admin(staff), json=draft), 409, "conflict"
    )
    unknown = {**draft, "destination_id": str(uuid.uuid4()), "slug": "elsewhere"}
    _problem(
        store.client.post("/v1/admin/guides", headers=_admin(staff), json=unknown),
        404,
        "not_found",
    )

    publish = f"/v1/admin/guides/{guide}/publish"
    assert sorted(_codes(store.client.post(publish, headers=_admin(staff)))) == [
        ("sections", "sections_required"),
        ("summary", "summary_required"),
    ]
    edited = _ok(
        store.client.patch(
            f"/v1/admin/guides/{guide}",
            headers=_admin(staff),
            json={
                "summary": "The yellow trams up the hills.",
                "sections": [
                    {
                        "id": "route",
                        "heading": "Tram 28",
                        "body_markdown": "Board at Martim Moniz.",
                    },
                    {
                        "id": "faq",
                        "kind": "faq",
                        "heading": "Questions",
                        "faq_items": [{"question": "Tickets?", "answer_markdown": "On board."}],
                    },
                ],
            },
        ),
        "AdminGuide",
    )
    assert [s["kind"] for s in edited["sections"]] == ["prose", "faq"]
    bad_section = store.client.patch(
        f"/v1/admin/guides/{guide}",
        headers=_admin(staff),
        json={"sections": [{"id": "x", "heading": "Empty prose"}]},
    )
    _problem(bad_section, 422, "validation_failed")
    published = _ok(store.client.post(publish, headers=_admin(staff)), "AdminGuide")
    assert published["status"] == "published"
    assert published["published_at"] is not None
    listing = store.client.get(f"/v1/destinations/{lisbon}/guides").json()["data"]
    assert [g["title"] for g in listing] == ["Lisbon by tram"]
    assert store.client.get(f"/v1/destinations/{lisbon}").json()["has_guides"] is True
    # Published content is changed through a new version.
    _problem(
        store.client.patch(
            f"/v1/admin/guides/{guide}", headers=_admin(staff), json={"title": "Changed"}
        ),
        409,
        "conflict",
    )
    _problem(
        store.client.delete(f"/v1/admin/guides/{guide}", headers=_admin(staff)), 409, "conflict"
    )
    second = _ok(
        store.client.post(f"/v1/admin/guides/{guide}/versions", headers=_admin(staff)),
        "AdminGuide",
        201,
    )
    assert (second["version"], second["status"], second["sections"]) == (
        2,
        "draft",
        edited["sections"],
    )
    _problem(
        store.client.post(f"/v1/admin/guides/{guide}/versions", headers=_admin(staff)),
        409,
        "conflict",
    )
    store.client.patch(
        f"/v1/admin/guides/{second['id']}",
        headers=_admin(staff),
        json={"title": "Lisbon by tram, revised"},
    )
    _ok(
        store.client.post(f"/v1/admin/guides/{second['id']}/publish", headers=_admin(staff)),
        "AdminGuide",
    )
    first = _ok(store.client.get(f"/v1/admin/guides/{guide}", headers=_auth(staff)), "AdminGuide")
    assert first["status"] == "retired"
    listing = store.client.get(f"/v1/destinations/{lisbon}/guides").json()["data"]
    assert [(g["title"], g["version"]) for g in listing] == [("Lisbon by tram, revised", 2)]
    everything = _ok(
        store.client.get(
            "/v1/admin/guides", headers=_auth(staff), params={"destination_id": lisbon}
        ),
        "AdminGuideList",
    )
    assert sorted((g["version"], g["status"]) for g in everything["data"]) == [
        (1, "retired"),
        (2, "published"),
    ]

    unpublished = _ok(
        store.client.post(f"/v1/admin/guides/{second['id']}/unpublish", headers=_admin(staff)),
        "AdminGuide",
    )
    assert unpublished["status"] == "retired"
    assert store.client.get(f"/v1/destinations/{lisbon}/guides").json()["data"] == []
    assert store.client.get(f"/v1/destinations/{lisbon}").json()["has_guides"] is False
    third = store.client.post(f"/v1/admin/guides/{second['id']}/versions", headers=_admin(staff))
    assert third.json()["version"] == 3
    deleted = store.client.delete(f"/v1/admin/guides/{third.json()['id']}", headers=_admin(staff))
    assert deleted.status_code == 204
    _problem(
        store.client.get(f"/v1/admin/guides/{third.json()['id']}", headers=_auth(staff)),
        404,
        "not_found",
    )

    audits = _audits(store, staff_id, "guide")
    actions = [entry.split(":")[0] for entry in audits]
    assert actions.count("guide.published") == 2
    assert {
        "guide.created",
        "guide.updated",
        "guide.version_created",
        "guide.unpublished",
        "guide.deleted",
    } <= set(actions)
    assert all(entry.endswith(f":{WHY}") for entry in audits)


def _build(live: LiveApp, destination: str, locale: str = "en") -> tuple[str, int] | None:
    storage = live.client.app.state.media_storage  # type: ignore[attr-defined]

    async def run() -> tuple[str, int] | None:
        engine = create_async_engine(live.db_url)
        try:
            async with async_sessionmaker(engine)() as session, session.begin():
                package = await build_tour_package(
                    session,
                    storage,
                    destination_id=uuid.UUID(destination),
                    locale=locale,
                    now=live.clock.now(),
                )
                return None if package is None else (str(package.id), package.version)
        finally:
            await engine.dispose()

    return asyncio.run(run())


@pytest.mark.req("GUIDE-005", "GUIDE-004", "OFF-001", "ADM-007", "ADM-009")
def test_staff_build_publish_play_and_package_an_audio_tour(store: LiveApp) -> None:  # noqa: F811
    _ingest(store, _places_document())
    staff, staff_id = _staff(store, "admin")
    lisbon = _destination(store, "portugal/lisbon")
    tower, monastery = _place_id(store, "belem-tower"), _place_id(store, "gulbenkian")
    created = _ok(
        store.client.post(
            "/v1/admin/audio-tours",
            headers=_admin(staff),
            json={
                "destination_id": lisbon,
                "slug": "belem-walk",
                "locale": "en",
                "title": "Belém by the river",
                "description": "Monuments of the Age of Discovery.",
                "tier": "premium",
                "content_license": "Travel Buddy original",
            },
        ),
        "AdminAudioTour",
        201,
    )
    tour = created["id"]
    assert (created["status"], created["stops"]) == ("draft", [])
    stops_url = f"/v1/admin/audio-tours/{tour}/stops"

    def stops(*items: dict[str, Any]) -> Any:
        return store.client.put(stops_url, headers=_admin(staff), json={"stops": list(items)})

    photo = _upload(store, staff, jpeg_with_gps(), purpose="post")
    assert _codes(stops({"place_id": str(uuid.uuid4()), "title": "Nowhere"})) == [
        ("stops/0/place_id", "unknown_place")
    ]
    assert _codes(stops({"place_id": tower, "title": "Tower", "audio_media_id": photo})) == [
        ("stops/0/audio_media_id", "not_editorial_audio")
    ]
    # Geofences stay within what phone GPS can tell apart.
    _problem(
        stops({"place_id": tower, "title": "Tower", "trigger_radius_m": 10}),
        422,
        "validation_failed",
    )
    _problem(
        stops({"place_id": tower, "title": "Tower", "trigger_radius_m": 900}),
        422,
        "validation_failed",
    )

    first_audio = _narration(store, staff, narration_mp3(30))
    laid_out = _ok(
        stops(
            {
                "place_id": tower,
                "title": "The tower",
                "transcript": "Built to guard the river.",
                "audio_media_id": first_audio,
                "trigger_radius_m": 40,
            },
            {"place_id": monastery, "title": "The monastery"},
        ),
        "AdminAudioTour",
    )
    assert [(s["sort_order"], s["title"], s["trigger_radius_m"]) for s in laid_out["stops"]] == [
        (0, "The tower", 40),
        (1, "The monastery", 50),
    ]
    assert laid_out["stops"][0]["audio"]["status"] == "pending_upload"
    assert laid_out["stops"][1]["audio"] is None

    publish = f"/v1/admin/audio-tours/{tour}/publish"
    assert _codes(store.client.post(publish, headers=_admin(staff))) == [
        ("stops/0", "audio_not_ready"),
        ("stops/1", "audio_missing"),
    ]
    _ready(store, staff, first_audio)
    second_data = voice_clip(95, with_location=True)
    second_audio = _narration(store, staff, second_data, "audio/mp4")
    _ready(store, staff, second_audio)
    ready = _ok(
        stops(
            {"place_id": tower, "title": "The tower", "audio_media_id": first_audio},
            {"place_id": monastery, "title": "The monastery", "audio_media_id": second_audio},
        ),
        "AdminAudioTour",
    )
    assert [s["audio"]["status"] for s in ready["stops"]] == ["ready", "ready"]
    assert ready["stops"][1]["duration_s"] == 95  # from the file
    assert "/_dev/storage/private/" in ready["stops"][0]["audio"]["ref"]["url"]  # staff listen
    assert _codes(store.client.post(publish, headers=_admin(staff))) == [
        ("stops/0", "rights_not_verified"),
        ("stops/1", "rights_not_verified"),
    ]
    _verify_rights(store, staff, first_audio)
    _verify_rights(store, staff, second_audio)
    published = _ok(store.client.post(publish, headers=_admin(staff)), "AdminAudioTour")
    assert published["status"] == "published"
    assert published["total_duration_s"] == sum(s["duration_s"] for s in published["stops"])
    _problem(stops(), 409, "conflict")  # published: start a new version to change it

    # Travellers: listed for everyone, played by entitled ones through signed links.
    [summary] = store.client.get(f"/v1/destinations/{lisbon}/audio-tours").json()["data"]
    assert (summary["id"], summary["stop_count"]) == (tour, 2)
    member, _ = _user(store)
    _problem(
        store.client.get(f"/v1/audio-tours/{tour}", headers=_auth(member)),
        403,
        "entitlement_required",
    )
    premium, _, _ = _premium(store)
    played = _ok(store.client.get(f"/v1/audio-tours/{tour}", headers=_auth(premium)), "AudioTour")
    assert [s["place"]["id"] for s in played["stops"]] == [tower, monastery]
    audio = store.client.get(urlsplit(played["stops"][0]["audio"]["url"]).path)
    assert audio.status_code == 200
    assert audio.content == process_mp3(narration_mp3(30)).data

    # Offline: the audio tour package carries every narration file, checked by the manifest.
    built = _build(store, lisbon)
    assert built is not None
    package_id, version = built
    assert _build(store, lisbon) == (package_id, version)  # unchanged: same version
    [package] = [
        p
        for p in store.client.get(
            f"/v1/destinations/{lisbon}/offline-packages", headers=_auth(premium)
        ).json()["data"]
        if p["kind"] == "audio_tour"
    ]
    assert (package["id"], package["tier"], package["entitled"]) == (package_id, "premium", True)
    granted = store.client.post(
        f"/v1/offline-packages/{package_id}/licenses",
        headers=_auth(premium),
        json={"device_id": DEVICE},
    )
    assert granted.status_code == 201, granted.text
    manifest = granted.json()["manifest"]
    assert verify_manifest(manifest, _manifest_key(store))
    files = {entry["path"]: entry for entry in manifest["files"]}
    stop_ids = [s["id"] for s in played["stops"]]
    assert set(files) == {
        "index.json",
        "tour-belem-walk.json",
        f"audio-{stop_ids[0]}.mp3",
        f"audio-{stop_ids[1]}.m4a",
    }
    assert files[f"audio-{stop_ids[1]}.m4a"]["content_type"] == "audio/mp4"
    contents = {}
    for path, entry in files.items():
        response = _fetch(store, granted.json()["download"]["base_url"], path)
        assert response.status_code == 200, path
        assert hashlib.sha256(response.content).hexdigest() == entry["sha256"]
        assert len(response.content) == entry["bytes"]
        contents[path] = response.content
    index = json.loads(contents["index.json"])
    assert index["tours"] == [
        {"id": tour, "title": "Belém by the river", "file": "tour-belem-walk.json"}
    ]
    document = json.loads(contents["tour-belem-walk.json"])
    assert [s["audio_file"] for s in document["stops"]] == [
        f"audio-{stop_ids[0]}.mp3",
        f"audio-{stop_ids[1]}.m4a",
    ]
    assert all(s["audio"]["url"] is None for s in document["stops"])  # no expiring links
    assert LOCATION not in contents[f"audio-{stop_ids[1]}.m4a"]  # recorder metadata blanked

    # A new version copies the stops; publishing it retires the first.
    second = _ok(
        store.client.post(f"/v1/admin/audio-tours/{tour}/versions", headers=_admin(staff)),
        "AdminAudioTour",
        201,
    )
    assert (second["version"], len(second["stops"])) == (2, 2)
    _ok(
        store.client.patch(
            f"/v1/admin/audio-tours/{second['id']}",
            headers=_admin(staff),
            json={"title": "Belém, revised"},
        ),
        "AdminAudioTour",
    )
    _ok(
        store.client.post(f"/v1/admin/audio-tours/{second['id']}/publish", headers=_admin(staff)),
        "AdminAudioTour",
    )
    old = store.client.get(f"/v1/admin/audio-tours/{tour}", headers=_auth(staff)).json()
    assert old["status"] == "retired"
    rebuilt = _build(store, lisbon)
    assert rebuilt is not None
    assert rebuilt[1] == version + 1
    _ok(
        store.client.post(f"/v1/admin/audio-tours/{second['id']}/unpublish", headers=_admin(staff)),
        "AdminAudioTour",
    )
    assert store.client.get(f"/v1/destinations/{lisbon}/audio-tours").json()["data"] == []
    assert _build(store, lisbon) is None

    actions = [entry.split(":")[0] for entry in _audits(store, staff_id, "audio_tour")]
    assert {
        "audio_tour.created",
        "audio_tour.stops_updated",
        "audio_tour.published",
        "audio_tour.version_created",
        "audio_tour.updated",
        "audio_tour.unpublished",
    } <= set(actions)
    listed = _ok(
        store.client.get(
            "/v1/admin/audio-tours", headers=_auth(staff), params={"status": "retired"}
        ),
        "AdminAudioTourList",
    )
    assert {t["version"] for t in listed["data"]} == {1, 2}


def test_draft_tours_can_be_discarded_but_published_ones_cannot(
    store: LiveApp,  # noqa: F811
) -> None:
    staff, staff_id = _staff(store, "admin")
    lisbon = _destination(store, "portugal/lisbon")
    created = store.client.post(
        "/v1/admin/audio-tours",
        headers=_admin(staff),
        json={
            "destination_id": lisbon,
            "slug": "alfama",
            "locale": "pt-BR",
            "title": "Alfama",
            "content_license": "Travel Buddy original",
            "guide_id": str(uuid.uuid4()),
        },
    )
    assert _codes(created) == [("guide_id", "unknown_guide")]
    created = store.client.post(
        "/v1/admin/audio-tours",
        headers=_admin(staff),
        json={
            "destination_id": lisbon,
            "slug": "alfama",
            "locale": "pt-BR",
            "title": "Alfama",
            "content_license": "Travel Buddy original",
            "tier": "purchasable",
        },
    )
    tour = created.json()["id"]
    assert sorted(
        _codes(store.client.post(f"/v1/admin/audio-tours/{tour}/publish", headers=_admin(staff)))
    ) == [
        ("description", "description_required"),
        ("product_id", "product_required"),
        ("stops", "stops_required"),
    ]
    _problem(
        store.client.post(f"/v1/admin/audio-tours/{tour}/unpublish", headers=_admin(staff)),
        409,
        "conflict",
    )
    deleted = store.client.delete(f"/v1/admin/audio-tours/{tour}", headers=_admin(staff))
    assert deleted.status_code == 204
    assert db_scalar(store.db_url, "SELECT count(*) FROM audio_tours") == 0
    assert _audits(store, staff_id, "audio_tour")[-1].startswith("audio_tour.deleted")
