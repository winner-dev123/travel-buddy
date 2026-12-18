# ADR-0037: Places and itinerary maps on the Companions renderer; walking directions handed to the phone's maps app

- **Status:** Accepted
- **Date:** 2026-12-17
- **Deciders:** Product owner (asked to go ahead with the map), mobile
- **Requirements:** GUIDE-001, GUIDE-003 (interim), NFR-008
- **Related:** [ADR-0008](0008-maps-provider-strategy.md) (native maps and offline tiles, still proposed), [ADR-0030](0030-companions-map-ip-start-and-area-pins.md) (the WebView MapLibre renderer this reuses), [ADR-0035](0035-world-gazetteer-and-place-search.md) (the place catalog)

## Context

GUIDE-001 asks for an interactive map with places and the itinerary on it, and GUIDE-003 for walking route previews. The mobile app had neither (BL-4.06): Explore and trips were lists only.

ADR-0008 proposes MapLibre Native with a licensed tile provider that allows offline packs, plus a hosted routing API. None of those has been chosen, and they cost money or need accounts. A native map module also doesn't run in Expo Go, where the app is tried day to day.

The Companions map (ADR-0030) already runs MapLibre GL JS in a locked-down WebView with free OpenFreeMap tiles. It works in Expo Go and in release builds, and needs no keys.

## Decision

### 1. One map renderer for places, shared with Companions

- The Companions WebView becomes a shared component (`src/features/map/MapWebView`). It keeps the same protections: MapLibre pinned on jsDelivr and checked with Subresource Integrity, a Content-Security-Policy that allows only the CDN and the tile host, no navigation, no windows, no file access, no device location, and only attribution links opened in the browser.
- A second page, `placesMapPage`, draws places:
  - gold pins: for places, the glyph of their category (Ionicons shapes drawn from a fixed table in the page); for a day's stops, their number;
  - for an itinerary, a dashed gold line joining each day's stops in order;
  - a tap selects a pin and the app shows a card with what it is and a button to open the place;
  - the camera fits all pins, leaving room for the card.
- The OpenStreetMap credit sits at the top right, so a card at the bottom never hides it.

### 2. Where maps appear

- **Explore (SCR-040):** a List / Map switch over the places in a destination, a search or "near me". The list comes first and stays one tap away.
- **Place detail (SCR-041):** a still map with the place, which cannot be panned. Since ADR-0038, tapping it opens the place's photos when Commons has any.
- **Trip detail (SCR-104):** "On the map" shows the stops that have a place.
  - With several days, a chip picks one day or all of them. Across all days a pin shows its day's number, and within one day the stop's number.
  - A note says the dashed lines show the order and are not walking routes.
  - The section is hidden when no item has a place.
- **AI plan review (SCR-043):** the same map shows the proposed stops that have a catalog place, before the plan is saved.

### 3. Walking directions in the phone's maps app (GUIDE-003, interim)

- Place detail has a **Walking directions** button that opens Apple Maps on iOS and Google Maps on Android, or the browser when there is no maps app, in walking mode, to the place's public coordinates.
- The link carries only the destination. The traveller's position is never sent, and nothing leaves the app until they tap.
- This stands in for an in-app route preview (SCR-047) until ADR-0008 chooses a routing provider.

### 4. When the map can't load

When the map can't load (offline, no WebGL, CDN or tiles unreachable), it says so in its own frame. Lists, place details and trips work as before, so no feature depends on the map.

## Consequences

- No new provider, account, key or cost. OpenFreeMap now receives tile requests from three more screens, with the device's IP address and the area being viewed. This is recorded in docs/15, and the terms review before launch still applies.
- Maps are online only, and downloaded guide packs don't include map tiles. Offline regions still need ADR-0008's tile licensing (BL-4.08).
- The page builders are pure functions with tests: the CSP, SRI, pins, lines and message parsing are tested without a device.
- A swipe that starts on a map pans the map rather than scrolling the screen, as on Companions. The maps are sized so the screen can still be scrolled above and below them.
- When a native renderer lands (ADR-0008), it can take the same `show` and `select` commands.

## Alternatives considered

- **MapLibre Native now.** It needs a development build (no Expo Go) and a tile provider decision. Deferred to ADR-0008.
- **Google Maps or Apple MapKit SDKs.** Their terms restrict offline storage and need keys and billing. Rejected, as in ADR-0008.
- **Drawing walking routes from a free demo routing server (OSRM, GraphHopper demo).** Their usage policies don't allow production apps. Rejected; the phone's maps app does it better for now.
- **Straight lines labelled as routes.** That would be misleading. The dashed lines are labelled as order only.
