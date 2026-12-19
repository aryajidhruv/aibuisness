import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import catalog from './__fixtures__/catalog.json'
import { makeNode } from './graph'

vi.mock('./api', () => ({ messageOf: (e) => e.response?.data?.message || e.message, uploadLeadsCsv: vi.fn() }))
import { uploadLeadsCsv } from './api'
import ConfigPanel from './ConfigPanel'

const byType = Object.fromEntries(catalog.map((n) => [n.type, n]))
const open = (nodeType, config) => {
  const node = makeNode({ id: 'n1', nodeType, position: { x: 0, y: 0 }, config }, byType)
  const onApply = vi.fn()
  render(<ConfigPanel node={node} def={byType[nodeType]} onApply={onApply} onClose={vi.fn()} onDelete={vi.fn()} />)
  return onApply
}
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('Upload List settings', () => {
  it('uploads the CSV and stores a reference to it, not the File object', async () => {
    uploadLeadsCsv.mockResolvedValue({ uploadId: 'up-123', leads: [{}, {}, {}], report: { imported: 3, alreadyExisted: 0, invalid: 1, duplicatesInFile: 0, invalidRows: [{ row: 4, reason: 'Invalid phone number: 123' }] } })
    const onApply = open('upload_list')
    const file = new File(['name,phone\nA,9876543210'], 'leads.csv', { type: 'text/csv' })
    fireEvent.change(document.querySelector('input[type=file]'), { target: { files: [file] } })

    expect(await screen.findByText(/3 new/)).toBeTruthy()
    expect(screen.getByText(/row 4: Invalid phone number: 123/)).toBeTruthy() // the bad-row report is visible

    fireEvent.click(screen.getByText('Apply'))
    const saved = onApply.mock.calls[0][1]
    expect(saved).toEqual({ uploadId: 'up-123', fileName: 'leads.csv', leadCount: 3 })
    expect(JSON.stringify(saved)).not.toContain('File') // serialisable: this is what gets saved
  })

  it('shows the server message when the upload is rejected', async () => {
    uploadLeadsCsv.mockRejectedValue({ response: { data: { message: 'CSV must have a phone column' } } })
    open('upload_list')
    fireEvent.change(document.querySelector('input[type=file]'), { target: { files: [new File(['x'], 'bad.csv')] } })
    expect(await screen.findByText(/CSV must have a phone column/)).toBeTruthy()
  })

  it('says what happens when no file is chosen', () => {
    open('upload_list')
    expect(screen.getByText(/most recent upload/)).toBeTruthy()
  })
})

describe('other node settings', () => {
  it('Score Filter edits thresholds as numbers', async () => {
    const onApply = open('score_filter', { highMin: 60, midMin: 31 })
    fireEvent.change(screen.getByDisplayValue('60'), { target: { value: '75' } })
    fireEvent.click(screen.getByText('Apply'))
    expect(onApply).toHaveBeenCalledWith('n1', { highMin: 75, midMin: 31 })
  })

  it('If/Else only asks for a minimum score when the condition needs one', () => {
    open('if_else', { condition: 'connected', minScore: 60 })
    expect(screen.queryByText('Minimum score')).toBeNull()
    fireEvent.change(screen.getByDisplayValue('Call connected'), { target: { value: 'score' } })
    expect(screen.getByText('Minimum score')).toBeTruthy()
  })

  it('Send SMS toggles whether calls stop', () => {
    const onApply = open('send_sms', { stopCalling: true })
    fireEvent.click(screen.getByLabelText(/Stop calling this lead/))
    fireEvent.click(screen.getByText('Apply'))
    expect(onApply.mock.calls[0][1].stopCalling).toBe(false)
  })

  it('a node with nothing to configure says so', () => {
    open('not_interested', {})
    expect(screen.getByText(/Nothing to configure/)).toBeTruthy()
  })
})
