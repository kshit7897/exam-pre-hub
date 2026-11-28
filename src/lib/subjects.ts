import type { Diagram, DiagramStudy, MCQ, ShortQ, Subject, Unit } from "./types";
import diagramData from "@/content/aoc/diagrams.json";
import studyData from "@/content/aoc/study.json";
import unit1 from "@/content/aoc/unit-1.json";
import unit2 from "@/content/aoc/unit-2.json";
import unit3 from "@/content/aoc/unit-3.json";
import unit4 from "@/content/aoc/unit-4.json";
import unit5 from "@/content/aoc/unit-5.json";
import extra1 from "@/content/aoc/unit-1-extra.json";
import extra2 from "@/content/aoc/unit-2-extra.json";
import extra3 from "@/content/aoc/unit-3-extra.json";
import extra4 from "@/content/aoc/unit-4-extra.json";
import extra5 from "@/content/aoc/unit-5-extra.json";
import aocSummaries from "@/content/aoc/summaries.json";
import aocHints from "@/content/aoc/hints.json";
import mathsDiagramData from "@/content/maths/diagrams.json";
import mathsStudyData from "@/content/maths/study.json";
import mathsUnit1 from "@/content/maths/unit-1.json";
import mathsUnit2 from "@/content/maths/unit-2.json";
import mathsUnit3 from "@/content/maths/unit-3.json";
import mathsUnit4 from "@/content/maths/unit-4.json";
import mathsExtra1 from "@/content/maths/unit-1-extra.json";
import mathsExtra2 from "@/content/maths/unit-2-extra.json";
import mathsExtra3 from "@/content/maths/unit-3-extra.json";
import mathsExtra4 from "@/content/maths/unit-4-extra.json";
import mathsSummaries from "@/content/maths/summaries.json";
import mathsHints from "@/content/maths/hints.json";
import entDiagramData from "@/content/entrepreneurship/diagrams.json";
import entStudyData from "@/content/entrepreneurship/study.json";
import entUnit1 from "@/content/entrepreneurship/unit-1.json";
import entUnit2 from "@/content/entrepreneurship/unit-2.json";
import entUnit3 from "@/content/entrepreneurship/unit-3.json";
import entUnit4 from "@/content/entrepreneurship/unit-4.json";
import entExtra1 from "@/content/entrepreneurship/unit-1-extra.json";
import entExtra2 from "@/content/entrepreneurship/unit-2-extra.json";
import entExtra3 from "@/content/entrepreneurship/unit-3-extra.json";
import entExtra4 from "@/content/entrepreneurship/unit-4-extra.json";
import entSummaries from "@/content/entrepreneurship/summaries.json";
import entHints from "@/content/entrepreneurship/hints.json";
import entHintsMore from "@/content/entrepreneurship/hints-more.json";
import entMore1 from "@/content/entrepreneurship/unit-1-more.json";
import entMore2 from "@/content/entrepreneurship/unit-2-more.json";
import entMore3 from "@/content/entrepreneurship/unit-3-more.json";
import entMore4 from "@/content/entrepreneurship/unit-4-more.json";

import mathsPlus1 from "@/content/maths/unit-1-plus.json";
import mathsPlus2 from "@/content/maths/unit-2-plus.json";
import mathsPlus3 from "@/content/maths/unit-3-plus.json";
import mathsPlus4 from "@/content/maths/unit-4-plus.json";
import mathsHintsPlus from "@/content/maths/hints-plus.json";
import entPlus1 from "@/content/entrepreneurship/unit-1-plus.json";
import entPlus2 from "@/content/entrepreneurship/unit-2-plus.json";
import entPlus3 from "@/content/entrepreneurship/unit-3-plus.json";
import entPlus4 from "@/content/entrepreneurship/unit-4-plus.json";
import entHintsPlus from "@/content/entrepreneurship/hints-plus.json";

type Extra = { mcq: MCQ[]; short: ShortQ[] };

// Adds extra question files to a unit's base extra (e.g. '-more' and '-plus' files).
const mergeExtra = (a: Extra, ...more: { mcq: unknown[]; short: unknown[] }[]): Extra => ({
  mcq: [a.mcq, ...more.map((m) => m.mcq as MCQ[])].flat(),
  short: [a.short, ...more.map((m) => m.short as ShortQ[])].flat(),
});

// Per-subject content and importance settings. Each subject keeps its own content folder.
type SubjectConfig = {
  summaries: Record<string, string[]>;
  hints: Record<string, string>;
  diagrams: Diagram[];
  study: Record<string, DiagramStudy>;
  hotTopics: Set<string>; // topics that repeatedly appear in past papers (empty when no paper data exists)
  core: RegExp; // core concepts for this subject
  // Optional explicit importance rule (used when the subject has a topic-based tagging, e.g. maths).
  importance?: (kind: "mcq" | "short", topic: string) => 'high' | 'medium' | undefined;
};

