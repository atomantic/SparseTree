export function providerPersonUrl(source: string, externalId: string, treeId?: string): string | undefined {
  switch (source) {
    case 'familysearch':
      return `https://www.familysearch.org/tree/person/details/${externalId}`;
    case 'ancestry':
      return treeId
        ? `https://www.ancestry.com/family-tree/person/tree/${treeId}/person/${externalId}/facts`
        : undefined;
    case 'wikitree':
      return `https://www.wikitree.com/wiki/${externalId}`;
    case 'geni':
      return `https://www.geni.com/people/${externalId}`;
    case 'findagrave':
      return `https://www.findagrave.com/memorial/${externalId}`;
    default:
      return undefined;
  }
}
