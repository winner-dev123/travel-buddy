"""Opening hours of places, as published on OpenStreetMap (DEST-003, AI-004).

The catalog's places come from Wikidata, which has no opening hours. OpenStreetMap often does: a
place's OSM element is found by its Wikidata item near its position (Overpass API), read on first
view and kept for two weeks. The hours are shown as published, with their source and the date
they were read, and never generated.

:func:`parse_week` turns the common forms of the OSM ``opening_hours`` syntax (week days, times,
``off``, ``24/7``, public holiday rules) into a Monday-first week the apps can check against the
place's local time. Anything else (months, week numbers, sunrise, comments) gives ``None``: the
apps then show the text as published.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any, Final, Protocol

import httpx

DAYS: Final = ("Mo", "Tu", "We", "Th", "Fr", "Sa", "Su")
_DAY: Final = "(?:Mo|Tu|We|Th|Fr|Sa|Su)"
_DAY_ITEM: Final = rf"(?:{_DAY}(?:\s*-\s*{_DAY})?|PH|SH)"
_DAY_SELECTOR: Final = rf"{_DAY_ITEM}(?:\s*,\s*{_DAY_ITEM})*"
_RULE: Final = re.compile(rf"^(?P<days>{_DAY_SELECTOR})?\s*(?P<times>.*)$")
_SPAN: Final = re.compile(r"^(\d{1,2}):([0-5]\d)\s*-\s*(\d{1,2}):([0-5]\d)$")
# A comma after a time or "off" starts an additional rule when a day selector follows it
# ("Mo-Fr 09:00-18:00, Sa 10:00-14:00"); inside a selector ("Mo,We") it only lists days.
_ADDITIONAL: Final = re.compile(r"(?<=[0-9fd]),\s*(?=(?:Mo|Tu|We|Th|Fr|Sa|Su|PH|SH)\b)")
# A closure on dates of the year ("Jan 1 off", "Dec 24,31 off", "Nov Th[4] off"): like holidays,
# the week shows the usual days and says that some dates differ.
_MONTH: Final = "(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)"
_DATE_CLOSURE: Final = re.compile(rf"^{_MONTH}\s+[A-Za-z0-9,\-\[\] ]+\s+(?:off|closed)$")
MAX_TEXT: Final = 255

Interval = tuple[str, str]  # ("10:00", "18:00"); closes before opens = past midnight


@dataclass(frozen=True, slots=True)
class ParsedHours:
    week: tuple[tuple[Interval, ...], ...]  # seven days, Monday first
    holidays_vary: bool  # holiday or date rules (closed on Dec 25) the week can't show


def _days(selector: str) -> tuple[list[int], bool]:
    days: list[int] = []
    holidays = False
    for item in (part.strip() for part in selector.split(",")):
        if item in ("PH", "SH"):
            holidays = True
            continue
        first, _, last = (part.strip() for part in item.partition("-"))
        start = DAYS.index(first)
        end = DAYS.index(last) if last else start
        span = (end - start) % 7
        days.extend((start + step) % 7 for step in range(span + 1))
    return days, holidays


def _time(hours: int, minutes: int, *, closing: bool) -> str | None:
    if closing and hours > 24:  # OSM's extended times: 26:00 is 02:00 the next day
        hours -= 24
    if hours > 24 or (hours == 24 and (minutes or not closing)):
        return None
    return f"{hours:02d}:{minutes:02d}"


def _intervals(times: str) -> tuple[Interval, ...] | None:
    if times in ("off", "closed"):
        return ()
    spans: list[Interval] = []
    for part in (piece.strip() for piece in times.split(",")):
        match = _SPAN.match(part)
        if match is None:
            return None
        opens = _time(int(match[1]), int(match[2]), closing=False)
        closes = _time(int(match[3]), int(match[4]), closing=True)
        if opens is None or closes is None or opens == closes:
            return None
        spans.append((opens, closes))
    return tuple(spans) or None


def parse_week(text: str | None) -> ParsedHours | None:
    """The week the text describes, or ``None`` when it uses rules beyond the common forms."""
    if not text or len(text) > MAX_TEXT or '"' in text or "||" in text:
        return None
    week: list[tuple[Interval, ...]] = [()] * 7
    holidays = "PH" in text or "SH" in text
    rules = [
        rule.strip() for part in text.split(";") for rule in _ADDITIONAL.split(part) if rule.strip()
    ]
    if not rules:
        return None
    for rule in rules:
        if _DATE_CLOSURE.match(rule):
            holidays = True
            continue
        if rule == "24/7":
            week = [(("00:00", "24:00"),)] * 7
            continue
        match = _RULE.match(rule)
        if match is None:
            return None
        selector, times = match["days"], match["times"].strip()
        if selector is None:
            days, holiday_only = list(range(7)), False
        else:
            days, has_holidays = _days(selector)
            holiday_only = has_holidays and not days
        if not times:
            return None
        intervals = _intervals(times)
        if intervals is None:
            return None
        if holiday_only:
            continue  # "PH off": the dates of public holidays aren't known here
        for day in days:
            week[day] = intervals
    return ParsedHours(week=tuple(week), holidays_vary=holidays)


# ─────────────────────────────── source ───────────────────────────────


class HoursSourceError(Exception):
    """OpenStreetMap could not be read; the cache is served as it is."""


@dataclass(frozen=True, slots=True)
class FetchedHours:
    opening_hours: str | None
    website: str | None
    phone: str | None
    element: str  # "node/3856298289"


class HoursSource(Protocol):
    async def fetch(self, *, wikidata_id: str, lat: float, lng: float) -> FetchedHours | None:
        """The place's OSM element near its position, or ``None`` when OSM has none."""
        ...


