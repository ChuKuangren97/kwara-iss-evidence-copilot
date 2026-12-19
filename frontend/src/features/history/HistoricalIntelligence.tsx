import {Badge} from '@astryxdesign/core/Badge';
import {Button} from '@astryxdesign/core/Button';
import {useSearchParams} from 'react-router';
import {useSession} from '../../app/session';
import {humanize, producedBy, STATUS} from '../../components/ui/labels';
import {CardHead, PageHead} from '../../components/ui/PageHead';
import {Loaded} from '../../components/ui/PageState';
import {useApi} from '../../hooks/useApi';
import {api} from '../../services/api/client';
import type {CaseComparison, HistoricalCaseSummary, Investigation} from '../../services/api/types';
import {isActive} from '../dashboard/figures';

async function load(signal: AbortSignal) {
  const [cases, investigations] = await Promise.all([api.historicalCases(signal), api.investigations({}, signal)]);
  const open = investigations.filter(isActive);
  const comparisons = await Promise.all(open.map(i => api.comparisons(i.id, signal).catch(() => [] as CaseComparison[])));
  return {cases, investigations: open, comparisons: Object.fromEntries(open.map((i, k) => [i.id, comparisons[k]]))};
}

const ROWS = ['Original issue', 'Context & contributing factors', 'Corrective action', 'Reported outcome', 'Verification'];

/** Read-only view of shared, de-identified past cases, and how they relate to a current investigation. */
export function HistoricalIntelligence() {
  const state = useApi(load, []);
  return <Loaded state={state} label="historical cases">{data => <View {...data} />}</Loaded>;
}

function View({cases, investigations, comparisons}: {cases: HistoricalCaseSummary[]; investigations: Investigation[]; comparisons: Record<string, CaseComparison[]>}) {
  const {facility} = useSession();
  const [params, setParams] = useSearchParams();
  const withComparisons = investigations.find(i => comparisons[i.id]?.length);
  const inv = investigations.find(i => i.id === params.get('investigation')) ?? withComparisons ?? investigations[0];
  const related = inv ? comparisons[inv.id] ?? [] : [];
  const retrieved = new Set(related.map(c => c.historical_case_id));
  const ordered = [...cases].sort((a, b) => Number(retrieved.has(b.id)) - Number(retrieved.has(a.id)));
  const selected = ordered.find(c => c.id === params.get('case')) ?? ordered[0];
  const pick = (next: Record<string, string | undefined>) => {
    const p = Object.fromEntries([...params.entries(), ...Object.entries(next)].filter(([, v]) => v)) as Record<string, string>;
    setParams(p, {replace: true});
  };
  const forCase = related.filter(c => c.historical_case_id === selected?.id);
  const f = inv && facility(inv.facility_id);

  return (
    <>
      <PageHead eyebrow="Historical Intelligence · synthetic data" title="Learn from what happened elsewhere."
        lede="Comparable PHC cases, shared as de-identified summaries, with their interventions and reported outcomes. Similarity is a lead — never proof of shared cause or guaranteed success."
        actions={inv && <Button label="Back to investigation" variant="secondary" href={`/investigations/${inv.id}`} />} />
      <div className="hist-layout">
        <aside className="panel">
          <div className="panel-h"><b>Historical cases</b><span className="tag">{cases.length}</span></div>
          <div className="panel-pad case-list">
            {ordered.length ? ordered.map(c => (
              <button key={c.id} type="button" className={`case-item${c.id === selected?.id ? ' on' : ''}`} aria-pressed={c.id === selected?.id} onClick={() => pick({case: c.id})}>
                <b>{c.reference} · {humanize(c.issue_category)}</b>
                <p>{humanize(c.facility_type)} · {c.period}</p>
                <span className="case-badges">
                  <Badge label={retrieved.has(c.id) ? 'Retrieved for this case' : 'Not retrieved'} variant={retrieved.has(c.id) ? 'info' : 'neutral'} />
                  <Badge label={humanize(c.sharing_status)} variant={c.sharing_status === 'shared' ? 'success' : 'warning'} />
                </span>
              </button>
            )) : <p className="canvas-note">No shared case summaries are visible in your scope.</p>}
          </div>
          <div className="ctx-section">
            <label className="ctx-label" htmlFor="hist-inv">Current case</label>
            {investigations.length ? (
              <select id="hist-inv" className="select" value={inv?.id} onChange={e => pick({investigation: e.target.value, case: undefined})}>
                {investigations.map(i => <option key={i.id} value={i.id}>{i.reference} · {STATUS[i.status].label}</option>)}
              </select>
            ) : <p className="canvas-note">No open investigation in your scope.</p>}
            {inv && <><div className="ctx-row"><span>Facility</span><b>{f?.name ?? '—'}</b></div><div className="ctx-row"><span>Comparisons</span><b>{related.length}</b></div></>}
          </div>
        </aside>
        <div>
          <section className="card">
            <CardHead title="Case relationship network" sub="Current case connected to the precedents its historical run retrieved" aside={<span className="tag">Select a case node</span>} />
            <Network inv={inv} cases={ordered} retrieved={retrieved} selected={selected?.id} onPick={id => pick({case: id})} />
          </section>
          {selected && (
            <section className="card" style={{marginTop: 14}}>
              <CardHead title="Case comparison" sub={`${inv ? `${inv.reference} vs ` : ''}${selected.reference}`}
                aside={<Badge label="No independent verification recorded" variant="warning" />} />
              <div className="compare-grid" style={{gridTemplateColumns: '1fr 1fr'}}>
                <article className="case-col cur">
                  <header><b>Current case</b><span>{inv ? `${inv.reference} · ${f?.name ?? ''} · ${inv.supervision_period}` : 'None selected'}</span></header>
                  {[inv?.objective ?? '—', 'Not yet assessed for this case', 'Any drafts are listed in Corrective Actions; none is approved', 'Open: no action taken yet', 'Not verified'].map((v, k) => (
                    <div key={ROWS[k]} className="case-cell"><small>{ROWS[k]}</small>{v}</div>
                  ))}
                </article>
                <article className="case-col">
                  <header><b>{selected.reference}</b><span>{humanize(selected.facility_type)} · {selected.period} · {selected.is_synthetic ? 'synthetic' : 'recorded'}</span></header>
                  {[selected.issue_summary, `${selected.context} Contributing factors: ${selected.contributing_factors}`, selected.intervention ?? 'None recorded',
                    selected.documented_outcome ?? 'None recorded', 'The shared summary records no independent verification'].map((v, k) => (
                    <div key={ROWS[k]} className="case-cell"><small>{ROWS[k]}</small>{v}</div>
                  ))}
                </article>
              </div>
              {forCase.length ? forCase.map(c => (
                <div key={c.id}>
                  <div className="transfer">
                    <section><h4>Relevance &amp; comparable circumstances</h4><p>{c.similarity}</p><p className="mono">similarity {c.similarity_score.toFixed(2)} · {humanize(c.similarity_confidence)} confidence</p></section>
                    <section><h4>Differences &amp; checks before transfer</h4><p>{c.differences}</p></section>
                  </div>
                  <div className="transfer">
                    <section><h4>Intervention &amp; supporting evidence</h4><p>{selected.intervention ?? 'No intervention recorded.'}</p><p>Evidence: the de-identified summary only; its original records stay within that facility’s scope.</p></section>
                    <section><h4>Transferable lesson</h4><p>{c.transferability_assessment}</p><p className="mono">{producedBy(c.provider, c.model).label}</p></section>
                  </div>
                </div>
              )) : (
                <p className="empty"><b>Not retrieved for {inv?.reference ?? 'this investigation'}</b>
                  Relevance, differences and transferable lessons are assessed only when a historical comparison run retrieves this case.</p>
              )}
              <p className="caveat"><b>Similarity is not causation</b>Similarity does not prove a shared cause or guarantee success. A supervisor must assess transferability before any recommendation is approved.</p>
            </section>
          )}
        </div>
      </div>
    </>
  );
}

