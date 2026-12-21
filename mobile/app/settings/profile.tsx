import { Stack, useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getApiClient } from '@/api';
import { describeAuthError } from '@/auth/errors';
import { useSessionStore } from '@/auth/sessionStore';
import { Avatar } from '@/features/feed/PostCard';
import { Button, Notice, TextField } from '@/components/Form';
import { updateProfile } from '@/features/account/api';
import type { UserSummary } from '@/features/feed/types';
import { pickPhotos, uploadPhoto } from '@/features/media/upload';
import { useAppTheme } from '@/theme/useAppTheme';

const BIO_MAX = 300;

/** SCR-101 Edit profile: photo, display name and bio. */
export default function EditProfileScreen() {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const me = useSessionStore((state) => state.me);
  const [displayName, setDisplayName] = useState(me?.profile.display_name ?? '');
  const [bio, setBio] = useState(me?.profile.bio ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoChecking, setPhotoChecking] = useState(false);

  if (!me) return null;
  const avatar = (me.profile.avatar as UserSummary['avatar']) ?? null;

  /** The photo is saved on its own, right after it is picked: nothing else to confirm. */
  async function changePhoto(remove: boolean): Promise<void> {
    setError(null);
    let mediaId: string | null = null;
    if (!remove) {
      const [photo] = await pickPhotos(1);
      if (!photo) return;
      setPhotoBusy(true);
      try {
        mediaId = await uploadPhoto(getApiClient(), photo, 'avatar');
      } catch (caught) {
        setError(describeAuthError(caught, t));
        setPhotoBusy(false);
        return;
      }
    }
    setPhotoBusy(true);
    try {
      const updated = await updateProfile(getApiClient(), { avatar_media_id: mediaId });
      // A new photo is checked before anyone sees it, the owner included.
      setPhotoChecking(mediaId !== null && !updated.profile.avatar);
    } catch (caught) {
      setError(describeAuthError(caught, t));
    } finally {
      setPhotoBusy(false);
    }
  }
  const changed =
    displayName.trim() !== me.profile.display_name || (bio.trim() || null) !== me.profile.bio;

  async function save(): Promise<void> {
    setError(null);
    setBusy(true);
    try {
      await updateProfile(getApiClient(), {
        display_name: displayName.trim(),
        bio: bio.trim() || null,
      });
      router.back();
    } catch (caught) {
      setError(describeAuthError(caught, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: t('account.editProfile') }} />
      <ScrollView
        contentContainerStyle={{ padding: theme.spacing[6], gap: theme.spacing[4] }}
        keyboardShouldPersistTaps="handled"
      >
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
          <View style={[styles.photoActions, { gap: theme.spacing[2] }]}>
            <Button
              label={t(avatar ? 'account.changePhoto' : 'account.addPhoto')}
              variant="secondary"
              icon="camera-outline"
              onPress={() => void changePhoto(false)}
              busy={photoBusy}
              testID="profile-photo-change"
            />
            {avatar && !photoBusy ? (
              <Button
                label={t('account.removePhoto')}
                variant="ghost"
                onPress={() => void changePhoto(true)}
                testID="profile-photo-remove"
              />
            ) : null}
          </View>
        </View>
        {photoChecking ? (
          <Notice tone="info" testID="profile-photo-checking">
            {t('account.photoChecking')}
          </Notice>
        ) : null}
        <TextField
          label={t('account.displayName')}
          value={displayName}
          onChangeText={setDisplayName}
          maxLength={50}
          testID="profile-display-name-input"
        />
        <TextField
          label={t('account.bio')}
          value={bio}
          onChangeText={setBio}
          maxLength={BIO_MAX}
          multiline
          hint={t('account.bioHint', { count: BIO_MAX - bio.length })}
          testID="profile-bio-input"
        />
        {error ? <Notice tone="error">{error}</Notice> : null}
        <Button
          label={t('account.save')}
          onPress={() => void save()}
          busy={busy}
          disabled={!displayName.trim() || !changed}
          testID="profile-save"
        />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  photo: { flexDirection: 'row', alignItems: 'center' },
  photoActions: { flex: 1 },
});
