import { useSyncExternalStore } from 'react';
import { ChangeSignal } from './change-signal';

export type ProjectFilesList = 'new' | 'all';

const handlers = new Set<(list: ProjectFilesList) => void>();
const signal = new ChangeSignal();

/** The menu of a file on a phone asks for a list of the Project: there is no tab bar there. `ProjectFileTabs` shows it. */
export const requestProjectFiles = (list: ProjectFilesList): void => handlers.forEach(handler => handler(list));

export function onProjectFilesRequest(handler: (list: ProjectFilesList) => void): () => void {
  handlers.add(handler);
  signal.emit();
  return () => { handlers.delete(handler); signal.emit(); };
}

/** Whether the lists exist: a file that is in no Project has none. */
export const useHasProjectFiles = (): boolean => useSyncExternalStore(signal.subscribe, () => handlers.size > 0);
