import type { StudyResult } from './types.js';

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function strArray(v: unknown, max: number): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v) {
    const s = str(item);
    if (s && !out.includes(s)) out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

/** מילים משמעותיות להשוואת התשובה הנכונה מול ההסבר. */
function significantWords(s: string): string[] {
  return s
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);
}

/**
 * בדיקת עקביות: ההסבר צריך להזכיר את התשובה הנכונה או חלק משמעותי ממנה.
 * זו בדיקה היוריסטית — היא תופסת מקרים שבהם correctIndex סותר את ההסבר,
 * אבל לא פוסלת הסבר שמנוסח במילים אחרות לגמרי כשהתשובה קצרה (מספר/שנה).
 */
export function explanationMatchesAnswer(correct: string, explanation: string): boolean {
  const c = correct.trim();
  if (!c || !explanation.trim()) return false;
  if (explanation.includes(c)) return true;
  const words = significantWords(c);
  if (words.length === 0) return true; // תשובה כמו "1948" — אין מה להשוות
  const hits = words.filter((w) => explanation.includes(w)).length;
  return hits >= Math.ceil(words.length / 2);
}

export interface ValidationResult {
  result: StudyResult | null;
  problems: string[];
}

/** מנרמל ובודק פלט של מודל. מחזיר null + רשימת בעיות אם הפלט לא שמיש. */
export function validateStudyResult(raw: unknown): ValidationResult {
  const problems: string[] = [];
  if (!isRecord(raw)) return { result: null, problems: ['הפלט אינו אובייקט JSON'] };

  const title = str(raw.title);
  const summary = str(raw.summary);
  if (!title) problems.push('חסרה כותרת');
  if (summary.length < 80) problems.push('הסיכום קצר מדי');

  const sections = (Array.isArray(raw.sections) ? raw.sections : [])
    .filter(isRecord)
    .map((s) => ({
      title: str(s.title),
      explanation: str(s.explanation),
      bullets: strArray(s.bullets, 8),
    }))
    .filter((s) => s.title && s.explanation)
    .slice(0, 10);
  if (sections.length < 2) problems.push('צריך לפחות 2 נושאים בפירוק');

  const keyPoints = strArray(raw.keyPoints, 12);
  if (keyPoints.length < 4) problems.push('צריך לפחות 4 נקודות חשובות');

  const questions = (Array.isArray(raw.questions) ? raw.questions : [])
    .filter(isRecord)
    .map((q) => ({
      question: str(q.question),
      options: strArray(q.options, 4),
      correctIndex: typeof q.correctIndex === 'number' ? Math.trunc(q.correctIndex) : -1,
      explanation: str(q.explanation),
    }))
    .filter(
      (q) =>
        q.question &&
        q.options.length === 4 &&
        q.correctIndex >= 0 &&
        q.correctIndex < 4 &&
        q.explanation &&
        explanationMatchesAnswer(q.options[q.correctIndex], q.explanation),
    )
    .slice(0, 8);
  if (questions.length < 4) problems.push('צריך לפחות 4 שאלות תקינות עם הסבר תואם');

  const flashcards = (Array.isArray(raw.flashcards) ? raw.flashcards : [])
    .filter(isRecord)
    .map((f) => ({ term: str(f.term), definition: str(f.definition) }))
    .filter((f) => f.term && f.definition && f.term.length <= 60)
    .slice(0, 14);
  if (flashcards.length < 4) problems.push('צריך לפחות 4 כרטיסיות');

  if (problems.length > 0) return { result: null, problems };
  return {
    result: { title, summary, sections, keyPoints, questions, flashcards },
    problems: [],
  };
}

/** מחלץ JSON מטקסט של מודל, גם אם עטף אותו בגדרות קוד או טקסט מסביב. */
export function extractJson(text: string): unknown {
  const cleaned = text.replace(/```(?:json)?/gi, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error('לא נמצא JSON בפלט המודל');
  }
}
