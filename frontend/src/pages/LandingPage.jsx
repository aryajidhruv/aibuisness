import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Bracket, CountUp, MonoLabel, Pill, Skeleton, SplitText, UnderlineLink, useTheme } from '../ui'

const LandingStage = lazy(() => import('../webgl/LandingStage.jsx')) // Three.js only loads on this route

// ── DATA ──
const STEPS = [
  { num: '01', title: 'Create Your Account', desc: 'Sign in with Google or email. Your workspace is ready in seconds.', points: ['Sign in instantly with Google', 'Create secure login credentials', 'Connect your business profile'] },
  { num: '02', title: 'Upload Your Contact List', desc: 'Paste numbers or upload a CSV. We handle duplicates and formatting.', points: ['Upload CSV with name & phone', 'Paste numbers directly', 'AI validates and formats contacts'] },
  { num: '03', title: 'Launch AI Campaign', desc: 'Set your script, pick a goal, and let AI call every contact for you.', points: ['Prompt the AI with your goal', 'Let agent handle calls end-to-end', 'Get instant results & transcripts'] },
  { num: '04', title: 'Read the Results', desc: 'Every call is scored by AI. Hot leads get a follow-up, warm ones an SMS, cold ones are never called again.', points: ['Score, reason and callback time', 'Follow-ups scheduled for you', 'Transcripts for every call'] },
]

const FEATURES_TABS = [
  { label: 'Voice AI', icon: '🗣️' },
  { label: 'Analytics', icon: '📊' },
  { label: 'Workflow', icon: '🔀' },
]

const PLANS = [
  {
    name: 'Starter', tag: 'SONIC', price: '₹1,999', per: '/mo',
    desc: 'For businesses testing AI calling',
    features: ['500 calls / month', 'Basic sentiment analysis', 'CSV upload', 'Email support', '5,000 AI actions/mo'],
    highlight: false, badge: '300+ teams trusted this'
  },
  {
    name: 'Growth', tag: 'SUPERSONIC', price: '₹5,999', per: '/mo',
    desc: 'For teams running regular campaigns',
    features: ['2,500 calls / month', 'Full AI analysis', 'Live dashboard', 'Priority support', '20,000 AI actions/mo'],
    highlight: true, badge: '250+ growing businesses'
  },
  {
    name: 'Enterprise', tag: 'HYPERSONIC', price: 'Custom', per: '',
    desc: 'Unlimited automation with dedicated support',
    features: ['Unlimited calls', 'Dedicated AI model', 'Full API access', 'SLA + onboarding', 'White-label option'],
    highlight: false, badge: 'Enterprise grade'
  },
]


const FAQS = [
  { q: 'What is CallIQ?', a: 'CallIQ is an AI-powered outbound calling platform for Indian businesses. It calls your contacts, holds real two-way conversations, and delivers instant results with transcripts and sentiment analysis.' },
  { q: 'How is CallIQ different from a robocall?', a: 'Unlike robocalls, CallIQ uses advanced AI to listen and respond naturally to whatever the contact says — adapting the conversation in real-time, not just playing a recording.' },
  { q: 'Can CallIQ handle Hindi and regional languages?', a: 'Yes! CallIQ supports Hindi, English, Hinglish, Tamil, Telugu, and Marathi. The AI adapts to the language the contact speaks in.' },
  { q: 'How quickly can I launch a campaign?', a: 'In under 3 minutes. Upload your CSV, write your script, and hit launch. The AI handles everything from there.' },
  { q: 'Is my data secure?', a: 'Yes. All call data, transcripts, and contact information are encrypted and stored securely on MongoDB Atlas with enterprise-grade security.' },
  { q: 'Can I integrate with my CRM?', a: 'Yes, via Webhooks you can push call results to any CRM like HubSpot, Salesforce, or Zoho in real-time.' },
]


