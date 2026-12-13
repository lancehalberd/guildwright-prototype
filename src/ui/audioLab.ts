// Audio lab (Dev menu): plays each music track exactly as the game loops it (intro once, then the
// loop section, gapless), with its waveform, the loop's start and end, and the seam's crossfade
// marked. Click the waveform to seek; the buttons jump to just before the seam to hear it. Also lists
// every sound effect with a play button. The game's own music is held silent while the lab is open.
import {h} from './dom';
import {TRACKS, holdMusic, loopPoints} from './music';

const sfxFiles = import.meta.glob('../assets/sfx/*.mp3', {eager: true, query: '?inline', import: 'default'}) as Record<string, string>;
// The game's tracks, then lab-only versions kept to compare against. `fade`: the seam's crossfade
// in seconds (scripts/audio/makeloop.py --fade).
interface LabTrack {label: string, file: string, intro?: number, samples?: number, fade: number}
const LAB_TRACKS: LabTrack[] = [
    {label: 'Map', ...TRACKS.map, fade: 0},
    {label: 'Quest (in game: 1 s blend)', ...TRACKS.quest, fade: 1},
    {label: 'Boss', ...TRACKS.boss, fade: 1},
    {label: 'Sample 1: 16-bit orchestra', file: 'music/lab/samples/1-retro-16bit-orchestra.mp3', fade: 0},
    {label: 'Sample 2: gothic baroque', file: 'music/lab/samples/2-gothic-baroque.mp3', fade: 0},
    {label: 'Sample 3: symphonic rock', file: 'music/lab/samples/3-symphonic-rock.mp3', fade: 0},
    {label: 'Sample 4: JRPG orchestral', file: 'music/lab/samples/4-jrpg-orchestral.mp3', fade: 0},
    {label: 'Quest, cut between phrases', file: 'music/lab/quest-phrase-cut.mp3', intro: 1610267, samples: 2605693, fade: 0.03},
    {label: 'Quest v2 (0.12 s cut)', file: 'music/lab/quest-v2-cut.mp3', intro: 1682401, samples: 2930614, fade: 0.12},
];
const W = 900, H = 140;

let close: (() => void) | null = null;
export const audioLabOpen = () => !!close;

