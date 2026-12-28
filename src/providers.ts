import { SYSTEM_PROMPT, repairPrompt, userPrompt } from './prompt.js';
import { mockSummarize } from './mock.js';
import { extractJson, validateStudyResult } from './validate.js';
import type { StudyResult, SummarizeRequest } from './types.js';

export type ProviderName = 'gemini' | 'openai' | 'anthropic' | 'mock';

export interface ProviderConfig {
  name: ProviderName;
  apiKey: string;
  model: string;
}

const DEFAULT_MODELS: Record<Exclude<ProviderName, 'mock'>, string> = {
  // זול, תומך בעברית ובתמונות. אפשר להחליף ב-AI_MODEL למודל חזק יותר.
  gemini: 'gemini-3.5-flash-lite',
  openai: 'gpt-4o-mini',
  anthropic: 'claude-sonnet-4-5',
};

export function resolveProvider(env: NodeJS.ProcessEnv): ProviderConfig {
  const forced = (env.AI_PROVIDER ?? '').toLowerCase() as ProviderName | '';
  if (env.MOCK_AI === '1' || forced === 'mock') {
    return { name: 'mock', apiKey: '', model: 'mock' };
  }
  const candidates: Array<[Exclude<ProviderName, 'mock'>, string | undefined]> = [
    ['gemini', env.GEMINI_API_KEY],
    ['openai', env.OPENAI_API_KEY],
    ['anthropic', env.ANTHROPIC_API_KEY],
  ];
  for (const [name, key] of candidates) {
    if (forced && forced !== name) continue;
    if (key) return { name, apiKey: key, model: env.AI_MODEL || DEFAULT_MODELS[name] };
  }
  throw new Error(
    'לא הוגדר מפתח API. הגדר GEMINI_API_KEY או OPENAI_API_KEY או ANTHROPIC_API_KEY, או MOCK_AI=1 לבדיקות.',
  );
}

interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function imageParts(req: SummarizeRequest): { mime: string; data: string } | null {
  if (!req.imageBase64) return null;
  const match = req.imageBase64.match(/^data:([^;]+);base64,(.*)$/s);
  if (match) return { mime: match[1], data: match[2] };
  return { mime: 'image/jpeg', data: req.imageBase64 };
}

async function callGemini(
  cfg: ProviderConfig,
  req: SummarizeRequest,
  turns: ChatTurn[],
  timeoutMs: number,
): Promise<string> {
  const img = imageParts(req);
  const contents = turns.map((t, i) => {
    const parts: unknown[] = [{ text: t.text }];
    if (i === 0 && img) parts.push({ inlineData: { mimeType: img.mime, data: img.data } });
    return { role: t.role === 'assistant' ? 'model' : 'user', parts };
  });
  const res = await fetchWithTimeout(
    `https://generativelanguage.googleapis.com/v1beta/models/${cfg.model}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents,
        generationConfig: { responseMimeType: 'application/json', temperature: 0.4 },
      }),
    },
    timeoutMs,
  );
  if (!res.ok) throw new Error(`Gemini החזיר שגיאה ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
  if (!text) throw new Error('Gemini החזיר תשובה ריקה');
  return text;
}

async function callOpenAI(
  cfg: ProviderConfig,
  req: SummarizeRequest,
  turns: ChatTurn[],
  timeoutMs: number,
): Promise<string> {
  const img = imageParts(req);
  const messages: unknown[] = [{ role: 'system', content: SYSTEM_PROMPT }];
  turns.forEach((t, i) => {
    if (i === 0 && img) {
      messages.push({
        role: 'user',
        content: [
          { type: 'text', text: t.text },
          { type: 'image_url', image_url: { url: `data:${img.mime};base64,${img.data}` } },
        ],
      });
    } else {
      messages.push({ role: t.role, content: t.text });
    }
  });
  const res = await fetchWithTimeout(
    'https://api.openai.com/v1/chat/completions',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify({
        model: cfg.model,
        messages,
        response_format: { type: 'json_object' },
        temperature: 0.4,
      }),
    },
    timeoutMs,
  );
  if (!res.ok) throw new Error(`OpenAI החזיר שגיאה ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = data.choices?.[0]?.message?.content ?? '';
  if (!text) throw new Error('OpenAI החזיר תשובה ריקה');
  return text;
}

async function callAnthropic(
  cfg: ProviderConfig,
  req: SummarizeRequest,
  turns: ChatTurn[],
  timeoutMs: number,
): Promise<string> {
  const img = imageParts(req);
  const messages = turns.map((t, i) => {
    const content: unknown[] = [];
    if (i === 0 && img) {
      content.push({
        type: 'image',
        source: { type: 'base64', media_type: img.mime, data: img.data },
      });
    }
    content.push({ type: 'text', text: t.text });
    return { role: t.role, content };
  });
  const res = await fetchWithTimeout(
    'https://api.anthropic.com/v1/messages',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': cfg.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: cfg.model,
        max_tokens: 8192,
        system: SYSTEM_PROMPT,
        messages,
        temperature: 0.4,
      }),
    },
    timeoutMs,
  );
  if (!res.ok) throw new Error(`Anthropic החזיר שגיאה ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = (await res.json()) as { content?: Array<{ type: string; text?: string }> };
  const text = (data.content ?? [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text ?? '')
    .join('');
  if (!text) throw new Error('Anthropic החזיר תשובה ריקה');
  return text;
}

const CALLERS = { gemini: callGemini, openai: callOpenAI, anthropic: callAnthropic } as const;

/**
 * מריץ את המודל, מאמת את הפלט, ואם צריך מבקש תיקון פעם אחת.
 * מחזיר רק תוצאה שעברה אימות מלא של חוזה האפליקציה.
 */
export async function summarizeWithProvider(
  cfg: ProviderConfig,
  req: SummarizeRequest,
  timeoutMs: number,
): Promise<StudyResult> {
  if (cfg.name === 'mock') {
    const { result, problems } = validateStudyResult(mockSummarize(req));
    if (!result) throw new Error(`פלט mock לא תקין: ${problems.join('; ')}`);
    return result;
  }
  const call = CALLERS[cfg.name];
  const turns: ChatTurn[] = [{ role: 'user', text: userPrompt(req) }];

  for (let attempt = 0; attempt < 2; attempt++) {
    const rawText = await call(cfg, req, turns, timeoutMs);
    let parsed: unknown;
    try {
      parsed = extractJson(rawText);
    } catch {
      if (attempt === 0) {
        turns.push({ role: 'assistant', text: rawText.slice(0, 2000) });
        turns.push({ role: 'user', text: repairPrompt(['הפלט לא היה JSON תקין']) });
        continue;
      }
      throw new Error('המודל החזיר תשובה לא תקינה. נסה שוב.');
    }
    const { result, problems } = validateStudyResult(parsed);
    if (result) return result;
    if (attempt === 0) {
      turns.push({ role: 'assistant', text: rawText.slice(0, 8000) });
      turns.push({ role: 'user', text: repairPrompt(problems) });
      continue;
    }
    throw new Error('המודל החזיר סיכום חסר. נסה שוב, או קצר את החומר.');
  }
  throw new Error('המודל החזיר תשובה לא תקינה. נסה שוב.');
}
