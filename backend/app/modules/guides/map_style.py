"""The offline map's style (ADR-0041): MapLibre style JSON for the Protomaps basemap tiles.

A compact style for the Protomaps v4 tile schema (https://docs.protomaps.com/basemaps/layers),
after the Protomaps basemap themes (visual design CC0, code BSD-3-Clause) in the app's colours:
charcoal land, deep-blue water and warm-white labels in the dark scheme, the app's ivory in the
light one. It has no sprite (no icons: the app draws its own pins) and two fonts, whose glyphs
ship inside the pack, so it renders with no connection at all.

The page resolves ``pmtiles://region`` to the downloaded archive and ``tbglyphs://`` to the glyph
files in the pack. Label layers carry ``metadata["tb:label"]``: the app swaps their text for the
reader's language (``name:<lang>`` when the tiles have it, else the local name).
"""

from __future__ import annotations

import re
from typing import Any, Final, Literal

Scheme = Literal["dark", "light"]

SOURCE: Final = "protomaps"
SOURCE_URL: Final = "pmtiles://region"
GLYPHS_URL: Final = "tbglyphs://{fontstack}/{range}.pbf"
REGULAR: Final = "Noto Sans Regular"
MEDIUM: Final = "Noto Sans Medium"
FONTS: Final = (REGULAR, MEDIUM)
ATTRIBUTION: Final = (
    '<a href="https://protomaps.com">Protomaps</a> © '
    '<a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
)

# Colours of each scheme. Label colours keep at least 4.5:1 against the land and water they sit
# on (tests/unit/test_map_regions.py).
PALETTES: Final[dict[Scheme, dict[str, str]]] = {
    "dark": {
        "land": "#22232a",
        "water": "#132a3b",
        "green": "#1d2b23",
        "sand": "#2c2a24",
        "urban": "#25262d",
        "civic": "#272731",
        "building": "#2b2c34",
        "path": "#3a3b44",
        "minor": "#3a3b44",
        "major": "#4a4b55",
        "highway": "#5c4d22",  # a muted gold: the black + gold of the design package
        "casing": "#17181d",
        "rail": "#41424b",
        "boundary": "#7d7e8a",
        "label": "#e6e2d6",
        "label_minor": "#c9cad2",
        "road_label": "#a3a4ae",
        "water_label": "#8fb3cc",
        "halo": "#111216",
        "country_label": "#ddd6bd",
    },
    "light": {
        "land": "#faf8f4",
        "water": "#cfe0ea",
        "green": "#e2ead6",
        "sand": "#f1e9d6",
        "urban": "#f4f1eb",
        "civic": "#f1ece4",
        "building": "#ebe5da",
        "path": "#e2dccf",
        "minor": "#ffffff",
        "major": "#ffffff",
        "highway": "#f3dfa6",
        "casing": "#d8d0bf",
        "rail": "#c9c2b4",
        "boundary": "#9c9585",
        "label": "#2b2820",
        "label_minor": "#4a463d",
        "road_label": "#5f5a4f",
        "water_label": "#2f5973",
        "halo": "#faf8f4",
        "country_label": "#5c4a1f",
    },
}


def glyph_file(fontstack: str, glyph_range: str) -> str:
    """The pack file of one glyph range: ``glyphs-noto-sans-regular-0-255.pbf``."""
    slug = re.sub(r"[^a-z0-9]+", "-", fontstack.lower()).strip("-")
    return f"glyphs-{slug}-{glyph_range}.pbf"


def _width(*stops: float) -> list[Any]:
    """Line width growing exponentially with zoom: (zoom, width) pairs."""
    return ["interpolate", ["exponential", 1.6], ["zoom"], *stops]


def _label_layout(font: str, size: list[Any] | float, **extra: Any) -> dict[str, Any]:
    return {
        "text-field": ["get", "name"],
        "text-font": [font],
        "text-size": size,
        **extra,
    }


