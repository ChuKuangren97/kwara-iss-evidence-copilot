import {Button} from '@astryxdesign/core/Button';
import {Dialog} from '@astryxdesign/core/Dialog';
import {CheckIcon} from '@heroicons/react/20/solid';
import {useState} from 'react';
import {DECISION, formatDate} from '../../components/ui/labels';
import {api} from '../../services/api/client';
import type {Finding, FindingDecisionKind, Investigation} from '../../services/api/types';

type Role = string;

export type DecisionTarget = {finding: Finding; code: string; decision: FindingDecisionKind};

const MIN_REASON = 10; // the API contract's minimum, after trimming

/** Consequence text follows the reference lifecycle design; the effect on the gate is what the backend enforces. */
const COPY: Record<FindingDecisionKind, {button: string; title: string; text: string; submit: string; variant: 'primary' | 'secondary' | 'destructive'}> = {
  confirm: {
    button: 'Confirm', title: 'Confirm this finding?', submit: 'Confirm finding', variant: 'primary',
    text: 'It will be recorded as a human-reviewed conclusion. This does not approve any corrective action and does not verify an outcome. Once every finding is confirmed or rejected, historical comparison can run on the confirmed ones.',
  },
  request_more_evidence: {
    button: 'Request evidence', title: 'Request more evidence for this finding?', submit: 'Request evidence', variant: 'primary',
    text: 'It stays unresolved: no conclusion is accepted until the gap is addressed, and historical comparison waits. You can still confirm or reject it later. If review ends with the request open, the case returns to evidence collection for more records and a new analysis.',
  },
  reject: {
    button: 'Reject', title: 'Reject this finding?', submit: 'Reject finding', variant: 'destructive',
    text: 'It will be recorded as rejected and excluded from historical comparison and later stages. The finding and your reason stay in the history.',
  },
};

/** Which decisions this person may record on this finding now. The backend enforces the same rules. */
export function allowedDecisions(finding: Finding, inv: Investigation, role: Role): FindingDecisionKind[] {
  if (inv.status !== 'finding_review' || !['pending', 'more_evidence_requested'].includes(finding.human_review_status)) return [];
  const ask: FindingDecisionKind[] = finding.human_review_status === 'pending' ? ['request_more_evidence'] : [];
  if (role === 'supervisor') return ['confirm', ...ask, 'reject'];
  return role === 'reviewer' ? ask : [];
}

export function ReviewControls({finding, inv, role, code, onDecide}: {
  finding: Finding; inv: Investigation; role: Role; code: string; onDecide: (t: DecisionTarget) => void;
}) {
  const allowed = allowedDecisions(finding, inv, role);
  const last = finding.decisions.at(-1);
  return (
    <>
      {last && ['confirmed', 'rejected'].includes(finding.human_review_status) && (
        <span className="lc-mini-note"><CheckIcon aria-hidden />{DECISION[last.decision]} by {last.made_by_name ?? 'a supervisor'} · {formatDate(last.decided_at)}</span>
      )}
      {allowed.map(d => (
        <button key={d} type="button" className={`chip review-btn review-btn--${d}`} onClick={() => onDecide({finding, code, decision: d})}
          aria-label={`${COPY[d].button}: ${code}`}>{COPY[d].button}</button>
      ))}
    </>
  );
}

export function DecisionHistory({finding}: {finding: Finding}) {
  if (!finding.decisions.length) return <p className="muted">No decision recorded yet. A person’s decision, with its reason, is kept here and in the audit history.</p>;
  return (
    <ol className="decision-history" aria-label="Decision history">
      {finding.decisions.map(d => (
        <li key={d.id} className={`dh dh--${d.decision}`}>
          <div className="dh-top"><b>{DECISION[d.decision] ?? d.decision}</b><time className="mono" dateTime={d.decided_at}>{formatDate(d.decided_at)}</time></div>
          <span className="mono muted">{d.made_by_name ?? 'Reviewer name not visible to you'}</span>
          <p>{d.rationale}</p>
        </li>
      ))}
    </ol>
  );
}

