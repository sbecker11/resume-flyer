<template>
  <div 
    id="scene-container" 
    ref="sceneContainerRef"
    :style="sceneContainerStyle" 
    @click="handleSceneContainerClick"
    :class="{ 'container-first': firstContainer === 'scene-container', 'container-second': secondContainer === 'scene-container' }"
  >
    <div id="scene-content" ref="sceneContentRef" @scroll="onSceneContentScroll">
      <div id="scene-plane" ref="scenePlaneRef" @click="handleScenePlaneClick">
        <Timeline :alignment="timelineAlignment" />
        <!-- BizCardDivs will be dynamically appended here by CardsController -->
      </div>
      <!-- ConnectionLines removed during Vue 3 migration cleanup -->
    </div>
    <div v-if="showViewerLabels" id="scene-view-label">
      <span class="viewer-label">Scene Viewer ({{ roundedScenePercentage }}%)</span>
    </div>
    <!-- Scroll indicators: Up/Down during autoscroll; Top/Bottom when at scroll edge -->
    <div v-show="autoscrollDirection === AUTOSCROLL_DIRECTION.UP || autoscrollDirection === AUTOSCROLL_DIRECTION.TOP" class="autoscroll-gif autoscroll-gif--top" aria-hidden="true">
      <img :src="autoscrollDirection === AUTOSCROLL_DIRECTION.TOP ? AUTOSCROLL_TOP_SRC : AUTOSCROLL_UP_SRC" width="32" height="32" alt="" />
    </div>
    <div v-show="autoscrollDirection === AUTOSCROLL_DIRECTION.DOWN || autoscrollDirection === AUTOSCROLL_DIRECTION.BOTTOM" class="autoscroll-gif autoscroll-gif--bottom" aria-hidden="true">
      <img :src="autoscrollDirection === AUTOSCROLL_DIRECTION.BOTTOM ? AUTOSCROLL_BOTTOM_SRC : AUTOSCROLL_DOWN_SRC" width="32" height="32" alt="" />
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, nextTick, watch } from 'vue'

// Vue components
import Timeline from './Timeline.vue'
// ConnectionLines removed during Vue 3 migration cleanup

// Scene-specific composables
import { useCardsController } from '../composables/useCardsController.mjs'
import { useTimeline } from '../composables/useTimeline.mjs'
import { useViewport } from '../composables/useViewport.mjs'
import { useScenePlaneOptimized } from '../composables/useScenePlaneOptimized.mjs'
import { useSceneAutoScroll, AUTOSCROLL_UP_SRC, AUTOSCROLL_DOWN_SRC, AUTOSCROLL_TOP_SRC, AUTOSCROLL_BOTTOM_SRC, AUTOSCROLL_DIRECTION } from '../composables/useSceneAutoScroll.mjs'
import { injectGlobalElementRegistry } from '../composables/useGlobalElementRegistry.mjs'
import { useAppState } from '../composables/useAppState.ts'

// Selection management
import { hasServer } from '../core/hasServer.mjs'
import { selectionManager } from '../core/selectionManager.mjs'
import {
  registerTimelineReinit,
  registerCardsReinit,
  registerGetBizCardDivs
} from '../resume/resumeReinitializer.mjs'

// Track SceneContainer instances (moved here so it persists across hot reloads)
if (!window.__sceneContainerInstanceCounter) {
  window.__sceneContainerInstanceCounter = 0
}
const sceneContainerInstanceId = ++window.__sceneContainerInstanceCounter
console.log(`🎬 [SceneContainer] Creating instance #${sceneContainerInstanceId}`)

const { appState, updateAppState } = useAppState()
const showViewerLabels = hasServer()
let sceneContentScrollTimeoutId = null
const SCROLL_PERSIST_DEBOUNCE_MS = 300

// Props from parent AppContent
const props = defineProps({
  sceneContainerStyle: Object,
  firstContainer: String,
  secondContainer: String,
  scenePercentage: Number,
  timelineAlignment: String
})

