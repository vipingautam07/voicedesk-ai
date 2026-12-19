import { useState } from 'react';
import { ArrowUp, Volume2, Download, ExternalLink, Bot, UserRound, Sparkles, LoaderCircle, ThumbsUp, ThumbsDown, Headset } from 'lucide-react';

const voices = ['alloy','ash','ballad','coral','echo','fable','onyx','nova','sage','shimmer','verse'];

export default function ChatInterface({ initialized, config, onAsk, loading, messages, setMessages, onFeedback }) {
  const [query, setQuery] = useState('');
  const [voice, setVoice] = useState('coral');
  async function submit(event) {
    event.preventDefault();
    const clean = query.trim();
    if (!clean || loading) return;
    setQuery('');
    setMessages((old) => [...old, { role: 'user', text: clean }]);
    await onAsk(clean, voice);
  }
  return <section className="panel chat-panel">
    <div className="chat-top"><div><div className="eyebrow">KNOWLEDGE ASSISTANT</div><h2>Ask your documentation</h2><p>Get grounded answers with a voice response.</p></div><div className="voice-select"><Volume2 size={16}/><select value={voice} onChange={(e) => setVoice(e.target.value)} aria-label="Select voice">{voices.map((v) => <option key={v} value={v}>{v[0].toUpperCase()+v.slice(1)}</option>)}</select></div></div>
    <div className="conversation">
      {messages.length === 0 && <div className="empty-state"><div className="empty-orb"><Sparkles size={25}/></div><h3>Your documentation, ready to talk.</h3><p>{initialized ? 'Ask a question about the website you crawled.' : 'Connect your services and initialize a knowledge base to begin.'}</p><div className="suggestions">{['How do I get started?','Explain the authentication process','Where can I find troubleshooting steps?'].map((q) => <button disabled={!initialized || loading} key={q} onClick={() => { setQuery(q); }}>{q}<ArrowUp size={14}/></button>)}</div></div>}
      {messages.map((message, index) => <div className={`message-row ${message.role}`} key={index}><div className="avatar">{message.role === 'assistant' ? <Bot size={17}/> : <UserRound size={17}/>}</div><div className="message-content"><span className="message-label">{message.role === 'assistant' ? 'VOICEDESK' : 'YOU'}</span><div className="message-bubble">{message.text}{message.streaming && <span> ▍</span>}</div>{message.sources?.length > 0 && <div className="sources"><span>Sources</span>{message.sources.map((source) => <a href={source} key={source} target="_blank" rel="noreferrer">{source}<ExternalLink size={12}/></a>)}</div>}{message.audioUrl && <div className="audio-result"><audio controls src={message.audioUrl}/><a className="download-link" href={message.audioUrl} download={`voice-response-${voice}.mp3`}><Download size={14}/> Download MP3</a></div>}{message.needsHandoff && <div className="sources"><span><Headset size={13}/> A support agent has been notified</span></div>}{message.role === 'assistant' && message.id && !message.streaming && <div className="audio-result"><button type="button" className="download-link" disabled={!!message.rating} onClick={() => onFeedback(message, 'up')} aria-label="Helpful"><ThumbsUp size={14}/></button><button type="button" className="download-link" disabled={!!message.rating} onClick={() => onFeedback(message, 'down')} aria-label="Not helpful"><ThumbsDown size={14}/></button>{message.rating && <small>Thanks for the feedback</small>}</div>}{message.details && <small className="details">{message.details.resultsFound} passages{message.details.topScore != null ? ` · score ${message.details.topScore.toFixed(2)}` : ''}{message.voice ? ` · ${message.voice} voice` : ''}</small>}</div></div>)}
      {loading && <div className="message-row assistant"><div className="avatar"><Bot size={17}/></div><div className="message-content"><span className="message-label">VOICEDESK</span><div className="thinking"><LoaderCircle size={16} className="spin"/> Searching knowledge base and generating voice response…</div></div></div>}
    </div>
    <form className="composer" onSubmit={submit}><input value={query} onChange={(e) => setQuery(e.target.value)} disabled={!initialized || loading} placeholder={initialized ? 'Ask a question about your documentation…' : 'Initialize the system to start asking questions'} /><button type="submit" disabled={!initialized || loading || !query.trim()} aria-label="Send question"><ArrowUp size={19}/></button></form>
    <div className="chat-foot">AI-generated answers can be inaccurate. Verify important details against the source documentation.</div>
  </section>;
}
