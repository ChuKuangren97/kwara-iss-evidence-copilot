import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {Selector} from '@astryxdesign/core/Selector';
import {Spinner} from '@astryxdesign/core/Spinner';
import {VStack} from '@astryxdesign/core/VStack';
import {
  ArrowPathRoundedSquareIcon, BoltIcon, ChartBarIcon, FolderOpenIcon, MagnifyingGlassIcon, MoonIcon, ShieldCheckIcon,
  Squares2X2Icon, SunIcon,
} from '@heroicons/react/24/outline';
import {useEffect, useMemo, useRef, useState, type ComponentType, type SVGProps} from 'react';
import {Link, NavLink, Outlet, useLocation, useNavigate} from 'react-router';
import {CLOSED, humanize} from '../components/ui/labels';
import {useApi} from '../hooks/useApi';
import {api} from '../services/api/client';
import type {Investigation} from '../services/api/types';
import {SessionContext} from './session';

export type Mode = 'system' | 'light' | 'dark';
type Icon = ComponentType<SVGProps<SVGSVGElement>>;

function NavItem({to, icon: I, label, count}: {to: string; icon: Icon; label: string; count?: number}) {
  return (
    <NavLink to={to} end={to === '/'} className="nav-item" title={label} aria-label={count === undefined ? label : `${label}, ${count} active`}>
      <I className="nav-ico" aria-hidden /><span className="nav-label">{label}</span>
      {count !== undefined && <span className="nav-count" aria-hidden>{count}</span>}
    </NavLink>
  );
}

/** A section the reference shows but the backend does not support yet: visible, labelled, not clickable. */
function NotBuilt({icon: I, label, when}: {icon: Icon; label: string; when: string}) {
  return (
    <span className="nav-item" aria-disabled="true" title={`${label}: not built yet (${when})`} aria-label={`${label}, not built yet (${when})`}>
      <I className="nav-ico" aria-hidden /><span className="nav-label">{label}</span><span className="nav-soon">{when}</span>
    </span>
  );
}

function Crumbs({investigations}: {investigations: Investigation[]}) {
  const {pathname} = useLocation();
  const [, section, id] = pathname.split('/');
  const name = ({investigations: 'Investigations', evidence: 'Evidence Library', historical: 'Historical Intelligence', actions: 'Corrective Actions', verification: 'Verification'} as Record<string, string>)[section] ?? 'Overview';
  if (!id) return <nav className="crumbs" aria-label="Breadcrumb"><b>{name}</b></nav>;
  const leaf = id === 'new' ? 'New investigation' : investigations.find(i => i.id === id)?.reference ?? 'Investigation';
  return (
    <nav className="crumbs" aria-label="Breadcrumb">
      <Link to={`/${section}`}>{name}</Link><span aria-hidden>/</span><b>{leaf}</b>
    </nav>
  );
}

