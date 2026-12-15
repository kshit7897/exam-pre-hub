"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  ChevronDown,
  CornerDownRight,
  Flame,
  Mic,
  MicOff,
  PhoneOff,
  PenLine,
  Play,
  RotateCcw,
  Send,
  SkipForward,
  Video,
  VideoOff,
  Volume2,
} from "lucide-react";
import type { VivaSubject } from "@/lib/viva";
import type { Tagged } from "@/components/VivaClient";
import { shuffle } from "@/lib/storage";
import { colorAt } from "@/lib/unitStyle";
import {
  askMic,
  canListen,
  isHindiVoice,
  isIndianEnglish,
  isIndianVoice,
  listen,
  loadVoices,
  speak,
  spokenForm,
  stopSpeaking,
  type Heard,
  type Listening,
  type MicProblem,
} from "@/lib/speech";
import { countFillers, countWords, gradeAnswer, isPass, saysDone, similar, stripDone, words } from "@/lib/vivaScore";
import { getAttempts, putMark, saveAttempt, type VivaAttempt, type VivaMarks } from "@/lib/vivaStore";
import ExaminerAvatar, { lookForVoice, type ExaminerMood, type ExaminerState } from "@/components/ExaminerAvatar";
import VivaAnswer from "@/components/VivaAnswer";

// "Viva do": the examiner asks out loud, the student answers out loud, and the app checks the answer
// against the model answer. Everything runs in the browser, free.

type Item = Tagged & { asked: string; followUp?: boolean };

type ExamResult = {
  item: Item;
  text: string;
  skipped: boolean;
  score: number;
  matched: string[];
  missed: string[];
  hesitation: number | null; // seconds before the first word
  wpm: number | null;
  fillers: number;
  tip: string | null; // the examiner's one-line correction, shown and spoken after the answer
};

type Phase = "setup" | "run" | "report";
// typing is only for questions that ask to write code or syntax; every other answer is spoken.
type Step = "intro" | "asking" | "listening" | "typing" | "checking" | "feedback" | "mic-error" | "outro";
type Pace = "quick" | "normal" | "relaxed";
type From = "all" | "imp" | "revise";
// units: chosen unit numbers per subject; none chosen means all units. count ALL means every question.
type Settings = { count: number; pace: Pace; voice: string; camera: boolean; from: From; units: Record<string, number[]> };

const PACES: { id: Pace; label: string; ms: number }[] = [
  { id: "quick", label: "Jaldi (2s)", ms: 2000 },
  { id: "normal", label: "Normal (3s)", ms: 3000 },
  { id: "relaxed", label: "Aaram se (5s)", ms: 5000 },
];
const COUNTS = [5, 10, 15, 20, 25];
const ALL = 9999;
const WAIT_MS = 15000; // nothing said for this long: no answer

const SETTINGS_KEY = "studyhub:viva-exam-settings:v1";
const DEFAULTS: Settings = { count: 10, pace: "normal", voice: "", camera: true, from: "all", units: {} };

function loadSettings(): Settings {
  try {
    return { ...DEFAULTS, ...(JSON.parse(window.localStorage.getItem(SETTINGS_KEY) ?? "{}") as Partial<Settings>) };
  } catch {
    return DEFAULTS;
  }
}

function saveSettings(s: Settings) {
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    // storage blocked
  }
}

const MIC_MSG: Record<MicProblem, string> = {
  unsupported: "Is browser mein mic se answer nahi hota. Viva ke liye Google Chrome ya Microsoft Edge mein kholo.",
  insecure: "Mic sirf https wali site ya localhost par chalta hai. Phone par kholna ho to site ko deploy karke https link se kholo.",
  blocked: "Mic ki permission nahi mili. Address bar mein lock icon > Microphone > Allow karo, phir dobara try karo.",
  "no-mic": "Mic nahi mila. Earphone ya mic lagao, phir dobara try karo.",
};

function errorMsg(code: string) {
  if (code === "network") return "Answer samajhne ke liye internet chahiye. Internet check karke mic phir se chalu karo.";
  if (code === "audio-capture") return MIC_MSG["no-mic"];
  return MIC_MSG.blocked;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pickOne = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

// What the examiner says after the answer: a good one gets a word of praise; a half answer gets the
// missed point in one line; a wrong or skipped one gets the first line of the answer. Never a lecture.
function reaction(r: ExamResult) {
  if (r.score >= 8 && !r.skipped) return pickOne(["Good.", "Very good.", "Correct.", "Right."]);
  if (r.score >= 5 && !r.skipped) return r.tip ? `Okay. You missed one point: ${r.tip}` : pickOne(["Okay.", "Fine."]);
  if (r.item.write) return r.skipped ? "No problem. Check the correct code in your report." : "Not quite. Check the correct code in your report.";
  if (r.skipped) return r.tip ? `No problem. The answer is: ${r.tip}` : "No problem. Let's move on.";
  return r.tip ? `Not quite. ${r.tip}` : "Not quite. Let's move on.";
}

const sentencesOf = (a: string) =>
  a
    .split(/\n|(?<=[.!?])\s+/)
    .map((x) => x.trim())
    .filter(Boolean);

// One line an examiner can say in a breath: about 28 words, cut at a comma if longer.
function oneLine(text: string, max = 28) {
  let out = text;
  if (text.split(/\s+/).length > max) {
    out = "";
    for (const part of text.split(/(?<=[,;])\s+/)) {
      const next = `${out} ${part}`.trim();
      if (next.split(/\s+/).length > max) break;
      out = next;
    }
    if (!out) out = text.split(/\s+/).slice(0, max).join(" ");
  }
  out = out.replace(/[,;:\s]+$/, "");
  return /[.!?]$/.test(out) ? out : `${out}.`;
}

// "1. Problem definition", "Oval: start / end" → "Problem definition", "Oval".
const listPoint = (l: string) => l.replace(/^\s*(\d+[.)]|[-•])\s*/, "").split(/:\s/)[0].trim();

