"""Photos of places and destinations from Wikimedia Commons (DEST-003, DEST-007, ADR-0038).

Every catalogued place comes from Wikidata (ADR-0035), and so does every catalogue destination's
item, so their photos come from the item's image (P18) and, for places, the files of its Commons
category (P373). Only freely licensed photos are kept (public domain, CC0, CC BY, CC BY-SA), each
with its author, licence and file page, and only image files hosted by Wikimedia
(``upload.wikimedia.org``, and ``thumb.wikimedia.org`` for resized copies). The app loads them
through the API (``download``), as Android's image loader can't name itself as Wikimedia asks: the
API fetches the file, so the traveller's address never reaches Wikimedia.

Wikimedia asks API clients to name themselves with a contact (https://w.wiki/4wJS): without
``WIKIMEDIA_CONTACT`` the source is off and places have no photos.
"""

from __future__ import annotations

import html
import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from typing import Any, Final, Protocol

import httpx

WIKIDATA_API: Final = "https://www.wikidata.org/w/api.php"
COMMONS_API: Final = "https://commons.wikimedia.org/w/api.php"
UPLOAD_HOST: Final = "https://upload.wikimedia.org/"
THUMB_HOST: Final = "https://thumb.wikimedia.org/"
_FILE_HOSTS: Final = (UPLOAD_HOST, THUMB_HOST)
PHOTO_LIMIT: Final = 12
# Commons serves thumbnails in fixed steps; these two are standard ones.
LARGE_WIDTH: Final = 1280
SMALL_WIDTH: Final = 330
MIN_SOURCE_WIDTH: Final = 640
MAX_IMAGE_BYTES: Final = 8 * 1024 * 1024
_CATEGORY_SCAN: Final = 40
_TIMEOUT: Final = httpx.Timeout(6.0, connect=3.0)
# Photographs: PNGs and SVGs in a category are mostly logos, coats of arms, maps and plans. The
# item's own image is picked by Wikidata editors to show it, so a PNG there is kept (Lisbon's is).
_MIMES: Final = frozenset({"image/jpeg", "image/webp"})
_LEAD_MIMES: Final = _MIMES | {"image/png"}
_LICENSE: Final = re.compile(
    r"^(CC0( 1\.0)?|Public domain|PD[- ].{1,40}|CC BY(-SA)? [1-4]\.0( [a-z]{2,3})?)$", re.IGNORECASE
)
_QID: Final = re.compile(r"^Q[1-9][0-9]{0,11}$")
_TAG: Final = re.compile(r"<[^>]*>")
_SPACE: Final = re.compile(r"\s+")
# Wiki markup left in Commons "Artist" fields once the HTML is gone: links, "User:name" page
# names and "(pt)" wiki language tags.
_CREDIT_NOISE: Final = re.compile(
    r"https?://\S+|\b(?:user|usu[aá]rio|utilisateur|benutzer|usuario)\s*:\s*\S+|\((?:[a-z]{2,3}(?:-[a-z]+)?)\)",
    re.IGNORECASE,
)
_CREDIT_EDGES: Final = re.compile(r"^[\s,;:/·\-\u2013\u2014]+|[\s,;:/·\-\u2013\u2014]+$")
_CREDIT_SEPARATORS: Final = re.compile(r"\s*([,;])\s*(?:[,;]\s*)*")
_THUMB_STEP: Final = re.compile(r"/(\d+)px-([^/]+)$")
_ORIGINAL: Final = re.compile(
    r"^(https://upload\.wikimedia\.org/wikipedia/[a-z]+/)([0-9a-f]/[0-9a-f]{2}/)([^/]+)$"
)


@dataclass(frozen=True, slots=True)
class FetchedPhoto:
    file_title: str  # "File:Palácio da Bemposta.jpg"
    url: str  # about LARGE_WIDTH wide
    thumb_url: str  # about SMALL_WIDTH wide
    width: int  # of ``url``
    height: int
    author: str
    license: str
    page_url: str
    description: str | None


class PhotoSource(Protocol):
    async def fetch(self, wikidata_id: str, *, category: bool = True) -> list[FetchedPhoto]:
        """The item's photos, best first: its own images, then (``category``) its Commons
        category's. Raises ``PhotoSourceError`` when the source fails."""
        ...

    async def download(self, url: str) -> tuple[bytes, str]:
        """An image file (``url`` from ``fetch``) and its media type."""
        ...


class PhotoSourceError(Exception):
    pass


