import { LinearGradient } from 'expo-linear-gradient';
import { Image, StyleSheet, Text, View } from 'react-native';

import { BRIGHT_VEIL_STOPS, brightVeil } from '@/features/explore/brightVeil';
import { destinationPhotoUrl, useDestinationPhotos } from '@/features/explore/placePhotos';
import { PhotoCredit } from '@/features/feed/PhotoGallery';
import type { DestinationSummary, MediaRef } from '@/features/feed/types';
import { scrims } from '@/theme/tokens';
import { useAppTheme } from '@/theme/useAppTheme';

const EMBLEM = require('../../../assets/brand/logo.png') as number;

/**
 * The top of a destination's page (SCR-024): its editorial cover (DEST-007) or else its Commons
 * photo, credited (ADR-0038), with the name in the serif over it along the bottom edge. Light
 * theme (the default): the photo stays bright and fades into the card's light surface under the
 * dark text. Dark theme: white text on a dark scrim. Without a photo, a plain card with the faint
 * logo, as on Explore; nothing stands in for a photo the place lacks.
 */
export function DestinationHeader({
  destination,
  testID,
}: {
  destination: DestinationSummary;
  testID: string;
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
          url: destinationPhotoUrl(destination.id, 0, 'large'),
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
        { borderColor: theme.colors.borderAccent, borderRadius: theme.radii.lg },
      ]}
      testID={testID}
    >
      {overlay && photo?.url ? (
        <>
          <Image
            source={{ uri: photo.url }}
            style={StyleSheet.absoluteFill}
            resizeMode="cover"
            accessibilityLabel={photo.alt_text ?? destination.name}
            testID={`${testID}-photo`}
          />
          <LinearGradient
            colors={bright ? brightVeil(theme.colors.surfaceRaised) : scrims.photo}
            locations={bright ? BRIGHT_VEIL_STOPS : undefined}
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
            testID={`${testID}-scrim`}
          />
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
      <View style={styles.text}>
        <Text
          accessibilityRole="header"
          style={[
            theme.typography.display,
            { color: overlay && !bright ? scrims.onPhoto : theme.colors.textPrimary },
          ]}
          numberOfLines={2}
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
        {photo ? (
          <PhotoCredit media={photo} onPhoto={overlay && !bright} testID={`${testID}-credit`} />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { minHeight: 140, borderWidth: 1, overflow: 'hidden', justifyContent: 'flex-end' },
  withPhoto: { minHeight: 280 },
  watermark: { position: 'absolute', right: -28, top: -22, width: 170, height: 175, opacity: 0.16 },
  text: { padding: 20, gap: 4 },
});
