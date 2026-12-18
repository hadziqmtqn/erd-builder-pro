import { describe, expect, it } from 'vitest';
import { lockedTeamBillingUrl } from './LockedTeamDialog';

describe('Locked Cloud Team billing link (BUG-124)', () => {
  it('points at the Team billing page in the SaaS account', () => {
    expect(lockedTeamBillingUrl({ id: 't', name: 'Acme', canManage: true, manageUrl: 'https://www.erdbuilderpro.com/organizations/0d5f' }))
      .toBe('https://www.erdbuilderpro.com/organizations/0d5f/billing');
    expect(lockedTeamBillingUrl({ id: 't', name: 'Acme', canManage: true, manageUrl: 'https://saas.test/organizations/0d5f/' }))
      .toBe('https://saas.test/organizations/0d5f/billing');
  });

  it('gives no link without a valid organization URL', () => {
    expect(lockedTeamBillingUrl({ id: 't', name: 'Acme', canManage: true })).toBeNull();
    expect(lockedTeamBillingUrl({ id: 't', name: 'Acme', canManage: true, manageUrl: 'not a url' })).toBeNull();
  });
});
