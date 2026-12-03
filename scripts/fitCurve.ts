// One-off fit for the v413 curve switch: sets every monster's hp and damage (shares of a common
// encounter's curve targets) so each quest's encounters land near their targets, staying close to each
// monster's old stats relative to the rest of its area. Bosses are then solved to hit their targets
// exactly, and ambition bosses, the rite's boss and shatter shards keep their old size next to the
// quest's boss.
// npx tsx scripts/fitCurve.ts <snapshot.json> [--apply]  (the snapshot is the pre-v413 stats, from _snap.ts)
import {readFileSync, writeFileSync} from 'node:fs';
import {questOrder, quests, monsters, curveUnit, encounterTargets} from '../src/data/quests';
import type {QuestDef} from '../src/engine/types';

const snap = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const APPLY = process.argv.includes('--apply');
// Each side of an exchange stays within these, so trading DPS for life never goes to extremes.
const DPS_BAND = [0.8, 1.2], LIFE_BAND = [0.75, 1.35];
const PACE_W = Number(process.argv[process.argv.indexOf('--pace') + 1]) || 40;
const BAND_W = Number(process.argv[process.argv.indexOf('--band') + 1]) || 20;
const SPLIT_W = Number(process.argv[process.argv.indexOf('--split') + 1]) || 0.3;
const LAMBDA_ID = Number(process.argv[process.argv.indexOf('--id') + 1]) || 3;
const LAMBDA = Number(process.argv[process.argv.indexOf('--lambda') + 1]) || 0.35;
type Defs = Record<string, {hp: number, dmg: number}>;

// The fight, front first, summons and shards joining in front (as in difficultyCurve.ts simulate).
function sim(quest: QuestDef, i: number, defs: Defs, lineup: string[] = quest.encounters[i].monsters) {
    const u = curveUnit(quest, i);
    type Unit = {key: string, hp: number, max: number, born: number, died?: number, done: number};
    const make = (key: string, mult = 1, born = 0): Unit => { const hp = u.life * defs[key].hp * mult; return {key, hp, max: hp, born, done: 0}; };
    const all: Unit[] = lineup.map(k => make(k));
    let line = [...all], work = 0;
    for (let guard = 0; line.length && guard < 1000; guard++) {
        const front = line[0], def = monsters[front.key];
        const summon = def.summon, shatter = def.shatter;
        const nextAt = Math.max(summon?.at[front.done] ?? -1, shatter?.at[front.done] ?? -1);
        const stop = nextAt > 0 ? nextAt * front.max : 0;
        work += front.hp - stop; front.hp = stop;
        if (stop > 0) {
            front.done++;
            const adds = summon && summon.at.includes(nextAt) ? Array.from({length: summon.count}, () => make(summon.monster, summon.hp ?? 1, work))
                : Array.from({length: shatter!.count}, () => make(shatter!.shard, 1, work));
            all.push(...adds); line = [...adds, ...line];
            continue;
        }
        front.died = work; line.shift();
    }
    const total = Math.max(1e-9, work);
    return {dps: all.reduce((a, x) => a + u.dps * defs[x.key].dmg * ((x.died ?? total) - x.born) / total, 0), life: total};
}

const band = (r: number, lo: number, hi: number) => r > hi ? Math.log(r / hi) : r < lo ? Math.log(lo / r) : 0;
function encounterLoss(rd: number, rl: number) {
    // Overall difficulty (DPS x life) counts most; an encounter may trade DPS for life inside the bands.
    return SPLIT_W * (Math.log(rd) ** 2 + Math.log(rl) ** 2) + 3 * Math.log(rd * rl) ** 2 + BAND_W * (band(rd, DPS_BAND[0], DPS_BAND[1]) ** 2 + band(rl, LIFE_BAND[0], LIFE_BAND[1]) ** 2 + band(rd * rl, 0.8, 1.25) ** 2);
}