_QID: Final = re.compile(r"^Q[1-9]\d{0,11}$")
SEARCH_RADIUS_M: Final = 1000


def _clean(value: Any, *, limit: int) -> str | None:
    if not isinstance(value, str):
        return None
    value = value.strip()
    return value[:limit] if value else None


def _website(value: Any) -> str | None:
    url = _clean(value, limit=500)
    if url is None:
        return None
    url = url.split(";")[0].strip()
    return url if re.match(r"^https?://[^\s]+$", url) else None


def pick_element(elements: Sequence[Any]) -> FetchedHours | None:
    """The element with published hours, else one with a website or phone, else the first."""
    usable = [e for e in elements if isinstance(e, dict) and isinstance(e.get("tags"), dict)]
    if not usable:
        return None
    usable.sort(
        key=lambda e: (
            "opening_hours" not in e["tags"],
            not ({"website", "contact:website", "phone", "contact:phone"} & e["tags"].keys()),
        )
    )
    element = usable[0]
    tags = element["tags"]
    return FetchedHours(
        opening_hours=_clean(tags.get("opening_hours"), limit=MAX_TEXT),
        website=_website(tags.get("website") or tags.get("contact:website")),
        phone=_clean(tags.get("phone") or tags.get("contact:phone"), limit=60),
        element=f"{element.get('type')}/{element.get('id')}",
    )


class OverpassHoursSource:
    def __init__(
        self,
        http_client: httpx.AsyncClient,
        *,
        endpoint: str = "https://overpass-api.de/api/interpreter",
        user_agent: str = "TravelBuddy/1.0 (place opening hours)",
    ) -> None:
        self._http = http_client
        self._endpoint = endpoint
        self._user_agent = user_agent

    async def fetch(self, *, wikidata_id: str, lat: float, lng: float) -> FetchedHours | None:
        if not _QID.match(wikidata_id):
            return None
        query = (
            f'[out:json][timeout:10];nwr["wikidata"="{wikidata_id}"]'
            f"(around:{SEARCH_RADIUS_M},{lat:.6f},{lng:.6f});out tags 5;"
        )
        try:
            response = await self._http.post(
                self._endpoint,
                data={"data": query},
                headers={"User-Agent": self._user_agent},
                timeout=12.0,
            )
        except httpx.HTTPError as exc:
            raise HoursSourceError("Overpass unreachable") from exc
        if response.status_code != 200:
            raise HoursSourceError(f"Overpass answered {response.status_code}")
        try:
            elements = response.json().get("elements", [])
        except ValueError as exc:
            raise HoursSourceError("Overpass sent malformed JSON") from exc
        return pick_element(elements if isinstance(elements, list) else [])


