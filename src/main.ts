import './style.css';
import {getMusicVolume, getSfxVolume, isMusicOn, isMuted, isSfxOn, setMusicOn, setMusicScene, setMusicVolume, setMuted, setSfxOn, setSfxVolume, startMusic} from './ui/music';
import {isPremium, materialOrder, premiumBonus, requireMaterial} from './data/materials';
import {applyWorld, divinityBudget, restartWorld, switchWorld, worldGateShown, worldIndex} from './engine/worlds';
import {worldDivinity, type WorldAlloc} from './engine/divinity';
import {resetGateDraft, setRunLauncher, showItemCard, setWorldRestarter, setWorldSwitcher} from './ui/panels';
import {createRaidRun, resumeRun, startQuestRun} from './action/run';
import {classes, endlessKey, questHiddenOnMap, questOrder, questShape, quests, unlockKeys, unlockMet, unlockQuestNames} from './data/quests';
import {devDrop, devPremiumDrop, getAutoRecoverBudget, getRecoverCost, recoverInstantly, drainCombatEvents, drainPortalEvents, pendingExtraFight, drainContractEvents, drainDropEvents, hasPendingCombatEvents, setLeaveGate, tick, TICK_SECONDS} from './engine/runner';
import {ensureGuildContracts, ensurePersonalContract} from './engine/contracts';
import {CombatView, setCombatSpeed, timeScale, VICTORY_BANNER_AT} from './ui/combatView';
import {closePreview, openPreview, previewOpen} from './ui/preview';
import {openAudioLab} from './ui/audioLab';
import {backgroundUrl} from './ui/backgrounds';
import {clearSave, exportSave, importSave, loadGame, saveGame} from './engine/save';
import {addMaterial, checkProgress, isDebugMode, nextExpansion, createNewGame, setDebugMode, getQuestProgress, isModifierUnlocked, isQuestCleared, isQuestUnlocked} from './engine/state';
import {getCachedStats, invalidateStats, levelCap, totalXpForLevel} from './engine/stats';
import type {Adventurer, GameState, QuestDef, RaidAttempt, Tier} from './engine/types';
import {adoptHandlers, fontZoomFix, h, shortNumber, svg, type Listened} from './ui/dom';
import {heroPortrait} from './ui/portraits';
import {exportBuild} from './engine/buildExport';
import {classIcon, materialIcon} from './ui/icons';
import {renderMaterialDetail} from './ui/materialDetail';
import {trophies, trophyList, trophyTierName} from './data/trophies';
import {questStory} from './data/story';
import {raidList, raidOfQuest, raidQuestKey, raids, VESSEL_ACHIEVEMENT} from './data/raids';
import {drainRaidEvents, heroRaid, raidNow, raidState, type RaidEvent, raidBoss, raidReady, raidSecondsAway, raidSecondsLeft, raidUnlocked} from './engine/raids';
import {salvageLevel, salvageVisible} from './engine/salvage';
import {BENCH_PRICE, hasBench, setHoldLevelRestock, shopStock} from './engine/shop';
import {portalSecondsLeft} from './engine/portal';
import {peddlerHere, peddlerUnlocked, unseenOffers, updatePeddler} from './engine/peddler';
import {installTextures} from './ui/textures';
import {guildHallSizes} from './ui/guildSizes';
import {decoUrl, GROUND, mapGroundUrl, MOUNTAINS, BUSHES, ROCKS, SEA_X, siteArtUrl, SMALL, TREES} from './ui/mapArt';
import {openCodex} from './ui/codex';
import {arenaBossRoom, arenaOpen, arenaRaidVictory, arenaPlaying, pauseArena, arenaRaid, arenaRun, arenaRunOpen, arenaTakeOver, arenaWatch, dropArena, openArena, setArenaShown, setShowHitboxes, showHitboxes} from './ui/arena';
import {revealCodex, syncCodex} from './engine/codex';
import {activityText, clearFlag, currentRoom, heroCleared, clock, contractsOpen, selectHero, openGuildSection, renderBenchCompare, renderBenchPanel, renderGearPanel, renderPanel, renderPickerPanel, renderRecapPanel, renderRunPanel, renderRunStrip, renderStarterPick, type Ctx, type UiState} from './ui/panels';

const glyphs = {
    guild: '<svg viewBox="0 0 32 32"><path d="M5 15 16 6l11 9"/><path d="M8 13v13h16V13"/><path d="M13 26v-7h6v7"/><path d="M16 6V2l5 1.5L16 5"/></svg>',
    bench: '<svg viewBox="0 0 32 32"><path d="M4 11h17c0 4 3 5 7 5v3H19l-2 3h3v4H8v-4h3l-2-3H4z"/></svg>',
    quest: '<svg viewBox="0 0 32 32"><path d="M8 29V4"/><path d="M8 5h16l-4 5 4 5H8"/></svg>',
    salvage: '<svg viewBox="0 0 32 32"><path d="M5 27 17 15"/><path d="M14 10l7-6 7 7-6 7z"/><path d="M6 8h6M9 5v6"/></svg>',
    // The merchant's HUD button: a $ (the shopfront read too much like the guild hall's).
    shop: '<svg viewBox="0 0 32 32"><path d="M21.5 10c-1-1.8-3-2.8-5.5-2.8-3.2 0-5.4 1.6-5.4 4.1 0 2.6 2.6 3.4 5.4 4.1s5.4 1.6 5.4 4.3c0 2.6-2.3 4.3-5.4 4.3-2.6 0-4.8-1.1-5.9-3"/><path d="M16 4v24"/></svg>',
    merchant: '<svg viewBox="0 0 32 32"><path d="M5 13h22l-2-6H7z"/><path d="M7 13v13h18V13"/><path d="M13 26v-7h6v7"/><path d="M5 13c0 2 2 3 4 3s4-1 4-3c0 2 2 3 3 3s3-1 3-3c0 2 2 3 4 3s4-1 4-3"/></svg>',
    peddler: '<svg viewBox="0 0 32 32"><path d="M4 22h18l3-9H8"/><path d="M8 13 6 7H3"/><circle cx="9" cy="26" r="2"/><circle cx="20" cy="26" r="2"/><path d="M12 13l3-5 3 5"/></svg>',
    map: '<svg viewBox="0 0 32 32"><path d="M4 8l7-3 10 3 7-3v19l-7 3-10-3-7 3z"/><path d="M11 5v19M21 8v19"/></svg>',
    battle: '<svg viewBox="0 0 32 32"><path d="M5 5l15 15M27 5 12 20"/><path d="M17 23l6-6M9 17l6 6"/><path d="M21 21l5 5M11 21l-5 5"/></svg>',
    raid: '<svg viewBox="0 0 32 32"><path d="M9 6c-3 3-4 8-2 12l3 3v5h12v-5l3-3c2-4 1-9-2-12"/><path d="M9 6l3 5M23 6l-3 5"/><circle cx="12.5" cy="16" r="2"/><circle cx="19.5" cy="16" r="2"/><path d="M14 26v-3M18 26v-3"/></svg>',
    codex: '<svg viewBox="0 0 32 32"><path d="M16 8c-3-2-7-3-11-2v19c4-1 8 0 11 2 3-2 7-3 11-2V6c-4-1-8 0-11 2z"/><path d="M16 8v19"/></svg>',
    lock: '<svg viewBox="0 0 32 32"><rect x="8" y="14" width="16" height="13" rx="2"/><path d="M11 14v-4a5 5 0 0 1 10 0v4"/></svg>',
};
// Each area's badge: a glyph and a color, so the map reads at a glance. Unknown areas fall back to a flag.
const questLooks: Record<string, {color: string, glyph: string}> = {
    brambleRoad: {color: '#4f8a3a', glyph: '<svg viewBox="0 0 32 32"><path d="M16 29V17"/><path d="M16 4c-6 0-9 4-9 8 0 3 3 6 9 6s9-3 9-6c0-4-3-8-9-8z"/><path d="M12 22l4-3 4 3"/></svg>'},
    hollowMines: {color: '#7b6650', glyph: '<svg viewBox="0 0 32 32"><path d="M8 27 21 14"/><path d="M6 11c7-6 15-5 20 2-6-3-11-3-15 1z"/></svg>'},
    ashenPeaks: {color: '#c2532c', glyph: '<svg viewBox="0 0 32 32"><path d="M3 27 12 13h8l9 14z"/><path d="M12 13l2 3 2-2 2 2 2-3"/><path d="M14 9c-1-2 0-4 2-5M18 9c1-2 3-3 5-3"/></svg>'},
    sunkenMarsh: {color: '#3d7f70', glyph: '<svg viewBox="0 0 32 32"><path d="M4 25c3-2 5-2 8 0s5 2 8 0 5-2 8 0"/><path d="M10 21V10M16 21V6M22 21V12"/><path d="M16 6c-2 1-2 5 0 6 2-1 2-5 0-6z"/></svg>'},
    thunderheadCrags: {color: '#356fb5', glyph: '<svg viewBox="0 0 32 32"><path d="M19 3 9 17h7l-3 12 10-15h-7z"/></svg>'},
    sunderedRift: {color: '#7a55b8', glyph: '<svg viewBox="0 0 32 32"><path d="M16 3l8 9-8 17-8-17z"/><path d="M8 12h16M13 12l3-9 3 9-3 17z"/></svg>'},
    amberHive: {color: '#cf8f22', glyph: '<svg viewBox="0 0 32 32"><path d="M16 4l5 3v6l-5 3-5-3V7z"/><path d="M10 15l5 3v6l-5 3-5-3v-6z"/><path d="M22 15l5 3v6l-5 3-5-3v-6z"/></svg>'},
    duskgraveNecropolis: {color: '#565c7c', glyph: '<svg viewBox="0 0 32 32"><path d="M9 27V13a7 7 0 0 1 14 0v14z"/><path d="M16 13v9M12.5 16.5h7"/><path d="M5 27h22"/></svg>'},
    ironboundFoundry: {color: '#97632b', glyph: '<svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="4"/><circle cx="16" cy="16" r="9"/><path d="M16 3v4M16 25v4M3 16h4M25 16h4M6.8 6.8l2.8 2.8M22.4 22.4l2.8 2.8M6.8 25.2l2.8-2.8M22.4 9.6l2.8-2.8"/></svg>'},
    skyspireAerie: {color: '#3c97bf', glyph: '<svg viewBox="0 0 32 32"><path d="M25 4C13 6 7 14 7 28"/><path d="M25 4c-1 9-7 15-15 17"/><path d="M13 17l7-1M11 22l6-1M16 12l6-1"/></svg>'},
    shatteredThrone: {color: '#a5345a', glyph: '<svg viewBox="0 0 32 32"><path d="M6 24 4 10l7 6 5-9 5 9 7-6-2 14z"/><path d="M6 28h20"/></svg>'},
};
const siteColors = {guild: '#8a5a12', bench: '#7a4f2a', merchant: '#2f7d4f', salvage: '#6a6f78', peddler: '#9a6b2e'};

// The map is a fixed canvas, in pixels, that the player can drag around inside the map area.
installTextures();
const MAP_W = 1300, MAP_H = 720;
const sites = {
    guild: {x: 125, y: 180},
    bench: {x: 265, y: 310},
    merchant: {x: 220, y: 20},
    salvage: {x: 110, y: 395},
    // The travelling peddler stops between Bramble Road and the tier 2 areas.
    peddler: {x: 465, y: 260},
    // Worlds (prestige): the world gate, west of the guild hall in every world.
    worlds: {x: -40, y: 175},
};
// Areas still to come, shown only with the layout preview (Dev menu): tier 4, the four tier 5
// areas around the final one, and room for more guild buildings.
const futureSites: {key: string, name: string, sub: string, x: number, y: number}[] = [
    {key: 'g1', name: 'Guild building', sub: 'Reserved', x: -55, y: 270},
    {key: 'g2', name: 'Guild building', sub: 'Reserved', x: -10, y: 80},
];
// Roads between map points. Future roads only show with the preview.
// [from, to, future road (shown only with the preview), how far it bends to one side (default:
// alternating ±0.12)]. Laid out with the Dev menu's map layout editor.
const roads: [string, string, boolean?, number?][] = [
    ['guild', 'bench', false, -0.12], ['guild', 'brambleRoad', false, -0.12], ['brambleRoad', 'hollowMines', false, 0.12], ['hollowMines', 'ashenPeaks', false, 0],
    ['hollowMines', 'sunkenMarsh', false, 0.12], ['hollowMines', 'thunderheadCrags', false, -0.3], ['ashenPeaks', 'sunderedRift', false, 0.06], ['sunkenMarsh', 'sunderedRift', false, -0.12],
    ['thunderheadCrags', 'sunderedRift', false, -0.2], ['sunderedRift', 'amberHive', false, -0.12], ['sunderedRift', 'duskgraveNecropolis', false, -0.06], ['sunderedRift', 'ironboundFoundry', false, -0.12],
    ['sunderedRift', 'skyspireAerie', false, 0.12], ['sunderedRift', 'shatteredThrone', false, -0.12], ['merchant', 'brambleRoad', false, 0.12], ['g1', 'guild', true, 0.12],
    ['g2', 'guild', true, 0.12], ['salvage', 'bench', false, 0.12],
];
let showFuture = false;

let state: GameState = loadGame();
applyWorld(state);
let speed = 1;
// Light, dark, or following the device. Kept with the view in this browser.
type Theme = 'auto' | 'light' | 'dark';
let theme: Theme = 'auto';
function applyTheme() {
    if (theme === 'auto') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
}
const themeIcons: Record<Theme, string> = {
    auto: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/></svg>',
    light: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/></svg>',
    dark: '<svg viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/></svg>',
};
const soundIcons = {
    on: '<svg viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>',
    off: '<svg viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9l5 6M22 9l-5 6"/></svg>',
};
let devOpen = false;
// Debug mode is a dev setting kept on this device, not in the save.
try { setDebugMode(localStorage.getItem('gw-debug') === '1'); } catch { /* private mode */ }
// Motion preference, kept per browser apart from the save (Chris, v410). Full is the default even
// when the device asks for reduced motion: players met with that Windows setting on didn't know it
// was. Reduced keeps the floating numbers drifting gently and stops lunges, shakes and pulses.
type MotionPref = 'full' | 'reduced' | 'device';
const MOTION_KEY = 'guildwright-motion';
const deviceReducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let motionPref: MotionPref = (() => { try { const v = localStorage.getItem(MOTION_KEY); return v === 'reduced' || v === 'device' ? v : 'full'; } catch { return 'full'; } })();
const reducedMotion = () => motionPref === 'reduced' || (motionPref === 'device' && deviceReducedMotion.matches);
function applyMotion() { document.body.classList.toggle('reduce-motion', reducedMotion()); }
applyMotion();
startMusic();
deviceReducedMotion.addEventListener('change', applyMotion);
function setMotionPref(pref: MotionPref) {
    motionPref = pref;
    try { if (pref === 'full') localStorage.removeItem(MOTION_KEY); else localStorage.setItem(MOTION_KEY, pref); } catch { /* not kept */ }
    applyMotion();
}
const motionLabel: Record<MotionPref, string> = {full: 'Full', reduced: 'Reduced', device: 'Follow device'};
let toastTimer = 0;
// The UI as a new player first sees it. Reset save goes back to this (only the theme is kept).
function freshUi(): UiState {
    return {
        panel: null,
        benchOpen: false,
        picker: null,
        runPanel: null,
        view: 'map',
        selectedSlot: null,
        selectedEncounter: {},
        bench: {itemType: 'sword', base: [], decorations: []},
        materialDetail: null,
        // On for new players; a saved view keeps the player's choice.
        hideTooHigh: true,
    };
}
const ui: UiState = freshUi();

const ctx: Ctx = {
    get state() { return state; },
    ui,
    refresh: () => { renderAll(); },
    toast: showToast,
};

const app = document.getElementById('app')!;
const hud = h('header', {class: 'hud'});
const map = h('main', {class: 'map'});
const world = h('div', {class: 'world'});
const canvas = h('div', {class: 'canvas', style: `width:${MAP_W}px;height:${MAP_H}px`});
world.appendChild(canvas);
map.appendChild(world);
app.append(hud, map);

// ---------------- HUD ----------------

// The community Discord: a small brand-colored button before the title, opening in a new tab.
const DISCORD_URL = 'https://discord.gg/HCd6RBsTBt';
const DISCORD_LOGO = 'M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z';
function discordLink() {
    const a = h('a', {class: 'discordlink', href: DISCORD_URL, target: '_blank', rel: 'noopener noreferrer',
        title: 'Join the Guildwright Discord', 'aria-label': 'Join the Guildwright Discord (opens in a new tab)'});
    a.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="${DISCORD_LOGO}"/></svg>`;
    return a;
}

function renderHud() {
    // The hero row is rebuilt: keep its sideways scroll, then bring the selected hero into view.
    const scrolled = hud.querySelector<HTMLElement>('.hud-heroes')?.scrollLeft ?? 0;
    hud.replaceChildren(
        discordLink(),
        h('div', {class: 'hud-title'}, 'Guildwright'),
        h('div', {class: 'hud-stat'}, h('span', {class: 'label'}, 'Gold'), h('span', {class: 'value', id: 'hud-gold'}, hudNumber(state.gold))),
        h('div', {class: 'hud-stat'}, h('button', {class: 'label cxlink hudfame', type: 'button', title: 'What fame does (Codex)', onclick: () => openCodex(ctx, 'mechanics:fame')}, 'Fame'), h('span', {class: 'value', id: 'hud-fame'}, hudNumber(state.fame))),
        hudActions(),
        heroBar(),
        h('div', {class: 'seg', role: 'group', 'aria-label': 'Game speed', title: 'Game speed (Space)'},
            // Narrow screens show only the current speed, and a tap steps to the next one.
            ...[1, 4, 16].map((s, i, all) => h('button', {class: speed === s ? 'on' : '', onclick: () => {
                speed = narrowScreen.matches && speed === s ? all[(i + 1) % all.length] : s;
                renderHud(); saveView();
            }}, `${s}×`)),
        ),
        h('button', {
            class: 'btn themebtn',
            title: isMuted() ? 'Sound is muted. Click to unmute.' : 'Click to mute all sound. Music and effects settings are under Dev, Preferences.',
            'aria-label': isMuted() ? 'Unmute sound' : 'Mute all sound',
            'aria-pressed': String(isMuted()),
            onclick: () => { setMuted(!isMuted()); renderHud(); },
        }, svg(isMuted() ? soundIcons.off : soundIcons.on), h('span', {class: 'themelabel'}, isMuted() ? 'Muted' : 'Sound')),
        h('button', {class: 'btn devbtn', onclick: () => { devOpen = !devOpen; renderHud(); }}, 'Dev'),
        ...(devOpen ? [devMenu()] : []),
    );
    fitHeroBar();
    const bar = hud.querySelector<HTMLElement>('.hud-heroes');
    if (bar) {
        bar.scrollLeft = scrolled;
        keepHeroInView(bar);
    }
}
// Scrolls the hero row just enough to show the selected hero's card whole, if it's cut off.
function keepHeroInView(bar: HTMLElement) {
    if (bar.scrollWidth <= bar.clientWidth) return;
    const at = Math.max(0, state.adventurers.findIndex(a => a.id === ui.hero));
    const card = bar.children[at] as HTMLElement | undefined;
    if (!card) return;
    const left = card.getBoundingClientRect().left - bar.getBoundingClientRect().left + bar.scrollLeft, right = left + card.offsetWidth;
    if (left < bar.scrollLeft) bar.scrollLeft = left - 4;
    else if (right > bar.scrollLeft + bar.clientWidth) bar.scrollLeft = right - bar.clientWidth + 4;
}

// Quick actions left of the hero cards: the map/battle switch and every map site that opens a panel,
// so they're reachable from the battle view or with the map panned away. Built with the HUD and
// updated in place with the map, so visibility, open state and guide pulses stay current.
// Narrow screens: panels cover the whole map and the run panel is skipped. The map and battle buttons
// are separate there, and each closes the panels and goes straight to its view.
const narrowScreen = matchMedia('(max-width: 760px)');
narrowScreen.addEventListener('change', () => renderAll());
function panelsOpen(): boolean {
    return !!(ui.panel || ui.benchOpen || ui.shopOpen || ui.picker || ui.materialDetail);
}
function closePanels() {
    ui.panel = null;
    ui.benchOpen = false;
    ui.shopOpen = false;
    ui.picker = null;
    ui.materialDetail = null;
}
interface HudAction {key: string, el: HTMLButtonElement}
let hudActionEls: HudAction[] = [];
function hudAction(key: string, label: string, glyph: string, color: string, onclick: () => void): HudAction {
    const el = h('button', {class: 'hudact', style: `--site:${color}`, title: label, 'aria-label': label, onclick}, svg(glyph)) as HTMLButtonElement;
    return {key, el};
}
function hudActions(): HTMLElement {
    hudActionEls = [
        hudAction('map', 'Show the map (M)', glyphs.map, '#8c3b2e', () => {
            closePanels();
            ui.view = 'map';
            renderAll();
        }),
        hudAction('view', '', glyphs.battle, '#8c3b2e', () => {
            if (narrowScreen.matches) { closePanels(); ui.view = 'battle'; }
            else ui.view = ui.view === 'battle' ? 'map' : 'battle';
            renderAll();
        }),
        // Each place button toggles: a second press closes what it opened.
        hudAction('quest', 'Quest (Q)', glyphs.quest, '#4f6a8c', () => { toggleHudQuest(); }),
        hudAction('guild', 'Guild hall (G)', glyphs.guild, siteColors.guild, () => togglePanel('guild')),
        hudAction('merchant', 'Merchant (S)', glyphs.shop, siteColors.merchant, () => { if (ui.shopOpen) closeLeft(); else openShop(); }),
        hudAction('bench', 'Crafting bench (W)', glyphs.bench, siteColors.bench, () => { if (ui.benchOpen || !hasBench(state) && ui.shopOpen) closeLeft(); else openBench(); }),
        hudAction('peddler', 'Travelling peddler (P)', glyphs.peddler, siteColors.peddler, () => togglePanel('peddler')),
        hudAction('salvage', 'Salvage yard (Y)', glyphs.salvage, siteColors.salvage, () => togglePanel('salvage')),
        hudAction('codex', 'Codex (K)', glyphs.codex, '#5b4a7a', () => { if (ui.panel?.kind === 'codex') { ui.panel = null; renderAll(); } else openCodex(ctx); }),
    ];
    updateHudActions();
    return h('div', {class: 'hud-actions', role: 'group', 'aria-label': 'Places'}, ...hudActionEls.map(a => a.el));
}
function updateHudActions() {
    for (const {key, el} of hudActionEls) {
        // Narrow screens show both view buttons, the one in view outlined while no panel covers it.
        // Wide screens show one button that switches between the two.
        const split = narrowScreen.matches;
        if (key === 'map') {
            el.hidden = !split;
            el.classList.toggle('viewact', true);
            el.classList.toggle('open', split && ui.view !== 'battle' && !panelsOpen());
            continue;
        }
        if (key === 'view') {
            el.classList.toggle('open', split && ui.view === 'battle' && !panelsOpen());
            const battle = ui.view === 'battle' && !split;
            const hero = state.adventurers.find(a => a.id === ui.hero) ?? state.adventurers[0];
            const rift = arenaRunOpen();
            const onQuest = rift || !!(hero?.run && hero.assignment);
            const label = battle ? 'Back to the map (M)' : rift ? 'Back to the run (B)' : onQuest ? `Watch ${hero!.name}'s fight (B)` : `${hero?.name ?? 'The selected hero'} isn't on a quest`;
            const glyph = battle ? 'map' : 'battle';
            if (el.dataset.glyph !== glyph) { el.dataset.glyph = glyph; el.replaceChildren(svg(glyphs[glyph])); }
            el.disabled = !battle && !onQuest;
            el.title = label;
            el.setAttribute('aria-label', label);
            el.classList.toggle('viewact', true);
            continue;
        }
        if (key === 'quest') {
            const qk = hudQuestKey();
            el.hidden = !qk;
            const rk = qk ? quests[qk]?.raid : undefined;
            el.classList.toggle('open', !!qk && (rk ? ui.panel?.kind === 'raid' && ui.panel.key === rk : ui.panel?.kind === 'quest' && ui.panel.key === qk));
            const label = rk ? `${raids[rk].name} raid (Q)` : qk ? `${quests[qk].name} (Q)` : 'Quest (Q)';
            if (el.title !== label) { el.title = label; el.setAttribute('aria-label', label); }
            continue;
        }
        if (key === 'codex') {
            el.classList.toggle('open', ui.panel?.kind === 'codex');
            continue;
        }
        const visible = key === 'peddler' ? peddlerUnlocked(state) && !!state.peddler
            : key === 'salvage' ? salvageVisible(state) : key === 'bench' ? hasBench(state) : true;
        el.hidden = !visible;
        const open = key === 'guild' ? ui.panel?.kind === 'guild' : key === 'merchant' ? !!ui.shopOpen
            : key === 'bench' ? ui.benchOpen : ui.panel?.kind === key;
        el.classList.toggle('open', open);
        el.classList.toggle('dim', key === 'bench' && !hasBench(state) || key === 'salvage' && !salvageLevel(state) || key === 'peddler' && !peddlerHere(state));
    }
}

// Drops every view selection that points into the old game when a save is reset or imported:
// open panels, the bench's half-built craft and its pickers, selected hero and encounters.
function clearGameUi() {
    Object.assign(ui, {view: 'map', panel: null, benchOpen: false, shopOpen: false, picker: null, decoSkipped: false, runPanel: null,
        selectedSlot: null, selectedEncounter: {}, bench: {itemType: 'sword', base: [], decorations: []}, materialDetail: null,
        hero: null, confirmRetire: null, confirmWorldRestart: null, trophyPick: null, recap: null, salvaging: null, scrollTo: null, questTab: {}});
    saveView();
}

// Per-game state outside the save, dropped when another game replaces this one (a reset or an
// import): queued events and drop cards from the old game, the map pan, the hero row's scroll, and
// the tutorial's timers and current section, so the new game's tutorials start clean.
function resetGameSession() {
    // A room left open belongs to the old game.
    dropArena();
    dropToasts = [];
    userPanned = false;
    drainDropEvents(); drainCombatEvents(); drainContractEvents(); drainPortalEvents(); drainRaidEvents();
    raidFinale = null;
    const bar = hud.querySelector<HTMLElement>('.hud-heroes');
    if (bar) bar.scrollLeft = 0;
    guideSig = '';
    gearWaitSince = null;
    craftFiltersCleared = false;
    scrolledFor = '';
    for (const key of Object.keys(dueAt)) delete dueAt[key];
    shownSection = waitingSection = null;
    sectionGapUntil = 0;
    // The new game's modifiers are its own, not news.
    knownModifiers = unlockedModifierKeys();
}

// Export and import through the clipboard. Where the page can't use the clipboard, the save text
// shows in the box to copy by hand, and an import reads whatever is pasted there.
function saveTools(): HTMLElement {
    const box = h('textarea', {class: 'savebox', rows: '2', placeholder: 'Save text', 'aria-label': 'Save text'}) as HTMLTextAreaElement;
    const doImport = (text: string) => {
        const error = importSave(text);
        if (error) { showToast(error); return; }
        state = loadGame();
        applyWorld(state);
        clearGameUi();
        resetGameSession();
        devOpen = false;
        buildMap();
        renderAll();
        showToast('Save imported');
    };
    return h('div', {class: 'savetools'},
        h('div', {class: 'row'},
            h('button', {class: 'btn', onclick: async () => {
                saveGame(state);
                box.value = exportSave(state);
                try {
                    await navigator.clipboard.writeText(box.value);
                    showToast('Save copied to the clipboard');
                } catch {
                    box.select();
                    showToast('Copy the save text from the box');
                }
            }}, 'Export save'),
            h('button', {class: 'btn', onclick: async () => {
                if (box.value.trim()) { doImport(box.value); return; }
                try {
                    doImport(await navigator.clipboard.readText());
                } catch {
                    box.focus();
                    showToast('Paste the save text into the box, then import');
                }
            }}, 'Import save'),
            h('button', {class: 'btn', title: 'Copy the selected hero\'s gear and stats as a build recipe (JSON) to report', onclick: async () => {
                const hero = state.adventurers.find(a => a.id === ui.hero) ?? state.adventurers[0];
                if (!hero) { showToast('No hero to export'); return; }
                box.value = JSON.stringify(exportBuild(state, hero), null, 2);
                try {
                    await navigator.clipboard.writeText(box.value);
                    showToast(`${hero.name}'s build copied to the clipboard`);
                } catch {
                    box.select();
                    showToast('Copy the build from the box');
                }
            }}, 'Export build'),
        ),
        box,
    );
}