// Resolve registry once during setup (inject() only valid here); use in watchers/callbacks
let globalElementRegistry = null;
try {
  globalElementRegistry = injectGlobalElementRegistry();
} catch (e) {
  if (typeof window !== 'undefined' && window.globalElementRegistry) {
    globalElementRegistry = window.globalElementRegistry;
  }
  if (!globalElementRegistry) throw e;
}
function getElementRegistry() {
  return globalElementRegistry;
}

// Computed properties - use direct percentage values like AppContent.vue
const roundedScenePercentage = computed(() => {
  const rawPercentage = props.scenePercentage;
  const result = Math.round(Math.max(0, Math.min(100, rawPercentage)));
  
  return result;
})

// Optimized scene plane system with Vue 3 reactivity APIs
const {
  scenePlaneRef,
  sceneContainerRef, 
  sceneContentRef,
  setScenePlaneElement,
  setSceneContainerElement,
  setSceneContentElement,
  dimensions,
  elementCounts
} = useScenePlaneOptimized()

// Enhanced template ref watchers with optimized scene plane integration
watch(sceneContainerRef, (newRef) => {
  if (newRef) {
    console.log('[SceneContainer] sceneContainerRef became available - initializing viewport')
    initializeViewport(newRef)
    
    // Integration with optimized scene plane system
    setSceneContainerElement(newRef)
    
    // Register in global element registry (safely)
    try {
      getElementRegistry().registerElement('scene-container', newRef)
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('scene-container-ready', { detail: {} }))
      }
    } catch (error) {
      console.error('[SceneContainer] Registry not ready for scene-container:', error)
      throw error
    }
  }
}, { immediate: true })

function onSceneContentScroll() {
  const el = sceneContentRef.value
  if (!el || !appState.value) return
  if (sceneContentScrollTimeoutId) clearTimeout(sceneContentScrollTimeoutId)
  sceneContentScrollTimeoutId = setTimeout(() => {
    sceneContentScrollTimeoutId = null
    const maxTop = Math.max(0, el.scrollHeight - el.clientHeight)
    const scrollTop = Math.min(Math.max(0, el.scrollTop), maxTop)
    const current = appState.value['user-settings']?.scrollPositions ?? {}
    updateAppState({
      'user-settings': {
        scrollPositions: {
          ...current,
          sceneContentScrollTop: scrollTop
        }
      }
    }).catch((e) => {
      console.error('[SceneContainer] Failed to persist scene scroll position', e)
    })
  }, SCROLL_PERSIST_DEBOUNCE_MS)
}

watch(sceneContentRef, (newRef) => {
  if (newRef) {
    console.log('[SceneContainer] sceneContentRef became available')
    // Notify other systems that scene-content is available
    window.dispatchEvent(new CustomEvent('scene-content-ready', { detail: { element: newRef } }))
    
    // Integration with optimized scene plane system
    setSceneContentElement(newRef)
    
    // Register in global element registry (safely)
    try {
      getElementRegistry().registerElement('scene-content', newRef)
    } catch (error) {
      console.log('[SceneContainer] Registry not ready yet for scene-content, will register later')
    }
    // Restore persisted vertical scroll position (initial load / hard refresh)
    const saved = appState.value?.['user-settings']?.scrollPositions?.sceneContentScrollTop
    if (typeof saved === 'number' && saved > 0) {
      nextTick(() => {
        newRef.scrollTop = saved
      })
    }
  }
}, { immediate: true })

watch(scenePlaneRef, (newRef) => {
  if (newRef) {
    console.log('[SceneContainer] scenePlaneRef became available - optimized reactivity enabled')
    // Notify cards controller that scene-plane is available
    window.dispatchEvent(new CustomEvent('scene-plane-ready', { detail: { element: newRef } }))
    
    // Integration with optimized scene plane system (already handled by useScenePlaneOptimized)
    setScenePlaneElement(newRef)
    
    // Register in global element registry (safely)
    try {
      getElementRegistry().registerElement('scene-plane', newRef)
    } catch (error) {
      console.error('[SceneContainer] Registry not ready for scene-plane:', error)
      throw error
    }
  }
}, { immediate: true })

