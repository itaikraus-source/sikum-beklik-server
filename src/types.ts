/** אותם טיפוסים בדיוק כמו באפליקציה (sikum-beklik-app/src/lib/types.ts). */
export interface StudySection {
  title: string;
  explanation: string;
  bullets: string[];
}

export interface StudyQuestion {
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export interface Flashcard {
  term: string;
  definition: string;
}

export interface StudyResult {
  title: string;
  summary: string;
  sections: StudySection[];
  keyPoints: string[];
  questions: StudyQuestion[];
  flashcards: Flashcard[];
}

export interface SummarizeRequest {
  text: string;
  subject: string;
  imageBase64?: string;
}
