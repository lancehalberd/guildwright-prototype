// How hard the world being played is: the Divinity points spent on it (engine/worlds.ts applyWorld
// sets it). Kept here, with no imports, so combat code can read it without a state in hand.
let current = 0;
export function setWorldPrestige(pointsSpent: number) {
    current = pointsSpent;
}
export function currentPrestige(): number {
    return current;
}
// Harder monsters per Divinity point spent on the world (Chris, v4xx): main quests +2% life and
// damage per point per campaign tier (Bramble Road 2% ... Shattered Throne 12%), raid bosses +3% per
// point per raid in order (3% ... 15%).
export const QUEST_PRESTIGE_STEP = 0.02;
export const RAID_PRESTIGE_STEP = 0.03;
export function questPrestigeScale(tier: number, points = current): number {
    return 1 + QUEST_PRESTIGE_STEP * (tier + 1) * points;
}
export function raidPrestigeScale(raidOrder: number, points = current): number {
    return 1 + RAID_PRESTIGE_STEP * (raidOrder + 1) * points;
}
