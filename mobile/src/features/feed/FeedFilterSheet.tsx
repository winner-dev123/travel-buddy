import Ionicons from '@expo/vector-icons/Ionicons';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Chip } from '@/components/Chip';
import { Button, TextField } from '@/components/Form';
import { DestinationPicker } from '@/features/explore/DestinationPicker';
import { scrims } from '@/theme/tokens';
import { useAppTheme } from '@/theme/useAppTheme';
import { useReduceMotion } from '@/theme/useReduceMotion';

import {
  appliesTo,
  CATEGORY_FILTERS,
  CONTENT_LANGUAGES,
  DEFAULT_FILTERS,
  normalizeTag,
  RADII_KM,
  SORTS,
  TAG_MAX_LENGTH,
  type FeedFilters,
} from './filters';
import { languageName } from './TranslatableBody';
import type { FeedTab } from './types';

function Section({ label, children }: { label: string; children: ReactNode }) {
  const theme = useAppTheme();
  return (
    <View style={{ gap: theme.spacing[2] }}>
      <Text style={[theme.typography.label, { color: theme.colors.textSecondary }]}>{label}</Text>
      {children}
    </View>
  );
}

/**
 * FEED-003: the feed's filters in a bottom sheet. Changes stay a draft until "Show stories";
 * only the filters the tab's feed honours are offered (a destination on For you and
 * Destinations, the distance on Nearby).
 */
export function FeedFilterSheet({
  tab,
  value,
  onApply,
  onClose,
}: {
  tab: FeedTab;
  value: FeedFilters;
  onApply: (filters: FeedFilters) => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  const [draft, setDraft] = useState<FeedFilters>(value);
  const [tagText, setTagText] = useState(value.tag ?? '');
  const change = (next: Partial<FeedFilters>) => setDraft((current) => ({ ...current, ...next }));

  const apply = () => {
    const tag = normalizeTag(tagText).slice(0, TAG_MAX_LENGTH);
    onApply({ ...draft, tag: tag || null });
  };
  const reset = () => {
    setDraft(DEFAULT_FILTERS);
    setTagText('');
  };

  return (
    <Modal
      visible
      transparent
      animationType={reduceMotion ? 'none' : 'slide'}
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <View style={[styles.backdrop, { backgroundColor: scrims.backdrop }]}>
        <Pressable
          style={styles.fill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel={t('feed.filters.close')}
          testID="feed-filter-sheet-backdrop"
        />
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: theme.colors.surfaceRaised,
              paddingBottom: Math.max(insets.bottom, theme.spacing[3]),
            },
          ]}
          testID="feed-filter-sheet"
        >
          <View style={[styles.grabber, { backgroundColor: theme.colors.borderStrong }]} />
          <View style={[styles.header, { paddingHorizontal: theme.spacing[5] }]}>
            <Text
              accessibilityRole="header"
              style={[theme.typography.title2, styles.fill, { color: theme.colors.textPrimary }]}
            >
              {t('feed.filters.title')}
            </Text>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel={t('feed.filters.close')}
              hitSlop={10}
              testID="feed-filter-close"
            >
              <Ionicons name="close" size={24} color={theme.colors.textSecondary} />
            </Pressable>
          </View>
          <ScrollView
            contentContainerStyle={{
              paddingHorizontal: theme.spacing[5],
              paddingVertical: theme.spacing[4],
              gap: theme.spacing[5],
            }}
            keyboardShouldPersistTaps="handled"
          >
            {appliesTo(tab, 'destination') ? (
              <DestinationPicker
                value={draft.destination}
                onChange={(destination) => change({ destination })}
                label={t('feed.filters.place')}
                variant="destination"
                testID="feed-filter-destination"
              />
            ) : null}
            {appliesTo(tab, 'radiusKm') ? (
              <Section label={t('feed.filters.distance')}>
                <View style={styles.wrap} accessibilityRole="radiogroup">
                  {RADII_KM.map((km) => (
                    <Chip
                      key={km}
                      label={t('feed.filters.km', { km })}
                      selected={draft.radiusKm === km}
                      onPress={() => change({ radiusKm: km })}
                      accessibilityRole="radio"
                      testID={`feed-filter-radius-${km}`}
                    />
                  ))}
                </View>
              </Section>
            ) : null}
            <Section label={t('feed.filters.sort')}>
              <View style={styles.wrap} accessibilityRole="radiogroup">
                {SORTS.map((sort) => (
                  <Chip
                    key={sort}
                    label={t(`feed.filters.sorts.${sort}`)}
                    selected={draft.sort === sort}
                    onPress={() => change({ sort })}
                    accessibilityRole="radio"
                    testID={`feed-filter-sort-${sort}`}
                  />
                ))}
              </View>
            </Section>
            <Section label={t('feed.filters.language')}>
              <View style={styles.wrap} accessibilityRole="radiogroup">
                <Chip
                  label={t('feed.filters.myLanguages')}
                  selected={draft.language === null}
                  onPress={() => change({ language: null })}
                  accessibilityRole="radio"
                  testID="feed-filter-language-mine"
                />
                {CONTENT_LANGUAGES.map((language) => (
                  <Chip
                    key={language}
                    label={languageName(language, i18n.language)}
                    selected={draft.language === language}
                    onPress={() => change({ language })}
                    accessibilityRole="radio"
                    testID={`feed-filter-language-${language}`}
                  />
                ))}
              </View>
            </Section>
            <Section label={t('feed.filters.type')}>
              <View style={styles.wrap} accessibilityRole="radiogroup">
                {CATEGORY_FILTERS.map((category) => (
                  <Chip
                    key={category ?? 'all'}
                    label={category ? t(`post.kinds.${category}`) : t('feed.filters.all')}
                    selected={draft.category === category}
                    onPress={() => change({ category })}
                    accessibilityRole="radio"
                    testID={`feed-filter-type-${category ?? 'all'}`}
                  />
                ))}
              </View>
            </Section>
            <TextField
              label={t('feed.filters.tag')}
              value={tagText}
              onChangeText={setTagText}
              maxLength={TAG_MAX_LENGTH + 1}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder={t('feed.filters.tagPlaceholder')}
              testID="feed-filter-tag"
            />
          </ScrollView>
          <View
            style={[
              styles.footer,
              {
                borderTopColor: theme.colors.divider,
                paddingHorizontal: theme.spacing[5],
                paddingTop: theme.spacing[3],
                gap: theme.spacing[3],
              },
            ]}
          >
            <View style={styles.fill}>
              <Button
                label={t('feed.filters.reset')}
                variant="secondary"
                onPress={reset}
                testID="feed-filter-sheet-reset"
              />
            </View>
            <View style={styles.fill}>
              <Button label={t('feed.filters.apply')} onPress={apply} testID="feed-filter-apply" />
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: { maxHeight: '88%', borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 10 },
  grabber: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, marginBottom: 10 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  footer: { flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth },
});
