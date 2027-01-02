export interface LoadScope { userId: string; workspace: string; isGuest: boolean }

/**
 * Keeps one list up to date for the user and the workspace in use. A list of another user or Team never stays on screen,
 * an answer that was overtaken is dropped, and requests that come while one is running end up in one more.
 */
export class ScopedLoader<T> {
  private scope: LoadScope | null = null;
  private running: symbol | null = null;
  private isAskedAgain = false;

  constructor(private readonly options: { load: (isGuest: boolean) => Promise<T>; show: (value: T | null) => void }) {}

  /** The same object as long as the same list is on screen. */
  get current(): LoadScope | null { return this.scope; }

  readonly follow = (scope: LoadScope | null): void => {
    const isSame = scope && this.scope && scope.userId === this.scope.userId && scope.workspace === this.scope.workspace && scope.isGuest === this.scope.isGuest;
    if (isSame) return void this.reload();
    this.scope = scope;
    this.running = null;
    this.options.show(null);
    void this.reload();
  };

  readonly reload = async (): Promise<void> => {
    if (!this.scope) return;
    if (this.running) { this.isAskedAgain = true; return; }
    const request = this.running = Symbol('load');
    this.isAskedAgain = false;
    const value = await this.options.load(this.scope.isGuest).catch(() => undefined);
    if (this.running !== request) return;
    this.running = null;
    // A failed request leaves what is on screen: an older number is better than none.
    if (value !== undefined && !this.isAskedAgain) this.options.show(value);
    if (this.isAskedAgain) await this.reload();
  };

  /** What is on screen has just changed here, so the answer of a request from before that is too old. */
  readonly forgetRunning = (): void => { if (this.running) this.isAskedAgain = true; };
}
