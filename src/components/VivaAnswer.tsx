import { CornerDownRight } from "lucide-react";
import type { VivaQuestion } from "@/lib/viva";

// The model answer of a viva question, with its code and the likely follow-up.
export default function VivaAnswer({ q, followUp = true }: { q: VivaQuestion; followUp?: boolean }) {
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
      {followUp && q.f && (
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
