import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery } from '@tanstack/react-query';
import * as Location from 'expo-location';
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ApiNetworkError, ApiProblem, getApiClient } from '@/api';
import { Button, Notice, SwitchRow } from '@/components/Form';
import { PlacesMap } from '@/features/map/PlacesMap';
import { type AudioEngine, clock, loadAudio } from '@/features/messages/voice';
import { offlineTour } from '@/features/offline/store';
import {
  duration,
  getAudioTour,
  tourKeys,
  type AudioTour,
  type AudioTourStop,
} from '@/features/tours/api';
import { Badge } from '@/features/tours/Badge';
import { stopToTrigger, type Fence } from '@/features/tours/geofence';
import { useAppTheme } from '@/theme/useAppTheme';

type Player = ReturnType<AudioEngine['createAudioPlayer']>;
type IconName = ComponentProps<typeof Ionicons>['name'];

/** A signed narration link this close to expiring is fetched again before playing. */
const EXPIRY_MARGIN_MS = 60_000;
const SKIP_S = 15;

interface Loaded {
  tour: AudioTour;
  offline: boolean;
}

/** The online tour, with the device copy of each stop's narration when the tour is downloaded. */
function withLocalAudio(tour: AudioTour, local: AudioTour | null): AudioTour {
  if (!local) return tour;
  const files = new Map(local.stops.map((stop) => [stop.id, stop.local_uri ?? null]));
  return { ...tour, stops: tour.stops.map((stop) => ({ ...stop, local_uri: files.get(stop.id) })) };
}

/**
 * SCR-046 Audio tour player (GUIDE-005): stops on a still map and in a list, narration with
 * play/pause, ±15 s and previous/next, the current stop's script, and, if the traveller opts in,
 * stops that start when they arrive. Positions are compared with the stops on the device only
 * and are never sent anywhere. Plays the downloaded copy when there is one (OFF-002).
 *
 * Narration keeps playing with the screen off or in another app, with the system media
 * notification and lock screen controls (Android needs them for playback to last; expo-audio's
 * media playback foreground service). Arrival triggers stay foreground-only: the location is
 * watched only while this screen is open.
 */
