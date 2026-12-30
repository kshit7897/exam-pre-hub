export type McqItem = { id: string; q: string; options: string[]; answer: number; explanation: string };
export type ShortItem = { id: string; q: string; text: string; tag?: string }; // text = the answer
export type SearchItem = McqItem | ShortItem;

export type IndexedItem = SearchItem & { qText: string };

const STOP = new Set("a an the is are was of in on to for and or by with which what who how does do as at it its be from that this ka ki ke kya hai".split(" "));

// "Flip-Flop?" -> " flip flop ", so hyphens and punctuation never block a match.
function normalize(s: string) {
  const t = s
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[-–—_/(),?:;"“”]/g, " ")
    .replace(/\.(?!\d)/g, " ")
    .replace(/(\d)\s*[x×]\s*(?=\d)/g, "$1x") // "4 × 1" and "4x1" are the same
    .replace(/\s+/g, " ")
    .trim();
  return ` ${t} `;
}

export function buildIndex(items: SearchItem[]): IndexedItem[] {
  return items.map((it) => ({ ...it, qText: normalize(it.q) }));
}

// Short words must start a word ("ram" should not match "program"); long ones match anywhere, even across spaces ("flipflop").
function has(text: string, word: string) {
  if (text.includes(` ${word}`)) return true;
  return word.length >= 4 && (text.includes(word) || text.replace(/ /g, "").includes(word));
}

// Words that count in a query (filler words are dropped unless there is nothing else).
function searchWords(query: string): string[] {
  const all = normalize(query).trim().split(" ").filter(Boolean);
  const useful = all.filter((w) => !STOP.has(w));
  return [...new Set(useful.length ? useful : all)];
}

// Regex (one capture group) that finds the query words in the original question, for highlighting.
export function highlightPattern(query: string): RegExp | null {
  const words = searchWords(query).sort((a, b) => b.length - a.length);
  if (!words.length) return null;
  const parts = words.map((w) => {
    const chars = [...w].map((c) => (c === "x" ? "[x×]" : c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    return w.length >= 4 || /\dx\d/.test(w) ? chars.join("[\\s\\-–—_/]*") : `(?<![\\p{L}\\p{N}])${chars.join("")}`;
  });
  return new RegExp(`(${parts.join("|")})`, "giu");
}

// Searches the question text only (never the answer). Exact phrase matches come first,
// the rest stay in list order. If no question has every word (e.g. a reworded paste), the closest are returned.
export function searchQuestions(index: IndexedItem[], query: string): { items: IndexedItem[]; partial: boolean } {
  const phrase = normalize(query).trim();
  if (!phrase) return { items: [], partial: false };
  const words = searchWords(query);

  const scored = index.map((item) => {
    let hits = 0;
    const score = item.qText.includes(` ${phrase}`) ? 100 : 0;
    for (const w of words) {
      if (has(item.qText, w)) hits++;
    }
    return { item, hits, score };
  });

  const full = scored.filter((s) => s.hits === words.length);
  if (full.length) return { items: full.sort((a, b) => b.score - a.score).map((s) => s.item), partial: false };
  const near = scored.filter((s) => s.hits >= words.length / 2 && s.hits > 0);
  return {
    items: near.sort((a, b) => b.hits - a.hits || b.score - a.score).slice(0, 15).map((s) => s.item),
    partial: true,
  };
}
