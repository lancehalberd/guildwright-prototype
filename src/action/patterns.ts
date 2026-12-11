// Rift Walk monster pattern library. Each monster already has a kit (engine/abilities.ts): its
// abilities in priority order with cooldowns in turns, then the basic attacks that fill the gaps.
// The arena keeps that kit and its turn order, and gives every kit entry a bullet pattern chosen by
// its effect (the art the auto-battle shows for it) or, for basics, by the basic's own key.
//
// Damage: a monster's turn deals what the auto-battle says it deals on average (the curve's DPS,
// split over its kit), and each pattern assumes an average player takes `expect` of its bullets per
// volley. So a ring of 16 slow bullets and a single aimed shot hurt about the same over a fight if
// dodged about as well as an average player would; dodge better and you take less.
import type {BasicKey} from '../data/basics';
import {monsters} from '../data/quests';
import {kitHit, monsterKit, nextAbility, type KitEntry} from '../engine/abilities';
import type {AbilityEffect, DamageMap, DamageType} from '../engine/types';

export type PatternKind = 'lunge' | 'aimed' | 'burst' | 'cone' | 'fan' | 'sweep' | 'ring' | 'gapRing' | 'spiral'
    | 'line' | 'cross' | 'ground' | 'smash' | 'rain' | 'puddle' | 'homing' | 'dive' | 'buff'
    // Secondary attacks only (see SECONDARY).
    | 'scatter' | 'double' | 'stream' | 'shockwave' | 'boulder' | 'snipe' | 'shot' | 'triple';

// Abilities, by the effect they show.
export const EFFECT_PATTERN: Record<AbilityEffect, PatternKind> = {
    scratch: 'lunge', bite: 'lunge', slash: 'lunge', stab: 'lunge', talon: 'lunge', bleed: 'lunge',
    throw: 'aimed',
    sting: 'burst', mirror: 'burst',
    fire: 'cone', kindle: 'cone', steam: 'cone', acid: 'cone',
    gust: 'fan',
    lash: 'sweep',
    ice: 'ring', chill: 'ring', water: 'ring',
    sonar: 'gapRing', curse: 'gapRing',
    prism: 'spiral', shimmer: 'spiral',
    lightning: 'line', static: 'line',
    chains: 'cross',
    earth: 'ground', smash: 'ground', slam: 'ground', thump: 'ground',
    starfall: 'rain',
    web: 'puddle', poison: 'puddle', dust: 'puddle', vines: 'puddle',
    drain: 'homing',
    dive: 'dive',
    rally: 'buff', shield: 'buff', heal: 'buff', hatch: 'buff',
};

// Basic attacks, by their key. Touch is a melee lunge and Bolt an aimed shot, both in the
// monster's element.
export const BASIC_PATTERN: Record<BasicKey, PatternKind> = {
    scratch: 'lunge', bite: 'lunge', slash: 'lunge', stab: 'lunge', talon: 'lunge', touch: 'lunge',
    smash: 'ground', slam: 'ground',
    lash: 'sweep', sting: 'burst', throw: 'aimed', bolt: 'aimed',
};

// Bullets an average player is assumed to take from one volley. Lower = each bullet hurts more.
export const PATTERN_EXPECT: Record<PatternKind, number> = {
    lunge: 0.7, aimed: 0.35, burst: 0.6, cone: 1, fan: 0.6, sweep: 0.7, ring: 0.5, gapRing: 0.6, spiral: 1,
    line: 0.4, cross: 0.35, ground: 0.4, smash: 0.45, rain: 0.5, puddle: 0.7, homing: 0.7, dive: 0.55, buff: 1,
    scatter: 0.6, double: 0.5, stream: 0.8, shockwave: 0.5, boulder: 0.6, snipe: 0.35, shot: 0.3, triple: 0.45,
};

