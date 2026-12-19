import {screen, within} from '@testing-library/react';
import {describe, expect, it} from 'vitest';
import {InvestigationReport} from '../src/features/report/InvestigationReport';
import {renderAt, signedIn, stubApi} from './helpers';

const empty = {items: [], next_cursor: null};

describe('Investigation report', () => {
  it('separates the human closure from what is still open', async () => {
    signedIn();
    stubApi({'GET /investigations/i1': {id: 'i1', reference: 'INV-1', facility_id: 'fac-2', objective: 'Water supply', supervision_period: '2026-R3',
      status: 'closed', source_document_ids: []},
      'GET /investigations/i1/findings': empty, 'GET /investigations/i1/comparisons': empty, 'GET /investigations/i1/actions': empty,
      'GET /investigations/i1/closure': {items: [{id: 'c1', outcome: 'no_action_required', rationale: 'Every finding was rejected.',
        made_by_name: 'Demo Supervisor A', decided_at: '2026-12-19T08:00:00Z'}], next_cursor: null}});
    renderAt('/investigations/i1/report', {'/investigations/:id/report': <InvestigationReport />});
    const outcome = await screen.findByRole('region', {name: 'Outcome'});
    expect(within(outcome).getByText('No action required.')).toBeTruthy();
    expect(within(outcome).getByText(/Closed by Demo Supervisor A/)).toBeTruthy();
    expect(screen.getByRole('button', {name: 'Print or save as PDF'})).toBeTruthy();
    expect(screen.getByText('Nothing has been verified.')).toBeTruthy();
    expect(within(screen.getByRole('region', {name: 'Executive summary'})).getByText(/Outcome: No action required/)).toBeTruthy();
  });
});
