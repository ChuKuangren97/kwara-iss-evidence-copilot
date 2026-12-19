import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {Dialog} from '@astryxdesign/core/Dialog';
import {useState} from 'react';
import {Link, useNavigate, useParams} from 'react-router';
import {useSession} from '../../app/session';
import {CLASSIFICATION, formatDate, STATUS, WORKFLOW} from '../../components/ui/labels';
import {CardHead} from '../../components/ui/PageHead';
import {Loaded} from '../../components/ui/PageState';
import {useApi} from '../../hooks/useApi';
import {api} from '../../services/api/client';
import type {EvidenceItem, Investigation, WorkflowExecution} from '../../services/api/types';
import {buildGraph, EvidenceGraph} from './EvidenceGraph';
import {ExtractionPanel} from './ExtractionPanel';
import {DecisionDialog, DecisionHistory, type DecisionTarget, ReviewBanner, ReviewControls} from './FindingReview';
import {buildPlan, classificationSummary, KIND_GROUPS, kindOf, latestRun, runState, type NextAction} from './stages';
import {
  actionLabel, AgentPanel, ContextPanel, EvidenceExplorer, FindingCard, findingCode, FindingDetail, HistoryView, RunHistory, SourceViewer, TimelineView,
} from './WorkbenchPanels';

export function Workbench() {
  const {id = ''} = useParams();
  const investigation = useApi(signal => api.investigation(id, signal), [id]);
  return (
    <Loaded state={investigation} label="the investigation">
      {inv => <WorkbenchView inv={inv} reloadInvestigation={investigation.reload} />}
    </Loaded>
  );
}

const TABS = [['graph', 'Evidence graph'], ['timeline', 'Timeline'], ['explorer', 'Evidence explorer'], ['source', 'Source document'], ['compare', 'Historical comparison']] as const;
type TabKey = typeof TABS[number][0];
type Lifecycle = 'pause' | 'resume' | 'cancel' | 'closure';

/** The first sentence of the objective serves as the case title; the full objective is shown beneath it. */
const titleOf = (objective: string) => objective.split(/(?<=[.?!])\s/)[0].replace(/[.]$/, '');

