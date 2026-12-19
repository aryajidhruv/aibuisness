import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import axios from 'axios'
import DashboardPage from './DashboardPage'

vi.mock('axios')

const stats = {
  totalCalls: 12, interestedRate: 40, interested: 4, scored: 10, followUpsScheduled: 3, smsSent: 2,
  notInterestedCount: 1, unreachable: 1, averageScore: 55, totalLeads: 20,
  upcomingFollowUps: [{ id: 'f1', name: 'Asha', phone: '+919800000001', at: '2026-04-01T05:00:00Z' }],
  notInterested: [{ id: 'n1', name: 'Ravi', phone: '+919800000002', reason: 'Score 10 <= 30', doNotCall: true }],
  recentCalls: [{ _id: 'c1', customerName: 'Asha', phone: '+919800000001', status: 'called', score: 85, decision: { action: 'schedule_follow_up', reason: 'r' }, createdAt: '2026-03-01T05:00:00Z' }],
}

describe('DashboardPage', () => {
  it('shows the headline metrics, decisions, follow-ups and the suppression list', async () => {
    axios.get.mockResolvedValue({ data: { success: true, stats } })
    render(<DashboardPage navigate={() => {}} />)
    expect(await screen.findByText('40%')).toBeTruthy()
    expect(screen.getByText('4 of 10 scored')).toBeTruthy()
    expect(screen.getByText('schedule follow up')).toBeTruthy()
    expect(screen.getByText('85')).toBeTruthy()
    expect(screen.getByText('Score 10 <= 30')).toBeTruthy()
    expect(screen.getByText('do not call')).toBeTruthy()
  })

  it('still renders when the stats request fails', async () => {
    axios.get.mockRejectedValue(new Error('down'))
    render(<DashboardPage navigate={() => {}} />)
    expect(await screen.findByText('No follow-ups scheduled.')).toBeTruthy()
  })
})
