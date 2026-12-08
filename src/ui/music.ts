// Sound settings and the background music. Kept per device in localStorage, apart from the save.
//   gw-mute       '1' while everything is muted (the HUD's speaker button); cleared when unmuted.
//   gw-music      '1' while music is on (off by default); cleared when turned off.
//   rw-sound      '0' while sound effects are off (on by default).
//   gw-music-vol, gw-sfx-vol   slider values, 0 to 100; cleared at their defaults.
// The music is a separate file (public/music/), fetched only once music is on, looping in every view.
const MAP_TRACK = 'music/map-theme.mp3';
// The music's loudest volume (slider at 100): music sits under the effects.
const MUSIC_MAX = 0.5, FADE = 0.8;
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

export function setMuted(on: boolean) { muted = on; write('gw-mute', on ? '1' : null); apply(); }
export function setMusicOn(on: boolean) { musicOn = on; write('gw-music', on ? '1' : null); apply(); }
export function setSfxOn(on: boolean) { sfxOn = on; write('rw-sound', on ? null : '0'); }
export function setMusicVolume(v: number) { musicVol = v; write('gw-music-vol', v === MUSIC_VOL_DEFAULT ? null : String(v)); apply(true); }
export function setSfxVolume(v: number) { sfxVol = v; write('gw-sfx-vol', v === SFX_VOL_DEFAULT ? null : String(v)); }

let audio: HTMLAudioElement | null = null;
let fade = 0;

// Starts, fades or stops the music to match the settings. `now` skips the fade (a slider drag).
function apply(now = false) {
    const play = musicOn && !muted;
    if (play && !audio) {
        audio = new Audio(new URL(MAP_TRACK, document.baseURI).href);
        audio.loop = true;
        audio.volume = 0;
    }
    if (!audio) return;
    if (play && audio.paused) audio.play().catch(() => { /* blocked until the player interacts */ });
    cancelAnimationFrame(fade);
    const target = play ? MUSIC_MAX * musicVol / 100 : 0;
    if (now) { audio.volume = target; return; }
    const start = audio.volume, t0 = performance.now();
    const step = () => {
        if (!audio) return;
        const k = Math.min(1, (performance.now() - t0) / 1000 / FADE);
        audio.volume = start + (target - start) * k;
        if (k < 1) fade = requestAnimationFrame(step);
        else if (!play) audio.pause();
    };
    fade = requestAnimationFrame(step);
}

// Called once at start. Browsers block sound until the player interacts: retry on the first input.
export function startMusic() {
    apply();
    for (const type of ['pointerdown', 'keydown'] as const) {
        addEventListener(type, () => { if (musicOn && !muted && (!audio || audio.paused)) apply(); }, {capture: true});
    }
}
