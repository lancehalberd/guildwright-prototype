// Phase 4 check: area rules and the extra fights after a full clear, with the bot playing.
import {createNewGame, createAdventurer} from '../src/engine/state';
import {invalidateStats} from '../src/engine/stats';
import {createRun, stepRun} from '../src/action/run';
import {botInput} from './runCheck';
import {monsters} from '../src/data/quests';

const questKey = process.argv[2] ?? 'amberHive';
const mods = (process.argv[3] ?? '').split(',').filter(Boolean);
const gear = Number(process.argv[4] ?? 6);
const level = Number(process.argv[5] ?? 40);
for (let r = 0; r < 3; r++) {
    const state = createNewGame();
    invalidateStats();
    const hero = createAdventurer(state, 'Bram', 'warrior');
    hero.level = level;
    invalidateStats();
    const run = createRun(state, hero, questKey, {seed: 900 + r, gear, modifiers: mods});
    // Force a bonus rare to see the extra room.
    run.bonuses = {...run.bonuses, bonusRareChance: 1};
    let t = 0;
    const seen: string[] = [];
    let lastRules = '';
    while (run.result === 'running' && t < 3600) {
        const a = run.arena;
        const rules = [...a.rules].join('+') + (run.extra ? `@${run.extra}` : `@${run.room + 1}`);
        if (rules !== lastRules) { seen.push(rules); lastRules = rules; }
        const goal = a.result === 'won' ? (run.bags[0] ?? run.door ?? undefined) : undefined;
        stepRun(run, botInput(a, goal ?? undefined));
        t += 1 / 60;
    }
    const by = Object.entries(run.arena.tally.takenBy).filter(([k]) => k === 'Karma' || k === 'Reflection').map(([k, v]) => `${k} ${v.toFixed(0)}`);
    console.log(`${r}: taken ${run.arena.tally.taken.toFixed(0)} ${run.result} room ${run.room + 1} extra ${run.extra ?? '-'} corrosion ${run.stacks.corrosion} karma ${run.stacks.karma.toFixed(1)} ${by.join(' ')} | ${seen.join(' ')} | ${run.arena.monsters.map(m => monsters[m.key].name).slice(0, 2).join(',')}`);
}