// A sound preference: an on/off button and a volume slider (dimmed while off or muted).
function soundRow(label: string, title: string, isOn: () => boolean, setOn: (on: boolean) => void, getVol: () => number, setVol: (v: number) => void) {
    const slider = h('input', {type: 'range', min: '0', max: '100', step: '5', value: String(getVol()), 'aria-label': `${label} volume`,
        oninput: (e: Event) => setVol(Number((e.target as HTMLInputElement).value))}) as HTMLInputElement;
    slider.disabled = !isOn();
    return h('div', {class: 'soundrow', title},
        h('button', {class: 'btn', 'aria-pressed': String(isOn()), onclick: () => { setOn(!isOn()); renderHud(); }}, `${label}: ${isOn() ? 'on' : 'off'}`),
        slider,
    );
}
function devMenu(): HTMLElement {
    const confirmReset = h('button', {class: 'btn danger', onclick: () => {
        clearSave();
        state = createNewGame();
        applyWorld(state);
        // Nothing from the old game carries over: open panels, selections, queued events and every
        // UI setting (run details, stat filters, game speed, pending toasts). Only the theme stays.
        clearGameUi();
        for (const key of Object.keys(ui)) delete (ui as unknown as Record<string, unknown>)[key];
        Object.assign(ui, freshUi());
        speed = 1;
        dropToasts = [];
        window.clearTimeout(toastTimer); toastEl?.remove(); toastEl = null;
        resetGameSession();
        devOpen = false;
        renderAll();
        saveView();
        showToast('Started a new game');
    }}, 'Yes, erase my save');
    confirmReset.hidden = true;
    const menu = h('div', {class: 'devmenu'},
        // Player preferences sit first. Add any new preference here, with the others, not among the
        // testing tools below.
        h('strong', null, 'Preferences'),
        h('button', {class: 'btn themebtn', title: `Theme: ${theme === 'auto' ? 'follows your device' : theme}. Click to change.`, onclick: () => {
            theme = theme === 'auto' ? 'light' : theme === 'light' ? 'dark' : 'auto'; applyTheme(); renderHud(); saveView();
        }}, svg(themeIcons[theme]), `Theme: ${theme === 'auto' ? 'Auto' : theme === 'light' ? 'Light' : 'Dark'}`),
        soundRow('Music', 'Background music. Off by default.', isMusicOn, setMusicOn, getMusicVolume, setMusicVolume),
        soundRow('Effects', 'Rift Walk sound effects: hits, damage and loot.', isSfxOn, setSfxOn, getSfxVolume, setSfxVolume),
        h('button', {class: 'btn', title: 'Animation in battles and on the map. Full by default; Reduced keeps damage numbers drifting gently and stops lunges, shakes and pulses; Follow device uses the device\'s reduced motion setting.', onclick: () => {
            const order: MotionPref[] = ['full', 'reduced', 'device'];
            setMotionPref(order[(order.indexOf(motionPref) + 1) % order.length]);
            renderHud();
        }}, `Motion: ${motionLabel[motionPref]}`),
        h('button', {class: 'btn', title: 'Hide the item icons in the crafted items and equip lists and use larger text there. Equipment slots keep their icons.', onclick: () => { ui.hideItemIcons = !ui.hideItemIcons; saveView(); renderAll(); }}, ui.hideItemIcons ? 'Show item icons in lists' : 'Hide item icons in lists'),
        h('button', {class: 'btn', 'aria-pressed': String(hideDropToasts), title: 'Hides the cards and notes for material drops (new, rare, mythic, premium and low-stock finds). Trophy cards still show.', onclick: () => {
            setHideDropToasts(!hideDropToasts);
            renderHud();
            showToast(hideDropToasts ? 'Item drop toasts are hidden' : 'Item drop toasts are back');
        }}, hideDropToasts ? 'Show item drop toasts' : 'Hide item drop toasts'),
        h('strong', null, 'Testing tools'),
        h('button', {class: 'btn', 'aria-pressed': String(isDebugMode()), title: 'Debug mode: guild upgrades ignore fame and cost no gold, in Rift Walk any encounter on the run strip can be clicked to jump straight to it, and clicking a hero recovering in a raid heals them in full, and raid bosses can be challenged again right after a kill', onclick: () => {
            setDebugMode(!isDebugMode());
            try { localStorage.setItem('gw-debug', isDebugMode() ? '1' : '0'); } catch { /* private mode */ }
            renderAll();
        }}, isDebugMode() ? 'Debug mode: on' : 'Debug mode: off'),
        h('button', {class: 'btn', onclick: () => { state.gold += 1000000; renderAll(); }}, '+1M gold'),
        h('button', {class: 'btn', onclick: () => { state.fame += 1000; renderAll(); }}, '+1000 fame'),
        h('button', {class: 'btn', onclick: () => {
            for (const key of materialOrder) if (!isPremium(key)) addMaterial(state, key, 5);
            renderAll();
        }}, '+5 of every material'),
        h('button', {class: 'btn', onclick: () => { devDrop(state, 'R'); renderAll(); }}, 'Drop a rare'),
        h('button', {class: 'btn', onclick: () => { devDrop(state, 'M'); renderAll(); }}, 'Drop a mythic'),
        h('button', {class: 'btn', onclick: () => { devPremiumDrop(state); renderAll(); }}, 'Drop a premium'),
        h('button', {class: 'btn', onclick: () => {
            for (const hero of state.adventurers) {
                hero.xp = Math.max(hero.xp, totalXpForLevel(hero.level + 1));
                hero.level++;
                invalidateStats();
                hero.hp = getCachedStats(state, hero).maxHealth;
            }
            renderAll();
        }}, 'Level up every adventurer'),
        // Later slots need a guild expansion, which needs fame.
        h('button', {class: 'btn', title: 'Raise fame to the next expansion and add its gold cost to your gold', onclick: () => { const next = nextExpansion(state); if (next) { state.fame = Math.max(state.fame, next.fame); state.gold += next.gold; } renderAll(); }}, 'Fame + gold to next expansion'),
        h('button', {class: 'btn', title: 'Step through every encounter as the battle view lays it out, and every class portrait and battle sprite', onclick: () => { devOpen = false; renderAll(); openPreview(document.body); }}, 'Art preview'),
        h('button', {class: 'btn', title: 'Music tracks with their loop points (seek, hear the loop seam) and every sound effect', onclick: () => { devOpen = false; renderAll(); openAudioLab(document.body); }}, 'Audio lab'),
        h('button', {class: 'btn', title: 'Rift Walk: pilot the selected hero through any quest room in real time. Practice only; nothing is saved.', onclick: () => {
            const hero = state.adventurers.find(a => a.id === ui.hero) ?? state.adventurers[0];
            if (!hero) { showToast('Hire a hero first'); return; }
            devOpen = false;
            renderAll();
            openArena(state, hero, undefined, undefined, world);
        }}, 'Rift Walk test room'),
        // Only offered while this world walks the rifts.
        state.riftWalk ? h('button', {class: 'btn', title: 'Draw the hero\'s, monsters\', bullets\' and zones\' hit boxes in Rift Walk rooms', onclick: () => { setShowHitboxes(!showHitboxes()); renderAll(); }},
            showHitboxes() ? 'Hide hit boxes' : 'Show hit boxes') : null,
        h('button', {class: 'btn', title: 'Every source of a stat from bases, decorations and worn materials', onclick: () => { ui.panel = {kind: 'statExplorer'}; devOpen = false; renderAll(); }}, 'Stat explorer'),
        h('button', {class: 'btn', onclick: () => { showFuture = !showFuture; buildMap(); renderAll(); }}, showFuture ? 'Hide future map areas' : 'Preview future map areas'),
        h('button', {class: 'btn', title: 'Drag places to move them, add or remove roads and change their curves, then copy the layout', onclick: () => { devOpen = false; openLayoutEditor(); renderAll(); }}, 'Edit map layout'),
        h('button', {class: 'btn', onclick: () => {
            // Starts visits without the Hollow Mines clear that normally unlocks them.
            state.peddler ??= {nextVisit: state.time, stock: [], visits: 0};
            state.peddler.nextVisit = state.time;
            delete state.peddler.leavesAt;
            renderAll();
        }}, 'Bring the peddler now'),
        h('button', {class: 'btn', onclick: () => {
            for (const key of ['amberKey', 'graveKey', 'cogKey', 'galeKey']) addMaterial(state, key, 1);
            renderAll();
        }}, 'Give one of each key'),
        h('button', {class: 'btn', title: 'Meets every quest\'s unlock (earlier clears and fame), unlocks every modifier, reveals every encounter and reward pool (raid uniques too), skips every story beat, reveals every Codex entry, and opens the Shattered Throne portal for 60 minutes', onclick: () => {
            for (const key of questOrder) {
                const quest = quests[key];
                for (const a of unlockKeys(quest)) if (!state.achievements.includes(a)) state.achievements.push(a);
                state.fame = Math.max(state.fame, quest.fameToUnlock);
                getQuestProgress(state, key).bestModifiedClear = 5;
            }
            // Reveal every encounter's monsters and every reward pool, Endless variants included.
            for (const quest of Object.values(quests)) {
                const progress = getQuestProgress(state, quest.key);
                progress.seen = quest.encounters.map((_, i) => i);
                for (const tier of ['C', 'U', 'R', 'M'] as Tier[]) progress.revealed[tier] = quest.pools[tier].map(e => e.material);
                if (quest.boss) { progress.legendaryRevealed = true; progress.bossFought = true; }
            }
            // Every material counts as found (not added to the stash), so material cards show their
            // drop locations and full details.
            for (const key of materialOrder) if (!isPremium(key)) state.obtained[key] = Math.max(1, state.obtained[key] ?? 0);
            state.portal = {openUntil: Math.max(state.portal?.openUntil ?? 0, state.time + 60 * 60)};
            // Every raid's unique pool shows, as if each unique had dropped.
            state.uniquesFound = [...new Set([...(state.uniquesFound ?? []), ...raidList.flatMap(r => r.pool)])];
            // Every story beat counts as seen, so unlocking doesn't set off a queue of them.
            const g = state.guide ??= {};
            g.storySeeded = true;
            g.seen = {...g.seen, ...Object.fromEntries(dialogs.filter(d => d.story).map(d => [d.key, true]))};
            revealCodex(state);
            settleQuietly();
            renderAll();
            renderDialog();
        }}, 'Unlock all quests and modifiers'),
        h('button', {class: 'btn', title: 'Sets every trophy to its top tier and adds the fame those tiers give', onclick: () => {
            state.trophies ??= {};
            for (const def of trophyList) {
                const top = def.tiers.length - 1;
                for (let t = (state.trophies[def.key] ?? -1) + 1; t <= top; t++) state.fame += def.tiers[t].fame;
                state.trophies[def.key] = top;
            }
            invalidateStats();
            settleQuietly();
            renderAll();
        }}, 'Unlock all trophies'),
        h('button', {class: 'btn', title: 'Counts an Empty Vessel\'s level 75 ambition as met, which opens the Heart of the Void raid', onclick: () => {
            if (!state.achievements.includes(VESSEL_ACHIEVEMENT)) state.achievements.push(VESSEL_ACHIEVEMENT);
            renderAll();
        }}, 'Open the Heart of the Void'),
        h('button', {class: 'btn', title: 'Counts the Heart of the Void as beaten once (5 Divinity in this world)', onclick: () => {
            if (!state.achievements.includes(VESSEL_ACHIEVEMENT)) state.achievements.push(VESSEL_ACHIEVEMENT);
            const rs = raidState(state, 'heartOfVoid');
            rs.kills = Math.max(1, rs.kills);
            renderAll();
        }}, 'Beat the Heart of the Void'),
        h('button', {class: 'btn', title: 'Raises this world\'s best Divinity on record by 10, as if it had earned that much (the World Gate can give it)', onclick: () => {
            const realm = state.worlds ??= {index: 0, others: {}};
            const best = realm.best ??= {};
            best[realm.index] = Math.max(best[realm.index] ?? 0, worldDivinity(state)) + 10;
            renderAll();
        }}, '+10 Divinity'),
        saveTools(),
        h('button', {class: 'btn danger', onclick: (event) => {
            (event.currentTarget as HTMLElement).hidden = true;
            confirmReset.hidden = false;
        }}, 'Reset save…'),
        confirmReset,
    );
    // Never taller than the space below it in the viewport; scrolls when it doesn't fit.
    requestAnimationFrame(() => fitDevMenu(menu));
    return menu;
}
function fitDevMenu(menu: HTMLElement) {
    if (menu.isConnected) menu.style.maxHeight = `${Math.max(120, window.innerHeight - menu.getBoundingClientRect().top - 12)}px`;
}
window.addEventListener('resize', () => { const m = document.querySelector<HTMLElement>('.devmenu'); if (m) fitDevMenu(m); });

// Hero selectors in the HUD: the main way to pick the selected hero that every view shows.
// The cards are built once and updated in place every frame, so clicks on their contents land.
interface HeroCard {hero: Adventurer, el: HTMLElement, cls: HTMLElement, lv: HTMLElement, name: Text, hp: HTMLElement, xp: HTMLElement}
let heroCards: HeroCard[] = [];
function heroBar(): HTMLElement {
    heroCards = state.adventurers.map(hero => {
        const cls = h('span', {class: 'hc-class', 'aria-hidden': 'true'});
        const lv = h('b');
        const name = document.createTextNode('');
        const hp = h('span'), xp = h('span');
        const el = h('button', {
            class: 'herocard',
            onclick: () => {
                // Debug mode: a hero recovering in a raid is healed in full and back in the queue at once.
                if (isDebugMode() && hero.activity.kind === 'resting' && heroRaid(state, hero.id)) {
                    hero.hp = getCachedStats(state, hero).maxHealth;
                    hero.activity.remaining = 0;
                    showToast(`${hero.name} is fully healed (debug)`);
                    renderAll();
                    return;
                }
                // In the battle view a card switches the battle to that hero, or back to the map when
                // they aren't on a quest.
                if (ui.view === 'battle' && !onQuest(hero)) ui.view = 'map';
                const selected = (ui.hero ?? state.adventurers[0]?.id) === hero.id;
                // Another hero's card only selects them: every open panel stays, and the ones that
                // show the selected hero (character, run, bench) follow along.
                if (!selected) {
                    selectHero(ui, hero.id);
                    renderAll();
                    return;
                }
                // Clicking the hero already selected switches between their character panel and
                // their quest's panel (the quest they're on, or their last one).
                const lastQuest = hero.assignment?.questKey ?? hero.run?.questKey;
                // An endless run shows on its base quest's panel.
                const questKey = lastQuest ? quests[lastQuest]?.endless?.baseKey ?? lastQuest : undefined;
                if (ui.panel?.kind === 'adventurer' && questKey && !(isNarrow() && (ui.benchOpen || ui.shopOpen))) {
                    // A raid hero's quest is the raid: its own panel, not the stand-in quest behind it.
                    const raidKey = quests[questKey]?.raid;
                    openPanel(raidKey ? {kind: 'raid', key: raidKey} : {kind: 'quest', key: questKey});
                    return;
                }
                if (!ui.runPanel && runToShow(hero)) ui.runPanel = hero.id;
                // Anything else showing (another panel, none, or on narrow screens the bench or
                // merchant): their character panel takes its place.
                if (ui.panel?.kind !== 'adventurer' || isNarrow() && (ui.benchOpen || ui.shopOpen)) {
                    openPanel({kind: 'adventurer', id: hero.id});
                    return;
                }
                renderAll();
            },
        }, cls, h('span', {class: 'hc-main'},
            h('span', {class: 'hc-name'}, h('span', {class: 'hc-lv'}, 'Lv', lv), name),
            h('span', {class: 'hc-bar hp'}, hp),
            h('span', {class: 'hc-bar xp'}, xp),
        ));
        return {hero, el, cls, lv, name, hp, xp};
    });
    updateHeroCards();
    const bar = h('div', {class: 'hud-heroes', role: 'group', 'aria-label': 'Selected hero'}, ...heroCards.map(c => c.el));
    dragScroll(bar);
    return bar;
}
// Wide screens: the hero cards share the HUD line until they no longer fit on it in one row, then
// they drop to a line of their own under the other HUD items, as on narrow screens, instead of
// wrapping into a column. The test uses the cards' natural width, so it gives the same answer
// whichever line they are on.
function fitHeroBar() {
    const bar = hud.querySelector<HTMLElement>('.hud-heroes');
    if (!bar || narrowScreen.matches) { hud.classList.remove('heroes-below'); return; }
    const hs = getComputedStyle(hud), bs = getComputedStyle(bar);
    const cards = [...bar.children] as HTMLElement[];
    const gap = parseFloat(bs.columnGap) || 0;
    const needed = cards.reduce((sum, c) => sum + c.offsetWidth, 0) + gap * Math.max(0, cards.length - 1)
        + (parseFloat(bs.paddingLeft) || 0) + (parseFloat(bs.paddingRight) || 0);
    const others = ([...hud.children] as HTMLElement[]).filter(el => el !== bar && getComputedStyle(el).position !== 'absolute');
    const hudGap = parseFloat(hs.columnGap) || 0;
    const room = hud.clientWidth - (parseFloat(hs.paddingLeft) || 0) - (parseFloat(hs.paddingRight) || 0)
        - others.reduce((sum, el) => sum + el.offsetWidth, 0) - hudGap * others.length;
    // A few px of slack for rounding: offsetWidth rounds, and a card a fraction too wide would overflow.
    hud.classList.toggle('heroes-below', needed > room - 4);
}
new ResizeObserver(() => fitHeroBar()).observe(hud);
// Hero cards sit in one row that scrolls sideways when they don't fit. Touch scrolls natively; a
// mouse drags it, and a drag of more than a few pixels doesn't count as a click on a card.
function dragScroll(el: HTMLElement) {
    let start: {x: number, left: number, id: number} | null = null;
    let dragged = false;
    el.addEventListener('pointerdown', e => {
        if (e.pointerType !== 'mouse' || e.button !== 0 || el.scrollWidth <= el.clientWidth) return;
        start = {x: e.clientX, left: el.scrollLeft, id: e.pointerId};
        dragged = false;
    });
    el.addEventListener('pointermove', e => {
        if (!start || e.pointerId !== start.id) return;
        const dx = e.clientX - start.x;
        if (!dragged && Math.abs(dx) > 5) { dragged = true; el.setPointerCapture(e.pointerId); el.classList.add('dragging'); }
        if (dragged) el.scrollLeft = start.left - dx;
    });
    const end = () => { start = null; el.classList.remove('dragging'); };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('click', e => { if (dragged) { e.stopPropagation(); e.preventDefault(); dragged = false; } }, true);
}
function updateHeroCards() {
    const selected = state.adventurers.find(a => a.id === ui.hero) ?? state.adventurers[0];
    for (const c of heroCards) {
        const hero = c.hero;
        c.el.classList.toggle('on', hero === selected);
        c.el.setAttribute('aria-pressed', hero === selected ? 'true' : 'false');
        const maxHp = getCachedStats(state, hero).maxHealth;
        const from = totalXpForLevel(hero.level), to = totalXpForLevel(hero.level + 1);
        const xp = hero.level >= levelCap ? 1 : Math.max(0, Math.min(1, (hero.xp - from) / (to - from)));
        const hp = Math.max(0, Math.min(1, hero.hp / maxHp));
        c.el.title = `${hero.name}, level ${hero.level} ${classes[hero.classKey].name} · HP ${Math.max(0, Math.round(hero.hp))}/${maxHp} · ${Math.round(xp * 100)}% to level ${hero.level + 1}`;
        if (c.cls.dataset.cls !== hero.classKey + hero.name) {
            c.cls.dataset.cls = hero.classKey + hero.name;
            c.cls.replaceChildren(heroPortrait(hero) ?? classIcon(hero.classKey));
            c.cls.classList.toggle('has-portrait', !!c.cls.querySelector('.portrait'));
        }
        c.lv.textContent = String(hero.level);
        c.name.data = hero.name;
        c.hp.style.width = `${hp * 100}%`;
        c.xp.style.width = `${xp * 100}%`;
    }
}

