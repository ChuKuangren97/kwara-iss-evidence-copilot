import type {AuditEvent, Classification, Finding, InvestigationStatus} from '../../services/api/types';

type BadgeVariant = 'neutral' | 'info' | 'success' | 'warning' | 'error' | 'orange' | 'cyan' | 'blue';

export const STATUS: Record<InvestigationStatus, {label: string; variant: BadgeVariant}> = {
  initiated: {label: 'Initiated', variant: 'neutral'},
  evidence_collection: {label: 'Evidence collection', variant: 'info'},
  analysis: {label: 'Analysis', variant: 'info'},
  finding_review: {label: 'Finding review', variant: 'warning'},
  historical_review: {label: 'Historical review', variant: 'info'},
  action_proposal: {label: 'Action proposal', variant: 'info'},
  action_approval: {label: 'Action approval', variant: 'warning'},
  action_in_progress: {label: 'Action in progress', variant: 'info'},
  verification: {label: 'Verification', variant: 'info'},
  closure_review: {label: 'Closure review', variant: 'warning'},
  paused: {label: 'Paused', variant: 'neutral'},
  closed: {label: 'Closed', variant: 'success'},
  cancelled: {label: 'Cancelled', variant: 'neutral'},
};

export const CLOSED: InvestigationStatus[] = ['closed', 'cancelled'];
/** Stages where the next step is a person's decision. */
export const AWAITING_REVIEW: InvestigationStatus[] = ['finding_review', 'action_approval', 'closure_review'];

export const CLASSIFICATION: Record<Classification, {label: string; variant: BadgeVariant; meaning: string}> = {
  confirmed_finding: {label: 'Confirmed finding', variant: 'success', meaning: 'The evidence establishes it directly.'},
  contradictory_evidence: {label: 'Contradiction', variant: 'error', meaning: 'Records disagree about the same thing.'},
  missing_evidence: {label: 'Missing evidence', variant: 'warning', meaning: 'Evidence that should exist was not found.'},
  incomplete_evidence: {label: 'Incomplete evidence', variant: 'warning', meaning: 'Evidence exists but does not cover the question.'},
  unverified_claim: {label: 'Unverified claim', variant: 'orange', meaning: 'A record claims something without supporting evidence.'},
  potential_risk: {label: 'Potential risk', variant: 'cyan', meaning: 'A pattern worth checking, not a conclusion.'},
  ai_hypothesis: {label: 'AI hypothesis', variant: 'neutral', meaning: 'A suggestion to test, not established by evidence.'},
};

/** The AI's classification. A person's decision is a separate review status: confirming a hypothesis does not make it a finding. */
export function findingLabel(f: Finding) {
  return CLASSIFICATION[f.classification] ?? CLASSIFICATION.ai_hypothesis;
}

export const REVIEW: Record<string, string> = {
  pending: 'Awaiting human review',
  confirmed: 'Confirmed by a person',
  rejected: 'Rejected by a person',
  more_evidence_requested: 'More evidence requested',
};

/** Finding decisions as a person reads them in the history. */
export const DECISION: Record<string, string> = {
  confirm: 'Confirmed', reject: 'Rejected', request_more_evidence: 'Requested more evidence',
};

/** Never present deterministic (mock) output as model output. */
export function producedBy(provider: string, model: string): {label: string; isMock: boolean} {
  return provider === 'mock'
    ? {label: `Deterministic analysis, not an AI model (${model})`, isMock: true}
    : {label: `Model output: ${provider} · ${model}`, isMock: false};
}

export const WORKFLOW: Record<string, string> = {
  evidence_analysis: 'Evidence analysis',
  historical_intelligence: 'Historical comparison',
  corrective_action: 'Corrective action drafting',
  verification: 'Verification',
};

export function humanize(value: string): string {
  return value.replace(/[_.]/g, ' ').replace(/^./, c => c.toUpperCase());
}

