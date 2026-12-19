import {Badge} from '@astryxdesign/core/Badge';
import {useEffect, useRef, useState, type PointerEvent as RPointerEvent} from 'react';
import {evRef, findingLabel, humanize} from '../../components/ui/labels';
import type {CaseComparison, EvidenceItem, Facility, Finding, HistoricalCaseSummary, Investigation, SourceDocument} from '../../services/api/types';
import {kindOf} from './stages';

/** Relationship types that exist in the data model, drawn with the reference's line styles. */
export type EdgeType = 'linked' | 'extracted' | 'supports' | 'contradicts' | 'missing' | 'suggested';
export const EDGE: Record<EdgeType, {label: string; css: string; tone: 'success' | 'error' | 'warning' | 'neutral' | 'info'}> = {
  linked: {label: 'Linked record', css: 'retrieved', tone: 'info'},
  extracted: {label: 'Extracted from', css: 'retrieved', tone: 'info'},
  supports: {label: 'Supports', css: 'verified', tone: 'success'},
  contradicts: {label: 'Contradicts', css: 'contradicts', tone: 'error'},
  missing: {label: 'Expected, not found', css: 'unverified', tone: 'warning'},
  suggested: {label: 'AI-suggested similarity', css: 'suggested', tone: 'info'},
};

export type GraphNode = {
  id: string; kind: 'investigation' | 'record' | 'evidence' | 'finding' | 'gap' | 'case'; css: string;
  label: string; sub: string; detail: string; evidenceId?: string; findingId?: string;
  x: number; y: number; w: number; h: number;
};
export type GraphEdge = {from: string; to: string; type: EdgeType; why: string; evidenceIds: string[]};

const COLS = {investigation: [12, 124], record: [158, 150], evidence: [334, 176], finding: [536, 166], case: [728, 160]} as const;
const ROW = 50;
const H = 40;

