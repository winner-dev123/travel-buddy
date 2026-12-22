'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Alert, Card, Switch } from '@travelbuddy/ui';
import { useViewer } from '@/features/shell/viewer-context';
import { browserApi } from '@/lib/api-browser';
import { disablePush, enablePush, isPushEnabled, pushAvailability, type PushAvailability } from './web-push';

type Problem = 'denied' | 'error' | null;

/** Settings: turn Web Push on or off for this browser (NOTIF-005). */
export function BrowserNotifications({ vapidKey }: { vapidKey: string | null }) {
  const t = useTranslations('settings.push');
  const viewer = useViewer();
  // Browser capabilities are only known after mount; render the neutral state until then.
  const [availability, setAvailability] = useState<PushAvailability | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem>(null);

  useEffect(() => {
    let live = true;
    const next = pushAvailability(vapidKey);
    void (async () => {
      const on = next === 'ready' ? await isPushEnabled(viewer.id).catch(() => false) : false;
      if (!live) return;
      setAvailability(next);
      setEnabled(on);
    })();
    return () => {
      live = false;
    };
  }, [vapidKey, viewer.id]);

  async function toggle(next: boolean) {
    if (!vapidKey) return;
    setBusy(true);
    setProblem(null);
    try {
      if (next) {
        const permission = await enablePush(browserApi(), vapidKey, viewer.id);
        if (permission === 'granted') setEnabled(true);
        else {
          setProblem('denied');
          setAvailability(pushAvailability(vapidKey));
        }
      } else {
        await disablePush(browserApi());
        setEnabled(false);
      }
    } catch {
      setProblem('error');
      setEnabled(await isPushEnabled(viewer.id).catch(() => false));
    } finally {
      setBusy(false);
    }
  }

  const note =
    availability === 'unsupported' ? t('unsupported') : availability === 'unavailable' ? t('unavailable') : availability === 'blocked' ? t('blocked') : null;

  return (
    <Card className="flex flex-col divide-y divide-border">
      <div className="flex items-center justify-between gap-4 p-4">
        <label htmlFor="browser-push" className="flex flex-col">
          <span className="font-semibold">{t('toggle')}</span>
          <span className="text-sm text-muted-foreground">{t('hint')}</span>
        </label>
        <Switch
          id="browser-push"
          checked={enabled}
          disabled={availability !== 'ready' || busy}
          aria-busy={busy || undefined}
          onCheckedChange={(v) => void toggle(v)}
        />
      </div>
      {note || problem ? (
        <div className="p-4" aria-live="polite">
          {problem === 'error' ? (
            <Alert tone="danger">{t('error')}</Alert>
          ) : problem === 'denied' ? (
            <Alert tone="warning">{t('denied')}</Alert>
          ) : (
            <p className="text-sm text-muted-foreground">{note}</p>
          )}
        </div>
      ) : null}
    </Card>
  );
}
