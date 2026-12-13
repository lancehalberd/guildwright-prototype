// Worlds (prestige): beating the Heart of the Void opens a gate to a new world, a fresh game with one
// more prestige. Every world is kept whole and can be returned to. Anything functional (gold, heroes,
// items, unlocks, trophies, raids) belongs to its world; anything informational (codex entries,
// revealed drop pools, encounters seen, found materials and uniques, tutorials and story seen) is
// shared, merged into the world being entered on every crossing.
import {createNewGame} from './state';
import {reviveWorld} from './save';
import {invalidateStats} from './stats';
import {clearCraftCache} from './crafting';
import {setPremiumPrestige} from '../data/materials';
import {setWorldPrestige} from './prestige';
import type {GameState, Tier} from './types';

export function worldIndex(state: GameState): number {
    return state.worlds?.index ?? 0;
}
export function worldPrestige(state: GameState): number {
    return state.prestige ?? 0;
}
export const heartBeaten = (s: GameState): boolean => (s.raids?.heartOfVoid?.kills ?? 0) > 0;

// Every world, current one included, in order: what the worlds panel summarizes.
export interface WorldSummary {index: number, current: boolean, prestige: number, gold: number, fame: number, heroes: number, bestLevel: number, heartBeaten: boolean,
    parent: number | null, riftWalk: boolean}
// The world a world was founded from: recorded since child worlds, else the one before it.
const parentOf = (index: number, w: GameState): number | null => w.parentWorld ?? (index > 0 ? index - 1 : null);
export function worldList(state: GameState): WorldSummary[] {
    const all: [number, GameState][] = [[worldIndex(state), state], ...Object.entries(state.worlds?.others ?? {}).map(([k, w]) => [Number(k), w] as [number, GameState])];
    return all.sort((a, b) => a[0] - b[0]).map(([index, w]) => ({index, current: w === state, prestige: w.prestige ?? 0, gold: w.gold, fame: w.fame,
        heroes: w.adventurers.length, bestLevel: Math.max(0, ...w.adventurers.map(a => a.level)), heartBeaten: heartBeaten(w),
        parent: parentOf(index, w), riftWalk: !!w.riftWalk}));
}
// Child slots: a world can found CHILDREN_PER_LINE child worlds for each world quest line completed
// in it. The Heart of the Void is the only world quest line so far.
export const CHILDREN_PER_LINE = 2;
export function childSlots(state: GameState): number {
    return heartBeaten(state) ? CHILDREN_PER_LINE : 0;
}
export function childCount(state: GameState): number {
    return worldList(state).filter(w => w.parent === worldIndex(state)).length;
}
// A new world can be founded from this one while it has a free child slot.
export function canOpenNewWorld(state: GameState): boolean {
    return childSlots(state) > childCount(state);
}
export function newWorldIndex(state: GameState): number {
    return worldList(state).length;
}
// A child world has one more prestige than the world it was founded from.
export function newWorldPrestige(state: GameState): number {
    return worldPrestige(state) + 1;
}
export function isRiftWalk(state: GameState): boolean {
    return !!state.riftWalk;
}
// Options for founding a world: mechanics it can start with. A Rift Walk world's children always have it.
export interface NewWorldOptions {riftWalk?: boolean}
// The world gate shows once there is somewhere to go.
export function worldGateShown(state: GameState): boolean {
    return worldList(state).length > 1 || heartBeaten(state);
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

// Leaves `state` for world `target` (stored, or new with one more prestige if it doesn't exist).
// Returns the game to play; the old one is stored inside it.
export function switchWorld(state: GameState, target: number, options: NewWorldOptions = {}): GameState {
    const realm = state.worlds ?? {index: 0, others: {}};
    const from = realm.index;
    const leaving: GameState = {...state};
    delete leaving.worlds;
    const stored = realm.others[target];
    let next: GameState;
    if (stored) {
        next = reviveWorld(stored);
    } else {
        next = createNewGame();
        next.prestige = newWorldPrestige(state);
        next.parentWorld = from;
        if (state.riftWalk || options.riftWalk) next.riftWalk = true;
    }
    shareKnowledge(leaving, next);
    const others = {...realm.others, [from]: leaving};
    delete others[target];
    next.worlds = {index: target, others};
    invalidateStats();
    return next;
}

// Sets up the module-level data that follows the world being played (premium materials' prestige).
// Call whenever the game state is replaced: load, import, reset or a crossing.
export function applyWorld(state: GameState) {
    setPremiumPrestige(worldPrestige(state));
    setWorldPrestige(worldPrestige(state));
    clearCraftCache();
    invalidateStats();
}

// Starts world `target` over: a fresh game with the same place among the worlds (its prestige, the
// world it was founded from, Rift Walk). What the guild has learned stays, as everywhere. Worlds it
// founded are kept. Returns the game to play (a fresh one if `target` is the current world).
export function restartWorld(state: GameState, target: number): GameState {
    const current = target === worldIndex(state);
    const old = current ? state : state.worlds?.others[target];
    if (!old) return state;
    const fresh = createNewGame();
    if (old.prestige) fresh.prestige = old.prestige;
    if (old.parentWorld !== undefined) fresh.parentWorld = old.parentWorld;
    if (old.riftWalk) fresh.riftWalk = true;
    shareKnowledge(old, fresh);
    if (current) {
        if (state.worlds) fresh.worlds = state.worlds;
        invalidateStats();
        return fresh;
    }
    state.worlds = {index: worldIndex(state), others: {...state.worlds!.others, [target]: fresh}};
    return state;
}
