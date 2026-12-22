import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getApiClient } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import { ActionTile } from '@/components/ActionTile';
import { Chip } from '@/components/Chip';
import { FeatureGate } from '@/components/FeatureGate';
import { Button, Notice, TextField } from '@/components/Form';
import { NotificationBell } from '@/components/NotificationBell';
import { ScreenTitle } from '@/components/ScreenTitle';
import { UnderlineTabs } from '@/components/UnderlineTabs';
import {
  exploreKeys,
  destinationChildren,
  featuredDestinations,
  getDestination,
  listGuides,
  nearbyPlaces,
  searchPlaces,
  type PlaceSummary,
} from '@/features/explore/api';
import { DestinationCard } from '@/features/explore/DestinationCard';
import { DestinationPicker } from '@/features/explore/DestinationPicker';
import { PlaceRow } from '@/features/explore/PlaceRow';
import { placePhotoMedia, placePhotoUrl, usePlacePhotos } from '@/features/explore/placePhotos';
import {
  freshFix,
  getCoarsePosition,
  isApproximate,
  type DeviceFix,
} from '@/features/feed/location';
import { useServerFlags } from '@/features/flags/serverFlags';
import { OfflinePackages } from '@/features/offline/OfflinePackages';
import { MAP_CARD_INSET, MapCard } from '@/features/map/MapCard';
import { PlacesMap } from '@/features/map/PlacesMap';
import { placeIcon } from '@/features/map/placeIcons';
import { LocalProviders } from '@/features/providers/LocalProviders';
import { listAudioTours, tourKeys } from '@/features/tours/api';
import { PhotoViewer } from '@/features/feed/PhotoGallery';
import type { DestinationSummary, MediaRef } from '@/features/feed/types';
import { useAppTheme } from '@/theme/useAppTheme';

/** SCR-040 Explore: places in a destination or near me, and the AI planner entry (Phase 4). */
export default function ExploreScreen() {
  return (
    <FeatureGate feature="explore">
      <Explore />
    </FeatureGate>
  );
}

