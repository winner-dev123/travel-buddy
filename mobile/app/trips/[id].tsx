import Ionicons from '@expo/vector-icons/Ionicons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ApiNetworkError, ApiProblem, getApiClient } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import { Chip } from '@/components/Chip';
import { Button, Notice, TextField } from '@/components/Form';
import { listConnections } from '@/features/account/api';
import {
  addTripDay,
  type CollaboratorRole,
  deleteTrip,
  deleteTripDay,
  exploreKeys,
  getTrip,
  isVersionConflict,
  replanTrip,
  setTripVisibility,
  shareTrip,
  type Trip,
  type TripDetailsPatch,
  type TripItem,
  type TripSummary,
  type TripVisibility,
  unshareTrip,
  updateTrip,
} from '@/features/explore/api';
import { Avatar } from '@/features/feed/PostCard';
import { useServerFlags } from '@/features/flags/serverFlags';
import { groupKeys, listMembers, listMyGroups } from '@/features/groups/api';
import { isItineraryLocked, itineraryFromTrip, itineraryKeys } from '@/features/itineraries/api';
import { newEdit, saveEdits } from '@/features/trips/editor';
import { formatDay, formatDuration } from '@/features/trips/format';
import { ItemEditor } from '@/features/trips/ItemEditor';
import { forgetCachedTrip, isGone } from '@/features/trips/tripCache';
import { TripDetailsEditor } from '@/features/trips/TripDetailsEditor';
import { TripMap } from '@/features/trips/TripMap';
import { type TripEditor, useTripEditor } from '@/features/trips/useTripEditor';
import { useIsOnline } from '@/offline/connectivity';
import { useAppTheme } from '@/theme/useAppTheme';

const VISIBILITIES: readonly TripVisibility[] = ['private', 'connections', 'group', 'public'];

/** SCR-104 Trip detail: days and their items, offline-first editing (TRIP-004), the trip's name,
 * dates and days (TRIP-001), sharing (TRIP-005), replanning. Opens offline from the copy kept on
 * the device. */