def plain_text(value: str | None, *, limit: int) -> str:
    """Commons metadata is HTML: keep the text only, on one line."""
    if not value:
        return ""
    text = _SPACE.sub(" ", html.unescape(_TAG.sub(" ", value))).strip()
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def credit_name(author: str) -> str:
    """The name to credit, without the wiki links and page names Commons often puts around it:
    "Filipe Rocha,user:sacavem (pt) http://pt.wikipedia.org/…" credits "Filipe Rocha". Falls
    back to the text as given when nothing but markup is left."""
    cleaned = _CREDIT_SEPARATORS.sub(r"\1 ", _CREDIT_NOISE.sub(" ", author))
    cleaned = _CREDIT_EDGES.sub("", _SPACE.sub(" ", cleaned))
    return cleaned or author


def small_url(url: str, width: int) -> str:
    """The SMALL_WIDTH step of a Commons image ``width`` pixels wide: from a thumbnail URL, or
    from the original's when Commons served that (an original no wider than the asked size)."""
    if width <= SMALL_WIDTH:
        return url
    if "/thumb/" in url:
        match = _THUMB_STEP.search(url)
        if match is None or int(match.group(1)) <= SMALL_WIDTH:
            return url
        return url[: match.start()] + f"/{SMALL_WIDTH}px-{match.group(2)}"
    original = _ORIGINAL.match(url)
    if original is None:
        return url
    base, shard, name = original.groups()
    return f"{base}thumb/{shard}{name}/{SMALL_WIDTH}px-{name}"


def _meta(info: Mapping[str, Any], key: str) -> str | None:
    entry = (info.get("extmetadata") or {}).get(key)
    value = entry.get("value") if isinstance(entry, Mapping) else None
    return value if isinstance(value, str) else None


def is_wikidata_id(value: object) -> bool:
    return isinstance(value, str) and _QID.match(value) is not None


def photo_from_page(page: Mapping[str, Any], *, lead: bool = False) -> FetchedPhoto | None:
    """One Commons file page (``prop=imageinfo``) as a photo, or None if it doesn't qualify;
    ``lead``: the item's own image, which may be a PNG."""
    infos = page.get("imageinfo")
    title = page.get("title")
    if not isinstance(infos, list) or not infos or not isinstance(title, str):
        return None
    info = infos[0]
    mimes = _LEAD_MIMES if lead else _MIMES
    if info.get("mime") not in mimes or int(info.get("width") or 0) < MIN_SOURCE_WIDTH:
        return None
    url = info.get("thumburl") or info.get("url")
    page_url = info.get("descriptionurl")
    if not isinstance(url, str) or not url.startswith(_FILE_HOSTS):
        return None
    url = url.split("?", 1)[0]  # drop Wikimedia's campaign tracking parameters
    if not isinstance(page_url, str) or not page_url.startswith("https://commons.wikimedia.org/"):
        return None
    license_name = plain_text(_meta(info, "LicenseShortName"), limit=100)
    if not _LICENSE.match(license_name):
        return None
    author = credit_name(
        plain_text(_meta(info, "Artist"), limit=200) or plain_text(_meta(info, "Credit"), limit=200)
    )
    if not author:
        if not license_name.lower().startswith(("public domain", "pd", "cc0")):
            return None  # an attribution licence needs someone to credit
        author = "Unknown author"
    width = int(info.get("thumbwidth") or info.get("width") or 0)
    height = int(info.get("thumbheight") or info.get("height") or 0)
    if width <= 0 or height <= 0:
        return None
    description = plain_text(_meta(info, "ImageDescription"), limit=300) or None
    return FetchedPhoto(
        file_title=title,
        url=url,
        thumb_url=small_url(url, width),
        width=width,
        height=height,
        author=author,
        license=license_name,
        page_url=page_url,
        description=description,
    )


def pick_photos(
    lead: Iterable[Mapping[str, Any]], category: Iterable[Mapping[str, Any]], limit: int
) -> list[FetchedPhoto]:
    """The item's own image first, then its category's files in Commons order, once each."""
    photos: list[FetchedPhoto] = []
    seen: set[str] = set()
    pages = [(page, True) for page in lead] + [(page, False) for page in category]
    for page, is_lead in pages:
        photo = photo_from_page(page, lead=is_lead)
        if photo is None or photo.file_title in seen:
            continue
        seen.add(photo.file_title)
        photos.append(photo)
        if len(photos) == limit:
            break
    return photos


