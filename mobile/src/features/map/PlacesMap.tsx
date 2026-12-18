import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';

import { scrims } from '@/theme/tokens';
import { useAppTheme } from '@/theme/useAppTheme';
import { useReduceMotion } from '@/theme/useReduceMotion';

import { MapWebView, type MapHandle } from './MapWebView';
import {
  buildPlacesMapPage,
  parsePlacesMapMessage,
  placesCommandScript,
  type PlacePin,
  type PlacesMapCommand,
} from './placesMapPage';
import type { GeoPoint } from './webMap';

export interface PlacesMapProps {
  pins: PlacePin[];
  /** Lines joining stops in order (one per day); drawn dashed, never as a route. */
  lines?: GeoPoint[][];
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
}

/**
 * Places on a map (GUIDE-001, ADR-0037): gold pins, numbered for a day's stops, on the same
 * locked-down MapLibre WebView as the Companions map. When the map can't load (offline, no
 * WebGL) it says so in place; the screens keep their lists, so nothing depends on it.
 */
export function PlacesMap({
  pins,
  lines = [],
  selectedId = null,
  onSelect,
  interactive = true,
  bottomInset = 0,
  height,
  accessibilityLabel,
  testID,
  children,
}: PlacesMapProps) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const reduceMotion = useReduceMotion();
  const ref = useRef<MapHandle>(null);
  const [ready, setReady] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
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
      }),
    [theme, reduceMotion, interactive, bottomInset],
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
      ]),
    [pins, lines],
  );
  const selected = useRef(selectedId);
  useEffect(() => {
    selected.current = selectedId;
  }, [selectedId]);
  useEffect(() => {
    if (!ready) return;
    send({ type: 'show', pins, lines, selectedId: selected.current, fit: true });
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
