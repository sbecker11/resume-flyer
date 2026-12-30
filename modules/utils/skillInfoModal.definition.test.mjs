// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let mockSkillsData = {};
let server = true;
vi.mock('@/modules/composables/useJobsDependency.mjs', () => ({
    getGlobalJobsDependency: () => ({ getSkillsData: () => mockSkillsData }),
}));
vi.mock('@/modules/core/hasServer.mjs', () => ({ hasServer: () => server }));

const { openSkillInfoModal } = await import('./skillInfoModal.mjs');
const body = () => document.querySelector('.skill-info-modal-body');

describe('skill definition in the "?" pop-up', () => {
    beforeEach(() => {
        server = true;
        mockSkillsData = {
            Z3: { name: 'Z3', url: 'https://github.com/Z3Prover/z3', definition: 'A <b>logic</b> solver.' },
            java: { name: 'Java' },
        };
        vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ summary: 'From the LLM.' }) })));
    });
    afterEach(() => vi.unstubAllGlobals());

    it.each([true, false])('shows the owner\'s definition as plain text without calling the LLM (server: %s)', async (hasServer) => {
        server = hasServer;
        await openSkillInfoModal('Z3', 'Z3');
        expect(body().textContent).toContain('A <b>logic</b> solver.');
        expect(body().querySelector('b')).toBeNull();
        expect(body().querySelector('a').href).toBe('https://github.com/Z3Prover/z3');
        expect(fetch).not.toHaveBeenCalled();
    });

    it('still asks the server for a skill without a definition', async () => {
        await openSkillInfoModal('java', 'Java');
        expect(fetch).toHaveBeenCalledWith('/api/skills/java/info');
        expect(body().textContent).toContain('From the LLM.');
    });
});