// The correction. Wrong or skipped: the answer's first line. Half right: for a list answer, the points the
// student left out ("You missed one point: problem analysis, testing and maintenance."); otherwise the line
// that holds the most missed words. Lines that are only examples are left out.
function tipFor(item: Item, score: number, skipped: boolean, missed: string[], matched: string[]): string | null {
  if (score >= 8 && !skipped) return null;
  const lines = sentencesOf(item.a).filter((l) => !/^(for )?examples?\b|^e\.g\./i.test(l));
  if (!lines.length) return null;
  if (score < 5 || skipped) return oneLine(lines[0]);

  const has = (l: string, list: string[]) => {
    const lw = words(l);
    return list.filter((m) => lw.some((w) => similar(m, w))).length;
  };
  const points = lines.filter((l) => /^\s*(\d+[.)]|[-•])\s/.test(l) || /^[A-Za-z ]{2,30}:\s/.test(l));
  if (points.length >= 3) {
    const left = points.filter((l) => has(listPoint(l), matched) === 0).map(listPoint);
    if (left.length) {
      const named = left.slice(0, 3);
      return `${named.length > 1 ? `${named.slice(0, -1).join(", ")} and ${named[named.length - 1]}` : named[0]}.`;
    }
  }
  let best: string | null = null;
  let bestScore = 0;
  for (const l of lines) {
    const sc = has(l, missed) - has(l, matched);
    if (sc > bestScore) {
      best = l;
      bestScore = sc;
    }
  }
  return best ? oneLine(best) : null;
}

// A random viva, every time different. Each question's chance is its weight: most-asked questions 3x,
// the unit's weight (PP1 leans on C basics), and questions from the last viva only a quarter, so the next
// one feels new. Weighted sampling without repeats (Efraimidis–Spirakis), then shuffled.
function pickQuestions(pool: Tagged[], n: number, subject: VivaSubject, recent: Set<string>): Item[] {
  const keyed = pool.map((q) => {
    const w = (q.imp ? 3 : 1) * (subject.units[q.unitIndex]?.weight ?? 1) * (recent.has(q.id) ? 0.25 : 1);
    return { q, key: Math.random() ** (1 / w) };
  });
  keyed.sort((a, b) => b.key - a.key);
  return shuffle(keyed.slice(0, n).map((k) => k.q)).map((q) => ({ ...q, asked: q.q }));
}

const LOOSE_STOP = new Set("which what is are the a an does do did and with of in on if you how why there it its this that to".split(" "));
const looseWords = (t: string) => words(t).filter((w) => !LOOSE_STOP.has(w));

// The question whose answer answers the follow-up: same text, else one that has every word of the follow-up,
// else the next question if it has most of them. No match means no follow-up, rather than a wrong answer key.
function findFollowUp(q: Tagged, all: Tagged[]): Tagged | undefined {
  if (!q.f) return undefined;
  const f = q.f.trim().toLowerCase();
  const exact = all.find((x) => x.q.trim().toLowerCase() === f);
  if (exact) return exact;
  const fw = looseWords(q.f);
  if (!fw.length) return undefined;
  const cover = (x: Tagged) => {
    const xw = looseWords(x.q);
    return fw.filter((w) => xw.some((y) => similar(w, y))).length / fw.length;
  };
  const next = all.find((x) => x.unitIndex === q.unitIndex && x.n === q.n + 1);
  if (next && cover(next) >= 0.6) return next;
  return all.find((x) => x.id !== q.id && cover(x) === 1);
}

function grade(item: Item, heard: Heard, skipped: boolean): ExamResult {
  const text = item.write ? heard.text.trim() : stripDone(heard.text);
  const passed = skipped || !text || isPass(text);
  // Written answers are checked against the code; spoken ones against the answer.
  const g = gradeAnswer(item.asked, item.write && item.code ? item.code : item.a, passed ? "" : text);
  const n = countWords(text);
  const speakSec = heard.firstAt && heard.lastAt ? (heard.lastAt - heard.firstAt) / 1000 : 0;
  return {
    item,
    text,
    skipped: passed,
    score: g.score,
    matched: g.matched,
    missed: g.missed,
    hesitation: !passed && heard.firstAt ? (heard.firstAt - heard.startedAt) / 1000 : null,
    wpm: !passed && speakSec >= 3 && n >= 6 ? Math.round(n / (speakSec / 60)) : null,
    fillers: countFillers(text),
    tip: tipFor(item, g.score, passed, g.missed, g.matched),
  };
}

const pctOf = (rs: ExamResult[]) => (rs.length ? Math.round((rs.reduce((s, r) => s + r.score, 0) / rs.length) * 10) : 0);

function band(r: ExamResult) {
  if (r.skipped) return { label: "Skip", color: "var(--muted)", soft: "var(--card-2)" };
  if (r.score >= 8) return { label: "Badhiya", color: "var(--good)", soft: "var(--good-soft)" };
  if (r.score >= 5) return { label: "Theek", color: "var(--hint)", soft: "var(--hint-soft)" };
  return { label: "Kamzor", color: "var(--bad)", soft: "var(--bad-soft)" };
}

