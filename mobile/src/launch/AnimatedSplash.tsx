import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Image, StyleSheet, View } from 'react-native';

import { buildTheme } from '@/theme/tokens';
import { useReduceMotion } from '@/theme/useReduceMotion';

// The same artwork and size as the native launch screen (app.json, expo-splash-screen), so the
// first frame of this intro is pixel-identical to it and the hand-over can't be seen.
const PIN = require('../../assets/splash-icon.png') as number;
const SCRIPT = require('../../assets/brand/script-light.png') as number;
// Always the light brand palette, whatever the theme: the native launch screen can't know the
// in-app theme choice (light by default), so one brand look keeps the hand-over invisible, and a
// dark-theme user sees the intro cross-fade into the dark app rather than a hard cut.
const BRAND = buildTheme('light').colors;
export const PIN_SIZE = 220;
const SCRIPT_WIDTH = 210;
const SCRIPT_HEIGHT = Math.round((SCRIPT_WIDTH * 150) / 614);
const BAR_WIDTH = 72;

/** Where the pin settles: a little higher and smaller, to make room for the lettering. */
const RISE = -44;
const SETTLED_SCALE = 0.8;
/** The glow and the ping centre on the settled pin's head, not its tip. */
const HALO_Y = RISE - 10;

// Out-expo: fast start, long soft landing. Reads as "premium" rather than bouncy.
const SOFT = Easing.bezier(0.16, 1, 0.3, 1);
const SMOOTH = Easing.bezier(0.65, 0, 0.35, 1);

/** How long the intro takes before it starts to leave (ms). Exported for tests. */
export const INTRO_MS = 1450;
export const EXIT_MS = 420;
const REDUCED_HOLD_MS = 350;

function timing(value: Animated.Value, duration: number, delay = 0, easing = SOFT) {
  return Animated.timing(value, { toValue: 1, duration, delay, easing, useNativeDriver: true });
}

/**
 * The brand moment at a cold start: it takes over from the native launch screen on the same
 * background with the same pin, then a warm glow rises behind the pin, a location "ping" rings out
 * twice, the pin settles upward, the hand-lettered name rises in beneath it with a fine loading
 * line, and the whole thing lifts and fades into the app, which has been loading underneath all
 * along. With "reduce motion" on it only holds the pin briefly and fades. Touches pass through
 * once it starts leaving; screen readers skip it (the app below is already announced).
 */
