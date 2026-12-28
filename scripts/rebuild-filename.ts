// FamilySearch IDs already contain a hyphen. A numeric second part belongs to the ID.
export function parseDatabaseFilename(filename: string) {
  const id = filename.slice('db-'.length, -'.json'.length);
  const parts = id.split('-');
  const last = parts.at(-1)!;
  if (parts.length > 2 && /^\d+$/.test(last)) {
    return { rootId: parts.slice(0, -1).join('-'), maxGenerations: Number(last) };
  }
  return { rootId: id, maxGenerations: Infinity };
}
