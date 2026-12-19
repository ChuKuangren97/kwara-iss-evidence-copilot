import {describe, expect, it} from 'vitest';
import {buildPlan, canRetry, kindOf, type PlanInput} from '../src/features/investigations/stages';
import type {ExecutionAttempt, Finding, Investigation, WorkflowExecution} from '../src/services/api/types';

const inv = (over: Partial<Investigation> = {}): Investigation => ({
  id: 'i1', reference: 'INV-1', facility_id: 'f1', lga_id: 'l1', objective: 'Why is water unreliable?', supervision_period: '2026-R3',
  status: 'evidence_collection', paused_from_status: null, status_reason: null, created_by: 'u1', opened_at: '2026-12-01T00:00:00Z',
  closed_at: null, source_document_ids: ['d1'], sources: [{source_document_id: 'd1', link_reason: 'R3 report', linked_at: '2026-12-01T00:00:00Z'}],
  ...over,
});
const doc = {id: 'd1', facility_id: 'f1', document_type: 'iss_report', supervision_period: '2026-R3', file_name: 'r3.pdf',
  processing_status: 'indexed', review_status: 'unreviewed', content_hash: null, uploaded_by: null, is_synthetic: true};
const item = {id: 'e1', source_document_id: 'd1', supersedes_id: null, observation_type: 'observation', extracted_text: 'No water',
  location_reference: 'p.2 ¶3', extraction_status: 'extracted', extraction_confidence: 0.9, extraction_method: 'pdf_text', structured: {},
  human_review_status: 'unverified', embedding_provider: null, embedding_model: null};
const attempt = (over: Partial<ExecutionAttempt> = {}): ExecutionAttempt => ({
  id: 'a1', execution_id: 'x1', attempt_number: 1, status: 'completed', is_complete: true, input: {evidence_item_ids: ['e1'], source_document_ids: ['d1']},
  output: {findings: []}, error_code: null, error_message: null, retryable: null, provider: 'mock', model: 'rules-v1', prompt_version: 'rules-v1',
  queued_at: '2026-12-02T00:00:00Z', started_at: '2026-12-02T00:00:00Z', finished_at: '2026-12-02T00:00:01Z', tool_executions: [], ...over,
});
const run = (workflow: string, ...attempts: ExecutionAttempt[]): WorkflowExecution => ({
  id: `x-${workflow}`, investigation_id: 'i1', workflow_name: workflow, status: attempts.at(-1)!.status, requested_by: 'u1',
  created_at: '2026-12-02T00:00:00Z', attempts,
});
const finding = (over: Partial<Finding> = {}): Finding => ({
  id: 'fd1', investigation_id: 'i1', attempt_id: 'a1', classification: 'contradictory_evidence', statement: 's', why_it_matters: 'w',
  next_step: 'n', is_ai_generated: true, human_review_status: 'pending', provider: 'mock', model: 'rules-v1', evidence_links: [], decisions: [], ...over,
});
const base = (over: Partial<PlanInput> = {}): PlanInput => ({
  inv: inv(), documents: [doc], evidence: [item], findings: [], comparisons: [], executions: [], canRun: true, ...over,
});
const stage = (plan: ReturnType<typeof buildPlan>, key: string) => plan.stages.find(s => s.key === key)!;

