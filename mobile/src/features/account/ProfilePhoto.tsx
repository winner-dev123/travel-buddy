import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';

import { getApiClient } from '@/api';
import { describeAuthError } from '@/auth/errors';
import type { Me } from '@/auth/types';
import { Button, Notice } from '@/components/Form';
import { Avatar } from '@/features/feed/PostCard';
import type { UserSummary } from '@/features/feed/types';
import { pickPhotos, uploadPhoto } from '@/features/media/upload';
import { useAppTheme } from '@/theme/useAppTheme';

import { updateProfile } from './api';

/**
 * Profile photo with "Add / Change / Remove" (SCR-101, onboarding). The photo is saved on its own,
 * right after it is picked: nothing else to confirm.
 */
export function ProfilePhotoEditor({ me, testID = 'profile-photo' }: { me: Me; testID?: string }) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const avatar = (me.profile.avatar as UserSummary['avatar']) ?? null;

  async function changePhoto(remove: boolean): Promise<void> {
    setError(null);
    let mediaId: string | null = null;
    if (!remove) {
      const [photo] = await pickPhotos(1);
      if (!photo) return;
      setBusy(true);
      try {
        mediaId = await uploadPhoto(getApiClient(), photo, 'avatar');
      } catch (caught) {
        setError(describeAuthError(caught, t));
        setBusy(false);
        return;
      }
    }
    setBusy(true);
    try {
      const updated = await updateProfile(getApiClient(), { avatar_media_id: mediaId });
      // A new photo is checked before anyone sees it, the owner included.
      setChecking(mediaId !== null && !updated.profile.avatar);
    } catch (caught) {
      setError(describeAuthError(caught, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ gap: theme.spacing[3] }}>
      <View style={[styles.photo, { gap: theme.spacing[3] }]}>
        <Avatar
          user={{
            id: me.profile.id,
            handle: me.profile.handle,
            display_name: me.profile.display_name,
            avatar,
          }}
          size={96}
          ring
        />
        <View style={[styles.actions, { gap: theme.spacing[2] }]}>
          <Button
            label={t(avatar ? 'account.changePhoto' : 'account.addPhoto')}
            variant="secondary"
            icon="camera-outline"
            onPress={() => void changePhoto(false)}
            busy={busy}
            testID={`${testID}-change`}
          />
          {avatar && !busy ? (
            <Button
              label={t('account.removePhoto')}
              variant="ghost"
              onPress={() => void changePhoto(true)}
              testID={`${testID}-remove`}
            />
          ) : null}
        </View>
      </View>
      {checking ? (
        <Notice tone="info" testID={`${testID}-checking`}>
          {t('account.photoChecking')}
        </Notice>
      ) : null}
      {error ? (
        <Notice tone="error" testID={`${testID}-error`}>
          {error}
        </Notice>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  photo: { flexDirection: 'row', alignItems: 'center' },
  actions: { flex: 1 },
});