const SEARCH = process.argv.includes('--lineups');
const MAX_EDITS = Number(process.argv[process.argv.indexOf('--edits') + 1]) || 4;
const AREA_SKEW: Record<string, {hp: number, dmg: number}> = {skyspireAerie: {hp: 0.9, dmg: 1.1}, duskgraveNecropolis: {hp: 0.92, dmg: 1.08}};
const result: Defs = {};
const newLineups: Record<string, string[][]> = {};
const report: string[] = [];
const geo = (xs: number[]) => Math.exp(xs.reduce((a, x) => a + Math.log(x), 0) / xs.length);
const fmt = (x: number) => x.toFixed(2);
for (const qk of questOrder) {
    const quest = quests[qk];
    if (quest.endless) continue;
    const old = snap[qk];
    const last = quest.encounters.length - 1;
    const bossKey = quest.encounters[last].monsters[0];
    const occ = old.occ as Record<string, {i: number, hp: number, dps: number}[]>;
    // Starting point: each monster's old life and DPS in units of the new curve, averaged (geometric) over its appearances.
    const start: Defs = {};
    for (const [k, list] of Object.entries(occ)) start[k] = {hp: geo(list.map(o => o.hp / curveUnit(quest, o.i).life)), dmg: geo(list.map(o => o.dps / curveUnit(quest, o.i).dps))};
    // Area shape the fit leans toward (design review, v413): Skyspire's flyers have thin hides, and
    // Duskgrave's undead hit hard.
    const skew = AREA_SKEW[qk];
    let idFix: number | undefined;
    // Monsters tied to the boss (shatter shards) and specials keep their size next to the boss.
    const bossLinked = new Set<string>();
    const shard = monsters[bossKey].shatter?.shard;
    if (shard) bossLinked.add(shard);
    const specials = [quest.boss?.monster, qk === 'sunderedRift' ? 'veiledOracle' : undefined].filter(Boolean) as string[];
    const free = Object.keys(start).filter(k => k !== bossKey && !bossLinked.has(k) && !specials.includes(k));
    const waveMonsters = [...new Set(quest.encounters.slice(0, last).flatMap(e => e.monsters))];
    const waves = quest.encounters.map((_, i) => i).filter(i => i !== last);
    const commonMonsters = new Set(quest.encounters.slice(0, last - 1).filter(e => e.tier === 'C').flatMap(e => e.monsters));
    const light = new Set([...waveMonsters].sort((a, b) => start[a].hp - start[b].hp).slice(0, 2));
    const lineups = quest.encounters.map(e => [...e.monsters]);
    const encLoss = (defs: Defs, i: number) => { const t = encounterTargets(quest, i), r = sim(quest, i, defs, lineups[i]); return encounterLoss(r.dps / t.dps, r.life / t.life); };
    const fit = (from: Defs, iters = 400): {defs: Defs, loss: number} => {
        const defs: Defs = Object.fromEntries(Object.entries(from).map(([k, v]) => [k, {...v}]));
        const loss = () => {
            let sum = 0;
            for (const i of waves) sum += encLoss(defs, i);
            // Pacing (Chris): DPS only drops going from an uncommon into a common, and then it does drop.
            const dps = quest.encounters.map((_, i) => i === last ? encounterTargets(quest, i).dps : sim(quest, i, defs, lineups[i]).dps);
            for (let i = 1; i < dps.length; i++) {
                const uToC = quest.encounters[i - 1].tier === 'U' && quest.encounters[i].tier === 'C';
                const r = Math.log(dps[i] / dps[i - 1]);
                if (uToC ? r > -0.05 : r < 0.01) sum += PACE_W * (uToC ? r + 0.05 : r - 0.01) ** 2;
            }
            // Stay near the old shape: each monster's change from its start, less the area's average change.
            for (const stat of ['hp', 'dmg'] as const) {
                const d = free.map(k => Math.log(defs[k][stat] / start[k][stat]));
                const mean = d.reduce((a, x) => a + x, 0) / d.length;
                sum += LAMBDA * d.reduce((a, x) => a + (x - mean) ** 2, 0);
            }
            // And each monster's own balance of life against damage (a tank stays a tank).
            const id = free.map(k => Math.log(defs[k].hp / start[k].hp) - Math.log(defs[k].dmg / start[k].dmg));
            // (A skewed area keeps the average shift its unskewed fit wanted, so the skew itself stays.)
            const idMean = idFix ?? id.reduce((a, x) => a + x, 0) / id.length;
            sum += LAMBDA_ID * id.reduce((a, x) => a + (x - idMean) ** 2, 0);
            return sum;
        };
        let step = 0.5;
        for (let it = 0; it < iters && step > 1e-3; it++) {
            let improved = false;
            for (const k of free) for (const stat of ['hp', 'dmg'] as const) {
                const base = loss();
                for (const dir of [1, -1]) {
                    const keep = defs[k][stat];
                    defs[k][stat] = keep * Math.exp(dir * step);
                    if (loss() < base - 1e-12) { improved = true; break; }
                    defs[k][stat] = keep;
                }
            }
            if (!improved) step /= 2;
        }
        return {defs, loss: loss()};
    };
    const outOfBand = (defs: Defs, i: number) => { const t = encounterTargets(quest, i), r = sim(quest, i, defs, lineups[i]); const d = r.dps / t.dps, l = r.life / t.life; return d > DPS_BAND[1] || d < DPS_BAND[0] || l < LIFE_BAND[0] || l > LIFE_BAND[1] || d * l < 0.8 || d * l > 1.25; };
    if (skew) {
        const plain = fit(start, 150).defs;
        const ids = free.map(k => Math.log(plain[k].hp / start[k].hp) - Math.log(plain[k].dmg / start[k].dmg));
        idFix = ids.reduce((a, x) => a + x, 0) / ids.length;
        for (const k of free) start[k] = {hp: start[k].hp * skew.hp, dmg: start[k].dmg * skew.dmg};
    }
    let best = fit(start);
    const edits: string[] = [];
    const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1].split(',') : undefined;
    if (SEARCH && (!only || only.includes(qk))) {
        // Lineup edits, worst encounter first: swap, drop or add one wave monster, keeping 1 to 4 monsters.
        for (let round = 0; round < MAX_EDITS; round++) {
            const bad = waves.map(i => ({i, l: encLoss(best.defs, i)})).filter(x => outOfBand(best.defs, x.i)).sort((a, b) => b.l - a.l);
            let done = false;
            // Bramble Road's first fight stays the two rats every new guild meets.
            for (const {i} of bad.filter(x => !(qk === 'brambleRoad' && x.i === 0)).slice(0, 3)) {
                const cur = lineups[i];
                const options: string[][] = [];
                // Common slots only take monsters the quest already uses in commons (or this encounter's own);
                // only the lightest monsters (the hangers-on) come and go.
                const pool = quest.encounters[i].tier === 'C' ? waveMonsters.filter(m => commonMonsters.has(m) || quest.encounters[i].monsters.includes(m)) : waveMonsters;
                for (let j = 0; j < cur.length; j++) {
                    if (cur.length > 1 && light.has(cur[j])) options.push(cur.filter((_, x) => x !== j));
                    for (const m of pool) if (m !== cur[j]) options.push(cur.map((c, x) => x === j ? m : c));
                }
                if (cur.length < 4) for (const m of pool) if (light.has(m)) options.push([...cur, m]);
                let pick: {l: string[], r: {defs: Defs, loss: number}} | undefined;
                for (const o of options) {
                    // Keep at least one of the original monsters, and every wave monster in use somewhere.
                    if (!o.some(m => quest.encounters[i].monsters.includes(m))) continue;
                    // Area shape: a group keeps a real threat unless it was all hangers-on to begin with, and
                    // doesn't copy another encounter's group.
                    if (o.every(m => light.has(m)) && !quest.encounters[i].monsters.every(m => light.has(m))) continue;
                    const sig = (l: string[]) => [...l].sort().join('+');
                    if (lineups.some((l, x) => x !== i && sig(l) === sig(o))) continue;
                    const save = lineups[i]; lineups[i] = o;
                    if (!waveMonsters.every(m => lineups.slice(0, last).some(l => l.includes(m)))) { lineups[i] = save; continue; }
                    const r = fit(best.defs, 60);
                    lineups[i] = save;
                    if (r.loss < (pick?.r.loss ?? best.loss) - 0.1) pick = {l: o, r};
                }
                if (pick) { edits.push(`${i + 1}${quest.encounters[i].tier} ${lineups[i].join('+')} -> ${pick.l.join('+')}`); lineups[i] = pick.l; best = fit(pick.r.defs); done = true; break; }
            }
            if (!done) break;
        }
    }
    const defs = best.defs;
    // The boss: life and DPS solved exactly (both are linear in its own hp and damage once the rest is fixed).
    const t = encounterTargets(quest, last);
    const ratio = (k: string) => ({hp: start[k].hp / start[bossKey].hp, dmg: start[k].dmg / start[bossKey].dmg});
    const linked = [...bossLinked].map(k => [k, ratio(k)] as const);
    for (let it = 0; it < 30; it++) {
        for (const [k, r] of linked) defs[k] = {hp: defs[bossKey].hp * r.hp, dmg: defs[bossKey].dmg * r.dmg};
        const r = sim(quest, last, defs);
        defs[bossKey].hp *= t.life / r.life;
        for (const [k, rr] of linked) defs[k] = {hp: defs[bossKey].hp * rr.hp, dmg: defs[bossKey].dmg * rr.dmg};
        const r2 = sim(quest, last, defs);
        defs[bossKey].dmg *= t.dps / r2.dps;
    }
    // Specials: their old size next to the old boss encounter, against the new boss target.
    const lifeScale = t.life / old.boss.life, dpsScale = t.dps / old.boss.dps;
    const u11 = curveUnit(quest, last);
    for (const k of specials) {
        const o = occ[k].find(x => x.i === last)!;
        defs[k] = {hp: o.hp * lifeScale / u11.life, dmg: o.dps * dpsScale / u11.dps};
    }
    Object.assign(result, defs);
    newLineups[qk] = lineups;
    report.push(`\n${quest.name}`);
    report.push('  DPS  ' + quest.encounters.map((e, i) => { const tt = encounterTargets(quest, i), r = sim(quest, i, defs, lineups[i]); return `${i + 1}${e.tier} ${fmt(r.dps / tt.dps)}`; }).join('  '));
    report.push('  Life ' + quest.encounters.map((e, i) => { const tt = encounterTargets(quest, i), r = sim(quest, i, defs, lineups[i]); return `${i + 1}${e.tier} ${fmt(r.life / tt.life)}`; }).join('  '));
    for (const e of edits) report.push('  edit ' + e);
    for (const k of Object.keys(defs)) {
        const st = start[k], d = defs[k];
        report.push(`  ${k.padEnd(18)} hp ${d.hp.toPrecision(3).padStart(7)} (start ${st.hp.toPrecision(3)}, x${(d.hp / st.hp).toFixed(2)})  dmg ${d.dmg.toPrecision(3).padStart(7)} (start ${st.dmg.toPrecision(3)}, x${(d.dmg / st.dmg).toFixed(2)})`);
    }
}
console.log(report.join('\n'));
writeFileSync(process.argv[3]?.endsWith('.json') ? process.argv[3] : '/dev/null', JSON.stringify({defs: result, lineups: newLineups}));

if (APPLY) {
    const round = (x: number) => Number(x.toPrecision(3));
    for (const file of ['src/data/quests.ts']) {
        let src = readFileSync(file, 'utf8');
        for (const [k, d] of Object.entries(result)) {
            const re = new RegExp(`(\\{key: '${k}',[^\\n]*?\\bhp: )[\\d.]+(, damage: )[\\d.]+`);
            if (!re.test(src)) { console.error('not found', k); continue; }
            src = src.replace(re, `$1${round(d.hp)}$2${round(d.dmg)}`);
        }
        if (SEARCH) for (const [qk, lineups] of Object.entries(newLineups)) {
            const re = new RegExp(`(key: '${qk}',[\\s\\S]*?encounters: buildEncounters\\(\\[\\n)([\\s\\S]*?)(\\n\\s*\\]\\),)`);
            const m = src.match(re);
            if (!m) { console.error('no encounters for', qk); continue; }
            const indent = m[2].match(/^\s*/)![0];
            src = src.replace(re, `$1${lineups.map(l => indent + '[' + l.map(k => `'${k}'`).join(', ') + '],').join('\n')}$3`);
        }
        writeFileSync(file, src);
    }
    console.log('\napplied');
}
