import Ionicons from '@expo/vector-icons/Ionicons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ApiNetworkError, ApiProblem, getApiClient } from '@/api';
import { Chip } from '@/components/Chip';
import { Button, Notice } from '@/components/Form';
import { isVersionConflict } from '@/features/explore/api';
import { ServerFeature } from '@/features/flags/serverFlags';
import {
  addVisit,
  deleteItinerary,
  getItinerary,
  isItineraryLocked,
  itineraryKeys,
  moved,
  reorderVisits,
  updateItinerary,
  type Itinerary,
  type ItineraryPatch,
  type ItineraryVisit,
} from '@/features/itineraries/api';
import { dateRange, stayLength, visitName } from '@/features/itineraries/format';
import { ItineraryForm, type ItineraryFields } from '@/features/itineraries/ItineraryForm';
import { ItineraryLocked } from '@/features/itineraries/ItineraryLocked';
import { WhereChoices, type PickedWhere } from '@/features/itineraries/WhereChoices';
import { MAP_CARD_INSET, MapCard } from '@/features/map/MapCard';
import { PlacesMap } from '@/features/map/PlacesMap';
import type { PlacePin } from '@/features/map/placesMapPage';
import { useAppTheme } from '@/theme/useAppTheme';
import { useReduceMotion } from '@/theme/useReduceMotion';

/** What changed of the itinerary's details, or null when nothing did. */
function detailsPatch(itinerary: Itinerary, fields: ItineraryFields): ItineraryPatch | null {
  const patch: ItineraryPatch = {};
  if (fields.title !== itinerary.title) patch.title = fields.title;
  if (fields.start_date !== itinerary.start_date) patch.start_date = fields.start_date;
  if (fields.end_date !== itinerary.end_date) patch.end_date = fields.end_date;
  if (fields.privacy !== itinerary.privacy) patch.privacy = fields.privacy;
  return Object.keys(patch).length > 0 ? patch : null;
}

/**
 * SCR-175 Itinerary (ITIN-002..004, ITIN-006): its route on a map and its visits in order. The
 * owner renames it, moves its dates, chooses who sees it, adds places (search, a dropped pin or
 * "I'm here now"), puts them in order and deletes it. Viewers it is shared with only read.
 */
export default function ItineraryScreen() {
  return (
    <ServerFeature anyOf={['itineraries']}>
      <ItineraryDetail />
    </ServerFeature>
  );
}

