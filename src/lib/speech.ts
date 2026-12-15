// The examiner's voice (speechSynthesis) and the student's mic (SpeechRecognition).
// Both are built into Chrome and Edge: no API key, no cost. Recognition runs on Google's or Microsoft's
// servers, so it needs internet; Firefox does not have it at all.

/* ---------------- Speaking ---------------- */

export function canSpeak() {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

export function isIndianEnglish(v: SpeechSynthesisVoice) {
  return /^en[-_]IN$/i.test(v.lang);
}

// Hindi (India) voices read English text with an Indian accent. Chrome on a computer has no Indian English
// voice, but it has "Google हिन्दी", so that is the Indian voice there.
export function isHindiVoice(v: SpeechSynthesisVoice) {
  return /^hi[-_]IN$/i.test(v.lang);
}

export const isIndianVoice = (v: SpeechSynthesisVoice) => isIndianEnglish(v) || isHindiVoice(v);

// Indian English first (Edge's natural Neerja and Prabhat sound the most real), then Google's Hindi voice,
// then the other Hindi voices, then any English voice.
function rank(v: SpeechSynthesisVoice) {
  let r = 0;
  if (isIndianEnglish(v)) r += 100;
  else if (isHindiVoice(v)) r += /google/i.test(v.name) ? 80 : 60;
  if (/natural|online|neural/i.test(v.name)) r += 20;
  if (/neerja|prabhat|heera|ravi/i.test(v.name)) r += 10;
  return r;
}

/** Voices for the viva, best first. Voices load late in Chrome, so this waits for them. */
export function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  if (!canSpeak()) return Promise.resolve([]);
  const synth = window.speechSynthesis;
  const pick = () =>
    synth
      .getVoices()
      .filter((v) => /^en/i.test(v.lang) || isHindiVoice(v))
      .sort((a, b) => rank(b) - rank(a));
  return new Promise((resolve) => {
    const now = pick();
    if (now.length) return resolve(now);
    const done = () => {
      synth.removeEventListener("voiceschanged", done);
      resolve(pick());
    };
    synth.addEventListener("voiceschanged", done);
    setTimeout(done, 2000);
  });
}

/**
 * Code and symbols the way an examiner says them: "<audio>" is "audio tag", "x++" is "x plus plus".
 * Without this a voice reads "less than audio greater than" or skips the symbol.
 */
export function spokenForm(text: string) {
  return text
    .replace(/<\/?([a-z][a-z0-9]*)[^>]*>(?:\s+tag\b)?/gi, " $1 tag ")
    .replace(/\(\)/g, "")
    .replace(/\+\+/g, " plus plus ")
    .replace(/--(?=\s|$|;|\))/g, " minus minus ")
    .replace(/&&/g, " double ampersand ")
    .replace(/\|\|/g, " double pipe ")
    .replace(/==/g, " double equals ")
    .replace(/!=/g, " not equal to ")
    .replace(/<=/g, " less than or equal to ")
    .replace(/>=/g, " greater than or equal to ")
    .replace(/\?:/g, " question mark colon ")
    .replace(/(\d)\s*\/\s*(\d)/g, "$1 divided by $2")
    .replace(/%/g, " modulus ")
    .replace(/;/g, ", ")
    .replace(/\s+/g, " ")
    .replace(/[\s,]+([?.!])/g, "$1")
    .trim();
}

/** A word being said: its text and how far into the sentence it is (0 to 1). */
export type SpokenWord = { word: string; at: number };

/**
 * Says the text and resolves when it is over. onWord fires on each word where the voice reports it
 * (Edge and Windows voices do; Google's online voices in Chrome do not), which drives lip sync and captions.
 */
export function speak(
  text: string,
  voice: SpeechSynthesisVoice | null,
  opts: { rate?: number; onWord?: (w: SpokenWord) => void } = {},
): Promise<void> {
  if (!canSpeak()) return Promise.resolve();
  const synth = window.speechSynthesis;
  return new Promise((resolve) => {
    if (synth.speaking || synth.pending) synth.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = voice?.lang ?? "en-IN";
    if (voice) u.voice = voice;
    u.rate = opts.rate ?? 0.9;
    u.onboundary = (e) => {
      if (e.name && e.name !== "word") return;
      const len = e.charLength || text.slice(e.charIndex).search(/\s|$/);
      opts.onWord?.({ word: text.slice(e.charIndex, e.charIndex + Math.max(1, len)), at: (e.charIndex + Math.max(1, len)) / text.length });
    };
    let over = false;
    const finish = () => {
      if (over) return;
      over = true;
      clearTimeout(guard);
      resolve();
    };
    // Chrome sometimes never fires onend. Stop waiting after a generous guess of the speaking time.
    const guard = setTimeout(finish, 4000 + text.length * 110);
    u.onend = finish;
    u.onerror = finish;
    synth.speak(u);
  });
}

export function stopSpeaking() {
  if (canSpeak()) window.speechSynthesis.cancel();
}

/* ---------------- Listening ---------------- */

