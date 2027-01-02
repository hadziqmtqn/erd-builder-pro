import { useSyncExternalStore } from 'react';
import { ChangeSignal } from './change-signal';

export type CollaborationTab = 'discussions' | 'comments';
/** What the Discussions panel of a file knows; the top bar and the file row show it. */
export interface FileCollaboration {
  openComments: number;
  unread: Record<CollaborationTab, number>;
  /** The tab that is on screen, or null while the panel is closed. */
  openTab: CollaborationTab | null;
}

const signal = new ChangeSignal();
const files = new Map<string, FileCollaboration>();

/** The panel of a Team file publishes its numbers, and null when it goes away. */
export function publishCollaboration(fileId: string, state: FileCollaboration | null): void {
  if (state) files.set(fileId, state);
  else files.delete(fileId);
  signal.emit();
}

/** Undefined for a file without comments and discussions: a personal file, a guest's file, or one that is still loading. */
export const useFileCollaboration = (fileId: string | null | undefined): FileCollaboration | undefined =>
  useSyncExternalStore(signal.subscribe, () => fileId ? files.get(fileId) : undefined);

const REQUEST = 'file-collaboration:toggle';
export interface CollaborationRequest { fileId: string; tab: CollaborationTab; anchor: Element | null }

/** Opens the panel of a file at one tab, next to `anchor`; the same request again closes it. */
export const requestCollaboration = (detail: CollaborationRequest): void => {
  window.dispatchEvent(new CustomEvent<CollaborationRequest>(REQUEST, { detail }));
};
export function onCollaborationRequest(handler: (request: CollaborationRequest) => void): () => void {
  const answer = (event: Event) => handler((event as CustomEvent<CollaborationRequest>).detail);
  window.addEventListener(REQUEST, answer);
  return () => window.removeEventListener(REQUEST, answer);
}
