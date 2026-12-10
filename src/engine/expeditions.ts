// Rift Walk Expeditions: an idle hero repeats one of their own recent hand clears. Each hero keeps
// a run book of their RUN_BOOK_SIZE most recent hand clears, one entry per quest and modifier set,
// with the fastest time and the gear power they wore. An Expedition takes EXPEDITION_TIME times that
// time, pays the entry fee, and grants each room's rewards (the auto-battle's per-encounter rolls,
// modifier bonuses included) at every 1/12 of the run. Nothing can fail. It repeats until recalled,
// or until the fee can't be paid or the hero wears less gear power than the clear needed.
import {requireMaterial} from '../data/materials';
import {quests} from '../data/quests';
import {completeClear, encounterLineup, getEntryFee, getRewardBonuses, runOutcome, winEncounter, type Rng} from './runner';
import {getQuestProgress} from './state';
import type {Adventurer, GameState, RunBookEntry} from './types';

export const RUN_BOOK_SIZE = 5;
export const EXPEDITION_TIME = 2;

// The sum of the item power the hero wears.
export function equippedPower(state: GameState, hero: Adventurer): number {
    let sum = 0;
    for (const ref of Object.values(hero.equipment)) {
        if (!ref) continue;
        if (ref.kind === 'crafted') sum += state.craftedItems.find(i => i.id === ref.id)?.power ?? 0;
        else sum += requireMaterial(ref.key).power ?? 0;
    }
    return sum;
}

const sameMods = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

// A hand clear goes to the top of the run book; a repeat keeps the faster time.
export function recordHandClear(state: GameState, hero: Adventurer, questKey: string, modifiers: string[], seconds: number) {
    const book = hero.runBook ??= [];
    const i = book.findIndex(e => e.questKey === questKey && sameMods(e.modifiers, modifiers));
    const old = i >= 0 ? book.splice(i, 1)[0] : undefined;
    const gearPower = equippedPower(state, hero);
    const faster = !old || seconds < old.seconds;
    book.unshift({questKey, modifiers: [...modifiers], seconds: faster ? seconds : old!.seconds, gearPower: faster ? gearPower : old!.gearPower});
    book.length = Math.min(book.length, RUN_BOOK_SIZE);
}

export function expeditionSeconds(entry: RunBookEntry): number {
    return entry.seconds * EXPEDITION_TIME;
}

// Why the hero can't go on this expedition now, or null.
export function expeditionBlock(state: GameState, hero: Adventurer, entry: RunBookEntry): string | null {
    if (hero.activity.kind !== 'idle') return hero.activity.kind === 'resting' ? `${hero.name} is recovering` : `${hero.name} is busy`;
    const power = equippedPower(state, hero);
    if (power < entry.gearPower) return `Needs gear power ${entry.gearPower} (wearing ${power})`;
    const fee = getEntryFee(quests[entry.questKey], entry.modifiers);
    if (state.gold < fee) return `Needs ${fee} gold for the entry fee`;
    return null;
}

// Pays the fee and opens a run record, so the run panel and loot tallies work as for any run.
function beginRun(state: GameState, hero: Adventurer, questKey: string, modifiers: string[]) {
    const quest = quests[questKey];
    const fee = getEntryFee(quest, modifiers);
    state.gold -= fee;
    getQuestProgress(state, questKey).runs++;
    // The last run's stats and outcome stay on show, as when an auto-battle run starts.
    if (hero.run?.stats) {
        hero.previousRunStats = hero.run.stats;
        hero.previousRun = {questKey: hero.run.questKey, number: hero.run.number, outcome: runOutcome(hero.run)};
    }
    const previous = hero.run?.questKey === questKey ? hero.run.number : 0;
    hero.run = {questKey, number: previous + 1, cleared: -1, stopAt: quest.encounters.length - 1, loot: {}, gold: 0, xp: 0, fee, modifiers: [...modifiers]};
}

export function startExpedition(state: GameState, hero: Adventurer, entry: RunBookEntry): string | null {
    const block = expeditionBlock(state, hero, entry);
    if (block) return block;
    hero.assignment = null;
    delete hero.pausedExpedition;
    beginRun(state, hero, entry.questKey, entry.modifiers);
    hero.activity = {kind: 'expedition', questKey: entry.questKey, modifiers: [...entry.modifiers], elapsed: 0, total: expeditionSeconds(entry), rooms: 0};
    return null;
}

export function recallExpedition(hero: Adventurer) {
    if (hero.activity.kind === 'expedition') hero.activity = {kind: 'idle'};
}

export function tickExpedition(state: GameState, hero: Adventurer, dt: number, rng: Rng) {
    const a = hero.activity;
    if (a.kind !== 'expedition') return;
    const quest = quests[a.questKey];
    const rooms = quest.encounters.length;
    a.elapsed += dt;
    while (a.rooms < rooms && a.elapsed >= a.total * (a.rooms + 1) / rooms) {
        // Paid per monster as the auto-battle pays it: doubled under Overwhelming numbers.
        winEncounter(state, hero, quest, a.rooms, rng, false, encounterLineup(quest, a.rooms, a.modifiers).length, undefined, true);
        if (hero.run) hero.run.cleared = a.rooms;
        a.rooms++;
    }
    if (a.rooms < rooms) return;
    // A full clear, counted as any other run's: clears, records, contracts.
    completeClear(state, hero, quest);
    // The bonus rare a full clear can turn up (Elite patrol makes it sure), won as the auto-battle
    // wins it. Boss and rite fights stay for runs by hand.
    const keys = [...a.modifiers, ...(hero.run?.challenge ?? [])];
    if (rng() < (getRewardBonuses(quest, keys).bonusRareChance ?? 0)) {
        const last = rooms - 1;
        winEncounter(state, hero, quest, last, rng, true, encounterLineup(quest, last, keys).length, undefined, true);
    }
    // Done: go again from the same book entry, if the hero still qualifies.
    const entry = hero.runBook?.find(e => e.questKey === a.questKey && sameMods(e.modifiers, a.modifiers));
    hero.activity = {kind: 'idle'};
    if (!entry) return;
    const block = expeditionBlock(state, hero, entry);
    if (block) { hero.activity = {kind: 'idle', reason: `Expedition stopped: ${block}`}; return; }
    const carry = a.elapsed - a.total;
    startExpedition(state, hero, entry);
    const next = hero.activity as typeof a | {kind: string};
    if (next.kind === 'expedition') (next as typeof a).elapsed = Math.max(0, carry);
}
