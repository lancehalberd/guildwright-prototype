// The Rift Walk test room (phase 1 feel spike): a full-screen canvas over the game, driving
// action/sim.ts. Opened from the Dev menu. It reads the save and never writes to it.
//
// Controls. Keyboard and mouse: WASD or arrow keys move, the mouse aims, hold the left button to
// fire, Space toggles auto-fire, Escape closes. Touch: drag anywhere to move (the stick starts where
// the finger lands); the hero aims at the nearest monster and fires on their own.
import {quests} from '../data/quests';
import {ARENA_H, ARENA_W, createArena, drainArenaEvents, HERO_RADIUS, nearestMonster, stepArena, TICK, type Arena, type ArenaInput} from '../action/sim';
import type {Adventurer, GameState} from '../engine/types';
import {h} from './dom';
import {monsterArtUrl} from './monsterArt';
import {heroSpriteUrl} from './portraits';

const QUEST = 'brambleRoad';
const STYLE = `
.rwarena{position:fixed;inset:0;z-index:100000;background:#0d0f0c;display:flex;flex-direction:column;align-items:center;justify-content:center;color:#eee;font:14px system-ui,sans-serif;touch-action:none;user-select:none;-webkit-user-select:none}
.rwarena canvas{display:block;background:#2f3a26;border-radius:6px;box-shadow:0 0 0 2px #4a3d28;cursor:crosshair;touch-action:none}
.rwarena .abar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:center;padding:6px 8px;max-width:100%}
.rwarena .abar select,.rwarena .abar button{font:inherit;padding:4px 10px;border-radius:6px;border:1px solid #6b5a3a;background:#2a2418;color:#eee}
.rwarena .ahelp{opacity:.7;font-size:12px;padding:4px 8px;text-align:center}
.rwarena .aend{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none}
.rwarena .aend>div{pointer-events:auto;background:#1c1912ee;border:1px solid #6b5a3a;border-radius:10px;padding:16px 20px;text-align:center;min-width:240px}
.rwarena .aend h2{margin:0 0 8px;font-size:22px}
.rwarena .aend p{margin:4px 0;opacity:.85}
.rwarena .aend .abar{margin-top:10px}
`;

interface Floater {x: number, y: number, text: string, color: string, size: number, life: number, max: number}

let open: (() => void) | null = null;
export function arenaOpen(): boolean { return !!open; }

function loadImage(url: string | undefined): HTMLImageElement | null {
    if (!url) return null;
    const img = new Image();
    img.src = url;
    return img;
}

