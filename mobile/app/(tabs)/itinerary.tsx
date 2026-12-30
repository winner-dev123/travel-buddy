import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getApiClient } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import { Chip } from '@/components/Chip';
import { Button, Notice } from '@/components/Form';
import { ScreenTitle } from '@/components/ScreenTitle';
import { ServerFeature } from '@/features/flags/serverFlags';
import {
  isItineraryLocked,
  itineraryKeys,
  listMyItineraries,
  listSharedItineraries,
  type ItinerarySummary,
} from '@/features/itineraries/api';
import {
  dateRange,
  fromPinId,
  overviewPins,
  routePins,
  visitName,
} from '@/features/itineraries/format';
import { ItineraryLocked } from '@/features/itineraries/ItineraryLocked';
import { MAP_CARD_INSET, MapCard } from '@/features/map/MapCard';
import { PlacesMap } from '@/features/map/PlacesMap';
import { useAppTheme } from '@/theme/useAppTheme';

/**
 * SCR-173 Travel itinerary (ITIN-002; ADR-0043): a map of every place visited, the itineraries
 * below it, newest first. Choosing an itinerary draws its route (its visits in order, joined by a
 * line); with none chosen the map shows the places only, and a tapped place opens that visit.
 * Premium only: without it the itineraries are kept, locked, and come back with Premium.
 */
export default function ItineraryTab() {
  const status = useSessionStore((state) => state.status);
  return (
    <ServerFeature anyOf={['itineraries']}>
      {status === 'signed_in' ? <Overview /> : <SignedOut restoring={status === 'restoring'} />}
    </ServerFeature>
  );
}

/** Guests have no itinerary: invite them to sign in instead of asking the API and failing. */
function SignedOut({ restoring }: { restoring: boolean }) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  return (
    <SafeAreaView
      edges={['top']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <View style={{ padding: theme.spacing[4], gap: theme.spacing[4] }}>
        <ScreenTitle brand title={t('itinerary.title')} />
        {restoring ? (
          <ActivityIndicator color={theme.colors.primary} />
        ) : (
          <View style={{ gap: theme.spacing[4] }} testID="itinerary-signed-out">
            <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
              {t('itinerary.signedOutBody')}
            </Text>
            <Button
              label={t('account.goToSignIn')}
              onPress={() => router.push('/sign-in')}
              testID="itinerary-sign-in"
            />
          </View>
        )}
      </View>
    </SafeAreaView>
  );
}