export function AnimatedSplash({ onDone }: { onDone: () => void }) {
  const reduceMotion = useReduceMotion();

  const [glow] = useState(() => new Animated.Value(0));
  const [ping] = useState(() => new Animated.Value(0));
  const [settle] = useState(() => new Animated.Value(0));
  const [letters] = useState(() => new Animated.Value(0));
  const [bar] = useState(() => new Animated.Value(0));
  const [exit] = useState(() => new Animated.Value(0));
  const [leaving, setLeaving] = useState(false);
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  }, [onDone]);

  useEffect(() => {
    const leave = Animated.timing(exit, {
      toValue: 1,
      duration: reduceMotion ? 260 : EXIT_MS,
      easing: SMOOTH,
      useNativeDriver: true,
    });
    const intro = reduceMotion
      ? Animated.delay(REDUCED_HOLD_MS)
      : Animated.parallel([
          timing(glow, 900),
          Animated.sequence([
            timing(ping, 680, 80, Easing.out(Easing.quad)),
            Animated.timing(ping, { toValue: 0, duration: 0, useNativeDriver: true }),
            timing(ping, 680, 0, Easing.out(Easing.quad)),
          ]),
          timing(settle, 800, 180),
          timing(letters, 700, 520),
          timing(bar, INTRO_MS - 700, 700, SMOOTH),
        ]);
    const run = Animated.sequence([intro, leave]);
    // The exit starts at the end of the intro, but a slow first frame must not cut it short.
    const leaveSoon = setTimeout(() => setLeaving(true), reduceMotion ? REDUCED_HOLD_MS : INTRO_MS);
    run.start(({ finished }) => {
      if (finished) done.current();
    });
    return () => {
      clearTimeout(leaveSoon);
      run.stop();
    };
  }, [bar, exit, glow, letters, ping, reduceMotion, settle]);

  const ink = BRAND.primary;
  const lift = exit.interpolate({ inputRange: [0, 1], outputRange: [0, -18] });
  const grow = exit.interpolate({ inputRange: [0, 1], outputRange: [1, 1.04] });

  return (
    <Animated.View
      pointerEvents={leaving ? 'none' : 'auto'}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={[
        StyleSheet.absoluteFill,
        styles.center,
        {
          backgroundColor: BRAND.background,
          opacity: exit.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }),
        },
      ]}
      testID="animated-splash"
    >
      <Animated.View
        style={[styles.center, { transform: [{ translateY: lift }, { scale: grow }] }]}
      >
        {/* A warm light behind the pin. */}
        <Animated.View
          style={[
            styles.glow,
            {
              backgroundColor: BRAND.primaryMuted,
              opacity: glow.interpolate({ inputRange: [0, 1], outputRange: [0, 0.75] }),
              transform: [
                { translateY: HALO_Y },
                { scale: glow.interpolate({ inputRange: [0, 1], outputRange: [0.55, 1] }) },
              ],
            },
          ]}
        />
        {/* The location "ping": a ring that grows out of the pin and fades. */}
        <Animated.View
          style={[
            styles.ring,
            {
              borderColor: ink,
              opacity: ping.interpolate({
                inputRange: [0, 0.15, 1],
                outputRange: [0, 0.38, 0],
              }),
              transform: [
                { translateY: HALO_Y },
                { scale: ping.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1.85] }) },
              ],
            },
          ]}
        />
        <Animated.Image
          source={PIN}
          resizeMode="contain"
          style={{
            width: PIN_SIZE,
            height: PIN_SIZE,
            transform: [
              { translateY: settle.interpolate({ inputRange: [0, 1], outputRange: [0, RISE] }) },
              {
                scale: settle.interpolate({ inputRange: [0, 1], outputRange: [1, SETTLED_SCALE] }),
              },
            ],
          }}
          testID="animated-splash-pin"
        />
        <View style={styles.below}>
          <Animated.View
            style={{
              opacity: letters,
              transform: [
                { translateY: letters.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) },
              ],
            }}
          >
            <Image
              source={SCRIPT}
              resizeMode="contain"
              style={{ width: SCRIPT_WIDTH, height: SCRIPT_HEIGHT }}
              testID="animated-splash-script"
            />
          </Animated.View>
          {/* A fine loading line that draws from the centre out. */}
          <Animated.View
            style={[styles.track, { backgroundColor: BRAND.divider, opacity: letters }]}
            testID="animated-splash-bar"
          >
            <Animated.View
              style={[styles.fill, { backgroundColor: ink, transform: [{ scaleX: bar }] }]}
            />
          </Animated.View>
        </View>
      </Animated.View>
    </Animated.View>
  );
}

const GLOW = 260;
const RING = 200;

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  glow: { position: 'absolute', width: GLOW, height: GLOW, borderRadius: GLOW / 2 },
  ring: {
    position: 'absolute',
    width: RING,
    height: RING,
    borderRadius: RING / 2,
    borderWidth: 1.5,
  },
  // Absolute, so the pin stays exactly where the native launch screen drew it.
  below: {
    position: 'absolute',
    top: PIN_SIZE / 2 + 50,
    alignItems: 'center',
    gap: 18,
  },
  track: { width: BAR_WIDTH, height: 2, borderRadius: 1, overflow: 'hidden' },
  fill: { width: BAR_WIDTH, height: 2, borderRadius: 1 },
});
