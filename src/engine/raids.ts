import {goldMore} from './divinity';
import {FAME_STEP, FAME_STEPS, RAID_GOLD_RUNS, raidList, raidQuestKey, raids, raidStorm, type RaidAbility, type RaidDef} from '../data/raids';
import {encounterPower, quests} from '../data/quests';
import {trophyGoldXp} from '../data/trophies';
import {uniques} from '../data/uniques';
import {addLog, isDebugMode, isQuestCleared} from './state';
import {getCachedStats, invalidateStats} from './stats';
import {emptyRunStats, ENTRANCE_SECONDS, getMonsterStats, pushCombat, runOutcome, startRest, type Rng} from './runner';
import {rollUnique} from './uniques';
import type {Adventurer, CraftedItem, GameState, MonsterState, RaidAttempt, RaidHit, RaidState} from './types';

// Raid bosses (data/raids.ts). The boss lives in the raid's attempt, not in any one hero's fight:
// every fighting hero's fight shares the attempt's monster list, so its life, ailments and ability
// timers are shared, and each hero uses the usual combat code against it (runner tickFight). The
// boss's own attacks and kit run in the front hero's fight; raid-wide abilities run here, once per
// tick, and wait on each target hero's fight to land (activity.incoming).
//
// A hero in an attempt is in its line (fighting), its queue (waiting) or down (recovering from a
// defeat, with no auto recover or Recover now). The line is filled from the queue; a recovered hero
// goes back into the line if there's room, else to the back of the queue. While in the attempt the
// hero's assignment is the raid's stand-in quest, so any other assignment or a recall takes them
// out of it. When the attempt ends (a kill, or the time limit), everyone goes back to the quest they
// were on before.

// Rift Walk worlds: the hero the player is steering in a raid's room (action/run.ts createRaidRun),
// or null. Set by the view each frame it's up and running; while it's set, that hero stands at the
// front of the line and the auto-battle leaves them to the player.
let handHero: string | null = null;
export function setRaidHand(id: string | null) { handHero = id; }
export function raidHand(): string | null { return handHero; }
// Rift Walk: a raid only runs while its room is shown and not paused. Any other time its clock,
// its line, its queue and its recovering heroes all hold still, like a quest run left paused.
let liveRaid: string | null = null;
export function setRaidLive(key: string | null) { liveRaid = key; }
export function raidHeld(state: GameState, key: string): boolean {
    return !!state.riftWalk && liveRaid !== key;
}

// The raid clock: raids ignore the game speed (see tick in runner.ts).
export function raidNow(state: GameState): number {
    return state.raidTime ??= state.time;
}

export function raidState(state: GameState, key: string): RaidState {
    state.raids ??= {};
    return state.raids[key] ??= {party: [], queue: [], best: 0, steps: 0, kills: 0};
}

// Every unlocking quest cleared, and the raid before it beaten.
export function raidUnlocked(state: GameState, key: string): boolean {
    const def = raids[key];
    if (def.unlockAchievement) return state.achievements.includes(def.unlockAchievement);
    const cleared = (q: string) => state.achievements.includes('clear-' + q) || isQuestCleared(state, q);
    return def.unlock.every(cleared) && (!def.after || (state.raids?.[def.after]?.kills ?? 0) > 0);
}
// Open to challenge: unlocked and not away after a kill.
export function raidReady(state: GameState, key: string): boolean {
    const rs = state.raids?.[key];
    return raidUnlocked(state, key) && !(rs?.cooldownUntil !== undefined && raidNow(state) < rs.cooldownUntil);
}
export function raidSecondsAway(state: GameState, key: string): number {
    const until = state.raids?.[key]?.cooldownUntil;
    return until !== undefined ? Math.max(0, until - raidNow(state)) : 0;
}

// The raid a hero is in an attempt of, if any.
export function heroRaid(state: GameState, heroId: string): {def: RaidDef, attempt: RaidAttempt} | undefined {
    for (const def of raidList) {
        const attempt = state.raids?.[def.key]?.attempt;
        if (attempt && (attempt.line.includes(heroId) || attempt.queue.includes(heroId) || attempt.down.includes(heroId))) return {def, attempt};
    }
    return undefined;
}
// The raid a hero is set to fight in (party or queue), with or without an attempt under way.
export function heroRoster(state: GameState, heroId: string): string | undefined {
    return raidList.find(d => {
        const rs = state.raids?.[d.key];
        return rs && (rs.party.includes(heroId) || rs.queue.includes(heroId) || !!rs.attempt && heroRaid(state, heroId)?.def.key === d.key);
    })?.key;
}

