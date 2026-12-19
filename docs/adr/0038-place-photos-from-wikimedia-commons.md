# ADR-0038: Place photos from Wikimedia Commons, read on first view and served through the API

- **Status:** Accepted
- **Date:** 2026-12-18
- **Deciders:** Product owner (asked for a photo gallery when a place is tapped), backend, mobile
- **Requirements:** DEST-003, DEST-007
- **Amended:** 2026-12-19 (destination photos; Commons' new thumbnail host)
- **Related:** [ADR-0035](0035-world-gazetteer-and-place-search.md) (the Wikidata place catalog), [ADR-0037](0037-places-and-itinerary-maps.md) (the place maps)

## Context

The owner asked that tapping a place on a map show photos of it. The catalog has no photos. Every catalogued place is a Wikidata item (ADR-0035), and Wikidata links most of them to Wikimedia Commons: the item's own image (P18) and its Commons category (P373). Commons files are freely licensed, and each one names its author and licence.

Wikimedia's robot policy (https://w.wiki/4wJS) asks API clients and image loaders to name themselves with a contact. Wikimedia refuses generic agents with 403: Python's `httpx` and Android's image loader (`okhttp`). On Android, Expo Go's image loader does not pass on a `User-Agent` set on the image source.

## Decision

* `GET /v1/places/{placeId}/photos` lists up to 12 photos of a place. The first request reads them from Wikidata and Commons. The list is cached in `place_photos` for 30 days. After a failed read, the cache is served as it is and Commons is tried again an hour later.
* Only photographs are kept: JPEG or WebP, at least 640 px wide, under public domain, CC0, CC BY or CC BY-SA, hosted by Wikimedia. Each photo has its author, licence and file page, shown with it as "Photo: author / Wikimedia Commons · licence". The item's own image comes first.
* `GET /v1/places/{placeId}/photos/{position}?size=small|large` serves one image. The server fetches it from Commons under its own name. The app loads photos this way, which also keeps the traveller's address from Wikimedia. Browsers may load the Commons URLs directly.
* The server names itself with `WIKIMEDIA_CONTACT`: the operator's website or address. Without it, places have no photos and no request goes to Wikimedia.
* Destinations get photos the same way (`GET /v1/destinations/{destinationId}/photos` and `/photos/{position}`, cached in `destination_photos`), from their Wikidata item: the catalogue lists each destination's item (`launch_destinations.json`, checked against Wikidata), and the world loader keeps the item GeoNames gives a town, one destination per item. Only the item's own images are used (up to 3), since a city's Commons category is mostly unrelated files. That image is chosen by Wikidata editors to show the item, so a PNG is kept there (Lisbon's is a photograph); PNGs in a category are mostly coats of arms. On Explore, each popular destination's card shows its first photo, with its credit, where the destination has no editorial cover.
* Commons serves resized copies from `thumb.wikimedia.org` as well as `upload.wikimedia.org` (seen December 2026); both hosts are accepted. Before that change was noticed, photos wider than 1280 px were dropped.
* In the app, the place page's map shows "N photos". Tapping the map, where the pin sits, opens the photos full screen. On the Explore map, the selected pin's card shows the first photo, and tapping it opens them all.

## Consequences

* Photos cover the places Commons has pictures of. Places without any show none; nothing is generated or guessed.
* The API carries image bytes for the app. Responses can be cached for a day. If traffic grows, put a CDN in front of the route or import the photos into media storage (as editorial photos are, docs/11 §1.4).
* A Commons file can be deleted or relicensed. The 30-day refresh drops it, and the credit always links to the file page.

## Alternatives considered

* **Import every photo into media storage**: it suits a curated set like editorial posts, but not 53,000 places read on demand.
* **Have the app load Commons directly with its own `User-Agent`**: Expo Go's Android image loader drops the header, and Wikimedia would see every traveller's address.
* **Photos from a commercial places API**: these need a key and a contract, and come with terms on storage and display (ADR-0008 is still open).
