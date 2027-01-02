import { useSyncExternalStore } from 'react';
import { ChangeSignal } from './change-signal';

const signal = new ChangeSignal();
let version = 0;

/** A list has renamed or moved a file, so the other lists have to load again. */
export function reportFileEdit(): void { version += 1; signal.emit(); }
export const fileEditVersion = (): number => version;
export const useFileEdits = (): number => useSyncExternalStore(signal.subscribe, fileEditVersion, () => 0);
