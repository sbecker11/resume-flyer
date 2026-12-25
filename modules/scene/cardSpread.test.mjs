import { describe, expect, it } from 'vitest';
import { centerRange, chooseBizSpreads, chooseSkillSpot, projectCenterX, restCenterX } from './cardSpread.mjs';

/** Small seeded generator, so placement tests give the same answer every run. */
function seeded(seed = 1) {
    let s = seed;
    return () => {
        s = (s * 16807) % 2147483647;
        return s / 2147483647;
    };
}

describe('projection', () => {
    it.each([[402, 224], [402, 106], [874, 224], [706, 106]])(
        'fills a %ipx scene with a %ipx card without crossing an edge, whatever the parallax',
        (sceneWidth, cardWidth) => {
            const { min, max } = centerRange(cardWidth, sceneWidth);
            expect(min - cardWidth / 2).toBeGreaterThanOrEqual(0);
            expect(max + cardWidth / 2).toBeLessThanOrEqual(sceneWidth);
            expect(restCenterX(-1, cardWidth, sceneWidth)).toBeCloseTo(min);
            expect(restCenterX(1, cardWidth, sceneWidth)).toBeCloseTo(max);
            for (const spread of [-1, -0.4, 0, 0.7, 1]) {
                for (const shift of [-5000, -120, 0, 120, 5000]) {
                    const x = projectCenterX(spread, cardWidth, sceneWidth, shift);
                    expect(x).toBeGreaterThanOrEqual(min - 1e-6);
                    expect(x).toBeLessThanOrEqual(max + 1e-6);
                }
            }
        }
    );

    it('moves a centered card by the full parallax and keeps cards in order', () => {
        const rest = restCenterX(0, 100, 800);
        expect(projectCenterX(0, 100, 800, 90)).toBeCloseTo(rest + 90);
        expect(projectCenterX(0, 100, 800, -90)).toBeCloseTo(rest - 90);
        const xs = [-1, -0.5, 0, 0.5, 1].map((s) => projectCenterX(s, 100, 800, 150));
        expect(xs).toEqual([...xs].sort((a, b) => a - b));
        expect(projectCenterX(0, 100, 800, 0)).toBeCloseTo(rest);
    });

    it('centers a card that is wider than the scene', () => {
        expect(projectCenterX(1, 500, 300, 80)).toBeCloseTo(150);
    });
});

describe('chooseBizSpreads', () => {
    it('sets jobs of the same period apart, without sending them to the edges', () => {
        const cards = [0, 1, 2].map(() => ({ top: 100, height: 400, width: 200 }));
        const spreads = chooseBizSpreads(cards, 900, seeded());
        expect(Math.max(...spreads.map(Math.abs))).toBeLessThanOrEqual(0.7);
        const xs = spreads.map((s) => restCenterX(s, 200, 900)).sort((a, b) => a - b);
        expect(xs[1] - xs[0]).toBeGreaterThan(100);
        expect(xs[2] - xs[1]).toBeGreaterThan(100);
    });

    it('keeps jobs with nothing beside them near the center, but not all at it', () => {
        const cards = Array.from({ length: 30 }, (_, i) => ({ top: i * 500, height: 300, width: 200 }));
        const spreads = chooseBizSpreads(cards, 900, seeded(5));
        expect(Math.max(...spreads.map(Math.abs))).toBeLessThan(0.45);
        expect(spreads.some((s) => s < -0.1)).toBe(true);
        expect(spreads.some((s) => s > 0.1)).toBe(true);
    });
});

describe('chooseSkillSpot', () => {
    it('covers the whole width without crowding', () => {
        const random = seeded(7);
        const placed = [];
        for (let i = 0; i < 60; i++) {
            placed.push(chooseSkillSpot({
                placed, bizCards: [], width: 106, height: 80, minCenterY: 0, maxCenterY: 2000, sceneWidth: 800,
            }, random));
        }
        const xs = placed.map((p) => p.x);
        const { min, max } = centerRange(106, 800);
        expect(Math.min(...xs)).toBeLessThan(min + 40);
        expect(Math.max(...xs)).toBeGreaterThan(max - 40);
        const nearest = placed.map((p, i) => Math.min(...placed.filter((_, j) => j !== i).map((q) => Math.hypot(p.x - q.x, p.y - q.y))));
        expect(Math.min(...nearest)).toBeGreaterThan(60);
    });

    it('prefers a spot that leaves a biz card header uncovered', () => {
        const random = seeded(3);
        const biz = { top: 0, height: 400, width: 300, spread: -1 };
        const covered = Array.from({ length: 20 }, () => chooseSkillSpot({
            placed: [], bizCards: [biz], width: 100, height: 80, minCenterY: 40, maxCenterY: 60, sceneWidth: 900,
        }, random)).filter((p) => p.x - 50 < restCenterX(-1, 300, 900) + 150);
        expect(covered).toHaveLength(0);
    });
});
