"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, Check, ChevronDown, CornerDownRight, Eye, Flame, Lightbulb, List, RotateCcw, Shuffle, Zap } from "lucide-react";
import type { VivaQuestion, VivaSubject } from "@/lib/viva";
import { colorAt } from "@/lib/unitStyle";
import { shuffle } from "@/lib/storage";
import { clearMarks, getMarks, getServerMarks, setMark, subscribe, type VivaMark, type VivaMarks } from "@/lib/vivaStore";

type Tagged = VivaQuestion & { unitIndex: number; unitTitle: string; n: number };
type Mode = "list" | "rapid";
type Only = "all" | "imp" | "revise" | "todo";

export default function VivaClient({ subject }: { subject: VivaSubject }) {
  const marks = useSyncExternalStore(subscribe, getMarks, getServerMarks);
  const [mode, setMode] = useState<Mode>("list");
  const [unit, setUnit] = useState<number | "all">("all");
  const [only, setOnly] = useState<Only>("all");

  // Every question with its unit and a running number inside the unit.
  const all: Tagged[] = useMemo(
    () =>
      subject.units.flatMap((u, ui) =>
        u.questions.map((q, qi) => ({ ...q, unitIndex: ui, unitTitle: u.title, n: qi + 1 })),
      ),
    [subject],
  );

  const shown = all.filter((q) => {
    if (unit !== "all" && q.unitIndex !== unit) return false;
    if (only === "imp") return !!q.imp;
    if (only === "revise") return marks[q.id] === "revise";
    if (only === "todo") return marks[q.id] !== "know";
    return true;
  });

  const scope = unit === "all" ? all : all.filter((q) => q.unitIndex === unit);
  const known = scope.filter((q) => marks[q.id] === "know").length;
  const revise = scope.filter((q) => marks[q.id] === "revise").length;
  const pct = scope.length ? Math.round((known / scope.length) * 100) : 0;

  return (
    <div className="space-y-5">
      <Tips tips={subject.tips} />

      {/* Controls: mode, unit, filter */}
      <div className="card space-y-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="seg" role="group" aria-label="Mode">
            <button type="button" aria-pressed={mode === "list"} onClick={() => setMode("list")}>
              <List size={14} aria-hidden /> Sab sawaal
            </button>
            <button type="button" aria-pressed={mode === "rapid"} onClick={() => setMode("rapid")}>
              <Zap size={14} aria-hidden /> Rapid fire
            </button>
          </div>
          <div className="min-w-[180px] flex-1 sm:max-w-xs">
            <div className="mb-1 flex justify-between text-xs font-semibold text-[var(--muted)]">
              <span>
                Aata hai: {known}/{scope.length}
              </span>
              {revise > 0 && <span className="text-[var(--warn)]">Revise: {revise}</span>}
            </div>
            <div className="progress-track">
              <motion.div className="progress-fill" initial={{ width: 0 }} animate={{ width: `${pct}%` }} transition={{ duration: 0.4 }} style={{ background: "var(--good)" }} />
            </div>
          </div>
        </div>

        <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1">
          <FilterChip active={unit === "all"} onClick={() => setUnit("all")}>
            Sab units
          </FilterChip>
          {subject.units.map((u, i) => (
            <FilterChip key={u.id} active={unit === i} onClick={() => setUnit(i)} color={colorAt(i)}>
              Unit {i + 1}
            </FilterChip>
          ))}
        </div>

        <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1">
          <FilterChip active={only === "all"} onClick={() => setOnly("all")}>
            Sab
          </FilterChip>
          <FilterChip active={only === "imp"} onClick={() => setOnly("imp")}>
            <Flame size={12} aria-hidden /> Most asked
          </FilterChip>
          <FilterChip active={only === "todo"} onClick={() => setOnly("todo")}>
            Abhi nahi aata
          </FilterChip>
          <FilterChip active={only === "revise"} onClick={() => setOnly("revise")}>
            <RotateCcw size={12} aria-hidden /> Revise wale
          </FilterChip>
        </div>
      </div>

      {shown.length === 0 ? (
        <div className="card p-8 text-center text-sm text-[var(--muted)]">
          {only === "revise" ? "Revise ke liye koi sawaal mark nahi kiya hai." : "Is filter mein koi sawaal nahi bacha. Badhiya!"}
        </div>
      ) : mode === "list" ? (
        <ListMode subject={subject} items={shown} marks={marks} grouped={unit === "all"} />
      ) : (
        <RapidMode key={`${unit}-${only}`} items={shown} marks={marks} />
      )}

      {known + revise > 0 && (
        <div className="text-center">
          <button
            type="button"
            className="focus-ring text-xs font-semibold text-[var(--muted)] underline underline-offset-4 hover:text-[var(--fg)]"
            onClick={() => {
              if (window.confirm("Is selection ke sab marks hata dein?")) clearMarks(scope.map((q) => q.id));
            }}
          >
            {unit === "all" ? "Sab marks reset karo" : `Unit ${unit + 1} ke marks reset karo`}
          </button>
        </div>
      )}
    </div>
  );
}

