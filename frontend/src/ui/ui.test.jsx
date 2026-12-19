import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ThemeProvider, useTheme, Bracket, Counter, CountUp, SplitText, Pill, MonoLabel, LiveClock } from './index.jsx'

function Toggles() {
  const { theme, toggleTheme, sound, toggleSound } = useTheme()
  return (
    <>
      <button onClick={toggleTheme}>theme:{theme}</button>
      <button onClick={toggleSound}>sound:{String(sound)}</button>
    </>
  )
}

describe('design system', () => {
  beforeEach(() => { localStorage.clear(); document.documentElement.removeAttribute('data-theme') })

  it('Counter pads like 002 / 008', () => {
    render(<Counter value={2} total={8} />)
    expect(screen.getByText('002 / 008')).toBeTruthy()
  })

  it('Bracket draws four corner ticks around its child', () => {
    const { container } = render(<Bracket><span>x</span></Bracket>)
    expect(container.querySelectorAll('.ds-bracket > i')).toHaveLength(4)
  })

  it('SplitText keeps an accessible label and one mask per line', () => {
    const { container } = render(<SplitText text={'Next-gen outreach\nwith AI'} />)
    expect(screen.getByLabelText('Next-gen outreach with AI')).toBeTruthy()
    expect(container.querySelectorAll('.ds-split-line')).toHaveLength(2)
  })

  it('CountUp shows its final value straight away under test', () => {
    render(<CountUp value={1284} />)
    expect(screen.getByText('1,284')).toBeTruthy()
  })

  it('inverts the active MonoLabel block', () => {
    render(<MonoLabel block active>Product</MonoLabel>)
    expect(screen.getByText('Product').dataset.active).toBe('true')
  })

  it('renders a clock and a Pill', () => {
    render(<><LiveClock /><Pill>Go</Pill></>)
    expect(screen.getByTestId('live-clock').textContent).toMatch(/\d\d:\d\d:\d\d/)
    expect(screen.getByText('Go').className).toContain('ds-pill')
  })

  it('Lights toggle swaps the palette and is remembered; Sound starts off', () => {
    render(<ThemeProvider><Toggles /></ThemeProvider>)
    expect(screen.getByText('sound:false')).toBeTruthy()
    fireEvent.click(screen.getByText('theme:dark'))
    expect(document.documentElement.dataset.theme).toBe('paper')
    expect(localStorage.getItem('calliq.theme')).toBe('paper')
    fireEvent.click(screen.getByText('theme:paper'))
    expect(document.documentElement.dataset.theme).toBe('dark')
  })
})
