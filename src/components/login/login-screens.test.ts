import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { elements, run, step, text } from '@/lib/testing-react';

const api = vi.hoisted(() => ({ apiFetch: vi.fn(), setAuthToken: vi.fn(), isInstalled: false }));
vi.mock('@/lib/api', () => ({
  apiFetch: api.apiFetch, setAuthToken: api.setAuthToken, getApiBaseUrl: () => '', getInstallMode: () => 'web', isInstalledApp: () => api.isInstalled,
}));

import { EntryForm, EntryProblem } from '@/components/entry/EntryPage';
import { EntryField, EntrySubmit, PasswordField } from '@/components/entry/EntryField';
import { Connecting } from '@/components/entry/StartScreens';
import { ForcePasswordChange } from '@/components/ForcePasswordChange';
import { Login } from '@/components/Login';
import { SsoLogin } from '@/components/SsoLogin';
import { Button } from '@/components/ui/button';
import { LinkAccount } from './LinkAccount';
import { PasswordLogin } from './PasswordLogin';
import { SetupAdmin } from './SetupAdmin';

const answer = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });
const find = (tree: ReactElement, type: unknown) => elements(tree).filter(element => element.type === type);
const field = (tree: ReactElement, label: string) => elements(tree).find(element => element.props.label === label)!.props as Record<string, any>;
const problem = (tree: ReactElement) => find(tree, EntryProblem)[0]?.props.title;
const type = (tree: ReactElement, label: string, value: string) => step(() => field(tree, label).onChange({ target: { value } }));
const submit = (tree: ReactElement) => step(() => find(tree, EntryForm)[0].props.onSubmit({ preventDefault() {} }));
const sentBody = (call = 0) => JSON.parse(api.apiFetch.mock.calls[call][1].body);

beforeEach(() => { api.apiFetch.mockReset(); api.setAuthToken.mockReset(); api.isInstalled = false; });
afterEach(() => vi.unstubAllGlobals());

describe('ERD-014.23 Self-host login', () => {
  const open = async () => {
    const onLogin = vi.fn();
    const screen = await run(() => PasswordLogin({ onLogin }));
    return { onLogin, get tree() { return screen.result.current; } };
  };
  const openFilled = async () => {
    const screen = await open();
    await type(screen.tree, 'Email', 'rani@toko.example');
    await type(screen.tree, 'Password', 'kata-sandi');
    return screen;
  };

  it('says below each empty field what is missing and sends nothing', async () => {
    const screen = await open();
    await submit(screen.tree);
    expect(field(screen.tree, 'Email').error).toBe('Enter your email.');
    expect(field(screen.tree, 'Password').error).toBe('Enter your password.');
    expect(api.apiFetch).not.toHaveBeenCalled();
    await type(screen.tree, 'Email', 'r');
    expect(field(screen.tree, 'Email').error).toBeUndefined();
    expect(field(screen.tree, 'Password').error).toBe('Enter your password.');
  });

  it('signs in with what the server answers', async () => {
    const screen = await openFilled();
    api.apiFetch.mockResolvedValue(answer(200, { token: 't', user: { id: 'u1' } }));
    await submit(screen.tree);
    expect(sentBody()).toEqual({ email: 'rani@toko.example', password: 'kata-sandi' });
    expect(api.setAuthToken).toHaveBeenCalledWith('t');
    expect(screen.onLogin).toHaveBeenCalledWith({ id: 'u1' });
  });

  it('marks both fields for a wrong login, keeps what was typed, and clears the mark with the next key', async () => {
    const screen = await openFilled();
    api.apiFetch.mockResolvedValue(answer(401, { error: 'Invalid credentials' }));
    await submit(screen.tree);
    expect(field(screen.tree, 'Password').error).toBe('Email or password is incorrect.');
    expect(field(screen.tree, 'Email')).toMatchObject({ value: 'rani@toko.example', 'aria-invalid': true, error: undefined });
    expect(field(screen.tree, 'Password').value).toBe('kata-sandi');
    await type(screen.tree, 'Email', 'rani@toko.exampl');
    expect(field(screen.tree, 'Email')['aria-invalid']).toBeUndefined();
    expect(field(screen.tree, 'Password').error).toBeUndefined();
  });

  it('shows a refusal that is not about the fields in the card, until something is typed', async () => {
    const screen = await openFilled();
    api.apiFetch.mockResolvedValue(answer(403, { code: 'TEAM_INACTIVE', error: 'secret server text' }));
    await submit(screen.tree);
    expect(problem(screen.tree)).toBe('Your team is not active');
    expect(field(screen.tree, 'Password').error).toBeUndefined();
    await type(screen.tree, 'Password', 'x');
    expect(problem(screen.tree)).toBeUndefined();
  });

  it('tells a server that cannot be reached from one that answers with a page instead of data', async () => {
    const screen = await openFilled();
    api.apiFetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await submit(screen.tree);
    expect(problem(screen.tree)).toBe('The server could not be reached');
    api.apiFetch.mockResolvedValueOnce(new Response('<html>', { status: 502 }));
    await submit(screen.tree);
    expect(problem(screen.tree)).toBe('The server could not finish this');
  });

  it('sends once while it waits, and keeps the fields readable', async () => {
    const screen = await openFilled();
    let finish = (_: Response) => {};
    api.apiFetch.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    // Not awaited: the answer comes later.
    await step(() => { void find(screen.tree, EntryForm)[0].props.onSubmit({ preventDefault() {} }); });
    await submit(screen.tree);
    expect(api.apiFetch).toHaveBeenCalledOnce();
    expect(find(screen.tree, EntrySubmit)[0].props.busy).toBe('Logging in');
    expect(field(screen.tree, 'Email').readOnly).toBe(true);
    await step(() => finish(answer(401)));
    expect(find(screen.tree, EntrySubmit)[0].props.busy).toBe(false);
  });
});