function WorkbenchView({inv, reloadInvestigation}: {inv: Investigation; reloadInvestigation: () => void}) {
  const {me, facility} = useSession();
  const [tab, setTab] = useState<TabKey>('graph');
  const [source, setSource] = useState<string | null>(null);
  const [openFinding, setOpenFinding] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<Lifecycle | null>(null);
  const [deciding, setDeciding] = useState<DecisionTarget | null>(null);
  const [notice, setNotice] = useState<{status: 'success' | 'error' | 'warning'; title: string; description?: string}>();
  const [shownKinds, setShownKinds] = useState(() => new Set(KIND_GROUPS.map(g => g.key)));

  const findings = useApi(signal => api.findings(inv.id, signal), [inv.id]);
  const sources = useApi(async signal => {
    const documents = await Promise.all(inv.source_document_ids.map(d => api.document(d, signal)));
    const evidence = (await Promise.all(documents.map(d => api.evidence({source_document_id: d.id}, signal)))).flat();
    return {documents, evidence};
  }, [inv.id, inv.source_document_ids.join()]);
  const history = useApi(async signal => {
    const comparisons = await api.comparisons(inv.id, signal);
    const ids = [...new Set(comparisons.map(c => c.historical_case_id))];
    const cases = await Promise.all(ids.map(c => api.historicalCase(c, signal)));
    return {comparisons, cases: Object.fromEntries(cases.map(c => [c.id, c]))};
  }, [inv.id]);
  const corrective = useApi(signal => api.actions(inv.id, signal), [inv.id]);
  const executions = useApi(signal => api.executions(inv.id, signal), [inv.id]);
  const timeline = useApi(signal => api.timeline(inv.id, signal), [inv.id]);
  const others = useApi(signal => api.investigations({facility_id: inv.facility_id}, signal), [inv.facility_id]);
  const extraction = useApi(signal => api.extraction(inv.id, signal), [inv.id]);
  const navigate = useNavigate();
  const reloadAll = () => [reloadInvestigation, findings.reload, history.reload, executions.reload, timeline.reload, corrective.reload, sources.reload, extraction.reload].forEach(f => f());

  const f = facility(inv.facility_id);
  const canRun = me.role === 'supervisor';
  const allFindings = findings.data ?? [];
  const order = Object.keys(CLASSIFICATION);
  const sorted = [...allFindings].sort((a, b) => order.indexOf(kindOf(a)) - order.indexOf(kindOf(b)));
  const kinds = new Set(KIND_GROUPS.filter(g => shownKinds.has(g.key)).flatMap(g => g.kinds));
  const visible = sorted.filter(x => kinds.has(kindOf(x)));
  const documents = sources.data?.documents ?? [];
  const evidence = sources.data?.evidence ?? [];
  const evidenceById: Record<string, EvidenceItem> = Object.fromEntries(evidence.map(e => [e.id, e]));
  const runs = executions.data ?? [];
  const comparisons = history.data?.comparisons ?? [];
  const plan = buildPlan({inv, documents, evidence, findings: allFindings, comparisons, actions: corrective.data, executions: runs, canRun});
  const isReady = !!(findings.data && sources.data && executions.data && history.data && corrective.data);
  const analysis = latestRun(runs, 'evidence_analysis');
  const given = (analysis?.attempts.filter(a => a.status === 'completed' && a.is_complete).at(-1) ?? analysis?.attempts.at(-1));
  const pending = allFindings.filter(x => x.human_review_status === 'pending').length;
  const confirmed = allFindings.filter(x => x.human_review_status === 'confirmed').length;
  const rejected = allFindings.filter(x => x.human_review_status === 'rejected').length;
  const halted = ['closed', 'cancelled'].includes(inv.status);
  const showSource = (id: string) => { setSource(id); setTab('source'); setOpenFinding(null); };
  const detail = sorted.find(x => x.id === openFinding);

  async function run(label: string, action: () => Promise<WorkflowExecution>) {
    setBusy(true);
    setNotice(undefined);
    try {
      const execution = await action();
      const last = execution.attempts.at(-1);
      const ok = execution.status === 'completed' && last?.is_complete;
      setNotice(ok
        ? {status: 'success', title: `${WORKFLOW[execution.workflow_name]} completed`, description: last?.provider === 'mock' ? 'Produced by deterministic rules (mock provider), not an AI model.' : undefined}
        : {status: 'warning', title: `${WORKFLOW[execution.workflow_name]}: ${execution.status === 'completed' ? 'output incomplete' : execution.status}`, description: last?.error_message ?? undefined});
    } catch (err) {
      setNotice({status: 'error', title: `${label} could not start`, description: (err as Error).message});
    } finally {
      setBusy(false);
      reloadAll();
    }
  }

  // The view reloads from the server after a decision: status, gate and history all come from persisted records.
  function decided({code, decision}: DecisionTarget) {
    setDeciding(null);
    setNotice({status: 'success', title: `${code}: ${DECISION_DONE[decision]}`,
      description: 'Recorded with your reason in the decision and audit history. The stages below reflect what it unlocks.'});
    reloadAll();
  }

  function act(a: NextAction) {
    const reason = 'Retried from the workbench';
    if (a === 'run_analysis') return run(actionLabel(a), () => api.startWorkflow(inv.id, 'evidence_analysis'));
    if (a === 'run_history') return run(actionLabel(a), () => api.startWorkflow(inv.id, 'historical_intelligence'));
    if (a === 'retry_analysis') return run(actionLabel(a), () => api.retryExecution(analysis!.id, reason));
    if (a === 'run_actions') return run(actionLabel(a), () => api.startWorkflow(inv.id, 'corrective_action'));
    if (a === 'retry_actions') return run(actionLabel(a), () => api.retryExecution(latestRun(runs, 'corrective_action')!.id, reason));
    if (a === 'retry_history') return run(actionLabel(a), () => api.retryExecution(latestRun(runs, 'historical_intelligence')!.id, reason));
    if (a === 'run_verification') return run(actionLabel(a), () => api.startWorkflow(inv.id, 'verification'));
    if (a === 'retry_verification') return run(actionLabel(a), () => api.retryExecution(latestRun(runs, 'verification')!.id, reason));
    setDialog(a === 'decide_closure' ? 'closure' : 'resume');
  }

  const loading = <p className="empty">Loading…</p>;
  const tabCount: Partial<Record<TabKey, number | undefined>> = {
    explorer: given ? (given.input.evidence_item_ids as string[] | undefined)?.length : sources.data && evidence.length,
    compare: history.data?.comparisons.length,
  };

  return (
    <>
      <header className="wb-head">
        <div className="wb-top">
          <div>
            <p className="eyebrow">Investigation {inv.reference} · {f?.name ?? 'Facility unavailable'} · {inv.supervision_period}</p>
            <h1 className="wb-title">{titleOf(inv.objective)}</h1>
            <p className="lede">{f?.name ?? 'Facility unavailable'} · {f?.lga_name ? `${f.lga_name} LGA` : 'LGA unavailable'} · opened {formatDate(inv.opened_at)}</p>
          </div>
          <div className="wb-badges">
            <Badge label={STATUS[inv.status].label} variant={STATUS[inv.status].variant} />
            <Badge label="Priority not recorded" variant="neutral" />
            {isReady && plan.next?.action && (
              <Button label={actionLabel(plan.next.action)} variant="primary" size="sm" isLoading={busy} isDisabled={busy} onClick={() => act(plan.next!.action!)} />
            )}
            <Button label="View report" size="sm" variant="secondary" href={`/investigations/${inv.id}/report`} />
            {canRun && inv.status === 'closed' && (
              <Button label="Rerun investigation" size="sm" variant="secondary" isLoading={busy} isDisabled={busy}
                tooltip="Start a new investigation with the same question and records. This one stays as it is."
                onClick={async () => {
                  setBusy(true);
                  try {
                    const created = await api.rerunInvestigation(inv.id, `Rerun of ${inv.reference} from the workbench`);
                    navigate(`/investigations/${created.id}`);
                  } catch (e) {
                    setNotice({status: 'error', title: 'Could not start the rerun', description: (e as Error).message});
                  } finally {
                    setBusy(false);
                  }
                }} />
            )}
          </div>
        </div>
        {titleOf(inv.objective) !== inv.objective.replace(/[.]$/, '') && <p className="wb-objective"><b>Investigation objective:</b> {inv.objective}</p>}
        {isReady && plan.next && (
          <div className="wb-next" role="region" aria-label="Next recommended step">
            <p><b>Next recommended step:</b> {plan.next.text}</p>
            {!!plan.next.blockers?.length && <p><b>Outstanding:</b> {plan.next.blockers.join(' · ')}</p>}
            {plan.next.optional && <p><b>Optional:</b> {plan.next.optional}</p>}
            {plan.next.link && (plan.next.link.href.startsWith('#')
              ? <a href={plan.next.link.href}>{plan.next.link.label} →</a>
              : <Link to={plan.next.link.href}>{plan.next.link.label} →</Link>)}
          </div>
        )}
        {isReady && plan.warnings.map(w => <div key={w} className="wb-banner"><Banner status="warning" title="Records do not agree" description={w} /></div>)}
        {notice && <div className="wb-banner"><Banner status={notice.status} title={notice.title} description={notice.description} isDismissable onDismiss={() => setNotice(undefined)} /></div>}
        <div className="wb-facts">
          <div className="wb-fact"><small>Issue classification</small><b>{findings.data ? (allFindings.length ? classificationSummary(allFindings) : 'Not classified until analysis finds something') : '…'}</b></div>
          <div className="wb-fact"><small>Assigned reviewer</small><b>Not recorded in this build</b></div>
          <div className="wb-fact"><small>Evidence records</small><b>{inv.source_document_ids.length} linked{sources.data ? ` · ${evidence.length} passages` : ''}</b></div>
          <div className="wb-fact"><small>Human review</small><b>{findings.data ? (allFindings.length ? `${pending} pending · ${confirmed} confirmed · ${rejected} rejected` : 'Nothing to review yet') : '…'}</b></div>
          <div className="wb-fact"><small>Workflow progress</small><b>{isReady ? `${plan.done} of ${plan.total} stages` : '…'}</b></div>
        </div>
        {extraction.data && (
          <ExtractionPanel inv={inv} data={extraction.data} canRun={canRun && !halted} onInspect={showSource}
            onChanged={message => { setNotice({status: 'success', title: message}); reloadAll(); }} />
        )}
        <div className="wb-controls">
          <details className="wb-runs">
            <summary>Execution history · {executions.data ? `${runs.length} run${runs.length === 1 ? '' : 's'}` : 'loading'}</summary>
            <RunHistory executions={runs} />
          </details>
          {canRun && !halted && (
            <div className="wb-badges">
              {inv.status === 'paused'
                ? <Button label="Resume" size="sm" variant="secondary" onClick={() => setDialog('resume')} />
                : <Button label="Pause" size="sm" variant="secondary" onClick={() => setDialog('pause')} />}
              {inv.status === 'closure_review' && <Button label="Closure decision" size="sm" variant="secondary" onClick={() => setDialog('closure')} />}
              <Button label="Cancel investigation" size="sm" variant="ghost" onClick={() => setDialog('cancel')} />
            </div>
          )}
        </div>
      </header>

      <div className="wb-layout">
        <ContextPanel inv={inv} facility={f} documents={documents} others={(others.data ?? []).filter(o => o.id !== inv.id)} findings={allFindings}
          shownKinds={shownKinds} onToggleKind={k => setShownKinds(s => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; })} />
        <section className="panel canvas-panel" aria-label="Evidence views">
          <div className="tabbar" role="tablist" aria-label="Evidence views">
            {TABS.map(([t, label]) => (
              <button key={t} type="button" role="tab" id={`tab-${t}`} aria-controls="wb-canvas" aria-selected={tab === t} className="plain-btn tab" onClick={() => setTab(t)}>
                {label}{tabCount[t] !== undefined && <em>{tabCount[t]}</em>}
              </button>
            ))}
          </div>
          <div className="canvas-body" id="wb-canvas" role="tabpanel" aria-labelledby={`tab-${tab}`}>
            {tab === 'graph' && (findings.data && sources.data && history.data
              ? <EvidenceGraph graph={buildGraph({inv, facility: f, documents, evidence: evidenceById, findings: visible, comparisons, cases: history.data.cases})}
                onSource={showSource} onFinding={setOpenFinding} /> : loading)}
            {tab === 'timeline' && (timeline.data ? <TimelineView events={timeline.data} /> : loading)}
            {tab === 'explorer' && (sources.data && executions.data
              ? <EvidenceExplorer attemptInput={given?.input.evidence_item_ids as string[] | undefined} attemptNumber={given?.attempt_number}
                items={evidenceById} findings={sorted} documents={documents} facility={f} onSource={showSource} /> : loading)}
            {tab === 'source' && (sources.data
              ? <SourceViewer evidenceId={source} documents={documents} evidence={evidence} findings={sorted} inv={inv} onSelect={setSource} onFinding={setOpenFinding} /> : loading)}
            {tab === 'compare' && (history.data
              ? <HistoryView inv={inv} facility={f} comparisons={comparisons} cases={history.data.cases} findings={sorted}
                historyRan={!!latestRun(runs, 'historical_intelligence')} /> : loading)}
            {[findings, sources, history, timeline, executions].some(s => s.error) && (
              <Banner status="error" title="Some records could not be loaded" description={[findings, sources, history, timeline, executions].find(s => s.error)!.error!.message}
                endContent={<Button label="Try again" size="sm" onClick={reloadAll} />} />
            )}
          </div>
        </section>
        <AgentPanel stages={plan.stages} done={plan.done} total={plan.total} status={STATUS[inv.status].label}
          next={isReady ? plan.next : null} busy={busy} onAction={act} />
      </div>

      <section className="card" aria-label="Investigation findings" id="findings">
        <CardHead title="Investigation findings"
          sub={`${allFindings.length} classified finding${allFindings.length === 1 ? '' : 's'} from the latest complete analysis · every finding links to evidence${visible.length < sorted.length ? ` · ${visible.length} shown` : ''}`}
          aside={
            <div className="wb-badges">
              {runState(latestRun(runs, 'corrective_action')) === 'completed'
                ? <Button label="Review draft actions" size="sm" variant="secondary" href={`/actions?investigation=${inv.id}`} />
                : <Button label="Review draft actions" size="sm" variant="secondary" isDisabled tooltip="No drafts yet. They are generated after historical comparison" />}
            </div>
          } />
        <Loaded state={findings} label="findings" isEmpty={x => x.length === 0}
          empty={{title: 'No findings yet', description: 'Run evidence analysis once source records are linked.'}}>
          {() => (
            <>
              <ReviewBanner findings={allFindings} inv={inv} role={me.role} />
              <div className="finding-grid">
                {visible.map(x => (
                  <FindingCard key={x.id} finding={x} code={findingCode(sorted, x)} onOpen={() => setOpenFinding(x.id)} onSource={showSource}
                    controls={<ReviewControls finding={x} inv={inv} role={me.role} code={findingCode(sorted, x)} onDecide={setDeciding} />} />
                ))}
              </div>
            </>
          )}
        </Loaded>
      </section>
      <FindingDetail finding={detail} code={detail ? findingCode(sorted, detail) : ''} onClose={() => setOpenFinding(null)} onSource={showSource}
        review={detail && (
          <>
            <DecisionHistory finding={detail} />
            <div className="lc-finding-actions">
              <ReviewControls finding={detail} inv={inv} role={me.role} code={findingCode(sorted, detail)} onDecide={setDeciding} />
            </div>
          </>
        )} />
      <DecisionDialog target={deciding} onClose={() => setDeciding(null)} onDone={decided} />
      <LifecycleDialog kind={dialog} inv={inv} onClose={() => setDialog(null)} onDone={reloadAll} />
    </>
  );
}