describe('investigation stages follow the recorded runs', () => {
  it('offers analysis when records are linked and nothing has run', () => {
    const plan = buildPlan(base());
    expect(stage(plan, 'analysis').state).toBe('current');
    expect(plan.next?.action).toBe('run_analysis');
    expect(plan.warnings).toEqual([]);
  });

  it('holds analysis until extraction review is done, naming what is outstanding', () => {
    const blocked = buildPlan(base({documents: [{...doc, processing_status: 'needs_review'}]}));
    expect(blocked.next?.action).toBeUndefined();
    expect(blocked.next?.blockers).toEqual(['1 document needs extraction review']);
    expect(blocked.next?.link?.href).toBe('#extraction');
    const accepted = buildPlan(base({documents: [{...doc, processing_status: 'needs_review', review_status: 'human_verified'}]}));
    expect(accepted.next?.action).toBe('run_analysis');
  });

  it('does not treat findings without a recorded run as a completed analysis', () => {
    const plan = buildPlan(base({inv: inv({status: 'finding_review'}), findings: [finding()]}));
    expect(stage(plan, 'analysis').state).not.toBe('done');
    expect(plan.warnings[0]).toMatch(/findings.*no recorded analysis run/i);
  });

  it('keeps a completed but incomplete attempt visibly incomplete and retryable', () => {
    const ex = run('evidence_analysis', attempt({is_complete: false}));
    const plan = buildPlan(base({inv: inv({status: 'analysis'}), executions: [ex]}));
    expect(stage(plan, 'analysis').state).toBe('incomplete');
    expect(canRetry(ex, inv({status: 'analysis'}))).toBe(true);
    expect(plan.next?.action).toBe('retry_analysis');
  });

  it('shows queued and running attempts as running, never as the next step', () => {
    for (const status of ['queued', 'running']) {
      const plan = buildPlan(base({inv: inv({status: 'analysis'}), executions: [run('evidence_analysis', attempt({status, finished_at: null}))]}));
      expect(stage(plan, 'analysis').state).toBe('running');
      expect(plan.next?.action).toBeUndefined();
      expect(plan.next?.text).toMatch(/running/i);
    }
  });

  it('marks failed and cancelled attempts, and retries follow the backend rule', () => {
    const failed = run('evidence_analysis', attempt({status: 'failed', is_complete: false, error_code: 'provider_error', error_message: 'Timed out', retryable: true}));
    expect(stage(buildPlan(base({inv: inv({status: 'analysis'}), executions: [failed]})), 'analysis').state).toBe('failed');
    expect(canRetry(failed, inv({status: 'analysis'}))).toBe(true);
    const cancelled = run('evidence_analysis', attempt({status: 'cancelled', is_complete: false}));
    expect(stage(buildPlan(base({inv: inv({status: 'analysis'}), executions: [cancelled]})), 'analysis').state).toBe('cancelled');
    expect(canRetry(cancelled, inv({status: 'analysis'}))).toBe(true);
    expect(canRetry(run('evidence_analysis', attempt()), inv({status: 'analysis'}))).toBe(false); // complete: nothing to retry
    expect(canRetry(failed, inv({status: 'paused'}))).toBe(false); // the backend refuses any run while paused
  });

  it('shows the retry history in order', () => {
    const ex = run('evidence_analysis', attempt({status: 'failed', is_complete: false, error_code: 'invalid_output'}), attempt({id: 'a2', attempt_number: 2}));
    const plan = buildPlan(base({inv: inv({status: 'finding_review'}), executions: [ex], findings: [finding({attempt_id: 'a2'})]}));
    expect(stage(plan, 'analysis').state).toBe('done');
    expect(stage(plan, 'analysis').records).toEqual(['Attempt 1: Failed (invalid_output)', 'Attempt 2: Completed']);
  });

  it('does not show extraction as complete while a document needs review', () => {
    const plan = buildPlan(base({documents: [{...doc, processing_status: 'needs_review'}]}));
    expect(stage(plan, 'extraction').state).toBe('incomplete');
    expect(stage(plan, 'extraction').uncertainty).toMatch(/needs? review/i);
  });

  it('does not treat comparison records as a completed historical run', () => {
    const comparisons = [{id: 'c1', investigation_id: 'i1', finding_id: 'fd1', attempt_id: 'h1', historical_case_id: 'hc', similarity_score: 0.5,
      similarity: 's', differences: 'd', transferability_assessment: 't', similarity_confidence: 'low', causation_caveat: 'c', provider: 'mock', model: 'templates-v1'}];
    const plan = buildPlan(base({inv: inv({status: 'historical_review'}), executions: [run('evidence_analysis', attempt())],
      findings: [finding({human_review_status: 'confirmed'})], comparisons}));
    expect(stage(plan, 'history').state).not.toBe('done');
    expect(plan.warnings.join(' ')).toMatch(/comparisons.*no recorded historical run/i);
  });

  it('locks historical comparison until every finding is decided', () => {
    const plan = buildPlan(base({inv: inv({status: 'finding_review'}), executions: [run('evidence_analysis', attempt())], findings: [finding()]}));
    expect(stage(plan, 'review').state).toBe('current');
    expect(stage(plan, 'history').state).toBe('locked');
    expect(plan.next?.action).toBeUndefined();
  });

  it('offers no run while paused, and names the resume step', () => {
    const plan = buildPlan(base({inv: inv({status: 'paused', paused_from_status: 'evidence_collection', status_reason: 'Waiting for R4'})}));
    expect(plan.next).toMatchObject({action: 'resume'});
    expect(plan.next?.text).toMatch(/Waiting for R4/);
    expect(plan.stages.some(s => s.state === 'current')).toBe(false);
  });

  it('offers nothing on a closed or cancelled investigation', () => {
    for (const status of ['closed', 'cancelled'] as const) {
      const plan = buildPlan(base({inv: inv({status})}));
      expect(plan.next?.action).toBeUndefined();
      expect(plan.next?.text).toMatch(status === 'closed' ? /closed/i : /cancelled/i);
    }
  });

  it('counts only built stages, and only those recorded as done', () => {
    const plan = buildPlan(base());
    expect(plan.total).toBe(plan.stages.filter(s => s.state !== 'unbuilt').length);
    expect(plan.done).toBe(plan.stages.filter(s => s.state === 'done').length);
    expect(stage(plan, 'action').state).toBe('locked');
  });

  it('offers drafting after historical comparison, and only a review once drafts exist', () => {
    const reviewed = {findings: [finding({human_review_status: 'confirmed'})],
      executions: [run('evidence_analysis', attempt()), run('historical_intelligence', attempt())]};
    expect(buildPlan(base({inv: inv({status: 'historical_review'}), ...reviewed})).next?.action).toBe('run_actions');
    const drafted = buildPlan(base({inv: inv({status: 'action_approval'}), ...reviewed,
      executions: [...reviewed.executions, run('corrective_action', attempt())]}));
    expect(stage(drafted, 'action').state).toBe('done');
    expect(drafted.next?.action).toBeUndefined();
    expect(drafted.next?.text).toMatch(/approves/);
  });

  it('recommends verification only with follow-up evidence, and closure only after assessments are reviewed', () => {
    const action = (over = {}) => ({status: 'in_progress', deadline: '2099-01-01', decisions: [], updates: [], follow_ups: [], assessments: [], ...over}) as never;
    const at = (status: 'action_in_progress' | 'closure_review', actions: never[]) => buildPlan(base({inv: inv({status}), actions})).next!;
    expect(at('action_in_progress', [action()]).action).toBeUndefined();
    expect(at('action_in_progress', [action()]).blockers).toEqual(['1 approved action without new follow-up evidence']);
    expect(at('action_in_progress', [action({status: 'awaiting_verification'})]).action).toBe('run_verification');
    const assessed = (review: string) => action({assessments: [{outcome: 'partially_resolved', human_review_status: review}]});
    expect(at('closure_review', [assessed('pending')]).action).toBeUndefined();
    expect(at('closure_review', [assessed('accepted')]).action).toBe('decide_closure');
    expect(at('closure_review', [assessed('accepted')]).blockers?.[0]).toMatch(/cannot be closed as resolved/);
  });

  it('gives a reviewer no run action', () => {
    expect(buildPlan(base({canRun: false})).next?.action).toBeUndefined();
  });
});

describe('finding classification', () => {
  it('keeps the AI classification when a person confirms a finding', () => {
    expect(kindOf(finding({classification: 'ai_hypothesis', human_review_status: 'confirmed'}))).toBe('ai_hypothesis');
  });
});
