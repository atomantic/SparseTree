import { parseArgs, type ParseArgsConfig } from 'node:util';

export type CliOptions = NonNullable<ParseArgsConfig['options']>;

/** Parse a script's declared flags and make --help print its documented usage. */
export function parseCliArgs(args: string[], options: CliOptions, usage: string) {
  const hasTsv = options.tsv?.type === 'boolean';
  let tsvValue: boolean | undefined;
  let beforeSeparator = true;
  const normalized = args.filter(argument => {
    if (argument === '--') beforeSeparator = false;
    if (!hasTsv || !beforeSeparator) return true;
    if (argument === '--tsv' || argument === '--tsv=true') {
      tsvValue = true;
      return false;
    }
    if (argument === '--tsv=false' || argument === '--no-tsv') {
      tsvValue = false;
      return false;
    }
    return true;
  });
  // Node's boolean option supports the bare form, while yargs also accepted
  // --tsv=true and --tsv=false. Parse the latter spellings in order here.
  const parsed = parseArgs({
    args: normalized,
    options: { ...options, help: { type: 'boolean' } },
    allowPositionals: true,
  });
  if (parsed.values.help) {
    console.log(usage);
    process.exit(0);
  }
  return { ...parsed.values, ...(tsvValue === undefined ? {} : { tsv: tsvValue }), _: parsed.positionals };
}
