import { describe, expect, it } from 'vitest';
import { licenseHeadline, normalizeStatus } from './LicenseTab';

describe('License settings status (BUG-127)', () => {
  it('reads an expired stored license from the snake_case status body', () => {
    const status = normalizeStatus({
      active: false,
      code: 'LICENSE_EXPIRED',
      has_stored_license: true,
      plan_code: 'sh_starter_monthly',
      code_last_four: 'E822',
      last_checked_at: '2026-12-12T01:55:59.562Z',
      usage: { team_count: 2, member_count: 3 },
    });

    expect(status).toMatchObject({
      active: false,
      hasStoredLicense: true,
      planCode: 'sh_starter_monthly',
      codeLastFour: 'E822',
      lastCheckedAt: '2026-12-12T01:55:59.562Z',
      usage: { teamCount: 2, memberCount: 3 },
    });
    expect(licenseHeadline(status)).toBe('License expired');
  });

  it('keeps "no license" only for an instance that never stored one', () => {
    const status = normalizeStatus({ active: false, code: 'LICENSE_NOT_ACTIVATED', has_stored_license: false });

    expect(status.hasStoredLicense).toBe(false);
    expect(licenseHeadline(status)).toBe('No commercial license is active');
  });

  it('names other failures of a stored license as unverifiable', () => {
    expect(licenseHeadline(normalizeStatus({ active: false, code: 'LICENSE_STATE_INVALID', has_stored_license: true })))
      .toBe("License can't be verified");
  });

  it('treats an active license as stored', () => {
    const status = normalizeStatus({ active: true, plan_code: 'sh_starter_monthly' });

    expect(status.hasStoredLicense).toBe(true);
    expect(licenseHeadline(status)).toBe('Active: sh_starter_monthly');
  });
});