export default function VivaExam({ subject, all, marks }: { subject: VivaSubject; all: Tagged[]; marks: VivaMarks }) {
  const [phase, setPhase] = useState<Phase>("setup");
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [step, setStep] = useState<Step>("intro");
  const [talking, setTalking] = useState(false);
  const [word, setWord] = useState<{ key: number; text: string } | null>(null);
  const [said, setSaid] = useState(0); // how much of the question the examiner has said, 0 to 1
  const [now, setNow] = useState<{ item: Item; pos: number; total: number } | null>(null);
  const [live, setLive] = useState("");
  const [typed, setTyped] = useState("");
  const [last, setLast] = useState<ExamResult | null>(null);
  const [results, setResults] = useState<ExamResult[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [micProblem, setMicProblem] = useState<MicProblem | null>(null);
  const [starting, setStarting] = useState(false);
  const [revised, setRevised] = useState(0);
  const [history, setHistory] = useState<VivaAttempt[]>(() => getAttempts(subject.id));
  const top = useRef<HTMLDivElement>(null);
  const ctl = useRef({
    run: 0,
    words: 0,
    listener: null as Listening | null,
    typed: null as ((text: string | null) => void) | null,
    retry: null as (() => void) | null,
    skip: false,
    repeat: false,
  });

  const voice = voices.find((v) => v.voiceURI === settings.voice) ?? voices[0] ?? null;
  const look = lookForVoice(voice);
  const units = settings.units[subject.id] ?? [];
  const pool = all.filter(
    (q) =>
      (!units.length || units.includes(q.unitIndex)) &&
      (settings.from === "imp" ? !!q.imp : settings.from === "revise" ? marks[q.id] === "revise" : true),
  );
  const count = Math.min(settings.count, pool.length);
  const toggleUnit = (i: number | "all") => {
    const next = i === "all" ? [] : units.includes(i) ? units.filter((u) => u !== i) : [...units, i].sort((a, b) => a - b);
    change({ units: { ...settings.units, [subject.id]: next.length === subject.units.length ? [] : next } });
  };

  useEffect(() => {
    let on = true;
    loadVoices().then((v) => on && setVoices(v));
    return () => {
      on = false;
    };
  }, []);

  // Leaving the page or the mode stops the examiner and the mic.
  useEffect(() => {
    const c = ctl.current;
    return () => {
      c.run++;
      c.listener?.cancel();
      stopSpeaking();
    };
  }, []);

  const change = (p: Partial<Settings>) => {
    const next = { ...settings, ...p };
    setSettings(next);
    saveSettings(next);
  };

  // The examiner speaks: symbols read the way a person says them, lips and captions follow the words.
  async function say(text: string) {
    const c = ctl.current;
    setWord(null);
    setSaid(0);
    setTalking(true);
    await speak(spokenForm(text), voice, {
      onWord: (w) => {
        setWord({ key: ++c.words, text: w.word });
        setSaid(w.at);
      },
    });
    setTalking(false);
    setWord(null);
    setSaid(1);
  }

  function hear(item: Item): Promise<Heard> {
    const c = ctl.current;
    if (item.write) {
      setStep("typing");
      const startedAt = Date.now();
      return new Promise((resolve) => {
        c.typed = (text) => {
          c.typed = null;
          resolve({ text: text ?? "", startedAt, firstAt: null, lastAt: null, cancelled: text === null });
        };
      });
    }
    setStep("listening");
    const pace = PACES.find((p) => p.id === settings.pace) ?? PACES[1];
    const l = listen({ silenceMs: pace.ms, waitMs: WAIT_MS, onText: setLive, endsOn: saysDone });
    c.listener = l;
    return l.result.finally(() => {
      if (c.listener === l) c.listener = null;
    });
  }

  function finish(done: ExamResult[]) {
    const c = ctl.current;
    c.run++;
    c.listener?.cancel();
    c.typed = null;
    c.retry = null;
    stopSpeaking();
    setTalking(false);
    // Weak answers go to "Revise", so the list and rapid-fire modes can bring them back.
    const weak = [...new Set(done.filter((r) => r.score < 5).map((r) => r.item.id))];
    if (weak.length) putMark(weak, "revise");
    setRevised(weak.length);
    if (done.length) {
      saveAttempt(subject.id, { at: Date.now(), pct: pctOf(done), asked: done.length, ids: done.map((r) => r.item.id) });
      setHistory(getAttempts(subject.id));
    }
    setResults(done);
    setPhase("report");
    top.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function run(initial: Item[]) {
    const c = ctl.current;
    const id = ++c.run;
    const alive = () => c.run === id;
    const queue = [...initial];
    const done: ExamResult[] = [];

    setNow({ item: queue[0], pos: 0, total: queue.length });
    setStep("intro");
    await say(`${greeting()}. Let's start your ${subject.fullName} viva. I will ask you ${queue.length} questions. Answer in your own words.`);
    if (!alive()) return;

    for (let i = 0; i < queue.length; i++) {
      const item = queue[i];
      setNow({ item, pos: i, total: queue.length });
      setLive("");
      setTyped("");
      setLast(null);
      setNotice(null);
      setStep("asking");
      await say(item.write ? `${item.asked} Please write it in the box.` : item.asked);
      if (!alive()) return;

      c.skip = false;
      c.repeat = false;
      const heard = await hear(item);
      if (!alive()) return;
      if (heard.cancelled && c.repeat) {
        i--; // ask the same question again
        continue;
      }
      if (heard.error) {
        // The mic stopped (no internet, permission taken back): wait until the student turns it on again.
        setNotice(errorMsg(heard.error));
        setStep("mic-error");
        await new Promise<void>((resolve) => (c.retry = resolve));
        if (!alive()) return;
        i--;
        continue;
      }

      const r = grade(item, heard, c.skip);
      done.push(r);
      setResults([...done]);

      // A real examiner digs deeper when the answer is right.
      if (!item.followUp && !r.skipped && r.score >= 5 && item.f) {
        const f = findFollowUp(item, all);
        if (f && !queue.some((x) => x.id === f.id)) queue.splice(i + 1, 0, { ...f, asked: item.f, followUp: true });
      }

      // The examiner notes the marks on the sheet, then reacts.
      setLast(r);
      setStep("checking");
      await wait(1100);
      if (!alive()) return;
      setStep("feedback");
      await say(reaction(r));
      if (!alive()) return;
      await wait(800);
      if (!alive()) return;
    }

    setStep("outro");
    await say("That's all for today. Thank you.");
    if (!alive()) return;
    finish(done);
  }

  async function start(queue: Item[]) {
    if (!queue.length || starting) return;
    setStarting(true);
    setMicProblem(null);
    const problem = await askMic();
    setStarting(false);
    // The viva is spoken: without a mic it does not start.
    if (problem) {
      setMicProblem(problem);
      setPhase("setup");
      return;
    }
    setNotice(null);
    setResults([]);
    setLast(null);
    setRevised(0);
    setLive("");
    setPhase("run");
    top.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    void run(queue);
  }

  // Controls while answering
  const doneNow = () => {
    const c = ctl.current;
    if (c.listener) c.listener.finish();
    else c.typed?.(typed);
  };
  const skipNow = () => {
    const c = ctl.current;
    c.skip = true;
    c.listener?.finish();
    c.typed?.("");
  };
  const repeatNow = () => {
    const c = ctl.current;
    c.repeat = true;
    c.listener?.cancel();
    c.typed?.(null);
  };
  const retryMic = () => {
    const c = ctl.current;
    setNotice(null);
    c.retry?.();
    c.retry = null;
  };

  if (phase === "setup") {
    return (
      <div ref={top} className="scroll-mt-20">
        <Setup
          subject={subject}
          poolSize={pool.length}
          units={units}
          onToggleUnit={toggleUnit}
          reviseCount={all.filter((q) => (!units.length || units.includes(q.unitIndex)) && marks[q.id] === "revise").length}
          count={count}
          settings={settings}
          voices={voices}
          voice={voice}
          look={look}
          talking={talking}
          word={word}
          starting={starting}
          micProblem={micProblem}
          history={history}
          onChange={change}
          onTest={() => void say("Hello. I am your examiner today. Are you ready for the viva?")}
          onStart={() => void start(pickQuestions(pool, count, subject, new Set(history[0]?.ids)))}
        />
      </div>
    );
  }

  if (phase === "report") {
    const weak = results.filter((r) => r.score < 5);
    return (
      <div ref={top} className="scroll-mt-20">
        <Report
          results={results}
          revised={revised}
          history={history}
          multiUnit={new Set(results.map((r) => r.item.unitIndex)).size > 1}
          subject={subject}
          onAgain={() => void start(pickQuestions(pool, count, subject, new Set(history[0]?.ids)))}
          onWeak={
            weak.length
              ? () => {
                  const seen = new Set<string>();
                  const items = weak
                    .filter((r) => !seen.has(r.item.id) && seen.add(r.item.id))
                    .map((r) => ({ ...r.item, asked: r.item.q, followUp: false }));
                  void start(items);
                }
              : undefined
          }
          onSetup={() => setPhase("setup")}
        />
      </div>
    );
  }

  const answering = step === "listening" || step === "typing";
  const mood: ExaminerMood = step === "feedback" && last ? (last.skipped || last.score < 5 ? "concerned" : last.score >= 8 ? "happy" : "neutral") : "neutral";
  const exState: ExaminerState =
    step === "checking" ? "writing" : step === "feedback" ? "reacting" : answering ? "listening" : talking ? "asking" : "idle";
  const status = talking
    ? "Bol rahe hain"
    : step === "listening"
      ? live
        ? "Sun rahe hain"
        : "Aapke answer ka intezaar"
      : step === "typing"
        ? "Aap likh rahe ho"
        : step === "checking"
          ? "Marks likh rahe hain"
          : step === "mic-error"
            ? "Ruke hue hain"
            : "";
  const q = now?.item;

  return (
    <div ref={top} className="mx-auto max-w-3xl scroll-mt-20 space-y-3">
      {/* Video call: examiner big, student small */}
      <div className="relative overflow-hidden rounded-3xl bg-[#1f2430] shadow-[var(--shadow-lg)]">
        <ExaminerAvatar
          look={look}
          state={exState}
          talking={talking}
          word={word}
          nodding={step === "listening" && !!live}
          mood={mood}
          className="block aspect-[4/3] w-full sm:aspect-video"
        />

        <div className="absolute left-3 top-3 flex items-center gap-2">
          <span className="flex items-center gap-1.5 rounded-full bg-black/55 px-2.5 py-1 text-xs font-semibold text-white">
            <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" aria-hidden /> Viva · {subject.name}
          </span>
          {now && (
            <span className="rounded-full bg-black/55 px-2.5 py-1 text-xs font-semibold text-white">
              {step === "intro" ? "Shuru ho raha hai" : `Sawaal ${now.pos + 1} / ${now.total}`}
            </span>
          )}
        </div>

        <div className="absolute bottom-3 left-3 rounded-lg bg-black/55 px-2.5 py-1.5 text-xs text-white">
          <div className="font-semibold">Examiner</div>
          {status && <div className="opacity-80">{status}</div>}
        </div>

        <SelfView on={settings.camera} speaking={step === "listening" && !!live} className="absolute right-3 top-3 w-[30%] max-w-[200px]" />

        <AnimatePresence>
          {step === "feedback" && last && (
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="absolute bottom-14 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full px-3 py-1 text-sm font-bold text-white shadow-lg"
              style={{ background: band(last).color }}
            >
              {last.skipped ? "Skip" : `${last.score}/10 · ${band(last).label}`}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* The question, as captions that follow the examiner's voice */}
      {q && step !== "intro" && step !== "outro" && (
        <div className="card space-y-2 p-4 sm:p-5" style={{ ["--c" as string]: colorAt(q.unitIndex) }}>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="tint chip !py-0.5 text-[11px]">
              Unit {q.unitIndex + 1} · {q.unitTitle}
            </span>
            {q.followUp && (
              <span className="chip chip-hint !py-0.5 text-[11px]">
                <CornerDownRight size={11} aria-hidden /> Follow-up
              </span>
            )}
            {q.imp && (
              <span className="chip chip-accent !py-0.5 text-[11px]">
                <Flame size={11} aria-hidden /> Most asked
              </span>
            )}
            {q.write && (
              <span className="chip chip-warn !py-0.5 text-[11px]">
                <PenLine size={11} aria-hidden /> Likh ke do
              </span>
            )}
          </div>
          <Caption text={q.asked} lit={step === "asking" && talking && said > 0 ? said : 1} />
        </div>
      )}

      {/* The student's answer */}
      {step === "listening" && (
        <div className="card flex items-start gap-3 p-4">
          <span className="relative mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--bad)] text-white">
            <span className="absolute inset-0 animate-ping rounded-full bg-[var(--bad)] opacity-30" aria-hidden />
            <Mic size={17} aria-hidden />
          </span>
          <p className={`min-h-[2.5rem] flex-1 text-[15px] leading-relaxed ${live ? "" : "text-[var(--muted)]"}`} aria-live="polite">
            {live || "Bolo, sun rahe hain… Answer khatam ho to chup ho jao ya “that's it” bolo."}
          </p>
        </div>
      )}
      {step === "typing" && (
        <div className="card space-y-2 p-4">
          <div className="text-sm font-semibold">Ye sawaal likhne wala hai: code ya syntax neeche likho</div>
          <textarea
            className="focus-ring min-h-[150px] w-full resize-y rounded-xl border border-[var(--border)] bg-[var(--card-2)] p-3 font-mono text-[13px] leading-relaxed"
            placeholder="Yahan likho…"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                doneNow();
              }
            }}
            autoFocus
          />
          <p className="text-xs text-[var(--muted)]">Likh ke &quot;Bhejo&quot; dabao (ya Ctrl + Enter).</p>
        </div>
      )}
      {step === "mic-error" && (
        <div className="card space-y-3 p-4">
          <p className="flex items-start gap-2 text-sm text-[var(--warn)]">
            <MicOff size={16} className="mt-0.5 shrink-0" aria-hidden />
            <span>{notice}</span>
          </p>
          <button type="button" className="btn btn-primary focus-ring" onClick={retryMic}>
            <Mic size={16} aria-hidden /> Mic phir se chalu karo
          </button>
        </div>
      )}
      {(step === "checking" || step === "feedback") && last && (last.tip || (!last.skipped && last.missed.length > 0)) && (
        <div className="card space-y-1.5 p-4">
          {step === "feedback" && last.tip && (
            <p className="text-[15px] leading-relaxed">
              <span className="mr-1 text-xs font-bold uppercase tracking-wide text-[var(--hint)]">Examiner:</span>
              {last.tip}
            </p>
          )}
          {!last.skipped && last.missed.length > 0 && (
            <p className="text-sm text-[var(--muted)]">
              Chhoot gaya: <span className="font-semibold text-[var(--fg)]">{last.missed.slice(0, 5).join(", ")}</span>
            </p>
          )}
        </div>
      )}

      {/* Call controls */}
      <div className="flex items-center justify-center gap-2 pt-1 sm:gap-3">
        <CallButton label="Sawaal dobara suno" onClick={repeatNow} disabled={!answering}>
          <Volume2 size={19} aria-hidden />
        </CallButton>
        <CallButton label="Skip" onClick={skipNow} disabled={!answering}>
          <SkipForward size={19} aria-hidden />
        </CallButton>
        <button type="button" onClick={doneNow} disabled={!answering} className="btn btn-primary focus-ring !rounded-full !px-5 !py-3">
          {step === "typing" ? <Send size={18} aria-hidden /> : <Check size={18} aria-hidden />}
          {step === "typing" ? "Bhejo" : "Ho gaya"}
        </button>
        <CallButton label={settings.camera ? "Camera band" : "Camera chalu"} onClick={() => change({ camera: !settings.camera })}>
          {settings.camera ? <Video size={19} aria-hidden /> : <VideoOff size={19} aria-hidden />}
        </CallButton>
        <CallButton label="Viva khatam" onClick={() => finish(results)} danger>
          <PhoneOff size={19} aria-hidden />
        </CallButton>
      </div>
      <p className="text-center text-xs text-[var(--muted)]">“Pass” ya “I don&apos;t know” bolke skip kar sakte ho. Sawaal samajh na aaye to dobara suno.</p>
    </div>
  );
}

/* ---------------- Pieces ---------------- */

// The question with the words said so far in full colour, like live captions.
function Caption({ text, lit }: { text: string; lit: number }) {
  const parts = text.split(/(\s+)/);
  const words = parts.filter((p) => p.trim()).length;
  const upto = Math.ceil(lit * words);
  let seen = 0;
  return (
    <h2 className="text-lg font-bold leading-snug sm:text-xl">
      {parts.map((p, i) => {
        if (!p.trim()) return p;
        seen++;
        return (
          <span key={i} className="transition-colors duration-150" style={seen > upto ? { color: "var(--muted)", opacity: 0.55 } : undefined}>
            {p}
          </span>
        );
      })}
    </h2>
  );
}

function CallButton({ label, onClick, disabled, danger, children }: { label: string; onClick: () => void; disabled?: boolean; danger?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={`btn focus-ring !h-12 !w-12 !rounded-full !p-0 ${danger ? "btn-bad" : ""}`}
    >
      {children}
    </button>
  );
}

// The student's own camera, mirrored like a video call. Nothing is recorded or sent anywhere.
function SelfView({ on, speaking, className = "" }: { on: boolean; speaking: boolean; className?: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!on) return;
    let stream: MediaStream | null = null;
    let gone = false;
    const get = navigator.mediaDevices?.getUserMedia
      ? navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 640 } }, audio: false })
      : Promise.reject(new Error("no camera"));
    get
      .then((s) => {
        if (gone) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        setFailed(false);
        if (video.current) video.current.srcObject = s;
      })
      .catch(() => !gone && setFailed(true));
    return () => {
      gone = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [on]);

  return (
    <div
      className={`aspect-[4/3] overflow-hidden rounded-2xl bg-[#2b3140] ring-2 transition-[box-shadow] ${speaking ? "ring-[var(--good)]" : "ring-white/25"} ${className}`}
    >
      {on && !failed ? (
        <video ref={video} autoPlay playsInline muted className="h-full w-full -scale-x-100 object-cover" />
      ) : (
        <div className="grid h-full w-full place-items-center text-center text-[11px] text-white/70">
          <span className="flex flex-col items-center gap-1">
            <VideoOff size={18} aria-hidden />
            {failed ? "Camera nahi mila" : "Camera band"}
          </span>
        </div>
      )}
      <span className="absolute bottom-1.5 left-2 text-[11px] font-semibold text-white drop-shadow">Tum</span>
    </div>
  );
}

