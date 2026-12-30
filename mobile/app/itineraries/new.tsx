import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Stack, useRouter } from 'expo-router';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ApiNetworkError, getApiClient } from '@/api';
import { ServerFeature } from '@/features/flags/serverFlags';
import {
  createItinerary,
  isItineraryLocked,
  itineraryKeys,
  type NewItinerary,
} from '@/features/itineraries/api';
import { ItineraryForm } from '@/features/itineraries/ItineraryForm';
import { ItineraryLocked } from '@/features/itineraries/ItineraryLocked';
import { useAppTheme } from '@/theme/useAppTheme';

/** SCR-174 New itinerary (ITIN-004): a name, the dates if known, and who can see it. Places are
 * added on the itinerary itself. */
export default function NewItineraryScreen() {
  return (
    <ServerFeature anyOf={['itineraries']}>
      <NewItineraryForm />
    </ServerFeature>
  );
}

function NewItineraryForm() {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  // One key for this form: a retried save never creates two itineraries.
  const key = useRef(getApiClient().newIdempotencyKey());
  const create = useMutation({
    mutationFn: (body: NewItinerary) => createItinerary(getApiClient(), body, key.current),
    onSuccess: (created) => {
      queryClient.setQueryData(itineraryKeys.detail(created.id), created);
      void queryClient.invalidateQueries({ queryKey: itineraryKeys.mine });
      router.replace({ pathname: '/itineraries/[id]', params: { id: created.id } });
    },
  });
  const locked = isItineraryLocked(create.error);

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: t('itinerary.new') }} />
      <ScrollView
        contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
          {t('itinerary.newIntro')}
        </Text>
        {locked ? <ItineraryLocked /> : null}
        <ItineraryForm
          saveLabel={t('itinerary.create')}
          busy={create.isPending}
          error={
            create.isError && !locked
              ? create.error instanceof ApiNetworkError
                ? t('itinerary.needsConnection')
                : t('itinerary.saveFailed')
              : null
          }
          onSave={(fields) => create.mutate(fields)}
          testID="itinerary-form"
        />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
