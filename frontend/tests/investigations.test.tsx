import {screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {describe, expect, it} from 'vitest';
import {InvestigationList} from '../src/features/investigations/InvestigationList';
import {NewInvestigation, validate} from '../src/features/investigations/NewInvestigation';
import {Workbench} from '../src/features/investigations/Workbench';
import {ME, renderAt, signedIn, stubApi} from './helpers';

const INV = {
  id: 'inv-1', reference: 'INV-2026-S007', facility_id: 'fac-2', lga_id: 'lga-n', objective: 'Establish whether water supply was restored',
  supervision_period: '2026-R3', status: 'finding_review', paused_from_status: null as string | null, status_reason: null as string | null, created_by: 'user-a',
  opened_at: '2026-12-18T10:00:00Z', closed_at: null, source_document_ids: ['doc-1'],
  sources: [{source_document_id: 'doc-1', link_reason: 'R3 report for the water question', linked_at: '2026-12-18T10:00:00Z'}],
};
const E1 = {id: 'e1', source_document_id: 'doc-1', supersedes_id: null, observation_type: 'narrative_observation',
  extracted_text: 'Staff report that the water supply remains unreliable.', location_reference: 'page 1, paragraph 3', extraction_status: 'extracted',
  extraction_confidence: 0.8, extraction_method: 'pdf-reader+rules-v1', structured: {}, human_review_status: 'unverified', embedding_provider: 'mock', embedding_model: 'mock-hashing-768'};
const E2 = {...E1, id: 'e2', extracted_text: 'A flagged passage the analysis did not read.', location_reference: 'page 1, paragraph 9', human_review_status: 'flagged'};
const ANALYSIS = {id: 'x1', investigation_id: 'inv-1', workflow_name: 'evidence_analysis', status: 'completed', requested_by: 'user-a', created_at: '2026-12-18T10:05:00Z',
  attempts: [{id: 'a1', execution_id: 'x1', attempt_number: 1, status: 'completed', is_complete: true, input: {evidence_item_ids: ['e1'], source_document_ids: ['doc-1']},
    output: {findings: []}, error_code: null, error_message: null, retryable: null, provider: 'mock', model: 'rules-v1', prompt_version: 'rules-v1',
    queued_at: '2026-12-18T10:05:00Z', started_at: '2026-12-18T10:05:00Z', finished_at: '2026-12-18T10:05:01Z',
    tool_executions: [{id: 't1', sequence: 1, tool_name: 'evidence.retrieve', status: 'succeeded', input_refs: {source_document_ids: ['doc-1']},
      output_refs: {evidence_item_ids: ['e1']}, error_message: null, started_at: '2026-12-18T10:05:00Z', finished_at: '2026-12-18T10:05:00Z'}]}]};
const FINDINGS = [
  {id: 'f1', investigation_id: 'inv-1', attempt_id: 'a1', classification: 'contradictory_evidence', statement: 'For 2026-R3, the checklist records water supply as available, but the report records it as unreliable.',
    why_it_matters: 'Records disagree.', next_step: 'Verify directly.', is_ai_generated: true, human_review_status: 'pending', provider: 'mock', model: 'rules-v1',
    evidence_links: [{id: 'l1', finding_id: 'f1', role: 'supports', rationale: 'States water supply is unreliable (page 1, paragraph 3).', evidence_item_id: 'e1', expected_evidence: null}], decisions: []},
  {id: 'f2', investigation_id: 'inv-1', attempt_id: 'a1', classification: 'unverified_claim', statement: 'The 2026-R2 report records a corrective action as completed, without supporting evidence.',
    why_it_matters: 'Reported completion is not verification.', next_step: 'Obtain evidence.', is_ai_generated: true, human_review_status: 'pending', provider: 'mock', model: 'rules-v1',
    evidence_links: [{id: 'l2', finding_id: 'f2', role: 'missing', rationale: 'No supporting record.', evidence_item_id: null, expected_evidence: 'repair invoice, maintenance log or photograph'}], decisions: []},
];
const workbenchRoutes = (inv = INV) => ({
  'GET /investigations/inv-1': inv,
  'GET /investigations/inv-1/findings': {items: FINDINGS, next_cursor: null},
  'GET /investigations/inv-1/comparisons': {items: [], next_cursor: null},
  'GET /investigations/inv-1/actions': {items: [], next_cursor: null},
  'GET /investigations/inv-1/executions': {items: [ANALYSIS], next_cursor: null},
  'GET /investigations/inv-1/timeline': {items: [], next_cursor: null},
  'GET /evidence': {items: [E1, E2], next_cursor: null},
  'GET /investigations': {items: [inv], next_cursor: null},
  'GET /documents/doc-1': {id: 'doc-1', facility_id: 'fac-2', document_type: 'supervision_report', supervision_period: '2026-R3', file_name: 'phc02_2026-R3_report.pdf',
    processing_status: 'indexed', review_status: 'unreviewed', content_hash: null, uploaded_by: null, is_synthetic: true},
});

describe('New investigation', () => {
  it('validates the backend-required fields', () => {
    expect(validate({facilityId: null, period: 'R3', objective: ' ', documentIds: ['d'], linkReason: ''}))
      .toEqual({facility: expect.any(String), period: expect.any(String), objective: expect.any(String), linkReason: expect.any(String)});
    expect(validate({facilityId: 'f', period: '2026-R3', objective: 'x', documentIds: [], linkReason: ''})).toEqual({});
  });

  it('shows field errors and sends nothing when invalid', async () => {
    signedIn();
    const calls = stubApi({'GET /documents': {items: [], next_cursor: null}});
    renderAt('/investigations/new', {'/investigations/new': <NewInvestigation />});
    await userEvent.click(screen.getByRole('button', {name: 'Create investigation'}));
    expect((await screen.findAllByText('Choose a facility.')).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Use the form YYYY-Rn/).length).toBeGreaterThan(0);
    expect(calls.some(c => c.method === 'POST')).toBe(false);
  });

  it('creates the investigation and opens its workbench', async () => {
    signedIn();
    const calls = stubApi({'POST /investigations': [201, INV], ...workbenchRoutes({...INV, status: 'initiated', source_document_ids: []})});
    renderAt('/investigations/new', {'/investigations/new': <NewInvestigation />, '/investigations/:id': <Workbench />});
    await userEvent.click(screen.getByRole('combobox', {name: /Facility/}));
    await userEvent.click(await screen.findByRole('option', {name: /Demo PHC 02/}));
    await userEvent.type(screen.getByRole('textbox', {name: /Supervision period/}), '2026-R3');
    await userEvent.type(screen.getByRole('textbox', {name: /objective/i}), 'Establish whether water supply was restored');
    await userEvent.click(screen.getByRole('button', {name: 'Create investigation'}));
    expect(await screen.findByText(/^Investigation INV-2026-S007/)).toBeTruthy();
    expect(calls.find(c => c.method === 'POST')!.body).toEqual({facility_id: 'fac-2', objective: 'Establish whether water supply was restored', supervision_period: '2026-R3'});
  });

  it('shows the backend error when creation fails', async () => {
    signedIn();
    stubApi({'POST /investigations': [404, {error: {code: 'not_found', message: 'Facility not found'}}], 'GET /documents': {items: [], next_cursor: null}});
    renderAt('/investigations/new', {'/investigations/new': <NewInvestigation />});
    await userEvent.click(screen.getByRole('combobox', {name: /Facility/}));
    await userEvent.click(await screen.findByRole('option', {name: /Demo PHC 01/}));
    await userEvent.type(screen.getByRole('textbox', {name: /Supervision period/}), '2026-R3');
    await userEvent.type(screen.getByRole('textbox', {name: /objective/i}), 'x');
    await userEvent.click(screen.getByRole('button', {name: 'Create investigation'}));
    expect(await screen.findByText('Facility not found')).toBeTruthy();
  });

  it('tells reviewers they cannot open investigations', () => {
    renderAt('/investigations/new', {'/investigations/new': <NewInvestigation />}, {...ME, role: 'reviewer'});
    expect(screen.getByText('Only supervisors open investigations')).toBeTruthy();
  });
});

