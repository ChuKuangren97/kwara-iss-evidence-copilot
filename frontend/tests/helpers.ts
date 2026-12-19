import {vi} from 'vitest';

export interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

/** Stub fetch with a route table: "METHOD /path" (query ignored) -> response body or [status, body]. */
export function stubApi(routes: Record<string, unknown>) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const path = input.split('?')[0].replace(/^\/api\/v1/, '');
    calls.push({url: input, method, headers: (init.headers ?? {}) as Record<string, string>, body: init.body ? JSON.parse(init.body as string) : undefined});
    const hit = routes[`${method} ${path}`];
    if (hit === undefined) return new Response(JSON.stringify({error: {code: 'not_found', message: `No stub for ${method} ${path}`}}), {status: 404});
    const [status, body] = Array.isArray(hit) && typeof hit[0] === 'number' ? hit as [number, unknown] : [200, hit];
    return new Response(JSON.stringify(body), {status: status as number, headers: {'Content-Type': 'application/json'}});
  }));
  return calls;
}

export function signedIn(email = 'supervisor.a@demo.invalid') {
  sessionStorage.setItem('iss.session', JSON.stringify({access_token: 'test-token', expires_at: Date.now() / 1000 + 3600, email}));
}

import {render} from '@testing-library/react';
import {createElement, type ReactNode} from 'react';
import {MemoryRouter, Route, Routes} from 'react-router';
import {Theme} from '@astryxdesign/core/theme';
import {LinkProvider} from '@astryxdesign/core/Link';
import {themes, defaultThemeSlug} from '../src/astryx-themes';
import {RouterLink} from '../src/app/RouterLink';
import {SessionContext} from '../src/app/session';
import type {Facility, Me} from '../src/services/api/types';

export const ME: Me = {id: 'user-a', display_name: 'Demo Supervisor A', role: 'supervisor', lga_ids: ['lga-n'], facility_ids: []};
export const FACILITIES: Facility[] = [
  {id: 'fac-1', lga_id: 'lga-n', lga_name: 'Demo LGA North', name: 'Demo PHC 01', facility_type: 'primary_health_centre', is_synthetic: true},
  {id: 'fac-2', lga_id: 'lga-n', lga_name: 'Demo LGA North', name: 'Demo PHC 02', facility_type: 'primary_health_centre', is_synthetic: true},
];

/** Render inside the theme, router and a signed-in session, at `route`, with `routes` as path -> element. */
export function renderAt(route: string, routes: Record<string, ReactNode>, me: Me = ME) {
  const session = {me, facilities: FACILITIES, facility: (id: string) => FACILITIES.find(f => f.id === id)};
  return render(createElement(Theme, {theme: themes[defaultThemeSlug], mode: 'light', children:
    createElement(LinkProvider, {component: RouterLink, children:
      createElement(MemoryRouter, {initialEntries: [route], children:
        createElement(SessionContext.Provider, {value: session, children:
          createElement(Routes, null, ...Object.entries(routes).map(([path, element]) => createElement(Route, {key: path, path, element})))})})})}));
}
