import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { MapWebView, type MapHandle } from '@/features/map/MapWebView';
import { scrims } from '@/theme/tokens';
import { useAppTheme } from '@/theme/useAppTheme';
import { useReduceMotion } from '@/theme/useReduceMotion';

import {
  buildMapPage,
  commandScript,
  parseMapMessage,
  type GeoPoint,
  type MapCommand,
  type MapPin,
} from './mapPage';

export interface CompanionMapProps {
  /** Who the map is centred on; null shows the world until a place is known. */
  view: { center: GeoPoint; radiusM: number } | null;
  /** Changes each time a search starts: the radar sweeps, and pins that arrive appear in turn. */
  scanId: number;
  /** A search is running. When it ends without pins (it failed), the radar stops. */
  scanning: boolean;
  /** Travellers to show; null for none yet. */
  pins: MapPin[] | null;
  /** A traveller's pin was tapped (only ids among `pins` are passed on). */
  onOpen: (id: string) => void;
  /** The map couldn't load (offline, no WebGL); `false` once it draws. */
  onUnavailable?: (unavailable: boolean) => void;
  height: number;
  accessibilityLabel: string;
  /** Overlays drawn on top of the map (chips, legends). */
  children?: ReactNode;
}

/** The Companions map (ADR-0030): a WebView running MapLibre, driven by props. */
export function CompanionMap({
  view,
  scanId,
  scanning,
  pins,
  onOpen,
  onUnavailable,
  height,
  accessibilityLabel,
  children,
}: CompanionMapProps) {
  const theme = useAppTheme();
  const reduceMotion = useReduceMotion();
  const ref = useRef<MapHandle>(null);
  const [ready, setReady] = useState(false);
  const html = useMemo(
    () =>
      buildMapPage({
        scheme: theme.scheme,
        colors: {
          background: theme.colors.background,
          primary: theme.colors.primary,
          onPrimary: theme.colors.onPrimary,
          textPrimary: scrims.onPhoto, // names sit on a dark chip in both themes
          scrim: scrims.photoChip,
        },
        reduceMotion,
      }),
    [theme, reduceMotion],
  );
  const known = useMemo(() => new Set((pins ?? []).map((pin) => pin.id)), [pins]);

  const send = (command: MapCommand) => ref.current?.injectJavaScript(commandScript(command));

  const shownView = useRef<string | null>(null);
  const viewKey = view ? `${view.center.lat},${view.center.lng},${view.radiusM}` : null;
  useEffect(() => {
    if (!ready || !view || viewKey === shownView.current) return;
    send({
      type: 'view',
      center: view.center,
      radiusM: view.radiusM,
      animate: shownView.current !== null,
    });
    shownView.current = viewKey;
    // `view` is read through its key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, viewKey]);

  // Declared before the pins effect: when a search and its results land in one render, the
  // sweep starts first and then reveals them.
  const sentScan = useRef(0);
  useEffect(() => {
    if (!ready || scanId === sentScan.current) return;
    sentScan.current = scanId;
    send({ type: 'scan' });
  }, [ready, scanId]);

  const wasScanning = useRef(false);
  useEffect(() => {
    if (!ready) return;
    // A search that failed leaves no pins: stop the beam.
    if (!scanning && wasScanning.current && !pins) send({ type: 'stop' });
    wasScanning.current = scanning;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, scanning]);

  useEffect(() => {
    if (!ready) return;
    send(pins ? { type: 'pins', pins } : { type: 'clear' });
  }, [ready, pins]);

  const onMessage = (data: string) => {
    const message = parseMapMessage(data);
    if (!message) return;
    switch (message.type) {
      case 'ready':
        // A fresh page: show the view again; sweep only if a search is still running.
        shownView.current = null;
        sentScan.current = scanning ? -1 : scanId;
        wasScanning.current = scanning;
        setReady(true);
        break;
      case 'loaded':
        onUnavailable?.(false);
        break;
      case 'error':
        onUnavailable?.(true);
        break;
      case 'open':
        if (known.has(message.id)) onOpen(message.id);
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
      testID="companion-map"
    >
      {children}
    </MapWebView>
  );
}
