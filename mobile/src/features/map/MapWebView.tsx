import { forwardRef, type ComponentType, type ReactNode, type RefAttributes } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import WebViewBase, { type WebViewMessageEvent, type WebViewProps } from 'react-native-webview';
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes';

import { useAppTheme } from '@/theme/useAppTheme';

export interface MapHandle {
  injectJavaScript: (script: string) => void;
}
// The library's class typing defaults its generic to `undefined`, which makes every prop `never`.
const WebView = WebViewBase as unknown as ComponentType<WebViewProps & RefAttributes<MapHandle>>;

/** Attribution links in the map open in the browser; nothing else may leave the page. */
const ATTRIBUTION_HOSTS = new Set([
  'openfreemap.org',
  'www.openfreemap.org',
  'openmaptiles.org',
  'www.openmaptiles.org',
  'openstreetmap.org',
  'www.openstreetmap.org',
  'maplibre.org',
  // The credit of downloaded map regions (ADR-0041).
  'protomaps.com',
  'www.protomaps.com',
]);

export function handleMapNavigation(request: ShouldStartLoadRequest): boolean {
  if (request.url.startsWith('about:') || request.url.startsWith('data:')) return true;
  try {
    const url = new URL(request.url);
    if (url.protocol === 'https:' && ATTRIBUTION_HOSTS.has(url.hostname)) {
      void Linking.openURL(url.toString());
    }
  } catch {
    // not a URL: refuse it
  }
  return false;
}

export interface MapWebViewProps {
  /** The page (from a map page builder). */
  html: string;
  onMessage: (data: string) => void;
  /** A new page started loading: commands must wait for its `ready`. */
  onLoadStart: () => void;
  height: number;
  accessibilityLabel: string;
  testID: string;
  /** Overlays drawn on top of the map (chips, cards, legends). */
  children?: ReactNode;
}

/**
 * A map page in a locked-down WebView (ADR-0030): it can't navigate, open windows, read files or
 * ask for the device location, and only attribution links leave it (in the browser). Framed
 * with the gold hairline of the design package.
 */
export const MapWebView = forwardRef<MapHandle, MapWebViewProps>(function MapWebView(
  { html, onMessage, onLoadStart, height, accessibilityLabel, testID, children },
  ref,
) {
  const theme = useAppTheme();
  return (
    <View
      style={[
        styles.frame,
        {
          height,
          borderRadius: theme.radii.xl,
          borderColor: theme.colors.borderAccent,
          backgroundColor: theme.colors.background,
        },
      ]}
    >
      <WebView
        ref={ref}
        testID={testID}
        accessibilityLabel={accessibilityLabel}
        source={{ html }}
        originWhitelist={['about:*', 'data:*']}
        onShouldStartLoadWithRequest={handleMapNavigation}
        onLoadStart={onLoadStart}
        onMessage={(event: WebViewMessageEvent) => onMessage(event.nativeEvent.data)}
        javaScriptEnabled
        domStorageEnabled={false}
        geolocationEnabled={false}
        allowFileAccess={false}
        allowsLinkPreview={false}
        setSupportMultipleWindows={false}
        mixedContentMode="never"
        textZoom={100}
        nestedScrollEnabled
        scrollEnabled={false}
        bounces={false}
        overScrollMode="never"
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={false}
        style={[styles.web, { backgroundColor: theme.colors.background }]}
      />
      <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
        {children}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  frame: { overflow: 'hidden', borderWidth: 1 },
  web: { flex: 1 },
});
