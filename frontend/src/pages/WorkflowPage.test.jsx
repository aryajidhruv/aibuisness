import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import catalog from '../workflow/__fixtures__/catalog.json'

vi.mock('../workflow/api', () => ({
  messageOf: (e) => e.response?.data?.message || e.message,
  fetchCatalog: vi.fn(), listWorkflows: vi.fn(), getWorkflow: vi.fn(), createWorkflow: vi.fn(), updateWorkflow: vi.fn(),
  deleteWorkflow: vi.fn(), startRun: vi.fn(), getRun: vi.fn(), uploadLeadsCsv: vi.fn(),
}))
import * as api from '../workflow/api'
import WorkflowPage from './WorkflowPage'

const palette = () => screen.getByText('NODE LIBRARY').parentElement
const addFromPalette = (label) => fireEvent.click(within(palette()).getByText(label))
const canvasNodes = (container) => container.querySelectorAll('.react-flow__node')

async function mount() {
  const view = render(<WorkflowPage navigate={vi.fn()} />)
  await within(palette()).findByText('Upload List') // catalog loaded
  return view
}

beforeEach(() => {
  api.fetchCatalog.mockResolvedValue(catalog)
  api.listWorkflows.mockResolvedValue([])
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('node library', () => {
  it('is built from the backend catalog and marks unfinished nodes as coming soon', async () => {
    await mount()
    for (const label of ['Upload List', 'Voice Call', 'Score Lead', 'Score Filter', 'Send SMS', 'Schedule Follow-up', 'Move to Not Interested', 'If / Else']) {
      expect(within(palette()).getByText(label)).toBeTruthy()
    }
    expect(within(palette()).getByText('Slack Alert')).toBeTruthy()
    expect(within(palette()).getAllByText('SOON')).toHaveLength(10)
  })

  it('adds a node on click, but not a "coming soon" one', async () => {
    const { container } = await mount()
    addFromPalette('Voice Call')
    expect(canvasNodes(container)).toHaveLength(1)
    addFromPalette('Slack Alert')
    expect(canvasNodes(container)).toHaveLength(1)
  })

  it('allows only one starting node', async () => {
    const { container } = await mount()
    addFromPalette('Upload List')
    addFromPalette('Upload List')
    expect(canvasNodes(container)).toHaveLength(1)
    expect(await screen.findByText(/one starting node/i)).toBeTruthy()
  })
})

describe('saving', () => {
  it('sends only structure and configuration, never display or runtime state', async () => {
    api.createWorkflow.mockResolvedValue({ id: 'w1' })
    await mount()
    addFromPalette('Voice Call')
    fireEvent.click(screen.getByText(/Save/))
    await waitFor(() => expect(api.createWorkflow).toHaveBeenCalled())

    const body = api.createWorkflow.mock.calls[0][0]
    expect(body.name).toBe('My Campaign Workflow')
    expect(body.nodes).toHaveLength(1)
    expect(Object.keys(body.nodes[0].data).sort()).toEqual(['config', 'label', 'nodeType'])
    expect(body.nodes[0].data.config).toEqual({ language: 'Hindi', scenario: 'auto' })
    expect(await screen.findByText(/Saved/)).toBeTruthy()
  })

  it('shows the server message when saving fails and keeps the unsaved marker', async () => {
    api.createWorkflow.mockRejectedValue({ response: { data: { message: 'Give the workflow a name' } } })
    await mount()
    addFromPalette('Voice Call')
    fireEvent.click(screen.getByText(/Save/))
    expect(await screen.findByText(/Give the workflow a name/)).toBeTruthy()
    expect(screen.getByText(/unsaved/)).toBeTruthy()
  })
})

describe('running', () => {
  it('shows the server\'s validation problems on the nodes they belong to', async () => {
    api.createWorkflow.mockImplementation(async (body) => ({ id: 'w1', nodeId: body.nodes[0].id }))
    api.startRun.mockImplementation(async () => {
      const nodeId = api.createWorkflow.mock.calls[0][0].nodes[0].id
      throw { response: { status: 400, data: { message: 'bad', errors: [{ nodeId, message: 'Voice Call is not connected to anything before it' }] } } }
    })
    const { container } = await mount()
    addFromPalette('Voice Call')
    fireEvent.click(screen.getByText(/Run/))

    // the message appears on the node and in the banner
    await waitFor(() => expect(screen.getAllByText(/not connected to anything before it/).length).toBeGreaterThanOrEqual(2))
    expect(canvasNodes(container)).toHaveLength(1)
  })

  it('saves first, starts the run, polls it and shows every step with its numbers', async () => {
    api.createWorkflow.mockResolvedValue({ id: 'w1' })
    api.startRun.mockResolvedValue('run1')
    api.getRun.mockResolvedValue({
      id: 'run1', status: 'completed', error: null,
      steps: [
        { nodeId: 'a', label: 'Upload List', status: 'completed', input: { count: 0 }, output: { leads: 8, suppressed: 0 }, errors: [] },
        { nodeId: 'b', label: 'Voice Call', status: 'completed', input: { count: 8, sample: [{ name: 'Asha' }] }, output: { connected: 5, notConnected: 3, handles: { out: 8 } }, errors: [] },
        { nodeId: 'c', label: 'Send SMS', status: 'skipped', input: { count: 0 }, output: { reason: 'No leads reached this node' }, errors: [] },
      ],
    })
    await mount()
    addFromPalette('Voice Call')
    fireEvent.click(screen.getByText(/Run/))

    await waitFor(() => expect(api.startRun).toHaveBeenCalledWith('w1'))
    expect(api.createWorkflow).toHaveBeenCalledTimes(1) // an unsaved workflow is saved before running
    expect(await screen.findByText(/Completed/, {}, { timeout: 4000 })).toBeTruthy()
    expect(screen.getByText('connected 5')).toBeTruthy()
    expect(screen.getByText('notConnected 3')).toBeTruthy()
    expect(screen.getByText('No leads reached this node')).toBeTruthy()
  })

  it('follows the existing run instead of failing when the workflow is already running', async () => {
    api.createWorkflow.mockResolvedValue({ id: 'w1' })
    api.startRun.mockRejectedValue({ response: { status: 409, data: { message: 'This workflow is already running', details: { runId: 'live1' } } } })
    api.getRun.mockResolvedValue({ id: 'live1', status: 'running', steps: [{ nodeId: 'a', label: 'Voice Call', status: 'running', input: { count: 3 }, output: null, errors: [] }] })
    await mount()
    addFromPalette('Voice Call')
    fireEvent.click(screen.getByText(/Run/))
    await waitFor(() => expect(screen.getByText(/already running/)).toBeTruthy())
    await waitFor(() => expect(api.getRun).toHaveBeenCalledWith('live1'), { timeout: 4000 })
  })

  it('reports a failed run with the reason', async () => {
    api.createWorkflow.mockResolvedValue({ id: 'w1' })
    api.startRun.mockResolvedValue('run2')
    api.getRun.mockResolvedValue({ id: 'run2', status: 'failed', error: 'Upload List: No leads yet. Upload a CSV first.', steps: [{ nodeId: 'a', label: 'Upload List', status: 'failed', error: 'No leads yet. Upload a CSV first.', input: { count: 0 }, output: null, errors: [] }] })
    await mount()
    addFromPalette('Voice Call')
    fireEvent.click(screen.getByText(/Run/))
    expect(await screen.findByText(/Failed/, {}, { timeout: 4000 })).toBeTruthy()
    expect(screen.getAllByText(/No leads yet/).length).toBeGreaterThan(0)
  })
})

describe('loading', () => {
  it('opens a saved workflow from the picker with its nodes and configuration', async () => {
    api.listWorkflows.mockResolvedValue([{ id: 'w9', name: 'Saved one' }])
    api.getWorkflow.mockResolvedValue({
      id: 'w9', name: 'Saved one',
      nodes: [{ id: 'n1', type: 'calliq', position: { x: 0, y: 0 }, data: { nodeType: 'score_filter', label: 'Score Filter', config: { highMin: 70, midMin: 40 } } }],
      edges: [],
    })
    const { container } = await mount()
    fireEvent.change(await screen.findByDisplayValue('＋ New workflow'), { target: { value: 'w9' } })
    await waitFor(() => expect(canvasNodes(container)).toHaveLength(1))
    expect(screen.getAllByDisplayValue('Saved one').length).toBeGreaterThan(0) // picker and name field
    expect(screen.getByText('high ≥70 · mid ≥40')).toBeTruthy() // the node shows its saved settings
  })
})

describe('call script', () => {
  const openScriptTab = () => fireEvent.click(screen.getByRole('tab', { name: /Script/ }))

  it('is written in the Script tab, sent when saving, and the tab shows a dot once it has content', async () => {
    api.createWorkflow.mockResolvedValue({ id: 'w1' })
    await mount()
    openScriptTab()
    fireEvent.change(screen.getByLabelText('Opening line'), { target: { value: 'Hi {{firstName}}, AI assistant here.' } })
    fireEvent.change(screen.getByLabelText('Script / pitch'), { target: { value: 'We sell solar panels. 20% off.' } })
    expect(screen.getByRole('tab', { name: /Script ●/ })).toBeTruthy()
    expect(screen.getByText('30/6000')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /Save/ }))
    await waitFor(() => expect(api.createWorkflow).toHaveBeenCalled())
    expect(api.createWorkflow.mock.calls[0][0].script).toEqual({ opening: 'Hi {{firstName}}, AI assistant here.', pitch: 'We sell solar panels. 20% off.' })
  })

  it('is restored when a saved workflow is opened', async () => {
    api.listWorkflows.mockResolvedValue([{ id: 'w9', name: 'Solar campaign', nodeCount: 0 }])
    api.getWorkflow.mockResolvedValue({ id: 'w9', name: 'Solar campaign', nodes: [], edges: [], script: { opening: 'Hello!', pitch: 'Roof panels, free visit.' } })
    await mount()
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'w9' } })
    await waitFor(() => expect(api.getWorkflow).toHaveBeenCalledWith('w9'))
    openScriptTab()
    expect((await screen.findByLabelText('Script / pitch')).value).toBe('Roof panels, free visit.')
    expect(screen.getByLabelText('Opening line').value).toBe('Hello!')
  })

  it('offers an example when empty', async () => {
    await mount()
    openScriptTab()
    fireEvent.click(screen.getByText('Insert an example'))
    expect(screen.getByLabelText('Script / pitch').value).toMatch(/SolarMax/)
  })
})
