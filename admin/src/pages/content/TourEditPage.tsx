import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';

import {
  RADIUS_MAX,
  RADIUS_MIN,
  UploadError,
  type AdminAudioTour,
  type AdminTourStop,
  type ContentTier,
  type PlaceSummary,
  type StopAudio,
  type StopInput,
} from '../../api/content';
import { ApiError } from '../../api/http';
import { useSession } from '../../auth/session';
import { Badge, Button, Card, Dialog, Empty, ErrorNotice, Field, Loading } from '../../components/ui';
import { useI18n } from '../../i18n/I18n';
import { Lifecycle } from './Lifecycle';
import {
  ContentStatusBadge,
  MediaStatusBadge,
  ProblemList,
  TierField,
  duration,
  fromLocalInput,
  toLocalInput,
} from './shared';

const PROCESSING = new Set(['pending_upload', 'scanning']);

export function TourEditPage() {
  const { id = '' } = useParams();
  const { t, language } = useI18n();
  const { api } = useSession();
  const queryClient = useQueryClient();
  const tour = useQuery({
    queryKey: ['content', 'tour', id],
    queryFn: () => api.content.tour(id),
    // Freshly uploaded audio is checked in the background: look again until it settles.
    refetchInterval: (query) =>
      query.state.data?.stops.some((s) => s.audio && PROCESSING.has(s.audio.status)) ? 4000 : false,
  });
  // Bumped after every save, so the stop editor starts again from what the server kept.
  const [generation, setGeneration] = useState(0);
  const changed = (item: AdminAudioTour | null) => {
    if (item) queryClient.setQueryData(['content', 'tour', item.id], item);
    setGeneration((g) => g + 1);
    void queryClient.invalidateQueries({ queryKey: ['content', 'tours'] });
  };

  if (tour.isPending) return <Loading />;
  if (tour.isError) return <ErrorNotice error={tour.error} onRetry={() => void tour.refetch()} />;
  const data = tour.data;
  return (
    <>
      <div className="page-head">
        <div>
          <Link to="/content">{t('content.backToList')}</Link>
          <h1>{data.title}</h1>
          <div className="row">
            <ContentStatusBadge status={data.status} />
            <span className="muted">
              {t('content.versionOf', { version: data.version, locale: language(data.locale) })}
            </span>
            <span className="mono muted">{data.slug}</span>
            <span className="muted">{t('content.totalLength', { length: duration(data.total_duration_s) })}</span>
          </div>
        </div>
        <Lifecycle<AdminAudioTour>
          status={data.status}
          listPath="/content"
          detailPath={(next) => `/content/tours/${next}`}
          publish={() => api.content.publishTour(data.id)}
          unpublish={() => api.content.unpublishTour(data.id)}
          newVersion={() => api.content.newTourVersion(data.id)}
          discard={() => api.content.deleteTour(data.id)}
          onChanged={changed}
        />
      </div>
      {data.status !== 'draft' && <div className="notice">{t('content.readOnly')}</div>}
      <TourForm key={`form-${data.id}-${generation}`} tour={data} onSaved={changed} />
      <StopsEditor key={`stops-${data.id}-${generation}`} tour={data} onSaved={changed} />
    </>
  );
}

