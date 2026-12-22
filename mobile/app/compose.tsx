import Ionicons from '@expo/vector-icons/Ionicons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useRef, useState, type ComponentProps } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ApiProblem, getApiClient } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import { Chip } from '@/components/Chip';
import { Button, Notice, TextField } from '@/components/Form';
import { searchPlaces, type PlaceSummary } from '@/features/explore/api';
import { DestinationPicker } from '@/features/explore/DestinationPicker';
import { createPost, feedKeys, type NewPost } from '@/features/feed/api';
import {
  defaultPostLanguage,
  LanguageChoice,
  StarRating,
  TagInput,
  TripPreview,
} from '@/features/feed/ComposeFields';
import type { DestinationSummary, PostKind } from '@/features/feed/types';
import {
  MAX_PHOTOS,
  PhotoUploadError,
  pickPhotos,
  takePhoto,
  UnsupportedPhotoError,
  uploadPhoto,
  type DraftPhoto,
} from '@/features/media/upload';
import { scrims } from '@/theme/tokens';
import { useAppTheme } from '@/theme/useAppTheme';

const KINDS = [
  'tip',
  'photo',
  'story',
  'experience',
  'review',
  'attraction_recommendation',
  'restaurant_recommendation',
  'text',
] as const satisfies readonly PostKind[];
/** Offered only when the composer is opened for a trip (`?kind=itinerary_summary&trip_id=`). */
const TRIP_KIND = 'itinerary_summary' satisfies PostKind;
type ComposeKind = (typeof KINDS)[number] | typeof TRIP_KIND;
const LOCATED: ReadonlySet<PostKind> = new Set([
  'attraction_recommendation',
  'restaurant_recommendation',
  'review',
]);
/** Kinds the API publishes only with media: photos here (video needs transcoding, not built). */
const WITH_PHOTOS: ReadonlySet<PostKind> = new Set(['photo', 'story']);
const VISIBILITIES: NewPost['visibility'][] = ['public', 'followers', 'private'];
const BODY_MAX = 5000;

type IoniconName = ComponentProps<typeof Ionicons>['name'];

const KIND_ICONS: Record<ComposeKind, IoniconName> = {
  tip: 'bulb-outline',
  photo: 'camera-outline',
  experience: 'ticket-outline',
  attraction_recommendation: 'image-outline',
  restaurant_recommendation: 'restaurant-outline',
  text: 'create-outline',
  story: 'albums-outline',
  review: 'star-outline',
  itinerary_summary: 'map-outline',
};

/** Overline with the package's gold dot. */
function SectionLabel({ children }: { children: string }) {
  const theme = useAppTheme();
  return (
    <View style={styles.row}>
      <Text style={[theme.typography.overline, { color: theme.colors.textSecondary }]}>
        {children.toUpperCase()}
      </Text>
      <View style={[styles.dot, { backgroundColor: theme.colors.primary }]} />
    </View>
  );
}

/** One of two side-by-side choices with an icon, a title, a line of help and a check. */
function OptionCard({
  icon,
  title,
  body,
  selected,
  onPress,
  testID,
}: {
  icon: IoniconName;
  title: string;
  body: string;
  selected: boolean;
  onPress: () => void;
  testID: string;
}) {
  const theme = useAppTheme();
  const tint = selected ? theme.colors.primary : theme.colors.textPrimary;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={`${title}, ${body}`}
      style={({ pressed }) => [
        styles.option,
        {
          backgroundColor: selected ? theme.colors.primaryMuted : theme.colors.surface,
          borderColor: selected ? theme.colors.primary : theme.colors.borderAccent,
          borderRadius: theme.radii.md,
          opacity: pressed ? 0.85 : 1,
        },
      ]}
      testID={testID}
    >
      <Ionicons name={icon} size={24} color={tint} />
      <View style={styles.fill}>
        <Text style={[theme.typography.label, { color: tint }]}>{title}</Text>
        <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
          {body}
        </Text>
      </View>
      <Ionicons
        name={selected ? 'checkmark-circle-outline' : 'ellipse-outline'}
        size={22}
        color={selected ? theme.colors.primary : theme.colors.textSecondary}
      />
    </Pressable>
  );
}

