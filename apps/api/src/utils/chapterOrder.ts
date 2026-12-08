/**
 * Exams are listed in chapter order (บทที่ 1, 2, 3 … 10), wherever "บทที่ N" sits in the title,
 * so "Option Bank บทที่ 3" comes before "บทที่ 10". Titles without a chapter number go last.
 */
export function chapterNumber(title: string): number {
  const m = title.match(/(?:บทที่|เนื้อหาที่|หน่วยที่|บท)[\s_.:-]*(\d+)/) ?? title.match(/\b(?:chapter|ch\.?|unit)[\s_.:-]*(\d+)/i);
  return m ? Number(m[1]) : Number.POSITIVE_INFINITY;
}

export function byChapter(a: { title: string }, b: { title: string }): number {
  const d = chapterNumber(a.title) - chapterNumber(b.title);
  // Infinity - Infinity is NaN: both unnumbered, so fall back to the title.
  return d || a.title.localeCompare(b.title, "th", { numeric: true });
}
