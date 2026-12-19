import {LinkProvider} from '@astryxdesign/core/Link';
import {Theme} from '@astryxdesign/core/theme';
import {useEffect, useState} from 'react';
import {Navigate, Route, Routes, useNavigate} from 'react-router';
import {defaultThemeSlug, themes} from '../astryx-themes';
import {HistoricalIntelligence} from '../features/history/HistoricalIntelligence';
import {EvidenceLibrary} from '../features/evidence-library/EvidenceLibrary';
import {Overview} from '../features/dashboard/Overview';
import {InvestigationList} from '../features/investigations/InvestigationList';
import {NewInvestigation} from '../features/investigations/NewInvestigation';
import {Workbench} from '../features/investigations/Workbench';
import {SignIn} from '../features/auth/SignIn';
import {API_BASE, setUnauthorizedHandler} from '../services/api/client';
import {getSession, signOut} from '../services/supabase/auth';
import {CorrectiveActions} from '../features/actions/CorrectiveActions';
import {InvestigationReport} from '../features/report/InvestigationReport';
import {ReportList} from '../features/report/ReportList';
import {AppFrame, type Mode} from './AppFrame';
import {RouterLink} from './RouterLink';

export function App() {
  const navigate = useNavigate();
  const [isSignedIn, setSignedIn] = useState(() => getSession() !== null);
  const [mode, setMode] = useState<Mode>(() => (localStorage.getItem('iss.mode') as Mode) ?? 'system');

  const [isPublic, setPublic] = useState<boolean | null>(null);

  useEffect(() => setUnauthorizedHandler(() => setSignedIn(false)), []);
  // A backend in public demo mode answers /me without a token, as a read-only viewer: open the app instead of sign-in.
  useEffect(() => {
    if (isSignedIn) return;
    fetch(`${API_BASE}/me`).then(r => (r.ok ? r.json() : null)).then(me => setPublic(me?.role === 'viewer'), () => setPublic(false));
  }, [isSignedIn]);
  useEffect(() => localStorage.setItem('iss.mode', mode), [mode]);
  // "system" is resolved here: the app's own colours switch on data-theme, while Astryx's light-dark() tokens follow the
  // colour scheme. Left unresolved, a dark OS gave light pages with near-white headings and figures.
  const osDark = useOsDark();
  const resolved = mode === 'system' ? (osDark ? 'dark' : 'light') : mode;

  return (
    <Theme theme={themes[defaultThemeSlug]} mode={resolved}>
      <LinkProvider component={RouterLink}>
        {!isSignedIn && !isPublic ? (
          isPublic === null ? null : <SignIn onSignedIn={() => setSignedIn(true)} />
        ) : (
          <Routes>
            {!isSignedIn && <Route path="sign-in" element={<SignIn onSignedIn={() => { setSignedIn(true); navigate('/'); }} />} />}
            <Route element={<AppFrame mode={mode} onModeChange={setMode} onSignOut={() => { signOut(); setSignedIn(false); navigate('/'); }} />}>
              <Route index element={<Overview />} />
              <Route path="investigations" element={<InvestigationList />} />
              <Route path="investigations/new" element={<NewInvestigation />} />
              <Route path="investigations/:id" element={<Workbench />} />
              <Route path="evidence" element={<EvidenceLibrary />} />
              <Route path="historical" element={<HistoricalIntelligence />} />
              <Route path="actions" element={<CorrectiveActions />} />
              <Route path="verification" element={<CorrectiveActions key="v" mode="verification" />} />
              <Route path="investigations/:id/report" element={<InvestigationReport />} />
              <Route path="reports" element={<ReportList />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        )}
      </LinkProvider>
    </Theme>
  );
}

const OS_DARK = '(prefers-color-scheme: dark)';

function useOsDark() {
  const [isDark, setDark] = useState(() => window.matchMedia?.(OS_DARK).matches === true);
  useEffect(() => {
    const query = window.matchMedia?.(OS_DARK);
    if (!query) return;
    const update = () => setDark(query.matches);
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);
  return isDark;
}
