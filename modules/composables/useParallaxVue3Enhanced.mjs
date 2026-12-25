// modules/composables/useParallaxVue3Enhanced.mjs
// Enhanced Vue 3 parallax composable with provide/inject support.
//
// ARCHITECTURE: Biz/skill card static placement (left/top/width/height/data-sceneZ) is fixed at init.
// Motion parallax applies style.transform to whichever instance is renderable: the original OR its
// prebuilt clone (never both). Selection only toggles visibility; geometry is never mutated.

import { ref, computed, onMounted, onUnmounted } from 'vue'
import { useBullsEyeService, useFocalPointService, useDebugFunctions } from '../core/globalServices'
import { useLayoutToggle } from './useLayoutToggle.mjs'
import * as zUtils from '../utils/zUtils.mjs'
import { linearInterp } from '../utils/mathUtils.mjs'
import { getRendering } from '../core/renderingConfig.mjs'
import { logger } from '../utils/logger.mjs'
import { SPREAD_ATTR, projectCenterX } from '../scene/cardSpread.mjs'

// Parallax constants (Z 1 = far, Z 14 = close; higher scene Z = more parallax)
const PARALLAX_X_EXAGGERATION = 0.9
// Vertical focal parallax: cards shift vertically with the focal point's Y offset
// from the bulls-eye, scaled by depth like X. Note the Timeline date ruler
// (Timeline.vue) is a fixed 2D overlay and does NOT receive this transform, so
// cards will visibly drift off their date markers as the focal point moves
// vertically away from the bulls-eye.
const PARALLAX_Y_EXAGGERATION = 0.9
const CLONE_Z_SCALE = 0
// zUtils: master uses PARALLAX_SCENE_Z_*; this branch exports FLYER_PARALLAX_Z_* (same 1–14 range).
const PARALLAX_Z_MIN = zUtils.FLYER_PARALLAX_Z_MIN
const PARALLAX_Z_MAX = zUtils.FLYER_PARALLAX_Z_MAX
const PARALLAX_Z_RANGE = zUtils.FLYER_PARALLAX_Z_RANGE
// Base z-scale (built-in ramp): near = 0.9, far = 0; matches legacy MAX_Z_SCALE behavior.
const BASE_Z_SCALE_AT_NEAR = 0.9
const BASE_Z_SCALE_AT_FAR = 0

/** Base z-scale (built-in): linear ramp from near (0.9) to far (0). Same idea as legacy useParallaxVue3. */
function getBaseZScaleAtZ(sceneZ) {
  return linearInterp(sceneZ, PARALLAX_Z_MIN, BASE_Z_SCALE_AT_NEAR, PARALLAX_Z_MAX, BASE_Z_SCALE_AT_FAR)
}

/** User-configurable parallax scale at a given scene Z (3D Settings). AtMinZ = near, AtMaxZ = far. */
function getParallaxScaleAtZ(sceneZ) {
  const r = getRendering()
  const atMinZ = (typeof r.parallaxScaleAtMinZ === 'number' && !Number.isNaN(r.parallaxScaleAtMinZ)) ? r.parallaxScaleAtMinZ : 1.0  // at min scene Z (near)
  const atMaxZ = (typeof r.parallaxScaleAtMaxZ === 'number' && !Number.isNaN(r.parallaxScaleAtMaxZ)) ? r.parallaxScaleAtMaxZ : 1.0  // at max scene Z (far)
  return linearInterp(sceneZ, PARALLAX_Z_MIN, atMinZ, PARALLAX_Z_MAX, atMaxZ)
}

