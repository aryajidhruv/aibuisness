import '../workflow/workflow.css'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ReactFlow, MiniMap, Controls, Background, useNodesState, useEdgesState, addEdge } from '@xyflow/react'
import '@xyflow/react/dist/style.css'

import CalliqNode from '../workflow/CalliqNode'
import Palette from '../workflow/Palette'
import ScriptModal from '../workflow/ScriptModal'
import { emptyScript, withDefaults } from '../workflow/script'
import ConfigPanel from '../workflow/ConfigPanel'
import RunPanel from '../workflow/RunPanel'
import * as api from '../workflow/api'
import { EDGE_STYLE, downloadJson, fromStored, makeNode, readJsonFile, toStored } from '../workflow/graph'

const nodeTypes = { calliq: CalliqNode }
const btn = { background: 'rgba(255,255,255,0.05)', border: '1px solid var(--rule)', color: 'var(--ghost)', padding: '6px 14px', borderRadius: 0, cursor: 'pointer', fontSize: 12 }
const snippet = (s, n = 28) => (s ? (s.length > n ? `${s.slice(0, n)}…` : s) : null)

// Short description of a node's settings, shown under its title on the canvas
function subtitleFor(data) {
  const c = data.config || {}
  switch (data.nodeType) {
    case 'upload_list': return c.fileName ? `📁 ${c.fileName}` : 'Latest upload'
    case 'voice_call': return 'Uses the workflow script'
    case 'send_sms': return snippet(c.template) || 'Default message'
    case 'score_filter': return `high ≥${c.highMin ?? 60} · mid ≥${c.midMin ?? 31}`
    case 'interested_filter': return `interested ≥ ${c.minScore ?? 60}`
    case 'if_else': return c.condition === 'score' ? `score ≥ ${c.minScore ?? 60}` : 'call connected?'
    default: return null
  }
}

