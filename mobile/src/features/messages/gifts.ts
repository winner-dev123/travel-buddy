import type { ImageSourcePropType } from 'react-native';

/**
 * The gift catalog (DM-016). Free illustrated presents with no money value, sent in direct
 * chats. The codes are the API's `GiftCode` (contracts/openapi/openapi.yaml); the pictures ship
 * with the app (assets/gifts), so a gift shows without a network.
 */
/**
 * The illustrated gifts. No longer offered in the panel; they stay known so gifts already sent
 * still show their picture and name.
 */
export const CLASSIC_GIFTS = [
  'coffee',
  'postcard',
  'flowers',
  'ice_cream',
  'cake',
  'boarding_pass',
  'snow_globe',
  'coconut',
] as const;

/**
 * The gold gifts from the owner's design package: each opens with its own clip (gold on black)
 * instead of the box, and shows a still from it as its picture.
 */
export const GOLD_ROSES = [
  'romance_rose',
  'affection_roses',
  'beauty_rose',
  'passion_rose',
  'elegance_rose',
  'tenderness_petals',
  'devotion_roses',
  'admiration_rose',
] as const;

export const GOLD_KEEPSAKES = [
  'welcome_key',
  'celebration_trophy',
  'connection_rings',
  'adventure_compass',
  'gratitude_bow',
  'surprise_orb',
  'peace_lanterns',
  'milestone_path',
  'joy_notes',
  'protection_shield',
  'discovery_telescope',
  'warmth_flame',
  'unity_converge',
  'freedom_wings',
  'memory_locket',
  'hope_seed',
] as const;

export const GIFT_CODES = [...CLASSIC_GIFTS, ...GOLD_ROSES, ...GOLD_KEEPSAKES] as const;

export type GiftCode = (typeof GIFT_CODES)[number];
export type GoldGiftCode = (typeof GOLD_ROSES)[number] | (typeof GOLD_KEEPSAKES)[number];

/** The gift panel's shelves, in order: only the gold gifts are offered. */
export const GIFT_SECTIONS = [
  { key: 'roses', codes: GOLD_ROSES },
  { key: 'keepsakes', codes: GOLD_KEEPSAKES },
] as const;

export type GiftSectionKey = (typeof GIFT_SECTIONS)[number]['key'];

const IMAGES: Record<GiftCode, ImageSourcePropType> = {
  coffee: require('../../../assets/gifts/coffee.png') as number,
  postcard: require('../../../assets/gifts/postcard.png') as number,
  flowers: require('../../../assets/gifts/flowers.png') as number,
  ice_cream: require('../../../assets/gifts/ice_cream.png') as number,
  cake: require('../../../assets/gifts/cake.png') as number,
  boarding_pass: require('../../../assets/gifts/boarding_pass.png') as number,
  snow_globe: require('../../../assets/gifts/snow_globe.png') as number,
  coconut: require('../../../assets/gifts/coconut.png') as number,
  romance_rose: require('../../../assets/gifts/gold/romance_rose.jpg') as number,
  affection_roses: require('../../../assets/gifts/gold/affection_roses.jpg') as number,
  beauty_rose: require('../../../assets/gifts/gold/beauty_rose.jpg') as number,
  passion_rose: require('../../../assets/gifts/gold/passion_rose.jpg') as number,
  elegance_rose: require('../../../assets/gifts/gold/elegance_rose.jpg') as number,
  tenderness_petals: require('../../../assets/gifts/gold/tenderness_petals.jpg') as number,
  devotion_roses: require('../../../assets/gifts/gold/devotion_roses.jpg') as number,
  admiration_rose: require('../../../assets/gifts/gold/admiration_rose.jpg') as number,
  welcome_key: require('../../../assets/gifts/gold/welcome_key.jpg') as number,
  celebration_trophy: require('../../../assets/gifts/gold/celebration_trophy.jpg') as number,
  connection_rings: require('../../../assets/gifts/gold/connection_rings.jpg') as number,
  adventure_compass: require('../../../assets/gifts/gold/adventure_compass.jpg') as number,
  gratitude_bow: require('../../../assets/gifts/gold/gratitude_bow.jpg') as number,
  surprise_orb: require('../../../assets/gifts/gold/surprise_orb.jpg') as number,
  peace_lanterns: require('../../../assets/gifts/gold/peace_lanterns.jpg') as number,
  milestone_path: require('../../../assets/gifts/gold/milestone_path.jpg') as number,
  joy_notes: require('../../../assets/gifts/gold/joy_notes.jpg') as number,
  protection_shield: require('../../../assets/gifts/gold/protection_shield.jpg') as number,
  discovery_telescope: require('../../../assets/gifts/gold/discovery_telescope.jpg') as number,
  warmth_flame: require('../../../assets/gifts/gold/warmth_flame.jpg') as number,
  unity_converge: require('../../../assets/gifts/gold/unity_converge.jpg') as number,
  freedom_wings: require('../../../assets/gifts/gold/freedom_wings.jpg') as number,
  memory_locket: require('../../../assets/gifts/gold/memory_locket.jpg') as number,
  hope_seed: require('../../../assets/gifts/gold/hope_seed.jpg') as number,
};

