// The troll's boulder, spiral and area-denial novas: bullet counts and speeds over a fight.
import {createNewGame, createAdventurer} from '../src/engine/state';
import {invalidateStats} from '../src/engine/stats';
import {createArena, stepArena} from '../src/action/sim';
import {quests} from '../src/data/quests';
const state = createNewGame();
invalidateStats();
const hero = createAdventurer(state, 'Bram', 'warrior');
hero.level = 10;
invalidateStats();
const q = quests.brambleRoad;
const arena = createArena(state, hero, 'brambleRoad', q.encounters.length - 1, {seed: 3});
arena.hero.hp = 1e9; (arena.hero as any).maxHp = 1e9;
let maxResting = 0, maxBullets = 0, boulders = 0, sawStop = false;
const seen = new Set<object>(), seenB = new Set<object>(); const pats: Record<string, number> = {};
for (let t = 0; t < 30 * 60; t++) {
    stepArena(arena, {moveX: Math.sin(t / 90), moveY: Math.cos(t / 70), aimX: null, aimY: null, fire: false});
    arena.hero.hp = 1e9; if (t === 600 || t === 1200) for (const m of arena.monsters) m.hp = m.hp * 0.6;
    const resting = arena.bullets.filter(b => b.linger !== undefined && !b.decel).length;
    if (resting) sawStop = true;
    maxResting = Math.max(maxResting, resting);
    maxBullets = Math.max(maxBullets, arena.bullets.length);
    for (const b of arena.bullets) if (!seen.has(b)) { seen.add(b); pats[b.attack.pattern] = (pats[b.attack.pattern] ?? 0) + 1; }
    for (const b of arena.bullets) if (b.spiral && !seenB.has(b)) { seenB.add(b); boulders++; }
}
console.log({rage: arena.monsters.map(m => m.rage), pats, boulders, maxBullets, maxResting, sawStop, taken: arena.tally.bulletsTaken, fired: arena.tally.bulletsFired});
