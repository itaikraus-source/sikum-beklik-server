import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { resolveProvider, summarizeWithProvider } from './providers.js';
import type { SummarizeRequest } from './types.js';

const PORT = Number(process.env.PORT ?? 8787);
const APP_TOKEN = process.env.APP_TOKEN ?? '';
const CORS_ORIGIN = process.env.CORS_ORIGIN ?? '*';
const RATE_LIMIT = Number(process.env.RATE_LIMIT_PER_MINUTE ?? 20);
const MAX_TEXT_CHARS = Number(process.env.MAX_TEXT_CHARS ?? 60_000);
const MAX_BODY_BYTES = Number(process.env.MAX_BODY_BYTES ?? 8 * 1024 * 1024);
const AI_TIMEOUT_MS = Number(process.env.AI_TIMEOUT_MS ?? 55_000);

const provider = resolveProvider(process.env);

// --- Rate limit לפי IP (בזיכרון; מספיק לשרת יחיד) ---
const hits = new Map<string, number[]>();
function rateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 10_000) hits.clear();
  return recent.length > RATE_LIMIT;
}

function corsHeaders(req: IncomingMessage): Record<string, string> {
  const origin = req.headers.origin ?? '';
  const allowed =
    CORS_ORIGIN === '*'
      ? '*'
      : CORS_ORIGIN.split(',').map((s) => s.trim()).includes(origin)
        ? origin
        : '';
  return {
    'Access-Control-Allow-Origin': allowed,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, x-app-token, Authorization',
    Vary: 'Origin',
  };
}

function sendJson(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  body: unknown,
): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders(req) });
  res.end(JSON.stringify(body));
}

function sendError(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  message: string,
): void {
  sendJson(req, res, status, { error: message });
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      throw Object.assign(new Error('החומר גדול מדי. נסה טקסט קצר יותר או תמונה קטנה יותר.'), {
        status: 413,
      });
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function authorized(req: IncomingMessage): boolean {
  if (!APP_TOKEN) return true;
  const header = req.headers['x-app-token'];
  const bearer = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
  return header === APP_TOKEN || bearer === APP_TOKEN;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  try {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders(req));
      res.end();
      return;
    }

    if (req.method === 'GET' && url.pathname === '/health') {
      sendJson(req, res, 200, {
        ok: true,
        service: 'sikum-beklik-server',
        provider: provider.name,
        model: provider.model,
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/summarize') {
      const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
      if (rateLimited(ip)) {
        sendError(req, res, 429, 'יותר מדי בקשות. חכה דקה ונסה שוב.');
        return;
      }
      if (!authorized(req)) {
        sendError(req, res, 401, 'אין הרשאה לשרת.');
        return;
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(await readBody(req));
      } catch (e) {
        const status = (e as { status?: number }).status;
        sendError(req, res, status ?? 400, status ? (e as Error).message : 'הבקשה לא תקינה.');
        return;
      }

      const body = (parsed ?? {}) as Partial<SummarizeRequest>;
      const text = typeof body.text === 'string' ? body.text : '';
      const subject = typeof body.subject === 'string' && body.subject.trim() ? body.subject.trim() : 'אחר';
      const imageBase64 = typeof body.imageBase64 === 'string' && body.imageBase64 ? body.imageBase64 : undefined;

      if (!text.trim() && !imageBase64) {
        sendError(req, res, 400, 'לא התקבל חומר. הדבק טקסט או צלם דף מהמחברת.');
        return;
      }
      if (text.length > MAX_TEXT_CHARS) {
        sendError(req, res, 413, `החומר ארוך מדי (מקסימום ${MAX_TEXT_CHARS.toLocaleString('he-IL')} תווים). חלק אותו לשניים.`);
        return;
      }
      if (imageBase64 && imageBase64.length > MAX_BODY_BYTES) {
        sendError(req, res, 413, 'התמונה גדולה מדי. נסה תמונה קטנה יותר.');
        return;
      }

      const result = await summarizeWithProvider(
        provider,
        { text, subject, imageBase64 },
        AI_TIMEOUT_MS,
      );
      sendJson(req, res, 200, result);
      return;
    }

    sendError(req, res, 404, 'לא נמצא.');
  } catch (error) {
    const message =
      error instanceof Error && error.name === 'AbortError'
        ? 'היצירה לקחה יותר מדי זמן. נסה שוב.'
        : error instanceof Error
          ? error.message
          : 'משהו השתבש בשרת. נסה שוב.';
    console.error('[sikum-beklik-server]', error);
    sendError(req, res, 502, message);
  }
});

server.listen(PORT, () => {
  console.log(
    `sikum-beklik-server listening on :${PORT} (provider=${provider.name}, model=${provider.model})`,
  );
});
