"use client";

import { memo, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { buildIndex, highlightPattern, searchQuestions, type McqItem, type SearchItem } from "@/lib/questionSearch";

// Full question list (MCQ or short answers) with a find box that works like Ctrl+F: the list never changes,
// Enter jumps to the next matching question and Shift+Enter to the previous one.
export default function QuestionSearch({ items, unit }: { items: SearchItem[]; unit: string }) {
  const [query, setQuery] = useState("");
  const [current, setCurrent] = useState(-1); // position in the matches, -1 = not jumped yet
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLOListElement>(null);

  const index = useMemo(() => buildIndex(items), [items]);
  const { items: matches, partial } = useMemo(() => searchQuestions(index, query), [index, query]);
  const matchIds = useMemo(() => new Set(matches.map((m) => m.id)), [matches]);
  const pattern = useMemo(() => highlightPattern(query), [query]);
  const activeId = matches[current]?.id;

  function change(value: string) {
    setQuery(value);
    setCurrent(-1);
  }

  function jump(step: 1 | -1) {
    if (!matches.length) return;
    const next = current < 0 ? (step === 1 ? 0 : matches.length - 1) : (current + step + matches.length) % matches.length;
    setCurrent(next);
    const row = items.findIndex((i) => i.id === matches[next].id);
    list.current?.children[row]?.scrollIntoView({ block: "start", behavior: "instant" });
  }

  const status = !query.trim()
    ? `${items.length} ${unit}`
    : !matches.length
      ? "Kuch nahi mila"
      : current >= 0
        ? `${current + 1} / ${matches.length}${partial ? " milte-julte" : ""}`
        : `${matches.length} ${partial ? "milte-julte question" : "question mile"}, Enter dabao`;

  return (
    <div className="space-y-4">
      <div className="sticky top-14 z-20 space-y-2 bg-[var(--bg)] py-3">
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <Search size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--muted)]" aria-hidden />
            <input
              ref={input}
              type="text"
              inputMode="search"
              enterKeyHint="search"
              autoComplete="off"
              autoFocus
              value={query}
              onChange={(e) => change(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                e.preventDefault();
                jump(e.shiftKey ? -1 : 1);
              }}
              placeholder="Question ka word likho"
              aria-label="Question search"
              className="field !px-11"
            />
            {query && (
              <button
                type="button"
                aria-label="Search clear karo"
                onClick={() => {
                  change("");
                  input.current?.focus();
                }}
                className="focus-ring absolute right-1.5 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-lg text-[var(--muted)]"
              >
                <X size={18} aria-hidden />
              </button>
            )}
          </div>
          <button type="button" aria-label="Pichla question" disabled={!matches.length} onClick={() => jump(-1)} className="btn focus-ring !px-3">
            <ChevronUp size={18} aria-hidden />
          </button>
          <button type="button" aria-label="Agla question" disabled={!matches.length} onClick={() => jump(1)} className="btn focus-ring !px-3">
            <ChevronDown size={18} aria-hidden />
          </button>
        </div>
        <p className="text-sm text-[var(--muted)]" role="status">
          {status}
        </p>
      </div>

      <ol ref={list} className="space-y-3">
        {items.map((it, i) => (
          <Row key={it.id} item={it} number={i + 1} pattern={matchIds.has(it.id) ? pattern : null} active={it.id === activeId} />
        ))}
      </ol>
    </div>
  );
}

const Row = memo(function Row({
  item,
  number,
  pattern,
  active,
}: {
  item: SearchItem;
  number: number;
  pattern: RegExp | null;
  active: boolean;
}) {
  return (
    <li
      aria-current={active || undefined}
      className={`card scroll-mt-44 p-4 ${active ? "!border-[var(--accent)] outline outline-1 outline-[var(--accent)]" : ""}`}
    >
      {"tag" in item && item.tag && <span className="chip chip-accent mb-2">{item.tag}</span>}
      <p className="font-bold leading-snug">
        {number}. {pattern ? <Highlighted text={item.q} pattern={pattern} /> : item.q}
      </p>
      {"options" in item ? <McqAnswer item={item} /> : <p className="mt-3 whitespace-pre-line leading-relaxed">{item.text}</p>}
    </li>
  );
});

function McqAnswer({ item }: { item: McqItem }) {
  return (
    <>
      <ul className="mt-3 grid gap-1.5 sm:grid-cols-2">
        {item.options.map((o, n) => (
          <li
            key={n}
            className={`flex items-start gap-2 rounded-lg px-3 py-1.5 text-[15px] ${
              n === item.answer ? "bg-[var(--good-soft)] font-bold text-[var(--good)]" : "text-[var(--muted)]"
            }`}
          >
            <span>{String.fromCharCode(65 + n)}.</span>
            <span className="min-w-0 flex-1 break-words">{o}</span>
            {n === item.answer && <Check size={18} className="mt-0.5 shrink-0" aria-label="Sahi answer" />}
          </li>
        ))}
      </ul>
      {item.explanation && <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">{item.explanation}</p>}
    </>
  );
}

// split() with one capture group puts the matched text at odd positions.
function Highlighted({ text, pattern }: { text: string; pattern: RegExp }) {
  return text.split(pattern).map((part, i) =>
    i % 2 ? (
      <mark key={i} className="rounded bg-[var(--accent)] px-0.5 text-[var(--accent-fg)]">
        {part}
      </mark>
    ) : (
      part
    ),
  );
}
