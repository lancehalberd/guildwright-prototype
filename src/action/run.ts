// Rift Walk phase 3: a whole quest on foot. Rooms follow the quest's encounters in order; clearing
// one drops its loot as a bag where the last monster fell and opens a door on the far wall. Life
// carries from room to room, and bags left behind are looted on the way out. Abandoning the run
// (from the panel) is the way home. Rewards land as they're earned, so a defeat costs only the wound.
//
// Rewards: every monster that falls pays the auto-battle's gold and XP per monster (engine/runner.ts
// winEncounter: 1.5 and 4 x encounter power, trophies and the level falloff applied), packs
// included, since rooms take far longer by hand; summons and shards pay half, as there.
// Materials are more generous by hand: each monster of a pack of n drops a bag with chance 1/n,
// one roll of the room tier's pool with the premium chance, and a room that dropped nothing still
// drops one when cleared. (The auto-battle stays at one roll per encounter.) A real run writes them to the
// save at once and wounds the hero on a defeat; a practice run writes nothing.
import {goldMore, premiumDropMore, xpMore} from '../engine/divinity';
import {PREMIUM_CHANCE, premiumKey, requireMaterial} from '../data/materials';
import {cursePremium} from '../data/passives';
import {encounterPower, questXpLevel, quests, xpMultiplier} from '../data/quests';
import {trophyGoldXp, trophyTotal} from '../data/trophies';
import {bossAmbitionFor} from '../engine/ambitions';
import {activeRules, corrode, erode, erosionStacks} from '../engine/rules';
import {recordHandClear} from '../engine/expeditions';
import {challengeKeys, completeClear, emptyRunStats, encounterLineup, gainXp, getEntryFee, getModifierDefs, getRewardBonuses, runOutcome, startRest, winBoss, winRite} from '../engine/runner';
import {monsters} from '../data/quests';
import {addLog, addMaterial, getActiveModifiers, getQuestProgress} from '../engine/state';
import {heroRaid, raidBoss} from '../engine/raids';
import {raidQuestKey, raidStorm} from '../data/raids';
import {getCachedStats} from '../engine/stats';
import type {Adventurer, GameState, PoolEntry, RaidHit, RewardBonuses, Tier} from '../engine/types';
import {createArena, heroAilmentBonus, raidAbility, takeOverHero, wardCap, gapCenter, gapRect, type Gap, type Rect, heroStrikes, openGap, HERO_RADIUS, stepArena, WALL, TICK, type Arena, type ArenaInput, type ArenaOptions, type RuleStacks, type TestWeapon} from './sim';
import {TYPE_COLOR} from './patterns';

export interface Loot {
    material: string
    amount: number
    tier: Tier
    premium: boolean
    // The pool entry it rolled (premium versions share it).
    base: string
}

export interface Bag {
    x: number
    y: number
    tier: Tier
    loot: Loot[]
    gold: number
    xp: number
    // A boss's or rite's legendary bag: picking it up wins that fight's reward.
    legendary?: Extra
    // A raid kill's bag: what the kill paid (already in the save), shown as it's picked up.
    lines?: string[]
}

export interface Haul {
    loot: Loot[]
    gold: number
    xp: number
}

export interface RiftRun {
    state: GameState
    hero: Adventurer
    questKey: string
    room: number
    arena: Arena
    danger: number
    // Writes to the save: rewards as they come, and a wound on defeat.
    real: boolean
    seed: number
    // Everything earned this run (on a real run, already in the save).
    earned: Haul
    bags: Bag[]
    // Material bags dropped in this room so far.
    roomDrops: number
    // Doors sit in the room's gaps, mostly behind the wall, and work as soon as they open.
    // The door's zone spans the whole opening (its gap, reaching DOOR_DEPTH into the room).
    door: {x: number, y: number, zone: Rect} | null
    result: 'running' | 'cleared' | 'returned' | 'lost'
    // A raid fought by hand (see createRaidRun): the raid's key, and the boss's life as the room last
    // saw it, so what the hero took off it goes to the attempt's shared boss.
    raid?: string
    raidHp?: number
    // The raid's boss fell (see winRaid): seconds since, and whether its bag has been picked up.
    raidWon?: {t: number, picked: boolean}
    // The room was just cleared: the room's screen saves the game (arena.ts).
    saveDue?: boolean
    // Erosion stacks the room's stats carry.
    erosion?: number
    // Practice loadout (never on a real run).
    weapon?: TestWeapon
    gear?: number
    // Quest modifiers in effect, and the reward bonuses they bring.
    modifiers: string[]
    bonuses: RewardBonuses
    // Monster stat keys: the modifiers plus any challenge (Endless trial, Void).
    fightKeys: string[]
    // Area rule stacks for the whole run.
    stacks: RuleStacks
    // Fights waiting after the final room (rite boss, ambition boss, bonus rare), and the one
    // being fought now.
    extras: Extra[]
    extra: Extra | null
    // Seconds of play over all rooms.
    clock: number
    // Messages for the view (picked up, level up, next room).
    notes: string[]
    // What each bag picked up held, for the view to list with icons; drained with the notes.
    looted: {material: string, amount: number}[][]
    // Bags that fell since the view last looked, by rarity (for their sound).
    dropped: {tier: Tier, premium: boolean}[]
    // Bags picked up since the view last looked, by rarity.
    picked: Tier[]
}

