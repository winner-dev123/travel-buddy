import Ionicons from '@expo/vector-icons/Ionicons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import type { TFunction } from 'i18next';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ApiNetworkError, ApiProblem, getApiClient } from '@/api';
import { Chip } from '@/components/Chip';
import { Button, Notice, TextField } from '@/components/Form';
import { listConnections } from '@/features/account/api';
import { isVersionConflict } from '@/features/explore/api';
import { Avatar } from '@/features/feed/PostCard';
import { ServerFeature } from '@/features/flags/serverFlags';
import {
  COMPANION_NAME_MAX,
  deleteVisit,
  getItinerary,
  isItineraryLocked,
  itineraryKeys,
  MAX_COMPANIONS,
  MAX_VISIT_PHOTOS,
  updateVisit,
  VISIT_LABEL_MAX,
  VISIT_NOTES_MAX,
  type CompanionInput,
  type Itinerary,
  type ItineraryCompanion,
  type ItineraryVisit,
  type VisitPatch,
} from '@/features/itineraries/api';
import { dateRange, datesInOrder, stayLength, visitName } from '@/features/itineraries/format';
import { ItineraryLocked } from '@/features/itineraries/ItineraryLocked';
import { WhereChoices, type PickedWhere } from '@/features/itineraries/WhereChoices';
import { PlacesMap } from '@/features/map/PlacesMap';
import { pickPhotos, uploadPhoto } from '@/features/media/upload';
import { useAppTheme } from '@/theme/useAppTheme';
import { useReduceMotion } from '@/theme/useReduceMotion';

/** The companions as the API takes them back: connections by id, everyone else by name. */
function companionInputs(companions: readonly ItineraryCompanion[]): CompanionInput[] {
  return companions.flatMap((companion): CompanionInput[] =>
    companion.user
      ? [{ user_id: companion.user.id }]
      : companion.name
        ? [{ name: companion.name }]
        : [],
  );
}

/** Where a visit was, in words: "Lisbon, Portugal" under a place, or the pin's coordinates. */
function whereText(visit: ItineraryVisit, t: TFunction): string | null {
  const area = visit.destination;
  const parts = [
    visit.place && visit.label ? visit.place.name : null,
    area ? area.name : null,
    area?.region_name ?? null,
    area?.country_name ?? null,
  ].filter((part, index, all): part is string => !!part && all.indexOf(part) === index);
  if (parts.length > 0) return parts.join(', ');
  if (visit.place) return null;
  return t('itinerary.pinnedAt', {
    latitude: visit.location.lat,
    longitude: visit.location.lng,
  });
}

/**
 * SCR-176 Visit (ITIN-003, ITIN-005): where it was, the days spent there and how long the stay
 * was, notes, up to 10 photos and who was there. The owner changes all of it; viewers only read.
 */
export default function VisitScreen() {
  return (
    <ServerFeature anyOf={['itineraries']}>
      <VisitDetail />
    </ServerFeature>
  );
}

