// Whether the learner has connected FretVision to their Claude or ChatGPT chat (the MCP connector), and when they
// last used it. The server records each signed-in call to /api/mcp.
import { useEffect, useState } from 'react';

export interface ConnectedApp {
  client: string; // "Claude", "ChatGPT", or the app's domain
  first_used: string;
  last_used: string;
  calls: number;
}

export interface ConnectorState {
  url: string;
  apps: ConnectedApp[];
  loaded: boolean;
}

/** Poll the connector status (every `everyMs` while the page is visible), for live "Connected" badges. */
export function useConnector(getToken: () => Promise<string | null>, everyMs = 0): ConnectorState {
  const [state, setState] = useState<ConnectorState>({ url: `${location.origin}/api/mcp`, apps: [], loaded: false });
  useEffect(() => {
    let stop = false;
    const load = async () => {
      if (document.hidden) return;
      try {
        const token = await getToken();
        const res = await fetch('/api/connector', { headers: token ? { authorization: `Bearer ${token}` } : {} });
        if (!res.ok) throw new Error(String(res.status));
        const j = await res.json();
        if (!stop) setState({ url: j.url, apps: j.apps, loaded: true });
      } catch {
        if (!stop) setState((s) => ({ ...s, loaded: true }));
      }
    };
    load();
    const t = everyMs ? setInterval(load, everyMs) : 0;
    return () => {
      stop = true;
      if (t) clearInterval(t);
    };
    // getToken changes identity on every render; the status only needs loading once per mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [everyMs]);
  return state;
}

export function ago(iso: string) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}
