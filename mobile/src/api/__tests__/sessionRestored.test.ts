// req: AUTH-007
import { useSessionStore } from '@/auth/sessionStore';

import { sessionRestored } from '..';

describe('sessionRestored', () => {
  it('waits while the session is restoring and settles once it is known', async () => {
    useSessionStore.setState({ status: 'restoring' });
    const waiting = sessionRestored();
    expect(waiting).not.toBeNull();
    let settled = false;
    void waiting?.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    useSessionStore.getState().setSignedOut();
    await waiting;
    expect(settled).toBe(true);
    expect(sessionRestored()).toBeNull();
  });
});