// The smallest phones show six-digit gold and fame as thousands (123K) so the title line fits.
const tinyScreen = matchMedia('(max-width: 370px)');
function hudNumber(n: number): string {
    const v = Math.floor(n);
    return tinyScreen.matches && v >= 1e5 && v < 1e6 ? `${Math.floor(v / 1000)}K` : shortNumber(v);
}

function updateHudNumbers() {
    updateHeroCards();
    const gold = document.getElementById('hud-gold');
    const fame = document.getElementById('hud-fame');
    for (const [el, n] of [[gold, state.gold], [fame, state.fame]] as const) {
        if (!el) continue;
        const text = hudNumber(n);
        if (el.textContent !== text) el.textContent = text;
        const full = Math.floor(n).toLocaleString('en-US');
        if (el.title !== full) el.title = text === String(Math.floor(n)) ? '' : full;
    }
}
// ---------------- Map ----------------

// One token per adventurer, rebuilt when someone joins.
let tokenEls: HTMLElement[] = [];
const questSiteEls: Record<string, HTMLElement> = {};
let salvageEl: HTMLElement | null = null;
let benchSiteEl: HTMLElement | null = null;
let guildSiteEl: HTMLElement | null = null;
let merchantEl: HTMLElement | null = null;
let peddlerEl: HTMLElement | null = null;
const raidSiteEls: Record<string, HTMLElement> = {};
let worldGateEl: HTMLElement | null = null;

// Narrow screens only have room for one panel at a time.
const isNarrow = () => window.innerWidth < 900;

// The merchant opens on the left, beside the character panel.
function openShop() {
    ui.benchOpen = false;
    ui.shopOpen = true;
    // The buy lesson: a guild that spent its first run's gold (say on an instant recovery) is topped
    // up to the dearest item on offer, so the lesson can always be finished.
    if (guideChain === 'gear' && !state.guide?.bought) {
        const hero = state.adventurers.find(a => a.id === ui.hero) ?? state.adventurers[0];
        const dearest = hero ? Math.max(0, ...shopStock(state, hero).map(i => i && !i.sold ? i.price : 0)) : 0;
        if (state.gold < dearest) {
            state.gold = dearest;
        }
    }
    ui.picker = null;
    if (isNarrow()) ui.panel = null;
    else showCharacterPanel();
    renderAll();
}

function openBench() {
    if (!hasBench(state)) {
        openShop();
        return;
    }
    ui.shopOpen = false;
    ui.benchOpen = true;
    if (isNarrow()) ui.panel = null;
    else showCharacterPanel();
    renderAll();
}

// Opens the selected hero's character panel on the right, unless the guild hall or a quest is
// showing there.
function showCharacterPanel() {
    if (ui.panel?.kind === 'guild' || ui.panel?.kind === 'quest' || isNarrow() && (ui.benchOpen || ui.shopOpen)) return;
    const hero = state.adventurers.find(a => a.id === ui.hero) ?? state.adventurers[0];
    if (!hero) return;
    // Already open: keep its id in step with the hero it shows.
    if (ui.panel?.kind === 'adventurer') { ui.panel.id = hero.id; return; }
    ui.panel = {kind: 'adventurer', id: hero.id};
    ui.selectedSlot = null;
    ui.trophyPick = null;
}

// The HUD's place buttons: close the merchant or bench on the left, or a place panel on the right.
function closeLeft() {
    ui.benchOpen = false;
    ui.shopOpen = false;
    ui.picker = null;
    renderAll();
}
function togglePanel(kind: 'guild' | 'peddler' | 'salvage') {
    if (ui.panel?.kind === kind) { ui.panel = null; renderAll(); }
    else openPanel({kind} as UiState['panel']);
}

// A raid on the map: while a fight is underway it also switches to the raid scene, watching the
// selected hero if they're in it, else the hero at the front. Phones show only the scene; the Raid
// button in the strip or the hero's quest icon opens the panel there.
// Crossing between worlds (the worlds panel): the whole game swaps, and the old world is stored.
setWorldSwitcher((target, alloc) => crossToWorld(target, alloc));
setWorldRestarter((target, alloc) => {
    state = restartWorld(state, target, alloc);
    applyWorld(state);
    clearGameUi();
    resetGameSession();
    devOpen = false;
    saveGame(state);
    buildMap();
    renderAll();
    renderDialog();
    showToast(`World ${target + 1} starts over.`);
});
// Rift Walk worlds: sending a hero on a quest opens the run, played by hand.
setRunLauncher((hero, questKey) => {
    // One run at a time, and there's no small view for one: back to it, with a word on why.
    const current = arenaRun();
    const raid = Object.keys(state.raids ?? {}).find(k => state.raids?.[k]?.attempt);
    if (raid) { showToast(`${raids[raid].name} is under way. One room at a time: the run can start once the raid ends.`); return; }
    if (current) {
        // Another hero's run: say so and stay put (the room shows only with its own hero selected).
        if (current.hero.id !== hero.id) { showToast(`${current.hero.name} is in ${quests[current.questKey].name}. Finish or abandon that run first.`); return; }
        if (current.questKey !== questKey) showToast(`${hero.name} is already in ${quests[current.questKey].name}. Abandon that run first.`);
        ui.panel = null;
        ui.view = 'battle';
        renderAll();
        return;
    }
    const run = startQuestRun(state, hero, questKey);
    if (typeof run === 'string') { showToast(run); return; }
    ui.panel = null;
    openArena(state, hero, () => { saveGame(state); renderAll(); }, run, world);
    // The run is the battle view: always show it, even when sent from the map.
    ui.view = 'battle';
    renderAll();
});
function crossToWorld(target: number, alloc?: WorldAlloc) {
    saveGame(state);
    state = switchWorld(state, target, alloc);
    applyWorld(state);
    clearGameUi();
    resetGameSession();
    devOpen = false;
    saveGame(state);
    buildMap();
    renderAll();
    renderDialog();
    showToast(`Welcome to world ${target + 1}.`);
}

function openRaidSite(key: string) {
    // Its panel already open: the click closes it, as for every place.
    if (ui.panel?.kind === 'raid' && ui.panel.key === key) { ui.panel = null; renderAll(); return; }
    const attempt = state.raids?.[key]?.attempt;
    const members = attempt ? [...attempt.line, ...attempt.queue, ...attempt.down] : [];
    if (!attempt || !members.length) { openPanel({kind: 'raid', key}); return; }
    if (!members.includes(ui.hero ?? '')) selectHero(ui, attempt.line[0] ?? members[0]);
    ui.view = 'battle';
    if (isNarrow()) { closePanels(); renderAll(); return; }
    openPanel({kind: 'raid', key});
}

// A place on the map: opens its panel, or closes it when it's already the one open (as the top
// bar's buttons do).
function sitePanel(panel: NonNullable<UiState['panel']>) {
    const open = ui.panel;
    if (open && open.kind === panel.kind && ('key' in open ? open.key : '') === ('key' in panel ? panel.key : '')) { ui.panel = null; renderAll(); return; }
    openPanel(panel);
}
function openPanel(panel: UiState['panel']) {
    ui.panel = panel;
    if (panel?.kind === 'quest') ui.lastQuest = quests[panel.key]?.endless?.baseKey ?? panel.key;
    if (isNarrow()) { ui.benchOpen = false; ui.shopOpen = false; }
    ui.selectedSlot = null;
    ui.trophyPick = null;
    renderAll();
}

function buildMap() {
    const paths = roadPaths();
    const terrainEl = svg(`<svg class="terrain" viewBox="0 0 ${MAP_W} ${MAP_H}" width="${MAP_W}" height="${MAP_H}">${terrainArt()}${ROAD_DEFS}<g class="trails" filter="url(#road-rough)">${trailLayers(paths)}</g></svg>`);
    const roadEl = svg(`<svg class="roads" viewBox="0 0 ${MAP_W} ${MAP_H}" width="${MAP_W}" height="${MAP_H}">${paths}</svg>`);
    const guild = guildSiteEl = h('button', {class: 'site', 'data-key': 'guild', style: pos(sites.guild) + `;--site:${siteColors.guild}`, onclick: () => sitePanel({kind: 'guild'})},
        guildGlyph(),
        h('div', {class: 'name'}, 'Guild hall'),
        h('div', {class: 'sub'}, 'Members and ledger'),
    );
    const bench = benchSiteEl = h('button', {class: 'site', 'data-key': 'bench', style: pos(sites.bench) + `;--site:${siteColors.bench}`, onclick: () => { if (ui.benchOpen) { ui.benchOpen = false; renderAll(); } else openBench(); }},
        siteGlyph('bench', glyphs.bench),
        h('div', {class: 'name'}, 'Crafting bench'),
        h('div', {class: 'sub'}, 'Make gear from materials'),
    );
    merchantEl = h('button', {class: 'site', 'data-key': 'merchant', style: pos(sites.merchant) + `;--site:${siteColors.merchant}`, onclick: () => { if (ui.shopOpen) { ui.shopOpen = false; renderAll(); } else openShop(); }},
        siteGlyph('merchant', glyphs.merchant),
        h('div', {class: 'name'}, 'Merchant'),
        h('div', {class: 'sub'}, 'Buy gear'),
    );
    salvageEl = h('button', {class: 'site', 'data-key': 'salvage', style: pos(sites.salvage) + `;--site:${siteColors.salvage}`, onclick: () => sitePanel({kind: 'salvage'})},
        siteGlyph('salvage', glyphs.salvage),
        h('div', {class: 'name'}, 'Salvage yard'),
        h('div', {class: 'sub'}, 'Recover materials'),
    );
    peddlerEl = h('button', {class: 'site peddler', 'data-key': 'peddler', style: pos(sites.peddler) + `;--site:${siteColors.peddler}`, onclick: () => sitePanel({kind: 'peddler'})},
        siteGlyph('peddler', glyphs.peddler),
        h('div', {class: 'name'}, 'Travelling peddler'),
        h('div', {class: 'sub'}, ''),
    );
    // Raid bosses: no roads, shown once unlocked (always while editing the layout).
    const raidEls = raidList.map(r => {
        const el = h('button', {class: 'site raid', 'data-key': raidQuestKey(r.key), style: pos(r.mapPosition) + ';--site:#8b2b2b', onclick: () => openRaidSite(r.key)},
            siteGlyph(`raid-${r.key}`, glyphs.raid),
            h('div', {class: 'name'}, r.name),
            h('div', {class: 'raidbar', hidden: true}, h('span')),
            h('div', {class: 'sub'}, ''));
        raidSiteEls[r.key] = el;
        return el;
    });
    worldGateEl = h('button', {class: 'site', 'data-key': 'worlds', style: pos(sites.worlds) + ';--site:#6b4fa0', onclick: () => { if (ui.panel?.kind !== 'worlds') resetGateDraft(); sitePanel({kind: 'worlds'}); }},
        siteGlyph('worldGate', glyphs.raid),
        h('div', {class: 'name'}, 'World gate'),
        h('div', {class: 'sub'}, ''));
    const questEls = questOrder.map(key => {
        const quest = quests[key];
        const el = h('button', {class: 'site', 'data-key': key, hidden: !questShown(key), style: pos(quest.mapPosition) + `;--site:${questLooks[key]?.color ?? '#7a6a58'}`, onclick: () => sitePanel({kind: 'quest', key})});
        questSiteEls[key] = el;
        return el;
    });
    tokenEls = state.adventurers.map((_, index) => h('button', {class: 'token', onclick: () => {
        const hero = state.adventurers[index];
        if (!hero) return;
        selectHero(ui, hero.id);
        if (runToShow(hero)) ui.runPanel = hero.id;
        openPanel({kind: 'adventurer', id: hero.id});
    }}));
    const future = showFuture ? futureSites.map(f => h('div', {class: 'site locked future', 'data-key': f.key, style: pos(f)},
        siteGlyph('locked', glyphs.lock),
        h('div', {class: 'name'}, f.name),
        h('div', {class: 'sub'}, f.sub),
    )) : [];
    const groundEl = h('img', {class: 'ground', src: mapGroundUrl, alt: '', draggable: 'false', style: `left:${GROUND.x}px;top:${GROUND.y}px;width:${GROUND.w}px;height:${GROUND.h}px`});
    canvas.replaceChildren(groundEl, terrainEl, sceneryEl(), roadEl, guild, bench, merchantEl, salvageEl, peddlerEl, ...raidEls, worldGateEl, ...questEls, ...future, ...tokenEls);
    clampPan();
}

// A site's picture: its pixel art when there is some, otherwise the badge with its line glyph.
function siteGlyph(key: string, glyph: string): HTMLElement {
    const url = siteArtUrl(key);
    return url ? h('div', {class: 'glyph art'}, h('img', {src: url, alt: '', draggable: 'false'})) : h('div', {class: 'glyph'}, svg(glyph));
}

// The guild hall grows with each Guild Expansion: guild-0 (a rundown shack) to guild-9 (a palace);
// guild-5 is the original hall. Sprites share one scale (GUILD_ART_SCALE: expansion 5 fills the
// usual 88px site height) and stand on the site's bottom edge, so bigger halls rise above it.
const GUILD_ART_SCALE = 88 / guildHallSizes[5][1];
let builtExpansion = -1;
function guildGlyph(): HTMLElement {
    const level = Math.max(0, Math.min(guildHallSizes.length - 1, state.expansion ?? 0));
    builtExpansion = state.expansion ?? 0;
    const url = siteArtUrl(`guild-${level}`) ?? siteArtUrl('guild');
    const [w, hgt] = guildHallSizes[level];
    return url ? h('div', {class: 'glyph art guildart', style: `--gw:${Math.round(w * GUILD_ART_SCALE)}px;--gh:${Math.round(hgt * GUILD_ART_SCALE)}px`}, h('img', {src: url, alt: '', draggable: 'false', style: `width:${Math.round(w * GUILD_ART_SCALE)}px;height:${Math.round(hgt * GUILD_ART_SCALE)}px`})) : siteGlyph('guild', glyphs.guild);
}

function withFlag(glyph: HTMLElement, hero: Adventurer | undefined): HTMLElement {
    if (hero) glyph.append(clearFlag(hero));
    return glyph;
}

function lockText(quest: QuestDef): string {
    if (quest.portal) return isQuestUnlocked(state, endlessKey(quest.key)) ? 'Portal closed · Endless open' : 'Portal closed';
    if (!unlockMet(state.achievements, quest)) {
        return unlockKeys(quest).length > 1 ? 'Needs a tier 3 clear' : `Needs a ${unlockQuestNames(quest)} clear`;
    }
    return `Needs ${quest.fameToUnlock} fame`;
}

function pos(p: {x: number, y: number}): string {
    return `left:${p.x}px;top:${p.y}px`;
}

function pointOf(key: string): {x: number, y: number} | undefined {
    return (sites as Record<string, {x: number, y: number}>)[key] ?? quests[key]?.mapPosition ?? futureSites.find(f => f.key === key);
}

// The ground: a soft wash of each area's color around it, and trees, grass and rocks scattered
// (always in the same places) away from the sites and roads.
// Scenery sprites from the last terrainArt() call, drawn as images under the roads, back to front.
let scenery: {x: number, y: number, key: string, h: number}[] = [];
function sceneryEl(): HTMLElement {
    return h('div', {class: 'scenery', 'aria-hidden': 'true'}, ...scenery.map(d => {
        const url = decoUrl(d.key);
        return url ? h('img', {src: url, alt: '', draggable: 'false', style: `left:${Math.round(d.x)}px;top:${Math.round(d.y)}px;height:${Math.round(d.h)}px`}) : null;
    }));
}
function terrainArt(): string {
    const points = [...Object.values(sites), ...questOrder.map(k => quests[k].mapPosition).filter(Boolean), ...raidList.map(r => r.mapPosition)];
    const washes = questOrder.filter(k => quests[k].mapPosition && questLooks[k]).map(k => {
        const p = quests[k].mapPosition;
        return `<circle cx="${p.x}" cy="${p.y}" r="120" fill="url(#wash-${k})"/>`;
    }).join('');
    const defs = questOrder.filter(k => questLooks[k]).map(k => `<radialGradient id="wash-${k}"><stop offset="0" stop-color="${questLooks[k].color}" stop-opacity="0.22"/><stop offset="1" stop-color="${questLooks[k].color}" stop-opacity="0"/></radialGradient>`).join('');
    // Points along every road, to keep the scenery off them.
    const roadPts: {x: number, y: number}[] = [];
    for (const {p, q, cx, cy} of roadCurves(true)) {
        for (let t = 0; t <= 1; t += 0.05) roadPts.push({x: (1 - t) ** 2 * p.x + 2 * (1 - t) * t * cx + t * t * q.x, y: (1 - t) ** 2 * p.y + 2 * (1 - t) * t * cy + t * t * q.y});
    }
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const art: string[] = [];
    scenery = [];
    let n = 0;
    const pick = (list: string[]) => list[(n++ * 7 + Math.floor(rnd() * 3)) % list.length];
    for (let y = -260; y < MAP_H + 260; y += 46) {
        for (let x = -360; x < MAP_W + 360; x += 46) {
            const px = x + rnd() * 40, py = y + rnd() * 40, kind = rnd();
            if (kind > 0.55) continue;
            if (points.some(p => (p.x - px) ** 2 + (p.y - py) ** 2 < 100 ** 2)) continue;
            if (roadPts.some(p => (p.x - px) ** 2 + (p.y - py) ** 2 < 26 ** 2)) continue;
            const s = 0.8 + rnd() * 0.5;
            // Painted sprites; the sea along the east edge of the ground stays clear.
            if (px > SEA_X) continue;
            if (kind < 0.2) scenery.push(n % 5 === 0 ? {x: px, y: py, key: pick(BUSHES), h: 22 * s} : {x: px, y: py, key: pick(TREES), h: 36 * s});
            else if (kind < 0.42) { if (n++ % 3 === 0) scenery.push({x: px, y: py, key: pick(SMALL), h: 16 * s}); }
            else scenery.push({x: px, y: py, key: pick(ROCKS), h: 15 * s});
        }
    }
    for (const m of MOUNTAINS) {
        if (points.some(p => (p.x - m.x) ** 2 + (p.y - m.y) ** 2 < 70 ** 2)) continue;
        scenery.push(m);
    }
    scenery.sort((a, b) => a.y - b.y);
    return `<defs>${defs}</defs>${washes}${art.join('')}`;
}

// What the map reveals. Every place and open quest shows, plus the locked quests one road away from
// them, with only the roads that touch something open. The tier 5 areas and the final one stay hidden
// until the Sundered Sanctum is cleared, and the Shattered Throne until a portal key turns up.
function mapReveal(): {shown: Set<string>, open: Set<string>} | null {
    if (layoutEdit || showFuture) return null;
    const open = new Set<string>(['guild', 'bench', 'merchant', 'peddler']);
    if (salvageVisible(state)) open.add('salvage');
    const cleared = (key: string) => state.achievements.includes('clear-' + key) || isQuestCleared(state, key);
    const hidden = (key: string) => questHiddenOnMap(state, key);
    for (const key of questOrder) if (!hidden(key) && (isQuestUnlocked(state, key) || cleared(key))) open.add(key);
    const shown = new Set(open);
    for (const [a, b] of roads) {
        if (open.has(a) && !hidden(b)) shown.add(b);
        if (open.has(b) && !hidden(a)) shown.add(a);
    }
    return {shown, open};
}
function mapRevealKey(): string {
    const r = mapReveal();
    return (r ? [...r.shown].sort().join(',') + '|' + [...r.open].sort().join(',') : 'all') + '|' + raidList.filter(d => raidUnlocked(state, d.key)).length;
}
function questShown(key: string): boolean {
    return mapReveal()?.shown.has(key) ?? true;
}

// Gentle curves: each road bends a little to one side, alternating unless it sets its own bend.
// `index` is the road's place in `roads`.
function roadBend(index: number, shown: number): number {
    return roads[index][3] ?? (shown % 2 ? 0.12 : -0.12);
}
// `all` ignores what the map has revealed (the scenery keeps clear of every road, shown or not).
function roadCurves(all = false) {
    const hiddenSites = all || layoutEdit ? [] : [...(salvageVisible(state) ? [] : ['salvage']), ...(hasBench(state) ? [] : ['bench'])];
    const out: {index: number, future: boolean, p: {x: number, y: number}, q: {x: number, y: number}, cx: number, cy: number}[] = [];
    const reveal = all ? null : mapReveal();
    let shown = 0;
    roads.forEach(([a, b, future], index) => {
        if (future && !showFuture || hiddenSites.includes(a) || hiddenSites.includes(b)) return;
        if (reveal && !(reveal.shown.has(a) && reveal.shown.has(b) && (reveal.open.has(a) || reveal.open.has(b)))) { shown++; return; }
        const p = pointOf(a), q = pointOf(b);
        if (!p || !q) return;
        const bend = roadBend(index, shown++);
        const dx = q.x - p.x, dy = q.y - p.y;
        out.push({index, future: !!future, p, q, cx: (p.x + q.x) / 2 - dy * bend, cy: (p.y + q.y) / 2 + dx * bend});
    });
    return out;
}
// Roads are painted as dirt tracks under the scenery: a dark worn edge, the packed dirt, and a pale
// broken rut down the middle, roughened by a little noise so they read as hand-painted.
const ROAD_DEFS = '<defs><filter id="road-rough" filterUnits="userSpaceOnUse" x="-600" y="-500" width="2600" height="1800">'
    + '<feTurbulence type="fractalNoise" baseFrequency="0.045" numOctaves="2" seed="4" result="n"/>'
    + '<feDisplacementMap in="SourceGraphic" in2="n" scale="7" xChannelSelector="R" yChannelSelector="G"/></filter></defs>';
function trailLayers(paths: string): string {
    return `<g class="road-edge">${paths}</g><g class="road-dirt">${paths}</g><g class="road-rut">${paths}</g>`;
}
function roadPaths(): string {
    return roadCurves().map(({index, future, p, q, cx, cy}) =>
        `<path${future ? ' class="future"' : ''} data-road="${index}" d="M${p.x} ${p.y} Q${Math.round(cx)} ${Math.round(cy)} ${q.x} ${q.y}"/>`).join('');
}

