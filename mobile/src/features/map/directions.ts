import { Linking, Platform } from 'react-native';

import type { GeoPoint } from './webMap';

/**
 * Walking directions to a place in the phone's own maps app (GUIDE-003, ADR-0037): Apple Maps
 * on iOS, Google Maps on Android (the app if installed, else the browser). Only the place's
 * public coordinates go in the link, and only when the traveller asks; the app never sends
 * where they are.
 */
export function walkingDirectionsUrl(to: GeoPoint, os: string = Platform.OS): string {
  const point = `${to.lat.toFixed(6)},${to.lng.toFixed(6)}`;
  return os === 'ios'
    ? `https://maps.apple.com/?daddr=${point}&dirflg=w`
    : `https://www.google.com/maps/dir/?api=1&destination=${point}&travelmode=walking`;
}

/** Opens walking directions; false when no app could open them. */
export async function openWalkingDirections(to: GeoPoint): Promise<boolean> {
  try {
    await Linking.openURL(walkingDirectionsUrl(to));
    return true;
  } catch {
    return false;
  }
}
