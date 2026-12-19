import {CLASSIFICATION, findingLabel, humanize, STATUS, WORKFLOW} from '../../components/ui/labels';
import type {
  CaseComparison, CorrectiveAction, EvidenceItem, ExecutionAttempt, Finding, Investigation, InvestigationStatus, RunnableWorkflow, SourceDocument,
  ToolExecution, WorkflowExecution,
} from '../../services/api/types';
import {isOverdue, latestAssessment, OPEN_ACTION} from '../actions/actionState';

/** Stages from which the backend accepts each workflow (backend/app/services/investigations/workflows.py). */
export const STARTS_FROM: Record<RunnableWorkflow, InvestigationStatus[]> = {
  evidence_analysis: ['evidence_collection', 'analysis'],
  historical_intelligence: ['finding_review', 'historical_review'],
  corrective_action: ['historical_review', 'action_proposal'],
  verification: ['action_in_progress', 'verification'],
};
/** No workflow may start or retry in these (backend executions.retry and workflows.start). */
const HALTED: InvestigationStatus[] = ['paused', 'closed', 'cancelled'];

export type StageState = 'done' | 'current' | 'running' | 'incomplete' | 'failed' | 'cancelled' | 'locked' | 'pending' | 'unbuilt';
export type RunState = 'none' | 'queued' | 'running' | 'completed' | 'incomplete' | 'failed' | 'cancelled';
export type NextAction = 'run_analysis' | 'retry_analysis' | 'run_history' | 'retry_history' | 'run_actions' | 'retry_actions' | 'run_verification' | 'retry_verification' | 'decide_closure' | 'resume';

/** One observable step of the investigation: what was examined, which records, what was found, what is uncertain. */
export type Stage = {
  key: string;
  title: string;
  actor: string;
  state: StageState;
  examined?: string;
  records?: string[];
  found?: string;
  uncertainty?: string;
  execution?: WorkflowExecution;
  tools?: ToolExecution[];
};

export type PlanInput = {
  inv: Investigation;
  documents: SourceDocument[];
  evidence: EvidenceItem[];
  /** The current findings: the backend lists only those of the latest complete analysis, the scope its gate checks. */
  findings: Finding[];
  comparisons: CaseComparison[];
  /** Corrective actions with their decisions, evidence and assessments. */
  actions?: CorrectiveAction[];
  executions: WorkflowExecution[];
  /** Whether this user may start runs (supervisors only). */
  canRun: boolean;
};

/** What to do next, derived only from persisted state. `text` says what and why; blockers are what stands in the way. */
export type NextStep = {text: string; action?: NextAction; link?: {label: string; href: string}; blockers?: string[]; optional?: string};