// ---- Dragging the map ----
// The canvas pans inside the map area. It can't be dragged so far that the outermost site gets
// closer than PAN_MARGIN to the opposite edge. Until the player drags it, it stays centered.
const PAN_MARGIN = 140;
const pan = {x: 0, y: 0};
let userPanned = false;
function siteBounds() {
    const points = [sites.guild, ...(hasBench(state) || layoutEdit ? [sites.bench] : []), sites.merchant, ...(salvageVisible(state) ? [sites.salvage] : []), ...questOrder.filter(questShown).map(k => quests[k].mapPosition).filter(Boolean), ...(showFuture ? futureSites : []),
        ...(worldGateShown(state) ? [sites.worlds] : [])];
    return {
        minX: Math.min(...points.map(p => p.x)), maxX: Math.max(...points.map(p => p.x)),
        minY: Math.min(...points.map(p => p.y)), maxY: Math.max(...points.map(p => p.y)),
    };
}
function clampPan() {
    const w = world.clientWidth, hgt = world.clientHeight;
    if (!w || !hgt) return;
    const b = siteBounds();
    if (!userPanned) {
        // Center the sites, with room for names below; if they don't fit, show the guild side first.
        const pad = 70, top = b.minY - 50, bottom = b.maxY + 70, left = b.minX - pad, right = b.maxX + pad;
        pan.x = right - left <= w ? (w - (left + right)) / 2 : -left;
        pan.y = bottom - top <= hgt ? (hgt - (top + bottom)) / 2 : -top;
    }
    pan.x = Math.min(w - PAN_MARGIN - b.minX, Math.max(PAN_MARGIN - b.maxX, pan.x));
    pan.y = Math.min(hgt - PAN_MARGIN - b.minY, Math.max(PAN_MARGIN - b.maxY, pan.y));
    // Never past the painted ground's edges, where it's big enough to fill the view.
    if (GROUND.w >= w) pan.x = Math.min(-GROUND.x, Math.max(w - GROUND.x - GROUND.w, pan.x));
    if (GROUND.h >= hgt) pan.y = Math.min(-GROUND.y, Math.max(hgt - GROUND.y - GROUND.h, pan.y));
    canvas.style.transform = `translate(${Math.round(pan.x)}px, ${Math.round(pan.y)}px)`;
    // The ground's dot texture moves with the map, so dragging feels like moving the land itself.
    world.style.backgroundPosition = `${Math.round(pan.x)}px ${Math.round(pan.y)}px, ${Math.round(pan.x)}px ${Math.round(pan.y)}px`;
}
let drag: {id: number, x: number, y: number, panX: number, panY: number, moved: boolean} | null = null;
let suppressClick = false;
world.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    // Only the map itself drags, not panels or cards floating over it.
    if (target !== world && !canvas.contains(target)) return;
    drag = {id: event.pointerId, x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y, moved: false};
});
world.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.id) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 6) return;
    if (!drag.moved) {
        drag.moved = true;
        world.setPointerCapture(event.pointerId);
        world.classList.add('dragging');
    }
    userPanned = true;
    pan.x = drag.panX + dx;
    pan.y = drag.panY + dy;
    clampPan();
});
function endDrag(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.id) return;
    if (drag.moved) {
        // The release after a drag isn't a click on whatever is under the pointer.
        suppressClick = true;
        window.setTimeout(() => { suppressClick = false; }, 0);
        world.classList.remove('dragging');
    }
    drag = null;
}
world.addEventListener('pointerup', endDrag);
world.addEventListener('pointercancel', endDrag);
world.addEventListener('click', event => {
    if (suppressClick) { event.stopPropagation(); event.preventDefault(); suppressClick = false; }
}, true);
new ResizeObserver(() => clampPan()).observe(world);

// ---- Dev: map layout editor ----
// Drag places to move them (snapped to 5px). Click one place, then another, to add or remove the
// road between them. Click a road to step its curve. The layout is kept as a draft in this browser
// while editing, and copied as JSON to paste back into the source.
const LAYOUT_KEY = 'guildwright-layout-draft';
const BENDS = [-0.3, -0.2, -0.12, -0.06, 0, 0.06, 0.12, 0.2, 0.3];
let layoutEdit = false;
let futureBeforeEdit = false;
let layoutBar: HTMLElement | null = null;
let layoutPick: string | null = null;
let siteDrag: {id: number, key: string, el: HTMLElement, x: number, y: number, ox: number, oy: number, moved: boolean} | null = null;
type Layout = {sites: Record<string, {x: number, y: number}>, quests: Record<string, {x: number, y: number}>, future: Record<string, {x: number, y: number}>, raids?: Record<string, {x: number, y: number}>, roads: [string, string, number, boolean?][]};
function currentLayout(): Layout {
    const curves = new Map(roadCurves().map((c, i) => [c.index, i]));
    return {
        sites: Object.fromEntries(Object.entries(sites).map(([k, p]) => [k, {x: p.x, y: p.y}])),
        quests: Object.fromEntries(questOrder.filter(k => quests[k].mapPosition).map(k => [k, {...quests[k].mapPosition}])),
        future: Object.fromEntries(futureSites.map(f => [f.key, {x: f.x, y: f.y}])),
        raids: Object.fromEntries(raidList.map(r => [r.key, {...r.mapPosition}])),
        // Every road gets an explicit bend, so the curves no longer depend on the roads' order.
        roads: roads.map(([a, b, future], i) => {
            const bend = Math.round(roadBend(i, curves.get(i) ?? i) * 100) / 100;
            return future ? [a, b, bend, true] : [a, b, bend];
        }),
    };
}
function applyLayout(l: Layout) {
    for (const [k, p] of Object.entries(l.sites ?? {})) if (k in sites) Object.assign((sites as Record<string, {x: number, y: number}>)[k], p);
    for (const [k, p] of Object.entries(l.quests ?? {})) if (quests[k]?.mapPosition) Object.assign(quests[k].mapPosition, p);
    for (const [k, p] of Object.entries(l.raids ?? {})) if (raids[k]) Object.assign(raids[k].mapPosition, p);
    for (const [k, p] of Object.entries(l.future ?? {})) { const f = futureSites.find(f => f.key === k); if (f) Object.assign(f, p); }
    if (Array.isArray(l.roads)) roads.splice(0, roads.length, ...l.roads.map(([a, b, bend, future]) => [a, b, future, bend] as [string, string, boolean?, number?]));
}
const layoutOriginal = currentLayout();
function layoutChanged() {
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(currentLayout())); } catch { /* drafts are a convenience */ }
    buildMap();
    renderLayoutBar();
}
function openLayoutEditor() {
    if (layoutEdit) return;
    // Pin every bend first, so adding or removing a road doesn't flip the others' curves.
    applyLayout(currentLayout());
    try {
        const draft = localStorage.getItem(LAYOUT_KEY);
        if (draft) { applyLayout(JSON.parse(draft)); showToast('Restored your layout draft'); }
    } catch { /* ignore a broken draft */ }
    layoutEdit = true;
    futureBeforeEdit = showFuture;
    showFuture = true;
    ui.panel = null; ui.benchOpen = false; ui.shopOpen = false; ui.picker = null; ui.view = 'map';
    world.classList.add('layout-edit');
    layoutBar = h('div', {class: 'layoutbar'});
    document.body.appendChild(layoutBar);
    buildMap();
    renderLayoutBar();
}
function closeLayoutEditor() {
    layoutEdit = false;
    layoutPick = null;
    showFuture = futureBeforeEdit;
    world.classList.remove('layout-edit');
    layoutBar?.remove();
    layoutBar = null;
    buildMap();
    renderAll();
}
function renderLayoutBar() {
    if (!layoutBar) return;
    canvas.querySelectorAll<HTMLElement>('.site[data-key]').forEach(el => el.classList.toggle('road-pick', el.dataset.key === layoutPick));
    const text = JSON.stringify(currentLayout());
    const box = h('textarea', {class: 'savebox', rows: '2', readonly: 'true', 'aria-label': 'Layout JSON'}, text) as HTMLTextAreaElement;
    layoutBar.replaceChildren(
        h('div', {class: 'grow'},
            h('strong', null, 'Map layout'),
            h('div', {class: 'small muted'}, layoutPick
                ? `Click another place to add or remove its road to ${layoutPick}, or click ${layoutPick} again to cancel.`
                : 'Drag places to move them. Click one place, then another, to add or remove a road. Click a road to change its curve.'),
            box,
        ),
        h('div', {class: 'col'},
            h('button', {class: 'btn primary', onclick: async () => {
                try { await navigator.clipboard.writeText(text); showToast('Layout copied: paste it in the chat'); }
                catch { box.select(); showToast('Copy the layout from the box'); }
            }}, 'Copy layout'),
            h('button', {class: 'btn', onclick: () => {
                applyLayout(layoutOriginal);
                try { localStorage.removeItem(LAYOUT_KEY); } catch { /* fine */ }
                layoutPick = null;
                buildMap(); renderLayoutBar();
            }}, 'Reset'),
            h('button', {class: 'btn', onclick: closeLayoutEditor}, 'Done'),
        ),
    );
}
canvas.addEventListener('pointerdown', event => {
    if (!layoutEdit || event.button !== 0) return;
    const el = (event.target as Element).closest<HTMLElement>('.site[data-key]');
    if (!el) return;
    // A place drags itself instead of the map.
    event.stopPropagation();
    event.preventDefault();
    const key = el.dataset.key!;
    const p = pointOf(key);
    if (!p) return;
    siteDrag = {id: event.pointerId, key, el, x: event.clientX, y: event.clientY, ox: p.x, oy: p.y, moved: false};
    el.setPointerCapture(event.pointerId);
}, true);
canvas.addEventListener('pointermove', event => {
    if (!siteDrag || event.pointerId !== siteDrag.id) return;
    const dx = event.clientX - siteDrag.x, dy = event.clientY - siteDrag.y;
    if (!siteDrag.moved && Math.hypot(dx, dy) < 4) return;
    siteDrag.moved = true;
    const p = pointOf(siteDrag.key)!;
    p.x = Math.round((siteDrag.ox + dx) / 5) * 5;
    p.y = Math.round((siteDrag.oy + dy) / 5) * 5;
    siteDrag.el.style.left = `${p.x}px`;
    siteDrag.el.style.top = `${p.y}px`;
    // Roads follow live; the scenery is laid out again on release.
    const paths = roadPaths();
    canvas.querySelector('svg.roads')!.innerHTML = paths;
    canvas.querySelector('svg.terrain .trails')!.innerHTML = trailLayers(paths);
});
function endSiteDrag(event: PointerEvent) {
    if (!siteDrag || event.pointerId !== siteDrag.id) return;
    const {key, moved} = siteDrag;
    siteDrag = null;
    if (moved) { layoutChanged(); return; }
    // A click: pick a road's first end, or toggle the road to the picked place.
    if (!layoutPick) layoutPick = key;
    else if (layoutPick === key) layoutPick = null;
    else {
        const i = roads.findIndex(([a, b]) => a === layoutPick && b === key || a === key && b === layoutPick);
        if (i >= 0) roads.splice(i, 1);
        else roads.push([layoutPick, key, futureSites.some(f => f.key === key || f.key === layoutPick) || undefined, 0.12]);
        layoutPick = null;
    }
    layoutChanged();
}
canvas.addEventListener('pointerup', endSiteDrag);
canvas.addEventListener('pointercancel', endSiteDrag);
canvas.addEventListener('click', event => {
    if (!layoutEdit) return;
    // Nothing on the map opens while editing; a road click steps its curve.
    event.stopPropagation();
    event.preventDefault();
    const path = (event.target as Element).closest<SVGPathElement>('path[data-road]');
    if (!path) return;
    const road = roads[Number(path.dataset.road)];
    const at = BENDS.findIndex(b => Math.abs(b - (road[3] ?? 0.12)) < 0.001);
    road[3] = BENDS[(at + 1) % BENDS.length];
    layoutChanged();
}, true);

// Where a hero stands: a column beside a site, one row per hero already there.
function spot(p: {x: number, y: number}, dx: number, row: number) {
    return {x: p.x + dx, y: p.y - 20 + row * 66};
}
// Where each hero's map token stands. A hero stays at their quest until they're no longer assigned
// to it: resting between runs (faded while recovering) and setting out again don't walk them home.
// The battle view still shows the rest at the guild.
const mapPlace = new Map<string, string>();
type MapSpot = {place: string, travel: boolean, faded: boolean};
function mapSpotOf(hero: GameState['adventurers'][number]): MapSpot {
    const a = hero.activity;
    const assigned = hero.assignment?.questKey;
    const last = mapPlace.get(hero.id);
    // In a raid: at the raid's site, faded unless fighting.
    if (assigned && raidOfQuest(assigned)) return {place: assigned, travel: false, faded: a.kind !== 'fighting'};
    if (a.kind === 'fighting') return {place: a.questKey, travel: false, faded: false};
    // On an Expedition or a Rift Walk run: at the quest, like a hero fighting there.
    if (a.kind === 'expedition' || a.kind === 'rift') return {place: a.questKey, travel: false, faded: false};
    // Setting out again from where the token already stands: no walk from the guild.
    if (a.kind === 'traveling') return last === a.questKey ? {place: a.questKey, travel: false, faded: false} : {place: a.questKey, travel: true, faded: false};
    if (a.kind === 'resting') {
        // Resting on site before a boss or bonus fight.
        if (!a.defeated && pendingExtraFight(hero)) return {place: a.questKey, travel: false, faded: false};
        if (assigned === a.questKey) return {place: a.questKey, travel: false, faded: true};
    }
    // Assigned but held back (an entry fee it can't pay): it waits where it stands.
    if (a.kind === 'idle' && assigned && last === assigned) return {place: assigned, travel: false, faded: true};
    return {place: 'home', travel: false, faded: false};
}

let builtWithSalvage = false;
let builtReveal = '';
let builtWithBench = false;
function updateMap() {
    const reveal = mapRevealKey();
    if (tokenEls.length !== state.adventurers.length || builtWithSalvage !== salvageVisible(state) || builtWithBench !== hasBench(state) || builtReveal !== reveal || builtExpansion !== (state.expansion ?? 0)) {
        builtWithSalvage = salvageVisible(state);
        builtWithBench = hasBench(state);
        builtReveal = reveal;
        buildMap();
    }
    updateHudActions();
    if (benchSiteEl) {
        // Hidden until the guild buys a bench from the merchant.
        benchSiteEl.hidden = !hasBench(state) && !layoutEdit;
        benchSiteEl.classList.toggle('locked', !hasBench(state));
        benchSiteEl.classList.toggle('open', ui.benchOpen);
        benchSiteEl.querySelector('.sub')!.textContent = hasBench(state) ? 'Make gear from materials' : `Sold by the merchant · ${BENCH_PRICE} gold`;
    }
    merchantEl?.classList.toggle('open', !!ui.shopOpen);
    if (salvageEl) {
        // Hidden until the salvage expansion; marked unbuilt until the yard is built.
        salvageEl.style.display = salvageVisible(state) ? '' : 'none';
        salvageEl.classList.toggle('locked', !salvageLevel(state));
        salvageEl.classList.toggle('open', ui.panel?.kind === 'salvage');
        salvageEl.querySelector('.sub')!.textContent = salvageLevel(state) ? 'Recover materials' : 'Ready to build';
    }
    if (peddlerEl) {
        // Shown once unlocked: lit while visiting, dimmed with a countdown while away.
        const p = state.peddler;
        const here = peddlerHere(state);
        peddlerEl.style.display = peddlerUnlocked(state) && p ? '' : 'none';
        peddlerEl.className = 'site peddler' + (here ? ' visiting' : ' locked') + (ui.panel?.kind === 'peddler' ? ' open' : '') + (unseenOffers(state) ? ' nbadge' : '');
        peddlerEl.querySelector('.sub')!.textContent = !p ? '' : here ? `Leaves in ${clock(p.leavesAt! - state.time)}` : `Back in ${clock(p.nextVisit - state.time)}`;
    }
    if (worldGateEl) {
        worldGateEl.hidden = !worldGateShown(state) && !layoutEdit;
        worldGateEl.classList.toggle('open', ui.panel?.kind === 'worlds');
        const sub = `World ${worldIndex(state) + 1} · ${divinityBudget(state)} Divinity`;
        const subEl = worldGateEl.querySelector('.sub')!;
        if (subEl.textContent !== sub) subEl.textContent = sub;
    }
    for (const r of raidList) {
        const el = raidSiteEls[r.key];
        if (!el) continue;
        const unlocked = raidUnlocked(state, r.key);
        el.hidden = !unlocked && !layoutEdit && !showFuture;
        const attempt = state.raids?.[r.key]?.attempt;
        const boss = attempt && raidBoss(attempt, r);
        // Debug mode skips a defeated boss's cooldown, so its site stays open.
        const ready = raidReady(state, r.key) || unlocked && isDebugMode();
        el.classList.toggle('locked', !unlocked || !ready && !attempt);
        el.classList.toggle('fighting', !!attempt);
        el.classList.toggle('open', ui.panel?.kind === 'raid' && ui.panel.key === r.key);
        const bar = el.querySelector<HTMLElement>('.raidbar')!;
        bar.hidden = !boss;
        if (boss) (bar.firstChild as HTMLElement).style.width = `${100 * Math.max(0, boss.hp) / boss.maxHp}%`;
        const sub = !unlocked ? 'Raid boss' : attempt ? `${clock(raidSecondsLeft(state, r.key))} left` : ready ? `Raid · party of ${r.party}` : `Back in ${clock(raidSecondsAway(state, r.key))}`;
        const subEl = el.querySelector('.sub')!;
        if (subEl.textContent !== sub) subEl.textContent = sub;
    }
    for (const key of questOrder) {
        const quest = quests[key];
        const el = questSiteEls[key];
        const unlocked = isQuestUnlocked(state, key);
        const progress = getQuestProgress(state, key);
        const fightingAt = new Set(state.adventurers.map(a => currentRoom(a.activity, key)));
        // The pulse class is kept, and the contents are rebuilt only when they change, so a guidance
        // pulse on the glyph runs on smoothly.
        el.className = 'site' + (unlocked ? '' : ' locked') + (ui.panel?.kind === 'quest' && ui.panel.key === key ? ' open' : '') + (el.classList.contains('pulse') ? ' pulse' : '');
        const viewer = state.adventurers.find(a => a.id === ui.hero) ?? state.adventurers[0];
        const cleared = unlocked && heroCleared(viewer, key);
        const sig = [unlocked, cleared, viewer?.id, quest.portal && unlocked ? clock(portalSecondsLeft(state)) : '', progress.bestEncounter, [...fightingAt].join(), unlocked ? '' : lockText(quest)].join('|');
        if (el.dataset.sig === sig) continue;
        el.dataset.sig = sig;
        el.replaceChildren(
            withFlag(siteGlyph(unlocked ? key : 'locked', unlocked ? questLooks[key]?.glyph ?? glyphs.quest : glyphs.lock), cleared ? viewer : undefined),
            h('div', {class: 'name'}, quest.name),
            ...(quest.portal && unlocked ? [h('div', {class: 'sub'}, `Portal open · ${clock(portalSecondsLeft(state))}`)] : []),
            unlocked
                ? h('div', {class: 'pips', 'aria-hidden': 'true'}, ...questShape.map((tier, i) => h('span', {class: `pip ${tier}` + (i <= progress.bestEncounter ? ' reached' : '') + (fightingAt.has(i) ? ' current' : '')})))
                : h('div', {class: 'sub'}, lockText(quest)),
        );
    }
    const spots = state.adventurers.map(mapSpotOf);
    // Heroes at the same spot stack in a column; travelers keep their slot at the guild.
    const slotAt = (place: string, index: number) => spots.slice(0, index).filter(o => place === 'home' ? o.place === 'home' || o.travel : o.place === place).length;
    state.adventurers.forEach((hero, index) => {
        const tokenEl = tokenEls[index];
        const where = spots[index];
        mapPlace.set(hero.id, where.travel ? 'travel' : where.place);
        // Stand left of a quest while fighting (or resting there before a boss or bonus fight), and right
        // of the guild hall while resting or idle.
        // Heroes at the same spot stack in a column. Travel walks between the two.
        const home = spot(sites.guild, 95, slotAt('home', index));
        const questSpot = (key: string) => spot(quests[key].mapPosition, -95, slotAt(key, index));
        const a = hero.activity;
        let at = home;
        if (where.place !== 'home' && !where.travel) {
            at = questSpot(where.place);
        } else if (a.kind === 'traveling') {
            const to = questSpot(a.questKey), t = Math.min(1, 1 - a.remaining / a.total);
            at = {x: home.x + (to.x - home.x) * t, y: home.y + (to.y - home.y) * t};
        }
        tokenEl.classList.toggle('selected', hero.id === (ui.hero ?? state.adventurers[0]?.id));
        tokenEl.classList.toggle('recovering', where.faded);
        tokenEl.style.left = `${at.x}px`;
        tokenEl.style.top = `${at.y}px`;
        const stats = getCachedStats(state, hero);
        tokenEl.replaceChildren(
            h('div', {class: 'name'}, hero.name),
            h('div', {class: 'body'}, heroPortrait(hero) ?? classIcon(hero.classKey)),
            h('div', {class: 'bar'}, h('span', {style: `width:${100 * Math.max(0, hero.hp) / stats.maxHealth}%`})),
            h('div', {class: 'state'}, activityText(state, hero)),
        );
        tokenEl.setAttribute('aria-label', `${hero.name}, open character panel`);
    });
    applyGuidePulse();
}

// ---------------- Panel ----------------

let panelEl: HTMLElement | null = null;
let benchEl: HTMLElement | null = null;

// Panels are rebuilt a few times a second. Replacing the scrolling element itself cuts off a scroll
// in progress (the browser ties a mouse wheel gesture to the element it started on), so when the
// same panel is rebuilt, the old element and its scrolling body stay in place and only their
// contents are swapped for the new ones.
function pathTo(root: Element, target: Element): number[] | null {
    const path: number[] = [];
    for (let el: Element | null = target; el && el !== root; el = el.parentElement) {
        if (!el.parentElement) return null;
        path.unshift([...el.parentElement.children].indexOf(el));
    }
    return path;
}
function syncAttributes(el: Element, from: Element) {
    for (const a of [...el.attributes]) if (!from.hasAttribute(a.name)) el.removeAttribute(a.name);
    for (const a of [...from.attributes]) if (el.getAttribute(a.name) !== a.value) el.setAttribute(a.name, a.value);
}
// Inside a rebuilt panel body, keep every node that is unchanged, so the element under the pointer
// stays put and its hover style doesn't blink. A changed element is kept and updated in place only
// when it has no event handlers; otherwise the new one replaces it. Off when the game state object
// was replaced (load or import), since kept handlers would point at the old state.
let morphReuse = false;
let morphStateRef: GameState | null = null;
function reconcile(old: ChildNode, next: ChildNode): ChildNode {
    if (old.isEqualNode(next)) {
        // Identical markup can still carry different handlers (the same button for another slot).
        adoptHandlers(old, next);
        return old;
    }
    if (old instanceof Element && next instanceof Element && old.tagName === next.tagName
        && !(old as Listened).hasListeners && !(next as Listened).hasListeners) {
        syncAttributes(old, next);
        reconcileChildren(old, next);
        return old;
    }
    return next;
}
function reconcileChildren(old: Element, next: Element) {
    const incoming = [...next.childNodes];
    incoming.forEach((node, i) => {
        const current = old.childNodes[i];
        if (!current) { old.appendChild(node); return; }
        const kept = reconcile(current, node);
        if (kept !== current) current.replaceWith(kept);
    });
    while (old.childNodes.length > incoming.length) old.lastChild!.remove();
}
// Moves next's content into old, keeping old's elements along the path to the scroller.
function morphInto(old: Element, next: Element, path: number[]) {
    syncAttributes(old, next);
    if (!path.length) {
        if (morphReuse) reconcileChildren(old, next); else old.replaceChildren(...next.childNodes);
        return;
    }
    const keep = old.children[path[0]], incoming = next.children[path[0]];
    // Replace every other child around the kept one, in order.
    for (const node of [...old.childNodes]) if (node !== keep) node.remove();
    const nodes = [...next.childNodes];
    const at = nodes.indexOf(incoming);
    keep.before(...nodes.slice(0, at));
    keep.after(...nodes.slice(at + 1));
    morphInto(keep, incoming, path.slice(1));
}
// Narrow screens: a panel's fixed head keeps only its title (with the quest arrows, or the character panel's level line)
// and Close. The header picture and subtitle move to the top of the scrolling body, so they scroll
// away and the content gets the height.
function compactPanelHead(panel: HTMLElement) {
    if (!isNarrow() || !panel.classList.contains('panel')) return;
    const head = panel.querySelector<HTMLElement>(':scope > .panel-head'), body = panel.querySelector<HTMLElement>(':scope > .panel-body');
    if (!head || !body) return;
    const art = panel.querySelector<HTMLElement>(':scope > .panel-header-art');
    const subs = [...head.querySelectorAll<HTMLElement>(':scope > .grow > :not(h2):not(.panel-title-sub):not(.questnav)')];
    if (!art && !subs.length) return;
    const intro = document.createElement('div');
    intro.className = 'panel-intro' + (art ? ' has-art' : '');
    if (art) intro.appendChild(art);
    for (const sub of subs) intro.appendChild(sub);
    body.prepend(intro);
    panel.classList.add('compact-head');
}