const FEATURES_CONTENT = [
  { title: 'AI Voice Agent for Sales', desc: 'Connect your contact list, set your goal, and deploy an AI agent that holds real two-way conversations, not robocalls.', tags: ['Lead generation', 'Follow-ups', 'Surveys', 'Reminders'], rows: [['Rahul S.', 'Interested'], ['Meera K.', 'Callback'], ['Ankit V.', 'Not now'], ['Divya R.', 'Interested']] },
  { title: 'Real-Time Analytics', desc: 'Watch every call land. Scores, transcripts and summaries arrive automatically after each conversation.', tags: ['Score', 'Live tracker', 'Transcripts', 'AI summary'], rows: [['Total calls', '1,284'], ['Answered', '94%'], ['Hot leads', '342'], ['Avg duration', '2:34']] },
  { title: 'Visual Workflow Builder', desc: 'Drag nodes to build a calling workflow: upload a list, call, score, filter. Runs resume if the server restarts.', tags: ['Drag and drop', 'Score filter', 'CSV upload', 'Follow-ups'], rows: [['Upload list > Voice call', 'Trigger'], ['Score lead', 'AI'], ['Interested filter', 'Logic'], ['Schedule follow-up', 'Action']] },
]

const HEAD = { fontFamily: 'var(--sans)', letterSpacing: '-0.035em', lineHeight: 1.02, fontWeight: 500 }

function useInView(threshold = 0.3) {
  const ref = useRef(null)
  const [seen, setSeen] = useState(typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    if (seen || !ref.current) return undefined
    const io = new IntersectionObserver((e) => { if (e[0].isIntersecting) { setSeen(true); io.disconnect() } }, { threshold })
    io.observe(ref.current)
    return () => io.disconnect()
  }, [seen, threshold])
  return [ref, seen]
}

function Section({ id, label, index, total = 5, title, children }) {
  return (
    <section id={id} style={{ borderTop: '1px solid var(--rule)', padding: '96px var(--m)' }}>
      <div className="flex justify-between mb-10">
        <MonoLabel active>{String(index).padStart(2, '0')} / {label}</MonoLabel>
        <MonoLabel>{String(index).padStart(2, '0')} / {String(total).padStart(2, '0')}</MonoLabel>
      </div>
      <SplitText as="h2" onView text={title} className="mb-14" style={HEAD} />
      <style>{'section h2{font-family:var(--sans);font-weight:500;letter-spacing:-.035em;line-height:1.02;font-size:clamp(34px,5.4vw,80px)}'}</style>
      {children}
    </section>
  )
}

function Step({ s, i }) {
  const [ref, seen] = useInView()
  return (
    <li ref={ref} className="grid grid-cols-12 gap-6 py-8" style={{ borderBottom: '1px solid var(--rule)' }}>
      <div className="col-span-3 md:col-span-2" style={{ fontFamily: 'var(--sans)', fontSize: 'clamp(40px,5vw,72px)', letterSpacing: '-.04em', lineHeight: 1 }}>
        0<CountUp value={seen ? i + 1 : 0} duration={1.1} format={(n) => Math.round(n)} />
      </div>
      <div className="col-span-9 md:col-span-4" style={{ fontFamily: 'var(--sans)', fontSize: 24, letterSpacing: '-.02em' }}>{s.title}</div>
      <p className="col-span-12 md:col-span-3" style={{ opacity: 0.7, fontSize: 14, lineHeight: 1.5 }}>{s.desc}</p>
      <ul className="col-span-12 md:col-span-3">{s.points.map((p) => <li key={p}><MonoLabel>{p}</MonoLabel></li>)}</ul>
    </li>
  )
}

function Faq({ item, open, onToggle }) {
  return (
    <div style={{ borderBottom: '1px solid var(--rule)' }}>
      <button type="button" onClick={onToggle} aria-expanded={open} data-hover className="w-full flex items-center justify-between text-left py-6" style={{ fontFamily: 'var(--sans)', fontSize: 'clamp(20px,2.4vw,32px)', letterSpacing: '-.02em' }}>
        {item.q}
        <span aria-hidden="true" style={{ display: 'inline-block', transition: 'transform .6s var(--expo)', transform: open ? 'rotate(45deg)' : 'none', fontFamily: 'var(--mono)' }}>+</span>
      </button>
      <div style={{ display: 'grid', gridTemplateRows: open ? '1fr' : '0fr', transition: 'grid-template-rows .7s var(--expo)' }}>
        <div style={{ overflow: 'hidden' }}><p style={{ opacity: 0.7, maxWidth: 640, paddingBottom: 24, fontSize: 15, lineHeight: 1.55 }}>{item.a}</p></div>
      </div>
    </div>
  )
}

