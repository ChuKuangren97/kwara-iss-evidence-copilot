import {Badge} from '@astryxdesign/core/Badge';
import {Button} from '@astryxdesign/core/Button';
import {Link} from 'react-router';
import {useSession} from '../../app/session';
import {CLASSIFICATION, eventTitle, findingLabel, STATUS, timeAgo} from '../../components/ui/labels';
import {CardHead, PageHead} from '../../components/ui/PageHead';
import {useApi} from '../../hooks/useApi';
import {api} from '../../services/api/client';
import type {AuditEvent, Finding, Investigation} from '../../services/api/types';
import {type Figure, figures, isActive, leadCase} from './figures';

const settled = <T,>(r: PromiseSettledResult<T>) => (r.status === 'fulfilled' ? r.value : undefined);

/** Every source loads on its own: one failed request marks its own card as failed, never the whole page. */
async function loadOverview(signal: AbortSignal) {
  const [inv, docs] = await Promise.allSettled([api.investigations({}, signal), api.documents(undefined, signal)]);
  const investigations = settled(inv);
  const active = investigations?.filter(isActive) ?? [];
  const recent = [...(investigations ?? [])].sort((a, b) => b.opened_at.localeCompare(a.opened_at));
  const [found, timelines] = await Promise.all([
    Promise.allSettled(active.map(i => api.findings(i.id, signal))),
    Promise.allSettled(recent.slice(0, 5).map(i => api.timeline(i.id, signal))),
  ]);
  const findings = Object.fromEntries(active.map((i, k) => [i.id, settled(found[k])]));
  const events = !timelines.length || timelines.some(t => t.status === 'fulfilled')
    ? timelines.flatMap(t => settled(t) ?? []).sort((a, b) => b.occurred_at.localeCompare(a.occurred_at)) : undefined;
  return {investigations, documents: settled(docs), findings, recent, events: events as AuditEvent[] | undefined};
}

function Metric({label, figure, tint, spark}: {label: string; figure?: Figure; tint: string; spark?: number[]}) {
  return (
    <article className="metric" style={{'--tint': tint} as React.CSSProperties}>
      <p className="metric-label">{label}</p>
      {!figure ? <p className="metric-value is-na">Loading…</p>
        : figure.state === 'value' ? <p className="metric-value">{figure.value.toLocaleString()}</p>
          : <p className="metric-value is-na">{figure.state === 'failed' ? 'Failed to retrieve' : figure.state === 'not_built' ? 'Not yet implemented' : 'Not available'}</p>}
      <p className={`metric-foot${figure?.state === 'value' && figure.tone ? ` ${figure.tone}` : ''}`}>{figure?.foot ?? ''}</p>
      {spark && spark.some(Boolean) && <Spark values={spark} />}
    </article>
  );
}