function swapPanel(old: HTMLElement | null, next: HTMLElement | null, insert: (el: HTMLElement) => void): HTMLElement | null {
    if (next) compactPanelHead(next);
    // Highlight the new markup before comparing, so a pulsing control matches its old self and is
    // kept, and its animation runs on instead of restarting with every refresh.
    if (next) markGuide(next);
    morphReuse = morphStateRef === state;
    morphStateRef = state;
    const oldBody = old?.querySelector('.panel-body'), nextBody = next?.querySelector('.panel-body');
    if (old?.isConnected && next && oldBody && nextBody && old.tagName === next.tagName && old.getAttribute('aria-label') === next.getAttribute('aria-label')) {
        const oldPath = pathTo(old, oldBody), nextPath = pathTo(next, nextBody);
        if (oldPath && nextPath && oldPath.join() === nextPath.join()) {
            morphInto(old, next, nextPath);
            return old;
        }
    }
    // A different panel starts at the top; the same one rebuilt keeps its place.
    const scroll = old && next && old.getAttribute('aria-label') === next.getAttribute('aria-label') ? old.querySelector('.panel-body')?.scrollTop ?? 0 : 0;
    old?.remove();
    if (next) {
        insert(next);
        const body = next.querySelector('.panel-body');
        if (body) body.scrollTop = scroll;
    }
    return next;
}

let runEl: HTMLElement | null = null;
// The run panel's narrowest width with both columns side by side. Matches .runpanel's min-width.
const RUN_PANEL_MIN = 610;
const combatView = new CombatView();
// A hero on show finishes the last fight's numbers and effects before starting a new run.
setLeaveGate(a => combatView.settled(a.id, hasPendingCombatEvents(a.id)));

function placeCombatView() {
    const slot = runEl?.querySelector('.arena-slot');
    const parent = combatView.el.parentElement;
    if (!slot || !parent) return;
    const s = slot.getBoundingClientRect(), p = parent.getBoundingClientRect();
    combatView.el.style.left = `${s.left - p.left}px`;
    combatView.el.style.top = `${s.top - p.top}px`;
    combatView.el.style.width = `${s.width}px`;
}

// ---------------- Battle view ----------------
// The selected hero's fight in the map's place: the run panel's arena scaled up by a whole number,
// so the pixel art stays crisp, with a short combat log and a thin strip of the run along the bottom.
const ARENA_H = 210;
// A background's size is known once it loads, so it's placed again then.
combatView.expand.onclick = () => { ui.view = 'battle'; renderAll(); };
combatView.recover.onclick = () => {
    const hero = state.adventurers.find(a => a.id === ui.hero) ?? state.adventurers[0];
    if (hero?.activity.kind === 'resting') { recoverInstantly(state, hero); renderAll(); }
};
combatView.onAutoRecover = share => {
    const hero = state.adventurers.find(a => a.id === ui.hero) ?? state.adventurers[0];
    if (hero) { hero.autoRecover = share; renderAll(); }
};
// The recovery card's one line about auto recover; the run strip has the full explanation.
function autoRecoverStatus(hero: Adventurer): string {
    const run = hero.run;
    if (!hero.autoRecover) return 'Auto off: the rest runs its full time';
    if (!run || run.gold <= 0) return 'Nothing to spend: this run earned no gold';
    if (run.gold <= (run.fee ?? quests[run.questKey].entryFee)) return 'Nothing to spend: this run didn\'t cover its fee';
    return `Auto recovers at ${getAutoRecoverBudget(hero)} gold or less`;
}
const battleStage = h('div', {class: 'bv-stage'}, combatView.log);
const battleEl = h('section', {class: 'battleview', 'aria-label': 'Battle view'}, battleStage);
let stripEl: HTMLElement | null = null;
let battleFit = '';

// Raid victory (Chris, v372). A kill seen in the battle view holds the raid scene: the last hits
// land, the boss falls (VICTORY_SLAIN_AT), a victory banner crosses the field (VICTORY_BANNER_AT),
// the first kill's story opens partway in (STORY_AT), and the view hands back to the selected hero's
// quest or the map at END_AT, once no dialog is open. Times are ms after the killing blow.
const VICTORY_STORY_AT = VICTORY_BANNER_AT + 2000;
const VICTORY_END_AT = VICTORY_BANNER_AT + 4500;
interface RaidFinale {e: RaidEvent, attempt: RaidAttempt, start: number, storied: boolean}
let raidFinale: RaidFinale | null = null;
function finaleFor(heroId: string): {def: typeof raids[string], attempt: RaidAttempt} | undefined {
    const f = raidFinale;
    if (!f || ![...f.attempt.line, ...f.attempt.queue, ...f.attempt.down].includes(heroId)) return undefined;
    return {def: raids[f.e.raid], attempt: f.attempt};
}
// The raid the battle view shows for a hero: their live attempt, or a victory still playing out.
function watchedRaid(heroId: string) {
    return heroRaid(state, heroId) ?? finaleFor(heroId);
}
function startFinale(e: RaidEvent): boolean {
    const hero = state.adventurers.find(a => a.id === ui.hero) ?? state.adventurers[0];
    const a = e.snapshot;
    if (state.riftWalk || ui.view !== 'battle' || !a || !hero || ![...a.line, ...a.queue, ...a.down].includes(hero.id)) return false;
    raidFinale = {e, attempt: a, start: performance.now(), storied: false};
    return true;
}
function stepFinale() {
    const f = raidFinale;
    if (!f) return;
    const hero = state.adventurers.find(a => a.id === ui.hero) ?? state.adventurers[0];
    const t = performance.now() - f.start;
    // Left the battle view, or switched to a hero who wasn't there: the victory is over for this view.
    const watching = ui.view === 'battle' && !!hero && !!finaleFor(hero.id);
    // A story dialog or the dropped item's card holds it up.
    const done = t >= VICTORY_END_AT && !dialogEl?.isConnected && !document.querySelector('.itemcard-back');
    const ids = [...f.attempt.line, ...f.attempt.queue, ...f.attempt.down];
    const heroes = state.adventurers.filter(a => ids.includes(a.id));
    if (!watching || done) {
        // The heroes were held still for the victory: release them now, so the quest starts fresh
        // (walking in, a short delay) only once the view is back on it.
        for (const a of heroes) delete a.raidHold;
        raidFinale = null;
        combatView.raidVictory(null);
        // Back to the selected hero's quest if they have one to show, else the map.
        if (watching && hero && !(hero.assignment && hero.run)) ui.view = 'map';
        renderAll();
        if (f.e.first && !f.storied) renderDialog();
        return;
    }
    // Held for as long as the victory is on screen (a story dialog can stretch it).
    for (const a of heroes) if (a.raidHold !== undefined) a.raidHold = Math.max(a.raidHold, raidNow(state) + 1);
    const def = raids[f.e.raid];
    const lines = [`+${shortNumber(f.e.gold ?? 0)} gold${f.e.fame ? ` · +${shortNumber(f.e.fame)} fame` : ''}`];
    const item = f.e.item;
    combatView.raidVictory(t, {name: def.name, slot: f.attempt.monsters[0]?.slot ?? 0, lines, leaving: t >= VICTORY_END_AT - 400,
        item: item ? {name: item.name, show: () => showItemCard(ctx, item)} : undefined});
    if (f.e.first && !f.storied && t >= VICTORY_STORY_AT) { f.storied = true; renderDialog(); }
}
// Rift Walk: the kill came with the raid's room up, so the room plays the victory.
function roomVictory(e: RaidEvent): boolean {
    if (arenaRaid() !== e.raid) return false;
    const def = raids[e.raid];
    const a = e.snapshot;
    const ids = a ? [...a.line, ...a.queue, ...a.down] : [];
    const hand = arenaRun()?.hero.id;
    return arenaRaidVictory({raid: e.raid, name: def.name,
        lines: [`+${shortNumber(e.gold ?? 0)} gold`, e.fame ? `+${shortNumber(e.fame)} fame` : '', e.item ? e.item.name : ''].filter(Boolean),
        others: state.adventurers.filter(h => ids.includes(h.id) && h.id !== hand).map(h => h.name),
        seeRaid: () => openPanel({kind: 'raid', key: e.raid}),
        item: e.item ? {name: e.item.name, show: () => showItemCard(ctx, e.item!)} : undefined});
}
// The first kill's story waits for its moment in the victory (in Rift Walk, until its room closes).
function victoryStoryReady(key: string): boolean {
    if (arenaRaid() === key) return false;
    const f = raidFinale;
    return !f || f.e.raid !== key || performance.now() - f.start >= VICTORY_STORY_AT;
}

// The battle view shows when chosen and the selected hero has a run to show.
function battleActive(): boolean {
    if (ui.view !== 'battle' || arenaRunOpen()) return false;
    const hero = state.adventurers.find(a => a.id === ui.hero) ?? state.adventurers[0];
    // Back on the map once a hero has no run, or is idle at home without a run for their quest
    // (recalled, an endless run done, or unable to pay a new quest's entry fee).
    // A raid keeps the battle view up for as long as the attempt runs, whatever its hero is doing.
    // (In a Rift Walk world a raid shows only as its room: never the auto-battle's raid scene.)
    if (hero && watchedRaid(hero.id)) {
        if (!state.riftWalk) return true;
        ui.view = 'map';
        return false;
    }
    if (state.riftWalk && hero && (quests[hero.run?.questKey ?? '']?.raid || quests[hero.assignment?.questKey ?? '']?.raid)) {
        ui.view = 'map';
        return false;
    }
    if (!hero?.run || hero.activity.kind === 'idle' && hero.assignment?.questKey !== hero.run.questKey) {
        ui.view = 'map';
        return false;
    }
    return true;
}

function placeBattle() {
    const w = battleStage.clientWidth, hgt = battleStage.clientHeight;
    if (!w || !hgt) return;
    // 3× when there's room, else 2×, else 1×. The arena keeps its own layout at its base size.
    const k = Math.max(1, Math.min(3, Math.floor((hgt - 16) / ARENA_H), Math.floor(w / 300)));
    const baseW = Math.min(600, Math.floor((w - 24) / k));
    const left = Math.round((w - baseW * k) / 2), top = Math.max(0, Math.round((hgt - ARENA_H * k) / 2));
    const fit = `${k}:${baseW}:${left}:${top}`;
    if (fit === battleFit) return;
    battleFit = fit;
    // zoom, not transform: scale. Safari draws a scaled element's text at its unscaled size whenever an
    // animation inside puts it on its own GPU layer, so the bar numbers blurred while monsters moved.
    // Zoom lays the arena out at full size; its own left and top are zoomed too, so they divide by k.
    Object.assign(combatView.el.style, {left: `${left / k}px`, top: `${top / k}px`, width: `${baseW}px`, zoom: String(k)});
    battleEl.style.setProperty('--k', String(k));
    fontZoomFix(battleEl, combatView.el, k);
}


// Every frame: feed the open run panel's combat view, and drop events for anyone else.
function updateCombatView() {
    const battle = combatView.el.parentElement === battleStage;
    if (combatView.el.isConnected) { if (battle) placeBattle(); else placeCombatView(); }
    // Bottom toasts and guide cards clear the battle view's run strip.
    const strip = battle && stripEl?.isConnected ? Math.max(0, Math.round(map.getBoundingClientRect().bottom - stripEl.getBoundingClientRect().top)) : 0;
    if (map.dataset.strip !== String(strip)) { map.dataset.strip = String(strip); map.style.setProperty('--strip-h', `${strip}px`); }
    const events = drainCombatEvents();
    const hero = ui.runPanel || battle ? state.adventurers.find(a => a.id === ui.hero) ?? state.adventurers[0] : undefined;
    if (!hero || !combatView.el.isConnected) {
        return;
    }
    // Events first, on the cards they happened to: at high speed one frame can hold the end of one
    // fight and the start of the next, and the last kill must not land on the next fight's monsters.
    // At high speed only the latest events can be seen anyway.
    // A raid shows one shared scene: every fighting hero's events and numbers, with the boss's casts taken once, from the front hero's fight.
    const raid = watchedRaid(hero.id);
    combatView.events(raid
        ? events.filter(e => raid.attempt.line.includes(e.adventurerId) && (e.kind !== 'cast' || e.side === 'hero' || e.adventurerId === raid.attempt.line[0])).slice(-48)
        : events.filter(e => e.adventurerId === hero.id).slice(-12));
    combatView.update(state, hero, raid);
    // A finished rest waiting on the last fight's effects has nothing left to pay for.
    // Raids have no early recovery.
    const resting = hero.activity.kind === 'resting' && hero.activity.remaining > 0 && !quests[hero.activity.questKey]?.raid;
    const cost = resting ? getRecoverCost(state, hero) : 0;
    combatView.setRecover(resting ? `Recover now · ${cost} gold` : null, state.gold >= cost, hero.autoRecover ?? 0, resting ? autoRecoverStatus(hero) : '');
    combatView.pace(timeScale());
    combatView.update(state, hero, raid);
}
let pickerEl: HTMLElement | null = null;
let gearEl: HTMLElement | null = null;
let flashId: string | null = null;
let detailEl: HTMLElement | null = null;
let recapEl: HTMLElement | null = null;
let starterEl: HTMLElement | null = null;

let compareEl: HTMLElement | null = null;
// Puts the bench comparison just right of the bench, level with the top of the craft preview.
function placeCompare() {
    if (!compareEl || !benchEl) return;
    const preview = benchEl.querySelector<HTMLElement>('.preview');
    const mapRect = map.getBoundingClientRect();
    const benchRect = benchEl.getBoundingClientRect();
    const top = preview ? preview.getBoundingClientRect().top - mapRect.top : 12;
    // With the material picker open it moves right of the picker. It floats over any right-hand
    // panel it reaches, and only shifts left to stay inside the map. (It used to hide when it would
    // cover that panel, but hidden it measured 0 wide, so at some widths it flickered on and off.)
    const leftEdge = (pickerEl?.isConnected ? pickerEl.getBoundingClientRect().right : benchRect.right) + 8;
    const left = Math.max(mapRect.left + 8, Math.min(leftEdge, mapRect.right - compareEl.offsetWidth - 8));
    const height = compareEl.offsetHeight;
    // Stay on screen: never above the map's top or past its bottom.
    const clamped = Math.max(8, Math.min(top, mapRect.height - height - 8));
    compareEl.style.left = `${left - mapRect.left}px`;
    compareEl.style.top = `${clamped}px`;
}

function renderPanelNow() {
    // A focused search box (the material ledger's) can be rebuilt with its panel: put the focus and
    // caret back on the new one, so typing carries on.
    const active = document.activeElement as HTMLInputElement | null;
    const typing = active?.matches?.('.panel input[type="search"]') ? {cls: active.className, start: active.selectionStart, end: active.selectionEnd} : null;
    renderPanelsInner();
    if (typing && !active!.isConnected) {
        const again = document.querySelector<HTMLInputElement>(`.panel input[type="search"].${typing.cls.split(' ')[0]}`);
        again?.focus({preventScroll: true});
        if (again && typing.start !== null) again.setSelectionRange(typing.start, typing.end);
    }
}
function renderPanelsInner() {
    ui.compareBeside = !isNarrow();
    benchEl = swapPanel(benchEl, renderBenchPanel(ctx), el => map.insertBefore(el, world));
    pickerEl = swapPanel(pickerEl, renderPickerPanel(ctx), el => map.insertBefore(el, world));
    recapEl = swapPanel(recapEl, renderRecapPanel(ctx), el => map.insertBefore(el, world));
    starterEl = swapPanel(starterEl, renderStarterPick(ctx), el => map.appendChild(el));
    panelEl = swapPanel(panelEl, renderPanel(ctx), el => gearEl?.isConnected ? gearEl.after(el) : world.after(el));
    // The gear picker opens just left of the character panel.
    gearEl = swapPanel(gearEl, renderGearPanel(ctx), el => world.after(el));
    // After the picker and right panel, which it sits beside.
    const nextCompare = renderBenchCompare(ctx);
    if (compareEl?.isConnected && nextCompare) {
        // The comparison scrolls too, so it keeps its element like the panels do.
        morphInto(compareEl, nextCompare, []);
    } else {
        compareEl?.remove();
        compareEl = nextCompare;
        if (compareEl) map.appendChild(compareEl);
    }
    if (compareEl) {
        placeCompare();
        const body = benchEl?.querySelector('.panel-body');
        if (body && !(body as HTMLElement).dataset.compareScroll) {
            (body as HTMLElement).dataset.compareScroll = '1';
            body.addEventListener('scroll', placeCompare, {passive: true});
        }
    }
    if (ui.scrollTo && (panelEl || gearEl)) {
        // The target can sit in the open panel or in the picker beside it.
        const target = gearEl?.querySelector<HTMLElement>('#' + ui.scrollTo) ?? panelEl?.querySelector<HTMLElement>('#' + ui.scrollTo);
        ui.scrollTo = null;
        if (target) {
            target.scrollIntoView({block: 'start'});
            target.classList.add('flash');
            flashId = target.id;
            window.setTimeout(() => { flashId = null; }, 1600);
        }
    } else if (flashId && (panelEl || gearEl)) {
        // Keep the highlight across the panel's regular refreshes until it fades.
        (gearEl?.querySelector('#' + flashId) ?? panelEl?.querySelector('#' + flashId))?.classList.add('flash', 'flash-hold');
    }
    // The run panel centers in the open map area between the side panels. When that area is
    // too narrow, it spans the whole map and sits behind the side panels instead.
    // Roomy means the panel fits at its minimum width (RUN_PANEL_MIN in the CSS) with its margins,
    // so its two columns never wrap just because side panels are open.
    if (battleActive()) {
        if (!battleEl.isConnected) world.appendChild(battleEl);
        world.classList.add('battle');
        const quest = quests[state.adventurers.find(a => a.id === ui.hero)?.run?.questKey ?? ''];
        // A raid fights on its home quest's ground, so it takes that quest's colour and backdrop.
        const baseKey = (quest?.raid ? raids[quest.raid].home : undefined) ?? quest?.endless?.baseKey ?? quest?.key ?? '';
        battleEl.style.setProperty('--site', questLooks[baseKey]?.color ?? '#7a6a58');
        // The arena draws the background itself; the view around it goes black to match.
        battleEl.classList.toggle('has-bg', !!backgroundUrl(baseKey));
        runEl?.remove();
        runEl = null;
        // The raid strip's row of waiting heroes scrolls sideways: keep its place across rebuilds.
        const cardsLeft = stripEl?.querySelector('.raidcards')?.scrollLeft ?? 0;
        stripEl = swapPanel(stripEl, renderRunStrip(ctx), el => battleEl.appendChild(el));
        const cards = stripEl?.querySelector<HTMLElement>('.raidcards');
        if (cards && !cards.dataset.drag) { cards.dataset.drag = '1'; dragScroll(cards); cards.scrollLeft = cardsLeft; }
        if (combatView.el.parentElement !== battleStage) {
            battleStage.appendChild(combatView.el);
            combatView.el.classList.add('big');
            battleFit = '';
        }
        placeBattle();
        detailEl = swapPanel(detailEl, renderMaterialDetail(ctx), el => map.appendChild(el));
        return;
    }
    if (battleEl.isConnected) {
        battleEl.remove();
        stripEl?.remove();
        stripEl = null;
        world.classList.remove('battle');
        combatView.el.remove();
        combatView.el.classList.remove('big');
        combatView.el.style.zoom = '';
    }
    const roomy = world.clientWidth >= RUN_PANEL_MIN + 32;
    const runParent = roomy ? world : map;
    // The combat view is never moved into the rebuilt panel: moving a node replays its animations.
    // It sits in the same parent, just after the run panel, and is placed over the panel's empty slot.
    if (runEl && runEl.parentElement !== runParent) { runEl.remove(); }
    // Narrow screens skip the run panel: it's too tall to fit there, and the battle view shows the run.
    runEl = swapPanel(runEl, narrowScreen.matches ? null : renderRunPanel(ctx), el => combatView.el.parentElement === runParent
        ? runParent.insertBefore(el, combatView.el)
        : runParent.appendChild(el));
    if (runEl?.querySelector('.arena-slot')) {
        if (combatView.el.parentElement !== runParent) runParent.appendChild(combatView.el);
        placeCombatView();
    } else {
        combatView.el.remove();
    }
    detailEl = swapPanel(detailEl, renderMaterialDetail(ctx), el => map.appendChild(el));
}

// ---------------- View across reloads ----------------
// Game speed, open panels, selections and scroll positions are kept in this browser, so a reload (a new build)
// comes back to the same view. Panels are matched by their label for scroll.
const VIEW_KEY = 'guildwright-view';
const VIEW_FIELDS = ['panel', 'stripOpen', 'benchOpen', 'shopOpen', 'picker', 'hero', 'runPanel', 'view', 'selectedSlot', 'selectedEncounter', 'bench', 'materialDetail', 'statFilters', 'compareBeside', 'showEquipped', 'hideTooHigh', 'statExplorer', 'questTab', 'lastQuest', 'hideItemIcons', 'craftedCollapsed', 'codex'] as const;
function saveView() {
    try {
        const scroll: Record<string, number> = {};
        document.querySelectorAll<HTMLElement>('.panel-body').forEach(body => {
            const label = body.closest('[aria-label]')?.getAttribute('aria-label');
            if (label && body.scrollTop > 0) scroll[label] = body.scrollTop;
        });
        const view: Record<string, unknown> = {scroll, speed, theme};
        for (const f of VIEW_FIELDS) view[f] = ui[f];
        localStorage.setItem(VIEW_KEY, JSON.stringify(view));
    } catch { /* storage unavailable: the view just isn't kept */ }
}
function restoreView() {
    let view: Record<string, unknown> | null = null;
    try { view = JSON.parse(localStorage.getItem(VIEW_KEY) ?? 'null'); } catch { view = null; }
    const before = {...ui};
    if (view && [1, 4, 16].includes(view.speed as number)) speed = view.speed as number;
    if (view && ['auto', 'light', 'dark'].includes(view.theme as string)) { theme = view.theme as Theme; applyTheme(); }
    if (view) for (const f of VIEW_FIELDS) if (f in view) (ui as unknown as Record<string, unknown>)[f] = view[f];
    // A saved bench draft can outlive its save (a reset in another tab, a cleared save): keep only
    // materials this game still has.
    const owned = (key: string | null) => !!key && (state.materials[key] ?? 0) > 0;
    if (ui.bench) ui.bench = {...ui.bench, base: (ui.bench.base ?? []).filter(owned), decorations: (ui.bench.decorations ?? []).map(k => owned(k) ? k : null)};
    try {
        renderAll();
    } catch (e) {
        // A view that no longer fits the save (a hero gone, a quest renamed) starts closed.
        console.warn('Discarding saved view', e);
        Object.assign(ui, before);
        renderAll();
        return;
    }
    const scroll = (view?.scroll ?? {}) as Record<string, number>;
    document.querySelectorAll<HTMLElement>('.panel-body').forEach(body => {
        const label = body.closest('[aria-label]')?.getAttribute('aria-label');
        if (label && scroll[label]) body.scrollTop = scroll[label];
    });
}

// Whether a hero's card opens their run panel: on a quest, or back from one and resting (a Rift
// Walk run or Expedition has no assignment, but its rest and recovery show there all the same).
function runToShow(hero: Adventurer): boolean {
    // (Rift Walk: a hand-played run's recap stays on show once it's over, however it ended.)
    return !!hero.run && (!!hero.assignment || hero.activity.kind === 'resting' || hero.activity.kind === 'expedition'
        || !!state.riftWalk && hero.activity.kind === 'idle' && !!hero.run.stats);
}

// Rift Walk worlds: a raid's battle view is always its room, played by hand (action/run.ts
// createRaidRun); the auto-battle's raid scene never shows. Picking another hero fighting in the line
// hands them the room where it stands; picking one waiting or recovering names them over the room,
// which plays on with its own hero. The room stays up (paused while hidden) until the attempt ends,
// and waits while a quest run's room is open (one room at a time).
function syncRaidRoom() {
    if (!state.riftWalk) return;
    const raidRoom = arenaRaid();
    if (raidRoom === undefined && arenaRunOpen()) return;
    const hero = state.adventurers.find(a => a.id === ui.hero) ?? state.adventurers[0];
    const member = hero ? heroRaid(state, hero.id) : undefined;
    if (raidRoom !== undefined) {
        if (!member || member.def.key !== raidRoom) return;
        const fighting = member.attempt.line.includes(hero!.id) && hero!.activity.kind === 'fighting';
        if (fighting && arenaRun()?.hero.id !== hero!.id) arenaTakeOver(hero!.id);
        arenaWatch(fighting ? null : hero!.id);
        return;
    }
    if (!member || ui.view !== 'battle') return;
    const run = createRaidRun(state, hero!, member.def.key);
    if (!run) return;
    // Opened by the page loading (a reload): held until the room is clicked, as a quest run is.
    openArena(state, run.hero, () => { saveGame(state); renderAll(); }, run, world, !booted);
    if (run.hero !== hero) arenaWatch(hero!.id);
}
// Set once the page has loaded and the game loop starts.
let booted = false;

