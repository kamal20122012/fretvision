// The home page's "How your music gets read" panel: a one-line status for each way (API key here, or your Claude /
// ChatGPT chat), opening to the setup for either. A server with its own key (local development) adds a third choice.
import { keyStatus, providerInfo, type AiSettings } from '../ai/providers';
import type { ConnectorState } from '../connector';
import { ConnectorSetup, KeySetup } from './AiSetup';

export type ReadMode = 'own-key' | 'server';
export type AiSection = 'keys' | 'chat' | null;

interface Props {
  settings: AiSettings;
  onChange: (s: AiSettings) => void;
  mode: ReadMode;
  onMode: (m: ReadMode) => void;
  serverModel: string | null; // set when the server has its own key
  connector: ConnectorState;
  open: AiSection;
  onOpen: (o: AiSection) => void;
  attention?: string; // why the panel was opened (e.g. "Add a key first")
}

function Way({ id, open, onOpen, title, sub, summary, tone }: { id: 'keys' | 'chat'; open: AiSection; onOpen: (o: AiSection) => void; title: string; sub: string; summary: string; tone: string }) {
  return (
    <button className={`way ${open === id ? 'open' : ''}`} onClick={() => onOpen(open === id ? null : id)} aria-expanded={open === id}>
      <span className={`dot ${tone}`} aria-hidden />
      <span className="way-text">
        <b>{title}</b>
        <span>{sub}</span>
      </span>
      <span className="way-status">{summary}</span>
      <svg className="chev" width="14" height="14" viewBox="0 0 24 24" aria-hidden>
        <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

export function AiPanel({ settings, onChange, mode, onMode, serverModel, connector, open, onOpen, attention }: Props) {
  const p = providerInfo(settings.provider);
  const st = keyStatus(settings, settings.provider);
  const model = settings.models[settings.provider] ?? p.defaultModel;
  const keySummary =
    mode === 'server'
      ? `This server's key, ${serverModel}`
      : st === 'works'
        ? `${p.short} key works, ${model}`
        : st === 'unchecked'
          ? `${p.short} key added, not checked yet`
          : 'No key yet';
  const keyTone = mode === 'server' || st === 'works' ? 'good' : st === 'unchecked' ? 'warn' : 'off';
  const apps = connector.apps.map((a) => a.client);
  const chatSummary = apps.length ? `${apps.join(' and ')} connected` : connector.loaded ? 'Not connected yet' : 'Checking…';

  return (
    <section className={`ai-panel ${attention ? 'attention' : ''}`} aria-label="How your music gets read">
      <h2 className="ai-title">How your music gets read</h2>
      {attention && <div className="msg warn">{attention}</div>}

      <Way id="keys" open={open} onOpen={onOpen} title="Here in FretVision" sub="With your own API key" summary={keySummary} tone={keyTone} />
      {open === 'keys' && (
        <div className="way-body">
          {serverModel && (
            <div className="seg" role="tablist">
              <button role="tab" aria-selected={mode === 'own-key'} onClick={() => onMode('own-key')}>
                My API key
              </button>
              <button role="tab" aria-selected={mode === 'server'} onClick={() => onMode('server')}>
                This server's key
              </button>
            </div>
          )}
          {mode === 'server' ? (
            <p className="fine">Pages are read with the key configured on this server ({serverModel}).</p>
          ) : (
            <KeySetup settings={settings} onChange={onChange} />
          )}
        </div>
      )}

      <Way
        id="chat"
        open={open}
        onOpen={onOpen}
        title="In your Claude or ChatGPT chat"
        sub="No API key, uses your chat plan"
        summary={chatSummary}
        tone={apps.length ? 'good' : 'off'}
      />
      {open === 'chat' && (
        <div className="way-body">
          <ConnectorSetup connector={connector} />
        </div>
      )}
    </section>
  );
}
