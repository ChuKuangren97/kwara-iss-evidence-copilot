import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {Selector} from '@astryxdesign/core/Selector';
import {useState} from 'react';
import {Link, useSearchParams} from 'react-router';
import {useSession} from '../../app/session';
import {EvidenceInspector} from '../../components/evidence/EvidenceInspector';
import {ACTION_STATUS, DECISION, evRef, findingLabel, formatDate, humanize, producedBy, REVIEW, STATUS} from '../../components/ui/labels';
import {PageHead} from '../../components/ui/PageHead';
import {Loaded} from '../../components/ui/PageState';
import {useApi} from '../../hooks/useApi';
import {api} from '../../services/api/client';
import type {CorrectiveAction, Investigation, InvestigationStatus} from '../../services/api/types';
import {isActive} from '../dashboard/figures';
import {ActionLifecycle} from './ActionLifecycle';
import {ActionTrace} from './ActionTrace';
import {APPROVED_ACTION, day, isOverdue, latestAssessment, OPEN_ACTION, OUTCOME} from './actionState';

// Stages at or after drafting; earlier cases cannot hold a proposal, so they are not asked for any.
const MAY_HAVE_ACTIONS: InvestigationStatus[] = ['action_proposal', 'action_approval', 'action_in_progress', 'verification', 'closure_review', 'closed', 'paused'];

/** What has to happen before a case has proposals, from its actual stage. */
const BEFORE: Partial<Record<InvestigationStatus, string>> = {
  initiated: 'Link supervision records, then run evidence analysis.',
  evidence_collection: 'Run evidence analysis on the linked records.',
  analysis: 'Evidence analysis has to complete.',
  finding_review: 'Decide every finding, then run historical comparison.',
  historical_review: 'Open the investigation and draft corrective actions.',
  action_proposal: 'Drafting has started but produced nothing yet. Open the investigation to retry it.',
  paused: 'Resume the investigation to continue.',
  verification: 'Verification is running.',
  closure_review: 'No action was drafted; a closure decision is next.',
};

const actionRef = (id: string) => `CA-${id.slice(0, 6).toUpperCase()}`;

async function load(signal: AbortSignal) {
  const investigations = await api.investigations({}, signal);
  const lists = await Promise.all(investigations.map(i => (MAY_HAVE_ACTIONS.includes(i.status) ? api.actions(i.id, signal) : [])));
  return {investigations, actions: lists.flat()};
}

/** The action register; `verification` narrows it to work that has follow-up evidence or an assessment. */
export function CorrectiveActions({mode = 'all'}: {mode?: 'all' | 'verification'}) {
  const state = useApi(load, []);
  return (
    <Loaded state={state} label="corrective actions">
      {data => <View {...data} all={data.actions} mode={mode} reload={state.reload}
        actions={mode === 'all' ? data.actions : data.actions.filter(a => a.follow_ups.length || a.assessments.length)} />}
    </Loaded>
  );
}