// The boss's stats in the attempt, and the boss itself.
export function raidBoss(attempt: RaidAttempt, def: RaidDef): MonsterState | undefined {
    return attempt.monsters.find(m => m.key === def.boss);
}
export function raidBossStats(def: RaidDef) {
    return getMonsterStats(quests[raidQuestKey(def.key)], quests[def.home].encounters.length - 1, def.boss);
}

// Sets a raid's roster: the first `party` heroes fight, the rest wait in the queue. A hero can be on
// one roster at a time. The roster is locked while an attempt runs (Chris, v373): to change it, the
// player retreats. A hero fighting another raid can't be taken onto this one either.
export function setRaidRoster(state: GameState, key: string, ids: string[]) {
    const def = raids[key];
    const rs = raidState(state, key);
    if (rs.attempt) return;
    const known = [...new Set(ids)].filter(id => state.adventurers.some(a => a.id === id) && !heroRaid(state, id));
    for (const other of raidList) if (other.key !== key && state.raids?.[other.key]) {
        const o = state.raids[other.key];
        o.party = o.party.filter(id => !known.includes(id));
        o.queue = o.queue.filter(id => !known.includes(id));
    }
    rs.party = known.slice(0, def.party);
    rs.queue = known.slice(def.party);
}

export function raidBlocked(state: GameState, key: string): string | null {
    const rs = state.raids?.[key];
    if (!raidUnlocked(state, key)) return 'Not unlocked yet';
    if (rs?.attempt) return 'An attempt is under way';
    // Debug mode skips the cooldown after a kill so a boss can be fought again at once.
    if (!raidReady(state, key) && !isDebugMode()) return 'The boss is away';
    if (!rs?.party.length) return 'Add a hero to the party';
    // A run played by hand can't be dropped from here: it ends in its own room.
    const busy = state.adventurers.find(a => [...rs.party, ...rs.queue].includes(a.id) && a.activity.kind === 'rift');
    if (busy) return `${busy.name} is on a Rift Walk run`;
    // Rift Walk: one room at a time, and a raid runs only while its room is up.
    if (state.riftWalk) {
        const rift = state.adventurers.find(a => a.activity.kind === 'rift');
        if (rift) return `Finish ${rift.name}'s Rift Walk run first`;
        const other = raidList.find(d => d.key !== key && state.raids?.[d.key]?.attempt);
        if (other) return `${other.name} is under way`;
    }
    return null;
}

// Rift Walk worlds give every raid this many seconds more: its bosses dive, burrow and change
// phase, and every blow has to be dodged by hand.
export const RIFT_RAID_EXTRA_TIME = 2 * 60;
export function raidTimeLimit(state: GameState, def: {timeLimit: number}): number {
    return def.timeLimit + (state.riftWalk ? RIFT_RAID_EXTRA_TIME : 0);
}

// Starts an attempt with the roster: the boss at full life and the clock running.
export function startRaid(state: GameState, key: string, rng: Rng = Math.random): string | null {
    const blocked = raidBlocked(state, key);
    if (blocked) return blocked;
    const def = raids[key];
    const rs = raidState(state, key);
    const stats = raidBossStats(def);
    const boss: MonsterState = {key: def.boss, slot: 0, hp: stats.hp, maxHp: stats.hp, cooldown: (1 + rng()) / stats.attacksPerSecond};
    const attempt: RaidAttempt = {startedAt: raidNow(state), endsAt: raidNow(state) + raidTimeLimit(state, def), monsters: [boss], lineup: [def.boss], line: [], queue: [], down: [], joined: [], prior: {},
        next: def.abilities.map(a => a.first ?? a.every), clock: 0};
    rs.attempt = attempt;
    delete rs.cooldownUntil;
    for (const id of [...rs.party, ...rs.queue]) {
        const hero = state.adventurers.find(a => a.id === id);
        if (hero) enterAttempt(state, def, attempt, hero);
    }
    fillLine(state, def, attempt);
    addLog(state, raidQuestKey(key), `The guild challenges ${def.name}.`, 'info');
    return null;
}