/* ---------------- List mode ---------------- */

function ListMode({ subject, items, marks, grouped }: { subject: VivaSubject; items: Tagged[]; marks: VivaMarks; grouped: boolean }) {
  const [openAll, setOpenAll] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());

  const toggle = (id: string) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const groups = subject.units
    .map((u, i) => ({ unit: u, i, qs: items.filter((q) => q.unitIndex === i) }))
    .filter((g) => g.qs.length > 0);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-[var(--muted)]">
          {items.length} sawaal. Pehle khud bolo, phir answer kholo.
        </p>
        <button
          type="button"
          className="btn focus-ring shrink-0 whitespace-nowrap !px-3 !py-2 text-sm"
          onClick={() => {
            setOpenAll((v) => !v);
            setOpen(new Set());
          }}
        >
          <Eye size={15} aria-hidden /> {openAll ? "Band karo" : "Sab answers"}
        </button>
      </div>

      {groups.map((g) => (
        <section key={g.unit.id} className="space-y-2.5" style={{ ["--c" as string]: colorAt(g.i) }}>
          {grouped && (
            <h2 className="flex items-center gap-2 pt-1 text-base font-bold">
              <span className="tile grid h-7 w-7 place-items-center rounded-lg text-xs">{g.i + 1}</span>
              {g.unit.title}
            </h2>
          )}
          {g.qs.map((q) => (
            <QuestionCard key={q.id} q={q} mark={marks[q.id]} open={openAll !== open.has(q.id)} onToggle={() => toggle(q.id)} />
          ))}
        </section>
      ))}
    </div>
  );
}

