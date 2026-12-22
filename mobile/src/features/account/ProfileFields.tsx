import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Chip } from '@/components/Chip';
import type { DestinationSummary } from '@/features/feed/types';
import { PlaceSearchSheet } from '@/features/search/PlaceSearchSheet';
import { useAppTheme } from '@/theme/useAppTheme';

import {
  displayName,
  LANGUAGES,
  languageName,
  MAX_LANGUAGES,
  TRAVEL_STYLES,
  toggle,
} from './profileOptions';

export interface ChipOption {
  value: string;
  label: string;
}

/** A labelled set of chips where several can be chosen. */
export function ChipGroup({
  label,
  hint,
  options,
  selected,
  onChange,
  max,
  testID,
}: {
  label?: string;
  hint?: string;
  options: readonly ChipOption[];
  selected: readonly string[];
  onChange: (next: string[]) => void;
  max?: number;
  testID: string;
}) {
  const theme = useAppTheme();
  return (
    <View style={{ gap: theme.spacing[2] }} testID={testID}>
      {label ? (
        <Text style={[theme.typography.label, { color: theme.colors.textSecondary }]}>{label}</Text>
      ) : null}
      <View style={styles.chips}>
        {options.map((option) => (
          <Chip
            key={option.value}
            label={option.label}
            selected={selected.includes(option.value)}
            onPress={() => onChange(toggle(selected, option.value, max))}
            testID={`${testID}-${option.value}`}
          />
        ))}
      </View>
      {hint ? (
        <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

/** The contract's travel styles as chips (PROF-003). */
export function TravelStylesField({
  value,
  onChange,
  label,
  testID,
}: {
  value: readonly string[];
  onChange: (next: string[]) => void;
  label?: string;
  testID: string;
}) {
  const { t } = useTranslation();
  return (
    <ChipGroup
      label={label}
      options={TRAVEL_STYLES.map((style) => ({
        value: style,
        label: t(`onboarding.travelStyles.${style}`),
      }))}
      selected={value}
      onChange={onChange}
      testID={testID}
    />
  );
}

/** Languages by their own names; ones set elsewhere that we don't list stay visible. */
export function LanguagesField({
  value,
  onChange,
  label,
  hint,
  testID,
}: {
  value: readonly string[];
  onChange: (next: string[]) => void;
  label?: string;
  hint?: string;
  testID: string;
}) {
  const { t } = useTranslation();
  const extra = value
    .filter((tag) => !LANGUAGES.some((language) => language.tag === tag))
    .map((tag) => ({ value: tag, label: languageName(tag) }));
  return (
    <ChipGroup
      label={label}
      hint={hint ?? t('account.languagesMax', { count: MAX_LANGUAGES })}
      options={[...extra, ...LANGUAGES.map(({ tag, name }) => ({ value: tag, label: name }))]}
      selected={value}
      onChange={onChange}
      max={MAX_LANGUAGES}
      testID={testID}
    />
  );
}

/**
 * Home country (PROF-001/003), chosen through the place search: any town or country found there
 * gives its country. The name comes from the search, or from the runtime for a saved code.
 */
export function CountryField({
  value,
  onChange,
  testID,
}: {
  value: string | null;
  onChange: (code: string | null) => void;
  testID: string;
}) {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<{ code: string; name: string } | null>(null);
  const name = value
    ? picked?.code === value
      ? picked.name
      : (displayName('region', value, i18n.language) ?? value)
    : null;

  const choose = (destination: DestinationSummary) => {
    const code = destination.country_code;
    const chosenName =
      destination.kind === 'country' ? destination.name : (destination.country_name ?? null);
    setPicked(chosenName ? { code, name: chosenName } : null);
    onChange(code);
  };

  return (
    <View style={{ gap: theme.spacing[2] }}>
      <Text style={[theme.typography.label, { color: theme.colors.textSecondary }]}>
        {t('account.homeCountry')}
      </Text>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={
          name
            ? `${t('account.homeCountry')}: ${name}. ${t('search.change')}`
            : t('account.homeCountryChoose')
        }
        accessibilityHint={t('search.openHint')}
        style={({ pressed }) => [
          styles.field,
          {
            backgroundColor: theme.colors.surface,
            borderColor: theme.colors.borderStrong,
            borderRadius: theme.radii.md,
            opacity: pressed ? 0.7 : 1,
          },
        ]}
        testID={value ? `${testID}-chosen` : testID}
      >
        <Ionicons
          name={value ? 'flag' : 'search-outline'}
          size={20}
          color={theme.colors.primary}
          accessible={false}
        />
        <Text
          numberOfLines={1}
          style={[
            value ? theme.typography.bodyStrong : theme.typography.body,
            styles.fill,
            { color: value ? theme.colors.textPrimary : theme.colors.primary },
          ]}
          testID={`${testID}-name`}
        >
          {name ?? t('account.homeCountryChoose')}
        </Text>
        {value ? (
          <Pressable
            onPress={() => {
              setPicked(null);
              onChange(null);
            }}
            accessibilityRole="button"
            accessibilityLabel={t('account.homeCountryClear')}
            hitSlop={10}
            testID={`${testID}-clear`}
          >
            <Ionicons name="close-circle" size={20} color={theme.colors.textSecondary} />
          </Pressable>
        ) : null}
      </Pressable>
      <PlaceSearchSheet
        visible={open}
        onClose={() => setOpen(false)}
        onSelect={(suggestion) => choose(suggestion.destination)}
        placesAllowed={false}
        title={t('account.homeCountrySearch')}
        testID={testID}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    paddingHorizontal: 14,
    minHeight: 52,
  },
  fill: { flex: 1 },
});