describe('Workbench', () => {
  it('shows the case, why its records are in scope, its classified findings and their evidence graph', async () => {
    signedIn();
    stubApi(workbenchRoutes());
    renderAt('/investigations/inv-1', {'/investigations/:id': <Workbench />});
    expect(await screen.findByRole('heading', {name: INV.objective})).toBeTruthy();
    expect(screen.getAllByText(/Demo PHC 02/).length).toBeGreaterThan(0);
    expect(screen.getByText('R3 report for the water question')).toBeTruthy();
    expect((await screen.findAllByText(FINDINGS[0].statement)).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Contradiction').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Unverified claim').length).toBeGreaterThan(0);
    expect(await screen.findByText('2 of 2 findings await a decision')).toBeTruthy();
    expect(screen.getAllByText(/2 findings await a decision/).length).toBeGreaterThan(0);
    expect(screen.getByText('2 pending · 0 confirmed · 0 rejected')).toBeTruthy();
    // The graph draws persisted links only: the cited passage and the record the analysis expected but did not find.
    expect(screen.getByRole('button', {name: /^Staff report that the water supply remains unreliable/})).toBeTruthy();
    expect(screen.getByRole('button', {name: /^Missing: repair invoice, maintenance log or photograph/})).toBeTruthy();
    // The recorded tool call is shown; mock output is never labelled as model output.
    expect(screen.getByText('Tool calls · 1 recorded')).toBeTruthy();
    expect(screen.getByText('Deterministic rules (rules-v1), not an AI model')).toBeTruthy();
    expect(screen.queryByText(/Model output/)).toBeNull();
  });

  it('offers no run while findings await review', async () => {
    signedIn();
    stubApi(workbenchRoutes());
    renderAt('/investigations/inv-1', {'/investigations/:id': <Workbench />});
    await screen.findAllByText(/2 findings await a decision/);
    expect(screen.queryByRole('button', {name: 'Run evidence analysis'})).toBeNull();
    expect(screen.queryByRole('button', {name: 'Run historical comparison'})).toBeNull();
  });

  it('reports the server gate when it refuses a workflow', async () => {
    signedIn();
    const decided = FINDINGS.map(f => ({...f, human_review_status: 'confirmed'}));
    stubApi({...workbenchRoutes(), 'GET /investigations/inv-1/findings': {items: decided, next_cursor: null},
      'POST /investigations/inv-1/executions': [409, {error: {code: 'gate_not_satisfied', message: 'Historical comparison needs at least one confirmed finding'}}]});
    renderAt('/investigations/inv-1', {'/investigations/:id': <Workbench />});
    const [button] = await screen.findAllByRole('button', {name: 'Run historical comparison'});
    await userEvent.click(button);
    expect(await screen.findByText('Historical comparison needs at least one confirmed finding')).toBeTruthy();
  });

  it('warns, and does not mark analysis complete, when findings have no recorded run', async () => {
    signedIn();
    stubApi({...workbenchRoutes(), 'GET /investigations/inv-1/executions': {items: [], next_cursor: null}});
    renderAt('/investigations/inv-1', {'/investigations/:id': <Workbench />});
    expect(await screen.findByText(/no recorded analysis run that completed/)).toBeTruthy();
    expect(screen.getByText('Waits for a completed analysis')).toBeTruthy();
  });

  it('shows the evidence the analysis attempt was given, not every passage of the linked documents', async () => {
    signedIn();
    stubApi(workbenchRoutes());
    renderAt('/investigations/inv-1', {'/investigations/:id': <Workbench />});
    await userEvent.click(await screen.findByRole('tab', {name: /Evidence explorer/}));
    expect(await screen.findByText(/The 1 passage analysis attempt 1 was given/)).toBeTruthy();
    const table = screen.getByRole('table');
    expect(within(table).getByText(E1.extracted_text)).toBeTruthy();
    expect(within(table).queryByText(E2.extracted_text)).toBeNull();
  });

  it('opens the cited passage highlighted in its source document', async () => {
    signedIn();
    stubApi(workbenchRoutes());
    renderAt('/investigations/inv-1', {'/investigations/:id': <Workbench />});
    await userEvent.click(await screen.findByRole('tab', {name: /Source document/}));
    const passage = await screen.findByText(E1.extracted_text, {selector: 'mark'});
    expect(passage).toBeTruthy();
    expect(screen.getAllByText(/phc02_2026-R3_report.pdf/).length).toBeGreaterThan(0);
    expect(screen.getByText(/In scope because: .R3 report for the water question./)).toBeTruthy();
    expect(screen.getByText(/F1 · For 2026-R3/)).toBeTruthy();
  });

  it('offers resume, and no workflow, while paused', async () => {
    signedIn();
    stubApi(workbenchRoutes({...INV, status: 'paused', paused_from_status: 'finding_review', status_reason: 'Waiting for the R4 visit'}));
    renderAt('/investigations/inv-1', {'/investigations/:id': <Workbench />});
    expect((await screen.findAllByText(/Paused: Waiting for the R4 visit/)).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', {name: /Resume/}).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', {name: /^Run /})).toBeNull();
  });

  it('shows an error state with retry when the investigation cannot load', async () => {
    signedIn();
    stubApi({'GET /investigations/inv-1': [404, {error: {code: 'not_found', message: 'Investigation not found'}}]});
    renderAt('/investigations/inv-1', {'/investigations/:id': <Workbench />});
    expect(await screen.findByText('Investigation not found')).toBeTruthy();
    expect(screen.getByRole('button', {name: 'Try again'})).toBeTruthy();
  });
});

