import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Chip } from '@/components/Chip';
import { Button, Notice, TextField } from '@/components/Form';
import { getCoarsePosition } from '@/features/feed/location';
import { PlacesMap } from '@/features/map/PlacesMap';
import { PlaceSearchSheet } from '@/features/search/PlaceSearchSheet';
import type { Suggestion } from '@/features/search/api';
import { useAppTheme } from '@/theme/useAppTheme';
import { useReduceMotion } from '@/theme/useReduceMotion';

import {
  pointFromNear,
  roundedPoint,
  VISIT_LABEL_MAX,
  type VisitPoint,
  type VisitWhere,
} from './api';

export interface PickedWhere {
  where: VisitWhere;
  /** A name for a dropped pin, when the traveller gave one. */
  label?: string;
}

/** A search result as where a visit was: the place (and its town), or the town. */
export function whereFromSuggestion(suggestion: Suggestion): VisitWhere {
  return suggestion.type === 'place'
    ? { place_id: suggestion.place.id, destination_id: suggestion.destination.id }
    : { destination_id: suggestion.destination.id };
}

type HereState = 'idle' | 'locating' | 'denied' | 'unavailable';

/**
 * The three ways to say where a visit was (ITIN-003): search the towns and places to visit, drop a
 * pin on a map, or "I'm here now" (the device position, rounded to about 110 m before it leaves
 * the device).
 */
export function WhereChoices({
  onPicked,
  busy = false,
  testID,
}: {
  onPicked: (picked: PickedWhere) => void;
  busy?: boolean;
  testID: string;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const [searching, setSearching] = useState(false);
  const [pinning, setPinning] = useState(false);
  const [here, setHere] = useState<HereState>('idle');

  const locate = async () => {
    setHere('locating');
    const position = await getCoarsePosition();
    if (position.status !== 'granted') {
      setHere(position.status);
      return;
    }
    const point = pointFromNear(position.near);
    if (!point) {
      setHere('unavailable');
      return;
    }
    setHere('idle');
    onPicked({ where: { location: point } });
  };

  return (
    <View style={{ gap: theme.spacing[2] }} testID={testID}>
      <View style={styles.row}>
        <Chip
          label={t('itinerary.where.search')}
          icon="search-outline"
          onPress={() => setSearching(true)}
          testID={`${testID}-search`}
        />
        <Chip
          label={t('itinerary.where.pin')}
          icon="pin-outline"
          onPress={() => setPinning(true)}
          testID={`${testID}-pin`}
        />
        <Chip
          label={here === 'locating' ? t('itinerary.where.locating') : t('itinerary.where.here')}
          icon="navigate-outline"
          onPress={() => {
            if (here !== 'locating' && !busy) void locate();
          }}
          testID={`${testID}-here`}
        />
      </View>
      {here === 'denied' || here === 'unavailable' ? (
        <Notice tone="info" testID={`${testID}-here-${here}`}>
          {t(here === 'denied' ? 'itinerary.where.denied' : 'itinerary.where.unavailable')}
        </Notice>
      ) : null}
      <PlaceSearchSheet
        visible={searching}
        onClose={() => setSearching(false)}
        onSelect={(suggestion) => {
          setSearching(false);
          onPicked({ where: whereFromSuggestion(suggestion) });
        }}
        title={t('itinerary.where.searchTitle')}
        testID={`${testID}-search-sheet`}
      />
      {pinning ? (
        <PinPickerSheet
          onClose={() => setPinning(false)}
          onPicked={(point, label) => {
            setPinning(false);
            onPicked({ where: { location: point }, ...(label ? { label } : {}) });
          }}
          testID={`${testID}-pin-sheet`}
        />
      ) : null}
    </View>
  );
}

/** SCR-177 Drop a pin: tap the map where you were, and give the spot a name if you like. */
export function PinPickerSheet({
  initial = null,
  onPicked,
  onClose,
  testID,
}: {
  initial?: VisitPoint | null;
  onPicked: (point: VisitPoint, label: string | null) => void;
  onClose: () => void;
  testID: string;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const reduceMotion = useReduceMotion();
  const [point, setPoint] = useState<VisitPoint | null>(initial);
  const [label, setLabel] = useState('');
  return (
    <Modal
      visible
      animationType={reduceMotion ? 'fade' : 'slide'}
      onRequestClose={onClose}
      testID={testID}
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
            {t('itinerary.where.pinTitle')}
          </Text>
          <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
            {t('itinerary.where.pinBody')}
          </Text>
          <PlacesMap
            pins={[]}
            pick={{ initial, onPick: (picked) => setPoint(roundedPoint(picked)) }}
            height={360}
            accessibilityLabel={t('itinerary.where.pinMapA11y')}
            testID={`${testID}-map`}
          />
          {point ? (
            <Text
              style={[theme.typography.caption, { color: theme.colors.textSecondary }]}
              testID={`${testID}-point`}
            >
              {t('itinerary.where.pinned', { latitude: point.lat, longitude: point.lng })}
            </Text>
          ) : null}
          <TextField
            label={t('itinerary.where.pinLabel')}
            value={label}
            onChangeText={setLabel}
            maxLength={VISIT_LABEL_MAX}
            testID={`${testID}-label`}
          />
          <Button
            label={t('itinerary.where.usePin')}
            onPress={() => point && onPicked(point, label.trim() || null)}
            disabled={point === null}
            testID={`${testID}-use`}
          />
          <Button
            label={t('common.cancel')}
            variant="secondary"
            onPress={onClose}
            testID={`${testID}-cancel`}
          />
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
