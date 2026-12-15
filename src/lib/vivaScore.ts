// Checks a spoken viva answer against the model answer, without any AI or API.
// The model answer's important words are its keywords. The score is how many of them the student said,
// with some slack for speech-recognition spelling ("print f" → printf) and word forms (compile / compiler).

const STOP = new Set(
  (
    "a an the is are was were be been being am do does did done doing have has had having of in on at to for from by with " +
    "without into onto over under about as and or but if then else than so such that this these those there here it its " +
    "itself they them their we our us you your i me my he she his her him what which who whom whose when where why how " +
    "all any both each every few more most other some no not nor only own same too very can could will would shall should " +
    "may might must just also etc eg ie via per up down out off again further once while because until after before " +
    "between through during above below dont doesnt isnt cant thats whats lets called call calls use used uses using " +
    "means mean meaning example examples thing things way ways make makes made get gets give gives given need needs " +
    "needed like lot many much new type types kind help helps let say says said tell tells know see show shows yes okay ok"
  ).split(" "),
);

// Two-letter words that still mean something in these subjects.
const SHORT_KEEP = new Set(["os", "ip", "ai", "js", "id", "ui", "ux", "pc", "io"]);

const NUMBERS: Record<string, string> = {
  zero: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6",
  seven: "7", eight: "8", nine: "9", ten: "10", eleven: "11", twelve: "12",
};

const SAME_WORD: Record<string, string> = { mod: "modulus", modulo: "modulus", programme: "program", colour: "color" };

const FILLERS = new Set(["um", "umm", "ummm", "uh", "uhh", "hmm", "hmmm", "er", "erm", "matlab", "basically", "actually"]);

/**
 * Lowercase words, with symbols and spoken forms made the same on both sides.
 * joinLetters is for speech only: letters spoken one by one ("w w w") become one word. Model answers are left
 * alone, because there single letters are variables (A = A + B).
 */
export function words(text: string, joinLetters = false): string[] {
  const t = text
    .toLowerCase()
    .replace(/c\s*\+\+|\bc plus plus\b/g, " cpp ")
    .replace(/%/g, " modulus ")
    .replace(/&/g, " and ")
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9]+/g, " ");
  const raw = t.split(" ").filter(Boolean).map((w) => NUMBERS[w] ?? SAME_WORD[w] ?? w);
  if (!joinLetters) return raw;

  // "a" and "i" are real words, so they never start a run.
  const out: string[] = [];
  let run = "";
  for (const w of raw) {
    if (/^[b-hj-z]$/.test(w) || (run && /^[a-z]$/.test(w))) {
      run += w;
      continue;
    }
    if (run) out.push(run);
    run = "";
    out.push(w);
  }
  if (run) out.push(run);
  return out;
}

function isKeyword(w: string) {
  if (STOP.has(w)) return false;
  if (/^\d+$/.test(w)) return true;
  return w.length >= 3 || SHORT_KEEP.has(w);
}

/** Words that carry meaning: no "the", "is", "used"... */
export function contentWords(text: string): string[] {
  return words(text).filter(isKeyword);
}

function editDistance(a: string, b: string) {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const keep = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = keep;
    }
  }
  return prev[b.length];
}

/** Same word, another form of it (loop / loops, compile / compiler) or a small mishearing. */
export function similar(a: string, b: string) {
  if (a === b) return true;
  if (/\d/.test(a) || /\d/.test(b)) return false;
  const min = Math.min(a.length, b.length);
  const diff = Math.abs(a.length - b.length);
  let p = 0;
  while (p < min && a[p] === b[p]) p++;
  if (p === min && min >= 3 && diff <= 3) return true;
  if (p >= 5 && p >= Math.ceil(min * 0.75)) return true;
  if (min >= 5 && diff <= 2 && editDistance(a, b) <= (min >= 8 ? 2 : 1)) return true;
  return false;
}

type Keyword = { word: string; weight: number };

const EXAMPLE_START = /\b(?:for example|for instance|examples?|e\.g\.|such as)\b/i;

/** Keywords of a model answer. Words after "Example" count half; words the question already says count less. */
export function keywordsOf(question: string, answer: string): Keyword[] {
  const asked = new Set(contentWords(question));
  const list: Keyword[] = [];
  const add = (w: string, weight: number) => {
    const have = list.find((k) => similar(k.word, w));
    if (have) have.weight = Math.max(have.weight, weight);
    else list.push({ word: w, weight });
  };

  for (const sentence of answer.split(/\n|(?<=[.!?])\s+/)) {
    const m = EXAMPLE_START.exec(sentence);
    const core = m ? sentence.slice(0, m.index) : sentence;
    const extra = m ? sentence.slice(m.index) : "";
    for (const w of contentWords(core)) add(w, 1);
    for (const w of contentWords(extra)) add(w, 0.5);
  }
  for (const k of list) if ([...asked].some((q) => similar(q, k.word))) k.weight *= 0.4;
  return list;
}

export type Grade = { score: number; matched: string[]; missed: string[] };

/** Score out of 10 for a spoken answer. */
export function gradeAnswer(question: string, answer: string, spoken: string): Grade {
  const keys = keywordsOf(question, answer);
  const said = words(spoken, true);
  // Pairs joined too, so "print f" or "java script" also count.
  const pool = new Set(said);
  for (let i = 0; i + 1 < said.length; i++) pool.add(said[i] + said[i + 1]);
  const heard = [...pool];

  const matched: Keyword[] = [];
  const missed: Keyword[] = [];
  for (const k of keys) (heard.some((w) => similar(k.word, w)) ? matched : missed).push(k);

  const total = keys.reduce((s, k) => s + k.weight, 0);
  let score: number;
  if (!said.length) score = 0;
  else if (total === 0) score = 5;
  else {
    const got = matched.reduce((s, k) => s + k.weight, 0) / total;
    // A viva answer is short: saying most of the important words is full marks, not all of them.
    const target = keys.length <= 3 ? 0.9 : keys.length <= 8 ? 0.7 : 0.55;
    score = Math.round(Math.min(1, got / target) * 10);
  }

  const byWeight = (a: Keyword, b: Keyword) => b.weight - a.weight;
  return {
    score,
    matched: matched.sort(byWeight).map((k) => k.word),
    missed: missed.sort(byWeight).map((k) => k.word),
  };
}

const PASS = /^(?:pass|skip|next( question)?|sorry|no idea|i dont know|dont know|i do not know|not sure|pata nahi|nahi pata|nahin pata|mujhe nahi pata)(?: sir| maam| mam)?$/;

/** "Pass", "I don't know", "pata nahi"... */
export function isPass(text: string) {
  const t = text.toLowerCase().replace(/[’']/g, "").replace(/[^a-z ]+/g, " ").replace(/\s+/g, " ").trim();
  return PASS.test(t);
}

const ENDING = /[\s,.]*\b(?:next question|next|that[’']?s it|that[’']?s all|that is all|that is it|i am done|i[’']?m done|done)[\s.!]*$/i;

/** True when the student closes the answer out loud ("...that's it", "next"). */
export function saysDone(text: string) {
  return ENDING.test(text);
}

/** The answer without the closing words. */
export function stripDone(text: string) {
  return text.replace(ENDING, "").trim();
}

export function countFillers(text: string) {
  const w = text.toLowerCase().replace(/[^a-z ]+/g, " ").split(/\s+/);
  let n = w.filter((x) => FILLERS.has(x)).length;
  n += (text.toLowerCase().match(/\byou know\b|\bi mean\b/g) ?? []).length;
  return n;
}

export function countWords(text: string) {
  return text.split(/\s+/).filter(Boolean).length;
}
