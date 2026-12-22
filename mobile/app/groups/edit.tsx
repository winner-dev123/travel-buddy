import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ApiProblem, getApiClient } from '@/api';
import { Notice } from '@/components/Form';
import { getGroup, groupKeys, updateGroup } from '@/features/groups/api';
import { changedFields, GroupForm, type GroupFormValues } from '@/features/groups/GroupForm';
import { useAppTheme } from '@/theme/useAppTheme';

/** SCR-072 Edit group (GRP-003): admins with `group.edit` change the name, plan, cover, dates,
 * interests, linked trip, capacity, and (when the server allows it) who can find and join the
 * group (GRP-004, GRP-006). Only changed fields are sent, with the version read. */
export default function EditGroupScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const group = useQuery({
    queryKey: groupKeys.detail(id),
    queryFn: () => getGroup(getApiClient(), id),
  });
  const save = useMutation({
    mutationFn: async (values: GroupFormValues) => {
      const current = group.data!;
      const changes = changedFields(current, values);
      if (Object.keys(changes).length === 0) return current;
      return updateGroup(getApiClient(), id, current.version, changes);
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(groupKeys.detail(id), updated);
      void queryClient.invalidateQueries({ queryKey: groupKeys.mine });
      router.back();
    },
    onError: (error) => {
      if (error instanceof ApiProblem && error.code === 'precondition_failed') {
        void queryClient.invalidateQueries({ queryKey: groupKeys.detail(id) });
      }
    },
  });
  const code = save.error instanceof ApiProblem ? save.error.code : null;
  const error =
    code === 'precondition_failed'
      ? t('groups.form.stale')
      : code === 'entitlement_required'
        ? t('groups.form.capacityPremium')
        : code === 'validation_failed'
          ? t('groups.form.invalid')
          : code === 'feature_disabled'
            ? t('groups.form.accessUnavailable')
            : save.isError
              ? t('user.actionFailed')
              : null;

  if (group.isPending) {
    return <ActivityIndicator color={theme.colors.primary} style={styles.loading} />;
  }
  const data = group.data;
  const canEdit = data?.my_membership?.permissions.includes('group.edit') ?? false;

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: t('groups.form.editTitle') }} />
      <ScrollView
        contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}
        keyboardShouldPersistTaps="handled"
      >
        {!data ? (
          <Notice tone="error">{t('groups.notFound')}</Notice>
        ) : !canEdit ? (
          <Notice tone="info" testID="group-edit-forbidden">
            {t('groups.form.notAllowed')}
          </Notice>
        ) : (
          // Keyed by version: a reload after someone else's change starts from their values.
          <GroupForm
            key={data.version}
            initial={data}
            submitLabel={t('groups.form.save')}
            onSubmit={(values) => save.mutate(values)}
            busy={save.isPending}
            error={error}
            submitTestID="group-save"
          />
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  loading: { marginTop: 32 },
});
