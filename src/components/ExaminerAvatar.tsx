"use client";

import { useId } from "react";
import { motion, type TargetAndTransition, type Transition } from "framer-motion";

export type ExaminerLook = "f" | "m";
export type ExaminerMood = "neutral" | "happy" | "concerned";
/** idle: waiting · asking: saying the question · listening: the student answers · writing: noting marks · reacting: after the answer */
export type ExaminerState = "idle" | "asking" | "listening" | "writing" | "reacting";

// Female or male examiner, matching the voice the student picked.
export function lookForVoice(voice: SpeechSynthesisVoice | null): ExaminerLook {
  const name = voice?.name ?? "";
  if (/neerja|heera|veena|female|zira|aria|jenny|swara|kalpana|sonia|libby|google हिन्दी/i.test(name)) return "f";
  if (/prabhat|ravi|male|hemant|madhur|david|guy|mark|ryan|george/i.test(name)) return "m";
  return "f";
}

const SKIN = "#b97a53";
const SKIN_DARK = "#9c6240";
const HAIR = "#2a211d";
const INK = "#2a211d";
const LIPS = "#5b2a22";
const FIT = { transformBox: "fill-box", transformOrigin: "center" } as const;
const FROM_BOTTOM = { transformBox: "fill-box", transformOrigin: "50% 100%" } as const;
const loop = (duration: number): Transition => ({ duration, repeat: Infinity, ease: "easeInOut" });

/* ---------- Lip sync ---------- */

type Shape = [number, number]; // mouth scaleX, scaleY
const SHAPE: Record<string, Shape> = {
  closed: [1, 0.12],
  open: [0.95, 1],
  wide: [1.15, 0.55],
  round: [0.62, 0.9],
  teeth: [1.05, 0.28],
  mid: [1, 0.4],
};

// Mouth shapes for one word: "a" opens, "e"/"i" spread, "o"/"u" round, "m"/"b"/"p" close the lips.
function visemes(word: string): Shape[] {
  const out: Shape[] = [];
  for (const ch of word.toLowerCase().replace(/[^a-z]/g, "")) {
    const s = ch === "a" ? SHAPE.open : "ei".includes(ch) ? SHAPE.wide : "ouw".includes(ch) ? SHAPE.round : "mbp".includes(ch) ? SHAPE.closed : "fv".includes(ch) ? SHAPE.teeth : SHAPE.mid;
    if (out[out.length - 1] !== s) out.push(s);
  }
  if (!out.length) out.push(SHAPE.mid);
  return [...out.slice(0, 7), SHAPE.closed];
}

/**
 * The viva examiner in a staff room, drawn in SVG: free and works offline.
 * While asking it talks with its hands and moves its lips with each word; while listening it raises its
 * brows and nods along; then it looks down and writes on the answer sheet before it reacts.
 */