export function formatDate(iso: string | null | undefined): string {
  return iso ? new Date(iso).toLocaleString(undefined, {dateStyle: 'medium', timeStyle: 'short'}) : 'Unknown';
}

export function shortId(id: string): string {
  return id.slice(0, 8);
}

/** The lifecycle in order (docs/architecture.md); paused and cancelled sit outside it. */
export const LIFECYCLE: InvestigationStatus[] = [
  'initiated', 'evidence_collection', 'analysis', 'finding_review', 'historical_review', 'action_proposal',
  'action_approval', 'action_in_progress', 'verification', 'closure_review', 'closed',
];

/** Position in the lifecycle as a share of the whole, for progress bars. */
export function lifecycleProgress(status: InvestigationStatus, pausedFrom?: InvestigationStatus | null): number {
  const i = LIFECYCLE.indexOf(status === 'paused' && pausedFrom ? pausedFrom : status);
  return i < 0 ? 0 : (i + 1) / LIFECYCLE.length;
}

export function timeAgo(iso: string, now = Date.now()): string {
  const s = Math.max(0, (now - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

/** Audit actions are `<table>.created` or `<table>.status_changed` (supabase/migrations/0002_security.sql). */
const ACTION: Record<string, string> = {
  'investigation.created': 'Investigation opened', 'investigation_source.created': 'Source record linked',
  'workflow_execution.created': 'Workflow started', 'execution_attempt.created': 'Attempt queued',
  'finding.created': 'Finding recorded', 'case_comparison.created': 'Historical case compared',
  'human_decision.created': 'Human decision recorded', 'corrective_action.created': 'Corrective action proposed', 'corrective_action.status_changed': 'Corrective action status changed',
  'action_update.created': 'Implementation update recorded', 'follow_up_evidence.created': 'Follow-up evidence submitted',
  'verification_assessment.created': 'Verification assessment recorded', 'verification_assessment.status_changed': 'Assessment reviewed',
  'closure_decision.created': 'Closure decision',
};

export function eventTitle(e: AuditEvent): string {
  const m = e.metadata as Record<string, string | number | null>;
  if (e.action === 'investigation.status_changed' && m.to) {
    const label = (s: unknown) => STATUS[s as InvestigationStatus]?.label ?? humanize(String(s));
    return `Stage: ${label(m.from)} → ${label(m.to)}`;
  }
  if (e.action === 'execution_attempt.status_changed' && m.status) return `Attempt ${m.attempt_number} ${humanize(String(m.status)).toLowerCase()}`;
  if (e.action === 'human_decision.created' && m.decision) return `${m.entity_type === 'corrective_action' ? 'Action' : m.entity_type === 'verification_assessment' ? 'Assessment' : 'Finding'} decision: ${DECISION[String(m.decision)] ?? humanize(String(m.decision))}`;
  if (e.action === 'workflow_execution.created' && m.workflow) return `${WORKFLOW[String(m.workflow)] ?? humanize(String(m.workflow))} started`;
  return ACTION[e.action] ?? humanize(e.action);
}

/** A short, stable reference for an evidence item, shown wherever it is cited (graph, findings, library). */
export const evRef = (id: string) => `EV-${id.slice(0, 6).toUpperCase()}`;

/** Natural order of location references ("p.2 ¶10" after "p.2 ¶3"), i.e. reading order within a document. */
export const byLocation = (a: {location_reference: string}, b: {location_reference: string}) =>
  a.location_reference.localeCompare(b.location_reference, undefined, {numeric: true});

export const ACTION_STATUS: Record<string, string> = {
  proposed: 'Proposed · not approved', awaiting_approval: 'Awaiting approval', approved: 'Approved', returned: 'Returned', rejected: 'Rejected',
  in_progress: 'In progress', awaiting_verification: 'Awaiting verification', verified: 'Verified', unresolved: 'Unresolved',
};