describe('ERD-014.23 which login a server has', () => {
  // `Login` only chooses between the installed apps and a server, so the server part is the element it returns.
  const open = async (response: Response | Error) => {
    api.apiFetch.mockImplementation(async () => { if (response instanceof Error) throw response; return response; });
    const props = { onLogin: vi.fn(), onGuestLogin: vi.fn() };
    const chosen = Login(props);
    const screen = await run(() => (chosen.type as (props: unknown) => ReactElement)(chosen.props));
    return { props, get tree() { return screen.result.current; } };
  };

  it('offers Guest only when the server says so', async () => {
    const on = await open(answer(200, { auth_mode: 'password', guest_mode: true }));
    expect(on.tree.type).toBe(PasswordLogin);
    expect(on.tree.props).toHaveProperty('onGuest', on.props.onGuestLogin);
    for (const config of [{ guest_mode: false }, {}]) expect((await open(answer(200, config))).tree.props).toHaveProperty('onGuest', undefined);
  });

  it('opens the Cloud sign-in and the first setup', async () => {
    expect((await open(answer(200, { auth_mode: 'sso', sso_configured: false }))).tree).toMatchObject({ type: SsoLogin, props: { configured: false, loginUrl: '/api/sso/login' } });
    expect((await open(answer(200, { needs_setup: true }))).tree.type).toBe(SetupAdmin);
  });

  it('never guesses a password login when the server did not answer, and asks again on request', async () => {
    const screen = await open(new TypeError('Failed to fetch'));
    expect(problem(screen.tree)).toBe('The server could not be reached');
    expect(text(screen.tree)).not.toContain('Password');
    api.apiFetch.mockResolvedValue(answer(200, { auth_mode: 'sso' }));
    await step(() => find(screen.tree, Button)[0].props.onClick());
    expect(screen.tree.type).toBe(SsoLogin);
  });

  it('waits with the start screen', async () => {
    const chosen = Login({ onLogin() {} });
    api.apiFetch.mockReturnValue(new Promise(() => {}));
    const screen = await run(() => (chosen.type as (props: unknown) => ReactElement)(chosen.props));
    expect(screen.result.current.type).toBe(Connecting);
  });
});