export function openAudioLab(parent: HTMLElement) {
    if (close) return;
    holdMusic(true);
    const ctx = new AudioContext();
    const out = ctx.createGain();
    out.gain.value = 0.6;
    out.connect(ctx.destination);
    const decoded = new Map<string, Promise<AudioBuffer>>();
    const decode = (url: string) => {
        if (!decoded.has(url)) decoded.set(url, fetch(url).then(r => r.arrayBuffer()).then(d => ctx.decodeAudioData(d)));
        return decoded.get(url)!;
    };

    // The track being looked at and where it plays.
    let key = 1;
    let buf: AudioBuffer | null = null;
    let src: AudioBufferSourceNode | null = null;
    let startedAt = 0, startOffset = 0, paused = 0;
    let loopStart = 0, loopEnd = 0;
    let peaks: Float32Array | null = null;

    const canvas = h('canvas', {width: String(W * 2), height: String(H * 2), style: `width:100%;max-width:${W}px;height:auto;cursor:pointer;background:#111;border-radius:6px`}) as HTMLCanvasElement;
    const g = canvas.getContext('2d')!;
    const timeEl = h('div', {class: 'mono small'}, '');
    const playBtn = h('button', {class: 'btn'}, 'Play') as HTMLButtonElement;
    const trackRow = h('div', {class: 'row', style: 'flex-wrap:wrap;gap:6px'});

    // Where the track is now: past the loop's end it wraps back to the loop's start, as the game does.
    function position(): number {
        if (!src) return paused;
        let p = startOffset + (ctx.currentTime - startedAt);
        if (loopEnd > loopStart && p >= loopEnd) p = loopStart + (p - loopStart) % (loopEnd - loopStart);
        return p;
    }
    function stop() { if (src) { paused = position(); src.stop(); src.disconnect(); src = null; } }
    function playFrom(at: number) {
        if (!buf) return;
        if (src) { src.stop(); src.disconnect(); }
        src = ctx.createBufferSource();
        src.buffer = buf;
        if (loopEnd > loopStart) { src.loop = true; src.loopStart = loopStart; src.loopEnd = loopEnd; }
        src.connect(out);
        at = Math.max(0, Math.min(at, (loopEnd || buf.duration) - 0.01));
        src.start(0, at);
        startedAt = ctx.currentTime; startOffset = at;
        ctx.resume();
        playBtn.textContent = 'Pause';
    }
    function seek(at: number) { if (src) playFrom(at); else paused = Math.max(0, at); draw(); }

    async function pick(next: number) {
        stop();
        playBtn.textContent = 'Play';
        key = next; paused = 0; buf = null; peaks = null;
        renderTracks();
        draw();
        const t = LAB_TRACKS[key];
        buf = await decode(new URL(t.file, document.baseURI).href);
        if (key !== next) return;
        ({loopStart, loopEnd} = loopPoints(t, buf));
        // Min and max per pixel column, for the waveform.
        const data = buf.getChannelData(0), cols = W * 2;
        peaks = new Float32Array(cols * 2);
        const per = Math.floor(data.length / cols);
        for (let c = 0; c < cols; c++) {
            let lo = 0, hi = 0;
            for (let i = c * per, e = i + per; i < e; i += 4) { const v = data[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
            peaks[c * 2] = lo; peaks[c * 2 + 1] = hi;
        }
        draw();
    }

    const fmt = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
    function draw() {
        const cw = canvas.width, ch = canvas.height;
        g.clearRect(0, 0, cw, ch);
        if (!buf || !peaks) { g.fillStyle = '#aaa'; g.font = '28px system-ui'; g.fillText('Loading…', 20, 50); timeEl.textContent = ''; return; }
        const x = (s: number) => s / buf!.duration * cw;
        if (loopEnd > loopStart) {
            // Intro (dim), loop (bright), the seam's crossfade (orange) just before the loop's end.
            g.fillStyle = 'rgba(120,120,120,0.15)'; g.fillRect(0, 0, x(loopStart), ch);
            g.fillStyle = 'rgba(80,160,255,0.12)'; g.fillRect(x(loopStart), 0, x(loopEnd) - x(loopStart), ch);
            g.fillStyle = 'rgba(255,146,43,0.35)'; g.fillRect(x(loopEnd - LAB_TRACKS[key].fade), 0, Math.max(2, x(loopEnd) - x(loopEnd - LAB_TRACKS[key].fade)), ch);
        }
        g.fillStyle = '#8ce99a';
        for (let c = 0; c < peaks.length / 2; c++) {
            const lo = peaks[c * 2], hi = peaks[c * 2 + 1];
            g.fillRect(c, ch / 2 - hi * ch / 2, 1, Math.max(1, (hi - lo) * ch / 2));
        }
        g.lineWidth = 3;
        for (const [at, color] of [[loopStart, '#4dabf7'], [loopEnd, '#ff922b']] as const) {
            if (!(loopEnd > loopStart)) break;
            g.strokeStyle = color; g.beginPath(); g.moveTo(x(at), 0); g.lineTo(x(at), ch); g.stroke();
        }
        const p = position();
        g.strokeStyle = '#fff'; g.beginPath(); g.moveTo(x(p), 0); g.lineTo(x(p), ch); g.stroke();
        timeEl.textContent = `${fmt(p)} / ${fmt(buf.duration)}` + (loopEnd > loopStart ? ` · loop ${fmt(loopStart)} to ${fmt(loopEnd)} (${fmt(loopEnd - loopStart)}), seam crossfade in orange` : ' · no loop points: loops the whole file');
    }

    let frame = 0;
    const tick = () => { draw(); frame = requestAnimationFrame(tick); };
    frame = requestAnimationFrame(tick);

    canvas.addEventListener('pointerdown', e => {
        if (!buf) return;
        const r = canvas.getBoundingClientRect();
        seek((e.clientX - r.left) / r.width * buf.duration);
    });
    playBtn.addEventListener('click', () => { if (src) { stop(); playBtn.textContent = 'Play'; } else playFrom(paused); });

    function renderTracks() {
        trackRow.replaceChildren(...LAB_TRACKS.map((t, k) =>
            h('button', {class: 'btn', 'aria-pressed': String(k === key), onclick: () => pick(k)}, t.label)));
    }

    const sfxRow = h('div', {class: 'row', style: 'flex-wrap:wrap;gap:6px'},
        ...Object.entries(sfxFiles).sort().map(([path, url]) => {
            const name = path.split('/').pop()!.replace('.mp3', '');
            return h('button', {class: 'btn small', onclick: async () => {
                // Resume while still in the tap: phones only let audio start inside the gesture.
                ctx.resume();
                try {
                    const b = await decode(url);
                    const s = ctx.createBufferSource(); s.buffer = b; s.connect(out); s.start();
                } catch {
                    // Some browsers can't fetch an inline sound: play it as the game does instead.
                    new Audio(url).play().catch(() => { /* blocked */ });
                }
            }}, name);
        }));

    const root = h('div', {class: 'audiolab'},
        h('div', {class: 'audiolab-box'},
            h('div', {class: 'row', style: 'justify-content:space-between'}, h('strong', null, 'Audio lab'), h('button', {class: 'btn', onclick: () => close?.()}, 'Close')),
            h('p', {class: 'small muted'}, 'Music plays here as in the game: the intro once, then the loop section, gapless. The seam\'s crossfade is baked into the file: the orange band holds the loop\'s end mixed with the music just before the loop start, so the jump back continues from there. Click the waveform to seek. The game\'s music is paused while this is open.'),
            trackRow,
            canvas,
            timeEl,
            h('div', {class: 'row', style: 'flex-wrap:wrap;gap:6px'},
                playBtn,
                h('button', {class: 'btn', onclick: () => seek(position() - 5)}, '−5 s'),
                h('button', {class: 'btn', onclick: () => seek(position() + 5)}, '+5 s'),
                h('button', {class: 'btn', title: 'Plays the last 6 s of the loop, through the seam back to the loop start', onclick: () => playFrom(loopEnd - 6)}, 'Hear the loop seam'),
                h('button', {class: 'btn', title: 'Plays across the end of the intro into the loop section', onclick: () => playFrom(loopStart - 4)}, 'Hear intro into loop'),
                h('button', {class: 'btn', onclick: () => seek(0)}, 'Start'),
            ),
            h('strong', null, 'Sound effects'),
            sfxRow,
        ));
    parent.appendChild(root);
    renderTracks();
    pick(key);

    close = () => {
        cancelAnimationFrame(frame);
        stop();
        ctx.close();
        root.remove();
        close = null;
        holdMusic(false);
    };
}
