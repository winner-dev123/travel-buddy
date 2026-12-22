import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getApiClient } from '@/api';
import { Button, Notice, TextField } from '@/components/Form';
import {
  exploreKeys,
  listSavedPlaces,
  type PlaceSummary,
  searchPlaces,
  type TripItem,
} from '@/features/explore/api';
import { PlaceRow } from '@/features/explore/PlaceRow';
import { type ItemFields, ITEM_KINDS, type ItemKind } from '@/features/trips/editor';
import { useAppTheme } from '@/theme/useAppTheme';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export interface ItemEditorProps {
  /** The item being edited; absent when adding one. */
  item?: TripItem;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  /** The trip's destinations, where places are searched. */
  destinations?: { id: string; name: string }[];
  /** `place`: the place picked, when the link changed. */
  onSave: (fields: ItemFields, place?: PlaceSummary | null) => void;
  onDelete?: () => void;
  onMove?: (direction: 'up' | 'down') => void;
  onClose: () => void;
}

/** Add or change one itinerary item: what, where, when, notes; delete or move it within its day. */
export function ItemEditor({
  item,
  canMoveUp,
  canMoveDown,
  destinations = [],
  onSave,
  onDelete,
  onMove,
  onClose,
}: ItemEditorProps) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const [kind, setKind] = useState<ItemKind>(item?.kind ?? 'activity');
  const [title, setTitle] = useState(item?.title ?? '');
  const [time, setTime] = useState(item?.start_time?.slice(0, 5) ?? '');
  const [notes, setNotes] = useState(item?.notes ?? '');
  const [place, setPlace] = useState<PlaceSummary | null>(item?.place ?? null);
  const [picking, setPicking] = useState(false);
  const timeValid = time.trim() === '' || HHMM.test(time.trim());
  const canSave = title.trim().length > 0 && timeValid;

  const save = () => {
    const fields: ItemFields = {
      kind,
      title: title.trim(),
      start_time: time.trim() || null,
      notes: notes.trim() || null,
    };
    const placeChanged = (place?.id ?? null) !== (item?.place?.id ?? null);
    if (item) {
      // Only what changed: a smaller edit is less likely to overwrite someone else's.
      const changed = Object.fromEntries(
        Object.entries(fields).filter(
          ([key, value]) => (item as unknown as Record<string, unknown>)[key] !== value,
        ),
      ) as ItemFields;
      if (placeChanged) changed.place_id = place?.id ?? null;
      if (Object.keys(changed).length) onSave(changed, placeChanged ? place : undefined);
      onClose();
      return;
    }
    if (place) fields.place_id = place.id;
    onSave(fields, place ?? undefined);
    onClose();
  };

  const pick = (picked: PlaceSummary) => {
    setPlace(picked);
    if (!title.trim()) setTitle(picked.name.slice(0, 120));
    setPicking(false);
  };

  if (picking) {
    return (
      <Modal
        visible
        animationType="slide"
        onRequestClose={() => setPicking(false)}
        testID="item-editor"
      >
        <SafeAreaView style={[styles.fill, { backgroundColor: theme.colors.background }]}>
          <PlacePicker
            destinations={destinations}
            onPick={pick}
            onCancel={() => setPicking(false)}
          />
        </SafeAreaView>
      </Modal>
    );
  }

  return (
    <Modal visible animationType="slide" onRequestClose={onClose} testID="item-editor">
      <SafeAreaView style={[styles.fill, { backgroundColor: theme.colors.background }]}>
        <ScrollView
          contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}
          keyboardShouldPersistTaps="handled"
        >
          <Text
            accessibilityRole="header"
            style={[theme.typography.title2, { color: theme.colors.textPrimary }]}
          >
            {item ? t('tripEditor.editItem') : t('tripEditor.newItem')}
          </Text>
          <View style={styles.chips} accessibilityRole="radiogroup">
            {ITEM_KINDS.map((value) => {
              const selected = value === kind;
              return (
                <Pressable
                  key={value}
                  onPress={() => setKind(value)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  style={[
                    styles.chip,
                    {
                      borderColor: selected ? theme.colors.primary : theme.colors.divider,
                      backgroundColor: selected ? theme.colors.primary : 'transparent',
                    },
                  ]}
                  testID={`item-kind-${value}`}
                >
                  <Text
                    style={[
                      theme.typography.label,
                      { color: selected ? theme.colors.onPrimary : theme.colors.textPrimary },
                    ]}
                  >
                    {t(`tripEditor.kinds.${value}`)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <TextField
            label={t('tripEditor.title')}
            value={title}
            onChangeText={setTitle}
            maxLength={120}
            testID="item-title"
          />
          <View style={{ gap: theme.spacing[2] }}>
            <Text style={[theme.typography.label, { color: theme.colors.textSecondary }]}>
              {t('tripEditor.place')}
            </Text>
            {place ? (
              <View style={styles.row}>
                <View style={styles.fill}>
                  <PlaceRow
                    place={place}
                    onOpen={() => setPicking(true)}
                    action="swap-horizontal"
                    testID="item-place"
                  />
                </View>
                <Pressable
                  onPress={() => setPlace(null)}
                  accessibilityRole="button"
                  accessibilityLabel={t('tripEditor.removePlace', { place: place.name })}
                  hitSlop={8}
                  style={styles.remove}
                  testID="item-place-remove"
                >
                  <Ionicons name="close-circle" size={22} color={theme.colors.textSecondary} />
                </Pressable>
              </View>
            ) : (
              <Button
                label={t('tripEditor.addPlace')}
                variant="secondary"
                icon="location-outline"
                onPress={() => setPicking(true)}
                testID="item-place-add"
              />
            )}
          </View>
          <TextField
            label={t('tripEditor.time')}
            value={time}
            onChangeText={setTime}
            placeholder="09:30"
            keyboardType="numbers-and-punctuation"
            maxLength={5}
            testID="item-time"
          />
          <TextField
            label={t('tripEditor.notes')}
            value={notes}
            onChangeText={setNotes}
            multiline
            maxLength={2000}
            testID="item-notes"
          />
          {!timeValid ? (
            <Notice tone="error" testID="item-time-error">
              {t('tripEditor.timeInvalid')}
            </Notice>
          ) : null}
          <Button
            label={t('tripEditor.save')}
            onPress={save}
            disabled={!canSave}
            testID="item-save"
          />
          {item && onMove ? (
            <View style={styles.row}>
              <View style={styles.fill}>
                <Button
                  label={t('tripEditor.moveUp')}
                  variant="secondary"
                  onPress={() => {
                    onMove('up');
                    onClose();
                  }}
                  disabled={!canMoveUp}
                  testID="item-move-up"
                />
              </View>
              <View style={styles.fill}>
                <Button
                  label={t('tripEditor.moveDown')}
                  variant="secondary"
                  onPress={() => {
                    onMove('down');
                    onClose();
                  }}
                  disabled={!canMoveDown}
                  testID="item-move-down"
                />
              </View>
            </View>
          ) : null}
          {item && onDelete ? (
            <Button
              label={t('tripEditor.delete')}
              variant="secondary"
              onPress={() => {
                onDelete();
                onClose();
              }}
              testID="item-delete"
            />
          ) : null}
          <Button
            label={t('common.cancel')}
            variant="secondary"
            onPress={onClose}
            testID="item-cancel"
          />
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

/** Pick a place for an item: one saved earlier, or one found in the trip's destinations. */
function PlacePicker({
  destinations,
  onPick,
  onCancel,
}: {
  destinations: { id: string; name: string }[];
  onPick: (place: PlaceSummary) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const [q, setQ] = useState('');
  const term = q.trim();
  const saved = useQuery({
    queryKey: exploreKeys.saved,
    queryFn: () => listSavedPlaces(getApiClient()),
  });
  const ids = destinations.map((destination) => destination.id);
  const found = useQuery({
    queryKey: ['places', 'search', ids.join(','), term] as const,
    queryFn: async () => {
      const pages = await Promise.all(ids.map((id) => searchPlaces(getApiClient(), id, term)));
      const seen = new Set<string>();
      return pages.flat().filter((place) => !seen.has(place.id) && seen.add(place.id));
    },
    enabled: term.length >= 2 && ids.length > 0,
  });
  const inTrip = new Set(ids);
  // A place saved in several collections is listed once.
  const savedHere = [
    ...new Map((saved.data ?? []).map((entry) => [entry.place.id, entry.place])).values(),
  ].filter((place) => inTrip.size === 0 || inTrip.has(place.destination_id));
  const searching = term.length >= 2;
  const list = searching ? (found.data ?? []) : savedHere;
  const loading = searching ? found.isLoading : saved.isLoading;
  return (
    <ScrollView
      contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}
      keyboardShouldPersistTaps="handled"
      testID="place-picker"
    >
      <Text
        accessibilityRole="header"
        style={[theme.typography.title2, { color: theme.colors.textPrimary }]}
      >
        {t('tripEditor.pickPlace')}
      </Text>
      {ids.length ? (
        <TextField
          label={t('explore.searchPlaces', {
            place: destinations.map((destination) => destination.name).join(', '),
          })}
          value={q}
          onChangeText={setQ}
          placeholder={t('explore.searchPlacesPlaceholder')}
          autoCorrect={false}
          autoFocus
          testID="place-picker-search"
        />
      ) : null}
      {!searching ? (
        <Text style={[theme.typography.label, { color: theme.colors.textSecondary }]}>
          {t('tripEditor.savedPlaces')}
        </Text>
      ) : null}
      {loading ? <ActivityIndicator color={theme.colors.primary} /> : null}
      <View>
        {list.map((place) => (
          <PlaceRow
            key={place.id}
            place={place}
            onOpen={() => onPick(place)}
            action="add-circle-outline"
            testID={`place-pick-${place.id}`}
          />
        ))}
      </View>
      {!loading && list.length === 0 ? (
        <Text
          style={[theme.typography.body, { color: theme.colors.textSecondary }]}
          testID="place-picker-empty"
        >
          {t(searching ? 'tripEditor.noPlacesFound' : 'tripEditor.noSavedPlaces')}
        </Text>
      ) : null}
      <Button
        label={t('common.cancel')}
        variant="secondary"
        onPress={onCancel}
        testID="place-picker-cancel"
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  remove: { justifyContent: 'center', paddingLeft: 4 },
  row: { flexDirection: 'row', gap: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6 },
});
