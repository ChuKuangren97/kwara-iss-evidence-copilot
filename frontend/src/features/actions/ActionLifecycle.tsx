import {Badge} from '@astryxdesign/core/Badge';
import {Button} from '@astryxdesign/core/Button';
import {Dialog} from '@astryxdesign/core/Dialog';
import {useState} from 'react';
import {useSession} from '../../app/session';
import {byLocation, evRef, formatDate, humanize, producedBy} from '../../components/ui/labels';
import {Loaded} from '../../components/ui/PageState';
import {useApi} from '../../hooks/useApi';
import {api} from '../../services/api/client';
import type {ActionDecisionKind, Assessment, CorrectiveAction, Investigation} from '../../services/api/types';
import {ACTIVE_ACTION, APPROVED_ACTION, day, isOverdue, latestAssessment, OPEN_ACTION, OUTCOME, progressOf} from './actionState';

const MIN_REASON = 10;
type Ask = {title: string; text: string; confirm: string; destructive?: boolean; modify?: boolean; submit: (reason: string, edit: Edit) => Promise<unknown>};
type Edit = {proposed_action: string; responsible_role: string; deadline: string; criteria: string; required_verification_evidence: string};

const DECIDE: Record<ActionDecisionKind, {button: string; title: string; text: string}> = {
  approve: {button: 'Approve', title: 'Approve this proposal', text: 'It becomes an approved action. Implementation starts once every proposal of this case is decided. Approval does not verify anything.'},
  modify_and_approve: {button: 'Modify and approve', title: 'Modify and approve', text: 'The original proposal is kept unchanged in the history; your edited version is approved in its place.'},
  return_for_revision: {button: 'Return for revision', title: 'Return for revision', text: 'Nothing is approved. Once every proposal is decided, a revised draft is generated for the returned ones.'},
  reject: {button: 'Reject', title: 'Reject this proposal', text: 'No implementation starts from it. It stays in the history.'},
};

