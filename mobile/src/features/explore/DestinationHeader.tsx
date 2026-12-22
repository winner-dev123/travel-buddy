import { LinearGradient } from 'expo-linear-gradient';
import { Image, StyleSheet, Text, View } from 'react-native';

import { destinationPhotoUrl, useDestinationPhotos } from '@/features/explore/placePhotos';
import { PhotoCredit } from '@/features/feed/PhotoGallery';
import type { DestinationSummary, MediaRef } from '@/features/feed/types';
import { scrims } from '@/theme/tokens';
import { useAppTheme } from '@/theme/useAppTheme';

const EMBLEM = require('../../../assets/brand/compass-emblem.png') as number;

/**
 * The top of a destination's page (SCR-024): its editorial cover (DEST-007) or else its Commons
 * photo, credited (ADR-0038), with the name in the serif over it. Without a photo, the dark
 * card with the faint compass, as on Explore; nothing stands in for a photo the place lacks.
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

  return (
    <View
      style={[
        styles.card,
        photo ? styles.withPhoto : null,
        { borderColor: theme.colors.borderAccent, borderRadius: theme.radii.lg },
      ]}
      testID={testID}
    >
      {photo?.url ? (
        <>
          <Image
            source={{ uri: photo.url }}
            style={StyleSheet.absoluteFill}
            resizeMode="cover"
            accessibilityLabel={photo.alt_text ?? destination.name}
            testID={`${testID}-photo`}
          />
          <LinearGradient
            colors={scrims.photo}
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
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
            { color: photo ? scrims.onPhoto : theme.colors.textPrimary },
          ]}
          numberOfLines={2}
        >
          {destination.name}
        </Text>
        {where ? (
          <Text
            style={[
              theme.typography.body,
              { color: photo ? scrims.onPhotoQuiet : theme.colors.textSecondary },
            ]}
            numberOfLines={1}
          >
            {where}
          </Text>
        ) : null}
        {photo ? <PhotoCredit media={photo} onPhoto testID={`${testID}-credit`} /> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { minHeight: 140, borderWidth: 1, overflow: 'hidden', justifyContent: 'flex-end' },
  withPhoto: { minHeight: 240 },
  watermark: { position: 'absolute', right: -28, top: -22, width: 170, height: 175, opacity: 0.16 },
  text: { padding: 20, gap: 4 },
});
