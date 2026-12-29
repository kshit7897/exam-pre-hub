export type SearchItem = {
  id: string;
  topic: string;
  q: string;
  options: string[];
  answer: number;
  explanation: string;
};

export type IndexedItem = SearchItem & { qText: string; answerText: string; allText: string };

const STOP = new Set("a an the is are was of in on to for and or by with which what who how does do as at it its be from that this ka ki ke kya hai".split(" "));

// "Flip-Flop?" -> " flip flop ", so hyphens and punctuation never block a match.
function normalize(s: string) {
  const t = s
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[-–—_/(),?:;"“”]/g, " ")
    .replace(/\.(?!\d)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return ` ${t} `;
}

export function buildIndex(items: SearchItem[]): IndexedItem[] {
  return items.map((it) => ({
    ...it,
    qText: normalize(it.q),
    answerText: normalize(it.options[it.answer]),
    allText: normalize([it.q, ...it.options, it.topic, it.explanation].join(" ")),
  }));
}

// Short words must start a word ("ram" should not match "program"); long ones match anywhere, even across spaces ("flipflop").
function has(text: string, word: string) {
  if (text.includes(` ${word}`)) return true;
  return word.length >= 4 && (text.includes(word) || text.replace(/ /g, "").includes(word));
}

// Every word must match. If nothing matches fully (e.g. a pasted, reworded question), closest matches are returned.
export function searchMcq(index: IndexedItem[], query: string): { items: IndexedItem[]; partial: boolean } {
  const phrase = normalize(query).trim();
  if (!phrase) return { items: index, partial: false };
  const all = phrase.split(" ");
  const useful = all.filter((w) => !STOP.has(w));
  const words = [...new Set(useful.length ? useful : all)];

  const scored = index.map((item) => {
    let hits = 0;
    let score = item.qText.includes(` ${phrase}`) ? 100 : 0;
    for (const w of words) {
      if (!has(item.allText, w)) continue;
      hits++;
      score += has(item.qText, w) ? 5 : has(item.answerText, w) ? 3 : 1;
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