// On a quest: an auto-battle run, or the Rift Walk run that's open.
function onQuest(hero: Adventurer): boolean {
    return !!(hero.run && hero.assignment) || hero.activity.kind === 'rift' || arenaRun()?.hero.id === hero.id;
}

function renderAll() {
    document.body.classList.toggle('no-item-icons', !!ui.hideItemIcons);
    syncRaidRoom();
    // A Rift Walk run stands in for the battle view: the map in its place pauses it. It's that
    // hero's battle view only: with another hero selected, the map shows (and the run waits).
    // A raid's room is every raid hero's (fighting, waiting or recovering).
    const selected = ui.hero ?? state.adventurers[0]?.id;
    const raidRoom = arenaRaid();
    if (arenaRunOpen() && ui.view === 'battle' && (raidRoom ? heroRaid(state, selected ?? '')?.def.key !== raidRoom : arenaRun()?.hero.id !== selected)) ui.view = 'map';
    if (arenaRunOpen()) setArenaShown(ui.view === 'battle');
    renderHud();
    updateMap();
    renderPanelNow();
    renderGuide();
    // A quest's fight in view (battle view, Rift Walk room, or the run panel's small viewer over the
    // map) plays the quest track; anything else the map track.
    syncMusicScene();
}
// The quest track while a quest's fight is in view (battle view, Rift Walk room, or the run panel's
// small viewer over the map), the boss track when that fight is a boss's, else the map track.
// Checked on every render and twice a second (fights move on without a render).
function syncMusicScene() {
    const rift = arenaRunOpen() && ui.view === 'battle';
    const watched = battleActive() || !!runEl?.querySelector('.arena-slot');
    if (!rift && !watched) { setMusicScene('map'); return; }
    let boss = rift && arenaBossRoom();
    if (!rift) {
        const a = (state.adventurers.find(x => x.id === ui.hero) ?? state.adventurers[0])?.activity;
        if (a?.kind === 'fighting') {
            const q = quests[a.questKey];
            boss = q?.encounters[a.encounterIndex]?.tier === 'R' || a.monsters.some(m => m.key === q?.boss?.monster);
        }
    }
    setMusicScene(boss ? 'boss' : 'quest');
}
setInterval(syncMusicScene, 500);

// ---------------- Opening guidance ----------------
// The map site (or hero card) the current guidance card points to pulses.
// Whether the panel a guidance step points to is open.
// The map is in view: not the battle view, and on phones no panel covering it.
function mapShown(): boolean {
    return ui.view !== 'battle' && !(narrowScreen.matches && panelsOpen());
}
function guideTargetOpen(t: GuideTarget | null): boolean {
    if (!t) return false;
    switch (t.kind) {
        case 'map': return mapShown();
        case 'merchant': return !!ui.shopOpen;
        case 'bench': return ui.benchOpen;
        case 'guild': return ui.panel?.kind === 'guild';
        case 'quest': return ui.panel?.kind === 'quest' && ui.panel.key === t.key;
        case 'hero': return ui.panel?.kind === 'adventurer';
        // The encounter strip's target is on screen (battle view strip or the run panel).
        case 'recall': return !!visibleEls('[data-guide="recall"]').length || ui.panel?.kind === 'adventurer';
    }
}
// The data-guide value panels put on the controls each step is finished with.
function guideFocusKey(t: GuideTarget | null): string | null {
    if (!t) return null;
    if (t.kind === 'quest') return t.focus ?? 'send';
    if (t.kind === 'merchant') return state.guide?.bought ? 'bench' : 'buy';
    if (t.kind === 'hero') return 'equip';
    if (t.kind === 'bench') return craftFocusKey();
    // The strip when it's on screen, else the character panel's Show run.
    if (t.kind === 'recall') return visibleEls('[data-guide="recall"]').length ? 'recall' : 'showrun';
    return t.kind === 'guild' ? t.focus ?? null : null;
}
// A trophy is waiting for its first slot: the guild site and the trophy slots pulse alongside any other step.
function trophyWaiting(): boolean {
    return Object.keys(state.trophies ?? {}).some(k => trophies[k]?.kind !== 'endless') && (state.guild.trophySlots ?? 0) > 0 && !anyTrophyEquipped();
}
let focusedSite: string | null = null;
// Brings a pulsing map site into view: centered across, a quarter of the way down.
function focusSite(id: string, at: {x: number, y: number} | undefined) {
    if (!at || focusedSite === id) return;
    focusedSite = id;
    const w = world.clientWidth, hgt = world.clientHeight;
    if (!w || !hgt) { focusedSite = null; return; }
    pan.x = w / 2 - at.x;
    pan.y = hgt * 0.25 - at.y;
    userPanned = true;
    if (!reducedMotion()) {
        canvas.style.transition = 'transform 450ms ease';
        world.style.transition = 'background-position 450ms ease';
        window.setTimeout(() => { canvas.style.transition = ''; world.style.transition = ''; }, 500);
    }
    clampPan();
}
function guideKeys(): Set<string> {
    // The bench marks a skipped decoration slot only while that hint applies.
    return new Set([guideFocusKey(guideTarget), trophyWaiting() ? 'trophy' : null, 'deco'].filter((k): k is string => !!k));
}
function markGuide(root: Element) {
    const keys = guideKeys();
    // Panels rebuild a few times a second; each glow is set to the same phase of one shared clock so
    // a rebuilt control carries on glowing instead of restarting (0.9 s alternate = 1.8 s cycle).
    const phase = `-${Math.round(performance.now() % 1800)}ms`;
    root.querySelectorAll<HTMLElement>('[data-guide]').forEach(el => {
        const on = keys.has(el.dataset.guide!);
        if (on && !el.classList.contains('guide-hl')) el.style.animationDelay = phase;
        el.classList.toggle('guide-hl', on);
    });
}
function applyGuidePulse() {
    const t = guideTarget;
    const open = guideTargetOpen(t);
    const trophy = trophyWaiting() && !focusStep;
    const guildOpen = ui.panel?.kind === 'guild';
    benchSiteEl?.classList.toggle('pulse', t?.kind === 'bench' && !open);
    merchantEl?.classList.toggle('pulse', t?.kind === 'merchant' && !open);
    guildSiteEl?.classList.toggle('pulse', (t?.kind === 'guild' || trophy) && !guildOpen);
    // The HUD's place buttons pulse with their map sites, so the step can be found from the battle view.
    for (const {key, el} of hudActionEls) {
        el.classList.toggle('pulse', key === 'bench' ? t?.kind === 'bench' && !open
            : key === 'merchant' ? t?.kind === 'merchant' && !open
            : key === 'guild' ? (t?.kind === 'guild' || trophy) && !guildOpen
            // A quest step in the battle view: the way back to the map pulses.
            : key === 'view' ? ui.view === 'battle' && t?.kind === 'quest' && t.focus !== 'modifier' && !open
                || t?.kind === 'recall' && !open
            : key === 'quest' ? t?.kind === 'quest' && t.focus === 'modifier' && !open
            : false);
        // The map step: the map button on phones, the map/battle switch on wide screens.
        if (t?.kind === 'map' && !open && key === (narrowScreen.matches ? 'map' : 'view')) el.classList.add('pulse');
    }
    // A plus on the guild hall once the next expansion's fame is reached: green when the gold is there too.
    const next = nextExpansion(state);
    const badge = next && state.fame >= next.fame ? state.gold >= next.gold ? 'ready' : 'short' : null;
    for (const el of [guildSiteEl, hudActionEls.find(a => a.key === 'guild')?.el]) {
        if (!el) continue;
        el.classList.toggle('xbadge', !!badge);
        el.classList.toggle('short', badge === 'short');
    }
    // The peddler's new stock: a count on the road site and the HUD button until it's opened.
    if (state.peddler && ui.panel?.kind === 'peddler' && peddlerHere(state)) state.peddler.seenVisit = state.peddler.visits;
    const fresh = unseenOffers(state);
    // (The site's badge sits on its glyph, so the count goes there.)
    for (const [el, label] of [[peddlerEl, peddlerEl?.querySelector<HTMLElement>('.glyph')], [hudActionEls.find(a => a.key === 'peddler')?.el, null]] as const) {
        if (!el) continue;
        el.classList.toggle('nbadge', fresh > 0);
        const at = label ?? el;
        if (fresh) at.dataset.fresh = String(fresh); else delete at.dataset.fresh;
    }
    // Controls inside open panels that finish the step.
    markGuide(document.body);
    document.querySelectorAll<HTMLElement>('.guide-hl:not([data-guide])').forEach(el => el.classList.remove('guide-hl'));
    // The pulsing map site scrolls into view once each time the step changes.
    const site = t && !open ? (t.kind === 'quest' ? t.focus === 'modifier' ? null : ['quest:' + t.key, quests[t.key].mapPosition] as const
        : t.kind === 'merchant' ? ['merchant', sites.merchant] as const
        : t.kind === 'bench' ? ['bench', sites.bench] as const
        : t.kind === 'guild' ? ['guild', sites.guild] as const : null)
        : trophy && !guildOpen ? ['guild', sites.guild] as const : null;
    if (site) focusSite(site[0], site[1]); else if (!t) focusedSite = null;
    for (const key of questOrder) questSiteEls[key]?.classList.toggle('pulse', t?.kind === 'quest' && t.focus !== 'modifier' && t.key === key && !open);
    const heroId = ui.hero ?? state.adventurers[0]?.id;
    heroCards.forEach(card => card.el.classList.toggle('pulse', t?.kind === 'hero' && card.hero.id === heroId && !open));
    // The guidance card hides while its panel is open, and comes back if the panel closes with the step undone.
    // Focus steps keep their card up, pointing at the control inside the panel.
    if (guideEl) { guideEl.hidden = open && !focusStep; placeGuide(); }
}
// Cards that stay until their step is done: buy from the merchant after the first run, equip what
// was bought, save for the crafting bench, then craft something.

let guideEl: HTMLElement | null = null;
let guideSig = '';
type GuideTarget = {kind: 'quest', key: string, focus?: string} | {kind: 'map'} | {kind: 'merchant'} | {kind: 'bench'} | {kind: 'hero'} | {kind: 'guild', focus?: string} | {kind: 'recall'};
// Tutorial chains a focus step belongs to. Skipping any step skips the rest of its chain.
type GuideChain = 'quest' | 'gear' | 'recall' | 'craft' | 'trophy';
// openText replaces text on a focus step once its panel is open, naming the control to press.
interface GuideStep {text: string, openText?: string, target: GuideTarget, chain?: GuideChain}
// The cards only say what to do; the map sites and the controls that do it pulse, so players learn
// where things are instead of following a shortcut.
function guideStep(ignoreDialogs = false): GuideStep | null {
    const g = state.guide ??= {};
    // The first run is over however it ended: a defeat, a full clear, a stop point, or a recall.
    // A hero with a run record who isn't on the road or fighting has finished it.
    if (!g.firstRunDone && state.adventurers.some(a => a.run && (a.run.defeatedAt !== undefined || a.run.cleared >= Math.min(a.run.stopAt, quests[a.run.questKey].encounters.length - 1)
        || a.run.number > 1 || (a.activity.kind !== 'fighting' && a.activity.kind !== 'traveling')))) {
        g.firstRunDone = true;
    }
    // Rift Walk worlds skip the auto-battle's guided steps, and none show over the room.
    if (state.riftWalk || arenaOpen()) return null;
    // A story or tutorial dialog comes first; the steps wait until it's dismissed.
    if (!ignoreDialogs && pendingDialog()) return null;
    const tutorials = !g.skipAll;
    const started = anyRunStarted();
    if (!g.firstRunDone && !started && state.adventurers.length && tutorials && !g.skipped?.quest) {
        const first = questOrder.find(k => isQuestUnlocked(state, k));
        if (first) {
            const hero = state.adventurers.find(a => a.id === ui.hero) ?? state.adventurers[0];
            return {text: `Send ${hero.name} on a quest: open ${quests[first].name} and start a run to bring back gold and materials.`, target: {kind: 'quest', key: first}, chain: 'quest', openText: `Press Send to start ${hero.name}'s first run.`};
        }
    }
    if (!tutorials) return null;
    if (g.firstRunDone && !g.bought && !hasBench(state)) {
        // Give the rest a moment first: 5 seconds, or until the hero is back to half HP if sooner.
        const resting = state.adventurers.find(a => a.activity.kind === 'resting');
        // The wait starts once "Back at the Guild" is dismissed (a pending dialog returns above). Half HP
        // only cuts it short if the hero was still under half then.
        const halfHp = !resting || resting.hp >= getCachedStats(state, resting).maxHealth / 2;
        if (gearWaitSince === null) { gearWaitSince = performance.now(); gearWaitFromHalf = halfHp; }
        if (!(halfHp && !gearWaitFromHalf) && performance.now() - gearWaitSince < GEAR_WAIT_MS) return null;
        // From the battle view (or a phone panel over the map), the map comes first.
        if (!mapShown() && !ui.shopOpen) return {text: 'Open the map to see the places your guild can visit.', target: {kind: 'map'}, chain: 'gear'};
        return {text: 'Visit the merchant to buy equipment and become stronger.', target: {kind: 'merchant'}, chain: 'gear', openText: 'Buy a piece of gear. Anything here will make your hero stronger.'};
    }
    if (g.bought && !g.equipped) {
        const hero = state.adventurers.find(a => a.id === ui.hero) ?? state.adventurers[0];
        return {text: `Equip your new gear to become stronger: open ${hero?.name ?? 'your hero'}'s card at the top and pick an equipment slot.`, target: {kind: 'hero'}, chain: 'gear', openText: 'Pick the slot for your new gear, then choose the item to put it on.'};
    }
    const recall = recallStep();
    if (recall) return recall;
    // Once any world has bought a bench, later and restarted worlds aren't told to save for one again.
    if (!g.benchTaught && (hasBench(state) || Object.values(state.worlds?.others ?? {}).some(w => hasBench(w)))) g.benchTaught = true;
    if (g.equipped && !hasBench(state) && !g.benchTaught) {
        return {text: `Save ${BENCH_PRICE} gold for a crafting bench at the merchant, and make your own gear (${Math.min(state.gold, BENCH_PRICE)}/${BENCH_PRICE}).`, target: {kind: 'merchant'}};
    }
    if (state.benchOwned === true && !g.crafted && !g.skipped?.craft) {
        // The lesson starts with every stat filter off, so no item types or materials are hidden.
        if (!craftFiltersCleared) { craftFiltersCleared = true; ui.statFilters = []; }
        return craftStep();
    }
    // The first trophy: send them to the guild hall to put it in a slot.
    if (!g.trophyTaught && anyTrophyEquipped()) g.trophyTaught = true;
    if (!g.trophyTaught && !g.skipped?.trophy && trophyWaiting()) {
        return {text: 'You have completed an achievement and obtained a new trophy for your guild. Visit the guild to display your new trophy for global bonuses!',
            target: {kind: 'guild', focus: 'trophy'}, chain: 'trophy',
            openText: ui.trophyPick != null ? 'Choose your new trophy to display it in this slot.' : 'Pick an empty trophy slot to display your new trophy.'};
    }
    // Once a modifier is unlocked, point at the toggles until one is flipped.
    // A guild that has already run with modifiers (an older save) skips it.
    if (!g.modifierToggled && (state.adventurers.some(a => Object.values(a.questModifiers ?? {}).some(m => m.length)) || questOrder.some(k => (getQuestProgress(state, k).bestModifiedClear ?? 0) > 0))) g.modifierToggled = true;
    if (!g.modifierToggled && g.crafted) {
        const hasMods = (k: string) => isQuestUnlocked(state, k) && quests[k].modifiers.some(def => !def.exclusive && isModifierUnlocked(state, quests[k], def.key));
        // Prefer the quest the HUD quest button opens, the step's target.
        const hudKey = hudQuestKey();
        const withMods = hudKey && hasMods(hudKey) ? hudKey : questOrder.find(hasMods);
        // Opening a quest panel while the step shows finishes it: the modifiers are right there.
        if (withMods && ui.panel?.kind === 'quest') g.modifierToggled = true;
        else if (withMods) {
            return {text: `Quest modifiers are open: in ${quests[withMods].name}, turn one on to make runs harder for better rewards.`, target: {kind: 'quest', key: withMods, focus: 'modifier'}};
        }
    }
    return null;
}
// When the merchant step first came due this session (see GEAR_WAIT_MS).
let gearWaitSince: number | null = null;
let gearWaitFromHalf = false;
let craftFiltersCleared = false;
const GEAR_WAIT_MS = 5000;
let guideTarget: GuideTarget | null = null;
let guideChain: GuideChain | null = null;
// A focus step: an early tutorial step whose action can be taken right now. The screen goes grey
// apart from its card and the control to press, nothing else takes clicks or keys, the game
// pauses, and Skip / Skip all tutorials sit at the bottom.
let focusStep = false;
function renderGuide() {
    renderDialog();
    const due = pendingDialog();
    const dialogDue = !!due && (due.ready?.() ?? true);
    let step = dialogDue ? null : guideStep();
    // A dialog that is due (shown or waiting its turn) has the gate; otherwise the card's section, or none.
    if (!dialogDue && !tutorialGate(stepSection(step))) step = null;
    guideTarget = step?.target ?? null;
    guideChain = step?.chain ?? null;
    focusStep = !!guideChain;
    // Leaving focus: the old focus card fades out as a copy while the next card (if any) takes over.
    // Done before applyGuidePulse, which may hide the old card for the next step's target.
    if (guideEl?.isConnected && guideEl.classList.contains('focus') && !focusStep && !guideEl.hidden) {
        const ghost = guideEl.cloneNode(true) as HTMLElement;
        ghost.classList.add('leaving');
        ghost.removeAttribute('role');
        guideEl.replaceWith(ghost);
        guideEl = null;
        guideSig = '\u0000';
        window.setTimeout(() => ghost.remove(), FOCUS_OUT_MS);
    }
    applyGuidePulse();
    const text = step && focusStep && step.openText && guideTargetOpen(step.target) ? step.openText : step?.text ?? '';
    const sig = step ? `${step.chain ?? ''}|${text}` : '';
    if (sig === guideSig && (!guideEl || guideEl.isConnected)) { placeGuide(); return; }
    guideSig = sig;
    guideEl?.remove();
    guideEl = step ? h('div', {class: 'guidecard' + (focusStep ? ' focus' : ''), role: 'status'},
        h('span', {class: 'grow'}, text),
    ) : null;
    if (guideEl) {
        guideEl.hidden = guideTargetOpen(guideTarget) && !focusStep;
        guideEl.appendChild(h('span', {class: 'guidearrow', 'aria-hidden': 'true'}));
        document.body.appendChild(guideEl);
    }
    if (focusStep) { skipBarEl.hidden = false; skipBarEl.classList.remove('leaving'); window.clearTimeout(barTimer); }
    else if (!skipBarEl.hidden && !skipBarEl.classList.contains('leaving')) {
        skipBarEl.classList.add('leaving');
        barTimer = window.setTimeout(() => { skipBarEl.hidden = true; skipBarEl.classList.remove('leaving'); }, FOCUS_OUT_MS);
    }
    placeGuide();
}
let barTimer = 0;
// The element the guidance card points at: the HUD button for a place, the hero's HUD card, or for a
// quest the map site (the battle view's way back to the map while in battle).
function guideAnchor(): HTMLElement | null {
    const t = guideTarget;
    if (!t) return null;
    // A focus step with its panel open points at the control to press.
    if (focusStep && guideTargetOpen(t)) return focusTargets()[0] ?? null;
    const hud = (key: string) => hudActionEls.find(a => a.key === key)?.el ?? null;
    switch (t.kind) {
        case 'recall': return hud('view');
        case 'map': return hud(narrowScreen.matches ? 'map' : 'view');
        case 'merchant': return hud('merchant');
        case 'bench': return hud('bench');
        case 'guild': return hud('guild');
        case 'hero': {
            const heroId = ui.hero ?? state.adventurers[0]?.id;
            return heroCards.find(c => c.hero.id === heroId)?.el ?? null;
        }
        case 'quest': return t.focus === 'modifier' ? hud('quest') : ui.view === 'battle' ? hud('view') : questSiteEls[t.key] ?? null;
    }
}
// Places the card just under its anchor (above it when there's no room below), kept on screen,
// with the arrow pointing at the anchor. Runs every frame while the card shows, since the map pans.
let guideFrame = 0;
function placeGuide() {
    cancelAnimationFrame(guideFrame);
    const el = guideEl;
    const showing = !!el && el.isConnected && !el.hidden;
    document.body.classList.toggle('guiding', showing);
    updateVeil();
    if (!showing) return;
    const anchor = guideAnchor();
    // Crafting steps inside the open bench, and the buy step in the merchant: the card sits above all
    // the lit choices (their combined box), so it covers none of them; below only when there's no room above.
    const group = focusStep && (guideTarget?.kind === 'bench' || guideTarget?.kind === 'merchant') && guideTargetOpen(guideTarget) ? focusTargets() : [];
    // Merchant offers: the whole offer card counts, so the card doesn't cover an item's name.
    const r = group.length ? unionRect(group.map(e => e.closest<HTMLElement>('.shopcard') ?? e)) : anchor?.isConnected ? anchor.getBoundingClientRect() : null;
    const vw = document.documentElement.clientWidth, vh = window.innerHeight;
    if (!r || !r.width) {
        // A focus card that loses its anchor (a skip, or the step just finished) stays where it was
        // while it fades out, instead of jumping to the floating spot.
        // (Also while the step is still marked current: a click that finishes it re-renders the panels
        // before the guide catches up, e.g. Craft + equip.)
        if (el.classList.contains('focus') && el.style.top && !el.classList.contains('floating')) { guideFrame = requestAnimationFrame(placeGuide); return; }
        el.classList.add('floating');
        el.style.left = el.style.top = '';
    } else {
        el.classList.remove('floating');
        const w = el.offsetWidth, hgt = el.offsetHeight, gap = 12;
        const cx = r.left + r.width / 2;
        const left = Math.max(8, Math.min(vw - w - 8, cx - w / 2));
        const roomBelow = r.bottom + gap + hgt <= vh - 8, roomAbove = r.top - gap - hgt >= 8;
        const below = group.length ? !roomAbove && roomBelow : roomBelow || !roomAbove;
        el.classList.toggle('above', !below);
        el.style.left = `${Math.round(left)}px`;
        el.style.top = `${Math.round(below ? r.bottom + gap : Math.max(8, r.top - gap - hgt))}px`;
        el.style.setProperty('--arrow-x', `${Math.round(Math.max(14, Math.min(w - 14, cx - left)))}px`);
    }
    guideFrame = requestAnimationFrame(placeGuide);
}

function unionRect(els: HTMLElement[]): {left: number, right: number, top: number, bottom: number, width: number, height: number} {
    const rs = els.map(e => e.getBoundingClientRect());
    const left = Math.min(...rs.map(r => r.left)), right = Math.max(...rs.map(r => r.right));
    const top = Math.min(...rs.map(r => r.top)), bottom = Math.max(...rs.map(r => r.bottom));
    return {left, right, top, bottom, width: right - left, height: bottom - top};
}

// ---------------- Onboarding: focus steps, skips and dialogs (v342) ----------------