function View({investigations, actions, all, mode, reload}: {investigations: Investigation[]; actions: CorrectiveAction[]; all: CorrectiveAction[]; mode: 'all' | 'verification'; reload: () => void}) {
  const {facility} = useSession();
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState('all');
  const invOf = (id: string) => investigations.find(i => i.id === id);
  const asked = params.get('investigation');
  const scoped = asked ? invOf(asked) : undefined;
  const awaiting = (id: string) => all.filter(a => a.investigation_id === id && OPEN_ACTION.includes(a.status)).length;
  const choose = (id: string) => {
    const p = new URLSearchParams(params);
    if (id === 'all') p.delete('investigation'); else p.set('investigation', id);
    p.delete('action');
    setParams(p);
  };
  const inScope = scoped ? actions.filter(a => a.investigation_id === scoped.id) : actions;
  const matches = (a: CorrectiveAction, s: string) => s === 'all' || (s === 'overdue' ? isOverdue(a) : a.status === s);
  const statuses = [...new Set(inScope.map(a => a.status)), ...(inScope.some(isOverdue) ? ['overdue'] : [])];
  const list = inScope.filter(a => matches(a, filter));
  const selected = list.find(a => a.id === params.get('action')) ?? list[0];
  const inv = selected && invOf(selected.investigation_id);
  const select = (id: string) => { const p = new URLSearchParams(params); p.set('action', id); setParams(p, {replace: true}); };
  const waiting = scoped ? [scoped] : investigations.filter(isActive);

  return (
    <>
      <PageHead eyebrow={`${mode === 'all' ? 'Corrective Actions' : 'Verification'} · synthetic data`}
        title={mode === 'all' ? 'From finding to accountable action.' : 'Did the action work?'}
        lede={mode === 'all' ? 'Every proposal links to its investigation, findings and evidence. A proposal is not an approved action: nothing starts until a person approves it.'
          : 'Follow-up evidence compared with each approved action. An assessment is a recommendation; only a person closes a case.'}
        actions={inv && <Button label="Open linked investigation" variant="secondary" href={`/investigations/${inv.id}`} />} />
      <div className="toolbar">
        <div className="chips lc-filter-chips" role="group" aria-label="Filter actions by status">
          {['all', ...statuses].map(s => (
            <button key={s} type="button" className={`chip${filter === s ? ' is-on' : ''}`} aria-pressed={filter === s} onClick={() => setFilter(s)}>
              {s === 'all' ? 'All' : ACTION_STATUS[s] ?? humanize(s)} <span className="lc-chip-count">{inScope.filter(a => matches(a, s)).length}</span>
            </button>
          ))}
        </div>
        <Selector label="Investigation" size="sm" value={scoped?.id ?? 'all'} onChange={v => choose(v ?? 'all')}
          options={[{value: 'all', label: `All investigations (${all.filter(a => OPEN_ACTION.includes(a.status)).length} awaiting approval)`},
            ...[...investigations].sort((x, y) => x.reference.localeCompare(y.reference)).map(i => ({value: i.id,
              label: `${i.reference} · ${facility(i.facility_id)?.name ?? 'Facility unavailable'} · ${STATUS[i.status].label} · ${awaiting(i.id)} awaiting approval`}))]} />
      </div>
      {asked && !scoped && <Banner status="warning" title="Investigation not found"
        description="No investigation with that ID is visible to you, so actions from all investigations are shown." />}
      {selected === undefined && inScope.length > 0 && (
        <section className="card"><p className="empty"><b>No actions match this status filter</b>Choose another status, or All.</p></section>
      )}
      {!selected && inScope.length > 0 ? null : !selected ? (
        <section className="card">
          <p className="empty">{mode === 'all'
            ? <><b>No corrective action proposals yet</b>Proposals are drafted from confirmed findings, after historical comparison.</>
            : <><b>Nothing to verify yet</b>Follow-up evidence is submitted on an approved action in Corrective Actions.</>}</p>
          {waiting.map(i => (
            <p key={i.id} className="lc-body-copy"><Link to={`/investigations/${i.id}`}>{i.reference}</Link> · {STATUS[i.status].label}: {BEFORE[i.status] ?? 'No proposals are recorded for this case.'}</p>
          ))}
        </section>
      ) : (
        <div className="hist-layout lc-action-layout">
          <aside className="panel lc-queue" aria-label="Corrective actions">
            <div className="panel-h"><b>Action register</b><span className="tag">{list.length} shown</span></div>
            <div className="panel-pad case-list">
              {list.map(a => {
                const i = invOf(a.investigation_id);
                return (
                  <button key={a.id} type="button" className={`lc-queue-item${a.id === selected.id ? ' on' : ''}`} aria-pressed={a.id === selected.id} onClick={() => select(a.id)}>
                    <span className="lc-queue-top"><span className="mono">{actionRef(a.id)}</span><Badge label={ACTION_STATUS[a.status] ?? humanize(a.status)} variant={APPROVED_ACTION.includes(a.status) ? 'success' : 'warning'} />{isOverdue(a) && <Badge label="Overdue" variant="error" />}</span>
                    <b>{a.proposed_action}</b>
                    <span className="lc-queue-meta">{facility(i?.facility_id ?? '')?.name ?? ''} · due {day(a.deadline)}</span>
                  </button>
                );
              })}
            </div>
          </aside>
          {inv && <Proposal key={selected.id} action={selected} all={all} inv={inv} reload={reload} />}
        </div>
      )}
    </>
  );
}

