import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {useState} from 'react';
import {humanize} from '../../components/ui/labels';
import {api} from '../../services/api/client';
import type {CaseExtraction} from '../../services/api/types';

const STATE = {ready: ['Ready', 'success'], needs_review: ['Needs review', 'warning'], failed: ['Failed', 'error'], pending: ['Processing', 'neutral']} as const;
const OVERALL: Record<CaseExtraction['status'], string> = {complete: 'complete', needs_review: 'needs review', failed: 'failed', pending: 'processing', none: 'no records linked'};

/** Per-document extraction status, why a document blocks analysis, and the supervisor's ways to resolve it. */
export function ExtractionPanel({inv, data, canRun, onInspect, onChanged}: {
  inv: {id: string}; data: CaseExtraction; canRun: boolean; onInspect: (documentId: string) => void; onChanged: (message: string) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string>();

  async function act(key: string, action: () => Promise<unknown>, message: string) {
    setBusy(key);
    setError(undefined);
    try {
      await action();
      onChanged(message);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <details className="wb-runs" id="extraction" open={data.status !== 'complete' || data.analysis_is_stale}>
      <summary>Evidence extraction · {OVERALL[data.status]} · {data.documents.length} document{data.documents.length === 1 ? '' : 's'}</summary>
      {data.analysis_is_stale && <Banner status="warning" title="The analysis is out of date"
        description="An extraction rerun replaced passages the last analysis cited. Run evidence analysis again before anything after it can continue." />}
      <ul className="extract-list">
        {data.documents.map(d => (
          <li key={d.document_id}>
            <div>
              <b>{d.file_name}</b> <Badge label={STATE[d.state][0]} variant={STATE[d.state][1]} />
              <p className="muted">{d.supervision_period} · {humanize(d.document_type)}
                {d.previous_versions ? ` · ${d.previous_versions} earlier passage version${d.previous_versions === 1 ? '' : 's'} kept` : ''}</p>
              {d.reason && <p>{d.reason}</p>}
            </div>
            <div className="wb-badges">
              <Button label="Inspect" size="sm" variant="ghost" onClick={() => onInspect(d.document_id)} />
              {canRun && <Button label="Rerun extraction" size="sm" variant="secondary" isLoading={busy === d.document_id} isDisabled={!!busy}
                onClick={() => act(d.document_id, () => api.rerunExtraction(d.document_id, 'Rerun from the investigation workbench'),
                  `Extraction rerun for ${d.file_name}`)} />}
              {canRun && d.state === 'needs_review' && <Button label="Accept extraction" size="sm" variant="primary" isDisabled={!!busy}
                onClick={() => act(`accept-${d.document_id}`, () => api.acceptExtraction(d.document_id, 'Low-confidence passages inspected and accepted in the workbench'),
                  `Extraction accepted for ${d.file_name}. No finding was confirmed.`)} />}
            </div>
          </li>
        ))}
      </ul>
      {error && <p className="field-error" role="alert">{error}</p>}
      {canRun && data.documents.length > 1 && (
        <Button label="Rerun extraction for all documents" size="sm" variant="secondary" isLoading={busy === 'all'} isDisabled={!!busy}
          onClick={() => act('all', () => api.rerunCaseExtraction(inv.id, 'Rerun of all linked documents from the workbench'), 'Extraction rerun for every linked document')} />
      )}
      <p className="muted">Accepting an extraction confirms only that the file was read correctly. It never confirms a finding; findings are reviewed separately.</p>
    </details>
  );
}
