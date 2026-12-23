import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Image, StyleSheet, Text, View } from 'react-native';

import { getApiClient } from '@/api';
import { Chip } from '@/components/Chip';
import { Button, Notice, TextField } from '@/components/Form';
import { exploreKeys, listTrips } from '@/features/explore/api';
import { DestinationPicker } from '@/features/explore/DestinationPicker';
import type { DestinationSummary } from '@/features/feed/types';
import { useServerFlags } from '@/features/flags/serverFlags';
import { pickPhotos, UnsupportedPhotoError, uploadPhoto } from '@/features/media/upload';
import { formatCoins } from '@/features/wallet/api';
import { useAppTheme } from '@/theme/useAppTheme';

import {
  GROUP_INTERESTS,
  type Group,
  type GroupFields,
  type GroupJoinPolicy,
  type GroupVisibility,
} from './api';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Seats every group has without buying more with coins (ADR-0042). */
const FREE_SEATS = 50;
const MAX_INTERESTS = 10;
const VISIBILITIES: readonly GroupVisibility[] = ['private', 'unlisted', 'public'];
const JOIN_POLICIES: readonly GroupJoinPolicy[] = ['invite_only', 'request_to_join'];

export interface GroupFormValues {
  name: string;
  description: string;
  place: DestinationSummary | null;
  capacity: number;
  cover: { id: string; uri: string | null } | null;
  start: string;
  end: string;
  interests: string[];
  tripId: string | null;
  /** GRP-004/006: private and invite-only unless the server flags let owners open the group. */
  visibility: GroupVisibility;
  joinPolicy: GroupJoinPolicy;
}

/** The form's values as a create body: optional fields only when they are filled in. */
export function createBody(values: GroupFormValues): GroupFields {
  return {
    name: values.name.trim(),
    primary_destination_id: values.place?.id ?? '',
    member_capacity: values.capacity,
    ...(values.description.trim() ? { description: values.description.trim() } : {}),
    ...(values.cover ? { cover_media_id: values.cover.id } : {}),
    ...(values.start ? { start_date: values.start } : {}),
    ...(values.end ? { end_date: values.end } : {}),
    ...(values.interests.length ? { interests: values.interests } : {}),
    ...(values.tripId ? { trip_id: values.tripId } : {}),
    ...(values.visibility !== 'private' ? { visibility: values.visibility } : {}),
    ...(values.joinPolicy !== 'invite_only' ? { join_policy: values.joinPolicy } : {}),
  };
}

/** Only what changed against the group as loaded (for `PATCH`; cleared fields become null). */
export function changedFields(group: Group, values: GroupFormValues): Partial<GroupFields> {
  const changes: Partial<GroupFields> = {};
  const description = values.description.trim() || null;
  if (values.name.trim() !== group.name) changes.name = values.name.trim();
  if (description !== (group.description ?? null)) changes.description = description;
  if (values.place && values.place.id !== group.primary_destination.id) {
    changes.primary_destination_id = values.place.id;
  }
  if (values.capacity !== group.member_capacity) changes.member_capacity = values.capacity;
  if ((values.cover?.id ?? null) !== (group.cover?.id ?? null)) {
    changes.cover_media_id = values.cover?.id ?? null;
  }
  if ((values.start || null) !== group.start_date) changes.start_date = values.start || null;
  if ((values.end || null) !== group.end_date) changes.end_date = values.end || null;
  const before = group.interests ?? [];
  if (
    values.interests.length !== before.length ||
    values.interests.some((interest) => !before.includes(interest))
  ) {
    changes.interests = values.interests;
  }
  if (values.tripId !== (group.trip_id ?? null)) changes.trip_id = values.tripId;
  if (values.visibility !== (group.visibility ?? 'private')) changes.visibility = values.visibility;
  if (values.joinPolicy !== (group.join_policy ?? 'invite_only')) {
    changes.join_policy = values.joinPolicy;
  }
  return changes;
}

/** SCR-092 / SCR-072: a group's name, plan, cover, dates, interests and trip (GRP-003), and
 * who can find and join it when the server allows it (GRP-004, GRP-006). */
