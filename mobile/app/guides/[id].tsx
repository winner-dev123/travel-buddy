import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ApiNetworkError, ApiProblem, getApiClient } from '@/api';
import { Button, Notice } from '@/components/Form';
import { getGuide, type Guide, type GuideSection } from '@/features/explore/api';
import { offlineGuide } from '@/features/offline/store';
import { useAppTheme } from '@/theme/useAppTheme';

/** Plain text from the small Markdown subset guides use (emphasis markers are dropped). */
function plain(markdown: string): string {
  return markdown.replace(/\*\*(.+?)\*\*/g, '$1').replace(/\*(.+?)\*/g, '$1');
}

/** SCR-045 Guide reader: structured sections and FAQs, with the content's license (GUIDE-004). */
export default function GuideScreen() {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  // Online first; without a connection, the downloaded copy (OFF-002).
  const guide = useQuery({
    queryKey: ['guides', id],
    queryFn: async (): Promise<{ guide: Guide; offline: boolean }> => {
      try {
        return { guide: await getGuide(getApiClient(), id), offline: false };
      } catch (error) {
        const local = error instanceof ApiNetworkError ? await offlineGuide<Guide>(id) : null;
        if (local) {
          return { guide: local, offline: true };
        }
        throw error;
      }
    },
  });
  const locked =
    guide.error instanceof ApiProblem &&
    (guide.error.code === 'entitlement_required' || guide.error.code === 'unauthenticated');
  const data = guide.data?.guide;

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: t('guides.title') }} />
      <ScrollView contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}>
        {locked ? <Notice tone="info">{t('guides.locked')}</Notice> : null}
        {locked &&
        guide.error instanceof ApiProblem &&
        guide.error.code === 'entitlement_required' ? (
          <Button
            label={t('paywall.seePremium')}
            icon="diamond-outline"
            onPress={() =>
              router.push({ pathname: '/paywall', params: { reason: 'guides.premium' } })
            }
            testID="guide-see-premium"
          />
        ) : null}
        {guide.isError && !locked ? <Notice tone="error">{t('guides.missing')}</Notice> : null}
        {guide.data?.offline ? <Notice tone="info">{t('offline.offlineCopy')}</Notice> : null}
        {data ? (
          <>
            <View style={styles.line}>
              <Text style={[theme.typography.overline, { color: theme.colors.primary }]}>
                {t('guides.cityGuide', { place: data.destination.name }).toUpperCase()}
              </Text>
              {data.tier === 'premium' ? (
                <View
                  style={[
                    styles.badge,
                    {
                      borderColor: theme.colors.primary,
                      backgroundColor: theme.colors.primaryMuted,
                    },
                  ]}
                >
                  <Ionicons name="diamond-outline" size={12} color={theme.colors.primary} />
                  <Text style={[theme.typography.caption, { color: theme.colors.onPrimaryMuted }]}>
                    {t('guides.premium')}
                  </Text>
                </View>
              ) : null}
            </View>
            <Text
              accessibilityRole="header"
              style={[theme.typography.title1, { color: theme.colors.primary }]}
            >
              {data.title}
            </Text>
            <View style={[styles.rule, { backgroundColor: theme.colors.primary }]} />
            <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
              {data.summary}
            </Text>
            {data.sections.map((section) => (
              <Section key={section.id} section={section} />
            ))}
            <View style={styles.line}>
              <Ionicons name="server-outline" size={14} color={theme.colors.textSecondary} />
              <Text
                style={[
                  theme.typography.caption,
                  styles.shrink,
                  { color: theme.colors.textSecondary },
                ]}
              >
                {t('guides.attribution', { source: data.attribution ?? data.content_license })}
              </Text>
            </View>
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function Section({ section }: { section: GuideSection }) {
  const theme = useAppTheme();
  const paragraphs = section.body_markdown.split(/\n{2,}/).filter((p) => p.trim().length > 0);
  return (
    <View style={{ gap: theme.spacing[2] }} testID={`guide-section-${section.id}`}>
      <Text
        accessibilityRole="header"
        style={[theme.typography.title2, { color: theme.colors.textPrimary }]}
      >
        {section.heading}
      </Text>
      {paragraphs.map((paragraph, index) => (
        <Text key={index} style={[theme.typography.body, { color: theme.colors.textPrimary }]}>
          {plain(
            paragraph
              .split('\n')
              .map((line) => (line.startsWith('- ') ? `•  ${line.slice(2)}` : line))
              .join('\n'),
          )}
        </Text>
      ))}
      {(section.faq_items ?? []).map((item) => (
        <View
          key={item.question}
          style={[
            styles.faq,
            {
              gap: theme.spacing[1],
              padding: theme.spacing[3],
              borderRadius: theme.radii.md,
              borderColor: theme.colors.borderAccent,
              backgroundColor: theme.colors.surface,
            },
          ]}
        >
          <Text style={[theme.typography.bodyStrong, { color: theme.colors.primary }]}>
            {item.question}
          </Text>
          <Text style={[theme.typography.body, { color: theme.colors.textPrimary }]}>
            {plain(item.answer_markdown)}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  shrink: { flexShrink: 1 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  rule: { width: 40, height: 2, borderRadius: 1 },
  faq: { borderWidth: 1 },
});