/** Builds the graph from persisted records only: nothing is inferred, every edge names the record that justifies it. */
export function buildGraph({inv, facility, documents, evidence, findings, comparisons, cases}: {
  inv: Investigation; facility?: Facility; documents: SourceDocument[]; evidence: Record<string, EvidenceItem>; findings: Finding[];
  comparisons: CaseComparison[]; cases: Record<string, HistoricalCaseSummary>;
}): {nodes: GraphNode[]; edges: GraphEdge[]; height: number} {
  const cols: Record<keyof typeof COLS, Omit<GraphNode, 'x' | 'y' | 'w' | 'h'>[]> = {investigation: [], record: [], evidence: [], finding: [], case: []};
  const edges: GraphEdge[] = [];
  const reason = new Map(inv.sources.map(s => [s.source_document_id, s.link_reason]));
  const docName = (id: string) => documents.find(d => d.id === id)?.file_name ?? 'a linked record';

  cols.investigation.push({id: inv.id, kind: 'investigation', css: 'facility', label: inv.reference, sub: facility?.name ?? inv.supervision_period, detail: inv.objective});
  for (const d of documents) {
    cols.record.push({id: d.id, kind: 'record', css: 'record', label: d.file_name, sub: `${d.supervision_period} · ${humanize(d.document_type)}`,
      detail: `${humanize(d.document_type)} for ${d.supervision_period}. Extraction: ${humanize(d.processing_status)}.`});
    edges.push({from: inv.id, to: d.id, type: 'linked', why: reason.get(d.id) ? `Linked by a supervisor: “${reason.get(d.id)}”` : 'Linked to this investigation by a supervisor.', evidenceIds: []});
  }
  const used = new Set<string>();
  for (const f of findings) {
    const kind = kindOf(f);
    cols.finding.push({id: f.id, kind: 'finding', findingId: f.id, label: f.statement,
      css: kind === 'contradictory_evidence' ? 'contradiction' : ['missing_evidence', 'incomplete_evidence', 'unverified_claim'].includes(kind) ? 'missing' : 'finding',
      sub: `${findingLabel(f).label} · ${humanize(f.human_review_status)}`, detail: f.why_it_matters});
    for (const l of f.evidence_links) {
      if (l.role === 'missing' || !l.evidence_item_id) {
        const gap = `gap-${l.id}`;
        cols.evidence.push({id: gap, kind: 'gap', css: 'missing', label: `Missing: ${l.expected_evidence ?? 'expected record'}`, sub: 'Not found in the linked records', detail: l.rationale});
        edges.push({from: gap, to: f.id, type: 'missing', why: l.rationale, evidenceIds: []});
        continue;
      }
      const e = evidence[l.evidence_item_id];
      if (!used.has(l.evidence_item_id)) {
        used.add(l.evidence_item_id);
        cols.evidence.push({id: l.evidence_item_id, kind: 'evidence', css: 'evidence', evidenceId: l.evidence_item_id,
          label: e?.extracted_text ?? 'Evidence outside your view', sub: `${evRef(l.evidence_item_id)}${e ? ` · ${e.location_reference}` : ''}`,
          detail: e?.extracted_text ?? 'This evidence item is not readable in your scope.'});
        if (e) edges.push({from: e.source_document_id, to: l.evidence_item_id, type: 'extracted', why: `Extracted from ${docName(e.source_document_id)} at ${e.location_reference}.`, evidenceIds: [l.evidence_item_id]});
      }
      edges.push({from: l.evidence_item_id, to: f.id, type: l.role === 'contradicts' ? 'contradicts' : 'supports', why: l.rationale, evidenceIds: [l.evidence_item_id]});
    }
  }
  for (const c of comparisons) {
    const hc = cases[c.historical_case_id];
    if (!cols.case.some(n => n.id === c.historical_case_id)) {
      cols.case.push({id: c.historical_case_id, kind: 'case', css: 'proposal', label: hc?.reference ?? 'Past case',
        sub: hc ? `${humanize(hc.issue_category)} · ${hc.period}` : 'Shared summary', detail: hc?.issue_summary ?? ''});
    }
    edges.push({from: c.finding_id, to: c.historical_case_id, type: 'suggested',
      why: `Similarity ${c.similarity_score.toFixed(2)} (${c.similarity_confidence} confidence). ${c.similarity}`, evidenceIds: []});
  }

  const tallest = Math.max(...Object.values(cols).map(c => c.length), 1);
  const height = Math.max(380, tallest * ROW + 24);
  const nodes: GraphNode[] = (Object.keys(COLS) as (keyof typeof COLS)[]).flatMap(col => {
    const [x, w] = COLS[col];
    const top = (height - cols[col].length * ROW) / 2 + (ROW - H) / 2;
    return cols[col].map((n, i) => ({...n, x, w, h: H, y: Math.round(top + i * ROW)}));
  });
  const ids = new Set(nodes.map(n => n.id));
  return {nodes, edges: edges.filter(e => ids.has(e.from) && ids.has(e.to)), height};
}

/** Graph camera, in screen pixels: content point (cx, cy) is drawn at (x + cx * k, y + cy * k). */
export type View = {k: number; x: number; y: number};
export const ZOOM = {min: 0.25, max: 2.5, step: 1.2};
const WIDTH = 900;
const clampK = (k: number) => Math.min(ZOOM.max, Math.max(ZOOM.min, k));

/** Whole graph in the frame, centred, never enlarged past 100%. */
export function fitView(content: {w: number; h: number}, frame: {w: number; h: number}, pad = 16): View {
  const k = clampK(Math.min(1, (frame.w - pad * 2) / content.w, (frame.h - pad * 2) / content.h));
  return {k, x: (frame.w - content.w * k) / 2, y: (frame.h - content.h * k) / 2};
}

/** 100%, starting at the investigation (left edge), vertically centred. */
export function resetView(content: {w: number; h: number}, frame: {w: number; h: number}): View {
  return {k: 1, x: Math.max(0, (frame.w - content.w) / 2), y: (frame.h - content.h) / 2};
}