/* ---------------- Setup ---------------- */

function Setup(props: {
  subject: VivaSubject;
  poolSize: number;
  units: number[];
  onToggleUnit: (i: number | "all") => void;
  reviseCount: number;
  count: number;
  settings: Settings;
  voices: SpeechSynthesisVoice[];
  voice: SpeechSynthesisVoice | null;
  look: ReturnType<typeof lookForVoice>;
  talking: boolean;
  word: { key: number; text: string } | null;
  starting: boolean;
  micProblem: MicProblem | null;
  history: VivaAttempt[];
  onChange: (p: Partial<Settings>) => void;
  onTest: () => void;
  onStart: () => void;
}) {
  const { subject, poolSize, units, onToggleUnit, reviseCount, count, settings, voices, voice, look, talking, word, starting, micProblem, history, onChange, onTest, onStart } = props;
  const [micOk] = useState(canListen);
  const indian = voices.filter(isIndianVoice);
  const voiceHint = !voices.length
    ? "Is browser mein awaaz nahi mili"
    : indian.some(isIndianEnglish)
      ? "Indian English awaaz chuni hai"
      : indian.length
        ? "Indian accent ke liye Hindi (India) awaaz English padhegi. Sabse saaf Indian awaaz Microsoft Edge mein hai (Neerja, Prabhat)"
        : "Indian awaaz ke liye Microsoft Edge kholo (Neerja ya Prabhat voice)";
  const unitLabel = !units.length ? "sab units" : units.length === 1 ? `Unit ${units[0] + 1}` : `Unit ${units.map((u) => u + 1).join(", ")}`;

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="card overflow-hidden">
        <div className="relative">
          <ExaminerAvatar look={look} state={talking ? "asking" : "idle"} talking={talking} word={word} className="block aspect-video w-full" />
          <button
            type="button"
            onClick={onTest}
            className="focus-ring absolute bottom-3 left-3 inline-flex items-center gap-1.5 rounded-full bg-black/60 px-3 py-1.5 text-xs font-semibold text-white hover:bg-black/75"
          >
            <Volume2 size={14} aria-hidden /> Awaaz suno
          </button>
        </div>
        <div className="space-y-1 p-4 sm:p-5">
          <h2 className="text-lg font-bold">Asli viva jaisa: examiner poochega, tum bologe</h2>
          <p className="text-sm leading-relaxed text-[var(--muted)]">
            Examiner sawaal bolega, mic apne aap chalu hoga. Answer ke baad chup ho jao, agla sawaal aa jayega. Sahi answer dene par follow-up
            bhi poochega. End mein har answer ka score, chhoote hue keywords aur bolne ke tareeke ki report milegi.
          </p>
        </div>
      </div>

      {(!micOk || micProblem) && (
        <div className="flex items-start gap-2 rounded-xl bg-[var(--warn-soft)] p-3 text-sm text-[var(--warn)]">
          <MicOff size={16} className="mt-0.5 shrink-0" aria-hidden />
          <span>{MIC_MSG[micProblem ?? "unsupported"]}</span>
        </div>
      )}

      <div className="card space-y-5 p-4 sm:p-5">
        <Field label="Kaunse unit se" hint="Ek unit chuno, ya kai units ek saath. Sab units = poore subject ka viva">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <UnitButton active={!units.length} onClick={() => onToggleUnit("all")} title="Sab units" sub={`${subject.units.length} units ek saath`} />
            {subject.units.map((u, i) => (
              <UnitButton
                key={u.id}
                active={units.includes(i)}
                onClick={() => onToggleUnit(i)}
                title={`Unit ${i + 1}`}
                sub={u.title}
                color={colorAt(i)}
              />
            ))}
          </div>
        </Field>

        <Field label="Kaunse sawaal">
          <div className="seg flex-wrap" role="group" aria-label="Kaunse sawaal">
            <button type="button" aria-pressed={settings.from === "all"} onClick={() => onChange({ from: "all" })}>
              Sab sawaal
            </button>
            <button type="button" aria-pressed={settings.from === "imp"} onClick={() => onChange({ from: "imp" })}>
              <Flame size={13} aria-hidden /> Most asked
            </button>
            <button type="button" aria-pressed={settings.from === "revise"} onClick={() => onChange({ from: "revise" })}>
              <RotateCcw size={13} aria-hidden /> Revise wale ({reviseCount})
            </button>
          </div>
        </Field>

        <Field label="Kitne sawaal" hint={poolSize ? `${unitLabel} mein ${poolSize} sawaal hain, unme se random` : undefined}>
          <div className="seg flex-wrap" role="group" aria-label="Kitne sawaal">
            {COUNTS.map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={settings.count === n && n <= poolSize}
                disabled={n > poolSize}
                onClick={() => onChange({ count: n })}
              >
                {n}
              </button>
            ))}
            <button type="button" aria-pressed={settings.count >= poolSize && poolSize > 0} onClick={() => onChange({ count: ALL })}>
              Sab ({poolSize})
            </button>
          </div>
        </Field>
        {!poolSize && (
          <p className="text-sm text-[var(--warn)]">
            {settings.from === "revise" ? "Is unit mein koi sawaal Revise mein mark nahi hai." : "Is chunaav mein koi sawaal nahi hai."}
          </p>
        )}

        <Field label="Answer ke baad kitna rukein" hint="Itni der chup rahoge to answer khatam maana jayega">
          <div className="seg flex-wrap" role="group" aria-label="Rukne ka time">
            {PACES.map((p) => (
              <button key={p.id} type="button" aria-pressed={settings.pace === p.id} onClick={() => onChange({ pace: p.id })}>
                {p.label}
              </button>
            ))}
          </div>
        </Field>

        <Field
          label="Examiner ki awaaz"
          hint={voiceHint}
        >
          <div className="relative max-w-sm">
            <select
              className="focus-ring w-full appearance-none rounded-xl border border-[var(--border)] bg-[var(--card-2)] py-2.5 pl-3 pr-9 text-sm"
              value={voice?.voiceURI ?? ""}
              onChange={(e) => onChange({ voice: e.target.value })}
              disabled={!voices.length}
            >
              {!voices.length && <option value="">Default awaaz</option>}
              {voices.map((v) => (
                <option key={v.voiceURI} value={v.voiceURI}>
                  {v.name.replace(/^Microsoft /, "").replace(/ Online \(Natural\)/, " (Natural)")}
                  {isIndianEnglish(v) ? " · Indian English" : isHindiVoice(v) ? " · Indian accent" : ""}
                </option>
              ))}
            </select>
            <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[var(--muted)]" aria-hidden />
          </div>
        </Field>

        <label className="flex cursor-pointer items-center justify-between gap-3">
          <span>
            <span className="block text-sm font-semibold">Apna video dikhao</span>
            <span className="block text-xs text-[var(--muted)]">Sirf tumhari screen par. Kuch record ya upload nahi hota.</span>
          </span>
          <input
            type="checkbox"
            className="h-5 w-5 accent-[var(--accent)]"
            checked={settings.camera}
            onChange={(e) => onChange({ camera: e.target.checked })}
          />
        </label>
      </div>

      <button type="button" className="btn btn-primary focus-ring w-full !py-3.5 text-base" onClick={onStart} disabled={starting || !count || !micOk}>
        <Play size={18} aria-hidden /> {starting ? "Mic check ho raha hai…" : micProblem ? "Dobara try karo" : `Viva shuru karo · ${count} sawaal · ${unitLabel}`}
      </button>

      {history.length > 0 && (
        <p className="text-center text-xs text-[var(--muted)]">
          Pichhle viva: {history.slice(0, 5).map((h) => `${h.pct}%`).join(" · ")}
        </p>
      )}
    </div>
  );
}