export function GroupForm({
  initial,
  submitLabel,
  onSubmit,
  busy,
  error,
  submitTestID,
  maxCapacity = FREE_SEATS,
  capacityNote,
  footer,
  submitDisabled = false,
}: {
  initial?: Group;
  submitLabel: string;
  onSubmit: (values: GroupFormValues) => void;
  busy: boolean;
  error: string | null;
  submitTestID: string;
  /** The most members the capacity field allows: 50, or more when seats can be bought. */
  maxCapacity?: number;
  /** Shown under the capacity field for the capacity as typed (e.g. what extra seats cost). */
  capacityNote?: (capacity: number) => ReactNode;
  /** Shown just above the submit button (e.g. what creating the group costs). */
  footer?: ReactNode;
  submitDisabled?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const [name, setName] = useState(initial?.name ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [place, setPlace] = useState<DestinationSummary | null>(
    initial?.primary_destination ?? null,
  );
  const [capacity, setCapacity] = useState(String(initial?.member_capacity ?? 10));
  const [cover, setCover] = useState<GroupFormValues['cover']>(
    initial?.cover ? { id: initial.cover.id, uri: initial.cover.url ?? null } : null,
  );
  const [coverBusy, setCoverBusy] = useState(false);
  const [coverProblem, setCoverProblem] = useState<string | null>(null);
  const [start, setStart] = useState(initial?.start_date ?? '');
  const [end, setEnd] = useState(initial?.end_date ?? '');
  const [interests, setInterests] = useState<string[]>(initial?.interests ?? []);
  const [tripId, setTripId] = useState<string | null>(initial?.trip_id ?? null);
  const [visibility, setVisibility] = useState<GroupVisibility>(initial?.visibility ?? 'private');
  const [joinPolicy, setJoinPolicy] = useState<GroupJoinPolicy>(
    initial?.join_policy ?? 'invite_only',
  );
  const isOn = useServerFlags();
  const offerVisibility = isOn('group_public_visibility') || visibility !== 'private';
  const offerJoinPolicy =
    visibility !== 'private' && (isOn('group_join_requests') || joinPolicy === 'request_to_join');
  const chooseVisibility = (value: GroupVisibility) => {
    setVisibility(value);
    // Private groups are invite-only: nobody outside can see them to ask.
    if (value === 'private') setJoinPolicy('invite_only');
  };
  const trips = useQuery({
    queryKey: exploreKeys.trips,
    queryFn: () => listTrips(getApiClient()),
  });
  const myTrips = (trips.data ?? []).filter(
    (trip) => trip.status !== 'archived' && (trip.role === 'owner' || trip.id === tripId),
  );

  const chooseCover = async () => {
    setCoverProblem(null);
    try {
      const [photo] = await pickPhotos(1);
      if (!photo) return;
      setCoverBusy(true);
      const mediaId = await uploadPhoto(getApiClient(), photo, 'group_cover');
      setCover({ id: mediaId, uri: photo.uri });
    } catch (problem) {
      setCoverProblem(
        problem instanceof UnsupportedPhotoError
          ? t('compose.photoUnsupported')
          : t('compose.uploadFailed'),
      );
    } finally {
      setCoverBusy(false);
    }
  };
  const toggleInterest = (interest: string) =>
    setInterests((chosen) =>
      chosen.includes(interest)
        ? chosen.filter((value) => value !== interest)
        : chosen.length < MAX_INTERESTS
          ? [...chosen, interest]
          : chosen,
    );

  const datesValid =
    (start === '' || DATE.test(start)) &&
    (end === '' || DATE.test(end)) &&
    !(start && end && start > end);
  const capacityValue = Math.min(maxCapacity, Math.max(2, Number.parseInt(capacity, 10) || 10));
  const valid = name.trim().length >= 3 && place !== null && datesValid && !coverBusy;
  const labelStyle = [theme.typography.label, { color: theme.colors.textSecondary }];

  return (
    <View style={{ gap: theme.spacing[3] }}>
      <TextField
        label={t('groups.name')}
        value={name}
        onChangeText={setName}
        maxLength={60}
        testID="group-name"
      />
      <TextField
        label={t('groups.description')}
        value={description}
        onChangeText={setDescription}
        maxLength={1000}
        multiline
        testID="group-description"
      />
      <View style={{ gap: theme.spacing[2] }}>
        <Text style={labelStyle}>{t('groups.form.cover')}</Text>
        {cover?.uri ? (
          <Image
            source={{ uri: cover.uri }}
            style={[styles.cover, { borderRadius: theme.radii.md }]}
            accessibilityIgnoresInvertColors
            accessibilityLabel={t('groups.form.coverPreview')}
            testID="group-cover-preview"
          />
        ) : null}
        <View style={styles.row}>
          <View style={styles.fill}>
            <Button
              label={cover ? t('groups.form.changeCover') : t('groups.form.addCover')}
              variant="secondary"
              icon="image-outline"
              onPress={() => void chooseCover()}
              busy={coverBusy}
              testID="group-cover"
            />
          </View>
          {cover ? (
            <View style={styles.fill}>
              <Button
                label={t('groups.form.removeCover')}
                variant="ghost"
                onPress={() => setCover(null)}
                testID="group-cover-remove"
              />
            </View>
          ) : null}
        </View>
        {coverProblem ? (
          <Notice tone="error" testID="group-cover-problem">
            {coverProblem}
          </Notice>
        ) : null}
      </View>
      <DestinationPicker
        value={place}
        onChange={setPlace}
        label={t('groups.destination')}
        variant="destination"
        testID="group-destination"
      />
      <View style={styles.row}>
        <View style={styles.fill}>
          <TextField
            label={t('groups.form.start')}
            value={start}
            onChangeText={(text) => setStart(text.trim())}
            placeholder="2027-05-01"
            autoCapitalize="none"
            testID="group-start"
          />
        </View>
        <View style={styles.fill}>
          <TextField
            label={t('groups.form.end')}
            value={end}
            onChangeText={(text) => setEnd(text.trim())}
            placeholder="2027-05-08"
            autoCapitalize="none"
            testID="group-end"
          />
        </View>
      </View>
      {datesValid ? null : (
        <Text
          style={[theme.typography.caption, { color: theme.colors.danger }]}
          testID="group-dates-invalid"
        >
          {t('groups.form.datesHint')}
        </Text>
      )}
      <Text style={labelStyle}>{t('groups.form.interests')}</Text>
      <View style={styles.chips}>
        {GROUP_INTERESTS.map((interest) => (
          <Chip
            key={interest}
            label={t(`onboarding.interests.${interest}`)}
            selected={interests.includes(interest)}
            onPress={() => toggleInterest(interest)}
            testID={`group-interest-${interest}`}
          />
        ))}
      </View>
      {myTrips.length > 0 ? (
        <>
          <Text style={labelStyle}>{t('groups.form.trip')}</Text>
          <View style={styles.chips}>
            <Chip
              label={t('groups.form.noTrip')}
              selected={tripId === null}
              accessibilityRole="radio"
              onPress={() => setTripId(null)}
              testID="group-trip-none"
            />
            {myTrips.map((trip) => (
              <Chip
                key={trip.id}
                label={trip.title}
                selected={tripId === trip.id}
                accessibilityRole="radio"
                onPress={() => setTripId(trip.id)}
                testID={`group-trip-${trip.id}`}
              />
            ))}
          </View>
        </>
      ) : null}
      {offerVisibility ? (
        <View style={{ gap: theme.spacing[2] }} testID="group-visibility">
          <Text style={labelStyle}>{t('groups.form.visibility')}</Text>
          <View style={styles.chips} accessibilityRole="radiogroup">
            {VISIBILITIES.map((value) => (
              <Chip
                key={value}
                label={t(`groups.form.visibility_.${value}`)}
                selected={visibility === value}
                accessibilityRole="radio"
                onPress={() => chooseVisibility(value)}
                testID={`group-visibility-${value}`}
              />
            ))}
          </View>
          <Text
            style={[theme.typography.caption, { color: theme.colors.textSecondary }]}
            testID="group-visibility-help"
          >
            {t(`groups.form.visibilityHelp.${visibility}`)}
          </Text>
        </View>
      ) : null}
      {offerJoinPolicy ? (
        <View style={{ gap: theme.spacing[2] }} testID="group-join-policy">
          <Text style={labelStyle}>{t('groups.form.joinPolicy')}</Text>
          <View style={styles.chips} accessibilityRole="radiogroup">
            {JOIN_POLICIES.map((value) => (
              <Chip
                key={value}
                label={t(`groups.form.joinPolicy_.${value}`)}
                selected={joinPolicy === value}
                accessibilityRole="radio"
                onPress={() => setJoinPolicy(value)}
                testID={`group-join-policy-${value}`}
              />
            ))}
          </View>
          <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
            {t(`groups.form.joinPolicyHelp.${joinPolicy}`)}
          </Text>
        </View>
      ) : null}
      <TextField
        label={t('groups.capacity', { max: formatCoins(maxCapacity, i18n.language) })}
        value={capacity}
        onChangeText={setCapacity}
        keyboardType="number-pad"
        testID="group-capacity"
      />
      {capacityNote?.(capacityValue)}
      {footer}
      {error ? <Notice tone="error">{error}</Notice> : null}
      <Button
        label={submitLabel}
        onPress={() =>
          onSubmit({
            name,
            description,
            place,
            capacity: capacityValue,
            cover,
            start,
            end,
            interests,
            tripId,
            visibility,
            joinPolicy,
          })
        }
        disabled={!valid || submitDisabled}
        busy={busy}
        testID={submitTestID}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  row: { flexDirection: 'row', gap: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  cover: { width: '100%', aspectRatio: 16 / 9 },
});
