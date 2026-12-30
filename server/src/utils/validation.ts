/**
 * Validate that a string is a canonical 26-character ULID.
 */
export function isCanonicalId(id: string): boolean {
  return /^[0-9A-HJKMNP-TV-Z]{26}$/i.test(id);
}

/**
 * Validate a URL using the URL constructor.
 * Optionally requires the hostname to include a specific domain.
 */
export function isValidUrl(url: string, requiredDomain?: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  if (requiredDomain && parsed.hostname !== requiredDomain && !parsed.hostname.endsWith('.' + requiredDomain)) return false;
  return true;
}

/**
 * Genealogy domains the browser service is permitted to navigate to.
 * Restricting navigation to this allowlist prevents SSRF — without it
 * `browserService.navigateTo()` would drive the authenticated CDP browser to
 * any attacker-supplied URL (cloud metadata endpoints, internal services, etc.).
 *
 * Each entry matches the exact host and any subdomain (e.g. `familysearch.org`
 * matches `www.familysearch.org` and `ident.familysearch.org`).
 */
export const ALLOWED_NAVIGATION_DOMAINS = [
  'familysearch.org',
  'ancestry.com',
  'wikitree.com',
  '23andme.com',
  'wikipedia.org',
  'wikimedia.org',
  'linkedin.com',
  'findagrave.com',
  'geni.com',
] as const;

/**
 * Returns true when `url` is an http(s) URL whose host is one of the
 * allowlisted genealogy domains (or a subdomain thereof). Used to gate
 * `browserService.navigateTo()` against SSRF.
 */
export function isAllowedNavigationUrl(url: string): boolean {
  return ALLOWED_NAVIGATION_DOMAINS.some((domain) => isValidUrl(url, domain));
}

/**
 * Sanitize a person ID by stripping path separators and ".." sequences.
 * Prevents path traversal attacks when used in file path construction.
 */
export function sanitizePersonId(id: string): string {
  const decoded = decodeURIComponent(id);
  const sanitized = decoded.replace(/[/\\]/g, '').replace(/\.\./g, '');
  if (!/^[\w:-]+$/.test(sanitized)) return '';
  return sanitized;
}

/**
 * Whitelist-pick fields from an object. Returns a new object with only the specified keys.
 */
export function pickFields<T extends Record<string, unknown>>(
  obj: T,
  keys: (keyof T)[]
): Partial<T> {
  const result: Partial<T> = {};
  for (const key of keys) {
    if (key in obj) {
      result[key] = obj[key];
    }
  }
  return result;
}

/** Parse a `depth` query value, using the default when absent and clamping it to 1..max. */
export function parseDepth(value: unknown, fallback: number, max: number): number {
  const depth = parseInt(value as string, 10);
  return Number.isNaN(depth) ? fallback : Math.min(Math.max(depth, 1), max);
}
