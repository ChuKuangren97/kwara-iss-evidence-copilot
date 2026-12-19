import {Badge} from '@astryxdesign/core/Badge';
import {Button} from '@astryxdesign/core/Button';
import {Drawer} from '@astryxdesign/core/Drawer';
import {ArrowPathIcon, CheckIcon, LockClosedIcon, XMarkIcon} from '@heroicons/react/20/solid';
import {useState} from 'react';
import {Link} from 'react-router';
import {downloadDocument} from '../../components/documents/download';
import {byLocation, eventTitle, evRef, findingLabel, formatDate, humanize, producedBy, REVIEW, STATUS} from '../../components/ui/labels';
import type {
  AuditEvent, CaseComparison, EvidenceItem, Facility, Finding, HistoricalCaseSummary, Investigation, SourceDocument, WorkflowExecution,
} from '../../services/api/types';
import {attemptLabel, KIND_GROUPS, kindOf, type NextAction, type Stage} from './stages';

const ROLE: Record<string, string> = {supports: 'Supports', contradicts: 'Contradicts', missing: 'Missing', incomplete: 'Incomplete'};
const Rel = ({role}: {role: string}) => <span className={`rel rel--${role}`}>{ROLE[role] ?? humanize(role)}</span>;
export const findingCode = (findings: Finding[], f: Finding) => `F${findings.indexOf(f) + 1}`;
const reviewTone = (s: string) => (s === 'confirmed' ? 'success' : s === 'rejected' ? 'error' : s === 'pending' ? 'info' : 'warning');

export function ContextPanel({inv, facility, documents, others, findings, shownKinds, onToggleKind}: {
  inv: Investigation; facility?: Facility; documents: SourceDocument[]; others: Investigation[]; findings: Finding[];
  shownKinds: Set<string>; onToggleKind: (key: string) => void;
}) {
  const byPeriod = Object.entries(documents.reduce<Record<string, string[]>>((acc, d) => {
    (acc[d.supervision_period] ??= []).push(humanize(d.document_type).toLowerCase());
    return acc;
  }, {})).sort(([a], [b]) => b.localeCompare(a));
  return (
    <aside className="panel" aria-label="Investigation context">
      <div className="panel-h"><b>Investigation context</b><span className="tag">{inv.reference}</span></div>
      <section className="ctx-section">
        <p className="ctx-label">Case details</p>
        <div className="ctx-row"><span>Facility</span><b>{facility?.name ?? 'Unavailable'}</b></div>
        <div className="ctx-row"><span>LGA</span><b>{facility?.lga_name ?? 'Unavailable'}</b></div>
        <div className="ctx-row"><span>Period</span><b>{inv.supervision_period}</b></div>
        <div className="ctx-row"><span>Status</span><b>{STATUS[inv.status].label}</b></div>
      </section>
      <fieldset className="ctx-section" style={{border: 0, margin: 0, minInlineSize: 0}}>
        <legend className="ctx-label">Finding filters</legend>
        {KIND_GROUPS.map(g => {
          const n = findings.filter(f => g.kinds.includes(kindOf(f))).length;
          return (
            <label key={g.key} className="filter-opt">
              <input type="checkbox" checked={shownKinds.has(g.key)} onChange={() => onToggleKind(g.key)} />{g.label}<em>{n}</em>
            </label>
          );
        })}
      </fieldset>
      <section className="ctx-section">
        <p className="ctx-label">Why these records</p>
        {inv.sources.length ? (
          <ul className="reasons">
            {inv.sources.map(s => (
              <li key={s.source_document_id}><b>{documents.find(d => d.id === s.source_document_id)?.file_name ?? 'Linked record'}</b><span>{s.link_reason}</span></li>
            ))}
          </ul>
        ) : <p className="canvas-note">No records linked.</p>}
      </section>
      <section className="ctx-section">
        <p className="ctx-label">Previous investigations</p>
        {others.length ? (
          <div className="prev-inv">
            {others.slice(0, 4).map(o => <Link key={o.id} to={`/investigations/${o.id}`}>{o.objective}<small>{o.reference} · {STATUS[o.status].label}</small></Link>)}
          </div>
        ) : <p className="canvas-note">None at this facility in your scope.</p>}
      </section>
      <section className="ctx-section">
        <p className="ctx-label">Facility history</p>
        {byPeriod.length ? (
          <ul className="history-mini">
            {byPeriod.map(([p, types]) => <li key={p}><i aria-hidden /><span><b className="mono">{p}</b> · {types.join(', ')}</span></li>)}
          </ul>
        ) : <p className="canvas-note">No records linked.</p>}
      </section>
    </aside>
  );
}

