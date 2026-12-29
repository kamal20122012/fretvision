// The AI providers a learner can connect with their own key. Calls go straight from the browser to the provider
// (all four allow it), so the key never passes through FretVision's server and there is no server time limit.

export type ProviderId = 'anthropic' | 'bedrock' | 'openai' | 'google';

export interface AiSettings {
  provider: ProviderId;
  keys: Partial<Record<ProviderId, string>>;
  models: Partial<Record<ProviderId, string>>;
  region: string; // Bedrock only
  remember: boolean; // keep keys after the browser closes (localStorage) instead of for this tab only
  /** Keys that passed a check, with when and how many models they can use. Cleared when the key changes. */
  verified: Partial<Record<ProviderId, { at: number; models: number; key: string }>>;
}

export type KeyStatus = 'none' | 'unchecked' | 'works';

/** none: no key. unchecked: a key nobody has tried yet. works: this exact key passed a check. */
export function keyStatus(s: AiSettings, id: ProviderId): KeyStatus {
  const key = s.keys[id]?.trim();
  if (!key) return 'none';
  const v = s.verified?.[id];
  return v && v.key === fingerprintKey(key) ? 'works' : 'unchecked';
}

/** Enough of a key to notice it changed, without storing it twice. */
export function fingerprintKey(key: string) {
  return `${key.length}:${key.slice(-4)}`;
}

export interface ProviderInfo {
  id: ProviderId;
  label: string;
  short: string;
  keyLabel: string;
  keyPlaceholder: string;
  keyHelp: string;
  keyUrl: string;
  defaultModel: string;
  /** Suggested models, best first, until the provider's own list has been loaded. */
  suggested: string[];
  note?: string;
}

export const PROVIDERS: ProviderInfo[] = [
  {
    id: 'anthropic',
    label: 'Anthropic (Claude)',
    short: 'Claude',
    keyLabel: 'Anthropic API key',
    keyPlaceholder: 'sk-ant-…',
    keyHelp: 'Create one in the Claude Console under API keys.',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    defaultModel: 'claude-opus-5-5',
    suggested: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'],
  },
  {
    id: 'bedrock',
    label: 'Amazon Bedrock (Claude)',
    short: 'Bedrock',
    keyLabel: 'Bedrock API key',
    keyPlaceholder: 'ABSK…',
    keyHelp: 'Create a Bedrock API key in the AWS console (Amazon Bedrock → API keys). It needs access to the model below.',
    keyUrl: 'https://console.aws.amazon.com/bedrock/home#/api-keys',
    defaultModel: 'us.anthropic.claude-opus-5-5',
    suggested: ['us.anthropic.claude-opus-5-5', 'us.anthropic.claude-sonnet-5-5', 'global.anthropic.claude-opus-5-5'],
  },
  {
    id: 'openai',
    label: 'OpenAI (ChatGPT models)',
    short: 'OpenAI',
    keyLabel: 'OpenAI API key',
    keyPlaceholder: 'sk-…',
    keyHelp: 'Create one on the OpenAI platform under API keys. A ChatGPT subscription is separate: use the connector below for that.',
    keyUrl: 'https://platform.openai.com/api-keys',
    defaultModel: 'gpt-6.3-astra',
    suggested: ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-5.5'],
    note: 'FretVision was tuned on Claude; other models may read some pages less accurately.',
  },
  {
    id: 'google',
    label: 'Google (Gemini)',
    short: 'Gemini',
    keyLabel: 'Gemini API key',
    keyPlaceholder: 'AIza…',
    keyHelp: 'Create one in Google AI Studio.',
    keyUrl: 'https://aistudio.google.com/apikey',
    defaultModel: 'gemini-4-neon',
    suggested: ['gemini-4-neon', 'gemini-4-carbon', 'gemini-3.8-flash'],
    note: 'FretVision was tuned on Claude; other models may read some pages less accurately.',
  },
];

export const providerInfo = (id: ProviderId) => PROVIDERS.find((p) => p.id === id)!;

/**
 * The models this key can use, from the provider itself (newest first where the provider says so).
 * Also the cheapest way to check that a key works.
 */
export async function listModels(s: AiSettings, signal?: AbortSignal): Promise<string[]> {
  const key = s.keys[s.provider]?.trim();
  if (!key) throw new Error(`Add your ${providerInfo(s.provider).keyLabel} first.`);
  const get = async (url: string, headers: Record<string, string>) => {
    const res = await fetch(url, { headers, signal });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      const msg = body.match(/"message"\s*:\s*"([^"]+)"/)?.[1] ?? body.slice(0, 160);
      throw new Error(res.status === 401 || res.status === 403 ? `The key was refused (${res.status}). ${msg}` : `${res.status}: ${msg}`);
    }
    return res.json();
  };
  switch (s.provider) {
    case 'anthropic': {
      const j = await get('https://api.anthropic.com/v1/models?limit=100', {
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      });
      return j.data.map((m: { id: string }) => m.id);
    }
    case 'openai': {
      const j = await get('https://api.openai.com/v1/models', { authorization: `Bearer ${key}` });
      return (j.data as { id: string; created: number }[])
        .filter((m) => /^(gpt|o\d|chatgpt)/.test(m.id) && !/(audio|realtime|transcribe|tts|image|search|embedding|instruct)/.test(m.id))
        .sort((a, b) => b.created - a.created)
        .map((m) => m.id);
    }
    case 'google': {
      const j = await get('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { 'x-goog-api-key': key });
      return (j.models as { name: string; supportedGenerationMethods?: string[] }[])
        .filter((m) => m.supportedGenerationMethods?.includes('generateContent') && /gemini/.test(m.name) && !/(tts|image|embedding|live)/.test(m.name))
        .map((m) => m.name.replace(/^models\//, ''))
        .reverse();
    }
    case 'bedrock': {
      const j = await get(`https://bedrock.${s.region || 'us-east-1'}.amazonaws.com/inference-profiles?maxResults=1000`, { authorization: `Bearer ${key}` });
      return (j.inferenceProfileSummaries as { inferenceProfileId: string; status: string }[])
        .filter((p) => p.status === 'ACTIVE' && p.inferenceProfileId.includes('anthropic'))
        .map((p) => p.inferenceProfileId)
        .sort()
        .reverse();
    }
  }
}

// --- Settings persistence -------------------------------------------------------------------------------------

const KEY = 'fretvision.ai';
const DEFAULTS: AiSettings = { provider: 'anthropic', keys: {}, models: {}, region: 'us-east-1', remember: false, verified: {} };

/** Keys live in localStorage only when the learner ticks "remember"; otherwise in this tab's sessionStorage. */
export function loadAiSettings(): AiSettings {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    const tab = JSON.parse(sessionStorage.getItem(KEY) ?? '{}');
    const saved = { ...kept, ...tab };
    return { ...DEFAULTS, ...saved, keys: { ...kept.keys, ...tab.keys }, models: { ...saved.models }, verified: { ...kept.verified, ...tab.verified } };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveAiSettings(s: AiSettings) {
  const json = JSON.stringify(s);
  if (s.remember) {
    localStorage.setItem(KEY, json);
    sessionStorage.removeItem(KEY);
  } else {
    sessionStorage.setItem(KEY, json);
    // Remember the choices, never the keys.
    localStorage.setItem(KEY, JSON.stringify({ ...s, keys: {} }));
  }
}
