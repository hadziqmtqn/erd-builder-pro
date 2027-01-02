import { toast } from 'sonner';
import type { DraftType } from '../types';

type Id = string | number;
type Save = () => Promise<void | boolean>;
interface FailedSave { type: DraftType; id: Id; retry: Save }

/** How long after a failed try the next one starts; the last one repeats. */
const RETRY_DELAYS = [5_000, 10_000, 30_000];

/** The browser refused to store an edit, and the file row or the red message of that file already says so. */
export class UnsavedChangesError extends Error {
  constructor() {
    super('Could not save your changes. Keep this panel open and try again.');
  }
}

/** Runs what has to be saved before a file is left. False when it was refused: the file stays open, and the user was told. */
export async function savedBeforeLeaving(save: () => Promise<void>): Promise<boolean> {
  try {
    await save();
    return true;
  } catch (error) {
    if (error instanceof UnsavedChangesError) return false;
    throw error;
  }
}

/** A saved file with these fields as the list has them now; the list can be without the file, or without its content. */
export function newestFile<T extends { id?: unknown; uid?: unknown }>(files: T[], saved: T, ...fields: (keyof T)[]): T {
  const newest = files.find(file => String(file.uid ?? file.id) === String(saved.uid ?? saved.id));
  const known = fields.filter(field => newest?.[field] !== undefined);
  return { ...saved, ...Object.fromEntries(known.map(field => [field, newest![field]])) };
}

/**
 * The edits of one workspace that the browser refused to store, for example because its storage is full (BUG-200). Such
 * an edit exists only in this tab. Every save of a file goes through `run`, so none can fail without the red message,
 * the later tries and the warning before the tab closes. Only the newest save of a file counts: an older one that ends
 * later, or that is tried again, never takes the place of a newer one.
 */
export class FailedSaves {
  private readonly failed = new Map<string, FailedSave>();
  private readonly running = new Map<string, Promise<unknown>>();
  private readonly listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private tries = 0;
  private holds = 0;
  /** Files in the Trash. A save that still ends for one of them concerns nobody, until the file is opened again. */
  private readonly deleted = new Set<string>();
  /** Files whose row is on screen: it shows the failure itself. */
  private readonly rows = new Map<string, number>();
  private isStopped = false;
  private retrying: Promise<void> | null = null;
  /** Called when a failed edit is stored after all, and when it no longer matters. */
  onSettled: (type: DraftType, id: Id, outcome: 'stored' | 'dropped') => void = () => {};

  private readonly key = (type: DraftType, id: Id) => `${type}:${id}`;

  get size(): number { return this.failed.size; }
  /** Whether an edit is not stored yet: its save failed, or still runs. */
  get isUnsaved(): boolean { return this.failed.size > 0 || this.running.size > 0; }
  has(type: DraftType, id: Id): boolean { return this.failed.has(this.key(type, id)); }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  /** Saves a file. When that fails, `retry` saves it again later; it should then write the newest content. */
  async run<T extends void | boolean>(type: DraftType, id: Id, save: () => Promise<T>, retry: Save = save): Promise<T> {
    const key = this.key(type, id);
    const saving = save();
    this.running.set(key, saving);
    const isNewest = () => this.running.get(key) === saving;
    try {
      const result = await saving;
      if (isNewest()) {
        this.running.delete(key);
        if (result === false) this.fail({ type, id, retry });
        else this.settle(type, id, 'stored');
      }
      return result;
    } catch (error) {
      if (isNewest()) {
        this.running.delete(key);
        this.fail({ type, id, retry });
      }
      throw error;
    }
  }

  /** The edit no longer matters: loaded content took its place on screen. */
  forget(type: DraftType, id: Id): void { this.settle(type, id, 'dropped'); }

  /**
   * Moves a file to the Trash with `remove`, which answers true when that worked; its edit then no longer matters. No
   * failed save is tried meanwhile: a Guest save writes the whole file, and would write it back as it was before the delete.
   */
  async deleteFile(type: DraftType, id: Id, remove: () => Promise<boolean | void>): Promise<void> {
    await this.holdDuring(async () => {
      await this.running.get(this.key(type, id))?.catch(() => {});
      if (!await remove()) return;
      this.deleted.add(this.key(type, id));
      this.settle(type, id, 'dropped');
    });
  }

