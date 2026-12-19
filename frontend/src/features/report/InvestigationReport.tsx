import {Button} from '@astryxdesign/core/Button';
import {useParams} from 'react-router';
import {useSession} from '../../app/session';
import {ACTION_STATUS, CLASSIFICATION, DECISION, evRef, findingLabel, formatDate, humanize, producedBy, REVIEW, STATUS} from '../../components/ui/labels';
import {CardHead, PageHead} from '../../components/ui/PageHead';
import {Loaded} from '../../components/ui/PageState';
import {useApi} from '../../hooks/useApi';
import {api} from '../../services/api/client';
import {AssessmentView} from '../actions/ActionLifecycle';
import {APPROVED_ACTION, day, latestAssessment, OUTCOME, progressOf} from '../actions/actionState';

async function load(id: string, signal: AbortSignal) {
  const inv = await api.investigation(id, signal);
  const [documents, findings, comparisons, actions, closures, passages] = await Promise.all([
    Promise.all(inv.source_document_ids.map(d => api.document(d, signal))), api.findings(id, signal), api.comparisons(id, signal),
    api.actions(id, signal), api.closures(id, signal), Promise.all(inv.source_document_ids.map(d => api.evidence({source_document_id: d}, signal)))]);
  const cases = await Promise.all([...new Set(comparisons.map(c => c.historical_case_id))].map(c => api.historicalCase(c, signal)));
  return {inv, documents, findings, comparisons, actions, closures, evidence: passages.flat(), cases: Object.fromEntries(cases.map(c => [c.id, c]))};
}

export function InvestigationReport() {
  const {id = ''} = useParams();
  const state = useApi(signal => load(id, signal), [id]);
  return <Loaded state={state} label="the report">{data => <Report {...data} />}</Loaded>;
}

