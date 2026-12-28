import Ionicons from '@expo/vector-icons/Ionicons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ApiProblem, getApiClient } from '@/api';
import { Button, Notice, SwitchRow, TextField } from '@/components/Form';
import {
  badgeKey,
  CHALLENGE_KINDS,
  type ChallengeKind,
  challengeKeys,
  createChallenge,
  defaultMethod,
  type FulfillmentOwner,
  getManagerView,
  isChoiceKind,
  type NewChallenge,
  type NewReward,
  REVIEWED_REWARDS,
  type RewardType,
  updateChallenge,
  type ValidationMethod,
  type WinnerPolicy,
  type ChallengeManagerView,
  type ChallengeRewardDetail,
} from '@/features/challenges/api';
import {
  buildContent,
  type DraftItem,
  type DraftQuestion,
  draftContent,
  ItemsEditor,
  KIND_ICONS,
  QuestionsEditor,
} from '@/features/challenges/ContentEditor';
import { useServerFlags } from '@/features/flags/serverFlags';
import { pickPhotos, UnsupportedPhotoError, uploadPhoto } from '@/features/media/upload';
import { fetchWallet, formatCoins, walletKeys } from '@/features/wallet/api';
import { useAppTheme } from '@/theme/useAppTheme';

const DURATIONS = [1, 3, 7] as const;
const POLICIES: readonly WinnerPolicy[] = [
  'first_correct',
  'first_n_correct',
  'all_correct',
  'admin_selects',
];
/** Policies with a set number of winners (`max_winners`). */
const COUNTED: readonly WinnerPolicy[] = ['first_n_correct', 'admin_selects'];
const METHODS: readonly ValidationMethod[] = ['exact', 'ai_assisted', 'admin_review'];
const REWARD_TYPES: readonly RewardType[] = [
  'badge',
  'achievement',
  'discount_code',
  'promotional',
];
const DELIVERERS = ['group_admin', 'sponsor'] as const satisfies readonly FulfillmentOwner[];
const MAX_HINTS = 10;
const START_DELAY_MS = 2 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** SCR-087 New challenge (BL-5.08; CHAL-001, CHAL-002, CHAL-006, CHAL-012, CHAL-013, CHAL-017):
 * one of five games (riddle, trivia, quiz, photo, scavenger hunt) with a picture, its own content
 * (accepted answers, questions with the right options, or items to photograph; never shown to
 * members), how entries are judged, hints, a prize, rules and a reward (badge, achievement,
 * discount code or promotion).
 * It is saved as a draft; organizers publish it from the challenge screen. Cash prizes, raffles
 * and paid entry are refused by the server; discount and promotional rewards are reviewed by the
 * platform first, and their codes are only ever shown to the winner. While coins are on, a draft
 * may carry a coin prize: taken from the publisher's coins at publish and split between the
 * winners (ADR-0042). */