/** A dashed square next to the photo thumbnails that adds more. */
function AddTile({
  icon,
  label,
  onPress,
  disabled,
  testID,
}: {
  icon: IoniconName;
  label: string;
  onPress: () => void;
  disabled: boolean;
  testID: string;
}) {
  const theme = useAppTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      style={({ pressed }) => [
        styles.thumb,
        styles.addTile,
        {
          borderColor: theme.colors.borderStrong,
          borderRadius: theme.radii.md,
          opacity: disabled ? 0.5 : pressed ? 0.8 : 1,
        },
      ]}
      testID={testID}
    >
      <Ionicons name={icon} size={24} color={theme.colors.primary} />
      <Text
        numberOfLines={2}
        style={[theme.typography.caption, styles.center, { color: theme.colors.textPrimary }]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/** SCR-030 Composer: stories with up to ten photos and an optional destination. */
// The backend's link limit for accounts younger than a week (SAFE-005); the problem body doesn't
// reach the screen, so the number lives here too.
const NEW_ACCOUNT_MAX_LINKS = 1;

export default function ComposeScreen() {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  // "Share as post" on a trip opens the composer as `?kind=itinerary_summary&trip_id=<id>`.
  const params = useLocalSearchParams<{ kind?: string; trip_id?: string }>();
  const tripId = typeof params.trip_id === 'string' && params.trip_id ? params.trip_id : null;
  const kinds: readonly ComposeKind[] = tripId ? [TRIP_KIND, ...KINDS] : KINDS;
  const [kind, setKind] = useState<ComposeKind>(
    tripId && params.kind === TRIP_KIND ? TRIP_KIND : 'tip',
  );
  // POST-001 reviews, POST-009 tags, POST-011 the story's language (the app's by default).
  const [rating, setRating] = useState<number | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [language, setLanguage] = useState(() => defaultPostLanguage(i18n.language));
  const [body, setBody] = useState('');
  const [visibility, setVisibility] = useState<NewPost['visibility']>('public');
  const [destination, setDestination] = useState<DestinationSummary | null>(null);
  const [spotSearch, setSpotSearch] = useState('');
  const [spot, setSpot] = useState<PlaceSummary | null>(null);
  // Location precision: the whole town (least revealing) or one tagged place in it. Starts from
  // the traveller's privacy setting (PROF-007 `post_location_default`).
  const placeByDefault = useSessionStore(
    (state) => state.me?.privacy.post_location_default === 'place',
  );
  const [precise, setPrecise] = useState(placeByDefault);
  const [photos, setPhotos] = useState<DraftPhoto[]>([]);
  const [photoNotice, setPhotoNotice] = useState<string | null>(null);
  // One key for this draft: a retried submit never creates a second post.
  const [firstKey] = useState(() => getApiClient().newIdempotencyKey());
  const idempotencyKey = useRef(firstKey);

  const changePhotos = (next: DraftPhoto[]) => {
    setPhotos(next);
    // A different set of photos is a different request: retrying must not reuse the old key.
    idempotencyKey.current = getApiClient().newIdempotencyKey();
  };
  const addPhotos = async (source: 'library' | 'camera') => {
    setPhotoNotice(null);
    try {
      const picked =
        source === 'library' ? await pickPhotos(MAX_PHOTOS - photos.length) : await takePhoto();
      if (picked === 'denied') setPhotoNotice(t('compose.cameraDenied'));
      else if (picked.length) changePhotos([...photos, ...picked].slice(0, MAX_PHOTOS));
    } catch (error) {
      setPhotoNotice(
        error instanceof UnsupportedPhotoError
          ? t('compose.photoUnsupported')
          : t('compose.photoFailed'),
      );
    }
  };

  // POST-002: optionally tag a public place in the chosen destination.
  const spots = useQuery({
    queryKey: ['places', 'search', destination?.id ?? '', spotSearch],
    queryFn: () => searchPlaces(getApiClient(), destination?.id ?? '', spotSearch.trim()),
    enabled: destination !== null && precise && spot === null && spotSearch.trim().length >= 2,
  });
  const chooseDestination = (next: DestinationSummary | null) => {
    setDestination(next);
    setSpot(null);
    setSpotSearch('');
    setPrecise(placeByDefault);
  };
  const choosePrecision = (next: boolean) => {
    setPrecise(next);
    if (!next) {
      setSpot(null);
      setSpotSearch('');
    }
  };

  const publish = useMutation({
    mutationFn: async () => {
      const client = getApiClient();
      const uploaded = [...photos];
      for (const [index, photo] of uploaded.entries()) {
        if (photo.mediaId) continue;
        uploaded[index] = { ...photo, mediaId: await uploadPhoto(client, photo) };
        setPhotos([...uploaded]); // keep progress: a retry skips photos already on the server
      }
      return createPost(
        client,
        {
          kind,
          body: body.trim(),
          visibility,
          destination,
          place: spot,
          mediaIds: uploaded.map((photo) => photo.mediaId as string),
          rating: kind === 'review' ? rating : null,
          tripId: kind === TRIP_KIND ? tripId : null,
          tags,
          language,
        },
        idempotencyKey.current,
      );
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: feedKeys.all });
      router.back();
    },
  });

  const needsPlace = LOCATED.has(kind) && destination === null;
  const needsPhoto = WITH_PHOTOS.has(kind) && photos.length === 0;
  const needsRating = kind === 'review' && rating === null;
  const canPublish =
    (body.trim().length > 0 || photos.length > 0) && !needsPlace && !needsPhoto && !needsRating;
  const errorText =
    publish.error instanceof PhotoUploadError ||
    (publish.error instanceof ApiProblem && publish.error.code === 'conflict')
      ? t('compose.uploadFailed')
      : publish.error instanceof ApiProblem && publish.error.code === 'email_unverified'
        ? t('compose.verifyEmail')
        : publish.error instanceof ApiProblem && publish.error.code === 'account_restricted'
          ? t('compose.restricted')
          : publish.error instanceof ApiProblem && publish.error.code === 'duplicate_post'
            ? t('compose.duplicate')
            : publish.error instanceof ApiProblem && publish.error.code === 'link_limit_exceeded'
              ? t('compose.tooManyLinks', { count: NEW_ACCOUNT_MAX_LINKS })
              : t('compose.failed');

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: t('compose.title') }} />
      <ScrollView
        contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[4] }}
        keyboardShouldPersistTaps="handled"
      >
        <SectionLabel>{t('compose.photos')}</SectionLabel>
        <View style={styles.wrap} testID={photos.length ? 'compose-photos' : undefined}>
          {photos.map((photo, index) => (
            <View key={photo.uri}>
              <Image
                source={{ uri: photo.uri }}
                style={[
                  styles.thumb,
                  { backgroundColor: theme.colors.surface, borderRadius: theme.radii.md },
                ]}
                accessibilityIgnoresInvertColors
              />
              <Pressable
                onPress={() => changePhotos(photos.filter((other) => other !== photo))}
                disabled={publish.isPending}
                accessibilityRole="button"
                accessibilityLabel={t('compose.removePhoto', { index: index + 1 })}
                hitSlop={8}
                style={[styles.remove, { backgroundColor: scrims.photoChip }]}
                testID={`compose-photo-remove-${index}`}
              >
                <Ionicons name="close" size={16} color={scrims.onPhoto} />
              </Pressable>
            </View>
          ))}
          {photos.length < MAX_PHOTOS ? (
            <>
              <AddTile
                icon="images-outline"
                label={t('compose.addPhotos')}
                onPress={() => void addPhotos('library')}
                disabled={publish.isPending}
                testID="compose-add-photos"
              />
              <AddTile
                icon="camera-outline"
                label={t('compose.takePhoto')}
                onPress={() => void addPhotos('camera')}
                disabled={publish.isPending}
                testID="compose-take-photo"
              />
            </>
          ) : null}
        </View>
        <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
          {needsPhoto
            ? t('compose.photoRequired')
            : t('compose.photosLeft', { count: MAX_PHOTOS - photos.length })}
        </Text>
        {photoNotice ? (
          <Notice tone="info" testID="compose-photo-notice">
            {photoNotice}
          </Notice>
        ) : null}
        <DestinationPicker
          value={destination}
          onChange={chooseDestination}
          onPlace={(place, where) => {
            // A tourist place picked in search: its town is the destination, the place is tagged.
            setDestination(where);
            setSpot(place);
            setSpotSearch('');
            setPrecise(true);
          }}
          label={t('compose.place')}
          variant="destination"
          testID="compose-destination"
        />
        {destination === null ? (
          <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
            {needsPlace ? t('compose.placeRequired') : t('compose.placeOptional')}
          </Text>
        ) : (
          <>
            <SectionLabel>{t('compose.precision')}</SectionLabel>
            <View style={styles.pair} accessibilityRole="radiogroup">
              <OptionCard
                icon="globe-outline"
                title={t('compose.precisionTown')}
                body={t('compose.precisionTownBody')}
                selected={!precise}
                onPress={() => choosePrecision(false)}
                testID="compose-precision-town"
              />
              <OptionCard
                icon="business-outline"
                title={t('compose.precisionSpot')}
                body={t('compose.precisionSpotBody')}
                selected={precise}
                onPress={() => choosePrecision(true)}
                testID="compose-precision-spot"
              />
            </View>
          </>
        )}
        {destination && spot ? (
          <View style={styles.row}>
            <Ionicons name="location" size={18} color={theme.colors.primary} />
            <Text
              style={[
                theme.typography.bodyStrong,
                styles.fill,
                { color: theme.colors.textPrimary },
              ]}
              testID="compose-spot"
            >
              {spot.name}
            </Text>
            <Pressable
              onPress={() => setSpot(null)}
              accessibilityRole="button"
              accessibilityLabel={t('compose.removeSpot')}
              hitSlop={10}
              testID="compose-spot-remove"
            >
              <Ionicons name="close-circle-outline" size={22} color={theme.colors.textSecondary} />
            </Pressable>
          </View>
        ) : destination && precise ? (
          <View style={{ gap: theme.spacing[2] }}>
            <TextField
              label={t('compose.spot')}
              value={spotSearch}
              onChangeText={setSpotSearch}
              autoCorrect={false}
              hint={t('compose.spotHint', { place: destination.name })}
              testID="compose-spot-search"
            />
            {(spots.data ?? []).map((match) => (
              <Pressable
                key={match.id}
                onPress={() => setSpot(match)}
                accessibilityRole="button"
                style={[
                  styles.match,
                  { borderColor: theme.colors.borderAccent, borderRadius: theme.radii.md },
                ]}
                testID={`compose-spot-${match.id}`}
              >
                <Text style={[theme.typography.body, { color: theme.colors.textPrimary }]}>
                  {match.name}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        <SectionLabel>{t('compose.kind')}</SectionLabel>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          accessibilityRole="radiogroup"
          contentContainerStyle={{ gap: theme.spacing[3] }}
        >
          {kinds.map((value) => {
            const selected = kind === value;
            return (
              <Pressable
                key={value}
                onPress={() => setKind(value)}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                accessibilityLabel={t(`post.kinds.${value}`)}
                style={styles.kind}
                testID={`compose-kind-${value}`}
              >
                <View
                  style={[
                    styles.kindCircle,
                    {
                      backgroundColor: selected ? theme.colors.primaryMuted : 'transparent',
                      borderColor: selected ? theme.colors.primary : theme.colors.borderAccent,
                    },
                  ]}
                >
                  <Ionicons
                    name={KIND_ICONS[value]}
                    size={24}
                    color={selected ? theme.colors.primary : theme.colors.textPrimary}
                  />
                </View>
                <Text
                  numberOfLines={2}
                  style={[
                    theme.typography.caption,
                    styles.center,
                    { color: selected ? theme.colors.primary : theme.colors.textSecondary },
                  ]}
                >
                  {t(`post.kinds.${value}`)}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
        {kind === TRIP_KIND && tripId ? (
          <TripPreview tripId={tripId} testID="compose-trip" />
        ) : null}
        {kind === 'review' ? (
          <>
            <SectionLabel>{t('compose.rating')}</SectionLabel>
            <StarRating value={rating} onChange={setRating} testID="compose-rating" />
            {needsRating ? (
              <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                {t('compose.ratingRequired')}
              </Text>
            ) : null}
          </>
        ) : null}
        <TextField
          label={t('compose.body')}
          value={body}
          onChangeText={setBody}
          multiline
          maxLength={BODY_MAX}
          hint={t('compose.bodyHint', { count: BODY_MAX - body.length })}
          testID="compose-body"
        />
        <TagInput tags={tags} onChange={setTags} testID="compose-tags" />
        <SectionLabel>{t('compose.language')}</SectionLabel>
        <LanguageChoice value={language} onChange={setLanguage} testID="compose-language" />
        <SectionLabel>{t('compose.audience')}</SectionLabel>
        <View style={styles.wrap} accessibilityRole="radiogroup">
          {VISIBILITIES.map((value) => (
            <Chip
              key={value}
              label={t(`compose.visibility.${value}`)}
              selected={visibility === value}
              onPress={() => setVisibility(value)}
              accessibilityRole="radio"
              testID={`compose-visibility-${value}`}
            />
          ))}
        </View>
        {publish.isError ? (
          <Notice tone="error" testID="compose-error">
            {errorText}
          </Notice>
        ) : null}
        <Button
          label={t('compose.publish')}
          icon="paper-plane"
          onPress={() => publish.mutate()}
          disabled={!canPublish}
          busy={publish.isPending}
          testID="compose-publish"
        />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pair: { flexDirection: 'row', gap: 8 },
  center: { textAlign: 'center' },
  dot: { width: 5, height: 5, borderRadius: 3 },
  option: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    padding: 12,
    minHeight: 64,
  },
  kind: { width: 76, alignItems: 'center', gap: 6 },
  kindCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  match: { borderWidth: 1, padding: 12 },
  thumb: { width: 88, height: 88 },
  addTile: {
    borderWidth: 1,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    padding: 6,
  },
  remove: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
