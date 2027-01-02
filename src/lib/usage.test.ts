import { describe, expect, it } from 'vitest';
import { formatBytes } from './storage-size';
import { creditsText, shareUsed, storageText, storageWarning, type Usage } from './usage';

const MB = 1024 * 1024;
const usage = (used: number, options: Partial<Usage> = {}, limit: number | null = 500 * MB): Usage => ({
  scope: 'team', team_name: 'Toko', upgrade_url: null, ai: { included: false },
  storage: { used_bytes: used, limit_bytes: limit, document_bytes: used, asset_bytes: 0, unused_bytes: 0, unused_count: 0 }, ...options,
});

describe('sizes', () => {
  it('writes short sizes without a useless zero', () => {
    expect([0, 900, 56 * 1024, 1.8 * MB, 2 * MB, 192.4 * MB, 1.5 * 1024 * MB].map(formatBytes)).toEqual(['0 B', '900 B', '56 KB', '1.8 MB', '2 MB', '192 MB', '1.5 GB']);
  });
  it('never writes 1024 of a unit', () => {
    expect([MB - 1, 1024 * MB - 1].map(formatBytes)).toEqual(['1 MB', '1 GB']);
  });
  it('says what is used, and the limit when there is one', () => {
    expect(storageText(usage(192 * MB).storage)).toBe('192 MB of 500 MB');
    expect(storageText(usage(192 * MB, {}, null).storage)).toBe('192 MB used');
  });
});

describe('shareUsed', () => {
  it('rounds down, so it says full only when nothing is left', () => {
    expect([[0, 500], [1, 500], [104, 500], [499, 500], [500, 500], [510, 500]].map(([used, limit]) => shareUsed(used, limit, 'Full'))).toEqual(['0% used', 'Less than 1% used', '20% used', '99% used', 'Full', 'Full']);
  });
});

describe('storageWarning', () => {
  it('warns from 80% on, and never without a limit', () => {
    expect(storageWarning(usage(399 * MB))).toBeNull();
    expect(storageWarning(usage(400 * MB))?.title).toBe('Storage is almost full, 100 MB left');
    expect(storageWarning(usage(400 * MB, {}, null))).toBeNull();
  });
  it('gives each person a way out that they can take', () => {
    expect(storageWarning(usage(450 * MB))?.text).toBe('Delete images you no longer use, or ask a Manager to upgrade the plan.');
    expect(storageWarning(usage(450 * MB, { upgrade_url: 'https://sso.example.test' }))?.text).toContain('the team cannot add files or images');
    expect(storageWarning(usage(450 * MB, { scope: 'user' }))?.text).not.toContain('Manager');
    expect(storageWarning(usage(500 * MB))).toMatchObject({ variant: 'destructive', title: 'Storage is full', text: expect.stringContaining('ask a Manager') });
  });
});

describe('creditsText', () => {
  const ai = (used: number, end: string | null = '2027-01-08T05:00:00Z') => usage(0, { ai: { included: true, used_credits: used, limit_credits: 500, period_end: end } });
  it('writes the month as a word', () => {
    expect(creditsText(ai(104))).toBe('Each question to the Assistant uses 1 credit. The count starts over on 8 January 2027.');
    expect(creditsText(ai(500))).toBe('The Assistant works again on 8 January 2027. Everything else keeps working.');
  });
  it('leaves out a date that is not known, and a plan without the Assistant', () => {
    expect(creditsText(ai(1, null))).toBe('Each question to the Assistant uses 1 credit.');
    expect(creditsText(usage(0))).toBe('Your plan does not include the Assistant.');
  });
});
