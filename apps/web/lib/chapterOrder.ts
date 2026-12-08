/** The chapter number in an exam title ("Option Bank บทที่ 3" → 3); null when there is none. */
export function chapterNumber(title: string): number | null {
  const m = title.match(/(?:บทที่|เนื้อหาที่|หน่วยที่|บท)[\s_.:-]*(\d+)/) ?? title.match(/\b(?:chapter|ch\.?|unit)[\s_.:-]*(\d+)/i);
  return m ? Number(m[1]) : null;
}

/** Chapter order: บทที่ 1, 2 … 10, then titles without a number. */
export function byChapter(a: { title: string }, b: { title: string }): number {
  const x = chapterNumber(a.title) ?? Infinity;
  const y = chapterNumber(b.title) ?? Infinity;
  return x - y || a.title.localeCompare(b.title, "th", { numeric: true });
}