/** Human decisions, implementation updates, follow-up evidence and assessment review for one corrective action. */
export function ActionLifecycle({action: a, inv, onChanged}: {action: CorrectiveAction; inv: Investigation; onChanged: () => void}) {
  const {me} = useSession();
  const [ask, setAsk] = useState<Ask | null>(null);
  const supervisor = me.role === 'supervisor';
  const writer = supervisor || me.role === 'reviewer';
  const deciding = inv.status === 'action_approval' && OPEN_ACTION.includes(a.status);
  const implementing = inv.status === 'action_in_progress' && ACTIVE_ACTION.includes(a.status);
  const approved = APPROVED_ACTION.includes(a.status);
  const assessment = latestAssessment(a);

  const decide = (kind: ActionDecisionKind) => setAsk({
    title: DECIDE[kind].title, text: DECIDE[kind].text, confirm: DECIDE[kind].button, destructive: kind === 'reject', modify: kind === 'modify_and_approve',
    submit: (reason, edit) => api.decideAction(a.id, kind, reason, kind === 'modify_and_approve' ? {
      proposed_action: edit.proposed_action, responsible_role: edit.responsible_role, deadline: edit.deadline,
      required_verification_evidence: edit.required_verification_evidence,
      success_criteria: edit.criteria.split('\n').map(t => t.trim()).filter(Boolean).map((text, i) => ({id: `c${i + 1}`, text})),
    } : null),
  });

  return (
    <>
      <div className="lc-action-decision">
        <span className="lc-eyebrow">Human decision</span>
        {deciding ? (
          <>
            <h3>Draft proposal: not approved</h3>
            <p className="lc-small-note">No implementation may start from a draft. Every decision needs a reason and is recorded with your name.</p>
            <div className="wb-badges">
              {(Object.keys(DECIDE) as ActionDecisionKind[]).filter(k => supervisor || (writer && k === 'return_for_revision')).map(k => (
                <Button key={k} size="sm" label={DECIDE[k].button} variant={k === 'approve' ? 'primary' : k === 'reject' ? 'destructive' : 'secondary'} onClick={() => decide(k)} />
              ))}
            </div>
          </>
        ) : (
          <>
            <h3>{approved ? 'Approved by a person' : OPEN_ACTION.includes(a.status) ? 'Draft proposal: not approved' : `${humanize(a.status)}: not an active action`}</h3>
            {a.decisions.map(d => (
              <p key={d.id} className="lc-small-note">{humanize(d.decision)} by {d.made_by_name ?? 'a reviewer'} · {formatDate(d.decided_at)}: {d.rationale}</p>
            ))}
            {a.status === 'approved' && <p className="lc-small-note">Implementation starts once every proposal of this case is decided.</p>}
          </>
        )}
      </div>

      {approved && a.status !== 'approved' && (
        <div className="lc-detail-box">
          <span className="lc-mini-label">Implementation tracking</span>
          <h3>{progressOf(a)}% reported · {a.responsible_role} · due {day(a.deadline)} {isOverdue(a) && <Badge label="Overdue" variant="error" />}</h3>
          <div className="lc-mini-bar" role="progressbar" aria-valuenow={progressOf(a)} aria-valuemin={0} aria-valuemax={100}><i style={{width: `${progressOf(a)}%`}} /></div>
          <ul className="lc-dot-list">
            {a.updates.length ? a.updates.map(u => <li key={u.id}><b>{u.progress}%</b> {u.note} · {u.recorded_by_name} · {formatDate(u.recorded_at)}</li>)
              : <li>No implementation update recorded yet.</li>}
          </ul>
          <p className="lc-small-note">Reported progress is a claim by whoever records it, not verification.</p>
          {implementing && writer && <UpdateForm action={a} onChanged={onChanged} />}
        </div>
      )}

      {approved && a.status !== 'approved' && (
        <div className="lc-detail-box">
          <span className="lc-mini-label">Follow-up evidence</span>
          <ul className="lc-dot-list">
            {a.follow_ups.length ? a.follow_ups.map(f => (
              <li key={f.id}>
                <b>{f.file_name}</b> ({humanize(f.document_type ?? '')}) · observed {day(f.observed_on)} · {f.summary} · submitted by {f.recorded_by_name} {formatDate(f.recorded_at)}{' '}
                <Badge label={assessment?.human_review_status === 'accepted' && assessment.created_at > f.recorded_at ? 'Reviewed in an accepted assessment' : 'Submitted, not yet reviewed'}
                  variant={assessment?.human_review_status === 'accepted' && assessment.created_at > f.recorded_at ? 'success' : 'warning'} />
              </li>
            )) : <li>No follow-up evidence submitted. Without it, verification records insufficient evidence.</li>}
          </ul>
          {implementing && supervisor && <FollowUpForm action={a} inv={inv} onChanged={onChanged} />}
        </div>
      )}

      {assessment && (
        <div className="lc-detail-box">
          <span className="lc-mini-label">Verification assessment · a recommendation, not a closure</span>
          <AssessmentView assessment={assessment} criteria={a.success_criteria} />
          {inv.status === 'closure_review' && assessment.human_review_status === 'pending' && writer && (
            <div className="wb-badges">
              {supervisor && <Button size="sm" variant="primary" label="Accept assessment" onClick={() => setAsk({
                title: 'Accept this assessment', text: `You accept “${OUTCOME[assessment.outcome]}” as the current verification outcome. It does not close the investigation.`,
                confirm: 'Accept assessment', submit: reason => api.decideAssessment(assessment.id, 'accept', reason),
              })} />}
              <Button size="sm" variant="secondary" label="Request more follow-up" onClick={() => setAsk({
                title: 'Request more follow-up', text: 'The case returns to implementation so more evidence can be submitted. This assessment stays in the history.',
                confirm: 'Request follow-up', submit: reason => api.decideAssessment(assessment.id, 'request_more_follow_up', reason),
              })} />
            </div>
          )}
          {a.assessments.length > 1 && <p className="lc-small-note">{a.assessments.length - 1} earlier assessment(s) are kept in the investigation report.</p>}
        </div>
      )}

      <ReasonDialog ask={ask} action={a} onClose={() => setAsk(null)} onDone={() => { setAsk(null); onChanged(); }} />
    </>
  );
}

