// The prestige of the world being played (engine/worlds.ts applyWorld sets it). Kept here, with no
// imports, so combat code can read it without a state in hand.
let current = 0;
export function setWorldPrestige(prestige: number) {
    current = prestige;
}
export function currentPrestige(): number {
    return current;
}
// Harder monsters per prestige (Chris, v429): main quests +10% life and damage per campaign tier
// (Bramble Road 10% ... Shattered Throne 60%), raid bosses +15% per raid in order (15% ... 75%).
export const QUEST_PRESTIGE_STEP = 0.1;
export const RAID_PRESTIGE_STEP = 0.15;
export function questPrestigeScale(tier: number, prestige = current): number {
    return 1 + QUEST_PRESTIGE_STEP * (tier + 1) * prestige;
}
export function raidPrestigeScale(raidOrder: number, prestige = current): number {
    return 1 + RAID_PRESTIGE_STEP * (raidOrder + 1) * prestige;
}
