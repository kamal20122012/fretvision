// How FretVision gets sheet music read, set up in one of two ways:
//  - an API key (Claude, Bedrock, OpenAI, Gemini) used from this browser: the page is read here in FretVision;
//  - the learner's own Claude or ChatGPT chat, through the MCP connector: the chat reads the page and adds the song.
// Used by the first-run onboarding and by the settings panel on the home page. Every key shows whether it works and
// which one is in use; the connector shows which chat apps have connected and when they last did.
import { useEffect, useRef, useState } from 'react';
import { keyStatus, fingerprintKey, listModels, PROVIDERS, providerInfo, saveAiSettings, type AiSettings, type ProviderId } from '../ai/providers';
import { ago, type ConnectorState } from '../connector';

type Check = { kind: 'idle' } | { kind: 'checking' } | { kind: 'error'; message: string };

export function useSettingsUpdater(settings: AiSettings, onChange: (s: AiSettings) => void) {
  return (patch: Partial<AiSettings>) => {
    const next = { ...settings, ...patch };
    saveAiSettings(next);
    onChange(next);
  };
}

/** The four providers as a list: status on each row, one open at a time to add or change its key. */
export function KeySetup({ settings, onChange, onWorking }: { settings: AiSettings; onChange: (s: AiSettings) => void; onWorking?: (id: ProviderId) => void }) {
  const update = useSettingsUpdater(settings, onChange);
  const [open, setOpen] = useState<ProviderId | null>(() => (keyStatus(settings, settings.provider) === 'works' ? null : settings.provider));
  const [check, setCheck] = useState<Partial<Record<ProviderId, Check>>>({});
  const [models, setModels] = useState<Partial<Record<ProviderId, string[]>>>({});
  const [show, setShow] = useState(false);
  const timer = useRef<number>(0);
  const abort = useRef<AbortController | null>(null);
  const latest = useRef(settings);
  latest.current = settings;

  async function runCheck(id: ProviderId) {
    abort.current?.abort();
    const ctrl = (abort.current = new AbortController());
    const s = latest.current;
    const key = s.keys[id]?.trim();
    if (!key) return;
    setCheck((c) => ({ ...c, [id]: { kind: 'checking' } }));
    try {
      const list = await listModels({ ...s, provider: id }, ctrl.signal);
      setModels((m) => ({ ...m, [id]: list }));
      setCheck((c) => ({ ...c, [id]: { kind: 'idle' } }));
      const cur = latest.current;
      const next = { ...cur, verified: { ...cur.verified, [id]: { at: Date.now(), models: list.length, key: fingerprintKey(key) } } };
      // The first key that works becomes the one in use, unless another working key already is.
      if (keyStatus(cur, cur.provider) !== 'works') next.provider = id;
      saveAiSettings(next);
      onChange(next);
      onWorking?.(id);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setCheck((c) => ({ ...c, [id]: { kind: 'error', message: (e as Error).message } }));
    }
  }

  const setKey = (id: ProviderId, value: string) => {
    update({ keys: { ...settings.keys, [id]: value.trim() } });
    setCheck((c) => ({ ...c, [id]: { kind: 'idle' } }));
    clearTimeout(timer.current);
    // Check a pasted key straight away, so its status is never a guess.
    if (value.trim().length > 15) timer.current = window.setTimeout(() => runCheck(id), 600);
  };
  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <div className="keys">
      <ul className="key-list">
        {PROVIDERS.map((p) => {
          const st = keyStatus(settings, p.id);
          const inUse = settings.provider === p.id && st !== 'none';
          const c = check[p.id] ?? { kind: 'idle' };
          const isOpen = open === p.id;
          const model = settings.models[p.id] ?? p.defaultModel;
          const statusText =
            c.kind === 'checking'
              ? 'Checking the key…'
              : c.kind === 'error'
                ? 'Key refused'
                : st === 'works'
                  ? `Works, ${model}`
                  : st === 'unchecked'
                    ? 'Key added, not checked yet'
                    : 'Not set up';
          const tone = c.kind === 'error' ? 'bad' : c.kind === 'checking' ? 'busy' : st === 'works' ? 'good' : st === 'unchecked' ? 'warn' : 'off';
          return (
            <li key={p.id} className={`key-row ${isOpen ? 'open' : ''} ${inUse ? 'in-use' : ''}`}>
              <button className="key-head" onClick={() => setOpen(isOpen ? null : p.id)} aria-expanded={isOpen}>
                <span className={`dot ${tone}`} aria-hidden />
                <span className="key-name">{p.label}</span>
                <span className="key-status">{statusText}</span>
                {inUse && <span className="badge">In use</span>}
                <svg className="chev" width="14" height="14" viewBox="0 0 24 24" aria-hidden>
                  <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
              {isOpen && (
                <div className="key-body">
                  <label className="field">
                    <span>
                      {p.keyLabel}
                      <a href={p.keyUrl} target="_blank" rel="noreferrer">
                        Get a key
                      </a>
                    </span>
                    <div className="field-row">
                      <input
                        type={show ? 'text' : 'password'}
                        autoComplete="off"
                        spellCheck={false}
                        placeholder={`Paste your key (${p.keyPlaceholder})`}
                        value={settings.keys[p.id] ?? ''}
                        onChange={(e) => setKey(p.id, e.target.value)}
                        autoFocus
                      />
                      <button className="btn-quiet" onClick={() => setShow(!show)}>
                        {show ? 'Hide' : 'Show'}
                      </button>
                      {st !== 'none' && (
                        <button className="btn-quiet" disabled={c.kind === 'checking'} onClick={() => runCheck(p.id)}>
                          Check again
                        </button>
                      )}
                    </div>
                    <em>{p.keyHelp}</em>
                  </label>
                  {c.kind === 'error' && <div className="msg bad">{c.message}</div>}
                  {st === 'works' && c.kind === 'idle' && (
                    <div className="msg good">This key works. It can use {settings.verified[p.id]?.models ?? 'several'} models.</div>
                  )}
                  <div className="field-pair">
                    <label className="field">
                      <span>Model</span>
                      <input
                        list={`models-${p.id}`}
                        value={model}
                        spellCheck={false}
                        onChange={(e) => update({ models: { ...settings.models, [p.id]: e.target.value.trim() } })}
                      />
                      <datalist id={`models-${p.id}`}>
                        {(models[p.id] ?? p.suggested).map((m) => (
                          <option key={m} value={m} />
                        ))}
                      </datalist>
                    </label>
                    {p.id === 'bedrock' && (
                      <label className="field narrow">
                        <span>Region</span>
                        <input value={settings.region} spellCheck={false} onChange={(e) => update({ region: e.target.value.trim() })} />
                      </label>
                    )}
                  </div>
                  {p.note && <p className="fine">{p.note}</p>}
                  {!inUse && st !== 'none' && (
                    <button className="btn-solid" onClick={() => update({ provider: p.id })}>
                      Read music with {p.short}
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <label className="remember">
        <input type="checkbox" checked={settings.remember} onChange={(e) => update({ remember: e.target.checked })} />
        Remember my keys on this device
      </label>
      <p className="fine">
        Keys stay in this browser and go only to the provider you picked, never to FretVision's server. Reading a page uses your own credit
        with them.{!settings.remember && ' Without "remember", keys are forgotten when you close this tab.'}
      </p>
    </div>
  );
}

const STARTER = 'Open this in FretVision so I can learn to play it on guitar.';

type App = 'claude' | 'chatgpt' | 'other';

/** Step-by-step setup for the MCP connector, with a live "connected" status for each chat app. */
export function ConnectorSetup({ connector, initial = 'claude' }: { connector: ConnectorState; initial?: App }) {
  const [app, setApp] = useState<App>(initial);
  const [copied, setCopied] = useState<string | null>(null);
  const copy = (what: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(what);
    setTimeout(() => setCopied(null), 1600);
  };
  const seen = (name: string) => connector.apps.find((a) => a.client === name);
  const claude = seen('Claude');
  const chatgpt = seen('ChatGPT');
  const others = connector.apps.filter((a) => a.client !== 'Claude' && a.client !== 'ChatGPT');

  const Status = ({ name, use }: { name: string; use?: { last_used: string } }) => (
    <li className={use ? 'good' : ''}>
      <span className={`dot ${use ? 'good' : 'off'}`} aria-hidden />
      <b>{name}</b>
      <span>{use ? `Connected, last used ${ago(use.last_used)}` : connector.loaded ? 'Not connected yet' : 'Checking…'}</span>
    </li>
  );

  return (
    <div className="connector">
      <ul className="conn-status" aria-live="polite">
        <Status name="Claude" use={claude} />
        <Status name="ChatGPT" use={chatgpt} />
        {others.map((o) => (
          <Status key={o.client} name={o.client} use={o} />
        ))}
      </ul>

      <div className="seg" role="tablist">
        {(
          [
            ['claude', 'Claude'],
            ['chatgpt', 'ChatGPT'],
            ['other', 'Other apps'],
          ] as [App, string][]
        ).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={app === k} onClick={() => setApp(k)}>
            {label}
          </button>
        ))}
      </div>

      <ol className="steps">
        <li>
          <b>Copy FretVision's connector address</b>
          <div className="field-row">
            <input readOnly value={connector.url} onFocus={(e) => e.target.select()} aria-label="Connector address" />
            <button className="btn-solid" onClick={() => copy('url', connector.url)}>
              {copied === 'url' ? 'Copied' : 'Copy'}
            </button>
          </div>
        </li>
        {app === 'claude' && (
          <>
            <li>
              <b>Add it to Claude</b>
              <span>
                In Claude (web or desktop app), open Settings, then Connectors, and choose Add custom connector. Name it FretVision and paste the
                address.
              </span>
              <a className="btn-quiet" href="https://claude.ai/settings/connectors" target="_blank" rel="noreferrer">
                Open Claude's connector settings
              </a>
            </li>
            <li>
              <b>Sign in to FretVision</b>
              <span>Claude opens a FretVision sign-in window. Sign in with this account and allow access.</span>
            </li>
          </>
        )}
        {app === 'chatgpt' && (
          <>
            <li>
              <b>Turn on Developer mode</b>
              <span>In ChatGPT on the web, open Settings, then Apps, then Advanced settings, and turn on Developer mode. It needs a paid plan.</span>
              <a className="btn-quiet" href="https://chatgpt.com/#settings/Connectors" target="_blank" rel="noreferrer">
                Open ChatGPT's app settings
              </a>
            </li>
            <li>
              <b>Create the FretVision app</b>
              <span>Choose Create app, name it FretVision, paste the address, pick OAuth for authentication, and create it. Sign in to FretVision when asked.</span>
            </li>
          </>
        )}
        {app === 'other' && (
          <li>
            <b>Add it as a remote MCP server</b>
            <span>Any app that supports remote MCP servers with OAuth works: use the address above (Streamable HTTP), then sign in to FretVision when asked.</span>
          </li>
        )}
        <li>
          <b>Send it a sheet</b>
          <span>In a new chat{app === 'chatgpt' ? ' with FretVision turned on' : ''}, attach a photo or PDF of the music and send:</span>
          <div className="field-row">
            <input readOnly value={STARTER} onFocus={(e) => e.target.select()} aria-label="Message to send" />
            <button className="btn-quiet" onClick={() => copy('msg', STARTER)}>
              {copied === 'msg' ? 'Copied' : 'Copy'}
            </button>
          </div>
          <span>Your chat checks the library first, otherwise reads every note, adds the song and replies with a link that opens it here.</span>
        </li>
      </ol>
      <p className="fine">
        The chat can only search the library and add songs to your account, and it reads the music on your own Claude or ChatGPT plan. You can
        disconnect it any time in that app's settings.
      </p>
    </div>
  );
}

export const providerShort = (id: ProviderId) => providerInfo(id).short;
