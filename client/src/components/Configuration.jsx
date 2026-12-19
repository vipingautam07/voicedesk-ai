import { useState } from 'react';
import { KeyRound, Globe, Database, Flame, ChevronDown, ChevronUp, Eye, EyeOff } from 'lucide-react';

function SecretField({ label, value, onChange, placeholder }) {
  const [visible, setVisible] = useState(false);
  return <label className="field"><span>{label}</span><div className="secret-wrap"><input type={visible ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} autoComplete="off"/><button className="icon-button" type="button" onClick={() => setVisible(!visible)} aria-label={visible ? 'Hide key' : 'Show key'}>{visible ? <EyeOff size={16}/> : <Eye size={16}/>}</button></div></label>;
}

export default function Configuration({ config, setConfig, onInitialize, loading, initialized }) {
  const [open, setOpen] = useState(true);
  const update = (key) => (value) => setConfig((old) => ({ ...old, [key]: value }));
  return <section className="panel config-panel">
    <button className="panel-heading panel-heading-button" onClick={() => setOpen(!open)} type="button">
      <span className="heading-icon"><KeyRound size={18}/></span><span><strong>Connect your services</strong><small>Credentials stay in this browser session</small></span>{open ? <ChevronUp size={18}/> : <ChevronDown size={18}/>}
    </button>
    {open && <div className="config-body">
      <SecretField label="OpenAI API key" value={config.openaiApiKey} onChange={update('openaiApiKey')} placeholder="sk-..."/>
      <SecretField label="Firecrawl API key" value={config.firecrawlApiKey} onChange={update('firecrawlApiKey')} placeholder="fc-..."/>
      <label className="field"><span>Qdrant cluster URL</span><div className="input-icon"><Globe size={16}/><input value={config.qdrantUrl} onChange={(e) => update('qdrantUrl')(e.target.value)} placeholder="https://your-cluster.qdrant.io:6333"/></div></label>
      <SecretField label="Qdrant API key" value={config.qdrantApiKey} onChange={update('qdrantApiKey')} placeholder="Your Qdrant API key"/>
      <label className="field"><span>Documentation website URL</span><div className="input-icon"><Globe size={16}/><input value={config.docUrl} onChange={(e) => update('docUrl')(e.target.value)} placeholder="https://docs.example.com"/></div></label>
      <div className="config-note"><Database size={15}/><span>Uses local BGE-small embeddings (384 dimensions). First initialization downloads the model to the server.</span></div>
      <button className="primary-button full-button" disabled={loading} onClick={onInitialize}>{loading ? <><span className="spinner"/> Initializing knowledge base…</> : initialized ? 'Refresh knowledge base' : 'Initialize system'}<span>→</span></button>
    </div>}
  </section>;
}