export default function NewChallengeScreen() {
  const { groupId, edit } = useLocalSearchParams<{ groupId: string; edit?: string }>();
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const key = useRef(getApiClient().newIdempotencyKey());
  const [kind, setKind] = useState<ChallengeKind>('riddle');
  const [questions, setQuestions] = useState<DraftQuestion[]>([]);
  const [items, setItems] = useState<DraftItem[]>([]);
  const [passMark, setPassMark] = useState('');
  // Editing a draft sends its questions or items only when they were changed.
  const [contentTouched, setContentTouched] = useState(false);
  const [maxWinners, setMaxWinners] = useState('3');
  const [title, setTitle] = useState('');
  const [riddle, setRiddle] = useState('');
  const [answers, setAnswers] = useState('');
  const [hints, setHints] = useState<string[]>(['']);
  const [method, setMethod] = useState<ValidationMethod>('exact');
  const [prize, setPrize] = useState('');
  const [coinPrize, setCoinPrize] = useState('');
  // Editing a draft sends its coin prize only when it was changed.
  const [coinPrizeTouched, setCoinPrizeTouched] = useState(false);
  const [rules, setRules] = useState('');
  const [media, setMedia] = useState<{ id: string; uri: string | null } | null>(null);
  const [mediaBusy, setMediaBusy] = useState(false);
  const [mediaProblem, setMediaProblem] = useState<string | null>(null);
  const [rewardType, setRewardType] = useState<RewardType>('badge');
  const [rewardDescription, setRewardDescription] = useState('');
  const [sponsor, setSponsor] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [eligibility, setEligibility] = useState('');
  const [terms, setTerms] = useState('');
  const [deliverer, setDeliverer] = useState<FulfillmentOwner>('group_admin');
  const [days, setDays] = useState<(typeof DURATIONS)[number]>(1);
  const [policy, setPolicy] = useState<WinnerPolicy>('first_correct');
  const [attempts, setAttempts] = useState('3');
  const [teams, setTeams] = useState(false);
  const [badge, setBadge] = useState('');
  const editing = Boolean(edit);
  const draft = useQuery({
    queryKey: challengeKeys.manage(edit ?? ''),
    queryFn: () => getManagerView(getApiClient(), edit!),
    enabled: editing,
  });
  const loaded = draft.data;
  const isOn = useServerFlags();
  // The coin prize can only change on a draft; the server takes it at publish.
  const offerCoinPrize = isOn('coins') && (!editing || loaded?.status === 'draft');
  const wallet = useQuery({
    queryKey: walletKeys.wallet,
    queryFn: () => fetchWallet(getApiClient()),
    enabled: offerCoinPrize,
  });
  const prizeRange = wallet.data?.prices;
  // Fill the form once per loaded draft (adjusting state while rendering, not in an effect).
  const [prefilled, setPrefilled] = useState<string | null>(null);
  if (loaded && prefilled !== loaded.id) {
    setPrefilled(loaded.id);
    setKind(loaded.kind);
    const saved = draftContent(loaded.kind, loaded.content);
    setQuestions(saved.questions);
    setItems(saved.items);
    setPassMark(saved.passMark);
    setContentTouched(false);
    setMaxWinners(String(loaded.max_winners));
    setTitle(loaded.title);
    setRiddle(loaded.description);
    setAttempts(String(loaded.max_attempts));
    setPrize(loaded.prize_description ?? '');
    setCoinPrize(loaded.coin_prize ? String(loaded.coin_prize) : '');
    setCoinPrizeTouched(false);
    setRules(loaded.participation_rules ?? '');
    setMedia(loaded.media ? { id: loaded.media.id, uri: loaded.media.url ?? null } : null);
    setPolicy(loaded.winner_policy);
    const span = (Date.parse(loaded.ends_at) - Date.parse(loaded.starts_at)) / DAY_MS;
    setDays(DURATIONS.reduce((best, d) => (Math.abs(d - span) < Math.abs(best - span) ? d : best)));
    setMethod(loaded.validation_method);
    const loadedHints = loadedHintBodies(loaded);
    setHints(loadedHints.length ? loadedHints : ['']);
    const first = loaded.reward_details?.[0];
    if (first) {
      setRewardType(first.reward_type);
      setBadge(first.title);
      setRewardDescription(first.description ?? '');
      setSponsor(first.sponsor_name ?? '');
      setQuantity(String(first.quantity));
      setEligibility(first.eligibility_rules ?? '');
      setTerms(first.terms_url ?? '');
      setDeliverer(first.fulfillment_owner);
    }
  }
  // The form edits one reward; a draft with more (made elsewhere) keeps its rewards untouched.
  const rewardsEditable = !editing || (loaded?.reward_details ?? []).length <= 1;

  const hintBodies = hints
    .map((body) => body.trim())
    .filter(Boolean)
    .slice(0, MAX_HINTS);
  const accepted = answers
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const reviewed = REVIEWED_REWARDS.includes(rewardType);
  const riddleKind = kind === 'riddle';
  const judging: ValidationMethod = riddleKind ? method : defaultMethod(kind);
  const content = riddleKind ? null : buildContent(kind, questions, items, passMark);
  const coinPrizeText = coinPrize.trim();
  const coinPrizeValue = /^\d+$/.test(coinPrizeText) ? Number.parseInt(coinPrizeText, 10) : null;
  const coinPrizeValid =
    coinPrizeText === '' ||
    (coinPrizeValue !== null &&
      coinPrizeValue >= (prizeRange?.prize_min ?? 1) &&
      (prizeRange === undefined || coinPrizeValue <= prizeRange.prize_max));
  const winnerCount = Math.min(50, Math.max(1, Number.parseInt(maxWinners, 10) || 1));
  const counted = COUNTED.includes(policy);
  const chooseKind = (next: ChallengeKind) => {
    setKind(next);
    const fresh = draftContent(next);
    setQuestions(fresh.questions);
    setItems(fresh.items);
    setPassMark(fresh.passMark);
  };
  const editQuestions = (next: DraftQuestion[]) => {
    setQuestions(next);
    setContentTouched(true);
  };
  const editItems = (next: DraftItem[]) => {
    setItems(next);
    setContentTouched(true);
  };
  const reward = (): NewReward | null => {
    const name = badge.trim();
    if (name.length < 2) return null;
    if (rewardType === 'badge') {
      return {
        reward_type: 'badge',
        title: name,
        badge_key: badgeKey(name),
        quantity: policy === 'first_correct' ? 1 : counted ? winnerCount : 50,
        fulfillment_owner: 'platform',
      };
    }
    return {
      reward_type: rewardType,
      title: name,
      quantity: Math.min(100, Math.max(1, Number.parseInt(quantity, 10) || 1)),
      fulfillment_owner: reviewed ? deliverer : 'platform',
      ...(rewardDescription.trim() ? { description: rewardDescription.trim() } : {}),
      ...(reviewed && sponsor.trim() ? { sponsor_name: sponsor.trim() } : {}),
      ...(reviewed && eligibility.trim() ? { eligibility_rules: eligibility.trim() } : {}),
      ...(reviewed && terms.trim() ? { terms_url: terms.trim() } : {}),
    };
  };
  const chooseMedia = async () => {
    setMediaProblem(null);
    try {
      const [photo] = await pickPhotos(1);
      if (!photo) return;
      setMediaBusy(true);
      const mediaId = await uploadPhoto(getApiClient(), photo, 'challenge');
      setMedia({ id: mediaId, uri: photo.uri });
    } catch (problem) {
      setMediaProblem(
        problem instanceof UnsupportedPhotoError
          ? t('compose.photoUnsupported')
          : t('compose.uploadFailed'),
      );
    } finally {
      setMediaBusy(false);
    }
  };
  const create = useMutation({
    mutationFn: () => {
      const starts = new Date(Date.now() + START_DELAY_MS);
      const prizeReward = reward();
      const body: NewChallenge = {
        kind,
        title: title.trim(),
        description: riddle.trim(),
        ...(media ? { media_id: media.id } : {}),
        ...(content ? { content } : {}),
        solving_mode: teams ? 'team' : 'individual',
        validation_method: judging,
        ...(riddleKind && accepted.length ? { accepted_answers: accepted.slice(0, 20) } : {}),
        hints: hintBodies.map((body) => ({ body })),
        starts_at: starts.toISOString(),
        ends_at: new Date(starts.getTime() + days * DAY_MS).toISOString(),
        max_attempts: Math.min(20, Math.max(1, Number.parseInt(attempts, 10) || 3)),
        winner_policy: policy,
        ...(counted ? { max_winners: winnerCount } : {}),
        ...(prize.trim() ? { prize_description: prize.trim() } : {}),
        ...(offerCoinPrize && coinPrizeValue ? { coin_prize: coinPrizeValue } : {}),
        ...(rules.trim() ? { participation_rules: rules.trim() } : {}),
        rewards: prizeReward ? [prizeReward] : [],
      };
      return createChallenge(getApiClient(), groupId, key.current, body);
    },
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: challengeKeys.group(groupId) });
      router.replace({ pathname: '/challenges/[id]', params: { id: created.id } });
    },
  });
  const save = useMutation({
    mutationFn: () => {
      const current = loaded!;
      // A draft whose start has passed starts again shortly after it is saved.
      const startsAt = Math.max(Date.parse(current.starts_at), Date.now() + START_DELAY_MS);
      const prizeReward = reward();
      const hintsChanged = hintBodies.join('\n') !== loadedHintBodies(current).join('\n');
      const rewardChanged =
        rewardsEditable && !sameReward(prizeReward, current.reward_details?.[0] ?? null);
      return updateChallenge(getApiClient(), current.id, current.version, {
        title: title.trim(),
        description: riddle.trim(),
        starts_at: new Date(startsAt).toISOString(),
        ends_at: new Date(startsAt + days * DAY_MS).toISOString(),
        max_attempts: Math.min(20, Math.max(1, Number.parseInt(attempts, 10) || 3)),
        winner_policy: policy,
        ...(counted && winnerCount !== current.max_winners ? { max_winners: winnerCount } : {}),
        ...(riddleKind && accepted.length ? { accepted_answers: accepted.slice(0, 20) } : {}),
        ...(content && contentTouched ? { content } : {}),
        ...((media?.id ?? null) !== (current.media?.id ?? null)
          ? { media_id: media?.id ?? null }
          : {}),
        ...((prize.trim() || null) !== current.prize_description
          ? { prize_description: prize.trim() || null }
          : {}),
        ...(offerCoinPrize && coinPrizeTouched && coinPrizeValue !== (current.coin_prize ?? null)
          ? { coin_prize: coinPrizeValue }
          : {}),
        ...((rules.trim() || null) !== current.participation_rules
          ? { participation_rules: rules.trim() || null }
          : {}),
        ...(judging !== current.validation_method ? { validation_method: judging } : {}),
        ...(hintsChanged ? { hints: hintBodies.map((body) => ({ body })) } : {}),
        ...(rewardChanged ? { rewards: prizeReward ? [prizeReward] : [] } : {}),
      });
    },
    onSuccess: (updated) => {
      void queryClient.invalidateQueries({ queryKey: challengeKeys.detail(updated.id) });
      void queryClient.invalidateQueries({ queryKey: challengeKeys.manage(updated.id) });
      void queryClient.invalidateQueries({ queryKey: challengeKeys.group(groupId) });
      router.replace({ pathname: '/challenges/[id]', params: { id: updated.id } });
    },
  });
  const failure = editing ? save.error : create.error;
  const code = failure instanceof ApiProblem ? failure.code : null;
  const error =
    code === 'entitlement_required'
      ? t('challenges.premiumNote')
      : code === 'reward_not_permitted'
        ? t('challenges.prizeNotAllowed')
        : code === 'validation_failed'
          ? t('challenges.invalid')
          : code === 'precondition_failed'
            ? t('challenges.form.stale')
            : code === 'challenge_locked'
              ? t('challenges.form.locked')
              : failure
                ? t('user.actionFailed')
                : null;
  // Exact and AI-assisted judging compare with the accepted answers; admin review may skip them.
  const needsAnswers = riddleKind && method !== 'admin_review';
  // A reopened draft keeps its questions or items until they are edited.
  const contentValid = riddleKind || content !== null || (editing && !contentTouched);
  const rewardValid = !reviewed || badge.trim() === '' || eligibility.trim().length > 0;
  // A draft keeps the answers it has unless new ones are typed.
  const hasAnswers = accepted.length > 0 || (editing && (loaded?.answer_count ?? 0) > 0);
  const valid =
    title.trim().length >= 3 &&
    riddle.trim().length >= 10 &&
    !mediaBusy &&
    (!editing || loaded !== undefined) &&
    (!needsAnswers || hasAnswers) &&
    contentValid &&
    (!counted || Number.parseInt(maxWinners, 10) >= 1) &&
    (!offerCoinPrize || coinPrizeValid) &&
    (!rewardsEditable || rewardValid);
  // Why the button is still off, in form order, so it never just looks broken.
  const missing = [
    title.trim().length < 3 &&
      t('challenges.form.missing.title', { field: t('challenges.form.title') }),
    riddle.trim().length < 10 &&
      t('challenges.form.missing.describe', { field: t(`challenges.editor.describe.${kind}`) }),
    needsAnswers &&
      !hasAnswers &&
      t('challenges.form.missing.answers', { field: t('challenges.form.answers') }),
    !contentValid &&
      t(
        kind === 'scavenger_hunt'
          ? 'challenges.form.missing.items'
          : 'challenges.form.missing.questions',
      ),
    counted &&
      !(Number.parseInt(maxWinners, 10) >= 1) &&
      t('challenges.form.missing.winners', { field: t('challenges.form.maxWinners') }),
    offerCoinPrize &&
      !coinPrizeValid &&
      t('challenges.form.missing.coinPrize', { field: t('coins.prize.label') }),
    rewardsEditable &&
      !rewardValid &&
      t('challenges.form.missing.eligibility', { field: t('challenges.form.eligibility') }),
  ].filter((line): line is string => typeof line === 'string');

  const chip = (selected: boolean) => [
    styles.chip,
    {
      borderColor: selected ? theme.colors.primary : theme.colors.divider,
      backgroundColor: selected ? theme.colors.primary : 'transparent',
    },
  ];
  const chipText = (selected: boolean) => [
    theme.typography.label,
    { color: selected ? theme.colors.onPrimary : theme.colors.textPrimary },
  ];

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen
        options={{
          headerShown: true,
          title: editing
            ? loaded && loaded.status !== 'draft'
              ? t('challenges.form.editPublished')
              : t('challenges.form.edit')
            : t('challenges.new'),
        }}
      />
      <ScrollView contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}>
        <Text style={[theme.typography.label, { color: theme.colors.textPrimary }]}>
          {t('challenges.form.kind')}
        </Text>
        <View style={styles.row}>
          {(editing ? [kind] : CHALLENGE_KINDS).map((value) => (
            <Pressable
              key={value}
              accessibilityRole="radio"
              accessibilityState={{ selected: kind === value, disabled: editing }}
              onPress={() => (editing ? undefined : chooseKind(value))}
              style={[chip(kind === value), styles.kindChip]}
              testID={`new-challenge-kind-${value}`}
            >
              <Ionicons
                name={KIND_ICONS[value]}
                size={16}
                color={kind === value ? theme.colors.onPrimary : theme.colors.textPrimary}
              />
              <Text style={chipText(kind === value)}>{t(`challenges.kinds.${value}`)}</Text>
            </Pressable>
          ))}
        </View>
        <Text
          style={[theme.typography.caption, { color: theme.colors.textSecondary }]}
          testID="new-challenge-kind-help"
        >
          {t(`challenges.kindHelp.${kind}`)}
        </Text>
        <TextField
          label={t('challenges.form.title')}
          value={title}
          onChangeText={setTitle}
          maxLength={100}
          testID="new-challenge-title"
        />
        <TextField
          label={t(`challenges.editor.describe.${kind}`)}
          value={riddle}
          onChangeText={setRiddle}
          maxLength={4000}
          multiline
          testID="new-challenge-riddle"
        />
        <View style={{ gap: theme.spacing[2] }}>
          <Text style={[theme.typography.label, { color: theme.colors.textPrimary }]}>
            {t('challenges.form.picture')}
          </Text>
          {media?.uri ? (
            <Image
              source={{ uri: media.uri }}
              style={[styles.picture, { borderRadius: theme.radii.md }]}
              accessibilityIgnoresInvertColors
              accessibilityLabel={t('challenges.form.picturePreview')}
              testID="new-challenge-picture-preview"
            />
          ) : null}
          <View style={styles.row}>
            <Button
              label={media ? t('challenges.form.changePicture') : t('challenges.form.addPicture')}
              variant="secondary"
              icon="image-outline"
              onPress={() => void chooseMedia()}
              busy={mediaBusy}
              testID="new-challenge-picture"
            />
            {media ? (
              <Button
                label={t('challenges.form.removePicture')}
                variant="ghost"
                onPress={() => setMedia(null)}
                testID="new-challenge-picture-remove"
              />
            ) : null}
          </View>
          {mediaProblem ? <Notice tone="error">{mediaProblem}</Notice> : null}
        </View>
        {kind === 'trivia' || kind === 'quiz' ? (
          <QuestionsEditor
            kind={kind}
            questions={questions}
            onChange={editQuestions}
            passMark={passMark}
            onPassMark={(value) => {
              setPassMark(value);
              setContentTouched(true);
            }}
            keyUnknown={editing && isChoiceKind(kind) && !contentTouched}
          />
        ) : null}
        {kind === 'scavenger_hunt' ? <ItemsEditor items={items} onChange={editItems} /> : null}
        {riddleKind ? (
          <Text style={[theme.typography.label, { color: theme.colors.textPrimary }]}>
            {t('challenges.form.method')}
          </Text>
        ) : null}
        <View style={styles.row}>
          {(riddleKind ? METHODS : []).map((value) => (
            <Pressable
              key={value}
              accessibilityRole="radio"
              accessibilityState={{ selected: method === value }}
              onPress={() => setMethod(value)}
              style={chip(method === value)}
              testID={`new-challenge-method-${value}`}
            >
              <Text style={chipText(method === value)}>{t(`challenges.methods.${value}`)}</Text>
            </Pressable>
          ))}
        </View>
        <Text
          style={[theme.typography.caption, { color: theme.colors.textSecondary }]}
          testID="new-challenge-method-help"
        >
          {riddleKind ? t(`challenges.methodHelp.${method}`) : t(`challenges.kindJudging.${kind}`)}
        </Text>
        {riddleKind ? (
          <TextField
            label={
              needsAnswers || editing
                ? t('challenges.form.answers')
                : t('challenges.form.answersOptional')
            }
            hint={
              editing
                ? t('challenges.form.answersKeep', { count: loaded?.answer_count ?? 0 })
                : t('challenges.form.answersHint')
            }
            value={answers}
            onChangeText={setAnswers}
            multiline
            autoCorrect={false}
            testID="new-challenge-answers"
          />
        ) : null}
        <View style={{ gap: theme.spacing[2] }}>
          {hints.map((value, index) => (
            <TextField
              key={index}
              label={t('challenges.form.hintNumber', { number: index + 1 })}
              value={value}
              onChangeText={(text) =>
                setHints((all) => all.map((old, at) => (at === index ? text : old)))
              }
              maxLength={500}
              testID={`new-challenge-hint-${index}`}
            />
          ))}
          {hints.length < MAX_HINTS ? (
            <Button
              label={t('challenges.form.addHint')}
              variant="ghost"
              icon="add"
              onPress={() => setHints((all) => [...all, ''])}
              disabled={hints.at(-1)?.trim() === ''}
              testID="new-challenge-add-hint"
            />
          ) : null}
        </View>
        <Text style={[theme.typography.label, { color: theme.colors.textPrimary }]}>
          {t('challenges.form.duration')}
        </Text>
        <View style={styles.row}>
          {DURATIONS.map((value) => (
            <Pressable
              key={value}
              accessibilityRole="button"
              accessibilityState={{ selected: days === value }}
              onPress={() => setDays(value)}
              style={chip(days === value)}
              testID={`new-challenge-days-${value}`}
            >
              <Text style={chipText(days === value)}>
                {t('challenges.form.days', { count: value })}
              </Text>
            </Pressable>
          ))}
        </View>
        <Text style={[theme.typography.label, { color: theme.colors.textPrimary }]}>
          {t('challenges.form.winners')}
        </Text>
        <View style={styles.row}>
          {POLICIES.map((value) => (
            <Pressable
              key={value}
              accessibilityRole="button"
              accessibilityState={{ selected: policy === value }}
              onPress={() => setPolicy(value)}
              style={chip(policy === value)}
              testID={`new-challenge-policy-${value}`}
            >
              <Text style={chipText(policy === value)}>{t(`challenges.policies.${value}`)}</Text>
            </Pressable>
          ))}
        </View>
        {counted ? (
          <TextField
            label={t('challenges.form.maxWinners')}
            value={maxWinners}
            onChangeText={setMaxWinners}
            keyboardType="number-pad"
            testID="new-challenge-max-winners"
          />
        ) : null}
        <TextField
          label={t('challenges.form.attempts')}
          value={attempts}
          onChangeText={setAttempts}
          keyboardType="number-pad"
          testID="new-challenge-attempts"
        />
        <TextField
          label={t('challenges.form.prize')}
          hint={t('challenges.form.prizeHint')}
          value={prize}
          onChangeText={setPrize}
          maxLength={500}
          testID="new-challenge-prize"
        />
        {offerCoinPrize ? (
          <>
            <TextField
              label={t('coins.prize.label')}
              hint={t('coins.prize.hint')}
              value={coinPrize}
              onChangeText={(text) => {
                setCoinPrize(text);
                setCoinPrizeTouched(true);
              }}
              keyboardType="number-pad"
              maxLength={7}
              testID="new-challenge-coin-prize"
            />
            {coinPrizeValid ? null : (
              <Text
                style={[theme.typography.caption, { color: theme.colors.danger }]}
                testID="new-challenge-coin-prize-invalid"
              >
                {prizeRange
                  ? t('coins.prize.range', {
                      min: formatCoins(prizeRange.prize_min, i18n.language),
                      max: formatCoins(prizeRange.prize_max, i18n.language),
                    })
                  : t('coins.prize.whole')}
              </Text>
            )}
          </>
        ) : null}
        <TextField
          label={t('challenges.form.rules')}
          value={rules}
          onChangeText={setRules}
          maxLength={2000}
          multiline
          testID="new-challenge-rules"
        />
        {editing ? null : (
          <SwitchRow
            label={t('challenges.form.teams')}
            value={teams}
            onValueChange={setTeams}
            testID="new-challenge-teams"
          />
        )}
        {rewardsEditable ? (
          <>
            <Text style={[theme.typography.label, { color: theme.colors.textPrimary }]}>
              {t('challenges.form.rewardType')}
            </Text>
            <View style={styles.row}>
              {REWARD_TYPES.map((value) => (
                <Pressable
                  key={value}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: rewardType === value }}
                  onPress={() => setRewardType(value)}
                  style={chip(rewardType === value)}
                  testID={`new-challenge-reward-${value}`}
                >
                  <Text style={chipText(rewardType === value)}>
                    {t(`challenges.rewardTypes.${value}`)}
                  </Text>
                </Pressable>
              ))}
            </View>
            <TextField
              label={
                rewardType === 'badge'
                  ? t('challenges.form.badge')
                  : t('challenges.form.rewardTitle')
              }
              hint={
                rewardType === 'badge'
                  ? t('challenges.form.badgeHint')
                  : reviewed
                    ? t('challenges.form.reviewedHint')
                    : undefined
              }
              value={badge}
              onChangeText={setBadge}
              maxLength={rewardType === 'badge' ? 80 : 100}
              testID="new-challenge-badge"
            />
            {rewardType === 'badge' ? null : (
              <>
                <TextField
                  label={t('challenges.form.rewardDescription')}
                  value={rewardDescription}
                  onChangeText={setRewardDescription}
                  maxLength={500}
                  multiline
                  testID="new-challenge-reward-description"
                />
                <TextField
                  label={t('challenges.form.quantity')}
                  value={quantity}
                  onChangeText={setQuantity}
                  keyboardType="number-pad"
                  testID="new-challenge-reward-quantity"
                />
              </>
            )}
            {reviewed ? (
              <View style={{ gap: theme.spacing[3] }} testID="new-challenge-reviewed">
                <TextField
                  label={t('challenges.form.sponsor')}
                  value={sponsor}
                  onChangeText={setSponsor}
                  maxLength={100}
                  testID="new-challenge-reward-sponsor"
                />
                <TextField
                  label={t('challenges.form.eligibility')}
                  hint={t('challenges.form.eligibilityHint')}
                  value={eligibility}
                  onChangeText={setEligibility}
                  maxLength={2000}
                  multiline
                  testID="new-challenge-reward-eligibility"
                />
                <TextField
                  label={t('challenges.form.terms')}
                  value={terms}
                  onChangeText={setTerms}
                  maxLength={500}
                  autoCapitalize="none"
                  keyboardType="url"
                  testID="new-challenge-reward-terms"
                />
                <Text style={[theme.typography.label, { color: theme.colors.textPrimary }]}>
                  {t('challenges.form.deliveredBy')}
                </Text>
                <View style={styles.row}>
                  {DELIVERERS.map((value) => (
                    <Pressable
                      key={value}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: deliverer === value }}
                      onPress={() => setDeliverer(value)}
                      style={chip(deliverer === value)}
                      testID={`new-challenge-deliverer-${value}`}
                    >
                      <Text style={chipText(deliverer === value)}>
                        {t(`challenges.deliverers.${value}`)}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : null}
          </>
        ) : (
          <Notice tone="info" testID="new-challenge-rewards-kept">
            {t('challenges.form.rewardsKept')}
          </Notice>
        )}
        {error ? <Notice tone="error">{error}</Notice> : null}
        {!valid && missing.length > 0 ? (
          <Notice tone="info" testID="new-challenge-missing">
            {[t('challenges.form.missing.heading'), ...missing.map((line) => `• ${line}`)].join(
              '\n',
            )}
          </Notice>
        ) : null}
        <Button
          label={t('challenges.form.save')}
          onPress={() => (editing ? save.mutate() : create.mutate())}
          disabled={!valid}
          busy={create.isPending || save.isPending}
          testID="new-challenge-save"
        />
      </ScrollView>
    </SafeAreaView>
  );
}

/** A draft's hints in order, as typed. */
function loadedHintBodies(view: ChallengeManagerView): string[] {
  return [...(view.all_hints ?? [])]
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((hint) => hint.body);
}

/** Whether the reward in the form is the one the draft already has (then it is not sent). */
function sameReward(next: NewReward | null, saved: ChallengeRewardDetail | null): boolean {
  if (!next || !saved) return next === null && saved === null;
  return (
    next.reward_type === saved.reward_type &&
    next.title === saved.title &&
    (next.description ?? null) === saved.description &&
    (next.sponsor_name ?? null) === saved.sponsor_name &&
    next.quantity === saved.quantity &&
    (next.eligibility_rules ?? null) === saved.eligibility_rules &&
    (next.terms_url ?? null) === saved.terms_url &&
    next.fulfillment_owner === saved.fulfillment_owner &&
    (next.badge_key ?? null) === (saved.badge?.key ?? null)
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6 },
  kindChip: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  picture: { width: '100%', aspectRatio: 16 / 9 },
});
