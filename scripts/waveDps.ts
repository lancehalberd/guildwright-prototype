// Wave DPS review (Chris, v412): each encounter's combined monster DPS (pre-mitigation, every hit
// landing, no modifiers) and the pacing rules: DPS only falls going from an uncommon into a common;
// an uncommon is at most ~1.5x the common before it; the boss is at most ~1.5x the uncommon before it.
// npx tsx scripts/waveDps.ts [quest name]   (no name: every quest, flags only)
import {questOrder, quests, monsters} from '../src/data/quests';
import {getMonsterStats} from '../src/engine/runner';
import {kitHit, monsterKit, nextAbility} from '../src/engine/abilities';
import type {QuestDef} from '../src/engine/types';
export function monsterDps(quest: QuestDef, i: number, key: string): number {
    const s = getMonsterStats(quest, i, key, []);
    const kit = monsterKit(key)!;
    let ready: number[] | undefined, bt = 0, total = 0;
    for (let t = 0; t < 1200; t++) {
        const r = nextAbility(kit, ready, bt); ready = r.ready; bt = r.basicTurn;
        const k = kit[r.index];
        total += s.damage * s.baseShare * kitHit(k) * (k.damage ?? 1) * (k.hits ?? 1);
    }
    return total / 1200 * s.attacksPerSecond;
}
const only = process.argv[2];
for (const qk of questOrder) {
    const quest = quests[qk];
    if (quest.endless || (only && quest.name !== only)) continue;
    const enc = quest.encounters.map((e, i) => ({tier: e.tier, dps: e.monsters.reduce((a, m) => a + monsterDps(quest, i, m), 0), names: e.monsters.map(m => monsters[m].name).join(' + ')}));
    const flags: string[] = [];
    enc.forEach((e, i) => {
        if (i === 0) return;
        const prev = enc[i - 1];
        if (e.dps < prev.dps * 0.98 && !(prev.tier === 'U' && e.tier === 'C')) flags.push(`#${i + 1} ${e.tier} drops ${prev.dps.toFixed(0)} -> ${e.dps.toFixed(0)} (${(e.dps / prev.dps).toFixed(2)}x) after ${prev.tier}`);
        if (e.tier === 'U') {
            let j = i - 1; while (j >= 0 && enc[j].tier !== 'C') j--;
            if (j >= 0 && e.dps > enc[j].dps * 1.55) flags.push(`#${i + 1} U is ${(e.dps / enc[j].dps).toFixed(2)}x common #${j + 1} (${enc[j].dps.toFixed(0)} -> ${e.dps.toFixed(0)})`);
        }
        if (i === enc.length - 1 && e.tier !== 'C' && e.tier !== 'U') {
            let j = i - 1; while (j >= 0 && enc[j].tier !== 'U') j--;
            if (j >= 0 && e.dps > enc[j].dps * 1.55) flags.push(`#${i + 1} boss is ${(e.dps / enc[j].dps).toFixed(2)}x uncommon #${j + 1} (${enc[j].dps.toFixed(0)} -> ${e.dps.toFixed(0)})`);
        }
    });
    console.log(`\n${quest.name}: ${enc.map((e, i) => `${i + 1}${e.tier} ${e.dps.toFixed(0)}`).join(', ')}`);
    if (only) enc.forEach((e, i) => console.log(`  ${i + 1} ${e.tier} ${e.dps.toFixed(0).padStart(6)}  ${e.names}`));
    for (const f of flags) console.log('  ! ' + f);
}