function GlobalSearch({investigations, facilityName}: {investigations: Investigation[]; facilityName: (id: string) => string}) {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [isOpen, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && e.target.closest('input, textarea, [contenteditable]');
      if (e.key === '/' && !typing) { e.preventDefault(); input.current?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const term = q.trim().toLowerCase();
  const hits = term ? investigations.filter(i => `${i.reference} ${i.objective} ${facilityName(i.facility_id)}`.toLowerCase().includes(term)).slice(0, 6) : [];
  const go = (path: string) => { setOpen(false); setQ(''); navigate(path); };
  return (
    <div className="global-search" role="search" onBlur={e => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}>
      <MagnifyingGlassIcon aria-hidden />
      <input ref={input} type="search" value={q} placeholder="Search investigations and facilities" aria-label="Search investigations"
        onChange={e => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
        onKeyDown={e => { if (e.key === 'Enter' && hits[0]) go(`/investigations/${hits[0].id}`); if (e.key === 'Escape') setOpen(false); }} />
      <kbd>/</kbd>
      {isOpen && term && (
        <div className="gs-results">
          {hits.length ? hits.map(i => (
            <button key={i.id} type="button" className="plain-btn gs-item" onClick={() => go(`/investigations/${i.id}`)}>
              <span className="gs-kind">Investigation · {i.reference}</span>
              <span className="gs-title">{i.objective}</span>
              <span className="gs-meta">{facilityName(i.facility_id)} · {i.supervision_period}</span>
            </button>
          )) : <p className="gs-empty">No investigation matches "{q.trim()}".</p>}
        </div>
      )}
    </div>
  );
}

export function AppFrame({mode, onModeChange, onSignOut}: {mode: Mode; onModeChange: (m: Mode) => void; onSignOut: () => void}) {
  const session = useApi(async signal => {
    const [me, facilities] = await Promise.all([api.me(signal), api.facilities(signal)]);
    return {me, facilities};
  }, []);
  const health = useApi(() => api.health(), []);
  const runnable = Array.isArray(health.data?.workflows) ? health.data.workflows : undefined; // an older backend does not report them
  const {pathname} = useLocation();
  const navigate = useNavigate();
  // Reloaded on navigation so counts and breadcrumbs follow newly created investigations.
  const investigations = useApi(signal => api.investigations({}, signal), [pathname.split('/')[1]]);
  const [isProfileOpen, setProfileOpen] = useState(false);
  const value = useMemo(() => session.data && {
    ...session.data,
    facility: (id: string) => session.data!.facilities.find(f => f.id === id),
  }, [session.data]);
  const list = investigations.data ?? [];
  const facilityName = (id: string) => value?.facility(id)?.name ?? '';
  const isDark = mode === 'dark' || (mode === 'system' && window.matchMedia?.('(prefers-color-scheme: dark)').matches === true);
  const initials = value?.me.display_name.split(/\s+/).filter(w => /^[A-Za-z]/.test(w)).slice(-2).map(w => w[0]).join('').toUpperCase();

  let content;
  if (session.error) {
    const isForbidden = (session.error as {status?: number}).status === 403;
    content = <Banner status="error" title={isForbidden ? 'This account has no access to the application' : 'Could not load your account'}
      description={session.error.message} endContent={<Button label="Try again" size="sm" onClick={session.reload} />} />;
  } else if (!value) {
    content = <VStack align="center" padding={8}><Spinner label="Loading your workspace…" /></VStack>;
  } else {
    content = <SessionContext.Provider value={value}>
      {value.me.role === 'viewer' && <Banner status="info" title="Public judging demo: read-only"
        description="You are viewing synthetic demonstration data without signing in. Actions that change records are turned off." />}
      <Outlet />
    </SessionContext.Provider>;
  }

  return (
    <div className="app app-canvas">
      <a className="skip" href="#main">Skip to content</a>
      <aside className="sidebar" aria-label="Primary navigation">
        <Link to="/" className="brand" aria-label="ISS Copilot, overview">
          <span className="brand-mark" aria-hidden>
            <svg viewBox="0 0 32 32" fill="none"><path d="M6 22.5 12 9l5 11 4.5-8 4.5 10.5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /><circle cx="12" cy="9" r="2.4" fill="currentColor" /><circle cx="21.5" cy="12" r="2.4" fill="currentColor" /></svg>
          </span>
          <span className="brand-text"><strong>ISS Copilot</strong><small>Kwara · AI Summit 2.0</small></span>
        </Link>
        <form className="side-search" role="search" onSubmit={e => {
          e.preventDefault();
          const q = new FormData(e.currentTarget).get('q')?.toString().trim();
          e.currentTarget.reset();
          navigate(`/investigations${q ? `?q=${encodeURIComponent(q)}` : ''}`);
        }}>
          <MagnifyingGlassIcon aria-hidden />
          <input name="q" type="search" placeholder="Find investigation…" aria-label="Find an investigation" />
        </form>
        <nav className="side-nav" aria-label="Sections">
          <span className="nav-group">Investigate</span>
          <NavItem to="/" icon={Squares2X2Icon} label="Overview" />
          <NavItem to="/investigations" icon={MagnifyingGlassIcon} label="Investigations" count={investigations.data && list.filter(i => !CLOSED.includes(i.status)).length} />
          <NavItem to="/historical" icon={ArrowPathRoundedSquareIcon} label="Historical Intelligence" />
          <span className="nav-group">Operate</span>
          <NavItem to="/actions" icon={BoltIcon} label="Corrective Actions" />
          <NavItem to="/verification" icon={ShieldCheckIcon} label="Verification" />
          <span className="nav-group">Evidence</span>
          <NavItem to="/evidence" icon={FolderOpenIcon} label="Evidence Library" />
          <NotBuilt icon={ChartBarIcon} label="Reports" when="Per case" />
        </nav>
        <div className="side-foot">
          <div className={`agent-chip${health.error ? ' is-down' : ''}`} role="status">
            <span className="agent-dot" />
            <span>
              <b>{health.isLoading ? 'Checking backend…' : health.data ? 'Backend online' : 'Backend unreachable'}</b>
              <small>{runnable ? `${runnable.length} workflow${runnable.length === 1 ? '' : 's'} runnable` : health.isLoading ? '' : 'Workflows not reported'}</small>
            </span>
          </div>
          <p className="demo-note">Synthetic demonstration data. No PHC records or Kwara government systems are connected.</p>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <Crumbs investigations={list} />
          <div className="top-actions">
            <GlobalSearch investigations={list} facilityName={facilityName} />
            <button type="button" className="plain-btn icon-btn" aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              onClick={() => onModeChange(isDark ? 'light' : 'dark')}>
              {isDark ? <SunIcon aria-hidden /> : <MoonIcon aria-hidden />}
            </button>
            {value && (
              <div className="profile-wrap" onBlur={e => !e.currentTarget.contains(e.relatedTarget) && setProfileOpen(false)}>
                <button type="button" className="plain-btn profile" aria-expanded={isProfileOpen} aria-label={`Account: ${value.me.display_name}`}
                  onClick={() => setProfileOpen(o => !o)}>
                  <span className="avatar" aria-hidden>{initials || '?'}</span>
                  <span className="profile-text"><b>{value.me.display_name}</b><small>{humanize(value.me.role)}</small></span>
                </button>
                {isProfileOpen && (
                  <div className="popover">
                    <p>{value.me.role === 'viewer' ? 'Not signed in · read-only public demo' : `Signed in as ${value.me.display_name} · ${humanize(value.me.role)}`}</p>
                    <Selector label="Colour mode" size="sm" value={mode} onChange={v => onModeChange((v ?? 'system') as Mode)}
                      options={[{value: 'system', label: 'Match system'}, {value: 'light', label: 'Light'}, {value: 'dark', label: 'Dark'}]} />
                    {value.me.role === 'viewer' ? <Button label="Sign in" size="sm" href="/sign-in" /> : <Button label="Sign out" size="sm" onClick={onSignOut} />}
                  </div>
                )}
              </div>
            )}
          </div>
        </header>
        <main className="main-inner" id="main" tabIndex={-1}>{content}</main>
      </div>
    </div>
  );
}
