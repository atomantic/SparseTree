import { readFileSync, writeSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

const responses = JSON.parse(readFileSync('familysearch-responses.json', 'utf8'));

globalThis.fetch = async (url, { signal }) => {
  const id = new URL(url).pathname.split('/').at(-1);
  writeSync(1, `Requested ${id}\n`);
  const fixture = responses[id];
  if (!fixture) throw new Error(`Unexpected FamilySearch request for ${id}`);
  if (fixture.waitForStop) {
    await delay(30_000, undefined, { signal });
    throw new Error(`Expected Stop while loading ${id}`);
  }
  return Response.json(fixture.body ?? {}, { status: fixture.status ?? 200 });
};
