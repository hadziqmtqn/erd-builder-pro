import { describe, expect, it } from 'vitest';
import { daysProblem, expiryOf, newAccessCode, publicLink, readShare, sameShare } from './share-settings';

const NOW = Date.parse('2027-01-02T06:00:00Z');

describe('share settings', () => {
  it('reads the days that are left from the stored date', () => {
    expect(readShare({ is_public: true, share_token: 'K7QX2MRA', expiry_date: '2027-02-01T06:00:00Z' }, NOW))
      .toEqual({ isPublic: true, code: 'K7QX2MRA', days: '30' });
  });

  it('shows no days for a link that never ends', () => {
    expect(readShare({ is_public: true }, NOW).days).toBe('');
    expect(readShare(undefined, NOW)).toEqual({ isPublic: false, code: '', days: '' });
  });

  it('shows a link that has ended as off, and keeps its code', () => {
    expect(readShare({ is_public: true, share_token: 'K7QX2MRA', expiry_date: '2026-12-31T00:00:00Z' }, NOW))
      .toEqual({ isPublic: false, code: 'K7QX2MRA', days: '' });
  });

  it('refuses a duration of 0, a fraction and text', () => {
    for (const days of ['0', '-3', '1.5', 'abc', '99999']) expect(daysProblem(days)).not.toBeNull();
    for (const days of ['', ' ', '1', '30']) expect(daysProblem(days)).toBeNull();
  });

  it('counts the last day from now', () => {
    expect(expiryOf('30', NOW)?.toISOString()).toBe('2027-02-01T06:00:00.000Z');
    expect(expiryOf('', NOW)).toBeNull();
    expect(expiryOf('0', NOW)).toBeNull();
  });

  it('builds the link of each file type', () => {
    expect(publicLink('erd', 'abc', 'https://erd.example')).toBe('https://erd.example/view/diagram/abc');
    expect(publicLink('notes', 'abc', 'https://erd.example')).toBe('https://erd.example/view/note/abc');
  });

  it('makes an access code without letters that look alike', () => {
    expect(newAccessCode()).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
  });

  it('knows an unchanged form', () => {
    const draft = readShare({ is_public: true, share_token: 'A' }, NOW);
    expect(sameShare(draft, { ...draft })).toBe(true);
    expect(sameShare(draft, { ...draft, code: 'B' })).toBe(false);
  });
});