describe('ERD-014.23 Cloud sign-in', () => {
  const openAt = async (address: string) => {
    const replaceState = vi.fn();
    const assign = vi.fn();
    const screen = await run(() => SsoLogin({ configured: true, loginUrl: '/api/sso/login', onLogin() {} }), {
      location: { href: `https://cloud.example.com${address}`, assign }, history: { replaceState },
    });
    return { replaceState, assign, get tree() { return screen.result.current; } };
  };
  const html = (tree: ReactElement) => renderToStaticMarkup(tree);

  it('never asks for a password and goes to the account site', async () => {
    const screen = await openAt('/');
    expect(find(screen.tree, PasswordField)).toHaveLength(0);
    await step(() => find(screen.tree, Button)[0].props.onClick());
    expect(screen.assign).toHaveBeenCalledWith('/api/sso/login');
  });

  it.each([
    ['cancelled', 'Sign-in was cancelled', 'role="status"'], ['expired', 'This sign-in took too long', 'role="alert"'],
    ['conflict', 'Contact the Cloud administrator.', 'role="alert"'], ['failed', 'Sign-in was not completed', 'role="alert"'],
  ])('explains the outcome %s and removes it from the address', async (code, title, role) => {
    const screen = await openAt(`/?sso_error=${code}&x=1`);
    expect(html(screen.tree)).toContain(title);
    expect(html(screen.tree)).toContain(role);
    expect(screen.replaceState).toHaveBeenCalledWith({}, undefined, '/?x=1');
  });

  it('does not show text that someone put in the address', async () => {
    const screen = await openAt('/?sso_error=Call%20this%20number&error=Call%20this%20number');
    expect(html(screen.tree)).not.toContain('Call this number');
    expect(html(screen.tree)).toContain('Sign-in was not completed');
  });

  it('makes the button the second choice when another try cannot help', async () => {
    expect(find((await openAt('/?sso_error=conflict')).tree, Button)[0].props.variant).toBe('outline');
    expect(find((await openAt('/?sso_error=failed')).tree, Button)[0].props.variant).toBe('default');
  });

  it('opens the link form for an old account, and its failure returns to the sign-in', async () => {
    const screen = await openAt('/?sso_link=required');
    expect(screen.tree.type).toBe(LinkAccount);
    await step(() => screen.tree.props.onLeave(true));
    expect(screen.replaceState).toHaveBeenCalledWith({}, undefined, '/');
    expect(html(screen.tree)).toContain('Sign-in was not completed');
  });
});

describe('ERD-014.23 linking an old Cloud account', () => {
  const LABEL = 'Current Cloud password';
  const send = async (response: Response | Error) => {
    const props = { onLinked: vi.fn(), onLeave: vi.fn() };
    const screen = await run(() => LinkAccount(props));
    await type(screen.result.current, LABEL, 'lama');
    api.apiFetch.mockImplementation(async () => { if (response instanceof Error) throw response; return response; });
    await submit(screen.result.current);
    return { ...props, tree: screen.result.current };
  };

  it('hands over the linked user', async () => {
    expect((await send(answer(200, { user: { id: 'u1' } }))).onLinked).toHaveBeenCalledWith({ id: 'u1' });
  });

  it('asks for the password before anything is sent', async () => {
    const screen = await run(() => LinkAccount({ onLinked() {}, onLeave() {} }));
    await submit(screen.result.current);
    expect(field(screen.result.current, LABEL).error).toBe('Enter your current Cloud password.');
    expect(api.apiFetch).not.toHaveBeenCalled();
  });

  it('shows a wrong password below the field and keeps it', async () => {
    const { tree } = await send(answer(401, { code: 'SSO_LINK_PASSWORD' }));
    expect(field(tree, LABEL)).toMatchObject({ error: 'This password is not correct. Try again.', value: 'lama' });
  });

  it.each([['SSO_LINK_EXPIRED', 401, 'Time is up', 'Start again'], ['SSO_LINK_ACCOUNT_TAKEN', 409, 'This Cloud account is already linked', 'Back to sign-in'], ['SSO_LINK_IDENTITY_TAKEN', 409, 'This sign-in already has a Cloud account', 'Back to sign-in']])(
    'takes the form away for %s, because no password can change it', async (code, status, title, action) => {
      const { tree, onLeave } = await send(answer(status, { code }));
      expect(problem(tree)).toBe(title);
      expect(find(tree, PasswordField)).toHaveLength(0);
      const [button] = find(tree, Button);
      expect(text(button.props.children)).toBe(action);
      await step(() => button.props.onClick());
      expect(onLeave).toHaveBeenCalledWith();
    });

  it('goes back to the sign-in when the server could not finish, and stays for a network problem', async () => {
    expect((await send(answer(401, { code: 'SSO_LINK_FAILED' }))).onLeave).toHaveBeenCalledWith(true);
    expect(problem((await send(new TypeError('Failed to fetch'))).tree)).toBe('The server could not be reached');
    expect(problem((await send(answer(429))).tree)).toBe('Too many attempts');
  });
});

