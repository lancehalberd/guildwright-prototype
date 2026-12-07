// Rift Walk action mode, phase 1: a one-room feel spike. Real-time top-down arena where the player
// pilots one hero against one encounter's monsters. No DOM here (see ui/arena.ts), so scripts can
// drive it. Nothing in the arena touches the save: it reads the hero's stats and the quest data only.
//
// The damage pipeline reuses the auto-battle's rules (engine/stats.ts): the hero's per-hit damage,
// roll range, crit levels (crit chance has no cap: past 100% it keeps adding crit levels), the
// hit-rating chain for extra hits, monster armor and resistances; and on the way in, evasion with
// Exposed, block, armor, resistances and ward.
import {quests} from '../data/quests';
import {encounterLineup, getMonsterStats, type MonsterStats} from '../engine/runner';
import {exposedEvasion, getCachedStats, hitChance, hitRating, mitigateByType, mitigateDamage, penetrate, rollCritLevels, type AdventurerStats} from '../engine/stats';
import type {Adventurer, DamageMap, DamageType, GameState} from '../engine/types';

export const TICK = 1 / 60;
export const ARENA_W = 960;
export const ARENA_H = 600;

// Tuning dials.
// Share of a monster's bullets an average player is assumed to take. Bullet damage is set so that a
// player hit by this share takes the room's curve DPS. Lower = each bullet hurts more.
export const HIT_SHARE = 0.25;
// Each listed monster spawns as a pack this big; life and damage are divided so the room's totals
// still match the encounter's curve.
export const PACK = {C: 3, U: 2, R: 1};
// Rooms last longer than auto-battle encounters, since dodging takes time away from shooting.
// Monster life is the curve's times this.
export const LIFE_SCALE = 2;
export const HERO_RADIUS = 9;
export const HERO_SPEED = 210;
// +1% movement speed per this much Dex.
export const DEX_PER_SPEED = 10;
// Block only works on bullets arriving within this angle of the aim direction.
export const BLOCK_ARC = Math.PI / 3;

// The sword pattern: one wide blade wave, medium range.
export const SWORD = {speed: 560, range: 280, radius: 16};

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
    // Attacks dodged in a row (Exposed lowers evasion for each).
    exposed: number
}

export type MonsterPhase = 'chase' | 'windup' | 'lunge' | 'recover';

export interface MonsterBody {
    id: number
    key: string
    x: number
    y: number
    hp: number
    maxHp: number
    radius: number
    phase: MonsterPhase
    timer: number
    // Lunge direction.
    dx: number
    dy: number
    // Already hit the hero during this lunge.
    struck: boolean
    // Seconds since it last took a hit, for the hit flash.
    hurt: number
}

export interface Shot {
    x: number
    y: number
    vx: number
    vy: number
    // Distance left before it fades.
    range: number
    radius: number
}

export interface Bullet {
    x: number
    y: number
    vx: number
    vy: number
    life: number
    radius: number
    damage: number
    // The monster it came from, for its stats.
    source: string
}

// What the view shows as it happens: damage numbers, dodges, blocks.
export interface ArenaEvent {
    kind: 'hit' | 'heroHit' | 'dodge' | 'block' | 'kill'
    x: number
    y: number
    amount?: number
    critLevels?: number
    hits?: number
}

