/**
 * Labels for the entries in the editor's "Restore a previous backup" list.
 * `reason` is what the writer put in the backup's manifest.json (modules/resume/reparseHistory.mjs):
 * the re-parse routes write 'reparse', a restore writes 'before-restore', and
 * scripts/sync-from-master.mjs writes 'before-master-sync'.
 */
const LABELS = Object.freeze({
    reparse: 'Saved before a reparse',
    'before-restore': 'Saved before a restore',
    'before-master-sync': 'Saved before a master sync',
});

/**
 * @param {string} [reason]
 * @returns {string} never guesses: an unknown reason is shown as it is
 */
export function backupReasonLabel(reason) {
    const key = String(reason ?? '').trim();
    if (!key) return LABELS.reparse; // backups older than the manifest file were all re-parses
    return LABELS[key] ?? `Saved (${key})`;
}
