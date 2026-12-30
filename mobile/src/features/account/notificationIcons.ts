import type Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';

type IoniconName = ComponentProps<typeof Ionicons>['name'];

/** One gold line icon per kind of notification; anything new falls back to the bell. */
export const NOTIFICATION_ICONS: Record<string, IoniconName> = {
  connection_request: 'people-outline',
  connection_accepted: 'people-outline',
  new_message: 'chatbubble-ellipses-outline',
  group_invitation: 'people-circle-outline',
  group_announcement: 'megaphone-outline',
  group_join_request: 'person-add-outline',
  challenge_started: 'trophy-outline',
  challenge_result: 'trophy-outline',
  voice_room_started: 'mic-outline',
  coins_received: 'wallet-outline',
  post_reaction: 'heart-outline',
  post_comment: 'chatbubble-outline',
  new_follower: 'person-add-outline',
  follow_request: 'person-add-outline',
  moderation_notice: 'shield-checkmark-outline',
  subscription_notice: 'diamond-outline',
  ai_generation_ready: 'sparkles-outline',
  data_export_ready: 'download-outline',
  provider_invitation: 'compass-outline',
  provider_application: 'compass-outline',
  provider_inquiry: 'mail-outline',
  provider_inquiry_update: 'mail-outline',
  provider_review: 'star-outline',
};

export function notificationIcon(type: string): IoniconName {
  return NOTIFICATION_ICONS[type] ?? 'notifications-outline';
}