// A hero joins the attempt: off whatever they were doing, onto the raid, to wait in the queue for a
// place in the line.
function enterAttempt(state: GameState, def: RaidDef, attempt: RaidAttempt, hero: Adventurer) {
    attempt.prior[hero.id] = hero.assignment?.questKey ?? null;
    // An Expedition under way waits for them, as an assigned quest does.
    if (hero.activity.kind === 'expedition') hero.pausedExpedition = {activity: {...hero.activity, modifiers: [...hero.activity.modifiers]}, run: hero.run};
    hero.assignment = {questKey: raidQuestKey(def.key)};
    if (hero.run?.stats) {
        hero.previousRunStats = hero.run.stats;
        hero.previousRun = {questKey: hero.run.questKey, number: hero.run.number, outcome: runOutcome(hero.run)};
    }
    hero.run = {questKey: raidQuestKey(def.key), number: (state.raids?.[def.key]?.kills ?? 0) + 1, cleared: -1, stopAt: 0, loot: {}, gold: 0, xp: 0, fee: 0, stats: emptyRunStats()};
    // The roster begins at full life and ward, whatever their quest left them with (Chris, v373): a
    // hero mid-rest skips the rest of it. Nobody joins mid-attempt (the roster is locked).
    const stats = getCachedStats(state, hero);
    hero.hp = stats.maxHealth;
    hero.ward = stats.maxWard;
    hero.activity = {kind: 'idle', reason: 'In the raid queue'};
    attempt.queue.push(hero.id);
}

// Takes a hero out of the attempt and back to the quest they were on before.
function leaveAttempt(state: GameState, def: RaidDef, attempt: RaidAttempt, id: string) {
    attempt.line = attempt.line.filter(x => x !== id);
    attempt.queue = attempt.queue.filter(x => x !== id);
    attempt.down = attempt.down.filter(x => x !== id);
    const hero = state.adventurers.find(a => a.id === id);
    if (!hero) return;
    const raidQuest = raidQuestKey(def.key);
    // Sent somewhere else (or recalled) mid-raid: that choice stands.
    if (hero.assignment?.questKey === raidQuest) {
        const prior = attempt.prior[id];
        hero.assignment = prior && quests[prior] && !quests[prior].raid ? {questKey: prior} : null;
    }
    const a = hero.activity;
    if (a.kind === 'fighting' && a.questKey === raidQuest) startRest(state, hero, raidQuest, false);
    else if (a.kind === 'idle') hero.activity = {kind: 'idle'};
    // Back to a paused Expedition: at once if they were waiting, else once their rest is over.
    if (hero.activity.kind === 'idle') resumeExpedition(hero);
    delete attempt.prior[id];
}

// Picks a paused Expedition back up where it was (assigned elsewhere since: dropped).
export function resumeExpedition(hero: Adventurer): boolean {
    const p = hero.pausedExpedition;
    if (!p) return false;
    delete hero.pausedExpedition;
    if (hero.assignment) return false;
    hero.activity = p.activity;
    if (p.run) hero.run = p.run;
    return true;
}

// A fighting hero enters the line at the back.
function joinLine(state: GameState, def: RaidDef, attempt: RaidAttempt, hero: Adventurer) {
    const stats = getCachedStats(state, hero);
    hero.hp = stats.maxHealth;
    hero.ward = stats.maxWard;
    const quest = quests[raidQuestKey(def.key)];
    hero.activity = {kind: 'fighting', questKey: quest.key, encounterIndex: quest.encounters.length - 1, monsters: attempt.monsters, cooldown: Math.random() / stats.attacksPerSecond,
        lineup: attempt.lineup, adds: attempt.adds, entrance: ENTRANCE_SECONDS, raid: def.key, raidFront: attempt.line.length === 0};
    attempt.line.push(hero.id);
    if (!attempt.joined.includes(hero.id)) attempt.joined.push(hero.id);
}

function fillLine(state: GameState, def: RaidDef, attempt: RaidAttempt) {
    while (attempt.line.length < def.party && attempt.queue.length) {
        const hero = state.adventurers.find(a => a.id === attempt.queue[0]);
        attempt.queue.shift();
        if (hero) joinLine(state, def, attempt, hero);
    }
}