function ItineraryDetail() {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const reduceMotion = useReduceMotion();
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useQuery({
    queryKey: itineraryKeys.detail(id),
    queryFn: () => getItinerary(getApiClient(), id),
  });
  const data = query.data;
  const owner = data?.role === 'owner';
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [pickedPin, setPickedPin] = useState<string | null>(null);

  const changed = (updated: Itinerary) => {
    queryClient.setQueryData(itineraryKeys.detail(id), updated);
    void queryClient.invalidateQueries({ queryKey: itineraryKeys.mine });
  };
  const refetchIfStale = (error: unknown) => {
    if (isVersionConflict(error)) {
      void queryClient.invalidateQueries({ queryKey: itineraryKeys.detail(id), exact: true });
    }
  };
  const details = useMutation({
    mutationFn: (patch: ItineraryPatch) => updateItinerary(getApiClient(), data!, patch),
    onSuccess: (updated) => {
      changed(updated);
      setEditing(false);
    },
    onError: refetchIfStale,
  });
  const add = useMutation({
    mutationFn: (picked: PickedWhere) =>
      addVisit(getApiClient(), data!, picked.where, picked.label ? { label: picked.label } : {}),
    onSuccess: (updated) => {
      const before = new Set(data?.visits.map((visit) => visit.id));
      changed(updated);
      setAdding(false);
      const added = updated.visits.find((visit) => !before.has(visit.id));
      if (added) {
        router.push({ pathname: '/itineraries/visit', params: { id, visit: added.id } });
      }
    },
    onError: refetchIfStale,
  });
  const reorder = useMutation({
    mutationFn: (ids: string[]) => reorderVisits(getApiClient(), data!, ids),
    onSuccess: changed,
    onError: refetchIfStale,
  });
  const remove = useMutation({
    mutationFn: () => deleteItinerary(getApiClient(), id),
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: itineraryKeys.detail(id), exact: true });
      void queryClient.invalidateQueries({ queryKey: itineraryKeys.mine });
      router.back();
    },
  });
  const failure = (error: unknown) =>
    isVersionConflict(error)
      ? t('itinerary.changedElsewhere')
      : error instanceof ApiNetworkError
        ? t('itinerary.needsConnection')
        : t('itinerary.saveFailed');
  const mutationError = [add, reorder, remove].find((mutation) => mutation.isError)?.error;
  const locked = isItineraryLocked(query.error) || isItineraryLocked(mutationError);
  const missing = query.error instanceof ApiProblem && query.error.status === 404;

  const confirmDelete = () =>
    Alert.alert(t('itinerary.deleteTitle'), t('itinerary.deleteBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('itinerary.delete'), style: 'destructive', onPress: () => remove.mutate() },
    ]);
  const move = (visit: ItineraryVisit, step: -1 | 1) => {
    if (!data || reorder.isPending) return;
    const ids = moved(
      data.visits.map((entry) => entry.id),
      visit.id,
      step,
    );
    if (ids) reorder.mutate(ids);
  };
  const openVisit = (visitId: string) =>
    router.push({ pathname: '/itineraries/visit', params: { id, visit: visitId } });

  const pins: PlacePin[] = useMemo(
    () =>
      (data?.visits ?? []).map((visit, index) => {
        const name = visitName(visit, t);
        return {
          id: visit.id,
          lat: visit.location.lat,
          lng: visit.location.lng,
          title: name,
          badge: String(index + 1),
          label: t('itinerary.stopA11y', { number: index + 1, name }),
        };
      }),
    [data, t],
  );
  const pickedVisit = data?.visits.find((visit) => visit.id === pickedPin);

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: data?.title ?? t('itinerary.title') }} />
      <ScrollView
        contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}
        testID="itinerary-detail"
      >
        {locked ? <ItineraryLocked /> : null}
        {missing ? (
          <Notice tone="error" testID="itinerary-missing">
            {t('itinerary.missing')}
          </Notice>
        ) : null}
        {query.isError && !locked && !missing ? (
          <Notice tone="error">{t('itinerary.loadFailed')}</Notice>
        ) : null}
        {data ? (
          <>
            <Text
              accessibilityRole="header"
              style={[theme.typography.title1, { color: theme.colors.primary }]}
            >
              {data.title}
            </Text>
            <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
              {[
                owner ? t(`itinerary.privacy.${data.privacy}`) : data.owner.display_name,
                dateRange(data.start_date, data.end_date, i18n.language, t),
                t('itinerary.places', { count: data.visits.length }),
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
            {owner ? (
              <View style={styles.row}>
                <Chip
                  label={t('itinerary.editDetails')}
                  icon="create-outline"
                  onPress={() => {
                    details.reset();
                    setEditing(true);
                  }}
                  testID="itinerary-edit"
                />
                <Chip
                  label={t('itinerary.addPlace')}
                  icon="add"
                  selected={adding}
                  onPress={() => setAdding((open) => !open)}
                  testID="itinerary-add"
                />
              </View>
            ) : null}
            {owner && adding ? (
              <WhereChoices
                onPicked={(picked) => add.mutate(picked)}
                busy={add.isPending}
                testID="itinerary-where"
              />
            ) : null}
            {mutationError && !isItineraryLocked(mutationError) ? (
              <Notice tone="error" testID="itinerary-change-error">
                {failure(mutationError)}
              </Notice>
            ) : null}
            {pins.length > 0 ? (
              <PlacesMap
                pins={pins}
                lines={[data.visits.map((visit) => visit.location)]}
                selectedId={pickedPin}
                onSelect={setPickedPin}
                bottomInset={MAP_CARD_INSET}
                height={280}
                accessibilityLabel={t('itinerary.routeA11y', {
                  title: data.title,
                  count: pins.length,
                })}
                testID="itinerary-detail-map"
              >
                {pickedVisit ? (
                  <MapCard
                    overline={t('itinerary.stop', { number: pickedVisit.position + 1 })}
                    title={visitName(pickedVisit, t)}
                    detail={stayLength(pickedVisit, t)}
                    onOpen={() => openVisit(pickedVisit.id)}
                    onClose={() => setPickedPin(null)}
                    testID="itinerary-detail-card"
                  />
                ) : null}
              </PlacesMap>
            ) : (
              <Text
                style={[theme.typography.body, { color: theme.colors.textSecondary }]}
                testID="itinerary-no-visits"
              >
                {owner ? t('itinerary.noVisitsOwner') : t('itinerary.noVisits')}
              </Text>
            )}
            <View>
              {data.visits.map((visit, index) => (
                <VisitRow
                  key={visit.id}
                  visit={visit}
                  number={index + 1}
                  last={index === data.visits.length - 1}
                  onOpen={() => openVisit(visit.id)}
                  onMove={owner && data.visits.length > 1 ? (step) => move(visit, step) : undefined}
                  locale={i18n.language}
                />
              ))}
            </View>
            {owner ? (
              <Button
                label={t('itinerary.delete')}
                variant="ghost"
                icon="trash-outline"
                onPress={confirmDelete}
                busy={remove.isPending}
                testID="itinerary-delete"
              />
            ) : null}
          </>
        ) : null}
      </ScrollView>
      {editing && data ? (
        <Modal
          visible
          animationType={reduceMotion ? 'fade' : 'slide'}
          onRequestClose={() => setEditing(false)}
          testID="itinerary-details-editor"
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
                {t('itinerary.editDetails')}
              </Text>
              <ItineraryForm
                initial={{
                  title: data.title,
                  start_date: data.start_date,
                  end_date: data.end_date,
                  privacy: data.privacy,
                }}
                saveLabel={t('itinerary.save')}
                busy={details.isPending}
                error={details.isError ? failure(details.error) : null}
                onSave={(fields) => {
                  const patch = detailsPatch(data, fields);
                  if (patch) details.mutate(patch);
                  else setEditing(false);
                }}
                onCancel={() => setEditing(false)}
                testID="itinerary-details"
              />
            </ScrollView>
          </SafeAreaView>
        </Modal>
      ) : null}
    </SafeAreaView>
  );
}