  /** The file is open, so its saves count, also when it came back from the Trash. */
  noteOpened(type: DraftType, id: Id): void { this.deleted.delete(this.key(type, id)); }

  private settle(type: DraftType, id: Id, outcome: 'stored' | 'dropped'): void {
    if (!this.failed.delete(this.key(type, id))) return;
    toast.dismiss(this.toastId(type, id));
    if (this.failed.size === 0) {
      this.stopTimer();
      this.tries = 0;
    }
    this.announce();
    if (!this.isStopped) this.onSettled(type, id, outcome);
  }

  /** Tries every failed save once more. True when no edit is left that is not stored. */
  async retry(): Promise<boolean> {
    if (this.holds === 0) await (this.retrying ??= this.retryAll().finally(() => { this.retrying = null; }));
    this.remind();
    return this.failed.size === 0;
  }

  /** The file row of an open file says that its changes are not saved, so the message is left to files without a row. */
  showInRow(type: DraftType, ids: Id[]): () => void {
    const keys = ids.map(id => this.key(type, id));
    keys.forEach(key => this.rows.set(key, (this.rows.get(key) ?? 0) + 1));
    ids.forEach(id => { if (this.has(type, id)) toast.dismiss(this.toastId(type, id)); });
    return () => {
      keys.forEach(key => this.rows.set(key, this.rows.get(key)! - 1));
      this.remind();
    };
  }

  /** Shows the messages again, in case the user has closed them. */
  remind(): void { this.failed.forEach(save => this.tell(save)); }

  /** Runs `replace`, which puts the server's version on screen. A try meanwhile would store the old edit over it. */
  async holdDuring(replace: () => Promise<void>): Promise<void> {
    this.holds++;
    try {
      await replace();
    } finally {
      this.holds--;
    }
  }
  get isHeld(): boolean { return this.holds > 0; }

  start(): void { this.isStopped = false; }
  /** The workspace is gone, for example after signing out: nobody is left to tell, and the edits have no owner any more. */
  stop(): void {
    this.isStopped = true;
    [...this.failed.values()].forEach(({ type, id }) => this.forget(type, id));
  }

  private async retryAll(): Promise<void> {
    // A newer save may still run; its result decides whether there is anything left to try.
    await Promise.allSettled(this.running.values());
    for (const [key, { type, id, retry }] of [...this.failed]) {
      if (this.holds === 0 && this.failed.has(key) && !this.running.has(key)) await this.run(type, id, retry).catch(() => {});
    }
  }

  private fail(save: FailedSave): void {
    const key = this.key(save.type, save.id);
    if (this.isStopped || this.deleted.has(key)) return;
    const isNew = !this.failed.has(key);
    this.failed.set(key, save);
    if (isNew) {
      this.tell(save);
      this.announce();
    }
    if (!this.timer) this.startTimer();
  }

  private startTimer(): void {
    const timer = setTimeout(async () => {
      this.tries++;
      await this.retry();
      // Not when everything was stored meanwhile, or a newer failure started its own timer.
      if (this.timer === timer) this.startTimer();
    }, RETRY_DELAYS[Math.min(this.tries, RETRY_DELAYS.length - 1)]);
    this.timer = timer;
  }

  private stopTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private announce(): void { this.listeners.forEach(listener => listener()); }

  private readonly toastId = (type: DraftType, id: Id) => `unsaved:${type}:${id}`;

  /** One message per file. Telling it again changes nothing, unless the user has closed it. */
  private tell({ type, id }: FailedSave): void {
    if (this.rows.get(this.key(type, id))) return;
    toast.error('Your changes are not saved', {
      id: this.toastId(type, id),
      duration: Infinity,
      description: 'Your browser could not store them. Its storage may be full. Keep this tab open while we keep trying.',
      action: {
        label: 'Try again',
        onClick: event => {
          event.preventDefault(); // The message goes away when the edit is stored, not because of the click.
          void this.retry();
        },
      },
    });
  }
}
