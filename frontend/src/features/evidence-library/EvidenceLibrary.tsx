import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {Drawer} from '@astryxdesign/core/Drawer';
import {Heading} from '@astryxdesign/core/Heading';
import {HStack} from '@astryxdesign/core/HStack';
import {Link} from '@astryxdesign/core/Link';
import {List, ListItem} from '@astryxdesign/core/List';
import {Selector} from '@astryxdesign/core/Selector';
import {pixel, Table} from '@astryxdesign/core/Table';
import {Text} from '@astryxdesign/core/Text';
import {TextInput} from '@astryxdesign/core/TextInput';
import {VStack} from '@astryxdesign/core/VStack';
import {PageHead} from '../../components/ui/PageHead';
import {useState} from 'react';
import {useSession} from '../../app/session';
import {downloadDocument} from '../../components/documents/download';
import {EvidenceInspector, Field} from '../../components/evidence/EvidenceInspector';
import {byLocation, evRef, humanize} from '../../components/ui/labels';
import {Loaded} from '../../components/ui/PageState';
import {useApi} from '../../hooks/useApi';
import {api} from '../../services/api/client';
import type {SourceDocument} from '../../services/api/types';

function statusVariant(s: string) {
  return s === 'indexed' ? 'success' : s === 'failed' ? 'error' : s === 'needs_review' ? 'warning' : 'neutral';
}

function DocumentDrawer({doc, onClose, onInspect}: {doc: SourceDocument | null; onClose: () => void; onInspect: (id: string) => void}) {
  const {facility} = useSession();
  const items = useApi(signal => (doc ? api.evidence({source_document_id: doc.id}, signal) : Promise.resolve([])), [doc?.id]);
  const [error, setError] = useState<string>();
  return (
    <Drawer isOpen={doc !== null} onOpenChange={open => !open && onClose()} label="Document details" width={520} padding={5}>
      {doc && (
        <VStack gap={4}>
          <VStack gap={1}>
            <Text type="label" color="accent">SOURCE DOCUMENT</Text>
            <Heading level={2}>{doc.file_name}</Heading>
          </VStack>
          <HStack gap={2} wrap="wrap">
            <Badge label={humanize(doc.processing_status)} variant={statusVariant(doc.processing_status)} />
            {doc.is_synthetic && <Badge label="Synthetic" variant="info" />}
          </HStack>
          <Field label="Facility">{facility(doc.facility_id)?.name ?? 'Unavailable'}</Field>
          <Field label="Type and period">{`${humanize(doc.document_type)} · ${doc.supervision_period}`}</Field>
          <Field label="Content hash (SHA-256)"><Text type="code" wordBreak="break-all">{doc.content_hash ?? 'Not recorded'}</Text></Field>
          <Button label="Download file" onClick={() => downloadDocument(doc).catch(e => setError(e.message))} />
          {error && <Banner status="error" title="Download failed" description={error} />}
          <Heading level={3}>Extracted evidence</Heading>
          <Loaded state={items} label="extracted evidence" isEmpty={i => i.length === 0} empty={{title: 'Nothing extracted', description: 'This document has not been processed.'}}>
            {list => (
              <List hasDividers>
                {list.map(i => (
                  <ListItem key={i.id} align="start" label={<Text>{i.extracted_text}</Text>}
                    description={<Text type="supporting" color="secondary">{i.location_reference} · {humanize(i.human_review_status)}</Text>}
                    endContent={<Button label="Inspect" size="sm" variant="ghost" onClick={() => onInspect(i.id)} />} />
                ))}
              </List>
            )}
          </Loaded>
        </VStack>
      )}
    </Drawer>
  );
}

async function loadLibrary(facilityId: string | null, signal: AbortSignal) {
  const [docs, items, invs] = await Promise.all([api.documents(facilityId ?? undefined, signal), api.evidence({}, signal),
    api.investigations({}, signal).catch(() => null)]);
  // Link counts come from current findings; a case whose findings cannot be read simply adds nothing.
  const findings = invs ? (await Promise.all(invs.map(i => api.findings(i.id, signal).catch(() => [])))).flat() : null;
  const links: Record<string, number> = {};
  for (const f of findings ?? []) for (const l of f.evidence_links) if (l.evidence_item_id) links[l.evidence_item_id] = (links[l.evidence_item_id] ?? 0) + 1;
  const docIds = new Set(docs.map(d => d.id));
  return {docs, items: items.filter(i => docIds.has(i.source_document_id)).sort(byLocation), links: findings ? links : null};
}