export const DOOR_RADIUS = 26, DOOR_DEPTH = 6;
export const BAG_RADIUS = 14;
// Share of max life restored walking through an ordinary door.
export const ROOM_HEAL = 0.25;

export type Extra = 'rite' | 'boss' | 'bonus';
export const EXTRA_NAME: Record<Extra, string> = {rite: 'Rite boss', boss: 'Ambition boss', bonus: 'Bonus rare'};

const emptyHaul = (): Haul => ({loot: [], gold: 0, xp: 0});

// Can this hero go on a real run now: at the guild and not busy or resting.
export function canRunForReal(hero: Adventurer): boolean {
    return hero.activity.kind === 'idle';
}
// A real run can also pick up where the hero already is: a run a reload left behind.
const canEnterRun = (hero: Adventurer) => hero.activity.kind === 'idle' || hero.activity.kind === 'rift';

export interface RunOptions {danger?: number, real?: boolean, room?: number, seed?: number, weapon?: TestWeapon, gear?: number, modifiers?: string[], challenge?: string[]}

// The arena options for a room of this run: carried life, modifiers, the area rules in force there.
function roomOptions(run: Pick<RiftRun, 'seed' | 'room' | 'danger' | 'weapon' | 'gear' | 'fightKeys' | 'stacks' | 'questKey' | 'modifiers'>, extra: Extra | null, hp?: number, ward?: number): ArenaOptions {
    const quest = quests[run.questKey];
    const defs = getModifierDefs(quest, run.modifiers);
    const rite = defs.find(m => m.rite)?.rite;
    const options: ArenaOptions = {seed: run.seed + run.room * 7919 + (extra ? 104729 * (1 + ['rite', 'boss', 'bonus'].indexOf(extra)) : 0), danger: run.danger, hp, ward,
        weapon: run.weapon, gear: run.gear, modifiers: run.fightKeys, stacks: run.stacks, rules: [...activeRules(quest, defs, run.room)]};
    if (extra === 'rite' && rite) {
        options.lineup = [rite.boss];
        options.solo = true;
        options.ritePhases = {boss: rite.boss, phases: rite.bossPhases, base: [...(quest.rules ?? []), ...defs.flatMap(m => m.rules ?? [])]};
        options.rules = [...activeRules(quest, defs, run.room, 1)];
    } else if (extra === 'boss') {
        options.lineup = [quest.boss!.monster];
        options.solo = true;
    } else if (extra === 'bonus') {
        // The last encounter again, as the auto-battle fights it: doubled under Overwhelming numbers.
        options.lineup = encounterLineup(quest, quest.encounters.length - 1, run.fightKeys);
    }
    return options;
}

// Starts a run for real from the quest panel (a Rift Walk world): the hero's chosen modifiers, the
// entry fee paid, a run counted. Returns why not, if the hero can't go.
export function startQuestRun(state: GameState, hero: Adventurer, questKey: string): RiftRun | string {
    if (!canRunForReal(hero)) return hero.activity.kind === 'resting' ? `${hero.name} is still recovering` : `${hero.name} is busy`;
    const quest = quests[questKey];
    const modifiers = getActiveModifiers(state, hero, quest);
    const fee = getEntryFee(quest, modifiers);
    if (state.gold < fee) return `Needs ${fee} gold for the entry fee`;
    state.gold -= fee;
    getQuestProgress(state, questKey).runs++;
    // The run record the auto-battle keeps, so contracts, records and the run panel see this run.
    // The last run's stats and outcome stay on show, as when an auto-battle run starts.
    if (hero.run?.stats) {
        hero.previousRunStats = hero.run.stats;
        hero.previousRun = {questKey: hero.run.questKey, number: hero.run.number, outcome: runOutcome(hero.run)};
    }
    const previous = hero.run?.questKey === questKey ? hero.run.number : 0;
    hero.run = {questKey, number: previous + 1, cleared: -1, stopAt: quest.encounters.length - 1, loot: {}, gold: 0, xp: 0, fee, modifiers};
    const challenge = challengeKeys(state, hero, quest);
    if (challenge.length) hero.run.challenge = challenge;
    if (hero.activeContract) hero.run.contract = {...hero.activeContract};
    return createRun(state, hero, questKey, {real: true, modifiers, challenge});
}

export function createRun(state: GameState, hero: Adventurer, questKey: string, options: RunOptions = {}): RiftRun {
    const seed = options.seed ?? Date.now() % 1e9;
    const room = options.room ?? 0;
    const real = !!options.real && canEnterRun(hero);
    // A real run is the hero as they are.
    const danger = real ? 1 : options.danger ?? 1;
    const weapon = real ? undefined : options.weapon, gear = real ? 1 : options.gear ?? 1;
    const modifiers = options.modifiers ?? [];
    const fightKeys = [...modifiers, ...(options.challenge ?? [])];
    const stacks = {corrosion: 0, karma: 0};
    const base = {seed, room, danger, weapon, gear, fightKeys, stacks, questKey, modifiers};
    const run: RiftRun = {
        state, hero, questKey, room, danger, real, seed, weapon, gear, modifiers, fightKeys, stacks, extras: [], extra: null,
        bonuses: getRewardBonuses(quests[questKey], fightKeys),
        arena: createArena(state, hero, questKey, room, roomOptions(base, null, real ? Math.max(1, hero.hp) : undefined)),
        earned: emptyHaul(), bags: [], roomDrops: 0, door: null, result: 'running', clock: 0, notes: [], looted: [], dropped: [], picked: [],
    };
    noteSeen(run);
    noteResume(run);
    return run;
}

