import {describe, expect, it} from 'vitest';
import {figures, leadCase} from '../src/features/dashboard/figures';
import type {Finding, Investigation} from '../src/services/api/types';

const NOW = Date.parse('2026-12-18T12:00:00Z');
const inv = (id: string, status: Investigation['status'], opened = '2026-12-01T00:00:00Z') =>
  ({id, status, opened_at: opened, reference: id, facility_id: 'f', lga_id: 'l', objective: 'o', supervision_period: '2026-R3',
    paused_from_status: null, status_reason: null, created_by: null, closed_at: null, source_document_ids: [], sources: []}) as Investigation;
const finding = (investigation_id: string, human_review_status = 'pending') => ({investigation_id, human_review_status}) as Finding;

describe('overview figures', () => {
  it('counts open cases, including paused, and excludes closed and cancelled', () => {
    const f = figures({investigations: [inv('a', 'analysis'), inv('b', 'paused'), inv('c', 'closed'), inv('d', 'cancelled')], documents: [], findings: {}}, NOW);
    expect(f.active).toMatchObject({state: 'value', value: 2, foot: '0 opened in the last 7 days · 1 paused'});
    expect(f.active).not.toHaveProperty('tone', 'up'); // no "+0" success styling
  });

  it('counts current findings awaiting a decision, and says when some could not be retrieved', () => {
    const f = figures({investigations: [inv('a', 'finding_review'), inv('b', 'finding_review')], documents: [],
      findings: {a: [finding('a'), finding('a', 'confirmed')], b: undefined}}, NOW);
    expect(f.awaiting).toMatchObject({state: 'value', value: 1, foot: 'Findings needing a decision, in 1 case (1 not retrieved)'});
  });

  it('reports failed retrieval and unbuilt figures instead of numbers', () => {
    const f = figures({investigations: undefined, documents: undefined}, NOW);
    expect(f.active.state).toBe('failed');
    expect(f.records.state).toBe('failed');
    expect(f.verified.state).toBe('not_built');
  });

  it('distinguishes zero from unavailable', () => {
    expect(figures({investigations: [], documents: [], findings: {}}, NOW).awaiting).toMatchObject({state: 'value', value: 0});
  });

  it('opens the case with most findings awaiting review, never a paused one', () => {
    const cases = [inv('a', 'finding_review', '2026-12-10T00:00:00Z'), inv('b', 'finding_review', '2026-12-01T00:00:00Z'), inv('c', 'paused')];
    expect(leadCase(cases, {a: [finding('a')], b: [finding('b'), finding('b')], c: [finding('c'), finding('c'), finding('c')]})?.id).toBe('b');
    expect(leadCase(cases, {})?.id).toBe('a'); // tie: most recent
  });
});
