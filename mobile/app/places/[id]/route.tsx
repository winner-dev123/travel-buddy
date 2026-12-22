import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ApiProblem, getApiClient } from '@/api';
import { Button, Notice } from '@/components/Form';
import { getCoarsePosition } from '@/features/feed/location';
import { openWalkingDirections } from '@/features/map/directions';
import { PlacesMap } from '@/features/map/PlacesMap';
import type { PlacePin } from '@/features/map/placesMapPage';
import {
  formatDistance,
  formatDuration,
  parseNear,
  parseStops,
  previewWalkingRoute,
  useWalkingRoutesAvailable,
  type RoutePoint,
} from '@/features/map/walkingRoute';
import { useAppTheme } from '@/theme/useAppTheme';

/**
 * SCR-047 Walking route preview (GUIDE-003, ADR-0041): from where the traveller is to a place,
 * or along a trip day's stops, drawn on the map with its length and walking time. The traveller's
 * position (asked with the location primer the first time, rounded to about 110 m) is sent for
 * this one route and kept nowhere: the route is dropped from memory when the screen closes.
 * "Open in Maps" hands the walk itself to the phone's maps app.
 */
export default function WalkingRouteScreen() {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const params = useLocalSearchParams<{ id: string; stops?: string; day?: string }>();
  const stops = useMemo(() => parseStops(params.stops), [params.stops]);
  const available = useWalkingRoutesAvailable();
  // One stop: from where the traveller is. Several: along them, in order.
  const fromHere = stops.length === 1;
  const last = stops[stops.length - 1];

  // Shared with the home feed's "near me" (the same rounded device position).
  const position = useQuery({
    queryKey: ['device', 'coarse-position'],
    queryFn: getCoarsePosition,
    enabled: available && fromHere,
    staleTime: 60_000,
  });
  const here = position.data?.status === 'granted' ? parseNear(position.data.near) : null;
  const located = position.data?.status;
  const from: RoutePoint | null = fromHere ? here : stops[0] ? { place_id: stops[0].id } : null;
  const preview = useQuery({
    queryKey: ['walking-route', stops.map((stop) => stop.id), from],
    queryFn: () =>
      previewWalkingRoute(getApiClient(), {
        from: from!,
        via: stops.slice(fromHere ? 0 : 1, -1).map((stop) => ({ place_id: stop.id })),
        to: { place_id: last!.id },
      }),
    enabled: available && last !== undefined && from !== null,
    retry: false,
    gcTime: 0, // a route from the traveller's position isn't kept after the screen closes
  });
  const locating = fromHere && (position.isPending || position.isFetching);

  const route = preview.data;
  const pins: PlacePin[] = [
    ...(fromHere && here
      ? [
          {
            id: 'start',
            lat: here.lat,
            lng: here.lng,
            title: t('map.routeYou'),
            badge: null,
            label: t('map.routeYou'),
          },
        ]
      : []),
    ...stops.map((stop, index) => ({
      id: stop.id,
      lat: stop.lat,
      lng: stop.lng,
      title: stop.name,
      badge: fromHere ? null : String(index + 1),
      icon: fromHere ? 'location' : null,
      label: fromHere ? stop.name : t('map.routeStopA11y', { number: index + 1, name: stop.name }),
    })),
  ];
  const summary = route
    ? `${formatDistance(route.distance_m, t, i18n.language)} · ${formatDuration(route.duration_s, t)}`
    : null;
  const problem =
    preview.error instanceof ApiProblem
      ? preview.error.code === 'route_not_found'
        ? t('map.routeNotFound')
        : preview.error.code === 'routing_unavailable'
          ? t('map.routeUnavailable')
          : t('map.routeFailed')
      : preview.isError
        ? t('map.routeFailed')
        : null;
  const title = params.day ? t('map.dayRouteTitle', { day: params.day }) : t('map.routeTitle');

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title }} />
      <ScrollView contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}>
        {!last ? <Notice tone="error">{t('map.routeFailed')}</Notice> : null}
        {last && !available ? (
          <Notice tone="info" testID="route-unavailable">
            {t('map.routeUnavailable')}
          </Notice>
        ) : null}
        {last && available ? (
          <>
            <Text
              accessibilityRole="header"
              style={[theme.typography.title2, { color: theme.colors.primary }]}
            >
              {fromHere ? last.name : t('map.dayStops', { count: stops.length })}
            </Text>
            <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
              {fromHere ? t('map.routeFromHere') : stops.map((stop) => stop.name).join(' → ')}
            </Text>
            <PlacesMap
              pins={pins}
              route={route?.geometry.coordinates ?? null}
              height={360}
              accessibilityLabel={summary ? t('map.routeA11y', { summary }) : t('map.routeTitle')}
              testID="route-map"
            />
            {locating || preview.isFetching ? (
              <View style={styles.row} testID="route-loading">
                <ActivityIndicator color={theme.colors.primary} />
                <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
                  {locating ? t('map.routeLocating') : t('map.routeDrawing')}
                </Text>
              </View>
            ) : null}
            {fromHere && !locating && (located === 'denied' || located === 'unavailable') ? (
              <>
                <Notice tone="info" testID="route-no-location">
                  {located === 'denied' ? t('map.routeNoLocation') : t('map.routeLocationFailed')}
                </Notice>
                <Button
                  label={t('common.retry')}
                  variant="secondary"
                  onPress={() => void position.refetch()}
                  testID="route-retry-location"
                />
              </>
            ) : null}
            {problem ? (
              <>
                <Notice tone="error" testID="route-error">
                  {problem}
                </Notice>
                <Button
                  label={t('common.retry')}
                  variant="secondary"
                  onPress={() => void preview.refetch()}
                  testID="route-retry"
                />
              </>
            ) : null}
            {route && summary ? (
              <View
                style={[
                  styles.summary,
                  {
                    backgroundColor: theme.colors.surface,
                    borderColor: theme.colors.borderAccent,
                    borderRadius: theme.radii.md,
                    padding: theme.spacing[3],
                  },
                ]}
                accessible
                accessibilityLabel={t('map.routeSummaryA11y', { summary })}
                testID="route-summary"
              >
                <Ionicons name="walk-outline" size={24} color={theme.colors.primary} />
                <Text style={[theme.typography.title3, { color: theme.colors.textPrimary }]}>
                  {summary}
                </Text>
              </View>
            ) : null}
            {route ? (
              <Text
                style={[theme.typography.caption, { color: theme.colors.textSecondary }]}
                testID="route-attribution"
              >
                {t('map.routePreviewNote')} {route.attribution}
              </Text>
            ) : null}
            <Button
              label={t('map.openInMaps')}
              variant={route ? 'primary' : 'secondary'}
              icon="navigate-outline"
              onPress={() =>
                void openWalkingDirections(
                  last,
                  stops.slice(fromHere ? 0 : 1, -1).map(({ lat, lng }) => ({ lat, lng })),
                )
              }
              testID="route-open-in-maps"
            />
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  summary: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1 },
});