// While a real run goes on, the hero is on it, as on any quest: busy, and on the map at the quest.
function noteActivity(run: RiftRun) {
    if (run.real) run.hero.activity = {kind: 'rift', questKey: run.questKey, room: run.room};
}

// A real run notes the room it enters (life as it walks in), so a reload can start that room again.
function noteResume(run: RiftRun) {
    if (!run.real) return;
    noteActivity(run);
    const modifiers = run.modifiers;
    run.state.riftResume = {heroId: run.hero.id, questKey: run.questKey, room: run.room, extra: run.extra, extras: [...run.extras],
        seed: run.seed, modifiers: [...modifiers], challenge: run.fightKeys.filter(k => !modifiers.includes(k)),
        stacks: {...run.stacks}, hp: run.arena.hero.hp};
}
// The room is cleared: a reload walks out of it (on to the next room, or home), picking up the bags
// left on its floor. The room's screen saves at once.
function noteCleared(run: RiftRun) {
    const r = run.state.riftResume;
    if (!run.real || run.raid || !r || r.heroId !== run.hero.id) return;
    r.cleared = true;
    r.extras = [...run.extras];
    r.hp = run.arena.hero.hp;
    r.bags = run.bags;
    run.saveDue = true;
}
export function clearResume(run: RiftRun) {
    if (run.real && run.state.riftResume?.heroId === run.hero.id) run.state.riftResume = undefined;
}

// The run a reload left behind, back at the start of its last room; null when there's none to resume.
export function resumeRun(state: GameState): RiftRun | null {
    const r = state.riftResume;
    const hero = r && state.adventurers.find(a => a.id === r.heroId);
    if (!r || !hero || !quests[r.questKey] || !canEnterRun(hero)) {
        state.riftResume = undefined;
        if (hero?.activity.kind === 'rift') hero.activity = {kind: 'idle'};
        return null;
    }
    hero.hp = Math.max(1, r.hp);
    const run = createRun(state, hero, r.questKey, {real: true, room: r.room, seed: r.seed, modifiers: r.modifiers, challenge: r.challenge});
    run.stacks.corrosion = r.stacks.corrosion; run.stacks.karma = r.stacks.karma;
    run.extras = [...r.extras];
    if (r.extra || r.stacks.corrosion || r.stacks.karma) enterRoom(run, r.extra, Math.max(1, r.hp));
    noteResume(run);
    if (r.cleared) {
        // Cleared before the reload: back in the empty room, its door open and the bags left behind
        // still on the floor.
        const {arena} = run;
        arena.monsters = [];
        arena.emitters = [];
        arena.result = 'won';
        arena.hero.hp = Math.max(1, r.hp);
        run.bags = (r.bags ?? []) as Bag[];
        run.roomDrops = 1;
        openDoor(run);
        noteCleared(run);
        run.saveDue = false;
    }
    return run;
}

function rollPool(pool: PoolEntry[], rng: () => number): {entry: PoolEntry, amount: number} {
    const total = pool.reduce((sum, e) => sum + e.weight, 0);
    let roll = rng() * total;
    for (const entry of pool) {
        roll -= entry.weight;
        if (roll < 0) return {entry, amount: entry.min + Math.floor(rng() * (entry.max - entry.min + 1))};
    }
    const entry = pool[pool.length - 1];
    return {entry, amount: entry.min};
}

// One roll of the room tier's pool, with the premium chance.
function rollLoot(run: RiftRun): Loot[] {
    const quest = quests[run.questKey];
    const rng = run.arena.rng;
    // Modifiers can upgrade a drop one rarity step, as in the auto-battle.
    let tier: Tier = quest.encounters[run.room].tier;
    const next = ({C: 'U', U: 'R', R: 'M'} as Partial<Record<Tier, Tier>>)[tier];
    if (next && quest.pools[next]?.length && rng() < (run.bonuses.rarityUpgradeChance ?? 0)) tier = next;
    const loot: Loot[] = [];
    const {entry, amount} = rollPool(quest.pools[tier], rng);
    let premium = 0;
    const premiumChance = PREMIUM_CHANCE * (1 + (run.bonuses.premiumChance ?? 0) + cursePremium(run.hero)) * premiumDropMore(run.state);
    if (!requireMaterial(entry.material).keyItem) for (let i = 0; i < amount; i++) if (rng() < premiumChance) premium++;
    if (amount - premium > 0) loot.push({material: entry.material, amount: amount - premium, tier, premium: false, base: entry.material});
    if (premium > 0) loot.push({material: premiumKey(entry.material), amount: premium, tier, premium: true, base: entry.material});
    return loot;
}

// A bag's materials: one roll, plus extra rolls from the extra reward chance as the auto-battle
// counts it (modifiers and banners together; every whole 100% is a sure extra roll).
function bagLoot(run: RiftRun): Loot[] {
    const loot = rollLoot(run);
    const extra = (run.bonuses.extraRewardChance ?? 0) + trophyTotal(run.state, 'extraRewardChance');
    const n = Math.floor(extra) + (run.arena.rng() < extra % 1 ? 1 : 0);
    for (let i = 0; i < n; i++) loot.push(...rollLoot(run));
    return loot;
}

