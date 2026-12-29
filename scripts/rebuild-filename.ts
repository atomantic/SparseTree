// A numeric suffix is a generation limit only when the rest of the name is a person in the tree.
// Otherwise it belongs to the ID (FamilySearch `ROOT-001`, GEDCOM slug `smith-family-1850`).
export function parseDatabaseFilename(filename: string, readTree: () => object) {
  const id = filename.slice('db-'.length, -'.json'.length);
  const limited = id.match(/^(.+)-(\d+)$/);
  if (limited && Object.hasOwn(readTree(), limited[1])) {
    return { rootId: limited[1], maxGenerations: Number(limited[2]) };
  }
  return { rootId: id, maxGenerations: Infinity };
}
