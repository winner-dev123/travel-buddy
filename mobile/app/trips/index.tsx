import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery } from '@tanstack/react-query';
import { Stack, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getApiClient } from '@/api';
import { Button, Notice } from '@/components/Form';
import { exploreKeys, listTrips, type TripSummary } from '@/features/explore/api';
import {
  FeatureUnavailable,
  isFeatureDisabled,
  ServerFeature,
  useServerFlags,
} from '@/features/flags/serverFlags';
import { useAppTheme } from '@/theme/useAppTheme';

/** A calendar date ('2026-05-12') as a local date: `new Date(iso)` would be UTC midnight. */
function localDate(iso: string): Date {
  const [year = 1970, month = 1, day = 1] = iso.split('-').map(Number);
  return new Date(year, month - 1, day);
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** SCR-103 Trips: the trips I own or collaborate on. */
export default function TripsScreen() {
  return (
    <ServerFeature anyOf={['trips']}>
      <Trips />
    </ServerFeature>
  );
}

function Trips() {
  const { t, i18n } = useTranslation();
  const isOn = useServerFlags();
  const theme = useAppTheme();
  const router = useRouter();
  const trips = useQuery({ queryKey: exploreKeys.trips, queryFn: () => listTrips(getApiClient()) });

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: t('trips.title') }} />
      <ScrollView contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}>
        {isOn('ai_itineraries') ? (
          <Button
            label={t('explore.plan')}
            icon="sparkles"
            onPress={() => router.push('/trips/plan')}
          />
        ) : null}
        <Button
          label={t('trips.new')}
          variant="secondary"
          icon="add"
          onPress={() => router.push('/trips/new')}
          testID="trips-new"
        />
        {isFeatureDisabled(trips.error) ? (
          <FeatureUnavailable />
        ) : trips.isError ? (
          <Notice tone="error">{t('trips.loadFailed')}</Notice>
        ) : null}
        {trips.data && trips.data.length === 0 ? (
          <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
            {t('trips.empty')}
          </Text>
        ) : null}
        {(trips.data ?? []).map((trip) => (
          <TripCard
            key={trip.id}
            trip={trip}
            locale={i18n.language}
            onPress={() => router.push({ pathname: '/trips/[id]', params: { id: trip.id } })}
          />
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

/** A trip without a photo: a gold calendar tile for its first day, then name, places, dates. */
function TripCard({
  trip,
  locale,
  onPress,
}: {
  trip: TripSummary;
  locale: string;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const start = localDate(trip.start_date);
  const end = localDate(trip.end_date);
  const days = Math.round((end.getTime() - start.getTime()) / DAY_MS) + 1;
  const short: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' };
  const dates = t('trips.dates', {
    start: start.toLocaleDateString(locale, short),
    end: end.toLocaleDateString(locale, { ...short, year: 'numeric' }),
  });
  const places = trip.destinations.map((destination) => destination.name).join(' · ');
  const badges = [
    trip.role !== 'owner' ? t('trips.shared') : null,
    trip.origin !== 'manual' ? t('trips.aiPlan') : null,
  ].filter((badge): badge is string => badge !== null);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="link"
      accessibilityLabel={[trip.title, places, dates, t('trips.days', { count: days }), ...badges]
        .filter(Boolean)
        .join(', ')}
      style={({ pressed }) => [
        styles.card,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.borderAccent,
          borderRadius: theme.radii.lg,
          padding: theme.spacing[3],
          gap: theme.spacing[3],
          opacity: pressed ? 0.85 : 1,
        },
      ]}
      testID={`trip-${trip.id}`}
    >
      <View
        style={[
          styles.tile,
          {
            backgroundColor: theme.colors.primaryMuted,
            borderColor: theme.colors.borderStrong,
            borderRadius: theme.radii.md,
          },
        ]}
      >
        <Text style={[theme.typography.overline, { color: theme.colors.onPrimaryMuted }]}>
          {start.toLocaleDateString(locale, { month: 'short' }).toUpperCase()}
        </Text>
        <Text style={[theme.typography.title1, { color: theme.colors.primary }]}>
          {start.getDate()}
        </Text>
      </View>
      <View style={styles.body}>
        <Text numberOfLines={2} style={[theme.typography.title2, { color: theme.colors.primary }]}>
          {trip.title}
        </Text>
        {places ? (
          <View style={styles.line}>
            <Ionicons name="location-outline" size={15} color={theme.colors.primary} />
            <Text
              numberOfLines={1}
              style={[theme.typography.caption, styles.shrink, { color: theme.colors.textPrimary }]}
            >
              {places}
            </Text>
          </View>
        ) : null}
        <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
          {dates}
        </Text>
        <View style={styles.line}>
          <Ionicons name="calendar-outline" size={15} color={theme.colors.primary} />
          <Text style={[theme.typography.label, { color: theme.colors.primary }]}>
            {t('trips.days', { count: days })}
          </Text>
          {badges.map((badge) => (
            <Text
              key={badge}
              style={[
                theme.typography.caption,
                styles.badge,
                { backgroundColor: theme.colors.primaryMuted, color: theme.colors.onPrimaryMuted },
              ]}
            >
              {badge}
            </Text>
          ))}
        </View>
      </View>
      <Ionicons name="chevron-forward" size={20} color={theme.colors.primary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  card: { flexDirection: 'row', alignItems: 'center', borderWidth: 1 },
  tile: {
    width: 64,
    height: 72,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { flex: 1, gap: 4 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  shrink: { flexShrink: 1 },
  badge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, overflow: 'hidden' },
});
