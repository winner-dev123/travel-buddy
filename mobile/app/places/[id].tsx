import Ionicons from '@expo/vector-icons/Ionicons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getApiClient } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import { Button, Notice } from '@/components/Form';
import {
  DEFAULT_COLLECTION,
  exploreKeys,
  getPlace,
  listSavedPlaces,
  savePlace,
  unsavePlace,
} from '@/features/explore/api';
import { OpeningHoursCard } from '@/features/explore/OpeningHoursCard';
import { placePhotoMedia, usePlacePhotos } from '@/features/explore/placePhotos';
import { SavePlaceSheet } from '@/features/explore/SavePlaceSheet';
import { PhotoViewer } from '@/features/feed/PhotoGallery';
import { openWalkingDirections } from '@/features/map/directions';
import { PlacesMap } from '@/features/map/PlacesMap';
import { placeIcon } from '@/features/map/placeIcons';
import { stopsParam, useWalkingRoutesAvailable } from '@/features/map/walkingRoute';
import { scrims } from '@/theme/tokens';
import { useAppTheme } from '@/theme/useAppTheme';

// Opening hours, website and phone are in the opening hours card (from OpenStreetMap).
const SHOWN_ATTRIBUTES = ['cuisine', 'wheelchair'] as const;

/** SCR-041 Place detail: licensed data with its source and freshness (DEST-003), save. */
export default function PlaceScreen() {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const queryClient = useQueryClient();
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const signedIn = useSessionStore((state) => state.status === 'signed_in');
  const walkingRoutes = useWalkingRoutesAvailable();
  const [noMapsApp, setNoMapsApp] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const place = useQuery({
    queryKey: exploreKeys.place(id),
    queryFn: () => getPlace(getApiClient(), id),
  });
  const saved = useQuery({
    queryKey: exploreKeys.saved,
    queryFn: () => listSavedPlaces(getApiClient()),
    enabled: signedIn,
  });
  const photos = usePlacePhotos(id);
  const gallery = placePhotoMedia(id, photos.data ?? []);
  // TRIP-003: a place can be in several collections, each with its own note.
  const entries = (saved.data ?? []).filter((entry) => entry.place.id === id);
  const isSaved = entries.length > 0;
  const collections = [...new Set((saved.data ?? []).map((entry) => entry.collection))];
  const refreshSaved = () => void queryClient.invalidateQueries({ queryKey: exploreKeys.saved });
  const save = useMutation({
    mutationFn: (choice: { collection: string; note: string | null }) =>
      savePlace(getApiClient(), id, choice),
    onSuccess: () => {
      setSaving(false);
      refreshSaved();
    },
  });
  const unsave = useMutation({
    mutationFn: () =>
      Promise.all(entries.map((entry) => unsavePlace(getApiClient(), id, entry.collection))),
    onSuccess: refreshSaved,
  });
  const collectionName = (name: string) =>
    name === DEFAULT_COLLECTION ? t('saved.defaultCollection') : name;

  const data = place.data;
  const checked = data ? new Date(data.data_freshness_at).toLocaleDateString(i18n.language) : '';
  const text = (value: string, strong = false) => (
    <Text
      style={[
        strong ? theme.typography.bodyStrong : theme.typography.body,
        { color: theme.colors.textPrimary },
      ]}
    >
      {value}
    </Text>
  );

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: t('explore.place') }} />
      <ScrollView contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}>
        {place.isError ? <Notice tone="error">{t('explore.placeMissing')}</Notice> : null}
        {data ? (
          <>
            <Text
              accessibilityRole="header"
              style={[theme.typography.title1, { color: theme.colors.primary }]}
            >
              {data.name}
            </Text>
            <View style={styles.row}>
              <Ionicons name="location-outline" size={18} color={theme.colors.primary} />
              <Text
                style={[theme.typography.body, styles.shrink, { color: theme.colors.textPrimary }]}
              >
                {[t(`explore.categories.${data.category}`), data.address?.locality]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </View>
            <View style={[styles.rule, { backgroundColor: theme.colors.divider }]} />
            <PlacesMap
              pins={[
                {
                  id: data.id,
                  lat: data.location.lat,
                  lng: data.location.lng,
                  title: data.name,
                  badge: null,
                  icon: placeIcon(data.category),
                  label: data.name,
                },
              ]}
              selectedId={data.id}
              interactive={false}
              height={180}
              accessibilityLabel={t('map.placeA11y', { name: data.name })}
              testID="place-map"
            >
              {gallery.length > 0 ? (
                // The whole map, below the map credit, opens the photos (the pin is in its middle).
                <Pressable
                  onPress={() => setGalleryOpen(true)}
                  accessibilityRole="imagebutton"
                  accessibilityLabel={t('map.openPhotos', {
                    count: gallery.length,
                    name: data.name,
                  })}
                  style={styles.photosArea}
                  testID="place-map-photos"
                >
                  <View style={[styles.photosChip, { borderRadius: theme.radii.pill }]}>
                    <Ionicons name="images-outline" size={14} color={scrims.onPhoto} />
                    <Text style={[theme.typography.caption, { color: scrims.onPhoto }]}>
                      {t('map.photoCount', { count: gallery.length })}
                    </Text>
                  </View>
                </Pressable>
              ) : null}
            </PlacesMap>
            {galleryOpen && gallery.length > 0 ? (
              <PhotoViewer photos={gallery} start={0} onClose={() => setGalleryOpen(false)} />
            ) : null}
            {data.status === 'active' && signedIn && walkingRoutes ? (
              <Button
                label={t('map.previewRoute')}
                icon="footsteps-outline"
                onPress={() =>
                  router.push({
                    pathname: '/places/[id]/route',
                    params: {
                      id: data.id,
                      stops: stopsParam([
                        {
                          id: data.id,
                          lat: data.location.lat,
                          lng: data.location.lng,
                          name: data.name,
                        },
                      ]),
                    },
                  })
                }
                testID="place-route-preview"
              />
            ) : null}
            {data.status === 'active' ? (
              <Button
                label={t('map.walkingDirections')}
                variant="secondary"
                icon="walk-outline"
                onPress={() =>
                  void openWalkingDirections(data.location).then((opened) => setNoMapsApp(!opened))
                }
                testID="place-directions"
              />
            ) : null}
            {noMapsApp ? <Notice tone="error">{t('map.noMapsApp')}</Notice> : null}
            {data.status === 'closed_permanently' ? (
              <Notice tone="error">{t('explore.closed')}</Notice>
            ) : null}
            {data.address
              ? text(
                  [data.address.line1, data.address.locality, data.address.postal_code]
                    .filter(Boolean)
                    .join(', '),
                )
              : null}
            <OpeningHoursCard placeId={data.id} active={data.status === 'active'} />
            <View style={{ gap: theme.spacing[1] }} testID="place-attributes">
              {SHOWN_ATTRIBUTES.filter((key) => typeof data.attributes[key] === 'string').map(
                (key) => (
                  <Text
                    key={key}
                    style={[theme.typography.body, { color: theme.colors.textPrimary }]}
                  >
                    {t(`explore.attributes.${key}`)}: {String(data.attributes[key])}
                  </Text>
                ),
              )}
            </View>
            <View
              style={[
                styles.provenance,
                {
                  backgroundColor: theme.colors.surface,
                  borderColor: theme.colors.borderAccent,
                  borderRadius: theme.radii.md,
                  padding: theme.spacing[3],
                },
              ]}
            >
              <View
                accessible
                accessibilityLabel={`${t('explore.dataSource')}: ${data.attribution.text}`}
                style={[styles.cell, { gap: theme.spacing[2] }]}
                testID="place-attribution"
              >
                <Ionicons name="server-outline" size={22} color={theme.colors.primary} />
                <View style={styles.shrink}>
                  <Text style={[theme.typography.overline, { color: theme.colors.textSecondary }]}>
                    {t('explore.dataSource').toUpperCase()}
                  </Text>
                  <Text style={[theme.typography.caption, { color: theme.colors.textPrimary }]}>
                    {data.attribution.text}
                  </Text>
                </View>
              </View>
              <View style={[styles.split, { backgroundColor: theme.colors.divider }]} />
              <View
                accessible
                accessibilityLabel={`${t('explore.freshnessLabel')}: ${checked}, ${
                  data.data_stale ? t('explore.mayBeStale') : t('explore.upToDate')
                }`}
                style={[styles.cell, { gap: theme.spacing[2] }]}
                testID="place-freshness"
              >
                <Ionicons name="time-outline" size={22} color={theme.colors.primary} />
                <View style={styles.shrink}>
                  <Text style={[theme.typography.overline, { color: theme.colors.textSecondary }]}>
                    {t('explore.freshnessLabel').toUpperCase()}
                  </Text>
                  <Text style={[theme.typography.caption, { color: theme.colors.textPrimary }]}>
                    {t('explore.checkedOn', { date: checked })}
                  </Text>
                  <View style={styles.row}>
                    <View
                      style={[
                        styles.dot,
                        {
                          backgroundColor: data.data_stale
                            ? theme.colors.textSecondary
                            : theme.colors.primary,
                        },
                      ]}
                    />
                    <Text
                      style={[
                        theme.typography.caption,
                        {
                          color: data.data_stale
                            ? theme.colors.textSecondary
                            : theme.colors.primary,
                        },
                      ]}
                    >
                      {data.data_stale ? t('explore.mayBeStale') : t('explore.upToDate')}
                    </Text>
                  </View>
                </View>
              </View>
            </View>
            {data.data_stale ? <Notice tone="info">{t('explore.stale')}</Notice> : null}
            {signedIn && isSaved ? (
              <View style={{ gap: theme.spacing[1] }} testID="place-saved-in">
                <View style={styles.row}>
                  <Ionicons name="bookmark" size={16} color={theme.colors.primary} />
                  <Text
                    style={[theme.typography.label, styles.shrink, { color: theme.colors.primary }]}
                  >
                    {t('saved.savedIn', {
                      collections: entries
                        .map((entry) => collectionName(entry.collection))
                        .join(', '),
                    })}
                  </Text>
                </View>
                {entries
                  .filter((entry) => entry.note)
                  .map((entry) => (
                    <Text
                      key={entry.collection}
                      accessibilityLabel={t('saved.noteA11y', { note: entry.note })}
                      style={[theme.typography.body, { color: theme.colors.textSecondary }]}
                    >
                      {entry.note}
                    </Text>
                  ))}
              </View>
            ) : null}
            {signedIn ? (
              <Button
                label={isSaved ? t('explore.unsave') : t('explore.save')}
                variant={isSaved ? 'secondary' : 'primary'}
                onPress={() => (isSaved ? unsave.mutate() : setSaving(true))}
                busy={unsave.isPending}
                disabled={saved.isLoading}
                testID="place-save"
              />
            ) : null}
            {unsave.isError ? <Notice tone="error">{t('user.actionFailed')}</Notice> : null}
            {saving ? (
              <SavePlaceSheet
                placeName={data.name}
                collections={collections}
                busy={save.isPending}
                error={save.isError ? t('user.actionFailed') : null}
                onSave={(choice) => save.mutate(choice)}
                onClose={() => setSaving(false)}
              />
            ) : null}
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  shrink: { flexShrink: 1 },
  rule: { height: StyleSheet.hairlineWidth },
  provenance: { flexDirection: 'row', borderWidth: 1, gap: 12 },
  cell: { flex: 1, flexDirection: 'row', alignItems: 'flex-start' },
  split: { width: StyleSheet.hairlineWidth },
  dot: { width: 6, height: 6, borderRadius: 3 },
  // Below the map credit at the top right, which stays tappable.
  photosArea: { position: 'absolute', left: 0, right: 0, bottom: 0, top: 40 },
  photosChip: {
    position: 'absolute',
    left: 10,
    bottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    backgroundColor: scrims.photoChip,
  },
});
