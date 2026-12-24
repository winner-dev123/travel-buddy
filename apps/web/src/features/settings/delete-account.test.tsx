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

function show(scheduledFor: string | null) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <DeleteAccount scheduledFor={scheduledFor} />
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