// Log optimized scene plane stats
watch(dimensions, (newDimensions) => {
  console.log('[SceneContainer] Scene plane dimensions updated (optimized):', newDimensions)
}, { deep: true })

watch(elementCounts, (newCounts) => {
  console.log('[SceneContainer] Scene plane element counts updated (optimized):', newCounts)
}, { deep: true })

// Scene-specific composables
const timelineComposable = useTimeline()
const { timelineHeight, reinitialize: timelineReinitialize } = timelineComposable

// Keep --timeline-height CSS var in sync with computed timeline height
watch(timelineHeight, (newHeight) => {
  if (newHeight) {
    document.documentElement.style.setProperty('--timeline-height', `${newHeight}px`)
  }
}, { immediate: true })
// Cards controller will auto-initialize when scene-plane-ready event fires
console.log(`🎬 [SceneContainer #${sceneContainerInstanceId}] Creating CardsController...`)
const cardsController = useCardsController()
const { reinitializeResumeData, bizCardDivs } = cardsController
console.log(`🎬 [SceneContainer #${sceneContainerInstanceId}] CardsController created`)

// Register reinit callbacks for resume system (parsed resume switch)
registerTimelineReinit((jobsData) => timelineReinitialize(jobsData))
registerCardsReinit(() => reinitializeResumeData())
registerGetBizCardDivs(() => bizCardDivs.value ?? [])

const { initializeViewport } = useViewport()

// Focal-point-driven auto-scroll (scene-content scrolls when mouse nears top/bottom edges)
const autoScroll = useSceneAutoScroll(
  () => sceneContentRef.value,
  () => sceneContainerRef.value
)
const { autoscrollDirection } = autoScroll

watch([sceneContentRef, sceneContainerRef], ([content, container]) => {
  if (content && container) {
    autoScroll.install()
  }
}, { immediate: true })

// Event handlers
const handleSceneContainerClick = (event) => {
  console.log('[SceneContainer] Scene container clicked:', event)
}

const handleScenePlaneClick = (event) => {
  // Deselect when clicking background: not on a biz card or skill card (card handlers do select/deselect)
  const onCard = event.target.closest('.biz-card-div') || event.target.closest('.skill-card-div')
  if (onCard) return
  selectionManager.clearSelection("SceneContainer.handleScenePlaneClick")
}

// Lifecycle
onMounted(async () => {
  console.log('🟢 [SceneContainer] MOUNTED - TEMPLATE SHOULD BE VISIBLE 🟢')
  console.log('[SceneContainer] Initializing scene-specific systems...')
  
  try {
    // Wait for DOM to be ready
    await nextTick()
    
    // Set scene-plane height based on timeline height
    if (timelineHeight.value) {
      document.documentElement.style.setProperty('--timeline-height', `${timelineHeight.value}px`)
    }
    
    console.log('[SceneContainer] ✅ Scene initialization complete!')
    
  } catch (error) {
    console.error('[SceneContainer] ❌ Scene initialization failed:', error)
    throw error
  }
})

onUnmounted(() => {
  if (sceneContentScrollTimeoutId) clearTimeout(sceneContentScrollTimeoutId)
  autoScroll.teardown()
})


// Expose refs to parent if needed
defineExpose({
  sceneContainerRef,
  sceneContentRef,
  scenePlaneRef
})
</script>

<style scoped>
/* =============================================================================
   SCENE CONTAINER STYLES
   ============================================================================= */

#scene-container {
  position: relative;
  overflow: visible;
  flex-shrink: 0;
  /* Flex item default min-height:auto would grow to the timeline (~9000px). */
  min-height: 0;
  min-width: 0;
  max-height: 100%;
}

#scene-container.container-first {
  order: 1 !important;
}

#scene-container.container-second {
  order: 3 !important;
  border-right: none;
  border-left: none;
}

