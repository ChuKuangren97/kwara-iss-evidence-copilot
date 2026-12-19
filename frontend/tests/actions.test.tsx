import {screen, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {describe, expect, it} from 'vitest';
import {CorrectiveActions} from '../src/features/actions/CorrectiveActions';
import {renderAt, signedIn, stubApi} from './helpers';

const INV = {id: 'inv-1', reference: 'INV-2026-0001', facility_id: 'fac-2', lga_id: 'lga-n', objective: 'Water supply', supervision_period: '2026-R3',
  status: 'action_approval', source_document_ids: [], sources: []};
const ACTION = {id: 'abcdef01-0000', investigation_id: 'inv-1', finding_id: 'f1', attempt_id: 'a1', supersedes_id: null,
  proposed_action: 'Check the site and correct the records that disagree', responsible_role: 'LGA M&E officer', deadline: '2027-01-05',
  success_criteria: [{id: 'c1', text: 'One dated record states the current condition'}], required_verification_evidence: 'A dated photograph',
  status: 'proposed', is_ai_generated: true, rationale: 'A person confirmed this finding.', evidence_link_ids: ['l1'], comparison_ids: ['c1'],
  provider: 'mock', model: 'drafts-v1', created_at: '2026-12-19T06:00:00Z', decisions: [], updates: [], follow_ups: [], assessments: []};
const ROUTES = {
  'GET /investigations': {items: [INV], next_cursor: null},
  'GET /investigations/inv-1/actions': {items: [ACTION], next_cursor: null},
  'GET /investigations/inv-1/findings': {items: [{id: 'f1', classification: 'contradictory_evidence', statement: 'Records disagree on water.',
    human_review_status: 'confirmed', decisions: [], evidence_links: [{id: 'l1', role: 'supports', rationale: 'Says unreliable.', evidence_item_id: 'e1abc0', expected_evidence: null}]}], next_cursor: null},
  'GET /investigations/inv-1/comparisons': {items: [{id: 'c1', finding_id: 'f1', historical_case_id: 'h1', differences: 'Different pump.',
    causation_caveat: 'Similarity does not establish a shared cause or predict that an intervention will succeed.'}], next_cursor: null},
  'GET /investigations/inv-1/closure': {items: [], next_cursor: null},
  'GET /historical-cases/h1': {id: 'h1', reference: 'CASE-H-01', issue_category: 'water_supply', intervention: 'Daily reserve log', documented_outcome: 'Fewer gaps'},
};
const open = (route = '/actions') => renderAt(route, {'/actions': <CorrectiveActions />});

describe('Corrective actions', () => {
  it('shows a proposal as unapproved, with its evidence and historical context', async () => {
    signedIn();
    const calls = stubApi(ROUTES);
    open();
    const proposal = await screen.findByRole('region', {name: 'Proposal CA-ABCDEF'});
    expect(within(proposal).getByText('LGA M&E officer')).toBeTruthy();
    expect(within(proposal).getByText(/Deterministic analysis, not an AI model/)).toBeTruthy();
    expect(within(proposal).getByText('Draft proposal: not approved')).toBeTruthy();
    expect(await within(proposal).findByRole('button', {name: 'EV-E1ABC0'})).toBeTruthy();
    expect(within(proposal).getByText(/Daily reserve log/)).toBeTruthy();
    expect(within(proposal).getByText(/does not establish a shared cause/)).toBeTruthy();
    expect(within(proposal).getByRole('button', {name: 'Approve'})).toBeTruthy();
    expect(calls.every(c => c.method === 'GET')).toBe(true);
  });

  it('needs a reason before a proposal is approved, then records it', async () => {
    signedIn();
    const calls = stubApi({...ROUTES, 'POST /actions/abcdef01-0000/decisions': [201, {id: 'd1'}]});
    open();
    await userEvent.click(await screen.findByRole('button', {name: 'Approve'}));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', {name: 'Approve'}));
    expect(within(dialog).getByRole('alert').textContent).toMatch(/at least 10/);
    expect(calls.some(c => c.method === 'POST')).toBe(false);
    await userEvent.type(within(dialog).getByRole('textbox'), 'Capacity and owner confirmed.');
    await userEvent.click(within(dialog).getByRole('button', {name: 'Approve'}));
    expect(calls.find(c => c.method === 'POST')!.body).toEqual({decision: 'approve', rationale: 'Capacity and owner confirmed.', modification: null});
  });

  it('tracks an approved action and marks follow-up evidence as unreviewed', async () => {
    signedIn();
    const active = {...ACTION, status: 'awaiting_verification', deadline: '2020-01-01',
      follow_ups: [{id: 'u1', file_name: 'later.docx', document_type: 'supervision_report', observed_on: '2026-12-19', summary: 'Water available',
        recorded_by_name: 'Demo Supervisor A', recorded_at: '2026-12-19T07:00:00Z', evidence_item_ids: ['e9']}]};
    stubApi({...ROUTES, 'GET /investigations': {items: [{...INV, status: 'action_in_progress'}], next_cursor: null},
      'GET /investigations/inv-1/actions': {items: [active], next_cursor: null}, 'GET /documents': {items: [], next_cursor: null}});
    open();
    expect((await screen.findAllByText('Overdue')).length).toBeGreaterThan(0);
    expect(screen.getByText('Submitted, not yet reviewed')).toBeTruthy();
    expect(screen.getByRole('button', {name: 'Record update'})).toBeTruthy();
    expect(screen.queryByRole('button', {name: 'Approve'})).toBeNull();
  });

  it('traces a modified action back to its original draft and the human decision', async () => {
    signedIn();
    const original = {...ACTION, status: 'returned', decisions: []};
    const modify = {id: 'd1', investigation_id: 'inv-1', entity_type: 'corrective_action', entity_id: ACTION.id, decision: 'modify_and_approve',
      rationale: 'Shorter deadline agreed with the LGA.', made_by_name: 'Demo Supervisor A', decided_at: '2026-12-19T08:00:00Z'};
    const approved = {...ACTION, id: 'fedcba02-0000', supersedes_id: ACTION.id, is_ai_generated: false, status: 'in_progress', deadline: '2026-12-30',
      decisions: [modify]};
    stubApi({...ROUTES, 'GET /investigations': {items: [{...INV, status: 'action_in_progress'}], next_cursor: null},
      'GET /investigations/inv-1/actions': {items: [original, approved], next_cursor: null}, 'GET /investigations/inv-1/closure': {items: [], next_cursor: null},
      'GET /documents': {items: [], next_cursor: null}});
    open('/actions?action=fedcba02-0000');
    const trace = await screen.findByLabelText('Action trace');
    expect(within(trace).getByText(/Drafted by the corrective action workflow \(Deterministic analysis/)).toBeTruthy();
    expect(within(trace).getByText(/Modified and approved by Demo Supervisor A/)).toBeTruthy();
    const row = within(trace).getByRole('row', {name: /Deadline/});
    expect(row.textContent).toMatch(/5 Jan 2027|2027/);
    expect(row.textContent).toMatch(/30 Dec 2026|2026-12-30|Dec/);
    expect(within(trace).getByText(/Only a supervisor’s closure decision closes the investigation/)).toBeTruthy();
  });

  it('says the original draft is unavailable instead of rebuilding it', async () => {
    signedIn();
    const orphan = {...ACTION, supersedes_id: 'missing-0000', status: 'in_progress', is_ai_generated: false};
    stubApi({...ROUTES, 'GET /investigations': {items: [{...INV, status: 'action_in_progress'}], next_cursor: null},
      'GET /investigations/inv-1/actions': {items: [orphan], next_cursor: null}, 'GET /investigations/inv-1/closure': {items: [], next_cursor: null},
      'GET /documents': {items: [], next_cursor: null}});
    open();
    const trace = await screen.findByLabelText('Action trace');
    expect(within(trace).getByText(/Original draft version unavailable/)).toBeTruthy();
  });

  it('filters the register by investigation, with awaiting counts, the URL and status filters', async () => {
    signedIn();
    const INV2 = {...INV, id: 'inv-2', reference: 'INV-2026-0002'};
    const other = {...ACTION, id: '99999999-0000', investigation_id: 'inv-2', proposed_action: 'Repair the storage tank', status: 'approved'};
    stubApi({...ROUTES, 'GET /investigations': {items: [INV, INV2], next_cursor: null},
      'GET /investigations/inv-2/actions': {items: [other], next_cursor: null}, 'GET /investigations/inv-2/findings': {items: [], next_cursor: null},
      'GET /investigations/inv-2/comparisons': {items: [], next_cursor: null}, 'GET /investigations/inv-2/closure': {items: [], next_cursor: null}});
    open('/actions?investigation=inv-2');
    const register = await screen.findByRole('complementary', {name: 'Corrective actions'});
    expect(within(register).getByText('Repair the storage tank')).toBeTruthy();
    expect(within(register).queryByText(ACTION.proposed_action)).toBeNull();
    expect(screen.getByText(/INV-2026-0001 · .* · 1 awaiting approval/, {selector: 'option, *'})).toBeTruthy();
    await userEvent.click(screen.getByRole('button', {name: /^Approved/}));
    expect(within(register).getByText('Repair the storage tank')).toBeTruthy();
  });

  it('shows all investigations with a warning for an unknown investigation ID', async () => {
    signedIn();
    stubApi(ROUTES);
    open('/actions?investigation=not-a-real-id');
    expect(await screen.findByText('Investigation not found')).toBeTruthy();
    expect(await screen.findByRole('region', {name: 'Proposal CA-ABCDEF'})).toBeTruthy();
  });

  it('says what is outstanding when a case has no proposals', async () => {
    signedIn();
    const calls = stubApi({'GET /investigations': {items: [{...INV, status: 'finding_review'}], next_cursor: null}});
    open('/actions?investigation=inv-1');
    expect(await screen.findByText('No corrective action proposals yet')).toBeTruthy();
    expect(screen.getByText(/Decide every finding, then run historical comparison/)).toBeTruthy();
    expect(calls.some(c => c.url.includes('/actions'))).toBe(false);
  });

  it('reports a load failure', async () => {
    signedIn();
    stubApi({'GET /investigations': [500, {error: {code: 'internal_error', message: 'Database unavailable'}}]});
    open();
    expect(await screen.findByText('Database unavailable')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', {name: /try again/i}));
  });
});