/** The gold gifts' opening clips (5 s, 360 px, no sound). */
const CLIPS: Record<GoldGiftCode, number> = {
  romance_rose: require('../../../assets/gifts/gold/romance_rose.mp4') as number,
  affection_roses: require('../../../assets/gifts/gold/affection_roses.mp4') as number,
  beauty_rose: require('../../../assets/gifts/gold/beauty_rose.mp4') as number,
  passion_rose: require('../../../assets/gifts/gold/passion_rose.mp4') as number,
  elegance_rose: require('../../../assets/gifts/gold/elegance_rose.mp4') as number,
  tenderness_petals: require('../../../assets/gifts/gold/tenderness_petals.mp4') as number,
  devotion_roses: require('../../../assets/gifts/gold/devotion_roses.mp4') as number,
  admiration_rose: require('../../../assets/gifts/gold/admiration_rose.mp4') as number,
  welcome_key: require('../../../assets/gifts/gold/welcome_key.mp4') as number,
  celebration_trophy: require('../../../assets/gifts/gold/celebration_trophy.mp4') as number,
  connection_rings: require('../../../assets/gifts/gold/connection_rings.mp4') as number,
  adventure_compass: require('../../../assets/gifts/gold/adventure_compass.mp4') as number,
  gratitude_bow: require('../../../assets/gifts/gold/gratitude_bow.mp4') as number,
  surprise_orb: require('../../../assets/gifts/gold/surprise_orb.mp4') as number,
  peace_lanterns: require('../../../assets/gifts/gold/peace_lanterns.mp4') as number,
  milestone_path: require('../../../assets/gifts/gold/milestone_path.mp4') as number,
  joy_notes: require('../../../assets/gifts/gold/joy_notes.mp4') as number,
  protection_shield: require('../../../assets/gifts/gold/protection_shield.mp4') as number,
  discovery_telescope: require('../../../assets/gifts/gold/discovery_telescope.mp4') as number,
  warmth_flame: require('../../../assets/gifts/gold/warmth_flame.mp4') as number,
  unity_converge: require('../../../assets/gifts/gold/unity_converge.mp4') as number,
  freedom_wings: require('../../../assets/gifts/gold/freedom_wings.mp4') as number,
  memory_locket: require('../../../assets/gifts/gold/memory_locket.mp4') as number,
  hope_seed: require('../../../assets/gifts/gold/hope_seed.mp4') as number,
};

export function isGoldGift(value: unknown): value is GoldGiftCode {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(CLIPS, value);
}

/** The clip a gift opens with: a gold gift's own, or null for the gold box. */
export function giftClip(code: string | null | undefined): number | null {
  return isGoldGift(code) ? CLIPS[code] : null;
}

/** The box a gift arrives in, until the recipient opens it. */
export const WRAPPED_GIFT: ImageSourcePropType =
  require('../../../assets/gifts/wrapped.png') as number;

export function isGiftCode(value: unknown): value is GiftCode {
  return typeof value === 'string' && (GIFT_CODES as readonly string[]).includes(value);
}

/** A gift's picture; an unknown code (a gift added in a newer app) shows the wrapped box. */
export function giftImage(code: string): ImageSourcePropType {
  return isGiftCode(code) ? IMAGES[code] : WRAPPED_GIFT;
}

export type GiftNameKey = `gifts.${GiftCode | 'unknown'}`;

/** The translation key of a gift's name ("Coffee"); unknown codes read as "Gift". */
export function giftNameKey(code: string): GiftNameKey {
  return isGiftCode(code) ? `gifts.${code}` : 'gifts.unknown';
}

/**
 * What plays on screen when a gift is opened (DM-016), chosen by the sender. The codes are the
 * API's `GiftEffect`; GiftEffectOverlay draws them.
 */
export const GIFT_EFFECTS = ['petals', 'splash', 'confetti', 'hearts'] as const;

export type GiftEffect = (typeof GIFT_EFFECTS)[number];

export const DEFAULT_GIFT_EFFECT: GiftEffect = 'petals';

/** The emoji that stands for each effect in the panel and on an opened gift. */
export const GIFT_EFFECT_ICONS: Record<GiftEffect, string> = {
  petals: '🌸',
  splash: '💦',
  confetti: '🎉',
  hearts: '💖',
};

export function isGiftEffect(value: unknown): value is GiftEffect {
  return typeof value === 'string' && (GIFT_EFFECTS as readonly string[]).includes(value);
}

/** A gift's effect; one this app doesn't know (or a gift from before effects) plays petals. */
export function giftEffectOf(value: unknown): GiftEffect {
  return isGiftEffect(value) ? value : DEFAULT_GIFT_EFFECT;
}

export type GiftEffectNameKey = `giftEffects.${GiftEffect}`;

/** The translation key of an effect's name ("Flower petals"). */
export function giftEffectNameKey(effect: GiftEffect): GiftEffectNameKey {
  return `giftEffects.${effect}`;
}

/**
 * Emoji offered in the panel beside the message field: faces and gestures first, then travel.
 * Only emoji that older Android versions draw (Emoji 12 or earlier). Any emoji can still be typed
 * from the keyboard.
 */
export const PANEL_EMOJI = [
  '😀',
  '😂',
  '😁',
  '😊',
  '😍',
  '🥰',
  '😘',
  '😎',
  '🤩',
  '🥳',
  '😮',
  '🤔',
  '😴',
  '😢',
  '😅',
  '🙃',
  '👍',
  '👏',
  '🙌',
  '🙏',
  '👋',
  '🤝',
  '💪',
  '✌️',
  '❤️',
  '🧡',
  '💛',
  '💚',
  '💙',
  '💜',
  '✨',
  '🔥',
  '🎉',
  '💯',
  '✈️',
  '🧳',
  '🗺️',
  '📍',
  '🏖️',
  '⛰️',
  '🏕️',
  '🌍',
  '🌅',
  '🌴',
  '📸',
  '🚆',
  '🚗',
  '⛵',
  '☕',
  '🍕',
  '🍜',
  '🍦',
  '🍹',
  '🥐',
  '🌮',
  '🍷',
] as const;
