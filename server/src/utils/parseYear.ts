/**
 * Parse a year from a date string, handling BC notation, formal dates, empty strings, and NaN.
 * Accepts formats like "1979", "31 July 1979", "7/4/1776", "1979-07-31", "100 BC", "44 B.C.", "+1523", "-0500", "79", "?".
 * Returns a negative number for BC years and negative formal dates.
 */
export function parseYear(dateStr: string | undefined | null): number | null {
  if (!dateStr) return null;
  const cleaned = dateStr.trim();
  if (!cleaned || cleaned === '?') return null;

  const bcMatch = cleaned.match(/(\d+)\s*B\.?C\.?/i);
  if (bcMatch) {
    const num = parseInt(bcMatch[1], 10);
    return isNaN(num) ? null : -num;
  }

  // 3–4 digits at the start, then the end or a hyphen. A leading day must not match.
  const formalMatch = cleaned.match(/^([+-]?)(\d{3,4})(?=$|-)/);
  if (formalMatch) {
    const sign = formalMatch[1] === '-' ? -1 : 1;
    const num = parseInt(formalMatch[2], 10);
    return isNaN(num) ? null : sign * num;
  }

  const yearMatch = cleaned.match(/\b(\d{3,4})\b/);
  if (yearMatch) {
    const num = parseInt(yearMatch[1], 10);
    return isNaN(num) ? null : num;
  }

  const bareMatch = cleaned.match(/^([+-]?)(\d{1,4})$/);
  if (bareMatch) {
    const sign = bareMatch[1] === '-' ? -1 : 1;
    const num = parseInt(bareMatch[2], 10);
    return isNaN(num) ? null : sign * num;
  }

  return null;
}
