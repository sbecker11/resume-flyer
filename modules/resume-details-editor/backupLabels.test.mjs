import { describe, expect, it } from 'vitest';
import { backupReasonLabel } from './backupLabels.mjs';

describe('backupReasonLabel', () => {
    it('names each kind of backup by what wrote it', () => {
        expect(backupReasonLabel('reparse')).toBe('Saved before a reparse');
        expect(backupReasonLabel('before-restore')).toBe('Saved before a restore');
        expect(backupReasonLabel('before-master-sync')).toBe('Saved before a master sync');
    });

    it('treats a backup with no recorded reason as a reparse, and shows an unknown reason as written', () => {
        expect(backupReasonLabel(undefined)).toBe('Saved before a reparse');
        expect(backupReasonLabel('')).toBe('Saved before a reparse');
        expect(backupReasonLabel('before-import')).toBe('Saved (before-import)');
    });
});
