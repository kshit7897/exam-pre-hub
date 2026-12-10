// Viva marks saved in this browser: "know" (aata hai) or "revise" (phir se padhna hai).
// Read through useSyncExternalStore, so every component sees the same marks.

export type VivaMark = "know" | "revise";
export type VivaMarks = Record<string, VivaMark>;

const KEY = "studyhub:viva:v1";
const EMPTY: VivaMarks = {};
const listeners = new Set<() => void>();
let cache: VivaMarks | null = null;

function read(): VivaMarks {
  if (cache) return cache;
  try {
    const raw = window.localStorage.getItem(KEY);
    cache = raw ? (JSON.parse(raw) as VivaMarks) : {};
  } catch {
    cache = {};
  }
  return cache;
}

function write(next: VivaMarks) {
  cache = next;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // storage blocked: marks stay for this visit only
  }
  listeners.forEach((l) => l());
}

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const getMarks = read;
export const getServerMarks = () => EMPTY;

// Clicking the same mark again clears it.
export function setMark(id: string, mark: VivaMark) {
  const cur = read();
  const next = { ...cur };
  if (cur[id] === mark) delete next[id];
  else next[id] = mark;
  write(next);
}

export function clearMarks(ids: string[]) {
  const next = { ...read() };
  ids.forEach((id) => delete next[id]);
  write(next);
}