// Raid events for main.ts to announce.
export interface RaidEvent {
    kind: 'start' | 'kill' | 'timeout' | 'fame'
    raid: string
    fame?: number
    gold?: number
    item?: CraftedItem
    first?: boolean
    // A kill's attempt as it stood at the killing blow, so the battle view can hold the scene for
    // the victory after the attempt itself is gone.
    snapshot?: RaidAttempt
}
const raidEvents: RaidEvent[] = [];
export function drainRaidEvents(): RaidEvent[] {
    return raidEvents.splice(0);
}

// Before the heroes act: membership kept in step, the line filled, the clock and raid-wide abilities.
export function tickRaidsBefore(state: GameState, dt: number, rng: Rng) {
    for (const def of raidList) {
        const rs = state.raids?.[def.key];
        const attempt = rs?.attempt;
        if (!rs || !attempt) continue;
        const raidQuest = raidQuestKey(def.key);
        // Heroes sent elsewhere, recalled or retired leave the attempt.
        for (const id of [...attempt.line, ...attempt.queue, ...attempt.down]) {
            const hero = state.adventurers.find(a => a.id === id);
            if (!hero || hero.assignment?.questKey !== raidQuest) leaveAttempt(state, def, attempt, id);
        }
        // Held (Rift Walk, room hidden or paused): the deadline moves with the clock.
        if (raidHeld(state, def.key)) {
            attempt.endsAt += dt;
            continue;
        }
        // Out of time: everyone back to their quests, and the boss heals to full.
        if (raidNow(state) >= attempt.endsAt) {
            endAttempt(state, def, rs, false);
            continue;
        }
        fillLine(state, def, attempt);
        if (!attempt.line.length) continue;
        attempt.clock += dt;
        const boss = raidBoss(attempt, def);
        if (!boss) continue;
        // Shifting Storm: the element of the moment.
        raidStorm[def.key] = def.storm ? def.storm.cycle[Math.floor(attempt.clock / def.storm.every) % def.storm.cycle.length] : undefined;
        // Deep Frenzy: faster attacks at each threshold passed, for the rest of the attempt.
        if (def.frenzy) {
            const steps = def.frenzy.at.filter(t => boss.hp <= t * boss.maxHp).length;
            if (steps > (attempt.frenzy ?? 0)) {
                attempt.frenzy = steps;
                boss.haste = {amount: def.frenzy.speed * steps, turns: 1e9};
                cast(state, attempt, 'Deep Frenzy', 'rally', true);
            }
        }
        // The hero played by hand leads the line (the boss's own attacks are theirs, in the room).
        if (handHero && attempt.line.includes(handHero) && attempt.line[0] !== handHero) attempt.line = [handHero, ...attempt.line.filter(id => id !== handHero)];
        // Adds attack a hero of their own, picked at random from the line (not the one played by
        // hand, whose room has only the boss, while anyone else stands in it).
        const targets = attempt.line.length > 1 ? attempt.line.filter(id => id !== handHero) : attempt.line;
        for (const m of attempt.monsters) {
            if (m.key === def.boss) continue;
            if (!m.target || !targets.includes(m.target)) m.target = targets[Math.floor(rng() * targets.length)];
        }
        def.abilities.forEach((ability, i) => {
            if (attempt.clock < attempt.next[i]) return;
            attempt.next[i] += ability.every;
            useAbility(state, def, attempt, ability, boss);
            if (ability.then) (attempt.pending ??= []).push({at: attempt.clock + ability.then.delay, ability: i});
        });
        if (attempt.pending?.length) {
            const due = attempt.pending.filter(p => attempt.clock >= p.at);
            attempt.pending = attempt.pending.filter(p => attempt.clock < p.at);
            for (const p of due) useAbility(state, def, attempt, def.abilities[p.ability].then!.ability, boss);
        }
        // Who stands at the front this tick.
        attempt.line.forEach((id, i) => {
            const a = state.adventurers.find(x => x.id === id)?.activity;
            if (a?.kind === 'fighting') a.raidFront = i === 0;
        });
    }
}

// Shows a boss ability on every fighting hero's view.
function cast(state: GameState, attempt: RaidAttempt, name: string, effect: RaidAbility['effect'], self: boolean, spell = true) {
    for (const id of attempt.line) pushCombat({adventurerId: id, side: 'monster', slot: 0, kind: 'cast', ability: name, effect, spell, onSelf: self});
}