// Gold and XP for one monster of this room.
function killPay(run: RiftRun, share: number): {gold: number, xp: number} {
    const quest = quests[run.questKey];
    const power = encounterPower(quest, run.room);
    const trophy = trophyGoldXp(run.state);
    const mult = run.bonuses.goldXpMultiplier ?? 1;
    const xp = Math.floor(4 * power * share * mult * (1 + trophy.xp) * xpMore(run.state) * xpMultiplier(run.hero.level, questXpLevel(quest), run.modifiers.length));
    const gold = Math.round((1.5 * power + run.arena.rng() * 2 / Math.max(1, quest.encounters[run.room].monsters.length)) * share * mult * (1 + trophy.gold) * goldMore(run.state));
    return {gold, xp};
}

const rank = (t: Tier) => ['C', 'U', 'R', 'M'].indexOf(t);

// A monster fell: its gold and XP are paid at once, and a pack of n drops about one bag
// of materials between them. Summons and shards pay half and don't drop bags.
function killDrop(run: RiftRun, kill: {x: number, y: number, parent?: number}) {
    const pay = killPay(run, kill.parent !== undefined ? 0.5 : 1);
    earn(run, {loot: [], gold: pay.gold, xp: pay.xp});
    if (kill.parent !== undefined) return;
    if (run.arena.rng() >= 1 / run.arena.pack) return;
    const loot = bagLoot(run);
    const bag: Bag = {x: kill.x, y: kill.y, tier: loot.reduce<Tier>((t, l) => rank(l.tier) > rank(t) ? l.tier : t, 'C'), loot, gold: 0, xp: 0};
    run.bags.push(bag);
    run.dropped.push({tier: bag.tier, premium: loot.some(l => l.premium)});
    run.roomDrops++;
}

// A room that dropped no materials drops one when cleared.
function roomRewards(run: RiftRun): Bag | null {
    if (run.roomDrops) return null;
    const {arena} = run;
    const at = arena.lastKill ?? {x: arena.w / 2, y: arena.h / 2};
    const loot = bagLoot(run);
    return {x: at.x, y: at.y, tier: loot.reduce<Tier>((t, l) => rank(l.tier) > rank(t) ? l.tier : t, 'C'), loot, gold: 0, xp: 0};
}

function addHaul(to: Haul, from: Haul) {
    to.gold += from.gold;
    to.xp += from.xp;
    for (const l of from.loot) {
        const same = to.loot.find(x => x.material === l.material);
        if (same) same.amount += l.amount; else to.loot.push({...l});
    }
}

// A level gained mid-run takes effect at once: new stats, and the new life and ward added on top.
function levelUp(run: RiftRun) {
    const {arena} = run;
    const fresh = getCachedStats(run.state, run.hero);
    const gainHp = Math.max(0, fresh.maxHealth - arena.baseStats.maxHealth);
    const gainWard = Math.max(0, fresh.maxWard - arena.baseStats.maxWard);
    arena.baseStats = fresh;
    arena.stats = corrode(fresh, run.stacks.corrosion);
    arena.strikes = heroStrikes(run.state, run.hero, fresh);
    arena.ailmentBonus = heroAilmentBonus(fresh);
    arena.hero.hp = Math.min(arena.stats.maxHealth, arena.hero.hp + gainHp);
    arena.hero.ward = Math.min(wardCap(arena.stats), arena.hero.ward + gainWard);
}

// Rewards land at once: on a real run, straight into the save, so the XP bar fills as monsters
// fall and a hero can level mid-run. Nothing is carried or lost on a defeat.
function earn(run: RiftRun, haul: Haul) {
    if (!haul.loot.length && !haul.gold && !haul.xp) return;
    if (run.real) {
        const {state, hero} = run;
        const progress = getQuestProgress(state, run.questKey);
        for (const l of haul.loot) {
            addMaterial(state, l.material, l.amount);
            if (!progress.revealed[l.tier].includes(l.base)) progress.revealed[l.tier].push(l.base);
        }
        state.gold += haul.gold;
        if (haul.xp && gainXp(state, hero, haul.xp)) {
            run.notes.push(`Level ${hero.level}!`);
            levelUp(run);
        }
        if (hero.run?.questKey === run.questKey) {
            hero.run.gold += haul.gold;
            hero.run.xp += haul.xp;
            for (const l of haul.loot) hero.run.loot[l.material] = (hero.run.loot[l.material] ?? 0) + l.amount;
        }
    }
    addHaul(run.earned, haul);
}

// The fights a full clear reveals, as the auto-battle rolls them: the rite's boss with the rite on,
// the ambition boss for a hero who dreams of it (with its modifiers on), and a bonus rare by chance.
function rollExtras(run: RiftRun): Extra[] {
    const quest = quests[run.questKey];
    const out: Extra[] = [];
    if (getModifierDefs(quest, run.modifiers).some(m => m.rite)) out.push('rite');
    const ambition = bossAmbitionFor(run.hero, run.questKey);
    if (quest.boss && ambition && (ambition.mods ?? []).every(m => run.modifiers.includes(m))) out.push('boss');
    if (run.arena.rng() < (run.bonuses.bonusRareChance ?? 0)) out.push('bonus');
    return out;
}