/** Zoom by a factor while keeping the screen point (px, py) over the same part of the graph. */
export function zoomAt(v: View, factor: number, px: number, py: number): View {
  const k = clampK(v.k * factor);
  const r = k / v.k;
  return {k, x: px - (px - v.x) * r, y: py - (py - v.y) * r};
}

/** Centre a content point in the frame at the current zoom. */
export const centreOn = (v: View, cx: number, cy: number, frame: {w: number; h: number}): View =>
  ({k: v.k, x: frame.w / 2 - cx * v.k, y: frame.h / 2 - cy * v.k});

const fit = (text: string, width: number, px: number) => {
  const max = Math.floor(width / px);
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

export function EvidenceGraph({graph, onSource, onFinding}: {
  graph: ReturnType<typeof buildGraph>; onSource: (evidenceId: string) => void; onFinding: (findingId: string) => void;
}) {
  const [node, setNode] = useState<string | null>(null);
  const [edge, setEdge] = useState<string | null>(null);
  const [frame, setFrame] = useState({w: WIDTH, h: 420});
  const [view, setView] = useState<View | null>(null);
  const [showMap, setShowMap] = useState(false);
  const [panning, setPanning] = useState(false);
  const [el, setEl] = useState<HTMLDivElement | null>(null); // state, not a ref: the frame is re-created when the tab remounts
  const drag = useRef<{id: number; sx: number; sy: number; ox: number; oy: number; moved: boolean} | null>(null);
  const {nodes, edges, height} = graph;
  const content = {w: WIDTH, h: height};

  useEffect(() => {
    if (!el) return;
    const measure = () => { if (el.clientWidth) setFrame({w: el.clientWidth, h: el.clientHeight}); };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);

  // Ctrl/⌘ + wheel and trackpad pinch zoom the canvas; a plain wheel keeps scrolling the page.
  useEffect(() => {
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      setView(v => zoomAt(v ?? fitView(content, frame), Math.exp(-e.deltaY * 0.0025), e.clientX - r.left, e.clientY - r.top));
    };
    el.addEventListener('wheel', onWheel, {passive: false});
    return () => el.removeEventListener('wheel', onWheel);
  });

  if (nodes.length <= 1) return <p className="empty"><b>No graph available</b>Link source records to this investigation to plot its evidence network.</p>;
  const by = Object.fromEntries(nodes.map(n => [n.id, n]));
  const key = (e: GraphEdge) => `${e.from}>${e.to}`;
  const pick = (n: string | null, e: string | null) => { setNode(n); setEdge(e); };
  const keys = (fn: () => void) => (ev: React.KeyboardEvent) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); fn(); } };
  const selEdge = edges.find(e => key(e) === edge);
  const selNode = node ? by[node] : undefined;
  const v = view ?? fitView(content, frame); // until the user moves it, the whole graph is in view
  const zoomBy = (f: number) => setView(zoomAt(v, f, frame.w / 2, frame.h / 2));
  const focus = (ids: string[]) => {
    const ns = ids.map(id => by[id]).filter(Boolean);
    if (!ns.length) return;
    const cx = ns.reduce((s, n) => s + n.x + n.w / 2, 0) / ns.length, cy = ns.reduce((s, n) => s + n.y + n.h / 2, 0) / ns.length;
    setView(centreOn(v, cx, cy, frame));
  };

  const onDown = (e: RPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 || (e.target as Element).closest('.gnode, .egroup')) return;
    drag.current = {id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: v.x, oy: v.y, moved: false};
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onMove = (e: RPointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    if (!d.moved && Math.hypot(dx, dy) < 3) return;
    if (!d.moved) { d.moved = true; setPanning(true); }
    setView({k: v.k, x: d.ox + dx, y: d.oy + dy});
  };
  const onUp = (e: RPointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    setPanning(false);
    if (!d.moved) pick(null, null); // a click on empty canvas clears the selection
  };
  const onFrameKey = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    const move: Record<string, [number, number]> = {ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40]};
    if (move[e.key]) setView({...v, x: v.x + move[e.key][0], y: v.y + move[e.key][1]});
    else if (e.key === '+' || e.key === '=') zoomBy(ZOOM.step);
    else if (e.key === '-') zoomBy(1 / ZOOM.step);
    else if (e.key === '0') setView(null);
    else return;
    e.preventDefault();
  };

  return (
    <>
      <div className="graph-tools">
        <div className="legend-inline" aria-label="Relationship types">
          {(Object.keys(EDGE) as EdgeType[]).filter(t => t !== 'extracted').map(t => <span key={t}><i className={`lg-${EDGE[t].css}`} />{t === 'linked' ? 'Linked / extracted' : EDGE[t].label}</span>)}
        </div>
        <div className="graph-controls" role="group" aria-label="Graph view controls">
          <button type="button" className="chip" aria-label="Zoom out" onClick={() => zoomBy(1 / ZOOM.step)} disabled={v.k <= ZOOM.min}>−</button>
          <output className="mono graph-zoom-label" aria-live="polite">{Math.round(v.k * 100)}%</output>
          <button type="button" className="chip" aria-label="Zoom in" onClick={() => zoomBy(ZOOM.step)} disabled={v.k >= ZOOM.max}>+</button>
          <button type="button" className="chip" onClick={() => setView(fitView(content, frame))}>Fit</button>
          <button type="button" className="chip" title="100%, from the investigation" onClick={() => setView(resetView(content, frame))}>Reset</button>
          <button type="button" className="chip" aria-pressed={showMap} onClick={() => setShowMap(s => !s)}>Minimap</button>
          <button type="button" className="chip" onClick={() => pick(null, null)} disabled={!node && !edge}>Clear selection</button>
        </div>
      </div>
      <div className={`graph-wrap graph-frame${panning ? ' is-panning' : ''}`} ref={setEl} tabIndex={0} onKeyDown={onFrameKey}
        aria-label="Evidence graph canvas. Drag to pan, Ctrl and scroll or pinch to zoom; arrow keys pan and plus or minus zoom when focused.">
        <svg className="graph-svg" width={frame.w} height={frame.h} viewBox={`0 0 ${frame.w} ${frame.h}`} role="group"
          aria-label={`Evidence relationship graph: ${nodes.length} nodes, ${edges.length} relationships. The same connections are listed in the connection index below.`}
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
          <rect className="graph-bg" width={frame.w} height={frame.h} />
          <g className="graph-viewport" transform={`translate(${v.x.toFixed(1)} ${v.y.toFixed(1)}) scale(${v.k.toFixed(3)})`}>
          {edges.map((e, i) => {
            const a = by[e.from], b = by[e.to];
            const ax = a.x + a.w, ay = a.y + a.h / 2, bx = b.x, byy = b.y + b.h / 2, mx = (ax + bx) / 2;
            const d = `M${ax} ${ay} C${mx} ${ay}, ${mx} ${byy}, ${bx} ${byy}`;
            const on = edge === key(e);
            const dim = (node && e.from !== node && e.to !== node) || (edge && !on);
            return (
              <g key={i} className={`egroup${on ? ' is-sel' : ''}${dim ? ' is-dim' : ''}`} tabIndex={0} role="button"
                aria-label={`${EDGE[e.type].label}: ${a.label} to ${b.label}`} onClick={() => pick(null, key(e))} onKeyDown={keys(() => pick(null, key(e)))}>
                <path id={`ge${i}`} className={`edge edge--${EDGE[e.type].css}`} d={d} />
                <path className="edge-hit" d={d} />
                {on && <text className="edge-label" dy={-5}><textPath href={`#ge${i}`} startOffset="50%">{EDGE[e.type].label}</textPath></text>}
              </g>
            );
          })}
          {nodes.map(n => {
            const on = node === n.id;
            const linked = node ? edges.some(e => (e.from === node && e.to === n.id) || (e.to === node && e.from === n.id)) : false;
            const ends = selEdge ? [selEdge.from, selEdge.to] : [];
            const dim = node ? !on && !linked : selEdge ? !ends.includes(n.id) : false;
            return (
              <g key={n.id} className={`gnode gnode--${n.css}${on ? ' is-sel' : ''}${dim ? ' is-dim' : ''}`} tabIndex={0} role="button"
                aria-label={`${n.label}. ${n.sub}`} onClick={() => pick(n.id, null)} onKeyDown={keys(() => pick(n.id, null))}>
                <title>{n.label}</title>
                <rect x={n.x} y={n.y} width={n.w} height={n.h} rx={6} />
                <text className="gl" x={n.x + 10} y={n.y + 17}>{fit(n.label, n.w - 18, 6.1)}</text>
                <text className="gs" x={n.x + 10} y={n.y + 31}>{fit(n.sub, n.w - 18, 5.2)}</text>
              </g>
            );
          })}
          </g>
        </svg>
        {showMap && (
          <svg className="graph-minimap" viewBox={`0 0 ${WIDTH} ${height}`} aria-label="Minimap: select a point to centre the view there"
            onPointerDown={e => { const r = e.currentTarget.getBoundingClientRect(); setView(centreOn(v, (e.clientX - r.left) / r.width * WIDTH, (e.clientY - r.top) / r.height * height, frame)); }}>
            {nodes.map(n => <rect key={n.id} className={`mm-node mm-node--${n.css}`} x={n.x} y={n.y} width={n.w} height={n.h} rx={6} />)}
            <rect className="mm-view" x={-v.x / v.k} y={-v.y / v.k} width={frame.w / v.k} height={frame.h / v.k} />
          </svg>
        )}
      </div>
      <p className="graph-hint mono">Drag the canvas to pan · Ctrl + scroll or pinch to zoom · select a node or line to inspect it</p>
      <div className="graph-inspect" aria-live="polite">
        {selEdge ? (
          <>
            <div className="gi-top"><b>{fit(by[selEdge.from].label, 48, 1)} → {fit(by[selEdge.to].label, 48, 1)}</b><Badge label={EDGE[selEdge.type].label} variant={EDGE[selEdge.type].tone} /></div>
            <p>{selEdge.why}</p>
            {selEdge.evidenceIds.length > 0 && (
              <div className="gi-sources">{selEdge.evidenceIds.map(id => <button key={id} type="button" className="tag" onClick={() => onSource(id)}>Inspect {evRef(id)}</button>)}</div>
            )}
            {selEdge.type === 'suggested' && <p className="muted">AI-suggested links require human assessment. Similarity does not prove a shared cause.</p>}
          </>
        ) : selNode ? (
          <>
            <div className="gi-top"><b>{fit(selNode.label, 90, 1)}</b><span className="mono">{selNode.sub}</span></div>
            <p>{selNode.detail}</p>
            <div className="gi-sources">
              {selNode.evidenceId && <button type="button" className="tag" onClick={() => onSource(selNode.evidenceId!)}>Inspect {evRef(selNode.evidenceId)}</button>}
              {selNode.findingId && <button type="button" className="tag" onClick={() => onFinding(selNode.findingId!)}>Open finding</button>}
            </div>
          </>
        ) : (
          <p className="muted">Select a node to open its details, or a relationship to see why the records are connected. Every link comes from a persisted record.</p>
        )}
      </div>
      <details className="conn-index">
        <summary>Connection index · {edges.length} relationships (text alternative)</summary>
        <div className="conn-list">
          {edges.map(e => (
            <button key={key(e)} type="button" onClick={() => { pick(null, key(e)); focus([e.from, e.to]); }}>
              <em>{EDGE[e.type].label}</em><span>{fit(by[e.from].label, 60, 1)} → {fit(by[e.to].label, 60, 1)}</span>
            </button>
          ))}
        </div>
      </details>
    </>
  );
}
