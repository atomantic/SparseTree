/**
 * Normalize a name for fuzzy comparison (lowercase, trim, remove accents/extra spaces)
 */
export function normalizeNameForComparison(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // strip accents
    .replace(/\s+/g, ' ');
}

/**
 * Compare two names and return whether they match
 */
export function namesMatch(localName: string, providerName: string): boolean {
  const a = normalizeNameForComparison(localName);
  const b = normalizeNameForComparison(providerName);

  if (!a || !b) return false;
  if (a === b) return true;

  // Check if one contains the other (handles "John Smith" vs "John Adam Smith")
  if (a.includes(b) || b.includes(a)) return true;

  // Check if last names match (common for first-name variations)
  const aLast = a.split(' ').pop() || '';
  const bLast = b.split(' ').pop() || '';
  if (aLast === bLast && aLast.length > 2) return true;

  return false;
}
