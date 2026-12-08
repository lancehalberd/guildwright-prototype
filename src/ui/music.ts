// Sound settings and the background music. Kept per device in localStorage, apart from the save.
//   gw-mute       '1' while everything is muted (the HUD's speaker button); cleared when unmuted.
//   gw-music      '1' while music is on (off by default); cleared when turned off.
//   rw-sound      '0' while sound effects are off (on by default).
//   gw-music-vol, gw-sfx-vol   slider values, 0 to 100; cleared at their defaults.
// The tracks are separate files (public/music/), each fetched only once it is first played.
const MAP_TRACK = 'music/map-theme.mp3';
// The music's loudest volume (slider at 100): music sits under the effects.
const MUSIC_MAX = 0.5, FADE = 0.5;
export const MP3_PAD = 1105;
export const MUSIC_VOL_DEFAULT = 70, SFX_VOL_DEFAULT = 100;

const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string | null) => {
    try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch { /* not kept */ }
};
const readVol = (key: string, fallback: number) => {
    const v = Number(read(key));
    return read(key) !== null && Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : fallback;
};

let muted = read('gw-mute') === '1';
let musicOn = read('gw-music') === '1';
let sfxOn = read('rw-sound') !== '0';
let musicVol = readVol('gw-music-vol', MUSIC_VOL_DEFAULT);
let sfxVol = readVol('gw-sfx-vol', SFX_VOL_DEFAULT);

export const isMuted = () => muted;
export const isMusicOn = () => musicOn;
export const isSfxOn = () => sfxOn;
export const getMusicVolume = () => musicVol;
export const getSfxVolume = () => sfxVol;
// What a sound effect's own volume is multiplied by: 0 while muted or off.
export const sfxGain = () => muted || !sfxOn ? 0 : sfxVol / 100;

// The audio lab (Dev menu) silences the game's music while it is open.
let held = false;
export function holdMusic(on: boolean) { held = on; apply(); }

export function setMuted(on: boolean) { muted = on; write('gw-mute', on ? '1' : null); apply(); }
export function setMusicOn(on: boolean) { musicOn = on; write('gw-music', on ? '1' : null); apply(); }
export function setSfxOn(on: boolean) { sfxOn = on; write('rw-sound', on ? null : '0'); }
export function setMusicVolume(v: number) { musicVol = v; write('gw-music-vol', v === MUSIC_VOL_DEFAULT ? null : String(v)); apply(true); }
export function setSfxVolume(v: number) { sfxVol = v; write('gw-sfx-vol', v === SFX_VOL_DEFAULT ? null : String(v)); }

// Each track is decoded once into Web Audio and looped there, which is gapless (an <audio> element
// leaves a gap at the loop). A track plays from its start, then loops the `samples` after its
// `intro` (exact counts at 44.1 kHz): the intro plays once each time the track starts. If a browser
// keeps the mp3 encoder's padding, the counts skip it. Switching scenes crossfades over FADE seconds.
export type MusicScene = 'map' | 'quest' | 'boss';
export const TRACKS: Record<MusicScene, {file: string, intro?: number, samples?: number}> = {
    map: {file: MAP_TRACK},
    quest: {file: 'music/quest-bramble.mp3', intro: 1682432, samples: 2931635},
    boss: {file: 'music/boss.mp3', intro: 1968128, samples: 2752781},
};
// The track files' own rate. A browser decodes at its own rate (often 48 kHz), so sample counts are
// turned into seconds at this rate, never the decoded buffer's.
const FILE_RATE = 44100;
// Where a track starts and loops, in seconds of the decoded buffer.
export function loopPoints(t: {intro?: number, samples?: number}, buf: AudioBuffer): {start: number, loopStart: number, loopEnd: number} {
    if (!t.samples) return {start: 0, loopStart: 0, loopEnd: 0};
    const intro = (t.intro ?? 0) / FILE_RATE, loop = t.samples / FILE_RATE, pad = MP3_PAD / FILE_RATE;
    // A browser that keeps the encoder's padding has it at the front.
    const start = buf.duration - (intro + loop) >= pad * 0.9 ? pad : 0;
    return {start, loopStart: start + intro, loopEnd: start + intro + loop};
}
let scene: MusicScene = 'map';
let ctx: AudioContext | null = null;
const buffers = new Map<MusicScene, Promise<AudioBuffer | null>>();
const voices = new Map<MusicScene, {gain: GainNode, source: AudioBufferSourceNode | null}>();

// The quest track plays while a quest's fight is in view, the map track otherwise.
export function setMusicScene(next: MusicScene) {
    if (next === scene) return;
    scene = next;
    apply();
}

function load(key: MusicScene): Promise<AudioBuffer | null> {
    if (!buffers.has(key)) buffers.set(key, fetch(new URL(TRACKS[key].file, document.baseURI).href)
        .then(r => r.arrayBuffer()).then(data => ctx!.decodeAudioData(data)).catch(() => null));
    return buffers.get(key)!;
}

// Fades the current scene's track in at the music volume and every other playing track out (each
// stops once silent). A track fading back in starts afresh. `now` skips the fade (a slider drag).
function apply(now = false) {
    const play = musicOn && !muted && !held;
    if (!play && !ctx) return;
    ctx ??= new AudioContext();
    if (play && ctx.state === 'suspended') ctx.resume().catch(() => { /* waits for a gesture */ });
    const t = ctx.currentTime, fade = now ? 0.02 : FADE;
    const level = MUSIC_MAX * musicVol / 100;
    const ramp = (g: GainNode, to: number) => {
        g.gain.cancelScheduledValues(t);
        g.gain.setValueAtTime(g.gain.value, t);
        g.gain.linearRampToValueAtTime(to, t + fade);
    };
    for (const [key, v] of [...voices]) {
        if (play && key === scene) { ramp(v.gain, level); continue; }
        ramp(v.gain, 0);
        v.source?.stop(t + fade + 0.05);
        voices.delete(key);
    }
    if (!play || voices.has(scene)) return;
    const key = scene, gain = ctx.createGain();
    gain.gain.value = 0;
    gain.connect(ctx.destination);
    const v = {gain, source: null as AudioBufferSourceNode | null};
    voices.set(key, v);
    load(key).then(buf => {
        if (!buf || !ctx || voices.get(key) !== v) return;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        const at = loopPoints(TRACKS[key], buf);
        if (at.loopEnd) { src.loopStart = at.loopStart; src.loopEnd = at.loopEnd; }
        src.connect(gain);
        src.start(0, at.start);
        v.source = src;
        const now = ctx.currentTime;
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(0, now);
        gain.gain.linearRampToValueAtTime(MUSIC_MAX * musicVol / 100, now + FADE);
    });
}

// Called once at start. Browsers block sound until the player interacts: retry on the first input.
export function startMusic() {
    apply();
    for (const type of ['pointerdown', 'keydown'] as const) {
        addEventListener(type, () => { if (musicOn && !muted && ctx?.state !== 'running') apply(); }, {capture: true});
    }
}
