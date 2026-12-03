// Difficulty curve report (Chris, v413): each encounter's DPS and life (alive-time weighted, summons
// and shards included) against its targets from the quest's curve (data/quests.ts encounterTargets).
// Bands: DPS 0.8 to 1.2x target, life 0.75 to 1.35x, DPS x life 0.8 to 1.25x, and DPS only drops
// going from an uncommon into a common (and does drop there). A report, not a check.
// npx tsx scripts/difficultyCurve.ts [--json out.json]
import {writeFileSync} from 'node:fs';
import {questOrder, quests, monsters, encounterTargets} from '../src/data/quests';
import {getMonsterStats} from '../src/engine/runner';
import {kitHit, monsterKit, nextAbility} from '../src/engine/abilities';
import type {QuestDef} from '../src/engine/types';

// The reference hero is hit by an attack's first hit this often (the engine's CURVE_HIT); chained
// hits follow the real rule. Spells land once.
export const REF_HIT = 0.8;
const chainHits = (() => { let p = 1, sum = 0; for (let n = 1; n < 20; n++) { p *= REF_HIT / n; sum += p; } return sum; })();
export function monsterDps(quest: QuestDef, i: number, key: string): number {
    const s = getMonsterStats(quest, i, key, []);
    const kit = monsterKit(key)!;
    let ready: number[] | undefined, bt = 0, total = 0;
    for (let t = 0; t < 1200; t++) {
        const r = nextAbility(kit, ready, bt); ready = r.ready; bt = r.basicTurn;
        const k = kit[r.index];
        total += s.damage * s.baseShare * kitHit(k) * (k.damage ?? 1) * (k.hits ?? 1) * (k.spell ? 1 : chainHits);
    }
    return total / 1200 * s.attacksPerSecond;
}
// The fight as the hero sees it: they hit the front monster until it falls, and summons and shatter
// shards join in front at their summoner's life thresholds. Time is measured in hero damage dealt, so
// a monster's share of the fight is how much of that damage went in while it was alive. Average DPS
// weights each monster's DPS by that share; toughness is all the life the hero cut through, adds
// included. (Cleave and other multi-target damage are left out.)
export function simulate(quest: QuestDef, i: number, lineup: string[]) {
    type Unit = {key: string, hp: number, max: number, born: number, died?: number, done: number};
    const make = (key: string, mult = 1, born = 0): Unit => { const hp = getMonsterStats(quest, i, key, []).hp * mult; return {key, hp, max: hp, born, done: 0}; };
    const all: Unit[] = lineup.map(k => make(k));
    let line = [...all], work = 0;
    for (let guard = 0; line.length && guard < 1000; guard++) {
        const front = line[0];
        const def = monsters[front.key];
        const summon = def?.summon, shatter = def?.shatter;
        // The next threshold this monster crosses, as life left.
        const nextAt = Math.max(summon?.at[front.done] ?? -1, shatter?.at[front.done] ?? -1);
        const stop = nextAt > 0 ? nextAt * front.max : 0;
        work += front.hp - stop;
        front.hp = stop;
        if (stop > 0) {
            front.done++;
            const adds = summon && summon.at.includes(nextAt) ? Array.from({length: summon.count}, () => make(summon.monster, summon.hp ?? 1, work))
                : Array.from({length: shatter!.count}, () => make(shatter!.shard, 1, work));
            all.push(...adds);
            line = [...adds, ...line];
            continue;
        }
        front.died = work;
        line.shift();
    }
    const total = Math.max(1e-9, work);
    const units = all.map(u => ({key: u.key, share: ((u.died ?? total) - u.born) / total, dps: monsterDps(quest, i, u.key), added: !lineup.includes(u.key) || u.born > 0}));
    return {dps: units.reduce((a, u) => a + u.dps * u.share, 0), life: total, fullDps: units.filter(u => !u.added).reduce((a, u) => a + u.dps, 0), adds: units.filter(u => u.added).length};
}
export function measure(quest: QuestDef) {
    return quest.encounters.map((e, i) => ({tier: e.tier, names: e.monsters.map(m => monsters[m].name), ...simulate(quest, i, e.monsters)}));
}

const rows = [];
for (const qk of questOrder) {
    const quest = quests[qk];
    if (quest.endless) continue;
    const cur = measure(quest);
    rows.push({quest: quest.name, encounters: cur.map((c, i) => { const t = encounterTargets(quest, i); return {...c, dpsTarget: t.dps, lifeTarget: t.life}; })});
}
const jsonAt = process.argv.indexOf('--json');
if (jsonAt > 0) writeFileSync(process.argv[jsonAt + 1], JSON.stringify(rows));
for (const r of rows) {
    console.log(`\n${r.quest}`);
    console.log('  DPS  ' + r.encounters.map((e, i) => `${i + 1}${e.tier} ${(e.dps / e.dpsTarget).toFixed(2)}`).join('  '));
    console.log('  Life ' + r.encounters.map((e, i) => `${i + 1}${e.tier} ${(e.life / e.lifeTarget).toFixed(2)}`).join('  '));
    const warn = r.encounters.map((e, i) => { const d = e.dps / e.dpsTarget, l = e.life / e.lifeTarget; return d > 1.2 || d < 0.8 || l < 0.75 || l > 1.35 || d * l < 0.8 || d * l > 1.25 ? `${i + 1}${e.tier} (DPS ${d.toFixed(2)}, life ${l.toFixed(2)}, both ${(d * l).toFixed(2)})` : ''; }).filter(Boolean);
    if (warn.length) console.log('  Outside the bands: ' + warn.join(', '));
    // Pacing (Chris): DPS only drops going from an uncommon into a common, and does drop there.
    const pace = r.encounters.map((e, i) => { if (!i) return ''; const p = r.encounters[i - 1], uToC = p.tier === 'U' && e.tier === 'C'; return (uToC ? e.dps >= p.dps : e.dps < p.dps) ? `${i}${p.tier} ${p.dps.toFixed(0)} -> ${i + 1}${e.tier} ${e.dps.toFixed(0)}` : ''; }).filter(Boolean);
    if (pace.length) console.log('  Pacing: ' + pace.join(', '));
}