export default function TripScreen() {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const online = useIsOnline();
  const { id } = useLocalSearchParams<{ id: string }>();
  const trip = useQuery({
    queryKey: exploreKeys.trip(id),
    queryFn: () => getTrip(getApiClient(), id),
  });
  const gone = isGone(trip.error);
  const data = gone ? undefined : trip.data;
  const editor = useTripEditor(data);
  const view = editor.view;
  const meId = useSessionStore((state) => state.me?.account.id);
  const owner = data !== undefined && data.owner.id === meId;
  const canEdit =
    view !== undefined &&
    (view.owner.id === meId ||
      view.collaborators.some((c) => c.user.id === meId && c.role === 'editor'));
  const [editing, setEditing] = useState<{ dayId: string; item?: TripItem } | null>(null);
  const [editingDetails, setEditingDetails] = useState(false);
  const editingDay = view?.days.find((day) => day.id === editing?.dayId);
  const editingIndex =
    editing?.item && editingDay
      ? editingDay.items.findIndex((other) => other.id === editing.item?.id)
      : -1;
  const move = (direction: 'up' | 'down') => {
    if (!editing?.item || !editingDay || editingIndex < 0) return;
    const items = editingDay.items;
    // `null` puts it first in the day; otherwise it goes right after the given item.
    const after =
      direction === 'up'
        ? editingIndex >= 2
          ? (items[editingIndex - 2]?.id ?? null)
          : null
        : items[editingIndex + 1]?.id;
    if (after === undefined) return;
    editor.edit(newEdit('update', editing.item.id, { after_item_id: after }));
  };

  // TRIP-001: the trip itself (name, dates, days), each change at the version this device has.
  const changed = (updated: Trip) => {
    queryClient.setQueryData(exploreKeys.trip(id), updated);
    void queryClient.invalidateQueries({ queryKey: exploreKeys.trips, exact: true });
  };
  const refetchIfStale = (error: unknown) => {
    if (isVersionConflict(error)) {
      void queryClient.invalidateQueries({ queryKey: exploreKeys.trip(id), exact: true });
    }
  };
  const failure = (error: unknown) =>
    isVersionConflict(error)
      ? t('trips.changedElsewhere')
      : error instanceof ApiNetworkError
        ? t('trips.needsConnection')
        : t('user.actionFailed');
  const details = useMutation({
    mutationFn: (patch: TripDetailsPatch) =>
      updateTrip(getApiClient(), id, data?.version ?? 0, patch),
    onSuccess: (updated) => {
      changed(updated);
      setEditingDetails(false);
    },
    onError: refetchIfStale,
  });
  const days = useMutation({
    mutationFn: (change: { add: true } | { remove: string }) =>
      'add' in change
        ? addTripDay(getApiClient(), id, data?.version ?? 0)
        : deleteTripDay(getApiClient(), id, data?.version ?? 0, change.remove),
    onSuccess: changed,
    onError: refetchIfStale,
  });
  // "Add to my itinerary" (ITIN-004): the trip as a record of where I went, kept privately.
  const isOn = useServerFlags();
  const recordKey = useRef(getApiClient().newIdempotencyKey());
  const record = useMutation({
    mutationFn: () => itineraryFromTrip(getApiClient(), id, recordKey.current),
    onSuccess: (created) => {
      queryClient.setQueryData(itineraryKeys.detail(created.id), created);
      void queryClient.invalidateQueries({ queryKey: itineraryKeys.mine });
      recordKey.current = getApiClient().newIdempotencyKey();
      router.push({ pathname: '/itineraries/[id]', params: { id: created.id } });
    },
    onError: (error) => {
      if (isItineraryLocked(error)) {
        router.push({ pathname: '/paywall', params: { reason: 'itinerary' } });
      }
    },
  });
  const remove = useMutation({
    mutationFn: () => deleteTrip(getApiClient(), id),
    onSuccess: () => {
      queryClient.setQueryData<TripSummary[]>(exploreKeys.trips, (list) =>
        list?.filter((entry) => entry.id !== id),
      );
      void queryClient.invalidateQueries({ queryKey: exploreKeys.trips, exact: true });
      void saveEdits(id, []);
      router.back();
      forgetCachedTrip(queryClient, id);
    },
  });
  const confirmRemoveDay = (day: Trip['days'][number]) =>
    Alert.alert(
      t('trips.removeDayTitle', { number: day.day_index + 1 }),
      t('trips.removeDayBody'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('trips.removeDay'),
          style: 'destructive',
          onPress: () => days.mutate({ remove: day.id }),
        },
      ],
    );
  const confirmDelete = () =>
    Alert.alert(t('trips.deleteTitle'), t('trips.deleteBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('trips.delete'), style: 'destructive', onPress: () => remove.mutate() },
    ]);
  const tripError = [days, remove].find((mutation) => mutation.isError)?.error;
  const shown = view ?? data;
  // A copy from this device: the trip couldn't be refreshed, or there is no network to try.
  const offlineCopy =
    data !== undefined && (trip.error instanceof ApiNetworkError || (!online && trip.isStale));

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: data?.title ?? t('trips.title') }} />
      <ScrollView contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}>
        {gone || (trip.isError && !data) ? (
          <Notice tone="error">{t('trips.missing')}</Notice>
        ) : null}
        {data && shown ? (
          <>
            <Text
              accessibilityRole="header"
              style={[theme.typography.title1, { color: theme.colors.primary }]}
            >
              {data.title}
            </Text>
            <View style={styles.line}>
              <Ionicons name="location-outline" size={16} color={theme.colors.primary} />
              <Text
                style={[
                  theme.typography.body,
                  styles.shrink,
                  { color: theme.colors.textSecondary },
                ]}
              >
                {[
                  data.destinations.map((entry) => entry.destination.name).join(' · '),
                  t('trips.dates', {
                    start: formatDay(data.start_date, i18n.language, false),
                    end: formatDay(data.end_date, i18n.language, false),
                  }),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </View>
            {offlineCopy ? (
              <View style={styles.line} testID="trip-offline-copy">
                <Ionicons
                  name="cloud-offline-outline"
                  size={14}
                  color={theme.colors.textSecondary}
                />
                <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                  {t('trips.offlineCopy')}
                </Text>
              </View>
            ) : null}
            {canEdit || owner ? (
              <View style={styles.chips}>
                {canEdit ? (
                  <Chip
                    label={t('trips.editDetails')}
                    icon="create-outline"
                    onPress={() => {
                      details.reset();
                      setEditingDetails(true);
                    }}
                    testID="trip-edit-details"
                  />
                ) : null}
                {owner ? (
                  <Chip
                    label={t('trips.shareAsPost')}
                    icon="share-social-outline"
                    onPress={() =>
                      router.push({
                        pathname: '/compose',
                        params: { kind: 'itinerary_summary', trip_id: data.id },
                      })
                    }
                    testID="trip-share-post"
                  />
                ) : null}
                {owner && isOn('itineraries') ? (
                  <Chip
                    label={t('itinerary.addTrip')}
                    icon="map-outline"
                    onPress={() => {
                      if (!record.isPending) record.mutate();
                    }}
                    testID="trip-add-itinerary"
                  />
                ) : null}
              </View>
            ) : null}
            {canEdit ? <EditorStatusLine editor={editor} /> : null}
            {tripError ? (
              <Notice tone="error" testID="trip-change-error">
                {failure(tripError)}
              </Notice>
            ) : null}
            {record.isError && !isItineraryLocked(record.error) ? (
              <Notice tone="error" testID="trip-add-itinerary-error">
                {record.error instanceof ApiNetworkError
                  ? t('itinerary.needsConnection')
                  : t('itinerary.saveFailed')}
              </Notice>
            ) : null}
            <TripMap days={shown.days} />
            {shown.days.map((day) => (
              <View key={day.id} style={{ gap: theme.spacing[3] }}>
                <View
                  style={[
                    styles.dayHeader,
                    { borderTopColor: theme.colors.divider, paddingTop: theme.spacing[3] },
                  ]}
                >
                  <View accessible accessibilityRole="header" style={styles.dayTitle}>
                    <View style={[styles.dayRing, { borderColor: theme.colors.primary }]}>
                      <Text style={[theme.typography.title2, { color: theme.colors.primary }]}>
                        {day.day_index + 1}
                      </Text>
                    </View>
                    <View style={styles.shrink}>
                      <Text style={[theme.typography.title2, { color: theme.colors.textPrimary }]}>
                        {t('trips.dayShort', { number: day.day_index + 1 })}
                      </Text>
                      {day.date ? (
                        <Text
                          style={[theme.typography.caption, { color: theme.colors.textSecondary }]}
                        >
                          {formatDay(day.date, i18n.language, true)}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                  {canEdit && shown.days.length > 1 ? (
                    <Pressable
                      onPress={() => confirmRemoveDay(day)}
                      disabled={days.isPending}
                      accessibilityRole="button"
                      accessibilityLabel={t('trips.removeDayA11y', { number: day.day_index + 1 })}
                      hitSlop={8}
                      testID={`trip-remove-day-${day.day_index}`}
                    >
                      <Ionicons name="trash-outline" size={20} color={theme.colors.textSecondary} />
                    </Pressable>
                  ) : null}
                </View>
                {day.items.length === 0 ? (
                  <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                    {t('trips.freeDay')}
                  </Text>
                ) : null}
                <View>
                  {day.items.map((item, index) => (
                    <ItemRow
                      key={item.id}
                      item={item}
                      last={index === day.items.length - 1}
                      onEdit={canEdit ? () => setEditing({ dayId: day.id, item }) : undefined}
                    />
                  ))}
                </View>
                {canEdit ? (
                  <Pressable
                    onPress={() => setEditing({ dayId: day.id })}
                    accessibilityRole="button"
                    style={({ pressed }) => [
                      styles.add,
                      {
                        borderColor: theme.colors.borderStrong,
                        backgroundColor: theme.colors.primaryMuted,
                        borderRadius: theme.radii.md,
                        opacity: pressed ? 0.8 : 1,
                      },
                    ]}
                    testID={`trip-add-item-${day.day_index}`}
                  >
                    <Ionicons name="add" size={18} color={theme.colors.primary} />
                    <Text style={[theme.typography.label, { color: theme.colors.primary }]}>
                      {t('tripEditor.add')}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ))}
            {canEdit ? (
              <Button
                label={t('trips.addDay')}
                variant="secondary"
                icon="calendar-outline"
                onPress={() => days.mutate({ add: true })}
                busy={days.isPending}
                testID="trip-add-day"
              />
            ) : null}
            <Sharing trip={data} />
            <Replan trip={data} />
            {owner ? (
              <Button
                label={t('trips.delete')}
                variant="ghost"
                icon="trash-outline"
                onPress={confirmDelete}
                busy={remove.isPending}
                testID="trip-delete"
              />
            ) : null}
          </>
        ) : null}
      </ScrollView>
      {editing ? (
        <ItemEditor
          item={editing.item}
          canMoveUp={editingIndex > 0}
          canMoveDown={
            editingDay !== undefined &&
            editingIndex >= 0 &&
            editingIndex < editingDay.items.length - 1
          }
          destinations={(data?.destinations ?? []).map(({ destination }) => ({
            id: destination.id,
            name: destination.name,
          }))}
          onSave={(fields, place) =>
            editor.edit(
              editing.item
                ? newEdit('update', editing.item.id, fields, null, place)
                : newEdit('create', null, fields, editing.dayId, place),
            )
          }
          onDelete={
            editing.item
              ? () => editing.item && editor.edit(newEdit('delete', editing.item.id, {}))
              : undefined
          }
          onMove={move}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {editingDetails && data ? (
        <TripDetailsEditor
          trip={data}
          busy={details.isPending}
          error={details.isError ? failure(details.error) : null}
          onSave={(patch) => details.mutate(patch)}
          onClose={() => setEditingDetails(false)}
        />
      ) : null}
    </SafeAreaView>
  );
}

/** Who sees the trip (TRIP-005): the owner picks the visibility (a group trip names one of the
 * owner's groups) and shares it with connections or the group's members as editors or viewers; a
 * collaborator can leave. */
function Sharing({ trip }: { trip: Trip }) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const meId = useSessionStore((state) => state.me?.account.id);
  const owner = trip.owner.id === meId;
  const [pickingGroup, setPickingGroup] = useState(false);
  const connections = useQuery({
    queryKey: ['me', 'connections'],
    queryFn: () => listConnections(getApiClient()),
    enabled: owner,
  });
  const groups = useQuery({
    queryKey: groupKeys.mine,
    queryFn: () => listMyGroups(getApiClient()),
    enabled: owner,
  });
  const members = useQuery({
    queryKey: groupKeys.members(trip.group_id ?? ''),
    queryFn: () => listMembers(getApiClient(), trip.group_id ?? ''),
    enabled: owner && trip.group_id !== null,
  });
  // Only groups I'm still in can see a trip of mine.
  const myGroups = (groups.data?.data ?? []).filter(
    (group) =>
      group.status === 'active' &&
      (group.my_membership?.status === 'active' || group.my_membership?.status === 'restricted'),
  );
  const tripGroup = myGroups.find((group) => group.id === trip.group_id);
  const saved = (updated: Trip) => {
    setPickingGroup(false);
    queryClient.setQueryData(exploreKeys.trip(trip.id), updated);
  };
  const stale = (error: unknown) => {
    if (isVersionConflict(error)) {
      void queryClient.invalidateQueries({ queryKey: exploreKeys.trip(trip.id), exact: true });
    }
  };
  const visibility = useMutation({
    mutationFn: ({ value, groupId }: { value: TripVisibility; groupId?: string }) =>
      setTripVisibility(getApiClient(), trip.id, trip.version, value, groupId),
    onSuccess: saved,
    onError: stale,
  });
  const share = useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: CollaboratorRole }) =>
      shareTrip(getApiClient(), trip.id, userId, role),
    onSuccess: saved,
  });
  const remove = useMutation({
    mutationFn: (userId: string) => unshareTrip(getApiClient(), trip.id, userId),
    onSuccess: (_, userId) => {
      if (userId === meId) {
        router.back();
      }
      void queryClient.invalidateQueries({ queryKey: exploreKeys.trip(trip.id) });
    },
  });
  const failed = [visibility, share, remove].find((m) => m.isError)?.error;
  const error = isVersionConflict(failed)
    ? t('trips.shareStale')
    : failed
      ? t('user.actionFailed')
      : null;
  const choose = (value: TripVisibility) => {
    if (value !== 'group') {
      setPickingGroup(false);
      visibility.mutate({ value });
    } else if (tripGroup) {
      // The trip already names one of my groups: share with it again.
      visibility.mutate({ value, groupId: tripGroup.id });
    } else {
      setPickingGroup(true);
    }
  };
  const showGroups = pickingGroup || trip.visibility === 'group';
  const shared = new Set(trip.collaborators.map((c) => c.user.id));
  const candidates = (connections.data?.data ?? []).filter((c) => !shared.has(c.user.id));
  const offered = new Set(candidates.map((c) => c.user.id));
  const groupCandidates = (members.data?.data ?? []).filter(
    (member) =>
      member.status === 'active' &&
      member.user.id !== trip.owner.id &&
      !shared.has(member.user.id) &&
      !offered.has(member.user.id),
  );
  if (!owner) {
    return trip.collaborators.some((c) => c.user.id === meId) ? (
      <Button
        label={t('trips.leave')}
        variant="secondary"
        onPress={() => meId && remove.mutate(meId)}
        busy={remove.isPending}
        testID="trip-leave"
      />
    ) : null;
  }
  return (
    <View style={{ gap: theme.spacing[2] }} testID="trip-sharing">
      <Text
        accessibilityRole="header"
        style={[
          theme.typography.overline,
          styles.section,
          { color: theme.colors.primary, borderTopColor: theme.colors.divider },
        ]}
      >
        {t('trips.shareTitle').toUpperCase()}
      </Text>
      <View style={styles.chips} accessibilityRole="radiogroup">
        {VISIBILITIES.map((value) => (
          <Chip
            key={value}
            label={t(`trips.visibility.${value}`)}
            selected={value === 'group' ? showGroups : !pickingGroup && trip.visibility === value}
            accessibilityRole="radio"
            onPress={() => choose(value)}
            testID={`trip-visibility-${value}`}
          />
        ))}
      </View>
      {showGroups ? (
        <View style={{ gap: theme.spacing[2] }} testID="trip-groups">
          <Text style={[theme.typography.label, { color: theme.colors.textPrimary }]}>
            {t('trips.whichGroup')}
          </Text>
          {groups.isSuccess && myGroups.length === 0 ? (
            <Notice tone="info" testID="trip-no-groups">
              {t('trips.noGroups')}
            </Notice>
          ) : null}
          <View style={styles.chips} accessibilityRole="radiogroup">
            {myGroups.map((group) => (
              <Chip
                key={group.id}
                label={group.name}
                icon="people-outline"
                tone="quiet"
                selected={trip.visibility === 'group' && trip.group_id === group.id}
                accessibilityRole="radio"
                onPress={() => visibility.mutate({ value: 'group', groupId: group.id })}
                testID={`trip-group-${group.id}`}
              />
            ))}
          </View>
        </View>
      ) : null}
      {trip.collaborators.map(({ user, role }) => (
        <View key={user.id} style={styles.row} testID={`trip-collaborator-${user.id}`}>
          <Avatar user={user} size={36} ring />
          <Text style={[styles.fill, theme.typography.body, { color: theme.colors.textPrimary }]}>
            {user.display_name}
          </Text>
          <Chip
            label={t(`trips.roles.${role}`)}
            selected={role === 'editor'}
            tone="quiet"
            onPress={() =>
              share.mutate({ userId: user.id, role: role === 'editor' ? 'viewer' : 'editor' })
            }
            testID={`trip-role-${user.id}`}
          />
          <Pressable
            onPress={() => remove.mutate(user.id)}
            accessibilityRole="button"
            accessibilityLabel={t('trips.removePerson', { name: user.display_name })}
            testID={`trip-remove-${user.id}`}
          >
            <Text style={[theme.typography.label, { color: theme.colors.textSecondary }]}>
              {t('trips.remove')}
            </Text>
          </Pressable>
        </View>
      ))}
      {candidates.length > 0 ? (
        <Text style={[theme.typography.label, { color: theme.colors.textPrimary }]}>
          {t('trips.addPeople')}
        </Text>
      ) : null}
      {candidates.map(({ user }) => (
        <Candidate
          key={user.id}
          user={user}
          onAdd={() => share.mutate({ userId: user.id, role: 'viewer' })}
        />
      ))}
      {tripGroup && groupCandidates.length > 0 ? (
        <Text style={[theme.typography.label, { color: theme.colors.textPrimary }]}>
          {t('trips.addGroupMembers', { group: tripGroup.name })}
        </Text>
      ) : null}
      {tripGroup
        ? groupCandidates.map(({ user }) => (
            <Candidate
              key={user.id}
              user={user}
              onAdd={() => share.mutate({ userId: user.id, role: 'viewer' })}
            />
          ))
        : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
    </View>
  );
}

/** Someone the trip can be shared with: a connection or a member of the trip's group. */
function Candidate({
  user,
  onAdd,
}: {
  user: Trip['collaborators'][number]['user'];
  onAdd: () => void;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  return (
    <View style={styles.row}>
      <Avatar user={user} size={36} />
      <Text style={[styles.fill, theme.typography.body, { color: theme.colors.textPrimary }]}>
        {user.display_name}
      </Text>
      <Chip
        label={t('trips.add')}
        icon="add"
        onPress={onAdd}
        accessibilityRole="button"
        testID={`trip-add-${user.id}`}
      />
    </View>
  );
}

/** Ask the assistant to change some days (AI-005, premium); the review applies the proposal. */
function Replan({ trip }: { trip: Trip }) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const key = useRef(getApiClient().newIdempotencyKey());
  const premium = useSessionStore(
    (state) => state.me?.entitlements?.features?.['ai.trip_replan'] ?? false,
  );
  const [instruction, setInstruction] = useState('');
  const [days, setDays] = useState<number[]>([]);
  const replan = useMutation({
    mutationFn: () =>
      replanTrip(getApiClient(), key.current, trip.id, {
        instruction: instruction.trim(),
        base_version: trip.version,
        ...(days.length ? { day_indexes: days } : {}),
      }),
    onSuccess: (generation) =>
      router.push({
        pathname: '/trips/review',
        params: { generation: generation.id, trip: trip.id },
      }),
  });
  const error =
    replan.error instanceof ApiProblem && replan.error.code === 'conflict'
      ? t('trips.replanConflict')
      : replan.error instanceof ApiProblem && replan.error.code === 'quota_exceeded'
        ? t('planner.quota')
        : replan.isError
          ? t('user.actionFailed')
          : null;

  return (
    <View style={{ gap: theme.spacing[2] }} testID="trip-replan">
      <Text
        accessibilityRole="header"
        style={[
          theme.typography.overline,
          styles.section,
          { color: theme.colors.primary, borderTopColor: theme.colors.divider },
        ]}
      >
        {t('trips.replanTitle').toUpperCase()}
      </Text>
      {!premium ? (
        <Notice tone="info">{t('trips.replanPremium')}</Notice>
      ) : (
        <>
          <TextField
            label={t('trips.replanInstruction')}
            value={instruction}
            onChangeText={setInstruction}
            maxLength={500}
            multiline
            testID="trip-replan-instruction"
          />
          <Text style={[theme.typography.label, { color: theme.colors.textPrimary }]}>
            {t('trips.replanDays')}
          </Text>
          <View style={styles.chips}>
            {trip.days.map((day) => {
              const selected = days.includes(day.day_index);
              return (
                <Chip
                  key={day.id}
                  label={t('trips.dayShort', { number: day.day_index + 1 })}
                  selected={selected}
                  onPress={() =>
                    setDays((current) =>
                      selected
                        ? current.filter((index) => index !== day.day_index)
                        : [...current, day.day_index].sort((a, b) => a - b),
                    )
                  }
                  testID={`trip-replan-day-${day.day_index}`}
                />
              );
            })}
          </View>
          {error ? <Notice tone="error">{error}</Notice> : null}
          <Button
            label={t('trips.replanSubmit')}
            icon="sparkles"
            onPress={() => replan.mutate()}
            disabled={instruction.trim().length < 3}
            busy={replan.isPending}
            testID="trip-replan-submit"
          />
        </>
      )}
    </View>
  );
}

/** Where this device's edits stand: saved, on their way, waiting for a connection, or refused
 * (with a way out), plus edits that someone else's newer change replaced. */
function EditorStatusLine({ editor }: { editor: TripEditor }) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  return (
    <View style={{ gap: theme.spacing[2] }}>
      {editor.conflicts > 0 ? (
        <Notice tone="info" testID="trip-edit-conflicts">
          {t('tripEditor.conflicts', { count: editor.conflicts })}
        </Notice>
      ) : null}
      {editor.status === 'saving' ? (
        <Text
          style={[theme.typography.caption, { color: theme.colors.textSecondary }]}
          testID="trip-edit-saving"
        >
          {t('tripEditor.saving')}
        </Text>
      ) : null}
      {editor.status === 'offline' ? (
        <Notice tone="info" testID="trip-edit-offline">
          {t('tripEditor.offline', { count: editor.pending })}
        </Notice>
      ) : null}
      {editor.status === 'failed' ? (
        <View style={{ gap: theme.spacing[2] }} testID="trip-edit-failed">
          <Notice tone="error">{t('tripEditor.failed')}</Notice>
          <Button
            label={t('tripEditor.discard')}
            variant="secondary"
            onPress={editor.discard}
            testID="trip-edit-discard"
          />
        </View>
      ) : null}
    </View>
  );
}

/** One stop on the day's timeline: its time on a gold rail, then a card with kind, title,
 * place and length. */
function ItemRow({ item, last, onEdit }: { item: TripItem; last: boolean; onEdit?: () => void }) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const where = item.place?.name ?? (item.unverified ? t('planner.unverified') : null);
  return (
    <View style={styles.row}>
      <View style={styles.rail}>
        <Text style={[theme.typography.label, { color: theme.colors.textPrimary }]}>
          {item.start_time ?? ''}
        </Text>
        <View style={[styles.railDot, { backgroundColor: theme.colors.primary }]} />
        {last ? null : (
          <View style={[styles.railLine, { backgroundColor: theme.colors.borderStrong }]} />
        )}
      </View>
      <View
        style={[
          styles.card,
          {
            backgroundColor: theme.colors.surface,
            borderColor: theme.colors.borderAccent,
            borderRadius: theme.radii.md,
            marginBottom: last ? 0 : theme.spacing[2],
          },
        ]}
      >
        <Pressable
          disabled={!item.place}
          onPress={() =>
            item.place && router.push({ pathname: '/places/[id]', params: { id: item.place.id } })
          }
          accessibilityRole={item.place ? 'link' : undefined}
          style={[styles.item, styles.fill]}
          testID={`trip-item-${item.id}`}
        >
          <Text style={[theme.typography.overline, { color: theme.colors.primary }]}>
            {t(`tripEditor.kinds.${item.kind}`).toUpperCase()}
          </Text>
          <Text style={[theme.typography.bodyStrong, { color: theme.colors.textPrimary }]}>
            {item.title}
          </Text>
          {where ? (
            <View style={styles.line}>
              <Ionicons name="location-outline" size={14} color={theme.colors.textSecondary} />
              <Text
                style={[
                  theme.typography.caption,
                  styles.shrink,
                  { color: theme.colors.textSecondary },
                ]}
              >
                {where}
              </Text>
            </View>
          ) : null}
          {item.duration_minutes ? (
            <View style={styles.line}>
              <Ionicons name="time-outline" size={14} color={theme.colors.primary} />
              <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                {formatDuration(item.duration_minutes, t)}
              </Text>
            </View>
          ) : null}
          {item.origin === 'ai' ? (
            <View style={styles.line}>
              <Ionicons name="sparkles-outline" size={14} color={theme.colors.primary} />
              <Text style={[theme.typography.caption, { color: theme.colors.onPrimaryMuted }]}>
                {t('trips.aiSuggested')}
              </Text>
            </View>
          ) : null}
        </Pressable>
        {onEdit ? (
          <Pressable
            onPress={onEdit}
            accessibilityRole="button"
            accessibilityLabel={t('tripEditor.editA11y', { title: item.title })}
            hitSlop={8}
            style={styles.more}
            testID={`trip-edit-item-${item.id}`}
          >
            <Ionicons name="ellipsis-vertical" size={18} color={theme.colors.primary} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  shrink: { flexShrink: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  row: { flexDirection: 'row', alignItems: 'stretch', gap: 12 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dayHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  dayRing: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rail: { width: 48, alignItems: 'center', gap: 4, paddingTop: 12 },
  railDot: { width: 8, height: 8, borderRadius: 4 },
  railLine: { flex: 1, width: 1 },
  card: { flex: 1, flexDirection: 'row', borderWidth: 1, padding: 12, gap: 8 },
  item: { gap: 4 },
  more: { paddingTop: 2 },
  add: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderStyle: 'dashed',
    paddingVertical: 12,
  },
  section: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 16 },
  dayTitle: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
});
