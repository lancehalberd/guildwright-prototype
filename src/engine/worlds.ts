// Worlds: the World Gate shows once the guild has earned Divinity (engine/divinity.ts). There a world
// can be remade, or new ones made (up to MAX_WORLDS, as Divinity allows), each with gifts bought with
// Divinity. Every world is kept whole and can be returned to. Anything functional (gold, heroes,
// items, unlocks, trophies, raids) belongs to its world; anything informational (codex entries,
// revealed drop pools, encounters seen, found materials and uniques, tutorials and story seen) is
// shared, merged into the world being entered on every crossing.
import {applyGuildUnlocks, createNewGame} from './state';
import {reviveWorld} from './save';
import {invalidateStats} from './stats';
import {clearCraftCache} from './crafting';
import {setPremiumPrestige} from '../data/materials';
import {setWorldPrestige} from './prestige';
import {campaignCleared, giftLevel, pointsSpent, RIFT_CAMPAIGN_DIVINITY, worldDivinity, type WorldAlloc} from './divinity';
import type {GameState, Tier} from './types';

export function worldIndex(state: GameState): number {
    return state.worlds?.index ?? 0;
}
export const heartBeaten = (s: GameState): boolean => (s.raids?.heartOfVoid?.kills ?? 0) > 0;

// Every world, current one included, in order: what the World Gate summarizes. `divinity`: what it
// has earned as it stands; `best`: the most it ever earned, through any restarts.
export interface WorldSummary {index: number, current: boolean, gold: number, fame: number, heroes: number, bestLevel: number, heartBeaten: boolean,
    riftWalk: boolean, divinity: number, best: number, spent: number, state: GameState}
function allWorlds(state: GameState): [number, GameState][] {
    return [[worldIndex(state), state], ...Object.entries(state.worlds?.others ?? {}).map(([k, w]) => [Number(k), w] as [number, GameState])];
}
export function worldList(state: GameState): WorldSummary[] {
    const best = state.worlds?.best ?? {};
    return allWorlds(state).sort((a, b) => a[0] - b[0]).map(([index, w]) => {
        const divinity = worldDivinity(w);
        return {index, current: w === state, gold: w.gold, fame: w.fame,
            heroes: w.adventurers.length, bestLevel: Math.max(0, ...w.adventurers.map(a => a.level)), heartBeaten: heartBeaten(w),
            riftWalk: !!w.riftWalk, divinity, best: Math.max(divinity, best[index] ?? 0), spent: pointsSpent(w), state: w};
    });
}
// The Divinity the gate can give a world: the most earned in any single world (best records kept
// through restarts), in whole points.
export function divinityBudget(state: GameState): number {
    return Math.floor(Math.max(0, ...worldList(state).map(w => w.best)) + 1e-9) + (riftCampaignDone(state) ? RIFT_CAMPAIGN_DIVINITY : 0);
}
// The campaign cleared in a Rift Walk world, now or ever (the shared guide keeps it through restarts).
export function riftCampaignDone(state: GameState): boolean {
    return !!state.guide?.riftCampaign || allWorlds(state).some(([, w]) => w.riftWalk && campaignCleared(w));
}
// Marks it for good, before a world that earned it is wiped or left.
function noteRiftCampaign(state: GameState, ...worlds: GameState[]) {
    if (worlds.some(w => w.riftWalk && campaignCleared(w))) (state.guide ??= {}).riftCampaign = true;
}
// Keeps a world's best Divinity before it is wiped.
function recordBest(state: GameState, index: number, world: GameState) {
    const realm = state.worlds ??= {index: worldIndex(state), others: {}};
    const best = realm.best ??= {};
    best[index] = Math.max(best[index] ?? 0, worldDivinity(world));
}
// Worlds the guild can hold: one, then another at each of these Divinity budgets.
export const WORLD_SLOT_DIVINITY = [5, 20, 50];
export const MAX_WORLDS = 1 + WORLD_SLOT_DIVINITY.length;
export function worldSlots(state: GameState): number {
    const budget = divinityBudget(state);
    return 1 + WORLD_SLOT_DIVINITY.filter(d => budget >= d).length;
}
export function newWorldIndex(state: GameState): number {
    return allWorlds(state).length;
}
export function isRiftWalk(state: GameState): boolean {
    return !!state.riftWalk;
}
// The World Gate shows once there is Divinity to spend or somewhere to go.
export function worldGateShown(state: GameState): boolean {
    return allWorlds(state).length > 1 || divinityBudget(state) > 0;
}
// A world made or remade at the gate: its gifts and Rift Walk.
function applyAlloc(world: GameState, alloc: WorldAlloc) {
    const gifts = Object.fromEntries(Object.entries(alloc.gifts).filter(([, v]) => (v ?? 0) > 0));
    if (Object.keys(gifts).length) world.gifts = gifts; else delete world.gifts;
    if (alloc.riftWalk) world.riftWalk = true; else delete world.riftWalk;
    if (alloc.riftWalk && alloc.riftFree) world.riftFree = true; else delete world.riftFree;
    // Once a Rift Walk world has been made, the gate says what the wish does (shared by every world).
    if (alloc.riftWalk) (world.guide ??= {}).riftWalkMade = true;
}

