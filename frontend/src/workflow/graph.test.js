import { describe, expect, it } from 'vitest'
import catalog from './__fixtures__/catalog.json'
import { fromStored, makeNode, toStored } from './graph'

const byType = Object.fromEntries(catalog.map((n) => [n.type, n]))

describe('graph helpers', () => {
  it('makeNode takes handles and default config from the catalog', () => {
    const n = makeNode({ nodeType: 'score_filter', position: { x: 1, y: 2 } }, byType)
    expect(n.data.outputs).toEqual(['high', 'mid', 'low'])
    expect(n.data.config).toEqual({ highMin: 60, midMin: 31 })
    expect(n.data.hasInput).toBe(true)
    expect(makeNode({ nodeType: 'upload_list', position: { x: 0, y: 0 } }, byType).data.hasInput).toBe(false)
  })

  it('generated ids are safe to use as database field paths', () => {
    for (let i = 0; i < 50; i += 1) expect(makeNode({ nodeType: 'send_sms', position: { x: 0, y: 0 } }, byType).id).toMatch(/^[\w-]{1,64}$/)
  })

  it('toStored keeps structure and config but strips display and runtime state', () => {
    const n = makeNode({ id: 'a', nodeType: 'voice_call', position: { x: 10.7, y: 3.2 }, config: { language: 'English' } }, byType)
    n.data.runStatus = 'running'; n.data.error = 'x'; n.data.subtitle = 'y'; n.selected = true
    const { nodes } = toStored([n], [])
    expect(nodes[0]).toEqual({ id: 'a', type: 'calliq', position: { x: 11, y: 3 }, data: { nodeType: 'voice_call', label: 'Voice Call', config: { language: 'English' } } })
  })

  it('round-trips a graph without losing nodes, edges or handles', () => {
    const stored = {
      nodes: [
        { id: 'f', type: 'calliq', position: { x: 0, y: 0 }, data: { nodeType: 'score_filter', label: 'Score Filter', config: { highMin: 70, midMin: 40 } } },
        { id: 's', type: 'calliq', position: { x: 5, y: 5 }, data: { nodeType: 'send_sms', label: 'Send SMS', config: {} } },
      ],
      edges: [{ id: 'e1', source: 'f', target: 's', sourceHandle: 'mid' }],
    }
    const graph = fromStored(stored, byType)
    expect(toStored(graph.nodes, graph.edges)).toEqual(stored)
  })

  it('an unknown node type is kept (not dropped) and flagged', () => {
    const { nodes } = fromStored({ nodes: [{ id: 'x', position: { x: 0, y: 0 }, data: { nodeType: 'teleport', config: { a: 1 } } }], edges: [] }, byType)
    expect(nodes).toHaveLength(1)
    expect(nodes[0].data.unknown).toBe(true)
    expect(nodes[0].data.config).toEqual({ a: 1 })
  })
})
