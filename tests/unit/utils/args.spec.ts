import { describe, expect, it } from 'vitest';
import { parseCliArgs } from '../../../scripts/utils/args.js';

describe('CLI argument parsing', () => {
  const options = { tsv: { type: 'boolean' as const }, max: { type: 'string' as const } };

  it.each([['--tsv'], ['--tsv=true']])('accepts %s and positional arguments', flag => {
    expect(parseCliArgs(['PERSON', flag, '--max=10'], options, 'usage')).toMatchObject({
      _: ['PERSON'], tsv: true, max: '10',
    });
  });

  it('rejects an unknown option before a script can begin work', () => {
    expect(() => parseCliArgs(['PERSON', '--mx=10'], options, 'usage')).toThrow(/Unknown option/);
  });

  it('preserves the false form of the boolean TSV flag', () => {
    expect(parseCliArgs(['PERSON', '--tsv=true', '--tsv=false'], options, 'usage')).toMatchObject({
      _: ['PERSON'], tsv: false,
    });
  });

  it('only translates the declared TSV flag before the option separator', () => {
    expect(() => parseCliArgs(['--tsv=false'], { max: { type: 'string' } }, 'usage')).toThrow(/Unknown option/);
    expect(parseCliArgs(['--', '--tsv=false'], options, 'usage')).toMatchObject({ _: ['--tsv=false'] });
  });
});