function useAbility(state: GameState, def: RaidDef, attempt: RaidAttempt, ability: RaidAbility, boss: MonsterState) {
    if (ability.special === 'burrow') {
        // Sinks into the ground: takes far less damage for its next few turns.
        boss.guard = {amount: 0.9, turns: 3};
        cast(state, attempt, ability.name, ability.effect, true);
        // Rift Walk: in the room, it throws the hero across to the other side.
        if (state.riftWalk) for (const id of attempt.line) {
            const a = state.adventurers.find(x => x.id === id)?.activity;
            if (a?.kind === 'fighting') (a.incoming ??= []).push({name: ability.name, damage: 0, spell: true, effect: 'mirror'});
        }
        return;
    }
    if (ability.special === 'displace') {
        if (attempt.line.length > 1) {
            const last = attempt.line.length - 1;
            [attempt.line[0], attempt.line[last]] = [attempt.line[last], attempt.line[0]];
        }
        cast(state, attempt, ability.name, ability.effect, true);
        return;
    }
    const targets = ability.targets === 'front' ? attempt.line.slice(0, 1) : ability.targets === 'front2' ? attempt.line.slice(0, 2) : attempt.line;
    cast(state, attempt, ability.name, ability.effect, false, !!ability.spell);
    const hit: RaidHit = {name: ability.name, damage: ability.damage ?? 0, type: ability.type, applies: ability.applies, spell: !!ability.spell, effect: ability.effect};
    for (const id of targets) {
        const a = state.adventurers.find(x => x.id === id)?.activity;
        if (a?.kind === 'fighting') (a.incoming ??= []).push(hit);
    }
}

// After the heroes act: the defeated leave the line, the recovered come back, record damage pays
// fame, and a dead boss ends the attempt.
export function tickRaidsAfter(state: GameState) {
    for (const def of raidList) {
        const rs = state.raids?.[def.key];
        const attempt = rs?.attempt;
        if (!rs || !attempt) continue;
        const hero = (id: string) => state.adventurers.find(a => a.id === id);
        for (const id of [...attempt.line]) {
            const h = hero(id);
            if (h && h.activity.kind !== 'fighting') {
                attempt.line = attempt.line.filter(x => x !== id);
                attempt.down.push(id);
            }
        }
        for (const id of [...attempt.down]) {
            const h = hero(id);
            if (h && h.activity.kind === 'idle') {
                attempt.down = attempt.down.filter(x => x !== id);
                // Straight back in if there's room, else to the back of the queue.
                if (attempt.line.length < def.party && !attempt.queue.length) joinLine(state, def, attempt, h);
                else attempt.queue.push(id);
            }
        }
        const boss = raidBoss(attempt, def);
        const share = boss ? 1 - Math.max(0, boss.hp) / boss.maxHp : 1;
        payRecord(state, def, rs, share);
        if (!boss || boss.hp <= 0) endAttempt(state, def, rs, true);
    }
}

// Fame for a new best: FAME_STEP of the raid's fame per tenth of its life taken, each step once
// (the kill's own fame comes from the raid banner).
function payRecord(state: GameState, def: RaidDef, rs: RaidState, share: number) {
    if (share <= rs.best) return;
    rs.best = Math.min(1, share);
    const steps = Math.min(FAME_STEPS, Math.floor(rs.best * 10 + 1e-9));
    if (steps <= rs.steps) return;
    const fame = Math.round(def.fame * FAME_STEP * (steps - rs.steps));
    rs.steps = steps;
    state.fame += fame;
    addLog(state, raidQuestKey(def.key), `New record against ${def.name}: ${steps * 10}% of its life. +${fame} fame`, 'win');
    raidEvents.push({kind: 'fame', raid: def.key, fame});
}

// Gold of RAID_GOLD_RUNS full runs of the raid's home quest.
export function raidGold(state: GameState, def: RaidDef): number {
    const home = quests[def.home];
    const trophy = trophyGoldXp(state);
    return Math.round(RAID_GOLD_RUNS * home.encounters.reduce((sum, e, i) => sum + 1.5 * encounterPower(home, i) * e.monsters.length, 0) * (1 + trophy.gold) * goldMore(state));
}

