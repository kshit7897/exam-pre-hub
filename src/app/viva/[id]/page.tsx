import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { countViva, getViva, vivaSubjects } from "@/lib/viva";
import VivaClient from "@/components/VivaClient";
import { FadeUp } from "@/components/Motion";

export function generateStaticParams() {
  return vivaSubjects.map((s) => ({ id: s.id }));
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const s = getViva(id);
  return { title: s ? `${s.name} Viva · StudyHub` : "Viva · StudyHub" };
}

export default function VivaPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<p className="text-sm text-[var(--muted)]">Loading…</p>}>
      <VivaLoader params={params} />
    </Suspense>
  );
}

async function VivaLoader({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const subject = getViva(id);
  if (!subject) notFound();
  const c = countViva(subject);

  return (
    <div className="space-y-6">
      <Link href="/" className="focus-ring inline-flex items-center gap-1 text-sm font-semibold text-[var(--muted)] hover:text-[var(--fg)]">
        <ChevronLeft size={16} aria-hidden /> Subjects
      </Link>

      <FadeUp>
        <section className="hero p-6 sm:p-9" style={{ ["--c" as string]: "#0d9488" }}>
          <div className="relative z-10">
            <p className="text-xs font-semibold uppercase tracking-widest opacity-85">
              Viva prep · {subject.code}
            </p>
            <h1 className="mt-1 text-3xl font-bold sm:text-5xl">{subject.name} Viva</h1>
            <p className="mt-2 max-w-lg text-sm leading-relaxed opacity-90 sm:text-base">
              {subject.fullName}. Viva mein jo chhote sawaal poochte hain, unke 1–3 line ke answers. Lamba answer nahi.
            </p>
            <div className="mt-5 grid max-w-sm grid-cols-3 gap-2">
              <HeroStat value={subject.units.length} label="Units" />
              <HeroStat value={c.total} label="Sawaal" />
              <HeroStat value={c.imp} label="Most asked" />
            </div>
          </div>
        </section>
      </FadeUp>

      <VivaClient subject={subject} />

      <p className="text-center text-xs text-[var(--muted)]">
        Sawaal unit ki slides se banaye gaye hain. &quot;Most asked&quot; mera andaza hai, university ki official list nahi.
      </p>
    </div>
  );
}

function HeroStat({ value, label }: { value: number; label: string }) {
  return (
    <div className="rounded-2xl bg-white/15 px-3 py-3 text-center">
      <div className="text-2xl font-bold">{value}</div>
      <div className="text-[11px] font-medium uppercase tracking-wide opacity-85">{label}</div>
    </div>
  );
}
