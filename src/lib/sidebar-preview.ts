import { ChangeSignal } from './change-signal';

const OPEN_AFTER_MS = 90;
/** Long enough to move from the icon to the sidebar below it. */
const CLOSE_AFTER_MS = 240;

/** `hover`: shown while the pointer is on its icon or on it. `held`: opened by a tap, until a tap beside it. */
export type PreviewState = 'closed' | 'hover' | 'held';

/** Shows a closed sidebar over the page for a moment, without opening it. */
export class SidebarPreview {
  private state: PreviewState = 'closed';
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly signal = new ChangeSignal();
  readonly subscribe = this.signal.subscribe;
  readonly get = (): PreviewState => this.state;

  /** `isBusy` tells whether a menu of the sidebar is open: it would disappear together with the sidebar. */
  constructor(private readonly isBusy: () => boolean) {}

  /** The pointer is on the icon. */
  readonly enterIcon = (): void => this.wait(OPEN_AFTER_MS, () => this.set('hover'));
  /** The pointer is on the sidebar itself. */
  readonly enterSidebar = (): void => { if (this.state === 'hover') clearTimeout(this.timer); };
  readonly leave = (): void => {
    if (this.state === 'held') return;
    if (this.state === 'closed') { clearTimeout(this.timer); return; }
    this.wait(CLOSE_AFTER_MS, () => { if (this.isBusy()) this.leave(); else this.set('closed'); });
  };
  readonly hold = (): void => { clearTimeout(this.timer); this.set('held'); };
  readonly close = (): void => { clearTimeout(this.timer); this.set('closed'); };

  private wait(ms: number, then: () => void): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(then, ms);
  }

  private set(state: PreviewState): void {
    if (this.state === state) return;
    this.state = state;
    this.signal.emit();
  }
}