// Estimated exam importance (no past papers for maths, and only BCA-trend heuristics for AOC):
// - short answers that ask to explain / draw / differentiate / state / write... are 'high'
// - other short answers and figure-linked MCQs are 'medium'
const EXAM_VERB = /(explain|draw|differentiate|state|write|define|compare|describe|give|list|name|design|convert|simplify|derive|prove|find|determine)/i;

// AOC: topics that repeatedly appear in BCA computer architecture papers (flip-flops/counters, addressing modes, DMA/I/O modes, memory).
const AOC_HOT_TOPICS = new Set(['2.5', '3.7', '3.8', '4.5', '4.7', '5.4', '5.5', '5.6']);
// AOC core concepts (my judgment, based on the syllabus and the BCA papers above).
const AOC_CORE = /\b(flip-flop|flip flop|counter|addressing mode|dma|direct memory|minterm|maxterm|k-map|karnaugh|parity|two's complement|2's complement|1's complement|sign-magnitude|shift register|decoder|multiplexer|demultiplexer|encoder|half adder|full adder|cache|ram|rom|stack|instruction format|opcode|control word|booth|bus|interrupt|programmed i\/o|memory hierarchy|de morgan|sum of products|product of sums|sop|pos)\b/i;
// Maths core concepts: set operations, logic laws and matrix operations that the syllabus builds on.
const MATHS_CORE = /\b(union|intersection|complement|difference|symmetric difference|de morgan|power set|cartesian|venn|subset|disjoint|tautology|contradiction|truth table|converse|contrapositive|implication|equivalence|conjunction|disjunction|determinant|inverse|adjoint|cofactor|minor|transpose|symmetric|identity|multiplication)\b/i;

function importanceShort(q: ShortQ, cfg: SubjectConfig): 'high' | 'medium' | undefined {
  const verb = EXAM_VERB.test(q.q);
  const hot = cfg.hotTopics.has(q.topic);
  const core = cfg.core.test(q.q);
  if ((verb && hot) || (core && (verb || hot))) return 'high';
  if (verb || hot || core) return 'medium';
  return undefined;
}
function importanceMcq(q: MCQ, cfg: SubjectConfig): 'high' | 'medium' | undefined {
  const hot = cfg.hotTopics.has(q.topic);
  const figure = /-(d|f)-/.test(q.id);
  if (cfg.core.test(q.q) && (hot || figure)) return 'high';
  return hot || figure ? 'medium' : undefined;
}

function withExtra(base: Unit, extra: Extra, cfg: SubjectConfig): Unit {
  const hintFor = (id: string, topic: string) => cfg.hints[id] ?? `Topic ${topic} ke notes ko dhyan se dekho.`;
  return {
    ...base,
    topics: base.topics.map((t) => ({ ...t, summary: cfg.summaries[t.id] ?? [] })),
    mcq: [...base.mcq, ...extra.mcq].map((q) => ({
      ...q,
      hint: hintFor(q.id, q.topic),
      imp: cfg.importance ? cfg.importance("mcq", q.topic) : importanceMcq(q, cfg),
    })),
    short: [...base.short, ...extra.short].map((q) => ({
      ...q,
      hint: hintFor(q.id, q.topic),
      imp: cfg.importance ? cfg.importance("short", q.topic) : importanceShort(q, cfg),
    })),
    diagrams: cfg.diagrams
      .filter((d) => d.unit === base.id)
      .map((d) => ({ ...d, study: cfg.study[d.id] })),
  };
}

const aocConfig: SubjectConfig = {
  summaries: aocSummaries as Record<string, string[]>,
  hints: aocHints as Record<string, string>,
  diagrams: diagramData as Diagram[],
  study: studyData as Record<string, DiagramStudy>,
  hotTopics: AOC_HOT_TOPICS,
  core: AOC_CORE,
};

const mathsConfig: SubjectConfig = {
  summaries: mathsSummaries as Record<string, string[]>,
  hints: { ...(mathsHints as Record<string, string>), ...(mathsHintsPlus as Record<string, string>) },
  diagrams: mathsDiagramData as Diagram[],
  study: mathsStudyData as Record<string, DiagramStudy>,
  hotTopics: new Set<string>(),
  core: MATHS_CORE,
  // Topic-based tags (my judgment; no past papers for maths):
  // calculation/law topics are 'high', so their short questions and MCQs are 'Most important';
  // supporting topics are 'medium'; pure notation/definition MCQs stay untagged.
  // Every short question gets a tag because short answers carry 2 marks.
  importance: (kind, topic) => {
    const HIGH = ["1.5", "1.6", "2.4", "2.5", "2.6", "2.7", "3.4", "3.5", "3.6", "3.7", "3.8", "4.5", "4.6", "4.7", "4.8", "4.10"];
    const MEDIUM = ["1.3", "1.4", "1.7", "2.2", "2.3", "3.2", "3.3", "4.1", "4.2", "4.3", "4.4", "4.9", "4.11"];
    if (HIGH.includes(topic)) return "high";
    if (MEDIUM.includes(topic)) return "medium";
    return kind === "short" ? "medium" : undefined;
  },
};

// Entrepreneurship has no past-paper data, so importance is by topic (my judgment from the syllabus slides):
// definitions, classification, stages, PEST, feasibility, business plan, family business and small business
// management basics are 'high'; the rest are 'medium'. Every short question gets a tag (2 marks each).
const ENT_HIGH = ["1.1", "1.2", "1.4", "1.8", "1.9", "1.10", "2.1", "2.4", "2.5", "2.6", "2.9", "3.2", "3.3", "3.4", "3.6", "3.8", "4.1", "4.2", "4.4", "4.9", "4.10"];
const ENT_MEDIUM = ["1.3", "1.5", "1.6", "1.7", "1.11", "2.2", "2.3", "2.7", "2.8", "3.1", "3.5", "3.7", "3.9", "3.10", "3.11", "3.12", "4.3", "4.5", "4.6", "4.7", "4.8", "4.11", "4.12", "4.13", "4.14"];

const entConfig: SubjectConfig = {
  summaries: entSummaries as Record<string, string[]>,
  hints: {
    ...(entHints as Record<string, string>),
    ...(entHintsMore as Record<string, string>),
    ...(entHintsPlus as Record<string, string>),
  },
  diagrams: entDiagramData as Diagram[],
  study: entStudyData as Record<string, DiagramStudy>,
  hotTopics: new Set<string>(),
  core: /\b(entrepreneur|venture|business plan|feasibility|pest|swot|msme|small scale|family business|enterprise|opportunit\w*)\b/i,
  importance: (kind, topic) => {
    if (ENT_HIGH.includes(topic)) return "high";
    if (ENT_MEDIUM.includes(topic)) return "medium";
    return kind === "short" ? "medium" : undefined;
  },
};

// Add a new subject here: create src/content/<id>/unit-N.json files (+ summaries, hints, diagrams, study) and register it below.
const aoc: Subject = {
  id: "aoc",
  name: "AOC",
  subtitle: "Computer architecture and digital logic · 5 units",
  icon: "cpu",
  art: "circuit",
  units: [
    withExtra(unit1 as Unit, extra1 as Extra, aocConfig),
    withExtra(unit2 as Unit, extra2 as Extra, aocConfig),
    withExtra(unit3 as Unit, extra3 as Extra, aocConfig),
    withExtra(unit4 as Unit, extra4 as Extra, aocConfig),
    withExtra(unit5 as Unit, extra5 as Extra, aocConfig),
  ],
};

const maths: Subject = {
  id: "maths",
  name: "Maths",
  subtitle: "Set theory, logic, matrix algebra, relations and functions · 4 units",
  icon: "sigma",
  art: "math",
  units: [
    withExtra(mathsUnit1 as Unit, mergeExtra(mathsExtra1 as Extra, mathsPlus1), mathsConfig),
    withExtra(mathsUnit2 as Unit, mergeExtra(mathsExtra2 as Extra, mathsPlus2), mathsConfig),
    withExtra(mathsUnit3 as Unit, mergeExtra(mathsExtra3 as Extra, mathsPlus3), mathsConfig),
    withExtra(mathsUnit4 as Unit, mergeExtra(mathsExtra4 as Extra, mathsPlus4), mathsConfig),
  ],
};

const entrepreneurship: Subject = {
  id: "entrepreneurship",
  name: "Entrepreneurship",
  subtitle: "Entrepreneurship, new ventures, small business and its management · 4 units",
  icon: "briefcase",
  art: "biz",
  units: [
    withExtra(entUnit1 as Unit, mergeExtra(entExtra1 as Extra, entMore1, entPlus1), entConfig),
    withExtra(entUnit2 as Unit, mergeExtra(entExtra2 as Extra, entMore2, entPlus2), entConfig),
    withExtra(entUnit3 as Unit, mergeExtra(entExtra3 as Extra, entMore3, entPlus3), entConfig),
    withExtra(entUnit4 as Unit, mergeExtra(entExtra4 as Extra, entMore4, entPlus4), entConfig),
  ],
};

export const subjects: Subject[] = [aoc, maths, entrepreneurship];

export function getSubject(id: string): Subject | undefined {
  return subjects.find((s) => s.id === id);
}

export function getUnit(subject: Subject, unitId: string): Unit | undefined {
  return subject.units.find((u) => u.id === unitId);
}

export function countQuestions(subject: Subject) {
  return {
    mcq: subject.units.reduce((n, u) => n + u.mcq.length, 0),
    short: subject.units.reduce((n, u) => n + u.short.length, 0),
  };
}
