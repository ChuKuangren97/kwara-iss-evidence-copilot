import {render, screen} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {createElement} from 'react';
import {MemoryRouter} from 'react-router';
import {describe, expect, it, vi} from 'vitest';
import {FACILITIES, ME, signedIn, stubApi} from './helpers';

const SHELL = {
  'GET /me': ME,
  'GET /facilities': {items: FACILITIES, next_cursor: null},
  'GET /health': {status: 'ok', database: 'ok', workflows: ['evidence_analysis', 'historical_intelligence']},
  'GET /investigations': {items: [], next_cursor: null},
  'GET /documents': {items: [], next_cursor: null},
};

async function renderApp(route = '/', env: Record<string, string> = {}) {
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  vi.resetModules(); // auth configuration is read when the module loads
  const {App} = await import('../src/app/App');
  return render(createElement(MemoryRouter, {initialEntries: [route]}, createElement(App)));
}

describe('App', () => {
  it.each([[true, 'dark'], [false, 'light']])('resolves the system theme so Astryx and the app agree (OS dark: %s)', async (osDark, theme) => {
    localStorage.setItem('iss.mode', 'system');
    vi.stubGlobal('matchMedia', (q: string) => ({matches: osDark && q.includes('dark'), media: q, addEventListener() {}, removeEventListener() {}}));
    await renderApp('/', {SUPABASE_URL: ''});
    // An unresolved "system" left Astryx's light-dark() text following the OS on a light page: near-white headings.
    expect(document.documentElement.getAttribute('data-theme')).toBe(theme);
    vi.unstubAllGlobals();
    localStorage.removeItem('iss.mode');
  });

  it('asks for sign-in and explains missing configuration', async () => {
    await renderApp('/', {SUPABASE_URL: ''});
    expect(await screen.findByRole('heading', {name: 'Sign in'})).toBeTruthy();
    expect(screen.getByText('Sign-in is not configured')).toBeTruthy();
  });

  it('signs in through Supabase Auth and opens the workspace', async () => {
    const calls = stubApi({...SHELL});
    const fetchStub = vi.mocked(globalThis.fetch);
    const apiFetch = fetchStub.getMockImplementation()!;
    fetchStub.mockImplementation(async (input, init) => {
      if (String(input).startsWith('http://127.0.0.1:54321/auth/v1/token')) {
        calls.push({url: String(input), method: 'POST', headers: init!.headers as Record<string, string>, body: JSON.parse(init!.body as string)});
        return new Response(JSON.stringify({access_token: 'jwt', expires_at: Date.now() / 1000 + 3600}), {status: 200});
      }
      return apiFetch(input as string, init);
    });
    await renderApp('/', {SUPABASE_URL: 'http://127.0.0.1:54321'});
    expect(await screen.findByText('Local development sign-in')).toBeTruthy();
    await userEvent.type(screen.getByRole('textbox', {name: /Email/}), 'supervisor.a@demo.invalid');
    await userEvent.type(screen.getByLabelText(/Password/), 'a-password');
    await userEvent.click(screen.getByRole('button', {name: 'Sign in'}));
    expect(await screen.findByText('Supervision intelligence, in motion.')).toBeTruthy();
    expect(calls.find(c => c.url.includes('/auth/v1/token'))!.body).toEqual({email: 'supervisor.a@demo.invalid', password: 'a-password'});
    expect(calls.filter(c => c.url === '/api/v1/me').at(-1)!.headers.Authorization).toBe('Bearer jwt'); // the first is the public-demo check
  });

  it('shows the sign-in error from Supabase Auth', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({error: 'invalid_grant', error_description: 'Invalid login credentials'}), {status: 400})));
    await renderApp('/', {SUPABASE_URL: 'http://127.0.0.1:54321'});
    await userEvent.type(await screen.findByRole('textbox', {name: /Email/}), 'x@demo.invalid');
    await userEvent.type(screen.getByLabelText(/Password/), 'wrong');
    await userEvent.click(screen.getByRole('button', {name: 'Sign in'}));
    expect(await screen.findByText('Invalid login credentials')).toBeTruthy();
  });

  it('routes between screens and marks unbuilt capabilities', async () => {
    signedIn();
    stubApi(SHELL);
    await renderApp('/', {SUPABASE_URL: 'http://127.0.0.1:54321'});
    expect(await screen.findByText('Verified resolutions')).toBeTruthy();
    expect(await screen.findAllByText('Not yet implemented')).toBeTruthy(); // unbuilt, not zero
    await userEvent.click(screen.getByRole('link', {name: 'Reports'}));
    expect(await screen.findByRole('heading', {name: 'One report per investigation.', level: 1})).toBeTruthy();
    expect(screen.getByRole('link', {name: 'Corrective Actions'})).toBeTruthy();
    await userEvent.click(screen.getByRole('link', {name: 'Evidence Library'}));
    expect(await screen.findByRole('heading', {name: 'Trace every claim to a source.', level: 1})).toBeTruthy();
    await userEvent.click(screen.getByRole('link', {name: /^Investigations/}));
    expect(await screen.findByRole('heading', {name: 'AI investigations', level: 1})).toBeTruthy();
    expect(screen.getByRole('navigation', {name: 'Breadcrumb'}).textContent).toBe('Investigations');
  });

  it('opens read-only without sign-in when the backend runs the public demo', async () => {
    const calls = stubApi({...SHELL, 'GET /me': {...ME, display_name: 'Public demo (read-only)', role: 'viewer'}});
    await renderApp('/investigations', {SUPABASE_URL: 'http://127.0.0.1:54321'});
    expect(await screen.findByText('Public judging demo: read-only')).toBeTruthy();
    expect(await screen.findByRole('heading', {name: 'AI investigations', level: 1})).toBeTruthy();
    expect(screen.queryByRole('heading', {name: 'Sign in'})).toBeNull();
    expect(screen.queryByRole('link', {name: 'Start investigation'})).toBeNull();
    expect(calls.every(c => !c.headers.Authorization)).toBe(true);
  });

  it('returns to sign-in when the backend rejects the token', async () => {
    signedIn();
    stubApi({...SHELL, 'GET /me': [401, {error: {code: 'unauthenticated', message: 'Invalid or expired token'}}]});
    await renderApp('/', {SUPABASE_URL: 'http://127.0.0.1:54321'});
    expect(await screen.findByRole('heading', {name: 'Sign in'})).toBeTruthy();
  });
});