// Shown while the 3D hero downloads: same height as the hero so the page doesn't jump when it arrives
function HeroSkeleton() {
  return (
    <div role="status" aria-label="Loading" style={{ minHeight: '100vh', padding: '0 var(--m)', display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 20 }}>
      <Skeleton w="min(180px, 40%)" h={12} />
      <Skeleton w="min(760px, 90%)" h={72} />
      <Skeleton w="min(560px, 70%)" h={72} />
      <Skeleton w="min(460px, 80%)" h={16} style={{ marginTop: 8 }} />
      <div className="flex gap-4 flex-wrap" style={{ marginTop: 16 }}>
        <Skeleton w={220} h={52} />
        <Skeleton w={168} h={52} />
      </div>
    </div>
  )
}

export default function LandingPage({ navigate, loggedIn = false }) {
  const { theme, toggleTheme, sound, toggleSound } = useTheme()
  const [tab, setTab] = useState(0)
  const [faq, setFaq] = useState(null)
  const content = FEATURES_CONTENT[tab]
  const getStarted = () => navigate('guide')
  const signUp = () => navigate(loggedIn ? 'workflow' : 'signup')
  const logIn = () => navigate(loggedIn ? 'dashboard' : 'login')

  return (
    <div style={{ background: 'var(--bg)', color: 'var(--text)', fontFamily: 'var(--sans)' }}>
      <Suspense fallback={<HeroSkeleton />}>
        <LandingStage onGetStarted={getStarted} onSeeDashboard={logIn} />
      </Suspense>

      <Section id="dashboard-preview" index={1} label="Dashboard" title={'Every call,\nscored and sorted.'}>
        <Bracket className="p-6 md:p-10">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-8 mb-10">
            {[[1284, 'Total calls'], [94, 'Answered %'], [342, 'Hot leads']].map(([n, l]) => (
              <div key={l} style={{ borderTop: '1px solid var(--rule)', paddingTop: 12 }}>
                <MonoLabel>{l}</MonoLabel>
                <div style={{ fontSize: 'clamp(40px,5vw,72px)', letterSpacing: '-.04em', lineHeight: 1.1 }}><CountUp value={n} /></div>
              </div>
            ))}
          </div>
          {[['Rahul S.', 'Interested', 85], ['Meera K.', 'Callback', 64], ['Ankit V.', 'Not now', 22]].map(([n, s, v]) => (
            <div key={n} className="grid grid-cols-12 gap-4 items-center py-3" style={{ borderTop: '1px solid var(--mute)' }}>
              <span className="col-span-4">{n}</span><MonoLabel className="col-span-3">{s}</MonoLabel>
              <div className="col-span-4" style={{ height: 1, background: 'var(--mute)' }}><div style={{ height: 1, width: `${v}%`, background: 'var(--text)' }} /></div>
              <MonoLabel className="col-span-1 text-right" active>{v}</MonoLabel>
            </div>
          ))}
        </Bracket>
      </Section>

      <Section id="features" index={2} label="Features" title={'One agent.\nThree jobs.'}>
        <div role="tablist" className="flex gap-4 mb-10 flex-wrap">
          {FEATURES_TABS.map((t, i) => (
            <button key={t.label} role="tab" aria-selected={tab === i} type="button" onClick={() => setTab(i)} data-hover>
              <MonoLabel block active={tab === i}>{t.label}</MonoLabel>
            </button>
          ))}
        </div>
        <div key={tab} className="grid grid-cols-1 lg:grid-cols-2 gap-12" style={{ animation: 'ds-fade-up .8s var(--expo)' }}>
          <div>
            <h3 style={{ fontSize: 32, letterSpacing: '-.03em', marginBottom: 16 }}>{content.title}</h3>
            <p style={{ opacity: 0.7, lineHeight: 1.55, maxWidth: 480 }}>{content.desc}</p>
            <div className="flex flex-wrap gap-2 mt-6">{content.tags.map((t) => <MonoLabel key={t} block className="!opacity-100" style={{ boxShadow: 'inset 0 0 0 1px var(--rule)' }}>{t}</MonoLabel>)}</div>
            <div className="mt-8"><Pill onClick={getStarted}>Get Started</Pill></div>
          </div>
          <Bracket className="p-6">
            {content.rows.map(([a, b]) => (
              <div key={a} className="flex justify-between py-3" style={{ borderTop: '1px solid var(--mute)' }}><span>{a}</span><MonoLabel active>{b}</MonoLabel></div>
            ))}
          </Bracket>
        </div>
        <style>{'@keyframes ds-fade-up{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}'}</style>
      </Section>

      <Section id="how-it-works" index={3} label="How it works" title={'From CSV to\nconversations.'}>
        <ol style={{ borderTop: '1px solid var(--rule)' }}>{STEPS.map((s, i) => <Step key={s.num} s={s} i={i} />)}</ol>
      </Section>

      <Section id="pricing" index={4} label="Pricing" title={'Simple plans,\nno surprises.'}>
        <div className="grid grid-cols-1 md:grid-cols-3" style={{ borderTop: '1px solid var(--rule)', borderBottom: '1px solid var(--rule)' }}>
          {PLANS.map((p, i) => (
            <div key={p.name} className="p-8" style={{ borderLeft: i ? '1px solid var(--rule)' : 'none', outline: p.highlight ? '1px solid var(--accent)' : 'none', outlineOffset: -1 }}>
              <MonoLabel active={p.highlight}>{p.name}{p.highlight ? ' / popular' : ''}</MonoLabel>
              <div style={{ fontSize: 'clamp(40px,4.4vw,64px)', letterSpacing: '-.04em', margin: '16px 0 4px' }}>{p.price}<span style={{ fontSize: 16, opacity: 0.5 }}>{p.per}</span></div>
              <p style={{ opacity: 0.7, fontSize: 14, marginBottom: 20 }}>{p.desc}</p>
              <ul className="mb-8">{p.features.map((f) => <li key={f} className="py-1.5" style={{ borderTop: '1px solid var(--mute)', fontSize: 14 }}>{f}</li>)}</ul>
              <Pill outline={!p.highlight} onClick={signUp}>{p.price === 'Custom' ? 'Talk to us' : 'Get Started'}</Pill>
            </div>
          ))}
        </div>
      </Section>

      <Section id="faq" index={5} label="FAQ" title={'Questions,\nanswered.'}>
        <div style={{ borderTop: '1px solid var(--rule)', maxWidth: 900 }}>
          {FAQS.map((f, i) => <Faq key={f.q} item={f} open={faq === i} onToggle={() => setFaq(faq === i ? null : i)} />)}
        </div>
      </Section>

      <footer style={{ borderTop: '1px solid var(--rule)', padding: '64px var(--m) 40px' }}>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-10">
          <div><MonoLabel active>CallIQ</MonoLabel><p style={{ opacity: 0.6, fontSize: 13, marginTop: 8, maxWidth: 240 }}>AI-powered outbound calling for Indian businesses.</p></div>
          <div className="flex flex-col gap-1">{['LinkedIn', 'X', 'Instagram'].map((s) => <UnderlineLink as="a" key={s} href="#"><MonoLabel>{s}</MonoLabel></UnderlineLink>)}</div>
          <div className="flex flex-col items-start gap-1">
            <button type="button" onClick={toggleTheme}><MonoLabel>Lights {theme === 'paper' ? 'on' : 'off'}</MonoLabel></button>
            <button type="button" onClick={toggleSound}><MonoLabel>Sound {sound ? 'on' : 'off'}</MonoLabel></button>
          </div>
          <div><Pill as="a" href="mailto:hello@calliq.in">Email us</Pill></div>
        </div>
        <div className="flex justify-between mt-16"><MonoLabel>© 2026 CallIQ</MonoLabel><MonoLabel>Built for Indian businesses</MonoLabel></div>
      </footer>
    </div>
  )
}
