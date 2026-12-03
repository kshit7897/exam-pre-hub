"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Camera, Check, Maximize, Send, ShieldCheck, Timer, X, RotateCcw } from "lucide-react";
import type { TaggedMCQ, TaggedShort } from "@/lib/types";
import { recordAnswer, shuffle } from "@/lib/storage";
import BackButton from "@/components/BackButton";
import { AnswerInput, ShortReview } from "@/components/ShortAnswer";
import { FadeUp } from "@/components/Motion";
import { loadTracker, type FrameReading, type Tracker } from "@/lib/faceTracker";
import {
  COOLDOWN_MS,
  EXAM_MINUTES,
  MAX_VIOLATIONS,
  PITCH_MAX,
  PITCH_MIN,
  SNAPSHOT_EVERY_MS,
  VIOLATION_INFO,
  YAW_LIMIT,
  attentionPercent,
  formatTime,
  freshEpisode,
  integrityPercent,
  stepEpisode,
  type ViolationKind,
} from "@/lib/proctor";

type Props = {
  subjectId: string;
  subjectName: string;
  units: { id: string; title: string; color: string }[];
  mcq: TaggedMCQ[];
  short: TaggedShort[];
  mcqCount: number;
  shortCount: number;
  durationMinutes?: number;
};

type Phase = "intro" | "exam" | "result";
type EndReason = "submit" | "time" | "limit";
type Logged = { kind: ViolationKind; at: number }; // at = seconds since exam start
type Snap = { label: string; at: number; src: string };
type Warning = { kind: ViolationKind; n: number; id: number };
type Stats = { monitored: number; attentive: number };
type Reading = { faces: number; away: boolean };

const WARN_MS = 5000;
const TICK_MS = 300;
const BLOCKED_KEYS = ["c", "v", "x", "a", "u", "s", "p", "i", "j"];

// One still from the camera, small JPEG so the result page stays light.
function captureFrame(v: HTMLVideoElement | null): string | null {
  if (!v || v.readyState < 2 || !v.videoWidth) return null;
  const canvas = document.createElement("canvas");
  canvas.width = 160;
  canvas.height = Math.round((160 * v.videoHeight) / v.videoWidth) || 120;
  canvas.getContext("2d")?.drawImage(v, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.6);
}

