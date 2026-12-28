import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { validateStudyResult, extractJson, explanationMatchesAnswer } from '../dist/validate.js';

const PORT = 18787;
const BASE = `http://127.0.0.1:${PORT}`;
let server;

const MATERIAL = `המהפכה התעשייתית החלה באנגליה במאה השמונה עשרה, כאשר המצאת מנוע הקיטור אפשרה להפעיל מכונות במפעלים במקום בעבודת ידיים. הייצור עבר מבתי מלאכה קטנים למפעלים גדולים, והתפוקה גדלה מאוד.

העיור היה תוצאה מרכזית של המהפכה. אנשים עברו מהכפרים לערים כדי לעבוד במפעלים, והערים גדלו במהירות. תנאי המגורים היו קשים, עם צפיפות וזיהום, וילדים עבדו שעות ארוכות.

בתגובה לתנאים הקשים קמו איגודי עובדים שדרשו שכר הוגן וקיצור יום העבודה. בהמשך נחקקו חוקים שהגבילו עבודת ילדים ושיפרו את תנאי העבודה במפעלים.`;

before(async () => {
  server = spawn('node', ['dist/index.js'], {
    env: { ...process.env, MOCK_AI: '1', PORT: String(PORT), APP_TOKEN: 'test-token', MAX_TEXT_CHARS: '5000' },
    stdio: 'pipe',
  });
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(`${BASE}/health`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start');
});

after(() => server?.kill());

test('GET /health', async () => {
  const r = await fetch(`${BASE}/health`);
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.ok, true);
  assert.equal(body.provider, 'mock');
});

test('POST /summarize מחזיר תוצאה לפי חוזה האפליקציה', async () => {
  const r = await fetch(`${BASE}/summarize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-app-token': 'test-token' },
    body: JSON.stringify({ text: MATERIAL, subject: 'היסטוריה' }),
  });
  assert.equal(r.status, 200);
  const body = await r.json();
  // בדיוק הבדיקה שהאפליקציה עושה ב-isStudyResult, ועוד
  assert.equal(typeof body.title, 'string');
  assert.equal(typeof body.summary, 'string');
  assert.ok(Array.isArray(body.sections) && body.sections.length >= 2);
  assert.ok(Array.isArray(body.keyPoints) && body.keyPoints.length >= 4);
  assert.ok(Array.isArray(body.questions) && body.questions.length >= 4);
  assert.ok(Array.isArray(body.flashcards) && body.flashcards.length >= 4);
  for (const q of body.questions) {
    assert.equal(q.options.length, 4);
    assert.ok(q.correctIndex >= 0 && q.correctIndex < 4);
    assert.ok(explanationMatchesAnswer(q.options[q.correctIndex], q.explanation));
  }
  const { result, problems } = validateStudyResult(body);
  assert.deepEqual(problems, []);
  assert.ok(result);
});

test('קלט ריק נדחה בעברית', async () => {
  const r = await fetch(`${BASE}/summarize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-app-token': 'test-token' },
    body: JSON.stringify({ text: '  ', subject: 'היסטוריה' }),
  });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /לא התקבל חומר/);
});

test('טקסט גדול מדי נדחה', async () => {
  const r = await fetch(`${BASE}/summarize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-app-token': 'test-token' },
    body: JSON.stringify({ text: 'א'.repeat(6000), subject: 'אחר' }),
  });
  assert.equal(r.status, 413);
});

test('בלי טוקן נדחה כש-APP_TOKEN מוגדר', async () => {
  const r = await fetch(`${BASE}/summarize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: MATERIAL, subject: 'היסטוריה' }),
  });
  assert.equal(r.status, 401);
});

test('אימות פוסל שאלה שההסבר סותר את התשובה', () => {
  assert.equal(explanationMatchesAnswer('מנוע הקיטור', 'התשובה היא מנוע הקיטור כי הוא הפעיל מכונות'), true);
  assert.equal(explanationMatchesAnswer('מנוע הקיטור', 'התשובה היא החשמל כי הוא האיר את הערים'), false);
  const bad = {
    title: 'x',
    summary: 'א'.repeat(100),
    sections: [
      { title: 'א', explanation: 'הסבר', bullets: [] },
      { title: 'ב', explanation: 'הסבר', bullets: [] },
    ],
    keyPoints: ['1', '2', '3', '4'],
    questions: Array.from({ length: 4 }, () => ({
      question: 'שאלה?',
      options: ['מנוע הקיטור', 'חשמל', 'רוח', 'מים'],
      correctIndex: 0,
      explanation: 'התשובה היא החשמל',
    })),
    flashcards: Array.from({ length: 4 }, (_, i) => ({ term: `מושג ${i}`, definition: 'הגדרה' })),
  };
  assert.equal(validateStudyResult(bad).result, null);
});

test('extractJson מתמודד עם גדרות קוד', () => {
  assert.deepEqual(extractJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(extractJson('הנה: {"a":2} סוף'), { a: 2 });
});