const union = <T>(a: T[] | undefined, b: T[] | undefined): T[] => [...new Set([...(a ?? []), ...(b ?? [])])];

// Copies what `from` knows into `to` (both keep their own functional state).
export function shareKnowledge(from: GameState, to: GameState) {
    to.heldMaterials = union(from.heldMaterials, to.heldMaterials);
    to.knownMaterials = union(union(from.knownMaterials, Object.keys(from.obtained).filter(k => (from.obtained[k] ?? 0) > 0)), to.knownMaterials);
    to.uniquesFound = union(from.uniquesFound, to.uniquesFound);
    if (from.codex) {
        const a = from.codex, b = to.codex ??= {};
        b.classes = union(a.classes, b.classes);
        b.heroes = union(a.heroes, b.heroes);
        b.defeated = union(a.defeated, b.defeated);
        b.viewed = {...a.viewed, ...b.viewed};
        b.filled = a.filled || b.filled;
        b.fillVersion = Math.max(a.fillVersion ?? 0, b.fillVersion ?? 0) || undefined;
    }
    if (from.guide) {
        const a = from.guide, b = to.guide ??= {};
        const seen = {...a.seen, ...b.seen}, skipped = {...a.skipped, ...b.skipped};
        Object.assign(b, {...a, ...Object.fromEntries(Object.entries(b).filter(([, v]) => v))}, {seen, skipped});
    }
    for (const [key, p] of Object.entries(from.questProgress)) {
        const q = to.questProgress[key] ??= {revealed: {C: [], U: [], R: [], M: []}, seen: [], runs: 0, fullClears: 0, bestEncounter: -1, log: []};
        for (const t of ['C', 'U', 'R', 'M'] as Tier[]) q.revealed[t] = union(p.revealed[t], q.revealed[t]);
        q.seen = union(p.seen, q.seen).sort((x, y) => x - y);
        if (p.legendaryRevealed) q.legendaryRevealed = true;
        if (p.bossFought) q.bossFought = true;
    }
}

// Leaves `state` for world `target` (stored, or made new with `alloc` if it doesn't exist).
// Returns the game to play; the old one is stored inside it.
export function switchWorld(state: GameState, target: number, alloc?: WorldAlloc): GameState {
    const realm = state.worlds ?? {index: 0, others: {}};
    const from = realm.index;
    noteRiftCampaign(state, state);
    const leaving: GameState = {...state};
    delete leaving.worlds;
    const stored = realm.others[target];
    let next: GameState;
    if (stored) {
        next = reviveWorld(stored);
    } else {
        next = createNewGame();
        if (alloc) applyAlloc(next, alloc);
    }
    shareKnowledge(leaving, next);
    const others = {...realm.others, [from]: leaving};
    delete others[target];
    next.worlds = {index: target, others, ...(realm.best ? {best: realm.best} : {})};
    invalidateStats();
    return next;
}

// Sets up the module-level data that follows the world being played (premium materials' power, how
// hard its monsters are). Call whenever the game state is replaced: load, import, reset or a crossing.
export function applyWorld(state: GameState) {
    // Saves from before Divinity: a Rift Walk world already made names the wish at the gate.
    if (allWorlds(state).some(([, w]) => w.riftWalk)) (state.guide ??= {}).riftWalkMade = true;
    noteRiftCampaign(state, ...allWorlds(state).map(([, w]) => w));
    setPremiumPrestige(giftLevel(state, 'premiumPower'));
    setWorldPrestige(pointsSpent(state));
    applyGuildUnlocks(state);
    clearCraftCache();
    invalidateStats();
}

// Starts world `target` over: a fresh game in the same place among the worlds, with `alloc` (the
// gate's remake) or the gifts it had. Its best Divinity is kept on record. What the guild has learned
// stays, as everywhere. Returns the game to play (a fresh one if `target` is the current world).
export function restartWorld(state: GameState, target: number, alloc?: WorldAlloc): GameState {
    const current = target === worldIndex(state);
    const old = current ? state : state.worlds?.others[target];
    if (!old) return state;
    recordBest(state, target, old);
    noteRiftCampaign(state, old);
    const fresh = createNewGame();
    applyAlloc(fresh, alloc ?? {gifts: {...old.gifts}, riftWalk: !!old.riftWalk, riftFree: !!old.riftFree});
    if (old.guide?.riftCampaign || state.guide?.riftCampaign) (fresh.guide ??= {}).riftCampaign = true;
    shareKnowledge(old, fresh);
    if (current) {
        fresh.worlds = state.worlds;
        invalidateStats();
        return fresh;
    }
    state.worlds = {...state.worlds!, others: {...state.worlds!.others, [target]: fresh}};
    return state;
}
