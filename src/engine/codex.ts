// Codex discovery: what the guild has seen and learned. Most of it comes from records the save
// already keeps (materials found, pool entries revealed, encounters reached, uniques found, quest
// and raid progress); classes met and monsters defeated have their own lists in state.codex, filled
// in from older saves on the first sync.
import {classes, monsters, questOrder, quests} from '../data/quests';
import {raidList} from '../data/raids';
import type {GameState, QuestDef} from './types';
import {getQuestProgress, isQuestCleared, isQuestUnlocked} from './state';

export type Discovery = 'unknown' | 'seen' | 'known';

function codex(state: GameState) {
    const c = state.codex ??= {};
    c.classes ??= [];
    c.heroes ??= [];
    c.defeated ??= [];
    c.viewed ??= {};
    return c as Required<NonNullable<GameState['codex']>>;
}
function addTo(list: string[], key: string) { if (!list.includes(key)) list.push(key); }

// Records what's in view now: heroes and applicants' classes, and monsters already beaten in saves
// from before the codex (each encounter an adventurer got past, and every encounter of a cleared quest).
export function syncCodex(state: GameState) {
    const c = codex(state);
    for (const a of state.adventurers) { addTo(c.classes, a.classKey); addTo(c.heroes, a.classKey); }
    for (const l of state.legends ?? []) { addTo(c.classes, l.classKey); addTo(c.heroes, l.classKey); }
    for (const app of state.applicants ?? []) addTo(c.classes, app.classKey);
    // Filled again at version 2: before v405 a hero's own killing blow wasn't recorded, so most
    // monsters stayed unknown however often they were beaten.
    if ((c.fillVersion ?? 0) < 2) {
        c.fillVersion = 2;
        for (const key of questOrder) {
            const quest = quests[key];
            const progress = getQuestProgress(state, key);
            quest.encounters.forEach((e, i) => {
                if (encounterBeaten(state, quest, i)) for (const m of e.monsters) addTo(c.defeated, m);
            });
            const beatBoss = [...state.adventurers, ...(state.legends ?? [])].some(a => a.records?.bosses?.includes(key));
            if (progress.bossFought && quest.boss && beatBoss) addTo(c.defeated, quest.boss.monster);
        }
        for (const r of raidList) if ((state.raids?.[r.key]?.kills ?? 0) > 0) addTo(c.defeated, r.boss);
    }
}

export function noteDefeated(state: GameState, keys: string[]) {
    const c = codex(state);
    for (const k of keys) addTo(c.defeated, k);
}

function encounterBeaten(state: GameState, quest: QuestDef, i: number): boolean {
    const progress = getQuestProgress(state, quest.key);
    return progress.seen.includes(i + 1) || (i === quest.encounters.length - 1 && progress.fullClears > 0);
}

// Where a monster turns up: quests whose encounters list it, raids it leads, bosses that summon it.
export function monsterHomes(key: string): {quests: string[], raids: string[], summoners: string[]} {
    const out = {quests: [] as string[], raids: [] as string[], summoners: [] as string[]};
    for (const q of questOrder) {
        const quest = quests[q];
        const rite = quest.modifiers.find(m => m.rite)?.rite;
        if (quest.encounters.some(e => e.monsters.includes(key)) || quest.boss?.monster === key || rite?.boss === key) out.quests.push(q);
    }
    for (const r of raidList) if (r.boss === key) out.raids.push(r.key);
    for (const m of Object.values(monsters)) {
        if (m.summon?.monster === key || m.shatter?.shard === key) out.summoners.push(m.key);
    }
    return out;
}

export function classStatus(state: GameState, key: string): Discovery {
    const c = codex(state);
    if (c.heroes.includes(key)) return 'known';
    if (c.classes.includes(key) || classes[key]?.tier === 0) return 'seen';
    return 'unknown';
}

export function monsterStatus(state: GameState, key: string): Discovery {
    if (codex(state).defeated.includes(key)) return 'known';
    if (raidList.some(r => r.boss === key && (state.raids?.[r.key]?.kills ?? 0) > 0)) return 'known';
    for (const q of questOrder) {
        const quest = quests[q];
        const progress = getQuestProgress(state, q);
        if (quest.encounters.some((e, i) => e.monsters.includes(key) && progress.seen.includes(i))) return 'seen';
        if (quest.boss?.monster === key && progress.bossFought) return 'seen';
        const rite = quest.modifiers.find(m => m.rite)?.rite;
        if (rite?.boss === key && isQuestCleared(state, q)) return 'seen';
    }
    for (const r of raidList) if (r.boss === key && isRaidOpen(state, r.key)) return 'seen';
    // Summoned and shard monsters show once whatever calls them is known.
    const {summoners} = monsterHomes(key);
    if (summoners.some(s => monsterStatus(state, s) !== 'unknown')) return 'seen';
    return 'unknown';
}

function isRaidOpen(state: GameState, key: string): boolean {
    const def = raidList.find(r => r.key === key)!;
    return def.unlock.every(q => state.achievements.includes('clear-' + q) || isQuestCleared(state, q)) && (!def.after || (state.raids?.[def.after]?.kills ?? 0) > 0);
}
export function raidStatus(state: GameState, key: string): Discovery {
    if ((state.raids?.[key]?.kills ?? 0) > 0) return 'known';
    return isRaidOpen(state, key) ? 'seen' : 'unknown';
}

// Found in this world or any other (engine/worlds.ts): for what the player knows, not what they own.
export function materialFound(state: GameState, key: string): boolean {
    return (state.obtained[key] ?? 0) > 0 || !!state.knownMaterials?.includes(key);
}

// Held without being found (peddler, salvage): its uses show, but not its sources.
export function materialHeld(state: GameState, key: string): boolean {
    return materialFound(state, key) || !!state.heldMaterials?.includes(key) || (state.materials[key] ?? 0) > 0;
}
export function noteHeld(state: GameState, key: string) {
    if (!materialFound(state, key) && !state.heldMaterials?.includes(key)) (state.heldMaterials ??= []).push(key);
}

export function materialStatus(state: GameState, key: string): Discovery {
    if (materialHeld(state, key)) return 'known';
    for (const q of questOrder) {
        const r = getQuestProgress(state, q).revealed;
        if (Object.values(r).some(list => list.includes(key))) return 'seen';
    }
    return 'unknown';
}

export function uniqueStatus(state: GameState, key: string): Discovery {
    return (state.uniquesFound ?? []).includes(key) ? 'known' : 'unknown';
}

export function questStatus(state: GameState, key: string): Discovery {
    if (isQuestCleared(state, key)) return 'known';
    return isQuestUnlocked(state, key) ? 'seen' : 'unknown';
}

// Dev unlock: every class, monster and boss counts as found.
export function revealCodex(state: GameState) {
    const c = codex(state);
    for (const k of Object.keys(classes)) { addTo(c.classes, k); addTo(c.heroes, k); }
    for (const k of Object.keys(monsters)) addTo(c.defeated, k);
}
