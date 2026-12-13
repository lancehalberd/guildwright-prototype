// Headless check of a whole Rift Walk run (src/action/run.ts): a hero of each tier-0 class walks a
// quest from the first room with the dodging bot from arenaCheck, picking up bags and taking doors.
// usage: npx tsx scripts/runCheck.ts [runs=5] [hero level=3] [quest=brambleRoad] [danger=1]
import {createNewGame, createAdventurer} from '../src/engine/state';
import {invalidateStats} from '../src/engine/stats';
import {nearestMonster, WALL, type Arena, type ArenaInput} from '../src/action/sim';
import {createRun, stepRun} from '../src/action/run';

const runs = Number(process.argv[2] ?? 5);
const level = Number(process.argv[3] ?? 3);
const questKey = process.argv[4] ?? 'brambleRoad';
const danger = Number(process.argv[5] ?? 1);

// Kite the nearest monster, sidestep bullets, leave zones; once clear, walk to the bags then the door.
// Next point on a shortest path over a 20-unit grid, avoiding solid rects (with the hero's girth).
const CELL = 20;
function pathStep(arena: Arena, from: {x: number, y: number}, to: {x: number, y: number}): {x: number, y: number} {
    const cols = Math.ceil(arena.w / CELL), rows = Math.ceil(arena.h / CELL);
    const free = (c: number, r: number) => {
        const x = (c + 0.5) * CELL, y = (r + 0.5) * CELL;
        return c >= 0 && r >= 0 && c < cols && r < rows && !arena.solid.some(q => x > q.x - 16 && x < q.x + q.w + 16 && y > q.y - 16 && y < q.y + q.h + 16);
    };
    const cell = (p: {x: number, y: number}) => [Math.min(cols - 1, Math.max(0, Math.floor(p.x / CELL))), Math.min(rows - 1, Math.max(0, Math.floor(p.y / CELL)))];
    const [sc, sr] = cell(from), [gc, gr] = cell(to);
    const prev = new Int32Array(cols * rows).fill(-2);
    const q = [sc + sr * cols];
    prev[q[0]] = -1;
    for (let k = 0; k < q.length; k++) {
        const id = q[k], c = id % cols, r = (id - c) / cols;
        if (c === gc && r === gr) break;
        for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nc = c + dc, nr = r + dr, n = nc + nr * cols;
            if (nc < 0 || nr < 0 || nc >= cols || nr >= rows || prev[n] !== -2) continue;
            if (!free(nc, nr) && !(nc === gc && nr === gr)) continue;
            prev[n] = id; q.push(n);
        }
    }
    let id = gc + gr * cols;
    if (prev[id] === -2) return to;
    // Walk back to the step after the start.
    let next = id;
    while (prev[id] !== -1 && prev[id] !== -2) { next = id; id = prev[id]; }
    if (next === sc + sr * cols) return to;
    const c = next % cols, r = (next - c) / cols;
    return Math.hypot(to.x - from.x, to.y - from.y) < CELL * 1.5 ? to : {x: (c + 0.5) * CELL, y: (r + 0.5) * CELL};
}

export function botInput(arena: Arena, goal?: {x: number, y: number}): ArenaInput {
    const h = arena.hero;
    let mx = 0, my = 0;
    if (goal) {
        // Walk a grid path round the walls.
        const g = pathStep(arena, h, goal);
        const dx = g.x - h.x, dy = g.y - h.y, d = Math.hypot(dx, dy) || 1;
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
    // Keep off the walls: the border and the blocks inside.
    const edge = WALL + 40;
    if (h.x < edge) mx = 1; if (h.x > arena.w - edge) mx = -1;
    if (h.y < edge) my = 1; if (h.y > arena.h - edge) my = -1;
    for (const r of arena.layout.walls) {
        const nx = Math.max(r.x, Math.min(r.x + r.w, h.x)), ny = Math.max(r.y, Math.min(r.y + r.h, h.y));
        const dx = h.x - nx, dy = h.y - ny, d = Math.hypot(dx, dy) || 0.01;
        if (d < 50) { mx += dx / d * 2; my += dy / d * 2; }
    }
    return {moveX: mx, moveY: my, aimX: target?.x ?? null, aimY: target?.y ?? null, fire: !!target};
}

if (process.argv[1]?.includes('runCheck')) {
    for (const cls of ['warrior', 'ranger', 'priest']) {
        let clears = 0, time = 0;
        const reached: (number | string)[] = [];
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
            reached.push(run.room + 1 + (run.result === 'running' ? 's' : ''));
            if (run.result === 'cleared') { clears++; time += run.clock; }
        }
        console.log(`${cls}: cleared ${clears}/${runs}, avg clear ${(time / Math.max(1, clears) / 60).toFixed(1)} min, rooms reached ${reached.join(' ')}`);
    }
}
