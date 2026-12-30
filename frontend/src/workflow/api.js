import axios from 'axios'

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5001'
const url = (path) => `${API_BASE}/api/workflows${path}`

// Unwrap the API's { success, ... } envelope and surface the server's message on failure
const unwrap = (p) => p.then((r) => r.data)
export const messageOf = (err) => err.response?.data?.message || err.message

export const fetchCatalog = () => unwrap(axios.get(url('/catalog'))).then((d) => d.nodes)
export const listWorkflows = () => unwrap(axios.get(url(''))).then((d) => d.workflows)
export const getWorkflow = (id) => unwrap(axios.get(url(`/${id}`))).then((d) => d.workflow)
export const createWorkflow = (body) => unwrap(axios.post(url(''), body)).then((d) => d.workflow)
export const updateWorkflow = (id, body) => unwrap(axios.put(url(`/${id}`), body)).then((d) => d.workflow)
export const deleteWorkflow = (id) => unwrap(axios.delete(url(`/${id}`)))
export const startRun = (id) => unwrap(axios.post(url(`/${id}/run`))).then((d) => d.runId)
export const getRun = (runId) => unwrap(axios.get(url(`/runs/${runId}`))).then((d) => d.run)
export const cancelRun = (runId) => unwrap(axios.post(url(`/runs/${runId}/cancel`)))

// CSV for the Upload List node. Returns the import report and the id that pins this exact upload.
export const uploadLeadsCsv = (file) => {
  const form = new FormData()
  form.append('file', file)
  return unwrap(axios.post(`${API_BASE}/api/leads/upload`, form))
}

// ---- call script ----
export const validateScript = (script) => unwrap(axios.post(url('/script/validate'), { script }))
export const generateScript = (business) => unwrap(axios.post(url('/script/generate'), { business })).then((d) => d.script)
export const testScript = (script, persona, name) => unwrap(axios.post(url('/script/test'), { script, persona, name })).then((d) => d.transcript)
