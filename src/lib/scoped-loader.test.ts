import { describe, expect, it, vi } from 'vitest';
import { ScopedLoader, type LoadScope } from './scoped-loader';

const ana: LoadScope = { userId: 'ana', workspace: 'team-1', isGuest: false };
/** A loader whose answers the test gives, in the order of the requests. */
function setup() {
  const answers: { resolve: (value: string) => void; reject: () => void }[] = [];
  const shown: (string | null)[] = [];
  const load = vi.fn(() => new Promise<string>((resolve, reject) => { answers.push({ resolve, reject: () => reject(new Error('offline')) }); }));
  const loader = new ScopedLoader<string>({ load, show: value => shown.push(value) });
  const settle = () => new Promise(resolve => setTimeout(resolve));
  return { loader, answers, shown, load, settle };
}

describe('ScopedLoader (ERD-014.5)', () => {
  it('takes the list of another user or Team off the screen at once, and drops its late answer', async () => {
    const { loader, answers, shown, settle } = setup();
    loader.follow(ana);
    loader.follow({ ...ana, workspace: 'team-2' });
    answers[0].resolve('files of team 1');
    answers[1].resolve('files of team 2');
    await settle();
    expect(shown).toEqual([null, null, 'files of team 2']);
  });

  it('keeps the list on screen while it loads again for the same user and Team', async () => {
    const { loader, answers, shown, settle } = setup();
    loader.follow(ana);
    answers[0].resolve('first');
    await settle();
    loader.follow({ ...ana });
    answers[1].resolve('second');
    await settle();
    expect(shown).toEqual([null, 'first', 'second']);
  });

  it('turns the requests made during one into a single new one, and shows only the newest answer', async () => {
    const { loader, answers, shown, load, settle } = setup();
    loader.follow(ana);
    for (let count = 0; count < 4; count++) void loader.reload();
    answers[0].resolve('old');
    await settle();
    answers[1].resolve('new');
    await settle();
    expect(load).toHaveBeenCalledTimes(2);
    expect(shown).toEqual([null, 'new']);
  });

  it('does not show an answer that is older than a change made here', async () => {
    const { loader, answers, shown, settle } = setup();
    loader.follow(ana);
    loader.forgetRunning();
    answers[0].resolve('before the change');
    await settle();
    answers[1].resolve('after the change');
    await settle();
    expect(shown).toEqual([null, 'after the change']);
  });

  it('leaves what is on screen when a request fails, and asks nothing for nobody', async () => {
    const { loader, answers, shown, load, settle } = setup();
    loader.follow(ana);
    answers[0].resolve('first');
    await settle();
    void loader.reload();
    answers[1].reject();
    await settle();
    expect(shown).toEqual([null, 'first']);
    loader.follow(null);
    await loader.reload();
    expect(shown).toEqual([null, 'first', null]);
    expect(load).toHaveBeenCalledTimes(2);
  });
});
