// Each quest boss's biggest single use, at its encounter, as a multiple of the plain-attack hit.
import {questOrder, quests, monsters} from '../src/data/quests';
import {getMonsterStats} from '../src/engine/runner';
import {kitHit, monsterKit} from '../src/engine/abilities';
for (const q of questOrder) {
    const quest = quests[q];
    const i = quest.encounters.length - 1;
    const enc = quest.encounters[i];
    if (enc?.tier !== 'R') continue;
    const key = enc.monsters[0];
    const s = getMonsterStats(quest, i, key, []);
    const kit = monsterKit(key)!;
    const uses = kit.filter(k => kitHit(k) > 0).map(k => ({name: k.name, spell: k.spell, every: k.every, hit: s.damage * s.baseShare * kitHit(k) * (k.damage ?? 1), hits: k.hits ?? 1}));
    const basic = uses.filter(u => kit.find(k => k.name === u.name)!.basic).map(u => u.hit);
    const big = uses.sort((a, b) => b.hit * b.hits - a.hit * a.hits)[0];
    // Damage per second over a full cycle of turns, for comparison.
    console.log(`${quest.name.padEnd(22)} ${monsters[key].name.padEnd(20)} lv ${quest.levelBand?.join('-')}  base ${s.damage.toFixed(0).padStart(5)}  acc ${s.accuracy.toFixed(0).padStart(4)}  aps ${s.attacksPerSecond.toFixed(2)}  biggest: ${big.name}${big.spell ? ' (spell)' : ''} every ${big.every} = ${big.hit.toFixed(0)} (${(big.hit / s.damage).toFixed(2)}x base)  basics ${basic.map(b => (b / s.damage).toFixed(2)).join('/')}`);
}
