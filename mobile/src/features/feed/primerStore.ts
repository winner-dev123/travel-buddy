import { create } from 'zustand';

/**
 * SCR-015 location primer: before the OS asks for location the first time, the app says why it
 * wants it and lets the traveller say "Not now" (the OS prompt can't be shown again once denied).
 * `LocationPrimerHost`, rendered once in the root layout, shows it; without a host (tests,
 * headless code) the OS is asked directly, as before.
 */
interface PrimerState {
  hosts: number;
  /** Set while the primer is on screen; called with the traveller's answer. */
  answer: ((allow: boolean) => void) | null;
}

export const useLocationPrimer = create<PrimerState>()(() => ({ hosts: 0, answer: null }));

export function primerAvailable(): boolean {
  return useLocationPrimer.getState().hosts > 0;
}

/** Shows the primer; resolves true when the traveller wants the OS prompt next. */
export function askLocationPrimer(): Promise<boolean> {
  // One primer at a time: an earlier question still open counts as "Not now".
  useLocationPrimer.getState().answer?.(false);
  return new Promise<boolean>((resolve) => {
    const answer = (allow: boolean) => {
      if (useLocationPrimer.getState().answer === answer) {
        useLocationPrimer.setState({ answer: null });
      }
      resolve(allow);
    };
    useLocationPrimer.setState({ answer });
  });
}

export function answerLocationPrimer(allow: boolean): void {
  useLocationPrimer.getState().answer?.(allow);
}

export function registerPrimerHost(): () => void {
  useLocationPrimer.setState((state) => ({ hosts: state.hosts + 1 }));
  return () => {
    useLocationPrimer.setState((state) => ({ hosts: Math.max(0, state.hosts - 1) }));
    if (!primerAvailable()) answerLocationPrimer(false);
  };
}