// An extra fight won: the boss's legendary drop (and the rite's portal), straight into the save.
function winExtra(run: RiftRun, extra: Extra) {
    const quest = quests[run.questKey];
    const name = extra === 'bonus' ? 'The bonus rare' : monsters[extra === 'boss' ? quest.boss!.monster : getModifierDefs(quest, run.modifiers).find(m => m.rite)!.rite!.boss].name;
    if (!run.real) { run.notes.push(`${name} falls (practice: no legendary)`); return; }
    if (extra === 'boss') { getQuestProgress(run.state, run.questKey).bossFought = true; winBoss(run.state, run.hero, quest); }
    if (extra === 'rite') winRite(run.state, run.hero, quest, getModifierDefs(quest, run.modifiers).find(m => m.rite)!.rite!, run.arena.rng);
    run.notes.push(`${name} falls`);
}

function finish(run: RiftRun) {
    run.result = 'cleared';
    clearResume(run);
    // A clear sends the hero home whole.
    const full = getCachedStats(run.state, run.hero);
    run.arena.hero.hp = full.maxHealth; run.arena.hero.ward = full.maxWard;
    if (run.real) { run.hero.hp = full.maxHealth; run.hero.activity = {kind: 'idle'}; }
    // A real clear counts as the auto-battle's does: clear trophy, records and contracts.
    if (run.real) {
        if (run.hero.run?.questKey === run.questKey) run.hero.run.cleared = run.room;
        // The clear goes in the hero's run book, for Expeditions.
        recordHandClear(run.state, run.hero, run.questKey, run.modifiers, run.clock);
        completeClear(run.state, run.hero, quests[run.questKey]);
    }
}

// A real run reveals what it meets, as the auto-battle does: the encounter's stats on the quest
// panel, and the ambition boss once it's fought.
function noteSeen(run: RiftRun) {
    if (!run.real) return;
    const progress = getQuestProgress(run.state, run.questKey);
    if (!run.extra && !progress.seen.includes(run.room)) progress.seen.push(run.room);
    if (run.extra === 'boss') progress.bossFought = true;
}

function enterRoom(run: RiftRun, extra: Extra | null, hp: number) {
    const {state, hero} = run;
    const stats = getCachedStats(state, hero);
    // Lifeless: ward doesn't refill between rooms.
    const ward = run.arena.rules.has('noRecovery') ? run.arena.hero.ward : stats.maxWard * (run.gear ?? 1);
    run.extra = extra;
    const before = run.arena.hero.ward;
    run.arena = createArena(state, hero, run.questKey, run.room, roomOptions(run, extra, hp, ward));
    // The refill between rooms counts as ward regained, as in the auto-battle.
    if (run.real && hero.run?.questKey === run.questKey && hero.run.stats) hero.run.stats.wardGained += Math.max(0, run.arena.hero.ward - before);
    noteSeen(run);
    noteResume(run);
    run.bags = [];
    run.roomDrops = 0;
    run.door = null;
}

function nextRoom(run: RiftRun) {
    const {arena, state} = run;
    const quest = quests[run.questKey];
    const lifeless = arena.rules.has('noRecovery');
    if (run.real && !run.extra) getQuestProgress(state, run.questKey).bestEncounter = Math.max(getQuestProgress(state, run.questKey).bestEncounter, run.room);
    if (run.real && !run.extra && run.hero.run?.questKey === run.questKey) run.hero.run.cleared = Math.max(run.hero.run.cleared, run.room);
    // Bags left on the floor come along.
    lootAll(run);
    // Life carries over, plus a little from the walk. Lifeless: nothing.
    const maxHealth = arena.stats.maxHealth;
    const hp = lifeless ? arena.hero.hp : arena.hero.hp + ROOM_HEAL * maxHealth;
    if (run.room >= quest.encounters.length - 1) {
        // The boss's and rite's rewards come in their legendary bag (looted on the way out with the rest).
        if (run.extra === 'bonus') winExtra(run, run.extra);
        const extra = run.extras.shift();
        if (!extra) { finish(run); return; }
        enterRoom(run, extra, hp);
        run.notes.push(EXTRA_NAME[extra]);
        return;
    }
    run.room++;
    enterRoom(run, null, hp);
    run.notes.push(`Room ${run.room + 1}`);
}

// A raid by hand (Rift Walk worlds): the hero steps into the attempt's room against its boss, as the
// front of the line. The attempt stays the raid engine's (engine/raids.ts): its clock, its line and
// queue, its shared boss life, its abilities and its rewards. The rest of the line fights on in the
// auto-battle beside the hero; while the room is up the boss's own attacks come at the hero as
// patterns, and the raid-wide abilities that reach them land as telegraphed strikes on them.
export function createRaidRun(state: GameState, hero: Adventurer, raidKey: string): RiftRun | null {
    const member = heroRaid(state, hero.id);
    const boss = member && raidBoss(member.attempt, member.def);
    if (!member || member.def.key !== raidKey || !boss) return null;
    // The room is the line's: led by the hero asked for if they're fighting in it, else whoever is.
    const fighter = raidFighters(state, member.attempt);
    const lead = fighter.includes(hero) ? hero : fighter[0];
    if (lead) hero = lead;
    const questKey = raidQuestKey(raidKey);
    const quest = quests[questKey];
    const room = quest.encounters.length - 1;
    const seed = Date.now() % 1e9;
    const run: RiftRun = {
        state, hero, questKey, room, danger: 1, real: true, seed, modifiers: [], fightKeys: [], stacks: {corrosion: 0, karma: 0}, extras: [], extra: null,
        bonuses: getRewardBonuses(quest, []),
        arena: createArena(state, hero, questKey, room, {seed, hp: Math.max(1, hero.hp), ward: hero.ward, lineup: [member.def.boss], solo: true, raid: true}),
        earned: emptyHaul(), bags: [], roomDrops: 0, door: null, result: 'running', clock: 0, notes: [], looted: [], dropped: [], picked: [],
        raid: raidKey,
    };
    // Nobody fighting just now (all down or still to step in): the room waits for the next one.
    if (!lead) run.result = 'lost';
    syncRaidBoss(run);
    return run;
}

