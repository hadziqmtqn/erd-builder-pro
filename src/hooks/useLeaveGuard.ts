import { useContext, useEffect, useRef } from 'react';
import { UNSAFE_NavigationContext } from 'react-router-dom';

export type GuardedNavigator = {
  push: (to: any, ...rest: any[]) => void;
  replace: (to: any, ...rest: any[]) => void;
};
/** Asks whether the page may be left. True when its changes are saved or given up. */
export type AskToLeave = () => Promise<boolean>;
type ActiveGuard = { ask: AskToLeave; index: number; path: string; isAllowed: boolean };

const targetPath = (to: any) => typeof to === 'string'
  ? new URL(to, window.location.href).pathname
  : to?.pathname ?? window.location.pathname;
const historyIndex = () => Number(window.history?.state?.idx ?? 0);
const settle = (guard: ActiveGuard) => { guard.isAllowed = false; guard.index = historyIndex(); guard.path = window.location.pathname; };

let activeGuard: ActiveGuard | null = null;
/** Set while Back or Forward is being undone; called when that has happened. */
let restored: (() => void) | null = null;

/** Goes back to the entry that was left. The caller has kept the event from the router, which shows that entry still. */
const undoTraversal = (delta: number) => new Promise<void>(resolve => {
  restored = resolve;
  window.history.go(-delta);
});

/** Saves what is not stored yet before the page changes (BUG-200). */
export interface SaveGuard {
  /** The path of the page that is shown. */
  path: () => string;
  mustSave: () => boolean;
  /** False when the page has to stay. */
  save: () => Promise<boolean>;
}
let saveGuard: (SaveGuard & { index: number }) | null = null;
/** Of several clicks while a save or a question waits, only the last one counts. */
let lastRequest = 0;

// Registered at module load (imported from main.tsx) so it runs before BrowserRouter's own popstate
// listener; browsers fire same-target listeners in registration order, so capture alone is not enough.
if (typeof window !== 'undefined') {
  window.addEventListener('popstate', event => {
    if (restored) { restored(); restored = null; event.stopImmediatePropagation(); return; }
    const guard = activeGuard;
    if (guard) {
      if (window.location.pathname !== guard.path && !guard.isAllowed) {
        event.stopImmediatePropagation();
        const request = ++lastRequest;
        const delta = historyIndex() - guard.index;
        // The page that asks stays on screen, so its address comes back at once.
        void Promise.all([guard.ask(), undoTraversal(delta)]).then(([mayLeave]) => {
          if (!mayLeave || request !== lastRequest) return;
          guard.isAllowed = true;
          window.history.go(delta);
        });
        return;
      }
      settle(guard);
    }
    const waiting = saveGuard;
    if (!waiting) return;
    const request = ++lastRequest;
    const delta = historyIndex() - waiting.index;
    if (!delta || window.location.pathname === waiting.path() || !waiting.mustSave()) { waiting.index = historyIndex(); return; }
    event.stopImmediatePropagation();
    void Promise.all([waiting.save(), undoTraversal(delta)]).then(([isSaved]) => {
      if (isSaved && request === lastRequest) window.history.go(delta);
    });
  }, true);
}

// BrowserRouter has no useBlocker, so guard the navigator, back/forward and unload directly.
// Same-path changes (search params such as the DB Client mode tab) are not leaving and stay allowed.
// Returns the function that removes the guard again.
export function attachLeaveGuard(navigator: GuardedNavigator, ask: AskToLeave) {
  const guard: ActiveGuard = { ask, index: historyIndex(), path: window.location.pathname, isAllowed: false };
  const { push, replace } = navigator;
  const leave = (to: any, go: () => void) => {
    const goNow = () => { go(); settle(guard); };
    if (targetPath(to) === window.location.pathname) { goNow(); return; }
    const request = ++lastRequest;
    void ask().then(mayLeave => { if (mayLeave && request === lastRequest) goNow(); });
  };
  navigator.push = (to, ...rest) => leave(to, () => push(to, ...rest));
  navigator.replace = (to, ...rest) => leave(to, () => replace(to, ...rest));
  const onBeforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };

  activeGuard = guard;
  window.addEventListener('beforeunload', onBeforeUnload);
  return () => {
    navigator.push = push;
    navigator.replace = replace;
    if (activeGuard === guard) activeGuard = null;
    window.removeEventListener('beforeunload', onBeforeUnload);
  };
}

/** Holds every change of page until `guard.save` has stored the edits. Returns the function that removes the guard again. */
export function attachSaveGuard(navigator: GuardedNavigator, guard: SaveGuard) {
  const active = { ...guard, index: historyIndex() };
  const { push, replace } = navigator;
  const leave = (to: any, go: () => void) => {
    const request = ++lastRequest;
    const goNow = () => { go(); active.index = historyIndex(); };
    if (saveGuard !== active || targetPath(to) === guard.path() || !guard.mustSave()) { goNow(); return; }
    void guard.save().then(isSaved => { if (isSaved && request === lastRequest) goNow(); });
  };
  const guardedPush: GuardedNavigator['push'] = (to, ...rest) => leave(to, () => push(to, ...rest));
  const guardedReplace: GuardedNavigator['replace'] = (to, ...rest) => leave(to, () => replace(to, ...rest));
  Object.assign(navigator, { push: guardedPush, replace: guardedReplace });
  saveGuard = active;
  return () => {
    // Another guard may have been put on top of this one; it then keeps calling these functions, which no longer wait.
    if (navigator.push === guardedPush) navigator.push = push;
    if (navigator.replace === guardedReplace) navigator.replace = replace;
    if (saveGuard === active) saveGuard = null;
  };
}

/** Changes the page without saving first, for content that has to disappear at once. */
export function leaveWithoutSaving(go: () => void) {
  const guard = saveGuard;
  saveGuard = null;
  try {
    go();
  } finally {
    saveGuard = guard;
    if (guard) guard.index = historyIndex();
  }
}

/** `ask` is the newest one of the page: it may change while the guard is on. */
export function useLeaveGuard(active: boolean, ask: AskToLeave) {
  const askRef = useRef(ask);
  askRef.current = ask;
  const { navigator } = useContext(UNSAFE_NavigationContext) as unknown as { navigator: GuardedNavigator };
  useEffect(() => (active ? attachLeaveGuard(navigator, () => askRef.current()) : undefined), [active, navigator]);
}