/** Everything comes from persisted records; each section says whether it holds facts, rule or AI output, or human decisions. */
function Report({inv, documents, findings, comparisons, actions, closures, evidence, cases}: Awaited<ReturnType<typeof load>>) {
  const {facility} = useSession();
  const f = facility(inv.facility_id);
  const closure = inv.status === 'closed' ? closures.at(-1) : undefined;
  const active = actions.filter(a => a.status !== 'returned');
  const outstanding = [
    ...findings.filter(x => ['pending', 'more_evidence_requested'].includes(x.human_review_status)).map(x => `Finding undecided: ${x.statement}`),
    ...active.filter(a => !['verified', 'rejected'].includes(a.status)).map(a => `Action not verified as resolved (${ACTION_STATUS[a.status] ?? a.status}): ${a.proposed_action}`),
    ...active.flatMap(a => (a.status === 'verified' ? [] : latestAssessment(a)?.unresolved_gaps ?? [])),
  ];
  const cited = new Set(findings.flatMap(x => x.evidence_links.map(l => l.evidence_item_id)).filter(Boolean));
  const count = (k: string) => findings.filter(x => x.classification === k).length;
  const decided = (s: string) => findings.filter(x => x.human_review_status === s).length;
  const section = (title: string, kind: string, body: React.ReactNode) => (
    <section className="card" aria-label={title}>
      <CardHead title={title} aside={<span className="report-kind">{kind}</span>} />
      {body}
    </section>
  );

  return (
    <div className="report">
      <PageHead eyebrow={`Investigation report · ${inv.reference} · synthetic data`} title={inv.objective}
        lede={`${f?.name ?? 'Facility unavailable'}, ${f?.lga_name ?? ''} LGA · supervision period ${inv.supervision_period} · ${STATUS[inv.status].label}`}
        actions={<div className="wb-badges no-print">
          <Button label="Print or save as PDF" variant="primary" onClick={() => window.print()} />
          <Button label="Back to investigation" variant="secondary" href={`/investigations/${inv.id}`} />
        </div>} />

      {section('Executive summary', 'Counted from the records below', (
        <p className="lc-body-copy">
          {findings.length} finding{findings.length === 1 ? '' : 's'}: {decided('confirmed')} confirmed, {decided('rejected')} rejected, {findings.length - decided('confirmed') - decided('rejected')} undecided.
          {' '}{count('contradictory_evidence')} contradiction(s), {count('missing_evidence')} missing-evidence gap(s), {count('unverified_claim')} unverified claim(s).
          {' '}{actions.filter(a => APPROVED_ACTION.includes(a.status)).length} approved action(s), {actions.filter(a => a.status === 'verified').length} verified as resolved.
          {' '}Outcome: {closure ? `${humanize(closure.outcome)} (human closure decision).` : `not closed; currently ${STATUS[inv.status].label.toLowerCase()}.`}
        </p>
      ))}

      {section('Outcome', 'Human decision', closure
        ? <p className="lc-body-copy"><b>{humanize(closure.outcome)}.</b> {closure.rationale} Closed by {closure.made_by_name} on {formatDate(closure.decided_at)}.</p>
        : <p className="lc-body-copy">No closure decision yet. The investigation is at {STATUS[inv.status].label.toLowerCase()}; {outstanding.length} item(s) are outstanding.</p>)}

      {section('Evidence reviewed', 'Recorded facts', (
        <ul className="lc-dot-list">{documents.map(d => {
          const items = evidence.filter(e => e.source_document_id === d.id);
          return (
            <li key={d.id}>{d.file_name} · {d.supervision_period} · {humanize(d.document_type)} · {items.length} passage(s) extracted
              {items.filter(e => cited.has(e.id)).map(e => (
                <div key={e.id} className="lc-small-note"><span className="mono">{evRef(e.id)}</span> · {e.location_reference}: “{e.extracted_text}”</div>
              ))}
            </li>
          );
        })}</ul>
      ))}

      {section('Findings', 'Rule or AI classification + human decision', findings.length ? (
        <ul className="lc-dot-list">{findings.map(x => (
          <li key={x.id}><b>{REVIEW[x.human_review_status]}</b> · {findingLabel(x).label ?? CLASSIFICATION.ai_hypothesis.label}: {x.statement}
            {' '}<span className="mono">{x.evidence_links.map(l => (l.evidence_item_id ? evRef(l.evidence_item_id) : `missing: ${l.expected_evidence}`)).join(', ')}</span>
            {x.decisions.map(d => <div key={d.id} className="lc-small-note">{DECISION[d.decision]} by {d.made_by_name} · {formatDate(d.decided_at)}: {d.rationale}</div>)}
            <div className="lc-small-note">{producedBy(x.provider, x.model).label}</div></li>
        ))}</ul>
      ) : <p className="lc-body-copy">No findings.</p>)}

      {section('Historical comparisons', 'Context only, not evidence', comparisons.length ? (
        <ul className="lc-dot-list">{comparisons.map(c => (
          <li key={c.id}><b>{cases[c.historical_case_id]?.reference}</b>: {c.similarity} {c.differences}
            <div className="lc-small-note">Past intervention: {cases[c.historical_case_id]?.intervention ?? 'none recorded'}. Reported outcome: {cases[c.historical_case_id]?.documented_outcome ?? 'none recorded'}.</div>
            <div className="lc-small-note">{c.causation_caveat} {producedBy(c.provider, c.model).label}</div></li>
        ))}</ul>
      ) : <p className="lc-body-copy">No comparable past case is recorded.</p>)}

      {section('Corrective actions, decisions and implementation', 'Drafts + human decisions + reported progress', actions.length ? (
        <ul className="lc-dot-list">{actions.map(a => (
          <li key={a.id}><b>{ACTION_STATUS[a.status] ?? humanize(a.status)}</b>
            {actions.some(x => x.supersedes_id === a.id) ? ' · original draft, replaced by a modified version' : a.supersedes_id ? ' · modified version of an earlier draft' : ''}: {a.proposed_action}
            <div className="lc-small-note">Success criteria: {a.success_criteria.map(c => c.text).join('; ')}. Follow-up evidence required: {a.required_verification_evidence}</div>
            <div className="lc-small-note">{a.responsible_role} · due {day(a.deadline)} · reported progress {progressOf(a)}% ·{' '}
              {a.is_ai_generated ? producedBy(a.provider ?? 'mock', a.model ?? 'unknown').label : 'Written by a person'}</div>
            {a.decisions.map(d => <div key={d.id} className="lc-small-note">{humanize(d.decision)} by {d.made_by_name} · {formatDate(d.decided_at)}: {d.rationale}</div>)}
            {a.updates.map(u => <div key={u.id} className="lc-small-note">Reported update {u.progress}% (a claim, not verified completion): {u.note} ({u.recorded_by_name}, {formatDate(u.recorded_at)})</div>)}
            {a.follow_ups.map(x => <div key={x.id} className="lc-small-note">Follow-up submitted: {x.file_name}, observed {day(x.observed_on)}: {x.summary}</div>)}
          </li>
        ))}</ul>
      ) : <p className="lc-body-copy">No corrective action was proposed.</p>)}

      {section('Verification outcomes', 'Recommendation + human review', actions.some(a => a.assessments.length) ? (
        <>{actions.filter(a => a.assessments.length).map(a => (
          <div key={a.id}>
            <p className="lc-body-copy"><b>{a.proposed_action}</b></p>
            {a.assessments.slice(0, -1).map(v => <p key={v.id} className="lc-small-note">Earlier assessment {formatDate(v.created_at)}: {OUTCOME[v.outcome]}</p>)}
            <AssessmentView assessment={latestAssessment(a)!} criteria={a.success_criteria} />
          </div>
        ))}</>
      ) : <p className="lc-body-copy">Nothing has been verified.</p>)}

      {section('Outstanding issues', 'Open', outstanding.length
        ? <ul className="lc-dot-list">{outstanding.map((o, i) => <li key={i}>{o}</li>)}</ul>
        : <p className="lc-body-copy">None recorded.</p>)}
    </div>
  );
}
