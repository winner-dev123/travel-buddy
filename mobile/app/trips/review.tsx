import Ionicons from '@expo/vector-icons/Ionicons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getApiClient } from '@/api';
import { Button, Notice } from '@/components/Form';
import {
  applyProposalToTrip,
  exploreKeys,
  getGeneration,
  saveProposalAsTrip,
  type ProposedActivity,
} from '@/features/explore/api';
import { dayCount, formatDay, formatDuration } from '@/features/trips/format';
import { TripMap } from '@/features/trips/TripMap';
import { useAppTheme } from '@/theme/useAppTheme';

const POLL_MS = 2500;

/** SCR-043 AI itinerary review: wait for the plan, read it, save it as a trip (AI-002, AI-003). */
export default function ReviewItineraryScreen() {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [folded, setFolded] = useState<ReadonlySet<number>>(new Set());
  const key = useRef(getApiClient().newIdempotencyKey());
  // `trip` is set when reviewing a replan of an existing trip (AI-005).
  const { generation: id, trip: tripId } = useLocalSearchParams<{
    generation: string;
    trip?: string;
  }>();

  const generation = useQuery({
    queryKey: exploreKeys.generation(id),
    queryFn: () => getGeneration(getApiClient(), id),
    refetchInterval: (query) => (query.state.data?.status === 'pending' ? POLL_MS : false),
  });
  const save = useMutation({
    mutationFn: () =>
      tripId
        ? applyProposalToTrip(getApiClient(), tripId, generation.data!)
        : saveProposalAsTrip(
            getApiClient(),
            key.current,
            generation.data!,
            t('planner.tripTitle', {
              place: generation.data!.result!.itinerary.destination.name,
            }),
          ),
    onSuccess: (trip) => {
      void queryClient.invalidateQueries({ queryKey: exploreKeys.trips });
      void queryClient.invalidateQueries({ queryKey: exploreKeys.trip(trip.id) });
      router.replace({ pathname: '/trips/[id]', params: { id: trip.id } });
    },
  });

  const data = generation.data;
  const proposal = data?.status === 'succeeded' ? data.result : null;

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: t('planner.review') }} />
      <ScrollView contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}>
        {generation.isError ? <Notice tone="error">{t('planner.failed')}</Notice> : null}
        {data?.status === 'pending' || generation.isLoading ? (
          <View style={styles.center} testID="review-pending">
            <ActivityIndicator color={theme.colors.primary} />
            <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
              {t('planner.planning')}
            </Text>
          </View>
        ) : null}
        {data?.status === 'failed' ? (
          <>
            <Notice tone="error">
              {data.error?.code === 'ai_unavailable'
                ? t('planner.unavailable')
                : t('planner.failed')}
            </Notice>
            <Button label={t('planner.again')} onPress={() => router.replace('/trips/plan')} />
          </>
        ) : null}
        {proposal ? (
          <>
            <View style={{ gap: theme.spacing[1] }}>
              <Text style={[theme.typography.overline, { color: theme.colors.primary }]}>
                {t('planner.eyebrow').toUpperCase()}
              </Text>
              <Text
                accessibilityRole="header"
                style={[theme.typography.title1, { color: theme.colors.primary }]}
              >
                {proposal.itinerary.destination.name}
              </Text>
              <View style={styles.line}>
                <Ionicons name="location-outline" size={16} color={theme.colors.textSecondary} />
                <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
                  {t('planner.summary', {
                    days: t('trips.days', {
                      count: dayCount(proposal.itinerary.start_date, proposal.itinerary.end_date),
                    }),
                  })}
                </Text>
              </View>
            </View>
            <Notice tone="info" testID="review-disclaimer">
              {proposal.disclaimer}
            </Notice>
            {proposal.warnings.map((warning) => (
              <Text
                key={warning}
                style={[theme.typography.caption, { color: theme.colors.textSecondary }]}
              >
                {warning}
              </Text>
            ))}
            <TripMap
              days={proposal.itinerary.days.map((day) => ({
                id: `day-${day.day_index}`,
                day_index: day.day_index,
                items: day.items.map((item, index) => ({
                  id: `${day.day_index}-${index}`,
                  title: item.title,
                  start_time: item.suggested_start_time,
                  place: item.place,
                })),
              }))}
              testID="review-map"
            />
            <View
              style={[
                styles.days,
                {
                  borderColor: theme.colors.borderAccent,
                  borderRadius: theme.radii.lg,
                  backgroundColor: theme.colors.surface,
                },
              ]}
            >
              {proposal.itinerary.days.map((day, position) => {
                const open = !folded.has(day.day_index);
                return (
                  <View
                    key={day.day_index}
                    style={
                      position > 0
                        ? {
                            borderTopWidth: StyleSheet.hairlineWidth,
                            borderColor: theme.colors.divider,
                          }
                        : null
                    }
                  >
                    <Pressable
                      onPress={() =>
                        setFolded((current) => {
                          const next = new Set(current);
                          if (open) next.add(day.day_index);
                          else next.delete(day.day_index);
                          return next;
                        })
                      }
                      accessibilityRole="button"
                      accessibilityState={{ expanded: open }}
                      style={[styles.dayHead, { padding: theme.spacing[3] }]}
                      testID={`review-day-${day.day_index}`}
                    >
                      <Text
                        accessibilityRole="header"
                        style={[
                          theme.typography.label,
                          styles.dayNumber,
                          { color: theme.colors.primary },
                        ]}
                      >
                        {t('trips.dayShort', { number: day.day_index + 1 }).toUpperCase()}
                      </Text>
                      <View style={styles.fill}>
                        {day.theme ? (
                          <Text
                            style={[
                              theme.typography.bodyStrong,
                              { color: theme.colors.textPrimary },
                            ]}
                          >
                            {day.theme}
                          </Text>
                        ) : null}
                        <View style={styles.line}>
                          <Ionicons
                            name="calendar-outline"
                            size={14}
                            color={theme.colors.primary}
                          />
                          <Text
                            style={[
                              theme.typography.caption,
                              { color: theme.colors.textSecondary },
                            ]}
                          >
                            {formatDay(day.date, i18n.language, true)}
                          </Text>
                        </View>
                      </View>
                      <Ionicons
                        name={open ? 'chevron-up' : 'chevron-down'}
                        size={18}
                        color={theme.colors.primary}
                      />
                    </Pressable>
                    {open ? (
                      <View
                        style={{
                          gap: theme.spacing[2],
                          paddingHorizontal: theme.spacing[2],
                          paddingBottom: theme.spacing[3],
                        }}
                      >
                        {day.items.map((item, index) => (
                          <ActivityRow key={`${day.day_index}-${index}`} item={item} />
                        ))}
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </View>
            {save.isError ? <Notice tone="error">{t('user.actionFailed')}</Notice> : null}
            <Button
              label={tripId ? t('planner.apply') : t('planner.save')}
              icon="bookmark"
              onPress={() => save.mutate()}
              busy={save.isPending}
              testID="review-save"
            />
            <Button
              label={t('planner.again')}
              variant="secondary"
              icon="refresh"
              onPress={() => router.replace('/trips/plan')}
            />
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function ActivityRow({ item }: { item: ProposedActivity }) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  return (
    <View
      style={[
        styles.item,
        {
          backgroundColor: theme.colors.surfaceRaised,
          borderColor: theme.colors.borderAccent,
          borderRadius: theme.radii.md,
          padding: theme.spacing[3],
        },
      ]}
    >
      <View style={styles.fill}>
        {item.suggested_start_time ? (
          <View style={styles.line}>
            <Ionicons name="time-outline" size={14} color={theme.colors.primary} />
            <Text style={[theme.typography.label, { color: theme.colors.primary }]}>
              {item.suggested_start_time}
            </Text>
          </View>
        ) : null}
        <Text style={[theme.typography.bodyStrong, { color: theme.colors.textPrimary }]}>
          {item.title}
        </Text>
        {item.description ? (
          <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
            {item.description}
          </Text>
        ) : null}
        <View style={styles.line}>
          <Ionicons
            name={item.place ? 'location-outline' : 'help-circle-outline'}
            size={14}
            color={theme.colors.textSecondary}
          />
          <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
            {item.place ? item.place.name : t('planner.unverified')}
          </Text>
        </View>
      </View>
      {item.estimated_duration_minutes ? (
        <Text style={[theme.typography.caption, { color: theme.colors.onPrimaryMuted }]}>
          {formatDuration(item.estimated_duration_minutes, t)}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, gap: 2 },
  center: { alignItems: 'center', gap: 8, paddingVertical: 24 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  days: { borderWidth: 1, overflow: 'hidden' },
  dayHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  dayNumber: { width: 64 },
  item: { flexDirection: 'row', alignItems: 'flex-start', borderWidth: 1, gap: 8 },
});
