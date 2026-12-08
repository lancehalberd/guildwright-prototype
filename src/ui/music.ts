// Background music for the map. Off by default; the Dev menu turns it on, and only "on" is kept
// (in localStorage) so turning it off clears the preference. The track is a separate file
// (public/music/), only fetched once music is on, and it loops while the map is in view.
const MUSIC_KEY = 'gw-music';
const MAP_TRACK = 'music/map-theme.mp3';
const VOLUME = 0.35, FADE = 0.8;

let enabled = (() => { try { return localStorage.getItem(MUSIC_KEY) === '1'; } catch { return false; } })();
let wanted = false;
let audio: HTMLAudioElement | null = null;
let fade = 0;

export const isMusicOn = () => enabled;

export function setMusicOn(on: boolean) {
    enabled = on;
    try { if (on) localStorage.setItem(MUSIC_KEY, '1'); else localStorage.removeItem(MUSIC_KEY); } catch { /* not kept */ }
    apply();
}

// Call whenever the view may have changed: plays while the map is the scene, fades out otherwise.
export function syncMusic(mapInView: boolean) {
    wanted = mapInView;
    apply();
}

function apply() {
    const play = enabled && wanted;
    if (play && !audio) {
        audio = new Audio(new URL(MAP_TRACK, document.baseURI).href);
        audio.loop = true;
        audio.volume = 0;
    }
    if (!audio) return;
    if (play && audio.paused) audio.play().catch(() => { /* blocked until the player interacts */ });
    cancelAnimationFrame(fade);
    const target = play ? VOLUME : 0, start = audio.volume, t0 = performance.now();
    const step = () => {
        if (!audio) return;
        const k = Math.min(1, (performance.now() - t0) / 1000 / FADE);
        audio.volume = start + (target - start) * k;
        if (k < 1) fade = requestAnimationFrame(step);
        else if (!play) audio.pause();
    };
    fade = requestAnimationFrame(step);
}

// Browsers block sound until the player interacts: retry on the first input.
for (const type of ['pointerdown', 'keydown'] as const) {
    addEventListener(type, () => { if (enabled && wanted && audio?.paused) apply(); }, {capture: true});
}
