import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Stack, useRouter } from 'expo-router';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ApiProblem, getApiClient } from '@/api';
import { Button } from '@/components/Form';
import { createGroup } from '@/features/groups/api';
import { createBody, GroupForm, type GroupFormValues } from '@/features/groups/GroupForm';
import { useAppTheme } from '@/theme/useAppTheme';

/** SCR-092 New group (GRP-001..003): premium only; the server re-checks the entitlement. A
 * cover photo, dates, interests and a linked trip are optional. */
export default function NewGroupScreen() {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const key = useRef(getApiClient().newIdempotencyKey());

  const create = useMutation({
    mutationFn: (values: GroupFormValues) =>
      createGroup(getApiClient(), key.current, createBody(values)),
    onSuccess: (group) => {
      void queryClient.invalidateQueries({ queryKey: ['groups'] });
      router.replace({ pathname: '/groups/[id]', params: { id: group.id } });
    },
  });
  const needsPremium =
    create.error instanceof ApiProblem && create.error.code === 'entitlement_required';
  const error = needsPremium
    ? t('groups.premiumNote')
    : create.error instanceof ApiProblem && create.error.code === 'quota_exceeded'
      ? t('groups.quota')
      : create.error instanceof ApiProblem && create.error.code === 'validation_failed'
        ? t('groups.form.invalid')
        : create.error instanceof ApiProblem && create.error.code === 'feature_disabled'
          ? t('groups.form.accessUnavailable')
          : create.isError
            ? t('user.actionFailed')
            : null;

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: t('groups.create') }} />
      <ScrollView
        contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}
        keyboardShouldPersistTaps="handled"
      >
        <GroupForm
          submitLabel={t('groups.create')}
          onSubmit={(values) => create.mutate(values)}
          busy={create.isPending}
          error={error}
          submitTestID="group-create"
        />
        {needsPremium ? (
          <Button
            label={t('paywall.seePremium')}
            variant="secondary"
            icon="diamond-outline"
            onPress={() =>
              router.push({ pathname: '/paywall', params: { reason: 'groups.create' } })
            }
            testID="group-see-premium"
          />
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
