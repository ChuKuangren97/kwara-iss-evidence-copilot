import {CLOSED} from '../../components/ui/labels';
import type {Finding, Investigation, SourceDocument} from '../../services/api/types';

/** A figure is a number, or says why there is none: never a placeholder value. */
export type Figure =
  | {state: 'value'; value: number; foot: string; tone?: 'up' | 'alert'}
  | {state: 'unavailable' | 'not_built' | 'failed'; foot: string};

export type Sources = {
  investigations?: Investigation[];
  documents?: SourceDocument[];
  /** Current findings per investigation (the backend lists the latest complete analysis only); undefined = failed. */
  findings?: Record<string, Finding[] | undefined>;
};

const WEEK = 7 * 86400e3;
const failed = (what: string): Figure => ({state: 'failed', foot: `Could not retrieve ${what}`});

/** Not closed or cancelled. Paused cases count: they are still open and will resume. */
export const isActive = (i: Investigation) => !CLOSED.includes(i.status);

export function figures({investigations, documents, findings}: Sources, now = Date.now()) {
  const active = investigations?.filter(isActive);
  const paused = active?.filter(i => i.status === 'paused').length ?? 0;
  const opened = investigations?.filter(i => now - new Date(i.opened_at).getTime() < WEEK).length ?? 0;
  const loaded = active?.filter(i => findings?.[i.id]) ?? [];
  const missing = (active?.length ?? 0) - loaded.length;
  const pending = loaded.flatMap(i => findings![i.id]!).filter(f => f.human_review_status === 'pending');
  const waitingCases = new Set(pending.map(f => f.investigation_id)).size;
  const indexed = documents?.filter(d => d.processing_status === 'indexed').length ?? 0;
  const review = documents?.filter(d => d.processing_status === 'needs_review').length ?? 0;
  return {
    active: (active ? {state: 'value', value: active.length,
      foot: `${opened} opened in the last 7 days${paused ? ` · ${paused} paused` : ''}`, tone: opened ? 'up' : undefined} : failed('investigations')) as Figure,
    records: (documents ? {state: 'value', value: documents.length,
      foot: `${indexed} indexed${review ? ` · ${review} need review` : ''}`} : failed('source records')) as Figure,
    awaiting: (!active ? failed('investigations') : missing === active.length && active.length ? failed('findings') : {state: 'value', value: pending.length,
      foot: pending.length ? `Findings needing a decision, in ${waitingCases} case${waitingCases === 1 ? '' : 's'}${missing ? ` (${missing} not retrieved)` : ''}` : `Nothing waiting${missing ? ` (${missing} not retrieved)` : ''}`,
      tone: pending.length ? 'alert' : undefined}) as Figure,
    verified: {state: 'not_built', foot: 'Verification arrives in Phase 7'} as Figure,
  };
}

/** The case to open first: the active case with the most findings awaiting a decision, then the most recently opened. */
export function leadCase(active: Investigation[], findings: Record<string, Finding[] | undefined> = {}): Investigation | undefined {
  const waiting = (i: Investigation) => findings[i.id]?.filter(f => f.human_review_status === 'pending').length ?? 0;
  return [...active].filter(i => i.status !== 'paused')
    .sort((a, b) => waiting(b) - waiting(a) || b.opened_at.localeCompare(a.opened_at))[0];
}
