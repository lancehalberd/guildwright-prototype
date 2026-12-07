import {monsters, quests} from './quests';
import type {StoryBeat} from './story';

// Set when an Empty Vessel reaches its level 75 ambition; opens the Heart of the Void.
export const VESSEL_ACHIEVEMENT = 'vessel-ascended';
import type {AbilityAilment, AbilityEffect, DamageType, Element, MonsterDef, QuestDef, QuestRule} from '../engine/types';

// Raid bosses: one boss with a huge life pool, fought by a party of heroes at once, with a queue of
// reserves that step in as heroes fall. Each raid opens once every quest of a campaign tier is
// cleared (and the raid before it has been beaten), runs on a time limit, and goes away for a while
// after each kill. Raids are fought by hand only, so they may drop bespoke uniques (data/uniques.ts).
//
// Scale: a raid boss has its own life and DPS (set in v413 to what they were before the curve switch:
// 1000x its home tier's strongest final rare's life, cut with the time limits, and 2x its DPS). Its
// other stats come from its own definition at its home quest's final encounter. See engine/raids.ts.
// Erosion: every EROSION_EVERY seconds a hero spends fighting a raid boss adds a stack, and each stack
// lowers every defensive layer by EROSION_PER_STACK, adding up to EROSION_CAP. Stacks are the hero's
// and clear when they leave the fight, so a hero rotating in fresh starts at full strength.
export const EROSION_EVERY = 5;
export const EROSION_PER_STACK = 0.04;
export const EROSION_CAP = 0.95;
// Fame: the first kill raises the raid banner a tier (data/trophies.ts), which pays the raid's fame.
// The boss itself pays FAME_STEP of it for every tenth of its life taken in a new best attempt
// (10% to 100%), each step once: 50% more, so 150% in all by the first kill.
export const FAME_STEP = 0.05;
export const FAME_STEPS = 10;
// Gold per kill: this many full runs of the raid's home quest.
export const RAID_GOLD_RUNS = 30;

// A raid-wide ability, on its own timer in seconds (the boss's own kit runs on its attack turns).
export interface RaidAbility {
    name: string
    every: number
    // Seconds into the attempt before the first use. Defaults to `every`.
    first?: number
    // Who it reaches: every fighting hero, the front hero, or the two front heroes.
    targets?: 'all' | 'front' | 'front2'
    // Hit size, as a multiple of one of the boss's normal hits. Missing: no hit.
    damage?: number
    // All of the hit is this type (missing: the boss's own damage types).
    type?: DamageType
    applies?: {ailment: AbilityAilment, amount: number}
    effect?: AbilityEffect
    spell?: boolean
    // Burrow: the boss guards itself for a few turns. Displace: the front and last fighting heroes swap.
    special?: 'burrow' | 'displace'
    // A follow-up that lands `delay` seconds later (Burrow's eruption).
    then?: {delay: number, ability: RaidAbility}
}

export interface RaidDef {
    key: string
    name: string
    // Shown under the name.
    title: string
    // The boss's monster key (its definition is below).
    boss: string
    // The quest whose final encounter sets the boss's power.
    home: string
    // Every one of these quests must be cleared, and `after` (the raid before) beaten.
    unlock: string[]
    after?: string
    // Opens with this achievement instead of quest clears (the Heart of the Void: an Empty Vessel's
    // level 75 ambition, VESSEL_ACHIEVEMENT).
    unlockAchievement?: string
    party: number
    fame: number
    // Seconds of game time per attempt, and away after a kill.
    timeLimit: number
    cooldown: number
    // The boss's life and damage per second (before modifiers and its own abilities' multipliers).
    life: number
    dps: number
    abilities: RaidAbility[]
    // Deep Frenzy: at each share of life in `at` (falling), attack speed rises by `speed`, adding up.
    frenzy?: {at: number[], speed: number}
    // Shifting Storm: every `every` seconds all of its damage turns into the next element.
    storm?: {every: number, cycle: Element[]}
    // Four Locks: area rules by quarter of its life, from full.
    locks?: QuestRule[][]
    // Unique keys it can drop, one per kill at equal odds (none: it drops no unique).
    pool: string[]
    story: {appear: StoryBeat, clear: StoryBeat}
    mapPosition: {x: number, y: number}
}