// Regular attacks. Every monster fires a steady attack on a short, even interval (its basics):
// a shot, a spread, a nova. Basics that would be a melee lunge become a ranged pattern instead, so
// lunges and charges only come from abilities, on their cooldowns. Hand-picked for the early
// zones; other monsters map their basics, with lunge basics given a ranged pattern by key.
export const REGULAR: Record<string, PatternKind[]> = {
    rat: ['shot'], goblin: ['double'], wolf: ['stream'], bandit: ['fan', 'snipe'], goblinBrute: ['ground', 'shockwave'],
    alphaWolf: ['stream', 'scatter'], banditCaptain: ['fan', 'snipe'], troll: ['boulder', 'ground', 'shockwave'],
    kobold: ['scatter'], koboldShaman: ['triple'], caveSpider: ['stream'], skeleton: ['double', 'aimed'], caveBat: ['scatter'],
};
const LUNGE_STANDINS: PatternKind[] = ['scatter', 'double', 'stream', 'fan', 'shockwave', 'snipe'];
// Abilities whose pattern differs from their effect's, so not every melee monster charges.
export const ABILITY_PATTERN: Record<string, PatternKind> = {
    'goblin:Rusty Shiv': 'aimed',
    // The troll's ground nova is its regular attack; its Club Smash is a wide slam instead.
    'troll:Club Smash': 'smash',
};

// Movement: how close a monster wants to be and how it gets there.
//  chase: closes in and circles a little; skirmish: darts around at middle range, switching
//  direction often; kite: keeps its distance and strafes; brute: plods straight in.
export type MoveStyle = 'chase' | 'skirmish' | 'kite' | 'brute';
// strafe: share of full speed spent circling the hero (the style's default if missing); turns:
// how often a second it switches circling direction (likewise).
export interface Movement {style: MoveStyle, speed: number, strafe?: number, turns?: number}
export const MOVEMENT: Record<string, Movement> = {
    rat: {style: 'skirmish', speed: 135, strafe: 0.45, turns: 0.3}, goblin: {style: 'skirmish', speed: 105, strafe: 0.4, turns: 0.25}, wolf: {style: 'chase', speed: 140},
    bandit: {style: 'kite', speed: 95}, goblinBrute: {style: 'brute', speed: 70}, alphaWolf: {style: 'chase', speed: 130},
    banditCaptain: {style: 'kite', speed: 85}, troll: {style: 'brute', speed: 60},
    kobold: {style: 'kite', speed: 95}, caveSpider: {style: 'skirmish', speed: 140}, skeleton: {style: 'kite', speed: 80}, caveBat: {style: 'skirmish', speed: 150},
};
// Bosses grow fiercer as they're worn down: at two thirds and one third of their life they roar
// (a short telegraphed cast, then a nova with one gap to slip through), act faster, and work a
// signature pattern into every third regular attack: the first from the first roar, both after the
// second. Bosses not listed use the default pair.
export const BOSS_SIGNATURE: Record<string, [PatternKind, PatternKind]> = {
    troll: ['ring', 'rain'],
    briarKing: ['spiral', 'gapRing'],
    broodmother: ['gapRing', 'spiral'], stormveinColossus: ['cross', 'rain'],
    ashenWyrm: ['spiral', 'rain'], wyrmqueen: ['cross', 'spiral'],
    bogHag: ['puddle', 'spiral'], mireMother: ['gapRing', 'puddle'],
    thunderbird: ['cross', 'rain'], tempestRoc: ['spiral', 'cross'],
    riftWarden: ['cross', 'gapRing'], hiveQueen: ['rain', 'spiral'], paleLich: ['spiral', 'puddle'],
    forgeTitan: ['ring', 'rain'], skySovereign: ['spiral', 'rain'], shatteredKing: ['gapRing', 'cross'],
};
export const DEFAULT_SIGNATURE: [PatternKind, PatternKind] = ['gapRing', 'spiral'];
export const HOLD_DISTANCE: Record<MoveStyle, number> = {chase: 110, skirmish: 180, kite: 260, brute: 80};

// Patterns that put the monster in its target's face; a monster whose basics are all of these
// closes in, the rest keep their distance.
const MELEE: ReadonlySet<PatternKind> = new Set(['lunge', 'ground', 'sweep']);
// Patterns that place telegraphed zones rather than bullets; a spell of one of these needs no
// extra cast time, the zone's warning is the telegraph.
export const ZONE_PATTERNS: ReadonlySet<PatternKind> = new Set(['line', 'cross', 'ground', 'rain', 'dive']);

