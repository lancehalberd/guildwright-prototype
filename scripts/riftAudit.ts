// Rift Walk content audit: every story quest's rooms and bosses, checked without playing them.
//   npx tsx scripts/riftAudit.ts [attacks|art|bots|all=all] [botRuns=2] [quest]   (RIFT_GEAR=file.json pins bot gear between builds)
// attacks: attacks that can't hurt (no damage and no working ailment), NaN numbers, and warning
//          zones that both strike and throw bullets.
// art:     monsters without a sprite, quests without a floor kit.
// bots:    an unkillable bot plays every room (life refilled each step); per room it reports the
//          time to clear and the damage taken as a share of a fresh hero's life, so rooms that are
//          far harder or slower than their neighbours stand out. Gear is the class's starter gear, so
//          read the numbers against each other, not as real difficulty.
import {existsSync, readdirSync, readFileSync, writeFileSync} from 'node:fs';
import {createNewGame, createAdventurer} from '../src/engine/state';
import {invalidateStats} from '../src/engine/stats';
import {encounterLevel, quests, questXpLevel, monsters} from '../src/data/quests';
import {createArena, type Arena} from '../src/action/sim';
import {BOSS_SIGNATURE} from '../src/action/patterns';
import {createRun, stepRun} from '../src/action/run';
import {botInput} from './runCheck';

const mode = process.argv[2] ?? 'all';
const botRuns = Number(process.argv[3] ?? 2);
const only = process.argv[4];
const story = Object.values(quests).filter(q => !q.raid && !q.endless && (!only || q.key === only));

function heroFor(cls: string, level: number) {
    const state = createNewGame();
    invalidateStats();
    const hero = createAdventurer(state, 'Bot', cls);
    hero.level = level;
    invalidateStats();
    return {state, hero};
}

if (mode === 'attacks' || mode === 'all') {
    console.log('== Attacks ==');
    const seen = new Set<string>();
    const issues: string[] = [];
    for (const q of story) {
        const {state, hero} = heroFor('warrior', questXpLevel(q));
        const rooms = q.encounters.map((_, i) => ({room: i, lineup: undefined as string[] | undefined}));
        if (q.boss) rooms.push({room: q.encounters.length - 1, lineup: [q.boss.monster]});
        for (const r of rooms) {
            let arena: Arena;
            try { arena = createArena(state, hero, q.key, r.room, {seed: 1, ...(r.lineup ? {lineup: r.lineup, solo: true} : {})}); }
            catch (e) { issues.push(`${q.key} room ${r.room + 1}: createArena threw ${(e as Error).message}`); continue; }
            for (const [key, info] of Object.entries(arena.monsterStats)) {
                if (seen.has(key)) continue;
                seen.add(key);
                const attacks = [...info.plan.regular.map(a => ({a, kind: 'regular'})), ...info.plan.abilities.map(x => ({a: x.attack, kind: `ability (${x.cooldown.toFixed(1)}s)`}))];
                if (!info.plan.regular.length) issues.push(`${key}: no regular attack`);
                for (const {a, kind} of attacks) {
                    const tag = `${key} ${kind} "${a.name}" (${a.pattern})`;
                    const support = a.pattern === 'buff' || a.heal || a.rally || a.buff;
                    if ([a.bulletDamage, a.turnDamage].some(v => !Number.isFinite(v))) issues.push(`${tag}: non-finite damage`);
                    if (!support && a.bulletDamage <= 0 && !a.applies) issues.push(`${tag}: deals nothing and applies nothing`);
                    if (!support && a.applies && a.turnDamage <= 0) issues.push(`${tag}: ailment ${a.applies.ailment} sized from zero damage`);
                    if (!support && !Object.keys(a.types).length && a.bulletDamage > 0) issues.push(`${tag}: damage with no damage type (hits for 0)`);
                }
            }
        }
    }
    // Bosses (rare-tier rooms) without a hand-picked signature use the default pair.
    const bosses = new Set(story.flatMap(q => q.encounters.filter(e => e.tier === 'R').flatMap(e => e.monsters)));
    const noSig = [...bosses].filter(k => !BOSS_SIGNATURE[k]);
    console.log(issues.length ? issues.join('\n') : 'no attack issues');
    console.log(`bosses on default signature (${noSig.length}): ${noSig.join(', ') || 'none'}`);
}

