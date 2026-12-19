import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {Badge} from '@astryxdesign/core/Badge';
import {Selector} from '@astryxdesign/core/Selector';
import {TextArea} from '@astryxdesign/core/TextArea';
import {TextInput} from '@astryxdesign/core/TextInput';
import {PageHead} from '../../components/ui/PageHead';
import {useState, type FormEvent} from 'react';
import {useNavigate} from 'react-router';
import {useSession} from '../../app/session';
import {humanize} from '../../components/ui/labels';
import {useApi} from '../../hooks/useApi';
import {api, ApiError} from '../../services/api/client';

const PERIOD = /^[0-9]{4}-R[1-9]$/;

export function validate(form: {facilityId: string | null; period: string; objective: string; documentIds: string[]; linkReason: string}) {
  const errors: Record<string, string> = {};
  if (!form.facilityId) errors.facility = 'Choose a facility.';
  if (!PERIOD.test(form.period.trim())) errors.period = 'Use the form YYYY-Rn, for example 2026-R3.';
  if (!form.objective.trim()) errors.objective = 'Describe what this investigation should establish.';
  if (form.documentIds.length && !form.linkReason.trim()) errors.linkReason = 'Say why these records are relevant.';
  return errors;
}

export function NewInvestigation() {
  const {me, facilities} = useSession();
  const navigate = useNavigate();
  const [facilityId, setFacilityId] = useState<string | null>(null);
  const [period, setPeriod] = useState('');
  const [objective, setObjective] = useState('');
  const [documentIds, setDocumentIds] = useState<string[]>([]);
  const [linkReason, setLinkReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<{message: string; createdId?: string}>();
  const [isBusy, setBusy] = useState(false);
  const documents = useApi(signal => (facilityId ? api.documents(facilityId, signal) : Promise.resolve([])), [facilityId]);

  if (me.role !== 'supervisor') {
    return (
      <Banner status="info" title="Only supervisors open investigations"
        description={`You are signed in as a ${humanize(me.role)}. You can still open and inspect investigations in your scope.`}
        endContent={<Button label="Back to investigations" size="sm" href="/investigations" />} />
    );
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const found = validate({facilityId, period, objective, documentIds, linkReason});
    setErrors(found);
    setFailure(undefined);
    if (Object.keys(found).length) return;
    setBusy(true);
    let createdId: string | undefined;
    try {
      const created = await api.createInvestigation({facility_id: facilityId!, objective: objective.trim(), supervision_period: period.trim()});
      createdId = created.id;
      if (documentIds.length) await api.linkSources(created.id, documentIds, linkReason.trim());
      navigate(`/investigations/${created.id}`);
    } catch (err) {
      const message = err instanceof ApiError && err.code === 'validation_error' ? `${err.message}. Check the fields and try again.` : (err as Error).message;
      setFailure({message: createdId ? `The investigation was created, but linking the source records failed: ${message}` : message, createdId});
    } finally {
      setBusy(false);
    }
  }

  const status = (key: string) => (errors[key] ? {type: 'error' as const, message: errors[key]} : undefined);
  const docs = documents.data ?? [];
  const toggle = (id: string) => setDocumentIds(ids => (ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id]));
  const periods = [...new Set(docs.filter(d => documentIds.includes(d.id)).map(d => d.supervision_period))].sort();
  const f = facilities.find(x => x.id === facilityId);
  const errorList = Object.values(errors);

  return (
    <>
      <PageHead eyebrow="Investigation setup" title="Start an investigation."
        lede="Define the question and choose the supervision records to examine. The workflow retrieves, compares and drafts — you decide what is approved and what is verified." />
      <div className="lc-setup-grid">
        <form className="lc-setup-form" onSubmit={submit} noValidate>
          {errorList.length > 0 && (
            <div className="lc-error-summary" role="alert">
              <b>Fix {errorList.length} item{errorList.length > 1 ? 's' : ''} before creating</b>
              <ul>{errorList.map(m => <li key={m}>{m}</li>)}</ul>
            </div>
          )}
          {failure && (
            <Banner status="error" title="The investigation could not be completed" description={failure.message}
              endContent={failure.createdId && <Button label="Open the investigation" size="sm" href={`/investigations/${failure.createdId}`} />} />
          )}
          <section className="card lc-setup-card">
            <div className="lc-card-head"><div><span className="eyebrow">01 · Question</span><h2>What should the investigation examine?</h2></div><span className="tag">Objective</span></div>
            <TextArea label="Investigation objective" isRequired value={objective} onChange={setObjective} rows={4} maxLength={1000}
              description="State the question, the period and what would count as an unresolved claim. Keep it specific enough to test against the records."
              placeholder="For example: Establish whether the water supply problem at this facility has been resolved." status={status('objective')} />
            <div className="lc-case-facts">
              <Selector label="Facility" isRequired value={facilityId ?? undefined} placeholder="Choose a facility in your scope" status={status('facility')}
                onChange={v => { setFacilityId(v); setDocumentIds([]); }}
                options={facilities.map(x => ({value: x.id, label: x.name, description: x.lga_name ?? undefined}))} />
              <TextInput label="Supervision period" isRequired value={period} onChange={setPeriod} placeholder="2026-R3"
                description="The supervision round this investigation concerns." status={status('period')} />
            </div>
          </section>
          <section className="card lc-setup-card">
            <div className="lc-card-head">
              <div><span className="eyebrow">02 · Evidence records</span><h2>Which records should the run examine?</h2>
                <p className="muted">Supervision documents already in the Evidence Library for {f?.name ?? 'the chosen facility'}. Missing records stay visible as gaps in the analysis, not as evidence of absence.</p></div>
              <span className="tag" aria-live="polite">{documentIds.length} of {docs.length} records selected</span>
            </div>
            {!facilityId ? <p className="empty">Choose a facility to see its records.</p> : documents.isLoading ? <p className="empty">Loading records…</p> : !docs.length
              ? <p className="empty">No documents for this facility yet. You can create the investigation and link records later.</p> : (
                <>
                  <div className="lc-rec-tools">
                    <div className="chips">
                      <button type="button" className="chip" onClick={() => setDocumentIds(docs.map(d => d.id))}>Select all records</button>
                      <button type="button" className="chip" onClick={() => setDocumentIds([])}>Clear selection</button>
                    </div>
                    <span className="mono muted">{periods.join(' – ')}</span>
                  </div>
                  <div className="lc-rec-list" role="group" aria-label="Available records">
                    {docs.map(d => (
                      <label key={d.id} className={`lc-rec${documentIds.includes(d.id) ? ' is-on' : ''}`}>
                        <input type="checkbox" checked={documentIds.includes(d.id)} onChange={() => toggle(d.id)} />
                        <span className="lc-rec-main"><span className="mono">{d.supervision_period} · {humanize(d.document_type)}</span><b>{d.file_name}</b></span>
                        <span className="lc-rec-side"><Badge label={humanize(d.processing_status)} variant={d.processing_status === 'indexed' ? 'neutral' : 'warning'} /></span>
                      </label>
                    ))}
                  </div>
                  {documentIds.length > 0 && (
                    <TextInput label="Why these records" isRequired value={linkReason} onChange={setLinkReason}
                      description="Recorded with each link and shown in the workbench." placeholder="Rounds covering the water supply problem" status={status('linkReason')} />
                  )}
                </>
              )}
          </section>
          <div className="lc-setup-actions">
            <Button label="Cancel" variant="secondary" href="/investigations" />
            <Button label="Create investigation" type="submit" variant="primary" isLoading={isBusy} />
          </div>
        </form>
        <aside className="lc-setup-side">
          <section className="card">
            <span className="eyebrow">What happens next</span>
            <h2>From question to review package</h2>
            <ol className="lc-setup-steps">
              <li><span>01</span><div><b>Frame &amp; link</b><p>The investigation is saved with its objective, and the selected records are linked with your reason.</p></div></li>
              <li><span>02</span><div><b>Extract &amp; detect</b><p>Evidence analysis compares the extracted observations for contradictions, missing documents and verification gaps.</p></div></li>
              <li><span>03</span><div><b>Review findings</b><p>Each finding links to its source passages; you confirm or reject it (decision recording arrives in Phase 5).</p></div></li>
              <li><span>04</span><div><b>Compare history</b><p>Once findings are decided, related PHC cases are retrieved for transferable lessons — not proof of cause.</p></div></li>
            </ol>
            <p className="lc-setup-disclosure"><b>Deterministic analysis in this build</b> Findings come from fixed rules over the extracted records, labelled as such. No AI model is called.</p>
          </section>
          <section className="card">
            <span className="ctx-label">At the end of the run</span>
            <ul className="lc-dot-list">
              <li>Every finding links to its source records.</li>
              <li>Missing evidence stays visible as a gap.</li>
              <li>Completion is never treated as verified resolution.</li>
              <li>You review findings and any draft action yourself.</li>
            </ul>
          </section>
        </aside>
      </div>
    </>
  );
}
