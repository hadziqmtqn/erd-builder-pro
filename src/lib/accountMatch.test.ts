import { describe, expect, it } from 'vitest';
import { isAccountMismatchResponse, toAccountMatch } from './accountMatch';
import { draftBelongsTo } from './localPersistence';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('isAccountMismatchResponse', () => {
  it('recognizes only a 409 with code ACCOUNT_MISMATCH, leaving the body readable', async () => {
    const res = json(409, { error: 'This browser is signed in to a different ERDBPro account.', code: 'ACCOUNT_MISMATCH' });
    expect(await isAccountMismatchResponse(res)).toBe(true);
    expect((await res.json()).code).toBe('ACCOUNT_MISMATCH');
  });

  it('keeps a version conflict a version conflict', async () => {
    expect(await isAccountMismatchResponse(json(409, { error: 'Version conflict', code: 'VERSION_CONFLICT' }))).toBe(false);
    expect(await isAccountMismatchResponse(new Response('not json', { status: 409 }))).toBe(false);
    expect(await isAccountMismatchResponse(json(403, { code: 'ACCOUNT_MISMATCH' }))).toBe(false);
  });
});

describe('toAccountMatch', () => {
  it('maps anything unexpected to unknown', () => {
    expect(toAccountMatch('match')).toBe('match');
    expect(toAccountMatch('mismatch')).toBe('mismatch');
    expect(toAccountMatch(undefined)).toBe('unknown');
    expect(toAccountMatch('MISMATCH')).toBe('unknown');
  });
});

describe('draftBelongsTo', () => {
  it('lets a draft go out only with its owner, or with anyone when it predates owners', () => {
    expect(draftBelongsTo({ owner_user_id: 'user-a' }, 'user-a')).toBe(true);
    expect(draftBelongsTo({ owner_user_id: 'user-a' }, 'user-b')).toBe(false);
    expect(draftBelongsTo({ owner_user_id: 'user-a' }, '')).toBe(false);
    expect(draftBelongsTo({ owner_user_id: '' }, 'user-b')).toBe(true);
    expect(draftBelongsTo({}, 'user-b')).toBe(true);
  });
});
