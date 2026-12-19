import {refreshSession, signOut} from '../supabase/auth';
import type {
  ActionDecisionKind, ActionModification, AuditEvent, CaseExtraction, DocumentExtraction, CaseComparison, ClosureRecord, CorrectiveAction, FollowUp, CreateInvestigation, EvidenceItem, Facility, Finding, FindingDecisionKind, HistoricalCaseSummary, HumanDecision,
  Investigation, InvestigationStatus, Me, Page, RunnableWorkflow, SourceDocument, WorkflowExecution,
} from './types';

export const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '/api/v1';

/** The backend's error envelope ({error: {code, message, details}}), or a network failure (status 0). */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let onUnauthorized = () => {};
/** Called when the backend rejects the token, so the app can return to sign-in. */
export function setUnauthorizedHandler(handler: () => void) {
  onUnauthorized = handler;
}

type Query = Record<string, string | number | null | undefined>;

function url(path: string, query?: Query): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
  const qs = params.toString();
  return `${API_BASE}${path}${qs ? `?${qs}` : ''}`;
}

export async function request<T>(method: string, path: string, opts: {query?: Query; body?: unknown; signal?: AbortSignal; raw?: boolean} = {}): Promise<T> {
  const token = (await refreshSession())?.access_token;
  let response: Response;
  try {
    response = await fetch(url(path, opts.query), {
      method,
      signal: opts.signal,
      headers: {
        ...(token ? {Authorization: `Bearer ${token}`} : {}),
        ...(opts.body !== undefined && !(opts.body instanceof FormData) ? {'Content-Type': 'application/json'} : {}),
      },
      body: opts.body instanceof FormData ? opts.body : opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError(0, 'network_error', 'The backend could not be reached. Is it running?');
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const err = body?.error;
    if (response.status === 401) {
      signOut();
      onUnauthorized();
    }
    throw new ApiError(response.status, err?.code ?? 'internal_error', err?.message ?? `Request failed (${response.status})`, err?.details);
  }
  if (opts.raw) return (await response.blob()) as T;
  return (await response.json()) as T;
}

const get = <T>(path: string, query?: Query, signal?: AbortSignal) => request<T>('GET', path, {query, signal});

/** Follows next_cursor; the scopes here hold a handful of records, so a cap of 500 rows is ample. */
async function all<T>(path: string, query: Query = {}, signal?: AbortSignal): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | null = null;
  do {
    const page: Page<T> = await get<Page<T>>(path, {...query, limit: 100, cursor}, signal);
    items.push(...page.items);
    cursor = page.next_cursor;
  } while (cursor && items.length < 500);
  return items;
}

export const api = {
  /** Liveness of the backend and its database pool (outside /api/v1, no token needed). */
  /** Null when the backend is unreachable or unhealthy. */
  health: () => fetch('/health').then(r => (r.ok ? r.json() as Promise<{workflows: string[]}> : null), () => null),
  me: (s?: AbortSignal) => get<Me>('/me', undefined, s),
  facilities: (s?: AbortSignal) => all<Facility>('/facilities', {}, s),
  investigations: (filters: {status?: InvestigationStatus; facility_id?: string} = {}, s?: AbortSignal) =>
    all<Investigation>('/investigations', filters, s),
  investigation: (id: string, s?: AbortSignal) => get<Investigation>(`/investigations/${id}`, undefined, s),
  createInvestigation: (body: CreateInvestigation) => request<Investigation>('POST', '/investigations', {body}),
  linkSources: (id: string, source_document_ids: string[], link_reason: string) =>
    request<Investigation>('POST', `/investigations/${id}/sources`, {body: {source_document_ids, link_reason}}),
  pause: (id: string, reason: string) => request<Investigation>('POST', `/investigations/${id}/pause`, {body: {reason}}),
  resume: (id: string, reason: string) => request<Investigation>('POST', `/investigations/${id}/resume`, {body: {reason}}),
  cancel: (id: string, reason: string) => request<Investigation>('POST', `/investigations/${id}/cancel`, {body: {reason}}),
  closure: (id: string, body: {decision: 'close' | 'keep_open'; outcome?: string; rationale: string}) =>
    request<Investigation>('POST', `/investigations/${id}/closure`, {body}),
  historicalCases: (s?: AbortSignal) => all<HistoricalCaseSummary>('/historical-cases', {}, s),
  timeline: (id: string, s?: AbortSignal) => all<AuditEvent>(`/investigations/${id}/timeline`, {}, s),
  executions: (id: string, s?: AbortSignal) => get<Page<WorkflowExecution>>(`/investigations/${id}/executions`, undefined, s).then(p => p.items),
  startWorkflow: (id: string, workflow_name: RunnableWorkflow) =>
    request<WorkflowExecution>('POST', `/investigations/${id}/executions`, {body: {workflow_name}}),
  extraction: (id: string, s?: AbortSignal) => get<CaseExtraction>(`/investigations/${id}/extraction`, undefined, s),
  rerunExtraction: (documentId: string, reason: string) => request<DocumentExtraction>('POST', `/documents/${documentId}/extraction/rerun`, {body: {reason}}),
  acceptExtraction: (documentId: string, reason: string) => request<DocumentExtraction>('POST', `/documents/${documentId}/extraction/accept`, {body: {reason}}),
  rerunCaseExtraction: (id: string, reason: string) => request<CaseExtraction>('POST', `/investigations/${id}/extraction/rerun`, {body: {reason}}),
  rerunInvestigation: (id: string, reason: string) => request<Investigation>('POST', `/investigations/${id}/rerun`, {body: {reason}}),
  retryExecution: (executionId: string, reason: string) =>
    request<WorkflowExecution>('POST', `/executions/${executionId}/retry`, {body: {reason}}),
  decideFinding: (findingId: string, decision: FindingDecisionKind, rationale: string) =>
    request<HumanDecision>('POST', `/findings/${findingId}/decisions`, {body: {decision, rationale}}),
  findings: (id: string, s?: AbortSignal) => get<Page<Finding>>(`/investigations/${id}/findings`, undefined, s).then(p => p.items),
  comparisons: (id: string, s?: AbortSignal) => get<Page<CaseComparison>>(`/investigations/${id}/comparisons`, undefined, s).then(p => p.items),
  actions: (id: string, s?: AbortSignal) => get<Page<CorrectiveAction>>(`/investigations/${id}/actions`, undefined, s).then(p => p.items),
  decideAction: (id: string, decision: ActionDecisionKind, rationale: string, modification: ActionModification | null) =>
    request<HumanDecision>('POST', `/actions/${id}/decisions`, {body: {decision, rationale, modification}}),
  addUpdate: (id: string, progress: number, note: string) => request<CorrectiveAction>('POST', `/actions/${id}/updates`, {body: {progress, note}}),
  addFollowUp: (id: string, body: {source_document_id: string; evidence_item_ids: string[]; summary: string; observed_on: string}) =>
    request<FollowUp>('POST', `/actions/${id}/follow-up`, {body}),
  decideAssessment: (id: string, decision: 'accept' | 'request_more_follow_up', rationale: string) =>
    request<HumanDecision>('POST', `/assessments/${id}/decisions`, {body: {decision, rationale}}),
  closures: (id: string, s?: AbortSignal) => get<Page<ClosureRecord>>(`/investigations/${id}/closure`, undefined, s).then(p => p.items),
  uploadDocument: (file: File, facilityId: string, documentType: string, period: string) => {
    const body = new FormData();
    for (const [k, v] of Object.entries({facility_id: facilityId, document_type: documentType, supervision_period: period, is_synthetic: 'true'})) body.set(k, v);
    body.set('file', file);
    return request<SourceDocument>('POST', '/documents', {body});
  },
  historicalCase: (id: string, s?: AbortSignal) => get<HistoricalCaseSummary>(`/historical-cases/${id}`, undefined, s),
  documents: (facility_id?: string, s?: AbortSignal) => all<SourceDocument>('/documents', {facility_id}, s),
  document: (id: string, s?: AbortSignal) => get<SourceDocument>(`/documents/${id}`, undefined, s),
  documentContent: (id: string) => request<Blob>('GET', `/documents/${id}/content`, {raw: true}),
  evidence: (query: {source_document_id?: string; q?: string}, s?: AbortSignal) => all<EvidenceItem>('/evidence', query, s),
  evidenceItem: (id: string, s?: AbortSignal) => get<EvidenceItem>(`/evidence/${id}`, undefined, s),
};