// Enhanced parallax composable that uses provide/inject instead of window globals
export function useParallaxEnhanced() {
  // Use provide/inject services instead of window objects
  const bullsEye = useBullsEyeService()
  const focalPoint = useFocalPointService()
  const debugFunctions = useDebugFunctions()
  const { orientation } = useLayoutToggle()

  // Reactive state
  const isInitialized = ref(false)
  const lastRenderTime = ref(0)
  const renderCount = ref(0)
  const previousDisplacements = ref({
    dh: null,
    dv: null,
    bullsEyeCenterXSceneView: null,
    sceneWidth: null,
    /** Cards that receive parallax (valid data-sceneZ, not clone/hasClone). When this count changes, re-apply even if dh/dv unchanged. */
    applicableCardCount: null,
    /** Which card roots are parallax-renderable (original vs clone swap changes this without changing count). */
    renderableFingerprint: null
  })
  const previousSceneViewTopLeft = ref({ left: null, top: null })
  let rafScheduled = false

  /** Bulls-eye center: read from #bulls-eye DOM (single source of truth) so projection always uses actual position. */
  const getBullsEyePosition = () => {
    const el = typeof document !== 'undefined' && document.getElementById('bulls-eye')
    if (el) {
      const rect = el.getBoundingClientRect()
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
    }
    if (bullsEye?.getPosition) return bullsEye.getPosition()
    return debugFunctions?.getBullsEyePosition?.() || { x: 0, y: 0 }
  }

  /** Effective focal position for parallax: read directly from the displayed #focal-point element (single source of truth). */
  const getEffectiveFocalPosition = () => {
    const el = typeof document !== 'undefined' && document.getElementById('focal-point')
    if (el) {
      const style = window.getComputedStyle(el)
      if (style.visibility !== 'hidden' && style.display !== 'none') {
        const rect = el.getBoundingClientRect()
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      }
    }
    // FocalPoint service (useFocalPointVue3.mjs) exposes `position` (computed ref) — no `getPosition`.
    if (focalPoint?.position) {
      const p = focalPoint.position?.value ?? focalPoint.position
      if (p && typeof p === 'object' && typeof p.x === 'number' && typeof p.y === 'number') {
        return { x: p.x, y: p.y }
      }
    }
    if (focalPoint?.getPosition) return focalPoint.getPosition()
    return debugFunctions?.getFocalPointPosition?.() || { x: window.innerWidth / 2, y: window.innerHeight / 2 }
  }

  const getFocalPointPosition = () => getEffectiveFocalPosition()

  const getViewportOrigin = () => {
    return debugFunctions?.getViewportOrigin?.() || { x: 0, y: 0 }
  }

  function isClone(cardDiv) {
    return cardDiv.id && cardDiv.id.indexOf('clone') !== -1
  }

  function hasClone(cardDiv) {
    return cardDiv.classList && cardDiv.classList.contains('hasClone')
  }

  /** True when this card root should receive parallax (visible original OR visible prebuilt clone). */
  function isParallaxRenderable(cardDiv) {
    if (!cardDiv) return false
    if (isClone(cardDiv)) {
      return !cardDiv.classList.contains('clone-hidden')
        && !cardDiv.classList.contains('scene-hidden-for-listing-clear')
    }
    if (hasClone(cardDiv)) return false
    if (cardDiv.classList.contains('force-hidden-for-clone')) return false
    if (cardDiv.classList.contains('scene-hidden-for-listing-clear')) return false
    return true
  }

  /** Apply projection: X = bullsEyeCenterXSceneView + parallax; Y = parallax displacement only. Skips hidden originals and hidden prebuilt clones. */
  function getParallaxRenderableFingerprint(cardDivs) {
    return cardDivs
      .filter(isParallaxRenderable)
      .map((div) => div.id)
      .sort()
      .join('|')
  }

  function invalidateParallaxDisplacementCache() {
    previousDisplacements.value = {
      dh: null,
      dv: null,
      bullsEyeCenterXSceneView: null,
      applicableCardCount: null,
      renderableFingerprint: null,
    }
  }

  function applyParallaxToCardDiv(cardDiv, bullsEyeCenterXSceneView, dh, dv, sceneWidth) {
    if (!isParallaxRenderable(cardDiv)) return false

    const sceneZ = parseFloat(cardDiv.getAttribute('data-sceneZ'))
    if (isNaN(sceneZ) || sceneZ < PARALLAX_Z_MIN || sceneZ > PARALLAX_Z_MAX) return false

    // Option B: base z-scale (built-in ramp) × user scale (3D Settings). Then apply to x,y displacements.
    const baseZScale = getBaseZScaleAtZ(sceneZ)
    const userScale = getParallaxScaleAtZ(sceneZ)
    const finalScale = baseZScale * userScale
    const displacementX = dh * finalScale
    const displacementY = dv * finalScale
    // Cards with a spread fill the scene width and stay inside it (see cardSpread.mjs); their CSS
    // left is -width/2, so translateX is the card's center. Others sit around the bulls-eye.
    const spread = parseFloat(cardDiv.getAttribute(SPREAD_ATTR))
    const translateX = Number.isNaN(spread)
      ? bullsEyeCenterXSceneView + displacementX
      : projectCenterX(spread, parseFloat(cardDiv.style.width) || 0, sceneWidth, displacementX)
    // Y has no bulls-eye-center offset (card's CSS `top` is already its anchor);
    // the parallax displacement is applied directly, same depth scaling as X.
    const translateY = displacementY

    cardDiv.style.transform = `translateX(${translateX}px) translateY(${translateY}px)`

    return true
  }

  /** True when scene container and scene elements (cards/plane) exist so parallax can run. */
  function isSceneReady() {
    const scene = typeof document !== 'undefined' && document.getElementById('scene-container')
    if (!scene) return false
    const plane = scene.querySelector('#scene-plane')
    return !!(plane && (scene.querySelector('.biz-card-div') || scene.querySelector('.skill-card-div')))
  }

  /** Refresh all projection transforms: projected X = bullsEyeCenterXSceneView + parallax; Y = parallax only. */
  function refreshAllParallaxTransforms() {
    if (!isSceneReady()) return

    const scene = document.getElementById('scene-container')
    const plane = scene && scene.querySelector('#scene-plane')
    if (!plane) return

    const bullsEyeCenter = getBullsEyePosition()
    const focal = getEffectiveFocalPosition()
    const sceneViewRect = scene.getBoundingClientRect()
    const sceneViewTopLeft = { left: sceneViewRect.left, top: sceneViewRect.top }
    const prevTopLeft = previousSceneViewTopLeft.value
    if (prevTopLeft.left !== sceneViewTopLeft.left || prevTopLeft.top !== sceneViewTopLeft.top) {
      previousSceneViewTopLeft.value = { left: sceneViewTopLeft.left, top: sceneViewTopLeft.top }
    }

    // SceneView-relative X so projection works for both scene-left and scene-right (viewport .x alone is wrong when scene is on the right).
    const bullsEyeCenterXSceneView = bullsEyeCenter.x - sceneViewRect.left
    const sceneWidth = sceneViewRect.width
    const dh = (bullsEyeCenter.x - focal.x) * PARALLAX_X_EXAGGERATION
    // Applied to card transforms the same way as dh (see applyParallaxToCardDiv).
    const dv = (bullsEyeCenter.y - focal.y) * PARALLAX_Y_EXAGGERATION

    // DEBUG tracking disabled for performance (was causing sluggish hover motion)

    const bizCardDivs = Array.from(plane.querySelectorAll('.biz-card-div'))
    const skillCardDivs = Array.from(plane.querySelectorAll('.skill-card-div'))
    const allCardDivs = bizCardDivs.concat(skillCardDivs)
    const renderableFingerprint = getParallaxRenderableFingerprint(allCardDivs)

    let applicableCardCount = 0
    for (const div of allCardDivs) {
      if (!isParallaxRenderable(div)) continue
      const sceneZ = parseFloat(div.getAttribute('data-sceneZ'))
      if (!isNaN(sceneZ) && sceneZ >= PARALLAX_Z_MIN && sceneZ <= PARALLAX_Z_MAX) applicableCardCount++
    }

    const prev = previousDisplacements.value
    const shouldSkipUpdate =
      prev.dh === dh &&
      prev.dv === dv &&
      prev.bullsEyeCenterXSceneView === bullsEyeCenterXSceneView &&
      prev.sceneWidth === sceneWidth &&
      prev.applicableCardCount === applicableCardCount &&
      prev.renderableFingerprint === renderableFingerprint

    if (shouldSkipUpdate) {
      return
    }

    for (const div of bizCardDivs) {
      applyParallaxToCardDiv(div, bullsEyeCenterXSceneView, dh, dv, sceneWidth)
    }
    for (const div of skillCardDivs) {
      applyParallaxToCardDiv(div, bullsEyeCenterXSceneView, dh, dv, sceneWidth)
    }
    previousDisplacements.value = { dh, dv, bullsEyeCenterXSceneView, sceneWidth, focal, applicableCardCount, renderableFingerprint }
  }

  const handleParallaxForceRefresh = () => {
    invalidateParallaxDisplacementCache()
    renderAllCDivs()
  }

  // Enhanced render function: apply parallax transforms directly
  const renderAllCDivs = () => {
    if (!isInitialized.value) return

    const startTime = performance.now()
    try {
      refreshAllParallaxTransforms()
      lastRenderTime.value = performance.now() - startTime
      renderCount.value++
      if (lastRenderTime.value > 16) {
        logger.warn(`[ParallaxEnhanced] Slow render: ${lastRenderTime.value.toFixed(2)}ms`)
      }
    } catch (error) {
      logger.error('[ParallaxEnhanced] Render error:', error)
      throw error
    }
  }
  
  // Event handlers using provide/inject services
  const handleFocalPointChanged = () => {
    renderAllCDivs()
  }

  const handleBullsEyeMoved = () => {
    renderAllCDivs()
  }

  /** Cards gain data-sceneZ after scene-plane exists; double rAF runs after layout so parallax isn’t skipped as “unchanged” with 0 applicable cards. */
  const handleScenePlaneReady = () => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => renderAllCDivs())
    })
  }

  // Setup event listeners
  const setupEventListeners = () => {
    window.addEventListener('focal-point-changed', handleFocalPointChanged)
    window.addEventListener('bulls-eye-moved', handleBullsEyeMoved)
    window.addEventListener('scene-width-changed', renderAllCDivs)
    window.addEventListener('resize', renderAllCDivs)
    window.addEventListener('scene-plane-ready', handleScenePlaneReady)
    window.addEventListener('parallax-force-refresh', handleParallaxForceRefresh)
  }

  const removeEventListeners = () => {
    window.removeEventListener('focal-point-changed', handleFocalPointChanged)
    window.removeEventListener('bulls-eye-moved', handleBullsEyeMoved)
    window.removeEventListener('scene-width-changed', renderAllCDivs)
    window.removeEventListener('resize', renderAllCDivs)
    window.removeEventListener('scene-plane-ready', handleScenePlaneReady)
    window.removeEventListener('parallax-force-refresh', handleParallaxForceRefresh)
  }
  
  // Service availability checks
  const checkServices = () => {
    return {
      'bullsEye service': !!bullsEye,
      'focalPoint service': !!focalPoint,
      'debugFunctions service': !!debugFunctions,
      'bullsEye ready': bullsEye?.isReady?.() || false
    }
  }
  
  // Initialization
  const initialize = () => {
    setupEventListeners()
    isInitialized.value = true
    // Initial parallax run when scene is ready (may be no-op if scene not ready yet)
    requestAnimationFrame(() => refreshAllParallaxTransforms())

    // Make functions available globally for backwards compatibility
    window.getBullsEyePosition = getBullsEyePosition
    window.getFocalPointPosition = getFocalPointPosition
    window.getViewportOrigin = getViewportOrigin
    // NOTE: Do NOT assign renderAllCDivs to window to avoid circular reference
  }

  const destroy = () => {
    removeEventListeners()
    isInitialized.value = false
    renderCount.value = 0
  }
  
  // Lifecycle hooks
  onMounted(() => {
    initialize()
  })
  
  onUnmounted(() => {
    destroy()
  })
  
  // Performance stats
  const stats = computed(() => ({
    initialized: isInitialized.value,
    renderCount: renderCount.value,
    lastRenderTime: lastRenderTime.value,
    averageRenderTime: renderCount.value > 0 ? lastRenderTime.value : 0,
    serviceAvailability: {
      bullsEye: !!bullsEye,
      focalPoint: !!focalPoint,
      debugFunctions: !!debugFunctions
    }
  }))
  
  return {
    // State
    isInitialized,
    stats,
    
    // Position getters (using injected services)
    getBullsEyePosition,
    getFocalPointPosition,
    getViewportOrigin,
    
    // Core functions
    renderAllCDivs,
    initialize,
    destroy,
    checkServices,
    
    // Service access
    bullsEye,
    focalPoint,
    debugFunctions
  }
}