function Proposal({action: a, all, inv, reload}: {action: CorrectiveAction; all: CorrectiveAction[]; inv: Investigation; reload: () => void}) {
  const {facility} = useSession();
  const [inspecting, setInspecting] = useState<string | null>(null);
  const state = useApi(async signal => {
    const [findings, comparisons, closures] = await Promise.all([api.findings(inv.id, signal), api.comparisons(inv.id, signal), api.closures(inv.id, signal)]);
    const used = comparisons.filter(c => a.comparison_ids.includes(c.id));
    const cases = await Promise.all(used.map(c => api.historicalCase(c.historical_case_id, signal)));
    return {finding: findings.find(f => f.id === a.finding_id), history: used.map((c, i) => ({comparison: c, past: cases[i]})), closures};
  }, [inv.id, a.id]);
  const f = facility(inv.facility_id);

  return (
    <section className="lc-card lc-action-workspace" aria-label={`Proposal ${actionRef(a.id)}`}>
      <div className="lc-action-top">
        <div>
          <span className="lc-eyebrow">{actionRef(a.id)} · Linked to {inv.reference}</span>
          <h2>{a.proposed_action}</h2>
          <p className="lc-small-note">{f?.name} · {f?.lga_name} LGA · {inv.supervision_period}</p>
        </div>
        <Badge label={ACTION_STATUS[a.status] ?? humanize(a.status)} variant={APPROVED_ACTION.includes(a.status) ? 'success' : 'warning'} />
      </div>
      <div className="lc-action-flow" aria-label="Decision stages">
        <span className="is-done">Draft proposal</span><i />
        <span className={APPROVED_ACTION.includes(a.status) ? 'is-done' : 'is-on'}>Human approval</span><i />
        <span className={a.status === 'verified' ? 'is-done' : APPROVED_ACTION.includes(a.status) ? 'is-on' : ''}>Implementation</span><i />
        <span className={a.status === 'verified' ? 'is-done' : a.assessments.length ? 'is-on' : ''}>Verification</span>
      </div>
      <div className="lc-action-facts">
        <div><span className="lc-mini-label">Recommended role</span><b>{a.responsible_role}</b></div>
        <div><span className="lc-mini-label">Proposed deadline</span><b>{day(a.deadline)}</b></div>
        <div><span className="lc-mini-label">Drafted by</span><b>{a.is_ai_generated ? producedBy(a.provider ?? 'mock', a.model ?? 'unknown').label : 'A person'}</b></div>
        <div><span className="lc-mini-label">Verification</span><b>{latestAssessment(a) ? OUTCOME[latestAssessment(a)!.outcome] : 'Not yet assessed'}</b></div>
      </div>
      <div className="lc-action-two">
        <div className="lc-detail-box">
          <span className="lc-mini-label">Success criteria</span>
          <ul className="lc-dot-list">{a.success_criteria.map(c => <li key={c.id}>{c.text}</li>)}</ul>
        </div>
        <div className="lc-detail-box">
          <span className="lc-mini-label">Follow-up evidence required for verification</span>
          <p>{a.required_verification_evidence}</p>
        </div>
      </div>
      <div className="lc-detail-box">
        <span className="lc-mini-label">Why this is proposed</span>
        <p>{a.rationale ?? 'No rationale was recorded.'}</p>
      </div>
      <Loaded state={state} label="the supporting records">
        {({finding, history, closures}) => (
          <>
            {finding && (
              <div className="lc-linked-wrap">
                <span className="lc-mini-label">Confirmed finding it addresses</span>
                <div className="lc-linked-list">
                  <Link className="lc-linked-finding" to={`/investigations/${inv.id}`}>
                    <Badge label={findingLabel(finding).label} variant={findingLabel(finding).variant} />
                    <span className="lc-linked-title">{finding.statement}</span>
                    <Badge label={REVIEW[finding.human_review_status]} variant="success" />
                  </Link>
                </div>
              </div>
            )}
            <div className="lc-action-two">
              <div>
                <span className="lc-mini-label">Evidence behind this action</span>
                <ul className="lc-dot-list">
                  {finding?.evidence_links.filter(l => a.evidence_link_ids.includes(l.id)).map(l => (
                    <li key={l.id}>
                      {l.evidence_item_id
                        ? <button type="button" className="chip mono" onClick={() => setInspecting(l.evidence_item_id)}>{evRef(l.evidence_item_id)}</button>
                        : <b>Missing record: {l.expected_evidence}. </b>} {l.rationale}
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <span className="lc-mini-label">Decision history</span>
                <ul className="lc-dot-list lc-history-list">
                                    {finding?.decisions.map(d => <li key={d.id}>Finding: {DECISION[d.decision] ?? humanize(d.decision)} by {d.made_by_name ?? 'a reviewer'} · {formatDate(d.decided_at)}: {d.rationale}</li>)}
                </ul>
              </div>
            </div>
            <div className="lc-detail-box">
              <span className="lc-mini-label">Historical intervention insights · context, not a guaranteed solution</span>
              {history.length ? history.map(({comparison: c, past}) => (
                <div key={c.id}>
                  <h3>{past.reference} · {humanize(past.issue_category)}</h3>
                  <p><b>Past intervention:</b> {past.intervention ?? 'None recorded'} <b>Reported outcome:</b> {past.documented_outcome ?? 'None recorded'}</p>
                  <p className="lc-small-note">{c.differences}</p>
                  <p className="lc-small-note">{c.causation_caveat}</p>
                </div>
              )) : <p>No similar past case informed this draft.</p>}
              <Link className="lc-small-note" to={`/historical?investigation=${inv.id}`}>Open Historical Intelligence</Link>
            </div>
            <ActionTrace action={a} all={all} inv={inv} closures={closures} />
          </>
        )}
      </Loaded>
      <ActionLifecycle action={a} inv={inv} onChanged={reload} />
      <EvidenceInspector evidenceId={inspecting} onClose={() => setInspecting(null)} />
    </section>
  );
}
