import {Badge} from '@astryxdesign/core/Badge';
import {Button} from '@astryxdesign/core/Button';
import {Selector} from '@astryxdesign/core/Selector';
import {TextInput} from '@astryxdesign/core/TextInput';
import {useState} from 'react';
import {Link, useSearchParams} from 'react-router';
import {useSession} from '../../app/session';
import {formatDate, LIFECYCLE, lifecycleProgress, STATUS} from '../../components/ui/labels';
import {PageHead} from '../../components/ui/PageHead';
import {Loaded} from '../../components/ui/PageState';
import {useApi} from '../../hooks/useApi';
import {api} from '../../services/api/client';
import type {Investigation, InvestigationStatus} from '../../services/api/types';

function CaseCard({inv}: {inv: Investigation}) {
  const {facility} = useSession();
  const f = facility(inv.facility_id);
  const progress = lifecycleProgress(inv.status, inv.paused_from_status);
  const step = Math.round(progress * LIFECYCLE.length);
  return (
    <Link className="inv-card" to={`/investigations/${inv.id}`} aria-label={`${inv.reference}: ${inv.objective}`}>
      <div className="inv-card-top">
        <h3>{inv.objective}</h3>
        <Badge label={STATUS[inv.status].label} variant={STATUS[inv.status].variant} />
      </div>
      <p className="mono">{inv.reference} · {inv.supervision_period} · opened {formatDate(inv.opened_at)}</p>
      <p>{inv.source_document_ids.length} source record{inv.source_document_ids.length === 1 ? '' : 's'} linked{inv.status_reason ? ` · ${inv.status_reason}` : ''}</p>
      <div className="inv-card-foot">
        <span>{f?.name ?? 'Facility unavailable'}{f?.lga_name ? ` · ${f.lga_name}` : ''}</span>
        <span>
          <small>stage {step || '–'} of {LIFECYCLE.length}</small>
          <span className="mini-progress" role="progressbar" aria-label="Lifecycle progress" aria-valuemin={0} aria-valuemax={LIFECYCLE.length} aria-valuenow={step}>
            <i style={{width: `${progress * 100}%`}} />
          </span>
        </span>
      </div>
    </Link>
  );
}

export function InvestigationList() {
  const {me, facilities} = useSession();
  // The search lives in the URL, so the sidebar search (which navigates to ?q=) and this field are one filter.
  const [params, setParams] = useSearchParams();
  const search = params.get('q') ?? '';
  const setSearch = (q: string) => setParams(q ? {q} : {}, {replace: true});
  const [status, setStatus] = useState<InvestigationStatus | null>(null);
  const [facilityId, setFacilityId] = useState<string | null>(null);
  // Status and facility filter on the server; the text search narrows what was loaded.
  const state = useApi(signal => api.investigations({status: status ?? undefined, facility_id: facilityId ?? undefined}, signal), [status, facilityId]);
  const term = search.trim().toLowerCase();

  return (
    <>
      <PageHead eyebrow="Investigations · synthetic data" title="AI investigations"
        lede="Each case is an evidence investigation with a recorded analysis workflow, historical comparison and a human decision gate."
        aside={me.role === 'supervisor' && <Button label="Start investigation" variant="primary" href="/investigations/new" />} />
      <div className="toolbar">
        <div className="filter-bar">
          <TextInput label="Search" isLabelHidden startIcon="search" placeholder="Reference, objective or facility" value={search} onChange={setSearch} hasClear width={280} />
          <Selector label="Status" isLabelHidden hasClear value={status} onChange={v => setStatus(v as InvestigationStatus | null)} placeholder="Any status" width={200}
            options={Object.entries(STATUS).map(([value, s]) => ({value, label: s.label}))} />
          <Selector label="Facility" isLabelHidden hasClear value={facilityId} onChange={setFacilityId} placeholder="Any facility" width={220}
            options={facilities.map(f => ({value: f.id, label: f.name, description: f.lga_name ?? undefined}))} />
        </div>
      </div>
      <Loaded state={state} label="investigations">
        {items => {
          const name = (i: Investigation) => facilities.find(f => f.id === i.facility_id)?.name ?? '';
          const shown = term ? items.filter(i => `${i.reference} ${i.objective} ${name(i)}`.toLowerCase().includes(term)) : items;
          return (
            <>
              <p className="lede" style={{marginBottom: 12}}><span className="chip mono">{shown.length} of {items.length} shown</span></p>
              {shown.length ? (
                <div className="inv-list">{shown.map(i => <CaseCard key={i.id} inv={i} />)}</div>
              ) : <p className="empty card"><b>No investigations match these filters</b>Clear the search or filters to see every case in your scope.</p>}
            </>
          );
        }}
      </Loaded>
    </>
  );
}