function Network({inv, cases, retrieved, selected, onPick}: {
  inv?: Investigation; cases: HistoricalCaseSummary[]; retrieved: Set<string>; selected?: string; onPick: (id: string) => void;
}) {
  if (!cases.length) return <p className="empty">No cases to plot.</p>;
  const h = Math.max(210, cases.length * 52 + 20);
  const mid = h / 2;
  return (
    <div className="graph-wrap">
      <svg viewBox={`0 0 640 ${h}`} className="hist-net" role="img" aria-label="Historical case relationships">
        {cases.map((c, i) => retrieved.has(c.id) && (
          <path key={c.id} className="edge edge--suggested" d={`M190 ${mid} C300 ${mid},300 ${30 + i * 52},396 ${30 + i * 52 + 22}`} />
        ))}
        <g className="gnode gnode--finding is-sel">
          <rect x="20" y={mid - 29} width="170" height="58" rx="8" />
          <text className="gl" x="34" y={mid - 5}>{inv ? inv.reference : 'No current case'}</text>
          <text className="gs" x="34" y={mid + 15}>Current investigation</text>
        </g>
        {cases.map((c, i) => {
          const y = 20 + i * 52;
          return (
            <g key={c.id} className={`gnode${c.id === selected ? ' gnode--verification is-sel' : ''}${retrieved.has(c.id) ? '' : ' is-faded'}`} tabIndex={0} role="button"
              aria-label={`${c.reference}: ${c.issue_summary}`} onClick={() => onPick(c.id)} onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && onPick(c.id)}>
              <rect x="396" y={y} width="224" height="44" rx="6" />
              <text className="gl" x="408" y={y + 18}>{c.reference}</text>
              <text className="gs" x="408" y={y + 34}>{`${humanize(c.issue_category)} · ${retrieved.has(c.id) ? 'retrieved' : 'not retrieved'}`.slice(0, 40)}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
