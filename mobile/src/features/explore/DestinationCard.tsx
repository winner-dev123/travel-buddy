import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { BrightVeil } from '@/features/explore/BrightVeil';
import { destinationPhotoUrl, useDestinationPhotos } from '@/features/explore/placePhotos';
import { PhotoCredit } from '@/features/feed/PhotoGallery';
import type { DestinationSummary, MediaRef } from '@/features/feed/types';
import { scrims } from '@/theme/tokens';
import { useAppTheme } from '@/theme/useAppTheme';

const EMBLEM = require('../../../assets/brand/logo.png') as number;

/** Dark theme: left (under the name) dark, right lighter, so the photo shows and the text stays legible. */
const PHOTO_SCRIM = ['rgba(0,0,0,0.82)', 'rgba(0,0,0,0.5)', 'rgba(0,0,0,0.2)'] as const;

/**
 * A featured destination on Explore (design package "Popular destinations"): the name large in
 * the serif and the country under it, over a photo of the place: its editorial cover (DEST-007)
 * or else its Wikidata item's photo from Wikimedia Commons, credited (ADR-0038). Without either,
 * a plain card with a faint logo; nothing stands in for a photo the place doesn't have.
 *
 * Both themes put the name over the photo. Dark theme: a scrim from the left, as in the design
 * package. Light theme (the default): a taller card whose photo stays bright, fading into the
 * card's light surface along the bottom, where the name sits in dark text (nothing darkens it).
 */
export function DestinationCard({
  destination,
  onPress,
  testID,
}: {
  destination: DestinationSummary;
  onPress: () => void;
  testID?: string;
}) {
  const theme = useAppTheme();
  const where = [destination.region_name, destination.country_name].filter(Boolean).join(', ');
  const cover =
    destination.cover?.status === 'ready' && destination.cover.url ? destination.cover : null;
  const photos = useDestinationPhotos(cover ? null : destination.id);
  const first = photos.data?.[0];
  const photo: MediaRef | null =
    cover ??
    (first
      ? {
          id: first.url,
          kind: 'image',
          status: 'ready',
          url: destinationPhotoUrl(destination.id, 0, 'medium'),
          width: first.width,
          height: first.height,
          alt_text: first.description,
          attribution: first.attribution,
        }
      : null);

  const overlay = Boolean(photo?.url);
  const bright = overlay && theme.scheme !== 'dark';

  return (
    <View
      style={[
        styles.card,
        overlay ? styles.withPhoto : null,
        bright ? styles.brightCard : null,
        { borderColor: theme.colors.borderAccent, borderRadius: theme.radii.lg },
      ]}
      testID={testID ? `${testID}-card` : undefined}
    >
      {overlay && photo?.url ? (
        <>
          <Image
            source={{ uri: photo.url }}
            style={StyleSheet.absoluteFill}
            resizeMode="cover"
            accessible={false}
            testID={testID ? `${testID}-photo` : undefined}
          />
          {bright ? null : (
            <LinearGradient
              colors={PHOTO_SCRIM}
              start={{ x: 0, y: 0.5 }}
              end={{ x: 1, y: 0.5 }}
              style={StyleSheet.absoluteFill}
              pointerEvents="none"
              testID={testID ? `${testID}-scrim` : undefined}
            />
          )}
        </>
      ) : (
        <>
          <LinearGradient
            colors={[theme.colors.surfaceRaised, theme.colors.background]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={StyleSheet.absoluteFill}
          />
          <Image source={EMBLEM} style={styles.watermark} resizeMode="contain" accessible={false} />
        </>
      )}
      <BrightFoot
        bright={bright}
        surface={theme.colors.surfaceRaised}
        testID={testID ? `${testID}-scrim` : undefined}
      >
        <Pressable
          onPress={onPress}
          accessibilityRole="button"
          accessibilityLabel={where ? `${destination.name}, ${where}` : destination.name}
          style={({ pressed }) => [styles.row, { opacity: pressed ? 0.85 : 1 }]}
          testID={testID}
        >
          <View style={styles.text}>
            <Text
              style={[
                theme.typography.title1,
                { color: overlay && !bright ? scrims.onPhoto : theme.colors.textPrimary },
              ]}
              numberOfLines={1}
            >
              {destination.name}
            </Text>
            {where ? (
              <Text
                style={[
                  theme.typography.body,
                  { color: overlay && !bright ? scrims.onPhotoQuiet : theme.colors.textSecondary },
                ]}
                numberOfLines={1}
              >
                {where}
              </Text>
            ) : null}
          </View>
          <View
            style={[
              styles.go,
              { borderColor: theme.colors.borderAccent, backgroundColor: theme.colors.background },
            ]}
          >
            <Ionicons name="arrow-forward" size={18} color={theme.colors.primary} />
          </View>
        </Pressable>
        {photo ? (
          <View style={styles.credit}>
            <PhotoCredit
              media={photo}
              onPhoto={overlay && !bright}
              testID={testID ? `${testID}-credit` : undefined}
            />
          </View>
        ) : null}
      </BrightFoot>
    </View>
  );
}

/**
 * Light theme: the name and credit sit on a fade into the card's surface that starts just above
 * them, so however tall the text grows (large font sizes) the photo above it stays clear.
 */
function BrightFoot({
  bright,
  surface,
  testID,
  children,
}: {
  bright: boolean;
  surface: string;
  testID?: string;
  children: ReactNode;
}) {
  if (!bright) {
    return <>{children}</>;
  }
  return (
    <BrightVeil surface={surface} testID={testID}>
      {children}
    </BrightVeil>
  );
}

const styles = StyleSheet.create({
  card: { minHeight: 112, borderWidth: 1, overflow: 'hidden', justifyContent: 'center' },
  withPhoto: { minHeight: 148, justifyContent: 'flex-end' },
  brightCard: { minHeight: 250 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 16,
    gap: 12,
  },
  watermark: { position: 'absolute', right: -28, top: -22, width: 150, height: 155, opacity: 0.16 },
  text: { flex: 1, gap: 2 },
  go: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  credit: { paddingHorizontal: 20, paddingBottom: 10, marginTop: -8 },
});