function VisitDetail() {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { id, visit: visitId } = useLocalSearchParams<{ id: string; visit: string }>();
  const query = useQuery({
    queryKey: itineraryKeys.detail(id),
    queryFn: () => getItinerary(getApiClient(), id),
  });
  const itinerary = query.data;
  const visit = itinerary?.visits.find((entry) => entry.id === visitId);
  const owner = itinerary?.role === 'owner';
  const [editing, setEditing] = useState(false);
  const [moving, setMoving] = useState(false);

  const changed = (updated: Itinerary) => {
    queryClient.setQueryData(itineraryKeys.detail(id), updated);
    void queryClient.invalidateQueries({ queryKey: itineraryKeys.mine });
  };
  const refetchIfStale = (error: unknown) => {
    if (isVersionConflict(error)) {
      void queryClient.invalidateQueries({ queryKey: itineraryKeys.detail(id), exact: true });
    }
  };
  const patch = useMutation({
    mutationFn: (change: VisitPatch) => {
      // The newest copy: photos may have been uploading while the itinerary changed.
      const latest = queryClient.getQueryData<Itinerary>(itineraryKeys.detail(id)) ?? itinerary!;
      return updateVisit(getApiClient(), latest, visitId, change);
    },
    onSuccess: (updated) => {
      changed(updated);
      setEditing(false);
      setMoving(false);
    },
    onError: refetchIfStale,
  });
  const photos = useMutation({
    mutationFn: async () => {
      const current = visit?.photos.map((photo) => photo.id) ?? [];
      const drafts = await pickPhotos(MAX_VISIT_PHOTOS - current.length);
      if (drafts.length === 0) return null;
      const uploaded: string[] = [];
      for (const draft of drafts) {
        uploaded.push(await uploadPhoto(getApiClient(), draft, 'itinerary'));
      }
      const latest = queryClient.getQueryData<Itinerary>(itineraryKeys.detail(id)) ?? itinerary!;
      const now = latest.visits.find((entry) => entry.id === visitId)?.photos ?? [];
      return updateVisit(getApiClient(), latest, visitId, {
        photo_ids: [...now.map((photo) => photo.id), ...uploaded].slice(0, MAX_VISIT_PHOTOS),
      });
    },
    onSuccess: (updated) => {
      if (updated) changed(updated);
    },
    onError: refetchIfStale,
  });
  const remove = useMutation({
    mutationFn: () => deleteVisit(getApiClient(), itinerary!, visitId),
    onSuccess: (updated) => {
      changed(updated);
      router.back();
    },
    onError: refetchIfStale,
  });
  const failure = (error: unknown) =>
    isVersionConflict(error)
      ? t('itinerary.changedElsewhere')
      : error instanceof ApiNetworkError
        ? t('itinerary.needsConnection')
        : error instanceof ApiProblem && error.code === 'connection_required'
          ? t('itinerary.companions.notConnected')
          : t('itinerary.saveFailed');
  const mutationError = [patch, photos, remove].find((mutation) => mutation.isError)?.error;
  const locked = isItineraryLocked(query.error) || isItineraryLocked(mutationError);
  const missing =
    (query.error instanceof ApiProblem && query.error.status === 404) ||
    (itinerary !== undefined && visit === undefined);

  const confirmDelete = () =>
    Alert.alert(t('itinerary.deleteVisitTitle'), t('itinerary.deleteVisitBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('itinerary.deleteVisit'), style: 'destructive', onPress: () => remove.mutate() },
    ]);
  const removePhoto = (photoId: string) =>
    patch.mutate({
      photo_ids: (visit?.photos ?? []).map((photo) => photo.id).filter((p) => p !== photoId),
    });
  const setCompanions = (next: CompanionInput[]) => patch.mutate({ companions: next });

  const name = visit ? visitName(visit, t) : t('itinerary.visit');
  const where = visit ? whereText(visit, t) : null;
  const stay = visit ? stayLength(visit, t) : null;
  const days = visit ? dateRange(visit.arrived_on, visit.left_on, i18n.language, t) : null;

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: name }} />
      <ScrollView
        contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}
        testID="itinerary-visit"
      >
        {locked ? <ItineraryLocked /> : null}
        {missing ? (
          <Notice tone="error" testID="itinerary-visit-missing">
            {t('itinerary.missingVisit')}
          </Notice>
        ) : null}
        {itinerary && visit ? (
          <>
            <Text
              style={[theme.typography.overline, { color: theme.colors.primary }]}
              numberOfLines={1}
            >
              {itinerary.title.toUpperCase()}
            </Text>
            <Text
              accessibilityRole="header"
              style={[theme.typography.title1, { color: theme.colors.primary }]}
            >
              {name}
            </Text>
            {where ? (
              <View style={styles.line}>
                <Ionicons name="location-outline" size={16} color={theme.colors.primary} />
                <Text
                  style={[
                    theme.typography.body,
                    styles.shrink,
                    { color: theme.colors.textSecondary },
                  ]}
                  testID="itinerary-visit-where"
                >
                  {where}
                </Text>
              </View>
            ) : null}
            <PlacesMap
              pins={[
                {
                  id: visit.id,
                  lat: visit.location.lat,
                  lng: visit.location.lng,
                  title: name,
                  badge: null,
                  label: name,
                },
              ]}
              interactive={false}
              height={180}
              accessibilityLabel={t('itinerary.visitMapA11y', { name })}
              testID="itinerary-visit-map"
            />
            {owner ? (
              <View style={styles.row}>
                <Chip
                  label={t('itinerary.editVisit')}
                  icon="create-outline"
                  onPress={() => {
                    patch.reset();
                    setEditing(true);
                  }}
                  testID="itinerary-visit-edit"
                />
                <Chip
                  label={t('itinerary.changePlace')}
                  icon="swap-horizontal-outline"
                  selected={moving}
                  onPress={() => setMoving((open) => !open)}
                  testID="itinerary-visit-move"
                />
              </View>
            ) : null}
            {owner && moving ? (
              <WhereChoices
                onPicked={(picked: PickedWhere) =>
                  patch.mutate({
                    place_id: null,
                    destination_id: null,
                    location: null,
                    ...picked.where,
                    ...(picked.label ? { label: picked.label } : {}),
                  })
                }
                busy={patch.isPending}
                testID="itinerary-visit-where-choices"
              />
            ) : null}
            {mutationError && !isItineraryLocked(mutationError) ? (
              <Notice tone="error" testID="itinerary-visit-error">
                {failure(mutationError)}
              </Notice>
            ) : null}

            <Section title={t('itinerary.when')}>
              <Text
                style={[theme.typography.body, { color: theme.colors.textPrimary }]}
                testID="itinerary-visit-days"
              >
                {[days, stay].filter(Boolean).join(' · ') || t('itinerary.noDays')}
              </Text>
            </Section>

            {visit.notes ? (
              <Section title={t('itinerary.notes')}>
                <Text
                  style={[theme.typography.body, { color: theme.colors.textPrimary }]}
                  testID="itinerary-visit-notes"
                >
                  {visit.notes}
                </Text>
              </Section>
            ) : null}

            <Section
              title={t('itinerary.photosTitle', {
                shown: visit.photos.length,
                max: MAX_VISIT_PHOTOS,
              })}
            >
              {visit.photos.length === 0 && !owner ? (
                <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                  {t('itinerary.noPhotos')}
                </Text>
              ) : null}
              <View style={styles.grid}>
                {visit.photos.map((photo) => (
                  <View key={photo.id} style={styles.tile}>
                    {photo.status === 'ready' && photo.url ? (
                      <Image
                        source={{ uri: photo.url }}
                        style={[styles.photo, { borderRadius: theme.radii.md }]}
                        accessibilityLabel={photo.alt_text ?? t('itinerary.photoA11y', { name })}
                        testID={`itinerary-photo-${photo.id}`}
                      />
                    ) : (
                      <View
                        style={[
                          styles.photo,
                          styles.center,
                          {
                            borderRadius: theme.radii.md,
                            backgroundColor: theme.colors.surfaceRaised,
                          },
                        ]}
                        accessibilityLabel={t('itinerary.photoProcessing')}
                        testID={`itinerary-photo-${photo.id}`}
                      >
                        <Ionicons
                          name="hourglass-outline"
                          size={20}
                          color={theme.colors.textSecondary}
                        />
                      </View>
                    )}
                    {owner ? (
                      <Pressable
                        onPress={() => removePhoto(photo.id)}
                        accessibilityRole="button"
                        accessibilityLabel={t('itinerary.removePhoto')}
                        hitSlop={6}
                        style={[styles.remove, { backgroundColor: theme.colors.surface }]}
                        testID={`itinerary-photo-remove-${photo.id}`}
                      >
                        <Ionicons name="close" size={14} color={theme.colors.textPrimary} />
                      </Pressable>
                    ) : null}
                  </View>
                ))}
              </View>
              {owner && visit.photos.length < MAX_VISIT_PHOTOS ? (
                <Button
                  label={t('itinerary.addPhotos')}
                  variant="secondary"
                  icon="images-outline"
                  onPress={() => photos.mutate()}
                  busy={photos.isPending}
                  testID="itinerary-add-photos"
                />
              ) : null}
            </Section>

            <Section title={t('itinerary.companions.title')}>
              {visit.companions.length === 0 ? (
                <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                  {t('itinerary.companions.none')}
                </Text>
              ) : null}
              {visit.companions.map((companion, index) => {
                const label = companion.user?.display_name ?? companion.name ?? '';
                return (
                  <View
                    key={companion.user?.id ?? `name-${index}`}
                    style={[styles.line, { gap: theme.spacing[3] }]}
                  >
                    {companion.user ? (
                      <Avatar user={companion.user} size={32} />
                    ) : (
                      <View
                        style={[
                          styles.initial,
                          styles.center,
                          { backgroundColor: theme.colors.primaryMuted },
                        ]}
                      >
                        <Ionicons
                          name="person-outline"
                          size={16}
                          color={theme.colors.onPrimaryMuted}
                        />
                      </View>
                    )}
                    <Text
                      style={[
                        theme.typography.body,
                        styles.shrink,
                        { color: theme.colors.textPrimary },
                      ]}
                    >
                      {label}
                    </Text>
                    {owner ? (
                      <Pressable
                        onPress={() =>
                          setCompanions(
                            companionInputs(visit.companions.filter((_, i) => i !== index)),
                          )
                        }
                        accessibilityRole="button"
                        accessibilityLabel={t('itinerary.companions.remove', { name: label })}
                        hitSlop={8}
                        testID={`itinerary-companion-remove-${index}`}
                      >
                        <Ionicons name="close" size={18} color={theme.colors.textSecondary} />
                      </Pressable>
                    ) : null}
                  </View>
                );
              })}
              {owner && visit.companions.length < MAX_COMPANIONS ? (
                <AddCompanion
                  current={visit.companions}
                  busy={patch.isPending}
                  onAdd={(added) => setCompanions([...companionInputs(visit.companions), added])}
                />
              ) : null}
            </Section>

            {owner ? (
              <Button
                label={t('itinerary.deleteVisit')}
                variant="ghost"
                icon="trash-outline"
                onPress={confirmDelete}
                busy={remove.isPending}
                testID="itinerary-visit-delete"
              />
            ) : null}
          </>
        ) : null}
      </ScrollView>
      {editing && visit ? (
        <VisitEditor
          visit={visit}
          busy={patch.isPending}
          error={patch.isError ? failure(patch.error) : null}
          onSave={(change) => (change ? patch.mutate(change) : setEditing(false))}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </SafeAreaView>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const theme = useAppTheme();
  return (
    <View
      style={[
        styles.section,
        { borderTopColor: theme.colors.divider, paddingTop: theme.spacing[3] },
      ]}
    >
      <Text
        accessibilityRole="header"
        style={[theme.typography.overline, { color: theme.colors.primary }]}
      >
        {title.toUpperCase()}
      </Text>
      {children}
    </View>
  );
}

/** Tag a connection (only accepted connections can be tagged), or type anyone else's name. */
function AddCompanion({
  current,
  busy,
  onAdd,
}: {
  current: readonly ItineraryCompanion[];
  busy: boolean;
  onAdd: (companion: CompanionInput) => void;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const [name, setName] = useState('');
  const connections = useQuery({
    queryKey: ['me', 'connections'],
    queryFn: () => listConnections(getApiClient()),
  });
  const tagged = new Set(current.map((companion) => companion.user?.id).filter(Boolean));
  const offered = (connections.data?.data ?? []).filter((entry) => !tagged.has(entry.user.id));
  return (
    <View style={{ gap: theme.spacing[2] }} testID="itinerary-add-companion">
      {offered.length > 0 ? (
        <>
          <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
            {t('itinerary.companions.fromConnections')}
          </Text>
          <View style={styles.row}>
            {offered.map((entry) => (
              <Chip
                key={entry.user.id}
                label={entry.user.display_name}
                icon="add"
                onPress={() => {
                  if (!busy) onAdd({ user_id: entry.user.id });
                }}
                testID={`itinerary-companion-add-${entry.user.id}`}
              />
            ))}
          </View>
        </>
      ) : null}
      <TextField
        label={t('itinerary.companions.nameLabel')}
        hint={t('itinerary.companions.nameHint')}
        value={name}
        onChangeText={setName}
        maxLength={COMPANION_NAME_MAX}
        testID="itinerary-companion-name"
      />
      <Button
        label={t('itinerary.companions.addName')}
        variant="secondary"
        icon="person-add-outline"
        disabled={name.trim().length === 0}
        busy={busy}
        onPress={() => {
          onAdd({ name: name.trim() });
          setName('');
        }}
        testID="itinerary-companion-add-name"
      />
    </View>
  );
}

/** A visit's name, days and notes. Only what changed is sent. */
function VisitEditor({
  visit,
  busy,
  error,
  onSave,
  onClose,
}: {
  visit: ItineraryVisit;
  busy: boolean;
  error: string | null;
  onSave: (patch: VisitPatch | null) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const reduceMotion = useReduceMotion();
  const [label, setLabel] = useState(visit.label ?? '');
  const [arrived, setArrived] = useState(visit.arrived_on ?? '');
  const [left, setLeft] = useState(visit.left_on ?? '');
  const [notes, setNotes] = useState(visit.notes ?? '');
  const datesValid = datesInOrder(arrived, left);
  const save = () => {
    const change: VisitPatch = {};
    if ((label.trim() || null) !== visit.label) change.label = label.trim() || null;
    if ((arrived.trim() || null) !== visit.arrived_on) change.arrived_on = arrived.trim() || null;
    if ((left.trim() || null) !== visit.left_on) change.left_on = left.trim() || null;
    if ((notes.trim() || null) !== visit.notes) change.notes = notes.trim() || null;
    onSave(Object.keys(change).length > 0 ? change : null);
  };
  return (
    <Modal
      visible
      animationType={reduceMotion ? 'fade' : 'slide'}
      onRequestClose={onClose}
      testID="itinerary-visit-editor"
    >
      <SafeAreaView style={[styles.fill, { backgroundColor: theme.colors.background }]}>
        <ScrollView
          contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}
          keyboardShouldPersistTaps="handled"
        >
          <Text
            accessibilityRole="header"
            style={[theme.typography.title2, { color: theme.colors.textPrimary }]}
          >
            {t('itinerary.editVisit')}
          </Text>
          <TextField
            label={t('itinerary.visitLabel')}
            hint={t('itinerary.visitLabelHint')}
            value={label}
            onChangeText={setLabel}
            maxLength={VISIT_LABEL_MAX}
            testID="itinerary-visit-label"
          />
          <TextField
            label={t('itinerary.arrived')}
            value={arrived}
            onChangeText={setArrived}
            placeholder="2026-04-02"
            autoCapitalize="none"
            autoCorrect={false}
            testID="itinerary-visit-arrived"
          />
          <TextField
            label={t('itinerary.left')}
            value={left}
            onChangeText={setLeft}
            placeholder="2026-04-05"
            autoCapitalize="none"
            autoCorrect={false}
            testID="itinerary-visit-left"
          />
          {!datesValid ? (
            <Text
              style={[theme.typography.caption, { color: theme.colors.textSecondary }]}
              testID="itinerary-visit-dates-invalid"
            >
              {t('itinerary.form.datesInvalid')}
            </Text>
          ) : null}
          <TextField
            label={t('itinerary.notes')}
            value={notes}
            onChangeText={setNotes}
            maxLength={VISIT_NOTES_MAX}
            multiline
            placeholder={t('itinerary.notesPlaceholder')}
            testID="itinerary-visit-notes-input"
          />
          {error ? (
            <Notice tone="error" testID="itinerary-visit-editor-error">
              {error}
            </Notice>
          ) : null}
          <Button
            label={t('itinerary.save')}
            onPress={save}
            disabled={!datesValid}
            busy={busy}
            testID="itinerary-visit-save"
          />
          <Button
            label={t('common.cancel')}
            variant="secondary"
            onPress={onClose}
            testID="itinerary-visit-cancel"
          />
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  shrink: { flexShrink: 1, flex: 1 },
  section: { borderTopWidth: StyleSheet.hairlineWidth, gap: 10 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: { width: 96, height: 96 },
  photo: { width: 96, height: 96 },
  center: { alignItems: 'center', justifyContent: 'center' },
  remove: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  initial: { width: 32, height: 32, borderRadius: 16 },
});
