import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import LandingStage from './LandingStage.jsx'
import { FEATURES } from './features.js'

describe('landing stage fallback (no WebGL in tests)', () => {
  it('renders every feature as a plain list with the same HUD copy', () => {
    render(<LandingStage onGetStarted={() => {}} onSeeDashboard={() => {}} />)
    expect(screen.getByTestId('static-stage')).toBeTruthy()
    FEATURES.forEach((f) => expect(screen.getAllByText(f.name).length).toBeGreaterThan(0))
    expect(screen.getByLabelText('Next-gen outreach with AI Voice Agents')).toBeTruthy()
  })
  it('keeps the Get Started and Log in buttons wired to the routing callbacks', () => {
    let started = 0; let login = 0
    render(<LandingStage onGetStarted={() => started++} onSeeDashboard={() => login++} />)
    screen.getByText('Get Started').click(); screen.getByText('Log in').click()
    expect([started, login]).toEqual([1, 1])
  })
})
