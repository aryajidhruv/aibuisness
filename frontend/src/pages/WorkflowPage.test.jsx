import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import catalog from '../workflow/__fixtures__/catalog.json'

vi.mock('../workflow/api', () => ({
  messageOf: (e) => e.response?.data?.message || e.message,
  fetchCatalog: vi.fn(), listWorkflows: vi.fn(), getWorkflow: vi.fn(), createWorkflow: vi.fn(), updateWorkflow: vi.fn(),
  deleteWorkflow: vi.fn(), startRun: vi.fn(), getRun: vi.fn(), uploadLeadsCsv: vi.fn(),
  validateScript: vi.fn(), generateScript: vi.fn(), testScript: vi.fn(),
}))
import * as api from '../workflow/api'
import WorkflowPage from './WorkflowPage'

const palette = () => screen.getByText('NODE LIBRARY').parentElement
const addFromPalette = (label) => fireEvent.click(within(palette()).getByText(label))
const canvasNodes = (container) => container.querySelectorAll('.react-flow__node')

async function mount() {
  const view = render(<WorkflowPage navigate={vi.fn()} />)
  await within(palette()).findByText('Upload List') // catalog loaded
  await screen.findByText(/Script: (Ready|Missing)/) // the script check has finished
  return view
}

beforeEach(() => {
  api.fetchCatalog.mockResolvedValue(catalog)
  api.listWorkflows.mockResolvedValue([])
  api.validateScript.mockResolvedValue({ ready: true, errors: [] })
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
  const READY = { ready: true, errors: [] }
  const MISSING = { ready: false, errors: [{ path: 'business.company', message: 'Add your company name' }, { path: 'opening.aiDisclosure', message: 'Required: tell the customer they are talking to an AI assistant' }] }
  const runButton = () => screen.getByRole('button', { name: /Run/ })

  it('shows "Script: Missing" and keeps Run disabled, explaining why, until the script is valid', async () => {
    api.validateScript.mockResolvedValue(MISSING)
    await mount()
    expect(await screen.findByText('Script: Missing')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Add Script/ })).toBeTruthy()
    await waitFor(() => expect(runButton().disabled).toBe(true))
    expect(runButton().title).toMatch(/Add a valid script first: Add your company name/)
  })

  it('shows "Script: Ready" and enables Run once the server says the script is complete', async () => {
    await mount()
    expect(await screen.findByText('Script: Ready')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Edit Script/ })).toBeTruthy()
    await waitFor(() => expect(runButton().disabled).toBe(false))
  })

  it('the editor lists what is wrong next to the fields and the AI disclosure is required', async () => {
    api.validateScript.mockResolvedValue(MISSING)
    await mount()
    fireEvent.click(await screen.findByRole('button', { name: /Add Script/ }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Add your company name')).toBeTruthy()
    expect(within(dialog).getByText(/tell the customer they are talking to an AI assistant/)).toBeTruthy()
    expect(within(dialog).getByText('2 things to fix')).toBeTruthy()
    for (const h of ['Business info', 'Opening line', 'Main pitch / purpose of the call', 'Questions to ask', 'Objection handling', 'Closing', 'Rules']) {
      expect(within(dialog).getByText(h)).toBeTruthy()
    }
  })

  it('is saved with the workflow', async () => {
    api.createWorkflow.mockResolvedValue({ id: 'w1' })
    await mount()
    fireEvent.click(await screen.findByRole('button', { name: /Edit Script/ }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Company name'), { target: { value: 'SolarMax' } })
    fireEvent.change(within(dialog).getByLabelText('Main pitch'), { target: { value: 'We sell solar.' } })
    fireEvent.click(within(dialog).getByText('Done'))
    fireEvent.click(screen.getByRole('button', { name: /Save/ }))
    await waitFor(() => expect(api.createWorkflow).toHaveBeenCalled())
    const sent = api.createWorkflow.mock.calls[0][0].script
    expect(sent.business.company).toBe('SolarMax')
    expect(sent.pitch).toBe('We sell solar.')
    expect(sent.opening.aiDisclosure).toBe('I am an AI assistant.')
  })

  it('edits the question list: add, reorder, remove', async () => {
    await mount()
    fireEvent.click(await screen.findByRole('button', { name: /Edit Script/ }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Question 1'), { target: { value: 'First?' } })
    fireEvent.click(within(dialog).getByText('＋ Add question'))
    fireEvent.change(within(dialog).getByLabelText('Question 2'), { target: { value: 'Second?' } })
    fireEvent.click(within(dialog).getByLabelText('Move question 2 up'))
    expect(within(dialog).getByLabelText('Question 1').value).toBe('Second?')
    expect(within(dialog).getByLabelText('Question 2').value).toBe('First?')
    fireEvent.click(within(dialog).getByLabelText('Remove question 1'))
    expect(within(dialog).queryByLabelText('Question 2')).toBeNull()
    expect(within(dialog).getByLabelText('Question 1').value).toBe('First?')
  })

  it('previews the script with the sample lead and flags unknown placeholders in red', async () => {
    await mount()
    fireEvent.click(await screen.findByRole('button', { name: /Edit Script/ }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Company name'), { target: { value: 'SolarMax' } })
    fireEvent.change(within(dialog).getByLabelText('Greeting'), { target: { value: 'Hi {{name}} from {{company}} {{oops}}' } })
    fireEvent.change(within(dialog).getByLabelText('Sample lead name'), { target: { value: 'Meera' } })
    const preview = within(dialog).getByTestId('preview')
    expect(preview.textContent).toMatch(/Hi Meera from SolarMax \{\{oops\}\}/)
    expect(preview.querySelector('mark').textContent).toBe('{{oops}}')
  })

  it('Generate with AI is disabled until the business info is filled, then fills every section', async () => {
    api.generateScript.mockResolvedValue({
      business: { company: 'X', offer: 'Y', agentName: 'Z', language: 'English', tone: 'friendly' },
      opening: { greeting: 'Hi {{name}}', aiDisclosure: 'I am an AI assistant.' }, pitch: 'Drafted pitch',
      questions: ['Drafted Q1?'], objections: [{ objection: 'too expensive', response: 'drafted answer' }],
      closing: { interested: 'drafted yes', notInterested: 'drafted no' }, rules: { maxCallMinutes: 4, extra: '' },
    })
    await mount()
    fireEvent.click(await screen.findByRole('button', { name: /Edit Script/ }))
    const dialog = await screen.findByRole('dialog')
    const gen = within(dialog).getByRole('button', { name: /Generate with AI/ })
    expect(gen.disabled).toBe(true)
    fireEvent.change(within(dialog).getByLabelText('Company name'), { target: { value: 'SolarMax' } })
    fireEvent.change(within(dialog).getByLabelText('What you offer'), { target: { value: 'Solar panels' } })
    fireEvent.change(within(dialog).getByLabelText('Agent name'), { target: { value: 'Riya' } })
    expect(gen.disabled).toBe(false)
    fireEvent.click(gen)
    await waitFor(() => expect(within(dialog).getByLabelText('Main pitch').value).toBe('Drafted pitch'))
    expect(api.generateScript).toHaveBeenCalledWith(expect.objectContaining({ company: 'SolarMax', agentName: 'Riya' }))
    expect(within(dialog).getByLabelText('Question 1').value).toBe('Drafted Q1?')
    expect(within(dialog).getByLabelText('Company name').value).toBe('SolarMax') // the user's own business info is kept
  })

  it('shows the error when AI drafting fails and keeps what was typed', async () => {
    api.generateScript.mockRejectedValue({ response: { data: { message: 'AI drafting is not configured' } } })
    await mount()
    fireEvent.click(await screen.findByRole('button', { name: /Edit Script/ }))
    const dialog = await screen.findByRole('dialog')
    for (const [label, value] of [['Company name', 'A'], ['What you offer', 'B'], ['Agent name', 'C']]) fireEvent.change(within(dialog).getByLabelText(label), { target: { value } })
    fireEvent.change(within(dialog).getByLabelText('Main pitch'), { target: { value: '' } })
    fireEvent.click(within(dialog).getByRole('button', { name: /Generate with AI/ }))
    expect(await within(dialog).findByText(/AI drafting is not configured/)).toBeTruthy()
    expect(within(dialog).getByLabelText('Company name').value).toBe('A')
  })

  it('"Test with mock call" shows a simulated conversation for the chosen customer type', async () => {
    api.testScript.mockResolvedValue([{ speaker: 'AI', text: 'Hi Meera, I am an AI assistant.' }, { speaker: 'Customer', text: 'too expensive' }])
    await mount()
    fireEvent.click(await screen.findByRole('button', { name: /Edit Script/ }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Customer type'), { target: { value: 'objection' } })
    fireEvent.change(within(dialog).getByLabelText('Sample lead name'), { target: { value: 'Meera' } })
    fireEvent.click(within(dialog).getByRole('button', { name: /Test with mock call/ }))
    const t = await within(dialog).findByTestId('mock-transcript')
    expect(t.textContent).toMatch(/Hi Meera, I am an AI assistant\./)
    expect(t.textContent).toMatch(/too expensive/)
    expect(api.testScript).toHaveBeenCalledWith(expect.objectContaining({ business: expect.any(Object) }), 'objection', 'Meera')
  })

  it('is restored when a saved workflow is opened', async () => {
    api.listWorkflows.mockResolvedValue([{ id: 'w9', name: 'Solar campaign', nodeCount: 0 }])
    api.getWorkflow.mockResolvedValue({ id: 'w9', name: 'Solar campaign', nodes: [], edges: [], script: { business: { company: 'SolarMax', offer: 'o', agentName: 'Riya', language: 'Hindi', tone: 'casual' }, opening: { greeting: 'Namaste', aiDisclosure: 'AI here' }, pitch: 'Roof panels.', questions: ['Q?'], objections: [], closing: { interested: 'y', notInterested: 'n' }, rules: { maxCallMinutes: 7, extra: '' } } })
    await mount()
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'w9' } })
    await waitFor(() => expect(api.getWorkflow).toHaveBeenCalledWith('w9'))
    fireEvent.click(await screen.findByRole('button', { name: /Edit Script/ }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText('Company name').value).toBe('SolarMax')
    expect(within(dialog).getByLabelText('Main pitch').value).toBe('Roof panels.')
    expect(within(dialog).getByLabelText('Language').value).toBe('Hindi')
  })

  it('opens the editor when the server refuses a run because the script is missing', async () => {
    api.createWorkflow.mockResolvedValue({ id: 'w1' })
    api.startRun.mockRejectedValue({ response: { status: 400, data: { success: false, code: 'SCRIPT_REQUIRED', message: 'Add a valid call script before running: Add your company name' } } })
    await mount()
    addFromPalette('Voice Call')
    fireEvent.click(await screen.findByRole('button', { name: /Run/ }))
    expect(await screen.findByRole('dialog')).toBeTruthy()
    expect(await screen.findByText(/Add a valid call script before running/)).toBeTruthy()
  })
})
