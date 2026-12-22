import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ApiProblem, getApiClient } from '@/api';
import { Button, Notice } from '@/components/Form';
import { Avatar } from '@/features/feed/PostCard';
import { FeatureUnavailable, isFeatureDisabled } from '@/features/flags/serverFlags';
import { groupKeys, listJoinRequests, reviewJoinRequest } from '@/features/groups/api';
import { useAppTheme } from '@/theme/useAppTheme';

/** SCR-071 Join requests (GRP-006): admins with `members.approve` let people in or decline
 * them, oldest first, with each person's note. Approving needs the group's premium and room in
 * the group; declining always works. Behind the `group_join_requests` flag: while it is off the
 * screen says so. */
export default function JoinRequestsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const requests = useQuery({
    queryKey: groupKeys.joinRequests(id),
    queryFn: () => listJoinRequests(getApiClient(), id),
  });
  const review = useMutation({
    mutationFn: ({ requestId, approve }: { requestId: string; approve: boolean }) =>
      reviewJoinRequest(getApiClient(), id, requestId, approve),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: groupKeys.joinRequests(id) });
      void queryClient.invalidateQueries({ queryKey: groupKeys.members(id) });
      void queryClient.invalidateQueries({ queryKey: groupKeys.detail(id) });
    },
  });
  const pending = (requests.data?.data ?? []).filter((request) => request.status === 'pending');
  const reviewError =
    review.error instanceof ApiProblem && review.error.code === 'entitlement_required'
      ? t('groups.requests.lapsed')
      : review.error instanceof ApiProblem &&
          (review.error.code === 'not_found' || review.error.code === 'conflict')
        ? t('groups.requests.gone')
        : review.error instanceof ApiProblem && review.error.code === 'group_capacity_reached'
          ? t('groups.requests.full')
          : review.isError
            ? t('user.actionFailed')
            : null;

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: t('groups.requests.title') }} />
      <ScrollView contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}>
        {requests.isPending ? <ActivityIndicator color={theme.colors.primary} /> : null}
        {isFeatureDisabled(requests.error) ? (
          <FeatureUnavailable testID="group-requests-unavailable" />
        ) : requests.isError ? (
          <Notice tone="error">{t('groups.requests.loadFailed')}</Notice>
        ) : null}
        {requests.isSuccess && pending.length === 0 ? (
          <Text
            style={[theme.typography.body, { color: theme.colors.textSecondary }]}
            testID="group-requests-empty"
          >
            {t('groups.requests.empty')}
          </Text>
        ) : null}
        {reviewError ? (
          <Notice tone="error" testID="group-requests-error">
            {reviewError}
          </Notice>
        ) : null}
        {pending.map((request) => (
          <View
            key={request.id}
            style={[styles.card, { borderColor: theme.colors.divider, gap: theme.spacing[2] }]}
            testID={`join-request-${request.id}`}
          >
            <Pressable
              style={styles.row}
              onPress={() =>
                router.push({ pathname: '/user/[id]', params: { id: request.user.id } })
              }
              accessibilityRole="link"
              accessibilityLabel={t('groups.requests.profile', { name: request.user.display_name })}
              testID={`join-request-profile-${request.id}`}
            >
              <Avatar user={request.user} size={36} />
              <View style={styles.fill}>
                <Text style={[theme.typography.bodyStrong, { color: theme.colors.textPrimary }]}>
                  {request.user.display_name}
                </Text>
                <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                  {t('groups.requests.asked', {
                    date: new Date(request.created_at).toLocaleDateString(i18n.language, {
                      dateStyle: 'medium',
                    }),
                  })}
                </Text>
              </View>
            </Pressable>
            {request.message ? (
              <Text style={[theme.typography.body, { color: theme.colors.textPrimary }]}>
                {request.message}
              </Text>
            ) : null}
            <View style={styles.row}>
              <View style={styles.fill}>
                <Button
                  label={t('groups.requests.approve')}
                  onPress={() => review.mutate({ requestId: request.id, approve: true })}
                  busy={
                    review.isPending &&
                    review.variables?.requestId === request.id &&
                    review.variables.approve
                  }
                  testID={`join-request-approve-${request.id}`}
                />
              </View>
              <View style={styles.fill}>
                <Button
                  label={t('groups.requests.decline')}
                  variant="secondary"
                  onPress={() => review.mutate({ requestId: request.id, approve: false })}
                  busy={
                    review.isPending &&
                    review.variables?.requestId === request.id &&
                    !review.variables.approve
                  }
                  testID={`join-request-decline-${request.id}`}
                />
              </View>
            </View>
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, padding: 14 },
});
