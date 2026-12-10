/**
 * Splitting a full name held in one column into first name(s) and last name.
 * "Smith, Jane Mary" (comma) means last name first. Otherwise the last word is the last name, with any
 * particles before it ("de la Cruz", "van der Berg", "O Brien" stays as written). Middle names stay with the first names.
 */
const PARTICLES = new Set(["de", "da", "das", "do", "dos", "del", "della", "der", "den", "di", "du", "la", "le", "van", "von", "bin", "binti", "al", "el", "st", "st."]);

export interface SplitName { forename: string; surname: string; unsure: boolean }

export function splitName(full: string): SplitName {
  const s = full.replace(/\s+/g, " ").trim();
  if (!s) return { forename: "", surname: "", unsure: false };
  const comma = s.indexOf(",");
  if (comma > 0) return { surname: s.slice(0, comma).trim(), forename: s.slice(comma + 1).trim(), unsure: false };
  const w = s.split(" ");
  if (w.length === 1) return { forename: "", surname: w[0], unsure: true };
  let i = w.length - 1;
  while (i > 1 && PARTICLES.has(w[i - 1].toLowerCase())) i--;
  // Three or more words without a comma: a double-barrelled or two-part surname can't be told from a middle name.
  return { forename: w.slice(0, i).join(" "), surname: w.slice(i).join(" "), unsure: w.length - i === 1 && i > 1 && !PARTICLES.has(w[i - 1]?.toLowerCase()) };
}