const DECISION_DONE = {confirm: 'finding confirmed', reject: 'finding rejected', request_more_evidence: 'more evidence requested'} as const;

const DIALOG: Record<Lifecycle, {title: string; text: string; confirm: string}> = {
  pause: {title: 'Pause this investigation', text: 'Running attempts are cancelled and kept in the history. No workflow can run until it is resumed.', confirm: 'Pause'},
  resume: {title: 'Resume this investigation', text: 'It returns to the stage it was paused in.', confirm: 'Resume'},
  cancel: {title: 'Cancel this investigation', text: 'Cancelling is final: the investigation and its history are kept, but nothing more can run.', confirm: 'Cancel investigation'},
  closure: {title: 'Closure decision', text: 'Close the investigation with an outcome, or keep it open for more action. The backend checks that approved actions have accepted verification.', confirm: 'Record decision'},
};

function LifecycleDialog({kind, inv, onClose, onDone}: {kind: Lifecycle | null; inv: Investigation; onClose: () => void; onDone: () => void}) {
  const [reason, setReason] = useState('');
  const [decision, setDecision] = useState<'close' | 'keep_open'>('close');
  const [outcome, setOutcome] = useState('resolved');
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const d = kind && DIALOG[kind];
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!kind || !reason.trim()) { setError('A reason is required; it is recorded in the audit history.'); return; }
    setSaving(true);
    setError(undefined);
    try {
      if (kind === 'closure') await api.closure(inv.id, {decision, outcome: decision === 'close' ? outcome : undefined, rationale: reason.trim()});
      else await api[kind](inv.id, reason.trim());
      setReason('');
      onClose();
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog isOpen={!!kind} onOpenChange={o => !o && onClose()} purpose="form" width={440} padding={5}>
      {d && (
        <form className="lc-dialog" onSubmit={submit} noValidate>
          <h2>{d.title}</h2>
          <p className="muted">{d.text}</p>
          {kind === 'closure' && (
            <>
              <label className="field"><span className="field-label">Decision</span>
                <select className="select" value={decision} onChange={e => setDecision(e.target.value as 'close' | 'keep_open')}>
                  <option value="close">Close the investigation</option><option value="keep_open">Keep it open</option>
                </select></label>
              {decision === 'close' && (
                <label className="field"><span className="field-label">Outcome</span>
                  <select className="select" value={outcome} onChange={e => setOutcome(e.target.value)}>
                    {['resolved', 'partially_resolved', 'unresolved', 'insufficient_evidence', 'no_action_required'].map(o => <option key={o} value={o}>{o.replace(/_/g, ' ')}</option>)}
                  </select></label>
              )}
            </>
          )}
          <label className="field"><span className="field-label">{kind === 'closure' ? 'Rationale' : 'Reason'} <em>Required</em></span>
            <textarea className="input" rows={3} value={reason} onChange={e => setReason(e.target.value)} aria-invalid={!!error && !reason.trim()} autoFocus /></label>
          {error && <p className="field-error" role="alert">{error}</p>}
          <div className="lc-dialog-actions">
            <Button label="Back" variant="secondary" onClick={onClose} />
            <Button label={d.confirm} type="submit" variant={kind === 'cancel' ? 'destructive' : 'primary'} isLoading={saving} />
          </div>
        </form>
      )}
    </Dialog>
  );
}
