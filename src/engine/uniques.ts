import {itemTypes} from '../data/items';
import {isPremium, materialOrder, requireMaterial} from '../data/materials';
import {quests, questOrder} from '../data/quests';
import {addStats, roundStat, statDefs, statOrder} from '../data/stats';
import {uniques, type UniqueDef} from '../data/uniques';
import {decorationScale, getDecorationStats, itemStatRound} from './crafting';
import type {CraftedItem, GameState, ItemStats, StatKey, StatValues} from './types';

// Bespoke uniques (data/uniques.ts): rolling one when it drops, and its stats.

// Decorations the merchant could sell at this tier: plain materials that drop from a common,
// uncommon or rare pool, no stronger than the unique, and no more than two tiers weaker.
let sellable: Set<string> | null = null;
function decorationChoices(def: UniqueDef): string[] {
    if (!sellable) {
        sellable = new Set();
        for (const q of questOrder) for (const t of ['C', 'U', 'R'] as const) for (const e of quests[q].pools[t]) sellable.add(e.material);
    }
    return materialOrder.filter(k => {
        if (isPremium(k) || !sellable!.has(k)) return false;
        const m = requireMaterial(k);
        return m.power <= def.power && m.power >= def.power - 2 && !!getDecorationStats(m, def.itemType);
    });
}

function rollValue(stat: StatKey, [lo, hi]: [number, number], rng: () => number): number {
    const v = lo + (hi - lo) * rng();
    // Whole numbers for flat stats with a wide range, else the stat's usual precision.
    return statDefs[stat].format !== 'percent' && hi - lo >= 5 ? Math.round(v) : roundStat(stat, v);
}

// A new unique of this kind, rolled now. Not added to the state.
export function rollUnique(state: GameState, key: string, rng: () => number = Math.random): CraftedItem {
    const def = uniques[key];
    const rolls: StatValues = {};
    for (const [stat, range] of Object.entries(def.rolls) as [StatKey, [number, number]][]) rolls[stat] = rollValue(stat, range, rng);
    const choices = decorationChoices(def);
    const decorations: string[] = [];
    for (let i = 0; i < def.decorations && choices.length; i++) {
        // Stronger decorations are likelier, as at the merchant.
        const weights = choices.map(k => Math.pow(2, requireMaterial(k).power - def.power));
        let r = rng() * weights.reduce((a, b) => a + b, 0);
        let pick = choices[choices.length - 1];
        for (let j = 0; j < choices.length; j++) { r -= weights[j]; if (r < 0) { pick = choices[j]; break; } }
        decorations.push(pick);
    }
    return {id: 'item' + state.nextId++, itemType: def.itemType, name: def.name, base: [], decorations, power: def.power, unique: key, rolls};
}

// A unique's stats: fixed, rolled, then its decorations (scaled by the item type as on any item).
export function uniqueItemStats(item: CraftedItem): ItemStats {
    const def = uniques[item.unique ?? ''];
    const own: StatValues = {};
    if (def) addStats(own, def.stats);
    addStats(own, item.rolls ?? {});
    const deco: StatValues = {};
    for (const key of item.decorations) {
        const extra = getDecorationStats(requireMaterial(key), item.itemType);
        if (extra) addStats(deco, extra);
    }
    const stats: StatValues = {};
    for (const stat of statOrder) {
        const value = (own[stat] ?? 0) + roundStat(stat, itemStatRound(stat, (deco[stat] ?? 0) * decorationScale(item.itemType, stat), item.itemType));
        if (value) stats[stat] = roundStat(stat, value);
    }
    return {stats, attacksPerSecond: itemTypes[item.itemType].attacksPerSecond};
}

// The range a unique's stat rolls in, if it rolls.
export function uniqueRange(item: CraftedItem, stat: StatKey): [number, number] | undefined {
    return uniques[item.unique ?? '']?.rolls[stat];
}

export function isUnique(item: CraftedItem | undefined): boolean {
    return !!item?.unique;
}