if (mode === 'art' || mode === 'all') {
    console.log('== Art ==');
    const sprites = new Set(readdirSync('src/assets/monsters').map(f => f.replace(/^monster-|\.webp$/g, '')));
    const used = new Set(story.flatMap(q => [...q.encounters.flatMap(e => e.monsters), ...(q.boss ? [q.boss.monster] : [])]));
    const noSprite = [...used].filter(k => !sprites.has(k));
    console.log(`monsters without a sprite (${noSprite.length}): ${noSprite.join(', ') || 'none'}`);
    const kits = new Set(readdirSync('src/assets/arenas').map(f => /^kit-(\w+)-/.exec(f)?.[1]).filter(Boolean));
    const noKit = story.filter(q => !kits.has(q.key)).map(q => q.key);
    console.log(`quests without a floor kit (${noKit.length}): ${noKit.join(', ') || 'none'}`);
}

// One bot fight of one room, unkillable: seconds to clear and damage taken as a share of max life.
function botRoom(questKey: string, room: number, cls: string, level: number, gear: number, seed: number): {t: number, hurt: number} | null {
    const {state, hero} = heroFor(cls, level);
    const run = createRun(state, hero, questKey, {seed, room, gear});
    const a = run.arena;
    const maxHp = a.stats.maxHealth;
    let t = 0, taken = 0;
    while (a.result !== 'won' && t < 180) {
        const before = a.hero.hp + a.hero.ward;
        stepRun(run, botInput(a));
        if (run.arena !== a) break;
        taken += Math.max(0, before - (a.hero.hp + a.hero.ward));
        a.hero.hp = a.stats.maxHealth;
        if (a.result === 'lost') a.result = 'fighting';
        t += 1 / 60;
    }
    return a.result === 'won' ? {t, hurt: taken / maxHp} : null;
}

if (mode === 'bots' || mode === 'all') {
    console.log('== Bots: each room alone, hero at that room\'s level, unkillable ==');
    console.log('   Gear is calibrated per quest so a warrior clears room 2 about 8 s slower than with overwhelming gear (shown as xN);');
    console.log('   cells: seconds to clear / damage taken as % of max life. Compare rooms within a quest.');
    for (const q of story) {
        // Calibrate on room 2: the gear multiplier at which the warrior clears it 8 s slower than with
        // overwhelming gear (the rest of a clear is walking and chasing, which gear doesn't shorten).
        // RIFT_GEAR names a JSON file of gear by quest: read when the quest is in it, written
        // otherwise, so two builds can be compared at the same gear.
        const gearFile = process.env.RIFT_GEAR;
        const saved: Record<string, number> = gearFile && existsSync(gearFile) ? JSON.parse(readFileSync(gearFile, 'utf8')) : {};
        let gear = saved[q.key];
        if (gear === undefined) {
            const floor = botRoom(q.key, 1, 'warrior', encounterLevel(q, 1), 1e5, 900)?.t ?? 0;
            let lo = 0.25, hi = 4096;
            for (let k = 0; k < 14; k++) {
                const mid = Math.sqrt(lo * hi);
                const r = botRoom(q.key, 1, 'warrior', encounterLevel(q, 1), mid, 900);
                if (r && r.t <= floor + 8) hi = mid; else lo = mid;
            }
            gear = hi;
            if (gearFile) { saved[q.key] = gear; writeFileSync(gearFile, JSON.stringify(saved)); }
        }
        console.log(`-- ${q.name} (gear x${gear.toFixed(1)})   room | warrior | ranger | priest`);
        for (let i = 0; i < q.encounters.length; i++) {
            const level = encounterLevel(q, i);
            const cells: string[] = [];
            for (const cls of ['warrior', 'ranger', 'priest']) {
                let time = 0, hurt = 0, done = 0;
                for (let r = 0; r < botRuns; r++) {
                    const res = botRoom(q.key, i, cls, level, gear, 900 + r);
                    if (res) { done++; time += res.t; hurt += res.hurt; }
                }
                cells.push(done ? `${(time / done).toFixed(0)}s ${(100 * hurt / done).toFixed(0)}%` : 'timeout');
            }
            console.log(`  ${String(i + 1).padStart(2)}${q.encounters[i].tier} L${String(level).padEnd(3)} ${cells.map(c => c.padEnd(11)).join('')}`);
        }
    }
}
void monsters;
