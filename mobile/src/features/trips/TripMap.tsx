import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { Chip } from '@/components/Chip';
import { Button } from '@/components/Form';
import type { PlaceSummary } from '@/features/explore/api';
import { MAP_CARD_INSET, MapCard } from '@/features/map/MapCard';
import { PlacesMap } from '@/features/map/PlacesMap';
import type { PlacePin } from '@/features/map/placesMapPage';
import {
  MAX_ROUTE_STOPS,
  stopsParam,
  useWalkingRoutesAvailable,
} from '@/features/map/walkingRoute';
import type { GeoPoint } from '@/features/map/webMap';
import { useAppTheme } from '@/theme/useAppTheme';

/** What the map needs of an item: a saved trip's items and an AI proposal's both fit. */
export interface MapItem {
  id: string;
  title: string;
  start_time: string | null;
  place: PlaceSummary | null;
}

export interface MapDay {
  id: string;
  day_index: number;
  items: MapItem[];
}

type Day = MapDay;
type Stop = { day: Day; item: MapItem & { place: PlaceSummary }; n: number };

/** A day's items that have a place, in the day's order, numbered from 1. */
export function stopsOf(day: Day): Stop[] {
  return day.items
    .filter((item): item is Stop['item'] => item.place !== null)
    .map((item, index) => ({ day, item, n: index + 1 }));
}

/**
 * The itinerary on a map (GUIDE-001): each day's stops that have a place, numbered in order and
 * joined by a dashed line (the order, not a walking route). Several days at once show each pin
 * with its day's number; one day shows its stops' numbers. A tap shows the stop, and its place opens.
 * Hidden when no item has a place.
 */
export function TripMap({ days, testID = 'trip-map' }: { days: MapDay[]; testID?: string }) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const [shown, setShown] = useState<number | 'all'>('all');
  const [picked, setPicked] = useState<string | null>(null);
  const walkingRoutes = useWalkingRoutesAvailable();

  const placedDays = useMemo(() => days.filter((day) => stopsOf(day).length > 0), [days]);
  const visibleDays =
    shown === 'all' ? placedDays : placedDays.filter((day) => day.day_index === shown);
  const stops = visibleDays.flatMap(stopsOf);
  // Several days at once: a pin shows its day; one day: its place in the day.
  const byDay = shown === 'all' && placedDays.length > 1;
  const pins: PlacePin[] = stops.map(({ day, item, n }) => ({
    id: item.id,
    lat: item.place.location.lat,
    lng: item.place.location.lng,
    title: item.title,
    badge: String(byDay ? day.day_index + 1 : n),
    label: t('map.stopA11y', { day: day.day_index + 1, number: n, title: item.title }),
  }));
  const lines: GeoPoint[][] = visibleDays.map((day) =>
    stopsOf(day).map(({ item }) => item.place.location),
  );
  const pick = stops.find((stop) => stop.item.id === picked);
  // One day on the map with two stops or more: its walking route can be previewed (GUIDE-003).
  const routeDay = visibleDays.length === 1 ? visibleDays[0] : undefined;
  const routeStops = routeDay ? stopsOf(routeDay) : [];
  const canRoute = walkingRoutes && routeStops.length >= 2 && routeStops.length <= MAX_ROUTE_STOPS;

  if (placedDays.length === 0) return null;
  return (
    <View style={{ gap: theme.spacing[2] }} testID={`${testID}-section`}>
      <Text
        accessibilityRole="header"
        style={[
          theme.typography.overline,
          styles.section,
          { color: theme.colors.primary, borderTopColor: theme.colors.divider },
        ]}
      >
        {t('map.tripMap').toUpperCase()}
      </Text>
      {placedDays.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View style={styles.chips}>
            <Chip
              label={t('map.allDays')}
              selected={shown === 'all'}
              onPress={() => {
                setShown('all');
                setPicked(null);
              }}
              testID={`${testID}-day-all`}
            />
            {placedDays.map((day) => (
              <Chip
                key={day.id}
                label={t('trips.dayShort', { number: day.day_index + 1 })}
                selected={shown === day.day_index}
                onPress={() => {
                  setShown(day.day_index);
                  setPicked(null);
                }}
                testID={`${testID}-day-${day.day_index}`}
              />
            ))}
          </View>
        </ScrollView>
      ) : null}
      <PlacesMap
        pins={pins}
        lines={lines}
        selectedId={picked}
        onSelect={setPicked}
        bottomInset={MAP_CARD_INSET}
        height={340}
        accessibilityLabel={t('map.tripA11y', { count: stops.length })}
        testID={testID}
      >
        {pick ? (
          <MapCard
            overline={[
              t('trips.dayShort', { number: pick.day.day_index + 1 }),
              t('map.stop', { number: pick.n }),
              pick.item.start_time,
            ]
              .filter(Boolean)
              .join(' · ')}
            title={pick.item.title}
            detail={pick.item.place.name}
            onOpen={() =>
              router.push({ pathname: '/places/[id]', params: { id: pick.item.place.id } })
            }
            onClose={() => setPicked(null)}
            testID={`${testID}-card`}
          />
        ) : null}
      </PlacesMap>
      {canRoute && routeDay ? (
        <Button
          label={t('map.previewDayRoute')}
          variant="secondary"
          icon="footsteps-outline"
          onPress={() => {
            const last = routeStops[routeStops.length - 1]!;
            router.push({
              pathname: '/places/[id]/route',
              params: {
                id: last.item.place.id,
                day: String(routeDay.day_index + 1),
                stops: stopsParam(
                  routeStops.map(({ item }) => ({
                    id: item.place.id,
                    lat: item.place.location.lat,
                    lng: item.place.location.lng,
                    name: item.place.name,
                  })),
                ),
              },
            });
          }}
          testID={`${testID}-route`}
        />
      ) : null}
      <View style={styles.legend}>
        <Ionicons name="information-circle-outline" size={14} color={theme.colors.textSecondary} />
        <Text
          style={[theme.typography.caption, styles.shrink, { color: theme.colors.textSecondary }]}
        >
          {t('map.orderNotRoute')}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 16 },
  chips: { flexDirection: 'row', gap: 8 },
  legend: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  shrink: { flexShrink: 1 },
});
