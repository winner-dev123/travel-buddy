import { ACTIVE_FOR_MS, IDLE_AFTER_MS, chatPollInterval } from '../polling';

it('polls a chat quickly while people write and slows down as it goes quiet', () => {
  expect(chatPollInterval(4_000, 0)).toBe(4_000);
  expect(chatPollInterval(4_000, ACTIVE_FOR_MS - 1)).toBe(4_000);
  expect(chatPollInterval(4_000, ACTIVE_FOR_MS)).toBe(8_000);
  expect(chatPollInterval(4_000, IDLE_AFTER_MS)).toBe(16_000);
});
