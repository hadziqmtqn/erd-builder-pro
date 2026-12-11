import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SsoLogin } from './SsoLogin';

describe('ERD-007.6 Cloud sign-in', () => {
  it('names the sign-in button in plain words and explains where it goes', () => {
    const html = renderToStaticMarkup(createElement(SsoLogin, { configured: true, loginUrl: '/api/sso/login', onLogin: () => {} }));
    expect(html).toContain('Sign in or create an account');
    expect(html).toContain('You continue on the ERD Builder Pro account site (ERDBPro SSO), then come back here.');
    expect(html).not.toContain('Continue with ERDBPro SSO');
  });
});
