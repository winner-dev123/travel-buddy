import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', () => ({
  useTranslations: (ns: string) => (key: string, values?: Record<string, string>) => `${ns}.${key}${values ? JSON.stringify(values) : ''}`,
  useFormatter: () => ({ dateTime: (d: Date) => d.toISOString().slice(0, 10) }),
}));
const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
const requestDeletion = vi.fn();
const cancelDeletion = vi.fn();
vi.mock('@/lib/api-browser', () => ({ browserApi: () => ({ me: { requestDeletion, cancelDeletion } }) }));

const { DeleteAccount } = await import('./delete-account');
const { renewsAt } = await import('./renews');
type Renews = ReturnType<typeof renewsAt>;
type Entitlements = Parameters<typeof renewsAt>[0];

function show(scheduledFor: string | null, renews: Renews = null) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <DeleteAccount scheduledFor={scheduledFor} renews={renews} />
    </QueryClientProvider>,
  );
}

const submit = () => screen.getByRole('button', { name: 'settings.deleteAccount.submit' }) as HTMLButtonElement;

describe('DeleteAccount', () => {
  beforeEach(() => {
    requestDeletion.mockReset();
    cancelDeletion.mockReset();
    refresh.mockReset();
  });

  it('asks for confirmation, then schedules the deletion with the reason', async () => {
    requestDeletion.mockResolvedValue({ kind: 'deletion', status: 'received', scheduled_for: '2027-01-23T10:00:00Z' });
    show(null);
    expect(submit().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('settings.deleteAccount.reason'), { target: { value: '  Moving on  ' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'settings.deleteAccount.confirm' }));
    fireEvent.click(submit());
    await screen.findByText('settings.deleteAccount.pending{"date":"2027-01-23"}');
    expect(requestDeletion).toHaveBeenCalledWith({ confirm: true, reason: 'Moving on' }, expect.any(String));
    expect(refresh).toHaveBeenCalled();
  });

  it('retries with the same idempotency key after a failure', async () => {
    requestDeletion.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ scheduled_for: '2027-01-23T10:00:00Z' });
    show(null);
    fireEvent.click(screen.getByRole('checkbox', { name: 'settings.deleteAccount.confirm' }));
    fireEvent.click(submit());
    await screen.findByText('settings.deleteAccount.error');
    fireEvent.click(submit());
    await screen.findByText('settings.deleteAccount.pending{"date":"2027-01-23"}');
    expect(requestDeletion.mock.calls[0]![0]).toEqual({ confirm: true });
    expect(requestDeletion.mock.calls[1]![1]).toBe(requestDeletion.mock.calls[0]![1]);
  });

  it('shows a scheduled deletion and keeps the account on request', async () => {
    cancelDeletion.mockResolvedValue(undefined);
    show('2027-01-10T08:00:00Z');
    expect(screen.getByText('settings.deleteAccount.pending{"date":"2027-01-10"}')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'settings.deleteAccount.keep' }));
    await waitFor(() => expect(submit()).toBeTruthy());
    expect(cancelDeletion).toHaveBeenCalledTimes(1);
    expect(submit().disabled).toBe(true);
  });
});

describe('deleting an account with a subscription', () => {
  const links = () => screen.queryAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')]);

  it('says Google Play goes on charging and links to its subscriptions', () => {
    show(null, 'google_play');
    expect(screen.getByText('settings.deleteAccount.subscription.google_play')).toBeTruthy();
    expect(links()).toEqual([
      ['settings.deleteAccount.manageGooglePlay', 'https://play.google.com/store/account/subscriptions?package=com.edumes.travelbuddy'],
    ]);
  });

  it('says Apple goes on charging and links to the App Store', () => {
    show(null, 'app_store');
    expect(screen.getByText('settings.deleteAccount.subscription.app_store')).toBeTruthy();
    expect(links()).toEqual([['settings.deleteAccount.manageAppStore', 'https://apps.apple.com/account/subscriptions']]);
  });

  it('links to both stores when the store is not known', () => {
    show(null, 'unknown');
    expect(screen.getByText('settings.deleteAccount.subscription.unknown')).toBeTruthy();
    expect(links()).toHaveLength(2);
  });

  it('explains that a website subscription stops renewing, with no store link', () => {
    show(null, 'stripe_portal');
    expect(screen.getByText('settings.deleteAccount.subscription.stripe_portal')).toBeTruthy();
    expect(links()).toEqual([]);
  });

  it('says nothing without a renewing subscription', () => {
    show(null);
    expect(screen.queryByText(/settings\.deleteAccount\.subscription/)).toBeNull();
  });

  it('works out who goes on charging', () => {
    const base = { plan: 'premium', status: 'active', active_subscription: null } as unknown as Entitlements;
    const sub = (management: string, auto_renew: boolean) =>
      ({ ...base, active_subscription: { provider: 'google', product_id: 'p', auto_renew, management } }) as unknown as Entitlements;
    expect(renewsAt(sub('google_play', true))).toBe('google_play');
    expect(renewsAt(sub('app_store', true))).toBe('app_store');
    expect(renewsAt(sub('stripe_portal', true))).toBe('stripe_portal');
    expect(renewsAt(sub('google_play', false))).toBeNull();
    expect(renewsAt({ ...base, status: 'in_billing_retry' } as Entitlements)).toBe('unknown');
    expect(renewsAt({ ...base, status: 'paused' } as Entitlements)).toBe('unknown');
    expect(renewsAt({ ...base, plan: 'free', status: 'none' } as Entitlements)).toBeNull();
  });
});