function UnitButton({ active, onClick, title, sub, color }: { active: boolean; onClick: () => void; title: string; sub: string; color?: string }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className="focus-ring rounded-xl border px-3 py-2 text-left transition-colors"
      style={
        active
          ? { borderColor: color ?? "var(--accent)", background: `color-mix(in srgb, ${color ?? "var(--accent)"} 20%, var(--card))`, boxShadow: `inset 0 0 0 1px ${color ?? "var(--accent)"}` }
          : { borderColor: "var(--border)", background: "var(--card-2)" }
      }
    >
      <span className="flex items-center justify-between gap-2 text-sm font-bold">
        {title}
        {active && <Check size={14} style={{ color: color ?? "var(--accent)" }} aria-hidden />}
      </span>
      <span className="block truncate text-[11px] text-[var(--muted)]">{sub}</span>
    </button>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <div>
        <div className="text-sm font-semibold">{label}</div>
        {hint && <div className="text-xs text-[var(--muted)]">{hint}</div>}
      </div>
      {children}
    </div>
  );
}

/* ---------------- Report ---------------- */

const avg = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);

function advice(rs: ExamResult[]): string[] {
  const out: string[] = [];
  const spoken = rs.filter((r) => !r.skipped);
  const hes = avg(spoken.flatMap((r) => (r.hesitation === null ? [] : [r.hesitation])));
  if (hes !== null && hes > 4)
    out.push(`Sawaal ke baad bolna shuru karne mein ${hes.toFixed(1)} second lag rahe hain. Pehla shabd jaldi bolo ("A compiler is…"), baaki bolte bolte socho.`);
  const wpm = avg(spoken.flatMap((r) => (r.wpm === null ? [] : [r.wpm])));
  if (wpm !== null && wpm > 170) out.push("Bahut tez bol rahe ho. Thoda dheere bolo, taaki examiner har point sun sake.");
  if (wpm !== null && wpm < 90) out.push("Bolte hue atak rahe ho. Har answer ki pehli line yaad karke rakho, baaki apne aap aayega.");
  const fill = rs.reduce((s, r) => s + r.fillers, 0);
  if (fill >= 3) out.push(`${fill} baar "umm / basically / matlab" bola. Inki jagah ek chhota sa pause lo.`);
  const short = spoken.filter((r) => countWords(r.text) < 6 && r.score < 8).length;
  if (short >= 2) out.push("Kuch answers bahut chhote the. Definition ke saath ek example bhi bolo.");
  const skipped = rs.filter((r) => r.skipped).length;
  if (skipped) out.push(`${skipped} sawaal chhod diye. "I don't know" bolne se pehle jo thoda bhi pata hai, woh bolo.`);
  if (!out.length && rs.length) out.push("Bolne ka tareeka theek hai. Ab neeche chhoote hue keywords par dhyan do.");
  return out;
}