export default function WorkflowPage({ navigate }) {
  const [catalog, setCatalog] = useState([])
  const [loadingEditor, setLoadingEditor] = useState(true) // shimmer in the node library until the catalog arrives
  const [workflows, setWorkflows] = useState([])
  const [workflowId, setWorkflowId] = useState(null)
  const [name, setName] = useState('My Campaign Workflow')
  const [nodes, setNodes, onNodesChange] = useNodesState([])
  const [edges, setEdges, onEdgesChange] = useEdgesState([])
  const [selectedId, setSelectedId] = useState(null)
  const [dirty, setDirty] = useState(false)
  const [run, setRun] = useState(null)
  const [stopping, setStopping] = useState(false) // Stop pressed, waiting for the worker to hang up
  const [nodeErrors, setNodeErrors] = useState({})
  const [notice, setNotice] = useState(null)
  const [busy, setBusy] = useState(false)
  const [script, setScript] = useState(emptyScript)
  const [scriptOpen, setScriptOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false) // phones: the node library is a slide-over
  const [scriptCheck, setScriptCheck] = useState(null) // { ready, errors } from the server, null while checking
  const [rf, setRf] = useState(null)
  const fileInput = useRef(null)

  const catalogByType = useMemo(() => Object.fromEntries(catalog.map((n) => [n.type, n])), [catalog])
  const running = run && (run.status === 'queued' || run.status === 'running')

  const say = useCallback((text, kind = 'info') => {
    setNotice({ text, kind })
    setTimeout(() => setNotice((n) => (n?.text === text ? null : n)), 5000)
  }, [])

  // ---- initial load ----
  useEffect(() => {
    (async () => {
      try {
        const [cat, list] = await Promise.all([api.fetchCatalog(), api.listWorkflows()])
        setCatalog(cat)
        setWorkflows(list)
      } catch (err) {
        say(`Could not load the editor: ${api.messageOf(err)}`, 'error')
      } finally {
        setLoadingEditor(false)
      }
    })()
  }, [say])

  // ---- follow a run until it finishes ----
  useEffect(() => {
    if (!running) return undefined
    const timer = setInterval(async () => {
      try { setRun(await api.getRun(run.id)) } catch (err) { say(api.messageOf(err), 'error') }
    }, 1500)
    return () => clearInterval(timer)
  }, [running, run?.id, say])
  useEffect(() => { if (!running) setStopping(false) }, [running])

  // ---- what each node shows: settings summary, validation error, live run state ----
  const stepStatus = useMemo(() => Object.fromEntries((run?.steps || []).map((s) => [s.nodeId, s.status])), [run])
  const stepCount = useMemo(() => Object.fromEntries((run?.steps || []).map((s) => [s.nodeId, s.input?.count])), [run])
  const displayNodes = useMemo(() => nodes.map((n) => ({
    ...n,
    data: { ...n.data, subtitle: subtitleFor(n.data), error: nodeErrors[n.id], runStatus: run ? stepStatus[n.id] === 'pending' ? undefined : stepStatus[n.id] : undefined, runCount: run ? stepCount[n.id] : undefined },
  })), [nodes, nodeErrors, stepStatus, stepCount, run])

  // An edge turns accent once the step it leaves has finished
  const displayEdges = useMemo(() => edges.map((e) => (stepStatus[e.source] === 'completed' ? { ...e, className: 'wf-live' } : e)), [edges, stepStatus])

  const selected = nodes.find((n) => n.id === selectedId)

  // ---- editing ----
  const handleNodesChange = (changes) => {
    onNodesChange(changes)
    if (changes.some((c) => c.type === 'remove' || c.type === 'add' || (c.type === 'position' && c.dragging === false))) setDirty(true)
  }
  const handleEdgesChange = (changes) => {
    onEdgesChange(changes)
    if (changes.some((c) => c.type === 'remove' || c.type === 'add')) setDirty(true)
  }
  const onConnect = useCallback((params) => { setEdges((eds) => addEdge({ ...params, ...EDGE_STYLE }, eds)); setDirty(true) }, [setEdges])

  // The server decides whether the script is complete (single source of truth); re-check shortly after each edit
  useEffect(() => {
    setScriptCheck(null)
    let cancelled = false
    const t = setTimeout(async () => {
      try { const r = await api.validateScript(script); if (!cancelled) setScriptCheck({ ready: r.ready, errors: r.errors }) }
      catch { if (!cancelled) setScriptCheck({ ready: false, errors: [{ message: 'Could not check the script' }] }) }
    }, 350)
    return () => { cancelled = true; clearTimeout(t) }
  }, [script])

  const addNode = (nodeType, position) => {
    if (nodeType === 'upload_list' && nodes.some((n) => n.data.nodeType === 'upload_list')) return say('A workflow has one starting node.', 'error')
    const offset = nodes.length * 24
    setNodes((nds) => nds.concat(makeNode({ nodeType, position: position || { x: 260 + offset, y: 160 + offset } }, catalogByType)))
    setDirty(true)
  }
  const onDrop = (e) => {
    e.preventDefault()
    const type = e.dataTransfer.getData('nodeType')
    if (type && rf) addNode(type, rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }))
  }
  const applyConfig = (id, config) => {
    setNodes((nds) => nds.map((n) => (n.id === id ? { ...n, data: { ...n.data, config } } : n)))
    setNodeErrors((errs) => { const { [id]: _removed, ...rest } = errs; return rest })
    setDirty(true)
  }
  const deleteNode = (id) => {
    setNodes((nds) => nds.filter((n) => n.id !== id))
    setEdges((eds) => eds.filter((e) => e.source !== id && e.target !== id))
    setSelectedId(null)
    setDirty(true)
  }

  // ---- load / save / import / export ----
  const resetCanvas = (graph, newName, id, newScript) => {
    setNodes(graph.nodes); setEdges(graph.edges); setName(newName); setWorkflowId(id)
    setScript(withDefaults(newScript))
    setSelectedId(null); setRun(null); setNodeErrors({}); setDirty(false)
  }

  const openWorkflow = async (id) => {
    if (dirty && !window.confirm('You have unsaved changes. Discard them?')) return
    if (!id) return resetCanvas({ nodes: [], edges: [] }, 'My Campaign Workflow', null)
    try {
      const wf = await api.getWorkflow(id)
      resetCanvas(fromStored(wf, catalogByType), wf.name, wf.id, wf.script)
    } catch (err) { say(api.messageOf(err), 'error') }
  }

  const save = async () => {
    setBusy(true)
    try {
      const body = { name, ...toStored(nodes, edges), script }
      const wf = workflowId ? await api.updateWorkflow(workflowId, body) : await api.createWorkflow(body)
      setWorkflowId(wf.id)
      setDirty(false)
      setWorkflows(await api.listWorkflows())
      say('Saved ✓')
      return wf.id
    } catch (err) {
      say(`Save failed: ${api.messageOf(err)}`, 'error')
      return null
    } finally { setBusy(false) }
  }

  const remove = async () => {
    if (!workflowId || !window.confirm(`Delete "${name}"? This cannot be undone.`)) return
    try {
      await api.deleteWorkflow(workflowId)
      setWorkflows(await api.listWorkflows())
      resetCanvas({ nodes: [], edges: [] }, 'My Campaign Workflow', null)
    } catch (err) { say(api.messageOf(err), 'error') }
  }

  const exportJson = () => downloadJson(`${name.replace(/[^\w-]+/g, '_') || 'workflow'}.json`, { name, ...toStored(nodes, edges), script })
  const importJson = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const data = await readJsonFile(file)
      resetCanvas(fromStored(data, catalogByType), data.name || file.name.replace(/\.json$/, ''), null, data.script)
      setDirty(true)
      say('Imported. Save to keep it.')
    } catch (err) { say(`Import failed: ${err.message}`, 'error') }
  }

  // ---- run ----
  // Stop the running calls. The server hangs up live calls and un-queues the rest; the run then turns "Stopped".
  const stopRun = async () => {
    if (!run?.id || stopping) return
    setStopping(true)
    try {
      await api.cancelRun(run.id)
      say('Stopping the run…')
    } catch (err) {
      if (err.response?.status !== 409) say(api.messageOf(err), 'error') // 409 = it had just finished
    }
  }

  const runWorkflow = async () => {
    if (!scriptCheck?.ready) { setScriptOpen(true); return }
    setNodeErrors({})
    let id = workflowId
    if (!id || dirty) id = await save()
    if (!id) return
    try {
      const runId = await api.startRun(id)
      setRun({ id: runId, status: 'queued', steps: [] })
    } catch (err) {
      const data = err.response?.data
      if (data?.code === 'SCRIPT_REQUIRED') {
        say(data.message, 'error'); setScriptOpen(true)
      } else if (err.response?.status === 400 && data?.errors) {
        setNodeErrors(Object.fromEntries(data.errors.filter((x) => x.nodeId).map((x) => [x.nodeId, x.message])))
        say(data.errors.map((x) => x.message).join(' · '), 'error')
      } else if (err.response?.status === 409 && data?.details?.runId) {
        setRun({ id: data.details.runId, status: 'running', steps: [] })
        say('This workflow is already running. Following that run.')
      } else say(api.messageOf(err), 'error')
    }
  }

  return (
    <div className="wf-root" style={{ display: 'flex', height: '100vh', backgroundColor: 'var(--bg)', color: 'var(--text)', fontFamily: 'Inter, sans-serif', overflow: 'hidden', flexDirection: 'column' }}>
      {/* ---- toolbar ---- */}
      <div className="wf-toolbar" style={{ height: 56, background: 'var(--bg)', borderBottom: '1px solid var(--mute)', display: 'flex', alignItems: 'center', padding: '0 16px', gap: 12, flexShrink: 0 }}>
        <button className="wf-plain" aria-label="Back to dashboard" onClick={() => navigate('dashboard')} style={{ background: 'none', border: 'none', color: 'var(--ghost)', cursor: 'pointer', fontSize: 18 }}>←</button>
        <button className="wf-plain" onClick={() => navigate('dashboard')} style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: 0, fontWeight: 900, fontSize: 15 }}>CallIQ</button>
        <div style={{ width: 1, height: 20, background: 'rgba(255,255,255,0.08)' }} />

        <button type="button" className="wf-nodes-btn" onClick={() => setPaletteOpen((o) => !o)} aria-expanded={paletteOpen}>＋ Nodes</button>
        <select value={workflowId || ''} onChange={(e) => openWorkflow(e.target.value)} style={{ ...btn, maxWidth: 170 }}>
          <option value="">＋ New workflow</option>
          {workflows.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
        </select>
        <input value={name} onChange={(e) => { setName(e.target.value); setDirty(true) }} style={{ background: 'none', border: 'none', color: 'var(--text)', fontSize: 14, fontWeight: 600, outline: 'none', width: 220 }} />
        {dirty && <span style={{ fontSize: 10, color: '#fbbf24' }}>● unsaved</span>}

        <div className="wf-actions" style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
          <input ref={fileInput} type="file" accept="application/json,.json" onChange={importJson} style={{ display: 'none' }} />
          <span data-testid="script-chip" title={scriptCheck?.ready ? 'The script is complete' : (scriptCheck?.errors?.[0]?.message || 'Checking the script…')}
            style={{ fontSize: 11, fontWeight: 700, padding: '4px 10px', borderRadius: 0, background: scriptCheck?.ready ? 'var(--accent)' : 'transparent', color: scriptCheck?.ready ? '#fff' : scriptCheck ? '#ff6b5e' : 'var(--ghost)', boxShadow: scriptCheck?.ready ? 'none' : `inset 0 0 0 1px ${scriptCheck ? '#ff6b5e' : 'var(--rule)'}`, fontFamily: 'var(--mono)', textTransform: 'uppercase', letterSpacing: '.04em' }}>
            {scriptCheck?.ready ? 'Script: Ready' : scriptCheck ? 'Script: Missing' : 'Script: …'}
          </span>
          <button style={{ ...btn, color: '#c4b5fd', borderColor: 'rgba(139,92,246,0.4)' }} onClick={() => setScriptOpen(true)}>{scriptCheck?.ready ? '📝 Edit Script' : '📝 Add Script'}</button>
          <button style={btn} onClick={() => fileInput.current?.click()} title="Import a workflow from a JSON file">↑ Upload</button>
          <button style={btn} onClick={exportJson} disabled={nodes.length === 0} title="Download this workflow as JSON">↓ Download</button>
          {workflowId && <button style={btn} onClick={remove}>🗑</button>}
          <button style={btn} onClick={save} disabled={busy}>💾 Save</button>
          {running && (
            <button onClick={stopRun} disabled={stopping} className="ds-pill" style={{ padding: '9px 18px', background: '#dc2626', color: '#fff' }} title="Hang up the calls in progress and stop this run">
              {stopping ? 'Stopping…' : '■ Stop'}
            </button>
          )}
          <button onClick={runWorkflow} disabled={running || busy || !scriptCheck?.ready} className="ds-pill" style={{ padding: '9px 22px' }}
            title={scriptCheck?.ready ? 'Run the workflow' : `Add a valid script first: ${scriptCheck?.errors?.[0]?.message || 'checking the script…'}`}>
            {running ? '⏳ Running…' : '▶ Run'}
          </button>
        </div>
      </div>

      {notice && (
        <div style={{ background: notice.kind === 'error' ? 'rgba(239,68,68,0.12)' : 'rgba(59,130,246,0.12)', color: notice.kind === 'error' ? '#fca5a5' : '#93c5fd', fontSize: 12, padding: '6px 16px', borderBottom: '1px solid var(--mute)' }}>{notice.text}</div>
      )}

      <div className="wf-body" style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>
        <Palette catalog={catalog} loading={loadingEditor} open={paletteOpen} onClose={() => setPaletteOpen(false)} onAdd={(type) => { addNode(type); setPaletteOpen(false) }} />

        <div style={{ flex: 1, position: 'relative' }}>
          <RunPanel run={run} onClose={() => !running && setRun(null)} />
          {nodes.length === 0 && (
            <div style={{ position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%, -50%)', textAlign: 'center', color: 'var(--ghost)', zIndex: 5, pointerEvents: 'none' }}>
              <div style={{ fontSize: 40, marginBottom: 12 }}>⚡</div>
              <div style={{ fontSize: 16, fontWeight: 'bold', color: 'var(--ghost)' }}>Add nodes from the node library</div>
              <div style={{ fontSize: 12, marginTop: 6 }}>Start with "Upload List", then add a Voice Call</div>
            </div>
          )}
          <ReactFlow
            nodes={displayNodes} edges={displayEdges} nodeTypes={nodeTypes}
            onNodesChange={handleNodesChange} onEdgesChange={handleEdgesChange} onConnect={onConnect}
            onInit={setRf} onDrop={onDrop} onDragOver={(e) => e.preventDefault()}
            onNodeClick={(_, n) => setSelectedId(n.id)} onPaneClick={() => setSelectedId(null)}
            deleteKeyCode={['Backspace', 'Delete']} fitView
          >
            <Controls style={{ background: 'var(--bg)', border: '1px solid #334155' }} showInteractive={false} />
            <MiniMap style={{ background: 'var(--bg)', border: '1px solid #1e293b' }} nodeColor={() => '#1e293b'} maskColor="rgba(0,0,0,0.5)" />
            <Background color="var(--rule)" gap={24} size={1} />
          </ReactFlow>
        </div>

        {selected ? (
          <ConfigPanel key={selected.id} node={selected} def={catalogByType[selected.data.nodeType]} onApply={applyConfig} onClose={() => setSelectedId(null)} onDelete={deleteNode} />
        ) : (
          <div className="wf-hint" style={{ width: 290, background: 'var(--bg)', borderLeft: '1px solid var(--mute)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ghost)', fontSize: 13, textAlign: 'center', padding: 20 }}>
            Click a node on the canvas to configure it
          </div>
        )}
      </div>
      {scriptOpen && <ScriptModal script={script} onChange={(s) => { setScript(s); setDirty(true) }} validation={scriptCheck} onClose={() => setScriptOpen(false)} />}
    </div>
  )
}