describe('Investigation list', () => {
  it('filters on the server by status and narrows by search text', async () => {
    signedIn();
    const other = {...INV, id: 'inv-2', reference: 'INV-2026-0002', objective: 'Registers incomplete'};
    const calls = stubApi({'GET /investigations': {items: [INV, other], next_cursor: null}});
    renderAt('/investigations', {'/investigations': <InvestigationList />});
    expect(await screen.findByText(/INV-2026-S007/)).toBeTruthy();
    await userEvent.type(screen.getByRole('textbox', {name: 'Search'}), 'registers');
    await waitFor(() => expect(screen.queryByText(/INV-2026-S007/)).toBeNull());
    expect(screen.getByText('1 of 2 shown')).toBeTruthy();
    await userEvent.click(screen.getByRole('combobox', {name: /Status/}));
    await userEvent.click(await screen.findByRole('option', {name: 'Finding review'}));
    await waitFor(() => expect(calls.some(c => c.url.includes('status=finding_review'))).toBe(true));
    expect(within(document.body).getByRole('link', {name: 'Start investigation'})).toBeTruthy();
  });

  it('filters by the search in the URL, which is where the sidebar search puts it', async () => {
    signedIn();
    const other = {...INV, id: 'inv-2', reference: 'INV-2026-0002', objective: 'Registers incomplete'};
    stubApi({'GET /investigations': {items: [INV, other], next_cursor: null}});
    renderAt('/investigations?q=registers', {'/investigations': <InvestigationList />});
    expect(await screen.findByText('1 of 2 shown')).toBeTruthy();
    expect(screen.queryByText(/INV-2026-S007/)).toBeNull();
    expect((screen.getByRole('textbox', {name: 'Search'}) as HTMLInputElement).value).toBe('registers');
  });
});

