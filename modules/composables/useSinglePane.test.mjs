import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withSetup } from './testHost.mjs';
import { PANE, SINGLE_PANE_MAX_WIDTH, useSinglePane } from './useSinglePane.mjs';

let query;
beforeEach(() => {
    query = { matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() };
    vi.spyOn(window, 'matchMedia').mockReturnValue(query);
});
afterEach(() => vi.restoreAllMocks());

describe('useSinglePane', () => {
    it('opens a phone on the résumé and switches panes', () => {
        const m = withSetup(() => useSinglePane());
        expect(window.matchMedia).toHaveBeenCalledWith(`(max-width: ${SINGLE_PANE_MAX_WIDTH}px)`);
        expect(m.result.paneClass.value).toBe('single-pane single-pane--resume');
        expect(m.result.toggleLabel.value).toBe('View 3D timeline');
        m.result.togglePane();
        expect(m.result.activePane.value).toBe(PANE.SCENE);
        expect(m.result.paneClass.value).toBe('single-pane single-pane--scene');
        expect(m.result.toggleLabel.value).toBe('View résumé');
        m.result.togglePane();
        expect(m.result.activePane.value).toBe(PANE.RESUME);
        m.unmount();
    });

    it('adds no class on a wide window and follows a change of width', async () => {
        query.matches = false;
        const m = withSetup(() => useSinglePane());
        expect(m.result.paneClass.value).toBe('');
        const resized = new Promise((resolve) => window.addEventListener('resize', resolve, { once: true }));
        const [, onChange] = query.addEventListener.mock.calls[0];
        query.matches = true;
        onChange();
        await resized;
        expect(m.result.isSinglePane.value).toBe(true);
        m.unmount();
        expect(query.removeEventListener).toHaveBeenCalledWith('change', onChange);
    });
});
