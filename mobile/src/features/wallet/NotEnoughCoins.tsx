import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { Button, Notice } from '@/components/Form';
import { useAppTheme } from '@/theme/useAppTheme';

import { formatCoins, problemNumber } from './api';

/** `402 insufficient_coins`: how many coins it needs and a way to the Coins screen. */
export function NotEnoughCoins({ error, testID }: { error: unknown; testID: string }) {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const required = problemNumber(error, 'required');
  const balance = problemNumber(error, 'balance');
  return (
    <View style={{ gap: theme.spacing[2] }} testID={testID}>
      <Notice tone="error">
        {required !== null && balance !== null
          ? t('coins.short', {
              required: formatCoins(required, i18n.language),
              balance: formatCoins(Math.max(balance, 0), i18n.language),
            })
          : t('coins.shortGeneric')}
      </Notice>
      <Button
        label={t('coins.getCoins')}
        variant="secondary"
        icon="wallet-outline"
        onPress={() => router.push('/coins')}
        testID={`${testID}-get-coins`}
      />
    </View>
  );
}