// The heroes fighting in an attempt's line, front first.
export function raidFighters(state: GameState, attempt: {line: string[]}): Adventurer[] {
    return attempt.line.map(id => state.adventurers.find(a => a.id === id)).filter((a): a is Adventurer => a?.activity.kind === 'fighting');
}

// Another of the line's heroes takes the room over: the player switched to them, or (`fresh`) they
// step in after the room's last hero fell.
export function takeOverRaid(run: RiftRun, hero: Adventurer, fresh = false): boolean {
    const member = heroRaid(run.state, hero.id);
    if (!run.raid || member?.def.key !== run.raid || !raidFighters(run.state, member.attempt).includes(hero)) return false;
    run.hero = hero;
    takeOverHero(run.arena, run.state, hero, fresh);
    run.erosion = undefined;
    run.result = 'running';
    syncRaidBoss(run);
    return true;
}

// The room's boss carries the attempt's boss's life: what the hero took off since the last step goes
// to the attempt, and what the rest of the line took comes back.
// The raid's boss fell with its room up (whoever landed the blow): it dies where it stands, the
// room's bullets go, and a boss bag drops there with what the kill paid (`lines`).
export function winRaid(run: RiftRun, lines: string[]) {
    if (run.raidWon) return;
    const {arena} = run;
    const body = arena.monsters.find(m => m.boss);
    const at = body ? {x: body.x, y: body.y} : arena.lastKill ?? {x: arena.w / 2, y: arena.h / 2};
    if (body) arena.events.push({kind: 'kill', x: body.x, y: body.y});
    arena.monsters = [];
    arena.bullets = []; arena.hazards = []; arena.emitters = [];
    arena.flashes.push({kind: 'burst', x: at.x, y: at.y, radius: 150, color: '#ffe066', t: 0.9, max: 0.9});
    arena.result = 'won';
    run.raidHp = 0;
    // The bag sits inside the walls, clear of the hero.
    const x = Math.max(WALL + 30, Math.min(arena.w - WALL - 30, at.x)), y = Math.max(WALL + 30, Math.min(arena.h - WALL - 30, at.y));
    run.bags.push({x, y, tier: 'M', loot: [], gold: 0, xp: 0, lines});
    run.dropped.push({tier: 'M', premium: false});
    run.raidWon = {t: 0, picked: false};
}

function syncRaidBoss(run: RiftRun) {
    const member = heroRaid(run.state, run.hero.id);
    const boss = member && raidBoss(member.attempt, member.def);
    const body = run.arena.monsters.find(m => m.boss);
    if (!boss) return;
    // Felled in the room: the blow takes what life it had left.
    if (!body) { if (run.raidHp) boss.hp -= run.raidHp; run.raidHp = 0; return; }
    if (run.raidHp !== undefined) boss.hp -= Math.max(0, run.raidHp - body.hp);
    body.maxHp = boss.maxHp;
    body.hp = Math.max(0, boss.hp);
    run.raidHp = body.hp;
}

// A raid-wide ability that reached the hero: a telegraphed strike where they stand, sized as the
// auto-battle sizes it (a multiple of one of the boss's hits).
function raidStrike(run: RiftRun, hit: RaidHit) {
    const {arena} = run;
    const body = arena.monsters.find(m => m.boss);
    const base = body && arena.monsterStats[body.key]?.plan.regular[0];
    // Gloamjaw's burrowing is the room's own fight (sim.ts tickWorm), not strikes on the hero.
    if (!body || !base || body.key === 'gloamjaw') return;
    const attack = {...base, name: hit.name, spell: !!hit.spell, types: hit.type ? {[hit.type]: 1} : base.types, color: hit.type ? TYPE_COLOR[hit.type] : base.color, applies: hit.applies, turnDamage: base.turnDamage * hit.damage};
    raidAbility(arena, body, attack, base.turnDamage * hit.damage, hit.effect);
    run.notes.push(hit.name);
}

