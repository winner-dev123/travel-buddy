# ADR-0041: Offline map regions as PMTiles extracts; walking routes through a server-side routing port (OpenRouteService)

- **Status:** Accepted
- **Date:** 2026-12-22
- **Deciders:** Product owner (asked for offline maps and route previews), backend, mobile
- **Requirements:** GUIDE-001, GUIDE-003, OFF-001, OFF-004, OFF-005, NFR-008
- **Related:** [ADR-0008](0008-maps-provider-strategy.md) (this settles its offline tiles and routing points), [ADR-0026](0026-offline-packages-signed-manifests.md) (signed packs, licensing, quota), [ADR-0030](0030-companions-map-ip-start-and-area-pins.md) and [ADR-0037](0037-places-and-itinerary-maps.md) (the WebView MapLibre renderer and online OpenFreeMap tiles)

## Context

OFF-001 lists map regions among the downloadable packs, and GUIDE-003 asks for walking route previews. ADR-0008 left both open: a tile provider whose licence allows offline packs, and a hosted routing API behind a `RoutingProvider` port.

Since ADR-0037 the app draws every map with MapLibre GL JS in a locked-down WebView, online from OpenFreeMap. Walking directions open the phone's maps app. A native renderer would need a development build, and nothing else asks for one.

Protomaps publishes a daily planet build of OpenStreetMap as a single PMTiles archive (`https://build.protomaps.com/YYYYMMDD.pmtiles`, kept about a week). The tiles are a produced work of OpenStreetMap under ODbL. The basemap style design is CC0, and its code BSD-3. A PMTiles archive can be read with HTTP range requests, so a city's tiles can be cut out without downloading the planet, and MapLibre GL JS can draw one through the `pmtiles` protocol of the `pmtiles` JavaScript library (BSD-3).

OpenRouteService (HeiGIT) offers a hosted directions API with a `foot-walking` profile built on OpenStreetMap. It needs an API key and has daily quotas on its free plan.

## Decision

### 1. Map regions are PMTiles extracts in a `map_region` pack