function TourForm({ tour, onSaved }: { tour: AdminAudioTour; onSaved: (tour: AdminAudioTour) => void }) {
  const { t } = useI18n();
  const { api } = useSession();
  const editable = tour.status === 'draft';
  const [title, setTitle] = useState(tour.title);
  const [description, setDescription] = useState(tour.description);
  const [tier, setTier] = useState<ContentTier>(tour.tier);
  const [productId, setProductId] = useState(tour.product_id ?? '');
  const [guideId, setGuideId] = useState(tour.guide_id ?? '');
  const [license, setLicense] = useState(tour.content_license);
  const [expires, setExpires] = useState(toLocalInput(tour.rights_expire_at));
  const save = useMutation({
    mutationFn: () =>
      api.content.updateTour(tour.id, {
        title: title.trim(),
        description,
        tier,
        product_id: productId.trim() || null,
        guide_id: guideId.trim() || null,
        content_license: license.trim(),
        rights_expire_at: fromLocalInput(expires),
      }),
    onSuccess: onSaved,
  });
  const valid = title.trim().length > 0 && license.trim().length > 0;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (valid && editable) save.mutate();
  };
  return (
    <form onSubmit={submit}>
      <Card title={t('content.details')}>
        <fieldset disabled={!editable} className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
          <Field label={t('content.titleField')}>
            {(props) => (
              <input {...props} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
            )}
          </Field>
          <Field label={t('content.description')} hint={t('content.descriptionHint')}>
            {(props) => (
              <textarea
                {...props}
                rows={3}
                value={description}
                maxLength={2000}
                onChange={(e) => setDescription(e.target.value)}
              />
            )}
          </Field>
          <div className="grid">
            <TierField value={tier} onChange={setTier} />
            <Field label={t('content.productId')} hint={t('content.productHint')}>
              {(props) => <input {...props} value={productId} onChange={(e) => setProductId(e.target.value)} />}
            </Field>
            <Field label={t('content.guideId')} hint={t('content.guideIdHint')}>
              {(props) => <input {...props} value={guideId} onChange={(e) => setGuideId(e.target.value)} />}
            </Field>
            <Field label={t('content.license')} hint={t('content.licenseHint')}>
              {(props) => (
                <input {...props} value={license} maxLength={200} onChange={(e) => setLicense(e.target.value)} />
              )}
            </Field>
            <Field label={t('content.rightsExpire')} hint={t('content.rightsExpireHint')}>
              {(props) => (
                <input {...props} type="datetime-local" value={expires} onChange={(e) => setExpires(e.target.value)} />
              )}
            </Field>
          </div>
          {save.isError && <ErrorNotice error={save.error} />}
          {save.isSuccess && (
            <div className="notice success" role="status">
              {t('common.saved')}
            </div>
          )}
          {editable && (
            <div className="row">
              <Button type="submit" variant="primary" disabled={!valid || save.isPending}>
                {t('content.saveDetails')}
              </Button>
            </div>
          )}
        </fieldset>
      </Card>
    </form>
  );
}

interface DraftStop extends StopInput {
  key: string;
  place: PlaceSummary | null;
}

let draftKey = 0;
const nextKey = () => {
  draftKey += 1;
  return `stop-${draftKey}`;
};

function fromServer(stop: AdminTourStop): DraftStop {
  return {
    key: nextKey(),
    place_id: stop.place_id,
    place: stop.place,
    title: stop.title,
    transcript: stop.transcript,
    audio_media_id: stop.audio?.media_id ?? null,
    trigger_radius_m: stop.trigger_radius_m,
  };
}

function toInput(stop: DraftStop): StopInput {
  return {
    place_id: stop.place_id,
    title: stop.title.trim(),
    transcript: stop.transcript?.trim() ? stop.transcript : null,
    audio_media_id: stop.audio_media_id,
    trigger_radius_m: stop.trigger_radius_m,
  };
}

function radiusOk(value: number): boolean {
  return Number.isInteger(value) && value >= RADIUS_MIN && value <= RADIUS_MAX;
}

