// Headless check of a whole Rift Walk run (src/action/run.ts): a hero of each tier-0 class walks a
// quest from the first room with the dodging bot from arenaCheck, picking up bags and taking doors.
// usage: npx tsx scripts/runCheck.ts [runs=5] [hero level=3] [quest=brambleRoad] [danger=1]
import {createNewGame, createAdventurer} from '../src/engine/state';
import {invalidateStats} from '../src/engine/stats';
import {nearestMonster, type Arena, type ArenaInput} from '../src/action/sim';
import {createRun, stepRun} from '../src/action/run';

const runs = Number(process.argv[2] ?? 5);
const level = Number(process.argv[3] ?? 3);
const questKey = process.argv[4] ?? 'brambleRoad';
const danger = Number(process.argv[5] ?? 1);

// Kite the nearest monster, sidestep bullets, leave zones; once clear, walk to the bags then the door.
export function botInput(arena: Arena, goal?: {x: number, y: number}): ArenaInput {
    const h = arena.hero;
    let mx = 0, my = 0;
    if (goal) {
        const dx = goal.x - h.x, dy = goal.y - h.y, d = Math.hypot(dx, dy) || 1;
        return {moveX: dx / d, moveY: dy / d, aimX: null, aimY: null, fire: false};
    }
    const target = nearestMonster(arena);
    if (target) {
        const dx = target.x - h.x, dy = target.y - h.y, d = Math.hypot(dx, dy) || 1;
        const away = d < 200 ? -1 : d > 260 ? 1 : 0;
        mx = dx / d * away - dy / d * 0.8;
        my = dy / d * away + dx / d * 0.8;
    }
    for (const b of arena.bullets) {
        const dx = h.x - b.x, dy = h.y - b.y, d = Math.hypot(dx, dy) || 1;
        if (d > 90 || dx * b.vx + dy * b.vy < 0) continue;
        const sp = Math.hypot(b.vx, b.vy) || 1;
        const side = Math.sign(dx * -b.vy / sp + dy * b.vx / sp) || 1;
        mx += -b.vy / sp * side * 2 * (1 - d / 90); my += b.vx / sp * side * 2 * (1 - d / 90);
    }
    // Step off aim lines and line zones, as a player reading the telegraph would.
    const lines = [...arena.flashes.filter(f => f.kind === 'aim'), ...arena.hazards.filter(z => z.kind === 'line' && z.warn > 0)];
    for (const l of lines) {
        const x2 = l.x2 ?? l.x, y2 = l.y2 ?? l.y;
        const vx = x2 - l.x, vy = y2 - l.y, len2 = vx * vx + vy * vy || 1;
        const t = Math.max(0, Math.min(1, ((h.x - l.x) * vx + (h.y - l.y) * vy) / len2));
        const px = l.x + vx * t, py = l.y + vy * t, d = Math.hypot(h.x - px, h.y - py) || 0.01;
        if (d < 40) { mx += (h.x - px) / d * 3; my += (h.y - py) / d * 3; }
    }
    for (const z of arena.hazards) {
        if (z.kind !== 'circle') continue;
        const dx = h.x - z.x, dy = h.y - z.y, d = Math.hypot(dx, dy) || 1;
        if (d < z.radius + 20) { mx += dx / d * 3; my += dy / d * 3; }
    }
    if (h.x < 40) mx = 1; if (h.x > arena.w - 40) mx = -1;
    if (h.y < 40) my = 1; if (h.y > arena.h - 40) my = -1;
    return {moveX: mx, moveY: my, aimX: target?.x ?? null, aimY: target?.y ?? null, fire: !!target};
}

if (process.argv[1]?.includes('runCheck')) {
    for (const cls of ['warrior', 'ranger', 'priest']) {
        let clears = 0, time = 0;
        const reached: number[] = [];
        for (let r = 0; r < runs; r++) {
            const state = createNewGame();
            invalidateStats();
            const hero = createAdventurer(state, 'Bram', cls);
            hero.level = level;
            invalidateStats();
            const run = createRun(state, hero, questKey, {seed: 500 + r, danger});
            let t = 0;
            while (run.result === 'running' && t < 1800) {
                const a = run.arena;
                const goal = a.result === 'won' ? (run.bags[0] ?? run.door ?? undefined) : undefined;
                stepRun(run, botInput(a, goal ?? undefined));
                t += 1 / 60;
            }
            reached.push(run.room + 1);
            if (run.result === 'cleared') { clears++; time += run.clock; }
        }
        console.log(`${cls}: cleared ${clears}/${runs}, avg clear ${(time / Math.max(1, clears) / 60).toFixed(1)} min, rooms reached ${reached.join(' ')}`);
    }
}