export default function TourScreen() {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useQuery({
    queryKey: tourKeys.detail(id),
    queryFn: async (): Promise<Loaded> => {
      const local = await offlineTour<AudioTour>(id).catch(() => null);
      try {
        return {
          tour: withLocalAudio(await getAudioTour(getApiClient(), id), local),
          offline: false,
        };
      } catch (error) {
        if (error instanceof ApiNetworkError && local) {
          return { tour: local, offline: true };
        }
        throw error;
      }
    },
  });
  const problem = query.error instanceof ApiProblem ? query.error.code : null;
  const refresh = useCallback(
    async () => (await query.refetch()).data?.tour ?? null,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refetch is stable
    [query.refetch],
  );
  const tour = query.data?.tour;

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: t('tours.player') }} />
      <ScrollView contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}>
        {problem === 'entitlement_required' ? (
          <>
            <Notice tone="info">{t('tours.locked')}</Notice>
            <Button
              label={t('paywall.seePremium')}
              icon="diamond-outline"
              onPress={() =>
                router.push({ pathname: '/paywall', params: { reason: 'audio_tours.premium' } })
              }
              testID="tour-see-premium"
            />
          </>
        ) : null}
        {problem === 'unauthenticated' ? <Notice tone="info">{t('tours.signIn')}</Notice> : null}
        {query.isError && problem !== 'entitlement_required' && problem !== 'unauthenticated' ? (
          <Notice tone="error">{t('tours.missing')}</Notice>
        ) : null}
        {query.data?.offline ? <Notice tone="info">{t('offline.offlineCopy')}</Notice> : null}
        {tour ? <TourBody tour={tour} refresh={refresh} /> : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function TourBody({
  tour,
  refresh,
}: {
  tour: AudioTour;
  refresh: () => Promise<AudioTour | null>;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const audio = loadAudio();
  const credits = [
    ...new Set(
      tour.stops
        .map((stop) => stop.audio.attribution?.text)
        .filter((text): text is string => Boolean(text)),
    ),
  ];
  return (
    <>
      <View style={styles.line}>
        <Text style={[theme.typography.overline, { color: theme.colors.primary }]}>
          {t('tours.inPlace', { place: tour.destination.name }).toUpperCase()}
        </Text>
        {tour.tier !== 'free' ? <Badge icon="diamond-outline" label={t('tours.premium')} /> : null}
      </View>
      <Text
        accessibilityRole="header"
        style={[theme.typography.title1, { color: theme.colors.primary }]}
      >
        {tour.title}
      </Text>
      <View style={[styles.rule, { backgroundColor: theme.colors.primary }]} />
      <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
        {tour.description}
      </Text>
      <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
        {[t('tours.stops', { count: tour.stops.length }), duration(tour.total_duration_s)].join(
          ' · ',
        )}
      </Text>
      {audio ? (
        <TourPlayer audio={audio} tour={tour} refresh={refresh} />
      ) : (
        <>
          <Notice tone="info">{t('tours.needsUpdate')}</Notice>
          <StopList stops={tour.stops} current={null} onPick={() => undefined} />
        </>
      )}
      <View style={styles.line}>
        <Ionicons name="server-outline" size={14} color={theme.colors.textSecondary} />
        <Text
          style={[theme.typography.caption, styles.shrink, { color: theme.colors.textSecondary }]}
        >
          {credits.length > 0
            ? t('tours.credits', { credits: credits.join(', '), license: tour.content_license })
            : t('tours.license', { license: tour.content_license })}
        </Text>
      </View>
    </>
  );
}

function TourPlayer({
  audio,
  tour,
  refresh,
}: {
  audio: AudioEngine;
  tour: AudioTour;
  refresh: () => Promise<AudioTour | null>;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const player: Player = audio.useAudioPlayer(null);
  const status = audio.useAudioPlayerStatus(player);
  const [current, setCurrent] = useState<number | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [follow, setFollow] = useState(false);
  const [locationDenied, setLocationDenied] = useState(false);
  const [offer, setOffer] = useState<number | null>(null);
  const [arrived, setArrived] = useState<number | null>(null);
  const [width, setWidth] = useState(0);
  // Each stop starts by itself at most once while the tour is open.
  const triggered = useRef(new Set<string>());
  const stops = tour.stops;

  // Leaving the tour ends background playback: other audio (voice messages) stays foreground.
  useEffect(
    () => () => {
      try {
        player.clearLockScreenControls();
      } catch {
        // already released with the screen
      }
      void audio.setAudioModeAsync({ shouldPlayInBackground: false }).catch(() => undefined);
    },
    [audio, player],
  );

  const playStop = useCallback(
    async (index: number, arrival = false) => {
      let stop = stops[index];
      if (!stop) return;
      setOffer(null);
      setArrived(arrival ? index : null);
      if (!stop.local_uri) {
        const expires = stop.audio.url_expires_at
          ? Date.parse(stop.audio.url_expires_at)
          : Number.POSITIVE_INFINITY;
        if (!stop.audio.url || expires - Date.now() < EXPIRY_MARGIN_MS) {
          const fresh = await refresh().catch(() => null);
          stop = fresh?.stops.find((item) => item.id === stop?.id) ?? stop;
        }
      }
      const uri = stop.local_uri ?? stop.audio.url;
      setCurrent(index);
      if (!uri) {
        setUnavailable(true);
        return;
      }
      setUnavailable(false);
      player.replace(uri);
      void audio
        .setAudioModeAsync({
          playsInSilentMode: true,
          interruptionMode: 'doNotMix', // lock screen controls need an exclusive session
          shouldPlayInBackground: true,
        })
        .catch(() => undefined);
      try {
        // The media notification and lock screen controls; on Android they also keep the
        // foreground service alive, without which playback stops after a few minutes.
        player.setActiveForLockScreen(
          true,
          { title: stop.title, artist: tour.title, albumTitle: tour.destination.name },
          { showSeekForward: true, showSeekBackward: true },
        );
      } catch {
        // an older native build without lock screen support: foreground playback still works
      }
      player.play();
    },
    [audio, player, refresh, stops, tour.title, tour.destination.name],
  );

  // What a new position does: the latest values, without restarting the location watch.
  const onArrive = useRef<(stopId: string) => void>(() => undefined);
  const playing = status.playing;
  useEffect(() => {
    onArrive.current = (stopId: string) => {
      const index = stops.findIndex((stop) => stop.id === stopId);
      if (index < 0) return;
      if (playing) {
        setOffer(index); // something is playing: offer it instead of cutting in
      } else {
        void playStop(index, true);
      }
    };
  }, [playStop, playing, stops]);
  const fences = useMemo<Fence[]>(
    () =>
      stops.map((stop) => ({
        id: stop.id,
        lat: stop.place.location.lat,
        lng: stop.place.location.lng,
        radiusM: stop.trigger_radius_m,
      })),
    [stops],
  );

  // Foreground location only, while this screen is shown and the traveller opted in (GUIDE-005).
  useFocusEffect(
    useCallback(() => {
      if (!follow) return undefined;
      let subscription: Location.LocationSubscription | null = null;
      let cancelled = false;
      void (async () => {
        try {
          const permission = await Location.requestForegroundPermissionsAsync();
          if (cancelled) return;
          if (permission.status !== 'granted') {
            setLocationDenied(true);
            setFollow(false);
            return;
          }
          const watch = await Location.watchPositionAsync(
            { accuracy: Location.Accuracy.Balanced, distanceInterval: 10 },
            (position) => {
              const reached = stopToTrigger(
                {
                  lat: position.coords.latitude,
                  lng: position.coords.longitude,
                  accuracyM: position.coords.accuracy ?? null,
                },
                fences,
                triggered.current,
              );
              if (reached) {
                triggered.current.add(reached);
                onArrive.current(reached);
              }
            },
          );
          if (cancelled) watch.remove();
          else subscription = watch;
        } catch {
          setFollow(false);
        }
      })();
      return () => {
        cancelled = true;
        subscription?.remove();
      };
    }, [follow, fences]),
  );

  const total = Math.round((status.duration || 0) * 1000);
  const position = Math.round((status.currentTime || 0) * 1000);
  const finished = status.didJustFinish || (total > 0 && position >= total - 50);
  const progress = total > 0 ? Math.min(1, position / total) : 0;

  const toggle = () => {
    if (status.playing) {
      player.pause();
      return;
    }
    if (current === null) {
      void playStop(0);
      return;
    }
    if (finished) void player.seekTo(0);
    player.play();
  };
  const skip = (seconds: number) => {
    const target = Math.min(total / 1000, Math.max(0, (status.currentTime || 0) + seconds));
    void player.seekTo(target);
  };
  const seekTo = (x: number) => {
    if (width <= 0 || total <= 0) return;
    void player.seekTo((Math.min(1, Math.max(0, x / width)) * total) / 1000);
  };

  const stop = current === null ? null : (stops[current] ?? null);
  const pins = stops.map((item, index) => ({
    id: item.id,
    lat: item.place.location.lat,
    lng: item.place.location.lng,
    title: item.title,
    badge: String(index + 1),
    label: `${index + 1}. ${item.title}`,
  }));

  return (
    <View style={{ gap: theme.spacing[3] }}>
      {pins.length > 0 ? (
        <PlacesMap
          pins={pins}
          lines={[pins.map((pin) => ({ lat: pin.lat, lng: pin.lng }))]}
          selectedId={stop?.id ?? null}
          interactive={false}
          height={180}
          accessibilityLabel={t('tours.mapA11y', { count: pins.length })}
          testID="tour-map"
        />
      ) : null}

      <View
        style={[
          styles.card,
          {
            gap: theme.spacing[2],
            padding: theme.spacing[3],
            borderRadius: theme.radii.lg,
            borderColor: theme.colors.borderAccent,
            backgroundColor: theme.colors.surface,
          },
        ]}
        testID="tour-player"
      >
        <Text
          numberOfLines={2}
          style={[theme.typography.bodyStrong, { color: theme.colors.textPrimary }]}
          testID="tour-now-playing"
        >
          {stop
            ? t('tours.nowPlaying', { number: (current ?? 0) + 1, title: stop.title })
            : t('tours.startHint')}
        </Text>
        <Pressable
          onPress={(event) => seekTo(event.nativeEvent.locationX)}
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          accessibilityRole="adjustable"
          accessibilityLabel={t('tours.seek')}
          accessibilityValue={{ text: `${clock(position)} / ${clock(total)}` }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={(event) =>
            skip(event.nativeEvent.actionName === 'increment' ? SKIP_S : -SKIP_S)
          }
          style={styles.bar}
          testID="tour-seek"
        >
          <View style={[styles.track, { backgroundColor: theme.colors.divider }]} />
          <View
            style={[
              styles.track,
              styles.progress,
              { backgroundColor: theme.colors.primary, width: `${progress * 100}%` },
            ]}
          />
        </Pressable>
        <View style={styles.between}>
          <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
            {clock(position)}
          </Text>
          <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
            {clock(total || (stop?.duration_s ?? 0) * 1000)}
          </Text>
        </View>
        <View style={styles.controls}>
          <Control
            icon="play-skip-back"
            label={t('tours.previous')}
            onPress={() => void playStop(Math.max(0, (current ?? 0) - 1))}
            disabled={current === null || current === 0}
            testID="tour-previous"
          />
          <Control
            icon="play-back"
            label={t('tours.back15')}
            onPress={() => skip(-SKIP_S)}
            disabled={current === null}
            testID="tour-back"
          />
          <Control
            icon={status.playing ? 'pause' : 'play'}
            label={status.playing ? t('tours.pause') : t('tours.play')}
            onPress={toggle}
            primary
            testID="tour-play"
          />
          <Control
            icon="play-forward"
            label={t('tours.forward15')}
            onPress={() => skip(SKIP_S)}
            disabled={current === null}
            testID="tour-forward"
          />
          <Control
            icon="play-skip-forward"
            label={t('tours.next')}
            onPress={() => void playStop(current === null ? 0 : current + 1)}
            disabled={current !== null && current >= stops.length - 1}
            testID="tour-next"
          />
        </View>
        {unavailable ? <Notice tone="error">{t('tours.audioUnavailable')}</Notice> : null}
      </View>

      {offer !== null && stops[offer] ? (
        <View
          accessibilityLiveRegion="polite"
          style={[
            styles.card,
            {
              gap: theme.spacing[2],
              padding: theme.spacing[3],
              borderRadius: theme.radii.md,
              borderColor: theme.colors.primary,
              backgroundColor: theme.colors.primaryMuted,
            },
          ]}
          testID="tour-offer"
        >
          <Text style={[theme.typography.bodyStrong, { color: theme.colors.onPrimaryMuted }]}>
            {t('tours.arrivedOffer', { title: stops[offer].title })}
          </Text>
          <View style={styles.line}>
            <Button
              label={t('tours.playNow')}
              icon="play"
              onPress={() => void playStop(offer)}
              testID="tour-offer-play"
            />
            <Button
              label={t('tours.notNow')}
              variant="ghost"
              onPress={() => setOffer(null)}
              testID="tour-offer-dismiss"
            />
          </View>
        </View>
      ) : null}
      {arrived !== null && arrived === current && !finished && stops[arrived] ? (
        <Notice tone="success" testID="tour-arrived">
          {t('tours.arrived', { title: stops[arrived].title })}
        </Notice>
      ) : null}

      <SwitchRow
        label={t('tours.follow')}
        value={follow}
        onValueChange={(value) => {
          setLocationDenied(false);
          setFollow(value);
        }}
        testID="tour-follow"
      />
      <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
        {t('tours.followPrivacy')}
      </Text>
      <Text
        style={[theme.typography.caption, { color: theme.colors.textSecondary }]}
        testID="tour-background-hint"
      >
        {t('tours.backgroundHint')}
      </Text>
      {locationDenied ? (
        <Notice tone="info" testID="tour-location-denied">
          {t('tours.locationDenied')}
        </Notice>
      ) : null}

      {stop?.transcript ? (
        <View style={{ gap: theme.spacing[1] }} testID="tour-transcript">
          <Text
            accessibilityRole="header"
            style={[theme.typography.title3, { color: theme.colors.textPrimary }]}
          >
            {t('tours.script')}
          </Text>
          <Text style={[theme.typography.body, { color: theme.colors.textPrimary }]}>
            {stop.transcript}
          </Text>
        </View>
      ) : null}

      <StopList stops={stops} current={current} onPick={(index) => void playStop(index)} />
    </View>
  );
}

function Control({
  icon,
  label,
  onPress,
  disabled = false,
  primary = false,
  testID,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  primary?: boolean;
  testID: string;
}) {
  const theme = useAppTheme();
  const size = primary ? 56 : 44;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      hitSlop={6}
      style={({ pressed }) => [
        styles.control,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: primary ? theme.colors.primary : 'transparent',
          borderColor: primary ? theme.colors.primary : theme.colors.borderAccent,
          opacity: disabled ? 0.4 : pressed ? 0.75 : 1,
        },
      ]}
      testID={testID}
    >
      <Ionicons
        name={icon}
        size={primary ? 26 : 20}
        color={primary ? theme.colors.onPrimary : theme.colors.textPrimary}
      />
    </Pressable>
  );
}

function StopList({
  stops,
  current,
  onPick,
}: {
  stops: AudioTourStop[];
  current: number | null;
  onPick: (index: number) => void;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  return (
    <View style={{ gap: theme.spacing[1] }}>
      <Text
        accessibilityRole="header"
        style={[theme.typography.title3, { color: theme.colors.textPrimary }]}
      >
        {t('tours.stopsTitle')}
      </Text>
      {stops.map((stop, index) => {
        const selected = index === current;
        return (
          <Pressable
            key={stop.id}
            onPress={() => onPick(index)}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            accessibilityLabel={t('tours.stopA11y', {
              number: index + 1,
              title: stop.title,
              place: stop.place.name,
              length: duration(stop.duration_s),
            })}
            style={[
              styles.stop,
              {
                borderColor: selected ? theme.colors.primary : theme.colors.divider,
                backgroundColor: selected ? theme.colors.surface : 'transparent',
                borderRadius: theme.radii.md,
                padding: theme.spacing[3],
                gap: theme.spacing[3],
              },
            ]}
            testID={`tour-stop-${stop.id}`}
          >
            <Text style={[theme.typography.title3, { color: theme.colors.primary }]}>
              {index + 1}
            </Text>
            <View style={styles.shrink}>
              <Text style={[theme.typography.bodyStrong, { color: theme.colors.textPrimary }]}>
                {stop.title}
              </Text>
              <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                {[stop.place.name, duration(stop.duration_s)].join(' · ')}
              </Text>
            </View>
            {stop.local_uri ? (
              <Ionicons name="cloud-done-outline" size={16} color={theme.colors.textSecondary} />
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  shrink: { flexShrink: 1, flex: 1 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  rule: { width: 40, height: 2, borderRadius: 1 },
  card: { borderWidth: 1 },
  bar: { height: 28, justifyContent: 'center' },
  track: { height: 3, borderRadius: 2 },
  progress: { position: 'absolute', left: 0 },
  between: { flexDirection: 'row', justifyContent: 'space-between' },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  control: { alignItems: 'center', justifyContent: 'center', borderWidth: 1 },
  stop: { flexDirection: 'row', alignItems: 'center', borderWidth: 1 },
});
