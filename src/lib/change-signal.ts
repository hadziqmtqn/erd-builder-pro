/** Tells components that a value outside React changed. Give `subscribe` to `useSyncExternalStore`. */
export class ChangeSignal {
  private readonly listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  readonly emit = (): void => { for (const listener of [...this.listeners]) listener(); };
}

/** Like the object of `useRef`, but it also tells its followers when `current` is replaced. */
export interface FollowedRef<T> { current: T; subscribe: ChangeSignal['subscribe'] }

export function createFollowedRef<T>(initial: T): FollowedRef<T> {
  const signal = new ChangeSignal();
  let value = initial;
  return {
    get current() { return value; },
    set current(next: T) {
      if (next === value) return;
      value = next;
      signal.emit();
    },
    subscribe: signal.subscribe,
  };
}
