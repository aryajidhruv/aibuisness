import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { AppBar, AppNav } from '../ui/Header';
import { Bracket, MonoLabel, Pill, Skeleton, SplitText } from '../ui';

const API_BASE = `${import.meta.env.VITE_API_BASE_URL || 'http://localhost:5001'}/api/voice`;

const fieldStyle = { width: '100%', background: 'transparent', border: 0, borderBottom: '1px solid var(--rule)', color: 'var(--text)', fontFamily: 'var(--sans)', fontSize: 16, padding: '10px 0', outline: 'none', resize: 'none' };

function Step({ n, title, hint, children }) {
  return (
    <section style={{ borderTop: '1px solid var(--rule)', padding: '24px 0 32px' }}>
      <div className="flex justify-between mb-3"><MonoLabel active>{n} / {title}</MonoLabel></div>
      {hint && <p style={{ opacity: 0.6, fontSize: 14, marginBottom: 16, maxWidth: 560 }}>{hint}</p>}
      {children}
    </section>
  );
}

export default function DialerPage({ navigate }) {
  const [file, setFile] = useState(null);
  const [leads, setLeads] = useState([]);
  const [leadsLoaded, setLeadsLoaded] = useState(false); // false until the first fetch finishes, so we can show a shimmer
  const [scriptTemplate, setScriptTemplate] = useState('Hi {{firstName}}, this is a quick validation call from CallIQ setup framework.');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  const [isCampaignRunning, setIsCampaignRunning] = useState(false);
  const [notice, setNotice] = useState(null); // { text, error }

  const fetchLeadsStatus = async () => {
    try {
      const response = await axios.get(`${API_BASE}/leads`);
      if (response.data.success) setLeads(response.data.leads);
    } catch (err) {
      console.error('Status check update sync failed:', err.message);
    } finally {
      setLeadsLoaded(true);
    }
  };

  useEffect(() => {
    fetchLeadsStatus();
    const interval = setInterval(fetchLeadsStatus, 3000);
    return () => clearInterval(interval);
  }, []);

  const handleUpload = async (e) => {
    e.preventDefault();
    if (!file) return setNotice({ text: 'Choose a CSV file first.', error: true });
    setIsUploading(true);
    setNotice(null);
    const formData = new FormData();
    formData.append('file', file);
    try {
      const response = await axios.post(`${API_BASE}/upload`, formData, { headers: { 'Content-Type': 'multipart/form-data' } });
      if (response.data.success) {
        setNotice({ text: response.data.message });
        setLeads(response.data.leads);
      }
    } catch (err) {
      setNotice({ text: 'CSV upload failed. Check the file format.', error: true });
    } finally {
      setIsUploading(false);
    }
  };

  const handleRunCampaign = async () => {
    if (leads.length === 0) return setNotice({ text: 'The list is empty. Upload a CSV first.', error: true });
    if (!scriptTemplate.trim()) return setNotice({ text: 'The opening line cannot be empty.', error: true });
    setIsCampaignRunning(true);
    setNotice(null);
    try {
      const response = await axios.post(`${API_BASE}/run-campaign`, { scriptTemplate, systemPrompt });
      if (response.data.success) setNotice({ text: 'Campaign started. Calls are going out one by one.' });
    } catch (err) {
      setNotice({ text: 'The campaign failed to start.', error: true });
    } finally {
      setIsCampaignRunning(false);
    }
  };

  return (
    <div style={{ background: 'var(--bg)', color: 'var(--text)', minHeight: '100vh', fontFamily: 'var(--sans)' }}>
      <style>{'.ds-row:hover{background:var(--text);color:var(--bg)} .ds-row:hover .ds-mono{color:var(--bg)} .dl-file{cursor:pointer}'}</style>
      <AppBar crumb="Auto-dialer" status={isCampaignRunning ? 'Dialer running' : ''} onHome={() => navigate('landing')}>
        <AppNav current="dialer" navigate={navigate} />
      </AppBar>

      <main style={{ padding: '56px var(--m) 80px', maxWidth: 1100 }}>
        <MonoLabel className="block mb-3">Upload, script, fire</MonoLabel>
        <SplitText as="h1" text="Auto-dialer" style={{ fontSize: 'clamp(44px,7vw,104px)', letterSpacing: '-.045em', lineHeight: 0.95, fontWeight: 500, marginBottom: 48 }} />

        {notice && <p role="status" className={notice.error ? 'ds-err' : 'ds-mono'} style={{ opacity: 1, marginBottom: 24 }}>{notice.text}</p>}

        <Step n="01" title="Upload contact CSV" hint="The file needs headers like name and phone.">
          <form onSubmit={handleUpload} className="flex items-center gap-4 flex-wrap">
            <label className="dl-file" data-hover>
              <Bracket className="px-5 py-3 inline-block"><MonoLabel active>{file ? file.name : 'Choose CSV file'}</MonoLabel></Bracket>
              <input type="file" accept=".csv" onChange={(e) => setFile(e.target.files[0])} style={{ display: 'none' }} />
            </label>
            <Pill type="submit" disabled={isUploading}>{isUploading ? 'Parsing' : 'Parse file and add list'}</Pill>
          </form>
        </Step>

        <Step n="02" title="Opening line" hint="The first thing the AI says, before the conversation begins. {{firstName}} is replaced for each person.">
          <textarea aria-label="Opening line" value={scriptTemplate} onChange={(e) => setScriptTemplate(e.target.value)} rows={3} style={fieldStyle} />
        </Step>

        <Step n="03" title="Conversation instructions" hint="How the AI behaves for the rest of the call. Leave it empty to keep the assistant's own prompt from the Vapi dashboard.">
          <textarea aria-label="Conversation instructions" value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)} rows={5} style={fieldStyle}
            placeholder="e.g. You are a sales rep. Ask about their needs and budget, and book a demo if they are interested." />
        </Step>

        <div style={{ borderTop: '1px solid var(--rule)', padding: '28px 0 56px' }}>
          <Pill onClick={handleRunCampaign} disabled={isCampaignRunning || leads.length === 0} style={{ width: '100%', padding: '18px 28px' }}>
            {isCampaignRunning ? 'Dialer running' : 'Fire outbound campaign'}
          </Pill>
        </div>

        <section aria-label="Live activity" style={{ borderTop: '1px solid var(--rule)' }}>
          <div className="flex justify-between py-4">
            <MonoLabel active>Live activity</MonoLabel>
            <MonoLabel>{leads.length} lead{leads.length !== 1 ? 's' : ''}</MonoLabel>
          </div>
          {!leadsLoaded ? (
            <div className="grid gap-3 py-2" aria-label="Loading leads">{[1, 2, 3].map((i) => <Skeleton key={i} h={22} />)}</div>
          ) : leads.length === 0 ? (
            <Bracket className="py-8 px-6 my-2"><MonoLabel>No leads yet. Upload a CSV above to get started.</MonoLabel></Bracket>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full" style={{ fontSize: 14, borderCollapse: 'collapse' }}>
                <thead>
                  <tr>{['ID', 'Name', 'Phone', 'Status'].map((h) => <th key={h} className="text-left py-3 pr-6" style={{ borderBottom: '1px solid var(--rule)' }}><MonoLabel>{h}</MonoLabel></th>)}</tr>
                </thead>
                <tbody>
                  {leads.map((lead) => (
                    <tr key={lead.id} className="ds-row" style={{ borderBottom: '1px solid var(--mute)', transition: 'background-color .25s var(--quart), color .25s var(--quart)' }}>
                      <td className="py-3 pr-6 px-1"><MonoLabel>{lead.id}</MonoLabel></td>
                      <td className="py-3 pr-6">{lead.name}</td>
                      <td className="py-3 pr-6"><MonoLabel>{lead.phone}</MonoLabel></td>
                      <td className="py-3 pr-6"><MonoLabel block active={lead.status === 'called'}>{lead.status}</MonoLabel></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
