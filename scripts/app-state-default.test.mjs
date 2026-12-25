import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('public/app_state.default.json', () => {
    // Card numbers are positions in jobs.json, so a stored one points at a different job
    // after every sync that adds or removes one. Leave both empty: startup then selects
    // the first card in the listing.
    it('does not pin a card by number', () => {
        const settings = JSON.parse(fs.readFileSync('public/app_state.default.json', 'utf-8'))['user-settings'];
        expect(settings.selectedBizCard).toBeNull();
        expect(settings.selectedSkillCard).toBeNull();
        expect(settings.scrollPositions.sceneContentScrollTop).toBe(0);
    });
});
