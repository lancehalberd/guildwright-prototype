// Headless check of the phase 1 arena (src/action/sim.ts): a level 1 starter of each tier-0 class
// against Bramble Road room 1, driven by a simple bot that circles and fires at the nearest monster.
// usage: npx tsx scripts/arenaCheck.ts [runs=20] [room index=0] [hero level=1]
import {createNewGame, createAdventurer} from '../src/engine/state';
import {invalidateStats} from '../src/engine/stats';
import {createArena, nearestMonster, stepArena, ARENA_W, ARENA_H} from '../src/action/sim';

const runs = Number(process.argv[2] ?? 20);
const room = Number(process.argv[3] ?? 0);
const level = Number(process.argv[4] ?? 1);
for (const cls of ['warrior', 'ranger', 'priest']) {
    let wins = 0, time = 0, hpLeft = 0;
    let sample = '';
    for (let r = 0; r < runs; r++) {
        const state = createNewGame();
        invalidateStats();
        const hero = createAdventurer(state, 'Bram', cls);
        hero.level = level;
        invalidateStats();
        const arena = createArena(state, hero, 'brambleRoad', room, 1000 + r);
        if (r === 0) {
            const ms = Object.entries(arena.monsterStats).map(([k, m]) => `${k} hp ${m.hp.toFixed(1)} bullet ${m.bulletDamage.toFixed(2)} acc ${m.accuracy.toFixed(1)}`).join('; ');
            sample = `hero hp ${arena.stats.maxHealth} dmg/hit ${arena.stats.damagePerHit.toFixed(1)} aps ${arena.stats.attacksPerSecond.toFixed(2)} armor ${arena.stats.armor.toFixed(1)} eva ${arena.stats.evasion.toFixed(1)} | ${arena.monsters.length} monsters: ${ms}`;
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
            if (h.x < 40) mx = 1; if (h.x > ARENA_W - 40) mx = -1;
            if (h.y < 40) my = 1; if (h.y > ARENA_H - 40) my = -1;
            stepArena(arena, {moveX: mx, moveY: my, aimX: target?.x ?? null, aimY: target?.y ?? null, fire: !!target});
            t += 1 / 60;
        }
        if (arena.result === 'won') { wins++; time += t; hpLeft += arena.hero.hp / arena.stats.maxHealth; }
        if (r === 0) console.log(cls, sample, '\n  tally', JSON.stringify(arena.tally));
    }
    console.log(`  ${cls}: won ${wins}/${runs}, avg ${(time / Math.max(1, wins)).toFixed(1)} s, avg hp left ${(100 * hpLeft / Math.max(1, wins)).toFixed(0)}%`);
}