export default function ProctoredExamClient({
  subjectId,
  subjectName,
  units,
  mcq,
  short,
  mcqCount,
  shortCount,
  durationMinutes = EXAM_MINUTES,
}: Props) {
  const totalSeconds = durationMinutes * 60;

  // ---------- exam state ----------
  const [phase, setPhase] = useState<Phase>("intro");
  const [paper, setPaper] = useState<{ mcq: TaggedMCQ[]; short: TaggedShort[] }>({ mcq: [], short: [] });
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [written, setWritten] = useState<Record<string, string>>({});
  const [selfMarks, setSelfMarks] = useState<Record<string, number>>({});
  const [current, setCurrent] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(totalSeconds);
  const [violations, setViolations] = useState<Logged[]>([]);
  const [warning, setWarning] = useState<Warning | null>(null);
  const [snaps, setSnaps] = useState<Snap[]>([]);
  const [fsOff, setFsOff] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [endReason, setEndReason] = useState<EndReason | null>(null);
  const [stats, setStats] = useState<Stats>({ monitored: 0, attentive: 0 });

  // ---------- camera state ----------
  const [camState, setCamState] = useState<"off" | "asking" | "on" | "denied">("off");
  const [trackerState, setTrackerState] = useState<"idle" | "loading" | "ready" | "none">("idle");
  const [live, setLive] = useState<Reading>({ faces: 0, away: false });
  const [faceSeen, setFaceSeen] = useState(false);
  const [agreed, setAgreed] = useState(false);

  // ---------- refs used inside timers and listeners (avoid stale values) ----------
  const phaseRef = useRef<Phase>("intro");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const trackerRef = useRef<Tracker | null>(null);
  const violationsRef = useRef<Logged[]>([]);
  const lastFiredRef = useRef<Partial<Record<ViolationKind, number>>>({});
  const episodesRef = useRef({ face: freshEpisode(), multi: freshEpisode(), away: freshEpisode() });
  const statsRef = useRef<Stats>({ monitored: 0, attentive: 0 });
  const startedAtRef = useRef(0);
  const liveRef = useRef<Reading>({ faces: 0, away: false });

  const totalMarks = paper.mcq.length + paper.short.length * 2;
  const items = useMemo(
    () => [
      ...paper.mcq.map((q) => ({ kind: "mcq" as const, q })),
      ...paper.short.map((q) => ({ kind: "short" as const, q })),
    ],
    [paper],
  );
  const unitTitle = (id: string) => units.find((u) => u.id === id)?.title ?? id;
  const unitColor = (id: string) => units.find((u) => u.id === id)?.color ?? "#ea580c";

  const answeredCount = useMemo(
    () =>
      items.reduce((n, it) => {
        if (it.kind === "mcq") return n + (answers[it.q.id] !== undefined ? 1 : 0);
        return n + ((written[it.q.id] ?? "").trim() ? 1 : 0);
      }, 0),
    [items, answers, written],
  );

  // ---------- camera ----------
  function stopCamera() {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCamState("off");
  }

  async function startCamera() {
    setCamState("asking");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      streamRef.current = stream;
      setCamState("on");
      setTrackerState("loading");
      loadTracker().then((t) => {
        trackerRef.current = t;
        setTrackerState(t ? "ready" : "none");
      });
    } catch {
      setCamState("denied");
    }
  }

  // Keep the live stream attached to whichever <video> is on screen (intro card or exam PiP).
  useEffect(() => {
    const v = videoRef.current;
    if (v && streamRef.current && v.srcObject !== streamRef.current) {
      v.srcObject = streamRef.current;
      void v.play().catch(() => {});
    }
  });

  // Stop the camera if the student leaves the page.
  useEffect(() => () => streamRef.current?.getTracks().forEach((t) => t.stop()), []);

  // Record one violation: cooldown, warning banner, snapshot, and count at the top.
  const recordViolation = useCallback((kind: ViolationKind) => {
    if (phaseRef.current !== "exam") return;
    const now = Date.now();
    if (now - (lastFiredRef.current[kind] ?? 0) < COOLDOWN_MS) return;
    lastFiredRef.current[kind] = now;

    const at = Math.floor((now - startedAtRef.current) / 1000);
    const next = [...violationsRef.current, { kind, at }];
    violationsRef.current = next;
    setViolations(next);
    setWarning({ kind, n: next.length, id: now });

    const src = captureFrame(videoRef.current);
    if (src) setSnaps((s) => [...s.slice(-29), { label: VIOLATION_INFO[kind].label, at, src }]);
  }, []);

  // Face / head checks every TICK_MS. Only counted during the exam.
  useEffect(() => {
    if (camState !== "on") return;
    let busy = false;
    let lastTs = performance.now();

    const id = window.setInterval(async () => {
      const v = videoRef.current;
      const tr = trackerRef.current;
      if (busy || !v || v.readyState < 2) return;
      busy = true;
      try {
        const now = performance.now();
        const dt = Math.min(now - lastTs, 1000) / 1000;
        lastTs = now;

        const inExam = phaseRef.current === "exam" && document.visibilityState === "visible";
        const gate = inExam && !!tr;

        let reading: Reading = { faces: 0, away: false };
        if (tr) {
          const r: FrameReading = await tr.read(v, now);
          const away =
            r.faces === 1 &&
            r.yaw !== null &&
            r.pitch !== null &&
            (Math.abs(r.yaw) > YAW_LIMIT || r.pitch < PITCH_MIN || r.pitch > PITCH_MAX);
          reading = { faces: r.faces, away };
        }

        if (gate) {
          statsRef.current.monitored += dt;
          if (reading.faces === 1 && !reading.away) statsRef.current.attentive += dt;
        }

        const ep = episodesRef.current;
        const f = stepEpisode(ep.face, gate && reading.faces === 0, now, VIOLATION_INFO.face_missing.graceMs);
        const m = stepEpisode(ep.multi, gate && reading.faces > 1, now, VIOLATION_INFO.multi_face.graceMs);
        const a = stepEpisode(ep.away, gate && reading.away, now, VIOLATION_INFO.looking_away.graceMs);
        episodesRef.current = { face: f.ep, multi: m.ep, away: a.ep };
        if (f.fire) recordViolation("face_missing");
        if (m.fire) recordViolation("multi_face");
        if (a.fire) recordViolation("looking_away");

        if (tr) {
          const prev = liveRef.current;
          if (prev.faces !== reading.faces || prev.away !== reading.away) {
            liveRef.current = reading;
            setLive(reading);
          }
          if (reading.faces === 1) setFaceSeen(true);
        }
      } catch {
        // one bad frame is fine; the next tick tries again
      } finally {
        busy = false;
      }
    }, TICK_MS);

    return () => window.clearInterval(id);
  }, [camState, recordViolation]);

  // ---------- exam listeners: tab, fullscreen, copy, keys ----------
  useEffect(() => {
    if (phase !== "exam") return;

    const onVisibility = () => {
      if (document.visibilityState === "hidden") recordViolation("tab_switch");
    };
    const onBlur = () => recordViolation("tab_switch");
    const onFullscreen = () => {
      if (phaseRef.current !== "exam") return;
      const off = !document.fullscreenElement;
      setFsOff(off);
      if (off) recordViolation("fullscreen_exit");
    };
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if ((mod && BLOCKED_KEYS.includes(k)) || k === "f12" || k === "printscreen") {
        e.preventDefault();
        recordViolation("copy_paste");
      }
    };
    const blockClipboard = (e: Event) => {
      e.preventDefault();
      recordViolation("copy_paste");
    };
    const blockMenu = (e: Event) => e.preventDefault();
    const beforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", onBlur);
    document.addEventListener("fullscreenchange", onFullscreen);
    document.addEventListener("keydown", onKey);
    document.addEventListener("copy", blockClipboard);
    document.addEventListener("cut", blockClipboard);
    document.addEventListener("paste", blockClipboard);
    document.addEventListener("contextmenu", blockMenu);
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("fullscreenchange", onFullscreen);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("copy", blockClipboard);
      document.removeEventListener("cut", blockClipboard);
      document.removeEventListener("paste", blockClipboard);
      document.removeEventListener("contextmenu", blockMenu);
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, [phase, recordViolation]);

  // Warning banner hides after a few seconds (the count at the top stays).
  useEffect(() => {
    if (!warning) return;
    const id = window.setTimeout(() => setWarning(null), WARN_MS);
    return () => window.clearTimeout(id);
  }, [warning]);

  // Periodic photo, like the university's exam session.
  useEffect(() => {
    if (phase !== "exam") return;
    const id = window.setInterval(() => {
      const src = captureFrame(videoRef.current);
      if (src) {
        const at = Math.floor((Date.now() - startedAtRef.current) / 1000);
        setSnaps((s) => [...s.slice(-29), { label: "Periodic photo", at, src }]);
      }
    }, SNAPSHOT_EVERY_MS);
    return () => window.clearInterval(id);
  }, [phase]);

  // Wall-clock countdown (keeps time right even if the tab was in the background).
  useEffect(() => {
    if (phase !== "exam") return;
    const tick = () =>
      setSecondsLeft(Math.max(0, totalSeconds - Math.floor((Date.now() - startedAtRef.current) / 1000)));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [phase, totalSeconds]);

  // ---------- start / finish ----------
  function startExam() {
    setPaper({ mcq: shuffle(mcq).slice(0, mcqCount), short: shuffle(short).slice(0, shortCount) });
    setAnswers({});
    setWritten({});
    setSelfMarks({});
    setCurrent(0);
    setViolations([]);
    setWarning(null);
    setEndReason(null);
    setFsOff(false);
    setConfirmOpen(false);
    setSecondsLeft(totalSeconds);
    violationsRef.current = [];
    lastFiredRef.current = {};
    episodesRef.current = { face: freshEpisode(), multi: freshEpisode(), away: freshEpisode() };
    statsRef.current = { monitored: 0, attentive: 0 };
    startedAtRef.current = Date.now();

    const login = captureFrame(videoRef.current);
    setSnaps(login ? [{ label: "Login photo", at: 0, src: login }] : []);

    phaseRef.current = "exam";
    setPhase("exam");
    document.documentElement.requestFullscreen?.().catch(() => setFsOff(true));
  }

  const finish = useCallback(
    (reason: EndReason) => {
      if (phaseRef.current !== "exam") return;
      phaseRef.current = "result";
      setEndReason(reason);
      setStats({ ...statsRef.current });
      paper.mcq.forEach((q) => {
        if (answers[q.id] !== undefined) recordAnswer(q.id, answers[q.id] === q.answer);
      });
      stopCamera();
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
      setPhase("result");
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
    [answers, paper],
  );

  // Ends the exam when the count reaches the limit, or when time is over.
  useEffect(() => {
    if (phase !== "exam") return;
    if (violations.length >= MAX_VIOLATIONS) finish("limit");
    else if (secondsLeft <= 0) finish("time");
  }, [phase, violations.length, secondsLeft, finish]);

  // ---------- live status text for the top bar ----------
  const faceStatus =
    trackerState === "none"
      ? { text: "Face detector off", tone: "muted" }
      : live.faces === 0
        ? { text: "Chehra nahi dikh raha", tone: "bad" }
        : live.faces > 1
          ? { text: `${live.faces} chehre dikh rahe`, tone: "bad" }
          : live.away
            ? { text: "Screen se nazar hati", tone: "warn" }
            : { text: "Chehra OK, screen par", tone: "good" };
  const toneClass = (t: string) =>
    t === "bad" ? "text-[var(--bad)]" : t === "warn" ? "text-[var(--warn)]" : t === "good" ? "text-[var(--good)]" : "text-[var(--muted)]";

  // ---------- INTRO ----------
  if (phase === "intro") {
    const canStart = camState === "on" && agreed && (faceSeen || trackerState === "none");
    const camNote =
      camState === "denied"
        ? "Camera permission nahi mili. Browser ki settings mein camera allow karo aur https ya localhost par kholo."
        : trackerState === "loading"
          ? "Face detector load ho raha hai (pehli baar 10-20 second lag sakte hain)..."
          : trackerState === "none"
            ? "Face detector is browser mein nahi chala. Tab, fullscreen aur copy monitor honge, chehra nahi."
            : camState === "on" && !faceSeen
              ? "Camera chal raha hai. Seedhe baith kar chehra camera ke saamne lao."
              : "";

    return (
      <div className="space-y-6">
        <BackButton fallback={`/${subjectId}`} label={subjectName} />

        <FadeUp>
          <section className="hero p-6 sm:p-10" style={{ ["--c" as string]: "#ea580c" }}>
            <div className="relative z-10 max-w-xl">
              <div className="text-xs font-semibold uppercase tracking-widest opacity-85">Proctored mode</div>
              <h1 className="mt-2 text-3xl font-bold sm:text-4xl">Online proctored exam (practice)</h1>
              <p className="mt-2 text-sm leading-relaxed opacity-90 sm:text-base">
                University ke online exam jaisa setup: camera on, fullscreen, tab switch aur copy par warning, aur har violation
                upar count hoga. Ye practice hai, asli result nahi.
              </p>
              <div className="mt-6 grid grid-cols-3 gap-2 sm:max-w-md">
                <Stat value={mcqCount} label="MCQ · 1 mark" />
                <Stat value={shortCount} label="Short · 2 marks" />
                <Stat value={durationMinutes} label="Minute" />
              </div>
            </div>
          </section>
        </FadeUp>

        <section className="grid gap-4 md:grid-cols-2">
          <div className="card space-y-4 p-5">
            <h2 className="flex items-center gap-2 text-lg font-bold">
              <Camera size={18} aria-hidden /> 1. Camera check
            </h2>
            <div className="relative aspect-video overflow-hidden rounded-xl bg-[#0b0f1a]">
              <video
                ref={videoRef}
                muted
                playsInline
                className={`h-full w-full object-cover ${camState === "on" ? "" : "hidden"}`}
                style={{ transform: "scaleX(-1)" }}
              />
              {camState !== "on" && (
                <div className="absolute inset-0 flex items-center justify-center p-4 text-center text-sm text-white/70">
                  Camera abhi band hai
                </div>
              )}
            </div>
            <p className="min-h-[2.5rem] text-sm text-[var(--muted)]">{camNote}</p>
            <button
              type="button"
              onClick={startCamera}
              disabled={camState === "asking" || camState === "on"}
              className="btn btn-primary focus-ring w-full"
            >
              <Camera size={16} aria-hidden />
              {camState === "on" ? "Camera on hai" : camState === "asking" ? "Permission maang rahe..." : "Camera on karo"}
            </button>
          </div>

          <div className="card space-y-4 p-5">
            <h2 className="flex items-center gap-2 text-lg font-bold">
              <ShieldCheck size={18} aria-hidden /> 2. Exam rules
            </h2>
            <ul className="list-disc space-y-1.5 pl-5 text-sm">
              <li>Exam fullscreen mein hoga. Fullscreen se bahar jaane par violation count hoga.</li>
              <li>Tab, app ya window badalna mana hai (ek violation).</li>
              <li>Copy, paste, cut, right-click aur screenshot / devtools keys band hain.</li>
              <li>Camera mein sirf tum ho. Chehra dikhna chahiye, aur screen ki taraf dekhna hai.</li>
              <li>Phone, kitaab, notes, headphones, ya doosra vyakti: mana hai.</li>
              <li>
                <b>{MAX_VIOLATIONS} violations</b> par exam band ho jayega (University mein bhi exam rok diya jata hai).
              </li>
              <li>Har 1 minute par camera photo lega. Har violation par bhi photo hogi.</li>
              <li>Time khatam hone par paper apne-aap submit ho jayega.</li>
            </ul>
            <label className="focus-ring-within flex cursor-pointer items-start gap-3 rounded-xl border-2 border-[var(--border)] p-3.5 text-sm">
              <input
                type="checkbox"
                checked={agreed}
                onChange={(e) => setAgreed(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[var(--accent)]"
              />
              <span>Main rules samajh gaya/gayi hoon aur exam ke dauran camera on rakhunga/rakhungi.</span>
            </label>
            <button
              type="button"
              onClick={startExam}
              disabled={!canStart}
              className="btn btn-primary focus-ring w-full !py-3.5 text-base"
            >
              <Maximize size={16} aria-hidden /> Exam shuru karo (fullscreen mein)
            </button>
            {!canStart && (
              <p className="text-xs text-[var(--muted)]">
                Start karne ke liye: camera on, rules tick, aur chehra camera mein dikhna chahiye.
              </p>
            )}
          </div>
        </section>
      </div>
    );
  }

  // ---------- EXAM ----------
  if (phase === "exam") {
    const cur = items[current];
    const low = secondsLeft <= 300;
    const violationTone = violations.length > 0 ? "text-[var(--bad)] border-[var(--bad)]" : "";

    return (
      <div className="space-y-5">
        {/* Top bar: timer, question, live violation count, camera status */}
        <div className="sticky top-[64px] z-20 flex flex-wrap items-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--card)]/95 p-3 shadow-sm backdrop-blur md:top-[72px]">
          <div className={`flex items-center gap-2 font-mono text-lg font-bold ${low ? "text-[var(--bad)]" : ""}`}>
            <Timer size={18} aria-hidden /> {formatTime(secondsLeft)}
          </div>
          <span className="chip">
            Q {current + 1} / {items.length}
          </span>
          <span className={`chip border ${violationTone}`} aria-live="polite">
            Violations <b className="ml-1">{violations.length}</b> / {MAX_VIOLATIONS}
          </span>
          <span className={`chip text-xs ${toneClass(faceStatus.tone)}`}>{faceStatus.text}</span>
          <button
            type="button"
            onClick={() => setConfirmOpen(true)}
            className="btn btn-primary focus-ring ml-auto !py-2 text-sm"
          >
            <Send size={15} aria-hidden /> Complete exam
          </button>
        </div>

        {/* Warning banner (count stays in the top bar) */}
        {warning && (
          <div
            role="alert"
            key={warning.id}
            className="fixed left-1/2 top-[180px] z-40 w-[min(92vw,460px)] -translate-x-1/2 rounded-xl border border-red-300 bg-red-700 p-4 text-white shadow-lg"
          >
            <div className="font-bold">
              Warning {warning.n} / {MAX_VIOLATIONS}: {VIOLATION_INFO[warning.kind].label}
            </div>
            <div className="mt-1 text-sm opacity-95">{VIOLATION_INFO[warning.kind].hint}</div>
            {warning.n >= MAX_VIOLATIONS - 1 && (
              <div className="mt-1 text-xs font-semibold">Ek aur violation par exam band ho jayega.</div>
            )}
          </div>
        )}

        {/* Fullscreen lost: block the paper until the student goes back */}
        {fsOff && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-6 text-center text-white">
            <div className="max-w-sm space-y-4">
              <div className="text-xl font-bold">Fullscreen band hai</div>
              <p className="text-sm opacity-90">
                Exam fullscreen mein hi chalega. Timer chal raha hai. Neeche button se wapas fullscreen mein jao.
              </p>
              <button
                type="button"
                className="btn btn-primary focus-ring w-full"
                onClick={() => {
                  document.documentElement.requestFullscreen?.().then(
                    () => setFsOff(false),
                    () => setFsOff(true),
                  );
                }}
              >
                <Maximize size={16} aria-hidden /> Fullscreen mein wapas jao
              </button>
            </div>
          </div>
        )}

        <div className="grid gap-5 lg:grid-cols-[1fr_260px]">
          <div className="space-y-4">
            {cur && (
              <div className="card space-y-4 p-5 sm:p-6" style={{ borderTop: `4px solid ${unitColor(cur.q.unitId)}` }}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`chip ${cur.kind === "mcq" ? "chip-accent" : "chip-warn"}`}>
                    {cur.kind === "mcq" ? "Part A · MCQ · 1 mark" : "Part B · Short · 2 marks"}
                  </span>
                  <span className="chip">{unitTitle(cur.q.unitId)}</span>
                </div>
                <p className="text-lg font-semibold leading-relaxed">{cur.q.q}</p>

                {cur.kind === "mcq" ? (
                  <div className="space-y-2">
                    {cur.q.options.map((opt, i) => {
                      const on = answers[cur.q.id] === i;
                      return (
                        <label
                          key={i}
                          className={`focus-ring-within flex cursor-pointer items-start gap-3 rounded-xl border-2 p-3.5 text-[15px] transition-colors ${
                            on ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border)] hover:border-[var(--accent)]"
                          }`}
                        >
                          <input
                            type="radio"
                            name={cur.q.id}
                            checked={on}
                            onChange={() => setAnswers((a) => ({ ...a, [cur.q.id]: i }))}
                            className="mt-1 h-4 w-4 accent-[var(--accent)]"
                          />
                          <span className="flex-1">
                            <b className="mr-1.5 text-[var(--accent)]">{String.fromCharCode(65 + i)}.</b>
                            {opt}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                ) : (
                  <AnswerInput
                    id={`proctored-${cur.q.id}`}
                    value={written[cur.q.id] ?? ""}
                    onChange={(v) => setWritten((w) => ({ ...w, [cur.q.id]: v }))}
                  />
                )}
              </div>
            )}

            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                className="btn focus-ring"
                disabled={current === 0}
                onClick={() => setCurrent((c) => Math.max(0, c - 1))}
              >
                Pichla
              </button>
              <button
                type="button"
                className="btn btn-primary focus-ring"
                disabled={current >= items.length - 1}
                onClick={() => setCurrent((c) => Math.min(items.length - 1, c + 1))}
              >
                Agla
              </button>
            </div>
          </div>

          {/* Question palette */}
          <aside className="card h-fit space-y-3 p-4">
            <div className="flex items-center justify-between text-sm">
              <b>Questions</b>
              <span className="text-[var(--muted)]">
                {answeredCount} / {items.length} attempt
              </span>
            </div>
            <div className="grid grid-cols-6 gap-2 lg:grid-cols-5">
              {items.map((it, i) => {
                const done = it.kind === "mcq" ? answers[it.q.id] !== undefined : (written[it.q.id] ?? "").trim() !== "";
                const isCur = i === current;
                return (
                  <button
                    key={it.q.id}
                    type="button"
                    onClick={() => setCurrent(i)}
                    aria-label={`Question ${i + 1}${done ? ", attempted" : ", not attempted"}`}
                    className={`focus-ring h-9 rounded-lg border text-sm font-semibold ${
                      isCur
                        ? "border-[var(--accent)] ring-2 ring-[var(--accent)]"
                        : done
                          ? "border-transparent bg-[var(--good)] text-white"
                          : "border-[var(--border)] bg-[var(--card-2)]"
                    }`}
                  >
                    {i + 1}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap gap-3 text-xs text-[var(--muted)]">
              <span className="flex items-center gap-1">
                <span className="inline-block h-3 w-3 rounded bg-[var(--good)]" /> Attempt
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block h-3 w-3 rounded border border-[var(--border)] bg-[var(--card-2)]" /> Baaki
              </span>
            </div>
          </aside>
        </div>

        {/* Self camera (PiP). Shows the student how the proctor sees them. */}
        <div
          className={`fixed bottom-4 right-4 z-30 w-40 overflow-hidden rounded-xl border-2 bg-black shadow-lg ${
            live.faces === 1 && !live.away ? "border-[var(--good)]" : "border-[var(--bad)]"
          }`}
        >
          <video
            ref={videoRef}
            muted
            playsInline
            className="block aspect-[4/3] w-full object-cover"
            style={{ transform: "scaleX(-1)" }}
          />
          <div className="bg-black/80 px-2 py-1 text-[10px] text-white">{faceStatus.text}</div>
        </div>

        {confirmOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
            <div className="card w-full max-w-sm space-y-4 p-6">
              <h3 className="text-lg font-bold">Exam complete karein?</h3>
              <p className="text-sm text-[var(--muted)]">
                {answeredCount} / {items.length} question attempt hue hain. Complete karne ke baad answer change nahi hoga.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" className="btn focus-ring" onClick={() => setConfirmOpen(false)}>
                  Wapas jao
                </button>
                <button type="button" className="btn btn-primary focus-ring" onClick={() => finish("submit")}>
                  <Check size={15} aria-hidden /> Haan, complete
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ---------- RESULT ----------
  const shortScore = paper.short.reduce((n, q) => n + (selfMarks[q.id] ?? 0), 0);
  const mcqScore = paper.mcq.reduce((n, q) => n + (answers[q.id] === q.answer ? 1 : 0), 0);
  const pct = totalMarks ? Math.round(((mcqScore + shortScore) / totalMarks) * 100) : 0;
  const verdict = pct >= 80 ? "Bahut achha" : pct >= 60 ? "Achha, aur practice karo" : "Revise karke phir try karo";
  const attention = attentionPercent(stats.attentive, stats.monitored);
  const integrity = integrityPercent(violations.length);
  const reasonText =
    endReason === "limit"
      ? `Violation limit (${MAX_VIOLATIONS}) cross ho gayi. Exam band kar diya gaya (University rule ki tarah).`
      : endReason === "time"
        ? "Time khatam. Paper apne-aap submit ho gaya."
        : "Paper complete kiya.";
  const countByKind = (Object.keys(VIOLATION_INFO) as ViolationKind[])
    .map((k) => ({ kind: k, n: violations.filter((v) => v.kind === k).length }))
    .filter((x) => x.n > 0);

  return (
    <div className="space-y-6">
      <FadeUp>
        <section className="hero p-6 text-center sm:p-10" style={{ ["--c" as string]: "#ea580c" }}>
          <div className="relative z-10">
            <div className="text-xs font-semibold uppercase tracking-widest opacity-85">Proctored result · practice</div>
            <motion.div
              initial={{ scale: 0.7, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
              className="mt-2 text-6xl font-bold sm:text-7xl"
            >
              {mcqScore + shortScore}
              <span className="text-2xl opacity-80">/{totalMarks}</span>
            </motion.div>
            <div className="mt-2 text-base font-medium">
              {pct}% · {verdict}
            </div>
            <div className="mt-2 text-sm opacity-90">{reasonText}</div>
            <div className="mx-auto mt-6 grid max-w-xl grid-cols-3 gap-2 text-sm font-semibold">
              <div className="rounded-xl bg-white/15 py-3">
                <div className="text-2xl">{pct}%</div>
                <div className="text-[11px] font-medium opacity-90">Score</div>
              </div>
              <div className="rounded-xl bg-white/15 py-3">
                <div className="text-2xl">{attention === null ? "—" : `${attention}%`}</div>
                <div className="text-[11px] font-medium opacity-90">Attention</div>
              </div>
              <div className="rounded-xl bg-white/15 py-3">
                <div className="text-2xl">{integrity}%</div>
                <div className="text-[11px] font-medium opacity-90">Integrity</div>
              </div>
            </div>
            <div className="mx-auto mt-6 grid max-w-md grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  // Camera was stopped at the end, so go back to the camera check first.
                  phaseRef.current = "intro";
                  setPhase("intro");
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }}
                className="btn focus-ring !border-0 !bg-white !text-[#141a2e]"
              >
                <RotateCcw size={16} aria-hidden /> Naya proctored exam
              </button>
              <BackButton fallback={`/${subjectId}`} label="Subject par wapas" className="justify-center text-white/90 hover:text-white" />
            </div>
          </div>
        </section>
      </FadeUp>

      <section className="card space-y-3 p-5">
        <h2 className="text-lg font-bold">Violations ({violations.length} / {MAX_VIOLATIONS})</h2>
        {violations.length === 0 ? (
          <p className="text-sm text-[var(--muted)]">Koi violation nahi hua. Badhiya!</p>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              {countByKind.map((x) => (
                <span key={x.kind} className="chip chip-warn">
                  {VIOLATION_INFO[x.kind].label}: {x.n}
                </span>
              ))}
            </div>
            <ol className="space-y-2 text-sm">
              {violations.map((v, i) => (
                <li key={`${v.kind}-${v.at}-${i}`} className="rounded-lg bg-[var(--card-2)] p-3">
                  <div className="font-semibold">
                    #{i + 1} · {formatTime(v.at)} · {VIOLATION_INFO[v.kind].label}
                  </div>
                  <div className="text-[var(--muted)]">{VIOLATION_INFO[v.kind].ufm}</div>
                </li>
              ))}
            </ol>
          </>
        )}
        <p className="text-xs text-[var(--muted)]">
          Ye practice ka result hai. University ke UFM form, committee aur penalty ka faisla sirf University karti hai.
        </p>
      </section>

      <section className="card space-y-3 p-5 text-sm text-[var(--muted)]">
        <h2 className="text-lg font-bold text-[var(--fg)]">Percentage kaise nikala gaya</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <b className="text-[var(--fg)]">Score:</b> MCQ 1 mark, short 2 marks (short ko tum khud mark karte ho). Total ka %.
          </li>
          <li>
            <b className="text-[var(--fg)]">Attention:</b> camera mein ek chehra + screen ki taraf nazar, uska % monitored time mein.
            Ye head angle se estimate hai, eye tracking se nahi.
          </li>
          <li>
            <b className="text-[var(--fg)]">Integrity:</b> 100 − (violations ÷ {MAX_VIOLATIONS}) × 100. Har violation ek equal hissa kaatta hai.
          </li>
        </ul>
      </section>

      {snaps.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-bold">Camera snapshots ({snaps.length})</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {snaps.map((s, i) => (
              <figure key={i} className="card overflow-hidden">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={s.src} alt={`${s.label} at ${formatTime(s.at)}`} className="aspect-[4/3] w-full object-cover" />
                <figcaption className="px-2 py-1.5 text-xs text-[var(--muted)]">
                  {formatTime(s.at)} · {s.label}
                </figcaption>
              </figure>
            ))}
          </div>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-lg font-bold">MCQ review</h2>
        <div className="grid gap-4 md:grid-cols-2">
          {paper.mcq.map((q, idx) => {
            const given = answers[q.id];
            const ok = given === q.answer;
            return (
              <div key={q.id} className="card space-y-3 p-5">
                <div className="flex items-center justify-between gap-2">
                  <span className="chip">Q{idx + 1}</span>
                  {given === undefined ? (
                    <span className="chip">Not answered</span>
                  ) : ok ? (
                    <span className="chip chip-good">
                      <Check size={13} aria-hidden /> Correct
                    </span>
                  ) : (
                    <span className="chip" style={{ background: "var(--bad-soft)", color: "var(--bad)" }}>
                      <X size={13} aria-hidden /> Wrong
                    </span>
                  )}
                </div>
                <p className="font-semibold">{q.q}</p>
                <p className="rounded-lg bg-[var(--good-soft)] p-3 text-sm">
                  <b>Answer: {String.fromCharCode(65 + q.answer)}. {q.options[q.answer]}</b>
                </p>
                <p className="text-sm text-[var(--muted)]">{q.explanation}</p>
              </div>
            );
          })}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-bold">Short answer review</h2>
        <div className="grid gap-4 md:grid-cols-2">
          {paper.short.map((q, idx) => (
            <div key={q.id} className="card space-y-4 p-5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="chip chip-warn">Q{paper.mcq.length + idx + 1}</span>
                <span className="chip">{unitTitle(q.unitId)}</span>
              </div>
              <p className="font-semibold">{q.q}</p>
              <ShortReview
                answer={q.answer}
                student={written[q.id] ?? ""}
                mark={selfMarks[q.id]}
                onMark={(m) => setSelfMarks((s) => ({ ...s, [q.id]: m }))}
              />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function Stat({ value, label }: { value: number; label: string }) {
  return (
    <div className="rounded-xl bg-white/15 px-3 py-3 text-center">
      <div className="text-3xl font-bold leading-none">{value}</div>
      <div className="mt-1.5 text-[10px] font-semibold uppercase leading-tight tracking-wide opacity-90 sm:text-[11px]">{label}</div>
    </div>
  );
}
