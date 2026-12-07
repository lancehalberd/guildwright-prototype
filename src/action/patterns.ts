// Rift Walk monster pattern library. Each monster already has a kit (engine/abilities.ts): its
// abilities in priority order with cooldowns in turns, then the basic attacks that fill the gaps.
// The arena keeps that kit and its turn order, and gives every kit entry a bullet pattern chosen by
// its effect (the art the auto-battle shows for it) or, for basics, by the basic's own key.
//
// Damage: a monster's turn deals what the auto-battle says it deals on average (the curve's DPS,
// split over its kit), and each pattern assumes an average player takes `expect` of its bullets per
// volley. So a ring of 16 slow bullets and a single aimed shot hurt about the same over a fight if
// dodged about as well as an average player would; dodge better and you take less.
import {BASICS, type BasicKey} from '../data/basics';
import {monsters} from '../data/quests';
import {kitHit, monsterKit, nextAbility, type KitEntry} from '../engine/abilities';
import type {AbilityEffect, DamageMap, DamageType} from '../engine/types';

export type PatternKind = 'lunge' | 'aimed' | 'burst' | 'cone' | 'fan' | 'sweep' | 'ring' | 'gapRing' | 'spiral'
    | 'line' | 'cross' | 'ground' | 'rain' | 'puddle' | 'homing' | 'dive' | 'buff'
    // Secondary attacks only (see SECONDARY).
    | 'scatter' | 'double' | 'stream' | 'shockwave' | 'boulder' | 'snipe';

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
    line: 0.4, cross: 0.35, ground: 0.55, rain: 0.5, puddle: 0.7, homing: 0.7, dive: 0.55, buff: 1,
    scatter: 0.6, double: 0.5, stream: 0.8, shockwave: 0.5, boulder: 0.6, snipe: 0.35,
};

// Secondary attacks: a ranged pattern on its own short timer, so monsters whose kit is all melee
// still threaten from across the room. Hand-picked for the early zones; the rest get one from
// their first basic. Ranged monsters already shoot and get none unless listed.
export const SECONDARY: Record<string, PatternKind> = {
    rat: 'scatter', goblin: 'double', wolf: 'stream', bandit: 'snipe', goblinBrute: 'shockwave',
    alphaWolf: 'stream', banditCaptain: 'snipe', troll: 'boulder',
    kobold: 'scatter', caveSpider: 'stream', skeleton: 'double', caveBat: 'scatter',
};
const SECONDARY_FALLBACK: Partial<Record<PatternKind, PatternKind[]>> = {
    lunge: ['scatter', 'double', 'stream', 'snipe'],
    ground: ['shockwave', 'boulder'],
    sweep: ['stream', 'scatter'],
};
// Share of a monster's damage its secondary attack carries, and seconds between its uses (times
// the pack scaling turns get).
export const SECONDARY_SHARE = 0.35;
export const SECONDARY_EVERY = 1.9;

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

export interface MonsterPlan {
    attacks: Attack[]
    kit: KitEntry[]
    // Keeps its distance instead of closing in.
    ranged: boolean
    flying: boolean
    // Seconds between turns.
    turnSeconds: number
    // Its ranged secondary attack, fired every `secondaryEvery` seconds while it moves.
    secondary?: Attack
    secondaryEvery: number
}

// Seconds between a monster's turns: its attack speed, eased toward one volley a second so slow
// monsters still keep the room busy and fast ones don't drown it. Smaller packs (a lone rare)
// take turns more often in proportion, so a boss fills the room alone and each of its bullets
// hurts less, instead of a few one-shot volleys.
export const FULL_PACK = 3;
export function turnSeconds(attacksPerSecond: number, pack = FULL_PACK): number {
    return Math.max(0.7, Math.min(2.2, 1.1 / Math.max(0.1, attacksPerSecond))) * pack / FULL_PACK;
}

function mainType(m: DamageMap): DamageType | undefined {
    return (Object.entries(m) as [DamageType, number][]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])[0]?.[0];
}

// The weight of one use of a kit entry: what the auto-battle's damage factor counts.
const weight = (k: KitEntry) => kitHit(k) * (k.damage ?? 1) * (k.hits ?? 1);

