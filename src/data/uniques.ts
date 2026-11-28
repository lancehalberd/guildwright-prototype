import type {ItemTypeKey, StatKey, StatValues} from '../engine/types';

// Bespoke uniques: hand-made items that live with crafted items. Each has fixed stats, stats rolled
// once within a range when it drops (kept on the item), and decoration slots filled at drop time
// with decorations the merchant could put on that item type at the unique's tier. They have no
// recipe yet, so their power (level requirement and decoration tier) is set here. Only raid bosses
// drop them, and raids are never automated. Numbers sit around the best merchant roll of the same
// type and power (scripts/raidCalibrate.ts), with the rolled stats ranging from good to great.
export interface UniqueDef {
    key: string
    name: string
    itemType: ItemTypeKey
    power: number
    // A line of flavor for the tooltip.
    lore: string
    stats: StatValues
    rolls: Partial<Record<StatKey, [number, number]>>
    decorations: number
    // The raid that drops it.
    raid: string
}

const list: UniqueDef[] = [
    // Raid 1: Gloamjaw, the Deep Burrower (P6).
    {key: 'gloamfang', name: 'Gloamfang', itemType: 'dagger', power: 6, raid: 'gloamjaw', decorations: 1,
        lore: 'A shed fang, still faintly glowing blue.',
        stats: {accuracy: 70, coldDamage: 20}, rolls: {physicalDamage: [60, 80], critMultiplier: [0.25, 0.4]}},
    {key: 'burrowerCarapace', name: 'Burrower\'s Carapace', itemType: 'bodyArmor', power: 6, raid: 'gloamjaw', decorations: 1,
        lore: 'Scales that turned a miner\'s pick for a hundred years.',
        stats: {maxHealth: 50, coldResist: 0.3}, rolls: {armor: [70, 95], increasedMaxHealth: [0.12, 0.2]}},
    {key: 'glowwormLantern', name: 'Glowworm Lantern', itemType: 'amulet', power: 6, raid: 'gloamjaw', decorations: 0,
        lore: 'The same blue light that came up from the deep shafts.',
        stats: {lifeRegen: 14, accuracy: 120, increasedElementalDamage: 0.2}, rolls: {increasedDamage: [0.18, 0.28]}},
    {key: 'tunnelerTreads', name: 'Tunneler\'s Treads', itemType: 'boots', power: 6, raid: 'gloamjaw', decorations: 1,
        lore: 'Soft soles for loose stone and sudden falls.',
        stats: {maxHealth: 50}, rolls: {evasion: [40, 60], attackSpeed: [0.15, 0.26]}},
    {key: 'wyrmscaleBand', name: 'Wyrmscale Band', itemType: 'ring', power: 6, raid: 'gloamjaw', decorations: 0,
        lore: 'Cold to the touch, however long it is worn.',
        stats: {coldDamage: 14, maxHealth: 80}, rolls: {coldResist: [0.3, 0.45], chillChance: [0.1, 0.18]}},

    // Raid 2: The Maelstrom (P8).
    {key: 'stormcaller', name: 'Stormcaller', itemType: 'staff', power: 8, raid: 'maelstrom', decorations: 2,
        lore: 'Fire, frost and lightning, wound into one length of driftwood.',
        stats: {increasedElementalDamage: 1, int: 40}, rolls: {fireDamage: [30, 45], coldDamage: [35, 50], lightningDamage: [50, 70]}},
    {key: 'eyeOfTheStorm', name: 'Eye of the Storm', itemType: 'amulet', power: 8, raid: 'maelstrom', decorations: 0,
        lore: 'In its glass, the weather is always calm.',
        stats: {shockChance: 0.12, maxHealth: 60}, rolls: {fireResist: [0.2, 0.32], coldResist: [0.2, 0.32], lightningResist: [0.2, 0.32]}},
    {key: 'tempestWraps', name: 'Tempest Wraps', itemType: 'gloves', power: 8, raid: 'maelstrom', decorations: 1,
        lore: 'They crackle whenever the wearer moves fast.',
        stats: {lightningResist: 0.4, evasion: 30}, rolls: {attackSpeed: [0.14, 0.22], lightningDamage: [20, 35]}},
    {key: 'squallhideCoat', name: 'Squallhide Coat', itemType: 'bodyArmor', power: 8, raid: 'maelstrom', decorations: 1,
        lore: 'The wind slides off it, and so do most blades.',
        stats: {coldResist: 0.45}, rolls: {ward: [40, 60], evasion: [55, 80]}},
    {key: 'thunderheadBuckler', name: 'Thunderhead Buckler', itemType: 'shield', power: 8, raid: 'maelstrom', decorations: 1,
        lore: 'Every blow it stops rumbles like distant thunder.',
        stats: {wardOnBlock: 50, lightningResist: 0.4, armor: 60}, rolls: {blockChance: [0.35, 0.45]}},

    // Raid 3: The Riftmaw (P11).
    {key: 'riftmawCleaver', name: 'Riftmaw Cleaver', itemType: 'greatsword', power: 11, raid: 'riftmaw', decorations: 2,
        lore: 'Cut from the jaw itself. The edge hums with stolen lightning.',
        stats: {physicalToLightning: 0.4, critMultiplier: 1.2}, rolls: {physicalDamage: [340, 420], critChance: [1.8, 2.6]}},
    {key: 'motecallerRod', name: 'Motecaller Rod', itemType: 'wand', power: 11, raid: 'riftmaw', decorations: 1,
        lore: 'Rift motes drift toward it like moths to a flame.',
        stats: {int: 30, attackSpeed: 0.4}, rolls: {lightningDamage: [60, 90], shockChance: [0.15, 0.25]}},
    {key: 'displacerHood', name: 'Displacer\'s Hood', itemType: 'helmet', power: 11, raid: 'riftmaw', decorations: 1,
        lore: 'The wearer always seems to stand a step to the left of where they are.',
        stats: {dodgeChance: 0.05, maxHealth: 300}, rolls: {evasion: [110, 140]}},
    {key: 'seamOfTheRift', name: 'Seam of the Rift', itemType: 'belt', power: 11, raid: 'riftmaw', decorations: 1,
        lore: 'A strip of torn sky, stitched shut.',
        stats: {ward: 40}, rolls: {maxHealth: [500, 700], hpLostAsWard: [0.15, 0.25]}},
    {key: 'riftshardRing', name: 'Riftshard Ring', itemType: 'ring', power: 11, raid: 'riftmaw', decorations: 0,
        lore: 'A sliver of the rift, set in plain silver.',
        stats: {accuracy: 150}, rolls: {critChance: [0.7, 1.1], critMultiplier: [0.5, 0.8]}},

    // Raid 4: The Lockwarden (P14).
    {key: 'wardenKeyblade', name: 'Warden\'s Keyblade', itemType: 'sword', power: 14, raid: 'lockwarden', decorations: 2,
        lore: 'It was made to open one door, and to keep it shut against everyone else.',
        stats: {moreDamage: 0.08, attackSpeed: 0.5, critChance: 1.2}, rolls: {physicalDamage: [300, 360], accuracy: [100, 140]}},
    {key: 'lockplate', name: 'Lockplate', itemType: 'bodyArmor', power: 14, raid: 'lockwarden', decorations: 2,
        lore: 'Four keyholes are worked into the breastplate. None of them open it.',
        stats: {lessDamageTaken: 0.04}, rolls: {armor: [220, 270], maxHealth: [400, 520]}},
    {key: 'fourfoldSeal', name: 'Fourfold Seal', itemType: 'amulet', power: 14, raid: 'lockwarden', decorations: 1,
        lore: 'Amber, bone, iron and cloud, pressed into one wax seal.',
        stats: {}, rolls: {str: [25, 40], dex: [25, 40], int: [25, 40], fireResist: [0.2, 0.3], coldResist: [0.2, 0.3], lightningResist: [0.2, 0.3]}},
    {key: 'gauntletsOfTheLocks', name: 'Gauntlets of the Locks', itemType: 'gloves', power: 14, raid: 'lockwarden', decorations: 1,
        lore: 'The Lockwarden\'s grip, which never let go of a key.',
        stats: {lifeOnHit: 40}, rolls: {attackSpeed: [0.12, 0.2], armor: [140, 180]}},
    {key: 'doorwardAegis', name: 'Doorward Aegis', itemType: 'shield', power: 14, raid: 'lockwarden', decorations: 1,
        lore: 'A slab of the sealed door, carried as a shield.',
        stats: {maxBlockChance: 0.05, armor: 150}, rolls: {blockChance: [0.45, 0.55], wardOnBlock: [80, 120]}},
];

export const uniques: Record<string, UniqueDef> = Object.fromEntries(list.map(u => [u.key, u]));
export const uniqueList = list;
