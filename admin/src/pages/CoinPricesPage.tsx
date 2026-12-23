import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';

import { COIN_PRICE_KEYS, type AdminCoinPrices, type CoinPriceKey, type CoinPrices } from '../api/types';
import { useSession } from '../auth/session';
import { Button, Card, ErrorNotice, Loading } from '../components/ui';
import { useI18n } from '../i18n/I18n';

/** The same bounds the API checks (UpdateCoinPricesRequest). */
const BOUNDS: Record<CoinPriceKey, [number, number]> = {
  group_create: [0, 1_000_000],
  extra_group: [0, 1_000_000],
  max_owned_groups: [1, 1_000],
  capacity_step: [1, 500],
  capacity_step_coins: [0, 1_000_000],
  max_capacity: [50, 500],
  reward_max: [1, 10_000_000],
  reward_daily_max: [1, 100_000_000],
  prize_min: [1, 10_000_000],
  prize_max: [1, 100_000_000],
};

/** What group costs, rewards and game prizes cost in coins, effective at once (ADR-0042). */
export function CoinPricesPage() {
  const { t } = useI18n();
  const { api } = useSession();
  const prices = useQuery({ queryKey: ['coin-prices'], queryFn: api.coinPrices });
  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t('coins.title')}</h1>
          <p className="muted">{t('coins.help')}</p>
        </div>
      </div>
      {prices.isPending && <Loading />}
      {prices.isError && <ErrorNotice error={prices.error} onRetry={() => void prices.refetch()} />}
      {prices.data && <PricesForm prices={prices.data} />}
    </>
  );
}

type Values = Record<CoinPriceKey, string>;

function whole(value: string, [min, max]: [number, number]): number | null {
  if (!/^\d+$/.test(value.trim())) return null;
  const number = Number(value);
  return number >= min && number <= max ? number : null;
}

function asValues(prices: CoinPrices): Values {
  return Object.fromEntries(COIN_PRICE_KEYS.map((key) => [key, String(prices[key])])) as Values;
}

function PricesForm({ prices }: { prices: AdminCoinPrices }) {
  const { t, dateTime } = useI18n();
  const { api } = useSession();
  const queryClient = useQueryClient();
  const [values, setValues] = useState<Values>(() => asValues(prices));
  const [version, setVersion] = useState(prices.version);

  const parsed = Object.fromEntries(
    COIN_PRICE_KEYS.map((key) => [key, whole(values[key], BOUNDS[key])]),
  ) as Record<CoinPriceKey, number | null>;
  const filled = COIN_PRICE_KEYS.every((key) => parsed[key] !== null);
  const ordered =
    !filled || (parsed.reward_max! <= parsed.reward_daily_max! && parsed.prize_min! <= parsed.prize_max!);
  const valid = filled && ordered;

  const save = useMutation({
    mutationFn: () => api.updateCoinPrices({ ...(parsed as CoinPrices), version }),
    onSuccess: (updated) => {
      setVersion(updated.version);
      queryClient.setQueryData(['coin-prices'], updated);
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (valid) save.mutate();
  };

  const groups: { title: 'coins.groups' | 'coins.seats' | 'coins.rewards' | 'coins.prizes'; keys: CoinPriceKey[] }[] = [
    { title: 'coins.groups', keys: ['group_create', 'extra_group', 'max_owned_groups'] },
    { title: 'coins.seats', keys: ['capacity_step', 'capacity_step_coins', 'max_capacity'] },
    { title: 'coins.rewards', keys: ['reward_max', 'reward_daily_max'] },
    { title: 'coins.prizes', keys: ['prize_min', 'prize_max'] },
  ];

  return (
    <form onSubmit={submit} className="stack">
      {groups.map((group) => (
        <Card key={group.title} title={t(group.title)}>
          <div className="table-wrap">
            <table>
              <tbody>
                {group.keys.map((key) => {
                  const name = t(`coinPrice.${key}`);
                  return (
                    <tr key={key}>
                      <td>
                        <strong>{name}</strong>
                        <div className="muted">{t(`coinPrice.${key}.hint`)}</div>
                      </td>
                      <td>
                        <input
                          aria-label={name}
                          aria-invalid={parsed[key] === null ? true : undefined}
                          inputMode="numeric"
                          value={values[key]}
                          onChange={(e) => setValues((current) => ({ ...current, [key]: e.target.value }))}
                        />
                      </td>
                      <td className="muted">
                        {t('coins.default', { value: prices.defaults[key], min: BOUNDS[key][0], max: BOUNDS[key][1] })}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      ))}
      {!filled && (
        <div className="notice danger" role="alert">
          {t('coins.invalid')}
        </div>
      )}
      {filled && !ordered && (
        <div className="notice danger" role="alert">
          {t('coins.unordered')}
        </div>
      )}
      {save.isError && <ErrorNotice error={save.error} />}
      {save.isSuccess && (
        <div className="notice success" role="status">
          {t('coins.saved')}
        </div>
      )}
      <div className="row spread">
        <span className="muted">
          {prices.updated_at ? t('policy.updated', { when: dateTime(prices.updated_at) }) : ''}
        </span>
        <div className="row">
          <Button onClick={() => setValues(asValues(prices.defaults))}>{t('policy.useDefaults')}</Button>
          <Button type="submit" variant="primary" disabled={!valid || save.isPending}>
            {t('common.save')}
          </Button>
        </div>
      </div>
    </form>
  );
}