function Overview() {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const mine = useQuery({
    queryKey: itineraryKeys.mine,
    queryFn: () => listMyItineraries(getApiClient()),
  });
  const shared = useQuery({
    queryKey: itineraryKeys.shared,
    queryFn: () => listSharedItineraries(getApiClient()),
  });
  const locked = isItineraryLocked(mine.error);
  const itineraries = useMemo(() => mine.data?.data ?? [], [mine.data]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pickedPin, setPickedPin] = useState<string | null>(null);
  const selected = itineraries.find((entry) => entry.id === selectedId) ?? null;

  const { pins, lines } = useMemo(
    () => (selected ? routePins(selected, t) : { pins: overviewPins(itineraries, t), lines: [] }),
    [selected, itineraries, t],
  );
  const picked = pickedPin ? fromPinId(pickedPin) : null;
  const pickedTrip = picked ? itineraries.find((entry) => entry.id === picked.itineraryId) : null;
  const pickedStop = pickedTrip?.stops.find((stop) => stop.id === picked?.visitId) ?? null;

  const choose = (id: string) => {
    setPickedPin(null);
    setSelectedId((current) => (current === id ? null : id));
  };
  const openVisit = (itineraryId: string, visitId: string) =>
    router.push({ pathname: '/itineraries/visit', params: { id: itineraryId, visit: visitId } });

  return (
    <SafeAreaView
      edges={['top']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <ScrollView
        contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}
        refreshControl={
          <RefreshControl
            refreshing={mine.isRefetching}
            onRefresh={() => {
              void mine.refetch();
              void shared.refetch();
            }}
            tintColor={theme.colors.primary}
          />
        }
        testID="itinerary-screen"
      >
        <ScreenTitle
          brand
          title={t('itinerary.title')}
          trailing={
            mine.isSuccess ? (
              <Pressable
                onPress={() => router.push('/itineraries/new')}
                accessibilityRole="button"
                accessibilityLabel={t('itinerary.new')}
                hitSlop={8}
                testID="itinerary-new"
              >
                <Ionicons name="add-circle-outline" size={28} color={theme.colors.primary} />
              </Pressable>
            ) : undefined
          }
        />
        {mine.isPending ? <ActivityIndicator color={theme.colors.primary} /> : null}
        {locked ? <ItineraryLocked /> : null}
        {mine.isError && !locked ? (
          <Notice tone="error" testID="itinerary-error">
            {t('itinerary.loadFailed')}
          </Notice>
        ) : null}
        {mine.isSuccess ? (
          <>
            {itineraries.length > 0 ? (
              <PlacesMap
                pins={pins}
                lines={lines}
                selectedId={pickedPin}
                onSelect={setPickedPin}
                bottomInset={MAP_CARD_INSET}
                height={300}
                accessibilityLabel={
                  selected
                    ? t('itinerary.routeA11y', { title: selected.title, count: pins.length })
                    : t('itinerary.mapA11y', { count: pins.length })
                }
                testID="itinerary-map"
              >
                {pickedTrip && pickedStop ? (
                  <MapCard
                    overline={pickedTrip.title}
                    title={visitName(pickedStop, t)}
                    onOpen={() => openVisit(pickedTrip.id, pickedStop.id)}
                    onClose={() => setPickedPin(null)}
                    testID="itinerary-map-card"
                  />
                ) : null}
              </PlacesMap>
            ) : null}
            {selected ? (
              <View style={styles.row}>
                <Chip
                  label={t('itinerary.showAll')}
                  icon="close-outline"
                  onPress={() => {
                    setSelectedId(null);
                    setPickedPin(null);
                  }}
                  testID="itinerary-show-all"
                />
              </View>
            ) : null}
            <Text
              accessibilityRole="header"
              style={[theme.typography.overline, { color: theme.colors.primary }]}
            >
              {t('itinerary.yours').toUpperCase()}
            </Text>
            {itineraries.length === 0 ? (
              <View style={{ gap: theme.spacing[3] }} testID="itinerary-empty">
                <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
                  {t('itinerary.empty')}
                </Text>
                <Button
                  label={t('itinerary.new')}
                  icon="add"
                  onPress={() => router.push('/itineraries/new')}
                  testID="itinerary-empty-new"
                />
              </View>
            ) : (
              itineraries.map((itinerary) => (
                <ItineraryRow
                  key={itinerary.id}
                  itinerary={itinerary}
                  selected={itinerary.id === selectedId}
                  onPress={() => choose(itinerary.id)}
                  onOpen={() =>
                    router.push({ pathname: '/itineraries/[id]', params: { id: itinerary.id } })
                  }
                  locale={i18n.language}
                />
              ))
            )}
          </>
        ) : null}
        {(shared.data?.data.length ?? 0) > 0 ? (
          <View style={{ gap: theme.spacing[3] }} testID="itinerary-shared">
            <Text
              accessibilityRole="header"
              style={[theme.typography.overline, { color: theme.colors.primary }]}
            >
              {t('itinerary.shared').toUpperCase()}
            </Text>
            {shared.data?.data.map((itinerary) => (
              <ItineraryRow
                key={itinerary.id}
                itinerary={itinerary}
                selected={false}
                onPress={() =>
                  router.push({ pathname: '/itineraries/[id]', params: { id: itinerary.id } })
                }
                locale={i18n.language}
              />
            ))}
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function ItineraryRow({
  itinerary,
  selected,
  onPress,
  onOpen,
  locale,
}: {
  itinerary: ItinerarySummary;
  selected: boolean;
  onPress: () => void;
  /** Mine: the row shows the route; this opens the itinerary. */
  onOpen?: () => void;
  locale: string;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const when = dateRange(itinerary.start_date, itinerary.end_date, locale, t);
  const cover = itinerary.cover?.status === 'ready' ? itinerary.cover.url : null;
  const details = [
    itinerary.role === 'viewer' ? itinerary.owner.display_name : null,
    when,
    t('itinerary.places', { count: itinerary.stops.length }),
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <View
      style={[
        styles.card,
        {
          borderColor: selected ? theme.colors.primary : theme.colors.divider,
          backgroundColor: selected ? theme.colors.primaryMuted : theme.colors.surface,
          borderRadius: theme.radii.lg,
          padding: theme.spacing[3],
          gap: theme.spacing[3],
        },
      ]}
    >
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityState={{ selected }}
        accessibilityHint={onOpen ? t('itinerary.showRouteHint') : undefined}
        style={[styles.item, { gap: theme.spacing[3] }]}
        testID={`itinerary-row-${itinerary.id}`}
      >
        {cover ? (
          <Image
            source={{ uri: cover }}
            style={[styles.cover, { borderRadius: theme.radii.md }]}
            accessible={false}
          />
        ) : (
          <View
            style={[
              styles.cover,
              styles.center,
              { borderRadius: theme.radii.md, backgroundColor: theme.colors.primaryMuted },
            ]}
          >
            <Ionicons name="map-outline" size={22} color={theme.colors.primary} />
          </View>
        )}
        <View style={styles.shrink}>
          <Text
            numberOfLines={2}
            style={[theme.typography.title2, { color: theme.colors.textPrimary }]}
          >
            {itinerary.title}
          </Text>
          <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
            {details}
          </Text>
        </View>
      </Pressable>
      {selected && onOpen ? (
        <Button
          label={t('itinerary.open')}
          variant="secondary"
          icon="chevron-forward"
          onPress={onOpen}
          testID={`itinerary-open-${itinerary.id}`}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  item: { flexDirection: 'row', alignItems: 'center' },
  card: { borderWidth: StyleSheet.hairlineWidth },
  cover: { width: 56, height: 56 },
  center: { alignItems: 'center', justifyContent: 'center' },
  shrink: { flex: 1, flexShrink: 1, gap: 2 },
});