export function AssessmentView({assessment: v, criteria}: {assessment: Assessment; criteria: CorrectiveAction['success_criteria']}) {
  return (
    <>
      <h3><Badge label={OUTCOME[v.outcome]} variant={v.outcome === 'resolved' ? 'success' : v.outcome === 'unresolved' ? 'error' : 'warning'} />{' '}
        {v.human_review_status === 'accepted' ? 'Accepted by a person' : v.human_review_status === 'pending' ? 'Awaiting human review' : 'More follow-up requested'}</h3>
      <ul className="lc-dot-list">
        {v.criteria_results.map(r => (
          <li key={r.criterion_id}><b>{humanize(r.result)}</b>: {criteria.find(c => c.id === r.criterion_id)?.text ?? r.criterion_id}. {r.rationale}
            {r.evidence_item_ids.length > 0 && ` Cites follow-up evidence ${r.evidence_item_ids.map(evRef).join(', ')}.`}</li>
        ))}
        {v.unresolved_gaps.map(g => <li key={g}><b>Gap:</b> {g}</li>)}
      </ul>
      {v.decisions.map(d => <p key={d.id} className="lc-small-note">{humanize(d.decision)} by {d.made_by_name} · {formatDate(d.decided_at)}: {d.rationale}</p>)}
      <p className="lc-small-note">{producedBy(v.provider ?? 'mock', v.model ?? 'unknown').label}</p>
    </>
  );
}

function UpdateForm({action, onChanged}: {action: CorrectiveAction; onChanged: () => void}) {
  const [progress, setProgress] = useState(String(progressOf(action)));
  const [note, setNote] = useState('');
  const [error, setError] = useState<string>();
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const p = Number(progress);
    if (!note.trim() || !Number.isInteger(p) || p < 0 || p > 100) return setError('Give a progress from 0 to 100 and a note.');
    try {
      await api.addUpdate(action.id, p, note.trim());
      setNote('');
      setError(undefined);
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <form className="lc-dialog" onSubmit={submit} noValidate>
      <label className="field"><span className="field-label">Progress %</span>
        <input className="input" type="number" min={0} max={100} value={progress} onChange={e => setProgress(e.target.value)} /></label>
      <label className="field"><span className="field-label">Implementation note</span>
        <textarea className="input" rows={2} value={note} onChange={e => setNote(e.target.value)} /></label>
      {error && <p className="field-error" role="alert">{error}</p>}
      <div><Button size="sm" label="Record update" type="submit" variant="secondary" /></div>
    </form>
  );
}