// A monster's plan, with damage set from `dps` (its share of the curve, already divided for the pack).
export function monsterPlan(key: string, dps: number, attacksPerSecond: number, pack = FULL_PACK): MonsterPlan {
    const def = monsters[key];
    const kit = monsterKit(key) ?? [];
    const T = turnSeconds(attacksPerSecond, pack);
    // Average weight per turn over a long run of the kit's own turn order.
    let ready: number[] | undefined, bt = 0, total = 0;
    const N = 600;
    for (let t = 0; t < N; t++) {
        const r = nextAbility(kit, ready, bt);
        ready = r.ready; bt = r.basicTurn;
        total += weight(kit[r.index]);
    }
    const avg = total / N || 1;
    const refs = def.basics?.length ? def.basics : ['smash' as BasicKey];
    const firstBasic = kit.findIndex(k => k.basic);
    const attacks: Attack[] = kit.map((k, i) => {
        let pattern: PatternKind;
        let heavy = (k.damage ?? 1) >= 1.25;
        if (k.basic) {
            const ref = refs[i - firstBasic] ?? 'smash';
            const bk = typeof ref === 'string' ? ref : ref[0];
            pattern = BASIC_PATTERN[bk];
            heavy ||= (BASICS[bk].damage ?? 1) >= 1.15;
        } else pattern = k.effect ? EFFECT_PATTERN[k.effect] : k.heal || k.rally || k.buff ? 'buff' : k.spell ? 'aimed' : 'lunge';
        // A buff that also deals damage (rare) fires an aimed shot with it.
        if (pattern === 'buff' && kitHit(k) > 0) pattern = 'aimed';
        const sum = kitHit(k);
        const types: DamageMap = {};
        if (sum > 0) for (const [t, v] of Object.entries(k.shares) as [DamageType, number][]) types[t] = v / sum;
        const turnDamage = dps * T * weight(k) / avg;
        const volleys = Math.max(1, Math.min(4, k.hits ?? 1));
        const bulletDamage = turnDamage / (PATTERN_EXPECT[pattern] * volleys);
        const main = mainType(types) ?? mainType(def.damageTypes ?? {physical: 1}) ?? 'physical';
        const color = sum > 0 ? TYPE_COLOR[main] : AILMENT_COLOR[k.applies?.ailment ?? ''] ?? '#e9ecef';
        return {name: k.name, key, pattern, spell: k.spell, types, turnDamage, bulletDamage, volleys, accuracy: k.accuracy ?? 1,
            applies: k.applies, drain: k.drain, heal: k.heal, rally: k.rally, buff: k.buff, heavy, color};
    });
    const basicPatterns = attacks.filter((_, i) => kit[i].basic).map(a => a.pattern);
    const ranged = basicPatterns.length > 0 && basicPatterns.every(p => !MELEE.has(p));
    // The secondary attack, if any, takes its share out of the kit's damage.
    let hash = 0;
    for (const c of key) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
    const options = SECONDARY_FALLBACK[basicPatterns[0]];
    const second = SECONDARY[key] ?? (!ranged && options ? options[hash % options.length] : undefined);
    const every = SECONDARY_EVERY * pack / FULL_PACK;
    let secondary: Attack | undefined;
    if (second) {
        for (const a of attacks) { a.turnDamage *= 1 - SECONDARY_SHARE; a.bulletDamage *= 1 - SECONDARY_SHARE; }
        const types: DamageMap = {};
        const own = def.damageTypes ?? {physical: 1};
        const sum = Object.values(own).reduce((x, y) => x + (y ?? 0), 0) || 1;
        for (const [t, v] of Object.entries(own) as [DamageType, number][]) types[t] = v / sum;
        const turnDamage = dps * SECONDARY_SHARE * every;
        secondary = {name: 'Secondary', key, pattern: second, spell: false, types, turnDamage, bulletDamage: turnDamage / PATTERN_EXPECT[second], volleys: 1,
            accuracy: 1, heavy: second === 'boulder', color: TYPE_COLOR[mainType(types) ?? 'physical']};
    }
    return {attacks, kit, ranged, flying: !!def.flying, turnSeconds: T, secondary, secondaryEvery: every};
}