export default function ExaminerAvatar({
  look,
  state,
  talking,
  word = null,
  nodding = false,
  mood = "neutral",
  className = "",
}: {
  look: ExaminerLook;
  state: ExaminerState;
  talking: boolean;
  /** The word being said, when the voice reports words. key changes for each word. */
  word?: { key: number; text: string } | null;
  /** The student is speaking. */
  nodding?: boolean;
  mood?: ExaminerMood;
  className?: string;
}) {
  const clip = useId();
  const coat = look === "f" ? "#6b3f5e" : "#2f4a68";
  const writing = state === "writing";
  const listening = state === "listening";

  /* head */
  let head: TargetAndTransition;
  let headT: Transition;
  if (writing) {
    head = { rotate: -2, y: 5 };
    headT = { duration: 0.4 };
  } else if (talking) {
    head = { rotate: [0, 1.6, -1.2, 0.9, 0], y: [0, -0.8, 0.4, -0.4, 0] };
    headT = loop(2.6);
  } else if (listening) {
    head = nodding ? { rotate: 4, y: [0, 3, 0] } : { rotate: [3.5, 4.5, 3.5], y: [0, 1, 0] };
    headT = nodding ? loop(0.9) : loop(3.2);
  } else if (state === "reacting" && mood === "happy") {
    head = { rotate: 0, y: [0, 4, 0, 3, 0] };
    headT = { duration: 1.1 };
  } else if (state === "reacting" && mood === "concerned") {
    head = { rotate: [0, -4, 4, -3, 0], y: 0 };
    headT = { duration: 1.1 };
  } else {
    head = { rotate: 0, y: 0 };
    headT = { duration: 0.5 };
  }

  /* brows: up while asking and listening (a question waiting for an answer), knit when concerned */
  const browY = mood === "concerned" && state === "reacting" ? 0 : listening ? -3 : talking ? -1.5 : writing ? 1 : 0;
  const knit = mood === "concerned" && state === "reacting";

  /* eyes: down at the sheet while writing, else at the student with small glances */
  const pupils: TargetAndTransition = writing ? { x: 1.5, y: 2.6 } : listening ? { x: 0, y: 0 } : { x: [0, 0, 1.4, 1.4, 0, -1.2, -1.2, 0], y: 0 };
  const pupilsT: Transition = writing || listening ? { duration: 0.35 } : { duration: 7, repeat: Infinity, times: [0, 0.3, 0.33, 0.5, 0.53, 0.75, 0.78, 1] };

  /* mouth */
  let mouth: TargetAndTransition | null = null;
  let mouthT: Transition = {};
  if (talking && word) {
    const v = visemes(word.text);
    mouth = { scaleX: v.map((s) => s[0]), scaleY: v.map((s) => s[1]) };
    mouthT = { duration: Math.min(0.6, Math.max(0.16, word.text.length * 0.055)), ease: "easeInOut" };
  } else if (talking) {
    mouth = { scaleY: [0.35, 1, 0.5, 0.9, 0.3, 0.95, 0.45], scaleX: [1, 0.9, 1, 0.92, 1, 0.9, 1] };
    mouthT = loop(1.1);
  }

  /* hands */
  const gesture: TargetAndTransition = talking && state === "asking"
    ? { y: [0, -24, -18, -26, -20, -24], rotate: [0, -10, -4, -13, -6, -10], x: [0, 4, 2, 5, 3, 4] }
    : { y: 0, rotate: 0, x: 0 };
  const gestureT: Transition = talking && state === "asking" ? { duration: 2.4, repeat: Infinity, repeatType: "mirror", ease: "easeInOut" } : { duration: 0.5 };
  const pen: TargetAndTransition = writing ? { x: [0, 4, -2, 5, -1, 3, 0], y: [0, -1, 0, -1.5, 0, -1, 0], rotate: [0, 4, -3, 5, -2, 3, 0] } : { x: 0, y: 0, rotate: 0 };
  const penT: Transition = writing ? { duration: 0.8, repeat: Infinity } : { duration: 0.4 };

  return (
    <svg viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice" className={className} role="img" aria-label="Examiner">
      {/* Staff room: wall, chalkboard, bookshelf */}
      <rect width="320" height="180" fill="#e7dfd1" />
      <rect y="0" width="320" height="10" fill="#ddd3c2" />
      <rect x="18" y="26" width="96" height="62" rx="3" fill="#a3876a" />
      <rect x="22" y="30" width="88" height="54" rx="2" fill="#3e5a4b" />
      <path d="M32 44 h40 M32 54 h56 M32 64 h30" stroke="#dfe7df" strokeOpacity="0.55" strokeWidth="2" strokeLinecap="round" />
      <g>
        <rect x="222" y="30" width="84" height="80" rx="2" fill="#b49473" />
        <rect x="226" y="34" width="76" height="34" fill="#8f7356" />
        <rect x="226" y="72" width="76" height="34" fill="#8f7356" />
        {BOOKS.map(([x, y, c, h]) => (
          <rect key={`${x}-${y}`} x={x} y={y - h} width="6" height={h} fill={c} />
        ))}
      </g>

      {/* The examiner */}
      <g transform="translate(50 -18) scale(1.1)">
        {/* body, breathing */}
        <motion.g animate={{ scaleY: [1, 1.012, 1] }} transition={loop(4)} style={FROM_BOTTOM}>
          <path d="M28 200 C 34 160, 64 148, 100 146 C 136 148, 166 160, 172 200 Z" fill={coat} />
          <path d="M86 147 L100 172 L114 147 Z" fill="#f3efe6" />
          <path d="M84 148 L96 178 L88 150 Z M116 148 L104 178 L112 150 Z" fill="#000" fillOpacity="0.12" />
          <rect x="88" y="116" width="24" height="34" rx="10" fill={SKIN_DARK} />
        </motion.g>

        <motion.g animate={head} transition={headT} style={FROM_BOTTOM}>
          {look === "f" && (
            <>
              <path d="M58 92 C 54 50, 76 34, 100 34 C 124 34, 146 50, 142 92 C 142 112, 139 122, 134 128 L 66 128 C 61 122, 58 112, 58 92 Z" fill={HAIR} />
              <circle cx="100" cy="34" r="14" fill={HAIR} />
            </>
          )}
          <ellipse cx="62" cy="92" rx="6" ry="10" fill={SKIN_DARK} />
          <ellipse cx="138" cy="92" rx="6" ry="10" fill={SKIN_DARK} />
          <ellipse cx="100" cy="88" rx="38" ry="45" fill={SKIN} />
          {look === "f" ? (
            <path d="M62 82 C 63 52, 84 42, 100 42 C 116 42, 137 52, 138 82 C 128 62, 113 55, 100 59 C 87 55, 72 62, 62 82 Z" fill={HAIR} />
          ) : (
            <>
              <path d="M61 84 C 58 50, 80 38, 100 38 C 122 38, 143 50, 139 84 C 135 66, 124 57, 100 57 C 78 57, 66 66, 61 84 Z" fill={HAIR} />
              <path d="M70 60 C 78 52, 90 50, 98 50" stroke="#8d8580" strokeWidth="2" fill="none" strokeLinecap="round" opacity="0.7" />
            </>
          )}

          {/* brows */}
          <motion.g animate={{ y: browY }} transition={{ duration: 0.3 }}>
            <path d={knit ? "M78 72 Q86 70 94 74" : "M78 73 Q86 68 94 72"} stroke={INK} strokeWidth="3" fill="none" strokeLinecap="round" />
            <path d={knit ? "M106 74 Q114 70 122 72" : "M106 72 Q114 68 122 73"} stroke={INK} strokeWidth="3" fill="none" strokeLinecap="round" />
          </motion.g>

          {/* eyes: lids half down while writing, blinking always */}
          <motion.g animate={{ scaleY: writing ? 0.6 : 1 }} transition={{ duration: 0.3 }} style={FIT}>
            <motion.g animate={{ scaleY: [1, 1, 0.1, 1] }} transition={{ duration: 4.2, times: [0, 0.93, 0.96, 1], repeat: Infinity }} style={FIT}>
              <ellipse cx="86" cy="86" rx="6" ry="4.6" fill="#fff" />
              <ellipse cx="114" cy="86" rx="6" ry="4.6" fill="#fff" />
              <motion.g animate={pupils} transition={pupilsT}>
                <circle cx="86.5" cy="86.4" r="3.1" fill={INK} />
                <circle cx="114.5" cy="86.4" r="3.1" fill={INK} />
              </motion.g>
            </motion.g>
          </motion.g>

          {/* glasses */}
          <g stroke="#2f2f33" strokeWidth="2" fill="none">
            <rect x="74" y="77" width="24" height="18" rx="6" />
            <rect x="102" y="77" width="24" height="18" rx="6" />
            <path d="M98 85 Q100 83 102 85 M74 84 L63 82 M126 84 L137 82" />
          </g>

          <path d="M100 91 Q96 102 100 104 Q103 104 105 102" stroke={SKIN_DARK} strokeWidth="2" fill="none" strokeLinecap="round" />

          {/* mouth */}
          {mouth ? (
            <motion.g key={word ? `w${word.key}` : "loop"} initial={{ scaleX: 1, scaleY: 0.3 }} animate={mouth} transition={mouthT} style={FIT}>
              <clipPath id={clip}>
                <ellipse cx="100" cy="116" rx="8" ry="5.5" />
              </clipPath>
              <ellipse cx="100" cy="116" rx="8" ry="5.5" fill={LIPS} />
              <g clipPath={`url(#${clip})`}>
                <rect x="92" y="110.3" width="16" height="2.2" fill="#f4efe6" />
                <ellipse cx="100" cy="120.5" rx="5" ry="2.6" fill="#b65050" />
              </g>
            </motion.g>
          ) : mood === "happy" && state === "reacting" ? (
            <path d="M88 112 Q100 125 112 112" stroke={LIPS} strokeWidth="3" fill="none" strokeLinecap="round" />
          ) : mood === "concerned" && state === "reacting" ? (
            <path d="M91 119 Q100 114 109 119" stroke={LIPS} strokeWidth="3" fill="none" strokeLinecap="round" />
          ) : (
            <path d="M91 115 Q100 119 109 115" stroke={LIPS} strokeWidth="3" fill="none" strokeLinecap="round" />
          )}
        </motion.g>

        {/* left hand: explains while asking */}
        <motion.g animate={gesture} transition={gestureT} style={FROM_BOTTOM}>
          <rect x="55" y="162" width="24" height="34" rx="10" fill={coat} />
          <rect x="56" y="161" width="22" height="5" rx="2.5" fill="#f3efe6" />
          <ellipse cx="67" cy="157" rx="10" ry="8" fill={SKIN} />
          <ellipse cx="77" cy="156" rx="3.4" ry="5.5" fill={SKIN_DARK} transform="rotate(-20 77 156)" />
        </motion.g>

        {/* right hand with pen: writes on the sheet */}
        <motion.g animate={pen} transition={penT} style={FROM_BOTTOM}>
          <rect x="130" y="162" width="24" height="34" rx="10" fill={coat} />
          <rect x="131" y="161" width="22" height="5" rx="2.5" fill="#f3efe6" />
          <path d="M136 162 L152 146" stroke="#1f2a44" strokeWidth="2.6" strokeLinecap="round" />
          <ellipse cx="141" cy="158" rx="9.5" ry="7.5" fill={SKIN} />
        </motion.g>
      </g>

      {/* desk with the answer sheet */}
      <rect x="0" y="164" width="320" height="16" fill="#7f6044" />
      <rect x="0" y="164" width="320" height="3" fill="#977455" />
      <path d="M196 168 L236 165 L239 176 L199 179 Z" fill="#f5f1e8" />
      <path d="M204 171 l26 -2 M205 175 l22 -1.6" stroke="#b8b0a2" strokeWidth="1.2" />
    </svg>
  );
}

const BOOKS: [number, number, string, number][] = [
  [230, 68, "#7d4b3a", 26], [238, 68, "#41617a", 30], [246, 68, "#c39a45", 24], [253, 68, "#5d7a52", 29], [262, 68, "#8a3f45", 27],
  [276, 68, "#41617a", 25], [283, 68, "#c39a45", 30],
  [230, 106, "#5d7a52", 28], [237, 106, "#8a3f45", 24], [245, 106, "#41617a", 30], [258, 106, "#7d4b3a", 26], [265, 106, "#c39a45", 29],
  [273, 106, "#5d7a52", 25], [288, 106, "#8a3f45", 28],
];
