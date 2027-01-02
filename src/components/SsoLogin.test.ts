import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SsoLogin } from './SsoLogin';

// What it does with an answer of the server is tested in `login/login-screens.test.ts`.
describe('ERD-007.6 Cloud sign-in', () => {
  const render = (configured: boolean) => renderToStaticMarkup(createElement(SsoLogin, { configured, loginUrl: '/api/sso/login', onLogin: () => {} }));

  it('names the sign-in button in plain words and explains where it goes', () => {
    const html = render(true);
    expect(html).toContain('Sign in or create an account');
    expect(html).toContain('You continue on the ERD Builder Pro account site, then come back here.');
    expect(html).not.toContain('SSO');
  });

  it('says that a server without its configuration cannot sign anyone in', () => {
    const html = render(false);
    expect(html).toContain('Sign-in is not available yet');
    expect(html).toMatch(/<button[^>]*disabled/);
  });
});
