import { Bracket, MonoLabel, Pill, SplitText } from '../ui'

// Static content only. Every button named here exists in the app today.
const FEATURES = [
  {
    id: 'dashboard',
    target: 'dashboard',
    name: 'Dashboard',
    what: 'Your home screen. It shows how your calls are going at a glance.',
    steps: [
      'Open it after you log in.',
      'Read the numbers at the top: calls made, interested rate, follow-ups, texts sent.',
      'Scroll down to see recent calls and who will be called again.',
    ],
    buttons: [
      ['Build workflow', 'Opens the Workflow Builder.'],
      ['View all', 'Opens Results to see every call.'],
      ['View', 'Opens Results for that call.'],
    ],
  },
  {
    id: 'workflow',
    target: 'workflow',
    name: 'Workflow Builder',
    what: 'A canvas where you connect blocks to decide what happens to each person you call.',
    steps: [
      'Add blocks from the Nodes list, starting with Upload List, then Voice Call.',
      'Click a block to set it up, and add your call script.',
      'Save, then press Run.',
    ],
    buttons: [
      ['Nodes', 'Opens the list of blocks you can add.'],
      ['Add Script / Edit Script', 'Write what the AI should say. Run stays off until the script is ready.'],
      ['Upload / Download', 'Load a workflow from a file, or save a copy of this one.'],
      ['Save', 'Keeps your workflow.'],
      ['Run', 'Starts the workflow.'],
    ],
  },
  {
    id: 'dialer',
    target: 'dialer',
    name: 'Auto Dialer',
    what: 'A quick way to call a list of people without building a workflow.',
    steps: [
      'Choose a CSV file with name and phone columns, then add it.',
      'Write the opening line and how the AI should talk.',
      'Press the campaign button to start calling.',
    ],
    buttons: [
      ['Choose CSV file', 'Pick the file with your contacts.'],
      ['Parse file and add list', 'Reads the file and adds the people to your list.'],
      ['Fire outbound campaign', 'Starts the calls. It stays off until you add a list.'],
    ],
  },
  {
    id: 'results',
    target: 'results',
    name: 'Results',
    what: 'See what happened on every call you made.',
    steps: [
      'Open it after your calls finish.',
      'Check the totals: total, completed, failed and average length.',
      'Click a call in the list to see its details.',
    ],
    buttons: [
      ['A call in the list', 'Opens the details for that call.'],
      ['Close', 'Hides the details again.'],
    ],
  },
]


export default function GuidePage({ navigate, loggedIn = false }) {
  const cont = () => navigate(loggedIn ? 'dashboard' : 'login')
  // These pages need a login, so a visitor who is not logged in is asked to log in first
  const open = (target) => navigate(loggedIn ? target : 'login')

  return (
    <div style={{ background: 'var(--bg)', color: 'var(--text)', fontFamily: 'var(--sans)', minHeight: '100vh' }}>
      <main style={{ padding: '120px var(--m) 96px', maxWidth: 1100, margin: '0 auto' }}>
        <MonoLabel className="block mb-3">New here? Start with this guide</MonoLabel>
        <SplitText as="h1" text="How CallIQ works" style={{ fontSize: 'clamp(40px,7vw,96px)', letterSpacing: '-.045em', lineHeight: 0.98, fontWeight: 500, marginBottom: 24 }} />
        <p style={{ opacity: 0.7, fontSize: 17, lineHeight: 1.55, maxWidth: 620 }}>
          CallIQ makes phone calls to your customers with an AI voice, then shows you who is interested and what to do next.
        </p>

        <section aria-label="Start here" style={{ borderTop: '1px solid var(--rule)', marginTop: 56, paddingTop: 32 }}>
          <MonoLabel active className="block mb-6">Start here</MonoLabel>
          <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {FEATURES.map((f, i) => (
              <li key={f.id} className="grid grid-cols-1 sm:grid-cols-[260px_1fr] gap-x-8 gap-y-2 items-center py-4" style={{ borderTop: '1px solid var(--mute)' }}>
                <Pill outline onClick={() => open(f.target)} style={{ justifyContent: 'flex-start', textAlign: 'left', width: '100%' }}>
                  {i + 1}. {f.name}
                </Pill>
                <p style={{ opacity: 0.7, fontSize: 15, lineHeight: 1.5, margin: 0 }}>{f.what}</p>
              </li>
            ))}
          </ol>
        </section>

        <section aria-label="The four parts of CallIQ" className="grid grid-cols-1 md:grid-cols-2 gap-6" style={{ marginTop: 56 }}>
          {FEATURES.map((f, i) => (
            <Bracket as="article" key={f.id} id={f.id} className="p-6" style={{ scrollMarginTop: 96 }}>
              <MonoLabel active>0{i + 1} / {f.name}</MonoLabel>
              <p style={{ fontSize: 17, lineHeight: 1.5, margin: '14px 0 22px' }}>{f.what}</p>

              <MonoLabel className="block mb-2">How to use it</MonoLabel>
              <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {f.steps.map((s, n) => (
                  <li key={s} className="flex gap-3 py-2" style={{ borderTop: '1px solid var(--mute)', fontSize: 14, lineHeight: 1.45 }}>
                    <MonoLabel active>{n + 1}</MonoLabel><span>{s}</span>
                  </li>
                ))}
              </ol>

              <MonoLabel className="block mt-6 mb-2">Main buttons</MonoLabel>
              <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {f.buttons.map(([b, d]) => (
                  <li key={b} className="py-2" style={{ borderTop: '1px solid var(--mute)', fontSize: 14, lineHeight: 1.45 }}>
                    <strong style={{ fontWeight: 600 }}>{b}</strong>
                    <span style={{ opacity: 0.7 }}> — {d}</span>
                  </li>
                ))}
              </ul>
            </Bracket>
          ))}
        </section>

        <div className="flex flex-wrap items-center gap-4" style={{ borderTop: '1px solid var(--rule)', marginTop: 64, paddingTop: 32 }}>
          <Pill onClick={cont}>Continue to CallIQ</Pill>
          <Pill outline onClick={() => navigate('landing')}>Back to home</Pill>
        </div>
      </main>
    </div>
  )
}
