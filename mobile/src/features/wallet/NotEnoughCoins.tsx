import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { Button, Notice } from '@/components/Form';
import { useAppTheme } from '@/theme/useAppTheme';

import { problemNumber } from './api';

/** `402 insufficient_coins`: how many coins it needs and a way to the Coins screen. */
export function NotEnoughCoins({ error, testID }: { error: unknown; testID: string }) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const required = problemNumber(error, 'required');
  const balance = problemNumber(error, 'balance');
  return (
    <View style={{ gap: theme.spacing[2] }} testID={testID}>
      <Notice tone="error">
        {required !== null && balance !== null
          ? t('coins.short', { required, balance: Math.max(balance, 0) })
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