function Report({
  results,
  revised,
  history,
  multiUnit,
  subject,
  onAgain,
  onWeak,
  onSetup,
}: {
  results: ExamResult[];
  revised: number;
  history: VivaAttempt[];
  multiUnit: boolean;
  subject: VivaSubject;
  onAgain: () => void;
  onWeak?: () => void;
  onSetup: () => void;
}) {
  if (!results.length) {
    return (
      <div className="card mx-auto max-w-xl space-y-4 p-8 text-center">
        <p className="text-sm text-[var(--muted)]">Koi answer nahi diya, isliye report nahi bani.</p>
        <button type="button" className="btn btn-primary focus-ring" onClick={onSetup}>
          <RotateCcw size={16} aria-hidden /> Wapas
        </button>
      </div>
    );
  }

  const pct = pctOf(results);
  const verdict = pct >= 75 ? "Viva ke liye ready ho" : pct >= 50 ? "Theek hai, thodi aur practice" : "Abhi aur tayyari chahiye";
  const color = pct >= 75 ? "var(--good)" : pct >= 50 ? "var(--hint)" : "var(--bad)";
  const counts = {
    good: results.filter((r) => !r.skipped && r.score >= 8).length,
    ok: results.filter((r) => !r.skipped && r.score >= 5 && r.score < 8).length,
    weak: results.filter((r) => !r.skipped && r.score < 5).length,
    skip: results.filter((r) => r.skipped).length,
  };
  const spoken = results.filter((r) => !r.skipped);
  const hes = avg(spoken.flatMap((r) => (r.hesitation === null ? [] : [r.hesitation])));
  const wpm = avg(spoken.flatMap((r) => (r.wpm === null ? [] : [r.wpm])));
  const fillers = results.reduce((s, r) => s + r.fillers, 0);
  const before = history[1]; // history[0] is this viva

  const units = subject.units
    .map((u, i) => {
      const rs = results.filter((r) => r.item.unitIndex === i);
      return { i, title: u.title, n: rs.length, pct: pctOf(rs) };
    })
    .filter((u) => u.n > 0);

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="card space-y-5 p-5 sm:p-7">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="text-xs font-bold uppercase tracking-wide text-[var(--muted)]">Viva report</div>
            <div className="mt-1 text-5xl font-bold" style={{ color }}>
              {pct}%
            </div>
            <div className="mt-1 font-semibold">{verdict}</div>
            {before && (
              <div className="mt-0.5 text-xs text-[var(--muted)]">
                Pichhli baar {before.pct}% ({pct >= before.pct ? `+${pct - before.pct}` : pct - before.pct})
              </div>
            )}
          </div>
          <div className="grid grid-cols-4 gap-2 text-center">
            <Tile value={counts.good} label="Badhiya" color="var(--good)" />
            <Tile value={counts.ok} label="Theek" color="var(--hint)" />
            <Tile value={counts.weak} label="Kamzor" color="var(--bad)" />
            <Tile value={counts.skip} label="Skip" color="var(--muted)" />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 border-t border-[var(--border)] pt-4 text-center">
          <Stat value={hes === null ? "–" : `${hes.toFixed(1)}s`} label="Bolna shuru karne mein" />
          <Stat value={wpm === null ? "–" : `${Math.round(wpm)}`} label="Words / minute" />
          <Stat value={`${fillers}`} label="Umm, basically…" />
        </div>
      </div>

      <div className="card space-y-2 p-4 sm:p-5">
        <div className="text-sm font-bold">Bolne ke tareeke par</div>
        <ul className="space-y-1.5 text-sm">
          {advice(results).map((a) => (
            <li key={a} className="flex gap-2">
              <CornerDownRight size={15} className="mt-0.5 shrink-0 text-[var(--hint)]" aria-hidden />
              <span>{a}</span>
            </li>
          ))}
        </ul>
        {revised > 0 && (
          <p className="pt-1 text-xs text-[var(--muted)]">
            {revised} sawaal (kamzor aur skip wale) &quot;Revise wale&quot; mein daal diye. Upar wale filter se unhe dobara padh sakte ho.
          </p>
        )}
      </div>

      {multiUnit && (
        <div className="card space-y-3 p-4 sm:p-5">
          <div className="text-sm font-bold">Unit ke hisaab se</div>
          {units.map((u) => (
            <div key={u.i}>
              <div className="mb-1 flex justify-between text-xs font-semibold">
                <span>
                  Unit {u.i + 1} · {u.title}
                </span>
                <span className="text-[var(--muted)]">
                  {u.pct}% · {u.n} sawaal
                </span>
              </div>
              <div className="progress-track">
                <motion.div
                  className="progress-fill"
                  initial={{ width: 0 }}
                  animate={{ width: `${u.pct}%` }}
                  transition={{ duration: 0.5 }}
                  style={{ background: colorAt(u.i) }}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="space-y-2.5">
        {results.map((r, i) => (
          <ResultCard key={`${r.item.id}-${i}`} r={r} n={i + 1} />
        ))}
      </div>

      <div className="flex flex-wrap justify-center gap-2 pt-1">
        <button type="button" className="btn btn-primary focus-ring" onClick={onAgain}>
          <Play size={16} aria-hidden /> Naya viva
        </button>
        {onWeak && (
          <button type="button" className="btn focus-ring" onClick={onWeak}>
            <RotateCcw size={16} aria-hidden /> Sirf kamzor wale dobara
          </button>
        )}
        <button type="button" className="btn focus-ring" onClick={onSetup}>
          Settings
        </button>
      </div>
    </div>
  );
}

function Tile({ value, label, color }: { value: number; label: string; color: string }) {
  return (
    <div className="min-w-[64px] rounded-xl bg-[var(--card-2)] px-2 py-2">
      <div className="text-xl font-bold" style={{ color }}>
        {value}
      </div>
      <div className="text-[11px] font-medium text-[var(--muted)]">{label}</div>
    </div>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div>
      <div className="text-lg font-bold">{value}</div>
      <div className="text-[11px] text-[var(--muted)]">{label}</div>
    </div>
  );
}

function ResultCard({ r, n }: { r: ExamResult; n: number }) {
  const [open, setOpen] = useState(false);
  const b = band(r);
  return (
    <div className="card overflow-hidden" style={{ boxShadow: `inset 4px 0 0 ${b.color}, var(--shadow)` }}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="focus-ring flex w-full items-start gap-3 p-4 text-left">
        <span className="grid h-10 min-w-10 shrink-0 place-items-center rounded-xl px-1 text-sm font-bold" style={{ background: b.soft, color: b.color }}>
          {r.skipped ? "–" : r.score}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-semibold text-[var(--muted)]">
            {n}. {r.item.followUp ? "Follow-up · " : ""}
            {b.label}
          </span>
          <span className="block font-semibold leading-snug">{r.item.asked}</span>
          <span className="mt-1 block text-sm text-[var(--muted)]">
            {r.text ? <>Tumne bola: &ldquo;{r.text}&rdquo;</> : "Kuch nahi bola"}
          </span>
        </span>
        <ChevronDown size={18} className={`mt-1 shrink-0 text-[var(--muted)] transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.22 }}>
            <div className="space-y-3 px-4 pb-4 sm:pl-[4.25rem]">
              {r.matched.length > 0 && (
                <Words label="Sahi bole" words={r.matched} className="chip-good" />
              )}
              {r.missed.length > 0 && <Words label="Chhoot gaye" words={r.missed} className="chip-warn" />}
              {!r.skipped && (
                <p className="text-xs text-[var(--muted)]">
                  {r.hesitation !== null && `Shuru karne mein ${r.hesitation.toFixed(1)}s · `}
                  {countWords(r.text)} words
                  {r.wpm !== null && ` · ${r.wpm} words/min`}
                  {r.fillers > 0 && ` · ${r.fillers} filler`}
                </p>
              )}
              <VivaAnswer q={r.item} followUp={false} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Words({ label, words: list, className }: { label: string; words: string[]; className: string }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="mr-1 text-xs font-semibold text-[var(--muted)]">{label}:</span>
      {list.slice(0, 10).map((w) => (
        <span key={w} className={`chip !py-0.5 text-[11px] ${className}`}>
          {w}
        </span>
      ))}
    </div>
  );
}
