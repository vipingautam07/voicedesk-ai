import { useState } from 'react';
import { AudioWaveform, CheckCircle2, CircleAlert, Github, ShieldCheck, Zap } from 'lucide-react';
import Configuration from './components/Configuration.jsx';
import ChatInterface from './components/ChatInterface.jsx';

const initialConfig = { openaiApiKey: '', firecrawlApiKey: '', qdrantUrl: '', qdrantApiKey: '', docUrl: '' };
const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000/api';

export default function App() {
  const [config, setConfig] = useState(initialConfig);
  const [initialized, setInitialized] = useState(false);
  const [initializing, setInitializing] = useState(false);
  const [chatLoading, setChatLoading] = useState(false);
  const [notice, setNotice] = useState(null);
  const [systemInfo, setSystemInfo] = useState(null);
  const [messages, setMessages] = useState([]);
  const [conversationId, setConversationId] = useState(null);
  const tenantId = 'default'; // TODO: derive from login once auth exists

  async function request(path, body) {
    const response = await fetch(`${API_BASE}${path}`, body === undefined
      ? { headers: { 'x-tenant-id': tenantId } }
      : { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-tenant-id': tenantId }, body: JSON.stringify(body) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
    return data;
  }

  async function initialize() {
    setInitializing(true); setNotice(null);
    try {
      const { jobId } = await request('/setup', config);
      let job;
      do { // poll the background ingestion job
        await new Promise((resolve) => setTimeout(resolve, 2000));
        job = await request(`/jobs/${jobId}`);
      } while (job.status === 'queued' || job.status === 'running');
      if (job.status === 'failed') throw new Error(job.error);
      const data = job.result;
      setInitialized(true); setSystemInfo(data); setMessages([]); setConversationId(null);
      setNotice({ type: 'success', text: `${data.documentsStored} pages indexed successfully. You can start asking questions.` });
    } catch (error) { setInitialized(false); setNotice({ type: 'error', text: error.message }); }
    finally { setInitializing(false); }
  }

  const patchMessage = (id, patch) => setMessages((old) => old.map((m) => (m.id === id ? { ...m, ...(typeof patch === 'function' ? patch(m) : patch) } : m)));

  // Reads the SSE stream: meta -> delta* -> done | error.
  async function streamChat(query, onEvent) {
    const response = await fetch(`${API_BASE}/chat/stream`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-tenant-id': tenantId }, body: JSON.stringify({ ...config, query, conversationId }) });
    if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(data.error || `Request failed (${response.status})`); }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let boundary;
      while ((boundary = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
        const event = /^event: (.+)$/m.exec(block)?.[1];
        const data = /^data: (.+)$/m.exec(block)?.[1];
        if (event && data) onEvent(event, JSON.parse(data));
      }
    }
  }

  async function fetchAudio(id, text, voice) {
    try {
      const response = await fetch(`${API_BASE}/tts`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-tenant-id': tenantId }, body: JSON.stringify({ ...config, text, voice }) });
      if (!response.ok) return;
      patchMessage(id, { audioUrl: URL.createObjectURL(await response.blob()), voice });
    } catch { /* audio is optional; the text answer is already shown */ }
  }

  async function ask(query, voice) {
    setChatLoading(true);
    let id = null;
    try {
      await streamChat(query, (event, data) => {
        if (event === 'meta') {
          id = data.messageId; setConversationId(data.conversationId);
          setMessages((old) => [...old, { id, role: 'assistant', text: '', streaming: true }]);
        } else if (event === 'delta') {
          setChatLoading(false); patchMessage(id, (m) => ({ text: m.text + data.text }));
        } else if (event === 'done') {
          patchMessage(id, { text: data.answer, streaming: false, sources: data.sources, details: data.queryDetails, needsHandoff: data.needsHandoff, conversationId: data.conversationId });
          fetchAudio(id, data.answer, voice);
        } else if (event === 'error') throw new Error(data.error);
      });
    } catch (error) {
      const text = `I couldn't process that question: ${error.message}`;
      if (id) patchMessage(id, { text, streaming: false }); else setMessages((old) => [...old, { role: 'assistant', text }]);
    } finally { setChatLoading(false); }
  }

  async function sendFeedback(message, rating) {
    patchMessage(message.id, { rating });
    await fetch(`${API_BASE}/feedback`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-tenant-id': tenantId }, body: JSON.stringify({ conversationId: message.conversationId, messageId: message.id, rating }) }).catch(() => {});
  }

  return <main className="app-shell">
    <header className="topbar"><a className="brand" href="#top"><span className="brand-mark"><AudioWaveform size={21}/></span><span>voice<span className="brand-light">desk</span></span></a><div className="topbar-right"><span className="secure-label"><ShieldCheck size={14}/> PRIVATE SESSION</span><a className="github-link" href="https://github.com/vipingautam07" target="_blank" rel="noreferrer"><Github size={16}/> Project code</a></div></header>
    <section className="hero" id="top"><h1>Turn your docs into<br/><span>a conversation.</span></h1><p>Connect a knowledge base, ask anything, and hear clear answers grounded in your documentation.</p><div className="hero-pills"><span><Zap size={14}/> Local embeddings</span><span><ShieldCheck size={14}/> Source-backed answers</span><span><AudioWaveform size={14}/> Natural voice</span></div></section>
    <div className="workspace"><div className="left-column"><Configuration config={config} setConfig={setConfig} onInitialize={initialize} loading={initializing} initialized={initialized}/>{notice && <div className={`notice ${notice.type}`}>{notice.type === 'success' ? <CheckCircle2 size={17}/> : <CircleAlert size={17}/>}<span>{notice.text}</span></div>}{systemInfo && <div className="indexed-card"><div className="indexed-head"><CheckCircle2 size={17}/><strong>Knowledge base ready</strong></div><div className="indexed-stats"><div><b>{systemInfo.pagesCrawled}</b><small>Pages crawled</small></div><div><b>{systemInfo.documentsStored}</b><small>Pages indexed</small></div><div><b>{systemInfo.embeddingDimensions}</b><small>Vector size</small></div></div><div className="collection-name">Collection <code>{systemInfo.collectionName}</code></div></div>}<div className="side-note"><span className="note-icon"><ShieldCheck size={17}/></span><div><strong>Your keys aren't saved</strong><p>Credentials are sent to your local backend for each operation and aren't written to browser storage.</p></div></div></div><ChatInterface initialized={initialized} config={config} onAsk={ask} loading={chatLoading} messages={messages} setMessages={setMessages} onFeedback={sendFeedback}/></div>
    <footer><span>VOICEDESK <span>·</span> BUILT WITH REACT + NODE.JS</span><span>Firecrawl · FastEmbed · Qdrant · OpenAI</span></footer>
  </main>;
}
