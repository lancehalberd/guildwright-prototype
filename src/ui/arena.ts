// The Rift Walk room: a canvas filling the map and battle area (side panels stay in view), driving a run through a quest's
// rooms (action/run.ts). Opened from the Dev menu. A practice run reads the save and never writes
// to it; a real run (an idle hero only) banks its loot, gold and XP into the save and wounds the
// hero on a defeat. Any quest and starting room can be picked, with a danger dial for trying rooms
// above the hero's level.
//
// Controls. Keyboard and mouse: WASD or arrow keys move, the mouse aims, hold the left button to
// fire, Space toggles auto-fire, Escape closes. Touch: the hero walks to where the finger is (or, with
// the stick scheme, drag anywhere: the stick starts where the finger lands); the hero aims at the
// nearest monster and fires on their own.
import {isSfxOn, setSfxOn, sfxGain} from './music';
import {monsters, quests} from '../data/quests';
import {drainArenaEvents, ROOM_EXPOSED_MAX, wardCap, WORM_TRAIL_LEAD, GAP, gapCenter, gapRect, ROOM_SIZE, WALL, HERO_RADIUS, nearestMonster, TEST_WEAPONS, TICK, type Arena, type ArenaInput, type Bullet, type Shot, type TestWeapon} from '../action/sim';
import {raidSecondsLeft, setRaidHand, setRaidLive} from '../engine/raids';
import {abandonRun, BAG_RADIUS, lootAll, winRaid, raidFighters, takeOverRaid, canRunForReal, createRun, drainRunLoot, drainRunNotes, EXTRA_NAME, jumpToRoom, stepRun, type Haul, type RiftRun} from '../action/run';
import {erosionFactor, ruleInfo} from '../engine/rules';
import {challengeKeys, getAutoRecoverBudget, getRecoverCost, recoverInstantly} from '../engine/runner';
import {getActiveModifiers, isDebugMode} from '../engine/state';
import {getCachedStats} from '../engine/stats';
import {requireMaterial} from '../data/materials';
import {materialArtUrl} from './icons';
import type {Ailments} from '../engine/types';
import type {Adventurer, GameState} from '../engine/types';
import {h} from './dom';
import {monsterArtUrl} from './monsterArt';
import {heroSpriteUrl} from './portraits';

const STYLE = `
.rwarena{position:absolute;inset:0;z-index:2;overflow:hidden;background:#0d0f0c;display:flex;flex-direction:column;color:#eee;font:14px system-ui,sans-serif;touch-action:none;user-select:none;-webkit-user-select:none}
.rwarena .astage{position:relative;flex:1 1 auto;min-height:0}
.rwarena canvas{position:absolute;inset:0;display:block;background:#2f3a26;cursor:crosshair;touch-action:none}
.rwarena .itemlink{color:#ffd43b;text-decoration:underline;cursor:pointer}
.rwarena .abar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:center;padding:6px 8px;max-width:100%}
.rwarena .abar select,.rwarena .abar button{font:inherit;padding:4px 10px;border-radius:6px;border:1px solid #6b5a3a;background:#2a2418;color:#eee}
.rwarena>.runstrip{color:var(--ink);flex:0 0 auto;touch-action:auto;user-select:text;-webkit-user-select:text}
.rwarena>.runstrip .rs-tools{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.rwarena>.runstrip select{font:inherit;font-size:13px}
.rwarena>.runstrip .rs-rules{color:#9c36b5}
.rwarena>.runstrip .enc{cursor:default}
.rwarena>.runstrip button.enc{cursor:pointer}
.rwarena .aend .ar-auto{display:flex;gap:6px;align-items:center;justify-content:center;flex-wrap:wrap;margin-top:8px}
.rwarena .aend .ar-auto button{font:inherit;font-size:12px;padding:2px 8px;border-radius:6px;border:1px solid #6b5a3a;background:#2a2418;color:#eee}
.rwarena .aend .ar-auto button.on{background:#6b5a3a}
.rwarena .aend{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none}
.rwarena .aend>div{pointer-events:auto;background:#1c1912ee;border:1px solid #6b5a3a;border-radius:10px;padding:16px 20px;text-align:center;min-width:240px}
.rwarena .aend h2{margin:0 0 8px;font-size:22px}
.rwarena .aend p{margin:4px 0;opacity:.85}
.rwarena .aend .abar{margin-top:10px}
`;

// Painted top-down floors per zone and room tier (C, U, R), and the zone's hazard sprites (briar
// wall segments and thorn patches, drawn over the floor where a room places them).
const arenaFiles = import.meta.glob('../assets/arenas/*.webp', {eager: true, query: '?inline', import: 'default'}) as Record<string, string>;
const arenaImgs = new Map<string, HTMLImageElement | null>();
function arenaArt(name: string): HTMLImageElement | null {
    if (!arenaImgs.has(name)) {
        const url = Object.entries(arenaFiles).find(([path]) => path.endsWith('/' + name + '.webp'))?.[1];
        arenaImgs.set(name, loadImage(url));
    }
    return arenaImgs.get(name)!;
}
// Loot bag sprites by tier, and the sound each tier's bag makes as it drops.
const bagFiles = import.meta.glob('../assets/bags/*.webp', {eager: true, query: '?inline', import: 'default'}) as Record<string, string>;
const bagImgs = new Map<string, HTMLImageElement | null>();
const matImgs = new Map<string, HTMLImageElement | null>();
function matImg(key: string): HTMLImageElement | null {
    if (!matImgs.has(key)) matImgs.set(key, loadImage(materialArtUrl(key)));
    return matImgs.get(key)!;
}
function bagArt(tier: string): HTMLImageElement | null {
    if (!bagImgs.has(tier)) bagImgs.set(tier, loadImage(Object.entries(bagFiles).find(([path]) => path.endsWith(`/bag-${tier}.webp`))?.[1]));
    return bagImgs.get(tier)!;
}
const sfxFiles = import.meta.glob('../assets/sfx/*.mp3', {eager: true, query: '?inline', import: 'default'}) as Record<string, string>;
const SFX_VOLUME: Record<string, number> = {C: 0.45, U: 0.55, R: 0.65, M: 0.75};
// Sounds shared between uses, and how much quieter the borrowed one plays: a common bag drops with
// its own pickup sound, 30% softer.
const SFX_ALIAS: Record<string, [string, number]> = {'drop-C': ['pickup-C', 0.7]};
function playSfx(name: string, tier: string) {
    if (!sfxGain()) return;
    const [file, scale] = SFX_ALIAS[`${name}-${tier}`] ?? [`${name}-${tier}`, 1];
    const url = Object.entries(sfxFiles).find(([path]) => path.endsWith(`/${file}.mp3`))?.[1];
    if (!url) return;
    const a = new Audio(url);
    a.volume = Math.min(1, (SFX_VOLUME[tier] ?? 0.5) * scale * sfxGain());
    a.play().catch(() => { /* blocked until the player interacts */ });
}
// Combat sounds, by file and volume, at most one per kind every `gap` seconds so a spray of hits
// reads as a rhythm rather than a roar.
const lastSfx = new Map<string, number>();
function playCombat(file: string, volume: number, gap: number) {
    if (!sfxGain()) return;
    const now = performance.now() / 1000;
    const kind = file.split('-')[0];
    if (now - (lastSfx.get(kind) ?? -1) < gap) return;
    const url = Object.entries(sfxFiles).find(([path]) => path.endsWith(`/${file}.mp3`))?.[1];
    if (!url) return;
    lastSfx.set(kind, now);
    const a = new Audio(url);
    a.volume = Math.max(0, Math.min(1, volume * sfxGain()));
    a.play().catch(() => { /* blocked until the player interacts */ });
}
// How hard a hit on the hero lands, as a share of life plus ward: under 5% it whispers, from 5% it
// shows, from 20% it shakes the screen.
const HURT_MID = 0.05, HURT_BIG = 0.2;
const kit = (questKey: string, piece: string) => arenaArt(`kit-${questKey}-${piece}`);
const ready = (img: HTMLImageElement | null): img is HTMLImageElement => !!img && img.complete && img.naturalWidth > 0;

// World units a floor or hedge tile covers, and the height of a wall's south face.
const TILE = 320, FRONT_H = 36;
// The room's still parts drawn once from the zone's kit: the grass floor, a dirt road from the way
// in to each way on, seeded decals, and the walls (hedge tops, with their south faces where they
// meet the floor). Gates are drawn per frame, as they open. Null until the kit has loaded (or for a
// zone without one: the plain floor is drawn instead).
function buildRoomLayer(arena: Arena, questKey: string, seed: number): HTMLCanvasElement | null {
    const grass = kit(questKey, 'grass'), dirt = kit(questKey, 'dirt'), top = kit(questKey, 'hedgetop'), front = kit(questKey, 'front'), decals = kit(questKey, 'decals');
    if (![grass, dirt, top, front, decals].every(ready)) return null;
    const K = 2;
    const c = document.createElement('canvas');
    c.width = arena.w * K; c.height = arena.h * K;
    const g = c.getContext('2d')!;
    g.scale(K, K);
    const pattern = (img: HTMLImageElement, tile = TILE) => {
        const p = g.createPattern(img, 'repeat')!;
        p.setTransform(new DOMMatrix().scale(tile / img.naturalWidth));
        return p;
    };
    let r = seed >>> 0;
    const rand = () => { r = (r * 1664525 + 1013904223) >>> 0; return r / 4294967296; };
    // Packed earth underfoot, with ragged patches of grass kept off the middle row (the road).
    const {layout} = arena;
    g.fillStyle = pattern(dirt!);
    g.fillRect(0, 0, arena.w, arena.h);
    g.fillStyle = pattern(grass!);
    const patches = Math.round(arena.w * arena.h / 60000) + 3;
    for (let i = 0; i < patches; i++) {
        const cx = rand() * arena.w, side = rand() < 0.5 ? -1 : 1;
        const cy = arena.h / 2 + side * (GAP * 0.6 + rand() * (arena.h / 2 - GAP * 0.6));
        const rad = 60 + rand() * 90, ph = rand() * 6;
        g.beginPath();
        for (let k = 0; k <= 24; k++) {
            const a = k / 24 * Math.PI * 2, rr = rad * (0.75 + 0.18 * Math.sin(a * 3 + ph) + 0.1 * Math.sin(a * 7 + ph * 2));
            const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr * 0.7;
            if (k) g.lineTo(x, y); else g.moveTo(x, y);
        }
        g.closePath(); g.fill();
    }
    // Soften the grass a touch so sprites and bullets stay the loudest things.
    g.fillStyle = 'rgba(60,40,20,0.12)';
    g.fillRect(0, 0, arena.w, arena.h);
    // Decals: the sheet is 4 x 4; a few dozen scattered on open floor.
    const cell = decals!.naturalWidth / 4;
    const count = Math.round(arena.w * arena.h / 9000);
    for (let i = 0; i < count; i++) {
        const x = WALL + rand() * (arena.w - 2 * WALL), y = WALL + rand() * (arena.h - 2 * WALL);
        if (layout.walls.some(q => x > q.x - 20 && x < q.x + q.w + 20 && y > q.y - 20 && y < q.y + q.h + 20)) continue;
        const k = Math.floor(rand() * 16), size = 22 + rand() * 14;
        g.drawImage(decals!, (k % 4) * cell, Math.floor(k / 4) * cell, cell, cell, x - size / 2, y - size / 2, size, size);
    }
    // Walls back to front (by their south edge, as bags are): each one's hedge top, then its south
    // face where its bottom edge meets floor, so a nearer wall always covers a farther one.
    const topFill = pattern(top!, TILE * 0.55);
    const solidAll = [...layout.walls, ...[layout.entry, ...layout.exits].map(gp => gapRect(gp, arena.w, arena.h))]
        .sort((p, q) => (p.y + p.h) - (q.y + q.h));
    const fh = FRONT_H, fw = front!.naturalWidth * fh / front!.naturalHeight;
    for (const q of solidAll) {
        g.fillStyle = topFill;
        g.fillRect(q.x, q.y, q.w, q.h);
        if (q.y + q.h >= arena.h - 1) continue;
        g.save();
        g.beginPath(); g.rect(q.x, q.y + q.h - fh * 0.55, q.w, fh); g.clip();
        for (let x = q.x - ((q.x % fw) + fw) % fw; x < q.x + q.w; x += fw) g.drawImage(front!, x, q.y + q.h - fh * 0.55, fw, fh);
        g.restore();
    }
    return c;
}