function QuestionCard({ q, mark, open, onToggle }: { q: Tagged; mark?: VivaMark; open: boolean; onToggle: () => void }) {
  const edge = mark === "know" ? "var(--good)" : mark === "revise" ? "var(--warn)" : "transparent";
  return (
    <div className="card overflow-hidden" style={{ boxShadow: `inset 4px 0 0 ${edge}, var(--shadow)` }}>
      <button type="button" aria-expanded={open} onClick={onToggle} className="focus-ring flex w-full items-start gap-3 p-4 text-left">
        <span className="tint mt-0.5 grid h-7 min-w-7 shrink-0 place-items-center rounded-lg px-1 text-xs font-bold">{q.n}</span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold leading-snug">{q.q}</span>
          {(q.imp || q.extra) && (
            <span className="mt-1.5 flex flex-wrap gap-1.5">
              {q.imp && (
                <span className="chip chip-accent !py-0.5 text-[11px]">
                  <Flame size={11} aria-hidden /> Most asked
                </span>
              )}
              {q.extra && <span className="chip !py-0.5 text-[11px]">Slide mein nahi, par poochte hain</span>}
            </span>
          )}
        </span>
        <ChevronDown size={18} className={`mt-1 shrink-0 text-[var(--muted)] transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="space-y-3 px-4 pb-4 sm:pl-14">
              <Answer q={q} />
              <MarkRow id={q.id} mark={mark} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ---------------- Rapid fire ---------------- */

function RapidMode({ items, marks }: { items: Tagged[]; marks: VivaMarks }) {
  // The queue is frozen when the mode opens, so marking a question (which can change the filter result)
  // does not move or skip questions. Restart picks up the current filter again.
  const [queue, setQueue] = useState<Tagged[]>(items);
  const [pos, setPos] = useState(0);
  const [shown, setShown] = useState(false);

  const done = pos >= queue.length;
  const q = done ? undefined : queue[pos];

  const next = () => {
    setShown(false);
    setPos((p) => p + 1);
  };
  const restart = (shuffled: boolean) => {
    setQueue(shuffled ? shuffle(items) : items);
    setPos(0);
    setShown(false);
  };

  if (done || !q) {
    const known = queue.filter((x) => marks[x.id] === "know").length;
    return (
      <div className="card space-y-4 p-8 text-center">
        <div className="text-4xl font-bold">
          {known}/{queue.length}
        </div>
        <p className="text-sm text-[var(--muted)]">sawaal aata hai mark kiye. Jo revise wale hain unhe filter se dobara karo.</p>
        <div className="flex flex-wrap justify-center gap-2">
          <button type="button" className="btn btn-primary focus-ring" onClick={() => restart(true)}>
            <Shuffle size={16} aria-hidden /> Naye order mein phir se
          </button>
          <button type="button" className="btn focus-ring" onClick={() => restart(false)}>
            <RotateCcw size={16} aria-hidden /> Shuru se
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-3" style={{ ["--c" as string]: colorAt(q.unitIndex) }}>
      <div className="flex items-center justify-between text-sm text-[var(--muted)]">
        <span className="font-semibold">
          Sawaal {pos + 1} / {queue.length}
        </span>
        <button type="button" className="focus-ring inline-flex items-center gap-1 font-semibold hover:text-[var(--fg)]" onClick={() => restart(true)}>
          <Shuffle size={14} aria-hidden /> Shuffle
        </button>
      </div>
      <div className="progress-track">
        <div className="progress-fill" style={{ width: `${(pos / queue.length) * 100}%`, background: "var(--c)" }} />
      </div>

      <AnimatePresence mode="wait">
        <motion.div
          key={q.id}
          initial={{ opacity: 0, x: 24 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -24 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          className="card space-y-4 p-5 sm:p-7"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="tint chip">
              Unit {q.unitIndex + 1} · {q.unitTitle}
            </span>
            {q.imp && (
              <span className="chip chip-accent">
                <Flame size={12} aria-hidden /> Most asked
              </span>
            )}
          </div>
          <h2 className="text-xl font-bold leading-snug sm:text-2xl">{q.q}</h2>

          {!shown ? (
            <>
              <p className="text-sm text-[var(--muted)]">Examiner ke saamne jaise bologe, waise zor se bolo. Phir answer dekho.</p>
              <div className="flex gap-2">
                <button type="button" className="btn btn-primary focus-ring flex-1 !py-3" onClick={() => setShown(true)}>
                  <Eye size={17} aria-hidden /> Answer dekho
                </button>
                <button type="button" className="btn focus-ring !py-3" onClick={next} aria-label="Skip">
                  Skip <ArrowRight size={16} aria-hidden />
                </button>
              </div>
            </>
          ) : (
            <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
              <Answer q={q} />
              <div>
                <div className="mb-2 text-sm font-semibold">Tumhara answer kaisa tha?</div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    className="btn focus-ring !py-3"
                    style={{ background: "var(--good-soft)", color: "var(--good)", borderColor: "transparent" }}
                    onClick={() => {
                      if (marks[q.id] !== "know") setMark(q.id, "know");
                      next();
                    }}
                  >
                    <Check size={17} aria-hidden /> Aata tha
                  </button>
                  <button
                    type="button"
                    className="btn focus-ring !py-3"
                    style={{ background: "var(--warn-soft)", color: "var(--warn)", borderColor: "transparent" }}
                    onClick={() => {
                      if (marks[q.id] !== "revise") setMark(q.id, "revise");
                      next();
                    }}
                  >
                    <RotateCcw size={17} aria-hidden /> Revise karna hai
                  </button>
                </div>
              </div>
            </motion.div>
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

/* ---------------- Shared pieces ---------------- */

function Answer({ q }: { q: VivaQuestion }) {
  return (
    <>
      <div className="rounded-xl border-l-4 border-[var(--good)] bg-[var(--good-soft)] p-4">
        <div className="mb-1 text-xs font-bold uppercase tracking-wide text-[var(--good)]">Answer</div>
        <p className="whitespace-pre-line text-[15px] leading-relaxed">{q.a}</p>
      </div>
      {q.code && (
        <pre className="overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--card-2)] p-3.5 text-[13px] leading-relaxed">
          <code className="font-mono">{q.code}</code>
        </pre>
      )}
      {q.f && (
        <p className="flex items-start gap-2 text-sm text-[var(--hint)]">
          <CornerDownRight size={16} className="mt-0.5 shrink-0" aria-hidden />
          <span>
            <span className="font-semibold">Agla sawaal ho sakta hai:</span> {q.f}
          </span>
        </p>
      )}
    </>
  );
}

function MarkRow({ id, mark }: { id: string; mark?: VivaMark }) {
  return (
    <div className="flex flex-wrap gap-2">
      <button
        type="button"
        aria-pressed={mark === "know"}
        onClick={() => setMark(id, "know")}
        className="chip focus-ring cursor-pointer !px-3 !py-1.5 text-xs"
        style={mark === "know" ? { background: "var(--good)", color: "#fff" } : { background: "var(--good-soft)", color: "var(--good)" }}
      >
        <Check size={13} aria-hidden /> Aata hai
      </button>
      <button
        type="button"
        aria-pressed={mark === "revise"}
        onClick={() => setMark(id, "revise")}
        className="chip focus-ring cursor-pointer !px-3 !py-1.5 text-xs"
        style={mark === "revise" ? { background: "var(--warn)", color: "#fff" } : { background: "var(--warn-soft)", color: "var(--warn)" }}
      >
        <RotateCcw size={13} aria-hidden /> Revise karna hai
      </button>
    </div>
  );
}

function FilterChip({ active, onClick, color, children }: { active: boolean; onClick: () => void; color?: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className="chip focus-ring shrink-0 cursor-pointer !px-3.5 !py-1.5 text-[13px] transition-colors"
      style={active ? { background: color ?? "var(--accent)", color: "#fff" } : undefined}
    >
      {children}
    </button>
  );
}

function Tips({ tips }: { tips: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="card overflow-hidden">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="focus-ring flex w-full items-center gap-3 p-4 text-left">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[var(--hint-soft)] text-[var(--hint)]">
          <Lightbulb size={18} aria-hidden />
        </span>
        <span className="flex-1">
          <span className="block font-bold">Viva mein kaise bolna hai</span>
          <span className="block text-sm text-[var(--muted)]">{tips.length} chhoti tips</span>
        </span>
        <ChevronDown size={18} className={`shrink-0 text-[var(--muted)] transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.ul
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="space-y-2 px-4 pb-4 text-sm sm:pl-16"
          >
            {tips.map((t) => (
              <li key={t} className="flex gap-2">
                <Check size={15} className="mt-0.5 shrink-0 text-[var(--good)]" aria-hidden />
                <span>{t}</span>
              </li>
            ))}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}