def _claim_values(claims: Mapping[str, Any], prop: str) -> list[str]:
    values: list[str] = []
    for claim in claims.get(prop) or []:
        value = ((claim.get("mainsnak") or {}).get("datavalue") or {}).get("value")
        if isinstance(value, str) and value.strip() and claim.get("rank") != "deprecated":
            values.append(value.strip())
    return values


def user_agent(contact: str) -> str:
    return f"TravelBuddyPlacePhotos/1.0 ({contact}) httpx/{httpx.__version__}"


class WikimediaPhotoSource:
    def __init__(self, client: httpx.AsyncClient, *, contact: str, limit: int = PHOTO_LIMIT):
        self._client = client
        self._headers = {"User-Agent": user_agent(contact)}
        self._limit = limit

    async def _get(self, url: str, params: Mapping[str, str]) -> Mapping[str, Any]:
        try:
            response = await self._client.get(
                url,
                params={**params, "format": "json", "formatversion": "2", "maxlag": "5"},
                headers=self._headers,
                timeout=_TIMEOUT,
            )
        except httpx.HTTPError as exc:
            raise PhotoSourceError(type(exc).__name__) from exc
        if response.status_code != 200:
            raise PhotoSourceError(f"HTTP {response.status_code}")
        try:
            body = response.json()
        except ValueError as exc:
            raise PhotoSourceError("not JSON") from exc
        if not isinstance(body, dict) or "error" in body:
            raise PhotoSourceError("API error")
        return body

    async def download(self, url: str) -> tuple[bytes, str]:
        if not url.startswith(_FILE_HOSTS):
            raise PhotoSourceError("not a Commons file")
        try:
            async with self._client.stream(
                "GET", url, headers=self._headers, timeout=_TIMEOUT
            ) as response:
                media_type = response.headers.get("content-type", "").split(";")[0].strip()
                if response.status_code != 200 or media_type not in _LEAD_MIMES:
                    raise PhotoSourceError(f"HTTP {response.status_code} {media_type}")
                chunks: list[bytes] = []
                size = 0
                async for chunk in response.aiter_bytes():
                    size += len(chunk)
                    if size > MAX_IMAGE_BYTES:
                        raise PhotoSourceError("image too large")
                    chunks.append(chunk)
        except httpx.HTTPError as exc:
            raise PhotoSourceError(type(exc).__name__) from exc
        return b"".join(chunks), media_type

    def _image_params(self) -> dict[str, str]:
        return {
            "action": "query",
            "prop": "imageinfo",
            "iiprop": "url|size|mime|extmetadata",
            "iiurlwidth": str(LARGE_WIDTH),
            "iiextmetadatafilter": "Artist|Credit|LicenseShortName|ImageDescription",
            "iiextmetadatalanguage": "en",
        }

    async def fetch(self, wikidata_id: str, *, category: bool = True) -> list[FetchedPhoto]:
        if not _QID.match(wikidata_id):
            return []
        claims_body = await self._get(
            WIKIDATA_API, {"action": "wbgetclaims", "entity": wikidata_id}
        )
        claims = claims_body.get("claims") or {}
        images = _claim_values(claims, "P18")[:3]
        categories = _claim_values(claims, "P373")[:1] if category else []
        lead: list[Mapping[str, Any]] = []
        if images:
            body = await self._get(
                COMMONS_API,
                {**self._image_params(), "titles": "|".join(f"File:{i}" for i in images)},
            )
            lead = _pages(body)
        members: list[Mapping[str, Any]] = []
        if categories:
            body = await self._get(
                COMMONS_API,
                {
                    **self._image_params(),
                    "generator": "categorymembers",
                    "gcmtitle": f"Category:{categories[0]}",
                    "gcmtype": "file",
                    "gcmlimit": str(_CATEGORY_SCAN),
                },
            )
            members = sorted(_pages(body), key=lambda page: str(page.get("title", "")))
        return pick_photos(lead, members, self._limit)


def _pages(body: Mapping[str, Any]) -> list[Mapping[str, Any]]:
    pages = (body.get("query") or {}).get("pages") or []
    return [p for p in pages if isinstance(p, Mapping) and not p.get("missing")]


def wikidata_id(provider: str, provider_place_id: str, attributes: Mapping[str, Any]) -> str | None:
    """The place's Wikidata item, when it has one."""
    if provider == "wikidata" and _QID.match(provider_place_id):
        return provider_place_id
    value = attributes.get("wikidata")
    return value if isinstance(value, str) and _QID.match(value) else None