export const TYPE_COLOR: Record<DamageType, string> = {physical: '#ffd8a8', fire: '#ff922b', cold: '#74c0fc', lightning: '#ffe066'};
const AILMENT_COLOR: Record<string, string> = {snare: '#dee2e6', blind: '#d8c690', weaken: '#b197fc', sunder: '#ced4da', gale: '#96f2d7', bleed: '#ff6b6b', burn: '#ff922b', chill: '#74c0fc', shock: '#ffe066'};

// One kit entry, as the arena plays it.
export interface Attack {
    name: string
    key: string
    pattern: PatternKind
    // A spell: cast in place (a short glow), and it can't be dodged by evasion, only by moving.
    spell: boolean
    // Damage share of this use by type (sums to 1), or empty for ailment-only spells.
    types: DamageMap
    // What one turn of this entry deals on average, and what one bullet of it deals.
    turnDamage: number
    bulletDamage: number
    // The volley repeats this many times (multi-hit abilities like Bramble Lash).
    volleys: number
    accuracy: number
    applies?: KitEntry['applies']
    drain?: number
    heal?: number
    rally?: KitEntry['rally']
    buff?: KitEntry['buff']
    // Bigger, slower bullets for a heavy swing or throw.
    heavy: boolean
    color: string
}

export interface Ability {
    attack: Attack
    // Seconds between uses.
    cooldown: number
}

export interface MonsterPlan {
    // Cycled, one every `regularEvery` seconds.
    regular: Attack[]
    regularEvery: number
    // Each on its own cooldown, in kit priority order.
    abilities: Ability[]
    movement: Movement
    flying: boolean
}

// Seconds between a monster's regular attacks: its attack speed, eased toward about one a second.
// Smaller packs (a lone rare) attack more often, so a boss fills the room alone and each of its
// bullets hurts less, instead of a few one-shot volleys.
export const FULL_PACK = 3;
const packPace = (pack: number) => Math.sqrt(pack / FULL_PACK);
export function regularSeconds(attacksPerSecond: number, pack = FULL_PACK): number {
    return Math.max(0.8, Math.min(1.6, 1.1 / Math.max(0.1, attacksPerSecond))) * packPace(pack);
}
// An ability's cooldown in seconds: its cooldown in turns at the auto-battle's pace, kept to 3-12 s.
export function abilitySeconds(every: number, attacksPerSecond: number, pack = FULL_PACK): number {
    return Math.max(4.5, Math.min(12, every / Math.max(0.1, attacksPerSecond))) * (0.6 + 0.4 * pack / FULL_PACK);
}

function mainType(m: DamageMap): DamageType | undefined {
    return (Object.entries(m) as [DamageType, number][]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])[0]?.[0];
}

// The weight of one use of a kit entry: what the auto-battle's damage factor counts.
const weight = (k: KitEntry) => kitHit(k) * (k.damage ?? 1) * (k.hits ?? 1);

function keyHash(key: string): number {
    let hash = 0;
    for (const c of key) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
    return hash;
}

function movementFor(key: string, regular: PatternKind[]): Movement {
    if (MOVEMENT[key]) return MOVEMENT[key];
    const def = monsters[key];
    const melee = regular.some(p => MELEE.has(p));
    const evasive = (def.evasion ?? 1) >= 1.3, heavy = def.armor >= 2;
    const style: MoveStyle = heavy && melee ? 'brute' : !melee && !evasive ? 'kite' : evasive ? 'skirmish' : 'chase';
    return {style, speed: Math.round(90 * Math.pow(def.evasion ?? 1, 0.3) * (heavy ? 0.75 : 1) * (def.flying ? 1.2 : 1))};
}

