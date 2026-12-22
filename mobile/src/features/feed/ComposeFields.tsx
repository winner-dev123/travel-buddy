import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { getApiClient } from '@/api';
import { Chip } from '@/components/Chip';
import { Notice, TextField } from '@/components/Form';
import { exploreKeys, getTrip } from '@/features/explore/api';
import { dayCount, formatDay } from '@/features/trips/format';
import { SUPPORTED_LOCALES } from '@/i18n';
import { useAppTheme } from '@/theme/useAppTheme';

import { normalizeTag, TAG_MAX_LENGTH } from './filters';
import { languageName } from './TranslatableBody';

/** The API keeps at most ten tags per story (POST-009). */
export const TAGS_MAX = 10;
const STARS = [1, 2, 3, 4, 5] as const;

/** A review's 1 to 5 stars (POST-001), one radio per star. */
export function StarRating({
  value,
  onChange,
  testID,
}: {
  value: number | null;
  onChange: (stars: number) => void;
  testID: string;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  return (
    <View style={styles.row} accessibilityRole="radiogroup" testID={testID}>
      {STARS.map((stars) => {
        const on = value !== null && stars <= value;
        return (
          <Pressable
            key={stars}
            onPress={() => onChange(stars)}
            accessibilityRole="radio"
            accessibilityState={{ selected: value === stars }}
            accessibilityLabel={t('compose.stars', { count: stars })}
            hitSlop={4}
            style={styles.star}
            testID={`${testID}-${stars}`}
          >
            <Ionicons
              name={on ? 'star' : 'star-outline'}
              size={32}
              color={on ? theme.colors.primary : theme.colors.textSecondary}
            />
          </Pressable>
        );
      })}
    </View>
  );
}

/** Tags typed one at a time (or separated by commas), shown as chips that remove on tap. */
export function TagInput({
  tags,
  onChange,
  testID,
}: {
  tags: string[];
  onChange: (tags: string[]) => void;
  testID: string;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const [draft, setDraft] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const full = tags.length >= TAGS_MAX;

  const add = (text: string) => {
    const typed = text
      .split(',')
      .map(normalizeTag)
      .filter((tag) => tag.length > 0);
    if (typed.some((tag) => tag.length > TAG_MAX_LENGTH)) {
      setProblem(t('compose.tagTooLong', { count: TAG_MAX_LENGTH }));
      return;
    }
    const next = [...tags];
    for (const tag of typed) {
      if (!next.includes(tag) && next.length < TAGS_MAX) next.push(tag);
    }
    setProblem(null);
    setDraft('');
    if (next.length !== tags.length) onChange(next);
  };
  const type = (text: string) => {
    // A comma finishes a tag, as on most keyboards' tag fields.
    if (text.includes(',')) add(text);
    else setDraft(text);
  };

  return (
    <View style={{ gap: theme.spacing[2] }}>
      <View style={styles.inputRow}>
        <View style={styles.fill}>
          <TextField
            label={t('compose.tags')}
            value={draft}
            onChangeText={type}
            onSubmitEditing={() => add(draft)}
            submitBehavior="submit"
            returnKeyType="done"
            autoCapitalize="none"
            autoCorrect={false}
            editable={!full}
            placeholder={t('compose.tagsPlaceholder')}
            hint={
              full
                ? t('compose.tagsFull')
                : t('compose.tagsHint', { count: TAGS_MAX - tags.length })
            }
            testID={testID}
          />
        </View>
        <Pressable
          onPress={() => add(draft)}
          disabled={full || draft.trim().length === 0}
          accessibilityRole="button"
          accessibilityLabel={t('compose.addTag')}
          accessibilityState={{ disabled: full || draft.trim().length === 0 }}
          hitSlop={8}
          style={[styles.add, { opacity: full || draft.trim().length === 0 ? 0.4 : 1 }]}
          testID={`${testID}-add`}
        >
          <Ionicons name="add-circle-outline" size={30} color={theme.colors.primary} />
        </Pressable>
      </View>
      {problem ? (
        <Notice tone="info" testID={`${testID}-problem`}>
          {problem}
        </Notice>
      ) : null}
      {tags.length > 0 ? (
        <View style={styles.wrap}>
          {tags.map((tag) => (
            <Chip
              key={tag}
              label={`#${tag}`}
              icon="close"
              tone="quiet"
              selected
              onPress={() => onChange(tags.filter((other) => other !== tag))}
              accessibilityRole="button"
              testID={`${testID}-chip-${tag}`}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** The language a story is written in (POST-011); the app's language until changed. */
export function LanguageChoice({
  value,
  onChange,
  testID,
}: {
  value: string;
  onChange: (language: string) => void;
  testID: string;
}) {
  const { i18n } = useTranslation();
  const theme = useAppTheme();
  return (
    <View style={[styles.wrap, { gap: theme.spacing[2] }]} accessibilityRole="radiogroup">
      {SUPPORTED_LOCALES.map((locale) => (
        <Chip
          key={locale}
          label={languageName(locale, i18n.language)}
          selected={value === locale}
          onPress={() => onChange(locale)}
          accessibilityRole="radio"
          testID={`${testID}-${locale}`}
        />
      ))}
    </View>
  );
}

/** The app's language as a story language: the default in the composer. */
export function defaultPostLanguage(current: string): string {
  return (SUPPORTED_LOCALES as readonly string[]).includes(current) ? current : 'en';
}

/** The trip an itinerary summary shares: its name, dates, places and length. */
export function TripPreview({ tripId, testID }: { tripId: string; testID: string }) {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const trip = useQuery({
    queryKey: exploreKeys.trip(tripId),
    queryFn: () => getTrip(getApiClient(), tripId),
  });
  if (trip.isPending) {
    return <ActivityIndicator color={theme.colors.primary} testID={`${testID}-loading`} />;
  }
  if (!trip.data) {
    return (
      <Notice tone="error" testID={`${testID}-error`}>
        {t('compose.tripFailed')}
      </Notice>
    );
  }
  const places = trip.data.destinations.map((item) => item.destination.name).join(', ');
  const items = trip.data.days.reduce((sum, day) => sum + day.items.length, 0);
  return (
    <View
      style={[
        styles.trip,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.borderAccent,
          borderRadius: theme.radii.md,
          gap: theme.spacing[1],
        },
      ]}
      testID={testID}
    >
      <View style={styles.row}>
        <Ionicons name="map-outline" size={20} color={theme.colors.primary} />
        <Text
          style={[theme.typography.title3, styles.fill, { color: theme.colors.textPrimary }]}
          numberOfLines={2}
        >
          {trip.data.title}
        </Text>
      </View>
      <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
        {[
          t('trips.dates', {
            start: formatDay(trip.data.start_date, i18n.language, false),
            end: formatDay(trip.data.end_date, i18n.language, false),
          }),
          t('trips.days', { count: dayCount(trip.data.start_date, trip.data.end_date) }),
        ].join(' · ')}
      </Text>
      {places ? (
        <Text style={[theme.typography.body, { color: theme.colors.textPrimary }]}>{places}</Text>
      ) : null}
      <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
        {t('compose.tripItems', { count: items })}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  star: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  add: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  trip: { borderWidth: 1, padding: 14 },
});
