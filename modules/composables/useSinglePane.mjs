/**
 * Phone layout: one pane at a time.
 *
 * Below SINGLE_PANE_MAX_WIDTH the scene and the résumé are too narrow to read side by
 * side, so both fill the window, stacked, and a button switches which one is in front.
 * The pane behind stays laid out (visibility, not display) because the scene's geometry
 * (bulls-eye, parallax, card placement) is measured from the live DOM.
 */
import { computed, onMounted, onUnmounted, ref } from 'vue';

export const SINGLE_PANE_MAX_WIDTH = 768;
export const PANE = Object.freeze({ RESUME: 'resume', SCENE: 'scene' });

export function useSinglePane() {
    // Read during setup so the first render already has the right layout to measure.
    const query = window.matchMedia(`(max-width: ${SINGLE_PANE_MAX_WIDTH}px)`);
    const isSinglePane = ref(query.matches);
    const activePane = ref(PANE.RESUME);

    function sync() {
        isSinglePane.value = query.matches;
        // The scene measures its viewport on window resize; let it see the new pane width.
        requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    }

    function togglePane() {
        activePane.value = activePane.value === PANE.RESUME ? PANE.SCENE : PANE.RESUME;
    }

    const paneClass = computed(() =>
        isSinglePane.value ? `single-pane single-pane--${activePane.value}` : ''
    );
    const toggleLabel = computed(() =>
        activePane.value === PANE.RESUME ? 'View 3D timeline' : 'View résumé'
    );

    onMounted(() => query.addEventListener('change', sync));
    onUnmounted(() => query.removeEventListener('change', sync));

    return { isSinglePane, activePane, paneClass, toggleLabel, togglePane };
}