// A monster's plan, with damage set from `dps` (its share of the curve, already divided for the pack).
// The kit's damage splits between the regular attack (the basics' share) and each ability (its own
// share), as the auto-battle's turn order deals them; each use then carries its share of the DPS
// over the time until it comes round again.
export function monsterPlan(key: string, dps: number, attacksPerSecond: number, pack = FULL_PACK): MonsterPlan {
    const def = monsters[key];
    const kit = monsterKit(key) ?? [];
    // Each entry's share of the damage over a long run of the kit's own turn order.
    let ready: number[] | undefined, bt = 0, total = 0;
    const share = kit.map(() => 0);
    for (let t = 0; t < 600; t++) {
        const r = nextAbility(kit, ready, bt);
        ready = r.ready; bt = r.basicTurn;
        const w = weight(kit[r.index]);
        share[r.index] += w;
        total += w;
    }
    const basicShare = kit.reduce((sum, k, i) => sum + (k.basic ? share[i] : 0), 0) / (total || 1) || (total ? 0 : 1);
    const ownTypes = (): DamageMap => {
        const own = def.damageTypes ?? {physical: 1};
        const sum = Object.values(own).reduce((x, y) => x + (y ?? 0), 0) || 1;
        return Object.fromEntries(Object.entries(own).map(([t, v]) => [t, v! / sum]));
    };
    const attackOf = (k: KitEntry, pattern: PatternKind, heavy: boolean, perUse: number): Attack => {
        const sum = kitHit(k);
        const types: DamageMap = {};
        if (sum > 0) for (const [t, v] of Object.entries(k.shares) as [DamageType, number][]) types[t] = v / sum;
        const volleys = Math.max(1, Math.min(4, k.hits ?? 1));
        const main = mainType(types) ?? mainType(def.damageTypes ?? {physical: 1}) ?? 'physical';
        const color = sum > 0 ? TYPE_COLOR[main] : AILMENT_COLOR[k.applies?.ailment ?? ''] ?? '#e9ecef';
        return {name: k.name, key, pattern, spell: k.spell, types, turnDamage: perUse, bulletDamage: perUse / (PATTERN_EXPECT[pattern] * volleys), volleys,
            accuracy: k.accuracy ?? 1, applies: k.applies, drain: k.drain, heal: k.heal, rally: k.rally, buff: k.buff, heavy, color};
    };
    // Regular attacks: the hand-picked list, or the basics with lunges swapped for a ranged pattern.
    const basics = kit.filter(k => k.basic);
    const refs = def.basics?.length ? def.basics : ['smash' as BasicKey];
    const mapped = basics.map((_, i) => {
        const ref = refs[i] ?? 'smash';
        const bk = typeof ref === 'string' ? ref : ref[0];
        const p = BASIC_PATTERN[bk];
        return p === 'lunge' ? LUNGE_STANDINS[(keyHash(key) + i) % LUNGE_STANDINS.length] : p;
    });
    const patterns = REGULAR[key] ?? mapped;
    const every = regularSeconds(attacksPerSecond, pack);
    const regularDamage = dps * basicShare * every;
    const regular = patterns.map((p, i) => {
        const k = basics[i % Math.max(1, basics.length)] ?? kit[kit.length - 1];
        const a = attackOf(k, p, p === 'boulder' || (k.damage ?? 1) >= 1.15, regularDamage);
        // Regular attacks carry the monster's own damage types, not one basic's.
        if (!Object.keys(a.types).length) { a.types = ownTypes(); a.bulletDamage = regularDamage / PATTERN_EXPECT[p]; }
        return a;
    });
    // Abilities, each on a cooldown in seconds.
    const abilities: Ability[] = [];
    kit.forEach((k, i) => {
        if (k.basic) return;
        let pattern: PatternKind = ABILITY_PATTERN[`${key}:${k.name}`] ?? (k.effect ? EFFECT_PATTERN[k.effect] : k.heal || k.rally || k.buff ? 'buff' : k.spell ? 'aimed' : 'lunge');
        if (pattern === 'buff' && kitHit(k) > 0) pattern = 'aimed';
        const cooldown = abilitySeconds(k.every, attacksPerSecond, pack);
        const a = attackOf(k, pattern, (k.damage ?? 1) >= 1.25, dps * (share[i] / (total || 1)) * cooldown);
        // An ailment with no hit of its own (Kindle's burn) is sized from a regular attack's damage,
        // as the auto-battle sizes it from the monster's hit; its bullets carry only the ailment.
        if (a.applies && kitHit(k) <= 0) a.turnDamage = regularDamage;
        // Heals keep the auto-battle's healing per second at the arena's cooldown.
        if (a.heal) a.heal *= cooldown / (k.every / Math.max(0.1, attacksPerSecond));
        abilities.push({attack: a, cooldown});
    });
    return {regular, regularEvery: every, abilities, movement: movementFor(key, patterns), flying: !!def.flying};
}
