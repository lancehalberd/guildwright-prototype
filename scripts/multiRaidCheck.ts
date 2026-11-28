// Runs two or three raids at once from one save and checks they stay apart: no hero in two
// attempts, each attempt's heroes are assigned to its own raid, every attempt ends, and everyone
// goes back to their quest afterward.
import {heroRaid, raidState, setRaidRoster, startRaid, drainRaidEvents} from '../src/engine/raids';
import {raidList} from '../src/data/raids';
import {assignQuest, tick} from '../src/engine/runner';
import type {GameState} from '../src/engine/types';
declare const process: {argv: string[]};
// @ts-ignore node module
import {readFileSync} from 'node:fs';
const state: GameState = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const heroes = state.adventurers;
for (const def of raidList) { for (const q of def.unlock) if (!state.achievements.includes('clear-' + q)) state.achievements.push('clear-' + q); raidState(state, def.key).kills ||= 1; }
for (const a of heroes) assignQuest(state, a, 'brambleRoad');
for (let i = 0; i < 50; i++) tick(state);
const plan: [string, number[]][] = [['gloamjaw', [0]], ['maelstrom', [1, 2]], ['riftmaw', [3]]];
for (const [key, idx] of plan) {
    const rs = raidState(state, key); delete rs.cooldownUntil; delete rs.attempt;
    setRaidRoster(state, key, idx.map(i => heroes[i].id));
}
// A hero already on one roster can't be taken mid-attempt by another.
for (const [key] of plan) console.log('start', key, startRaid(state, key) ?? 'ok', 'party', raidState(state, key).party.map(id => heroes.find(a => a.id === id)!.name).join(','));
setRaidRoster(state, 'gloamjaw', [heroes[1].id]);
console.log('gloamjaw roster after trying to steal Maelstrom hero:', raidState(state, 'gloamjaw').party.map(id => heroes.find(a => a.id === id)!.name).join(','));
let problems = 0, t = 0;
const ended: Record<string, string> = {};
for (; t < 40000; t++) {
    tick(state);
    for (const e of drainRaidEvents()) if (e.kind === 'kill' || e.kind === 'timeout') ended[e.raid] ??= `${e.kind} at ${(t / 10).toFixed(0)}s`;
    const seen = new Map<string, string>();
    for (const def of raidList) {
        const a = state.raids?.[def.key]?.attempt;
        if (!a) continue;
        for (const id of [...a.line, ...a.queue, ...a.down]) {
            if (seen.has(id)) { problems++; if (problems < 5) console.log('hero in two raids', id, seen.get(id), def.key); }
            seen.set(id, def.key);
            const h = heroes.find(x => x.id === id)!;
            if (h.assignment?.questKey !== 'raid-' + def.key && heroRaid(state, id)?.def.key !== def.key) { problems++; if (problems < 5) console.log('wrong assignment', h.name, h.assignment?.questKey, def.key); }
        }
    }
    if (plan.every(([k]) => !state.raids?.[k]?.attempt) && t > 50) break;
}
console.log('stopped after', (t / 10).toFixed(0), 's; problems', problems);
console.log('events', JSON.stringify(ended));
console.log('after', heroes.map(a => `${a.name}: ${a.assignment?.questKey} ${a.activity.kind}`).join(' | '));
