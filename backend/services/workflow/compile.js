const { NODE_TYPES } = require('./catalog');

const MAX_NODES = 100;
const MAX_EDGES = 300;
const ID = /^[\w-]{1,64}$/; // ids end up in MongoDB field paths, so no dots or $

const handleOf = (h) => (h === undefined || h === null || h === '' ? 'out' : h);

/**
 * Turn a React Flow graph ({nodes, edges}) into an executable plan, or explain what is wrong.
 * Pure. Never throws on bad input.
 *
 * @returns {{ ok: true, order: string[], nodes: Map, incoming: Map }
 *          | { ok: false, errors: {nodeId?: string, message: string}[] }}
 */
function compileGraph(graph) {
  const errors = [];
  const err = (message, nodeId) => errors.push(nodeId ? { nodeId, message } : { message });

  const rawNodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
  const rawEdges = Array.isArray(graph?.edges) ? graph.edges : [];

  if (rawNodes.length === 0) return { ok: false, errors: [{ message: 'The workflow is empty. Add an "Upload List" node to start.' }] };
  if (rawNodes.length > MAX_NODES) return { ok: false, errors: [{ message: `Too many nodes (max ${MAX_NODES})` }] };
  if (rawEdges.length > MAX_EDGES) return { ok: false, errors: [{ message: `Too many connections (max ${MAX_EDGES})` }] };

  // ---- nodes ----
  const nodes = new Map();
  const rejected = new Set(); // nodes already reported as invalid; edges touching them add no new information
  for (const n of rawNodes) {
    const id = n?.id;
    if (typeof id !== 'string' || !ID.test(id)) { err('A node has an invalid id'); continue; }
    if (nodes.has(id)) { err('Duplicate node id', id); continue; }
    rejected.add(id);

    const type = n?.data?.nodeType;
    const def = NODE_TYPES[type];
    const label = def?.label || n?.data?.label || id;
    if (!def) { err(`Unknown node type "${type}"`, id); continue; }
    if (def.status !== 'ready') { err(`"${def.label}" is coming soon and can't run yet`, id); continue; }

    const parsed = def.config.safeParse(n.data.config ?? {});
    if (!parsed.success) {
      for (const issue of parsed.error.issues) err(`${label}: ${issue.path.join('.') ? issue.path.join('.') + ' ' : ''}${issue.message}`, id);
      continue;
    }
    rejected.delete(id);
    nodes.set(id, { id, type, label, def, config: parsed.data });
  }

  // ---- edges ----
  const incoming = new Map([...nodes.keys()].map((id) => [id, []]));
  const outgoing = new Map([...nodes.keys()].map((id) => [id, []]));
  const seenEdges = new Set();

  for (const e of rawEdges) {
    const from = nodes.get(e?.source);
    const to = nodes.get(e?.target);
    if (!from || !to) {
      const known = (id) => nodes.has(id) || rejected.has(id);
      if (!known(e?.source) || !known(e?.target)) err('A connection points to a node that does not exist');
      continue;
    }

    const handle = handleOf(e.sourceHandle);
    if (!from.def.outputs.includes(handle)) {
      err(from.def.outputs.length === 0
        ? `${from.label} is an end node and can't connect to anything`
        : `${from.label} has no "${handle}" output`, from.id);
      continue;
    }
    if (to.def.inputs === 0) { err(`${to.label} starts the workflow, so nothing can connect into it`, to.id); continue; }
    if (from.id === to.id) { err(`${from.label} is connected to itself`, from.id); continue; }

    const key = `${from.id}|${handle}|${to.id}`;
    if (seenEdges.has(key)) continue;
    seenEdges.add(key);
    incoming.get(to.id).push({ from: from.id, handle });
    outgoing.get(from.id).push(to.id);
  }

  // ---- shape rules ----
  const triggers = [...nodes.values()].filter((n) => n.def.category === 'trigger');
  if (triggers.length === 0) err('Add an "Upload List" node: every workflow needs a starting point');
  if (triggers.length > 1) err('Only one starting node is supported right now');

  for (const n of nodes.values()) {
    if (n.def.inputs > 0 && incoming.get(n.id).length === 0) err(`${n.label} is not connected to anything before it`, n.id);
  }

  // ---- order (Kahn) + cycle detection ----
  const indegree = new Map([...nodes.keys()].map((id) => [id, incoming.get(id).length]));
  const queue = [...nodes.keys()].filter((id) => indegree.get(id) === 0);
  const order = [];
  while (queue.length) {
    const id = queue.shift();
    order.push(id);
    for (const next of outgoing.get(id)) {
      indegree.set(next, indegree.get(next) - 1);
      if (indegree.get(next) === 0) queue.push(next);
    }
  }
  if (order.length < nodes.size) {
    for (const id of nodes.keys()) if (!order.includes(id)) err('This node is part of a loop. Workflows cannot loop back on themselves.', id);
  }

  // ---- "needs X upstream" rules (e.g. Score Filter needs Score Lead before it) ----
  if (order.length === nodes.size) {
    const ancestors = new Map(); // id -> Set of ancestor ids
    for (const id of order) {
      const set = new Set();
      for (const { from } of incoming.get(id)) { set.add(from); for (const a of ancestors.get(from)) set.add(a); }
      ancestors.set(id, set);
    }
    for (const n of nodes.values()) {
      for (const need of n.def.requires || []) {
        const ok = [...ancestors.get(n.id)].some((a) => nodes.get(a).type === need);
        if (!ok) err(`${n.label} needs a "${NODE_TYPES[need].label}" node somewhere before it`, n.id);
      }
    }
  }

  if (errors.length) return { ok: false, errors };
  return { ok: true, order, nodes, incoming };
}

module.exports = { compileGraph, MAX_NODES, MAX_EDGES };