/** The evidence one analysis attempt was given: attempt.input.evidence_item_ids, not every passage of the linked documents. */
export function EvidenceExplorer({attemptInput, attemptNumber, items, findings, documents, facility, onSource}: {
  attemptInput?: string[]; attemptNumber?: number; items: Record<string, EvidenceItem>; findings: Finding[]; documents: SourceDocument[];
  facility?: Facility; onSource: (id: string) => void;
}) {
  const rows = attemptInput ? attemptInput.map(id => items[id]).filter(Boolean) : Object.values(items).sort(byLocation);
  const hidden = attemptInput ? attemptInput.length - rows.length : 0;
  const uses = (id: string) => findings.flatMap(f => f.evidence_links.filter(l => l.evidence_item_id === id).map(l => `${findingCode(findings, f)} ${ROLE[l.role]?.toLowerCase() ?? l.role}`));
  if (!rows.length) return <p className="empty"><b>No extracted evidence</b>Link processed supervision records to this case.</p>;
  return (
    <>
      <p className="canvas-note">
        {attemptInput
          ? `The ${attemptInput.length} passage${attemptInput.length === 1 ? '' : 's'} analysis attempt ${attemptNumber} was given. Flagged and superseded passages were excluded by the backend.${hidden ? ` ${hidden} are outside your current view.` : ''}`
          : 'No analysis has run yet. These are all passages extracted from the linked records; the analysis reads those not flagged or superseded.'}
      </p>
      <div className="ev-table-wrap">
        <table className="table">
          <thead><tr><th>Ref</th><th>Document</th><th>Facility</th><th>Period</th><th>Observation / claim</th><th>Location</th><th>Extraction</th><th>Review</th><th>Used by</th></tr></thead>
          <tbody>
            {rows.map(e => {
              const d = documents.find(x => x.id === e.source_document_id);
              return (
                <tr key={e.id} className="row-btn" tabIndex={0} onClick={() => onSource(e.id)} onKeyDown={k => k.key === 'Enter' && onSource(e.id)}>
                  <td className="mono">{evRef(e.id)}</td>
                  <td>{d?.file_name ?? '—'}</td>
                  <td>{facility?.name ?? '—'}</td>
                  <td className="mono">{d?.supervision_period ?? '—'}</td>
                  <td>{e.extracted_text}</td>
                  <td className="mono">{e.location_reference}</td>
                  <td><Badge label={humanize(e.extraction_status)} variant={e.extraction_status === 'extracted' ? 'success' : 'warning'} /></td>
                  <td><Badge label={humanize(e.human_review_status)} variant={e.human_review_status === 'human_verified' ? 'success' : e.human_review_status === 'flagged' ? 'error' : 'neutral'} /></td>
                  <td className="mono">{uses(e.id).join(', ') || '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** The selected passage shown in its document: the extracted text in reading order, the cited passage highlighted. */
export function SourceViewer({evidenceId, documents, evidence, findings, inv, onSelect, onFinding}: {
  evidenceId: string | null; documents: SourceDocument[]; evidence: EvidenceItem[]; findings: Finding[]; inv: Investigation;
  onSelect: (id: string) => void; onFinding: (id: string) => void;
}) {
  const [error, setError] = useState<string>();
  const cited = findings.flatMap(f => f.evidence_links.map(l => l.evidence_item_id)).find(Boolean);
  const item = evidence.find(e => e.id === evidenceId) ?? evidence.find(e => e.id === cited) ?? evidence[0];
  if (!item) return <p className="empty"><b>No source document to show</b>Link processed supervision records to this case.</p>;
  const doc = documents.find(d => d.id === item.source_document_id);
  const page = evidence.filter(e => e.source_document_id === item.source_document_id).sort(byLocation);
  const linked = findings.flatMap(f => f.evidence_links.filter(l => l.evidence_item_id === item.id).map(l => ({f, l})));
  const reason = inv.sources.find(s => s.source_document_id === item.source_document_id)?.link_reason;
  return (
    <div className="doc-view">
      <div>
        <div className="doc-picker">
          <label className="sr" htmlFor="doc-pick">Document</label>
          <select id="doc-pick" className="select" value={item.source_document_id}
            onChange={e => { const first = evidence.filter(x => x.source_document_id === e.target.value).sort(byLocation)[0]; if (first) onSelect(first.id); }}>
            {documents.map(d => <option key={d.id} value={d.id}>{d.file_name} · {d.supervision_period}</option>)}
          </select>
        </div>
        <article className="doc-page" aria-label={`Extracted text of ${doc?.file_name ?? 'the document'}`}>
          <span className="mono muted">{evRef(item.id)} · {doc?.file_name} · {item.location_reference}</span>
          <h4>{doc ? humanize(doc.document_type) : 'Source document'}</h4>
          {page.map(e => (
            <p key={e.id} className="doc-line">
              <small className="mono">{e.location_reference}</small>
              {e.id === item.id ? <mark>{e.extracted_text}</mark>
                : <button type="button" className="plain-btn" onClick={() => onSelect(e.id)}>{e.extracted_text}</button>}
            </p>
          ))}
          <p className="doc-foot">Extracted text in reading order. Download the original to see its layout and anything extraction did not capture.</p>
        </article>
      </div>
      <div className="doc-notes">
        <div className="card card--glass panel-pad">
          <span className="eyebrow">Linked finding</span>
          {linked.length ? linked.map(({f, l}) => (
            <div key={l.id} className="doc-note">
              <Rel role={l.role} /><b>{findingCode(findings, f)} · {f.statement}</b>
              <p className="muted">{l.rationale}</p>
              <button type="button" className="link" onClick={() => onFinding(f.id)}>Open finding</button>
            </div>
          )) : <p className="muted">No current finding cites this passage.</p>}
        </div>
        <div className="card panel-pad">
          <span className="eyebrow">Source reference</span>
          <p className="mono">{evRef(item.id)} · {item.location_reference}</p>
          <p className="muted">Extraction: {humanize(item.extraction_status).toLowerCase()} · {item.extraction_method} · {Math.round(item.extraction_confidence * 100)}% reading confidence (of the extraction, not of the claim)</p>
          <p className="muted">Review: {humanize(item.human_review_status)}</p>
        </div>
        <div className="card panel-pad">
          <span className="eyebrow">Document</span>
          <p><b>{doc?.file_name}</b></p>
          <p className="muted">{doc ? `${humanize(doc.document_type)} · ${doc.supervision_period} · ${humanize(doc.processing_status)}` : ''}{doc?.is_synthetic ? ' · synthetic' : ''}</p>
          {reason && <p className="muted">In scope because: “{reason}”</p>}
          {doc && <Button label="Download original" size="sm" variant="secondary" onClick={() => downloadDocument(doc).catch(e => setError(e.message))} />}
          {error && <p className="caveat" role="alert"><b>Download failed</b>{error}</p>}
        </div>
      </div>
    </div>
  );
}

export function TimelineView({events}: {events: AuditEvent[]}) {
  if (!events.length) return <p className="empty">No events recorded.</p>;
  return (
    <ol className="timeline">
      {[...events].sort((a, b) => b.occurred_at.localeCompare(a.occurred_at)).map(e => (
        <li key={e.id} className="tl-item">
          <span className="tl-date">{formatDate(e.occurred_at)}</span>
          <span className="tl-rail"><span className={`tl-dot${e.entity_type.startsWith('execution') || e.entity_type === 'workflow_execution' ? ' ai' : ''}`} /></span>
          <div className="tl-body"><b>{eventTitle(e)}</b><p>By {e.actor_type === 'system' ? 'the system' : 'a person'} · {humanize(e.entity_type)}</p></div>
        </li>
      ))}
    </ol>
  );
}

const ROWS = ['Issue', 'Context & contributing factors', 'Previous corrective action', 'Reported outcome', 'Independent verification'];

/** Current case and every retrieved case aligned on the same five rows, then why each was retrieved and what may transfer. */
export function HistoryView({inv, facility, comparisons, cases, findings, historyRan}: {
  inv: Investigation; facility?: Facility; comparisons: CaseComparison[]; cases: Record<string, HistoricalCaseSummary>; findings: Finding[]; historyRan: boolean;
}) {
  if (!comparisons.length) {
    return (
      <p className="empty"><b>{historyRan ? 'No comparable shared case was found' : 'No historical comparison yet'}</b>
        {historyRan ? 'The search ran and its limitations are recorded in the activity panel.'
          : 'It runs once every finding is confirmed or rejected, and searches shared, de-identified case summaries only.'}</p>
    );
  }
  const compared = findings.filter(f => comparisons.some(c => c.finding_id === f.id));
  const ids = [...new Set(comparisons.map(c => c.historical_case_id))];
  const current = [
    compared.map(f => f.statement).join(' · ') || 'Findings unavailable',
    `${facility?.name ?? 'This facility'} · ${facility?.lga_name ?? ''} · ${inv.supervision_period}. Contributing factors are not yet assessed for this case.`,
    'Any drafts are listed in Corrective Actions; none is approved',
    'Open: no action taken yet',
    'Not verified',
  ];
  return (
    <div className="stack">
      <div className="compare-grid" style={{gridTemplateColumns: `repeat(${ids.length + 1}, minmax(0, 1fr))`}}>
        <article className="case-col cur">
          <header><b>Current case</b><span>{inv.reference} · {facility?.name}</span></header>
          {ROWS.map((r, i) => <div key={r} className="case-cell"><small>{r}</small>{current[i]}</div>)}
        </article>
        {ids.map((id, n) => {
          const hc = cases[id];
          const cells = hc ? [hc.issue_summary, `${hc.context} Contributing factors: ${hc.contributing_factors}`, hc.intervention ?? 'None recorded',
            hc.documented_outcome ?? 'None recorded', 'The shared summary records no independent verification'] : ROWS.map(() => 'Unavailable');
          return (
            <article key={id} className="case-col">
              <header><b>{n === 0 ? 'Historical precedent' : 'Related case'}</b><span>{hc?.reference} · {hc ? humanize(hc.facility_type) : ''} · {hc?.period}</span></header>
              {ROWS.map((r, i) => <div key={r} className="case-cell"><small>{r}</small>{cells[i]}</div>)}
            </article>
          );
        })}
      </div>
      {comparisons.map(c => {
        const hc = cases[c.historical_case_id];
        const f = findings.find(x => x.id === c.finding_id);
        return (
          <section key={c.id} className="compare-detail" aria-label={`Comparison with ${hc?.reference ?? 'a past case'}`}>
            <header>
              <b>{hc?.reference ?? 'Past case'} for {f ? findingCode(findings, f) : 'a finding'}</b>
              <span className="mono">similarity {c.similarity_score.toFixed(2)} · {humanize(c.similarity_confidence)} confidence · {producedBy(c.provider, c.model).label}</span>
            </header>
            <div className="transfer transfer--4">
              <section><h4>Why it was retrieved</h4><p>{f ? `Matched against “${f.statement}”` : 'Matched against a confirmed finding'} in shared, de-identified summaries.</p></section>
              <section><h4>What makes it similar</h4><p>{c.similarity}</p></section>
              <section><h4>What makes it different</h4><p>{c.differences}</p></section>
              <section><h4>What may transfer</h4><p>{c.transferability_assessment}</p></section>
            </div>
            <p className="caveat"><b>What cannot safely be inferred</b>{c.causation_caveat}</p>
          </section>
        );
      })}
    </div>
  );
}

const STATE_LABEL: Record<string, string> = {
  done: 'Complete', current: 'Ready', running: 'Running', incomplete: 'Incomplete', failed: 'Failed', cancelled: 'Cancelled',
  locked: 'Locked', pending: 'Waiting', unbuilt: 'Not built',
};
const ACTION_LABEL: Record<NextAction, string> = {
  run_analysis: 'Run evidence analysis', retry_analysis: 'Retry analysis', run_history: 'Run historical comparison',
  retry_history: 'Retry historical comparison',
  run_actions: 'Draft corrective actions', retry_actions: 'Retry drafting',
  run_verification: 'Run verification', retry_verification: 'Retry verification', decide_closure: 'Decide closure', resume: 'Resume investigation',
};
export const actionLabel = (a: NextAction) => ACTION_LABEL[a];

function refs(o: Record<string, unknown>): string {
  return Object.entries(o).map(([k, v]) => `${humanize(k).toLowerCase()}: ${Array.isArray(v) ? v.length : typeof v === 'object' ? '…' : String(v)}`).join(' · ');
}

export function AgentPanel({stages, done, total, status, next, busy, onAction}: {
  stages: Stage[]; done: number; total: number; status: string; next: {text: string; action?: NextAction} | null; busy: boolean;
  onAction: (a: NextAction) => void;
}) {
  const [closed, setClosed] = useState<Set<string>>(new Set(['question', 'records']));
  return (
    <aside className="panel agent-panel" aria-label="Investigation activity">
      <div className="agent-head">
        <b>Investigation activity</b>
        <p>Recorded workflow · observable steps, tool calls and results only. No model reasoning is stored or shown.</p>
      </div>
      <div className="agent-progress">
        <div className="prog-track" role="progressbar" aria-label="Stages complete" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
          <i style={{width: `${(done / total) * 100}%`}} />
        </div>
        <div className="prog-label"><span>{done} of {total} stages</span><span>{status}</span></div>
      </div>
      <ol className="stages">
        {stages.map((s, k) => {
          const isOpen = !closed.has(s.key) && s.state !== 'unbuilt';
          return (
            <li key={s.key} className={`stage is-${s.state}`}>
              <button type="button" className="plain-btn stage-head" aria-expanded={isOpen} disabled={s.state === 'unbuilt'}
                onClick={() => setClosed(c => { const n = new Set(c); if (n.has(s.key)) n.delete(s.key); else n.add(s.key); return n; })}>
                <span className="stage-num" aria-hidden>
                  {s.state === 'done' ? <CheckIcon /> : ['failed', 'cancelled'].includes(s.state) ? <XMarkIcon /> : s.state === 'locked' ? <LockClosedIcon />
                    : s.state === 'running' ? <ArrowPathIcon /> : String(k + 1).padStart(2, '0')}
                </span>
                <span>{s.title}<small>{s.actor}</small></span>
                <span className="stage-state">{STATE_LABEL[s.state]}</span>
              </button>
              {isOpen && (
                <div className="stage-body">
                  <dl>
                    {s.examined && <><dt>What it examined</dt><dd>{s.examined}</dd></>}
                    {s.found && <><dt>What it found</dt><dd>{s.found}</dd></>}
                    {s.uncertainty && <><dt>Uncertainty</dt><dd>{s.uncertainty}</dd></>}
                  </dl>
                  {!!s.records?.length && <div className="srcs">{s.records.slice(0, 8).map((r, i) => <span key={i} className="tag">{r}</span>)}</div>}
                  {!!s.tools?.length && (
                    <details className="tool-log">
                      <summary>Tool calls · {s.tools.length} recorded</summary>
                      <ol>
                        {s.tools.map(t => (
                          <li key={t.id}><span className="mono">{t.sequence}. {t.tool_name}</span><em className={`tool-${t.status}`}>{humanize(t.status)}</em>
                            <small>in · {refs(t.input_refs)}</small><small>out · {refs(t.output_refs)}</small></li>
                        ))}
                      </ol>
                    </details>
                  )}
                  {s.execution && !s.tools?.length && <p className="muted tool-none">No tool calls recorded for this attempt (runs before tool recording was added).</p>}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <div className="next-box">
        <span className="ctx-label">What happens next</span>
        <p>{next?.text ?? 'Loading the run history…'}</p>
        {next?.action && <Button label={ACTION_LABEL[next.action]} size="sm" variant="primary" isLoading={busy} isDisabled={busy} onClick={() => onAction(next.action!)} />}
      </div>
      <div className="ask-box">
        <label className="sr" htmlFor="ask">Ask a follow-up question</label>
        <textarea id="ask" className="input" disabled placeholder="Ask a follow-up about this evidence…" />
        <p className="muted">Follow-up questions need a live model, which this build does not call.</p>
      </div>
    </aside>
  );
}

export function RunHistory({executions}: {executions: WorkflowExecution[]}) {
  if (!executions.length) return <p className="canvas-note">No workflow has run on this investigation.</p>;
  return (
    <ol className="run-history">
      {[...executions].sort((a, b) => b.created_at.localeCompare(a.created_at)).map(e => (
        <li key={e.id}>
          <b>{humanize(e.workflow_name)}</b><span className="mono">{formatDate(e.created_at)}</span>
          <ul>{e.attempts.map(a => (
            <li key={a.id}>{attemptLabel(a)} · {producedBy(a.provider, a.model).label}{a.error_message ? ` · ${a.error_message}` : ''}</li>
          ))}</ul>
        </li>
      ))}
    </ol>
  );
}

/** Compact card: classification, the observation, its evidence references and review status; opens the full detail. */
export function FindingCard({finding, code, onOpen, onSource, controls}: {
  finding: Finding; code: string; onOpen: () => void; onSource: (id: string) => void; controls?: React.ReactNode;
}) {
  const label = findingLabel(finding);
  return (
    <article className={`finding finding--${finding.human_review_status}`} data-kind={kindOf(finding)}>
      <div className="finding-top">
        <Badge label={label.label} variant={label.variant} />
        <span className="tag">{code}</span>
      </div>
      <b>{finding.statement}</b>
      <p>{finding.why_it_matters}</p>
      <div className="finding-refs">
        {finding.evidence_links.map(l => l.evidence_item_id
          ? <button key={l.id} type="button" className="tag" onClick={() => onSource(l.evidence_item_id!)}>{evRef(l.evidence_item_id)}</button>
          : <span key={l.id} className="tag tag--gap">Missing record</span>)}
      </div>
      <div className="finding-foot">
        <Badge label={REVIEW[finding.human_review_status] ?? humanize(finding.human_review_status)} variant={reviewTone(finding.human_review_status)} />
        <button type="button" className="link" onClick={onOpen}>Inspect</button>
      </div>
      {controls && <div className="lc-finding-actions">{controls}</div>}
    </article>
  );
}

export function FindingDetail({finding, code, onClose, onSource, review}: {
  finding?: Finding; code: string; onClose: () => void; onSource: (id: string) => void; review?: React.ReactNode;
}) {
  const label = finding && findingLabel(finding);
  const by = finding && producedBy(finding.provider, finding.model);
  return (
    <Drawer isOpen={!!finding} onOpenChange={open => !open && onClose()} label="Finding detail" width={480} padding={5}>
      {finding && label && by && (
        <div className="finding-detail">
          <span className="eyebrow">{code} · {label.label}</span>
          <h2>{finding.statement}</h2>
          <div className="wb-badges">
            <Badge label={label.label} variant={label.variant} />
            <Badge label={REVIEW[finding.human_review_status] ?? humanize(finding.human_review_status)} variant={reviewTone(finding.human_review_status)} />
          </div>
          <p className="muted">{label.meaning} The classification is the AI’s; a person’s decision is recorded separately as the review status.</p>
          <section><h4>Why it matters</h4><p>{finding.why_it_matters}</p></section>
          <section><h4>Suggested next step</h4><p>{finding.next_step}</p></section>
          <section>
            <h4>Evidence trail ({finding.evidence_links.length})</h4>
            <ul className="trail">
              {finding.evidence_links.map(l => (
                <li key={l.id}>
                  <Rel role={l.role} />
                  {l.role === 'missing' ? <span>Expected: {l.expected_evidence}<small>{l.rationale}</small></span> : <span>{l.rationale}</span>}
                  {l.evidence_item_id ? <Button label={evRef(l.evidence_item_id)} size="sm" variant="ghost" onClick={() => onSource(l.evidence_item_id!)} /> : <span />}
                </li>
              ))}
            </ul>
          </section>
          {review && <section className="finding-review"><h4>Human review</h4>{review}</section>}
          <p className={`produced${by.isMock ? '' : ' is-model'}`}>{by.label} · attempt {finding.attempt_id.slice(0, 8)}</p>
        </div>
      )}
    </Drawer>
  );
}