function FollowUpForm({action, inv, onChanged}: {action: CorrectiveAction; inv: Investigation; onChanged: () => void}) {
  const [documentId, setDocumentId] = useState('');
  const [kind, setKind] = useState('supervision_report');
  const [picked, setPicked] = useState<string[]>([]);
  const [summary, setSummary] = useState('');
  const [observed, setObserved] = useState(() => new Date().toLocaleDateString('en-CA'));
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  // Only records that were not original evidence of this case can show what happened afterwards.
  const documents = useApi(async signal => (await api.documents(inv.facility_id, signal)).filter(d => !inv.source_document_ids.includes(d.id)), [inv.id]);
  const passages = useApi(signal => (documentId ? api.evidence({source_document_id: documentId}, signal) : Promise.resolve([])), [documentId]);
  const choose = (id: string) => { setDocumentId(id); setPicked([]); };

  async function upload(file: File) {
    setBusy(true);
    setError(undefined);
    try {
      const doc = await api.uploadDocument(file, inv.facility_id, kind, inv.supervision_period);
      documents.reload();
      choose(doc.id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!documentId || !picked.length || !summary.trim()) return setError('Choose a record, at least one passage, and write a summary.');
    setBusy(true);
    try {
      await api.addFollowUp(action.id, {source_document_id: documentId, evidence_item_ids: picked, summary: summary.trim(), observed_on: observed});
      setSummary('');
      choose('');
      setError(undefined);
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="lc-dialog" onSubmit={submit} noValidate>
      <label className="field"><span className="field-label">Upload a later record (synthetic PDF, DOCX or XLSX) as</span>
        <select className="select" value={kind} onChange={e => setKind(e.target.value)}>
          <option value="supervision_report">Supervision report</option>
          <option value="supervision_checklist">Supervision checklist</option>
          <option value="follow_up_record">Facility's own follow-up record</option>
        </select>
        <input className="input" type="file" accept=".pdf,.docx,.xlsx" aria-label="Follow-up record file" disabled={busy}
          onChange={e => e.target.files?.[0] && upload(e.target.files[0])} /></label>
      <label className="field"><span className="field-label">Or choose a record already stored</span>
        <select className="select" value={documentId} onChange={e => choose(e.target.value)}>
          <option value="">Choose a record…</option>
          {documents.data?.map(d => <option key={d.id} value={d.id}>{d.file_name} · {d.supervision_period} · {humanize(d.document_type)}</option>)}
        </select></label>
      {documentId && (
        <Loaded state={passages} label="passages">
          {items => (
            <fieldset className="field">
              <legend className="field-label">Passages that show the outcome</legend>
              {[...items].sort(byLocation).map(i => (
                <label key={i.id} className="lc-small-note">
                  <input type="checkbox" checked={picked.includes(i.id)} onChange={e => setPicked(e.target.checked ? [...picked, i.id] : picked.filter(x => x !== i.id))} />{' '}
                  {i.extracted_text} <span className="mono">({i.location_reference})</span>
                </label>
              ))}
            </fieldset>
          )}
        </Loaded>
      )}
      <label className="field"><span className="field-label">Summary</span>
        <textarea className="input" rows={2} value={summary} onChange={e => setSummary(e.target.value)} /></label>
      <label className="field"><span className="field-label">Observed on</span>
        <input className="input" type="date" value={observed} onChange={e => setObserved(e.target.value)} /></label>
      {error && <p className="field-error" role="alert">{error}</p>}
      <div><Button size="sm" label="Submit follow-up evidence" type="submit" variant="secondary" isLoading={busy} /></div>
    </form>
  );
}

function ReasonDialog({ask, action, onClose, onDone}: {ask: Ask | null; action: CorrectiveAction; onClose: () => void; onDone: () => void}) {
  const [reason, setReason] = useState('');
  const [edit, setEdit] = useState<Edit>();
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const value: Edit = edit ?? {proposed_action: action.proposed_action, responsible_role: action.responsible_role, deadline: action.deadline,
    criteria: action.success_criteria.map(c => c.text).join('\n'), required_verification_evidence: action.required_verification_evidence};
  const reset = () => { setReason(''); setEdit(undefined); setError(undefined); };
  const field = (key: keyof Edit, label: string, rows = 2) => (
    <label className="field"><span className="field-label">{label}</span>
      {key === 'deadline'
        ? <input className="input" type="date" value={value[key]} onChange={e => setEdit({...value, [key]: e.target.value})} />
        : <textarea className="input" rows={rows} value={value[key]} onChange={e => setEdit({...value, [key]: e.target.value})} />}
    </label>
  );
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ask) return;
    if (reason.trim().length < MIN_REASON) return setError(`Give a reason of at least ${MIN_REASON} characters. It is recorded with your decision.`);
    setSaving(true);
    setError(undefined);
    try {
      await ask.submit(reason.trim(), value);
      reset();
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog isOpen={!!ask} onOpenChange={o => { if (!o) { reset(); onClose(); } }} purpose="form" width={520} padding={5}>
      {ask && (
        <form className="lc-dialog" onSubmit={submit} noValidate>
          <h2>{ask.title}</h2>
          <p className="muted">{ask.text}</p>
          {ask.modify && (
            <>
              {field('proposed_action', 'Action')}
              {field('responsible_role', 'Responsible role', 1)}
              {field('deadline', 'Deadline')}
              {field('criteria', 'Success criteria, one per line', 3)}
              {field('required_verification_evidence', 'Evidence required to verify')}
            </>
          )}
          <label className="field"><span className="field-label">Reason <em>Required</em></span>
            <textarea className="input" rows={3} value={reason} onChange={e => setReason(e.target.value)} maxLength={2000} aria-invalid={!!error} /></label>
          {error && <p className="field-error" role="alert">{error}</p>}
          <div className="lc-dialog-actions">
            <Button label="Back" variant="secondary" onClick={() => { reset(); onClose(); }} />
            <Button label={ask.confirm} type="submit" variant={ask.destructive ? 'destructive' : 'primary'} isLoading={saving} />
          </div>
        </form>
      )}
    </Dialog>
  );
}