function anyRunStarted(): boolean {
    return state.adventurers.some(a => a.run) || questOrder.some(k => getQuestProgress(state, k).runs > 0);
}
// Elements on screen matching a selector: laid out, in the viewport, and not covered by something
// else (a map site under the battle view). The veil, card and Skip bar are ignored for the test.
function visibleEls(selector: string): HTMLElement[] {
    const overlays = [veilEl, skipBarEl, guideEl].filter((el): el is HTMLElement => !!el);
    const before = overlays.map(el => el.style.pointerEvents);
    overlays.forEach(el => { el.style.pointerEvents = 'none'; });
    const out = [...document.querySelectorAll<HTMLElement>(selector)].filter(el => {
        const r = el.getBoundingClientRect();
        if (!(r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth)) return false;
        const x = Math.min(window.innerWidth - 1, Math.max(0, r.left + r.width / 2)), y = Math.min(window.innerHeight - 1, Math.max(0, r.top + r.height / 2));
        const hit = document.elementFromPoint(x, y);
        return !!hit && (hit === el || el.contains(hit) || hit.contains(el));
    });
    overlays.forEach((el, i) => { el.style.pointerEvents = before[i]; });
    return out;
}
// What a focus step lets the player press: the control inside the open panel, or else the pulsing
// map site and HUD button (or hero card) that open it.
function focusTargets(): HTMLElement[] {
    const t = guideTarget;
    if (!t || !focusStep) return [];
    if (guideTargetOpen(t)) {
        const key = guideFocusKey(t);
        return key ? visibleEls(`[data-guide="${key}"].guide-hl`) : [];
    }
    return visibleEls('.pulse');
}
// The encounter strip tutorial: after the first gear is on (or that chain is skipped), have the
// hero turn back at the third C of their quest. Skipped for a guild that has used the strip, and
// for one already past the first craft (saves from before this step existed).
function thirdCommon(questKey: string): number | undefined {
    return quests[questKey].encounters.map((e, i) => e.tier === 'C' ? i : -1).filter(i => i >= 0)[2];
}
function recallStep(): GuideStep | null {
    const g = state.guide ??= {};
    if (!g.equipped || g.recallTaught || g.stripUsed || g.crafted || g.skipAll || g.skipped?.recall) return null;
    // A stop point short of the end means the strip has been used.
    if (state.adventurers.some(a => a.run && a.run.stopAt < quests[a.run.questKey].encounters.length - 1)) { g.stripUsed = true; return null; }
    const hero = state.adventurers.find(a => a.id === ui.hero) ?? state.adventurers[0];
    const run = hero?.run;
    const third = run ? thirdCommon(run.questKey) : undefined;
    if (!run || quests[run.questKey].endless || third === undefined || !hero.assignment) return null;
    // Wait for the hero's next arrival at that encounter, then hold it there until the lesson is done.
    if (!g.stripDue) {
        const a = hero.activity;
        if (a.kind !== 'fighting' || a.questKey !== run.questKey || a.encounterIndex < third) return null;
        g.stripDue = true;
    }
    const strip = visibleEls('[data-guide="recall"]').length > 0;
    const text = strip
        ? `Runs don't have to go all the way. Click this third C on the encounter strip and ${hero.name} will head home after this fight, keeping what they found. Heroes recover much faster when they retreat before they are defeated.`
        : ui.panel?.kind === 'adventurer'
            ? `${hero.name} has reached the third encounter. Press Show run to watch, and to see the encounter strip.`
            : `${hero.name} has reached the third encounter. Open the battle to see the encounter strip.`;
    return {text, target: {kind: 'recall'}, chain: 'recall'};
}

// The crafting lesson, from buying the bench to the first craft: open the bench (its map site or
// the HUD button), pick an item type a material in storage can make, fill the first base slot,
// then add a decoration or close the picker, then Craft or Craft + equip.
function craftFocusKey(): string {
    if (!state.guide?.craftTypePicked) return 'craft-type';
    if (!ui.bench.base.length) return 'craft-base';
    return ui.picker ? 'craft-deco' : 'craft-make';
}
function craftStep(): GuideStep {
    const key = ui.benchOpen ? craftFocusKey() : null;
    const narrow = narrowScreen.matches;
    const text = !key ? 'You have a crafting bench. Open it to make your own gear from the materials your heroes bring back.'
        : key === 'craft-type' ? (narrow && !ui.typeOpen ? 'Pick an item type to craft: open the item type list.' : 'Pick an item type that one of your materials can make. The lit ones can.')
        : key === 'craft-base' ? (ui.picker?.kind === 'base' ? 'Choose a base material. It sets the item\'s main stats.' : 'Press Add base material to choose what the item is made of.')
        : key === 'craft-deco' ? 'Add a decoration for extra stats, or close the picker to skip it.'
        : 'Make it: Craft + equip puts it straight on your hero, or Craft keeps it in storage.';
    return {text, target: {kind: 'bench'}, chain: 'craft'};
}

function skipChain(chain: GuideChain) {
    const g = state.guide ??= {};
    g.skipped = {...g.skipped, [chain]: true};
    // Skipping the gear lessons unlocks what finishing them would: Buy + Equip at the merchant.
    if (chain === 'gear') Object.assign(g, {bought: true, equipped: true, manualEquip: true});
    if (chain === 'recall') g.recallTaught = true;
    // Skipping the crafting lesson counts as the first craft, which is what later steps wait on.
    if (chain === 'craft') g.crafted = true;
    if (chain === 'trophy') g.trophyTaught = true;
}
function skipAllTutorials() {
    const g = state.guide ??= {};
    for (const chain of ['quest', 'gear', 'recall', 'craft', 'trophy'] as const) skipChain(chain);
    g.skipAll = true;
    // Tutorial dialogs go too; story dialogs still show.
    g.seen = {...g.seen, ...Object.fromEntries(dialogs.filter(d => !d.story).map(d => [d.key, true]))};
}
const skipBarEl = h('div', {class: 'skipbar', role: 'group', 'aria-label': 'Tutorial'},
    h('span', {class: 'muted small'}, 'Game paused'),
    h('button', {class: 'btn', onclick: () => { if (guideChain) skipChain(guideChain); afterSkip(); }}, 'Skip'),
    h('button', {class: 'btn', onclick: () => { skipAllTutorials(); afterSkip(); }}, 'Skip all tutorials'),
);
skipBarEl.hidden = true;
document.body.appendChild(skipBarEl);
function afterSkip() {
    saveGame(state);
    renderAll();
}
// The grey veil: greys out and blocks the screen apart from holes over the focus targets.
const veilEl = h('div', {class: 'focusveil', 'aria-hidden': 'true'});
document.body.appendChild(veilEl);
let veilSig = '';
let scrolledFor = '';
function updateVeil() {
    const targets = focusStep && !dialogEl ? focusTargets() : [];
    // A target scrolled out of its panel is brought into view, once per step.
    const onScreen = (el: HTMLElement) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight; };
    if (focusStep && !dialogEl && !targets.some(onScreen) && guideTarget && guideTargetOpen(guideTarget)) {
        const key = guideFocusKey(guideTarget);
        const hidden = key ? document.querySelector<HTMLElement>(`[data-guide="${key}"].guide-hl`) : null;
        if (hidden && scrolledFor !== guideSig) { scrolledFor = guideSig; hidden.scrollIntoView({block: 'center'}); }
    }
    // The hero step's card scrolled out of the hero row: bring it back so the step can be done.
    if (focusStep && !dialogEl && !targets.length && guideTarget?.kind === 'hero' && !guideTargetOpen(guideTarget)) {
        const bar = hud.querySelector<HTMLElement>('.hud-heroes');
        if (bar) keepHeroInView(bar);
    }
    // A step whose control isn't on screen at all (nothing affordable) doesn't lock up.
    const on = targets.length > 0;
    const focusing = focusStep && !dialogEl;
    // Entering focus: clicks are blocked at once, the grey fades in, then the game pauses, then the
    // card fades in, and the Skip bar last. The next step of a chain keeps the grey up and only fades
    // its new card in. Leaving: the card and bar fade out, then the grey, which no longer blocks
    // clicks; a focus step that comes back while it fades picks up where it was, with no restart.
    if (!focusing) {
        if (focusSince !== null && veilEl.classList.contains('on') && !dialogEl) {
            veilEl.classList.add('leaving');
            // The fade covers the whole screen: holes over controls that just closed (a picker row,
            // a trophy choice) would otherwise show as clear gaps in the grey.
            veilEl.style.clipPath = 'none';
            veilSig = '';
            window.clearTimeout(veilTimer);
            veilTimer = window.setTimeout(() => { veilEl.classList.remove('on', 'leaving'); veilSig = ''; }, FOCUS_OUT_MS + VEIL_OUT_MS);
        }
        focusSince = null;
    } else if (focusSince === null) {
        const resumed = veilEl.classList.contains('leaving');
        focusSince = performance.now() - (resumed ? FOCUS_FADE_MS + FOCUS_CARD_MS : 0);
        if (resumed) { window.clearTimeout(veilTimer); veilEl.classList.remove('leaving'); }
    }
    const since = focusSince === null ? 0 : performance.now() - focusSince;
    document.body.classList.toggle('focusing', focusing);
    document.body.classList.toggle('focus-card', focusing && since >= FOCUS_FADE_MS);
    document.body.classList.toggle('focus-bar', focusing && since >= FOCUS_FADE_MS + FOCUS_CARD_MS);
    if (veilEl.classList.contains('leaving')) return;
    // Between steps of a chain the targets can vanish for a moment (a panel opening): the grey holds
    // for a short while instead of flashing off and fading back in.
    if (on || !focusing) noTargetsSince = null;
    else noTargetsSince ??= performance.now();
    if (!on && focusing && veilEl.classList.contains('on') && performance.now() - noTargetsSince! < VEIL_HOLD_MS) return;
    veilEl.classList.toggle('on', on);
    if (!on) { veilSig = ''; return; }
    const W = window.innerWidth, H = window.innerHeight, pad = 6;
    let d = `M0 0H${W}V${H}H0Z`;
    for (const el of targets) {
        const r = el.getBoundingClientRect();
        const x = Math.round(r.left - pad), y = Math.round(r.top - pad), w = Math.round(r.width + 2 * pad), hh = Math.round(r.height + 2 * pad);
        d += `M${x} ${y}h${w}v${hh}h${-w}Z`;
    }
    // The Skip bar sits at the bottom unless a target is there (the battle view's encounter strip).
    const bw = skipBarEl.offsetWidth, bh = skipBarEl.offsetHeight;
    const bar = {left: (W - bw) / 2, right: (W + bw) / 2, top: H - 16 - bh - pad, bottom: H};
    skipBarEl.classList.toggle('top', targets.some(el => {
        const r = el.getBoundingClientRect();
        return r.right > bar.left && r.left < bar.right && r.bottom > bar.top && r.top < bar.bottom;
    }));
    if (d === veilSig) return;
    veilSig = d;
    veilEl.style.clipPath = `path(evenodd, '${d}')`;
}
// When the current run of focus steps began, for the staged entry (updateVeil).
let focusSince: number | null = null;
const FOCUS_FADE_MS = 450, FOCUS_CARD_MS = 300, FOCUS_OUT_MS = 250, VEIL_OUT_MS = 400;
let veilTimer = 0;
let noTargetsSince: number | null = null;
const VEIL_HOLD_MS = 600;
function gamePaused(): boolean {
    // A focus step pauses once the grey has faded in. One whose control can't be seen (no grey, so
    // nothing is blocked) doesn't pause, or the game would sit still with no sign of why.
    return !!dialogEl?.isConnected || (focusStep && !!guideEl?.isConnected && focusSince !== null && performance.now() - focusSince >= FOCUS_FADE_MS
        && veilEl.classList.contains('on') && !veilEl.classList.contains('leaving'));
}

