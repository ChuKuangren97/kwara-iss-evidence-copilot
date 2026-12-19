import type {CorrectiveAction} from '../../services/api/types';

export const OPEN_ACTION = ['proposed', 'awaiting_approval'];
/** Approved work that can still receive updates and evidence (backend actions.ACTIVE). */
export const ACTIVE_ACTION = ['in_progress', 'awaiting_verification', 'unresolved'];
export const APPROVED_ACTION = ['approved', ...ACTIVE_ACTION, 'verified'];

export const OUTCOME: Record<string, string> = {
  resolved: 'Resolved', partially_resolved: 'Partially resolved', unresolved: 'Unresolved', insufficient_evidence: 'Insufficient evidence',
};

export const day = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, {dateStyle: 'medium'});
export const latestAssessment = (a: CorrectiveAction) => a.assessments.at(-1);
export const progressOf = (a: CorrectiveAction) => a.updates.at(-1)?.progress ?? 0;
export const isOverdue = (a: CorrectiveAction) => ACTIVE_ACTION.includes(a.status) && a.deadline < new Date().toLocaleDateString('en-CA');
