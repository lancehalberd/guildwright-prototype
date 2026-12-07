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
import {monsters, quests} from '../data/quests';
import {drainArenaEvents, GAP, gapCenter, gapRect, ROOM_SIZE, WALL, HERO_RADIUS, nearestMonster, TEST_WEAPONS, TICK, type Arena, type ArenaInput, type Bullet, type Shot, type TestWeapon} from '../action/sim';
import {BAG_RADIUS, canRunForReal, createRun, DOOR_RADIUS, drainRunNotes, EXTRA_NAME, stepRun, type Haul, type RiftRun} from '../action/run';
import {ruleInfo} from '../engine/rules';
import {challengeKeys} from '../engine/runner';
import {getActiveModifiers} from '../engine/state';
import {requireMaterial} from '../data/materials';
import type {Ailments} from '../engine/types';
import type {Adventurer, GameState} from '../engine/types';
import {h} from './dom';
import {monsterArtUrl} from './monsterArt';
import {heroSpriteUrl} from './portraits';

const STYLE = `
.rwarena{position:absolute;inset:0;z-index:6;overflow:hidden;background:#0d0f0c;display:block;color:#eee;font:14px system-ui,sans-serif;touch-action:none;user-select:none;-webkit-user-select:none}
.rwarena canvas{position:absolute;inset:0;display:block;background:#2f3a26;cursor:crosshair;touch-action:none}
.rwarena .abar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:center;padding:6px 8px;max-width:100%}
.rwarena>.abar{position:absolute;z-index:2;left:0;right:0;bottom:0;background:linear-gradient(transparent,#0008 40%);padding-top:14px;pointer-events:none}
.rwarena>.abar>*{pointer-events:auto}
.rwarena .abar select,.rwarena .abar button{font:inherit;padding:4px 10px;border-radius:6px;border:1px solid #6b5a3a;background:#2a2418;color:#eee}
.rwarena .ahelp{display:none}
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
function bagArt(tier: string): HTMLImageElement | null {
    if (!bagImgs.has(tier)) bagImgs.set(tier, loadImage(Object.entries(bagFiles).find(([path]) => path.endsWith(`/bag-${tier}.webp`))?.[1]));
    return bagImgs.get(tier)!;
}
const sfxFiles = import.meta.glob('../assets/sfx/*.mp3', {eager: true, query: '?inline', import: 'default'}) as Record<string, string>;
const SFX_VOLUME: Record<string, number> = {C: 0.45, U: 0.55, R: 0.65, M: 0.75};
let soundOn = (() => { try { return localStorage.getItem('rw-sound') !== '0'; } catch { return true; } })();
function setSoundOn(on: boolean) {
    soundOn = on;
    try { localStorage.setItem('rw-sound', on ? '1' : '0'); } catch { /* private mode */ }
}
function playSfx(name: string, tier: string) {
    if (!soundOn) return;
    const url = Object.entries(sfxFiles).find(([path]) => path.endsWith(`/${name}-${tier}.mp3`))?.[1];
    if (!url) return;
    const a = new Audio(url);
    a.volume = SFX_VOLUME[tier] ?? 0.5;
    a.play().catch(() => { /* blocked until the player interacts */ });
}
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
    // Walls: hedge top, then the south face along any bottom edge that meets floor.
    g.fillStyle = pattern(top!, TILE * 0.55);
    const solidAll = [...layout.walls, ...[layout.entry, ...layout.exits].map(gp => gapRect(gp, arena.w, arena.h))];
    for (const q of solidAll) g.fillRect(q.x, q.y, q.w, q.h);
    const fh = FRONT_H, fw = front!.naturalWidth * fh / front!.naturalHeight;
    for (const q of solidAll) {
        if (q.y + q.h >= arena.h - 1) continue;
        g.save();
        g.beginPath(); g.rect(q.x, q.y + q.h - fh * 0.55, q.w, fh); g.clip();
        for (let x = q.x - ((q.x % fw) + fw) % fw; x < q.x + q.w; x += fw) g.drawImage(front!, x, q.y + q.h - fh * 0.55, fw, fh);
        g.restore();
    }
    return c;
}

interface Floater {x: number, y: number, text: string, color: string, size: number, life: number, max: number}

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

let open: (() => void) | null = null;
export function arenaOpen(): boolean { return !!open; }

function loadImage(url: string | undefined): HTMLImageElement | null {
    if (!url) return null;
    const img = new Image();
    img.src = url;
    return img;
}

// `fixed`: a real quest run started from the quest panel (a Rift Walk world). The practice pickers
// are hidden, there is no restart, and leaving before the end abandons the run (what was earned is kept).
// `host`: the element the room fills (the map and battle area), so the side panels stay in view.
export function openArena(state: GameState, hero: Adventurer, onClose?: () => void, fixed?: RiftRun, host: HTMLElement = document.body) {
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
    let away = false;
    let held: '' | 'dialog' | 'covered' | 'away' = '';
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

    const heroImg = loadImage(heroSpriteUrl(hero));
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
        if (run.result !== 'running') return;
        paused = !paused;
        pauseBtn.textContent = paused ? 'Resume' : 'Pause';
    }
    const realBox = h('input', {type: 'checkbox'}) as HTMLInputElement;
    realBox.addEventListener('change', () => { real = realBox.checked; restart(); });
    const realLabel = h('label', {title: 'Loot, gold and XP go into your save as you earn them, and a defeat sends the hero home wounded. Only for a hero idle at the guild, at Danger 100%.'}, realBox, ' Real run');
    realBox.disabled = !canRunForReal(hero);
    const soundBtn = h('button', {title: 'Loot sounds', onclick: () => { setSoundOn(!soundOn); soundBtn.textContent = soundOn ? 'Sound: on' : 'Sound: off'; }}, soundOn ? 'Sound: on' : 'Sound: off');
    const schemeBtn = h('button', {title: 'How touch moves the hero', onclick: () => {
        touchScheme = touchScheme === 'follow' ? 'stick' : 'follow';
        try { localStorage.setItem('rw-touch', touchScheme); } catch { /* private mode */ }
        stick = null; syncBar();
    }}, '');
    const fireBtn = h('button', {title: 'Space also toggles it', onclick: () => { autoFire = !autoFire; syncBar(); }}, '');
    const endBox = h('div', {class: 'aend'});
    endBox.hidden = true;
    const help = h('div', {class: 'ahelp'});
    const root = h('div', {class: 'rwarena'},
        h('div', {class: 'abar'},
            h('strong', null, fixed ? `${quest.name} · ${hero.name}` : `Rift Walk test room · ${hero.name}`),
            ...(fixed ? [] : [questSelect, roomSelect, dangerSelect, weaponSelect, gearSelect, realLabel]),
            fireBtn,
            schemeBtn,
            soundBtn,
            pauseBtn,
            fixed ? null : h('button', {onclick: () => restart()}, 'Restart'),
            fixed ? h('button', {title: 'Leave now: everything earned so far is kept', onclick: () => abandon()}, 'Abandon run') : h('button', {onclick: () => close()}, 'Close'),
        ),
        canvas,
        help,
        endBox,
    );
    function syncBar() {
        fireBtn.textContent = touchMode ? 'Auto-aim on' : autoFire ? 'Auto-fire: on' : 'Auto-fire: off';
        fireBtn.hidden = touchMode;
        schemeBtn.hidden = !touchMode;
        schemeBtn.textContent = touchScheme === 'follow' ? 'Touch: follow finger' : 'Touch: stick';
        help.textContent = touchMode
            ? (touchScheme === 'follow' ? 'Touch where you want to go and the hero walks there.' : 'Drag anywhere to move.') + ' Your hero aims at the nearest monster and fires on their own. Pause with the button.'
            : 'WASD or arrows move · mouse aims · hold the left button to fire · Space toggles auto-fire · ' + (fixed ? 'P or Esc pauses.' : 'P pauses · Esc closes.');
    }
    syncBar();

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
        floaters = [];
        banner = {text: `${quest.name} · room ${room + 1}${run.real ? ' · real run' : ''}`, life: 2};
        endBox.hidden = true;
        acc = 0;
        fit();
    }

    // The canvas fills the room's whole area. One world scale for every room, set so the smallest
    // (common) room just covers the view: no border is ever shown, bigger rooms are bigger and
    // scroll, and the camera follows the hero, stopping where the room's edge meets the view's.
    let scale = 1, viewW = 1, viewH = 1, dpr = 1;
    const cam = {x: 0, y: 0};
    function fit() {
        viewW = Math.max(1, root.clientWidth);
        viewH = Math.max(1, root.clientHeight);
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
        if (!open) return;
        // Typing in a panel's field, or a dialog's Enter and Escape, go to the page.
        const t = event.target as HTMLElement | null;
        if (dialogUp() || t?.closest?.('input, textarea, select, [contenteditable]') && !root.contains(t)) { keys.clear(); return; }
        // The game's own shortcuts (Space for speed, arrows for heroes) wait while the room is open.
        event.stopImmediatePropagation();
        const k = event.key.toLowerCase();
        if (event.type === 'keydown') {
            // Escape leaves practice; on a real run it only pauses, so a run is never lost to one key.
            if (k === 'escape') { if (fixed && run.result === 'running') { if (!paused) togglePause(); } else close(); return; }
            if (k === ' ') { event.preventDefault(); if (!event.repeat) { autoFire = !autoFire; syncBar(); } return; }
            if (k === 'p') { if (!event.repeat) togglePause(); return; }
            if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) { event.preventDefault(); keys.add(k); }
        } else keys.delete(k);
    };
    const onPointerDown = (event: PointerEvent) => {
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
            } else if (e.kind === 'heroHit') {
                if ((e.amount ?? 0) < 0.5) continue;
                floaters.push({x: e.x + jitter, y: e.y, text: `-${Math.max(0, Math.round(e.amount ?? 0))}`, color: '#ff8787', size: 14, life: 0.8, max: 0.8});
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
        if (s.kind === 'sword' || s.kind === 'greatsword') {
            ctx.strokeStyle = 'rgba(220,240,255,0.95)';
            ctx.lineWidth = s.kind === 'greatsword' ? 6 : 4;
            ctx.beginPath(); ctx.arc(s.x - cos * 8, s.y - sin * 8, s.radius, a - 1, a + 1); ctx.stroke();
        } else if (s.kind === 'dagger' || s.kind === 'bow') {
            const len = s.kind === 'bow' ? 22 : 12;
            ctx.strokeStyle = s.kind === 'bow' ? '#e9d8a6' : '#dee2e6';
            ctx.lineWidth = 3;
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
        ctx.setTransform(scale * dpr, 0, 0, scale * dpr, -cam.x * scale * dpr, -cam.y * scale * dpr);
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
                if (z.kind === 'circle') {
                    ctx.beginPath(); ctx.arc(z.x, z.y, z.radius * p, 0, Math.PI * 2); ctx.fill();
                    ctx.globalAlpha = 0.8;
                    ctx.beginPath(); ctx.arc(z.x, z.y, z.radius, 0, Math.PI * 2); ctx.stroke();
                } else {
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
        // The way on, once the room is clear: a door, or a shrine that restores you.
        if (run.door) {
            const d = run.door;
            const glow = 0.5 + 0.3 * Math.sin(performance.now() / 200);
            ctx.fillStyle = d.shrine ? `rgba(255,212,59,${glow})` : `rgba(165,216,255,${glow})`;
            ctx.beginPath(); ctx.arc(d.x, d.y, DOOR_RADIUS, 0, Math.PI * 2); ctx.fill();
            ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
            ctx.beginPath(); ctx.arc(d.x, d.y, DOOR_RADIUS, 0, Math.PI * 2); ctx.stroke();
            ctx.fillStyle = '#fff'; ctx.font = 'bold 12px system-ui,sans-serif'; ctx.textAlign = 'right';
            const last = run.room >= quest.encounters.length - 1;
            const ahead = last && run.extras.length ? EXTRA_NAME[run.extras[0]] : '';
            ctx.fillText(ahead ? `${d.shrine ? 'Shrine, then ' : ''}${ahead}` : last ? 'Finish' : d.shrine ? 'Shrine' : 'Next room', d.x - DOOR_RADIUS - 6, d.y + 4);
        }
        if (run.exit) {
            const e = run.exit;
            ctx.fillStyle = `rgba(140,233,154,${0.5 + 0.3 * Math.sin(performance.now() / 200)})`;
            ctx.beginPath(); ctx.arc(e.x, e.y, DOOR_RADIUS, 0, Math.PI * 2); ctx.fill();
            ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
            ctx.beginPath(); ctx.arc(e.x, e.y, DOOR_RADIUS, 0, Math.PI * 2); ctx.stroke();
            ctx.fillStyle = '#fff'; ctx.font = 'bold 12px system-ui,sans-serif'; ctx.textAlign = 'left';
            ctx.fillText('Return home', e.x + DOOR_RADIUS + 6, e.y + 4);
        }
        // Loot bags, drawn top to bottom so nearer ones overlap farther ones; a gold ring marks a premium inside.
        const BAG_SIZE: Record<string, number> = {C: 30, U: 34, R: 38, M: 42};
        for (const b of [...run.bags].sort((p, q) => p.y - q.y)) {
            const bob = Math.sin(performance.now() / 250 + b.x) * 2;
            const size = BAG_SIZE[b.tier] ?? 30;
            ctx.fillStyle = 'rgba(0,0,0,0.3)';
            ctx.beginPath(); ctx.ellipse(b.x, b.y + BAG_RADIUS - 2, size * 0.45, 4, 0, 0, Math.PI * 2); ctx.fill();
            if (b.loot.some(l => l.premium)) {
                ctx.strokeStyle = `rgba(255,212,59,${0.6 + 0.3 * Math.sin(performance.now() / 180)})`; ctx.lineWidth = 3;
                ctx.beginPath(); ctx.ellipse(b.x, b.y + BAG_RADIUS - 2, size * 0.6, 7, 0, 0, Math.PI * 2); ctx.stroke();
            }
            const img = bagArt(b.tier);
            if (ready(img)) ctx.drawImage(img, b.x - size / 2, b.y + BAG_RADIUS - size + bob, size, size);
            else {
                ctx.fillStyle = {C: '#ced4da', U: '#69db7c', R: '#4dabf7', M: '#e599f7'}[b.tier] ?? '#ced4da';
                ctx.beginPath(); ctx.arc(b.x, b.y - 4 + bob, BAG_RADIUS - 2, 0, Math.PI * 2); ctx.fill();
            }
        }
        // Shadows.
        ctx.fillStyle = 'rgba(0,0,0,0.3)';
        for (const m of arena.monsters) { ctx.beginPath(); ctx.ellipse(m.x, m.y + m.radius - 2, m.radius, m.radius * 0.4, 0, 0, Math.PI * 2); ctx.fill(); }
        ctx.beginPath(); ctx.ellipse(hb.x, hb.y + HERO_RADIUS, HERO_RADIUS + 3, 4, 0, 0, Math.PI * 2); ctx.fill();
        const big = quest.encounters[arena.encounterIndex].tier === 'R';
        for (const m of arena.monsters) {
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
            if (m.haste) { ctx.fillStyle = 'rgba(255,212,59,0.25)'; ctx.beginPath(); ctx.arc(m.x, m.y - 6, m.radius + 6, 0, Math.PI * 2); ctx.fill(); }
            const lift = m.phase === 'dive' ? Math.sin(Math.PI * Math.max(0, m.timer / 0.7)) * 40 : 0;
            drawSprite(monsterImg(m.key), m.x, m.y - lift, big ? 96 : 46, hb.x < m.x, true, '#c92a2a', m.radius);
            if (m.hurt < 0.08) { ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.beginPath(); ctx.arc(m.x, m.y - 8, m.radius + 4, 0, Math.PI * 2); ctx.fill(); }
            // Life bar, then ailment dots.
            const w = big ? 60 : 30;
            ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(m.x - w / 2, m.y + m.radius + 3, w, 4);
            ctx.fillStyle = '#e03131'; ctx.fillRect(m.x - w / 2, m.y + m.radius + 3, w * Math.max(0, m.hp / m.maxHp), 4);
            ailmentDots(m.ailments, m.x, m.y + m.radius + 12);
        }
        // Hero, with an aim marker; a red flash when hit.
        drawSprite(heroImg, hb.x, hb.y, 52, Math.cos(hb.aim) < 0, false, '#4dabf7', HERO_RADIUS);
        if (hb.hurt < 0.12) { ctx.fillStyle = 'rgba(255,60,60,0.35)'; ctx.beginPath(); ctx.arc(hb.x, hb.y - 14, 20, 0, Math.PI * 2); ctx.fill(); }
        ctx.strokeStyle = 'rgba(165,216,255,0.8)';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(hb.x, hb.y - 10, 26, hb.aim - 0.25, hb.aim + 0.25); ctx.stroke();
        // Hitbox, so dodging is fair to read.
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.beginPath(); ctx.arc(hb.x, hb.y, 3, 0, Math.PI * 2); ctx.fill();
        for (const s of arena.shots) drawShot(s);
        // Floating numbers.
        ctx.textAlign = 'center';
        for (const f of floaters) {
            const t = 1 - f.life / f.max;
            ctx.globalAlpha = Math.min(1, f.life / f.max * 2);
            ctx.font = `bold ${f.size}px system-ui,sans-serif`;
            ctx.fillStyle = '#000';
            ctx.fillText(f.text, f.x + 1, f.y - t * 30 + 1);
            ctx.fillStyle = f.color;
            ctx.fillText(f.text, f.x, f.y - t * 30);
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
        let ax = 14;
        for (const [k, color] of AIL_DOTS) {
            if (!hb.ailments[k]) continue;
            const text = AIL_NAMES[k]!;
            ctx.fillStyle = color;
            ctx.fillText(text, ax, 56);
            ax += ctx.measureText(text).width + 10;
        }
        ctx.textAlign = 'right';
        ctx.fillStyle = '#fff';
        ctx.fillText(`${arena.clock.toFixed(1)} s`, HW - 14, 24);
        ctx.fillText(arena.strikes.map(s => s.kind === 'unarmed' ? 'fists' : s.kind).join(' + '), HW - 14, 40);
        ctx.fillText(run.extra ? EXTRA_NAME[run.extra] : `Room ${run.room + 1} / ${quest.encounters.length}`, HW - 14, 56);
        const got = run.earned.loot.reduce((n, l) => n + l.amount, 0);
        ctx.fillText(`This run: ${got} item${got === 1 ? "" : "s"}, ${run.earned.gold} gold, ${run.earned.xp} XP`, HW - 14, 72);
        // Area rules in force, with the run's stacks.
        let ry = 88;
        for (const r of arena.rules) {
            const stack = r === 'corrosion' ? ` ${arena.stacks.corrosion}` : r === 'karma' ? ` ${arena.stacks.karma.toFixed(1)}` : '';
            ctx.fillStyle = '#e599f7';
            ctx.fillText(`${ruleInfo[r].name}${stack}`, HW - 14, ry);
            ry += 16;
        }
        ctx.fillStyle = '#fff';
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
        if (run.result === 'running') run.result = 'returned';
        close();
    }
    function showEnd() {
        const t = arena.tally;
        const won = run.result === 'cleared';
        const home = run.result === 'returned';
        const mins = Math.floor(run.clock / 60), secs = Math.round(run.clock % 60);
        endBox.replaceChildren(h('div', null,
            h('h2', null, won ? `${quest.name} cleared` : home ? `Home after room ${run.room + 1}` : `Defeated in room ${run.room + 1}`),
            h('p', null, `${mins}:${String(secs).padStart(2, '0')} of fighting · rooms ${room + 1} to ${run.room + 1}`),
            h('p', null, `Earned${run.real ? '' : ' (practice, not saved)'}: ${haulText(run.earned)}`),
            run.result === 'lost' && run.real ? h('p', null, `${hero.name} is wounded and resting at the guild.`) : null,
            h('p', null, `Last room: shots ${t.shots} · hits ${t.hits} · crit hits ${t.crits} · bullets that hit you ${t.bulletsTaken} of ${t.bulletsFired} · dodged ${t.dodged} · blocked ${t.blocked}`),
            h('div', {class: 'abar'},
                fixed ? null : h('button', {onclick: () => restart()}, 'Again'),
                h('button', {onclick: () => close()}, 'Close'),
            ),
        ));
        endBox.hidden = false;
    }

    // Fixed 60 Hz steps; the screen draws whenever it can.
    let acc = 0, last = performance.now(), frame = 0;
    function loop(now: number) {
        if (!open) return;
        const dt = Math.min(0.1, (now - last) / 1000);
        last = now;
        held = dialogUp() ? 'dialog' : covered() ? 'covered' : away ? 'away' : '';
        if (held) { releaseKeys(); stick = null; }
        // On a phone an open panel fills the screen: it shows over the (paused) room.
        root.style.visibility = held === 'covered' ? 'hidden' : '';
        if (!document.hidden && !paused && !held) {
            acc += dt;
            const wasRunning = run.result === 'running';
            while (acc >= TICK) { stepRun(run, input()); acc -= TICK; }
            if (run.arena !== arena) {
                // Into the next room.
                arena = run.arena;
                floaters = [];
                banner = {text: `Room ${run.room + 1}${quest.encounters[run.room].tier === 'C' ? '' : quest.encounters[run.room].tier === 'U' ? ' · uncommon' : ' · boss'}`, life: 2};
                fit();
            }
            // One drop and one pickup sound per frame at most: the rarest bag's.
            const rarest = (tiers: string[]) => tiers.reduce((a, t) => 'CURM'.indexOf(t) > 'CURM'.indexOf(a) ? t : a);
            if (run.dropped.length) { playSfx('drop', rarest(run.dropped.map(d => d.tier))); run.dropped.length = 0; }
            if (run.picked.length) { playSfx('pickup', rarest(run.picked)); run.picked.length = 0; }
            for (const note of drainRunNotes(run)) if (!note.startsWith('Room')) floaters.push({x: arena.hero.x, y: arena.hero.y - 40, text: note, color: note.startsWith('Level') ? '#ffd43b' : '#d3f9d8', size: 13, life: 1.6, max: 1.6});
            if (banner && (banner.life -= dt) <= 0) banner = null;
            addFloaters();
            for (const f of floaters) f.life -= dt;
            floaters = floaters.filter(f => f.life > 0);
            if (wasRunning && run.result !== 'running') showEnd();
        }
        draw();
        frame = requestAnimationFrame(loop);
    }

    // A story or tutorial dialog is up.
    function dialogUp(): boolean {
        return !!document.querySelector('.dialogveil');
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

    function close() {
        if (!open) return;
        open = null;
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
        onClose?.();
    }
    open = close;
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
