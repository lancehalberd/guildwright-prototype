// Checks heroes' life after a raid retreat: starts Maelstrom with three heroes (two on a quest
// before), runs a while, retreats, then reports life over the next seconds.
import {quests} from '../src/data/quests';
import {abandonRaid, setRaidRoster, startRaid} from '../src/engine/raids';
import {assignQuest, tick} from '../src/engine/runner';
import {getCachedStats} from '../src/engine/stats';
import type {GameState} from '../src/engine/types';
declare const process: {argv: string[]};
// @ts-ignore node module
import {readFileSync} from 'node:fs';
const state: GameState = JSON.parse(readFileSync(process.argv[2], 'utf8'));
for (const a of state.adventurers) { a.autoRecover = 1; assignQuest(state, a, 'brambleRoad'); }
for (let i = 0; i < 200; i++) tick(state);
const show = (label: string) => console.log(label, state.adventurers.map(a => `${a.name} ${Math.round(a.hp)}/${getCachedStats(state, a).maxHealth} ${a.activity.kind}${a.activity.kind === 'resting' ? ' ' + a.activity.questKey + ' ' + a.activity.remaining.toFixed(1) : ''} run=${a.run?.questKey} gold=${a.run?.gold}`).join(' | '));
show('on quest');
setRaidRoster(state, 'maelstrom', state.adventurers.map(a => a.id));
console.log(startRaid(state, 'maelstrom'));
for (let i = 0; i < 100; i++) tick(state);
// One hero down mid-rest, most of the way back.
const down = state.adventurers[2];
const at = state.raids!.maelstrom.attempt!;
at.queue = at.queue.filter(x => x !== down.id); at.down.push(down.id);
down.hp = getCachedStats(state, down).maxHealth * 0.8; down.activity = {kind: 'resting', questKey: 'raid-maelstrom', remaining: 3, defeated: true};
show('in raid');
abandonRaid(state, 'maelstrom');
show('retreated');
for (let i = 0; i < 10; i++) tick(state);
show('+1s');
for (let i = 0; i < 40; i++) tick(state);
show('+5s');
void quests;
