import { Linking, Platform } from 'react-native';

import type { GeoPoint } from './webMap';

/**
 * Walking directions to a place in the phone's own maps app (GUIDE-003, ADR-0037): Apple Maps
 * on iOS, Google Maps on Android (the app if installed, else the browser). Only the place's
 * public coordinates go in the link, and only when the traveller asks; the app never sends
 * where they are.
 */
export function walkingDirectionsUrl(
  to: GeoPoint,
  os: string = Platform.OS,
  via: readonly GeoPoint[] = [],
): string {
  const at = (p: GeoPoint) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;
  if (os === 'ios') return `https://maps.apple.com/?daddr=${at(to)}&dirflg=w`;
  // A day's stops on the way (Google Maps takes waypoints; Apple Maps only the destination).
  const waypoints = via.length ? `&waypoints=${encodeURIComponent(via.map(at).join('|'))}` : '';
  return `https://www.google.com/maps/dir/?api=1&destination=${at(to)}${waypoints}&travelmode=walking`;
}

/** Opens walking directions; false when no app could open them. */
export async function openWalkingDirections(
  to: GeoPoint,
  via: readonly GeoPoint[] = [],
): Promise<boolean> {
  try {
    await Linking.openURL(walkingDirectionsUrl(to, Platform.OS, via));
    return true;
  } catch {
    return false;
  }
}