function Explore() {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const signedIn = useSessionStore((state) => state.status === 'signed_in');
  const [destination, setDestination] = useState<DestinationSummary | null>(null);
  const [near, setNear] = useState<string | null>(null);
  const [deviceFix, setDeviceFix] = useState<DeviceFix | undefined>(undefined);
  const [locating, setLocating] = useState(false);
  const [locationProblem, setLocationProblem] = useState<'denied' | 'unavailable' | null>(null);
  const [q, setQ] = useState('');
  const [placeView, setPlaceView] = useState<'list' | 'map'>('list');
  const [picked, setPicked] = useState<string | null>(null);
  const pickedPhotos = usePlacePhotos(picked);
  const [gallery, setGallery] = useState<MediaRef[] | null>(null);
  // Home's search sends a chosen town here as `?destination=<summary JSON>`.
  const { destination: sent, at } = useLocalSearchParams<{ destination?: string; at?: string }>();

  const detail = useQuery({
    queryKey: exploreKeys.destination(destination?.id ?? ''),
    queryFn: () => getDestination(getApiClient(), destination!.id),
    enabled: destination !== null,
  });
  const featured = useQuery({
    queryKey: ['destinations', 'featured'],
    queryFn: () => featuredDestinations(getApiClient()),
    enabled: destination === null,
    staleTime: 10 * 60 * 1000,
  });
  const children = useQuery({
    queryKey: ['destinations', 'children', destination?.id ?? ''],
    queryFn: () => destinationChildren(getApiClient(), destination!.id),
    enabled: destination !== null && destination.kind === 'city',
    staleTime: 10 * 60 * 1000,
  });
  const choose = (value: DestinationSummary | null) => {
    setDestination(value);
    setNear(null);
    setQ('');
    setLocationProblem(null); // a chosen destination answers "where", not the device
  };
  // Applied once per request: `at` tells a new request from a re-render of the same one.
  const [applied, setApplied] = useState<string | undefined>(undefined);
  if (sent && at !== applied) {
    setApplied(at);
    try {
      const parsed = JSON.parse(sent) as DestinationSummary;
      if (parsed && typeof parsed.id === 'string') choose(parsed);
    } catch {
      // a malformed link: stay where we are
    }
  }
  const isOn = useServerFlags();
  const guides = useQuery({
    queryKey: ['guides', 'destination', destination?.id ?? ''],
    queryFn: () => listGuides(getApiClient(), destination!.id),
    enabled: destination !== null && isOn('guides'),
  });
  const tours = useQuery({
    queryKey: tourKeys.list(destination?.id ?? ''),
    queryFn: () => listAudioTours(getApiClient(), destination!.id),
    enabled: destination !== null && isOn('guides'),
  });
  const point =
    near ??
    (detail.data
      ? `${detail.data.centroid.lat.toFixed(3)},${detail.data.centroid.lng.toFixed(3)}`
      : null);
  const term = q.trim();
  const places = useQuery({
    queryKey:
      term.length >= 2 && destination
        ? exploreKeys.search(destination.id, term)
        : exploreKeys.nearby(point ?? ''),
    queryFn: async (): Promise<PlaceSummary[]> => {
      if (term.length >= 2 && destination) {
        return searchPlaces(getApiClient(), destination.id, term);
      }
      if (deviceFix && point === deviceFix.near) {
        // A device position: fresh enough for the API, or taken again (LOC-007).
        const current = await freshFix(deviceFix);
        return nearbyPlaces(getApiClient(), current?.near ?? point, current);
      }
      return nearbyPlaces(getApiClient(), point!);
    },
    enabled: signedIn && ((term.length >= 2 && destination !== null) || point !== null),
  });

  const locate = async () => {
    setLocating(true);
    const position = await getCoarsePosition();
    setLocating(false);
    if (position.status === 'granted') {
      setLocationProblem(null);
      setDestination(null);
      setQ('');
      setNear(position.near);
      setDeviceFix(position.fix);
    } else {
      setLocationProblem(position.status);
    }
  };

  const heading = (text: string) => (
    <Text
      accessibilityRole="header"
      style={[theme.typography.title2, { color: theme.colors.textPrimary }]}
    >
      {text}
    </Text>
  );

  return (
    <SafeAreaView style={[styles.fill, { backgroundColor: theme.colors.background }]}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[4] }}>
        <ScreenTitle
          eyebrow={t('common.appName')}
          title={t('tabs.explore')}
          trailing={signedIn ? <NotificationBell testID="explore-notifications" /> : undefined}
        />
        <DestinationPicker
          value={destination}
          onChange={choose}
          onPlace={(place) => router.push({ pathname: '/places/[id]', params: { id: place.id } })}
          testID="explore-destination"
        />
        {destination ? (
          // SCR-024: the destination's own page (its stories, guides, following it in the feed).
          <Button
            label={t('destinationPage.open', { place: destination.name })}
            variant="ghost"
            icon="compass-outline"
            onPress={() =>
              router.push({ pathname: '/destinations/[id]', params: { id: destination.id } })
            }
            testID="explore-destination-page"
          />
        ) : null}
        {destination === null && (featured.data ?? []).length > 0 ? (
          <View style={{ gap: theme.spacing[3] }} testID="explore-featured">
            {heading(t('explore.popular'))}
            {(featured.data ?? []).map((item) => (
              <DestinationCard
                key={item.id}
                destination={item}
                onPress={() => choose(item)}
                testID={`explore-featured-${item.slug}`}
              />
            ))}
          </View>
        ) : null}
        {signedIn ? (
          <View style={{ gap: theme.spacing[2] }}>
            {isOn('ai_itineraries') && isOn('trips') ? (
              <Button
                label={t('explore.plan')}
                icon="sparkles"
                onPress={() => router.push('/trips/plan')}
                testID="explore-plan"
              />
            ) : null}
            {isOn('ai_assistant') ? (
              <Button
                label={t('assistant.ask')}
                variant="secondary"
                icon="chatbubble-ellipses-outline"
                onPress={() =>
                  router.push({
                    pathname: '/assistant',
                    params: destination
                      ? { destination: destination.id, destinationName: destination.name }
                      : {},
                  })
                }
                testID="explore-assistant"
              />
            ) : null}
            {isOn('trips') || isOn('offline_packages') ? (
              <View style={[styles.tiles, { gap: theme.spacing[2] }]}>
                {isOn('trips') ? (
                  <ActionTile
                    label={t('explore.myTrips')}
                    icon="map-outline"
                    onPress={() => router.push('/trips')}
                    testID="explore-trips"
                  />
                ) : null}
                {isOn('offline_packages') ? (
                  <ActionTile
                    label={t('offline.downloads')}
                    icon="cloud-download-outline"
                    onPress={() => router.push('/downloads')}
                    testID="explore-downloads"
                  />
                ) : null}
              </View>
            ) : null}
          </View>
        ) : (
          <Notice tone="info">{t('explore.signInToPlan')}</Notice>
        )}

        {destination && (children.data ?? []).length > 0 ? (
          <View style={{ gap: theme.spacing[2] }}>
            <Text style={[theme.typography.label, { color: theme.colors.textSecondary }]}>
              {t('explore.neighbourhoods', { place: destination.name })}
            </Text>
            <View style={styles.chips} testID="explore-children">
              {(children.data ?? []).map((item) => (
                <Chip
                  key={item.id}
                  label={item.name}
                  onPress={() => choose(item)}
                  testID={`explore-child-${item.slug}`}
                />
              ))}
            </View>
          </View>
        ) : null}
        {(guides.data ?? []).length > 0 ? heading(t('guides.title')) : null}
        {(guides.data ?? []).map((guide) => (
          <Pressable
            key={guide.id}
            onPress={() => router.push({ pathname: '/guides/[id]', params: { id: guide.id } })}
            accessibilityRole="link"
            accessibilityLabel={guide.title}
            style={[styles.row, { borderColor: theme.colors.divider }]}
            testID={`guide-${guide.id}`}
          >
            <Text style={[theme.typography.bodyStrong, { color: theme.colors.textPrimary }]}>
              {guide.title}
            </Text>
            <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
              {guide.entitled ? guide.summary : t('guides.premium')}
            </Text>
          </Pressable>
        ))}
        {destination && (tours.data ?? []).length > 0 ? (
          <Pressable
            onPress={() =>
              router.push({
                pathname: '/tours',
                params: { destinationId: destination.id, name: destination.name },
              })
            }
            accessibilityRole="link"
            style={[styles.row, { borderColor: theme.colors.divider }]}
            testID="explore-tours"
          >
            <Text style={[theme.typography.bodyStrong, { color: theme.colors.textPrimary }]}>
              {t('tours.title')}
            </Text>
            <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
              {t('tours.available', { count: (tours.data ?? []).length })}
            </Text>
          </Pressable>
        ) : null}
        {destination && isOn('provider_marketplace') ? (
          <LocalProviders destination={destination} />
        ) : null}
        {destination && signedIn && isOn('offline_packages') ? (
          <OfflinePackages destination={destination} />
        ) : null}
        {destination ? (
          <TextField
            label={t('explore.searchPlaces', { place: destination.name })}
            value={q}
            onChangeText={setQ}
            placeholder={t('explore.searchPlacesPlaceholder')}
            autoCorrect={false}
            testID="explore-search"
          />
        ) : null}
        <Button
          label={t('explore.nearMe')}
          variant="secondary"
          icon="navigate-outline"
          onPress={() => void locate()}
          busy={locating}
          testID="explore-near-me"
        />
        {locationProblem ? (
          <Notice tone="info" testID={`explore-location-${locationProblem}`}>
            {locationProblem === 'denied'
              ? t('explore.locationDenied')
              : t('feed.nearby.unavailable')}
          </Notice>
        ) : null}
        {near !== null && isApproximate(deviceFix) ? (
          <View style={{ gap: theme.spacing[2] }} testID="explore-approximate">
            <Notice tone="info">{t('explore.approximate')}</Notice>
            <Button
              label={t('explore.openSettings')}
              variant="secondary"
              icon="settings-outline"
              onPress={() => void Linking.openSettings().catch(() => undefined)}
              testID="explore-open-settings"
            />
          </View>
        ) : null}
        {!signedIn ? null : places.isError ? (
          <Notice tone="error">{t('explore.loadFailed')}</Notice>
        ) : places.data && places.data.length === 0 ? (
          <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
            {t('explore.noPlaces')}
          </Text>
        ) : null}
        {places.data && places.data.length > 0 ? (
          <UnderlineTabs
            tabs={[
              { value: 'list', label: t('map.list'), testID: 'explore-view-list' },
              { value: 'map', label: t('map.map'), testID: 'explore-view-map' },
            ]}
            selected={placeView}
            onSelect={setPlaceView}
            testID="explore-places-view"
          />
        ) : null}
        {places.data && places.data.length > 0 && placeView === 'map' ? (
          <PlacesMap
            pins={places.data.map((place) => ({
              id: place.id,
              lat: place.location.lat,
              lng: place.location.lng,
              title: place.name,
              badge: null,
              icon: placeIcon(place.category),
              label: `${place.name}, ${t(`explore.categories.${place.category}`)}`,
            }))}
            selectedId={picked}
            onSelect={setPicked}
            bottomInset={MAP_CARD_INSET}
            height={420}
            accessibilityLabel={t('map.placesA11y', { count: places.data.length })}
            testID="explore-map"
          >
            {(() => {
              const place = places.data.find((p) => p.id === picked);
              const cover = place ? pickedPhotos.data?.[0] : undefined;
              return place ? (
                <MapCard
                  overline={t(`explore.categories.${place.category}`)}
                  title={place.name}
                  photo={
                    cover
                      ? {
                          uri: placePhotoUrl(place.id, 0, 'small'),
                          count: pickedPhotos.data?.length ?? 1,
                          onPress: () =>
                            setGallery(placePhotoMedia(place.id, pickedPhotos.data ?? [])),
                        }
                      : null
                  }
                  onOpen={() => router.push({ pathname: '/places/[id]', params: { id: place.id } })}
                  onClose={() => setPicked(null)}
                  testID="explore-map-card"
                />
              ) : null;
            })()}
          </PlacesMap>
        ) : (
          (places.data ?? []).map((place) => (
            <PlaceRow
              key={place.id}
              place={place}
              onOpen={() => router.push({ pathname: '/places/[id]', params: { id: place.id } })}
            />
          ))
        )}
      </ScrollView>
      {gallery ? <PhotoViewer photos={gallery} start={0} onClose={() => setGallery(null)} /> : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  row: { borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 10, gap: 2 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tiles: { flexDirection: 'row' },
});