export interface Arena {
    rng: Rng
    seed: number
    clock: number
    questKey: string
    encounterIndex: number
    heroId: string
    stats: AdventurerStats
    hero: HeroBody
    monsters: MonsterBody[]
    shots: Shot[]
    bullets: Bullet[]
    events: ArenaEvent[]
    result: 'fighting' | 'won' | 'lost'
    // Monster stats by key, already divided for the pack.
    monsterStats: Record<string, MonsterStats & {bulletDamage: number}>
    nextId: number
    // Tallies for the end card.
    tally: {shots: number, hits: number, crits: number, dealt: number, taken: number, dodged: number, blocked: number, bulletsFired: number, bulletsTaken: number}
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

export function heroSpeed(stats: AdventurerStats): number {
    return HERO_SPEED * (1 + stats.dex / DEX_PER_SPEED / 100);
}

// A rat's cycle: chase until in range, wind up (telegraphed), lunge, then a short arc of bullets.
const LUNGE = {range: 240, windup: 0.4, lungeTime: 0.24, lungeSpeed: 480, recover: 0.6, chaseSpeed: 105, arcBullets: 5, arcSpread: 0.55, bulletSpeed: 200, bulletLife: 2.4, bulletRadius: 5};
function cycleSeconds(aps: number): number {
    return Math.max(LUNGE.windup + LUNGE.lungeTime + LUNGE.recover + 0.4, 2 / Math.max(0.1, aps));
}

export function createArena(state: GameState, hero: Adventurer, questKey = 'brambleRoad', encounterIndex = 0, seed = Date.now() % 1e9): Arena {
    const quest = quests[questKey];
    const rng = seeded(seed);
    const stats = getCachedStats(state, hero);
    const tier = quest.encounters[encounterIndex].tier;
    const pack = PACK[tier];
    const lineup = encounterLineup(quest, encounterIndex);
    const monsterStats: Arena['monsterStats'] = {};
    for (const key of new Set(lineup)) {
        const base = getMonsterStats(quest, encounterIndex, key);
        const hp = base.hp / pack * LIFE_SCALE;
        const dps = base.damage * base.attacksPerSecond / pack;
        // One cycle's damage share, spread over its bullets plus the lunge's contact, then raised so
        // that taking HIT_SHARE of them deals the curve's DPS.
        const perCycle = dps * cycleSeconds(base.attacksPerSecond);
        const bulletDamage = perCycle / (LUNGE.arcBullets + 1) / HIT_SHARE;
        monsterStats[key] = {...base, hp, bulletDamage};
    }
    const monsters: MonsterBody[] = [];
    let id = 1;
    lineup.forEach((key, i) => {
        for (let p = 0; p < pack; p++) {
            // Spread down the far side of the room, a little jittered.
            const n = lineup.length * pack, k = i * pack + p;
            monsters.push({
                id: id++, key,
                x: ARENA_W - 110 - rng() * 120,
                y: ARENA_H * (k + 0.5) / n + (rng() - 0.5) * 30,
                hp: monsterStats[key].hp, maxHp: monsterStats[key].hp,
                radius: 15, phase: 'chase', timer: 0.6 + rng() * 1.2, dx: 0, dy: 0, struck: false, hurt: 9,
            });
        }
    });
    return {
        rng, seed, clock: 0, questKey, encounterIndex, heroId: hero.id, stats,
        hero: {x: 140, y: ARENA_H / 2, hp: stats.maxHealth, ward: stats.maxWard, cooldown: 0, aim: 0, exposed: 0},
        monsters, shots: [], bullets: [], events: [], result: 'fighting', monsterStats, nextId: id,
        tally: {shots: 0, hits: 0, crits: 0, dealt: 0, taken: 0, dodged: 0, blocked: 0, bulletsFired: 0, bulletsTaken: 0},
    };
}

// The nearest living monster, for auto-aim.
export function nearestMonster(arena: Arena): MonsterBody | undefined {
    let best: MonsterBody | undefined, bestD = Infinity;
    for (const m of arena.monsters) {
        const d = dist(m.x, m.y, arena.hero.x, arena.hero.y);
        if (d < bestD) { bestD = d; best = m; }
    }
    return best;
}

function fire(arena: Arena) {
    const {hero} = arena;
    const cos = Math.cos(hero.aim), sin = Math.sin(hero.aim);
    arena.shots.push({x: hero.x + cos * 14, y: hero.y + sin * 14, vx: cos * SWORD.speed, vy: sin * SWORD.speed, range: SWORD.range, radius: SWORD.radius});
    arena.tally.shots++;
}

// One hit's damage after the monster's armor and resistances: the hero's per-hit damage, a roll in
// their range, and crit levels.
function rollHeroHit(arena: Arena, target: MonsterStats): {damage: number, critLevels: number} {
    const {stats, rng} = arena;
    const critLevels = rollCritLevels(stats.critChance, rng);
    const scale = (stats.rollMin + (stats.rollMax - stats.rollMin) * rng()) * (1 + stats.critBonus * critLevels);
    const hit: DamageMap = {};
    for (const type of Object.keys(stats.damage) as DamageType[]) if (stats.damage[type]) hit[type] = stats.damage[type] * scale;
    const m = mitigateByType(hit, target.armor, penetrate(target.resist, stats.resistPenetration));
    const damage = Object.values(m).reduce((a, b) => a + (b ?? 0), 0);
    return {damage, critLevels};
}

function shotLands(arena: Arena, monster: MonsterBody) {
    const ms = arena.monsterStats[monster.key];
    // The first hit always lands: the player aimed it. Accuracy past evasion still chains extra hits,
    // each with chance rating / n, as in the auto-battle.
    const rating = hitRating(arena.stats.accuracy, ms.evasion);
    let hits = 1;
    while (hits < 50 && arena.rng() < rating / (hits + 1)) hits++;
    let total = 0, topCrit = 0;
    for (let i = 0; i < hits; i++) {
        const {damage, critLevels} = rollHeroHit(arena, ms);
        total += damage;
        topCrit = Math.max(topCrit, critLevels);
        if (critLevels) arena.tally.crits++;
    }
    const dealt = Math.min(total, monster.hp);
    monster.hp -= total;
    monster.hurt = 0;
    arena.tally.hits += hits;
    arena.tally.dealt += dealt;
    const {stats, hero} = arena;
    hero.hp = Math.min(stats.maxHealth, hero.hp + dealt * stats.lifeLeech + stats.lifeOnHit * hits);
    arena.events.push({kind: 'hit', x: monster.x, y: monster.y - monster.radius, amount: total, critLevels: topCrit, hits});
    if (monster.hp <= 0) arena.events.push({kind: 'kill', x: monster.x, y: monster.y});
}

// A monster's bullet or lunge touches the hero.
function heroStruck(arena: Arena, source: string, damage: number, fromX: number, fromY: number) {
    const {hero, stats, rng} = arena;
    const ms = arena.monsterStats[source];
    // Evasion: the first hit's chance from monster accuracy against hero evasion, lowered by Exposed.
    if (rng() >= hitChance(ms.accuracy, exposedEvasion(stats.evasion, hero.exposed))) {
        hero.exposed++;
        arena.tally.dodged++;
        arena.events.push({kind: 'dodge', x: hero.x, y: hero.y - 16});
        return;
    }
    hero.exposed = 0;
    // Block: only what comes from the front, within BLOCK_ARC of the aim.
    const from = Math.atan2(fromY - hero.y, fromX - hero.x);
    const off = Math.abs(Math.atan2(Math.sin(from - hero.aim), Math.cos(from - hero.aim)));
    if (off <= BLOCK_ARC && rng() < stats.blockChance) {
        arena.tally.blocked++;
        arena.events.push({kind: 'block', x: hero.x, y: hero.y - 16});
        return;
    }
    const split: DamageMap = {};
    for (const [type, share] of Object.entries(ms.damageTypes) as [DamageType, number][]) split[type] = damage * share;
    let taken = mitigateDamage(split, stats.armor, stats.resist, rng);
    arena.tally.bulletsTaken++;
    arena.tally.taken += taken;
    if (hero.ward > 0) {
        const soak = Math.min(hero.ward, taken);
        hero.ward -= soak;
        taken -= soak;
    }
    hero.hp -= taken;
    arena.events.push({kind: 'heroHit', x: hero.x, y: hero.y - 16, amount: taken});
}

function tickMonster(arena: Arena, m: MonsterBody, dt: number) {
    const {hero} = arena;
    const ms = arena.monsterStats[m.key];
    m.hurt += dt;
    m.timer -= dt;
    const toX = hero.x - m.x, toY = hero.y - m.y;
    const d = Math.hypot(toX, toY) || 1;
    if (m.phase === 'chase') {
        if (d > LUNGE.range * 0.8) {
            m.x += toX / d * LUNGE.chaseSpeed * dt;
            m.y += toY / d * LUNGE.chaseSpeed * dt;
        }
        if (m.timer <= 0 && d < LUNGE.range) {
            m.phase = 'windup';
            m.timer = LUNGE.windup;
            m.dx = toX / d; m.dy = toY / d;
        }
    } else if (m.phase === 'windup') {
        if (m.timer <= 0) { m.phase = 'lunge'; m.timer = LUNGE.lungeTime; m.struck = false; }
    } else if (m.phase === 'lunge') {
        m.x += m.dx * LUNGE.lungeSpeed * dt;
        m.y += m.dy * LUNGE.lungeSpeed * dt;
        if (!m.struck && dist(m.x, m.y, hero.x, hero.y) < m.radius + HERO_RADIUS) {
            m.struck = true;
            heroStruck(arena, m.key, ms.bulletDamage, m.x, m.y);
        }
        if (m.timer <= 0) {
            // The arc: aimed at the hero now, spread around that line.
            const aim = Math.atan2(hero.y - m.y, hero.x - m.x);
            for (let i = 0; i < LUNGE.arcBullets; i++) {
                const a = aim + (i - (LUNGE.arcBullets - 1) / 2) * (LUNGE.arcSpread / Math.max(1, LUNGE.arcBullets - 1)) * 2;
                arena.bullets.push({x: m.x, y: m.y, vx: Math.cos(a) * LUNGE.bulletSpeed, vy: Math.sin(a) * LUNGE.bulletSpeed, life: LUNGE.bulletLife, radius: LUNGE.bulletRadius, damage: ms.bulletDamage, source: m.key});
                arena.tally.bulletsFired++;
            }
            m.phase = 'recover';
            m.timer = LUNGE.recover;
        }
    } else if (m.timer <= 0) {
        m.phase = 'chase';
        m.timer = cycleSeconds(ms.attacksPerSecond) - LUNGE.windup - LUNGE.lungeTime - LUNGE.recover;
    }
    m.x = Math.max(m.radius, Math.min(ARENA_W - m.radius, m.x));
    m.y = Math.max(m.radius, Math.min(ARENA_H - m.radius, m.y));
}

export function stepArena(arena: Arena, input: ArenaInput, dt = TICK) {
    if (arena.result !== 'fighting') return;
    arena.clock += dt;
    const {hero, stats} = arena;
    // Move.
    let mx = input.moveX, my = input.moveY;
    const len = Math.hypot(mx, my);
    if (len > 1) { mx /= len; my /= len; }
    const speed = heroSpeed(stats);
    hero.x = Math.max(HERO_RADIUS, Math.min(ARENA_W - HERO_RADIUS, hero.x + mx * speed * dt));
    hero.y = Math.max(HERO_RADIUS, Math.min(ARENA_H - HERO_RADIUS, hero.y + my * speed * dt));
    if (input.aimX !== null && input.aimY !== null) hero.aim = Math.atan2(input.aimY - hero.y, input.aimX - hero.x);
    // Regen.
    hero.hp = Math.min(stats.maxHealth, hero.hp + stats.lifeRegen * dt);
    // Shoot.
    hero.cooldown -= dt;
    if (input.fire && hero.cooldown <= 0) {
        fire(arena);
        hero.cooldown += 1 / Math.max(0.1, stats.attacksPerSecond);
    }
    if (hero.cooldown < 0) hero.cooldown = 0;
    // Hero shots: each hits the first monster it touches.
    for (const s of arena.shots) {
        const step = Math.hypot(s.vx, s.vy) * dt;
        s.x += s.vx * dt; s.y += s.vy * dt; s.range -= step;
        const target = arena.monsters.find(m => m.hp > 0 && dist(m.x, m.y, s.x, s.y) < m.radius + s.radius);
        if (target) { shotLands(arena, target); s.range = 0; }
    }
    arena.shots = arena.shots.filter(s => s.range > 0);
    arena.monsters = arena.monsters.filter(m => m.hp > 0);
    for (const m of arena.monsters) tickMonster(arena, m, dt);
    // Bullets.
    for (const b of arena.bullets) {
        b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
        if (b.life > 0 && dist(b.x, b.y, hero.x, hero.y) < b.radius + HERO_RADIUS) {
            b.life = 0;
            heroStruck(arena, b.source, b.damage, b.x - b.vx, b.y - b.vy);
        }
    }
    arena.bullets = arena.bullets.filter(b => b.life > 0 && b.x > -20 && b.x < ARENA_W + 20 && b.y > -20 && b.y < ARENA_H + 20);
    if (hero.hp <= 0) { hero.hp = 0; arena.result = 'lost'; }
    else if (!arena.monsters.length) arena.result = 'won';
}

export function drainArenaEvents(arena: Arena): ArenaEvent[] {
    const out = arena.events;
    arena.events = [];
    return out;
}
