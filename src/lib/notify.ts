import { createElement, type ReactNode } from 'react';
import { toast } from 'sonner';

export interface NotifyOptions {
  /** One more short sentence: what happened to the file, or what to do next. Never the text of an error object. */
  description?: ReactNode;
  action?: { label: string; onClick: () => void };
  /** A message with the same id takes the place of the one before it. */
  id?: string | number;
}

/** "<name> deleted": a long name is cut off, never what happened to it. */
export const named = (name: string, rest: string): ReactNode => createElement('span', { className: 'flex min-w-0' },
  createElement('span', { className: 'min-w-0 truncate', title: name }, name), createElement('span', { className: 'shrink-0 whitespace-pre' }, ` ${rest}`));

const SHORT_MS = 4_000;
/** A message with a second line or a button takes longer to read. */
const LONG_MS = 8_000;
export const toastDuration = ({ description, action }: Pick<NotifyOptions, 'description' | 'action'> = {}): number =>
  description || action ? LONG_MS : SHORT_MS;

/**
 * Says that something has just happened, at the bottom of the work area. A state that goes on is an `Alert` in its own
 * place instead, and a successful autosave says nothing: the file row already does.
 */
export const notify = {
  success: (title: ReactNode, options: NotifyOptions = {}) => toast.success(title, { duration: toastDuration(options), ...options }),
  info: (title: ReactNode, options: NotifyOptions = {}) => toast.info(title, { duration: toastDuration(options), ...options }),
  /** Stays until it is closed, so it is not missed. */
  error: (title: ReactNode, options: NotifyOptions = {}) => toast.error(title, { duration: Infinity, ...options }),
  /** Something that takes longer than a second. Give the returned id to `success` or `error`, so one message tells the whole story. */
  loading: (title: ReactNode, options: NotifyOptions = {}) => toast.loading(title, { duration: Infinity, ...options }),
  dismiss: (id: string | number) => { toast.dismiss(id); },
};


/** The same rules for messages that call sonner directly: a failure stays until it is closed, and is shown once. */
export function applyToastDefaults(): void {
  const showError = toast.error;
  toast.error = (title, options) => showError(title, { duration: Infinity, ...(typeof title === 'string' ? { id: `error:${title}` } : {}), ...options });
}
