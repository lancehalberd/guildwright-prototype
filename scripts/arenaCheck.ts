// Headless check of the phase 1 arena (src/action/sim.ts): a level 1 starter of each tier-0 class
// against Bramble Road room 1, driven by a simple bot that circles and fires at the nearest monster.
// usage: npx tsx scripts/arenaCheck.ts [runs=20] [room index=0] [hero level=1] [quest=brambleRoad]
import {createNewGame, createAdventurer} from '../src/engine/state';
import {invalidateStats} from '../src/engine/stats';
import {createArena, nearestMonster, stepArena} from '../src/action/sim';

const runs = Number(process.argv[2] ?? 20);
const room = Number(process.argv[3] ?? 0);
const level = Number(process.argv[4] ?? 1);
const questKey = process.argv[5] ?? 'brambleRoad';
for (const cls of ['warrior', 'ranger', 'priest']) {
    let wins = 0, time = 0, hpLeft = 0;
    let sample = '';
    for (let r = 0; r < runs; r++) {
        const state = createNewGame();
        invalidateStats();
        const hero = createAdventurer(state, 'Bram', cls);
        hero.level = level;
        invalidateStats();
        const arena = createArena(state, hero, questKey, room, {seed: 1000 + r});
        if (r === 0) {
            const ms = Object.entries(arena.monsterStats).map(([k, m]) => `${k} hp ${m.hp.toFixed(1)} acc ${m.accuracy.toFixed(1)} ${m.plan.movement.style} [${m.plan.regular.map(a => `${a.pattern} ${a.bulletDamage.toFixed(1)}`).join('/')} every ${m.plan.regularEvery.toFixed(2)}s; ${m.plan.abilities.map(a => `${a.attack.name} ${a.attack.pattern} ${a.attack.bulletDamage.toFixed(1)} cd ${a.cooldown.toFixed(1)}s`).join(', ')}]`).join('; ');
            sample = `hero hp ${arena.stats.maxHealth} weapons ${arena.strikes.map(s => s.kind).join('+')} aps ${arena.stats.attacksPerSecond.toFixed(2)} armor ${arena.stats.armor.toFixed(1)} eva ${arena.stats.evasion.toFixed(1)} | ${arena.monsters.length} monsters: ${ms}`;
        }
        let t = 0;
        while (arena.result === 'fighting' && t < 180) {
            const target = nearestMonster(arena);
            const h = arena.hero;
            // Keep about 200 units away, circling.
            let mx = 0, my = 0;
            if (target) {
                const dx = target.x - h.x, dy = target.y - h.y, d = Math.hypot(dx, dy) || 1;
                const away = d < 200 ? -1 : d > 260 ? 1 : 0;
                mx = dx / d * away - dy / d * 0.8;
                my = dy / d * away + dx / d * 0.8;
            }
            // Dodge: push away from bullets heading this way and out of zones about to go off.
            for (const b of arena.bullets) {
                const dx = h.x - b.x, dy = h.y - b.y, d = Math.hypot(dx, dy) || 1;
                if (d > 90 || dx * b.vx + dy * b.vy < 0) continue;
                const sp = Math.hypot(b.vx, b.vy) || 1;
                // Sidestep across the bullet's path.
                const side = Math.sign(dx * -b.vy / sp + dy * b.vx / sp) || 1;
                mx += -b.vy / sp * side * 2 * (1 - d / 90); my += b.vx / sp * side * 2 * (1 - d / 90);
            }
            for (const z of arena.hazards) {
                if (z.kind !== 'circle') continue;
                const dx = h.x - z.x, dy = h.y - z.y, d = Math.hypot(dx, dy) || 1;
                if (d < z.radius + 20) { mx += dx / d * 3; my += dy / d * 3; }
            }
            if (h.x < 40) mx = 1; if (h.x > arena.w - 40) mx = -1;
            if (h.y < 40) my = 1; if (h.y > arena.h - 40) my = -1;
            stepArena(arena, {moveX: mx, moveY: my, aimX: target?.x ?? null, aimY: target?.y ?? null, fire: !!target});
            t += 1 / 60;
        }
        if (arena.result === 'won') { wins++; time += t; hpLeft += arena.hero.hp / arena.stats.maxHealth; }
        if (r === 0) console.log(cls, sample, '\n  tally', JSON.stringify(arena.tally), arena.result, t.toFixed(1));
    }
    console.log(`  ${cls}: won ${wins}/${runs}, avg ${(time / Math.max(1, wins)).toFixed(1)} s, avg hp left ${(100 * hpLeft / Math.max(1, wins)).toFixed(0)}%`);
}
