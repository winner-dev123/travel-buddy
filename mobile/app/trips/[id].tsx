import Ionicons from '@expo/vector-icons/Ionicons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ApiProblem, getApiClient } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import { Chip } from '@/components/Chip';
import { Button, Notice, TextField } from '@/components/Form';
import { listConnections } from '@/features/account/api';
import {
  type CollaboratorRole,
  exploreKeys,
  getTrip,
  replanTrip,
  setTripVisibility,
  shareTrip,
  type Trip,
  type TripItem,
  type TripVisibility,
  unshareTrip,
} from '@/features/explore/api';
import { Avatar } from '@/features/feed/PostCard';
import { newEdit } from '@/features/trips/editor';
import { ItemEditor } from '@/features/trips/ItemEditor';
import { type TripEditor, useTripEditor } from '@/features/trips/useTripEditor';
import { useAppTheme } from '@/theme/useAppTheme';

const VISIBILITIES: readonly TripVisibility[] = ['private', 'connections', 'public'];

/** A calendar day ('2026-05-24') in the reader's words: "Sat, 24 May" or "24 May 2026". */
function formatDay(iso: string, locale: string, weekday: boolean): string {
  const [year = 1970, month = 1, day = 1] = iso.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString(
    locale,
    weekday
      ? { weekday: 'long', day: 'numeric', month: 'long' }
      : { day: 'numeric', month: 'short', year: 'numeric' },
  );
}

/** SCR-104 Trip detail: days and their items, offline-first editing (TRIP-004), sharing
 * (TRIP-005), replanning. */
export default function TripScreen() {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const trip = useQuery({
    queryKey: exploreKeys.trip(id),
    queryFn: () => getTrip(getApiClient(), id),
  });
  const data = trip.data;
  const editor = useTripEditor(data);
  const view = editor.view;
  const meId = useSessionStore((state) => state.me?.account.id);
  const canEdit =
    view !== undefined &&
    (view.owner.id === meId ||
      view.collaborators.some((c) => c.user.id === meId && c.role === 'editor'));
  const [editing, setEditing] = useState<{ dayId: string; item?: TripItem } | null>(null);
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

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: data?.title ?? t('trips.title') }} />
      <ScrollView contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}>
        {trip.isError ? <Notice tone="error">{t('trips.missing')}</Notice> : null}
        {data ? (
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
            {canEdit ? <EditorStatusLine editor={editor} /> : null}
            {(view ?? data).days.map((day) => (
              <View key={day.id} style={{ gap: theme.spacing[3] }}>
                <View
                  accessible
                  accessibilityRole="header"
                  style={[
                    styles.dayHeader,
                    { borderTopColor: theme.colors.divider, paddingTop: theme.spacing[3] },
                  ]}
                >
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
            <Sharing trip={data} />
            <Replan trip={data} />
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
          onSave={(fields) =>
            editor.edit(
              editing.item
                ? newEdit('update', editing.item.id, fields)
                : newEdit('create', null, fields, editing.dayId),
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
    </SafeAreaView>
  );
}

/** Who sees the trip (TRIP-005): the owner picks the visibility and shares it with connections
 * as editors or viewers; a collaborator can leave. */
function Sharing({ trip }: { trip: Trip }) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const meId = useSessionStore((state) => state.me?.account.id);
  const owner = trip.owner.id === meId;
  const connections = useQuery({
    queryKey: ['me', 'connections'],
    queryFn: () => listConnections(getApiClient()),
    enabled: owner,
  });
  const saved = (updated: Trip) => queryClient.setQueryData(exploreKeys.trip(trip.id), updated);
  const visibility = useMutation({
    mutationFn: (value: TripVisibility) =>
      setTripVisibility(getApiClient(), trip.id, trip.version, value),
    onSuccess: saved,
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
  const error =
    failed instanceof ApiProblem && failed.code === 'precondition_failed'
      ? t('trips.shareStale')
      : failed
        ? t('user.actionFailed')
        : null;
  const shared = new Set(trip.collaborators.map((c) => c.user.id));
  const candidates = (connections.data?.data ?? []).filter((c) => !shared.has(c.user.id));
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
      <View style={styles.chips}>
        {VISIBILITIES.map((value) => (
          <Chip
            key={value}
            label={t(`trips.visibility.${value}`)}
            selected={trip.visibility === value}
            onPress={() => visibility.mutate(value)}
            testID={`trip-visibility-${value}`}
          />
        ))}
      </View>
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
        <View key={user.id} style={styles.row}>
          <Avatar user={user} size={36} />
          <Text style={[styles.fill, theme.typography.body, { color: theme.colors.textPrimary }]}>
            {user.display_name}
          </Text>
          <Chip
            label={t('trips.add')}
            icon="add"
            onPress={() => share.mutate({ userId: user.id, role: 'viewer' })}
            testID={`trip-add-${user.id}`}
          />
        </View>
      ))}
      {error ? <Notice tone="error">{error}</Notice> : null}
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

function duration(minutes: number, t: TFunction): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours && rest) return t('trips.durationHM', { h: hours, m: rest });
  return hours ? t('trips.durationH', { h: hours }) : t('trips.durationM', { m: rest });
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
                {duration(item.duration_minutes, t)}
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
});