function VisitRow({
  visit,
  number,
  last,
  onOpen,
  onMove,
  locale,
}: {
  visit: ItineraryVisit;
  number: number;
  last: boolean;
  onOpen: () => void;
  onMove?: (step: -1 | 1) => void;
  locale: string;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const name = visitName(visit, t);
  const details = [
    dateRange(visit.arrived_on, visit.left_on, locale, t),
    stayLength(visit, t),
    visit.photos.length > 0 ? t('itinerary.photos', { count: visit.photos.length }) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <View style={[styles.visit, { gap: theme.spacing[3] }]}>
      <View style={styles.rail}>
        <View style={[styles.ring, { borderColor: theme.colors.primary }]}>
          <Text style={[theme.typography.label, { color: theme.colors.primary }]}>{number}</Text>
        </View>
        {!last ? <View style={[styles.stem, { backgroundColor: theme.colors.divider }]} /> : null}
      </View>
      <Pressable
        onPress={onOpen}
        accessibilityRole="button"
        accessibilityLabel={t('itinerary.stopA11y', { number, name })}
        style={[styles.shrink, { paddingBottom: theme.spacing[4] }]}
        testID={`itinerary-visit-${visit.id}`}
      >
        <Text style={[theme.typography.title2, { color: theme.colors.textPrimary }]}>{name}</Text>
        {details ? (
          <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
            {details}
          </Text>
        ) : null}
      </Pressable>
      {onMove ? (
        <View style={styles.moves}>
          <Pressable
            onPress={() => onMove(-1)}
            disabled={number === 1}
            accessibilityRole="button"
            accessibilityLabel={t('itinerary.moveUp', { name })}
            hitSlop={6}
            style={{ opacity: number === 1 ? 0.3 : 1 }}
            testID={`itinerary-visit-up-${visit.id}`}
          >
            <Ionicons name="chevron-up" size={20} color={theme.colors.textSecondary} />
          </Pressable>
          <Pressable
            onPress={() => onMove(1)}
            disabled={last}
            accessibilityRole="button"
            accessibilityLabel={t('itinerary.moveDown', { name })}
            hitSlop={6}
            style={{ opacity: last ? 0.3 : 1 }}
            testID={`itinerary-visit-down-${visit.id}`}
          >
            <Ionicons name="chevron-down" size={20} color={theme.colors.textSecondary} />
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  visit: { flexDirection: 'row', alignItems: 'stretch' },
  rail: { alignItems: 'center', width: 30 },
  ring: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stem: { flex: 1, width: StyleSheet.hairlineWidth * 2, marginVertical: 4 },
  shrink: { flex: 1, flexShrink: 1, gap: 2 },
  moves: { gap: 4 },
});