function stepRaid(run: RiftRun, input: ArenaInput, dt: number) {
    const {state, hero, arena} = run;
    // Won: the room falls quiet and the hero can walk to the boss's bag.
    if (run.raidWon) {
        run.raidWon.t += dt;
        stepArena(arena, input, dt);
        arena.kills = [];
        for (const b of run.bags) if (Math.hypot(b.x - arena.hero.x, b.y - arena.hero.y) < BAG_RADIUS + HERO_RADIUS + 6) pickUp(run, b);
        run.bags = run.bags.filter(b => b.lines);
        return;
    }
    const member = heroRaid(state, hero.id);
    // The attempt ended (a kill, the time limit, a retreat) or the hero left its line.
    if (!member || member.def.key !== run.raid || !member.attempt.line.includes(hero.id) || hero.activity.kind !== 'fighting') {
        // Gone with the boss's last life: the kill. Otherwise the hero simply steps back.
        run.result = !member && (run.raidHp ?? 1) <= 0 ? 'cleared' : 'returned';
        return;
    }
    const a = hero.activity;
    // The auto-battle may have fought for them while the room was away: carry on from there.
    arena.hero.hp = Math.min(arena.stats.maxHealth, hero.hp);
    arena.hero.ward = Math.min(wardCap(arena.stats), hero.ward ?? 0);
    for (const hit of a.incoming?.splice(0) ?? []) raidStrike(run, hit);
    // Erosion, as in the auto-battle: a stack every EROSION_EVERY seconds of the hero's time in the
    // fight (their fight clock, kept here while the room fights for them).
    a.clock = (a.clock ?? 0) + dt;
    const stacks = erosionStacks(a.clock);
    if (stacks !== run.erosion) {
        run.erosion = stacks;
        arena.stats = erode(corrode(arena.baseStats, arena.stacks.corrosion), stacks);
        arena.hero.hp = Math.min(arena.hero.hp, arena.stats.maxHealth);
        arena.hero.ward = Math.min(arena.hero.ward, wardCap(arena.stats));
    }
    syncRaidBoss(run);
    // The storm of the moment (the Maelstrom's cycle), as the raid has it.
    arena.storm = raidStorm[run.raid!];
    stepArena(arena, input, dt);
    noteLowest(run);
    run.clock += dt;
    // Raids pay at the kill, for the whole attempt: nothing per monster.
    arena.kills = [];
    syncRaidBoss(run);
    hero.hp = Math.max(0, arena.hero.hp);
    hero.ward = arena.hero.ward;
    if (arena.result === 'lost') {
        // Down, as in the auto-battle: the raid moves them out of the line to recover.
        run.result = 'lost';
        hero.hp = 0;
        startRest(state, hero, run.questKey, true);
    }
}

// A real run keeps the auto-battle's run recap on the hero's run record, so the run panel's recap
// and the recap panel show it as they do any run: the room fills it in as it fights.
function bindRecap(run: RiftRun) {
    const {arena, hero} = run;
    if (!run.real || hero.run?.questKey !== run.questKey) { arena.rec = undefined; return; }
    arena.rec = hero.run.stats ??= emptyRunStats();
    arena.runRecord = hero.run;
    if (!arena.recLabel) {
        const names = [...new Set(arena.monsters.map(m => monsters[m.key]?.name ?? m.key))].join(', ');
        const where = run.raid ? `Encounter ${run.room + 1}` : run.extra === 'boss' || run.extra === 'rite' ? EXTRA_NAME[run.extra] : `Encounter ${run.room + 1}${run.extra === 'bonus' ? ' (bonus)' : ''}`;
        arena.recLabel = `${where} · ${names}`;
    }
}
function noteLowest(run: RiftRun) {
    const {arena} = run;
    if (arena.rec && arena.result !== 'won') arena.rec.lowestHp = Math.min(arena.rec.lowestHp, Math.max(0, arena.hero.hp) / Math.max(1, arena.stats.maxHealth));
}

// Gear changed mid-room (a weapon swapped, a ring taken off): the hero in the room picks up the new
// stats and attack pattern at once. Life and ward only shrink to fit: swapping gear never heals.
function syncGear(run: RiftRun) {
    if (!run.real) return;
    const {arena, state} = run;
    const hero = state.adventurers.find(a => a.id === arena.heroId) ?? run.hero;
    const fresh = getCachedStats(state, hero);
    if (fresh === arena.baseStats) return;
    arena.baseStats = fresh;
    arena.stats = corrode(fresh, run.stacks.corrosion);
    arena.strikes = heroStrikes(state, hero, fresh);
    arena.hero.strike %= arena.strikes.length;
    arena.ailmentBonus = heroAilmentBonus(fresh);
    arena.hero.hp = Math.min(arena.stats.maxHealth, arena.hero.hp);
    arena.hero.ward = Math.min(wardCap(arena.stats), arena.hero.ward);
}