export function openArena(state: GameState, hero: Adventurer, onClose?: () => void) {
    open?.();
    if (!document.getElementById('arena-style')) document.head.append(h('style', {id: 'arena-style'}, STYLE));
    const quest = quests[QUEST];
    let room = 0;
    let arena: Arena = createArena(state, hero, QUEST, room);
    let floaters: Floater[] = [];
    let autoFire = false;
    let touchMode = matchMedia('(pointer: coarse)').matches;
    const keys = new Set<string>();
    let mouse: {x: number, y: number} | null = null;
    let mouseDown = false;
    let stick: {id: number, ox: number, oy: number, x: number, y: number} | null = null;

    const heroImg = loadImage(heroSpriteUrl(hero));
    const monsterImgs = new Map<string, HTMLImageElement | null>();
    const monsterImg = (key: string) => {
        if (!monsterImgs.has(key)) monsterImgs.set(key, loadImage(monsterArtUrl(key)));
        return monsterImgs.get(key)!;
    };

    const canvas = h('canvas') as HTMLCanvasElement;
    const ctx = canvas.getContext('2d')!;
    const roomSelect = h('select', {title: 'Which Bramble Road encounter to fight'},
        ...quest.encounters.map((e, i) => h('option', {value: String(i)}, `Room ${i + 1}: ${e.monsters.join(', ')}`))) as HTMLSelectElement;
    roomSelect.addEventListener('change', () => { room = Number(roomSelect.value); restart(); });
    const fireBtn = h('button', {title: 'Space also toggles it', onclick: () => { autoFire = !autoFire; syncBar(); }}, '');
    const endBox = h('div', {class: 'aend'});
    endBox.hidden = true;
    const help = h('div', {class: 'ahelp'});
    const root = h('div', {class: 'rwarena'},
        h('div', {class: 'abar'},
            h('strong', null, `Rift Walk test room · ${hero.name}`),
            roomSelect,
            fireBtn,
            h('button', {onclick: () => restart()}, 'Restart'),
            h('button', {onclick: () => close()}, 'Close'),
        ),
        canvas,
        help,
        endBox,
    );
    function syncBar() {
        fireBtn.textContent = touchMode ? 'Auto-aim on' : autoFire ? 'Auto-fire: on' : 'Auto-fire: off';
        fireBtn.hidden = touchMode;
        help.textContent = touchMode
            ? 'Drag anywhere to move. Your hero aims at the nearest monster and fires on their own. Practice only: nothing is saved.'
            : 'WASD or arrows move · mouse aims · hold the left button to fire · Space toggles auto-fire · Esc closes. Practice only: nothing is saved.';
    }
    syncBar();

    function restart() {
        arena = createArena(state, hero, QUEST, room);
        floaters = [];
        endBox.hidden = true;
        acc = 0;
    }

    // Canvas size: as large as fits, keeping the arena's shape, sharp on high-density screens.
    let scale = 1;
    function fit() {
        const barH = 90;
        const w = Math.min(window.innerWidth - 16, (window.innerHeight - barH) * ARENA_W / ARENA_H);
        scale = Math.max(0.2, w / ARENA_W);
        const dpr = window.devicePixelRatio || 1;
        canvas.style.width = `${ARENA_W * scale}px`;
        canvas.style.height = `${ARENA_H * scale}px`;
        canvas.width = Math.round(ARENA_W * scale * dpr);
        canvas.height = Math.round(ARENA_H * scale * dpr);
        ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
    }
    const toArena = (clientX: number, clientY: number) => {
        const r = canvas.getBoundingClientRect();
        return {x: (clientX - r.left) / scale, y: (clientY - r.top) / scale};
    };

    // Input.
    const onKey = (event: KeyboardEvent) => {
        if (!open) return;
        // The game's own shortcuts (Space for speed, arrows for heroes) wait while the room is open.
        event.stopImmediatePropagation();
        const k = event.key.toLowerCase();
        if (event.type === 'keydown') {
            if (k === 'escape') { close(); return; }
            if (k === ' ') { event.preventDefault(); if (!event.repeat) { autoFire = !autoFire; syncBar(); } return; }
            if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) { event.preventDefault(); keys.add(k); }
        } else keys.delete(k);
    };
    const onPointerDown = (event: PointerEvent) => {
        // Buttons and the room picker work as usual.
        if ((event.target as HTMLElement).closest?.('button, select, .aend')) return;
        if (event.pointerType === 'touch') {
            if (!touchMode) { touchMode = true; syncBar(); }
            if (!stick) stick = {id: event.pointerId, ox: event.clientX, oy: event.clientY, x: event.clientX, y: event.clientY};
            event.preventDefault();
            return;
        }
        if (touchMode) { touchMode = false; syncBar(); }
        if (event.target === canvas && event.button === 0) { mouseDown = true; mouse = toArena(event.clientX, event.clientY); }
    };
    const onPointerMove = (event: PointerEvent) => {
        if (event.pointerType === 'touch') {
            if (stick && stick.id === event.pointerId) { stick.x = event.clientX; stick.y = event.clientY; }
            return;
        }
        mouse = toArena(event.clientX, event.clientY);
    };
    const onPointerUp = (event: PointerEvent) => {
        if (event.pointerType === 'touch') { if (stick?.id === event.pointerId) stick = null; return; }
        if (event.button === 0) mouseDown = false;
    };
    const blockMenu = (event: Event) => event.preventDefault();

    function input(): ArenaInput {
        if (touchMode) {
            const target = nearestMonster(arena);
            let moveX = 0, moveY = 0;
            if (stick) {
                // Full speed at 50 css pixels from where the finger landed.
                moveX = (stick.x - stick.ox) / 50;
                moveY = (stick.y - stick.oy) / 50;
                if (Math.hypot(moveX, moveY) < 0.12) moveX = moveY = 0;
            }
            return {moveX, moveY, aimX: target?.x ?? null, aimY: target?.y ?? null, fire: !!target};
        }
        const has = (...k: string[]) => k.some(x => keys.has(x));
        return {
            moveX: (has('d', 'arrowright') ? 1 : 0) - (has('a', 'arrowleft') ? 1 : 0),
            moveY: (has('s', 'arrowdown') ? 1 : 0) - (has('w', 'arrowup') ? 1 : 0),
            aimX: mouse?.x ?? null, aimY: mouse?.y ?? null,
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
                floaters.push({x: e.x + jitter, y: e.y, text: `-${Math.max(0, Math.round(e.amount ?? 0))}`, color: '#ff8787', size: 14, life: 0.8, max: 0.8});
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

    function draw() {
        ctx.clearRect(0, 0, ARENA_W, ARENA_H);
        // Plain floor with a faint grid, so movement reads.
        ctx.fillStyle = '#34402a';
        ctx.fillRect(0, 0, ARENA_W, ARENA_H);
        ctx.strokeStyle = 'rgba(255,255,255,0.04)';
        ctx.lineWidth = 1;
        for (let x = 40; x < ARENA_W; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, ARENA_H); ctx.stroke(); }
        for (let y = 40; y < ARENA_H; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(ARENA_W, y); ctx.stroke(); }
        const {hero: hb} = arena;
        // Shadows first.
        ctx.fillStyle = 'rgba(0,0,0,0.3)';
        for (const m of arena.monsters) { ctx.beginPath(); ctx.ellipse(m.x, m.y + m.radius - 2, m.radius, m.radius * 0.4, 0, 0, Math.PI * 2); ctx.fill(); }
        ctx.beginPath(); ctx.ellipse(hb.x, hb.y + HERO_RADIUS, HERO_RADIUS + 3, 4, 0, 0, Math.PI * 2); ctx.fill();
        // Monsters, with their wind-up telegraphed: a red ring and the line they will lunge along.
        for (const m of arena.monsters) {
            if (m.phase === 'windup') {
                ctx.strokeStyle = 'rgba(255,80,60,0.8)';
                ctx.lineWidth = 2;
                ctx.beginPath(); ctx.arc(m.x, m.y, m.radius + 6, 0, Math.PI * 2); ctx.stroke();
                ctx.strokeStyle = 'rgba(255,80,60,0.35)';
                ctx.lineWidth = m.radius;
                ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.lineTo(m.x + m.dx * 115, m.y + m.dy * 115); ctx.stroke();
            }
            const big = quest.encounters[arena.encounterIndex].tier === 'R';
            drawSprite(monsterImg(m.key), m.x, m.y, big ? 96 : 46, hb.x < m.x, true, '#c92a2a', m.radius);
            if (m.hurt < 0.08) { ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.beginPath(); ctx.arc(m.x, m.y - 8, m.radius + 4, 0, Math.PI * 2); ctx.fill(); }
            // Life bar.
            const w = 30;
            ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(m.x - w / 2, m.y + m.radius + 3, w, 4);
            ctx.fillStyle = '#e03131'; ctx.fillRect(m.x - w / 2, m.y + m.radius + 3, w * Math.max(0, m.hp / m.maxHp), 4);
        }
        // Hero, with an aim marker.
        drawSprite(heroImg, hb.x, hb.y, 52, Math.cos(hb.aim) < 0, false, '#4dabf7', HERO_RADIUS);
        ctx.strokeStyle = 'rgba(165,216,255,0.8)';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(hb.x, hb.y - 10, 26, hb.aim - 0.25, hb.aim + 0.25); ctx.stroke();
        // Hitbox, so dodging is fair to read.
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.beginPath(); ctx.arc(hb.x, hb.y, 3, 0, Math.PI * 2); ctx.fill();
        // Hero shots: blade waves.
        for (const s of arena.shots) {
            const a = Math.atan2(s.vy, s.vx);
            ctx.strokeStyle = 'rgba(220,240,255,0.95)';
            ctx.lineWidth = 4;
            ctx.beginPath(); ctx.arc(s.x - Math.cos(a) * 8, s.y - Math.sin(a) * 8, s.radius, a - 1, a + 1); ctx.stroke();
        }
        // Monster bullets.
        for (const b of arena.bullets) {
            ctx.fillStyle = 'rgba(255,120,60,0.35)';
            ctx.beginPath(); ctx.arc(b.x, b.y, b.radius + 4, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = '#ffd8a8';
            ctx.beginPath(); ctx.arc(b.x, b.y, b.radius, 0, Math.PI * 2); ctx.fill();
        }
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
        ctx.globalAlpha = 1;
        // HP and ward, top left.
        const {stats} = arena;
        ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(12, 12, 204, 30);
        ctx.fillStyle = '#c92a2a'; ctx.fillRect(14, 14, 200 * Math.max(0, hb.hp / stats.maxHealth), 14);
        if (stats.maxWard > 0) { ctx.fillStyle = '#74c0fc'; ctx.fillRect(14, 30, 200 * Math.max(0, hb.ward / stats.maxWard), 10); }
        ctx.fillStyle = '#fff'; ctx.font = 'bold 11px system-ui,sans-serif'; ctx.textAlign = 'left';
        ctx.fillText(`${Math.ceil(hb.hp)} / ${Math.round(stats.maxHealth)}`, 18, 25);
        ctx.textAlign = 'right';
        ctx.fillText(`${arena.clock.toFixed(1)} s`, ARENA_W - 14, 24);
        // The touch stick.
        if (stick) {
            const o = toArena(stick.ox, stick.oy), p = toArena(stick.x, stick.y);
            ctx.strokeStyle = 'rgba(255,255,255,0.3)'; ctx.lineWidth = 2;
            ctx.beginPath(); ctx.arc(o.x, o.y, 50 / scale, 0, Math.PI * 2); ctx.stroke();
            ctx.fillStyle = 'rgba(255,255,255,0.3)';
            ctx.beginPath(); ctx.arc(p.x, p.y, 16 / scale, 0, Math.PI * 2); ctx.fill();
        }
    }

    function showEnd() {
        const t = arena.tally;
        const won = arena.result === 'won';
        endBox.replaceChildren(h('div', null,
            h('h2', null, won ? 'Room cleared' : 'Defeated'),
            h('p', null, `${arena.clock.toFixed(1)} s · ${Math.ceil(arena.hero.hp)} / ${Math.round(arena.stats.maxHealth)} HP left`),
            h('p', null, `Shots ${t.shots} · hits ${t.hits} · crit hits ${t.crits}`),
            h('p', null, `Bullets fired at you ${t.bulletsFired} · hit you ${t.bulletsTaken} · dodged ${t.dodged} · blocked ${t.blocked}`),
            h('p', null, `Damage dealt ${Math.round(t.dealt)} · taken ${Math.round(t.taken)}`),
            h('div', {class: 'abar'},
                h('button', {onclick: () => restart()}, 'Again'),
                room < quest.encounters.length - 1 && won ? h('button', {onclick: () => { room++; roomSelect.value = String(room); restart(); }}, 'Next room') : null,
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
        if (!document.hidden) {
            acc += dt;
            const wasFighting = arena.result === 'fighting';
            while (acc >= TICK) { stepArena(arena, input()); acc -= TICK; }
            addFloaters();
            for (const f of floaters) f.life -= dt;
            floaters = floaters.filter(f => f.life > 0);
            if (wasFighting && arena.result !== 'fighting') showEnd();
        }
        draw();
        frame = requestAnimationFrame(loop);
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
        window.removeEventListener('resize', fit);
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
    window.addEventListener('resize', fit);
    root.addEventListener('contextmenu', blockMenu);
    document.body.append(root);
    fit();
    frame = requestAnimationFrame(loop);
}
