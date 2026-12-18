import { describe, expect, it } from 'vitest';
import { shouldOfferInstall } from './usePWAInstall';

const store = () => {
  const data = new Map<string, string>();
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
};

describe('ERD-007.6 install offer', () => {
  it('does not offer on the first visit, even on a second render', () => {
    const local = store();
    const session = store();
    expect(shouldOfferInstall(local, session)).toBe(false);
    expect(shouldOfferInstall(local, session)).toBe(false);
  });

  it('offers once from the second visit on', () => {
    const local = store();
    shouldOfferInstall(local, store());
    const second = store();
    expect(shouldOfferInstall(local, second)).toBe(true);
    expect(shouldOfferInstall(local, second)).toBe(false);
    expect(shouldOfferInstall(local, store())).toBe(false);
  });

  it('stays quiet when storage is unavailable', () => {
    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    expect(shouldOfferInstall(broken, broken)).toBe(false);
  });
});
