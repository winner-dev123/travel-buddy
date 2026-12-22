import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { getApiClient } from '@/api';
import { useServerFlags } from '@/features/flags/serverFlags';
import { useAppTheme } from '@/theme/useAppTheme';

import { groupDay, groupKeys, listDestinationGroups, type GroupCard } from './api';

/** GRP-004: public groups travelling to a destination, on its page. Hidden while the
 * `group_public_visibility` flag is off, when the server refuses, and when there are none. */
export function DestinationGroups({ destinationId }: { destinationId: string }) {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const isOn = useServerFlags();
  const enabled = isOn('travel_groups') && isOn('group_public_visibility');
  const groups = useQuery({
    queryKey: groupKeys.destination(destinationId),
    queryFn: () => listDestinationGroups(getApiClient(), destinationId),
    enabled,
  });
  const list = groups.data?.data ?? [];
  if (!enabled || list.length === 0) return null;

  const dates = (group: GroupCard) =>
    group.start_date && group.end_date
      ? t('groups.dates', {
          start: groupDay(group.start_date, i18n.language),
          end: groupDay(group.end_date, i18n.language),
        })
      : group.start_date
        ? t('groups.from', { date: groupDay(group.start_date, i18n.language) })
        : group.end_date
          ? t('groups.until', { date: groupDay(group.end_date, i18n.language) })
          : null;

  return (
    <View style={{ gap: theme.spacing[2] }} testID="destination-groups">
      <Text
        accessibilityRole="header"
        style={[theme.typography.title2, { color: theme.colors.textPrimary }]}
      >
        {t('groups.destination_.title')}
      </Text>
      <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
        {t('groups.destination_.intro')}
      </Text>
      {list.map((group) => {
        const when = dates(group);
        return (
          <Pressable
            key={group.id}
            onPress={() => router.push({ pathname: '/groups/[id]', params: { id: group.id } })}
            accessibilityRole="button"
            accessibilityLabel={[
              group.name,
              t('groups.summary', {
                place: group.primary_destination.name,
                count: group.member_count,
              }),
              when,
            ]
              .filter(Boolean)
              .join('. ')}
            style={({ pressed }) => [
              styles.row,
              {
                borderColor: theme.colors.divider,
                borderRadius: theme.radii.md,
                opacity: pressed ? 0.85 : 1,
              },
            ]}
            testID={`destination-group-${group.id}`}
          >
            {group.cover?.status === 'ready' && group.cover.url ? (
              <Image
                source={{ uri: group.cover.url }}
                style={[styles.thumb, { borderRadius: theme.radii.sm }]}
                accessibilityIgnoresInvertColors
              />
            ) : null}
            <View style={styles.fill}>
              <Text
                style={[theme.typography.bodyStrong, { color: theme.colors.textPrimary }]}
                numberOfLines={1}
              >
                {group.name}
              </Text>
              <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                {t('groups.destination_.members', {
                  count: group.member_count,
                  capacity: group.member_capacity,
                })}
              </Text>
              {when ? (
                <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                  {when}
                </Text>
              ) : null}
              {group.join_policy === 'request_to_join' ? (
                <Text style={[theme.typography.caption, { color: theme.colors.primary }]}>
                  {t('groups.destination_.askToJoin')}
                </Text>
              ) : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, gap: 2 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  thumb: { width: 56, height: 56 },
});
