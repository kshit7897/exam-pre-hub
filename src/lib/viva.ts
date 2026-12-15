import pp1 from "@/content/viva/pp1.json";
import bwd from "@/content/viva/bwd.json";

// One viva question: a short spoken answer, not a written one.
export type VivaQuestion = {
  id: string;
  q: string;
  a: string; // 1-3 lines; "\n" starts a new line
  code?: string; // small code snippet to explain the logic
  f?: string; // likely follow-up question from the examiner
  imp?: boolean; // asked often in BCA sem 1 viva (my estimate)
  extra?: boolean; // not on the slides, but commonly asked
  write?: boolean; // the examiner asks to write it (syntax, a program): answered by typing, checked against `code`
};

// weight: how often the voice viva picks from this unit (default 1). PP1 leans on the C basics.
export type VivaUnit = { id: string; title: string; weight?: number; questions: VivaQuestion[] };

export type VivaSubject = {
  id: string;
  name: string;
  fullName: string;
  code: string;
  subtitle: string;
  units: VivaUnit[];
  tips: string[];
};

// Add a new viva subject: create src/content/viva/<id>.json and list it here.
export const vivaSubjects: VivaSubject[] = [pp1 as VivaSubject, bwd as VivaSubject];

export function getViva(id: string): VivaSubject | undefined {
  return vivaSubjects.find((s) => s.id === id);
}

export function countViva(s: VivaSubject) {
  const all = s.units.flatMap((u) => u.questions);
  return { total: all.length, imp: all.filter((q) => q.imp).length };
}