type RecAlternative = { transcript: string };
type RecResult = { isFinal: boolean; 0: RecAlternative };
type RecEvent = { results: { length: number; [i: number]: RecResult } };
type Recognizer = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: RecEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};

function recognizerClass(): (new () => Recognizer) | undefined {
  if (typeof window === "undefined") return undefined;
  const w = window as unknown as { SpeechRecognition?: new () => Recognizer; webkitSpeechRecognition?: new () => Recognizer };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

export function canListen() {
  return !!recognizerClass();
}

export type MicProblem = "insecure" | "blocked" | "no-mic" | "unsupported";

/** Asks for the mic before the viva starts, so the permission popup does not eat into answer time. */
export async function askMic(): Promise<MicProblem | null> {
  if (!canListen()) return "unsupported";
  if (!window.isSecureContext) return "insecure";
  if (!navigator.mediaDevices?.getUserMedia) return "no-mic";
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
    return null;
  } catch (e) {
    const name = (e as { name?: string }).name;
    return name === "NotFoundError" || name === "NotReadableError" ? "no-mic" : "blocked";
  }
}

export type Heard = {
  text: string;
  startedAt: number; // mic opened
  firstAt: number | null; // first word heard
  lastAt: number | null; // last word heard
  error?: string; // the mic failed: not-allowed, network, audio-capture
  cancelled?: boolean;
};

export type Listening = {
  result: Promise<Heard>;
  /** Answer is over: keep what was said. */
  finish(): void;
  /** Throw the answer away. */
  cancel(): void;
};

const FATAL = new Set(["not-allowed", "service-not-allowed", "network", "audio-capture", "language-not-supported"]);

/**
 * Listens to one answer in Indian English. It ends after `silenceMs` of quiet once the student has spoken,
 * after `waitMs` if nothing is said at all, or when `endsOn` says the text is over ("...that's it").
 */
export function listen(opts: {
  silenceMs: number;
  waitMs: number;
  onText: (text: string) => void;
  endsOn?: (text: string) => boolean;
}): Listening {
  const Rec = recognizerClass();
  const startedAt = Date.now();
  if (!Rec) return { result: Promise.resolve({ text: "", startedAt, firstAt: null, lastAt: null, error: "unsupported" }), finish() {}, cancel() {} };

  // Android Chrome repeats words in continuous mode, so there each phrase is its own session.
  const android = /android/i.test(navigator.userAgent);
  let earlier = ""; // text of sessions that already ended (Chrome closes the mic on a pause)
  let final = "";
  let interim = "";
  let firstAt: number | null = null;
  let lastAt: number | null = null;
  let rec: Recognizer | null = null;
  let finishing = false;
  let settled = false;
  let fallback: ReturnType<typeof setTimeout> | undefined;
  let resolve!: (h: Heard) => void;
  const result = new Promise<Heard>((r) => (resolve = r));

  const full = () => [earlier, final, interim].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();

  const settle = (extra?: Partial<Heard>) => {
    if (settled) return;
    settled = true;
    clearInterval(timer);
    clearTimeout(fallback);
    const r = rec;
    rec = null;
    try {
      r?.abort();
    } catch {
      // already stopped
    }
    resolve({ text: full(), startedAt, firstAt, lastAt, ...extra });
  };

  const finish = () => {
    if (finishing || settled) return;
    finishing = true;
    // stop() lets the last words come in as final; onend then settles. If it hangs, settle anyway.
    fallback = setTimeout(() => settle(), 1500);
    try {
      rec?.stop();
    } catch {
      settle();
    }
  };

  const session = () => {
    const r = new Rec();
    rec = r;
    r.lang = "en-IN";
    r.continuous = !android;
    r.interimResults = true;
    r.maxAlternatives = 1;
    final = "";
    interim = "";
    r.onresult = (e) => {
      let f = "";
      let i2 = "";
      for (let i = 0; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) f += " " + res[0].transcript;
        else i2 += " " + res[0].transcript;
      }
      final = f.trim();
      interim = i2.trim();
      const text = full();
      if (text) {
        const now = Date.now();
        firstAt ??= now;
        lastAt = now;
      }
      opts.onText(text);
      if (final && !interim && opts.endsOn?.(text)) finish();
    };
    r.onerror = (e) => {
      if (FATAL.has(e.error)) settle({ error: e.error });
    };
    r.onend = () => {
      if (rec !== r) return;
      earlier = [earlier, final, interim].filter(Boolean).join(" ");
      final = "";
      interim = "";
      if (finishing) return settle();
      // The answer is not over yet: open the mic again.
      try {
        session();
      } catch {
        settle({ error: "network" });
      }
    };
    r.start();
  };

  const timer = setInterval(() => {
    const now = Date.now();
    if (lastAt === null ? now - startedAt > opts.waitMs : now - lastAt > opts.silenceMs) finish();
  }, 200);

  try {
    session();
  } catch {
    settle({ error: "network" });
  }

  return { result, finish, cancel: () => settle({ cancelled: true }) };
}