function StopsEditor({ tour, onSaved }: { tour: AdminAudioTour; onSaved: (tour: AdminAudioTour) => void }) {
  const { t } = useI18n();
  const { api } = useSession();
  const editable = tour.status === 'draft';
  const [stops, setStops] = useState<DraftStop[]>(() => tour.stops.map(fromServer));
  const [dirty, setDirty] = useState(false);
  const [uploadingFor, setUploadingFor] = useState<string | null>(null);
  // Audio status comes from the latest server copy (it refreshes while files are processed).
  const audioById = new Map<string, StopAudio>();
  for (const stop of tour.stops) if (stop.audio) audioById.set(stop.audio.media_id, stop.audio);

  const save = useMutation({
    mutationFn: (list: DraftStop[]) => api.content.setStops(tour.id, list.map(toInput)),
    onSuccess: (saved) => {
      setDirty(false);
      onSaved(saved);
    },
  });
  const change = (updater: (all: DraftStop[]) => DraftStop[]) => {
    setStops(updater);
    setDirty(true);
  };
  const update = (key: string, changes: Partial<DraftStop>) =>
    change((all) => all.map((s) => (s.key === key ? { ...s, ...changes } : s)));
  const move = (index: number, by: number) =>
    change((all) => {
      const target = index + by;
      if (target < 0 || target >= all.length) return all;
      const copy = [...all];
      [copy[index], copy[target]] = [copy[target]!, copy[index]!];
      return copy;
    });
  const valid = stops.every((s) => s.title.trim() && radiusOk(s.trigger_radius_m));

  return (
    <Card title={t('content.stops')}>
      <p className="muted">{t('content.stopsHelp')}</p>
      {stops.length === 0 && <Empty>{t('content.noStops')}</Empty>}
      {stops.map((stop, index) => {
        const audio = stop.audio_media_id ? (audioById.get(stop.audio_media_id) ?? null) : null;
        return (
          <fieldset
            key={stop.key}
            className="stack card"
            disabled={!editable}
            aria-label={t('content.stopNumber', { number: index + 1 })}
          >
            <div className="row spread">
              <strong>
                {t('content.stopNumber', { number: index + 1 })} ·{' '}
                {stop.place?.name ?? <span className="muted">{t('content.placeGone')}</span>}
              </strong>
              {editable && (
                <div className="row">
                  <Button small variant="quiet" disabled={index === 0} onClick={() => move(index, -1)}>
                    {t('content.moveUp')}
                  </Button>
                  <Button
                    small
                    variant="quiet"
                    disabled={index === stops.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    {t('content.moveDown')}
                  </Button>
                  <Button
                    small
                    variant="danger"
                    onClick={() => change((all) => all.filter((s) => s.key !== stop.key))}
                  >
                    {t('content.remove')}
                  </Button>
                </div>
              )}
            </div>
            <div className="grid">
              <Field label={t('content.stopTitle')}>
                {(props) => (
                  <input
                    {...props}
                    value={stop.title}
                    maxLength={200}
                    onChange={(e) => update(stop.key, { title: e.target.value })}
                  />
                )}
              </Field>
              <Field
                label={t('content.radius')}
                hint={t('content.radiusHint', { min: RADIUS_MIN, max: RADIUS_MAX })}
                error={radiusOk(stop.trigger_radius_m) ? undefined : t('content.radiusInvalid', { min: RADIUS_MIN, max: RADIUS_MAX })}
              >
                {(props) => (
                  <input
                    {...props}
                    type="number"
                    min={RADIUS_MIN}
                    max={RADIUS_MAX}
                    step={5}
                    value={Number.isNaN(stop.trigger_radius_m) ? '' : stop.trigger_radius_m}
                    onChange={(e) => update(stop.key, { trigger_radius_m: e.target.valueAsNumber })}
                  />
                )}
              </Field>
            </div>
            <Field label={t('content.script')} hint={t('content.scriptHint')}>
              {(props) => (
                <textarea
                  {...props}
                  rows={4}
                  value={stop.transcript ?? ''}
                  maxLength={20000}
                  onChange={(e) => update(stop.key, { transcript: e.target.value })}
                />
              )}
            </Field>
            <AudioPanel
              audio={audio}
              pendingId={!audio ? stop.audio_media_id : null}
              editable={editable}
              onUpload={() => setUploadingFor(stop.key)}
              onDetach={() => update(stop.key, { audio_media_id: null })}
            />
          </fieldset>
        );
      })}

      {editable && (
        <AddStop
          destinationId={tour.destination_id}
          onAdd={(place) =>
            change((all) => [
              ...all,
              {
                key: nextKey(),
                place_id: place.id,
                place,
                title: place.name,
                transcript: null,
                audio_media_id: null,
                trigger_radius_m: 50,
              },
            ])
          }
        />
      )}

      {save.isError &&
        (save.error instanceof ApiError && save.error.problemErrors.length > 0 ? (
          <ProblemList error={save.error} />
        ) : (
          <ErrorNotice error={save.error} />
        ))}
      {editable && (
        <div className="row">
          <Button
            variant="primary"
            disabled={!valid || save.isPending || stops.length > 50}
            onClick={() => save.mutate(stops)}
          >
            {t('content.saveStops')}
          </Button>
          {dirty && <Badge tone="warning">{t('content.unsaved')}</Badge>}
        </div>
      )}

      <Dialog open={uploadingFor !== null} title={t('content.uploadAudio')} onClose={() => setUploadingFor(null)}>
        {uploadingFor !== null && (
          <UploadForm
            onCancel={() => setUploadingFor(null)}
            onUploaded={(mediaId) => {
              const next = stops.map((s) => (s.key === uploadingFor ? { ...s, audio_media_id: mediaId } : s));
              setStops(next);
              setUploadingFor(null);
              // The tour shows the file's status only once the stop refers to it: save at once.
              if (next.every((s) => s.title.trim() && radiusOk(s.trigger_radius_m))) save.mutate(next);
              else setDirty(true);
            }}
          />
        )}
      </Dialog>
    </Card>
  );
}

function AudioPanel({
  audio,
  pendingId,
  editable,
  onUpload,
  onDetach,
}: {
  audio: StopAudio | null;
  pendingId: string | null;
  editable: boolean;
  onUpload: () => void;
  onDetach: () => void;
}) {
  const { t, dateTime } = useI18n();
  const { api } = useSession();
  const queryClient = useQueryClient();
  const rights = useMutation({
    mutationFn: ({ mediaId, verified }: { mediaId: string; verified: boolean }) =>
      api.content.setRights(mediaId, { verified }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['content', 'tour'] }),
  });
  return (
    <div className="stack">
      <span className="overline">{t('content.audio')}</span>
      {!audio && !pendingId && <span className="muted">{t('content.noAudio')}</span>}
      {!audio && pendingId && <span className="muted">{t('content.audioUnsaved')}</span>}
      {audio && (
        <div className="stack">
          <div className="row">
            <MediaStatusBadge status={audio.status} />
            {audio.duration_ms !== null && <span>{duration(audio.duration_ms / 1000)}</span>}
            <span className="mono muted">{audio.mime_type}</span>
            {audio.rights_verified_at ? (
              <Badge tone="success">
                {t('content.rightsVerifiedAt', { when: dateTime(audio.rights_verified_at) })}
              </Badge>
            ) : (
              <Badge tone="warning">{t('content.rightsUnverified')}</Badge>
            )}
          </div>
          {audio.attribution && (
            <span className="muted">
              {audio.attribution.text} · {audio.attribution.license}
            </span>
          )}
          {audio.ref?.url && (
            <audio controls preload="none" src={audio.ref.url} aria-label={t('content.listen')} />
          )}
          <div className="row">
            {audio.status === 'ready' && !audio.rights_verified_at && (
              <Button
                small
                variant="primary"
                disabled={rights.isPending}
                onClick={() => rights.mutate({ mediaId: audio.media_id, verified: true })}
              >
                {t('content.verifyRights')}
              </Button>
            )}
            {audio.rights_verified_at && (
              <Button
                small
                variant="danger"
                disabled={rights.isPending}
                onClick={() => {
                  if (window.confirm(t('content.revokeConfirm'))) {
                    rights.mutate({ mediaId: audio.media_id, verified: false });
                  }
                }}
              >
                {t('content.revokeRights')}
              </Button>
            )}
          </div>
          {rights.isError && <ErrorNotice error={rights.error} />}
        </div>
      )}
      {editable && (
        <div className="row">
          <Button small onClick={onUpload}>
            {audio || pendingId ? t('content.replaceAudio') : t('content.uploadAudio')}
          </Button>
          {(audio || pendingId) && (
            <Button small variant="quiet" onClick={onDetach}>
              {t('content.detachAudio')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function AddStop({ destinationId, onAdd }: { destinationId: string; onAdd: (place: PlaceSummary) => void }) {
  const { t } = useI18n();
  const { api } = useSession();
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const results = useQuery({
    queryKey: ['content', 'places', destinationId, q],
    queryFn: () => api.content.places(q, destinationId),
    enabled: q.length >= 2,
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setQ(text.trim());
  };
  return (
    <div className="stack">
      <form className="row" onSubmit={submit}>
        <Field label={t('content.addStop')} hint={t('content.addStopHint')}>
          {(props) => <input {...props} value={text} maxLength={80} onChange={(e) => setText(e.target.value)} />}
        </Field>
        <Button type="submit" disabled={text.trim().length < 2}>
          {t('content.findPlace')}
        </Button>
      </form>
      {results.isFetching && <Loading />}
      {results.isError && <ErrorNotice error={results.error} />}
      {results.data && results.data.data.length === 0 && <Empty>{t('content.noPlaces')}</Empty>}
      {results.data && results.data.data.length > 0 && (
        <ul className="stack" aria-label={t('content.placeResults')}>
          {results.data.data.map((place) => (
            <li key={place.id} className="row">
              <Button
                small
                onClick={() => {
                  onAdd(place);
                  setQ('');
                  setText('');
                }}
              >
                {t('content.addPlace', { name: place.name })}
              </Button>
              <span className="muted">{place.category}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function UploadForm({ onCancel, onUploaded }: { onCancel: () => void; onUploaded: (mediaId: string) => void }) {
  const { t } = useI18n();
  const { api } = useSession();
  const [file, setFile] = useState<File | null>(null);
  const [credit, setCredit] = useState('');
  const [license, setLicense] = useState('');
  const [url, setUrl] = useState('');
  const upload = useMutation({
    mutationFn: () =>
      api.content.uploadAudio(file!, { text: credit.trim(), license: license.trim(), url: url.trim() || null }),
    onSuccess: onUploaded,
  });
  const urlOk = !url.trim() || /^https?:\/\/\S+$/.test(url.trim());
  const valid = file !== null && credit.trim().length > 0 && license.trim().length > 0 && urlOk;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (valid) upload.mutate();
  };
  const uploadProblem =
    upload.error instanceof UploadError
      ? t(
          upload.error.message === 'unsupported_type'
            ? 'content.uploadType'
            : upload.error.message === 'too_large'
              ? 'content.uploadTooLarge'
              : 'content.uploadFailed',
        )
      : null;
  return (
    <form className="stack" onSubmit={submit}>
      <p className="muted">{t('content.uploadHelp')}</p>
      <Field label={t('content.audioFile')}>
        {(props) => (
          <input
            {...props}
            type="file"
            accept="audio/mpeg,audio/mp4,audio/x-m4a,.mp3,.m4a"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        )}
      </Field>
      <Field label={t('content.credit')} hint={t('content.creditHint')}>
        {(props) => <input {...props} value={credit} maxLength={300} onChange={(e) => setCredit(e.target.value)} />}
      </Field>
      <Field label={t('content.creditLicense')}>
        {(props) => <input {...props} value={license} maxLength={100} onChange={(e) => setLicense(e.target.value)} />}
      </Field>
      <Field label={t('content.creditUrl')} error={urlOk ? undefined : t('content.creditUrlInvalid')}>
        {(props) => <input {...props} value={url} maxLength={2000} onChange={(e) => setUrl(e.target.value)} />}
      </Field>
      {uploadProblem && (
        <div className="notice danger" role="alert">
          {uploadProblem}
        </div>
      )}
      {upload.isError && !uploadProblem && <ErrorNotice error={upload.error} />}
      <div className="dialog-actions">
        <Button onClick={onCancel}>{t('common.cancel')}</Button>
        <Button type="submit" variant="primary" disabled={!valid || upload.isPending}>
          {upload.isPending ? t('content.uploading') : t('content.upload')}
        </Button>
      </div>
    </form>
  );
}