interface Floater {x: number, y: number, text: string, color: string, size: number, life: number, max: number, alpha?: number, icon?: HTMLImageElement | null}

// Dev (Rift Walk worlds only): draw every body's, bullet's and zone's hit box.
let hitboxes = (() => { try { return localStorage.getItem('rw-hitboxes') === '1'; } catch { return false; } })();
export function showHitboxes(): boolean { return hitboxes; }
export function setShowHitboxes(on: boolean) {
    hitboxes = on;
    try { localStorage.setItem('rw-hitboxes', on ? '1' : '0'); } catch { /* private mode */ }
}

// Which look a monster bullet takes: its attack's main damage type, or an orb for ailment-only spells.
type BulletLook = 'physical' | 'heavy' | 'fire' | 'cold' | 'lightning' | 'orb';
const looks = new WeakMap<object, BulletLook>();
function bulletLook(b: Bullet): BulletLook {
    let look = looks.get(b.attack);
    if (!look) {
        const entries = Object.entries(b.attack.types).filter(([, v]) => (v ?? 0) > 0) as [string, number][];
        const main = entries.sort((x, y) => y[1] - x[1])[0]?.[0];
        look = !main ? 'orb' : main === 'physical' ? (b.attack.heavy ? 'heavy' : 'physical') : main as BulletLook;
        looks.set(b.attack, look);
    }
    // The boulder and other big throws read as rocks whatever they carry.
    return look === 'physical' && b.radius >= 10 ? 'heavy' : look;
}
const RIM = '#1a0d05';
function bulletPath(ctx: CanvasRenderingContext2D, pts: number[][]) {
    ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
    for (const [x, y] of pts.slice(1)) ctx.lineTo(x, y);
    ctx.closePath();
}
// Drawn in the bullet's own frame, pointing along its flight (resting bullets keep a slow spin).
function paintBullet(ctx: CanvasRenderingContext2D, b: Bullet, now: number) {
    const r = b.radius, look = bulletLook(b), color = b.attack.color;
    const moving = b.vx || b.vy;
    const angle = moving ? Math.atan2(b.vy, b.vx) : (b.x * 0.37 + b.y * 0.11) + now / 600;
    // A bright glow in the element's color (red for plain blows) to pop off greens and browns, then a
    // dark ring so the bullet still reads over bright sprites and flashes.
    const glow = look === 'physical' || look === 'heavy' ? '#ff6b6b' : color;
    ctx.fillStyle = glow + '88';
    ctx.beginPath(); ctx.arc(b.x, b.y, r + 5 + Math.sin(now / 90 + b.x) * 1.2, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(8,4,0,0.75)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(b.x, b.y, r + 2, 0, Math.PI * 2); ctx.stroke();
    ctx.save();
    ctx.translate(b.x, b.y); ctx.rotate(angle);
    ctx.lineJoin = 'round'; ctx.lineWidth = 2; ctx.strokeStyle = RIM;
    switch (look) {
        case 'heavy': {
            // A rough rock.
            const pts = [0, 1, 2, 3, 4, 5, 6, 7].map(i => { const a = i * Math.PI / 4, k = [1.05, 0.88, 1, 0.92, 1.08, 0.85, 0.98, 0.9][i]; return [Math.cos(a) * r * k, Math.sin(a) * r * k]; });
            bulletPath(ctx, pts); ctx.fillStyle = '#c8b294'; ctx.fill(); ctx.stroke();
            ctx.fillStyle = '#efe2cc'; ctx.beginPath(); ctx.ellipse(-r * 0.25, -r * 0.3, r * 0.45, r * 0.3, -0.5, 0, Math.PI * 2); ctx.fill();
            ctx.strokeStyle = 'rgba(60,40,20,0.7)'; ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.moveTo(r * 0.1, r * 0.1); ctx.lineTo(r * 0.5, r * 0.45); ctx.moveTo(r * 0.1, r * 0.1); ctx.lineTo(-r * 0.2, r * 0.55); ctx.stroke();
            break;
        }
        case 'physical':
            // A dart.
            bulletPath(ctx, [[r * 1.6, 0], [-r * 0.9, r * 0.9], [-r * 0.35, 0], [-r * 0.9, -r * 0.9]]);
            ctx.fillStyle = '#ffffff'; ctx.fill(); ctx.stroke();
            ctx.fillStyle = '#e03131'; bulletPath(ctx, [[r * 0.9, 0], [-r * 0.3, r * 0.4], [-r * 0.3, -r * 0.4]]); ctx.fill();
            break;
        case 'fire': {
            // A flame: round head, flickering tail behind.
            const tail = r * (2.3 + 0.4 * Math.sin(now / 40 + b.y));
            ctx.beginPath(); ctx.arc(0, 0, r, -Math.PI / 2, Math.PI / 2); ctx.quadraticCurveTo(-r * 0.6, r * 0.7, -tail, 0); ctx.quadraticCurveTo(-r * 0.6, -r * 0.7, 0, -r); ctx.closePath();
            ctx.fillStyle = '#e8590c'; ctx.fill(); ctx.stroke();
            ctx.fillStyle = '#ffa94d'; ctx.beginPath(); ctx.ellipse(-r * 0.1, 0, r * 0.75, r * 0.6, 0, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = '#fff3bf'; ctx.beginPath(); ctx.arc(r * 0.15, 0, r * 0.4, 0, Math.PI * 2); ctx.fill();
            break;
        }
        case 'cold':
            // An ice shard.
            bulletPath(ctx, [[r * 1.8, 0], [0, r * 0.75], [-r * 1.3, 0], [0, -r * 0.75]]);
            ctx.fillStyle = '#74c0fc'; ctx.fill(); ctx.stroke();
            ctx.fillStyle = '#e7f5ff'; bulletPath(ctx, [[r * 1.3, 0], [0, r * 0.25], [-r * 0.7, 0], [0, -r * 0.3]]); ctx.fill();
            break;
        case 'lightning': {
            // A crackling spark, spinning and flickering.
            ctx.rotate(now / 70);
            const pts: number[][] = [];
            for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5, k = i % 2 ? 0.55 : 1.35 + 0.2 * Math.sin(now / 30 + i); pts.push([Math.cos(a) * r * k, Math.sin(a) * r * k]); }
            bulletPath(ctx, pts); ctx.fillStyle = '#ffd43b'; ctx.fill(); ctx.stroke();
            ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(0, 0, r * 0.45, 0, Math.PI * 2); ctx.fill();
            break;
        }
        case 'orb':
            // A hex orb for ailment spells: ringed, in the ailment's color.
            ctx.fillStyle = color; ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
            ctx.strokeStyle = 'rgba(20,10,30,0.6)'; ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.arc(0, 0, r * 0.62, 0, Math.PI * 2); ctx.stroke();
            ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(0, 0, r * 0.3, 0, Math.PI * 2); ctx.fill();
            break;
    }
    ctx.restore();
}

const dist2 = (ax: number, ay: number, bx: number, by: number) => Math.hypot(ax - bx, ay - by);
let open: ((quiet?: boolean) => void) | null = null;
export function arenaOpen(): boolean { return !!open; }
// A quest run (not the test room) is open: the game's map can be shown in its place, which pauses it.
let runOpen = false, shown = true, runHero: Adventurer | null = null, runQuest = '';
export function arenaRunOpen(): boolean { return !!open && runOpen; }
// The hero and quest of the run that's open, if any.
export function arenaRun(): {hero: Adventurer, questKey: string} | null { return arenaRunOpen() && runHero ? {hero: runHero, questKey: runQuest} : null; }
export function setArenaShown(on: boolean) { shown = on; }
// Drops whatever room is up without a word to its owner (the game it belongs to is being replaced).
export function dropArena() { open?.(true); }
// The raid whose room is up, if any.
let runRaid: string | undefined;
export const arenaRaid = () => arenaRunOpen() ? runRaid : undefined;
// A raid's room: hand it to another hero fighting in the line, or name a hero waiting or recovering
// in it (null: the room's own hero). Both do nothing without a raid's room up.
let raidTakeOver: ((id: string) => boolean) | null = null;
let raidWatch: ((id: string | null) => void) | null = null;
export const arenaTakeOver = (id: string) => raidTakeOver?.(id) ?? false;
export const arenaWatch = (id: string | null) => raidWatch?.(id);
// The raid's boss fell with its room up: the room plays the victory (death, bag, end screen) and
// says true, so the guild skips its toast. `seeRaid` opens the raid's panel.
// `item`: the unique it dropped (in `lines` too), with its card.
export interface RaidVictory {raid: string, name: string, lines: string[], others: string[], seeRaid: () => void, item?: {name: string, show: () => void}}
let raidVictory: ((v: RaidVictory) => boolean) | null = null;
export const arenaRaidVictory = (v: RaidVictory) => raidVictory?.(v) ?? false;
// A room is being fought right now: shown, running, not paused or held. Toasts stay out of its way.
let live = false;
export const arenaPlaying = () => !!open && live;
// Pauses the room that's up (an important message is shown over it).
let pauseRoom: (() => void) | null = null;
export const pauseArena = () => pauseRoom?.();
// Whether the open run's room holds a boss (for the music).
let bossRoom = false;
export const arenaBossRoom = () => arenaRunOpen() && bossRoom;

function loadImage(url: string | undefined): HTMLImageElement | null {
    if (!url) return null;
    const img = new Image();
    img.src = url;
    return img;
}

// `fixed`: a real quest run started from the quest panel (a Rift Walk world). The practice pickers
// are hidden, there is no restart, and leaving before the end abandons the run (what was earned is kept).
// `host`: the element the room fills (the map and battle area), so the side panels stay in view.
// `held`: start held until the player clicks the room (a run resumed after a reload).
export function openArena(state: GameState, hero: Adventurer, onClose?: () => void, fixed?: RiftRun, host: HTMLElement = document.body, held0 = false) {
    open?.();
    if (!document.getElementById('arena-style')) document.head.append(h('style', {id: 'arena-style'}, STYLE));
    // Story quests in order (raids and endless runs have their own rules).
    const questList = Object.values(quests).filter(q => !q.raid && !q.endless);
    let quest = fixed ? quests[fixed.questKey] : questList[0];
    let room = 0;
    let danger = 1;
    let real = false;
    let paused = false;
    // Held without the player asking: they clicked outside the room (a panel), a dialog is up, or a
    // panel covers the whole room (phones). A click or tap on the room lets go.
    let away = held0;
    let held: '' | 'dialog' | 'covered' | 'away' | 'hidden' = '';
    runOpen = !!fixed; shown = true; runHero = fixed ? hero : null; runQuest = fixed?.questKey ?? ''; runRaid = fixed?.raid;
    let wasShown = true;
    let weapon: TestWeapon | undefined;
    let gear = 1;
    // Practice runs use the modifiers set on the quest panel, so rites and area rules can be tried.
    function fightSetup() {
        return {modifiers: getActiveModifiers(state, hero, quest), challenge: challengeKeys(state, hero, quest)};
    }
    let run: RiftRun = fixed ?? createRun(state, hero, quest.key, {room, danger, ...fightSetup()});
    let arena: Arena = run.arena;
    let roomLayer: HTMLCanvasElement | null = null, layerFor: Arena | null = null;
    let banner: {text: string, life: number} | null = null;
    let floaters: Floater[] = [];
    // Screen shake and the red edge flash after a heavy hit: each decays to nothing.
    let shake = 0, shakeMag = 0, flash = 0;
    let autoFire = true;
    let touchMode = matchMedia('(pointer: coarse)').matches;
    const keys = new Set<string>();
    // The pointer in page coordinates: the camera can move under a still mouse.
    let mouse: {x: number, y: number} | null = null;
    let mouseDown = false;
    let stick: {id: number, ox: number, oy: number, x: number, y: number} | null = null;
    // The touch stick: full speed this many css pixels from its centre, nothing inside the dead zone
    // (a share of that). Past full speed the centre follows the finger, so reversing always takes
    // the same short distance.
    const STICK_RADIUS = 28;
    const STICK_DEAD = 0.15;
    // Touch schemes: 'follow' walks the hero to the finger; 'stick' is the virtual stick.
    let touchScheme: 'follow' | 'stick' = (() => { try { return localStorage.getItem('rw-touch') === 'stick' ? 'stick' : 'follow'; } catch { return 'follow' as const; } })();
    // Following: full speed until this close to the finger (arena units), then easing in.
    const FOLLOW_EASE = 28, FOLLOW_STOP = 4;

    let heroImg = loadImage(heroSpriteUrl(hero));
    const monsterImgs = new Map<string, HTMLImageElement | null>();
    const monsterImg = (key: string) => {
        if (!monsterImgs.has(key)) monsterImgs.set(key, loadImage(monsterArtUrl(key)));
        return monsterImgs.get(key)!;
    };

    const canvas = h('canvas') as HTMLCanvasElement;
    const ctx = canvas.getContext('2d')!;
    const questSelect = h('select', {title: 'Which quest'},
        ...questList.map(q => h('option', {value: q.key}, q.levelBand ? `${q.name} (lv ${q.levelBand[0]}-${q.levelBand[1]})` : q.name))) as HTMLSelectElement;
    const roomSelect = h('select', {title: 'Which encounter to fight'}) as HTMLSelectElement;
    const fillRooms = () => roomSelect.replaceChildren(...quest.encounters.map((e, i) =>
        h('option', {value: String(i)}, `Room ${i + 1}: ${e.monsters.map(k => monsters[k]?.name ?? k).join(', ')}`)));
    fillRooms();
    questSelect.addEventListener('change', () => { quest = questList.find(q => q.key === questSelect.value)!; room = 0; fillRooms(); restart(); });
    roomSelect.addEventListener('change', () => { room = Number(roomSelect.value); restart(); });
    const dangerSelect = h('select', {title: 'Multiplies monster damage, for trying rooms above your level'},
        ...[0.25, 0.5, 1, 1.5, 2, 3].map(d => h('option', {value: String(d), selected: d === 1 ? true : undefined}, `Danger ${d * 100}%`))) as HTMLSelectElement;
    dangerSelect.addEventListener('change', () => { danger = Number(dangerSelect.value); restart(); });
    const weaponName = (w: TestWeapon) => w.startsWith('dual') ? `Dual ${w.slice(4).toLowerCase()}s` : w === 'unarmed' ? 'Unarmed' : w[0].toUpperCase() + w.slice(1);
    const weaponSelect = h('select', {title: 'Practice with another weapon at the same gear power'},
        h('option', {value: ''}, 'Own weapon'), ...TEST_WEAPONS.map(w => h('option', {value: w}, weaponName(w)))) as HTMLSelectElement;
    weaponSelect.addEventListener('change', () => { weapon = (weaponSelect.value || undefined) as TestWeapon | undefined; restart(); });
    const gearSelect = h('select', {title: 'Practice with gear this many times as strong: damage, life, armor, evasion, accuracy and ward together'},
        ...[1, 1.5, 2, 3, 5].map(g => h('option', {value: String(g)}, g === 1 ? 'Own gear' : `Gear ×${g}`))) as HTMLSelectElement;
    gearSelect.addEventListener('change', () => { gear = Number(gearSelect.value); restart(); });
    const pauseBtn = h('button', {title: 'P also pauses', onclick: () => togglePause()}, 'Pause');
    function togglePause() {
        if (run.result !== 'running' && !run.raid) return;
        paused = !paused;
        pauseBtn.textContent = paused ? 'Resume' : 'Pause';
    }
    const realBox = h('input', {type: 'checkbox'}) as HTMLInputElement;
    realBox.addEventListener('change', () => { real = realBox.checked; restart(); });
    const realLabel = h('label', {title: 'Loot, gold and XP go into your save as you earn them, and a defeat sends the hero home wounded. Only for a hero idle at the guild, at Danger 100%.'}, realBox, ' Real run');
    realBox.disabled = !canRunForReal(hero);
    const soundBtn = h('button', {title: 'Sound effects (more sound settings are under Dev, Preferences)', onclick: () => { setSfxOn(!isSfxOn()); soundBtn.textContent = isSfxOn() ? 'Sound: on' : 'Sound: off'; }}, isSfxOn() ? 'Sound: on' : 'Sound: off');
    const schemeBtn = h('button', {title: 'How touch moves the hero', onclick: () => {
        touchScheme = touchScheme === 'follow' ? 'stick' : 'follow';
        try { localStorage.setItem('rw-touch', touchScheme); } catch { /* private mode */ }
        stick = null; syncBar();
    }}, '');
    const fireBtn = h('button', {title: 'Space also toggles it', onclick: () => { autoFire = !autoFire; syncBar(); }}, '');
    const endBox = h('div', {class: 'aend'});
    endBox.hidden = true;
    // The bottom panel, after the battle view's run strip: the quest's encounters as the progress
    // track, what this run has earned, the room's rules, the controls, and the run's details.
    const btn = (label: string, title: string, onclick: () => void) => h('button', {class: 'btn small', title, onclick}, label) as HTMLButtonElement;
    const pauseBtnSmall = pauseBtn;
    pauseBtnSmall.className = 'btn small';
    for (const b of [soundBtn, schemeBtn, fireBtn]) b.className = 'btn small';
    const track = h('div', {class: 'track'});
    const gainsEl = h('span', {class: 'rs-gains small muted'});
    const rulesEl = h('span', {class: 'rs-rules small'});
    const detailsEl = h('div', {class: 'rs-details'});
    let detailsOpen = false;
    const detailsBtn = btn('Run details', 'Loot, modifiers, auto recover and the recap for this run', () => { detailsOpen = !detailsOpen; syncStrip(true); });
    const titleEl = h('strong', {class: 'runtitle'}, `${hero.name} · ${fixed ? quest.name : 'Rift Walk test room'}`);
    const strip = h('section', {class: 'runstrip', 'aria-label': 'Rift Walk run'},
        h('div', {class: 'rs-title'},
            titleEl,
            h('span', {class: 'muted small'}, fixed ? (hero.run ? `Run ${hero.run.number}` : '') : 'Practice'),
        ),
        track,
        gainsEl,
        rulesEl,
        h('div', {class: 'rs-tools'},
            ...(fixed ? [] : [questSelect, roomSelect, dangerSelect, weaponSelect, gearSelect, realLabel]),
            fireBtn, schemeBtn, soundBtn, pauseBtn,
            fixed ? null : btn('Restart', 'Start the room again', () => restart()),
            fixed?.raid ? null
                : fixed ? btn('Abandon run', 'Head home now: everything earned so far is kept', () => abandon()) : btn('Close', 'Close the test room', () => close()),
            detailsBtn,
        ),
        detailsEl,
    );
    const stage = h('div', {class: 'astage'}, canvas, endBox);
    const root = h('div', {class: 'rwarena'}, stage, strip);
    function syncBar() {
        fireBtn.textContent = touchMode ? 'Auto-aim on' : autoFire ? 'Auto-fire: on' : 'Auto-fire: off';
        fireBtn.title = touchMode ? '' : 'Space also toggles it. Without it, hold the left button to fire. WASD or arrows move; P pauses.';
        fireBtn.hidden = touchMode;
        schemeBtn.hidden = !touchMode;
        schemeBtn.textContent = touchScheme === 'follow' ? 'Touch: follow finger' : 'Touch: stick';
    }
    syncBar();

    // Tallies of every room this run, the current one added as it goes.
    type Tally = Arena['tally'];
    let runTally: Tally | null = null;
    const addTally = (a: Tally, b: Tally): Tally => {
        const out = {...a, takenBy: {...a.takenBy}};
        for (const k of ['shots', 'hits', 'crits', 'dealt', 'taken', 'dodged', 'blocked', 'bulletsFired', 'bulletsTaken', 'ailments'] as const) out[k] += b[k];
        for (const [k, v] of Object.entries(b.takenBy)) out.takenBy[k] = (out.takenBy[k] ?? 0) + v;
        return out;
    };
    const tallyText = (t: Tally) => `shots ${t.shots} · hits ${t.hits} · crits ${t.crits} · bullets that hit you ${t.bulletsTaken} of ${t.bulletsFired} · dodged ${t.dodged} · blocked ${t.blocked}`;
    // Auto recover, as the run strip offers it: a share of the run's gold that may go to cutting a rest short.
    function autoRecoverRow(): HTMLElement {
        const share = hero.autoRecover ?? 0;
        return h('div', {class: 'ar-auto row small'},
            h('span', {class: 'muted'}, 'Auto recover'),
            h('div', {class: 'seg', role: 'group', 'aria-label': 'Auto recover budget'},
                ...[0, 0.25, 0.5, 0.75, 1].map(v => h('button', {
                    class: share === v ? 'on' : '',
                    title: v ? `Spend up to ${v * 100}% of the last run's gold to skip resting` : 'Never pay to skip resting',
                    onclick: () => { hero.autoRecover = v; syncStrip(true); if (!endBox.hidden) showEnd(); },
                }, v ? `${v * 100}%` : 'Off')),
            ),
        );
    }
    function autoRecoverText(): string {
        const share = hero.autoRecover ?? 0, r = hero.run;
        if (!share) return 'Off: a defeat\'s rest runs its full time unless you pay.';
        if (!r || r.gold <= (r.fee ?? 0)) return 'This run hasn\'t covered its entry fee yet, so nothing would be spent.';
        return `After a defeat, recovers once the cost drops to ${getAutoRecoverBudget(hero)} gold (${share * 100}% of this run's gold).`;
    }
    let stripKey = '';
    // Debug mode: a click on a room's chip starts that room now.
    function jumpTo(i: number) {
        jumpToRoom(run, i);
        endBox.hidden = true;
        paused = false; pauseBtn.textContent = 'Pause';
        syncStrip(true);
    }
    function syncStrip(force = false) {
        if (run.raid) { syncRaidStrip(force); return; }
        const last = quest.encounters.length - 1;
        const cleared = (i: number) => i < run.room || i === run.room && (run.extra !== null || arena.result === 'won');
        const extras = [...(run.extra ? [run.extra] : []), ...run.extras];
        const got = run.earned.loot.reduce((n, l) => n + l.amount, 0);
        const mins = Math.floor(run.clock / 60), secs = Math.floor(run.clock % 60);
        const rules = [...arena.rules].map(r => `${ruleInfo[r].name}${r === 'corrosion' ? ` ${arena.stacks.corrosion}` : r === 'karma' ? ` ${arena.stacks.karma.toFixed(1)}` : ''}`).join(' · ');
        const debug = isDebugMode() && run.result === 'running';
        const key = [debug, quest.key, run.room, run.extra, run.extras.join(), arena.result, run.result, got, run.earned.gold, run.earned.xp, mins, secs, rules, detailsOpen, hero.autoRecover].join('|');
        if (key === stripKey && !force) return;
        stripKey = key;
        track.style.gridTemplateColumns = `repeat(${quest.encounters.length + extras.length}, 1fr)`;
        track.replaceChildren(
            ...quest.encounters.map((e, i) => h(debug ? 'button' : 'span', {
                onclick: debug ? () => jumpTo(i) : undefined,
                class: ['enc', e.tier, cleared(i) ? 'cleared' : '', i === run.room && !run.extra ? 'current' : '', i === run.room && run.result === 'lost' && !run.extra ? 'failed' : ''].filter(Boolean).join(' '),
                title: `Room ${i + 1} · ${e.monsters.map(k => monsters[k]?.name ?? k).join(', ')}${debug ? ' · debug: click to jump here' : ''}`,
            }, e.tier)),
            ...extras.map((x, k) => h('span', {
                class: ['enc', 'R', k === 0 && run.extra ? 'current' : '', k === 0 && run.extra && arena.result === 'won' ? 'cleared' : ''].filter(Boolean).join(' '),
                title: EXTRA_NAME[x],
            }, EXTRA_NAME[x][0])),
        );
        void last;
        gainsEl.textContent = `+${run.earned.gold} gold · +${run.earned.xp} XP · ${got} item${got === 1 ? '' : 's'} · ${mins}:${String(secs).padStart(2, '0')}`;
        rulesEl.textContent = rules;
        rulesEl.hidden = !rules;
        detailsBtn.textContent = detailsOpen ? 'Hide details' : 'Run details';
        detailsBtn.classList.toggle('on', detailsOpen);
        detailsEl.hidden = !detailsOpen;
        if (!detailsOpen) return;
        const loot = run.earned.loot.map(l => `${l.amount} ${requireMaterial(l.material).name}`).join(', ');
        const mods = run.modifiers.map(k => quest.modifiers.find(m => m.key === k)?.name ?? k).join(', ');
        const total = runTally ? addTally(runTally, arena.tally) : arena.tally;
        detailsEl.replaceChildren(...[
            h('div', {class: 'muted small'}, loot ? `Loot: ${loot}` : 'No loot yet this run.'),
            h('div', {class: 'muted small'}, mods ? `Modifiers: ${mods}` : 'No modifiers this run'),
            h('div', {class: 'muted small'}, `Weapons: ${arena.strikes.map(st => st.kind === 'unarmed' ? 'fists' : st.kind).join(' + ')}`),
            run.real ? autoRecoverRow() : null,
            run.real ? h('div', {class: 'muted small'}, autoRecoverText()) : null,
            h('div', {class: 'muted small'}, `This room: ${tallyText(arena.tally)}`),
            h('div', {class: 'muted small'}, `This run: ${tallyText(total)}`),
        ].filter((el): el is HTMLElement => !!el));
    }

    // A raid's room: the boss's shared life and the attempt's clock instead of rooms and loot.
    function syncRaidStrip(force: boolean) {
        const left = Math.ceil(raidSecondsLeft(state, run.raid!));
        const boss = arena.monsters.find(m => m.boss);
        const life = boss ? Math.max(0, boss.hp) / boss.maxHp : 0;
        const a = state.raids?.[run.raid!]?.attempt;
        const watch = watchText();
        const key = [Math.floor(life * 1000), left, run.erosion, a?.line.length, a?.queue.length, a?.down.length, watch, run.result, !!won].join('|');
        if (key === stripKey && !force) return;
        stripKey = key;
        track.hidden = true;
        rulesEl.hidden = true;
        detailsBtn.hidden = true;
        detailsEl.hidden = true;
        if (won) { gainsEl.textContent = `${won.v.name} defeated · ${won.v.lines.join(' · ')}`; return; }
        gainsEl.textContent = `${(life * 100).toFixed(1)}% life left · ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} left`
            + (run.erosion ? ` · Erosion ${run.erosion} (-${Math.round(100 * (1 - erosionFactor(run.erosion)))}% defenses)` : '')
            + (a ? ` · ${Math.max(0, a.line.length - 1)} beside you, ${a.queue.length} waiting, ${a.down.length} recovering` : '')
            + (watch ? ` · ${watch}` : '');
    }

    function restart() {
        const canReal = canRunForReal(hero);
        realBox.disabled = !canReal;
        if (!canReal) realBox.checked = real = false;
        // A real run is at full danger.
        if (real) {
            danger = 1; dangerSelect.value = '1';
            weapon = undefined; weaponSelect.value = '';
            gear = 1; gearSelect.value = '1';
        }
        dangerSelect.disabled = weaponSelect.disabled = gearSelect.disabled = real;
        paused = false; pauseBtn.textContent = 'Pause';
        run = createRun(state, hero, quest.key, {room, danger, real, weapon, gear, ...fightSetup()});
        arena = run.arena;
        floaters = []; shake = 0; flash = 0;
        banner = {text: `${quest.name} · room ${room + 1}${run.real ? ' · real run' : ''}`, life: 2};
        endBox.hidden = true;
        runTally = null;
        acc = 0;
        fit();
    }

    // The canvas fills the room's whole area. One world scale for every room, set so the smallest
    // (common) room just covers the view: no border is ever shown, bigger rooms are bigger and
    // scroll, and the camera follows the hero, stopping where the room's edge meets the view's.
    let scale = 1, viewW = 1, viewH = 1, dpr = 1;
    const cam = {x: 0, y: 0};
    function fit() {
        // The host clips its overflow, but focus moving to something off its edge can still scroll it,
        // which would slide the room (pinned to the host's box) out of view.
        host.scrollLeft = 0; host.scrollTop = 0;
        viewW = Math.max(1, stage.clientWidth);
        viewH = Math.max(1, stage.clientHeight);
        dpr = window.devicePixelRatio || 1;
        scale = Math.max(viewW / ROOM_SIZE.C.w, viewH / ROOM_SIZE.C.h, viewW / arena.w, viewH / arena.h);
        canvas.style.width = `${viewW}px`;
        canvas.style.height = `${viewH}px`;
        canvas.width = Math.round(viewW * dpr);
        canvas.height = Math.round(viewH * dpr);
        follow();
    }
    function follow() {
        const vw = viewW / scale, vh = viewH / scale;
        cam.x = Math.max(0, Math.min(arena.w - vw, arena.hero.x - vw / 2));
        cam.y = Math.max(0, Math.min(arena.h - vh, arena.hero.y - vh / 2));
    }
    const toArena = (clientX: number, clientY: number) => {
        const r = canvas.getBoundingClientRect();
        return {x: (clientX - r.left) / scale + cam.x, y: (clientY - r.top) / scale + cam.y};
    };

    // Input.
    const onKey = (event: KeyboardEvent) => {
        if (!open || !shown) return;
        // Typing in a panel's field, or a dialog's Enter and Escape, go to the page.
        const t = event.target as HTMLElement | null;
        if (dialogUp() || t?.closest?.('input, textarea, select, [contenteditable]') && !root.contains(t)) { keys.clear(); return; }
        // M shows the map in a run's place (pausing it); the game's other shortcuts (Space for speed,
        // arrows for heroes) wait while the room is open.
        if (fixed && event.key.toLowerCase() === 'm') { releaseKeys(); return; }
        event.stopImmediatePropagation();
        const k = event.key.toLowerCase();
        if (event.type === 'keydown') {
            // Escape leaves practice; on a real run it only pauses, so a run is never lost to one key.
            if (k === 'escape') { if (fixed && (run.result === 'running' || run.raid) && !won) { if (!paused) togglePause(); } else close(); return; }
            if (k === ' ') { event.preventDefault(); if (!event.repeat) { autoFire = !autoFire; syncBar(); } return; }
            if (k === 'p') { if (!event.repeat) togglePause(); return; }
            if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) { event.preventDefault(); keys.add(k); }
        } else keys.delete(k);
    };
    const onPointerDown = (event: PointerEvent) => {
        if (!shown) return;
        // Anywhere outside the room (a panel, the top bar): the room holds still until clicked again.
        // (A dialog holds it anyway, so closing one goes straight back to the room.)
        if (!root.contains(event.target as Node)) {
            if (!(event.target as HTMLElement).closest?.('.dialogveil')) away = true;
            releaseKeys(); stick = null; return;
        }
        if (event.target === canvas) away = false;
        // Buttons and the pickers work as usual. A native menu can swallow key-ups, so movement and
        // firing let go here rather than sticking.
        if ((event.target as HTMLElement).closest?.('button, select, input, label, .aend')) { keys.clear(); mouseDown = false; return; }
        if (event.pointerType === 'touch') {
            if (!touchMode) { touchMode = true; syncBar(); }
            if (!stick && held !== 'covered') stick = {id: event.pointerId, ox: event.clientX, oy: event.clientY, x: event.clientX, y: event.clientY};
            event.preventDefault();
            return;
        }
        if (touchMode) { touchMode = false; syncBar(); }
        if (event.target === canvas && event.button === 0) { mouseDown = true; mouse = {x: event.clientX, y: event.clientY}; }
    };
    const onPointerMove = (event: PointerEvent) => {
        if (!shown) return;
        if (event.pointerType === 'touch') {
            if (stick && stick.id === event.pointerId) {
                stick.x = event.clientX; stick.y = event.clientY;
                if (touchScheme === 'follow') return;
                const dx = stick.x - stick.ox, dy = stick.y - stick.oy, d = Math.hypot(dx, dy);
                if (d > STICK_RADIUS) { stick.ox = stick.x - dx / d * STICK_RADIUS; stick.oy = stick.y - dy / d * STICK_RADIUS; }
            }
            return;
        }
        mouse = {x: event.clientX, y: event.clientY};
    };
    const onPointerUp = (event: PointerEvent) => {
        if (event.pointerType === 'touch') { if (stick?.id === event.pointerId) stick = null; return; }
        if (event.button === 0) mouseDown = false;
    };
    const blockMenu = (event: Event) => event.preventDefault();
    // Held keys are dropped whenever focus leaves (another window, a picker's menu), and a picker
    // gives focus back after a choice so keys reach the room again.
    const releaseKeys = () => { keys.clear(); mouseDown = false; };
    const afterPick = (event: Event) => { releaseKeys(); (event.target as HTMLElement).blur?.(); };

    function input(): ArenaInput {
        if (touchMode) {
            // Auto-aim; once the room is clear, the stick alone.
            const target = arena.result === 'fighting' ? nearestMonster(arena) : undefined;
            let moveX = 0, moveY = 0;
            if (stick && touchScheme === 'follow') {
                // Walk to the finger: full speed, easing in over the last few steps so the hero settles under it.
                const p = toArena(stick.x, stick.y), hb = arena.hero;
                const dx = p.x - hb.x, dy = p.y - hb.y, d = Math.hypot(dx, dy);
                if (d > FOLLOW_STOP) { const speed = Math.min(1, d / FOLLOW_EASE); moveX = dx / d * speed; moveY = dy / d * speed; }
            } else if (stick) {
                // Speed rises from the dead zone's edge to full at STICK_RADIUS.
                const dx = stick.x - stick.ox, dy = stick.y - stick.oy, d = Math.hypot(dx, dy) / STICK_RADIUS;
                const speed = Math.max(0, Math.min(1, (d - STICK_DEAD) / (1 - STICK_DEAD)));
                if (speed > 0) { moveX = dx / (d * STICK_RADIUS) * speed; moveY = dy / (d * STICK_RADIUS) * speed; }
            }
            return {moveX, moveY, aimX: target?.x ?? null, aimY: target?.y ?? null, fire: !!target};
        }
        const has = (...k: string[]) => k.some(x => keys.has(x));
        return {
            moveX: (has('d', 'arrowright') ? 1 : 0) - (has('a', 'arrowleft') ? 1 : 0),
            moveY: (has('s', 'arrowdown') ? 1 : 0) - (has('w', 'arrowup') ? 1 : 0),
            ...(mouse ? (({x, y}) => ({aimX: x, aimY: y}))(toArena(mouse.x, mouse.y)) : {aimX: null, aimY: null}),
            fire: mouseDown || autoFire,
        };
    }

    function addFloaters() {
        for (const e of drainArenaEvents(arena)) {
            const jitter = (Math.random() - 0.5) * 16;
            if (e.kind === 'hit') {
                const lv = e.critLevels ?? 0;
                // Each crit level reads louder: bigger, hotter, and one more "!".
                const colors = ['#fff', '#ffe066', '#ffa94d', '#ff6b6b', '#e599f7'];
                const text = `${Math.round(e.amount ?? 0)}${lv ? '!'.repeat(Math.min(lv, 5)) : ''}${(e.hits ?? 1) > 1 ? ` ×${e.hits}` : ''}`;
                floaters.push({x: e.x + jitter, y: e.y, text, color: colors[Math.min(lv, colors.length - 1)], size: 13 + Math.min(lv, 5) * 4, life: 0.8, max: 0.8});
                if ((e.amount ?? 0) > 0) playCombat('hit-C', 0.22 + Math.min(0.25, lv * 0.06) + Math.min(0.2, (e.frac ?? 0) * 0.8), 0.07);
            } else if (e.kind === 'heroHit') {
                if ((e.amount ?? 0) < 0.5) continue;
                const frac = e.frac ?? 0, text = `-${Math.max(0, Math.round(e.amount ?? 0))}`;
                if (frac >= HURT_BIG) {
                    floaters.push({x: e.x + jitter, y: e.y - 6, text: `${text}!`, color: '#ff2b2b', size: 26, life: 1.2, max: 1.2});
                    shake = Math.max(shake, 0.35); shakeMag = Math.max(shakeMag, 9); flash = Math.max(flash, 1);
                    playCombat('hurt-M', 0.8, 0.12);
                } else if (frac >= HURT_MID) {
                    floaters.push({x: e.x + jitter, y: e.y, text, color: '#ff5252', size: 18, life: 0.95, max: 0.95});
                    shake = Math.max(shake, 0.18); shakeMag = Math.max(shakeMag, 3.5); flash = Math.max(flash, 0.45);
                    playCombat('hurt-C', 0.6, 0.09);
                } else {
                    floaters.push({x: e.x + jitter, y: e.y, text, color: '#ff9e9e', size: 11, life: 0.6, max: 0.6, alpha: 0.6});
                    playCombat('hurt-C', 0.28, 0.12);
                }
            } else if (e.kind === 'ailment') {
                floaters.push({x: e.x + jitter, y: e.y, text: e.text ?? '', color: e.color ?? '#fff', size: 12, life: 0.9, max: 0.9});
            } else if (e.kind === 'heal') {
                floaters.push({x: e.x + jitter, y: e.y, text: `+${Math.round(e.amount ?? 0)}`, color: '#69db7c', size: 13, life: 0.8, max: 0.8});
            } else if (e.kind === 'dodge' || e.kind === 'block') {
                floaters.push({x: e.x + jitter, y: e.y, text: e.kind === 'dodge' ? 'Dodge' : 'Block', color: '#a5d8ff', size: 12, life: 0.7, max: 0.7});
            }
        }
    }

    function drawSprite(img: HTMLImageElement | null, x: number, y: number, height: number, faceLeft: boolean, nativeFacesLeft: boolean, fallback: string, radius: number) {
        if (img && img.complete && img.naturalWidth) {
            const w = height * img.naturalWidth / img.naturalHeight;
            ctx.save();
            ctx.translate(x, y);
            if (faceLeft !== nativeFacesLeft) ctx.scale(-1, 1);
            // Feet at the body's centre plus its radius, so the sprite stands on its shadow.
            ctx.drawImage(img, -w / 2, radius - height, w, height);
            ctx.restore();
        } else {
            ctx.fillStyle = fallback;
            ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2); ctx.fill();
        }
    }

    // Small marks for ailments: a dot each, in the ailment's color.
    const AIL_DOTS: [keyof Ailments, string][] = [['burns', '#ff922b'], ['bleed', '#ff6b6b'], ['chill', '#74c0fc'], ['shock', '#ffe066'], ['snare', '#dee2e6'], ['weaken', '#b197fc'], ['blind', '#d8c690'], ['sunder', '#adb5bd'], ['gale', '#96f2d7']];
    const AIL_NAMES: Partial<Record<keyof Ailments, string>> = {burns: 'Burning', bleed: 'Bleeding', chill: 'Chilled', shock: 'Shocked', snare: 'Snared', weaken: 'Weakened', blind: 'Blinded', sunder: 'Sundered', gale: 'Off balance'};
    function ailmentDots(a: Ailments, x: number, y: number) {
        let i = 0;
        const on = AIL_DOTS.filter(([k]) => a[k]);
        for (const [, color] of on) {
            ctx.fillStyle = color;
            ctx.beginPath(); ctx.arc(x + (i++ - (on.length - 1) / 2) * 8, y, 3, 0, Math.PI * 2); ctx.fill();
        }
    }

    function drawShot(s: Shot) {
        const a = Math.atan2(s.vy, s.vx);
        const cos = Math.cos(a), sin = Math.sin(a);
        // Cleave makes attacks bigger: their strokes too.
        const k = s.size ?? 1;
        if (s.kind === 'sword' || s.kind === 'greatsword') {
            ctx.strokeStyle = 'rgba(220,240,255,0.95)';
            ctx.lineWidth = (s.kind === 'greatsword' ? 6 : 4) * k;
            ctx.beginPath(); ctx.arc(s.x - cos * 8 * k, s.y - sin * 8 * k, s.radius, a - 1, a + 1); ctx.stroke();
        } else if (s.kind === 'dagger' || s.kind === 'bow') {
            const len = (s.kind === 'bow' ? 22 : 12) * k;
            ctx.strokeStyle = s.kind === 'bow' ? '#e9d8a6' : '#dee2e6';
            ctx.lineWidth = 3 * k;
            ctx.beginPath(); ctx.moveTo(s.x - cos * len, s.y - sin * len); ctx.lineTo(s.x, s.y); ctx.stroke();
        } else {
            const color = s.kind === 'wand' ? '#91a7ff' : s.kind === 'staff' ? '#d0bfff' : '#ffe8cc';
            ctx.fillStyle = color + '66';
            ctx.beginPath(); ctx.arc(s.x, s.y, s.radius + 5, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = color;
            ctx.beginPath(); ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2); ctx.fill();
        }
    }

    function draw() {
        const W = arena.w, H = arena.h;
        follow();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        // World layer: arena units, scrolled by the camera.
        const sk = shake > 0 && !document.body.classList.contains('reduce-motion') ? shakeMag * Math.min(1, shake / 0.15) : 0;
        const sx = (Math.random() * 2 - 1) * sk, sy = (Math.random() * 2 - 1) * sk;
        ctx.setTransform(scale * dpr, 0, 0, scale * dpr, (-cam.x * scale + sx) * dpr, (-cam.y * scale + sy) * dpr);
        // The zone's painted floor for this kind of room, dimmed a little so bullets stand out; else a
        // plain floor with a faint grid, so movement reads.
        if (layerFor !== arena) { roomLayer = buildRoomLayer(arena, run.questKey, run.seed + run.room * 31); if (roomLayer) layerFor = arena; }
        if (roomLayer) {
            ctx.drawImage(roomLayer, 0, 0, W, H);
            // Open gaps: the gate piece, its road running through.
            const gate = kit(run.questKey, 'gate');
            for (const gp of [arena.layout.entry, ...arena.layout.exits]) {
                const q = gapRect(gp, W, H);
                if (!ready(gate) || arena.solid.some(s => s.x === q.x && s.y === q.y && s.w === q.w && s.h === q.h)) continue;
                const size = gp.width * 1.7, c = gapCenter(gp, W, H);
                ctx.save();
                ctx.beginPath(); ctx.rect(q.x - 30, q.y - 40, q.w + 60, q.h + 80); ctx.clip();
                ctx.drawImage(gate, c.x - size / 2, c.y - size / 2, size, size);
                ctx.restore();
            }
        } else {
            // No kit for this zone (or not loaded yet): plain floor, walls as dark blocks.
            ctx.fillStyle = '#34402a';
            ctx.fillRect(0, 0, W, H);
            ctx.strokeStyle = 'rgba(255,255,255,0.04)';
            ctx.lineWidth = 1;
            for (let x = 40; x < W; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
            for (let y = 40; y < H; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
            ctx.fillStyle = '#1f2a18';
            for (const q of arena.solid) ctx.fillRect(q.x, q.y, q.w, q.h);
        }
        const {hero: hb} = arena;
        // Zones under everything: telegraphs fill up as they come due; puddles pulse.
        for (const z of arena.hazards) {
            const c = z.attack.color;
            if (z.warn > 0) {
                const p = 1 - z.warn / Math.max(0.01, z.maxWarn);
                ctx.globalAlpha = 0.1 + 0.25 * p;
                ctx.fillStyle = c; ctx.strokeStyle = c; ctx.lineWidth = 2;
                if (z.kind === 'circle' && z.strike !== false) {
                    // The area itself hurts: a filled zone with a solid edge, filling as it comes due.
                    ctx.beginPath(); ctx.arc(z.x, z.y, z.radius * p, 0, Math.PI * 2); ctx.fill();
                    ctx.globalAlpha = 0.85; ctx.lineWidth = 2.5;
                    ctx.beginPath(); ctx.arc(z.x, z.y, z.radius, 0, Math.PI * 2); ctx.stroke();
                }
                if (z.kind === 'circle' && z.ring) {
                    // Bullets will start here: no fill, a turning dashed ring, and an arrow out along each
                    // bullet's path, drawn longer as it comes due.
                    ctx.globalAlpha = 0.9; ctx.lineWidth = 2;
                    ctx.setLineDash([5, 5]); ctx.lineDashOffset = -arena.clock * 30;
                    if (z.strike === false) { ctx.beginPath(); ctx.arc(z.x, z.y, z.radius, 0, Math.PI * 2); ctx.stroke(); }
                    ctx.setLineDash([]); ctx.lineDashOffset = 0;
                    const r0 = z.radius + 4, len = 8 + 14 * p;
                    for (let i = 0; i < z.ring; i++) {
                        const ang = (z.ringOff ?? 0) + i * Math.PI * 2 / z.ring, cx = Math.cos(ang), cy = Math.sin(ang);
                        const tx = z.x + cx * (r0 + len), ty = z.y + cy * (r0 + len);
                        ctx.beginPath(); ctx.moveTo(z.x + cx * r0, z.y + cy * r0); ctx.lineTo(tx, ty); ctx.stroke();
                        ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(tx - cx * 5 - cy * 4, ty - cy * 5 + cx * 4); ctx.lineTo(tx - cx * 5 + cy * 4, ty - cy * 5 - cx * 4); ctx.closePath(); ctx.fill();
                    }
                    ctx.beginPath(); ctx.arc(z.x, z.y, 3 + 5 * p, 0, Math.PI * 2); ctx.fill();
                } else if (z.kind !== 'circle') {
                    ctx.lineWidth = z.radius * 2 * (0.3 + 0.7 * p); ctx.lineCap = 'round';
                    ctx.beginPath(); ctx.moveTo(z.x, z.y); ctx.lineTo(z.x2, z.y2); ctx.stroke();
                    ctx.globalAlpha = 0.6; ctx.lineWidth = 1;
                    const a = Math.atan2(z.y2 - z.y, z.x2 - z.x), nx = -Math.sin(a) * z.radius, ny = Math.cos(a) * z.radius;
                    ctx.beginPath(); ctx.moveTo(z.x + nx, z.y + ny); ctx.lineTo(z.x2 + nx, z.y2 + ny); ctx.moveTo(z.x - nx, z.y - ny); ctx.lineTo(z.x2 - nx, z.y2 - ny); ctx.stroke();
                    ctx.lineCap = 'butt';
                }
            } else {
                ctx.globalAlpha = 0.28 + 0.08 * Math.sin(arena.clock * 6);
                ctx.fillStyle = c;
                ctx.beginPath(); ctx.arc(z.x, z.y, z.radius, 0, Math.PI * 2); ctx.fill();
            }
            ctx.globalAlpha = 1;
        }
        // Flashes: zones going off, cleaves, bursts, buffs.
        for (const f of arena.flashes) {
            const p = f.t / f.max;
            ctx.globalAlpha = p;
            ctx.fillStyle = f.color; ctx.strokeStyle = f.color;
            if (f.kind === 'line') {
                ctx.lineWidth = f.radius * 2; ctx.lineCap = 'round';
                ctx.beginPath(); ctx.moveTo(f.x, f.y); ctx.lineTo(f.x2!, f.y2!); ctx.stroke();
                ctx.lineCap = 'butt';
            } else if (f.kind === 'aim') {
                // A snipe's aim line: a dashed line that sharpens until the shot flies along it.
                ctx.globalAlpha = 0.35 + 0.6 * (1 - p);
                ctx.lineWidth = 1.5 + 1.5 * (1 - p);
                ctx.setLineDash([10, 6]);
                ctx.beginPath(); ctx.moveTo(f.x, f.y); ctx.lineTo(f.x2!, f.y2!); ctx.stroke();
                ctx.setLineDash([]);
            } else if (f.kind === 'cleave') {
                ctx.globalAlpha = 0.5 * p;
                ctx.beginPath(); ctx.moveTo(f.x, f.y); ctx.arc(f.x, f.y, f.radius, f.angle! - f.arc!, f.angle! + f.arc!); ctx.closePath(); ctx.fill();
            } else if (f.kind === 'buff') {
                ctx.lineWidth = 3;
                ctx.beginPath(); ctx.arc(f.x, f.y, f.radius * (1.2 - p * 0.4), 0, Math.PI * 2); ctx.stroke();
            } else {
                ctx.beginPath(); ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2); ctx.fill();
            }
            ctx.globalAlpha = 1;
        }
        // The way on, once the room is clear: a small green arrow in the open gap, nudging outward.
        if (run.door) {
            const d = run.door, side = arena.layout.exits[0]?.side ?? 'right';
            const dir = {right: 0, bottom: Math.PI / 2, left: Math.PI, top: -Math.PI / 2}[side];
            const nudge = 3 * Math.sin(performance.now() / 220);
            ctx.save();
            ctx.translate(d.x + Math.cos(dir) * nudge, d.y + Math.sin(dir) * nudge); ctx.rotate(dir);
            ctx.globalAlpha = 0.85;
            ctx.beginPath(); ctx.moveTo(10, 0); ctx.lineTo(-4, -9); ctx.lineTo(-4, -4); ctx.lineTo(-10, -4); ctx.lineTo(-10, 4); ctx.lineTo(-4, 4); ctx.lineTo(-4, 9); ctx.closePath();
            ctx.fillStyle = '#69db7c'; ctx.fill();
            ctx.strokeStyle = 'rgba(10,40,15,0.8)'; ctx.lineWidth = 1.5; ctx.stroke();
            ctx.restore();
        }
        // Loot bags, drawn top to bottom so nearer ones overlap farther ones; a gold ring marks a premium inside.
        const BAG_SIZE: Record<string, number> = {C: 30, U: 34, R: 38, M: 42};
        for (const b of [...run.bags].sort((p, q) => p.y - q.y)) {
            const bob = Math.sin(performance.now() / 250 + b.x) * 2;
            const size = b.legendary ? 50 : BAG_SIZE[b.tier] ?? 30;
            // A legendary bag glows.
            if (b.legendary) {
                const glow = ctx.createRadialGradient(b.x, b.y, 4, b.x, b.y, 46);
                glow.addColorStop(0, `rgba(255,169,77,${0.55 + 0.2 * Math.sin(performance.now() / 200)})`); glow.addColorStop(1, 'rgba(255,169,77,0)');
                ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(b.x, b.y, 46, 0, Math.PI * 2); ctx.fill();
            }
            ctx.fillStyle = 'rgba(0,0,0,0.3)';
            ctx.beginPath(); ctx.ellipse(b.x, b.y + BAG_RADIUS - 2, size * 0.45, 4, 0, 0, Math.PI * 2); ctx.fill();
            if (b.loot.some(l => l.premium)) {
                ctx.strokeStyle = `rgba(255,212,59,${0.6 + 0.3 * Math.sin(performance.now() / 180)})`; ctx.lineWidth = 3;
                ctx.beginPath(); ctx.ellipse(b.x, b.y + BAG_RADIUS - 2, size * 0.6, 7, 0, 0, Math.PI * 2); ctx.stroke();
            }
            const img = bagArt(b.legendary ? 'L' : b.tier);
            if (ready(img)) ctx.drawImage(img, b.x - size / 2, b.y + BAG_RADIUS - size + bob, size, size);
            else {
                ctx.fillStyle = {C: '#ced4da', U: '#69db7c', R: '#4dabf7', M: '#e599f7'}[b.tier] ?? '#ced4da';
                ctx.beginPath(); ctx.arc(b.x, b.y - 4 + bob, BAG_RADIUS - 2, 0, Math.PI * 2); ctx.fill();
            }
        }
        // Gloamjaw's tunnel mouths, and the crack running ahead of it while it tunnels.
        for (const m of arena.monsters) {
            const w = m.worm;
            if (!w) continue;
            for (const hole of w.holes) {
                if (hole.rock) {
                    // A sealed mouth: a heap of rock over it.
                    const r = hole.rock;
                    ctx.fillStyle = '#5c4a3a';
                    ctx.beginPath(); ctx.ellipse(r.x + r.w / 2, r.y + r.h / 2 + 4, r.w / 2 + 4, r.h / 2 + 2, 0, 0, Math.PI * 2); ctx.fill();
                    for (const [ox, oy, rr, c] of [[-16, 2, 14, '#7a6450'], [12, 4, 15, '#6e5a48'], [-2, -8, 13, '#8a735d'], [20, -6, 9, '#7a6450'], [-22, -8, 8, '#8a735d']] as const) {
                        ctx.fillStyle = c; ctx.beginPath(); ctx.arc(r.x + r.w / 2 + ox, r.y + r.h / 2 + oy, rr, 0, Math.PI * 2); ctx.fill();
                    }
                    continue;
                }
                ctx.fillStyle = 'rgba(20,12,6,0.75)';
                ctx.beginPath(); ctx.ellipse(hole.x, hole.y + 6, 30, 13, 0, 0, Math.PI * 2); ctx.fill();
                ctx.strokeStyle = 'rgba(200,162,122,0.55)'; ctx.lineWidth = 2;
                ctx.beginPath(); ctx.ellipse(hole.x, hole.y + 6, 33, 15, 0, 0, Math.PI * 2); ctx.stroke();
            }
            if (w.state === 'under' || w.state === 'dive') {
                const f = Math.min(1, 1 - Math.max(0, w.t - WORM_TRAIL_LEAD) / Math.max(0.01, w.travel - WORM_TRAIL_LEAD));
                const hx = w.from.x + (w.to.x - w.from.x) * f, hy = w.from.y + (w.to.y - w.from.y) * f;
                ctx.strokeStyle = 'rgba(200,162,122,0.8)'; ctx.lineWidth = 3; ctx.setLineDash([10, 6]);
                ctx.beginPath(); ctx.moveTo(w.from.x, w.from.y);
                // A jagged crack: small zigzags along the way.
                const n = Math.max(2, Math.floor(dist2(w.from.x, w.from.y, hx, hy) / 24));
                for (let i = 1; i <= n; i++) {
                    const t = i / n, jx = (i % 2 ? 1 : -1) * 5 * (i < n ? 1 : 0);
                    const ang = Math.atan2(hy - w.from.y, hx - w.from.x);
                    ctx.lineTo(w.from.x + (hx - w.from.x) * t - Math.sin(ang) * jx, w.from.y + (hy - w.from.y) * t + Math.cos(ang) * jx);
                }
                ctx.stroke(); ctx.setLineDash([]);
                // The mound where it is.
                ctx.fillStyle = 'rgba(120,90,60,0.85)';
                ctx.beginPath(); ctx.ellipse(hx, hy + 4, 16 + Math.sin(arena.clock * 18) * 2, 8, 0, 0, Math.PI * 2); ctx.fill();
            }
        }
        // A raid's storm tints the floor its colour.
        if (arena.storm) {
            ctx.fillStyle = ({fire: 'rgba(255,120,40,0.10)', cold: 'rgba(116,192,252,0.12)', lightning: 'rgba(255,224,102,0.10)'} as const)[arena.storm];
            ctx.fillRect(0, 0, arena.w, arena.h);
        }
        // Shadows.
        ctx.fillStyle = 'rgba(0,0,0,0.3)';
        for (const m of arena.monsters) { if (m.hidden) continue; ctx.beginPath(); ctx.ellipse(m.x, m.y + m.radius - 2, m.radius, m.radius * 0.4, 0, 0, Math.PI * 2); ctx.fill(); }
        ctx.beginPath(); ctx.ellipse(hb.x, hb.y + HERO_RADIUS, HERO_RADIUS + 3, 4, 0, 0, Math.PI * 2); ctx.fill();
        const big = quest.encounters[arena.encounterIndex].tier === 'R';
        for (const m of arena.monsters) {
            if (m.hidden) continue;
            // Wind-ups: a red ring and the line it will lunge along. Casts: a glow in the spell's color.
            if (m.phase === 'windup') {
                ctx.strokeStyle = 'rgba(255,80,60,0.8)';
                ctx.lineWidth = 2;
                ctx.beginPath(); ctx.arc(m.x, m.y, m.radius + 6, 0, Math.PI * 2); ctx.stroke();
                ctx.strokeStyle = 'rgba(255,80,60,0.35)';
                ctx.lineWidth = m.radius;
                ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.lineTo(m.x + m.dx * 115, m.y + m.dy * 115); ctx.stroke();
            } else if (m.phase === 'cast' && m.attack) {
                ctx.globalAlpha = 0.35 + 0.25 * Math.sin(arena.clock * 30);
                ctx.fillStyle = m.attack.color;
                ctx.beginPath(); ctx.arc(m.x, m.y - 6, m.radius + 12, 0, Math.PI * 2); ctx.fill();
                ctx.globalAlpha = 1;
            }
            if (m.ward > 0) { ctx.strokeStyle = 'rgba(165,216,255,0.8)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(m.x, m.y - 6, m.radius + 8, 0, Math.PI * 2); ctx.stroke(); }
            if (m.guard) { ctx.strokeStyle = 'rgba(206,212,218,0.8)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(m.x, m.y - 6, m.radius + 4, Math.PI, Math.PI * 2); ctx.stroke(); }
            // A boss unleashing a phase: a pulsing shield (it takes no damage until it's done).
            if (m.channel !== undefined) {
                ctx.strokeStyle = `rgba(255,236,153,${0.55 + 0.35 * Math.sin(arena.clock * 8)})`; ctx.lineWidth = 4;
                ctx.beginPath(); ctx.arc(m.x, m.y - 6, m.radius + 16, 0, Math.PI * 2); ctx.stroke();
                ctx.fillStyle = 'rgba(255,236,153,0.12)'; ctx.beginPath(); ctx.arc(m.x, m.y - 6, m.radius + 16, 0, Math.PI * 2); ctx.fill();
            }
            if (m.haste) { ctx.fillStyle = 'rgba(255,212,59,0.25)'; ctx.beginPath(); ctx.arc(m.x, m.y - 6, m.radius + 6, 0, Math.PI * 2); ctx.fill(); }
            const lift = m.phase === 'dive' ? Math.sin(Math.PI * Math.max(0, m.timer / 0.7)) * 40 : 0;
            // Raid bosses stand twice a boss's size (Chris).
            drawSprite(monsterImg(m.key), m.x, m.y - lift, big ? (run.raid && m.boss ? 192 : 96) : 46, hb.x < m.x, true, '#c92a2a', m.radius);
            if (m.hurt < 0.08) { ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.beginPath(); ctx.arc(m.x, m.y - 8, m.radius + 4, 0, Math.PI * 2); ctx.fill(); }
            // Life bar, then ailment dots.
            const w = big ? 60 : 30;
            ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(m.x - w / 2, m.y + m.radius + 3, w, 4);
            ctx.fillStyle = '#e03131'; ctx.fillRect(m.x - w / 2, m.y + m.radius + 3, w * Math.max(0, m.hp / m.maxHp), 4);
            ailmentDots(m.ailments, m.x, m.y + m.radius + 12);
        }
        // Hero, with an aim marker; a red flash when hit.
        // (A raid's room with nobody in it yet: no hero to draw.)
        if (!run.raid || run.result === 'running') {
            drawSprite(heroImg, hb.x, hb.y, 52, Math.cos(hb.aim) < 0, false, '#4dabf7', HERO_RADIUS);
            if (hb.hurt < 0.12) { ctx.fillStyle = 'rgba(255,60,60,0.35)'; ctx.beginPath(); ctx.arc(hb.x, hb.y - 14, 20, 0, Math.PI * 2); ctx.fill(); }
            ctx.strokeStyle = 'rgba(165,216,255,0.8)';
            ctx.lineWidth = 2;
            ctx.beginPath(); ctx.arc(hb.x, hb.y, 26, hb.aim - 0.25, hb.aim + 0.25); ctx.stroke();
            // Winded: an amber arc filling clockwise from the top as recovery is held back. Exposed: a
            // red ring around the hero that grows thicker and stronger with its stacks.
            const fx = arena.fx;
            if (fx?.exposure) {
                const k = Math.min(1, fx.exposure / ROOM_EXPOSED_MAX);
                ctx.strokeStyle = `rgba(255,70,70,${0.3 + 0.6 * k})`; ctx.lineWidth = 1.5 + 3.5 * k;
                ctx.beginPath(); ctx.arc(hb.x, hb.y - 6, 24, 0, Math.PI * 2); ctx.stroke();
            }
            if (fx && fx.winded > 0.01) {
                ctx.strokeStyle = 'rgba(255,169,77,0.85)'; ctx.lineWidth = 3;
                ctx.beginPath(); ctx.arc(hb.x, hb.y - 6, 31, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * fx.winded); ctx.stroke();
            }
            // Life and ward bars under the feet, as monsters have.
            {
                const w = 40, x = hb.x - w / 2, y = hb.y + HERO_RADIUS + 6;
                ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(x - 1, y - 1, w + 2, arena.stats.maxWard > 0 ? 10 : 6);
                ctx.fillStyle = '#e03131'; ctx.fillRect(x, y, w * Math.max(0, Math.min(1, hb.hp / arena.stats.maxHealth)), 4);
                if (arena.stats.maxWard > 0) { ctx.fillStyle = '#74c0fc'; ctx.fillRect(x, y + 5, w * Math.max(0, Math.min(1, hb.ward / wardCap(arena.stats))), 3); }
            }
            // Hitbox, so dodging is fair to read.
            ctx.fillStyle = 'rgba(255,255,255,0.85)';
            ctx.beginPath(); ctx.arc(hb.x, hb.y, 3, 0, Math.PI * 2); ctx.fill();
        }
        for (const s of arena.shots) drawShot(s);
        // Floating numbers.
        ctx.textAlign = 'center';
        for (const f of floaters) {
            const t = 1 - f.life / f.max;
            ctx.globalAlpha = Math.min(1, f.life / f.max * 2) * (f.alpha ?? 1);
            ctx.font = `bold ${f.size}px system-ui,sans-serif`;
            ctx.fillStyle = '#000';
            ctx.fillText(f.text, f.x + 1, f.y - t * 30 + 1);
            ctx.fillStyle = f.color;
            ctx.fillText(f.text, f.x, f.y - t * 30);
            // A material's icon just left of its line.
            if (f.icon && f.icon.complete && f.icon.naturalWidth) {
                const s = f.size + 5, w = ctx.measureText(f.text).width;
                ctx.drawImage(f.icon, f.x - w / 2 - s - 3, f.y - t * 30 - s * 0.8, s, s);
            }
        }
        // Monster bullets, over everything else in the room: a dark halo to lift them off any floor,
        // then a shape by element (dart, flame, shard, spark, orb) with a dark rim and a bright core.
        for (const b of arena.bullets) {
            // Resting area-denial bullets blink out over their last half second.
            const resting = b.linger !== undefined && !b.decel;
            ctx.globalAlpha = resting && b.life < 0.5 ? 0.35 + 0.65 * Math.abs(Math.sin(b.life * 25)) : 1;
            paintBullet(ctx, b, performance.now());
            ctx.globalAlpha = 1;
        }
        ctx.globalAlpha = 1;
        // Dev: hit boxes, as the sim tests them.
        if (hitboxes && state.riftWalk) {
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = '#69db7c';
            ctx.beginPath(); ctx.arc(arena.hero.x, arena.hero.y, HERO_RADIUS, 0, Math.PI * 2); ctx.stroke();
            ctx.strokeStyle = '#ff6b6b';
            for (const m of arena.monsters) if (m.hp > 0) { ctx.beginPath(); ctx.arc(m.x, m.y, m.radius, 0, Math.PI * 2); ctx.stroke(); }
            ctx.strokeStyle = '#ffe066';
            for (const b of arena.bullets) { ctx.beginPath(); ctx.arc(b.x, b.y, b.radius, 0, Math.PI * 2); ctx.stroke(); }
            ctx.strokeStyle = '#74c0fc';
            for (const sh of arena.shots) { ctx.beginPath(); ctx.arc(sh.x, sh.y, sh.radius, 0, Math.PI * 2); ctx.stroke(); }
            ctx.strokeStyle = '#e599f7';
            for (const z of arena.hazards) {
                if (z.kind === 'circle') { ctx.beginPath(); ctx.arc(z.x, z.y, z.radius, 0, Math.PI * 2); ctx.stroke(); continue; }
                const a = Math.atan2(z.y2 - z.y, z.x2 - z.x), nx = -Math.sin(a) * z.radius, ny = Math.cos(a) * z.radius;
                ctx.beginPath(); ctx.moveTo(z.x + nx, z.y + ny); ctx.lineTo(z.x2 + nx, z.y2 + ny); ctx.lineTo(z.x2 - nx, z.y2 - ny); ctx.lineTo(z.x - nx, z.y - ny); ctx.closePath(); ctx.stroke();
            }
        }
        // Screen layer: the HUD in its own units, sized to the view.
        const hudK = Math.max(0.75, Math.min(1.3, viewW / 900));
        ctx.setTransform(hudK * dpr, 0, 0, hudK * dpr, 0, 0);
        const HW = viewW / hudK, HH = viewH / hudK;
        // Heavy hits: a red glow in from the edges, fading out.
        if (flash > 0) {
            const g = ctx.createRadialGradient(HW / 2, HH / 2, Math.min(HW, HH) * 0.35, HW / 2, HH / 2, Math.hypot(HW, HH) / 2);
            g.addColorStop(0, 'rgba(255,0,0,0)');
            g.addColorStop(1, `rgba(220,20,20,${0.55 * Math.min(1, flash)})`);
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, HW, HH);
        }
        // Monsters out of view: an arrow at the edge, pointing at them.
        {
            const vw = viewW / scale, vh = viewH / scale;
            for (const m of arena.monsters) {
                if (m.hp <= 0) continue;
                const sx = (m.x - cam.x) / vw, sy = (m.y - cam.y) / vh;
                if (sx >= 0 && sx <= 1 && sy >= 0 && sy <= 1) continue;
                const cx = 0.5, cy = 0.5, dx = sx - cx, dy = sy - cy;
                const t = Math.min(dx ? 0.47 / Math.abs(dx) : Infinity, dy ? 0.47 / Math.abs(dy) : Infinity);
                const ex = (cx + dx * t) * HW, ey = (cy + dy * t) * HH, ang = Math.atan2(dy * HH, dx * HW);
                ctx.save(); ctx.translate(ex, ey); ctx.rotate(ang);
                ctx.fillStyle = 'rgba(255,107,107,0.85)';
                ctx.beginPath(); ctx.moveTo(10, 0); ctx.lineTo(-6, -7); ctx.lineTo(-6, 7); ctx.closePath(); ctx.fill();
                ctx.restore();
            }
        }
        // HP and ward, top left, with the hero's ailments under them.
        const {stats} = arena;
        ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(12, 12, 204, 30);
        ctx.fillStyle = '#c92a2a'; ctx.fillRect(14, 14, 200 * Math.max(0, hb.hp / stats.maxHealth), 14);
        if (stats.maxWard > 0) { ctx.fillStyle = '#74c0fc'; ctx.fillRect(14, 30, 200 * Math.max(0, hb.ward / stats.maxWard), 10); }
        ctx.fillStyle = '#fff'; ctx.font = 'bold 11px system-ui,sans-serif'; ctx.textAlign = 'left';
        ctx.fillText(`${Math.ceil(hb.hp)} / ${Math.round(stats.maxHealth)}`, 18, 25);
        if (stats.maxWard > 0) { ctx.font = 'bold 9px system-ui,sans-serif'; ctx.fillText(`${Math.ceil(hb.ward)} / ${Math.round(stats.maxWard)}`, 18, 38.5); ctx.font = 'bold 11px system-ui,sans-serif'; }
        let ax = 14;
        for (const [k, color] of AIL_DOTS) {
            if (!hb.ailments[k]) continue;
            const text = AIL_NAMES[k]!;
            ctx.fillStyle = color;
            ctx.fillText(text, ax, 56);
            ax += ctx.measureText(text).width + 10;
        }
        ctx.fillStyle = '#fff';
        // A raid's room: a hero waiting or recovering that the player picked, and the wait for the
        // next hero when nobody is fighting in the line.
        const note = run.raid ? [run.result !== 'running' ? 'Waiting for the next hero to step in' : '', watchText()].filter(Boolean) : [];
        note.forEach((text, i) => {
            ctx.textAlign = 'center'; ctx.font = 'bold 15px system-ui,sans-serif';
            ctx.fillStyle = '#000'; ctx.fillText(text, HW / 2 + 1, HH - 29 - i * 20);
            ctx.fillStyle = '#d0ebff'; ctx.fillText(text, HW / 2, HH - 30 - i * 20);
        });
        // Room banner.
        if (banner) {
            ctx.globalAlpha = Math.min(1, banner.life);
            ctx.textAlign = 'center'; ctx.font = 'bold 20px system-ui,sans-serif';
            ctx.fillStyle = '#000'; ctx.fillText(banner.text, HW / 2 + 1, 41);
            ctx.fillStyle = '#ffe8a3'; ctx.fillText(banner.text, HW / 2, 40);
            ctx.globalAlpha = 1;
        }
        if (paused || held) {
            ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillRect(0, 0, HW, HH);
            ctx.fillStyle = '#fff'; ctx.font = 'bold 32px system-ui,sans-serif'; ctx.textAlign = 'center';
            ctx.fillText('Paused', HW / 2, HH / 2);
            ctx.font = '14px system-ui,sans-serif';
            const hint = paused ? (touchMode ? 'Tap Resume to carry on' : 'Press P to carry on')
                : held === 'away' ? (touchMode ? 'Tap the room to carry on' : 'Click the room to carry on')
                : held === 'covered' ? 'Back to the room to carry on' : '';
            if (hint) ctx.fillText(hint, HW / 2, HH / 2 + 26);
        }
        // The touch stick, or where the hero is walking to.
        if (stick && touchScheme === 'follow') {
            const r = canvas.getBoundingClientRect();
            const p = {x: (stick.x - r.left) / hudK, y: (stick.y - r.top) / hudK};
            ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.lineWidth = 2;
            ctx.beginPath(); ctx.arc(p.x, p.y, 16 / hudK, 0, Math.PI * 2); ctx.stroke();
        } else if (stick) {
            const r = canvas.getBoundingClientRect();
            const o = {x: (stick.ox - r.left) / hudK, y: (stick.oy - r.top) / hudK}, p = {x: (stick.x - r.left) / hudK, y: (stick.y - r.top) / hudK};
            ctx.strokeStyle = 'rgba(255,255,255,0.3)'; ctx.lineWidth = 2;
            ctx.beginPath(); ctx.arc(o.x, o.y, STICK_RADIUS / hudK, 0, Math.PI * 2); ctx.stroke();
            ctx.fillStyle = 'rgba(255,255,255,0.3)';
            ctx.beginPath(); ctx.arc(p.x, p.y, 12 / hudK, 0, Math.PI * 2); ctx.fill();
        }
    }

    const haulText = (haul: Haul) => {
        const items = haul.loot.map(l => `${l.amount} ${requireMaterial(l.material).name}`).join(', ');
        return `${items || 'no materials'} · ${haul.gold} gold · ${haul.xp} XP`;
    };
    // Leaving a real run early: what was earned stays, the hero walks home unhurt.
    function abandon() {
        abandonRun(run);
        close();
    }
    // The end of a run: what it earned, the recap of every room, and (after a defeat) the rest: pay to
    // recover now, or set how much of a run's gold auto recover may spend.
    let recoverBtn: HTMLButtonElement | null = null;
    function syncRecover() {
        if (!recoverBtn) return;
        const resting = hero.activity.kind === 'resting';
        const cost = getRecoverCost(state, hero);
        recoverBtn.hidden = !resting;
        recoverBtn.textContent = `Recover now · ${cost} gold`;
        recoverBtn.disabled = state.gold < cost;
    }
    function showEnd() {
        const won = run.result === 'cleared';
        const home = run.result === 'returned';
        const mins = Math.floor(run.clock / 60), secs = Math.round(run.clock % 60);
        const t = runTally ? addTally(runTally, arena.tally) : arena.tally;
        const pct = (n: number, d: number) => d ? `${Math.round(100 * n / d)}%` : '-';
        recoverBtn = run.real ? h('button', {onclick: () => { recoverInstantly(state, hero); syncRecover(); onClose && saveNow(); }}, '') as HTMLButtonElement : null;
        endBox.replaceChildren(h('div', null,
            h('h2', null, won ? `${quest.name} cleared` : home ? `Home after room ${run.room + 1}` : `Defeated in room ${run.room + 1}`),
            h('p', null, `${mins}:${String(secs).padStart(2, '0')} of fighting · rooms ${room + 1} to ${run.room + 1}`),
            h('p', null, `Earned${run.real ? '' : ' (practice, not saved)'}: ${haulText(run.earned)}`),
            run.result === 'lost' && run.real ? h('p', null, `${hero.name} is wounded and resting at the guild.`) : null,
            h('p', null, `Run recap: ${t.hits} hits of ${t.shots} shots (${pct(t.hits, t.shots)}) · ${t.crits} crits · hit by ${t.bulletsTaken} of ${t.bulletsFired} bullets (${pct(t.bulletsTaken, t.bulletsFired)}) · dodged ${t.dodged} · blocked ${t.blocked}`),
            run.real ? autoRecoverRow() : null,
            run.real ? h('p', {class: 'small'}, autoRecoverText()) : null,
            h('div', {class: 'abar'},
                recoverBtn,
                fixed ? null : h('button', {onclick: () => restart()}, 'Again'),
                h('button', {onclick: () => close()}, 'Close'),
            ),
        ));
        syncRecover();
        endBox.hidden = false;
    }
    // A raid won by hand: the kill, what it paid, the fight's recap, and who else fought in it.
    function showRaidEnd() {
        if (!won) return;
        won.shown = true;
        const {v} = won;
        const mins = Math.floor(run.clock / 60), secs = Math.round(run.clock % 60);
        const t = runTally ? addTally(runTally, arena.tally) : arena.tally;
        const pct = (n: number, d: number) => d ? `${Math.round(100 * n / d)}%` : '-';
        endBox.replaceChildren(h('div', null,
            h('h2', null, `${v.name} defeated`),
            h('p', null, `${mins}:${String(secs).padStart(2, '0')} of fighting by hand`),
            h('p', null, 'Rewards: ', ...v.lines.flatMap((l, i) => [i ? ' · ' : '',
                v.item && l === v.item.name ? h('a', {href: '#', class: 'itemlink', title: 'Show its details', onclick: (ev: MouseEvent) => { ev.preventDefault(); v.item!.show(); }}, l) : l])),
            v.others.length ? h('p', null, `Also in the fight: ${v.others.join(', ')}`) : null,
            h('p', null, `${hero.name}'s recap: ${t.hits} hits of ${t.shots} shots (${pct(t.hits, t.shots)}) · ${t.crits} crits · hit by ${t.bulletsTaken} of ${t.bulletsFired} bullets (${pct(t.bulletsTaken, t.bulletsFired)}) · dodged ${t.dodged} · blocked ${t.blocked}`),
            h('div', {class: 'abar'},
                h('button', {onclick: () => { close(); v.seeRaid(); }}, 'See the raid'),
                h('button', {onclick: () => close()}, 'Close'),
            ),
        ));
        endBox.hidden = false;
    }
    // A purchase is saved at once, as the guild's own buttons do.
    const saveNow = () => onClose?.();

    // Fixed 60 Hz steps; the screen draws whenever it can.
    let acc = 0, last = performance.now(), frame = 0, stepFailed = false;
    function loop(now: number) {
        if (!open) return;
        const dt = Math.min(0.1, (now - last) / 1000);
        last = now;
        // Back from the map: carry straight on (the click that brought the room back was outside it).
        if (shown && !wasShown) { away = false; fit(); }
        if (host.scrollLeft || host.scrollTop) fit();
        wasShown = shown;
        bossRoom = arena.monsters.some(m => m.boss);
        held = !shown ? 'hidden' : dialogUp() ? 'dialog' : covered() ? 'covered' : away ? 'away' : '';
        if (run.raid && !syncRaid()) return;
        if (held) { releaseKeys(); stick = null; }
        live = !document.hidden && !paused && !held && (run.result === 'running' || !!run.raid);
        // The map in the room's place; on a phone an open panel fills the screen over the (paused) room.
        root.style.display = held === 'hidden' ? 'none' : '';
        root.style.visibility = held === 'covered' ? 'hidden' : '';
        if (!document.hidden && !paused && !held) {
            acc += dt;
            const wasRunning = run.result === 'running';
            // A bug in one step is logged (once) rather than stopping the room for good.
            while (acc >= TICK) {
                acc -= TICK;
                try { stepRun(run, input()); } catch (error) { if (!stepFailed) { stepFailed = true; console.error('Room step failed', error); } }
            }
            // The room just cleared: saved at once (a reload comes back to it, bags and all).
            if (run.saveDue) { run.saveDue = false; saveNow(); }
            if (run.arena !== arena) {
                // Into the next room.
                runTally = runTally ? addTally(runTally, arena.tally) : {...arena.tally};
                arena = run.arena;
                floaters = []; shake = 0; flash = 0;
                banner = {text: `Room ${run.room + 1}${quest.encounters[run.room].tier === 'C' ? '' : quest.encounters[run.room].tier === 'U' ? ' · uncommon' : ' · boss'}`, life: 2};
                fit();
            }
            // One drop and one pickup sound per frame at most: the rarest bag's.
            const rarest = (tiers: string[]) => tiers.reduce((a, t) => 'CURM'.indexOf(t) > 'CURM'.indexOf(a) ? t : a);
            if (run.dropped.length) { playSfx('drop', rarest(run.dropped.map(d => d.tier))); run.dropped.length = 0; }
            if (run.picked.length) { playSfx('pickup', rarest(run.picked)); run.picked.length = 0; }
            // Each bag's contents, a line per material with its icon, stacked up from the hero.
            for (const bag of drainRunLoot(run)) bag.forEach((l, i) => floaters.push({x: arena.hero.x, y: arena.hero.y - 40 - i * 18,
                text: `+${l.amount} ${requireMaterial(l.material).name}`, color: '#d3f9d8', size: 13, life: 1.8, max: 1.8, icon: matImg(l.material)}));
            for (const [i, note] of drainRunNotes(run).filter(n => !n.startsWith('Room')).entries()) floaters.push({x: arena.hero.x, y: arena.hero.y - 40 - i * 18, text: note, color: note.startsWith('Level') ? '#ffd43b' : '#d3f9d8', size: 13, life: 1.6, max: 1.6});
            if (banner && (banner.life -= dt) <= 0) banner = null;
            addFloaters();
            for (const f of floaters) f.life -= dt;
            shake = Math.max(0, shake - dt); if (!shake) shakeMag = 0;
            flash = Math.max(0, flash - dt * 2.2);
            floaters = floaters.filter(f => f.life > 0);
            // A clear goes straight back to the guild; a defeat or a return shows the end box. A
            // raid's room stays up through a defeat: the next hero in the line takes it over.
            if (wasRunning && run.result === 'cleared') { close(); return; }
            // A raid won: the end screen once the bag is picked up (and its contents read), or soon anyway.
            if (won && !won.shown) {
                won.t += dt;
                if (won.picked === undefined && !run.bags.some(b => b.lines)) won.picked = won.t;
                if (won.picked !== undefined && won.t - won.picked >= 1.4 || won.t >= 6) showRaidEnd();
            }
            if (wasRunning && run.raid && run.result === 'lost') banner = {text: `${hero.name} is down`, life: 2};
            else if (wasRunning && run.result !== 'running' && !run.raid) showEnd();
        }
        draw();
        syncStrip();
        if (!endBox.hidden) syncRecover();
        frame = requestAnimationFrame(loop);
    }

    // A raid's room, each frame. The raid runs only while the room is shown and running (paused,
    // hidden or held, its clock, line and recovering heroes all wait), and it's the room's hero that
    // leads the line. When that hero falls or leaves the line, whoever fights in it next steps in;
    // with nobody there yet, the room waits (live) for the raid to bring the next one. The room
    // closes only when the attempt ends. False when it closed.
    function syncRaid(): boolean {
        const attempt = state.raids?.[run.raid!]?.attempt;
        // Won: the room stays up for the victory until the player closes it.
        if (won) { setRaidLive(null); setRaidHand(null); return true; }
        if (!attempt) { close(); return false; }
        if (run.result !== 'running') {
            const next = raidFighters(state, attempt)[0];
            if (next && takeOver(next, true)) banner = {text: `${next.name} steps in`, life: 2};
        }
        setRaidLive(shown && !paused && !held && !document.hidden ? run.raid! : null);
        setRaidHand(run.result === 'running' ? hero.id : null);
        return true;
    }
    function takeOver(next: Adventurer, fresh = false): boolean {
        if (next === hero && run.result === 'running') return true;
        if (!takeOverRaid(run, next, fresh)) return false;
        hero = next;
        runHero = next;
        if (watching === next.id) watching = null;
        heroImg = loadImage(heroSpriteUrl(next));
        titleEl.textContent = `${next.name} · ${quest.name}`;
        floaters = []; flash = 0;
        stripKey = '';
        return true;
    }
    // A hero waiting or recovering in the raid, selected: named over the room, which plays on as it was.
    let watching: string | null = null;
    // The raid's victory: seconds since the kill, and whether its end screen is up.
    let won: {v: RaidVictory, t: number, shown: boolean, picked?: number} | null = null;
    if (fixed?.raid) {
        raidTakeOver = id => {
            const next = state.adventurers.find(a => a.id === id);
            if (!next || !takeOver(next)) return false;
            banner = {text: `${next.name} takes over`, life: 1.5};
            return true;
        };
        raidWatch = id => { watching = id === hero.id ? null : id; };
        raidVictory = v => {
            if (v.raid !== run.raid || won) return false;
            won = {v, t: 0, shown: false};
            winRaid(run, v.lines);
            banner = {text: `${v.name} is defeated!`, life: 3};
            shake = Math.max(shake, 0.6); shakeMag = Math.max(shakeMag, 10);
            // A hero already down can't walk to the bag: it opens for them.
            if (run.result !== 'running') lootAll(run);
            return true;
        };
    }
    const ordinal = (n: number) => `${n}${n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : n % 10 === 1 && n % 100 !== 11 ? 'st' : 'th'}`;
    function watchText(): string {
        const who = watching ? state.adventurers.find(a => a.id === watching) : undefined;
        const attempt = state.raids?.[run.raid ?? '']?.attempt;
        if (!who || !attempt) return '';
        const q = attempt.queue.indexOf(who.id);
        if (q >= 0) return `${who.name} is ${q ? `${ordinal(q + 1)} in the queue` : 'next in the queue'}`;
        if (who.activity.kind === 'resting') return `${who.name} is recovering · ${Math.floor(100 * who.hp / Math.max(1, getCachedStats(state, who).maxHealth))}%`;
        if (attempt.down.includes(who.id) || attempt.line.includes(who.id)) return `${who.name} is about to step in`;
        return '';
    }

    // A story or tutorial dialog is up, or an item's card (the merchant's, or a raid drop's) lies over the room.
    function dialogUp(): boolean {
        return !!document.querySelector('.dialogveil, .shoppop-back');
    }
    // A panel lies over nearly all of the room (on a phone, an open panel fills the screen).
    function covered(): boolean {
        const r = root.getBoundingClientRect();
        if (!r.width || !r.height) return true;
        for (const el of document.querySelectorAll<HTMLElement>('.panel')) {
            const p = el.getBoundingClientRect();
            const w = Math.max(0, Math.min(r.right, p.right) - Math.max(r.left, p.left));
            const hh = Math.max(0, Math.min(r.bottom, p.bottom) - Math.max(r.top, p.top));
            if (w * hh >= 0.85 * r.width * r.height) return true;
        }
        return false;
    }

    function close(quiet = false) {
        if (!open) return;
        open = null; live = false; pauseRoom = null;
        runOpen = false; shown = true; runHero = null;
        if (run.raid) { setRaidHand(null); setRaidLive(null); raidTakeOver = null; raidWatch = null; raidVictory = null; }
        runRaid = undefined;
        cancelAnimationFrame(frame);
        window.removeEventListener('keydown', onKey, true);
        window.removeEventListener('keyup', onKey, true);
        window.removeEventListener('pointerdown', onPointerDown, true);
        window.removeEventListener('pointermove', onPointerMove, true);
        window.removeEventListener('pointerup', onPointerUp, true);
        window.removeEventListener('pointercancel', onPointerUp, true);
        resizer.disconnect();
        window.removeEventListener('blur', releaseKeys);
        root.removeEventListener('contextmenu', blockMenu);
        root.remove();
        if (!quiet) onClose?.();
    }
    open = close;
    pauseRoom = () => { if (!paused) togglePause(); live = false; };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerUp, true);
    const resizer = new ResizeObserver(() => fit());
    resizer.observe(root);
    window.addEventListener('blur', releaseKeys);
    root.addEventListener('contextmenu', blockMenu);
    root.addEventListener('change', afterPick);
    // The map under the room doesn't pan, zoom or pick sites while the room is up.
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'click', 'dblclick', 'wheel', 'touchstart', 'touchmove', 'mousedown'])
        root.addEventListener(type, e => e.stopPropagation());
    host.append(root);
    fit();
    frame = requestAnimationFrame(loop);
}