def basemap_style(scheme: Scheme, *, attribution: str = ATTRIBUTION) -> dict[str, Any]:
    """The style for the downloaded region in one colour scheme."""
    c = PALETTES[scheme]
    label = {"tb:label": True}
    halo = {"text-halo-color": c["halo"], "text-halo-width": 1.4}
    road_kinds = {
        "path": (["path"], c["path"], _width(14, 0.6, 20, 4)),
        "minor": (["minor_road"], c["minor"], _width(12, 0.4, 14, 1.6, 20, 18)),
        "major": (["major_road"], c["major"], _width(7, 0.4, 12, 1.4, 20, 26)),
        "highway": (["highway"], c["highway"], _width(5, 0.5, 12, 2, 20, 30)),
    }
    layers: list[dict[str, Any]] = [
        {"id": "background", "type": "background", "paint": {"background-color": c["land"]}},
        {
            "id": "earth",
            "type": "fill",
            "source": SOURCE,
            "source-layer": "earth",
            "paint": {"fill-color": c["land"]},
        },
        {
            "id": "landcover",
            "type": "fill",
            "source": SOURCE,
            "source-layer": "landcover",
            "filter": ["in", ["get", "kind"], ["literal", ["forest", "grassland", "scrub"]]],
            "paint": {"fill-color": c["green"], "fill-opacity": 0.7},
        },
        {
            "id": "landuse-urban",
            "type": "fill",
            "source": SOURCE,
            "source-layer": "landuse",
            "filter": [
                "in",
                ["get", "kind"],
                ["literal", ["residential", "commercial", "industrial", "neighbourhood"]],
            ],
            "paint": {"fill-color": c["urban"]},
        },
        {
            "id": "landuse-civic",
            "type": "fill",
            "source": SOURCE,
            "source-layer": "landuse",
            "filter": [
                "in",
                ["get", "kind"],
                [
                    "literal",
                    ["hospital", "school", "college", "university", "kindergarten", "pedestrian"],
                ],
            ],
            "paint": {"fill-color": c["civic"]},
        },
        {
            "id": "landuse-green",
            "type": "fill",
            "source": SOURCE,
            "source-layer": "landuse",
            "filter": [
                "in",
                ["get", "kind"],
                [
                    "literal",
                    [
                        "park",
                        "garden",
                        "forest",
                        "wood",
                        "grass",
                        "meadow",
                        "nature_reserve",
                        "national_park",
                        "protected_area",
                        "golf_course",
                        "cemetery",
                        "playground",
                        "recreation_ground",
                        "pitch",
                        "dog_park",
                        "zoo",
                    ],
                ],
            ],
            "paint": {"fill-color": c["green"]},
        },
        {
            "id": "landuse-sand",
            "type": "fill",
            "source": SOURCE,
            "source-layer": "landuse",
            "filter": ["in", ["get", "kind"], ["literal", ["beach", "sand", "bare_rock"]]],
            "paint": {"fill-color": c["sand"]},
        },
        {
            "id": "water",
            "type": "fill",
            "source": SOURCE,
            "source-layer": "water",
            "filter": ["==", ["geometry-type"], "Polygon"],
            "paint": {"fill-color": c["water"]},
        },
        {
            "id": "water-lines",
            "type": "line",
            "source": SOURCE,
            "source-layer": "water",
            "filter": ["==", ["geometry-type"], "LineString"],
            "paint": {"line-color": c["water"], "line-width": _width(9, 0.5, 18, 6)},
        },
        {
            "id": "buildings",
            "type": "fill",
            "source": SOURCE,
            "source-layer": "buildings",
            "minzoom": 14,
            "filter": ["in", ["get", "kind"], ["literal", ["building", "building_part"]]],
            "paint": {"fill-color": c["building"], "fill-opacity": 0.9},
        },
        {
            "id": "roads-casing",
            "type": "line",
            "source": SOURCE,
            "source-layer": "roads",
            "minzoom": 12,
            "filter": ["in", ["get", "kind"], ["literal", ["major_road", "highway"]]],
            "layout": {"line-cap": "round", "line-join": "round"},
            "paint": {
                "line-color": c["casing"],
                "line-width": _width(12, 2.4, 20, 32),
            },
        },
    ]
    for name, (kinds, color, width) in road_kinds.items():
        layers.append(
            {
                "id": f"roads-{name}",
                "type": "line",
                "source": SOURCE,
                "source-layer": "roads",
                "filter": ["in", ["get", "kind"], ["literal", kinds]],
                "layout": {"line-cap": "round", "line-join": "round"},
                "paint": {
                    "line-color": color,
                    "line-width": width,
                    **({"line-dasharray": [2, 1.5]} if name == "path" else {}),
                },
            }
        )
    layers += [
        {
            "id": "roads-rail",
            "type": "line",
            "source": SOURCE,
            "source-layer": "roads",
            "minzoom": 11,
            "filter": ["==", ["get", "kind"], "rail"],
            "paint": {"line-color": c["rail"], "line-width": _width(11, 0.6, 20, 3)},
        },
        {
            "id": "boundaries-country",
            "type": "line",
            "source": SOURCE,
            "source-layer": "boundaries",
            "filter": ["==", ["get", "kind"], "country"],
            "paint": {"line-color": c["boundary"], "line-width": _width(2, 0.7, 10, 2)},
        },
        {
            "id": "boundaries-region",
            "type": "line",
            "source": SOURCE,
            "source-layer": "boundaries",
            "filter": ["==", ["get", "kind"], "region"],
            "paint": {
                "line-color": c["boundary"],
                "line-width": 0.8,
                "line-dasharray": [3, 2],
                "line-opacity": 0.7,
            },
        },
        {
            "id": "labels-water",
            "type": "symbol",
            "source": SOURCE,
            "source-layer": "water",
            "minzoom": 10,
            "metadata": label,
            "filter": ["has", "name"],
            "layout": _label_layout(REGULAR, 12, **{"symbol-placement": "point"}),
            "paint": {"text-color": c["water_label"], **halo},
        },
        {
            "id": "labels-roads",
            "type": "symbol",
            "source": SOURCE,
            "source-layer": "roads",
            "minzoom": 13,
            "metadata": label,
            "filter": [
                "all",
                ["has", "name"],
                ["in", ["get", "kind"], ["literal", ["highway", "major_road", "minor_road"]]],
            ],
            "layout": _label_layout(
                REGULAR,
                ["interpolate", ["linear"], ["zoom"], 13, 10, 18, 13],
                **{"symbol-placement": "line", "text-max-angle": 30},
            ),
            "paint": {"text-color": c["road_label"], **halo},
        },
        {
            "id": "labels-neighbourhoods",
            "type": "symbol",
            "source": SOURCE,
            "source-layer": "places",
            "metadata": label,
            "filter": [
                "all",
                ["in", ["get", "kind"], ["literal", ["neighbourhood", "macrohood"]]],
                [">=", ["zoom"], ["coalesce", ["get", "min_zoom"], 0]],
            ],
            "layout": _label_layout(
                MEDIUM,
                ["interpolate", ["linear"], ["zoom"], 11, 10, 16, 13],
                **{"text-transform": "uppercase", "text-letter-spacing": 0.08, "text-max-width": 7},
            ),
            "paint": {"text-color": c["label_minor"], **halo},
        },
        {
            "id": "labels-localities",
            "type": "symbol",
            "source": SOURCE,
            "source-layer": "places",
            "metadata": label,
            "filter": [
                "all",
                ["==", ["get", "kind"], "locality"],
                [">=", ["zoom"], ["coalesce", ["get", "min_zoom"], 0]],
            ],
            "layout": _label_layout(
                MEDIUM,
                ["interpolate", ["linear"], ["zoom"], 4, 11, 10, 14, 14, 17],
                **{
                    "text-max-width": 8,
                    "symbol-sort-key": ["-", 20, ["coalesce", ["get", "population_rank"], 0]],
                },
            ),
            "paint": {"text-color": c["label"], **halo},
        },
        {
            "id": "labels-regions",
            "type": "symbol",
            "source": SOURCE,
            "source-layer": "places",
            "maxzoom": 9,
            "metadata": label,
            "filter": ["in", ["get", "kind"], ["literal", ["country", "region"]]],
            "layout": _label_layout(
                MEDIUM, 12, **{"text-transform": "uppercase", "text-letter-spacing": 0.1}
            ),
            "paint": {"text-color": c["country_label"], **halo},
        },
    ]
    return {
        "version": 8,
        "name": f"Travel Buddy offline ({scheme})",
        "glyphs": GLYPHS_URL,
        "sources": {
            SOURCE: {"type": "vector", "url": SOURCE_URL, "attribution": attribution},
        },
        "layers": layers,
    }
