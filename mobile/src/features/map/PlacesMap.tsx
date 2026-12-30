import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';

import {
  offlineRegions,
  readGlyphs,
  readRegion,
  regionAssets,
  regionCovering,
  toBase64,
  type OfflineRegion,
} from '@/features/offline/mapRegion';
import { scrims } from '@/theme/tokens';
import { useAppTheme } from '@/theme/useAppTheme';
import { useReduceMotion } from '@/theme/useReduceMotion';

import { MapWebView, type MapHandle } from './MapWebView';
import {
  buildPlacesMapPage,
  parsePlacesMapMessage,
  placesCommandScript,
  type OfflineMapAssets,
  type PlacePin,
  type PlacesMapCommand,
} from './placesMapPage';
import type { GeoPoint } from './webMap';

/** Answers a byte request of an offline page: base64, or null when there is nothing to give. */
function bytesScript(id: number, data: Uint8Array | null): string {
  return `window.tbMap&&window.tbMap.bytes(${id},${data ? JSON.stringify(toBase64(data)) : 'null'});true;`;
}

/**
 * The downloaded region that holds every point (ADR-0041), with what its page needs; null while
 * none does or it is still being read. Checked again when the points or the scheme change.
 */
function useOfflineRegion(
  points: readonly GeoPoint[],
  scheme: 'light' | 'dark',
  language: string,
): { region: OfflineRegion; assets: OfflineMapAssets } | null {
  const [found, setFound] = useState<{ region: OfflineRegion; assets: OfflineMapAssets } | null>(
    null,
  );
  const key = JSON.stringify(points.map((p) => [p.lat, p.lng]));
  useEffect(() => {
    let alive = true;
    void (async () => {
      let next: { region: OfflineRegion; assets: OfflineMapAssets } | null = null;
      try {
        const region = regionCovering(await offlineRegions(), points);
        if (region) {
          next = { region, assets: { ...(await regionAssets(region, scheme)), language } };
        }
      } catch {
        next = null; // unreadable pack: the online map
      }
      if (alive) setFound((current) => (current === null && next === null ? current : next));
    })();
    return () => {
      alive = false;
    };
    // `points` is read through its key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, scheme, language]);
  return found;
}

export interface PlacesMapProps {
  pins: PlacePin[];
  /** Lines joining stops in order (one per day); drawn dashed, never as a route. */
  lines?: GeoPoint[][];
  /** A walking route (GeoJSON [lng, lat] pairs), drawn as a solid line. */
  route?: [number, number][] | null;
  selectedId?: string | null;
  /** A pin was tapped (its id), or the map (null). Only ids among `pins` are passed on. */
  onSelect?: (id: string | null) => void;
  /** False for a still map: no panning, zooming or selecting. */
  interactive?: boolean;
  /** Room kept free at the bottom when fitting pins, for a card over the map. */
  bottomInset?: number;
  height: number;
  accessibilityLabel: string;
  testID: string;
  /** Overlays drawn on top of the map (a card for the selected place). */
  children?: ReactNode;
  /** Pick mode (drop a pin): a tap on the map puts the pin there. `initial` is read once. */
  pick?: { initial: GeoPoint | null; onPick: (point: GeoPoint) => void } | null;
}

/**
 * Places on a map (GUIDE-001, ADR-0037): gold pins, numbered for a day's stops, on the same
 * locked-down MapLibre WebView as the Companions map. When every pin lies in a downloaded map
 * region (ADR-0041), the map is drawn from the device, with or without a connection. When the map
 * can't load (offline without a region, no WebGL) it says so in place; the screens keep their
 * lists, so nothing depends on it.
 */
export function PlacesMap({
  pins,
  lines = [],
  route = null,
  selectedId = null,
  onSelect,
  interactive = true,
  bottomInset = 0,
  height,
  accessibilityLabel,
  testID,
  children,
  pick = null,
}: PlacesMapProps) {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const reduceMotion = useReduceMotion();
  const ref = useRef<MapHandle>(null);
  const [ready, setReady] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const offline = useOfflineRegion(pins, theme.scheme, i18n.language);
  // The first point only: a new pin is drawn by the page, never by reloading it.
  const [pickStart] = useState(() => (pick ? { initial: pick.initial } : null));
  const html = useMemo(
    () =>
      buildPlacesMapPage({
        scheme: theme.scheme,
        colors: {
          background: theme.colors.background,
          primary: theme.colors.primary,
          onPrimary: theme.colors.onPrimary,
          textPrimary: scrims.onPhoto, // names sit on a dark chip in both themes
          scrim: scrims.photoChip,
        },
        reduceMotion,
        interactive,
        bottomInset,
        offline: offline?.assets ?? null,
        pick: pickStart,
      }),
    [theme, reduceMotion, interactive, bottomInset, offline, pickStart],
  );
  const known = useMemo(() => new Set(pins.map((pin) => pin.id)), [pins]);
  const send = (command: PlacesMapCommand) =>
    ref.current?.injectJavaScript(placesCommandScript(command));

  // What is shown, by content: a re-render with equal pins doesn't move the camera.
  const shownKey = useMemo(
    () =>
      JSON.stringify([
        pins.map((p) => [p.id, p.lat, p.lng, p.badge, p.title, p.label]),
        lines.map((line) => line.map((p) => [p.lat, p.lng])),
        route,
      ]),
    [pins, lines, route],
  );
  const selected = useRef(selectedId);
  useEffect(() => {
    selected.current = selectedId;
  }, [selectedId]);
  useEffect(() => {
    if (!ready) return;
    send({ type: 'show', pins, lines, route, selectedId: selected.current, fit: true });
    // `pins` and `lines` are read through their key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, shownKey]);
  useEffect(() => {
    if (ready) send({ type: 'select', id: selectedId });
  }, [ready, selectedId]);

  const onMessage = (data: string) => {
    const message = parsePlacesMapMessage(data);
    if (!message) return;
    switch (message.type) {
      case 'ready':
        setReady(true);
        break;
      case 'loaded':
        setUnavailable(false);
        break;
      case 'error':
        setUnavailable(true);
        break;
      case 'select':
        if (message.id === null || known.has(message.id)) onSelect?.(message.id);
        break;
      case 'point':
        pick?.onPick({ lat: message.lat, lng: message.lng });
        break;
      case 'read': {
        // Only a page drawing a downloaded region asks; anything else gets nothing.
        let data: Uint8Array | null = null;
        try {
          data = offline ? readRegion(offline.region, message.offset, message.length) : null;
        } catch {
          data = null;
        }
        ref.current?.injectJavaScript(bytesScript(message.id, data));
        break;
      }
      case 'glyphs':
        void (
          offline ? readGlyphs(offline.region, message.font, message.range) : Promise.resolve(null)
        )
          .catch(() => null)
          .then((data) => ref.current?.injectJavaScript(bytesScript(message.id, data)));
        break;
      default:
        break;
    }
  };

  return (
    <MapWebView
      ref={ref}
      html={html}
      onMessage={onMessage}
      onLoadStart={() => setReady(false)}
      height={height}
      accessibilityLabel={accessibilityLabel}
      testID={testID}
    >
      {unavailable ? (
        <View
          style={[styles.unavailable, { backgroundColor: theme.colors.surface }]}
          testID={`${testID}-unavailable`}
        >
          <Ionicons name="map-outline" size={26} color={theme.colors.primary} />
          <Text
            style={[theme.typography.caption, styles.center, { color: theme.colors.textSecondary }]}
          >
            {t('map.unavailable')}
          </Text>
        </View>
      ) : (
        children
      )}
    </MapWebView>
  );
}

const styles = StyleSheet.create({
  unavailable: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: 24,
  },
  center: { textAlign: 'center' },
});