export const raidList: RaidDef[] = [
    {
        key: 'gloamjaw', name: 'Gloamjaw', title: 'the Deep Burrower', boss: 'gloamjaw', home: 'hollowMines',
        unlock: ['hollowMines'], party: 1, fame: 100, timeLimit: 2 * 60, cooldown: 10 * 60, life: 311600, dps: 173,
        abilities: [
            {name: 'Burrow', every: 25, first: 15, special: 'burrow', effect: 'earth',
                then: {delay: 3, ability: {name: 'Eruption', every: 0, targets: 'front', damage: 2.5, effect: 'earth'}}},
        ],
        frenzy: {at: [0.5, 0.25], speed: 0.15},
        pool: ['gloamfang', 'burrowerCarapace', 'glowwormLantern', 'tunnelerTreads', 'wyrmscaleBand'],
        story: {
            appear: {title: 'Something Stirs Below', text: 'The miners were right: they dug too deep. A blind wyrm as long as a mine shaft has woken in the Hollow Mines, glowing with the same blue light as the lamp from the bridge.\n\nThe passages it bores are too narrow for more than one hero at a time. Send them in one by one, and have others ready to take their place.'},
            clear: {title: 'The Deep Is Quiet', text: 'Gloamjaw thrashes once more and lies still, and the blue light in its scales slowly fades. Deep in its last tunnel your heroes find the source of the glow: a crack in the rock that hums, and smells of storms.'},
        },
        mapPosition: {x: 630, y: 35},
    },
    {
        key: 'maelstrom', name: 'The Maelstrom', title: 'Three Storms in One', boss: 'maelstrom', home: 'thunderheadCrags',
        unlock: ['ashenPeaks', 'sunkenMarsh', 'thunderheadCrags'], after: 'gloamjaw', party: 2, fame: 240, timeLimit: 3 * 60, cooldown: 12 * 60, life: 1959500, dps: 572,
        abilities: [
            {name: 'Chain Lightning', every: 8, first: 5, targets: 'all', damage: 0.7, type: 'lightning', applies: {ailment: 'shock', amount: 0.2}, effect: 'lightning', spell: true},
            {name: 'Frost Breath', every: 12, first: 9, targets: 'all', damage: 0.3, type: 'cold', applies: {ailment: 'chill', amount: 0.25}, effect: 'chill', spell: true},
        ],
        storm: {every: 20, cycle: ['fire', 'cold', 'lightning']},
        pool: ['stormcaller', 'eyeOfTheStorm', 'tempestWraps', 'squallhideCoat', 'thunderheadBuckler'],
        story: {
            appear: {title: 'The Storms Return', text: 'The three storms were stilled, not destroyed. Over the open sea they have found one another, and now a single living tempest of fire, frost and lightning circles the coast.\n\nNo one hero can stand in it for long. Send two at a time.'},
            clear: {title: 'Clear Skies', text: 'The Maelstrom tears itself apart, and for a moment the sea is as flat as glass. In the calm, the way to the Sundered Sanctum stands clearer than ever.'},
        },
        mapPosition: {x: 965, y: 215},
    },
    {
        key: 'riftmaw', name: 'The Riftmaw', title: 'Hunger from the Rift', boss: 'riftmaw', home: 'sunderedRift',
        unlock: ['sunderedRift'], after: 'maelstrom', party: 3, fame: 500, timeLimit: 4 * 60, cooldown: 15 * 60, life: 25903733, dps: 1366,
        abilities: [
            {name: 'Rift Cleave', every: 5, first: 3, targets: 'front2', damage: 0.8, effect: 'slash'},
            {name: 'Displace', every: 15, first: 12, special: 'displace', effect: 'mirror', spell: true},
        ],
        pool: ['riftmawCleaver', 'motecallerRod', 'displacerHood', 'seamOfTheRift', 'riftshardRing'],
        story: {
            appear: {title: 'The Rift Opens Wider', text: 'When your heroes woke the Oracle\'s Glass, something on the other side noticed. A great maw has crawled out of the rift beside the Sanctum, and the rift motes swarm to it.\n\nIt will take three heroes at once to hold it.'},
            clear: {title: 'The Maw Closes', text: 'The Riftmaw collapses back into the tear it came from, and the rift beside the Sanctum shrinks to a thin, quiet seam. Whatever waits beyond the sealed door has lost one of its hounds.'},
        },
        mapPosition: {x: 925, y: 515},
    },
    {
        key: 'lockwarden', name: 'The Lockwarden', title: 'Keeper of the Sealed Door', boss: 'lockwarden', home: 'skyspireAerie',
        unlock: ['amberHive', 'duskgraveNecropolis', 'ironboundFoundry', 'skyspireAerie'], after: 'riftmaw', party: 4, fame: 1000, timeLimit: 5 * 60, cooldown: 20 * 60, life: 120586750, dps: 3266,
        abilities: [
            {name: 'Sweep', every: 10, first: 6, targets: 'all', damage: 0.6, effect: 'smash'},
            {name: 'Lockdown', every: 18, first: 12, targets: 'all', applies: {ailment: 'snare', amount: 0.3}, effect: 'chains', spell: true},
        ],
        locks: [['corrosion'], ['noRecovery'], ['reflect'], ['karma']],
        pool: ['wardenKeyblade', 'lockplate', 'fourfoldSeal', 'gauntletsOfTheLocks', 'doorwardAegis'],
        story: {
            appear: {title: 'The Door\'s Guardian', text: 'With all four keys found, the sealed door at the Sanctum\'s heart has woken its keeper. The Lockwarden carries a shard of each lock, and each one turns the hive\'s acid, the city\'s death, the foundry\'s fury or the storm gods\' judgement on whoever strikes it.\n\nIt takes four heroes at once to face it.'},
            clear: {title: 'The Last Lock', text: 'The Lockwarden falls, and the four shards it carried go dark. Beyond the sealed door, the throne room adrift in the rift is waiting, and so is the one who sits on the throne.'},
        },
        mapPosition: {x: 1370, y: 480},
    },
    {
        key: 'heartOfVoid', name: 'The Heart of the Void', title: 'What Waits Past the Edge', boss: 'heartOfVoid', home: 'shatteredThrone',
        unlock: [], unlockAchievement: VESSEL_ACHIEVEMENT, party: 4, fame: 2000, timeLimit: 10 * 60, cooldown: 30 * 60,
        // About 10x the Lockwarden's life.
        life: 1206000000, dps: 8600,
        abilities: [
            {name: 'Hollow Pulse', every: 12, first: 8, targets: 'all', damage: 0.7, effect: 'shimmer', spell: true},
            {name: 'Unmaking', every: 20, first: 15, targets: 'front', damage: 2.5, applies: {ailment: 'weaken', amount: 0.3}, effect: 'starfall', spell: true},
            {name: 'Pull of Nothing', every: 30, first: 24, targets: 'all', applies: {ailment: 'snare', amount: 0.3}, effect: 'chains', spell: true},
        ],
        frenzy: {at: [0.5, 0.25], speed: 0.2},
        pool: [],
        story: {
            appear: {title: 'The Hollow Heart', text: 'Your Empty Vessel is ready at last. Whatever it was waiting to be filled with has found it, and the cracks in its porcelain shine gold. Somewhere out in the world something answers: a heart, vast and black, beating in a hollow no map has ever shown.\n\nIt has waited a long time for a vessel prepared to reach it. It will take four heroes at once to face it.'},
            clear: {title: 'Beyond the Edge', text: 'The Heart of the Void shudders, and the gold in its cracks floods outward until there is nothing left of it but light. Where it hung, the world has come undone, and the light runs on until it finds your guild: not far from your hall an old stone gate has risen from the grass, and through it lies a land much like this one, young and unclaimed.\n\nYour guild can cross and begin again, carrying all it has learned. Your old world will wait for you, and the gate will always lead back.'},
        },
        mapPosition: {x: 400, y: 485},
    },
];

