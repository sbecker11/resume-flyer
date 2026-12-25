/**
 * Horizontal spread of scene cards.
 *
 * A card's place across the scene is stored once, as `spread` in [-1, 1] (left edge to right
 * edge of the usable width), and never changes: the scene is static. The projection turns it
 * into pixels for the current scene width, so cards fill the view after the divider moves or
 * a phone turns, and stay inside the view at rest and while the parallax shifts them.
 *
 * All x values here are relative to the left edge of the scene view.
 */

export const SPREAD_ATTR = 'data-spread';

const EDGE_MARGIN = 8;
/** Month labels of the date ruler, left uncovered when there is room for it. */
const RULER_WIDTH = 56;
const RULER_MIN_SCENE_WIDTH = 600;

/** Height of a biz card's name, role and dates: the part worth keeping uncovered. */
const BIZ_HEADER_HEIGHT = 110;
const HEADER_OVERLAP_WEIGHT = 4;

/** Biz cards gather around the center: each one's preferred place is random within this spread. */
const BIZ_HOME_SPREAD = 0.4;
/** Overlap cost (see bizOverlapCost) that a biz card accepts to stay 1px closer to its preferred place. */
const BIZ_HOME_PULL = 600;
/** Furthest a biz card may go from the center. The edges are for skill cards. */
const BIZ_MAX_SPREAD = 0.7;

const BIZ_CANDIDATES = 25;
const BIZ_PASSES = 4;
const SKILL_CANDIDATES = 40;
/** How much further away (px) a free spot may be before covering a biz card's header is better. */
const SKILL_ON_HEADER_PENALTY = 45;

/** Range for a card's center so that the whole card is in view; collapses to the middle if it cannot fit. */
export function centerRange(cardWidth, sceneWidth) {
    const left = sceneWidth >= RULER_MIN_SCENE_WIDTH ? RULER_WIDTH : EDGE_MARGIN;
    const min = left + cardWidth / 2;
    const max = sceneWidth - EDGE_MARGIN - cardWidth / 2;
    if (max >= min) return { min, max };
    const middle = (left + sceneWidth - EDGE_MARGIN) / 2;
    return { min: middle, max: middle };
}

/** Resting center of a card. */
export function restCenterX(spread, cardWidth, sceneWidth) {
    const { min, max } = centerRange(cardWidth, sceneWidth);
    return min + ((spread + 1) / 2) * (max - min);
}

/**
 * Center of a card shifted by the parallax `displacement`. A card moves by the share of it that
 * its remaining room allows, so it never crosses an edge and cards keep their left-to-right order.
 */
export function projectCenterX(spread, cardWidth, sceneWidth, displacement) {
    const { min, max } = centerRange(cardWidth, sceneWidth);
    const halfRange = (max - min) / 2;
    const rest = restCenterX(spread, cardWidth, sceneWidth);
    if (halfRange === 0) return rest;
    const shift = Math.max(-halfRange, Math.min(halfRange, displacement));
    const room = shift > 0 ? max - rest : rest - min;
    return rest + shift * (room / halfRange);
}

function overlap(aStart, aEnd, bStart, bEnd) {
    return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
}

function bizOverlapCost(a, ax, b, bx) {
    const dx = overlap(ax - a.width / 2, ax + a.width / 2, bx - b.width / 2, bx + b.width / 2);
    if (dx === 0) return 0;
    const body = overlap(a.top, a.top + a.height, b.top, b.top + b.height);
    const headers =
        overlap(a.top, a.top + BIZ_HEADER_HEIGHT, b.top, b.top + b.height) +
        overlap(b.top, b.top + BIZ_HEADER_HEIGHT, a.top, a.top + a.height);
    return dx * (body + HEADER_OVERLAP_WEIGHT * headers);
}

/**
 * Spread for each biz card: near the center, and further out only as far as it takes to keep
 * jobs that overlap in time readable next to each other.
 * @param {Array<{ top: number, height: number, width: number }>} cards
 * @param {number} sceneWidth
 * @returns {number[]}
 */
export function chooseBizSpreads(cards, sceneWidth, random = Math.random) {
    // Two random numbers averaged: places close to the center are the most common.
    const homes = cards.map((card) =>
        restCenterX((random() + random() - 1) * BIZ_HOME_SPREAD, card.width, sceneWidth));
    const spreads = [];
    for (let pass = 0; pass < BIZ_PASSES; pass++) {
        cards.forEach((card, i) => {
            let best = null;
            for (let c = 0; c < BIZ_CANDIDATES; c++) {
                const spread = BIZ_MAX_SPREAD * (-1 + (2 * (c + random())) / BIZ_CANDIDATES);
                const x = restCenterX(spread, card.width, sceneWidth);
                let cost = BIZ_HOME_PULL * Math.abs(x - homes[i]);
                cards.forEach((other, j) => {
                    if (j === i || spreads[j] === undefined) return;
                    cost += bizOverlapCost(card, x, other, restCenterX(spreads[j], other.width, sceneWidth));
                });
                if (best === null || cost < best.cost) best = { cost, spread };
            }
            spreads[i] = best.spread;
        });
    }
    return spreads;
}

/**
 * Place for the next skill card: of several random spots, the one furthest from the skill cards
 * already placed, preferring spots that leave biz card headers readable.
 * @param {{
 *   placed: Array<{ x: number, y: number }>,
 *   bizCards: Array<{ top: number, height: number, width: number, spread: number }>,
 *   width: number, height: number, minCenterY: number, maxCenterY: number, sceneWidth: number,
 * }} options
 * @returns {{ spread: number, x: number, y: number }} spread, and the card's center
 */
export function chooseSkillSpot({ placed, bizCards, width, height, minCenterY, maxCenterY, sceneWidth }, random = Math.random) {
    let best = null;
    for (let c = 0; c < SKILL_CANDIDATES; c++) {
        const spread = random() * 2 - 1;
        const x = restCenterX(spread, width, sceneWidth);
        const y = minCenterY + random() * (maxCenterY - minCenterY);
        let score = Infinity;
        for (const p of placed) score = Math.min(score, Math.hypot(x - p.x, y - p.y));
        if (score === Infinity) score = sceneWidth;
        const coversHeader = bizCards.some((biz) => {
            const bizX = restCenterX(biz.spread, biz.width, sceneWidth);
            return overlap(x - width / 2, x + width / 2, bizX - biz.width / 2, bizX + biz.width / 2) > 0
                && overlap(y - height / 2, y + height / 2, biz.top, biz.top + BIZ_HEADER_HEIGHT) > 0;
        });
        if (coversHeader) score -= SKILL_ON_HEADER_PENALTY;
        if (best === null || score > best.score) best = { score, spread, x, y };
    }
    return { spread: best.spread, x: best.x, y: best.y };
}