describe('Finding review', () => {
  const decision = (over: Record<string, unknown> = {}) => ({id: 'd1', investigation_id: 'inv-1', entity_type: 'finding', entity_id: 'f1',
    decision: 'confirm', rationale: 'Checked against the report and checklist.', made_by: 'user-a', made_by_name: 'Demo Supervisor A',
    decided_at: '2026-12-19T09:30:00Z', ...over});
  const withStatus = (statuses: string[], decisions: unknown[][] = []) =>
    ({items: FINDINGS.map((f, i) => ({...f, human_review_status: statuses[i], decisions: decisions[i] ?? []})), next_cursor: null});
  const card = (text: RegExp) => waitFor(() => {
    const found = [...document.querySelectorAll<HTMLElement>('article.finding')].find(a => text.test(a.textContent ?? ''));
    if (!found) throw new Error(`No finding card matches ${text}`);
    return found;
  });

  it('confirms a finding only with a reason, then shows the persisted decision', async () => {
    signedIn();
    const routes: Record<string, unknown> = {...workbenchRoutes(), 'POST /findings/f1/decisions': [201, decision()]};
    const calls = stubApi(routes);
    renderAt('/investigations/inv-1', {'/investigations/:id': <Workbench />});
    await userEvent.click(within(await card(/checklist records water supply as available/)).getByRole('button', {name: /^Confirm/}));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/does not approve any corrective action/)).toBeTruthy();
    await userEvent.type(within(dialog).getByRole('textbox'), 'too short');
    await userEvent.click(within(dialog).getByRole('button', {name: 'Confirm finding'}));
    expect(within(dialog).getByRole('alert').textContent).toMatch(/at least 10 characters/);
    expect(calls.some(c => c.method === 'POST')).toBe(false);

    routes['GET /investigations/inv-1/findings'] = withStatus(['confirmed', 'pending'], [[decision()]]); // what the server now holds
    await userEvent.clear(within(dialog).getByRole('textbox'));
    await userEvent.type(within(dialog).getByRole('textbox'), 'Checked against the report and checklist.');
    await userEvent.click(within(dialog).getByRole('button', {name: 'Confirm finding'}));
    expect(calls.find(c => c.method === 'POST')!.body).toEqual({decision: 'confirm', rationale: 'Checked against the report and checklist.'});
    expect(await screen.findByText(/Confirmed by Demo Supervisor A/)).toBeTruthy();
    const confirmed = await card(/checklist records water supply as available/);
    expect(within(confirmed).queryByRole('button', {name: /^Confirm/})).toBeNull();
    expect(screen.getByText(/1 finding not yet decided/)).toBeTruthy();
  });

  it('shows the backend refusal and keeps the dialog open', async () => {
    signedIn();
    stubApi({...workbenchRoutes(), 'POST /findings/f2/decisions': [409, {error: {code: 'invalid_transition', message: 'This finding is already rejected'}}]});
    renderAt('/investigations/inv-1', {'/investigations/:id': <Workbench />});
    await userEvent.click(within(await card(/corrective action as completed/)).getByRole('button', {name: /^Reject/}));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByRole('textbox'), 'The newer round supersedes this record.');
    await userEvent.click(within(dialog).getByRole('button', {name: 'Reject finding'}));
    expect((await within(dialog).findByRole('alert')).textContent).toMatch('This finding is already rejected');
  });

  it('keeps an evidence request unresolved, shows its history and lets a supervisor decide it later', async () => {
    signedIn();
    const asked = decision({id: 'd2', entity_id: 'f2', decision: 'request_more_evidence', rationale: 'No dated repair record was linked.'});
    stubApi({...workbenchRoutes(), 'GET /investigations/inv-1/findings': withStatus(['confirmed', 'more_evidence_requested'], [[decision()], [asked]])});
    renderAt('/investigations/inv-1', {'/investigations/:id': <Workbench />});
    const requested = await card(/corrective action as completed/);
    expect(within(requested).getByText('More evidence requested')).toBeTruthy();
    expect(within(requested).getByRole('button', {name: /^Confirm/})).toBeTruthy();
    expect(within(requested).queryByRole('button', {name: /^Request evidence/})).toBeNull();
    expect(screen.getByText(/1 finding waiting for more evidence/)).toBeTruthy();
    expect(screen.queryByRole('button', {name: 'Run historical comparison'})).toBeNull();
    await userEvent.click(within(requested).getByRole('button', {name: 'Inspect'}));
    const history = await screen.findByRole('list', {name: 'Decision history'});
    expect(within(history).getByText('Requested more evidence')).toBeTruthy();
    expect(within(history).getByText('No dated repair record was linked.')).toBeTruthy();
  });

  it('lets a reviewer request evidence but not confirm or reject', async () => {
    signedIn();
    stubApi(workbenchRoutes());
    renderAt('/investigations/inv-1', {'/investigations/:id': <Workbench />}, {...ME, role: 'reviewer'});
    const first = await card(/checklist records water supply as available/);
    expect(within(first).getByRole('button', {name: /^Request evidence/})).toBeTruthy();
    expect(within(first).queryByRole('button', {name: /^Confirm/})).toBeNull();
    expect(within(first).queryByRole('button', {name: /^Reject/})).toBeNull();
  });

  it('explains that historical comparison is available once review is complete', async () => {
    signedIn();
    stubApi({...workbenchRoutes(), 'GET /investigations/inv-1/findings': withStatus(['confirmed', 'rejected'],
      [[decision()], [decision({id: 'd3', entity_id: 'f2', decision: 'reject'})]])});
    renderAt('/investigations/inv-1', {'/investigations/:id': <Workbench />});
    expect(await screen.findByText('Review complete — historical comparison is available')).toBeTruthy();
    expect((await screen.findAllByRole('button', {name: 'Run historical comparison'})).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/1 confirmed, 1 rejected/).length).toBeGreaterThan(0);
  });

  it('offers no decisions once the case has left finding review', async () => {
    signedIn();
    stubApi({...workbenchRoutes({...INV, status: 'evidence_collection', status_reason: 'More evidence was requested for 1 finding'}),
      'GET /investigations/inv-1/findings': withStatus(['confirmed', 'more_evidence_requested'])});
    renderAt('/investigations/inv-1', {'/investigations/:id': <Workbench />});
    expect(within(await card(/corrective action as completed/)).getByText('More evidence requested')).toBeTruthy();
    expect(screen.queryByRole('button', {name: /^Confirm/})).toBeNull();
    expect((await screen.findAllByText(/run evidence analysis again/i)).length).toBeGreaterThan(0);
  });
});
