import { describe, expect, it } from 'vitest';
import os from 'os';
import path from 'path';
import { expandHome, parseArgs } from './sync-from-master.mjs';

describe('sync-from-master arguments', () => {
  it('defaults to a dry run', () => {
    expect(parseArgs([])).toEqual({ write: false, check: false, verbose: false, help: false });
  });

  it('reads flags and valued options', () => {
    expect(parseArgs(['--check', '-v', '--resume', 'abc', '--master', 'm.docx', '--catalog', 'c.json', '--parsed-dir', 'p', '--json', 'out.json']))
      .toEqual({ write: false, check: true, verbose: true, help: false, resume: 'abc', master: 'm.docx', catalog: 'c.json', parsedDir: 'p', json: 'out.json' });
    expect(parseArgs(['--write']).write).toBe(true);
  });

  it('refuses unknown arguments, missing values, and --write with --check', () => {
    expect(() => parseArgs(['--force'])).toThrow(/unknown argument/);
    expect(() => parseArgs(['--resume'])).toThrow(/needs a value/);
    expect(() => parseArgs(['--write', '--check'])).toThrow(/cannot be combined/);
  });

  it('expands a leading ~', () => {
    expect(expandHome('~/x/y.docx')).toBe(path.join(os.homedir(), 'x/y.docx'));
    expect(expandHome('/abs/y.docx')).toBe('/abs/y.docx');
    expect(expandHome('~')).toBe(os.homedir());
  });
});