export const raids: Record<string, RaidDef> = Object.fromEntries(raidList.map(r => [r.key, r]));

// The bosses. Life and damage here are ignored (each raid sets its boss's own life and DPS);
// the rest is their own.
const bossList: MonsterDef[] = [
    {key: 'gloamjaw', name: 'Gloamjaw', hp: 1, damage: 1, attacksPerSecond: 0.8, armor: 2, evasion: 0.6, accuracy: 1.1, damageTypes: {physical: 0.6, cold: 0.4}, resist: {cold: 0.4, fire: -0.2},
        abilities: [{name: 'Rock Spit', every: 4, damage: 0.7, applies: {ailment: 'weaken', amount: 0.2}, effect: 'throw'}, {name: 'Glowbite', types: ['cold'], every: 3, effect: 'ice'}], basics: ['bite', 'slam']},
    {key: 'maelstrom', name: 'The Maelstrom', hp: 1, damage: 1, attacksPerSecond: 1.2, armor: 1.5, evasion: 1.4, accuracy: 1.4, damageTypes: {fire: 0.34, cold: 0.33, lightning: 0.33}, resist: {fire: 0.3, cold: 0.3, lightning: 0.3},
        abilities: [{name: 'Gale Slam', every: 4, damage: 1.3, effect: 'gust'}], basics: ['bolt', 'touch']},
    {key: 'riftmaw', name: 'The Riftmaw', hp: 1, damage: 1, attacksPerSecond: 1, armor: 3, evasion: 1, accuracy: 1.3, damageTypes: {physical: 0.55, fire: 0.15, cold: 0.15, lightning: 0.15}, resist: {fire: 0.4, cold: 0.4, lightning: 0.4},
        abilities: [{name: 'Maw Crush', every: 4, damage: 1.5, accuracy: 0.8, effect: 'bite'}, {name: 'Rift Bolt', types: ['fire', 'cold', 'lightning'], every: 3, spell: true, effect: 'prism'}], basics: ['bite', 'slash'],
        summon: {at: [0.75, 0.5, 0.25], monster: 'riftMote', count: 2, name: 'Spawn Motes', hp: 8}},
    {key: 'lockwarden', name: 'The Lockwarden', hp: 1, damage: 1, attacksPerSecond: 1, armor: 4, evasion: 1.2, accuracy: 1.6, damageTypes: {physical: 0.5, fire: 0.2, cold: 0.15, lightning: 0.15}, resist: {fire: 0.45, cold: 0.45, lightning: 0.45},
        abilities: [{name: 'Key Strike', every: 4, damage: 1.5, effect: 'slash'}, {name: 'Seal Burst', types: ['fire', 'cold', 'lightning'], every: 3, spell: true, effect: 'starfall'}], basics: ['slash', 'smash']},
    {key: 'heartOfVoid', name: 'The Heart of the Void', hp: 1, damage: 1, attacksPerSecond: 1, armor: 4, evasion: 1.4, accuracy: 1.8, damageTypes: {physical: 0.25, fire: 0.25, cold: 0.25, lightning: 0.25}, resist: {fire: 0.5, cold: 0.5, lightning: 0.5},
        abilities: [{name: 'Void Grasp', every: 4, damage: 1.5, applies: {ailment: 'blind', amount: 0.2}, effect: 'drain'}, {name: 'Starless Bolt', types: ['fire', 'cold', 'lightning'], every: 3, spell: true, effect: 'prism'}], basics: ['touch', 'slam']},
];
for (const m of bossList) monsters[m.key] = m;

export const RAID_PREFIX = 'raid-';
export const raidQuestKey = (raid: string) => RAID_PREFIX + raid;
export function raidOfQuest(questKey: string | undefined): RaidDef | undefined {
    return questKey?.startsWith(RAID_PREFIX) ? raids[questKey.slice(RAID_PREFIX.length)] : undefined;
}

// Each raid has a stand-in quest, so the combat code (which looks fights up by quest) works on it:
// the home quest's encounters for power and ailment thresholds, and nothing else. It is never on the
// quest list, can't be assigned, and has no pools or modifiers.
for (const r of raidList) {
    const home = quests[r.home];
    const quest: QuestDef = {...home, key: raidQuestKey(r.key), name: r.name, description: r.title, rules: undefined, portal: undefined, entryFee: 0, fameToUnlock: 0,
        unlockAchievement: 'raid-never', fameForFirstClear: 0, travelSeconds: 0, pools: {C: [], U: [], R: [], M: []}, modifiers: [], boss: undefined, endless: undefined,
        mapPosition: r.mapPosition, raid: r.key};
    quests[quest.key] = quest;
}

// Shifting Storm's element of the moment, per raid (set by engine/raids.ts each tick).
export const raidStorm: Record<string, Element | undefined> = {};