#scene-content {
  position: relative;
  width: 100%;
  height: 100%;
  max-height: var(--timeline-height, 2000px);
  outline: none;
  overflow-y: auto;
  overflow-x: auto;
  /* Hide scrollbar for Firefox - with !important */
  scrollbar-width: none !important;
  /* Fallback: Make scrollbar thin if browser doesn't support 'none' */
  -ms-overflow-style: none !important; /* IE and Edge */
  padding: 0;
  margin: 0;
}

/* Hide scrollbar for WebKit browsers (Chrome, Safari, Edge) - High specificity */
#scene-container #scene-content::-webkit-scrollbar {
  display: none !important;
}

/* Additional WebKit scrollbar properties to ensure complete hiding */
#scene-container #scene-content::-webkit-scrollbar-track {
  display: none !important;
}

/* CRITICAL: Force hide cards with hasClone class (when their clone is displayed) */
:deep(.biz-card-div.hasClone),
:deep(.biz-card-div.force-hidden-for-clone),
:deep(.biz-card-div.scene-hidden-for-listing-clear),
:deep(.skill-card-div.scene-hidden-for-listing-clear) {
  display: none !important;
  visibility: hidden !important;
  opacity: 0 !important;
  pointer-events: none !important;
}

#scene-container #scene-content::-webkit-scrollbar-thumb {
  display: none !important;
}

#scene-plane {
  position: relative;
  width: 100%; /* Match scene-content width instead of fixed 500px */
  min-width: min(500px, 100%); /* Card positioning floor, but never wider than the scene */
  height: var(--timeline-height, 2000px);
  overflow: visible;
  /* Height now calculated to exactly match bottom-most content position */
  /* Removed min-height: 100% to prevent overscroll beyond timeline content */
  margin: 0;
  box-sizing: border-box;
}


/* =============================================================================
   BIZ CARD DIV STYLES (Scene-specific)
   ============================================================================= */

.biz-card-div {
  position: absolute;
  font-family: Arial, sans-serif;
  font-size: 12px;
  width: 180px;
  /* height: 200px; - REMOVED: Height now set dynamically based on job duration */
  min-height: 180px; /* Fallback minimum height if dynamic calculation fails */
  border: 1px solid #ccc;
  border-radius: 8px;
  padding: 10px;
  cursor: pointer;
  z-index: 10;
  box-sizing: border-box;
  
  /* Allow cards to extend beyond scene container boundaries */
  
  /* Color palette styling - these will be set by applyPaletteToElement */
  background-color: var(--data-background-color, #f0f0f0);
  color: var(--data-foreground-color, #333);
}

.biz-details-employer {
  font-weight: bold;
  margin-bottom: 5px;
  font-family: Arial, sans-serif;
}

.biz-details-role {
  margin-bottom: 5px;
  font-family: Arial, sans-serif;
}

.biz-details-dates {
  font-size: 0.9em;
  color: #666;
  font-family: Arial, sans-serif;
}

/* =============================================================================
   VIEWER LABEL
   ============================================================================= */

#scene-view-label {
  position: absolute;
  bottom: 5px;
  background: transparent;
  color: white;
  padding: 6px 10px;
  border-radius: 6px;
  font-family: Arial, sans-serif;
  font-size: 14px;
  font-weight: 600;
  pointer-events: none;
  z-index: 1000;
  text-shadow: 2px 2px 4px rgba(0, 0, 0, 0.8);
}

/* Position mirrored based on layout */
.container-first #scene-view-label {
  right: 10px; /* Scene on left, label on right side */
}

.container-second #scene-view-label {
  left: 10px; /* Scene on right, label on left side */
}

/* .viewer-label styling consolidated in AppContent.vue */


/* Auto-scroll zone GIF overlays: top-right and bottom-right of scene container */
.autoscroll-gif {
  position: absolute;
  right: 10px;
  width: 32px;
  height: 32px;
  pointer-events: none;
  z-index: 10001;
}

.autoscroll-gif--top {
  top: 10px;
}

.autoscroll-gif--bottom {
  bottom: 42px; /* above scene-view-label */
}

.autoscroll-gif img {
  display: block;
  width: 32px;
  height: 32px;
}
</style>