export function EvidenceLibrary() {
  const {facilities, facility} = useSession();
  const [facilityId, setFacilityId] = useState<string | null>(null);
  const [selected, setSelected] = useState<SourceDocument | null>(null);
  const [inspecting, setInspecting] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const state = useApi(signal => loadLibrary(facilityId, signal), [facilityId]);
  const term = query.trim().toLowerCase();
  const docOf = (id: string) => state.data?.docs.find(d => d.id === id);
  const shown = (state.data?.items ?? []).filter(e => !term
    || `${evRef(e.id)} ${docOf(e.source_document_id)?.file_name} ${e.extracted_text} ${docOf(e.source_document_id)?.supervision_period}`.toLowerCase().includes(term));

  return (
    <VStack gap={4}>
      <PageHead eyebrow="Evidence Library · synthetic data" title="Trace every claim to a source."
        lede="Supervision reports, extracted observations and their source documents — searchable by facility, period and text, each with its exact page, paragraph or cell."
        aside={state.data && <span className="tag">{shown.length} of {state.data.items.length} records</span>} />
      <div className="toolbar">
        <div className="filter-bar">
          <TextInput label="Search evidence" isLabelHidden startIcon="search" placeholder="Reference, document, observation…" value={query} onChange={setQuery} width={280} />
          <Selector label="Filter by facility" isLabelHidden hasClear value={facilityId} onChange={setFacilityId} placeholder="All facilities in scope" width={240}
            options={facilities.map(f => ({value: f.id, label: f.name, description: f.lga_name ?? undefined}))} />
          <Button label="Clear filters" size="sm" variant="secondary" isDisabled={!query && !facilityId} onClick={() => { setQuery(''); setFacilityId(null); }} />
        </div>
      </div>
      <section className="card">
        <Loaded state={state} label="the evidence library" isEmpty={() => shown.length === 0}
          empty={{title: state.data?.items.length ? 'No evidence matches these filters' : 'No extracted evidence in your scope', description: 'Clear the filters to see the full library.'}}>
          {data => (
            <div className="ev-table-wrap">
              <table className="table">
                <thead><tr><th>Ref</th><th>Document</th><th>Facility / LGA</th><th>Period</th><th>Observation or claim</th><th>Location</th><th>Links</th><th>Extraction</th><th>Verification</th></tr></thead>
                <tbody>
                  {shown.map(e => {
                    const d = docOf(e.source_document_id);
                    const f = d && facility(d.facility_id);
                    return (
                      <tr key={e.id} className="row-btn" tabIndex={0} onClick={() => setInspecting(e.id)} onKeyDown={k => k.key === 'Enter' && setInspecting(e.id)}>
                        <td className="mono">{evRef(e.id)}</td>
                        <td><button type="button" className="plain-btn doc-name" onClick={ev => { ev.stopPropagation(); if (d) setSelected(d); }}>{d?.file_name}</button></td>
                        <td>{f?.name ?? '—'}<br /><small className="mono muted">{f?.lga_name}</small></td>
                        <td className="mono">{d?.supervision_period}</td>
                        <td>{e.extracted_text}</td>
                        <td className="mono">{e.location_reference}</td>
                        <td className="mono" title="Current findings that cite this passage">{data.links ? data.links[e.id] ?? 0 : 'n/a'}</td>
                        <td><Badge label={humanize(e.extraction_status)} variant={e.extraction_status === 'extracted' ? 'success' : 'warning'} /></td>
                        <td><Badge label={humanize(e.human_review_status)} variant={e.human_review_status === 'human_verified' ? 'success' : e.human_review_status === 'flagged' ? 'error' : 'warning'} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Loaded>
      </section>
      <section className="card">
        <Heading level={2}>Source documents</Heading>
        <Text type="supporting" color="secondary">Open a document for its details, extracted evidence and download.</Text>
        <Banner status="info" title="Uploading is not available in this interface yet"
          description="The upload API exists, but files currently go to the backend's local development storage, not Supabase Storage. Uploading from the interface waits for the Storage integration." />
        {state.data && (
          <Table data={state.data.docs} idKey="id" hasHover verticalAlign="top" columns={[
            {key: 'file_name', header: 'Document', renderCell: d => (
              <VStack gap={0.5}>
                <Link onClick={() => setSelected(d)} weight="semibold" label={`Open ${d.file_name}`}>{d.file_name}</Link>
                <Text type="supporting" color="secondary">{humanize(d.document_type)}</Text>
              </VStack>)},
            {key: 'facility', header: 'Facility', width: pixel(170), renderCell: d => <Text>{facility(d.facility_id)?.name ?? 'Unavailable'}</Text>},
            {key: 'supervision_period', header: 'Period', width: pixel(100), renderCell: d => <Text type="code">{d.supervision_period}</Text>},
            {key: 'processing_status', header: 'Extraction', width: pixel(150), renderCell: d => <Badge label={humanize(d.processing_status)} variant={statusVariant(d.processing_status)} />},
          ]} />
        )}
      </section>
      <DocumentDrawer doc={selected} onClose={() => setSelected(null)} onInspect={setInspecting} />
      <EvidenceInspector evidenceId={inspecting} onClose={() => setInspecting(null)} />
    </VStack>
  );
}
