// Writes a save with three geared heroes and Gloamjaw unlocked, for testing the raid UI in a browser.
import {raids} from '../src/data/raids';
import {rollUnique} from '../src/engine/uniques';
import {archetypes, buildKit, stages} from './kitBuilder';
import {setup} from './simSetup';
import type {GameState} from '../src/engine/types';
declare const process: {argv: string[]};
const def = raids[process.argv[2] ?? 'gloamjaw'];
const stage = stages.find(s => s.name === 'Coast late')!;
let state: GameState | undefined;
(def.party > 3 ? [0, 10, 6, 3] : [0, 10, 6]).forEach((k, i) => {
    const arch = archetypes[k];
    const one = setup(24, buildKit(arch, stage, true), arch.classKey);
    const hero = one.adventurers[0];
    hero.id = 'h' + i; hero.name = ['Asha', 'Bram', 'Cyra', 'Dov'][i];
    for (const item of one.craftedItems) item.id = `h${i}-${item.id}`;
    for (const ref of Object.values(hero.equipment)) if (ref?.kind === 'crafted') ref.id = `h${i}-${ref.id}`;
    if (!state) state = one; else { state.adventurers.push(hero); state.craftedItems.push(...one.craftedItems); state.guild = one.guild; }
});
state = state!;
for (const k of def.unlock) if (!state.achievements.includes('clear-' + k)) state.achievements.push('clear-' + k);
if (def.after) state.raids = {[def.after]: {party: [], queue: [], best: 1, steps: 10, kills: 1}};
for (const a of state.adventurers) { a.assignment = null; a.activity = {kind: 'idle'}; }
state.craftedItems.push(rollUnique(state, 'gloamfang'), rollUnique(state, 'burrowerCarapace'));
console.log(JSON.stringify(state));
