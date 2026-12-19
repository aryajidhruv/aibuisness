const test = require('node:test');
const assert = require('node:assert/strict');
const { compileGraph } = require('../services/workflow/compile');

const node = (id, nodeType, config = {}) => ({ id, type: 'calliq', position: { x: 0, y: 0 }, data: { nodeType, label: nodeType, config } });
const edge = (source, target, sourceHandle) => ({ id: `${source}-${target}`, source, target, ...(sourceHandle && { sourceHandle }) });

// The graph from the product spec: call -> score -> split by score -> act
const full = () => ({
  nodes: [node('up', 'upload_list'), node('call', 'voice_call'), node('score', 'score_lead'), node('filter', 'score_filter'),
    node('fu', 'schedule_follow_up'), node('sms', 'send_sms'), node('ni', 'not_interested')],
  edges: [edge('up', 'call'), edge('call', 'score'), edge('score', 'filter'), edge('filter', 'fu', 'high'), edge('filter', 'sms', 'mid'), edge('filter', 'ni', 'low')],
});
const messages = (r) => r.errors.map((e) => e.message).join(' | ');

test('compiles the full spec workflow into a valid execution order', () => {
  const r = compileGraph(full());
  assert.equal(r.ok, true);
  assert.deepEqual(r.order.slice(0, 4), ['up', 'call', 'score', 'filter']);
  assert.equal(r.order.length, 7);
  assert.deepEqual(r.incoming.get('fu'), [{ from: 'filter', handle: 'high' }]);
});

test('order respects dependencies even when nodes are listed backwards', () => {
  const g = full();
  g.nodes.reverse();
  const r = compileGraph(g);
  assert.equal(r.ok, true);
  const pos = (id) => r.order.indexOf(id);
  assert.ok(pos('up') < pos('call') && pos('call') < pos('score') && pos('score') < pos('filter') && pos('filter') < pos('ni'));
});

test('fills config defaults', () => {
  const r = compileGraph(full());
  assert.equal(r.nodes.get('filter').config.highMin, 60);
  assert.equal(r.nodes.get('filter').config.midMin, 31);
  assert.equal(r.nodes.get('sms').config.stopCalling, true);
});

test('empty and malformed graphs get a clear message, never an exception', () => {
  for (const g of [undefined, null, {}, { nodes: [] }, { nodes: 'x' }, { nodes: [null] }]) {
    const r = compileGraph(g);
    assert.equal(r.ok, false);
    assert.ok(r.errors.length > 0);
  }
});

test('requires a starting node', () => {
  const r = compileGraph({ nodes: [node('c', 'voice_call')], edges: [] });
  assert.match(messages(r), /starting point/);
});

test('rejects a second starting node', () => {
  const g = { nodes: [node('a', 'upload_list'), node('b', 'upload_list'), node('c', 'voice_call')], edges: [edge('a', 'c'), edge('b', 'c')] };
  assert.match(messages(compileGraph(g)), /Only one starting node/);
});

test('flags nodes that nothing feeds into', () => {
  const g = { nodes: [node('up', 'upload_list'), node('call', 'voice_call'), node('sms', 'send_sms')], edges: [edge('up', 'call')] };
  const r = compileGraph(g);
  assert.equal(r.ok, false);
  assert.deepEqual(r.errors.filter((e) => /not connected/.test(e.message)).map((e) => e.nodeId), ['sms']);
});

test('detects loops', () => {
  const g = { nodes: [node('up', 'upload_list'), node('a', 'send_sms'), node('b', 'send_sms')], edges: [edge('up', 'a'), edge('a', 'b'), edge('b', 'a')] };
  const r = compileGraph(g);
  assert.equal(r.ok, false);
  assert.match(messages(r), /loop/);
});

test('rejects edges from a handle the node does not have, and from end nodes', () => {
  const g1 = full(); g1.edges[3] = edge('filter', 'fu', 'bogus');
  assert.match(messages(compileGraph(g1)), /no "bogus" output/);
  const g2 = full(); g2.edges.push(edge('ni', 'sms'));
  assert.match(messages(compileGraph(g2)), /end node/);
});

test('nothing may connect into the starting node, and no self loops', () => {
  const g1 = full(); g1.edges.push(edge('call', 'up'));
  assert.match(messages(compileGraph(g1)), /starts the workflow/);
  const g2 = full(); g2.edges.push(edge('sms', 'sms'));
  assert.match(messages(compileGraph(g2)), /itself/);
});

test('Score Filter needs a Score Lead before it; Follow-up needs a Voice Call before it', () => {
  const g = { nodes: [node('up', 'upload_list'), node('f', 'score_filter')], edges: [edge('up', 'f')] };
  assert.match(messages(compileGraph(g)), /Score Filter needs a "Score Lead"/);
  const g2 = { nodes: [node('up', 'upload_list'), node('fu', 'schedule_follow_up')], edges: [edge('up', 'fu')] };
  assert.match(messages(compileGraph(g2)), /Schedule Follow-up needs a "Voice Call"/);
});

test('"coming soon" and unknown node types are refused with the node id', () => {
  const g = { nodes: [node('up', 'upload_list'), node('s', 'slack_alert'), node('x', 'teleport')], edges: [edge('up', 's')] };
  const r = compileGraph(g);
  assert.match(messages(r), /coming soon/);
  assert.match(messages(r), /Unknown node type/);
  assert.deepEqual(r.errors.map((e) => e.nodeId).sort(), ['s', 'x']);
});

test('validates per-node config', () => {
  const g = full();
  g.nodes[3] = node('filter', 'score_filter', { highMin: 30, midMin: 50 });
  assert.match(messages(compileGraph(g)), /High threshold must be above/);
  const g2 = full();
  g2.nodes[1] = node('call', 'voice_call', { language: 'Klingon' });
  assert.equal(compileGraph(g2).ok, false);
});

test('rejects unsafe node ids (they become database field paths)', () => {
  for (const id of ['a.b', '$x', 'a b', '', 'x'.repeat(65)]) {
    const r = compileGraph({ nodes: [node(id, 'upload_list')], edges: [] });
    assert.equal(r.ok, false, `id ${JSON.stringify(id)}`);
  }
});

test('duplicate connections are collapsed, not double-counted', () => {
  const g = full(); g.edges.push(edge('up', 'call'), edge('up', 'call'));
  const r = compileGraph(g);
  assert.equal(r.ok, true);
  assert.equal(r.incoming.get('call').length, 1);
});

test('enforces size limits', () => {
  const nodes = Array.from({ length: 101 }, (_, i) => node(`n${i}`, 'send_sms'));
  assert.match(messages(compileGraph({ nodes, edges: [] })), /Too many nodes/);
});

test('a fan-out is allowed: one handle feeding several nodes', () => {
  const g = full(); g.nodes.push(node('sms2', 'send_sms')); g.edges.push(edge('filter', 'sms2', 'high'));
  assert.equal(compileGraph(g).ok, true);
});
