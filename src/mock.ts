import type { StudyResult, SummarizeRequest } from './types.js';

/**
 * מצב mock לבדיקות: בונה תשובה תקינה מהחומר עצמו, בלי מפתח ובלי עלות.
 * זו לא איכות AI — רק כדי לבדוק שהשרת והאפליקציה מדברים נכון.
 */
export function mockSummarize(req: SummarizeRequest): StudyResult {
  const text = req.text.trim();
  const paragraphs = text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 20);
  const blocks = paragraphs.length > 0 ? paragraphs : [text];
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 15);

  const sections = blocks.slice(0, 7).map((p, i) => ({
    title: `נושא ${i + 1}`,
    explanation: p.slice(0, 400),
    bullets: p
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 10)
      .slice(0, 4),
  }));
  while (sections.length < 2) {
    sections.push({ title: 'סיכום', explanation: text.slice(0, 300), bullets: sentences.slice(0, 3) });
  }

  const keyPoints = sentences.slice(0, 8);
  while (keyPoints.length < 4) keyPoints.push(`נקודה מרכזית ב${req.subject || 'חומר'}`);

  const questions = sentences.slice(0, 6).map((s, i) => {
    const correct = s.slice(0, 80);
    const options = [correct, 'לא מופיע בחומר', 'ההפך ממה שכתוב בחומר', 'אין קשר לנושא'];
    const correctIndex = i % 4;
    [options[0], options[correctIndex]] = [options[correctIndex], options[0]];
    return {
      question: `איזו טענה מופיעה בחומר? (שאלת mock ${i + 1})`,
      options,
      correctIndex,
      explanation: `התשובה הנכונה היא: ${correct}`,
    };
  });
  while (questions.length < 4) {
    questions.push({
      question: 'מה הנושא המרכזי בחומר?',
      options: [req.subject || 'החומר', 'משהו אחר', 'אין נושא', 'לא ידוע'],
      correctIndex: 0,
      explanation: `התשובה הנכונה היא: ${req.subject || 'החומר'}`,
    });
  }

  const flashcards = sentences.slice(0, 8).map((s, i) => ({
    term: `מושג ${i + 1}`,
    definition: s.slice(0, 140),
  }));
  while (flashcards.length < 4) {
    flashcards.push({ term: `מושג ${flashcards.length + 1}`, definition: 'הגדרה לדוגמה ממצב mock' });
  }

  return {
    title: `סיכום ${req.subject || 'חומר'} (mock)`,
    summary:
      (blocks.map((p) => p.slice(0, 350)).join('\n\n') ||
        'מצב mock: לא התקבל טקסט, רק תמונה. בשרת אמיתי המודל קורא את התמונה.') +
      '\n\nזהו פלט mock לבדיקות בלבד, לא סיכום AI אמיתי.',
    sections,
    keyPoints,
    questions,
    flashcards,
  };
}
