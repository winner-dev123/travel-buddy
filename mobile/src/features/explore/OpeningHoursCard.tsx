import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, StyleSheet, Text, View } from 'react-native';

import { getApiClient } from '@/api';
import { Button } from '@/components/Form';
import { useAppTheme } from '@/theme/useAppTheme';

import { exploreKeys, getPlaceOpeningHours, type OpeningDay } from './api';
import { formatTime, hoursStatus, placeClock, weekdayName } from './openingHours';

/** The place's clock, read again every minute so "open now" stays right on an open screen. */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/**
 * DEST-003: a place's opening hours as published on OpenStreetMap, with "open now" in the place's
 * local time, the source and when it was read. Nothing is shown when OSM has none.
 */
export function OpeningHoursCard({ placeId, active }: { placeId: string; active: boolean }) {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const now = useNow();
  const hours = useQuery({
    queryKey: exploreKeys.placeHours(placeId),
    queryFn: () => getPlaceOpeningHours(getApiClient(), placeId),
    staleTime: 60 * 60 * 1000,
  });
  const data = hours.data;
  if (!data || (!data.opening_hours && !data.website && !data.phone)) return null;

  const locale = i18n.language;
  const clock = data.week ? placeClock(data.time_zone, now) : null;
  const status = active && data.week && clock ? hoursStatus(data.week, clock) : null;
  const time = (value: string) => formatTime(value, locale);
  const statusText = !status
    ? null
    : status.kind === 'open'
      ? status.closes === null
        ? t('explore.hours.open24')
        : t('explore.hours.openNow', { time: time(status.closes) })
      : !status.next
        ? t('explore.hours.closedNow')
        : status.next.inDays === 0
          ? t('explore.hours.opensToday', { time: time(status.next.opens) })
          : status.next.inDays === 1
            ? t('explore.hours.opensTomorrow', { time: time(status.next.opens) })
            : t('explore.hours.opensOn', {
                day: weekdayName(status.next.day, locale),
                time: time(status.next.opens),
              });
  const dayHours = (day: OpeningDay) =>
    day.intervals.length === 0
      ? t('explore.hours.closed')
      : day.intervals.length === 1 &&
          day.intervals[0]?.opens === '00:00' &&
          day.intervals[0]?.closes === '24:00'
        ? t('explore.hours.allDay')
        : day.intervals.map((span) => `${time(span.opens)}–${time(span.closes)}`).join(', ');
  const checked = data.checked_at ? new Date(data.checked_at).toLocaleDateString(locale) : null;
  const open = status?.kind === 'open';

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.borderAccent,
          borderRadius: theme.radii.md,
          padding: theme.spacing[3],
          gap: theme.spacing[2],
        },
      ]}
      testID="place-hours"
    >
      {data.opening_hours ? (
        <>
          <View style={styles.row}>
            <Ionicons name="time-outline" size={20} color={theme.colors.primary} />
            <Text
              accessibilityRole="header"
              style={[theme.typography.bodyStrong, { color: theme.colors.textPrimary }]}
            >
              {t('explore.hours.title')}
            </Text>
          </View>
          {statusText ? (
            <View style={styles.row} testID="place-hours-status">
              <View
                style={[
                  styles.dot,
                  { backgroundColor: open ? theme.colors.onSuccessSurface : theme.colors.danger },
                ]}
              />
              <Text
                style={[
                  theme.typography.label,
                  styles.shrink,
                  { color: open ? theme.colors.onSuccessSurface : theme.colors.danger },
                ]}
              >
                {statusText}
              </Text>
            </View>
          ) : null}
          {data.week ? (
            <View style={{ gap: 2 }} testID="place-hours-week">
              {data.week.map((day, index) => {
                const today = clock?.day === index;
                const name = weekdayName(index, locale);
                const value = dayHours(day);
                const style = today ? theme.typography.bodyStrong : theme.typography.body;
                return (
                  <View
                    key={day.day}
                    accessible
                    accessibilityLabel={t('explore.hours.dayA11y', {
                      day: today ? `${t('explore.hours.today')}, ${name}` : name,
                      hours: value,
                    })}
                    style={styles.dayRow}
                    testID={`place-hours-${day.day}`}
                  >
                    <Text style={[style, styles.dayName, { color: theme.colors.textPrimary }]}>
                      {name}
                    </Text>
                    <Text style={[style, styles.shrink, { color: theme.colors.textPrimary }]}>
                      {value}
                    </Text>
                  </View>
                );
              })}
            </View>
          ) : (
            <Text
              style={[theme.typography.body, { color: theme.colors.textPrimary }]}
              testID="place-hours-text"
            >
              {data.opening_hours}
            </Text>
          )}
          {data.holidays_vary ? (
            <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
              {t('explore.hours.holidays')}
            </Text>
          ) : null}
          <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
            {t('explore.hours.checkFirst')}
          </Text>
        </>
      ) : null}
      {data.attribution && checked ? (
        <Text
          style={[theme.typography.caption, { color: theme.colors.textSecondary }]}
          testID="place-hours-source"
        >
          {t('explore.hours.source', { source: data.attribution.text, date: checked })}
        </Text>
      ) : null}
      {data.website || data.phone ? (
        <View style={[styles.actions, { gap: theme.spacing[2] }]}>
          {data.website ? (
            <View style={styles.action}>
              <Button
                label={t('explore.hours.website')}
                variant="secondary"
                icon="globe-outline"
                onPress={() => void Linking.openURL(data.website as string)}
                testID="place-website"
              />
            </View>
          ) : null}
          {data.phone ? (
            <View style={styles.action}>
              <Button
                label={t('explore.hours.call')}
                variant="secondary"
                icon="call-outline"
                onPress={() =>
                  void Linking.openURL(`tel:${(data.phone as string).replace(/[^\d+]/g, '')}`)
                }
                testID="place-call"
              />
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  shrink: { flexShrink: 1 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  dayRow: { flexDirection: 'row', gap: 12 },
  dayName: { width: 120 },
  actions: { flexDirection: 'row', flexWrap: 'wrap' },
  action: { flexGrow: 1, flexBasis: 140 },
});
