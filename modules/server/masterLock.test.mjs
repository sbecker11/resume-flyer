import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  MasterLockedError,
  assertNotMasterLocked,
  isMasterSynced,
  masterLockState,
  masterOwnedChanges,
  readMasterLockSettings,
} from './masterLock.mjs';

const job = (extra = {}) => ({ employer: 'Acme', role: 'Engineer', start: '02/2017', end: '11/2019', Description: '• [Java].', outlineIndex: '2', skillIDs: ['java'], ...extra });

describe('masterOwnedChanges', () => {
  it('ignores fields the sync does not own', () => {
    expect(masterOwnedChanges([job()], [job({ skillIDs: ['java', 'bash'], linkedinProjectUrl: 'https://example.com', 'css name': 'teal' })])).toEqual([]);
  });

  it('names each job and the owned fields that differ', () => {
    const edited = [job({ role: 'Lead', Description: '• [Java] and more.' }), job({ employer: 'Beta LLC' })];
    expect(masterOwnedChanges([job(), job({ employer: 'Beta' })], edited)).toEqual(['Acme: role, description', 'Beta: employer']);
  });

  it('treats the same month in another format, and the "present" forms, as unchanged', () => {
    expect(masterOwnedChanges([job()], [job({ start: '2017-02', end: '2019-11-30' })])).toEqual([]);
    expect(masterOwnedChanges([job({ end: 'CURRENT_DATE' })], [job({ end: 'Present' })])).toEqual([]);
    expect(masterOwnedChanges([job()], [job({ start: '2017-03' })])).toEqual(['Acme: start date']);
    expect(masterOwnedChanges([job()], [job({ end: '' })])).toEqual(['Acme: end date']);
  });

  it('reports added or removed jobs, for arrays and jobID-keyed objects', () => {
    expect(masterOwnedChanges([job()], [job(), job()])).toEqual(['jobs cannot be added or removed (1 → 2)']);
    expect(masterOwnedChanges({ 0: job(), 1: job() }, { 0: job() })).toEqual(['jobs cannot be added or removed (2 → 1)']);
    expect(masterOwnedChanges({ 0: job() }, { 0: job({ role: 'Lead' }) })).toEqual(['Acme: role']);
  });
});

describe('lock state and settings', () => {
  let dir;
  beforeAll(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'master-lock-')); });
  afterAll(async () => { await fs.rm(dir, { recursive: true, force: true }); });

  it('locks only a résumé the sync has written', () => {
    const settings = { enabled: true, hint: 'Edit the master.' };
    expect(isMasterSynced({ displayName: 'x' })).toBe(false);
    expect(masterLockState({}, settings).locked).toBe(false);
    expect(masterLockState({ masterSync: { syncedAt: '2026-12-08T00:00:00Z' } }, settings)).toMatchObject({ locked: true, hint: 'Edit the master.', syncedAt: '2026-12-08T00:00:00Z' });
    expect(masterLockState({ masterSync: { syncedAt: '2026-12-08T00:00:00Z' } }, { enabled: false, hint: '' }).locked).toBe(false);
  });

  it('defaults to enabled when the config is missing or silent, and refuses unreadable JSON', async () => {
    expect(await readMasterLockSettings(path.join(dir, 'absent.json'))).toEqual({ enabled: true, hint: '' });
    const file = path.join(dir, 'config.json');
    await fs.writeFile(file, JSON.stringify({ aliases: {} }));
    expect(await readMasterLockSettings(file)).toEqual({ enabled: true, hint: '' });
    await fs.writeFile(file, JSON.stringify({ lockEditing: false, editHint: '  Edit the YAML.  ' }));
    expect(await readMasterLockSettings(file)).toEqual({ enabled: false, hint: 'Edit the YAML.' });
    await fs.writeFile(file, '{ not json');
    await expect(readMasterLockSettings(file)).rejects.toThrow(SyntaxError);
  });

  it('throws a 423 error that carries the hint', () => {
    const args = { meta: { masterSync: { syncedAt: '2026-12-08T00:00:00Z' } }, id: 'r1', settings: { enabled: true, hint: 'Edit the YAML.' }, action: 're-parsing' };
    expect(() => assertNotMasterLocked(args)).toThrow(MasterLockedError);
    try {
      assertNotMasterLocked(args);
    } catch (error) {
      expect(error).toMatchObject({ statusCode: 423, code: 'MASTER_LOCKED', changes: ['re-parsing'] });
      expect(error.message).toBe('Resume "r1" is generated from the master résumé, so this is read-only here: re-parsing. Edit the YAML.');
    }
    expect(() => assertNotMasterLocked({ ...args, meta: {} })).not.toThrow();
  });
});
