import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/** The history of a browser: `go` answers later with a popstate event, like the real one. */
class FakeWindow extends EventTarget {
  entries = ['/', '/notes/a', '/notes/b'];
  idx = 1;
  get location() { return { pathname: this.entries[this.idx], href: `http://localhost${this.entries[this.idx]}` }; }
  get history() {
    return { state: { idx: this.idx }, go: (delta: number) => { queueMicrotask(() => { this.idx += delta; this.dispatchEvent(new Event('popstate')); }); } };
  }
}

let fake: FakeWindow;
let guards: typeof import('./useLeaveGuard');
const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));
/** The page that the router shows. */
let shown = '';
let isDirty = false;
let answers: ((isSaved: boolean) => void)[] = [];
let navigator: any;
let detach = () => {};
const router = () => { shown = fake.location.pathname; };

beforeAll(async () => {
  fake = new FakeWindow();
  (globalThis as any).window = fake;
  guards = await import('./useLeaveGuard');
  fake.addEventListener('popstate', router);
});
beforeEach(() => {
  Object.assign(fake, { entries: ['/', '/notes/a', '/notes/b'], idx: 1 });
  shown = '/notes/a';
  isDirty = true;
  answers = [];
  navigator = {
    push: (to: string) => { fake.entries.splice(fake.idx + 1); fake.entries.push(to); fake.idx++; router(); },
    replace: (to: string) => { fake.entries[fake.idx] = to; router(); },
  };
  detach = guards.attachSaveGuard(navigator, { path: () => shown, mustSave: () => isDirty, save: () => new Promise(resolve => answers.push(resolve)) });
});
afterEach(() => detach());
const answer = async (isSaved: boolean) => { isDirty = !isSaved; answers.splice(0).forEach(resolve => resolve(isSaved)); await flush(); await flush(); };

describe('BUG-200 leaving a page whose edit is not stored yet', () => {
  it.each(['push', 'replace'])('%s waits for the save, and stays when it fails', async how => {
    navigator[how]('/trash');
    await flush();
    expect(shown).toBe('/notes/a');
    await answer(false);
    expect([shown, fake.location.pathname]).toEqual(['/notes/a', '/notes/a']);
    navigator[how]('/trash');
    await answer(true);
    expect([shown, fake.location.pathname]).toEqual(['/trash', '/trash']);
  });

  it.each([[-1, '/'], [1, '/notes/b']])('go(%i) puts the address back during the save, and stays when it fails', async (delta, target) => {
    fake.history.go(delta);
    await flush(); await flush();
    expect([shown, fake.location.pathname]).toEqual(['/notes/a', '/notes/a']);
    await answer(false);
    expect([shown, fake.location.pathname]).toEqual(['/notes/a', '/notes/a']);
    fake.history.go(delta);
    await flush(); await flush();
    await answer(true);
    expect([shown, fake.location.pathname]).toEqual([target, target]);
  });

  it('goes to the page that was asked for last', async () => {
    navigator.push('/trash');
    navigator.push('/notes/b');
    await answer(true);
    expect(fake.entries).toEqual(['/', '/notes/a', '/notes/b']);
    expect(shown).toBe('/notes/b');
  });

  it('does not wait on the same page, without an edit, or for content that has to go', async () => {
    navigator.replace('/notes/a?thread=1');
    expect(fake.entries[1]).toBe('/notes/a?thread=1');
    guards.leaveWithoutSaving(() => navigator.replace('/'));
    expect(shown).toBe('/');
    isDirty = false;
    navigator.push('/trash');
    expect(shown).toBe('/trash');
    fake.history.go(-1);
    await flush();
    expect(shown).toBe('/');
    expect(answers).toEqual([]);
  });

  it('gives the navigator back its own functions', () => {
    detach();
    navigator.push('/trash');
    expect(shown).toBe('/trash');
  });
});
