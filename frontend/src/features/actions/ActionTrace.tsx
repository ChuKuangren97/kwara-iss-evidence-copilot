import {Link} from 'react-router';
import {formatDate, humanize, producedBy} from '../../components/ui/labels';
import type {ClosureRecord, CorrectiveAction, Investigation} from '../../services/api/types';
import {APPROVED_ACTION, day, latestAssessment, OUTCOME, progressOf} from './actionState';

const ACTION_DECISION: Record<string, string> = {
  approve: 'Approved unchanged', modify_and_approve: 'Modified and approved', return_for_revision: 'Returned for revision', reject: 'Rejected',
};
const FIELDS: [string, (a: CorrectiveAction) => string][] = [
  ['Action', a => a.proposed_action],
  ['Responsible role', a => a.responsible_role],
  ['Deadline', a => day(a.deadline)],
  ['Success criteria', a => a.success_criteria.map(c => c.text).join(' · ')],
  ['Follow-up evidence required', a => a.required_verification_evidence],
];

/** The persisted versions of this action, oldest first: a modification is a new record that supersedes the draft it changed. */
export function versionsOf(action: CorrectiveAction, all: CorrectiveAction[]): {versions: CorrectiveAction[]; isComplete: boolean} {
  const versions = [action];
  for (let cur = action; cur.supersedes_id;) {
    const prev = all.find(x => x.id === cur.supersedes_id);
    if (!prev) return {versions, isComplete: false};
    versions.unshift(prev);
    cur = prev;
  }
  return {versions, isComplete: true};
}

/** Original draft → human review → approved action → implementation → follow-up → verification → closure, from stored records only. */
export function ActionTrace({action: a, all, inv, closures}: {action: CorrectiveAction; all: CorrectiveAction[]; inv: Investigation; closures: ClosureRecord[]}) {
  const {versions, isComplete} = versionsOf(a, all);
  const draft = versions[0];
  const decisions = [...new Map(versions.flatMap(v => v.decisions).map(d => [d.id, d])).values()].sort((x, y) => x.decided_at.localeCompare(y.decided_at));
  const changed = versions.length > 1 ? FIELDS.filter(([, get]) => get(draft) !== get(a)) : [];
  const approved = APPROVED_ACTION.includes(a.status);
  const assessment = latestAssessment(a);
  const closure = inv.status === 'closed' ? closures.at(-1) : undefined;

  return (
    <div className="lc-detail-box" aria-label="Action trace">
      <span className="lc-mini-label">Action trace · from the stored records</span>
      <ol className="lc-dot-list">
        <li>
          <b>Original draft.</b>{' '}
          {isComplete ? <>
            {draft.is_ai_generated ? `Drafted by the corrective action workflow (${producedBy(draft.provider ?? 'mock', draft.model ?? 'unknown').label})` : 'Written by a person'}
            {' '}on {formatDate(draft.created_at)}: “{draft.proposed_action}”. Role: {draft.responsible_role}. Due {day(draft.deadline)}.
            {' '}Criteria: {draft.success_criteria.map(c => c.text).join('; ')}. Follow-up evidence required: {draft.required_verification_evidence}.
            {' '}Its reason and historical insights are shown above.
          </> : 'Original draft version unavailable: this action supersedes a record that is not visible here.'}
        </li>
        <li>
          <b>Human review.</b>{' '}
          {decisions.length ? decisions.map(d => (
            <span key={d.id}>{ACTION_DECISION[d.decision] ?? humanize(d.decision)} by {d.made_by_name ?? 'a reviewer'} · {formatDate(d.decided_at)}: “{d.rationale}”. </span>
          )) : 'No decision recorded yet. A draft is not an approved action.'}
          {versions.length > 1 && (changed.length ? (
            <table className="lc-trace-table">
              <thead><tr><th>Changed field</th><th>Original draft</th><th>Approved version</th></tr></thead>
              <tbody>{changed.map(([name, get]) => <tr key={name}><td>{name}</td><td>{get(draft)}</td><td>{get(a)}</td></tr>)}</tbody>
            </table>
          ) : ' The revised version matches the original draft in every field.')}
        </li>
        <li>
          <b>Approved action.</b>{' '}
          {approved ? `${versions.length > 1 ? 'The modified version' : 'The draft, unchanged,'} is the action tracked below: ${a.responsible_role}, due ${day(a.deadline)}.`
            : `Not approved (${humanize(a.status)}); nothing is implemented from it.`}
        </li>
        {approved && <li><b>Implementation.</b> {a.updates.length ? `${a.updates.length} progress report${a.updates.length === 1 ? '' : 's'}, latest ${progressOf(a)}%.` : 'No progress reported yet.'} Reported progress is a claim, not independent verification.</li>}
        {approved && <li><b>Follow-up evidence.</b> {a.follow_ups.length ? `${a.follow_ups.length} document${a.follow_ups.length === 1 ? '' : 's'} submitted.` : 'None submitted.'}</li>}
        {approved && <li><b>Verification.</b> {assessment
          ? `${OUTCOME[assessment.outcome]}: ${assessment.criteria_results.filter(r => r.result === 'met').length} of ${assessment.criteria_results.length} criteria met. An automated recommendation, ${assessment.human_review_status === 'accepted' ? 'accepted by a person' : assessment.human_review_status === 'pending' ? 'awaiting human review' : 'with more follow-up requested'}.`
          : 'Not yet assessed.'}</li>}
        <li>
          <b>Human closure decision.</b>{' '}
          {closure ? <>Closed as {humanize(closure.outcome).toLowerCase()} by {closure.made_by_name ?? 'a supervisor'} · {formatDate(closure.decided_at)}: “{closure.rationale}”. <Link to={`/investigations/${inv.id}/report`}>Open the report</Link></>
            : 'Not closed. Only a supervisor’s closure decision closes the investigation; a verification assessment cannot.'}
        </li>
      </ol>
    </div>
  );
}