_QLEVER_QUERY: Final = """PREFIX osmkey: <https://www.openstreetmap.org/wiki/Key:>
SELECT ?osm ?opening_hours ?website ?contact_website ?phone ?contact_phone WHERE {{
  ?osm osmkey:wikidata "{qid}" .
  OPTIONAL {{ ?osm osmkey:opening_hours ?opening_hours }}
  OPTIONAL {{ ?osm osmkey:website ?website }}
  OPTIONAL {{ ?osm osmkey:contact:website ?contact_website }}
  OPTIONAL {{ ?osm osmkey:phone ?phone }}
  OPTIONAL {{ ?osm osmkey:contact:phone ?contact_phone }}
}} LIMIT 10"""
_OSM_URI: Final = re.compile(r"^https://www\.openstreetmap\.org/(node|way|relation)/(\d+)$")


class QleverHoursSource:
    """OpenStreetMap's tags through QLever's SPARQL endpoint over the OSM planet, found by the
    ``wikidata`` tag directly (no position or name matching)."""

    def __init__(
        self,
        http_client: httpx.AsyncClient,
        *,
        endpoint: str = "https://qlever.dev/api/osm-planet",
        user_agent: str = "TravelBuddy/1.0 (place opening hours)",
    ) -> None:
        self._http = http_client
        self._endpoint = endpoint
        self._user_agent = user_agent

    async def fetch(self, *, wikidata_id: str, lat: float, lng: float) -> FetchedHours | None:
        if not _QID.match(wikidata_id):
            return None
        try:
            response = await self._http.get(
                self._endpoint,
                params={"query": _QLEVER_QUERY.format(qid=wikidata_id)},
                headers={
                    "User-Agent": self._user_agent,
                    "Accept": "application/sparql-results+json",
                },
                timeout=8.0,
            )
        except httpx.HTTPError as exc:
            raise HoursSourceError("QLever unreachable") from exc
        if response.status_code != 200:
            raise HoursSourceError(f"QLever answered {response.status_code}")
        try:
            bindings = response.json()["results"]["bindings"]
        except (ValueError, KeyError, TypeError) as exc:
            raise HoursSourceError("QLever sent malformed JSON") from exc
        elements: list[dict[str, Any]] = []
        for binding in bindings if isinstance(bindings, list) else []:
            match = _OSM_URI.match(str((binding.get("osm") or {}).get("value", "")))
            if match is None:
                continue
            tags = {
                key.replace("contact_", "contact:"): str(value.get("value", ""))
                for key, value in binding.items()
                if key != "osm" and isinstance(value, dict)
            }
            elements.append({"type": match[1], "id": int(match[2]), "tags": tags})
        return pick_element(elements)


class FallbackHoursSource:
    """The first source that answers; the next one only when a source can't be read."""

    def __init__(self, sources: Sequence[HoursSource]) -> None:
        self._sources = tuple(sources)

    async def fetch(self, *, wikidata_id: str, lat: float, lng: float) -> FetchedHours | None:
        error: HoursSourceError | None = None
        for source in self._sources:
            try:
                return await source.fetch(wikidata_id=wikidata_id, lat=lat, lng=lng)
            except HoursSourceError as exc:
                error = exc
        raise error or HoursSourceError("no opening hours source")