- The packaging command (`python -m app.modules.guides.packaging --map`, or `--map-only`) builds one `map_region` package per city-sized destination:
  - the area is the destination's boundary envelope when PostGIS has one, else a box around its centroid sized by population (4 to 20 km half-side); `--bbox w,s,e,n` overrides it. Countries and regions get none (too large for one pack);
  - the newest Protomaps daily build is opened by range requests (today back to 7 days; `PROTOMAPS_BUILD_URL` with `{date}`), and only the area's tiles from zoom 0 to 15 are read (lower zooms for big areas: at most `MAP_PACK_MAX_TILES`, default 6000; `--max-zoom` 10 to 15);
  - a new PMTiles v3 archive is written for the area (deduplicated tiles, clustered, gzip directories), split into 4 MiB parts `region.pmtiles.NNN` so each is checked like any pack file;
  - the pack also holds a dark and a light style (Protomaps schema, the app's black and pin-logo palette, no sprite), the Noto Sans glyph ranges the labels need (Latin, Latin extended, Greek, Cyrillic, punctuation; OFL) and MapLibre GL JS 5.24.0 with its stylesheet, checked against the same SRI hashes the app pins;
  - `index.json` lists the bounds, zooms, parts, styles, glyphs, renderer, attribution, licences and the source build.
- The PMTiles reader and writer are our own (`app/modules/guides/pmtiles.py`, about 300 lines, tested against the spec's vectors and the official JavaScript reader), so the API image gains no dependency.
- Map packs are locale `mul`, tier free, `content_license` `ODbL-1.0`, and count against the `offline.packages` quota like guide packs. Signing, per-file SHA-256, licensing and download URLs are the ADR-0026 pipeline unchanged.

### 2. The app draws a downloaded region on the same renderer

- When every point on a map (Explore, place detail, trips, AI plan review, audio tours, route preview) lies in a downloaded region, `PlacesMap` builds an offline page instead of the online one:
  - MapLibre GL JS and its stylesheet come inline from the pack, and the `pmtiles` library (4.5.0, vendored as a string with its BSD-3 notice) inline from the app;
  - the Content-Security-Policy allows no host at all (`connect-src 'none'`);
  - the page asks the app for byte ranges of the archive (`read`, at most 8 MiB) and for glyph ranges (`glyphs`); the app reads them from the pack's files and answers in base64. The page can't name a file, only an offset in the region or a font and range the pack lists;
  - labels use the reader's language (`name:<lang>`) where the tiles have it, else the local name;
  - the camera stays inside the region (with a margin) and doesn't zoom out past 8.
- With no covering region the map is online as before (OpenFreeMap). The smallest covering region wins when several do.
- Credit: the map shows "Protomaps © OpenStreetMap contributors" with links, and Explore and Downloads show "Map data © OpenStreetMap contributors (ODbL) · tiles by Protomaps" on every map pack.

### 3. Walking routes through a server-side routing port

- `POST /v1/routes/walking` (signed in; rate class `search`, its own bucket: 10 a minute, 60 an hour per user) takes `from`, `to` and up to 23 `via` points:
  - `to` and `via` are catalog places by id; `from` is a place or a rounded position (the app sends the same ~110 m position as "near me", LOC-003);
  - places are resolved on the server to their public coordinates; a straight-line span over 40 km is refused (`route_not_found`, 422);
  - the answer is a GeoJSON `LineString`, its length, walking time, profile `foot-walking`, provider and attribution.
- The port is `RoutingProvider`; the adapter is OpenRouteService (`foot-walking`, GeoJSON). The key (`ORS_API_KEY`) stays on the server and never reaches a device. Without it the endpoint answers 503 `routing_unavailable`, and client-config says `walking_routes: false`, so the apps hide the previews.
- Routes between places only are cached in memory for 10 minutes. Routes from a position are not cached and not logged, and the server never logs coordinates.
- The app adds SCR-047 (`/places/[id]/route`): from where the traveller is to a place (from place detail), or along one trip day's stops (from the trip map, 2 to 25 stops). It shows the route on the map, its length and time, the provider's credit, a note that it is a preview, and **Open in Maps** for the walk itself. The route is dropped from memory when the screen closes.

## Consequences

- Offline maps need no paid provider, account or key. The build reads a few hundred range requests from build.protomaps.com per city; their daily builds are a courtesy and kept a week, so a pinned copy or our own extract (`PROTOMAPS_BUILD_URL`) is the fallback.
- A city pack is roughly 13 to 35 MB (staging builds of 2026-12-22: Lisbon 13.7, Cape Town 18.4, Barcelona 26.8, Rio de Janeiro 30.3, Paris 32.8, Mexico City 34.6 MB), about 1.2 MB of it renderer and glyphs. Dense cities whose boundary takes in remote areas need `--bbox`: Tokyo's prefecture (with the Izu and Ogasawara islands) gave 179 MB, the 23 wards 101 MB.
- Every rebuild that changes content publishes a new version and retires the old one. A daily job (`offline.retired_files_cleanup`) deletes a retired version's files a week after its successor was published, far past the 6-hour download links, and sets `files_purged_at` (migration 0059); the rows stay for licences and history, and purged versions no longer download. Phones keep the copy they have.
- Tiles are the build's as published: no restyling on the server, and labels only in the languages OpenStreetMap has.
- Walking previews send OpenRouteService the coordinates of the places and, when the traveller asks for a route from where they are, their rounded position. Recorded in docs/15. ORS's quotas cap how many previews a day the service can draw; the per-user limit keeps one traveller from using them up.
- ADR-0008 stays open only for a native renderer and geocoding; offline tiles and routing are settled here.
- Companions keeps its own online page (its pins are people's areas, not places).

## Alternatives considered

- **The `pmtiles` Python package.** It would add a dependency to the API image for one command. Our own reader and writer are small and tested.
- **MapLibre Native offline packs.** They need a development build and a tile provider for its offline API. Rejected for now, as in ADR-0037.
- **MapTiler or Stadia offline packs.** Paid, need keys, and their offline terms limit redistribution. Not needed while OpenStreetMap data from Protomaps works.
- **Raster tiles.** Several times larger than vector tiles at the same zooms, and no label languages.
- **Routing on the device (Valhalla, GraphHopper offline).** Large native modules and per-region routing graphs. Out of scope for a preview.
- **The OSRM or GraphHopper public demo servers.** Their usage policies don't allow production apps.
- **Calling OpenRouteService from the app.** The key would ship in the app and could be lifted.
