const DEFAULT_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (compatible; SparseTree/1.0)',
  'Accept': 'text/html',
};

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 20;

/** Fetch an HTML page over HTTPS with one deadline for redirects and the body. */
export async function fetchHtml(url: string): Promise<string> {
  const signal = AbortSignal.timeout(30_000);
  let target = new URL(url);

  for (let redirects = 0; ; redirects++) {
    if (target.protocol !== 'https:') {
      throw new Error('Failed to fetch HTML: expected an HTTPS URL');
    }

    const response = await fetch(target, { headers: DEFAULT_HEADERS, signal, redirect: 'manual' });
    if (response.ok) return response.text();

    await response.body?.cancel();
    const location = response.headers.get('location');
    if (!REDIRECT_STATUSES.has(response.status) || !location) {
      throw new Error(`Failed to fetch HTML: HTTP ${response.status}`);
    }
    if (redirects === MAX_REDIRECTS) {
      throw new Error('Failed to fetch HTML: too many redirects');
    }

    target = new URL(location, target);
  }
}
