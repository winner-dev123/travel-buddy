import type { ContentStatus, ContentTier, MediaStatus } from '../../api/content';
import { CONTENT_TIERS } from '../../api/content';
import { ApiError } from '../../api/http';
import { Badge, Field, type Tone } from '../../components/ui';
import type { MessageKey } from '../../i18n/en';
import { useI18n } from '../../i18n/I18n';

const STATUS_TONE: Record<ContentStatus, Tone> = { draft: 'info', published: 'success', retired: 'neutral' };

export function ContentStatusBadge({ status }: { status: ContentStatus }) {
  const { t } = useI18n();
  return <Badge tone={STATUS_TONE[status]}>{t(`contentStatus.${status}`)}</Badge>;
}

const MEDIA_TONE: Record<MediaStatus, Tone> = {
  pending_upload: 'warning',
  scanning: 'info',
  ready: 'success',
  rejected: 'danger',
  deleted: 'neutral',
};

export function MediaStatusBadge({ status }: { status: MediaStatus }) {
  const { t } = useI18n();
  return <Badge tone={MEDIA_TONE[status]}>{t(`mediaStatus.${status}`)}</Badge>;
}

/** "4:05" from seconds. */
export function duration(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** An ISO timestamp as a `datetime-local` value (local time), or ''. */
export function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** A `datetime-local` value as an ISO timestamp, or null when empty. */
export function fromLocalInput(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function TierField({
  value,
  disabled,
  onChange,
}: {
  value: ContentTier;
  disabled?: boolean;
  onChange: (tier: ContentTier) => void;
}) {
  const { t } = useI18n();
  return (
    <Field label={t('content.tier')} hint={t('content.tierHint')}>
      {(props) => (
        <select
          {...props}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value as ContentTier)}
        >
          {CONTENT_TIERS.map((tier) => (
            <option key={tier} value={tier}>
              {t(`contentTier.${tier}`)}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

const PROBLEMS: Record<string, MessageKey> = {
  summary_required: 'content.problem.summary_required',
  description_required: 'content.problem.description_required',
  sections_required: 'content.problem.sections_required',
  stops_required: 'content.problem.stops_required',
  audio_missing: 'content.problem.audio_missing',
  audio_not_ready: 'content.problem.audio_not_ready',
  rights_not_verified: 'content.problem.rights_not_verified',
  rights_expired: 'content.problem.rights_expired',
  unknown_place: 'content.problem.unknown_place',
  product_required: 'content.problem.product_required',
  not_editorial_audio: 'content.problem.not_editorial_audio',
};

/** Where a problem is: "Stop 3" for `stops/2`, otherwise the field name. */
function where(field: string, t: ReturnType<typeof useI18n>['t']): string {
  const stop = /^\/?stops\/(\d+)/.exec(field);
  if (stop) return t('content.stopNumber', { number: Number(stop[1]) + 1 });
  const section = /^\/?sections\/(\d+)/.exec(field);
  if (section) return t('content.sectionNumber', { number: Number(section[1]) + 1 });
  return field.replace(/^\//, '');
}

/**
 * What blocks publishing (or saving), one line per problem from the API's `errors[]`. Returns null
 * for errors without a list; the caller shows those with `ErrorNotice`.
 */
export function ProblemList({ error }: { error: unknown }) {
  const { t } = useI18n();
  if (!(error instanceof ApiError) || error.problemErrors.length === 0) return null;
  return (
    <div className="notice danger" role="alert">
      <strong>{t('content.problems')}</strong>
      <ul>
        {error.problemErrors.map((problem, index) => {
          const known = PROBLEMS[problem.code];
          const label = problem.field ? where(problem.field, t) : '';
          return (
            <li key={`${problem.field}-${problem.code}-${index}`}>
              {label && <strong>{label}: </strong>}
              {known ? t(known) : problem.message || problem.code}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