describe('ERD-014.23 required password change', () => {
  const open = async () => {
    const onComplete = vi.fn();
    const screen = await run(() => ForcePasswordChange({ user: { id: 'u1', mustChangePassword: true }, onComplete }));
    return { onComplete, get tree() { return screen.result.current; } };
  };
  const fill = async (screen: { readonly tree: ReactElement }, temporary: string, next: string, repeated: string) => {
    await type(screen.tree, 'Temporary password', temporary);
    await type(screen.tree, 'New password', next);
    await type(screen.tree, 'Confirm new password', repeated);
    await submit(screen.tree);
  };
  const errors = (tree: ReactElement) => ['Temporary password', 'New password', 'Confirm new password'].map(label => field(tree, label).error);

  it('has no way past it and explains each field', async () => {
    const screen = await open();
    expect(find(screen.tree, Button)).toHaveLength(0);
    await fill(screen, '', 'pendek7', 'lain');
    expect(errors(screen.tree)).toEqual(['Enter the temporary password you were given.', 'Use at least 8 characters.', 'This does not match the new password.']);
    expect(api.apiFetch).not.toHaveBeenCalled();
  });

  it('refuses a password that is too long for the server before it is sent', async () => {
    const screen = await open();
    const long = 'x'.repeat(129);
    await fill(screen, long, long, long);
    expect(errors(screen.tree)).toEqual(['This is not the temporary password you were given.', 'Use at most 128 characters.', undefined]);
    expect(api.apiFetch).not.toHaveBeenCalled();
  });

  it('saves eight characters and opens the app', async () => {
    const screen = await open();
    api.apiFetch.mockResolvedValue(answer(200, { user: { name: 'Rani' } }));
    await fill(screen, 'sementara', 'delapan8', 'delapan8');
    expect(sentBody()).toEqual({ currentPassword: 'sementara', newPassword: 'delapan8' });
    expect(screen.onComplete).toHaveBeenCalledWith({ id: 'u1', name: 'Rani', mustChangePassword: false });
  });

  it('puts a wrong temporary password below its own field, and anything else in the card', async () => {
    const screen = await open();
    api.apiFetch.mockResolvedValueOnce(answer(400, { code: 'CURRENT_PASSWORD_INCORRECT' }));
    await fill(screen, 'salah', 'delapan8', 'delapan8');
    expect(errors(screen.tree)).toEqual(['This is not the temporary password you were given.', undefined, undefined]);
    api.apiFetch.mockResolvedValueOnce(answer(500));
    await submit(screen.tree);
    expect(problem(screen.tree)).toBe('The server could not finish this');
    expect(screen.onComplete).not.toHaveBeenCalled();
  });

  it('shows and hides the three passwords together', async () => {
    const screen = await open();
    await step(() => field(screen.tree, 'New password').onShownChange(true));
    expect(find(screen.tree, PasswordField).map(element => element.props.shown)).toEqual([true, true, true]);
  });
});

describe('ERD-014.23 a field of the entry screens', () => {
  const html = (props: object) => renderToStaticMarkup(createElement(EntryField, { label: 'Email', hint: 'A hint', ...props } as never));

  it('ties its message to the field for a screen reader, in place of the hint', () => {
    const id = html({ error: 'Enter your email.' }).match(/aria-describedby="([^"]+)"/)![1];
    expect(html({ error: 'Enter your email.' })).toMatch(new RegExp(`<p id="${id}" role="alert"[^>]*>Enter your email.</p>`));
    expect(html({ error: 'Enter your email.' })).toContain('aria-invalid="true"');
    expect(html({ error: 'Enter your email.' })).not.toContain('A hint');
    expect(html({})).not.toContain('aria-invalid="');
  });

  it('has a button that says what it does to the password', () => {
    const password = renderToStaticMarkup(createElement(PasswordField, { label: 'Password' }));
    expect(password).toMatch(/<button[^>]*type="button"/);
    expect(password).toMatch(/aria-label="Show password"/);
    expect(password).toMatch(/aria-pressed="false"/);
  });
});