export type Plan = {
  stages: Stage[];
  /** Records that disagree with each other; shown, never repaired here. */
  warnings: string[];
  next: NextStep | null;
  done: number;
  total: number;
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function latestRun(executions: WorkflowExecution[], workflow: RunnableWorkflow): WorkflowExecution | undefined {
  return [...executions].filter(e => e.workflow_name === workflow).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
}

/** The state of a run, from its latest attempt. A completed attempt whose output was incomplete is not a success. */
export function runState(execution: WorkflowExecution | undefined): RunState {
  const a = execution?.attempts.at(-1);
  if (!a) return 'none';
  if (a.status === 'completed') return a.is_complete ? 'completed' : 'incomplete';
  return a.status as RunState;
}

/** The backend's retry rule: the latest attempt failed, was cancelled or completed incomplete, and the case is not halted. */
export function canRetry(execution: WorkflowExecution | undefined, inv: Investigation): boolean {
  return !HALTED.includes(inv.status) && ['failed', 'cancelled', 'incomplete'].includes(runState(execution));
}

export function attemptLabel(a: ExecutionAttempt): string {
  if (a.status === 'completed') return `Attempt ${a.attempt_number}: ${a.is_complete ? 'Completed' : 'Completed, output incomplete'}`;
  return `Attempt ${a.attempt_number}: ${humanize(a.status)}${a.error_code ? ` (${a.error_code})` : ''}`;
}

const STAGE_OF: Record<RunState, StageState> = {
  none: 'pending', queued: 'running', running: 'running', completed: 'done', incomplete: 'incomplete', failed: 'failed', cancelled: 'cancelled',
};

/** "Deterministic rules (rules-v1), not an AI model" for the mock provider, so it is never mistaken for model output. */
export function actorOf(execution: WorkflowExecution | undefined, fallback: string): string {
  const a = execution?.attempts.at(-1);
  if (!a) return fallback;
  return a.provider === 'mock' ? `Deterministic rules (${a.model}), not an AI model` : `${a.provider} · ${a.model}`;
}

export function classificationSummary(findings: Pick<Finding, 'classification' | 'human_review_status'>[]): string {
  const counts = new Map<string, number>();
  for (const f of findings) {
    const label = findingLabel(f as Finding).label;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts].map(([label, n]) => `${n} ${label.toLowerCase()}`).join(', ');
}

function failure(execution: WorkflowExecution | undefined): string | undefined {
  const a = execution?.attempts.at(-1);
  const s = runState(execution);
  if (s === 'failed') return `Failed: ${a?.error_message ?? a?.error_code ?? 'no reason recorded'}`;
  if (s === 'cancelled') return `Cancelled${a?.error_message ? `: ${a.error_message}` : ''}`;
  if (s === 'incomplete') return 'Finished, but the output was marked incomplete';
  return undefined;
}

export function buildPlan({inv, documents, evidence, findings, comparisons, actions = [], executions, canRun}: PlanInput): Plan {
  const warnings: string[] = [];
  const periods = [...new Set(documents.map(d => d.supervision_period))].sort();
  const processing = documents.filter(d => ['queued', 'extracting', 'structuring'].includes(d.processing_status)).length;
  const failedDocs = documents.filter(d => d.processing_status === 'failed').length;
  const reviewDocs = documents.filter(d => d.processing_status === 'needs_review' && d.review_status !== 'human_verified').length;
  const extractionBlockers = [processing && `${plural(processing, 'document')} still processing`, failedDocs && `${plural(failedDocs, 'document')} failed extraction`,
    reviewDocs && `${plural(reviewDocs, 'document')} ${reviewDocs === 1 ? 'needs' : 'need'} extraction review`].filter((b): b is string => !!b);
  const reviewItems = evidence.filter(e => e.human_review_status === 'edited_needs_confirmation' || e.extraction_status !== 'extracted').length;
  const methods = [...new Set(evidence.map(e => e.extraction_method))];

  const analysis = latestRun(executions, 'evidence_analysis');
  const aState = runState(analysis);
  const aAttempt = analysis?.attempts.at(-1);
  const given = aAttempt?.input as {evidence_item_ids?: string[]; source_document_ids?: string[]} | undefined;
  const history = latestRun(executions, 'historical_intelligence');
  const hState = runState(history);
  const drafting = latestRun(executions, 'corrective_action');
  const dState = runState(drafting);
  const verifying = latestRun(executions, 'verification');
  const vState = runState(verifying);
  const assessed = actions.filter(a => a.assessments.length);
  const pending = findings.filter(f => f.human_review_status === 'pending').length;
  const confirmed = findings.filter(f => f.human_review_status === 'confirmed').length;
  const rejected = findings.filter(f => f.human_review_status === 'rejected').length;
  const requested = findings.filter(f => f.human_review_status === 'more_evidence_requested').length;
  const hypotheses = findings.filter(f => f.classification === 'ai_hypothesis' || f.classification === 'potential_risk').length;
  const cases = new Set(comparisons.map(c => c.historical_case_id)).size;
  const scores = comparisons.map(c => c.similarity_score);

  if (findings.length && aState !== 'completed') {
    warnings.push(`Findings are on record (${findings.length}) but there is no recorded analysis run that completed. They are shown, but treat them as unverified until the run history is checked.`);
  }
  if (comparisons.length && hState !== 'completed') {
    warnings.push(`Historical comparisons are on record (${comparisons.length}) but there is no recorded historical run that completed.`);
  }

  // The backend refuses analysis until every linked document's extraction is ready (or accepted after review).
  const analysisReady = STARTS_FROM.evidence_analysis.includes(inv.status) && documents.length > 0 && !extractionBlockers.length;
  // An evidence request leaves its finding unresolved: review is done only when every finding is confirmed or rejected.
  const reviewDone = aState === 'completed' && pending === 0 && requested === 0;
  const historyReady = reviewDone && confirmed > 0 && STARTS_FROM.historical_intelligence.includes(inv.status);

  const stages: Stage[] = [
    {
      key: 'question', title: 'Understanding the investigation question', actor: 'Recorded when the case was opened', state: 'done',
      examined: 'The objective, facility and supervision period', records: [inv.reference, inv.supervision_period],
      found: inv.objective,
    },
    {
      key: 'records', title: 'Records in scope', actor: 'Linked by a supervisor',
      state: documents.length ? 'done' : 'current',
      examined: 'Supervision documents linked to this case, each with the reason it was included',
      records: documents.map(d => `${d.supervision_period} · ${humanize(d.document_type)}`),
      found: documents.length ? `${plural(documents.length, 'document')} across ${plural(periods.length, 'round')} (${periods.join(', ')})` : 'No records linked yet',
    },
    {
      key: 'extraction', title: 'Evidence extraction', actor: methods.length ? `Extraction: ${methods.join(', ')}` : 'Document processing',
      state: !documents.length ? 'pending' : processing ? 'running' : failedDocs ? 'failed' : reviewDocs || reviewItems || !evidence.length ? 'incomplete' : 'done',
      examined: 'Paragraphs, table cells and checklist rows in the linked documents',
      records: [plural(evidence.length, 'evidence item')],
      found: evidence.length ? `${plural(evidence.length, 'passage')} extracted, each with its exact location` : 'Nothing extracted yet',
      uncertainty: [
        processing && `${plural(processing, 'document')} still processing.`,
        failedDocs && `${plural(failedDocs, 'document')} failed extraction.`,
        reviewDocs && `${plural(reviewDocs, 'document')} ${reviewDocs === 1 ? 'needs' : 'need'} review before extraction is complete.`,
        reviewItems && `${plural(reviewItems, 'passage')} ${reviewItems === 1 ? 'needs' : 'need'} review (partial or edited extraction).`,
        'Extraction confidence is about reading the document, not about whether the claim is true.',
      ].filter(Boolean).join(' '),
    },
    {
      key: 'analysis', title: WORKFLOW.evidence_analysis, actor: actorOf(analysis, 'Evidence analysis workflow'),
      state: aState === 'none' ? (analysisReady && !findings.length ? 'current' : 'pending') : STAGE_OF[aState],
      examined: given?.evidence_item_ids
        ? `${plural(given.evidence_item_ids.length, 'evidence item')} from ${plural(given.source_document_ids?.length ?? 0, 'record')}, compared for agreement, contradiction and gaps`
        : 'The extracted evidence, compared across records and rounds',
      records: analysis?.attempts.map(attemptLabel),
      found: failure(analysis) ?? (aState === 'completed' ? (findings.length ? `${plural(findings.length, 'finding')}: ${classificationSummary(findings)}` : 'No findings returned')
        : aState === 'none' ? 'Not run yet' : 'Running'),
      uncertainty: aAttempt?.provider === 'mock'
        ? `Produced by fixed rules standing in for a model; treat as a draft.${hypotheses ? ` ${plural(hypotheses, 'finding')} ${hypotheses === 1 ? 'is a hypothesis or risk' : 'are hypotheses or risks'} to test.` : ''}`
        : hypotheses ? `${plural(hypotheses, 'finding')} ${hypotheses === 1 ? 'is a hypothesis or risk' : 'are hypotheses or risks'} to test, not conclusions.` : undefined,
      execution: analysis, tools: aAttempt?.tool_executions,
    },
    {
      key: 'review', title: 'Human review of findings', actor: 'Supervisor decision',
      state: aState !== 'completed' ? 'pending' : reviewDone ? 'done' : inv.status === 'finding_review' ? 'current' : 'incomplete',
      examined: 'Each finding of the latest complete analysis, and the evidence it cites',
      records: aState === 'completed' && findings.length
        ? [`${confirmed} confirmed`, `${rejected} rejected`, ...(requested ? [`${requested} awaiting evidence`] : []), `${pending} awaiting`] : undefined,
      found: aState !== 'completed' ? 'Waits for a completed analysis'
        : !findings.length ? 'No findings to review'
          : reviewDone ? `Every finding has a decision: ${confirmed} confirmed, ${rejected} rejected`
            : [pending && `${pending} of ${plural(findings.length, 'finding')} ${pending === 1 ? 'awaits' : 'await'} a decision`,
              requested && `more evidence requested for ${plural(requested, 'finding')}`].filter(Boolean).join('; ').replace(/^m/, 'M'),
      uncertainty: requested ? 'A finding marked for more evidence stays unresolved. Historical comparison waits until it is confirmed or rejected, or a new analysis replaces it.' : undefined,
    },
    {
      key: 'history', title: WORKFLOW.historical_intelligence, actor: actorOf(history, 'Historical comparison workflow'),
      state: hState === 'none' ? (historyReady ? 'current' : 'locked') : STAGE_OF[hState],
      examined: 'Shared, de-identified summaries of past cases, matched against confirmed findings',
      records: history?.attempts.map(attemptLabel),
      found: failure(history) ?? (hState === 'completed' ? (comparisons.length ? `${plural(cases, 'comparable case')} retrieved; similarity ${Math.min(...scores).toFixed(2)}–${Math.max(...scores).toFixed(2)}` : 'No sufficiently similar shared case was found')
        : hState !== 'none' ? 'Running'
          : !reviewDone ? `Locked until every finding is confirmed or rejected${pending + requested ? ` (${pending + requested} outstanding)` : ''}`
            : !confirmed ? 'Locked: needs at least one confirmed finding' : 'Not run yet'),
      uncertainty: hState === 'completed' ? 'Similarity is not causation; each comparison names what differs.' : undefined,
      execution: history, tools: history?.attempts.at(-1)?.tool_executions,
    },
    {
      key: 'action', title: WORKFLOW.corrective_action, actor: actorOf(drafting, 'Corrective action workflow'),
      state: inv.status === 'action_proposal' && dState === 'completed' ? 'current'
        : dState === 'none' ? (hState === 'completed' && STARTS_FROM.corrective_action.includes(inv.status) ? 'current' : 'locked') : STAGE_OF[dState],
      examined: 'Confirmed findings, their evidence and the historical comparisons',
      records: drafting?.attempts.map(attemptLabel),
      found: failure(drafting) ?? (dState === 'completed' ? `${plural(actions.length, 'proposal')} on record; each needs a person's decision`
        : dState !== 'none' ? 'Running' : hState === 'completed' ? 'Not run yet' : 'Locked until historical comparison completes'),
      uncertainty: dState === 'completed' ? 'Roles, deadlines and actions are suggestions for a person to check.' : undefined,
      execution: drafting, tools: drafting?.attempts.at(-1)?.tool_executions,
    },
    {
      key: 'verification', title: WORKFLOW.verification, actor: actorOf(verifying, 'Verification workflow'),
      state: inv.status === 'action_in_progress' ? (actions.some(a => a.status === 'awaiting_verification') ? 'current' : vState === 'none' ? 'locked' : 'incomplete')
        : vState === 'none' ? (inv.status === 'closed' ? 'incomplete' : 'locked') : STAGE_OF[vState],
      examined: 'Follow-up evidence against each approved action and its success criteria',
      records: verifying?.attempts.map(attemptLabel),
      found: failure(verifying) ?? (assessed.length ? assessed.map(a => latestAssessment(a)!.outcome.replace(/_/g, ' ')).join(', ')
        : actions.some(a => a.follow_ups.length) ? 'Follow-up evidence submitted, not yet verified' : 'Waits for approved actions and follow-up evidence'),
      uncertainty: assessed.length ? 'A recommendation; closing is a separate human decision.' : undefined,
      execution: verifying, tools: verifying?.attempts.at(-1)?.tool_executions,
    },
    {key: 'closure', title: 'Human closure decision', actor: 'Supervisor decision',
      state: inv.status === 'closed' ? 'done' : inv.status === 'closure_review' ? 'current' : 'locked',
      found: inv.status === 'closed' ? inv.status_reason ?? 'Closed' : 'Not decided'},
  ];

  const halted = HALTED.includes(inv.status);
  if (halted) for (const s of stages) if (s.state === 'current') s.state = 'pending';
  const built = stages.filter(s => s.state !== 'unbuilt');
  return {stages, warnings, next: nextStep(inv, stages, {analysis, history, drafting, verifying, actions, findings, canRun, pending, requested, confirmed, rejected, extractionBlockers}), done: built.filter(s => s.state === 'done').length, total: built.length};
}

function nextStep(inv: Investigation, stages: Stage[], {analysis, history, drafting, verifying, actions, findings, canRun, pending, requested, confirmed, rejected, extractionBlockers}: {
  analysis?: WorkflowExecution; history?: WorkflowExecution; drafting?: WorkflowExecution; verifying?: WorkflowExecution; actions: CorrectiveAction[]; findings: Finding[]; canRun: boolean; pending: number; requested: number; confirmed: number; rejected: number; extractionBlockers: string[];
}): Plan['next'] {
  const only = (action: NextAction) => (canRun ? action : undefined);
  const proposals = {label: 'Open corrective actions', href: `/actions?investigation=${inv.id}`};
  const report = {label: 'Open the report', href: `/investigations/${inv.id}/report`};
  const who = canRun ? '' : ' A supervisor must start it.';
  if (inv.status === 'closed') return {text: 'This investigation is closed. No further workflow runs; the report records how it ended.', link: report};
  if (inv.status === 'cancelled') return {text: `This investigation was cancelled${inv.status_reason ? `: ${inv.status_reason}` : ''}. No further workflow runs.`};
  if (inv.status === 'paused') {
    const from = inv.paused_from_status ? STATUS[inv.paused_from_status]?.label.toLowerCase() : undefined;
    return {text: `Paused${inv.status_reason ? `: ${inv.status_reason}` : ''}. Resume it to continue${from ? ` from ${from}` : ''}.`, action: only('resume')};
  }
  const running = stages.find(s => s.state === 'running');
  if (running) return {text: `${running.title} is running. Results appear here when it finishes.`};
  if (canRetry(analysis, inv)) return {text: `The last analysis run did not finish cleanly (${failure(analysis)}). Retry it; the earlier attempt stays in the history.${who}`, action: only('retry_analysis')};
  if (canRetry(history, inv)) return {text: `The last historical comparison did not finish cleanly (${failure(history)}). Retry it; the earlier attempt stays in the history.${who}`, action: only('retry_history')};
  if (canRetry(drafting, inv) && STARTS_FROM.corrective_action.includes(inv.status)) {
    return {text: `The last drafting run did not finish cleanly (${failure(drafting)}). Retry it; the earlier attempt stays in the history.${who}`, action: only('retry_actions')};
  }
  if (canRetry(verifying, inv) && STARTS_FROM.verification.includes(inv.status)) {
    return {text: `The last verification run did not finish cleanly (${failure(verifying)}). Retry it.${who}`, action: only('retry_verification')};
  }
  if (inv.status === 'action_approval') {
    const open = actions.filter(a => OPEN_ACTION.includes(a.status)).length;
    return {text: 'Required: review and decide the corrective action proposals. Nothing may be implemented until a person approves it.',
      link: {...proposals, label: 'Review proposals'}, blockers: [`${plural(open, 'proposal')} ${open === 1 ? 'awaits' : 'await'} a decision`]};
  }
  if (inv.status === 'action_proposal' && actions.some(a => a.status === 'returned')) {
    return {text: `Required: redraft the returned proposals, so they can be reviewed again. Decided proposals are kept.${who}`, action: only('run_actions')};
  }
  if (inv.status === 'action_in_progress') {
    const ready = actions.filter(a => a.status === 'awaiting_verification');
    const bare = actions.filter(a => ['in_progress', 'unresolved'].includes(a.status));
    const overdue = actions.filter(isOverdue).length;
    const blockers = [bare.length > 0 && `${plural(bare.length, 'approved action')} without new follow-up evidence`, overdue > 0 && `${plural(overdue, 'action')} overdue`]
      .filter((x): x is string => !!x);
    return ready.length
      ? {text: `Required: run verification, because follow-up evidence is available for ${plural(ready.length, 'action')}. It recommends an outcome and closes nothing.${who}`,
        action: only('run_verification'), link: proposals, blockers,
        optional: bare.length ? 'Submit evidence for the remaining actions first, or they will be assessed as insufficient evidence.' : undefined}
      : {text: 'Required: carry out the approved actions and submit follow-up evidence. Verification has nothing to assess until then.',
        link: {...proposals, label: 'Track implementation'}, blockers, optional: 'Record progress notes as the work moves.'};
  }
  if (inv.status === 'closure_review' && !confirmed && rejected) {
    return {text: 'Required: record the closure decision. Every finding was rejected, so there is nothing to compare or act on.', action: only('decide_closure')};
  }
  if (inv.status === 'closure_review') {
    const latest = actions.map(latestAssessment).filter(a => !!a);
    const pendingReview = latest.filter(a => a.human_review_status === 'pending').length;
    const unmet = latest.filter(a => a.outcome !== 'resolved').length;
    const unresolved = findings.filter(f => f.human_review_status === 'more_evidence_requested').length;
    if (pendingReview) {
      return {text: 'Required: review the verification results, then decide closure.', link: {...proposals, label: 'Review verification results'},
        blockers: [`${plural(pendingReview, 'assessment')} awaiting your review`]};
    }
    const blockers = [unmet > 0 && `${plural(unmet, 'action')} not verified as resolved, so the case cannot be closed as resolved`,
      unresolved > 0 && `${plural(unresolved, 'finding')} still waiting for evidence`].filter((x): x is string => !!x);
    return {text: latest.length ? 'Required: record the closure decision. Close with the outcome the evidence supports, or keep the case open for more work.'
      : 'Required: record the closure decision. No action was approved, so the only closing outcome is “no action required”.',
      action: only('decide_closure'), link: report, blockers};
  }
  if (inv.status === 'evidence_collection' && requested && runState(analysis) === 'completed') {
    return {text: `Review ended with more evidence requested for ${plural(requested, 'finding')}. Link the additional records, then run evidence analysis again: its findings are reviewed afresh, and the earlier decisions stay in the history.${who}`, action: only('run_analysis')};
  }
  if (extractionBlockers.length && STARTS_FROM.evidence_analysis.includes(inv.status)) {
    return {text: 'Evidence extraction must be finished before analysis can run. Inspect each document listed under Evidence extraction, then accept or rerun its extraction.',
      blockers: extractionBlockers, link: {label: 'Resolve extraction', href: '#extraction'}};
  }
  const current = stages.find(s => s.state === 'current');
  switch (current?.key) {
    case 'records': return {text: 'Link the facility’s supervision records, so the analysis has evidence to read.'};
    case 'analysis': return {text: `Run evidence analysis to compare the linked records.${who}`, action: only('run_analysis')};
    case 'review': {
      const outstanding = [pending && `${plural(pending, 'finding')} ${pending === 1 ? 'awaits' : 'await'} a decision`,
        requested && `${plural(requested, 'finding')} ${requested === 1 ? 'is' : 'are'} waiting for more evidence`].filter(Boolean).join(' and ');
      return {text: `${outstanding.charAt(0).toUpperCase()}${outstanding.slice(1)}. Historical comparison runs once every finding is confirmed or rejected, with at least one confirmed.`,
        link: {label: 'Review findings', href: '#findings'}};
    }
    case 'action': return {text: `Historical comparison is complete, so corrective actions can be drafted from the confirmed findings. Drafts are proposals, never approvals.${who}`, action: only('run_actions')};
    case 'history': return {text: `Every finding has a decision (${confirmed} confirmed, ${rejected} rejected), so historical comparison is available: it retrieves past cases similar to the confirmed findings.${who}`, action: only('run_history')};
  }
  return null;
}

/** The six classifications, kept apart: a person confirming a finding never changes what the AI classified it as. */
export const KIND_GROUPS: {key: string; label: string; kinds: string[]}[] = [
  {key: 'confirmed', label: 'Confirmed findings', kinds: ['confirmed_finding']},
  {key: 'contradictions', label: 'Contradictions', kinds: ['contradictory_evidence']},
  {key: 'missing', label: 'Missing evidence', kinds: ['missing_evidence', 'incomplete_evidence']},
  {key: 'unverified', label: 'Unverified claims', kinds: ['unverified_claim']},
  {key: 'risks', label: 'Potential risks', kinds: ['potential_risk']},
  {key: 'hypotheses', label: 'AI hypotheses', kinds: ['ai_hypothesis']},
];

export function kindOf(f: Finding): string {
  return f.classification in CLASSIFICATION ? f.classification : 'ai_hypothesis';
}