export function stepRun(run: RiftRun, input: ArenaInput, dt = TICK) {
    if (run.result !== 'running') return;
    bindRecap(run);
    syncGear(run);
    if (run.raid) { stepRaid(run, input, dt); return; }
    const {arena} = run;
    const wasFighting = arena.result === 'fighting';
    stepArena(arena, input, dt);
    if (wasFighting) noteLowest(run);
    if (wasFighting) run.clock += dt;
    for (const kill of arena.kills) killDrop(run, kill);
    arena.kills = [];
    // A real run's life is the hero's life: the guild's bars follow it as it changes.
    if (run.real) run.hero.hp = Math.max(0, run.arena.hero.hp);
    if (arena.result === 'lost') {
        run.result = 'lost';
        clearResume(run);
        if (run.real) {
            // As an auto-battle defeat: the furthest room reached, the log line, then the wound.
            const {state, hero, questKey} = run;
            if (!run.extra) getQuestProgress(state, questKey).bestEncounter = Math.max(getQuestProgress(state, questKey).bestEncounter, run.room - 1);
            const by = [...new Set(arena.monsters.filter(m => m.hp > 0).map(m => monsters[m.key]?.name ?? m.key))].join(', ') || 'the room';
            addLog(state, questKey, `Defeated at ${run.extra ? EXTRA_NAME[run.extra].toLowerCase() : `encounter ${run.room + 1}`} by ${by}`, 'loss');
            if (hero.run?.questKey === questKey) hero.run.defeatedAt = run.room;
            hero.hp = 0;
            startRest(state, hero, questKey, true);
        }
        return;
    }
    // Bags can be picked up mid-fight.
    const {hero} = arena;
    for (const b of run.bags) if (Math.hypot(b.x - hero.x, b.y - hero.y) < BAG_RADIUS + HERO_RADIUS + 6) pickUp(run, b);
    run.bags = run.bags.filter(b => b.loot.length || b.gold || b.xp || b.legendary || b.lines);
    if (arena.result !== 'won') return;
    // Cleared: what a reload would find stays up to date (bags picked up, life).
    const resume = run.door && run.state.riftResume?.cleared && run.state.riftResume.heroId === run.hero.id ? run.state.riftResume : null;
    if (resume) { resume.bags = run.bags; resume.hp = arena.hero.hp; }
    if (!run.door) {
        const at = arena.lastKill ?? {x: arena.w / 2, y: arena.h / 2};
        const bag: Bag | null = run.extra === 'boss' || run.extra === 'rite'
            ? {x: at.x, y: at.y, tier: 'M', loot: [], gold: 0, xp: 0, legendary: run.extra}
            : roomRewards(run);
        if (bag) { run.bags.push(bag); run.dropped.push({tier: bag.tier, premium: bag.loot.some(l => l.premium)}); }
        const quest = quests[run.questKey];
        const last = run.room === quest.encounters.length - 1;
        // A full clear reveals its extra fights at once, so the door can say what waits.
        if (last && !run.extra) {
            run.extras = rollExtras(run);
            for (const e of run.extras) run.notes.push(`${EXTRA_NAME[e]} awaits`);
        }
        openDoor(run);
        noteCleared(run);
    }
    const d = run.door!;
    // How far the hero is from the zone (0 inside it).
    const z = d.zone, gapOff = Math.hypot(Math.max(z.x - hero.x, 0, hero.x - z.x - z.w), Math.max(z.y - hero.y, 0, hero.y - z.y - z.h));
    if (gapOff < HERO_RADIUS) nextRoom(run);
}

// The exit gap opens with its door.
function openDoor(run: RiftRun) {
    const {arena} = run;
    const way = arena.layout.exits[0];
    openGap(arena, way);
    run.door = {...gapCenter(way, arena.w, arena.h), zone: doorZone(way, arena.w, arena.h)};
}

// A gap's whole opening, from wall end to wall end, reaching DOOR_DEPTH in from the wall's face.
function doorZone(g: Gap, w: number, h: number): Rect {
    const r = gapRect(g, w, h);
    if (g.side === 'left') return {...r, w: r.w + DOOR_DEPTH};
    if (g.side === 'right') return {...r, x: r.x - DOOR_DEPTH, w: r.w + DOOR_DEPTH};
    if (g.side === 'top') return {...r, h: r.h + DOOR_DEPTH};
    return {...r, y: r.y - DOOR_DEPTH, h: r.h + DOOR_DEPTH};
}

function pickUp(run: RiftRun, b: RiftRun['bags'][number]) {
    if (b.lines) {
        run.picked.push(b.tier);
        run.notes.push(...b.lines);
        b.lines = undefined;
        if (run.raidWon) run.raidWon.picked = true;
        return;
    }
    if (b.legendary) { run.picked.push('M'); winExtra(run, b.legendary); b.legendary = undefined; return; }
    earn(run, b);
    run.picked.push(b.tier);
    run.looted.push(b.loot.map(l => ({material: l.material, amount: l.amount})));
    if (b.gold) run.notes.push(`+${b.gold} gold`);
    b.loot = []; b.gold = 0; b.xp = 0;
}

// Leaving a real run early: what was earned stays, and the hero rests at the guild as after a
// recall from a quest.
export function abandonRun(run: RiftRun) {
    if (run.result !== 'running') return;
    lootAll(run);
    run.result = 'returned';
    clearResume(run);
    if (run.real && run.hero.activity.kind === 'rift') startRest(run.state, run.hero, run.questKey, false);
}

// Everything still on the floor, as the hero leaves the room (the view plays one pickup sound).
export function lootAll(run: RiftRun) {
    for (const b of run.bags) pickUp(run, b);
    run.bags = [];
}

// Debug mode: straight into another of the quest's rooms (any bags left are looted), with full life and ward.
export function jumpToRoom(run: RiftRun, room: number) {
    if (run.result !== 'running') return;
    lootAll(run);
    run.room = Math.max(0, Math.min(quests[run.questKey].encounters.length - 1, room));
    run.extras = [];
    enterRoom(run, null, Infinity);
    run.arena.hero.hp = run.arena.stats.maxHealth;
    run.arena.hero.ward = run.arena.stats.maxWard;
    run.notes.push(`Room ${run.room + 1}`);
}

export function drainRunLoot(run: RiftRun): RiftRun['looted'] {
    const out = run.looted;
    run.looted = [];
    return out;
}
export function drainRunNotes(run: RiftRun): string[] {
    const out = run.notes;
    run.notes = [];
    return out;
}