function Spark({values}: {values: number[]}) {
  const max = Math.max(...values), min = Math.min(...values), span = max - min || 1;
  const pts = values.map((v, i) => [i * (100 / (values.length - 1)), 26 - ((v - min) / span) * 22]);
  return (
    <svg className="spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden>
      <path d={`M${pts.map(p => p.join(' ')).join(' L')}`} fill="none" stroke="var(--accent)" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

const MONTH = new Intl.DateTimeFormat(undefined, {month: 'short'});
function lastMonths(n: number) {
  const now = new Date();
  return Array.from({length: n}, (_, k) => new Date(now.getFullYear(), now.getMonth() - n + 1 + k, 1));
}
const inMonth = (iso: string, m: Date) => { const d = new Date(iso); return d.getFullYear() === m.getFullYear() && d.getMonth() === m.getMonth(); };

/** Investigations opened per month over the last seven months: counted, not projected. */
function OpenedChart({investigations}: {investigations: Investigation[]}) {
  const months = lastMonths(7);
  const counts = months.map(m => investigations.filter(i => inMonth(i.opened_at, m)).length);
  const max = Math.max(1, ...counts) * 1.15, w = 560, h = 180, pad = 28;
  const x = (k: number) => pad + k * ((w - pad * 2) / (months.length - 1));
  const y = (v: number) => h - pad - (v / max) * (h - pad * 2);
  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Investigations opened per month: ${months.map((m, k) => `${MONTH.format(m)} ${counts[k]}`).join(', ')}`}>
        {[0, 0.5, 1].map(f => <line key={f} x1={pad} x2={w - pad} y1={pad + f * (h - pad * 2)} y2={pad + f * (h - pad * 2)} stroke="var(--border)" strokeDasharray="3 4" />)}
        <path d={`M${counts.map((v, k) => `${x(k).toFixed(1)} ${y(v).toFixed(1)}`).join(' L')}`} fill="none" stroke="var(--accent)" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />
        {counts.map((v, k) => (
          <g key={k}>
            <circle cx={x(k)} cy={y(v)} r="3.2" fill="var(--accent)"><title>{`${MONTH.format(months[k])}: ${v}`}</title></circle>
            <text x={x(k)} y={y(v) - 9} textAnchor="middle" fontSize="10" fontFamily="var(--font-mono)" fill="var(--text-2)">{v}</text>
            <text x={x(k)} y={h - 8} textAnchor="middle" fontSize="9" fontFamily="var(--font-mono)" fill="var(--muted)">{MONTH.format(months[k])}</text>
          </g>
        ))}
      </svg>
      <figcaption className="chart-legend"><span><i />Investigations opened</span></figcaption>
    </figure>
  );
}

const COLOR: Record<string, string> = {
  confirmed_finding: 'var(--success)', contradictory_evidence: 'var(--coral)', missing_evidence: 'var(--amber)', incomplete_evidence: '#C99A3E',
  unverified_claim: 'var(--aqua)', potential_risk: 'var(--electric)', ai_hypothesis: '#8A5AD6',
};

/** The reference's issue-distribution donut, over the classifications of current findings in active cases. */
function Donut({findings}: {findings: Finding[]}) {
  const rows = Object.keys(CLASSIFICATION).map(k => ({k, n: findings.filter(f => f.classification === k).length})).filter(r => r.n);
  const total = findings.length, r = 52, c = 2 * Math.PI * r;
  let acc = 0;
  return (
    <div className="donut-wrap">
      <svg viewBox="0 0 140 140" role="img" aria-label={`Findings by classification: ${rows.map(x => `${CLASSIFICATION[x.k as keyof typeof CLASSIFICATION].label} ${x.n}`).join(', ')}`}>
        {rows.map(x => {
          const len = (x.n / total) * c, off = acc;
          acc += len;
          return <circle key={x.k} cx="70" cy="70" r={r} fill="none" stroke={COLOR[x.k]} strokeWidth="18" strokeDasharray={`${Math.max(len - 2, 1)} ${c - len + 2}`}
            strokeDashoffset={-off} transform="rotate(-90 70 70)" />;
        })}
        <text x="70" y="68" textAnchor="middle" fontSize="22" fontFamily="var(--font-display)" style={{fontWeight: 'var(--fw-figure)'}} fill="var(--text)">{total}</text>
        <text x="70" y="84" textAnchor="middle" fontSize="8" fill="var(--muted)" fontFamily="var(--font-mono)">FINDINGS</text>
      </svg>
      <div className="chart-legend vertical">
        {rows.map(x => <span key={x.k}><i style={{background: COLOR[x.k]}} />{CLASSIFICATION[x.k as keyof typeof CLASSIFICATION].label} <b>{Math.round((x.n / total) * 100)}%</b></span>)}
      </div>
    </div>
  );
}

function Failed({what}: {what: string}) {
  return <p className="empty"><b>Failed to retrieve {what}</b>The backend did not answer this request. Reload the page to try again.</p>;
}

export function Overview() {
  const {facility} = useSession();
  const state = useApi(loadOverview, []);
  const data = state.data;
  const fig = data && figures(data);
  const active = data?.investigations?.filter(isActive) ?? [];
  const current = active.flatMap(i => data?.findings[i.id] ?? []);
  const critical = current.filter(f => f.human_review_status === 'pending' && ['contradictory_evidence', 'missing_evidence', 'unverified_claim'].includes(f.classification));
  const lead = data && leadCase(active, data.findings);
  const byId = new Map((data?.investigations ?? []).map(i => [i.id, i]));
  const perFacility = Object.entries(current.filter(f => f.human_review_status === 'pending')
    .reduce<Record<string, number>>((acc, f) => { const fid = byId.get(f.investigation_id)?.facility_id ?? ''; acc[fid] = (acc[fid] ?? 0) + 1; return acc; }, {}))
    .map(([fid, n]) => ({label: facility(fid)?.name ?? 'Facility outside your view', n})).sort((a, b) => b.n - a.n);
  const months = lastMonths(7);
  const loading = <p className="empty">Loading…</p>;

  return (
    <>
      <PageHead eyebrow="Operational intelligence · synthetic data" title="Supervision intelligence, in motion."
        lede="Investigations are examining supervision evidence across facilities. Review findings, examine the evidence trail and make the decisions that move cases toward verified outcomes. Every figure is counted live from records in your scope."
        actions={<>
          {lead ? <Button label="Open active investigation" variant="primary" href={`/investigations/${lead.id}`} tooltip="The active case with the most findings awaiting your decision" />
            : <Button label="Open active investigation" variant="primary" isDisabled tooltip={data ? 'No active investigation in your scope' : 'Loading'} />}
          <Button label="Programme report" variant="secondary" isDisabled tooltip="Reports are not built yet" />
        </>} />
      {state.error && <Failed what="the overview" />}
      <section className="metric-row" aria-label="Key figures">
        <Metric label="Active investigations" figure={fig?.active} tint="rgba(66,99,235,.14)"
          spark={data?.investigations && months.map(m => data.investigations!.filter(i => inMonth(i.opened_at, m)).length)} />
        <Metric label="Source records" figure={fig?.records} tint="rgba(22,184,166,.14)" />
        <Metric label="Awaiting human review" figure={fig?.awaiting} tint="rgba(242,183,93,.18)" />
        <Metric label="Verified resolutions" figure={fig?.verified} tint="rgba(14,156,134,.14)" />
      </section>
      <div className="ov-grid">
        <section className="card chart-card">
          <CardHead title="Investigation activity" sub="Cases opened per month · synthetic data" aside={<span className="tag">last 7 months</span>} />
          {!data ? loading : data.investigations ? <OpenedChart investigations={data.investigations} /> : <Failed what="investigations" />}
        </section>
        <section className="card chart-card">
          <CardHead title="Issue distribution" sub="Current findings in active cases, by classification" />
          {!data ? loading : !data.investigations ? <Failed what="investigations" />
            : current.length ? <Donut findings={current} /> : <p className="empty"><b>No findings yet</b>Findings appear here once an analysis completes.</p>}
        </section>
      </div>
      <div className="ov-grid">
        <section className="card">
          <CardHead title="Facility comparison" sub="Findings awaiting review, per facility" aside={<Link className="link" to="/investigations">All cases →</Link>} />
          {!data ? loading : !data.investigations ? <Failed what="investigations" /> : perFacility.length ? (
            <ul className="bar-list">
              {perFacility.map(r => (
                <li key={r.label}><span className="bar-label">{r.label}</span>
                  <span className="bar-track"><span className="bar-fill" style={{width: `${(r.n / perFacility[0].n) * 100}%`, background: 'var(--electric)'}} /></span><b>{r.n}</b></li>
              ))}
            </ul>
          ) : <p className="empty">No findings are awaiting review. A composite supervision score is not computed in this build.</p>}
        </section>
        <section className="card">
          <CardHead title="Verification outcomes" sub="Closed actions by recorded outcome" aside={<span className="tag">Phase 7</span>} />
          <div className="stacked is-empty" aria-hidden />
          <p className="empty"><b>Not yet implemented</b>Verification of corrective actions arrives in Phase 7; no outcomes are recorded yet.</p>
          <p className="muted footnote">A facility-reported completion is never counted as independently verified.</p>
        </section>
      </div>
      <div className="ov-lower">
        <section className="card">
          <CardHead title="Recent investigations" sub="Open a case to inspect the investigation workflow" aside={<Link className="link" to="/investigations">All cases →</Link>} />
          {!data ? loading : !data.investigations ? <Failed what="investigations" /> : data.recent.length ? (
            <div className="ev-table-wrap">
              <table className="case-table">
                <thead><tr><th>Case</th><th>Facility</th><th>Status</th><th>Priority</th></tr></thead>
                <tbody>
                  {data.recent.slice(0, 5).map(i => (
                    <tr key={i.id}>
                      <td><Link to={`/investigations/${i.id}`}>{i.objective}</Link><small>{i.reference} · {i.supervision_period}</small></td>
                      <td>{facility(i.facility_id)?.name ?? '—'}<small>{facility(i.facility_id)?.lga_name}</small></td>
                      <td><Badge label={STATUS[i.status].label} variant={STATUS[i.status].variant} /></td>
                      <td><span className="muted" title="Priority is not recorded in this build">Not recorded</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="empty"><b>No investigations yet</b>Start one from a facility's supervision records.</p>}
        </section>
        <section className="card">
          <CardHead title="Critical unresolved findings" sub="Contradictions, gaps and unverified claims awaiting a decision" />
          {!data ? loading : !data.investigations ? <Failed what="findings" /> : critical.length ? (
            <div className="queue-list">
              {critical.slice(0, 5).map(f => (
                <Link key={f.id} className="queue-row" to={`/investigations/${f.investigation_id}`}>
                  <span><b>{f.statement}</b><small>{findingLabel(f).label} · {byId.get(f.investigation_id)?.reference}</small></span>
                  <span className="link">Inspect →</span>
                </Link>
              ))}
            </div>
          ) : <p className="empty">Nothing critical is waiting for review.</p>}
        </section>
        <section className="card">
          <CardHead title="Recent AI workflow activity" sub="Recorded events from your five most recent investigations" />
          {!data ? loading : !data.events ? <Failed what="activity" /> : data.events.length ? (
            <ol className="feed">
              {data.events.slice(0, 6).map(e => (
                <li key={e.id} className="feed-row">
                  <span className="feed-dot" aria-hidden />
                  <div>
                    <p><time dateTime={e.occurred_at}>{timeAgo(e.occurred_at)}</time><b>{eventTitle(e)}</b></p>
                    <p>{byId.get(e.investigation_id ?? '')?.reference} · by {e.actor_type === 'system' ? 'the system' : 'a person'}</p>
                  </div>
                </li>
              ))}
            </ol>
          ) : <p className="empty">No activity recorded yet.</p>}
        </section>
      </div>
    </>
  );
}
