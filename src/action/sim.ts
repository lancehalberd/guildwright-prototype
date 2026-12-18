// Rift Walk action mode: a real-time top-down arena where the player pilots one hero against one
// encounter's monsters. No DOM here (see ui/arena.ts), so scripts can drive it. Nothing in the arena
// touches the save: it reads the hero's stats and the quest data only.
//
// Phase 2 (combat core): every weapon type has its own shot pattern, monsters fire patterns from
// their own kits (action/patterns.ts), and ailments work both ways.
//
// The damage pipeline reuses the auto-battle's rules (engine/stats.ts): the hero's per-hit damage,
// roll range, crit levels (crit chance has no cap: past 100% it keeps adding crit levels), the
// hit-rating chain for extra hits, monster armor and resistances; and on the way in, evasion with
// Exposed, block, armor, resistances and ward. Ailments use engine/ailments.ts.
import {itemTypes} from '../data/items';
import {bloodPactBonus, CLEAVE_LONE_GUARD, FORK_CHANCE, FORK_SHARE, COUNTER_DAMAGE, EXPLOIT_PER_AILMENT, FURY_PER_MISSING, HEX_PER_SECOND, rampageGain, RAMPAGE_DRAIN, RIPOSTE_CRIT, SIPHON_RESTORE, SPELLWARD_HEAL} from '../data/passives';
import {BOLT_CRIT_LEVELS, BOLT_EVERY, BRAMBLE_BLOCK_SHARE, BRAMBLE_SHARE, CAPACITOR_HITS, CAPACITOR_SHOCK_MULT, DEATH_HELD_BYPASS, DRAIN_CAP, DRAIN_STEP, FURNACE_SHARE, HIVE_DAMAGE, NEVER_THERE_DODGE, NIGHT_FROST_CHILL, REBIRTH_BURST, REBIRTH_LIFE, STONE_SKIN, STRIKES_ONCE_MORE, TAILWIND_SECONDS, TAILWIND_SPEED, VENOM_STACKS, WILL_CAP, WILL_EVERY, WILL_STEP, type SignatureKey} from '../data/signatures';
import {encounterPower, monsterBaseline, monsters as monsterDefs, quests} from '../data/quests';
import {AILMENT_CHANCE, ailmentSeconds, BLEED_SECONDS, BLIND_CAP, blindFactor, BURN_SECONDS, BURN_SHARE, CHILL_CAP, GALE_CAP, galeFactor, inflict, MIN_DOT_DPS, shockFactor, SHOCK_CAP, slowFactor, SNARE_CAP, SUNDER_CAP, sunderFactor, tickAilments, tickBleed, WEAKEN_CAP, weakenFactor, type AilmentBonus} from '../engine/ailments';
import {encounterLineup, getMonsterStats, kitDamageFactor, RECOVERY_BAND, RECOVERY_WINDOW, REFLECT_SOURCE, RIPOSTE_WINDOW, softCapRecovery, type MonsterStats} from '../engine/runner';
import {corrode, corrosionStackChance, KARMA_DPS, REFLECT_SHARE} from '../engine/rules';
import {armorReduce, getCachedStats, hitChance, hitRating, mitigateByType, mitigateDamage, penetrate, resolveItemRef, rollCritLevels, type AdventurerStats} from '../engine/stats';
import type {AbilityAilment, Adventurer, Ailments, DamageMap, DamageType, Element, GameState, ItemTypeKey, QuestRule, RunStats} from '../engine/types';
import {BOSS_SIGNATURE, DEFAULT_SIGNATURE, HOLD_DISTANCE, monsterPlan, PATTERN_EXPECT, TYPE_COLOR, ZONE_PATTERNS, type Attack, type MonsterPlan, type PatternKind} from './patterns';

export const TICK = 1 / 60;
// The largest room (the boss arena). Each room's size comes from its encounter tier: commons fight
// in tighter rooms, so a pack's bullets fill them.
export const ARENA_W = 960;
export const ARENA_H = 600;
// Room sizes include the border walls (WALL each side), so the floor inside is the size playtested
// before walls: 720 x 450, 840 x 525 and 960 x 600.
export const ROOM_SIZE: Record<'C' | 'U' | 'R', {w: number, h: number}> = {C: {w: 800, h: 530}, U: {w: 920, h: 605}, R: {w: ARENA_W + 80, h: ARENA_H + 80}};

// Tuning dials.
// Every monster bullet's damage is multiplied by this. 1 = an average dodger takes the curve's DPS.
export const DANGER = 0.7;
// Boss rooms (the final encounter, raids, extra fights) hit this much harder again: their patterns
// can be read and dodged entirely, and a hero in trouble can walk out, so they should outpace the
// auto-battle's damage on average (Chris). Gloamjaw scales its own attacks instead (WORM_DAMAGE).
export const BOSS_DANGER = 2;
// Each listed monster spawns as a pack this big; life and damage are divided so the room's totals
// still match the encounter's curve.
export const PACK = {C: 2, U: 2, R: 1};
// Rooms last longer than auto-battle encounters, since dodging takes time away from shooting.
// Monster life is the curve's times this.
export const LIFE_SCALE = 4;
// A lone monster (a boss room) takes every hit itself, with no pack to share them: half the scale.
export const SOLO_LIFE_SCALE = 2;
export const HERO_RADIUS = 9;
// A raid boss's body: twice a boss's, as it's drawn twice the size (Chris).
export const RAID_BOSS_RADIUS = 52;
export const HERO_SPEED = 252;
// +1% movement speed per this much Dex.
export const DEX_PER_SPEED = 10;
// Block only works on bullets arriving within this angle of the aim direction.
export const BLOCK_ARC = Math.PI / 3;
// Blind throws the hero's aim off by up to this many radians at full blind.
export const BLIND_SPREAD = 0.7;
// Every monster bullet's speed is multiplied by this.
export const BULLET_SPEED = 1.25;
// Melee monsters stop closing in at this distance, and lunge this fast for this long.
export const MELEE_HOLD = 110;
export const LUNGE_SPEED = 560;
export const LUNGE_TIME = 0.3;

// Weapon shot patterns. Each shot carries one full hit of the strike that fired it, times `share`.
export type WeaponKind = 'sword' | 'axe' | 'dagger' | 'wand' | 'greatsword' | 'bow' | 'staff' | 'unarmed';
export interface WeaponPattern {
    // Angle offsets of the projectiles fired together.
    spread: number[]
    speed: number
    range: number
    radius: number
    share: number
    // Passes through monsters, hitting each once.
    pierce?: boolean
    // Turns toward the nearest monster, radians a second.
    homing?: number
    // Bursts on first contact or at the end of its range, hitting everything within this radius.
    explode?: number
    // A melee sweep: hits everything within `range` and `arc` radians either side of the aim, at once.
    arc?: number
}
export const WEAPONS: Record<WeaponKind, WeaponPattern> = {
    // One wide blade wave, medium range.
    sword: {spread: [0], speed: 560, range: 280, radius: 16, share: 1},
    // A close cleave that hits every monster in front.
    axe: {spread: [0], speed: 0, range: 120, radius: 0, share: 1, arc: 0.95},
    // Two fast knives; both landing is a bit more than one hit, to pay for the narrow shots.
    dagger: {spread: [-0.07, 0.07], speed: 720, range: 360, radius: 6, share: 0.6},
    // A seeking bolt, long range.
    wand: {spread: [0], speed: 470, range: 440, radius: 8, share: 1, homing: 3},
    // A slow, huge wave that passes through the whole pack.
    greatsword: {spread: [0], speed: 420, range: 240, radius: 28, share: 1, pierce: true},
    // A long arrow that pierces.
    bow: {spread: [0], speed: 760, range: 560, radius: 6, share: 1, pierce: true},
    // An orb that bursts on contact.
    staff: {spread: [0], speed: 380, range: 380, radius: 10, share: 1, explode: 70},
    // Short, quick punches.
    unarmed: {spread: [0], speed: 520, range: 110, radius: 12, share: 1},
};

