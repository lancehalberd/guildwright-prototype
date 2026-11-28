// For uniques: the 75th and 95th percentile of each stat on merchant rolls of an item type at a power.
import {itemTypes} from '../src/data/items';
import {materialOrder} from '../src/data/materials';
import {createNewGame, createAdventurer, levelForPower} from '../src/engine/state';
import {rollShopItem} from '../src/engine/shop';
import {previewCraft} from '../src/engine/crafting';
import type {ItemTypeKey, StatKey} from '../src/engine/types';
declare const process: {argv: string[]};
const power = Number(process.argv[2] ?? 6);
const types = (process.argv[3] ?? 'dagger,bodyArmor,amulet,boots,ring').split(',') as ItemTypeKey[];
const state = createNewGame();
state.guild.maxBaseMaterials = 5; state.guild.maxAccessoryBaseMaterials = 3; state.guild.maxDecorations = 5; state.guild.maxAccessoryDecorations = 4;
for (const k of materialOrder) state.obtained[k] = 1;
for (const cls of ['warrior', 'ranger', 'priest']) {
    const hero = createAdventurer(state, 'x', cls); state.adventurers.push(hero);
    hero.level = levelForPower(power) + 2 + 3 * 0;
    hero.level = Math.max(hero.level, 3 * power - 2);
}
let seed = 9; const rng = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
for (const type of types) {
    const kind = itemTypes[type].tags.includes('weapon') ? 'weapon' : itemTypes[type].tags.includes('accessory') ? 'accessory' : 'armor';
    const vals: Partial<Record<StatKey, number[]>> = {};
    let n = 0;
    for (let i = 0; i < 6000 && n < 400; i++) {
        const hero = state.adventurers[i % 3];
        const item = rollShopItem(state, hero, kind as never, rng);
        if (!item || item.itemType !== type || item.power < power - 1) continue;
        n++;
        const stats = previewCraft(item.itemType, item.base, item.decorations)!.stats.stats;
        for (const [k, v] of Object.entries(stats)) (vals[k as StatKey] ??= []).push(v!);
    }
    console.log(`\n${type} P${power} (${n} items)`);
    for (const [k, list] of Object.entries(vals)) {
        list!.sort((a, b) => a - b);
        const pct = (p: number) => list![Math.min(list!.length - 1, Math.floor(p * n))] ?? 0;
        if (list!.length < n * 0.15) continue;
        console.log('  ', k.padEnd(24), 'seen', String(list!.length).padStart(4), 'p75', pct(0.75 + (1 - list!.length / n) * 0), 'max', list![list!.length - 1]);
    }
}
