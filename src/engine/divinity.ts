// Divinity: earned once per world from great deeds (each distinct normal raid boss, the campaign's
// last boss, the Shattered Throne's legendary boss, the Heart of the Void), and spent at the World
// Gate when a world is made or remade, on gifts that shape the new world. The points a gate can
// give are the most Divinity any single world has earned (engine/worlds.ts divinityBudget).
//
// Every point spent also makes the world harder (engine/prestige.ts) and raises the Divinity it earns
// (divinityGain). Gift level N costs N points (so level N in all costs N(N+1)/2).
import {raidList} from '../data/raids';
import {quests} from '../data/quests';
import type {GameState} from './types';

export type GiftKey = 'premiumPower' | 'premiumDrops' | 'corePassive' | 'gold' | 'xp' | 'trophySlots';
export type Gifts = Partial<Record<GiftKey, number>>;
// A world's allocation: its gifts and whether it walks the rifts.
// `riftFree`: the wish cost nothing (the guild has cleared the campaign in a Rift Walk world).
export interface WorldAlloc {gifts: Gifts, riftWalk: boolean, riftFree?: boolean}

// Rift Walk is wished for with this many points, all at once.
export const RIFT_WALK_COST = 10;
export const PREMIUM_POWER_STEP = 0.2;
export const CORE_PASSIVE_STEP = 0.1;
const PREMIUM_MORE = [1, 1.2, 1.4, 1.6, 1.8, 2];
const GOLD_XP_MORE = [1, 1.5, 2, 3, 5, 10];
const pct = (x: number) => `${Math.round(x * 100)}%`;

export interface GiftDef {
    key: GiftKey
    name: string
    max: number
    // What the given level does (level ≥ 1).
    effect: (level: number) => string
}
export const giftList: GiftDef[] = [
    {key: 'premiumPower', name: 'Premium power', max: 10, effect: l => `+${pct(PREMIUM_POWER_STEP * l)} to every premium material's bonus`},
    {key: 'premiumDrops', name: 'Premium finds', max: PREMIUM_MORE.length - 1, effect: l => `${PREMIUM_MORE[l]}× premium drop chance`},
    {key: 'corePassive', name: 'Core passives', max: 10, effect: l => `+${pct(CORE_PASSIVE_STEP * l)} increased core passive effect`},
    {key: 'gold', name: 'Gold', max: GOLD_XP_MORE.length - 1, effect: l => `${GOLD_XP_MORE[l]}× gold dropped`},
    {key: 'xp', name: 'Experience', max: GOLD_XP_MORE.length - 1, effect: l => `${GOLD_XP_MORE[l]}× XP gained`},
    {key: 'trophySlots', name: 'Trophy slots', max: 10, effect: l => `+${l} trophy slot${l === 1 ? '' : 's'} from the start`},
];
export const gifts: Record<GiftKey, GiftDef> = Object.fromEntries(giftList.map(g => [g.key, g])) as Record<GiftKey, GiftDef>;

// Points for a gift's levels 1..level.
export const giftCost = (level: number): number => level * (level + 1) / 2;
export function allocCost(alloc: WorldAlloc): number {
    return giftList.reduce((sum, g) => sum + giftCost(alloc.gifts[g.key] ?? 0), 0) + (alloc.riftWalk && !alloc.riftFree ? RIFT_WALK_COST : 0);
}
export const worldAlloc = (state: GameState): WorldAlloc => ({gifts: {...state.gifts}, riftWalk: !!state.riftWalk, ...(state.riftFree ? {riftFree: true} : {})});
// Points spent on this world.
export const pointsSpent = (state: GameState): number => allocCost(worldAlloc(state));

export const giftLevel = (state: GameState, key: GiftKey): number => state.gifts?.[key] ?? 0;
export const premiumDropMore = (state: GameState): number => PREMIUM_MORE[giftLevel(state, 'premiumDrops')] ?? 1;
export const goldMore = (state: GameState): number => GOLD_XP_MORE[giftLevel(state, 'gold')] ?? 1;
export const xpMore = (state: GameState): number => GOLD_XP_MORE[giftLevel(state, 'xp')] ?? 1;
export const corePassiveGift = (state: GameState): number => CORE_PASSIVE_STEP * giftLevel(state, 'corePassive');

// The Divinity a world earns, as a multiple: +10% for each of the first 10 points spent on it, +5%
// for each of the next 20, +2% for each of the next 50, then +1% each.
export function divinityGain(spent: number): number {
    const band = (from: number, to: number) => Math.max(0, Math.min(spent, to) - from);
    return 1 + 0.1 * band(0, 10) + 0.05 * band(10, 30) + 0.02 * band(30, 80) + 0.01 * band(80, Infinity);
}

// The deeds that earn Divinity, each once per world.
export interface DivinitySource {key: string, name: string, points: number, earned: (s: GameState) => boolean}
const cleared = (s: GameState, key: string) => { const p = s.questProgress[key]; return !!p && (p.fullClears > 0 || (p.bestModifiedClear ?? -1) >= 0); };
export const CAMPAIGN = 'shatteredThrone';
// Clearing the campaign in a Rift Walk world, the first time: this much Divinity added to the gate's
// budget for good (not scaled), and Rift Walk free from then on.
export const RIFT_CAMPAIGN_DIVINITY = 10;
export const campaignCleared = (s: GameState): boolean => cleared(s, CAMPAIGN);
export const HEART_RAID = 'heartOfVoid';
export const divinitySources: DivinitySource[] = [
    ...raidList.filter(r => r.key !== HEART_RAID).map(r => ({key: `raid:${r.key}`, name: r.name, points: 1, earned: (s: GameState) => (s.raids?.[r.key]?.kills ?? 0) > 0})),
    {key: 'campaign', name: 'The Shattered Throne cleared', points: 5, earned: s => cleared(s, CAMPAIGN)},
    {key: 'legendary', name: 'The Shattered Throne\'s legendary boss', points: 2, earned: s => {
        const boss = quests[CAMPAIGN].boss!;
        return (s.obtained[boss.legendary] ?? 0) > 0 || [...s.adventurers, ...(s.legends ?? [])].some(a => a.records?.bosses?.includes(CAMPAIGN));
    }},
    {key: 'heart', name: 'The Heart of the Void', points: 5, earned: s => (s.raids?.[HEART_RAID]?.kills ?? 0) > 0},
];
// Divinity earned in a world: its deeds, times the gain from the points spent on it.
export function worldDivinity(state: GameState): number {
    const base = divinitySources.reduce((sum, d) => sum + (d.earned(state) ? d.points : 0), 0);
    return base * divinityGain(pointsSpent(state));
}
// Shown with at most one decimal.
export const divinityText = (d: number): string => `${Math.round(d * 10) / 10}`;