function endAttempt(state: GameState, def: RaidDef, rs: RaidState, killed: boolean, rng: Rng = Math.random) {
    const attempt = rs.attempt!;
    const raidQuest = raidQuestKey(def.key);
    if (killed) {
        const first = rs.kills === 0;
        rs.kills++;
        rs.cooldownUntil = raidNow(state) + def.cooldown;
        // Any record steps not yet paid, the last one (100%) included. The first kill's own fame
        // comes from the raid banner's new tier.
        let fame = 0;
        if (rs.steps < FAME_STEPS) fame += Math.round(def.fame * FAME_STEP * (FAME_STEPS - rs.steps));
        rs.steps = FAME_STEPS;
        rs.best = 1;
        state.fame += fame;
        const gold = raidGold(state, def);
        state.gold += gold;
        const key = def.pool.length ? def.pool[Math.floor(rng() * def.pool.length)] : undefined;
        const item = key ? rollUnique(state, key, rng) : undefined;
        if (key && item) {
            state.craftedItems.push(item);
            if (!(state.uniquesFound ??= []).includes(key)) state.uniquesFound.push(key);
        }
        // No XP: raids would otherwise power-level whoever stood in the line at the kill.
        const run = state.adventurers.find(a => a.id === attempt.line[0])?.run;
        if (run?.questKey === raidQuest) { run.gold += gold; if (item) run.loot[item.unique!] = 1; run.cleared = 0; }
        addLog(state, raidQuest, `${def.name} is defeated! +${gold} gold${fame ? `, +${fame} fame` : ''}${key ? `, ${uniques[key].name}` : ''}`, 'loot');
        raidEvents.push({kind: 'kill', raid: def.key, fame, gold, item, first, snapshot: {...attempt, line: [...attempt.line], queue: [...attempt.queue], down: [...attempt.down]}});
    } else {
        addLog(state, raidQuest, `Time ran out. ${def.name} recovers, ${Math.round(100 * rs.best)}% is the record.`, 'loss');
        raidEvents.push({kind: 'timeout', raid: def.key});
    }
    for (const id of [...attempt.line, ...attempt.queue, ...attempt.down]) {
        leaveAttempt(state, def, attempt, id);
        // After a kill everyone holds still while the victory plays out (main.ts ends it as the view
        // hands back), so their quest starts fresh afterwards. Rift Walk shows no victory scene.
        const hero = state.adventurers.find(a => a.id === id);
        if (killed && hero && !state.riftWalk) hero.raidHold = raidNow(state) + VICTORY_HOLD;
    }
    delete rs.attempt;
    // The attempt is over, so its heroes come off the roster too (Chris): the next one starts empty.
    rs.party = [];
    rs.queue = [];
    raidStorm[def.key] = undefined;
    invalidateStats();
}

export const RETREAT_LIFE = 0.1;
// Seconds of raid clock the heroes hold still after a kill (the victory sequence runs about 7 s).
export const VICTORY_HOLD = 8;
// Ends an attempt now, as if time ran out (the raid panel's Retreat).
export function abandonRaid(state: GameState, key: string) {
    const rs = state.raids?.[key];
    if (!rs?.attempt) return;
    // A retreat costs: everyone in the attempt leaves with at most RETREAT_LIFE of their life (Chris,
    // v373), so the free heal at the start isn't free to take back out.
    const a = rs.attempt;
    const ids = [...a.line, ...a.queue, ...a.down];
    for (const id of ids) {
        const hero = state.adventurers.find(x => x.id === id);
        if (!hero) continue;
        hero.hp = Math.min(hero.hp, getCachedStats(state, hero).maxHealth * RETREAT_LIFE);
        // A rest under way refills life by its progress: start it over from the new life, or the next
        // tick would put back what the retreat took.
        if (hero.activity.kind === 'resting') startRest(state, hero, hero.activity.questKey, false);
    }
    endAttempt(state, raids[key], rs, false);
    // Those who were waiting rest it off too, rather than setting out on a quest that low.
    for (const id of ids) {
        const hero = state.adventurers.find(x => x.id === id);
        if (hero?.activity.kind === 'idle') startRest(state, hero, hero.assignment?.questKey ?? raidQuestKey(key), false);
    }
}

// Whether the guild has obtained this unique (recorded at the drop; items already held count too).
export function uniqueFound(state: GameState, key: string): boolean {
    return !!state.uniquesFound?.includes(key) || state.craftedItems.some(i => i.unique === key);
}

export function raidSecondsLeft(state: GameState, key: string): number {
    const attempt = state.raids?.[key]?.attempt;
    return attempt ? Math.max(0, attempt.endsAt - raidNow(state)) : 0;
}