export type Rng = () => number;
// Seeded RNG (mulberry32), so a run can be replayed from its seed.
export function seeded(seed: number): Rng {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

export interface HeroBody {
    x: number
    y: number
    hp: number
    ward: number
    // Seconds until the next shot.
    cooldown: number
    // Radians, 0 = right.
    aim: number
    ailments: Ailments
    // Which strike fires next (dual wielding alternates).
    strike: number
    // Seconds since last hurt, for the flash.
    hurt: number
    // Velocity this tick, for monsters that lead their shots.
    vx: number
    vy: number
}

export interface HeroStrike {
    kind: WeaponKind
    damage: Record<DamageType, number>
    attacksPerSecond: number
}

export type MonsterPhase = 'move' | 'cast' | 'windup' | 'lunge' | 'dive';

export interface MonsterBody {
    // Black Pearl's sap on its damage; Strikes Once's first hit taken; Foresight's first attack made.
    drained?: number
    hitOnce?: boolean
    foreseen?: boolean
    id: number
    key: string
    x: number
    y: number
    hp: number
    maxHp: number
    radius: number
    phase: MonsterPhase
    // Seconds until its next regular attack, and which one is next.
    regular: number
    regularIndex: number
    // Seconds until each ability is ready.
    cooldowns: number[]
    // Seconds left in the current phase.
    timer: number
    // The attack it is winding up, casting or lunging with.
    attack?: Attack
    // Lunge or dive direction and target.
    dx: number
    dy: number
    tx: number
    ty: number
    // Already hit the hero during this lunge.
    struck: boolean
    // Seconds since it last took a hit, for the hit flash.
    hurt: number
    // Circling direction for keeping distance.
    strafe: 1 | -1
    ailments: Ailments
    // Buffs, each with seconds left.
    guard?: {amount: number, t: number}
    evade?: {amount: number, t: number}
    haste?: {amount: number, t: number}
    ward: number
    // Seconds alive (rising will).
    age: number
    // Life thresholds passed (summon and shatter).
    thresholds: number
    // A shard or summon: the monster that called it.
    parent?: number
    // A boss (the boss room's monster): roars passed (see BOSS_SIGNATURE).
    boss?: boolean
    rage?: number
    // Underground: can't be seen, hit or targeted (Gloamjaw burrowing).
    hidden?: boolean
    // Gloamjaw's fight (see tickWorm).
    worm?: WormState
    // A boss's phase: seconds left of the set piece it's unleashing (shielded and still meanwhile).
    channel?: number
}

// What the auto-battle keeps on a hero's fight, kept here for the room: passives' and signatures'
// running counts and timers.
export interface HeroFx {
    // Rampage: rage from damage taken.
    rage: number
    // Riposte: when recent dodges happened. Tailwind: the same, for attack speed.
    dodges: number[]
    tailwind: number[]
    // Counterstrike (blocks) and The Hive Answers (dodges): free attacks owed.
    counters: number
    hive: number
    // The Perfect Strike: attacks since the last Thunderbolt.
    bolts: number
    // Capacitor: lightning built up, and lightning hits towards the release.
    charge: number
    chargeHits: number
    // Made to Last: blocked damage for the next hit.
    stored: number
    // Blood pact: leech and life on hit healing over their second.
    leech: {perSecond: number, left: number, onHit?: boolean}[]
    // Leech in the last second, for its soft cap.
    recovered: {at: number, amount: number}[]
    // Rebirth used (practice runs, where there's no run record).
    reborn?: boolean
    // Rift Walk's answer to face-tanking. Winded (0 to 1): each recovery adds its share of the pool
    // (max HP + max ward), cuts later recovery by that much and caps it at (1 - winded) of the pool a
    // second; it falls WINDED_DECAY a second once WINDED_PAUSE has passed without a hit.
    winded: number
    // Recovery in the last second, for Winded's cap.
    winds: {at: number, amount: number}[]
    // Exposed (a room's): stacks from touches, each cutting the chance to evade, dodge and block;
    // and the clearing under way since the last touch (seconds to the next, stacks it takes).
    exposure: number
    exposeIn: number
    exposeTake: number
    // When the last bullet, zone or lunge touched the hero (avoided or not).
    touchedAt: number
}
export function heroFx(arena: Arena): HeroFx {
    return arena.fx ??= {rage: 0, dodges: [], tailwind: [], counters: 0, hive: 0, bolts: 0, charge: 0, chargeHits: 0, stored: 0, leech: [], recovered: [],
        winded: 0, winds: [], exposure: 0, exposeIn: 0, exposeTake: 1, touchedAt: -Infinity};
}

export interface Shot {
    x: number
    y: number
    vx: number
    vy: number
    // Distance left before it fades.
    range: number
    radius: number
    kind: WeaponKind
    strike: number
    share: number
    hit: number[]
    // A Follow-through fork: it seeks this monster and never forks again.
    seek?: number
    // The Perfect Strike's Thunderbolt.
    bolt?: boolean
    // Riposte's crit chance when it was fired.
    crit?: number
    // Cleave: how much bigger it is (its burst too).
    size?: number
    // Who fired it: the hero's stats and weapons then. It lands with them even after another hero
    // takes the room over or the gear changes.
    by?: Shooter
}
export type Shooter = Pick<Arena, 'stats' | 'baseStats' | 'strikes' | 'ailmentBonus'>;
const shooter = (arena: Arena): Shooter => ({stats: arena.stats, baseStats: arena.baseStats, strikes: arena.strikes, ailmentBonus: arena.ailmentBonus});
// A shot lands with its shooter's stats and weapons (the room's own are put back after).
function landsAs<T>(arena: Arena, by: Shooter | undefined, f: () => T): T {
    if (!by || by.strikes === arena.strikes && by.stats === arena.stats) return f();
    const now = shooter(arena);
    Object.assign(arena, by);
    try { return f(); } finally { Object.assign(arena, now); }
}

export interface Bullet {
    x: number
    y: number
    vx: number
    vy: number
    life: number
    radius: number
    damage: number
    attack: Attack
    // The monster that fired it, for drain.
    from: number
    homing?: number
    // A slow glob that leaves a lingering zone where it stops.
    puddle?: boolean
    // Breaks into a ring of this many bullets where it stops.
    burst?: number
    // Sheds a turning four-way nova of small bullets as it flies (the troll's boulder).
    spiral?: {every: number, t: number, angle: number}
    // Area denial: slows by this much speed per second, then rests where it stopped for `linger` seconds.
    decel?: number
    linger?: number
}

// A telegraphed zone: it warns for `warn` seconds, then strikes once (circles and lines) or stays
// for `linger` seconds and strikes whoever stands in it every `every` seconds (puddles).
export interface Hazard {
    kind: 'circle' | 'line'
    x: number
    y: number
    // Line end and half width.
    x2: number
    y2: number
    radius: number
    warn: number
    maxWarn: number
    linger: number
    tick: number
    damage: number
    attack: Attack
    from: number
    // Bullets thrown out when it goes off, and the angle of the first (so the warning can show them).
    ring?: number
    ringOff?: number
    // Whether going off hurts whoever stands in it. A bullet nova's zone only marks where the
    // bullets start; it does not hurt by itself.
    strike?: boolean
    // A beam from the monster itself: it holds still while it warns, and the beam is gone if it falls first.
    beam?: boolean
    // Drawn out from where the monster stood (a cone's rays, a chain's first link): it holds still
    // while it warns, so the attack stays joined to it.
    anchor?: boolean
    // A lingering zone: whether the hero stood in it last step (stepping in counts as a touch).
    stoodIn?: boolean
}

// Effects with no rules, for the view: cleaves, bursts, zone flashes, casts.
export interface Flash {
    kind: 'cleave' | 'burst' | 'zone' | 'line' | 'buff' | 'aim'
    x: number
    y: number
    x2?: number
    y2?: number
    radius: number
    angle?: number
    arc?: number
    color: string
    t: number
    max: number
}

// The boulder's spiral: a four-way nova every SPIRAL_EVERY seconds, turning SPIRAL_TURN radians each time,
// each bullet dealing SPIRAL_DAMAGE of the boulder's own hit.
const SPIRAL_EVERY = 0.08, SPIRAL_TURN = 0.55 * 0.25 * 0.75, SPIRAL_DAMAGE = 0.3;
// The boulder flies at a quarter of the usual bullet pace, so its spiral lasts.
const BOULDER_SPEED = 47.5;
// The farthest it is thrown (seconds of flight times its speed).
const BOULDER_REACH = 456;
// Bosses whose remote, telegraphed novas (a ground strike's ring) slow to a stop and rest on the
// ground as area denial: how far out they stop, and seconds resting. Novas fired from the boss
// itself keep their speed.
const AREA_DENIAL = new Set(['troll']);
// The mark a ground nova shows where its bullets will start.
const GROUND_MARK = 30;
const DENIAL_REACH = 120, DENIAL_LINGER = 2;
function denial(b: Bullet, reach: number) {
    const speed = Math.hypot(b.vx, b.vy), stop = 2 * reach / speed;
    b.decel = speed / stop;
    b.linger = DENIAL_LINGER;
    b.life = stop + 1;
}

// Bullets fired a few at a time (sweeps, spirals, bursts).
interface Emitter {
    from: number
    attack: Attack
    every: number
    t: number
    left: number
    i: number
    fire: (arena: Arena, m: MonsterBody, i: number) => void
    // The monster holds still until it has fired (a snipe down its aim line, a volley's repeats).
    anchor?: boolean
}

// What the view shows as it happens: damage numbers, dodges, blocks, ailments.
export interface ArenaEvent {
    kind: 'hit' | 'heroHit' | 'dodge' | 'block' | 'kill' | 'ailment' | 'heal'
    x: number
    y: number
    amount?: number
    critLevels?: number
    hits?: number
    // Share of the target's pool the hit took: the monster's max life, or the hero's life plus ward.
    frac?: number
    text?: string
    color?: string
}

export interface MonsterInfo extends MonsterStats {
    plan: MonsterPlan
}

export interface Arena {
    rng: Rng
    seed: number
    // Room size.
    w: number
    h: number
    pack: number
    danger: number
    modifiers: string[]
    // Where the last monster fell, for the room's loot.
    lastKill?: {x: number, y: number}
    // Monsters that fell this step, for loot (summons and shards carry their caller's id).
    kills: {key: string, x: number, y: number, parent?: number}[]
    clock: number
    questKey: string
    encounterIndex: number
    heroId: string
    stats: AdventurerStats
    strikes: HeroStrike[]
    hero: HeroBody
    monsters: MonsterBody[]
    shots: Shot[]
    // Follow-through forks made this step, joined to the shots after it.
    forks: Shot[]
    bullets: Bullet[]
    hazards: Hazard[]
    flashes: Flash[]
    emitters: Emitter[]
    events: ArenaEvent[]
    result: 'fighting' | 'won' | 'lost'
    // Monster stats by key, already divided for the pack, with their pattern plans.
    monsterStats: Record<string, MonsterInfo>
    // Clock time until which each monster kind's ability (key:index) is locked for its pack.
    locks: Record<string, number>
    // A raid's storm of the moment (the Maelstrom's cycle), set by its room; and seconds to its next
    // storm strike, and the storm those strikes last saw (to call out a change).
    storm?: Element
    stormBeat?: number
    stormSeen?: Element
    // Area rules in force (engine/rules.ts), and the run's stacks, shared with the run so they
    // carry from room to room. A rite boss's room swaps its rules by the boss's life.
    rules: Set<QuestRule>
    stacks: RuleStacks
    ritePhases?: {boss: string, phases: QuestRule[][], base: QuestRule[]}
    // The hero's stats before Corrosion.
    baseStats: AdventurerStats
    layout: RoomLayout
    // What blocks right now: the layout's walls and every gap's gate until it's opened.
    solid: Rect[]
    // Chill and shock on monsters compare a hit with this (an average monster's life here).
    ailmentThreshold: number
    ailmentBonus: AilmentBonus
    nextId: number
    // Tallies for the end card.
    tally: {shots: number, hits: number, crits: number, dealt: number, taken: number, dodged: number, blocked: number, bulletsFired: number, bulletsTaken: number, ailments: number, takenBy: Record<string, number>, forks?: number}
    // A real run: the auto-battle's run recap (the hero's run record), kept as the room fights, and
    // this room's line in it (action/run.ts sets both).
    rec?: RunStats
    recLabel?: string
    // The hero's run record (a real run), for what lasts the whole run (Rebirth).
    runRecord?: {reborn?: boolean}
    // The hero's combat state for this room, as the auto-battle keeps on its fight (combatState).
    fx?: HeroFx
}

export interface ArenaInput {
    // Movement, each -1 to 1 (a stick's length past 1 is ignored).
    moveX: number
    moveY: number
    // Where to aim, in arena units, or null to keep the last aim.
    aimX: number | null
    aimY: number | null
    fire: boolean
}

const dist = (ax: number, ay: number, bx: number, by: number) => Math.hypot(ax - bx, ay - by);
const angleTo = (ax: number, ay: number, bx: number, by: number) => Math.atan2(by - ay, bx - ax);

export function heroSpeed(stats: AdventurerStats): number {
    return HERO_SPEED * (1 + stats.dex / DEX_PER_SPEED / 100);
}

// The hero's weapons in hand, as strikes. Dual wielding (and Martial arts fists with Dual mastery)
// alternates two strikes, each with its own damage, pace and pattern.
export function heroStrikes(state: GameState, hero: Adventurer, stats: AdventurerStats): HeroStrike[] {
    const kinds: WeaponKind[] = [];
    for (const slot of ['mainHand', 'offHand'] as const) {
        const ref = hero.equipment[slot];
        const item = ref && resolveItemRef(state, ref);
        if (item && itemTypes[item.itemType as ItemTypeKey].tags.includes('weapon')) kinds.push(item.itemType as WeaponKind);
    }
    if (stats.strikes?.length) return stats.strikes.map((s, i) => ({kind: kinds[i] ?? 'unarmed', damage: s.damage, attacksPerSecond: s.attacksPerSecond}));
    return [{kind: kinds[0] ?? 'unarmed', damage: stats.damage, attacksPerSecond: stats.attacksPerSecond}];
}

// Opening timers: the regular attack soon, each ability somewhere in its first cooldown (at least
// two seconds in), so a room doesn't open with every charge at once.
function attackTimers(plan: MonsterPlan, rng: Rng): Pick<MonsterBody, 'regular' | 'regularIndex' | 'cooldowns'> {
    return {regular: 0.6 + rng() * plan.regularEvery, regularIndex: 0, cooldowns: plan.abilities.map(a => 2 + rng() * a.cooldown)};
}
// Monsters of one kind share a short lockout on each ability, so a pack staggers its charges.
export const PACK_LOCK = [0.5, 1];

// A monster's arena stats for this room: life and damage split over the pack.
function monsterInfo(questKey: string, encounterIndex: number, key: string, pack: number, danger: number, modifiers: string[] = [], boss = false): MonsterInfo {
    const base = getMonsterStats(quests[questKey], encounterIndex, key, modifiers);
    const hp = base.hp / pack * (pack === 1 ? SOLO_LIFE_SCALE : LIFE_SCALE);
    // The monster's share of the curve's DPS, as the auto-battle deals it, split over the pack.
    const dps = base.damage * base.attacksPerSecond * kitDamageFactor(key) / pack * DANGER * danger * (boss && key !== 'gloamjaw' ? BOSS_DANGER : 1);
    const plan = monsterPlan(key, dps, base.attacksPerSecond, pack);
    // Added elemental damage (Burning ground and the like) rides on every hit, as in the auto-battle:
    // the kit's own types take the base share and the added elements the rest.
    if (Object.keys(base.addedTypes).length) {
        for (const attack of [...plan.regular, ...plan.abilities.map(a => a.attack)]) {
            if (!Object.keys(attack.types).length) continue;
            const types: DamageMap = {};
            for (const [t, v] of Object.entries(attack.types) as [DamageType, number][]) types[t] = v * base.baseShare;
            for (const [t, v] of Object.entries(base.addedTypes) as [DamageType, number][]) types[t] = (types[t] ?? 0) + v;
            attack.types = types;
        }
    }
    return {...base, hp, plan};
}

// ---- Room layouts ----
// A room is a rectangle walled all round, with gaps for the way in and the ways on. Gaps are shut
// (gates) while the room is fought; the exit opens on a clear, and the entry too where the run
// offers a way home. Inside, a few wall blocks break up the floor. Walls stop the hero, monsters,
// shots and bullets alike. Layouts are data so zones can hand-make theirs later; rooms can have
// more than one exit, though the run uses one for now.
export interface Rect {x: number, y: number, w: number, h: number}
export interface Gap {side: 'left' | 'right' | 'top' | 'bottom', at: number, width: number}
export interface RoomLayout {
    walls: Rect[]
    entry: Gap
    exits: Gap[]
}
export const WALL = 40;
export const GAP = 96;

// The wall pieces of a gap's side, and the gate that shuts it.
export function gapRect(g: Gap, w: number, h: number): Rect {
    if (g.side === 'left') return {x: 0, y: g.at - g.width / 2, w: WALL, h: g.width};
    if (g.side === 'right') return {x: w - WALL, y: g.at - g.width / 2, w: WALL, h: g.width};
    if (g.side === 'top') return {x: g.at - g.width / 2, y: 0, w: g.width, h: WALL};
    return {x: g.at - g.width / 2, y: h - WALL, w: g.width, h: WALL};
}
// The middle of a gap, where its door sits.
export function gapCenter(g: Gap, w: number, h: number): {x: number, y: number} {
    const r = gapRect(g, w, h);
    return {x: r.x + r.w / 2, y: r.y + r.h / 2};
}

// The standard room: border walls with the entry gap mid-left and the exit mid-right, and up to
// two hedge blocks off the middle row (bigger rooms get more), leaving the line through clear.
export function defaultLayout(w: number, h: number, tier: 'C' | 'U' | 'R', rng: Rng): RoomLayout {
    const entry: Gap = {side: 'left', at: h / 2, width: GAP};
    const exit: Gap = {side: 'right', at: h / 2, width: GAP};
    const walls: Rect[] = [];
    // Border, broken at the gaps.
    const sideWalls = (x: number, gaps: Gap[]) => {
        let y = 0;
        for (const g of gaps.sort((a, b) => a.at - b.at)) {
            walls.push({x, y, w: WALL, h: g.at - g.width / 2 - y});
            y = g.at + g.width / 2;
        }
        walls.push({x, y, w: WALL, h: h - y});
    };
    walls.push({x: 0, y: 0, w, h: WALL}, {x: 0, y: h - WALL, w, h: WALL});
    sideWalls(0, [entry]);
    sideWalls(w - WALL, [exit]);
    // Blocks in the middle third, above or below the clear middle row.
    const blocks = tier === 'C' ? 1 + (rng() < 0.5 ? 1 : 0) : tier === 'U' ? 2 : 2 + (rng() < 0.5 ? 1 : 0);
    for (let i = 0; i < blocks; i++) {
        const bw = 60 + Math.round(rng() * 4) * 20, bh = 40 + Math.round(rng() * 2) * 20;
        const x = Math.round((w * 0.3 + rng() * (w * 0.4 - bw)) / 10) * 10;
        const top = i % 2 === 0;
        const y = top ? WALL + 50 + Math.round(rng() * (h / 2 - WALL - 50 - 70 - bh) / 10) * 10 : h / 2 + 70 + Math.round(rng() * (h / 2 - WALL - 50 - 70 - bh) / 10) * 10;
        walls.push({x, y, w: bw, h: bh});
    }
    return {walls: walls.filter(r => r.w > 0 && r.h > 0), entry, exits: [exit]};
}

// Gloamjaw's cavern: open floor for its collapses. Its sealed tunnel mouths (rock that stops
// bullets but not falling rock) are added by the fight itself (see tickWorm).
export function wormLayout(w: number, h: number, rng: Rng): RoomLayout {
    const base = defaultLayout(w, h, 'R', rng);
    const interior = (r: Rect) => r.x > 0 && r.y > 0 && r.x + r.w < w && r.y + r.h < h;
    return {...base, walls: base.walls.filter(r => !interior(r))};
}

const inRect = (r: Rect, x: number, y: number) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
// Pushes a circle out of every solid it overlaps.
function pushOut(arena: Arena, body: {x: number, y: number}, radius: number) {
    for (const r of arena.solid) {
        const nx = Math.max(r.x, Math.min(r.x + r.w, body.x)), ny = Math.max(r.y, Math.min(r.y + r.h, body.y));
        let dx = body.x - nx, dy = body.y - ny;
        const d = Math.hypot(dx, dy);
        if (d >= radius) continue;
        if (d === 0) {
            // Centre inside: out by the nearest side.
            const out = [body.x - r.x, r.x + r.w - body.x, body.y - r.y, r.y + r.h - body.y];
            const k = out.indexOf(Math.min(...out));
            if (k === 0) body.x = r.x - radius; else if (k === 1) body.x = r.x + r.w + radius;
            else if (k === 2) body.y = r.y - radius; else body.y = r.y + r.h + radius;
            continue;
        }
        dx /= d; dy /= d;
        body.x = nx + dx * radius; body.y = ny + dy * radius;
    }
}
export function blocked(arena: Arena, x: number, y: number): boolean {
    return arena.solid.some(r => inRect(r, x, y));
}
// Nothing that stops bullets lies on the straight line between two points (area hits need this,
// so a sweep or a blast never reaches through a wall).
export function sightClear(arena: Arena, x1: number, y1: number, x2: number, y2: number): boolean {
    const dx = x2 - x1, dy = y2 - y1;
    return !arena.solid.some(r => {
        // Liang-Barsky: clip the segment to the rectangle; any part left inside means it's crossed.
        let t0 = 0, t1 = 1;
        for (const [p, q] of [[-dx, x1 - r.x], [dx, r.x + r.w - x1], [-dy, y1 - r.y], [dy, r.y + r.h - y1]]) {
            if (p === 0) { if (q < 0) return false; continue; }
            const t = q / p;
            if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
            else { if (t < t0) return false; if (t < t1) t1 = t; }
        }
        return t0 < t1;
    });
}
// Opens a gap: its gate stops blocking.
export function openGap(arena: Arena, g: Gap) {
    const r = gapRect(g, arena.w, arena.h);
    arena.solid = arena.solid.filter(s => !(s.x === r.x && s.y === r.y && s.w === r.w && s.h === r.h));
}

export interface ArenaOptions {
    seed?: number
    // A raid's room: its boss stands (and is hit) at twice a boss's size.
    raid?: boolean
    // Multiplies every monster bullet's damage on top of DANGER (the test room's dial).
    danger?: number
    // Life and ward carried in from the last room (a run); missing = full.
    hp?: number
    ward?: number
    // Test loadout (practice only): fight with this weapon instead, and/or with gear this many
    // times as strong (damage, life, armor, evasion, accuracy and ward scaled together).
    weapon?: TestWeapon
    gear?: number
    // Quest modifiers in effect: monster stats and line-ups as the auto-battle has them.
    modifiers?: string[]
    // Area rules in force, and the run's stacks (kept by reference across rooms).
    rules?: QuestRule[]
    stacks?: RuleStacks
    ritePhases?: Arena['ritePhases']
    // An extra fight after the final room: these monsters (one boss, or the final line-up again)
    // instead of the encounter's, in a boss-sized room with no pack split.
    lineup?: string[]
    solo?: boolean
    // The room's walls and gaps (missing: the standard room for its size).
    layout?: RoomLayout
}

export interface RuleStacks {corrosion: number, karma: number}

// Arena fights run LIFE_SCALE times as many hits as the auto-battle's, so per-hit area rules
// (Karma stacks, Reflection) are cut by the same factor to keep their weight over a fight.
const RULE_HIT_SCALE = 1 / LIFE_SCALE;

export type TestWeapon = WeaponKind | 'dualSword' | 'dualDagger' | 'dualAxe' | 'dualWand';
export const TEST_WEAPONS: TestWeapon[] = ['sword', 'axe', 'dagger', 'wand', 'greatsword', 'bow', 'staff', 'unarmed', 'dualSword', 'dualDagger', 'dualAxe', 'dualWand'];

// Swaps the hero's strikes for another weapon at the same gear power: damage scales by the weapon
// types' damage multipliers and speed by their attack speeds; dual wielding swings at 1.5x pace.
function testStrikes(strikes: HeroStrike[], weapon: TestWeapon): HeroStrike[] {
    const base = strikes[0];
    const mult = (k: WeaponKind) => k === 'unarmed' ? 1 : itemTypes[k].damageMultiplier ?? 1;
    const aps = (k: WeaponKind) => k === 'unarmed' ? 1 : itemTypes[k].attacksPerSecond ?? 1;
    const speedBonus = base.attacksPerSecond / aps(base.kind);
    const make = (kind: WeaponKind, pace = 1): HeroStrike => ({
        kind,
        damage: Object.fromEntries(Object.entries(base.damage).map(([t, v]) => [t, v * mult(kind) / mult(base.kind)])) as HeroStrike['damage'],
        attacksPerSecond: aps(kind) * speedBonus * pace,
    });
    if (weapon.startsWith('dual')) {
        const kind = weapon.slice(4).toLowerCase() as WeaponKind;
        return [make(kind, 1.5), make(kind, 1.5)];
    }
    return [make(weapon as WeaponKind)];
}

function scaleStats(stats: AdventurerStats, gear: number): AdventurerStats {
    if (gear === 1) return stats;
    return {...stats, damage: Object.fromEntries(Object.entries(stats.damage).map(([t, v]) => [t, v * gear])) as AdventurerStats['damage'],
        maxHealth: stats.maxHealth * gear, armor: stats.armor * gear, evasion: stats.evasion * gear, accuracy: stats.accuracy * gear, maxWard: stats.maxWard * gear};
}

export function createArena(state: GameState, hero: Adventurer, questKey = 'brambleRoad', encounterIndex = 0, options: ArenaOptions = {}): Arena {
    const quest = quests[questKey];
    const seed = options.seed ?? Date.now() % 1e9;
    const danger = options.danger ?? 1;
    const rng = seeded(seed);
    const gear = options.gear ?? 1;
    const baseStats = getCachedStats(state, hero);
    const stacks = options.stacks ?? {corrosion: 0, karma: 0};
    const unCorroded = scaleStats(baseStats, gear);
    const stats = corrode(unCorroded, stacks.corrosion);
    let strikes = heroStrikes(state, hero, baseStats);
    if (gear !== 1) strikes = strikes.map(s => ({...s, damage: Object.fromEntries(Object.entries(s.damage).map(([t, v]) => [t, v * gear])) as HeroStrike['damage']}));
    if (options.weapon) strikes = testStrikes(strikes, options.weapon);
    const tier = options.lineup ? 'R' : quest.encounters[encounterIndex].tier;
    const pack = options.solo ? 1 : PACK[tier];
    const {w, h} = ROOM_SIZE[tier];
    const modifiers = options.modifiers ?? [];
    const lineup = options.lineup ?? encounterLineup(quest, encounterIndex, modifiers);
    const layout = options.layout ?? (lineup.includes('gloamjaw') ? wormLayout(w, h, rng) : defaultLayout(w, h, tier as 'C' | 'U' | 'R', rng));
    const solid = [...layout.walls, ...[layout.entry, ...layout.exits].map(g => gapRect(g, w, h))];
    const monsterStats: Arena['monsterStats'] = {};
    for (const key of new Set(lineup)) monsterStats[key] = monsterInfo(questKey, encounterIndex, key, pack, danger, modifiers, tier === 'R');
    const monsters: MonsterBody[] = [];
    let id = 1;
    const big = tier === 'R';
    lineup.forEach((key, i) => {
        // A pack opens on one shared beat.
        const beat = attackTimers(monsterStats[key].plan, rng).regular;
        for (let p = 0; p < pack; p++) {
            // Spread down the far side of the room, a little jittered.
            const n = lineup.length * pack, k = i * pack + p;
            monsters.push({
                id: id++, key,
                x: w - WALL - 70 - rng() * 100,
                y: Math.max(WALL + 20, Math.min(h - WALL - 20, h * (k + 0.5) / n + (rng() - 0.5) * 30)),
                hp: monsterStats[key].hp, maxHp: monsterStats[key].hp,
                radius: big ? (options.raid ? RAID_BOSS_RADIUS : 26) : 15, phase: 'move', timer: 0, dx: 0, dy: 0, tx: 0, ty: 0,
                struck: false, hurt: 9, strafe: rng() < 0.5 ? 1 : -1, ailments: {}, ward: 0, age: 0, thresholds: 0,
                ...attackTimers(monsterStats[key].plan, rng), regular: beat,
                ...(big ? {boss: true, rage: 0} : {}),
            });
        }
    });
    return {
        rng, seed, w, h, pack, danger, modifiers, clock: 0, questKey, encounterIndex, heroId: hero.id, stats, strikes,
        hero: {x: WALL + 60, y: h / 2, hp: Math.min(stats.maxHealth, options.hp ?? stats.maxHealth), ward: Math.min(stats.maxWard, options.ward ?? stats.maxWard), cooldown: 0, aim: 0, ailments: {}, strike: 0, hurt: 9, vx: 0, vy: 0},
        monsters, shots: [], forks: [], bullets: [], hazards: [], flashes: [], emitters: [], events: [], result: 'fighting', monsterStats, locks: {}, kills: [],
        rules: new Set(options.rules ?? []), stacks, ritePhases: options.ritePhases, baseStats: unCorroded, layout, solid,
        ailmentThreshold: monsterBaseline.hp * encounterPower(quest, encounterIndex),
        ailmentBonus: heroAilmentBonus(stats),
        nextId: id,
        tally: {shots: 0, hits: 0, crits: 0, dealt: 0, taken: 0, dodged: 0, blocked: 0, bulletsFired: 0, bulletsTaken: 0, ailments: 0, takenBy: {}},
    };
}

// Another hero takes the room's place (a raid's line: the player switches to them, or they step in
// after the last one fell): their stats, weapons and life, where the body stands. `fresh`: stepping
// in after a defeat, at the door, with the room's bullets cleared.
export function takeOverHero(arena: Arena, state: GameState, hero: Adventurer, fresh = false) {
    const baseStats = getCachedStats(state, hero);
    const stats = corrode(baseStats, arena.stacks.corrosion);
    arena.heroId = hero.id;
    arena.fx = undefined;
    arena.baseStats = baseStats;
    arena.stats = stats;
    arena.strikes = heroStrikes(state, hero, baseStats);
    arena.ailmentBonus = heroAilmentBonus(stats);
    const b = arena.hero;
    b.hp = Math.max(1, Math.min(stats.maxHealth, hero.hp));
    b.ward = Math.min(wardCap(stats), hero.ward ?? 0);
    b.cooldown = 0; b.strike = 0; b.ailments = {}; b.hurt = 9; b.vx = 0; b.vy = 0;
    if (fresh) {
        b.x = WALL + 60; b.y = arena.h / 2;
        arena.bullets = [];
        arena.hazards = [];
    }
    arena.result = 'fighting';
}

// The nearest living monster, for auto-aim and homing.
export function nearestMonster(arena: Arena, x = arena.hero.x, y = arena.hero.y): MonsterBody | undefined {
    let best: MonsterBody | undefined, bestD = Infinity;
    for (const m of arena.monsters) {
        if (m.hp <= 0 || m.hidden) continue;
        const d = dist(m.x, m.y, x, y);
        if (d < bestD) { bestD = d; best = m; }
    }
    return best;
}

// ---- The run recap (Arena.rec) ----

// Adds a split of damage to a tally, scaled so its parts sum to total (as the auto-battle's recap).
function addSplit(target: DamageMap, parts: DamageMap, total: number) {
    const sum = Object.values(parts).reduce((a, b) => a + (b ?? 0), 0);
    if (sum <= 0 || total <= 0) return;
    for (const [type, value] of Object.entries(parts) as [DamageType, number][]) target[type] = (target[type] ?? 0) + (value ?? 0) * total / sum;
}
// This room's line in the recap: damage taken and seconds fighting.
function recRoom(arena: Arena): {taken: number, seconds: number} | undefined {
    const rec = arena.rec;
    if (!rec || !arena.recLabel) return undefined;
    rec.takenByEncounter ??= {};
    const entry = rec.takenByEncounter[arena.recLabel];
    return typeof entry === 'object' ? entry : (rec.takenByEncounter[arena.recLabel] = {taken: entry ?? 0, seconds: 0});
}
// Damage taken (before ward), by type, and from whom.
function recTaken(arena: Arena, typed: DamageMap, taken: number, by?: string) {
    const rec = arena.rec;
    if (!rec || taken <= 0) return;
    addSplit(rec.taken, typed, taken);
    const room = recRoom(arena);
    if (room) room.taken += taken;
    if (by) { rec.takenBy ??= {}; rec.takenBy[by] = (rec.takenBy[by] ?? 0) + taken; }
}

// ---- Healing and ward, as the auto-battle's ----

const has = (stats: AdventurerStats, key: SignatureKey) => (stats.signatures[key] ?? 0) > 0;
const tg = (stats: AdventurerStats, key: keyof AdventurerStats['gear']) => stats.gear[key] ?? 0;
const sc = (stats: AdventurerStats, key: keyof AdventurerStats['passiveScale']) => stats.passiveScale[key] ?? 0;
// The hero's ailments on monsters: gear chances and effect, increased chance and limits, Exploit's
// longer burns and higher chill and shock cap, Night Frost's extra chill chance.
export function heroAilmentBonus(stats: AdventurerStats): AilmentBonus {
    const limits = 1 + tg(stats, 'increasedAilmentLimits');
    const exploit = sc(stats, 'exploit') > 0;
    return {
        chance: {burn: tg(stats, 'igniteChance'), chill: tg(stats, 'chillChance') + (has(stats, 'nightFrost') ? NIGHT_FROST_CHILL : 0), shock: tg(stats, 'shockChance')},
        effect: tg(stats, 'ailmentEffect'), chanceMore: tg(stats, 'increasedAilmentChance'),
        burnSeconds: (exploit ? 2 : 1) * BURN_SECONDS * limits, cap: (exploit ? 0.75 : CHILL_CAP) * limits,
    };
}
// Amber Reliquary: an ailment on the hero may be avoided outright.
const avoidsAilment = (arena: Arena) => tg(arena.stats, 'avoidAilmentChance') > 0 && arena.rng() < tg(arena.stats, 'avoidAilmentChance');
// Damage over time on the hero (burns, bleeds, Karma, Titan's Furnace): less damage taken and reduced
// damage over time taken, and Cleave's guard while one monster stands.
const dotFactor = (arena: Arena) => (1 - tg(arena.stats, 'lessDamageTaken')) * (1 - tg(arena.stats, 'reducedDamageOverTimeTaken')) * loneGuard(arena);
// Cleave: less damage taken while only one monster is left standing.
function loneGuard(arena: Arena): number {
    const c = sc(arena.stats, 'cleave');
    return c > 0 && arena.monsters.filter(m => m.hp > 0).length === 1 ? 1 - CLEAVE_LONE_GUARD * c : 1;
}
// Hex: monsters deal less and take more for each second of ailments on them.
const hexFactor = (arena: Arena, m: MonsterBody) => HEX_PER_SECOND * sc(arena.stats, 'hex') * ailmentSeconds(m.ailments);
// ---- Winded and Exposed: dodging matters however tough the hero is ----
// Winded falls this much a second, once this long has passed since the last touch.
export const WINDED_DECAY = 0.05, WINDED_PAUSE = 0.4;
// Exposed, as a room has it (the auto-battle's counts dodges in a row instead): every touch adds a
// stack (up to ROOM_EXPOSED_MAX, where avoidance is all but gone); each stack multiplies the
// chances to evade, dodge and block by ROOM_EXPOSED_STEP. Clear of touches, 1 stack goes after a
// second, 2 more the next second, then 3, and so on; a touch starts the count over (Chris).
export const ROOM_EXPOSED_STEP = 0.85, ROOM_EXPOSED_MAX = 20, ROOM_EXPOSED_EVERY = 1;
const recoveryPool = (stats: AdventurerStats) => Math.max(1, stats.maxHealth + stats.maxWard);
// What's left of a recovery after Winded: cut by it, and held to (1 - winded) of the pool over the last second.
function windedAllows(arena: Arena, amount: number): number {
    const fx = heroFx(arena);
    if (!fx.winded) return amount;
    fx.winds = fx.winds.filter(w => arena.clock - w.at < 1);
    const recent = fx.winds.reduce((sum, w) => sum + w.amount, 0);
    return Math.max(0, Math.min(amount * (1 - fx.winded), (1 - fx.winded) * recoveryPool(arena.stats) - recent));
}
// A recovery landed: it winds the hero by its share of the pool.
function wind(arena: Arena, gained: number) {
    if (gained <= 0) return;
    const fx = heroFx(arena);
    fx.winded = Math.min(1, fx.winded + gained / recoveryPool(arena.stats));
    fx.winds.push({at: arena.clock, amount: gained});
}
// A bullet, zone or lunge touched the hero (avoided or not).
function touched(arena: Arena) {
    const fx = heroFx(arena);
    fx.exposure = Math.min(ROOM_EXPOSED_MAX, fx.exposure + 1);
    fx.exposeIn = ROOM_EXPOSED_EVERY;
    fx.exposeTake = 1;
    fx.touchedAt = arena.clock;
}
export const exposureFactor = (arena: Arena) => Math.pow(ROOM_EXPOSED_STEP, arena.fx?.exposure ?? 0);
// Each step: Winded wears off after the pause, and Exposed clears 1, 2, 3... stacks a second.
function tickStrain(arena: Arena, dt: number) {
    const fx = heroFx(arena);
    const since = arena.clock - fx.touchedAt;
    if (fx.winded && since >= WINDED_PAUSE) fx.winded = Math.max(0, fx.winded - WINDED_DECAY * dt);
    if (fx.exposure && (fx.exposeIn -= dt) <= 0) {
        fx.exposure = Math.max(0, fx.exposure - fx.exposeTake);
        fx.exposeTake++;
        fx.exposeIn += ROOM_EXPOSED_EVERY;
    }
}

// Ward soaks damage first; Death Held In lets part of it through. Returns what reached HP.
function soakWard(arena: Arena, taken: number): number {
    const {hero} = arena;
    const soak = Math.min(hero.ward, taken * (has(arena.stats, 'deathHeldIn') ? 1 - DEATH_HELD_BYPASS : 1));
    hero.ward -= soak;
    if (arena.rec) arena.rec.wardAbsorbed += soak;
    return taken - soak;
}
// Rebirth (once per run): a killing blow leaves the hero at part of max HP and burns every monster.
function rebirth(arena: Arena) {
    const {hero, stats} = arena;
    if (hero.hp > 0 || !has(stats, 'rebirth')) return;
    const holder = arena.runRecord ?? heroFx(arena);
    if (holder.reborn) return;
    holder.reborn = true;
    hero.hp = Math.max(1, Math.floor(REBIRTH_LIFE * stats.maxHealth));
    // A last chance: Winded doesn't hold it back, but it winds the hero all the same.
    wind(arena, hero.hp);
    arena.events.push({kind: 'ailment', x: hero.x, y: hero.y - 30, text: 'Rebirth', color: '#ff922b'});
    arena.flashes.push({kind: 'buff', x: hero.x, y: hero.y, radius: 200, color: '#ff922b', t: 0.6, max: 0.6});
    for (const m of arena.monsters) if (m.hp > 0) strikeMonster(arena, m, {fire: REBIRTH_BURST * stats.maxHealth});
}
// Damage from the hero that isn't a shot (Living Bramble, Rebirth, Capacitor, Titan's Furnace):
// through the monster's armor and resistances, shock, Guard and Hex.
function strikeMonster(arena: Arena, m: MonsterBody, dmg: DamageMap, ailment?: AilmentBonus): number {
    if (m.hp <= 0) return 0;
    const ms = arena.monsterStats[m.key];
    if (!ms) return 0;
    const byType = mitigateByType(dmg, ms.armor, penetrate(ms.resist, arena.stats.resistPenetration));
    const raw = Object.values(byType).reduce((a, b) => a + (b ?? 0), 0);
    const dealt = hurtMonster(arena, m, raw);
    if (ailment) inflict(m.ailments, byType, arena.ailmentThreshold, arena.rng, ailment);
    arena.tally.dealt += dealt;
    if (arena.rec) addSplit(arena.rec.dealt, byType, dealt);
    if (m.hp <= 0) arena.events.push({kind: 'kill', x: m.x, y: m.y});
    return dealt;
}
// A dodge: Riposte, Tailwind, The Hive Answers and ward on dodge.
function heroDodged(arena: Arena) {
    const {stats} = arena;
    const fx = heroFx(arena);
    if (sc(stats, 'riposte') > 0) fx.dodges.push(arena.clock);
    if (has(stats, 'tailwind')) fx.tailwind.push(arena.clock);
    if (has(stats, 'hiveAnswers')) fx.hive++;
    gainWard(arena, tg(stats, 'wardOnDodge') + tg(stats, 'wardOnDodgePercent') * stats.maxWard);
}
// The hero's attack speed and damage from their running effects: Rampage, Tailwind, Rising Will.
function heroPace(arena: Arena): {speed: number, damage: number} {
    const {stats} = arena;
    const fx = heroFx(arena);
    const rampage = sc(stats, 'rampage') > 0 ? 1 + fx.rage : 1;
    const tailwind = 1 + TAILWIND_SPEED * fx.tailwind.length;
    const will = has(stats, 'risingWill') ? 1 + Math.min(WILL_CAP, WILL_STEP * Math.floor((arena.rec?.fightSeconds ?? arena.clock) / WILL_EVERY)) : 1;
    return {speed: rampage * tailwind * will, damage: rampage * will};
}

// Max ward the hero may hold: twice max ward with Spellward (healing past full becomes ward).
export function wardCap(stats: AdventurerStats): number {
    return stats.maxWard * ((stats.passiveScale.spellward ?? 0) > 0 ? 2 : 1);
}
// A ward gain (on dodge, on block, HP lost as ward, Siphon ward): up to max ward, never cutting ward
// held above it, and raised by increased recovery. Lifeless stops it.
function gainWard(arena: Arena, amount: number) {
    const {hero, stats} = arena;
    if (arena.rules.has('noRecovery') || amount <= 0 || hero.hp <= 0) return;
    amount *= 1 + (stats.gear.increasedRecovery ?? 0);
    amount = windedAllows(arena, amount);
    const before = hero.ward;
    hero.ward = Math.max(before, Math.min(stats.maxWard, before + amount));
    if (arena.rec) arena.rec.wardGained += hero.ward - before;
    wind(arena, hero.ward - before);
}
// Healing up to max HP. With Spellward what's past full becomes ward (up to twice max ward); with
// Heart of the Mire leech past full fills ward up to max ward. Returns the HP healed.
function healHero(arena: Arena, amount: number, leech = false): number {
    const {hero, stats} = arena;
    if (arena.rules.has('noRecovery') || amount <= 0 || hero.hp <= 0) return 0;
    // Increased recovery raises all of it; leech past a share of the pool a second is soft-capped.
    amount *= 1 + tg(stats, 'increasedRecovery');
    let fx: HeroFx | undefined;
    if (leech) {
        fx = heroFx(arena);
        fx.recovered = fx.recovered.filter(r => arena.clock - r.at < RECOVERY_WINDOW);
        const recent = fx.recovered.reduce((sum, r) => sum + r.amount, 0);
        amount = softCapRecovery(amount, recent, RECOVERY_BAND * (stats.maxHealth + stats.maxWard));
    }
    amount = windedAllows(arena, amount);
    const before = hero.hp;
    hero.hp = Math.min(stats.maxHealth, hero.hp + amount);
    const healed = hero.hp - before;
    let spare = amount - healed;
    const fill = (cap: number) => {
        if (spare <= 0) return;
        const was = hero.ward;
        hero.ward = Math.max(was, Math.min(cap, was + spare));
        spare -= hero.ward - was;
        if (arena.rec) arena.rec.wardGained += hero.ward - was;
    };
    if ((stats.passiveScale.spellward ?? 0) > 0) fill(2 * stats.maxWard);
    if (leech && (stats.signatures.neverHungry ?? 0) > 0) fill(stats.maxWard);
    if (fx) fx.recovered.push({at: arena.clock, amount: amount - spare});
    // Only what landed winds the hero: healing at full costs nothing.
    wind(arena, amount - spare);
    return healed;
}

// ---- Hero attacks ----

// One attack: the next strike's shots (or a cleave's sweep). `mult` scales its damage; a free attack
// (Counterstrike, The Hive Answers) is fired the same way but sets no cooldown (stepArena does).
function fire(arena: Arena, mult = 1) {
    const {hero, rng, stats} = arena;
    const fx = heroFx(arena);
    const strike = hero.strike % arena.strikes.length;
    const w = WEAPONS[heroStrike(arena, strike).kind];
    // Blind throws the aim off.
    const aim = hero.aim + (rng() - 0.5) * 2 * BLIND_SPREAD * (hero.ailments.blind ?? 0);
    arena.tally.shots++;
    if (arena.rec) arena.rec.attacks++;
    // The Perfect Strike: every few attacks is a Thunderbolt.
    const bolt = has(stats, 'perfectStrike') && (fx.bolts = (fx.bolts + 1) % BOLT_EVERY) === 0;
    // Riposte: crit chance for each attack dodged in the last few seconds.
    fx.dodges = fx.dodges.filter(at => arena.clock - at <= RIPOSTE_WINDOW);
    const crit = stats.critChance + RIPOSTE_CRIT * sc(stats, 'riposte') * fx.dodges.length;
    // Blood pact: each attack costs 2% of current HP, which alone can never kill.
    if (sc(stats, 'bloodPact') > 0) hero.hp -= 0.02 * Math.max(0, hero.hp);
    const share = w.share * mult;
    // Cleave (the passive), in the room: bigger attacks. Shots, a sweep's reach and a burst's
    // radius grow by its effect (twice the size at its base effect).
    const size = 1 + sc(stats, 'cleave');
    const reach = w.range * (w.arc ? size : 1);
    if (w.arc) {
        // A cleave lands at once on everything in front, within reach.
        arena.flashes.push({kind: 'cleave', x: hero.x, y: hero.y, radius: reach, angle: aim, arc: w.arc, color: 'rgba(230,240,255,0.8)', t: 0.14, max: 0.14});
        let landed = false;
        for (const m of arena.monsters) {
            if (m.hp <= 0 || m.hidden) continue;
            const d = dist(m.x, m.y, hero.x, hero.y);
            const off = Math.abs(Math.atan2(Math.sin(angleTo(hero.x, hero.y, m.x, m.y) - aim), Math.cos(angleTo(hero.x, hero.y, m.x, m.y) - aim)));
            if (d - m.radius <= reach && (off <= w.arc || d < m.radius + HERO_RADIUS + 6) && sightClear(arena, hero.x, hero.y, m.x, m.y)) {
                shotLands(arena, m, strike, share, {bolt, crit}, !landed);
                landed = true;
            }
        }
        return;
    }
    // Dual wielding fists: left and right punches come from either side.
    const side = arena.strikes.length > 1 ? (strike ? 6 : -6) : 0;
    for (const off of w.spread) {
        const a = aim + off;
        const cos = Math.cos(a), sin = Math.sin(a);
        arena.shots.push({x: hero.x + cos * 14 - sin * side, y: hero.y + sin * 14 + cos * side, vx: cos * w.speed, vy: sin * w.speed,
            range: w.range, radius: w.radius * size, kind: heroStrike(arena, strike).kind, strike, share, hit: [], ...(bolt ? {bolt} : {}), crit, ...(size !== 1 ? {size} : {}), by: shooter(arena)});
    }
}

// One hit's damage before the monster's armor and resistances, as the auto-battle rolls it: the
// strike's damage at a roll in the hero's range, crit levels (one roll for each part of a Deadeye
// combined hit), Fury, Exploit, Made to Last, Strikes Once, Blood pact, Rampage, Rising Will, Weaken,
// a Thunderbolt's lightning and Sees All Storms.
// The hero's strike by index. A shot still in flight from a weapon that's no longer there (another
// hero took the room over, or the gear changed mid-room) lands as the main weapon's.
function heroStrike(arena: Arena, strike: number): HeroStrike {
    return arena.strikes[strike] ?? arena.strikes[0];
}

function rollHeroHit(arena: Arena, strike: number, share: number, target: MonsterBody, opts: {bolt?: boolean, crit?: number}, parts: number): {hit: DamageMap, critLevels: number} {
    const {stats, rng, hero} = arena;
    const fx = heroFx(arena);
    const ms = arena.monsterStats[target.key];
    let roll = 0, scale = 0, critLevels = 0;
    for (let part = 0; part < parts; part++) {
        const levels = rollCritLevels(opts.crit ?? stats.critChance, rng) + (opts.bolt ? BOLT_CRIT_LEVELS : 0);
        const partScale = 1 + stats.critBonus * levels;
        roll += (stats.rollMin + (stats.rollMax - stats.rollMin) * rng()) * partScale;
        scale += partScale;
        critLevels = Math.max(critLevels, levels);
    }
    const dmg = heroStrike(arena, strike).damage;
    const hit: DamageMap = {};
    for (const type of Object.keys(dmg) as DamageType[]) if (dmg[type]) hit[type] = dmg[type] * roll;
    // Fury: physical damage for missing life, scaled with the crit like the rest of the hit.
    const fury = sc(stats, 'fury');
    if (fury > 0) hit.physical = (hit.physical ?? 0) + Math.max(0, stats.maxHealth - hero.hp) * FURY_PER_MISSING * fury * scale;
    // Made to Last: blows blocked since the last hit land with this one.
    if (fx.stored) { hit.physical = (hit.physical ?? 0) + fx.stored; fx.stored = 0; }
    const a = target.ailments;
    const exploit = sc(stats, 'exploit') > 0 ? 1 + EXPLOIT_PER_AILMENT * sc(stats, 'exploit') * ((a.burns?.length ? 1 : 0) + (a.chill ? 1 : 0) + (a.shock ? 1 : 0)) : 1;
    const first = has(stats, 'strikesOnce') && !target.hitOnce;
    target.hitOnce = true;
    const more = share * exploit * bloodBonus(arena) * heroPace(arena).damage * weakenFactor(hero.ailments) * (first ? 1 + STRIKES_ONCE_MORE : 1);
    for (const type of Object.keys(hit) as DamageType[]) hit[type] = (hit[type] ?? 0) * more;
    if (opts.bolt) {
        const total = Object.values(hit).reduce((x, y) => x + (y ?? 0), 0);
        for (const type of Object.keys(hit) as DamageType[]) delete hit[type];
        hit.lightning = total;
    }
    if (has(stats, 'seesAllStorms') && ms) {
        const resist = penetrate(ms.resist, stats.resistPenetration);
        const ele = (hit.fire ?? 0) + (hit.cold ?? 0) + (hit.lightning ?? 0);
        if (ele > 0) {
            const weakest = (['fire', 'cold', 'lightning'] as Element[]).reduce((best, e) => (resist[e] ?? 0) < (resist[best] ?? 0) ? e : best, 'fire' as Element);
            delete hit.fire; delete hit.cold; delete hit.lightning;
            hit[weakest] = ele;
        }
    }
    return {hit, critLevels};
}
// Blood pact: more damage for the life flowing back each second (regen, leech after its soft cap, life on hit).
function bloodBonus(arena: Arena): number {
    const {stats} = arena;
    const blood = sc(stats, 'bloodPact');
    if (blood <= 0 || arena.rules.has('noRecovery')) return 1;
    const fx = heroFx(arena);
    const recovery = 1 + tg(stats, 'increasedRecovery');
    let leech = 0, onHit = 0;
    for (const p of fx.leech) if (p.onHit) onHit += p.perSecond; else leech += p.perSecond;
    const perSecond = stats.lifeRegen + softCapRecovery(leech * recovery, 0, RECOVERY_BAND * (stats.maxHealth + stats.maxWard)) / recovery + onHit;
    return 1 + bloodPactBonus(blood, perSecond);
}
// Which damage counts for which ailment: Unsettled (any element counts as all three) and Night
// Frost (all of it counts toward chill).
function ailmentDamage(stats: AdventurerStats, dealt: DamageMap): DamageMap {
    if (!has(stats, 'unsettled') && !has(stats, 'nightFrost')) return dealt;
    const out: DamageMap = {...dealt};
    if (has(stats, 'unsettled')) {
        const ele = (dealt.fire ?? 0) + (dealt.cold ?? 0) + (dealt.lightning ?? 0);
        if (ele > 0) out.fire = out.cold = out.lightning = ele;
    }
    if (has(stats, 'nightFrost')) out.cold = Math.max(out.cold ?? 0, Object.values(dealt).reduce((a, b) => a + (b ?? 0), 0));
    return out;
}

// Shatter: true while any shard the monster called still stands.
export function shielded(arena: Arena, m: MonsterBody): boolean {
    return !!monsterDefs[m.key]?.shatter && arena.monsters.some(o => o.parent === m.id && o.hp > 0);
}

// Damage to a monster from any source: its guard, shock and shatter shield, then its ward. Summons
// and shatter go off at their life thresholds; a hit can't carry a shattering boss past one.
function hurtMonster(arena: Arena, m: MonsterBody, amount: number, ignoreGuard = false): number {
    if (m.hidden || m.channel !== undefined) return 0;
    const def = monsterDefs[m.key];
    const shatter = def?.shatter;
    let dmg = amount * shockFactor(m.ailments) * (1 + hexFactor(arena, m)) * (ignoreGuard ? 1 : 1 - (m.guard?.amount ?? 0)) * (shielded(arena, m) ? shatter!.damageTaken : 1);
    if (m.ward > 0) {
        const soak = Math.min(m.ward, dmg);
        m.ward -= soak;
        dmg -= soak;
    }
    const at = shatter?.at ?? def?.summon?.at;
    const next = at?.[m.thresholds];
    if (shatter && next !== undefined) dmg = Math.min(dmg, Math.max(0, m.hp - next * m.maxHp));
    // Gloamjaw stops at each dive's mark until it has dived.
    const dive = m.worm ? WORM_DIVES[m.worm.dives] : undefined;
    if (dive !== undefined) dmg = Math.min(dmg, Math.max(0, m.hp - dive * m.maxHp));
    // A boss stops at each phase's mark until it has played it.
    const mark = m.boss && m.parent === undefined && bossPhases(m.key) ? PHASE_MARKS[m.rage ?? 0] : undefined;
    if (mark !== undefined) dmg = Math.min(dmg, Math.max(0, m.hp - mark * m.maxHp));
    const dealt = Math.min(dmg, Math.max(0, m.hp));
    const alive = m.hp > 0;
    m.hp -= dmg;
    if (alive && m.hp <= 0) {
        if (arena.rec) arena.rec.kills++;
        arena.lastKill = {x: m.x, y: m.y};
        arena.kills.push({key: m.key, x: m.x, y: m.y, parent: m.parent});
    }
    while (m.hp > 0 && at && m.thresholds < at.length && m.hp <= at[m.thresholds] * m.maxHp + 1e-6) {
        m.thresholds++;
        if (shatter) spawnNear(arena, m, shatter.shard, shatter.count, 1, `${def.name} shatters`);
        else if (def.summon) spawnNear(arena, m, def.summon.monster, def.summon.count, def.summon.hp ?? 1, def.summon.name);
    }
    return dealt;
}

// Adds monsters around another (summons and shards), with this room's stats.
function spawnNear(arena: Arena, m: MonsterBody, key: string, count: number, hpScale: number, text: string) {
    arena.monsterStats[key] ??= monsterInfo(arena.questKey, arena.encounterIndex, key, arena.pack, arena.danger, arena.modifiers);
    const info = arena.monsterStats[key];
    for (let i = 0; i < count; i++) {
        const a = arena.rng() * Math.PI * 2;
        const hp = info.hp * hpScale;
        arena.monsters.push({
            id: arena.nextId++, key, parent: m.id,
            x: Math.max(20, Math.min(arena.w - 20, m.x + Math.cos(a) * (m.radius + 30))), y: Math.max(20, Math.min(arena.h - 20, m.y + Math.sin(a) * (m.radius + 30))),
            hp, maxHp: hp, radius: 15, phase: 'move', timer: 0, dx: 0, dy: 0, tx: 0, ty: 0,
            struck: false, hurt: 9, strafe: arena.rng() < 0.5 ? 1 : -1, ailments: {}, ward: 0, age: 0, thresholds: 0,
            ...attackTimers(info.plan, arena.rng),
        });
    }
    arena.events.push({kind: 'ailment', x: m.x, y: m.y - m.radius - 30, text, color: '#ffa8a8'});
    arena.flashes.push({kind: 'buff', x: m.x, y: m.y, radius: m.radius + 40, color: '#ffa8a8', t: 0.6, max: 0.6});
}

// Follow-through in Rift Walk: a hit may fork into two half-damage arrows that seek the nearest other
// monsters (one each; both at the one if only one is left). Its chance grows with the passive's
// effect and isn't capped: past 100% the whole hundreds always fork and the rest is the chance of
// one more pair. Forks don't fork again.
export const FORK_TURN = 9, FORK_RANGE = 420;
function fork(arena: Arena, s: Shot, from: MonsterBody) {
    const scale = arena.stats.passiveScale.followThrough ?? 0;
    if (!scale) return;
    const chance = FORK_CHANCE * scale;
    const pairs = Math.floor(chance) + (arena.rng() < chance % 1 ? 1 : 0);
    if (!pairs) return;
    const others = arena.monsters.filter(m => m.hp > 0 && !m.hidden && m.id !== from.id).sort((a, b) => dist(a.x, a.y, from.x, from.y) - dist(b.x, b.y, from.x, from.y));
    if (!others.length) return;
    const speed = Math.hypot(s.vx, s.vy);
    for (let p = 0; p < pairs; p++) for (const side of [-1, 1]) {
        const t = others[Math.min(others.length - 1, (side + 1) / 2)];
        // Leave at an angle off the arrow's path, then curve in.
        const a = Math.atan2(s.vy, s.vx) + side * (0.6 + p * 0.2);
        arena.forks.push({x: from.x, y: from.y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, range: FORK_RANGE, radius: s.radius,
            kind: s.kind, strike: s.strike, share: s.share * FORK_SHARE, hit: [from.id], seek: t.id, by: s.by});
    }
    arena.tally.forks = (arena.tally.forks ?? 0) + pairs;
}

// `first`: the attack's first target (a cleave's sweep lands on several, but counts once).
function shotLands(arena: Arena, monster: MonsterBody, strike: number, share: number, opts: {bolt?: boolean, crit?: number} = {}, first = true) {
    const ms = arena.monsterStats[monster.key];
    const {stats, hero, rng} = arena;
    const fx = heroFx(arena);
    // The first hit always lands: the player aimed it. Accuracy past evasion still chains extra hits,
    // each with chance rating / n, as in the auto-battle. Blind cuts accuracy; Evade raises evasion.
    const rating = hitRating(stats.accuracy * blindFactor(hero.ailments), ms.evasion * (1 + (monster.evade?.amount ?? 0)));
    let hits = 1;
    while (hits < 50 && rng() < rating / (hits + 1)) hits++;
    // Deadeye: the hits land as one combined hit, each part rolling its own damage and crit.
    const deadeye = sc(stats, 'deadeye') > 0 && hits > 1;
    const blows = deadeye ? 1 : hits;
    const doors = has(stats, 'doorsForce');
    const resist = penetrate(ms.resist, stats.resistPenetration);
    const bonus = opts.bolt ? {...arena.ailmentBonus, chance: {...arena.ailmentBonus.chance, shock: 1}} : arena.ailmentBonus;
    let total = 0, topCrit = 0, critCount = 0;
    const dealtByType: DamageMap = {};
    const before = new Set(Object.keys(monster.ailments));
    let charge = 0;
    for (let i = 0; i < blows; i++) {
        const {hit, critLevels} = rollHeroHit(arena, strike, share, monster, opts, deadeye ? hits : 1);
        const byType = mitigateByType(hit, doors ? 0 : ms.armor, resist);
        const raw = Object.values(byType).reduce((x, y) => x + (y ?? 0), 0);
        const dealt = hurtMonster(arena, monster, raw, doors);
        total += dealt;
        for (const [t, v] of Object.entries(byType) as [DamageType, number][]) dealtByType[t] = (dealtByType[t] ?? 0) + (v ?? 0);
        topCrit = Math.max(topCrit, critLevels);
        if (critLevels) { arena.tally.crits++; critCount++; }
        // Elemental damage rolls burn, chill and shock as in the auto-battle.
        inflict(monster.ailments, ailmentDamage(stats, byType), arena.ailmentThreshold, rng, deadeye ? {...bonus, rolls: hits} : bonus);
        // Weak Spot: crits burn, based on the whole hit.
        if (critLevels && has(stats, 'weakSpot')) {
            const dps = BURN_SHARE * raw * Math.max(0, 1 + (arena.ailmentBonus.effect ?? 0));
            if (dps >= MIN_DOT_DPS) (monster.ailments.burns ??= []).push({dps, remaining: arena.ailmentBonus.burnSeconds ?? BURN_SECONDS});
        }
        // Never Cools: hits keep burns going.
        if (has(stats, 'neverCools') && monster.ailments.burns) for (const b of monster.ailments.burns) b.remaining = Math.max(b.remaining, arena.ailmentBonus.burnSeconds ?? BURN_SECONDS);
        // Drinks Strength: each hit saps the monster's damage.
        if (has(stats, 'drinksStrength')) monster.drained = Math.min(DRAIN_CAP, (monster.drained ?? 0) + DRAIN_STEP);
        // Capacitor: lightning builds a charge, released every few lightning hits.
        if (has(stats, 'capacitor') && (hit.lightning ?? 0) > 0) {
            fx.charge += hit.lightning ?? 0;
            if (++fx.chargeHits >= CAPACITOR_HITS) { charge += fx.charge; fx.charge = 0; fx.chargeHits = 0; }
        }
    }
    monster.hurt = 0;
    arena.tally.hits += hits;
    arena.tally.dealt += total;
    const rec = arena.rec;
    if (rec) {
        if (first) rec.attacksLanded = Math.min(rec.attacks, rec.attacksLanded + 1);
        rec.hits += blows;
        rec.crits += critCount;
        addSplit(rec.dealt, dealtByType, total);
    }
    // Leech and life on hit, or with Blood pact all of it over the next second.
    if (sc(stats, 'bloodPact') > 0) {
        if (!arena.rules.has('noRecovery') && stats.lifeLeech * total > 0) fx.leech.push({perSecond: stats.lifeLeech * total, left: 1});
        if (!arena.rules.has('noRecovery') && stats.lifeOnHit > 0) fx.leech.push({perSecond: stats.lifeOnHit * blows, left: 1, onHit: true});
    } else {
        const leeched = healHero(arena, total * stats.lifeLeech, true);
        const onHit = healHero(arena, stats.lifeOnHit * blows);
        if (rec) { rec.healed.leech += leeched; rec.healed.onHit += onHit; }
    }
    if (arena.rules.has('karma')) arena.stacks.karma += blows * RULE_HIT_SCALE;
    if (arena.rules.has('reflect') && total > 0) reflectHit(arena, dealtByType, total);
    arena.events.push({kind: 'hit', x: monster.x, y: monster.y - monster.radius, amount: total, critLevels: topCrit, hits, frac: total / Math.max(1, monster.maxHp)});
    for (const k of ['burns', 'chill', 'shock'] as const) if (monster.ailments[k] && !before.has(k)) {
        const name = {burns: 'Burning', chill: 'Chilled', shock: 'Shocked'}[k];
        arena.events.push({kind: 'ailment', x: monster.x, y: monster.y - monster.radius - 14, text: name, color: {burns: '#ff922b', chill: '#74c0fc', shock: '#ffe066'}[k]});
    }
    // Capacitor's release hits every monster, with double the usual chance to shock.
    if (charge > 0) {
        const shock = CAPACITOR_SHOCK_MULT * (AILMENT_CHANCE + (arena.ailmentBonus.chance?.shock ?? 0)) - AILMENT_CHANCE;
        for (const m of arena.monsters) if (m.hp > 0) strikeMonster(arena, m, {lightning: charge}, {...arena.ailmentBonus, chance: {shock}});
        arena.flashes.push({kind: 'buff', x: hero.x, y: hero.y, radius: 220, color: '#ffe066', t: 0.4, max: 0.4});
    }
    // Thorns: each hit sends a bullet back at the hero.
    const thorns = monsterDefs[monster.key]?.thorns;
    if (thorns && monster.hp > 0) {
        const type = monsterDefs[monster.key].thornsType ?? 'physical';
        const attack: Attack = {name: 'Thorns', key: monster.key, pattern: 'aimed', spell: false, types: {[type]: 1}, turnDamage: thorns, bulletDamage: thorns * arena.danger,
            volleys: 1, accuracy: 1, heavy: false, color: '#c0eb75'};
        const ta = angleTo(monster.x, monster.y, hero.x, hero.y);
        for (let i = 0; i < hits; i++) shoot(arena, monster, attack, ta + (i - (hits - 1) / 2) * 0.12, 280, 4, 2.5);
    }
    if (monster.hp <= 0) arena.events.push({kind: 'kill', x: monster.x, y: monster.y});
}

// ---- Monster attacks reaching the hero ----

const AILMENT_NAME: Record<AbilityAilment, string> = {burn: 'Burning', chill: 'Chilled', shock: 'Shocked', weaken: 'Weakened', snare: 'Snared', blind: 'Blinded', bleed: 'Bleeding', sunder: 'Sundered', gale: 'Off balance'};
const AILMENT_ELEMENT: Partial<Record<AbilityAilment, Element>> = {burn: 'fire', chill: 'cold', shock: 'lightning'};

// An ability's ailment taking hold on the hero, as in the auto-battle: hero resistance cuts the
// elemental ones; burn and bleed scale with the attack's hit.
function applyAilment(arena: Arena, attack: Attack, scale: number) {
    if (!attack.applies) return;
    const {stats, hero, rng} = arena;
    // Amber Reliquary: avoided outright. Prayer Beads: weaker.
    if (avoidsAilment(arena)) return;
    const kind = attack.applies.ailment;
    const element = AILMENT_ELEMENT[kind];
    const amount = attack.applies.amount * scale * (element ? 1 - Math.max(0, stats.resist[element] ?? 0) : 1) * (1 - tg(stats, 'reducedAilmentEffectTaken'));
    const a = hero.ailments;
    const hit = attack.turnDamage * (0.8 + 0.4 * rng());
    if (kind === 'burn') {
        const dps = amount * hit;
        if (dps < MIN_DOT_DPS) return;
        (a.burns ??= []).push({dps, remaining: BURN_SECONDS + 1});
    } else if (kind === 'bleed') {
        const total = mitigateDamage({physical: amount * hit}, stats.armor * sunderFactor(a), {}, rng);
        if (total / BLEED_SECONDS < MIN_DOT_DPS) return;
        if (!a.bleed || a.bleed.dps < total / BLEED_SECONDS) a.bleed = {dps: total / BLEED_SECONDS, remaining: BLEED_SECONDS};
    }
    else if (kind === 'chill') a.chill = Math.min(CHILL_CAP, (a.chill ?? 0) + amount);
    else if (kind === 'shock') a.shock = Math.min(SHOCK_CAP, (a.shock ?? 0) + amount);
    else if (kind === 'weaken') a.weaken = Math.min(WEAKEN_CAP, (a.weaken ?? 0) + amount);
    else if (kind === 'snare') a.snare = Math.min(SNARE_CAP, (a.snare ?? 0) + amount);
    else if (kind === 'blind') a.blind = Math.min(BLIND_CAP, (a.blind ?? 0) + amount);
    else if (kind === 'sunder') a.sunder = Math.min(SUNDER_CAP, (a.sunder ?? 0) + amount);
    else if (kind === 'gale') a.gale = Math.min(GALE_CAP, (a.gale ?? 0) + amount);
    arena.tally.ailments++;
    arena.events.push({kind: 'ailment', x: hero.x, y: hero.y - 30, text: AILMENT_NAME[kind], color: attack.color});
}

// Damage reaching the hero, as the auto-battle's landHit: armor (cut by sunder) and resistances,
// Stone Skin, less elemental damage taken, then shock, less damage taken, Cleave's lone guard and
// reduced reflected damage; ward (Death Held In lets part through) before life. Then Rampage, HP
// lost as ward, Siphon ward, and Rebirth if it was a killing blow.
function damageHero(arena: Arena, byType: DamageMap, by?: string, reflected = false): {taken: number, typed: DamageMap} {
    const {hero, stats, rng} = arena;
    const armor = stats.armor * sunderFactor(hero.ailments);
    const typed = mitigateByType(byType, armor, stats.resist);
    const lessEle = 1 - tg(stats, 'lessElementalDamageTaken');
    for (const e of ['fire', 'cold', 'lightning'] as Element[]) if (typed[e]) typed[e] = (has(stats, 'stoneSkin') ? armorReduce(typed[e] ?? 0, STONE_SKIN * armor) : typed[e] ?? 0) * lessEle;
    const more = shockFactor(hero.ailments) * (1 - tg(stats, 'lessDamageTaken')) * loneGuard(arena) * (reflected ? 1 - tg(stats, 'reducedReflectedDamageTaken') : 1);
    for (const t of Object.keys(typed) as DamageType[]) typed[t] = (typed[t] ?? 0) * more;
    const sum = Object.values(typed).reduce((a, b) => a + (b ?? 0), 0);
    // A hit under 1 lands as 1 with its own chance, as mitigateDamage does.
    let taken = sum >= 1 ? sum : rng() < sum ? 1 : 0;
    arena.tally.taken += taken;
    const rec = arena.rec;
    if (rec) {
        rec.preventedArmor += Math.max(0, (byType.physical ?? 0) - (typed.physical ?? 0));
        rec.preventedResist += (['fire', 'cold', 'lightning'] as Element[]).reduce((acc, e) => acc + Math.max(0, (byType[e] ?? 0) - (typed[e] ?? 0)), 0);
        recTaken(arena, typed, taken, by);
    }
    const full = taken;
    taken = soakWard(arena, taken);
    hero.hp -= taken;
    hero.hurt = 0;
    const rampage = sc(stats, 'rampage');
    if (rampage > 0 && full > 0) heroFx(arena).rage = rampageGain(heroFx(arena).rage, full, rampage);
    // HP lost comes back partly as ward; Siphon ward restores a share of max ward after each hit.
    if (taken > 0 && stats.hpLostAsWard > 0) gainWard(arena, taken * stats.hpLostAsWard);
    const siphon = stats.passiveScale.siphonWard ?? 0;
    if (siphon > 0 && stats.maxWard > 0) gainWard(arena, SIPHON_RESTORE * siphon * stats.maxWard);
    rebirth(arena);
    return {taken, typed};
}

// A monster's bullet, lunge or zone touches the hero. `scale` cuts the damage (puddle ticks).
// `sure`: a telegraphed strike (a warned zone going off, or a lingering puddle) can't be evaded, as the hero's own aimed
// first hit can't miss: you avoid it by stepping out of the warning.
function heroStruck(arena: Arena, attack: Attack, damage: number, fromX: number, fromY: number, from: number, scale = 1, sure = false, touch = true) {
    const {hero, stats, rng} = arena;
    // Exposed: touches wear down the chances to evade, dodge and block.
    if (touch) touched(arena);
    const exposure = exposureFactor(arena);
    const ms = arena.monsterStats[attack.key];
    const rec = arena.rec;
    if (rec) rec.incomingAttacks++;
    const src = arena.monsters.find(m => m.id === from);
    const dodge = () => {
        arena.tally.dodged++;
        if (rec) rec.attacksDodged++;
        heroDodged(arena);
        arena.events.push({kind: 'dodge', x: hero.x, y: hero.y - 16});
    };
    // Foresight: each monster's first attack misses.
    if (src && has(stats, 'foresight') && !src.foreseen) { src.foreseen = true; dodge(); return; }
    if (src) src.foreseen = true;
    // Evasion: the first hit's chance from monster accuracy against hero evasion
    // and gale. Spells can't be evaded; you dodge them by moving.
    // Exposed cuts the chance to evade itself (not evasion, which the hit chance only feels as a square root).
    if (!attack.spell && !sure && rng() < (1 - hitChance(ms.accuracy * attack.accuracy, stats.evasion * galeFactor(hero.ailments))) * exposure) {
        dodge();
        return;
    }
    // Dodge chance (Ninja's Shuriken, Never Quite There): a separate roll after evasion. A warned
    // strike can't be dodged this way either.
    const dodgeChance = (tg(stats, 'dodgeChance') + (has(stats, 'neverThere') ? NEVER_THERE_DODGE : 0)) * exposure;
    if (!sure && dodgeChance > 0 && rng() < dodgeChance) { dodge(); return; }
    // Hex and Drinks Strength: the monster hits softer.
    if (src) damage *= Math.max(0.2, 1 - hexFactor(arena, src)) * (1 - (src.drained ?? 0));
    // Block: only what comes from the front, within BLOCK_ARC of the aim. Blocking stops the damage,
    // not the ailment.
    const front = Math.abs(Math.atan2(Math.sin(angleTo(hero.x, hero.y, fromX, fromY) - hero.aim), Math.cos(angleTo(hero.x, hero.y, fromX, fromY) - hero.aim))) <= BLOCK_ARC;
    const blocked = damage > 0 && front && rng() < stats.blockChance * exposure;
    if (rec && damage > 0) rec.incomingHits++;
    const raw = damage * scale;
    if (blocked) {
        arena.tally.blocked++;
        gainWard(arena, tg(stats, 'wardOnBlock') + tg(stats, 'wardOnBlockPercent') * stats.maxWard);
        const fx = heroFx(arena);
        // Counterstrike: a free attack for each block. Made to Last: the blow is stored for the next hit.
        if (sc(stats, 'counterstrike') > 0) fx.counters++;
        if (has(stats, 'madeToLast')) fx.stored += raw;
        // Living Bramble: blocked blows come back harder.
        if (src && has(stats, 'livingBramble')) strikeMonster(arena, src, {physical: BRAMBLE_BLOCK_SHARE * raw});
        if (rec) {
            rec.blocks++;
            const parts: DamageMap = {};
            for (const [type, share] of Object.entries(attack.types) as [DamageType, number][]) parts[type] = damage * scale * share;
            rec.preventedBlock += Object.values(mitigateByType(parts, stats.armor * sunderFactor(hero.ailments), stats.resist)).reduce((a, b) => a + (b ?? 0), 0);
        }
        arena.events.push({kind: 'block', x: hero.x, y: hero.y - 16});
    } else if (damage > 0) {
        const byType: DamageMap = {};
        for (const [type, share] of Object.entries(attack.types) as [DamageType, number][]) byType[type] = damage * scale * share;
        const {taken, typed} = damageHero(arena, byType, attack.key);
        arena.tally.bulletsTaken++;
        corrodeOnHit(arena);
        // Living Bramble: the attacker takes part of the blow back.
        if (src && has(stats, 'livingBramble')) strikeMonster(arena, src, {physical: BRAMBLE_SHARE * raw});
        const by = `${attack.key} ${attack.name} (${attack.pattern})`;
        arena.tally.takenBy[by] = (arena.tally.takenBy[by] ?? 0) + taken;
        arena.events.push({kind: 'heroHit', x: hero.x, y: hero.y - 16, amount: taken, frac: taken / Math.max(1, stats.maxHealth + stats.maxWard)});
        // Elemental damage taken rolls burn, chill and shock against the hero's max life.
        const had = {burns: !!hero.ailments.burns, chill: !!hero.ailments.chill, shock: !!hero.ailments.shock};
        if ((typed.fire || typed.cold || typed.lightning) && !avoidsAilment(arena)) {
            inflict(hero.ailments, typed, stats.maxHealth, rng, {effect: -tg(stats, 'reducedAilmentEffectTaken')});
            if (!had.burns && hero.ailments.burns) arena.events.push({kind: 'ailment', x: hero.x, y: hero.y - 30, text: 'Burning', color: '#ff922b'});
            if (!had.chill && hero.ailments.chill) arena.events.push({kind: 'ailment', x: hero.x, y: hero.y - 30, text: 'Chilled', color: '#74c0fc'});
            if (!had.shock && hero.ailments.shock) arena.events.push({kind: 'ailment', x: hero.x, y: hero.y - 30, text: 'Shocked', color: '#ffe066'});
        }
        if (attack.drain) {
            const m = arena.monsters.find(x => x.id === from && x.hp > 0);
            if (m) m.hp = Math.min(m.maxHp, m.hp + taken * attack.drain);
        }
    }
    applyAilment(arena, attack, scale);
}

// ---- Area rules ----

// Corrosion: a hit taken (not blocked) may add a stack, which lowers evasion, armor, max ward,
// block and resistances for the rest of the run.
function corrodeOnHit(arena: Arena) {
    if (!arena.rules.has('corrosion') || arena.rng() >= corrosionStackChance(arena.stacks.corrosion) || avoidsAilment(arena)) return;
    arena.stacks.corrosion++;
    arena.stats = corrode(arena.baseStats, arena.stacks.corrosion);
    arena.hero.ward = Math.min(arena.hero.ward, wardCap(arena.stats));
}

// Reflection: a share of what the hero dealt comes back as a hit on them, evaded against their own
// accuracy and blocked as usual (one roll each), then armor and resistances.
function reflectHit(arena: Arena, dealt: DamageMap, total: number) {
    const {stats, rng} = arena;
    const rec = arena.rec;
    if (rec) rec.incomingAttacks++;
    if (rng() >= hitChance(stats.accuracy, stats.evasion)) {
        if (rec) rec.attacksDodged++;
        heroDodged(arena);
        return;
    }
    if (rec) rec.incomingHits++;
    if (rng() < stats.blockChance) {
        if (rec) rec.blocks++;
        gainWard(arena, tg(stats, 'wardOnBlock') + tg(stats, 'wardOnBlockPercent') * stats.maxWard);
        if (sc(stats, 'counterstrike') > 0) heroFx(arena).counters++;
        return;
    }
    const byType: DamageMap = {};
    let any = 0;
    // Split by type as rolled, scaled to what actually landed (overkill doesn't come back).
    const sum = Object.values(dealt).reduce((x, y) => x + (y ?? 0), 0) || 1;
    for (const [t, v] of Object.entries(dealt) as [DamageType, number][]) { byType[t] = (v ?? 0) * total / sum * REFLECT_SHARE * RULE_HIT_SCALE; any += byType[t]!; }
    if (any <= 0) return;
    const ward = arena.hero.ward;
    const {taken} = damageHero(arena, byType, REFLECT_SOURCE, true);
    arena.tally.takenBy['Reflection'] = (arena.tally.takenBy['Reflection'] ?? 0) + taken;
    if (arena.rec) {
        arena.rec.reflected ??= {hits: 0, taken: 0};
        arena.rec.reflected.hits++;
        arena.rec.reflected.taken += taken + ward - arena.hero.ward;
    }
}

// Karma burns each second for every stack: armor cuts it, nothing avoids it.
function tickRules(arena: Arena, dt: number) {
    const {hero, stats} = arena;
    if (arena.ritePhases) {
        const boss = arena.monsters.find(m => m.key === arena.ritePhases!.boss && m.parent === undefined);
        if (boss) {
            const phases = arena.ritePhases.phases;
            const i = Math.max(0, Math.min(phases.length - 1, Math.floor((1 - Math.max(0, boss.hp / boss.maxHp)) * phases.length)));
            const next = new Set([...arena.ritePhases.base, ...phases[i]]);
            const was = [...arena.rules].sort().join();
            if ([...next].sort().join() !== was) {
                arena.rules = next;
                arena.events.push({kind: 'ailment', x: boss.x, y: boss.y - boss.radius - 30, text: 'The rite turns', color: '#e599f7'});
            }
        }
    }
    if (arena.stacks.karma > 0 && arena.rules.has('karma')) {
        const taken = mitigateDamage({physical: KARMA_DPS * arena.stacks.karma * dt}, stats.armor * sunderFactor(hero.ailments), {}, arena.rng) * dotFactor(arena);
        hero.hp -= soakWard(arena, taken);
        arena.tally.taken += taken;
        arena.tally.takenBy['Karma'] = (arena.tally.takenBy['Karma'] ?? 0) + taken;
        recTaken(arena, {physical: 1}, taken);
        rebirth(arena);
    }
    // Titan's Furnace: the hero and every monster burn each second for a share of the hero's max HP
    // + max ward. The hero's part is cut by fire resistance; ward soaks it first.
    if (has(stats, 'titansFurnace')) {
        const pool = FURNACE_SHARE * (stats.maxHealth + stats.maxWard) * dt;
        const self = pool * (1 - (stats.resist.fire ?? 0)) * (1 - tg(stats, 'lessElementalDamageTaken')) * dotFactor(arena);
        hero.hp -= soakWard(arena, self);
        arena.tally.taken += self;
        recTaken(arena, {fire: 1}, self);
        if (arena.rec) arena.rec.preventedResist += Math.max(0, pool - self);
        rebirth(arena);
        for (const m of arena.monsters) if (m.hp > 0) strikeMonster(arena, m, {fire: pool});
    }
}

// ---- Monster patterns ----

// Monster bullet reach (speed times seconds of flight). Patterns were tuned at long (650+), medium
// (500 to 650) and short (under 500) reach; long and medium fly half as far, and short ones at most
// SHORT_REACH, 80% of a typical medium shot's new reach (600 halved).
const LONG_MEDIUM_REACH = 0.5, SHORT_FROM = 500, SHORT_REACH = 0.8 * 600 * LONG_MEDIUM_REACH;
function bulletLife(speed: number, life: number): number {
    const reach = speed * life;
    return reach >= SHORT_FROM ? life * LONG_MEDIUM_REACH : Math.min(reach, SHORT_REACH) / speed;
}

// `lob`: thrown to land where the hero stands (puddles, boulders), so its flight time is its own.
function shoot(arena: Arena, m: {x: number, y: number, id: number}, attack: Attack, angle: number, speed: number, radius: number, life: number, extra: Partial<Bullet> = {}, lob = false): Bullet {
    if (!lob) life = bulletLife(speed, life);
    speed *= BULLET_SPEED;
    const b: Bullet = {x: m.x, y: m.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life: life / BULLET_SPEED, radius, damage: attack.bulletDamage, attack, from: m.id, ...extra};
    arena.bullets.push(b);
    arena.tally.bulletsFired++;
    return b;
}

// `count` firings, `every` seconds apart; the first at once, or after `delay` seconds.
function emit(arena: Arena, m: MonsterBody, attack: Attack, count: number, every: number, fireOne: Emitter['fire'], delay = 0, anchor = false) {
    arena.emitters.push({from: m.id, attack, every, t: delay, left: count, i: 0, fire: fireOne, ...(anchor ? {anchor} : {})});
}

function hazard(arena: Arena, m: MonsterBody, attack: Attack, h: Partial<Hazard> & {kind: Hazard['kind'], x: number, y: number, radius: number, warn: number}) {
    // A line drawn out from the monster itself anchors it while it warns.
    const anchor = h.kind === 'line' && Math.hypot(h.x - m.x, h.y - m.y) < 1;
    arena.hazards.push({x2: h.x, y2: h.y, linger: 0, tick: 0, damage: attack.bulletDamage, attack, from: m.id, maxWarn: h.warn, ...(h.ring ? {ringOff: arena.rng() * Math.PI} : {}), ...(anchor ? {anchor} : {}), ...h});
}

// A line zone from the monster through a point, to the edge of the room.
function lineZone(arena: Arena, m: MonsterBody, attack: Attack, angle: number, warn: number) {
    const len = 1200;
    hazard(arena, m, attack, {kind: 'line', x: m.x, y: m.y, x2: m.x + Math.cos(angle) * len, y2: m.y + Math.sin(angle) * len, radius: 11, warn, beam: true});
}

// Where the hero will be when a bullet of this speed gets there, if they keep moving: `lead` 0 aims
// at the hero, 1 at the full prediction.
const LEAD_MAX = 1.2, LEAD_REACH = 0.6;
function leadPoint(arena: Arena, m: {x: number, y: number}, speed: number, lead: number): {x: number, y: number} {
    const {hero} = arena;
    // Lead at most LEAD_MAX seconds, and never further than LEAD_REACH of the way to the hero: a slow
    // shot at a hero running toward the shooter would otherwise aim past the shooter, behind it.
    const d = dist(m.x, m.y, hero.x, hero.y);
    const t = Math.min(LEAD_MAX, d / (speed * BULLET_SPEED) * lead);
    let ox = hero.vx * t, oy = hero.vy * t;
    const off = Math.hypot(ox, oy), cap = d * LEAD_REACH;
    if (off > cap) { ox *= cap / off; oy *= cap / off; }
    return {x: Math.max(0, Math.min(arena.w, hero.x + ox)), y: Math.max(0, Math.min(arena.h, hero.y + oy))};
}
function leadAngle(arena: Arena, m: {x: number, y: number}, speed: number, lead: number): number {
    const p = leadPoint(arena, m, speed, lead);
    return angleTo(m.x, m.y, p.x, p.y);
}

// A pack fires its regular attack together, on one beat, with quiet gaps between: each frame
// every monster's beat timer is pulled toward its pack's average phase. Only the phase moves, so
// the rate (and a chilled monster falling behind for a while) is kept.
const PACK_SYNC = 2.5;
function syncPacks(arena: Arena, dt: number) {
    const packs = new Map<string, MonsterBody[]>();
    for (const m of arena.monsters) {
        if (m.hp <= 0 || m.phase !== 'move') continue;
        const list = packs.get(m.key);
        if (list) list.push(m); else packs.set(m.key, [m]);
    }
    const pull = Math.min(1, dt * PACK_SYNC);
    for (const [key, list] of packs) {
        if (list.length < 2) continue;
        const every = arena.monsterStats[key]?.plan.regularEvery;
        if (!every) continue;
        // The circular mean of the timers' phases, so 0.05 s and every - 0.05 s count as close.
        let sx = 0, sy = 0;
        for (const m of list) { const p = m.regular / every * Math.PI * 2; sx += Math.cos(p); sy += Math.sin(p); }
        if (Math.hypot(sx, sy) < 1e-6) continue;
        const mean = Math.atan2(sy, sx);
        for (const m of list) {
            const p = m.regular / every * Math.PI * 2;
            const off = Math.atan2(Math.sin(mean - p), Math.cos(mean - p));
            m.regular += off / (Math.PI * 2) * every * pull;
        }
    }
}

// Starts one volley of an attack's pattern.
function firePattern(arena: Arena, m: MonsterBody, attack: Attack) {
    const {hero, rng} = arena;
    const a = angleTo(m.x, m.y, hero.x, hero.y);
    const heavy = attack.heavy;
    switch (attack.pattern) {
        case 'lunge': {
            // The arc after a lunge (the lunge itself is a phase).
            const n = m.radius > 20 ? 5 : 3;
            for (let i = 0; i < n; i++) shoot(arena, m, attack, a + (i - (n - 1) / 2) * 0.26, 230, heavy ? 8 : 6, 2.2);
            break;
        }
        case 'aimed':
            shoot(arena, m, attack, a, heavy ? 230 : 260, heavy ? 10 : 7, 3.2);
            break;
        case 'burst':
            // Alternates aiming at the hero and where they're heading.
            emit(arena, m, attack, 3, 0.09, (ar, mm, i) => shoot(ar, mm, attack, leadAngle(ar, mm, 330, i % 2), 330, 4, 2.4));
            break;
        case 'cone': {
            // Two rows of three: a fast row and a slow one behind it, at fixed angles.
            for (const speed of [180, 250]) for (const off of [-0.3, 0, 0.3]) shoot(arena, m, attack, a + off, speed, 7, 1.7);
            break;
        }
        case 'triple': {
            // A tight cone of three: the middle one at the hero, one either side.
            for (const off of [-0.2, 0, 0.2]) shoot(arena, m, attack, a + off, 260, 7, 3);
            break;
        }
        case 'fan': {
            for (let i = 0; i < 5; i++) shoot(arena, m, attack, a + (i - 2) * 0.36, 290, 6, 2.6);
            break;
        }
        case 'sweep': {
            const dir = rng() < 0.5 ? 1 : -1;
            emit(arena, m, attack, 9, 0.05, (ar, mm, i) => shoot(ar, mm, attack, a + dir * (i - 4) * 0.175, 260, 5, 2.4));
            break;
        }
        case 'ring': {
            // One bullet straight at the hero, the rest evenly round.
            for (let i = 0; i < 12; i++) shoot(arena, m, attack, a + i * Math.PI / 6, 125, 8, 5);
            break;
        }
        case 'gapRing': {
            // A dense ring with one gap near the hero's side: find it or take a hit.
            const gap = a + (rng() - 0.5) * 2.4;
            for (let i = 0; i < 30; i++) {
                const ang = gap + i * Math.PI / 15;
                if (Math.abs(Math.atan2(Math.sin(ang - gap), Math.cos(ang - gap))) < 0.45) continue;
                shoot(arena, m, attack, ang, 140, 6, 5);
            }
            break;
        }
        case 'spiral': {
            const base = rng() * Math.PI * 2, dir = rng() < 0.5 ? 1 : -1;
            emit(arena, m, attack, 20, 0.06, (ar, mm, i) => {
                for (let k = 0; k < 3; k++) shoot(ar, mm, attack, base + dir * i * 0.33 + k * Math.PI * 2 / 3, 150, 5, 4.5);
            });
            break;
        }
        case 'line':
            lineZone(arena, m, attack, a, 0.65);
            if (attack.spell) { lineZone(arena, m, attack, a - 0.35, 0.65); lineZone(arena, m, attack, a + 0.35, 0.65); }
            break;
        case 'cross':
            for (let k = 0; k < 4; k++) lineZone(arena, m, attack, a + k * Math.PI / 2, 0.75);
            break;
        case 'ground': {
            // A bullet nova called down on the hero: the small mark is where it starts; the bullets do the harm.
            hazard(arena, m, attack, {kind: 'circle', x: hero.x, y: hero.y, radius: GROUND_MARK, warn: heavy ? 0.9 : 0.75, ring: heavy || m.radius > 20 ? 12 : 8, strike: false});
            break;
        }
        case 'smash': {
            // A wide slam on where the hero stands: the area itself hurts, no bullets.
            hazard(arena, m, attack, {kind: 'circle', x: hero.x, y: hero.y, radius: m.radius > 20 ? 115 : 85, warn: 1.1});
            break;
        }
        case 'rain':
            for (let k = 0; k < 5; k++) {
                // One on the hero, four round it in a fixed square.
                const ang = Math.PI / 4 + k * Math.PI / 2;
                const x = k ? hero.x + Math.cos(ang) * 95 : hero.x, y = k ? hero.y + Math.sin(ang) * 95 : hero.y;
                hazard(arena, m, attack, {kind: 'circle', x, y, radius: 42, warn: 0.8 + k * 0.12});
            }
            break;
        case 'puddle': {
            // A slow glob thrown at where the hero stands; it spreads into a lingering zone there.
            const d = dist(m.x, m.y, hero.x, hero.y);
            shoot(arena, m, attack, a, 170, 11, Math.min(3, d / 170), {puddle: true}, true);
            break;
        }
        case 'homing':
            for (const off of [-0.6, 0, 0.6]) shoot(arena, m, attack, a + off, 115, 8, 4.5, {homing: 1.5});
            break;
        case 'dive':
            m.phase = 'dive';
            m.timer = 0.7;
            m.tx = hero.x; m.ty = hero.y;
            m.dx = m.x; m.dy = m.y;
            // The landing hurts: a filled zone, no bullets (a zone that throws bullets shows its arrows).
            hazard(arena, m, attack, {kind: 'circle', x: hero.x, y: hero.y, radius: 60, warn: 0.7});
            break;
        case 'buff':
            useBuff(arena, m, attack);
            break;
        // Secondary attacks.
        case 'scatter': {
            // A loose fan: alternate bullets slower, so it reads as two staggered lines.
            for (let i = 0; i < 5; i++) shoot(arena, m, attack, a + (i - 2) * 0.22, i % 2 ? 230 : 290, 5, 2.6);
            break;
        }
        case 'shot':
            // One plain shot at the hero.
            shoot(arena, m, attack, a, 260, 5, 2.6);
            break;
        case 'double': {
            // Two parallel shots at the hero: step clear of the pair.
            const la = a;
            const nx = -Math.sin(la) * 12, ny = Math.cos(la) * 12;
            for (const k of [-1, 1]) shoot(arena, {x: m.x + nx * k, y: m.y + ny * k, id: m.id}, attack, la, 300, 5, 2.6);
            break;
        }
        case 'stream':
            // A rapid line, each shot re-aimed ahead of the hero.
            emit(arena, m, attack, 5, 0.07, (ar, mm) => shoot(ar, mm, attack, angleTo(mm.x, mm.y, ar.hero.x, ar.hero.y), 320, 4, 2.4));
            break;
        case 'shockwave': {
            for (let i = 0; i < 10; i++) shoot(arena, m, attack, a + Math.PI / 10 + i * Math.PI / 5, 200, 7, 3);
            break;
        }
        case 'boulder': {
            // Lobbed at where the hero stands; it breaks into a ring there.
            const p = {x: hero.x, y: hero.y};
            const d = dist(m.x, m.y, p.x, p.y);
            shoot(arena, m, attack, angleTo(m.x, m.y, p.x, p.y), BOULDER_SPEED, 13, Math.min(BOULDER_REACH, d) / BOULDER_SPEED, {burst: 8, spiral: {every: SPIRAL_EVERY, t: SPIRAL_EVERY, angle: arena.rng() * Math.PI}}, true);
            break;
        }
        case 'snipe': {
            // A thin aim line, then a very fast shot along it: step off the line.
            const la = leadAngle(arena, m, 650, 0.5);
            arena.flashes.push({kind: 'aim', x: m.x, y: m.y, x2: m.x + Math.cos(la) * 650, y2: m.y + Math.sin(la) * 650, radius: 1, color: '#ff8787', t: 0.45, max: 0.45});
            emit(arena, m, attack, 1, 0, (ar, mm) => { shoot(ar, {x: mm.x, y: mm.y, id: mm.id}, attack, la, 650, 5, 2); }, 0.45, true);
            break;
        }
    }
}

// Heals, wards, guards and rallies: no bullets.
function useBuff(arena: Arena, m: MonsterBody, attack: Attack) {
    // Buffs last as long as their turns would in the auto-battle, and heals keep the auto-battle's
    // healing per second however often the arena's turns come.
    const info = arena.monsterStats[m.key];
    const T = 1 / Math.max(0.1, info.attacksPerSecond);
    if (attack.heal) {
        const gain = Math.min(m.maxHp - m.hp, attack.heal * m.maxHp);
        m.hp += gain;
        if (gain > 0) arena.events.push({kind: 'heal', x: m.x, y: m.y - m.radius, amount: gain});
    }
    if (attack.rally) {
        for (const o of arena.monsters) o.haste = {amount: attack.rally.amount, t: attack.rally.turns * T};
    }
    if (attack.buff) {
        const {kind, amount, turns = 3} = attack.buff;
        if (kind === 'ward') m.ward = Math.max(m.ward, amount * m.maxHp);
        else m[kind] = {amount, t: turns * T};
    }
    arena.flashes.push({kind: 'buff', x: m.x, y: m.y, radius: attack.rally ? 160 : m.radius + 18, color: attack.rally ? '#ffd43b' : attack.heal ? '#69db7c' : '#a5d8ff', t: 0.5, max: 0.5});
}

// Starts an attack: lunges wind up, spells glow for a moment, the rest go at once.
function startAttack(arena: Arena, m: MonsterBody, attack: Attack) {
    const {hero} = arena;
    m.attack = attack;
    if (attack.pattern === 'lunge') {
        const d = dist(m.x, m.y, hero.x, hero.y) || 1;
        m.phase = 'windup';
        m.timer = 0.38;
        m.dx = (hero.x - m.x) / d; m.dy = (hero.y - m.y) / d;
    } else if (attack.spell && !ZONE_PATTERNS.has(attack.pattern) && attack.pattern !== 'buff') {
        m.phase = 'cast';
        m.timer = 0.4;
    } else volleys(arena, m, attack);
}

function volleys(arena: Arena, m: MonsterBody, attack: Attack) {
    firePattern(arena, m, attack);
    // Multi-hit abilities repeat the volley.
    for (let v = 1; v < attack.volleys; v++) emit(arena, m, attack, 1, 0, (ar, mm) => firePattern(ar, mm, attack), 0.18 * v, true);
}

// A boss's signature and roar attacks, made from its first regular attack (same damage per use).
const bossAttacks = new WeakMap<object, {sig: [Attack, Attack], roar: Attack}>();
function bossKit(plan: MonsterPlan, key: string) {
    let kit = bossAttacks.get(plan);
    if (!kit) {
        const base = plan.regular[0] ?? plan.abilities[0]?.attack;
        const as = (p: PatternKind, name: string): Attack => ({...base, name, pattern: p, spell: false, heavy: false, volleys: 1, bulletDamage: base.turnDamage / PATTERN_EXPECT[p]});
        const [a, b] = BOSS_SIGNATURE[key] ?? DEFAULT_SIGNATURE;
        kit = {sig: [as(a, base.name), as(b, base.name)], roar: as('gapRing', 'Roar')};
        bossAttacks.set(plan, kit);
    }
    return kit;
}
// Every boss but Gloamjaw (its dives) and the bridge troll (its roar) unleashes a set piece as it
// passes two thirds and one third of its life: it stands still, shielded, while the room plays
// out, then fights on quicker (Chris). The first phase is one piece, the second a pair.
type BossPhases = [SetPiece[], SetPiece[]];
const BANDS: SetPiece[] = ['bands'], CHECKER: SetPiece[] = ['checker'], DRILL: SetPiece[] = ['drill'];
const BANDS_CHECKER: SetPiece[] = ['bands', 'checker'], CHECKER_WALLS_SET: SetPiece[] = ['checker', 'walls'], DRILL_BANDS: SetPiece[] = ['drill', 'bands'];
const BOSS_PHASES: Record<string, BossPhases> = {
    briarKing: [BANDS, BANDS_CHECKER], broodmother: [CHECKER, CHECKER_WALLS_SET],
    stormveinColossus: [CHECKER, CHECKER_WALLS_SET], ashenWyrm: [DRILL, DRILL_BANDS], wyrmqueen: [BANDS, DRILL_BANDS],
    bogHag: [CHECKER, BANDS_CHECKER], mireMother: [CHECKER, BANDS_CHECKER],
    thunderbird: [BANDS, CHECKER_WALLS_SET], tempestRoc: [DRILL, CHECKER_WALLS_SET],
    riftWarden: [DRILL, DRILL_BANDS], hiveQueen: [CHECKER, CHECKER_WALLS_SET], paleLich: [DRILL, DRILL_BANDS],
    forgeTitan: [BANDS, CHECKER_WALLS_SET], skySovereign: [DRILL, CHECKER_WALLS_SET], shatteredKing: [CHECKER, DRILL_BANDS],
    riftTyrant: [DRILL, DRILL_BANDS],
    maelstrom: [BANDS, CHECKER_WALLS_SET], riftmaw: [DRILL, DRILL_BANDS], lockwarden: [CHECKER, CHECKER_WALLS_SET], heartOfVoid: [DRILL, BANDS_CHECKER],
};
const PHASE_OPTIONS: BossPhases[] = [[BANDS, BANDS_CHECKER], [CHECKER, CHECKER_WALLS_SET], [DRILL, DRILL_BANDS]];
function bossPhases(key: string): BossPhases | null {
    if (key === 'gloamjaw' || key === 'troll') return null;
    let hash = 0;
    for (const c of key) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
    return BOSS_PHASES[key] ?? PHASE_OPTIONS[hash % PHASE_OPTIONS.length];
}
// Life marks of the phases (share of max life). Damage stops at the next until it has played.
const PHASE_MARKS = [2 / 3, 1 / 3];
// The phases' attack: from the boss's first regular attack, in its main damage type's colour.
const phaseKits = new WeakMap<object, Attack>();
function phaseKit(plan: MonsterPlan, key: string): Attack {
    let kit = phaseKits.get(plan);
    if (!kit) {
        const base = plan.regular[0] ?? plan.abilities[0]?.attack;
        const main = (Object.entries(base.types) as [DamageType, number][]).sort((a, b) => b[1] - a[1])[0]?.[0];
        kit = {...base, name: monsterDefs[key]?.name ?? 'Fury', pattern: 'ring', spell: false, heavy: false, volleys: 1, bulletDamage: base.turnDamage / 1.6,
            color: main ? TYPE_COLOR[main] : '#c8a27a'};
        phaseKits.set(plan, kit);
    }
    return kit;
}

const BOSS_HASTE = 0.12;

// The monster has an attack drawn out from where it stands still to go off (see Hazard.anchor,
// Emitter.anchor): it doesn't move until then.
function anchored(arena: Arena, m: MonsterBody): boolean {
    return arena.hazards.some(h => (h.beam || h.anchor) && h.from === m.id && h.warn > 0)
        || arena.emitters.some(e => e.anchor && e.from === m.id && e.left > 0);
}

function tickMonster(arena: Arena, m: MonsterBody, dt: number) {
    const {hero} = arena;
    const info = arena.monsterStats[m.key];
    const plan = info.plan;
    m.hurt += dt;
    // Chill slows everything it does; Rally speeds it up.
    // Rising will: every `every` seconds it acts faster and heals.
    m.age += dt;
    const will = monsterDefs[m.key]?.risingWill;
    if (will && Math.floor(m.age / will.every) > Math.floor((m.age - dt) / will.every)) {
        const gain = Math.min(m.maxHp - m.hp, (will.heal ?? 0) * m.maxHp);
        m.hp += gain;
        arena.events.push({kind: 'ailment', x: m.x, y: m.y - m.radius - 30, text: 'Rising will', color: '#ffa94d'});
    }
    const willPace = will ? 1 + will.growth * Math.floor(m.age / will.every) : 1;
    // A boss roars as it passes two thirds and one third of its life: a telegraphed cast, then a
    // gapped nova; from then on it is quicker.
    const phases = m.boss && m.parent === undefined && plan.regular.length ? bossPhases(m.key) : null;
    if (phases && m.channel === undefined) {
        const want = PHASE_MARKS.filter(f => m.hp <= f * m.maxHp + 1e-6).length;
        if (want > (m.rage ?? 0)) {
            // Its phase: whatever it was doing stops, and the room's set piece starts.
            m.rage = (m.rage ?? 0) + 1;
            m.phase = 'move'; m.timer = 0; m.attack = undefined;
            m.channel = runSet(arena, m, phaseKit(plan, m.key), phases[m.rage - 1]);
            arena.events.push({kind: 'ailment', x: m.x, y: m.y - m.radius - 30, text: 'Unleashes its power!', color: '#ff6b6b'});
        }
    }
    if (m.boss && m.parent === undefined && m.phase === 'move' && plan.regular.length && m.key !== 'gloamjaw' && !phases) {
        const want = m.hp <= m.maxHp / 3 ? 2 : m.hp <= m.maxHp * 2 / 3 ? 1 : 0;
        if (want > (m.rage ?? 0)) {
            m.rage = want;
            m.phase = 'cast'; m.timer = 0.9; m.attack = bossKit(plan, m.key).roar;
            arena.events.push({kind: 'ailment', x: m.x, y: m.y - m.radius - 30, text: want === 2 ? 'Furious!' : 'Enraged!', color: '#ff6b6b'});
        }
    }
    const pace = slowFactor(m.ailments) * (1 + (m.haste?.amount ?? 0)) * willPace * (1 + BOSS_HASTE * (m.rage ?? 0));
    for (const k of ['guard', 'evade', 'haste'] as const) {
        const b = m[k];
        if (b && (b.t -= dt) <= 0) delete m[k];
    }
    // Burn ticks (through shock and guard).
    const burn = tickAilments(m.ailments, dt, has(arena.stats, 'swarmVenom') ? VENOM_STACKS : 1);
    if (burn > 0) {
        arena.tally.dealt += hurtMonster(arena, m, burn);
        if (m.hp <= 0) { arena.events.push({kind: 'kill', x: m.x, y: m.y}); return; }
    }
    if (m.key === 'gloamjaw') { tickWorm(arena, m, dt, pace); return; }
    // Shielded and still while its set piece plays; then quicker, as an angered boss is.
    if (m.channel !== undefined) {
        m.channel -= dt;
        if (m.channel <= 0) {
            delete m.channel;
            arena.events.push({kind: 'ailment', x: m.x, y: m.y - m.radius - 30, text: m.rage === 2 ? 'Furious!' : 'Enraged!', color: '#ff6b6b'});
        }
        return;
    }
    if (m.boss && m.parent === undefined && arena.storm) tickStorm(arena, m, plan, dt * pace);
    const toX = hero.x - m.x, toY = hero.y - m.y;
    const d = Math.hypot(toX, toY) || 1;
    m.timer -= dt * pace;
    if (m.phase === 'move') {
        // Movement by style: how close it wants to be, how much it circles, how fast.
        const mv = plan.movement;
        const speed = mv.speed * pace;
        const want = HOLD_DISTANCE[mv.style];
        const radial = d > want + 40 ? 1 : d < want - 50 ? -1 : 0;
        const circle = mv.strafe ?? (mv.style === 'brute' ? 0 : mv.style === 'chase' ? 0.35 : mv.style === 'skirmish' ? 1 : 0.8);
        // Skirmishers switch direction often, kiters now and then.
        if (arena.rng() < dt * (mv.turns ?? (mv.style === 'skirmish' ? 0.9 : 0.3))) m.strafe = m.strafe === 1 ? -1 : 1;
        let vx = toX / d * radial - toY / d * m.strafe * circle;
        let vy = toY / d * radial + toX / d * m.strafe * circle;
        // Flyers weave.
        if (plan.flying) { vx += Math.cos(arena.clock * 3 + m.id) * 0.5; vy += Math.sin(arena.clock * 2.3 + m.id) * 0.5; }
        // Keep off the walls so circling doesn't pin it in a corner.
        if (m.x < 50) vx += 1; if (m.x > arena.w - 50) vx -= 1;
        if (m.y < 50) vy += 1; if (m.y > arena.h - 50) vy -= 1;
        const len = Math.hypot(vx, vy);
        // Charging a beam, rays or an aimed shot from itself: it stands still until they go off.
        const beaming = anchored(arena, m);
        if (len > 0 && !beaming) { m.x += vx / Math.max(1, len) * speed * dt; m.y += vy / Math.max(1, len) * speed * dt; }
        // Abilities first, each on its own cooldown, staggered within the pack.
        let used = false;
        for (let i = 0; i < plan.abilities.length; i++) {
            m.cooldowns[i] -= dt * pace;
            if (used || m.cooldowns[i] > 0) continue;
            const ab = plan.abilities[i];
            const lock = `${m.key}:${i}`;
            if ((arena.locks[lock] ?? 0) > arena.clock) continue;
            // A charge waits until it's in reach.
            if (ab.attack.pattern === 'lunge' && d > 320) continue;
            m.cooldowns[i] = ab.cooldown * (0.9 + 0.2 * arena.rng());
            arena.locks[lock] = arena.clock + PACK_LOCK[0] + (PACK_LOCK[1] - PACK_LOCK[0]) * arena.rng();
            startAttack(arena, m, ab.attack);
            used = true;
        }
        // The regular attack, on an even beat.
        m.regular -= dt * pace;
        if (!used && m.phase === 'move' && m.regular <= 0 && plan.regular.length) {
            m.regular += plan.regularEvery;
            // An angered boss works its signature into every third beat.
            const rage = m.rage ?? 0, beat = m.regularIndex++;
            let attack = rage && beat % 3 === 2 ? bossKit(plan, m.key).sig[rage === 1 ? 0 : Math.floor(beat / 3) % 2] : plan.regular[beat % plan.regular.length];
            // One boulder at a time: while its last is still flying (or its spiral still turning), the
            // beat goes to the next regular attack that isn't a boulder.
            // (A monster with only boulders waits out the beat.)
            let fire = true;
            if (attack.pattern === 'boulder' && arena.bullets.some(b => b.spiral && b.from === m.id && b.life > 0)) {
                const n = plan.regular.length;
                const other = [...Array(n).keys()].map(k => plan.regular[(beat + 1 + k) % n]).find(a => a.pattern !== 'boulder');
                if (other) attack = other; else fire = false;
            }
            // A storm's boss: its blows are the storm's of the moment.
            if (arena.storm && m.boss) attack = {...attack, types: {[arena.storm]: 1}, color: TYPE_COLOR[arena.storm]};
            if (fire) startAttack(arena, m, attack);
        }
        if (m.regular < -1) m.regular = 0;
    } else if (m.phase === 'cast') {
        if (m.timer <= 0) { m.phase = 'move'; volleys(arena, m, m.attack!); }
    } else if (m.phase === 'windup') {
        if (m.timer <= 0) { m.phase = 'lunge'; m.timer = LUNGE_TIME; m.struck = false; }
    } else if (m.phase === 'lunge') {
        m.x += m.dx * LUNGE_SPEED * dt * pace;
        m.y += m.dy * LUNGE_SPEED * dt * pace;
        if (!m.struck && dist(m.x, m.y, hero.x, hero.y) < m.radius + HERO_RADIUS) {
            m.struck = true;
            heroStruck(arena, m.attack!, m.attack!.bulletDamage, m.x, m.y, m.id);
        }
        if (m.timer <= 0) { m.phase = 'move'; volleys(arena, m, m.attack!); }
    } else if (m.phase === 'dive') {
        // Leaps to the marked spot; the zone goes off as it lands.
        const t = Math.max(0, m.timer / 0.7);
        m.x = m.tx + (m.dx - m.tx) * t;
        m.y = m.ty + (m.dy - m.ty) * t;
        if (m.timer <= 0) m.phase = 'move';
    }
    m.x = Math.max(m.radius, Math.min(arena.w - m.radius, m.x));
    m.y = Math.max(m.radius, Math.min(arena.h - m.radius, m.y));
    pushOut(arena, m, m.radius * 0.8);
}

// ---- Gloamjaw, the Deep Burrower ----
// It never walks: it surfaces from tunnel mouths around the room, fights from there for a while,
// then burrows (a ring of bullets) and tunnels to another mouth. A crack runs ahead of it to where
// it will come up; a slam warning marks the spot, then it bursts out with another ring. A hero who
// stands still too long has it come up beneath them. At each quarter of its life lost it dives
// deep, out of reach, and the room itself caves in around the hero in set patterns.
export interface WormState {
    // 'up': surfaced at a mouth. 'under': tunnelling to the next. 'dive': deep, running a collapse.
    state: 'up' | 'under' | 'dive'
    // Seconds left in this state.
    t: number
    // Tunnel mouths, and the trail of the current tunnel (from, to). A sealed mouth is capped with
    // rock (`rock`, solid: cover from bullets) until Gloamjaw bursts up through it after a dive.
    holes: {x: number, y: number, rock?: Rect}[]
    from: {x: number, y: number}
    to: {x: number, y: number}
    travel: number
    // Dives done (one per WORM_DIVES mark passed), and the collapse running.
    dives: number
    collapse?: 'bands' | 'checker' | 'tunnel'
    // Seconds the hero has stood still (tremor sense), where they were, and the slam warned yet.
    still: number
    lx: number
    ly: number
    warned: boolean
    // Surface attacks: seconds to the next, which next, and seconds to the next tremor lines.
    beat: number
    turn: number
    lines: number
}
// Life marks (share of max life) where Gloamjaw dives; damage stops at each until it has.
export const WORM_DIVES = [0.75, 0.5, 0.25];
const WORM_UP = 9, WORM_TRAVEL = 2.2, WORM_SLAM_WARN = 1, WORM_DIVE = 7.5, WORM_RING = 16;
// Seconds underground for each collapse.
const WORM_DIVES_FOR: Record<NonNullable<WormState['collapse']>, number> = {bands: WORM_DIVE, checker: 15.5, tunnel: 8};
// The drill: seconds of warning before it turns, and how fast it turns.
const TUNNEL_DRILL_WARN = 1.2, TUNNEL_SPIN = 1.0;
// The checkerboard's walls of rubble: how many waves (each from both sides), seconds apart, at this
// speed (the first walls' 115, 20% slower); and how many times the squares drop over them.
const CHECKER_WALLS = 4, CHECKER_WALL_EVERY = 1.6, CHECKER_WALL_SPEED = 92, CHECKER_WAVES = 8;
// The crack reaches the spot this many seconds before it comes up (as the slam warns).
export const WORM_TRAIL_LEAD = 1;
// Seconds standing still (moving slower than WORM_STILL_SPEED) before it comes up underfoot.
const WORM_SENSE = 2, WORM_STILL_SPEED = 25;
// Tremor lines on the surface: seconds between them, from the first dive on.
const WORM_LINES_EVERY = 8;
const COLLAPSES: NonNullable<WormState['collapse']>[] = ['bands', 'checker', 'tunnel'];
// Mouths open at the start (the rest are sealed, one breaking open at the end of each dive).
const WORM_OPEN = [1, 3, 5];

// Its attacks, from its first regular attack (as a boss's signature is), cached per plan, times this:
// the kit is built from the basics' share alone, and every attack can be dodged (Chris: 5x).
const WORM_DAMAGE = 5;
const wormKits = new WeakMap<object, Record<string, Attack>>();
function wormKit(plan: MonsterPlan): Record<string, Attack> {
    let kit = wormKits.get(plan);
    if (!kit) {
        const base = plan.regular[0] ?? plan.abilities[0]?.attack;
        const as = (p: PatternKind, name: string, expect: number, extra: Partial<Attack> = {}): Attack =>
            ({...base, name, pattern: p, spell: false, heavy: false, volleys: 1, bulletDamage: WORM_DAMAGE * base.turnDamage / expect, ...extra});
        kit = {
            bite: as('cone', 'Bite', PATTERN_EXPECT.cone),
            glowbite: as('sweep', 'Glowbite', PATTERN_EXPECT.sweep, {types: {cold: 1}, color: '#74c0fc'}),
            spit: as('aimed', 'Rock Spit', 0.6, {applies: {ailment: 'weaken', amount: 0.2} as Attack['applies']}),
            ring: as('ring', 'Burrow', 2),
            slam: as('smash', 'Eruption', PATTERN_EXPECT.smash),
            // The room's collapses: many bullets and zones, each a modest hit.
            rubble: as('ring', 'Cave-in', 1.6, {color: '#c8a27a'}),
            tremor: as('ring', 'Tremor', 2.5, {color: '#c8a27a'}),
        };
        wormKits.set(plan, kit);
    }
    return kit;
}

// Tunnel mouths: six around the room, kept off walls and solid rock.
function wormHoles(arena: Arena): WormState['holes'] {
    const spots = [[0.2, 0.25], [0.5, 0.18], [0.8, 0.25], [0.2, 0.75], [0.5, 0.82], [0.8, 0.75]];
    return spots.map(([fx, fy]) => {
        let x = fx * arena.w, y = fy * arena.h;
        for (let i = 0; i < 20 && blocked(arena, x, y); i++) { x += (arena.w / 2 - x) * 0.15; y += (arena.h / 2 - y) * 0.15; }
        return {x, y};
    });
}

function wormRing(arena: Arena, m: MonsterBody, attack: Attack, off: number) {
    for (let i = 0; i < WORM_RING; i++) shoot(arena, m, attack, off + i * Math.PI * 2 / WORM_RING, 150, 7, 1.7, {}, true);
}

// Goes under: a ring where it was, then tunnels to `to` (a mouth, or under a hero who stood still).
function wormBurrow(arena: Arena, m: MonsterBody, w: WormState, kit: Record<string, Attack>, dive: boolean) {
    wormRing(arena, m, kit.ring, arena.rng() * Math.PI);
    arena.flashes.push({kind: 'burst', x: m.x, y: m.y, radius: m.radius + 20, color: '#c8a27a', t: 0.35, max: 0.35});
    m.hidden = true;
    w.from = {x: m.x, y: m.y};
    w.warned = false;
    if (dive) {
        w.state = 'dive';
        w.collapse = COLLAPSES[Math.min(COLLAPSES.length - 1, w.dives - 1)];
        w.t = WORM_DIVES_FOR[w.collapse];
        // It comes back up through a sealed mouth, breaking it open, while any are left.
        const sealed = w.holes.filter(h => h.rock);
        w.to = sealed.length ? sealed[Math.floor(arena.rng() * sealed.length)] : wormPick(arena, w, m);
        w.travel = w.t;
        startCollapse(arena, m, w, kit);
        arena.events.push({kind: 'ailment', x: m.x, y: m.y - m.radius - 30, text: 'Dives deep!', color: '#c8a27a'});
    } else {
        w.state = 'under';
        w.t = w.travel = WORM_TRAVEL;
        w.to = wormPick(arena, w, m);
    }
}

// Where it comes up next: under a hero who has stood still, else a mouth that isn't this one,
// at a fair distance from the hero.
function wormPick(arena: Arena, w: WormState, m: MonsterBody): {x: number, y: number} {
    const {hero} = arena;
    if (w.still >= WORM_SENSE) return {x: hero.x, y: hero.y};
    const options = w.holes.filter(h => !h.rock && dist(h.x, h.y, m.x, m.y) > 40);
    const fair = options.filter(h => { const d = dist(h.x, h.y, hero.x, hero.y); return d > 180 && d < 520; });
    const pool = fair.length ? fair : options;
    return pool[Math.floor(arena.rng() * pool.length)];
}

function tickWorm(arena: Arena, m: MonsterBody, dt: number, pace: number) {
    const {hero} = arena;
    const plan = arena.monsterStats[m.key].plan;
    const kit = wormKit(plan);
    // First step: the mouths, and the dives already behind it (a raid's boss carries its life over).
    if (!m.worm) {
        const holes = wormHoles(arena);
        const frac = m.hp / m.maxHp;
        const dives = WORM_DIVES.filter(d => frac <= d).length;
        // Sealed mouths: all but the open ones, less one for each dive already behind it.
        const sealed = holes.map((_, i) => i).filter(i => !WORM_OPEN.includes(i)).slice(dives);
        for (const i of sealed) {
            const rock = {x: Math.round(holes[i].x - 34), y: Math.round(holes[i].y - 20), w: 68, h: 44};
            holes[i].rock = rock;
            arena.solid.push(rock);
        }
        m.worm = {state: 'under', t: 1.2, travel: 1.2, holes, from: {x: m.x, y: m.y}, to: holes[WORM_OPEN[1]], dives,
            still: 0, lx: hero.x, ly: hero.y, warned: false, beat: 1.5, turn: 0, lines: WORM_LINES_EVERY};
        m.hidden = true;
    }
    const w = m.worm;
    // Tremor sense: how long the hero has stood still.
    const moved = dist(hero.x, hero.y, w.lx, w.ly);
    w.still = moved < WORM_STILL_SPEED * dt ? w.still + dt : 0;
    w.lx = hero.x; w.ly = hero.y;
    w.t -= dt;
    if (w.state === 'up') {
        // Past a dive mark: down it goes.
        const mark = WORM_DIVES[w.dives];
        if (mark !== undefined && m.hp <= mark * m.maxHp + 1e-6) { w.dives++; wormBurrow(arena, m, w, kit, true); return; }
        w.beat -= dt * pace;
        if (w.beat <= 0) {
            w.beat += Math.max(0.9, plan.regularEvery);
            const attack = [kit.bite, kit.glowbite, kit.spit][w.turn++ % 3];
            if (attack === kit.spit) {
                // Rock Spit: lobbed at where the hero stands; it bursts there into a small ring.
                const d = dist(m.x, m.y, hero.x, hero.y);
                shoot(arena, m, attack, angleTo(m.x, m.y, hero.x, hero.y), 170, 11, Math.min(3, d / 170), {burst: 6}, true);
            } else firePattern(arena, m, attack);
        }
        if (w.dives > 0) {
            w.lines -= dt * pace;
            if (w.lines <= 0) { w.lines += WORM_LINES_EVERY; tremorLines(arena, m, w, kit, 1); }
        }
        if (w.t <= 0) wormBurrow(arena, m, w, kit, false);
        return;
    }
    // Under (or deep): the crack runs ahead to the spot; a slam warns there before it comes up.
    if (w.state === 'under' && w.still >= WORM_SENSE && !w.warned) w.to = {x: hero.x, y: hero.y};
    m.x = w.to.x; m.y = w.to.y;
    if (!w.warned && w.t <= WORM_SLAM_WARN) {
        w.warned = true;
        hazard(arena, m, kit.slam, {kind: 'circle', x: w.to.x, y: w.to.y, radius: m.radius + 34, warn: WORM_SLAM_WARN});
    }
    if (w.t <= 0) {
        // Bursts out: the second ring, and a while on the surface. Through a sealed mouth, the rock shatters.
        const hole = w.holes.find(h => h.rock && h.x === w.to.x && h.y === w.to.y);
        if (hole?.rock) {
            const rock = hole.rock;
            arena.solid = arena.solid.filter(r => r !== rock);
            delete hole.rock;
            arena.flashes.push({kind: 'burst', x: hole.x, y: hole.y, radius: 70, color: '#8d6e4f', t: 0.5, max: 0.5});
            arena.events.push({kind: 'ailment', x: hole.x, y: hole.y - 50, text: 'The rock gives way!', color: '#c8a27a'});
        }
        m.hidden = false;
        w.state = 'up';
        w.t = WORM_UP * (m.hp <= m.maxHp / 2 ? 0.85 : 1);
        w.beat = 1.2;
        w.still = 0;
        wormRing(arena, m, kit.ring, arena.rng() * Math.PI);
        arena.flashes.push({kind: 'burst', x: m.x, y: m.y, radius: m.radius + 24, color: '#c8a27a', t: 0.35, max: 0.35});
    }
}

// Tremor lines: cracks between pairs of mouths that burst, point after point, into small rings.
function tremorLines(arena: Arena, m: MonsterBody, w: WormState, kit: Record<string, Attack>, count: number, delay = 0) {
    const holes = w.holes;
    for (let k = 0; k < count; k++) {
        const a = holes[Math.floor(arena.rng() * holes.length)];
        let b = holes[Math.floor(arena.rng() * holes.length)];
        if (b === a) b = holes[(holes.indexOf(a) + 3) % holes.length];
        const len = dist(a.x, a.y, b.x, b.y), n = Math.max(3, Math.floor(len / 70));
        for (let i = 0; i <= n; i++) {
            const x = a.x + (b.x - a.x) * i / n, y = a.y + (b.y - a.y) * i / n;
            hazard(arena, m, kit.tremor, {kind: 'circle', x, y, radius: 14, warn: delay + 0.9 + i * 0.1, ring: 6, strike: false});
        }
    }
}

// The collapse for this dive, laid out over its seconds below.
// Set pieces: the room-wide patterns a boss unleashes at a life mark (Gloamjaw's dives first, then
// every boss's phases). Each is warned well ahead, and the pairs that run together (bands with the
// checkerboard, the checkerboard with the walls, the drill with the bands) always leave a way through.
export type SetPiece = 'bands' | 'checker' | 'walls' | 'drill';
const floorBox = (arena: Arena) => ({L: WALL + 8, R: arena.w - WALL - 8, T: WALL + 8, B: arena.h - WALL - 8});
// Rows of falling rock sweep down the room and back up, each with a gap that drifts a little from
// the last, so the hero walks a lane through them. Each row warns for a second, the next following
// close behind. `delay`: seconds before the first row.
function setBands(arena: Arena, m: MonsterBody, attack: Attack, delay = 0) {
    const {L, R, T, B} = floorBox(arena);
    const rows = 7, gap = 130, band = (B - T) / rows / 2 - 4, every = 0.45, skip = Math.round(delay / every);
    let center = (L + R) / 2;
    emit(arena, m, attack, rows * 2 + skip, every, (ar, mm, k) => {
        if (k < skip) return;
        const i = k - skip, r = i % rows, up = i >= rows;
        const y = up ? B - (r + 0.5) * (B - T) / rows : T + (r + 0.5) * (B - T) / rows;
        center = Math.max(L + gap, Math.min(R - gap, center + (ar.rng() - 0.5) * 260));
        hazard(ar, mm, attack, {kind: 'line', x: L, y, x2: center - gap / 2, y2: y, radius: band, warn: 1});
        hazard(ar, mm, attack, {kind: 'line', x: center + gap / 2, y, x2: R, y2: y, radius: band, warn: 1});
    });
}
// The floor drops in alternating squares, one colour then the other.
function setChecker(arena: Arena, m: MonsterBody, attack: Attack, waves: number, every: number) {
    const {L, R, T, B} = floorBox(arena);
    const size = 120, cols = Math.ceil((R - L) / size), rowsN = Math.ceil((B - T) / size);
    emit(arena, m, attack, waves, every, (ar, mm, wave) => {
        for (let i = 0; i < cols; i++) for (let j = 0; j < rowsN; j++) {
            if ((i + j + wave) % 2) continue;
            hazard(ar, mm, attack, {kind: 'circle', x: L + (i + 0.5) * size, y: T + (j + 0.5) * size, radius: size * 0.47, warn: 1.1});
        }
    });
}
// Walls of bullets slide in from both sides, each with a gap at its own height; with the
// checkerboard timed so its last squares drop as the last walls cross the middle.
function setWallsAndChecker(arena: Arena, m: MonsterBody, attack: Attack) {
    const {L, R, T, B} = floorBox(arena);
    const speed = CHECKER_WALL_SPEED, life = (R - L) / speed, spacing = 28, gapH = 110;
    const lastWall = (CHECKER_WALLS - 1) * CHECKER_WALL_EVERY, waves = CHECKER_WAVES;
    const every = (lastWall + (R - L) / 2 / speed - 1.1) / (waves - 1);
    emit(arena, m, attack, CHECKER_WALLS, CHECKER_WALL_EVERY, (ar, mm) => {
        for (const side of [0, 1]) {
            const g = T + gapH / 2 + ar.rng() * (B - T - gapH);
            for (let y = T + spacing / 2; y < B; y += spacing) {
                if (Math.abs(y - g) < gapH / 2) continue;
                shoot(ar, {x: side ? R : L, y, id: mm.id}, attack, side ? Math.PI : 0, speed / BULLET_SPEED, 7, life * BULLET_SPEED, {}, true);
            }
        }
    });
    setChecker(arena, m, attack, waves, every);
}
// The middle of the room churns for a full warning (standing in it hurts), then a drill turns out
// of it, reversing halfway. `seconds`: the whole piece, warning included.
function setDrill(arena: Arena, m: MonsterBody, attack: Attack, seconds: number, text = 'The ground churns!') {
    const cx = arena.w / 2, cy = arena.h / 2, step = 0.1, warn = TUNNEL_DRILL_WARN;
    const steps = Math.round((seconds - warn - 0.6) / step), from = Math.round(warn / step);
    hazard(arena, m, attack, {kind: 'circle', x: cx, y: cy, radius: 80, warn, ring: 6});
    arena.events.push({kind: 'ailment', x: cx, y: cy - 100, text, color: attack.color ?? '#c8a27a'});
    emit(arena, m, attack, from + steps, step, (ar, mm, i) => {
        const d = i - from;
        if (d < 0) return;
        const turn = TUNNEL_SPIN * step * (d < steps / 2 ? d : steps - d);
        for (const arm of [0, Math.PI]) shoot(ar, {x: cx, y: cy, id: mm.id}, attack, turn + arm, 190, 6, 1.6, {}, true);
    });
}
// Runs a phase's pieces together; returns its length in seconds.
export const SET_SECONDS: Record<string, number> = {bands: WORM_DIVE, checker: WORM_DIVE, drill: 8, 'bands+checker': WORM_DIVE, 'checker+walls': 15.5, 'drill+bands': 8};
function runSet(arena: Arena, m: MonsterBody, attack: Attack, pieces: SetPiece[]): number {
    const key = pieces.join('+');
    if (key === 'checker+walls' || key === 'walls') setWallsAndChecker(arena, m, attack);
    else if (key === 'drill+bands') { setDrill(arena, m, attack, SET_SECONDS[key]); setBands(arena, m, attack, TUNNEL_DRILL_WARN); }
    else {
        if (pieces.includes('drill')) setDrill(arena, m, attack, SET_SECONDS.drill);
        if (pieces.includes('bands')) setBands(arena, m, attack);
        if (pieces.includes('checker')) setChecker(arena, m, attack, 5, 1.25);
    }
    return SET_SECONDS[key] ?? WORM_DIVE;
}

function startCollapse(arena: Arena, m: MonsterBody, w: WormState, kit: Record<string, Attack>) {
    // The first dive: the bands and the checkerboard together (Chris); the second, the walls with
    // the checkerboard; the last, the drill with the bands.
    runSet(arena, m, kit.rubble, w.collapse === 'bands' ? ['bands', 'checker'] : w.collapse === 'checker' ? ['checker', 'walls'] : ['drill', 'bands']);
}

// Monsters push apart so packs don't stack into one sprite.
function separate(arena: Arena) {
    const ms = arena.monsters;
    for (let i = 0; i < ms.length; i++) for (let j = i + 1; j < ms.length; j++) {
        const a = ms[i], b = ms[j];
        if (a.phase !== 'move' || b.phase !== 'move') continue;
        const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 0.01, min = a.radius + b.radius + 4;
        if (d < min) {
            const push = (min - d) / 2;
            a.x -= dx / d * push; a.y -= dy / d * push;
            b.x += dx / d * push; b.y += dy / d * push;
        }
    }
}

function segDist(px: number, py: number, h: Hazard): number {
    const vx = h.x2 - h.x, vy = h.y2 - h.y;
    const t = Math.max(0, Math.min(1, ((px - h.x) * vx + (py - h.y) * vy) / (vx * vx + vy * vy || 1)));
    return dist(px, py, h.x + vx * t, h.y + vy * t);
}

function tickHazards(arena: Arena, dt: number) {
    const {hero} = arena;
    // A beam whose monster fell before it went off is gone.
    arena.hazards = arena.hazards.filter(h => !h.beam || h.warn <= 0 || arena.monsters.some(m => m.id === h.from && m.hp > 0));
    for (const h of arena.hazards) {
        const inside = h.kind === 'circle' ? dist(hero.x, hero.y, h.x, h.y) < h.radius + HERO_RADIUS * 0.5 : segDist(hero.x, hero.y, h) < h.radius + HERO_RADIUS * 0.5;
        if (h.warn > 0) {
            h.warn -= dt;
            if (h.warn > 0) continue;
            // Goes off.
            if (h.linger > 0) continue;
            if (inside && h.strike !== false) heroStruck(arena, h.attack, h.damage, h.x, h.y, h.from, 1, true);
            if (h.strike !== false) arena.flashes.push(h.kind === 'circle'
                ? {kind: 'zone', x: h.x, y: h.y, radius: h.radius, color: h.attack.color, t: 0.25, max: 0.25}
                : {kind: 'line', x: h.x, y: h.y, x2: h.x2, y2: h.y2, radius: h.radius, color: h.attack.color, t: 0.25, max: 0.25});
            if (h.ring) {
                const off = h.ringOff ?? 0;
                const deny = AREA_DENIAL.has(arena.monsters.find(m => m.id === h.from)?.key ?? '');
                for (let i = 0; i < h.ring; i++) {
                    const b = shoot(arena, {x: h.x, y: h.y, id: h.from}, h.attack, off + i * Math.PI * 2 / h.ring, 120, 6, 3.5);
                    if (deny) denial(b, DENIAL_REACH);
                }
            }
            continue;
        }
        // A lingering zone strikes whoever stands in it, a third of a bullet each time.
        h.linger -= dt;
        h.tick -= dt;
        // Stepping in counts as a touch (Exposed, Winded's pause); standing in it doesn't again.
        if (inside && !h.stoodIn) touched(arena);
        h.stoodIn = inside;
        if (inside && h.tick <= 0) {
            h.tick = 0.5;
            heroStruck(arena, h.attack, h.damage, h.x, h.y, h.from, 0.3, true, false);
        }
    }
    arena.hazards = arena.hazards.filter(h => h.warn > 0 || h.linger > 0);
}

function tickEmitters(arena: Arena, dt: number) {
    for (const e of arena.emitters) {
        const m = arena.monsters.find(x => x.id === e.from && x.hp > 0);
        if (!m) { e.left = 0; continue; }
        e.t -= dt;
        while (e.left > 0 && e.t <= 0) {
            e.fire(arena, m, e.i++);
            e.left--;
            e.t += e.every;
        }
    }
    arena.emitters = arena.emitters.filter(e => e.left > 0);
}

// The hero's own ailments: burn and bleed tick (through shock), the rest wear off.
function tickHeroAilments(arena: Arena, dt: number) {
    const {hero, stats} = arena;
    // Burns and bleeds, through shock and the damage-over-time reductions; ward soaks them first.
    const more = shockFactor(hero.ailments) * dotFactor(arena);
    const burn = tickAilments(hero.ailments, dt) * more * (1 - tg(stats, 'lessElementalDamageTaken')), bleed = tickBleed(hero.ailments, dt) * more;
    const dot = burn + bleed;
    if (dot > 0) {
        hero.hp -= soakWard(arena, dot);
        arena.tally.taken += dot;
        recTaken(arena, {fire: burn, physical: bleed}, dot);
        rebirth(arena);
    }
}

// After a room is won the hero can still walk (to loot and the door); nothing else moves.
export function stepArena(arena: Arena, input: ArenaInput, dt = TICK) {
    if (arena.result === 'lost') return;
    const fighting = arena.result === 'fighting';
    if (fighting) arena.clock += dt;
    const {hero, stats} = arena;
    hero.hurt += dt;
    // Chill and snare slow movement and attacks alike.
    const slow = slowFactor(hero.ailments);
    // Move.
    let mx = input.moveX, my = input.moveY;
    const len = Math.hypot(mx, my);
    if (len > 1) { mx /= len; my /= len; }
    const speed = heroSpeed(stats) * slow;
    const ox = hero.x, oy = hero.y;
    hero.x = Math.max(HERO_RADIUS, Math.min(arena.w - HERO_RADIUS, hero.x + mx * speed * dt));
    hero.y = Math.max(HERO_RADIUS, Math.min(arena.h - HERO_RADIUS, hero.y + my * speed * dt));
    pushOut(arena, hero, HERO_RADIUS + 4);
    hero.vx = (hero.x - ox) / dt; hero.vy = (hero.y - oy) / dt;
    if (input.aimX !== null && input.aimY !== null) hero.aim = Math.atan2(input.aimY - hero.y, input.aimX - hero.x);
    if (!fighting) {
        for (const f of arena.flashes) f.t -= dt;
        arena.flashes = arena.flashes.filter(f => f.t > 0);
        return;
    }
    // Regen, area rules and ailments.
    const rec = arena.rec;
    tickStrain(arena, dt);
    let regen = healHero(arena, stats.lifeRegen * dt);
    // Spellward: a share of current ward comes back as HP each second.
    const spell = stats.passiveScale.spellward ?? 0;
    if (spell > 0 && hero.ward > 0) regen += healHero(arena, SPELLWARD_HEAL * spell * hero.ward * dt);
    if (rec) rec.healed.regen += regen;
    tickRules(arena, dt);
    tickHeroAilments(arena, dt);
    if (rec) {
        rec.fightSeconds += dt;
        const room = recRoom(arena);
        if (room) room.seconds += dt;
    }
    // Running effects: rage drains, Tailwind's dodges wear off, Blood pact's healing flows.
    const fx = heroFx(arena);
    if (fx.rage) fx.rage *= Math.exp(-dt / RAMPAGE_DRAIN);
    if (fx.tailwind.length) fx.tailwind = fx.tailwind.filter(at => arena.clock - at <= TAILWIND_SECONDS);
    if (fx.leech.length) {
        let leech = 0, onHit = 0;
        for (const part of fx.leech) { const flow = part.perSecond * Math.min(dt, part.left); if (part.onHit) onHit += flow; else leech += flow; part.left -= dt; }
        const healedLeech = healHero(arena, leech, true), healedOnHit = healHero(arena, onHit);
        if (rec) { rec.healed.leech += healedLeech; rec.healed.onHit += healedOnHit; }
        fx.leech = fx.leech.filter(part => part.left > 0);
    }
    // Shoot. Each strike sets its own cooldown; dual wielding alternates. Rampage, Tailwind and
    // Rising Will speed it up.
    hero.cooldown -= dt * slow;
    if (input.fire && hero.cooldown <= 0) {
        const s = arena.strikes[hero.strike % arena.strikes.length];
        fire(arena);
        hero.cooldown += 1 / Math.max(0.1, s.attacksPerSecond * heroPace(arena).speed);
        hero.strike = (hero.strike + 1) % arena.strikes.length;
    }
    if (hero.cooldown < 0) hero.cooldown = 0;
    // Free attacks, fired at the aim: Counterstrike for each block, The Hive Answers for each dodge.
    if (arena.monsters.some(m => m.hp > 0)) {
        while (fx.counters > 0) { fx.counters--; fire(arena, COUNTER_DAMAGE * sc(stats, 'counterstrike')); hero.strike = (hero.strike + 1) % arena.strikes.length; }
        while (fx.hive > 0) { fx.hive--; fire(arena, HIVE_DAMAGE); hero.strike = (hero.strike + 1) % arena.strikes.length; }
    }
    fx.counters = fx.hive = 0;
    // Hero shots.
    for (const s of arena.shots) {
        const w = WEAPONS[s.kind];
        if (w.homing || s.seek !== undefined) {
            const sought = s.seek !== undefined ? arena.monsters.find(m => m.id === s.seek && m.hp > 0) : undefined;
            const t = sought ?? nearestMonster(arena, s.x, s.y);
            const rate = s.seek !== undefined ? FORK_TURN : w.homing!;
            if (t) {
                const cur = Math.atan2(s.vy, s.vx), want = angleTo(s.x, s.y, t.x, t.y);
                const diff = Math.atan2(Math.sin(want - cur), Math.cos(want - cur));
                const turn = Math.max(-rate * dt, Math.min(rate * dt, diff));
                const sp = Math.hypot(s.vx, s.vy);
                s.vx = Math.cos(cur + turn) * sp; s.vy = Math.sin(cur + turn) * sp;
            }
        }
        const step = Math.hypot(s.vx, s.vy) * dt;
        s.x += s.vx * dt; s.y += s.vy * dt; s.range -= step;
        // Walls stop shots (a staff orb bursts there).
        if (blocked(arena, s.x, s.y)) { s.x -= s.vx * dt; s.y -= s.vy * dt; s.range = Math.min(s.range, 0); }
        for (const m of arena.monsters) {
            if (m.hp <= 0 || m.hidden || s.hit.includes(m.id) || dist(m.x, m.y, s.x, s.y) >= m.radius + s.radius) continue;
            if (w.explode) { s.range = 0; break; }
            landsAs(arena, s.by, () => {
                shotLands(arena, m, s.strike, s.share, s, !s.hit.length);
                s.hit.push(m.id);
                if (s.seek === undefined) fork(arena, s, m);
            });
            if (!w.pierce || s.seek !== undefined) { s.range = 0; break; }
        }
        // Staff orbs burst on contact or at the end of their flight.
        if (w.explode && s.range <= 0) {
            const burst = w.explode * (s.size ?? 1);
            arena.flashes.push({kind: 'burst', x: s.x, y: s.y, radius: burst, color: 'rgba(200,170,255,0.7)', t: 0.2, max: 0.2});
            let first = true;
            for (const m of arena.monsters) if (m.hp > 0 && !m.hidden && dist(m.x, m.y, s.x, s.y) < burst + m.radius && sightClear(arena, s.x, s.y, m.x, m.y)) { landsAs(arena, s.by, () => shotLands(arena, m, s.strike, s.share, s, first)); first = false; }
        }
    }
    arena.shots = arena.shots.filter(s => s.range > 0);
    if (arena.forks.length) { arena.shots.push(...arena.forks); arena.forks = []; }
    arena.monsters = arena.monsters.filter(m => m.hp > 0);
    for (const m of arena.monsters) tickMonster(arena, m, dt);
    syncPacks(arena, dt);
    arena.monsters = arena.monsters.filter(m => m.hp > 0);
    separate(arena);
    tickEmitters(arena, dt);
    tickHazards(arena, dt);
    // Bullets.
    for (const b of arena.bullets) {
        if (b.homing) {
            const cur = Math.atan2(b.vy, b.vx), want = angleTo(b.x, b.y, hero.x, hero.y);
            const diff = Math.atan2(Math.sin(want - cur), Math.cos(want - cur));
            const turn = Math.max(-b.homing * dt, Math.min(b.homing * dt, diff));
            const sp = Math.hypot(b.vx, b.vy);
            b.vx = Math.cos(cur + turn) * sp; b.vy = Math.sin(cur + turn) * sp;
        }
        // Area denial: slowing to a stop, then resting there a while.
        if (b.decel) {
            const sp = Math.hypot(b.vx, b.vy), next = sp - b.decel * dt;
            if (next <= 0) { b.vx = 0; b.vy = 0; b.decel = undefined; b.life = b.linger ?? 0; }
            else { b.vx *= next / sp; b.vy *= next / sp; }
        }
        b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
        // Walls stop bullets (a boulder breaks there).
        if (b.life > 0 && blocked(arena, b.x, b.y)) { b.x -= b.vx * dt; b.y -= b.vy * dt; b.life = 0; }
        // A spiral: four arms turning as it flies, each bullet weaker than the boulder itself.
        if (b.spiral && b.life > 0 && (b.spiral.t -= dt) <= 0) {
            b.spiral.t += b.spiral.every;
            b.spiral.angle += SPIRAL_TURN;
            // Each arm carries the boulder's own velocity, so the arms keep their spacing around it.
            for (const arm of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
                const s = shoot(arena, {x: b.x, y: b.y, id: b.from}, b.attack, b.spiral.angle + arm, 120, 5, 2.4, {damage: b.attack.bulletDamage * SPIRAL_DAMAGE});
                s.vx += b.vx; s.vy += b.vy;
            }
        }
        if (b.life > 0 && dist(b.x, b.y, hero.x, hero.y) < b.radius + HERO_RADIUS) {
            b.life = -1;
            heroStruck(arena, b.attack, b.damage, b.x - b.vx, b.y - b.vy, b.from);
        } else if (b.burst && b.life <= 0) {
            const off = arena.rng() * Math.PI;
            for (let i = 0; i < b.burst; i++) shoot(arena, {x: b.x, y: b.y, id: b.from}, b.attack, off + i * Math.PI * 2 / b.burst, 150, 6, 3);
            arena.flashes.push({kind: 'burst', x: b.x, y: b.y, radius: 26, color: b.attack.color, t: 0.2, max: 0.2});
        } else if (b.puddle && b.life <= 0) {
            // Lands and spreads.
            arena.hazards.push({kind: 'circle', x: b.x, y: b.y, x2: b.x, y2: b.y, radius: 55, warn: 0, maxWarn: 0, linger: 3, tick: 0, damage: b.damage, attack: b.attack, from: b.from});
        }
    }
    arena.bullets = arena.bullets.filter(b => b.life > 0 && b.x > -20 && b.x < arena.w + 20 && b.y > -20 && b.y < arena.h + 20);
    for (const f of arena.flashes) f.t -= dt;
    arena.flashes = arena.flashes.filter(f => f.t > 0);
    if (hero.hp <= 0) { hero.hp = 0; arena.result = 'lost'; }
    else if (!arena.monsters.length) {
        arena.result = 'won';
        // The room falls quiet, and the hero's own shots fade.
        arena.bullets = []; arena.hazards = []; arena.emitters = []; arena.shots = []; arena.forks = [];
        arena.hero.ailments = {};
    }
}

export function drainArenaEvents(arena: Arena): ArenaEvent[] {
    const out = arena.events;
    arena.events = [];
    return out;
}


// A raid's ability, landing in its Rift Walk room (see raidStrike in run.ts): each in its own warned
// shape by its look (`effect`), aimed at the hero. `attack` carries its damage, type and ailment;
// `damage` is the whole hit, which the shapes share so standing where they overlap costs no more.
export function raidAbility(arena: Arena, m: MonsterBody, attack: Attack, damage: number, effect?: string) {
    const {hero} = arena;
    const {L, R, T, B} = floorBox(arena);
    const at = (x: number, y: number) => ({x: Math.max(L + 20, Math.min(R - 20, x)), y: Math.max(T + 20, Math.min(B - 20, y))});
    const zone = (h: Partial<Hazard> & {kind: Hazard['kind'], x: number, y: number, radius: number, warn: number}, share = 1) =>
        hazard(arena, m, {...attack, bulletDamage: damage * share}, {damage: damage * share, ...h});
    const aim = angleTo(m.x, m.y, hero.x, hero.y);
    if (effect === 'lightning') {
        // Chain Lightning: a bolt to the hero, then on through two more points, each link warned.
        let from = {x: m.x, y: m.y}, to = {x: hero.x, y: hero.y};
        for (let i = 0; i < 3; i++) {
            zone({kind: 'line', x: from.x, y: from.y, x2: to.x, y2: to.y, radius: 13, warn: 0.9 + i * 0.25}, 1 / 2);
            const a = arena.rng() * Math.PI * 2;
            from = to; to = at(to.x + Math.cos(a) * 260, to.y + Math.sin(a) * 260);
        }
    } else if (effect === 'chill' || effect === 'slash') {
        // Frost Breath (long and wide) and Rift Cleave (short): a cone from the boss at the hero.
        const wide = effect === 'chill', rays = wide ? 7 : 5, spread = wide ? 0.55 : 0.4;
        // Long enough to reach the hero wherever they stand.
        const len = Math.max(wide ? 640 : 300, dist(m.x, m.y, hero.x, hero.y) + 80);
        for (let i = 0; i < rays; i++) {
            const a = aim + (i / (rays - 1) - 0.5) * 2 * spread;
            zone({kind: 'line', x: m.x, y: m.y, x2: m.x + Math.cos(a) * len, y2: m.y + Math.sin(a) * len, radius: 22, warn: 1.1}, 1 / 3);
        }
    } else if (effect === 'smash') {
        // Sweep: a half-circle of blows around the boss on the hero's side, at the hero's distance
        // (step in under it or back out of it).
        const r = Math.max(120, dist(m.x, m.y, hero.x, hero.y));
        for (let i = 0; i < 11; i++) {
            const a = aim + (i / 10 - 0.5) * Math.PI, p = at(m.x + Math.cos(a) * r, m.y + Math.sin(a) * r);
            zone({kind: 'circle', x: p.x, y: p.y, radius: 52, warn: 1.1}, 1 / 2);
        }
    } else if (effect === 'chains') {
        // Lockdown, Pull of Nothing: chains close round the hero with one way out.
        const gap = arena.rng() * Math.PI * 2;
        zone({kind: 'circle', x: hero.x, y: hero.y, radius: 55, warn: 1.3});
        for (let i = 0; i < 12; i++) {
            const a = gap + (i + 1.5) / 14 * Math.PI * 2, p = at(hero.x + Math.cos(a) * 115, hero.y + Math.sin(a) * 115);
            zone({kind: 'circle', x: p.x, y: p.y, radius: 34, warn: 1.3});
        }
    } else if (effect === 'shimmer') {
        // Hollow Pulse: a ring of bullets from the boss, with a gap to slip through.
        const n = 28, gapAt = arena.rng() * n;
        for (let i = 0; i < n; i++) if (Math.abs(i - gapAt) > 2) shoot(arena, m, {...attack, bulletDamage: damage}, i / n * Math.PI * 2, 150, 8, 3);
    } else if (effect === 'starfall') {
        // Unmaking: stars fall on and around the hero, one after another.
        emit(arena, m, attack, 6, 0.25, (ar, mm, i) => {
            const a = ar.rng() * Math.PI * 2, r = i ? 60 + ar.rng() * 110 : 0, p = at(ar.hero.x + Math.cos(a) * r, ar.hero.y + Math.sin(a) * r);
            hazard(ar, mm, {...attack, bulletDamage: damage / 2}, {kind: 'circle', x: p.x, y: p.y, radius: 48, warn: 1.1, damage: damage / 2});
        });
    } else if (effect === 'mirror') {
        // Displace: the hero's spot and its mirror glow; then the rift throws them across.
        const to = at(arena.w - hero.x, arena.h - hero.y);
        for (const p of [hero, to]) arena.flashes.push({kind: 'burst', x: p.x, y: p.y, radius: 46, color: '#b197fc', t: 1.2, max: 1.2});
        emit(arena, m, attack, 2, 1.2, (ar, _mm, i) => {
            if (i !== 1 || ar.solid.some(r => to.x > r.x - HERO_RADIUS && to.x < r.x + r.w + HERO_RADIUS && to.y > r.y - HERO_RADIUS && to.y < r.y + r.h + HERO_RADIUS)) return;
            ar.hero.x = to.x; ar.hero.y = to.y;
            ar.events.push({kind: 'ailment', x: to.x, y: to.y - 40, text: 'Displaced!', color: '#b197fc'});
        });
    } else zone({kind: 'circle', x: hero.x, y: hero.y, radius: 80, warn: 1});
}

// The Maelstrom's storms in its room: each change is called out, and every few seconds the storm
// of the moment strikes on its own, in its own shape: fire leaves burning ground under and around
// the hero, cold breathes a wide chilling cone from the boss, lightning cuts lines across the room
// through the hero.
const STORM_EVERY = 3.5;
const STORM_TEXT: Record<Element, string> = {fire: 'The storm burns!', cold: 'The storm freezes!', lightning: 'The storm crackles!'};
function tickStorm(arena: Arena, m: MonsterBody, plan: MonsterPlan, dt: number) {
    const storm = arena.storm!;
    if (arena.stormSeen !== storm) {
        arena.stormSeen = storm;
        arena.stormBeat = 2;
        arena.events.push({kind: 'ailment', x: m.x, y: m.y - m.radius - 30, text: STORM_TEXT[storm], color: TYPE_COLOR[storm]});
        arena.flashes.push({kind: 'burst', x: m.x, y: m.y, radius: 120, color: TYPE_COLOR[storm], t: 0.6, max: 0.6});
    }
    arena.stormBeat = (arena.stormBeat ?? STORM_EVERY) - dt;
    if (arena.stormBeat > 0) return;
    arena.stormBeat += STORM_EVERY;
    const base = plan.regular[0];
    if (!base) return;
    const ailment = ({fire: 'burn', cold: 'chill', lightning: 'shock'} as const)[storm];
    const attack: Attack = {...base, name: {fire: 'Firestorm', cold: 'Frost Gale', lightning: 'Thunder'}[storm], spell: true, types: {[storm]: 1}, color: TYPE_COLOR[storm],
        applies: {ailment, amount: 0.15} as Attack['applies']};
    const damage = base.turnDamage;
    const {hero} = arena;
    const {L, R, T, B} = floorBox(arena);
    if (storm === 'fire') {
        for (let i = 0; i < 3; i++) {
            const a = arena.rng() * Math.PI * 2, r = i ? 90 + arena.rng() * 80 : 0;
            const x = Math.max(L + 30, Math.min(R - 30, hero.x + Math.cos(a) * r)), y = Math.max(T + 30, Math.min(B - 30, hero.y + Math.sin(a) * r));
            hazard(arena, m, attack, {kind: 'circle', x, y, radius: 50, warn: 1.1, linger: 3, damage});
        }
    } else if (storm === 'cold') raidAbility(arena, m, attack, damage, 'chill');
    else {
        hazard(arena, m, attack, {kind: 'line', x: L, y: hero.y, x2: R, y2: hero.y, radius: 14, warn: 0.9, damage});
        hazard(arena, m, attack, {kind: 'line', x: hero.x, y: T, x2: hero.x, y2: B, radius: 14, warn: 1.2, damage});
    }
}
