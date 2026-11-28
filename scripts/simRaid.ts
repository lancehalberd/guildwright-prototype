// Raid balance check: a roster of heroes with kitBuilder gear against a raid, reporting how much of
// the boss's life they take before the time limit (or when it dies).
// Usage: tsx scripts/simRaid.ts raid "Stage name" level count [archetype indexes, comma separated]
import {raids} from '../src/data/raids';
import {tick, TICK_SECONDS} from '../src/engine/runner';
import {raidBoss, raidBossStats, setRaidRoster, startRaid, drainRaidEvents} from '../src/engine/raids';
import {getAdventurerStats, invalidateStats} from '../src/engine/stats';
import {archetypes, buildKit, stages} from './kitBuilder';
import {setup} from './simSetup';
import type {GameState} from '../src/engine/types';
declare const process: {argv: string[]};
const [raidKey = 'gloamjaw', stageName = 'Mines late', lvl = '17', count = '3', picks = '0,10,6'] = process.argv.slice(2);
const def = raids[raidKey];
const stage = stages.find(s => s.name === stageName)!;
const kinds = picks.split(',').map(Number);
let state: GameState | undefined;
for (let i = 0; i < Number(count); i++) {
    const arch = archetypes[kinds[i % kinds.length]];
    const one = setup(Number(lvl), buildKit(arch, stage, true), arch.classKey);
    const hero = one.adventurers[0];
    hero.id = 'h' + i; hero.name = arch.name.split(',')[0] + i;
    for (const item of one.craftedItems) item.id = `h${i}-${item.id}`;
    for (const ref of Object.values(hero.equipment)) if (ref?.kind === 'crafted') ref.id = `h${i}-${ref.id}`;
    if (!state) state = one;
    else { state.adventurers.push(hero); state.craftedItems.push(...one.craftedItems); state.guild = one.guild; }
}
state = state!;
for (const k of def.unlock) state.achievements.push('clear-' + k);
if (def.after) state.raids = {[def.after]: {party: [], queue: [], best: 1, steps: 9, kills: 1}};
for (const a of state.adventurers) { a.xp = -1e12; a.assignment = null; a.activity = {kind: 'idle'}; }
invalidateStats();
const bs = raidBossStats(def);
console.log(`${def.name}: hp ${Math.round(bs.hp)}, hit ${bs.damage.toFixed(0)}, aps ${bs.attacksPerSecond}, armor ${Math.round(bs.armor)}, eva ${Math.round(bs.evasion)}, acc ${Math.round(bs.accuracy)}`);
for (const a of state.adventurers) {
    const st = getAdventurerStats(state, a);
    console.log(`  ${a.name} L${lvl}: hp ${Math.round(st.maxHealth)} ward ${Math.round(st.maxWard)}, dps ${(st.damagePerHit * st.attacksPerSecond).toFixed(0)}, armor ${Math.round(st.armor)}, eva ${Math.round(st.evasion)}, block ${(st.blockChance * 100).toFixed(0)}%`);
}
setRaidRoster(state, raidKey, state.adventurers.map(a => a.id));
let seed = 7; const rng = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
startRaid(state, raidKey, rng);
const rs = state.raids![raidKey];
let t = 0, defeats = 0, prevDown = 0;
const fightTime: Record<string, number> = {};
while (rs.attempt && t < def.timeLimit + 5) {
    tick(state, rng, 1);
    t += TICK_SECONDS;
    const at = rs.attempt;
    if (!at) break;
    if (at.down.length > prevDown) defeats += at.down.length - prevDown;
    prevDown = at.down.length;
    for (const id of at.line) fightTime[id] = (fightTime[id] ?? 0) + TICK_SECONDS;
    if (Math.floor(t / 120) !== Math.floor((t - TICK_SECONDS) / 120)) {
        const b = raidBoss(at, def);
        console.log(`  ${Math.floor(t)}s boss ${b ? (100 * b.hp / b.maxHp).toFixed(1) : 0}%  fighting ${at.line.length} queued ${at.queue.length} down ${at.down.length}`);
    }
}
console.log(`ended ${t.toFixed(0)}s: best ${(100 * rs.best).toFixed(1)}%, kills ${rs.kills}, defeats ${defeats}, fame ${state.fame - 1e6}, fighting uptime ${(Object.values(fightTime).reduce((a, b) => a + b, 0) / t / def.party * 100).toFixed(0)}%`);
console.log('  ' + drainRaidEvents().filter(e => e.kind !== 'fame').map(e => e.kind + (e.item ? ' ' + e.item.name + ' ' + JSON.stringify(e.item.rolls) + ' ' + e.item.decorations.join('+') : '')).join(', '));
