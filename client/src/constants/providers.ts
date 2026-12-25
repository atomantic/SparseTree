interface ProviderDisplay {
  name: string;
  shortName: string;
  text: string;
  bg: string;
  border: string;
}

export const PROVIDER_DISPLAY: Record<string, ProviderDisplay> = {
  familysearch: {
    name: 'FamilySearch',
    shortName: 'FS',
    text: 'text-sky-700 dark:text-sky-400',
    bg: 'bg-sky-600/10 dark:bg-sky-600/20',
    border: 'border-sky-600/30 dark:border-sky-400/30',
  },
  ancestry: {
    name: 'Ancestry',
    shortName: 'Ancestry',
    text: 'text-emerald-700 dark:text-emerald-400',
    bg: 'bg-emerald-600/10 dark:bg-emerald-600/20',
    border: 'border-emerald-600/30 dark:border-emerald-400/30',
  },
  wikitree: {
    name: 'WikiTree',
    shortName: 'WikiTree',
    text: 'text-purple-700 dark:text-purple-400',
    bg: 'bg-purple-600/10 dark:bg-purple-600/20',
    border: 'border-purple-600/30 dark:border-purple-400/30',
  },
  '23andme': {
    name: '23andMe',
    shortName: '23andMe',
    text: 'text-pink-700 dark:text-pink-400',
    bg: 'bg-pink-600/10 dark:bg-pink-600/20',
    border: 'border-pink-600/30 dark:border-pink-400/30',
  },
  geni: {
    name: 'Geni',
    shortName: 'Geni',
    text: 'text-cyan-700 dark:text-cyan-400',
    bg: 'bg-cyan-600/10 dark:bg-cyan-600/20',
    border: 'border-cyan-600/30 dark:border-cyan-400/30',
  },
  myheritage: {
    name: 'MyHeritage',
    shortName: 'MyHeritage',
    text: 'text-orange-700 dark:text-orange-400',
    bg: 'bg-orange-600/10 dark:bg-orange-600/20',
    border: 'border-orange-600/30 dark:border-orange-400/30',
  },
  findmypast: {
    name: 'FindMyPast',
    shortName: 'FindMyPast',
    text: 'text-amber-700 dark:text-amber-400',
    bg: 'bg-amber-600/10 dark:bg-amber-600/20',
    border: 'border-amber-600/30 dark:border-amber-400/30',
  },
  wikipedia: {
    name: 'Wikipedia',
    shortName: 'Wikipedia',
    text: 'text-blue-700 dark:text-blue-400',
    bg: 'bg-blue-600/10 dark:bg-blue-600/20',
    border: 'border-blue-600/30 dark:border-blue-400/30',
  },
  linkedin: {
    name: 'LinkedIn',
    shortName: 'LinkedIn',
    text: 'text-[#0A66C2] dark:text-[#5BA3E6]',
    bg: 'bg-[#0A66C2]/10 dark:bg-[#0A66C2]/20',
    border: 'border-[#0A66C2]/30 dark:border-[#5BA3E6]/30',
  },
  sparsetree: {
    name: 'SparseTree',
    shortName: 'SparseTree',
    text: 'text-app-accent',
    bg: 'bg-app-accent/10',
    border: 'border-app-accent/30',
  },
};

export function getProviderDisplay(provider: string): ProviderDisplay {
  if (Object.hasOwn(PROVIDER_DISPLAY, provider)) {
    return PROVIDER_DISPLAY[provider];
  }

  return {
    name: provider,
    shortName: provider,
    text: 'text-app-text-muted',
    bg: 'bg-app-text-muted/10',
    border: 'border-app-border',
  };
}
