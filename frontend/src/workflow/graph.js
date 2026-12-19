import { MarkerType } from '@xyflow/react'

export const EDGE_STYLE = {
  animated: true,
  style: { stroke: '#3b82f6', strokeWidth: 2 },
  markerEnd: { type: MarkerType.ArrowClosed, color: '#3b82f6' },
}

// Ids end up in database field paths on the server: letters, digits, _ and - only
export const newId = () => `n_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

// Add what the renderer needs (handles, colours) from the catalog. Nothing here is persisted.
export function makeNode({ id = newId(), nodeType, position, config }, catalogByType) {
  const def = catalogByType[nodeType]
  return {
    id,
    type: 'calliq',
    position,
    data: {
      nodeType,
      label: def?.label || nodeType,
      config: config ?? { ...(def?.defaultConfig || {}) },
      category: def?.category || 'action',
      outputs: def?.outputs || ['out'],
      hasInput: (def?.inputs ?? 1) > 0,
      unknown: !def,
    },
  }
}

// What gets saved: structure and configuration only, never runtime or display state
export function toStored(nodes, edges) {
  return {
    nodes: nodes.map((n) => ({
      id: n.id, type: 'calliq', position: { x: Math.round(n.position.x), y: Math.round(n.position.y) },
      data: { nodeType: n.data.nodeType, label: n.data.label, config: n.data.config },
    })),
    edges: edges.map((e) => ({ id: e.id, source: e.source, target: e.target, ...(e.sourceHandle ? { sourceHandle: e.sourceHandle } : {}) })),
  }
}

export function fromStored(stored, catalogByType) {
  const nodes = (stored.nodes || []).map((n) =>
    makeNode({ id: n.id, nodeType: n.data?.nodeType, position: n.position || { x: 0, y: 0 }, config: n.data?.config }, catalogByType))
  const edges = (stored.edges || []).map((e) => ({ ...e, ...EDGE_STYLE }))
  return { nodes, edges }
}

export function downloadJson(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = filename
  a.click()
  URL.revokeObjectURL(a.href)
}

export async function readJsonFile(file) {
  const parsed = JSON.parse(await file.text())
  if (!Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) throw new Error('This file is not a CallIQ workflow')
  return parsed
}