// Story and tutorial dialogs: large text with an Okay button, an X, and Enter or Escape to close.
// Each shows once per save. Skip all tutorials skips the tutorial ones, never the story.
// when: the dialog is due (and holds back guide steps). ready: it can show now (default yes).
interface DialogDef {key: string, story?: boolean, title: string, text: () => string, button: string, when: () => boolean, ready?: () => boolean, onClose?: () => void}
const heroName = () => (state.adventurers.find(a => a.id === ui.hero) ?? state.adventurers[0])?.name ?? 'Your hero';
const dialogs: DialogDef[] = [
    {key: 'opening', story: true, title: 'Shadows on the Road', button: 'Begin',
        text: () => 'Something is stirring in the wilds. Travelers vanish on roads that were safe a season ago, and stranger beasts creep closer to the villages every night. Raise a guild of heroes, arm them well, and push into the wilds to find the source of the threat before it reaches your door.',
        // A new guild only: nothing run, bought or crafted yet.
        when: () => !anyRunStarted() && !state.guide?.firstRunDone && !state.guide?.bought && !state.guide?.crafted},
    // A story beat the first time each quest is set out on, and the first time its final rare falls.
    // Bramble Road's also explains how a run works (it replaced the "Off to Fight" dialog).
    ...questOrder.filter(k => questStory[k]).flatMap((k): DialogDef[] => [
        {key: `start:${k}`, story: true, title: questStory[k].start.title, button: k === 'brambleRoad' ? 'Got it' : 'Onward',
            text: () => questStory[k].start.text + (k === 'brambleRoad' && !state.riftWalk ? `\n\n${heroName()} will fight monster after monster until they are defeated or recalled. The gold and materials they win come back with them.` : ''),
            when: () => storyReady() && (getQuestProgress(state, k).runs > 0 || state.adventurers.some(a => a.run?.questKey === k)),
            // A moment after the hero sets out, so it doesn't snap up on the Send press.
            ready: () => dueFor(`start:${k}`, STORY_DELAY_MS)},
        {key: `clear:${k}`, story: true, title: questStory[k].clear.title, button: 'Onward',
            text: () => questStory[k].clear.text,
            when: () => storyReady() && getQuestProgress(state, k).fullClears > 0},
    ]),
    // Raid bosses: when each first appears on the map, and its first kill.
    ...raidList.flatMap((r): DialogDef[] => [
        {key: `raid:${r.key}`, story: true, title: r.story.appear.title, button: 'To the raid', text: () => r.story.appear.text,
            when: () => storyReady() && raidUnlocked(state, r.key),
            // Not over a raid's room (a kill that opens the next raid waits for its victory to close).
            ready: () => !arenaRaid() && dueFor(`raid:${r.key}`, STORY_DELAY_MS),
            onClose: () => openPanel({kind: 'raid', key: r.key})},
        {key: `raidclear:${r.key}`, story: true, title: r.story.clear.title, button: 'Onward', text: () => r.story.clear.text,
            when: () => storyReady() && (state.raids?.[r.key]?.kills ?? 0) > 0, ready: () => victoryStoryReady(r.key)},
    ]),
    // The World Gate: the first Divinity (usually the first raid boss's fall) raises it.
    {key: 'worldGate', story: true, title: 'The World Gate', button: 'To the gate',
        text: () => 'As the great foe falls, something of it stays behind: not gold, not plunder, but a warmth that settles over your guild and does not fade. The old tales have a word for it: Divinity.\n\nNot far from your hall, an old stone gate has risen from the grass. Through it, a guild with Divinity to spend can wish this world anew, shaped the way it chooses. With enough, the gate may open on other worlds too.',
        when: () => storyReady() && divinityBudget(state) > 0,
        ready: () => !arenaRaid() && !raidFinale && dueFor('worldGate', STORY_DELAY_MS),
        onClose: () => { resetGateDraft(); openPanel({kind: 'worlds'}); }},
    {key: 'firstRecovery', title: 'Back at the Guild', button: 'Got it',
        text: () => 'After each run, heroes recover at the guild before setting out again. You can pay gold to recover instantly.',
        when: () => !!state.guide?.firstRunDone && !state.guide?.bought && !hasBench(state),
        // On screen, wait until the fight has cleared and the view has faded to the guild.
        ready: () => !combatView.el.isConnected || combatView.restShown() || !state.adventurers.some(a => a.activity.kind === 'resting')},
];
// Saves from before the story beats: quests already started or cleared are marked as seen, once,
// so an old guild isn't shown a backlog. A guild that saw "Off to Fight" has seen Bramble Road's.
function storyReady(): boolean {
    const g = state.guide ??= {};
    if (!g.storySeeded) {
        g.storySeeded = true;
        const seen: Record<string, boolean> = {...g.seen};
        if (seen.firstQuest) seen['start:brambleRoad'] = true;
        for (const k of questOrder) {
            const p = getQuestProgress(state, k);
            if (p.runs > 0 && !state.adventurers.some(a => a.run?.questKey === k && a.run.number <= 1 && p.runs <= 1 && !g.firstRunDone)) seen[`start:${k}`] = true;
            if (p.fullClears > 0) seen[`clear:${k}`] = true;
        }
        g.seen = seen;
    }
    return true;
}
// True once a dialog has been due for ms; schedules a dialog check for that moment.
const dueAt: Record<string, number> = {};
const STORY_DELAY_MS = 500;
function dueFor(key: string, ms: number): boolean {
    const now = performance.now();
    if (dueAt[key] === undefined) { dueAt[key] = now; window.setTimeout(() => renderDialog(), ms + 20); }
    return now - dueAt[key] >= ms;
}
function pendingDialog(): DialogDef | null {
    const g = state.guide ?? {};
    // Rift Walk worlds keep the story but skip the auto-battle's tutorials.
    return dialogs.find(d => !g.seen?.[d.key] && (d.story || (!g.skipAll && !state.riftWalk)) && d.when()) ?? null;
}
let dialogEl: HTMLElement | null = null;
let dialogKey: string | null = null;
// Tutorial sections (a tutorial dialog, or a guide card and the rest of its chain) are kept apart:
// once one ends, the next waits TUTORIAL_GAP_MS, so two in a row read as separate. Story dialogs
// show at once, but still count as a section for the gap after them.
const TUTORIAL_GAP_MS = 3000;
// Every section also waits this long after it comes due. The two overlap rather than add up: a
// section due right as another ends shows TUTORIAL_GAP_MS later, not more.
const TUTORIAL_LEAD_MS = 1000;
let shownSection: string | null = null;
let sectionGapUntil = 0;
let waitingSection: string | null = null;
let waitingSince = 0;
let gateCheckAt = 0;
const stepSection = (step: GuideStep | null) => step ? `step:${step.chain ?? step.target.kind}` : null;
// A section that takes over from one still due (a dialog over a guide card that comes back after
// it) doesn't start the gap: that card hasn't ended.
function tutorialGate(section: string | null, opts: {force?: boolean, preempts?: boolean} = {}): boolean {
    const now = performance.now();
    if (shownSection && section !== shownSection) {
        if (!opts.preempts) sectionGapUntil = now + TUTORIAL_GAP_MS;
        shownSection = null;
    }
    if (!section) { waitingSection = null; return false; }
    if (section !== waitingSection) { waitingSection = section; waitingSince = now; }
    const at = Math.max(sectionGapUntil, waitingSince + TUTORIAL_LEAD_MS);
    if (!shownSection && (opts.force || now >= at)) shownSection = section;
    else if (!shownSection && at !== gateCheckAt) { gateCheckAt = at; window.setTimeout(() => renderGuide(), at - now + 20); }
    return section === shownSection;
}
function renderDialog() {
    const due = pendingDialog();
    let d = due && (due.ready?.() ?? true) ? due : null;
    if (d && !tutorialGate(`dialog:${d.key}`, {force: !!d.story, preempts: !!shownSection?.startsWith('step:') && stepSection(guideStep(true)) === shownSection})) d = null;
    if ((d?.key ?? null) === dialogKey && (!dialogEl || dialogEl.isConnected)) return;
    dialogEl?.remove();
    dialogEl = null;
    dialogKey = d?.key ?? null;
    if (!d) return;
    // The button can carry on somewhere (onClose); the corner X and Escape only close.
    const ok = h('button', {class: 'btn primary', onclick: () => { dismissDialog(); d.onClose?.(); }}, d.button);
    dialogEl = h('div', {class: 'dialogveil'},
        h('section', {class: 'dialog' + (d.story ? ' story' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'dialog-title'},
            h('button', {class: 'dialogx', 'aria-label': 'Close', title: 'Close (Esc)', onclick: () => dismissDialog()}, '×'),
            h('h2', {id: 'dialog-title'}, d.title),
            ...d.text().split('\n\n').map(t => h('p', null, t)),
            h('div', {class: 'dialogbtns'}, ok),
        ));
    document.body.appendChild(dialogEl);
    ok.focus({preventScroll: true});
}
function dismissDialog() {
    if (!dialogKey) return;
    const g = state.guide ??= {};
    g.seen = {...g.seen, [dialogKey]: true};
    saveGame(state);
    renderAll();
}
// While a dialog or focus step shows, keys only reach it: Enter or Escape closes a dialog, and a
// focus step lets Tab move and Enter or Space press only its own targets.
window.addEventListener('keydown', event => {
    if (dialogEl) {
        if (event.key === 'Enter' || event.key === 'Escape') { event.preventDefault(); dismissDialog(); }
        else if (event.key !== 'Tab') event.preventDefault();
        event.stopImmediatePropagation();
        return;
    }
    if (!focusStep || !veilEl.classList.contains('on') || event.key === 'Tab') return;
    const active = document.activeElement as HTMLElement | null;
    if ((event.key === 'Enter' || event.key === ' ') && active && focusTargets().some(t => t === active || t.contains(active))) return;
    event.preventDefault();
    event.stopImmediatePropagation();
}, true);

// ---------------- Drop toasts ----------------
// A first-ever material gets a prominent card that opens its detail card. A material you hold
// fewer than 3 of gets a small note, unless it dropped in the last 15 s or a card is showing.
// A mythic you already own gets a card of the same size that shows how many you now hold.

interface DropToast {
    id: number
    kind: 'new' | 'mythic' | 'premium' | 'scarce' | 'trophy'
    // For trophy cards: the trophy, its new tier and the fame it paid. Material is unused.
    trophy?: {key: string, tier: number, fame: number}
    material: string
    tier: Tier | 'L'
    questKey: string
    owned: number
    expires: number
}
const tierWords: Record<Tier | 'L', string> = {C: 'common', U: 'uncommon', R: 'rare', M: 'mythic', L: 'legendary'};
let dropToasts: DropToast[] = [];
let dropToastId = 0;
const lastDropAt: Record<string, number> = {};
let dropsEl: HTMLElement | null = null;
let dropsSig = '';

const QUIET_AFTER = 10;
// Dev option: no material drop cards or notes at all. Kept per browser, apart from the save.
const HIDE_DROPS_KEY = 'guildwright-dev-hide-drop-toasts';
let hideDropToasts = (() => { try { return localStorage.getItem(HIDE_DROPS_KEY) === '1'; } catch { return false; } })();
function setHideDropToasts(on: boolean) {
    hideDropToasts = on;
    try { if (on) localStorage.setItem(HIDE_DROPS_KEY, '1'); else localStorage.removeItem(HIDE_DROPS_KEY); } catch { /* not kept */ }
    if (on) { dropToasts = dropToasts.filter(t => t.kind === 'trophy'); renderDrops(); }
}
function processDrops() {
    const now = performance.now();
    for (const drop of drainDropEvents()) {
        const e = {...drop, tier: drop.legendary ? 'L' as const : drop.tier};
        const recent = now - (lastDropAt[e.material] ?? -Infinity) < 15000;
        lastDropAt[e.material] = now;
        // Materials the guild has found 10 or more times drop quietly, and so does everything with
        // the dev option on.
        if (hideDropToasts || (state.obtained[e.material] ?? 0) >= QUIET_AFTER) continue;
        if (e.premium && e.owned > 10) {
            // With 10 already in stock, a premium drop gets a small note instead of a card.
            dropToasts.push({id: dropToastId++, kind: 'scarce', material: e.material, tier: e.tier, questKey: e.questKey, owned: e.owned, expires: now + 4000});
        } else if (e.premium) {
            dropToasts.push({id: dropToastId++, kind: 'premium', material: e.material, tier: e.tier, questKey: e.questKey, owned: e.owned, expires: now + 9000});
        } else if (e.first) {
            if (!dropToasts.some(t => t.kind === 'new' && t.material === e.material)) {
                dropToasts.push({id: dropToastId++, kind: 'new', material: e.material, tier: e.tier, questKey: e.questKey, owned: e.owned, expires: now + 9000});
            }
        } else if (e.tier === 'M' || e.tier === 'L') {
            dropToasts.push({id: dropToastId++, kind: 'mythic', material: e.material, tier: e.tier, questKey: e.questKey, owned: e.owned, expires: now + 6000});
        } else if (e.owned < 3 && !recent) {
            dropToasts = dropToasts.filter(t => !(t.kind === 'scarce' && t.material === e.material));
            dropToasts.push({id: dropToastId++, kind: 'scarce', material: e.material, tier: e.tier, questKey: e.questKey, owned: e.owned, expires: now + 4000});
        }
    }
    dropToasts = dropToasts.filter(t => t.expires > now && !(t.expires === Infinity && t.kind === 'trophy' && anyTrophyEquipped()));
    // At most two cards at once; the rest wait their turn.
    const cards = dropToasts.filter(t => t.kind !== 'scarce');
    for (const waiting of cards.slice(2)) waiting.expires = Math.max(waiting.expires, now + (waiting.kind === 'new' ? 9000 : 6000));
    renderDrops();
}

function anyTrophyEquipped(): boolean {
    return (state.trophySlots ?? []).some(Boolean);
}

function equipFromCard(t: DropToast) {
    if (t.expires !== Infinity) dropToasts = dropToasts.filter(x => x.id !== t.id);
    // Opens the guild hall at the trophy slots; the player picks the slot themselves.
    ui.trophyPick = null;
    openGuildSection(ctx, 'guild-trophies');
}

function renderDrops() {
    const cards = dropToasts.filter(t => t.kind !== 'scarce').slice(0, 2);
    // Small notes only show when no card is up.
    const notes = cards.length ? [] : dropToasts.filter(t => t.kind === 'scarce').slice(-2);
    // Rebuild only when the set changes, so the entry animation plays once.
    const sig = [...cards, ...notes].map(t => t.id).join(',');
    if (sig === dropsSig && (!dropsEl || dropsEl.isConnected)) {
        return;
    }
    dropsSig = sig;
    const open = (t: DropToast) => {
        dropToasts = dropToasts.filter(x => x.id !== t.id);
        ui.materialDetail = t.material;
        renderAll();
    };
    // Every card and note has an × to dismiss it early.
    const dismiss = (t: DropToast) => {
        dropToasts = dropToasts.filter(x => x.id !== t.id);
        renderDrops();
    };
    const closable = (t: DropToast, el: HTMLElement) => h('div', {class: 'dropwrap' + (el.classList.contains('dropnote') ? ' note' : '')}, el,
        h('button', {class: 'dropclose', 'aria-label': 'Dismiss', title: 'Dismiss', onclick: (ev: MouseEvent) => { ev.stopPropagation(); dismiss(t); }}, '×'));
    const next = h('div', {class: 'drops', 'aria-live': 'polite'},
        ...cards.map(t => closable(t, (() => {
            if (t.trophy) {
                const def = trophies[t.trophy.key];
                // The first trophy's card stays until one is equipped; the first-trophy tutorial teaches where it goes.
                if (def.kind === 'endless') {
                    return h('button', {class: `dropcard trophycard tier${t.trophy.tier}`, onclick: () => equipFromCard(t)},
                        h('div', {class: 'dropkicker'}, `Banner earned${t.trophy.fame ? ` · +${t.trophy.fame} fame` : ''}`),
                        h('div', {class: 'dropname'}, `${def.name} · ${trophyTierName(def, t.trophy.tier)}`),
                        h('div', {class: 'small muted tbonus'}, def.bonusText(def.tiers[t.trophy.tier].bonus)),
                        h('div', {class: 'small muted'}, 'Always in effect'),
                        h('div', {class: 'row', style: 'margin-top:4px'}, h('span', {class: 'btn small primary'}, 'See banners')));
                }
                return h('button', {class: `dropcard trophycard tier${t.trophy.tier}`, onclick: () => equipFromCard(t)},
                    h('div', {class: 'dropkicker'}, `Trophy earned · +${t.trophy.fame} fame`),
                    h('div', {class: 'dropname'}, `${def.name} · ${trophyTierName(def, t.trophy.tier)}`),
                    h('div', {class: 'small muted tbonus'}, def.bonusText(def.tiers[t.trophy.tier].bonus)),
                    h('div', {class: 'small tcta'}, 'Click to view guild trophies'),
                );
            }
            const material = requireMaterial(t.material);
            if (t.kind === 'premium') {
                return h('button', {class: 'dropcard premium', onclick: () => open(t)},
                    h('div', {class: 'dropkicker'}, `Premium drop · +${Math.round(premiumBonus(material.power) * 100)}% stats`),
                    h('div', {class: 'dropname'}, materialIcon(material.key), material.name, ' ', h('span', {class: 'power'}, `P${material.power}`)),
                    h('div', {class: 'small muted'}, `From ${quests[t.questKey].name} · ${t.owned} owned. Click to see what it can make.`),
                );
            }
            if (t.kind === 'mythic') {
                return h('button', {class: `dropcard ${t.tier}`, onclick: () => open(t)},
                    h('div', {class: 'dropkicker'}, t.tier === 'L' ? 'Legendary drop' : 'Mythic drop'),
                    h('div', {class: 'dropname'}, materialIcon(material.key), material.name, ' ', h('span', {class: 'power'}, `P${material.power}`)),
                    h('div', {class: 'small muted'}, `From ${quests[t.questKey].name} · ${t.owned} owned`),
                );
            }
            return h('button', {class: `dropcard ${t.tier}`, onclick: () => open(t)},
                h('div', {class: 'dropkicker'}, `New ${tierWords[t.tier]} material`),
                h('div', {class: 'dropname'}, materialIcon(material.key), material.name, ' ', h('span', {class: 'power'}, `P${material.power}`)),
                h('div', {class: 'small muted'}, `From ${quests[t.questKey].name}. Click to see what it can make.`),
            );
        })())),
        ...notes.map(t => closable(t, h('button', {class: `dropnote ${isPremium(t.material) ? 'premium' : t.tier}`, onclick: () => open(t)},
            `+1 ${t.tier === 'C' || isPremium(t.material) ? '' : tierWords[t.tier] + ' '}${requireMaterial(t.material).name} · ${t.owned} owned`))),
    );
    dropsEl?.remove();
    dropsEl = cards.length || notes.length ? next : null;
    if (dropsEl) { if (arenaPlaying()) dropsEl.style.display = 'none'; world.appendChild(dropsEl); }
}

let toastEl: HTMLElement | null = null;
// The toast paused a Rift Walk room to be read; resuming the room dismisses it.
let toastPausedRoom = false;
// A toast at the bottom of the map. It takes its own taps (nothing behind it gets them), and with
// onActivate, tapping the message itself runs it and dismisses the toast.
// While a Rift Walk room is being fought, toasts are skipped so they don't cover the fight; an
// `important` one pauses the room instead, and goes away when the room is resumed.
function showToast(message: string | Node, ms = 2200, onActivate?: () => void, important = false) {
    const pausing = arenaPlaying();
    if (pausing && !important) return;
    toastEl?.remove();
    const close = () => { window.clearTimeout(toastTimer); toastEl?.remove(); toastEl = null; toastPausedRoom = false; };
    const stop = (e: Event) => e.stopPropagation();
    toastEl = h('div', {class: 'toast' + (onActivate ? ' action' : ''), role: onActivate ? 'button' : 'status',
        onpointerdown: stop, onmousedown: stop, ontouchstart: stop, onwheel: stop,
        onclick: (e: Event) => { e.stopPropagation(); if (onActivate) { close(); onActivate(); } }},
        typeof message === 'string' ? h('span', null, message) : message,
        h('button', {class: 'toastclose', 'aria-label': 'Dismiss', title: 'Dismiss', onclick: (e: Event) => { e.stopPropagation(); close(); }}, '×'));
    map.appendChild(toastEl);
    window.clearTimeout(toastTimer);
    toastPausedRoom = pausing;
    if (pausing) pauseArena();
    // A paused room's toast waits to be read: it goes when the room resumes (or is dismissed).
    else toastTimer = window.setTimeout(close, ms);
}
// Each frame: a room resumed after an important toast takes the toast away; material and trophy
// cards hide while a room is fought (they come back, if still due, once it isn't).
function syncToastsWithRoom() {
    const playing = arenaPlaying();
    if (toastPausedRoom && playing) { toastEl?.remove(); toastEl = null; toastPausedRoom = false; }
    if (dropsEl) dropsEl.style.display = playing ? 'none' : '';
}

// ---------------- Loop ----------------

let last = performance.now();
let accumulator = 0;
let sinceSlowRender = 0;
let sinceSave = 0;

// A thrown error (say a panel that fails to render) is logged and the loop carries on, so one bad
// panel never freezes the whole game.
function frame(now: number) {
    try { frameStep(now); } catch (error) { console.error(error); }
    requestAnimationFrame(frame);
}
function frameStep(now: number) {
    // Clamp long gaps (a hidden tab) so the game never fast-forwards. There is no offline progress.
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    // Dialogs and focus steps hold the game still: no runs, regen or clock until they're done.
    if (gamePaused()) accumulator = 0;
    else accumulator += dt * speed * timeScale(now);
    // Raids run in real time at any game speed, so a watched raid hero's fight animates at 1x.
    const watched = state.adventurers.find(a => a.id === ui.hero) ?? state.adventurers[0];
    setCombatSpeed(quests[watched?.assignment?.questKey ?? '']?.raid ? 1 : speed);
    // The merchant's open stock doesn't restock on a level-up (its next New stock is free instead).
    setHoldLevelRestock(ui.shopOpen ? (state.adventurers.find(a => a.id === ui.hero) ?? state.adventurers[0])?.id ?? null : null);
    let ticks = 0;
    while (accumulator >= TICK_SECONDS && ticks < 2000) {
        tick(state, Math.random, speed);
        accumulator -= TICK_SECONDS;
        ticks++;
    }
    syncToastsWithRoom();
    const peddler = updatePeddler(state);
    if (peddler === 'unlocked') showToast('A travelling peddler has started visiting. Watch the road out of the guild.', 6000);
    for (const e of drainPortalEvents()) {
        const who = state.adventurers.find(a => a.id === e.adventurerId)?.name ?? 'Someone';
        if (e.kind === 'opened') showToast(`${who} completed the Oracle's Rite. The portal to the Shattered Throne is open for 30 minutes.`, 8000, undefined, true);
        if (e.kind === 'extended') showToast(`${who} completed the Oracle's Rite again. The portal stays open 30 minutes longer.`, 8000, undefined, true);
        if (e.kind === 'noKeys') showToast(`${who} beat the Veiled Oracle, but the keys were already spent. The portal stays shut.`, 8000, undefined, true);
        if (e.kind === 'closed') showToast('The portal to the Shattered Throne has closed. Everyone there was recalled.', 8000, undefined, true);
    }
    for (const e of drainRaidEvents()) {
        const r = raids[e.raid];
        if (e.kind === 'kill' && !startFinale(e) && !roomVictory(e)) {
            // The dropped item's name opens its card (the rest of the toast opens the raid).
            const item = e.item;
            const link = item ? h('a', {href: '#', class: 'itemlink', title: 'Show its details', onclick: (ev: MouseEvent) => { ev.preventDefault(); ev.stopPropagation(); showItemCard(ctx, item); }}, item.name) : null;
            showToast(h('span', null, `${r.name} is defeated! +${shortNumber(e.gold ?? 0)} gold${e.fame ? `, +${e.fame} fame` : ''}`, ...(link ? ['. It dropped ', link] : []), '. Tap to see the raid.'), 9000, () => openPanel({kind: 'raid', key: e.raid}));
        }
        if (e.kind === 'timeout') showToast(`Time ran out against ${r.name}. It recovers, and the heroes head back to their quests.`, 7000, () => openPanel({kind: 'raid', key: e.raid}));
        if (e.kind === 'fame') showToast(`New record against ${r.name}: +${e.fame} fame`, 4000);
    }
    if (peddler === 'arrived') showToast(`The travelling peddler stopped by with ${state.peddler!.stock.length} materials for sale, for ${clock(state.peddler!.leavesAt! - state.time)}. Tap to see it.`, 6000, () => openPanel({kind: 'peddler'}));
    updateHudNumbers();
    updateCombatView();
    stepFinale();
    sinceSlowRender += dt;
    // Skip refreshes while a pointer is down so a click never lands on a replaced element. Panels
    // also hold still while a comparison's detail is open, so it doesn't flicker.
    if (pointerDown && performance.now() - pointerDownAt > 3000) pointerDown = false;
    if (sinceSlowRender >= 0.4 && !pointerDown) {
        sinceSlowRender = 0;
        announceUnlocks();
        syncCodex(state);
        processDrops();
        updateMap();
        renderGuide();
        // Panels show live numbers, so refresh them a few times a second.
        // Nothing changes while the game is paused (a tutorial step), so the panels hold still: a
        // rebuild under the pointer would restart hover effects.
        if (!detailOpen() && !gamePaused()) { renderPanelNow(); applyGuidePulse(); }
        saveView();
    }
    sinceSave += dt;
    if (sinceSave >= 5) {
        sinceSave = 0;
        saveGame(state);
    }
}

// Milestones and quest modifiers unlock as the game runs; announce each one once.
let knownModifiers = unlockedModifierKeys();
function unlockedModifierKeys(): Set<string> {
    const keys = new Set<string>();
    for (const questKey of questOrder) {
        for (const m of quests[questKey].modifiers) {
            if (isModifierUnlocked(state, quests[questKey], m.key)) keys.add(questKey + ':' + m.key);
        }
    }
    return keys;
}
function announceUnlocks() {
    const messages: string[] = [];
    if (contractsOpen(state)) {
        ensureGuildContracts(state);
        for (const a of state.adventurers) ensurePersonalContract(state, a);
    }
    for (const c of drainContractEvents()) {
        const who = state.adventurers.find(a => a.id === c.adventurerId)?.name ?? 'Someone';
        messages.push(`${who} completed a ${c.kind} contract: ${c.text}`);
    }
    const progress = checkProgress(state);
    for (const t of progress.trophies) {
        // Only the highest new tier of each trophy gets a card.
        dropToasts = dropToasts.filter(x => x.trophy?.key !== t.key);
        // Until a trophy is equipped for the first time, the card stays until one is.
        const sticky = !anyTrophyEquipped() && trophies[t.key]?.kind !== 'endless';
        dropToasts.push({id: dropToastId++, kind: 'trophy', trophy: {key: t.key, tier: t.tier, fame: t.fame}, material: '', tier: 'C', questKey: '', owned: 0, expires: sticky ? Infinity : performance.now() + 10000});
    }
    if (progress.trophies.length) renderDrops();
    messages.push(...progress.notices);
    const now = unlockedModifierKeys();
    const fresh = [...now].filter(k => !knownModifiers.has(k));
    knownModifiers = now;
    // Named per quest (one unlock can open modifiers in several).
    const byQuest = new Map<string, number>();
    for (const k of fresh) { const q = k.split(':')[0]; byQuest.set(q, (byQuest.get(q) ?? 0) + 1); }
    for (const [questKey, n] of byQuest) messages.push(`${n} new modifier${n > 1 ? 's' : ''} unlocked for ${quests[questKey].name}`);
    if (messages.length) {
        showToast(messages.join(' · '));
    }
}

// After a dev unlock: take in what it set off (peddler, fame and expansion notices, trophy tiers,
// modifier unlocks) now, so the loop doesn't announce any of it.
function settleQuietly() {
    updatePeddler(state);
    checkProgress(state);
    knownModifiers = unlockedModifierKeys();
}

// A hovered or focused gear comparison shows its detail; refreshing would replace it mid-read.
let hoveredDelta: Element | null = null;
document.addEventListener('mouseover', event => { hoveredDelta = (event.target as Element).closest?.('.delta') ?? null; }, true);
document.addEventListener('mouseleave', () => { hoveredDelta = null; });
function detailOpen(): boolean {
    if (hoveredDelta && !hoveredDelta.isConnected) hoveredDelta = null;
    const focused = document.activeElement;
    // An open native select closes when its element is rebuilt, so hold refreshes while one has focus.
    return !!hoveredDelta || !!(focused?.closest('.delta') && focused.matches(':focus-visible')) || !!focused?.matches('select.filteradd');
}

// The comparison detail floats in one fixed element on the body, outside every panel and scroll box, so it
// never grows a list's scroll height (no flicker at the bottom of a list) and is never clipped by a details
// panel. It sits below its line, flips above when it would run off the bottom, and is clamped to the screen.
const deltaTip = document.createElement('div');
deltaTip.className = 'delta-detail delta-tip';
deltaTip.setAttribute('role', 'tooltip');
deltaTip.hidden = true;
document.body.append(deltaTip);
let tipFor: Element | null = null;
let tipFrame = 0;
function tipTarget(): Element | null {
    const hovered = hoveredDelta?.isConnected && !hoveredDelta.matches('.static') ? hoveredDelta : null;
    if (hovered) return hovered;
    const focused = document.activeElement;
    const line = focused?.closest('.delta:not(.static)');
    return line && focused!.matches(':focus-visible') ? line : null;
}
function placeTip(line: Element): boolean {
    const r = line.getBoundingClientRect();
    const vw = document.documentElement.clientWidth, vh = window.innerHeight, m = 8;
    if (r.bottom < 0 || r.top > vh || (r.width === 0 && r.height === 0)) return false;
    const w = deltaTip.offsetWidth, ht = deltaTip.offsetHeight;
    let top = r.bottom + 4;
    if (top + ht > vh - m && r.top - 4 - ht >= m) top = r.top - 4 - ht;
    top = Math.max(m, Math.min(top, vh - m - ht));
    const left = Math.max(m, Math.min(r.left, vw - m - w));
    deltaTip.style.top = `${Math.round(top)}px`;
    deltaTip.style.left = `${Math.round(left)}px`;
    return true;
}
function updateTip(): void {
    const line = tipTarget();
    const detail = line?.querySelector(':scope > .delta-detail');
    if (!line || !detail) {
        tipFor = null;
        deltaTip.hidden = true;
        return;
    }
    if (line !== tipFor) {
        tipFor = line;
        deltaTip.replaceChildren(...Array.from(detail.childNodes, n => n.cloneNode(true)));
        deltaTip.style.top = deltaTip.style.left = '0px';
        deltaTip.hidden = false;
    }
    deltaTip.hidden = !placeTip(line);
    // Follow the line while it shows (scrolling, layout shifts), and close when it leaves the page.
    if (!tipFrame) tipFrame = requestAnimationFrame(() => { tipFrame = 0; if (tipFor) updateTip(); });
}
document.addEventListener('mouseover', updateTip);
document.addEventListener('mouseleave', () => { hoveredDelta = null; updateTip(); });
document.addEventListener('focusin', () => requestAnimationFrame(updateTip));
document.addEventListener('focusout', () => requestAnimationFrame(updateTip));

let pointerDown = false;
// A press whose release never arrives (the window lost focus mid-press, a browser popup) mustn't
// hold the refreshes off for good: it lapses after a few seconds.
let pointerDownAt = 0;
document.addEventListener('pointerdown', () => { pointerDown = true; pointerDownAt = performance.now(); }, true);
window.addEventListener('blur', () => { pointerDown = false; });
document.addEventListener('pointerup', () => { window.setTimeout(() => { pointerDown = false; }, 30); }, true);
document.addEventListener('pointercancel', () => { pointerDown = false; }, true);

// Keyboard shortcuts for the HUD. Each place key works like its HUD button (a second press closes
// it). Left and right arrows step through the heroes. Ignored while typing or with a modifier held.
const SHORTCUTS: Record<string, string> = {b: 'battle', m: 'map', s: 'merchant', q: 'quest', g: 'guild', c: 'character', w: 'bench', p: 'peddler', y: 'salvage', k: 'codex'};
// The HUD quest button's quest: the selected hero's active quest, else the quest panel opened most
// recently, else the hero's last run, else the first open quest.
function hudQuestKey(): string | undefined {
    const hero = state.adventurers.find(a => a.id === ui.hero) ?? state.adventurers[0];
    const base = (k: string | undefined) => k ? quests[k]?.endless?.baseKey ?? k : undefined;
    const active = hero?.assignment && hero.run ? base(hero.assignment.questKey) : undefined;
    if (!state.adventurers.length) return undefined;
    return active ?? (ui.lastQuest && quests[ui.lastQuest] && isQuestUnlocked(state, ui.lastQuest) ? ui.lastQuest : undefined)
        ?? base(hero?.assignment?.questKey ?? hero?.run?.questKey) ?? questOrder.find(k => isQuestUnlocked(state, k));
}
function toggleHudQuest(): boolean {
    const key = hudQuestKey();
    if (!key) return false;
    const raidKey = quests[key]?.raid;
    if (raidKey) {
        if (ui.panel?.kind === 'raid' && ui.panel.key === raidKey) { ui.panel = null; renderAll(); }
        else openPanel({kind: 'raid', key: raidKey});
        return true;
    }
    if (ui.panel?.kind === 'quest' && ui.panel.key === key) { ui.panel = null; renderAll(); }
    else openPanel({kind: 'quest', key});
    return true;
}
function hudShortcut(action: string): boolean {
    const hero = state.adventurers.find(a => a.id === ui.hero) ?? state.adventurers[0];
    const button = (key: string) => hudActionEls.find(a => a.key === key)?.el;
    switch (action) {
        case 'battle': {
            if (!arenaRunOpen() && (!hero?.run || !hero.assignment)) return false;
            if (isNarrow()) closePanels();
            ui.view = 'battle';
            renderAll();
            return true;
        }
        case 'map':
            if (isNarrow()) closePanels();
            ui.view = 'map';
            renderAll();
            return true;
        case 'quest':
            return toggleHudQuest();
        case 'character':
            if (!hero) return false;
            if (ui.panel?.kind === 'adventurer' && !(isNarrow() && (ui.benchOpen || ui.shopOpen))) { ui.panel = null; renderAll(); }
            else openPanel({kind: 'adventurer', id: hero.id});
            return true;
        default: {
            const el = button(action);
            if (!el || el.hidden || el.disabled) return false;
            el.click();
            return true;
        }
    }
}
document.addEventListener('keydown', event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;
    if (previewOpen() || layoutEdit) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        const list = state.adventurers;
        if (list.length < 2) return;
        const at = Math.max(0, list.findIndex(a => a.id === ui.hero));
        const next = list[(at + (event.key === 'ArrowRight' ? 1 : list.length - 1)) % list.length];
        selectHero(ui, next.id);
        // In the battle view, a hero who isn't fighting has no battle to show.
        if (ui.view === 'battle' && !onQuest(next)) ui.view = 'map';
        renderAll();
        event.preventDefault();
        return;
    }
    // Space steps through the game speeds (1x, 4x, 16x). It doesn't press a focused button.
    if (event.key === ' ') {
        event.preventDefault();
        if (event.repeat) return;
        const speeds = [1, 4, 16];
        speed = speeds[(speeds.indexOf(speed) + 1) % speeds.length];
        renderHud(); saveView();
        return;
    }
    const action = SHORTCUTS[event.key.toLowerCase()];
    if (action && !event.repeat && hudShortcut(action)) event.preventDefault();
});
document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && previewOpen()) {
        closePreview();
        return;
    }
    if (event.key === 'Escape') {
        if (ui.materialDetail) {
            ui.materialDetail = null;
        } else if (ui.picker) {
            if (ui.picker.kind === 'decoration' && !ui.bench.decorations[ui.picker.index]) ui.decoSkipped = true;
            ui.picker = null;
        } else if (ui.panel || ui.benchOpen || ui.shopOpen || ui.view !== 'battle') {
            ui.panel = null;
            ui.benchOpen = false;
            ui.shopOpen = false;
        } else {
            // Nothing open over the battle view: back to the map.
            ui.view = 'map';
        }
        devOpen = false;
        renderAll();
    }
});
window.addEventListener('beforeunload', () => { saveGame(state); saveView(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) { saveGame(state); saveView(); } });

buildMap();
restoreView();
// A Rift Walk run cut off by a reload (a new build): back at the start of its last room, held until
// the room is clicked. It shows if the battle view was up; otherwise it waits behind the map.
if (state.riftWalk && state.riftResume) {
    const run = resumeRun(state);
    if (run) {
        openArena(state, run.hero, () => { saveGame(state); renderAll(); }, run, world, true);
        if (ui.view === 'battle') ui.hero = run.hero.id;
        renderAll();
    }
}
if (state.notices?.length) {
    // After the toasts that loading itself can raise, so this one isn't replaced right away.
    const text = state.notices.join('. ') + '.';
    state.notices = [];
    window.setTimeout(() => showToast(text, 8000), 2500);
}
booted = true;
requestAnimationFrame(frame);
