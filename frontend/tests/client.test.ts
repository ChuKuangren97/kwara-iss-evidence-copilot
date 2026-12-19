import {describe, expect, it, vi} from 'vitest';
import {api, ApiError, setUnauthorizedHandler} from '../src/services/api/client';
import {getSession, refreshSession} from '../src/services/supabase/auth';
import {signedIn, stubApi} from './helpers';

describe('API client', () => {
  it('sends the session token to the configured base URL', async () => {
    signedIn();
    const calls = stubApi({'GET /me': {id: 'u1', display_name: 'Demo Supervisor A', role: 'supervisor', lga_ids: [], facility_ids: []}});
    expect((await api.me()).display_name).toBe('Demo Supervisor A');
    expect(calls[0].url).toBe('/api/v1/me');
    expect(calls[0].headers.Authorization).toBe('Bearer test-token');
  });

  it('turns the error envelope into an ApiError', async () => {
    signedIn();
    stubApi({'POST /investigations/x/executions': [409, {error: {code: 'gate_not_satisfied', message: 'Every finding must be confirmed or rejected first'}}]});
    const err = await api.startWorkflow('x', 'historical_intelligence').catch(e => e);
    expect(err).toBeInstanceOf(ApiError);
    expect([err.status, err.code, err.message]).toEqual([409, 'gate_not_satisfied', 'Every finding must be confirmed or rejected first']);
  });

  it('clears the session and notifies on 401', async () => {
    signedIn();
    const handler = vi.fn();
    setUnauthorizedHandler(handler);
    stubApi({'GET /me': [401, {error: {code: 'unauthenticated', message: 'Invalid or expired token'}}]});
    await expect(api.me()).rejects.toMatchObject({status: 401});
    expect(handler).toHaveBeenCalledOnce();
    expect(getSession()).toBeNull();
  });

  it('reports an unreachable backend as a network error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await expect(api.me()).rejects.toMatchObject({status: 0, code: 'network_error'});
  });

  it('follows cursors and passes filters', async () => {
    signedIn();
    let n = 0;
    vi.stubGlobal('fetch', vi.fn(async (input: string) => {
      n += 1;
      const page = n === 1 ? {items: [{id: 'a'}], next_cursor: 'a'} : {items: [{id: 'b'}], next_cursor: null};
      expect(input).toContain('status=analysis');
      if (n === 2) expect(input).toContain('cursor=a');
      return new Response(JSON.stringify(page), {status: 200});
    }));
    expect((await api.investigations({status: 'analysis'})).map(i => i.id)).toEqual(['a', 'b']);
  });

  it('treats an expired session as signed out', () => {
    sessionStorage.setItem('iss.session', JSON.stringify({access_token: 't', expires_at: Date.now() / 1000 - 1, email: 'x'}));
    expect(getSession()).toBeNull();
  });
});

describe('session refresh', () => {
  it('refreshes an expiring session with its refresh token before calling the API', async () => {
    sessionStorage.setItem('iss.session', JSON.stringify({access_token: 'old', refresh_token: 'r1', expires_at: Date.now() / 1000 + 10, email: 'x'}));
    const calls: {url: string; init?: RequestInit}[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
      calls.push({url: input, init});
      if (input.includes('grant_type=refresh_token')) {
        return new Response(JSON.stringify({access_token: 'new', refresh_token: 'r2', expires_at: Date.now() / 1000 + 3600}), {status: 200});
      }
      return new Response(JSON.stringify({id: 'u1'}), {status: 200});
    }));
    await api.me();
    expect(calls[0].url).toContain('/auth/v1/token?grant_type=refresh_token');
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({refresh_token: 'r1'});
    expect((calls[1].init?.headers as Record<string, string>).Authorization).toBe('Bearer new');
    expect(getSession()).toMatchObject({access_token: 'new', refresh_token: 'r2'});
  });

  it('signs out when the refresh is refused', async () => {
    sessionStorage.setItem('iss.session', JSON.stringify({access_token: 'old', refresh_token: 'r1', expires_at: Date.now() / 1000 - 5, email: 'x'}));
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({error: 'invalid_grant'}), {status: 400})));
    expect(await refreshSession()).toBeNull();
    expect(getSession()).toBeNull();
  });
});
