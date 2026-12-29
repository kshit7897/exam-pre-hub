"use client";

import { useDeferredValue, useMemo, useRef, useState } from "react";
import { Check, Search, X } from "lucide-react";
import { buildIndex, searchMcq, type SearchItem } from "@/lib/mcqSearch";

// Full MCQ list with a sticky search box. The correct option is always visible.
export default function McqSearch({ items }: { items: SearchItem[] }) {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const deferred = useDeferredValue(query);

  const index = useMemo(() => buildIndex(items), [items]);
  const result = useMemo(() => searchMcq(index, deferred), [index, deferred]);

  return (
    <div className="space-y-4">
      <div className="sticky top-16 z-20 space-y-2 bg-[var(--bg)] py-3">
        <div className="relative">
          <Search size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--muted)]" aria-hidden />
          <input
            ref={input}
            type="text"
            inputMode="search"
            autoComplete="off"
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              window.scrollTo({ top: 0, behavior: "instant" });
            }}
            placeholder="Question ya keyword likho"
            aria-label="MCQ search"
            className="field !px-11"
          />
          {query && (
            <button
              type="button"
              aria-label="Search clear karo"
              onClick={() => {
                setQuery("");
                input.current?.focus();
              }}
              className="focus-ring absolute right-1.5 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-lg text-[var(--muted)]"
            >
              <X size={18} aria-hidden />
            </button>
          )}
        </div>
        <p className="text-sm text-[var(--muted)]" role="status">
          {result.items.length === 0
            ? "Kuch nahi mila. Chhota keyword try karo."
            : result.partial
              ? `Exact match nahi mila, ${result.items.length} milte-julte question`
              : `${result.items.length} MCQ`}
        </p>
      </div>

      <ol className="space-y-3">
        {result.items.map((it, i) => (
          <li key={it.id} className="card p-4 [contain-intrinsic-size:auto_260px] [content-visibility:auto]">
            <p className="font-bold leading-snug">
              {i + 1}. {it.q}
            </p>
            <ul className="mt-3 grid gap-1.5 sm:grid-cols-2">
              {it.options.map((o, n) => (
                <li
                  key={n}
                  className={`flex items-start gap-2 rounded-lg px-3 py-1.5 text-[15px] ${
                    n === it.answer ? "bg-[var(--good-soft)] font-bold text-[var(--good)]" : "text-[var(--muted)]"
                  }`}
                >
                  <span>{String.fromCharCode(65 + n)}.</span>
                  <span className="min-w-0 flex-1 break-words">{o}</span>
                  {n === it.answer && <Check size={18} className="mt-0.5 shrink-0" aria-label="Sahi answer" />}
                </li>
              ))}
            </ul>
            {it.explanation && <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">{it.explanation}</p>}
          </li>
        ))}
      </ol>
    </div>
  );
}