/** What review still needs, said exactly; the gate itself is the backend's. */
export function ReviewBanner({findings, inv, role}: {findings: Finding[]; inv: Investigation; role: Role}) {
  if (!findings.length) return null;
  const count = (s: string) => findings.filter(f => f.human_review_status === s).length;
  const [pending, requested, confirmed, rejected] = [count('pending'), count('more_evidence_requested'), count('confirmed'), count('rejected')];
  const n = (k: number, w: string) => `${k} ${w}${k === 1 ? '' : 's'}`;
  let tone = 'accent', title: string, text: string;
  if (inv.status === 'finding_review' && (pending || requested)) {
    title = `Decision required — ${n(pending + requested, 'finding')} awaiting human review`;
    text = [pending && `${n(pending, 'finding')} not yet decided`, requested && `${n(requested, 'finding')} waiting for more evidence`].filter(Boolean).join('; ')
      + `. Historical comparison stays locked until every finding is confirmed or rejected, with at least one confirmed. AI findings do not take effect without a person’s decision.${role === 'supervisor' ? '' : role === 'reviewer' ? ' You can request more evidence; a supervisor confirms or rejects.' : ' A supervisor records these decisions.'}`;
  } else if (inv.status === 'finding_review' && confirmed) {
    tone = 'success';
    title = 'Review complete — historical comparison is available';
    text = `${n(confirmed, 'finding')} confirmed and ${n(rejected, 'finding')} rejected. Historical comparison will look for past cases similar to the confirmed findings.`;
  } else if (inv.status === 'evidence_collection' && requested) {
    tone = 'warning';
    title = 'More evidence requested';
    text = `${n(requested, 'finding')} could not be decided on the linked records. Link the additional records and run evidence analysis again; earlier decisions stay in the history.`;
  } else if (inv.status === 'closure_review' && !confirmed) {
    tone = 'danger';
    title = 'Every finding was rejected';
    text = 'There is no finding to compare or act on. A closure decision is next.';
  } else {
    return null;
  }
  return (
    <section className={`lc-banner lc-banner--${tone}`} aria-live="polite">
      <span className="lc-banner-dot" aria-hidden />
      <div><b>{title}</b><p>{text}</p></div>
    </section>
  );
}

export function DecisionDialog({target, onClose, onDone}: {target: DecisionTarget | null; onClose: () => void; onDone: (t: DecisionTarget) => void}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const copy = target && COPY[target.decision];
  const close = () => { setReason(''); setError(undefined); onClose(); };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!target) return;
    if (reason.trim().length < MIN_REASON) {
      setError(`Give a reason of at least ${MIN_REASON} characters. It is recorded with your decision and shown in the audit history.`);
      return;
    }
    setSaving(true);
    setError(undefined);
    try {
      await api.decideFinding(target.finding.id, target.decision, reason.trim());
      setReason('');
      onDone(target);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog isOpen={!!target} onOpenChange={o => !o && close()} purpose="form" width={480} padding={5}>
      {target && copy && (
        <form className="lc-dialog" onSubmit={submit} noValidate>
          <span className="eyebrow">{target.code} · human decision</span>
          <h2>{copy.title}</h2>
          <blockquote className="lc-quote">“{target.finding.statement}”</blockquote>
          <p className="muted">{copy.text}</p>
          <label className="field"><span className="field-label">Reason <em>Required</em></span>
            <textarea className="input" rows={3} value={reason} onChange={e => setReason(e.target.value)} maxLength={2000}
              aria-invalid={!!error} aria-describedby="decision-reason-hint" autoFocus />
            <small id="decision-reason-hint" className="muted">What you checked, and why. At least {MIN_REASON} characters.</small></label>
          {error && <p className="field-error" role="alert">{error}</p>}
          <div className="lc-dialog-actions">
            <Button label="Back" variant="secondary" onClick={close} />
            <Button label={copy.submit} type="submit" variant={copy.variant} isLoading={saving} />
          </div>
        </form>
      )}
    </Dialog>
  );
}
