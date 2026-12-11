# Tool used to cut public/music/quest-bramble.mp3 from a generated track: python3 scripts/audio/makeloop.py in.wav out.wav [minLoopSeconds].
# Needs ffmpeg and numpy. Prints the loop points; the loop length in samples goes in src/ui/music.ts TRACKS.
# Finds the best seamless loop in a music track and writes it.
# usage: makeloop.py in.wav out.wav [minLoopSeconds] [--intro]
import sys, subprocess, numpy as np
src, dst = sys.argv[1], sys.argv[2]
args = [a for a in sys.argv[1:] if not a.startswith('--')]
src, dst = args[0], args[1]
min_len = float(args[2]) if len(args) > 2 else 60
SR = 44100
raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', src, '-ac', '2', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True).stdout
st = np.frombuffer(raw, np.float32).reshape(-1, 2).copy()
mono = st.mean(1)
# Analysis features: log band energies at 22050/512 hop.
x = mono[::2]; sr = SR // 2; hop = 512; n = 2048
frames = 1 + (len(x) - n) // hop
win = np.hanning(n)
idx = np.arange(n)[None, :] + hop * np.arange(frames)[:, None]
S = np.abs(np.fft.rfft(x[idx] * win, axis=1))
f = np.fft.rfftfreq(n, 1 / sr)
edges = np.geomspace(40, 10000, 41)
B = np.stack([S[:, (f >= lo) & (f < hi)].sum(1) for lo, hi in zip(edges[:-1], edges[1:])], 1)
F = np.log1p(B * 10)
rms = np.sqrt((x[idx] ** 2).mean(1))
F = F - F.mean(1, keepdims=True)
F /= np.linalg.norm(F, axis=1, keepdims=True) + 1e-9
fps = sr / hop
med = np.median(rms)
steady = rms > med * 0.6
# Smooth steady over 1s.
k = int(fps)
sm = np.convolve(steady.astype(float), np.ones(k) / k, 'same') > 0.9
# --pre=SECONDS also matches that much before each seam point (default 0: only after).
PRE = int(float(next((a.split('=')[1] for a in sys.argv if a.startswith('--pre=')), '0')) * fps)
W = int(4 * fps) + PRE
best = (-1, 0, 0)
s_lo, s_hi = int(2 * fps), int(50 * fps)
for s in range(s_lo, s_hi, 3):
    if not sm[s:s + W].all(): continue
    acc = np.zeros(frames - W)
    for w in range(0, W, 2):
        acc += F[w:frames - W + w] @ F[s + w]
    acc /= len(range(0, W, 2))
    lo = s + int(min_len * fps)
    if lo >= frames - W: continue
    cand = acc[lo:]
    okmask = np.array([sm[e:e + W].all() for e in range(lo, frames - W)])
    if not okmask.any(): continue
    # Match loudness too: a seam from a loud passage into a quiet one is heard.
    cs = np.cumsum(np.concatenate([[0], rms]))
    loud = (cs[W:] - cs[:-W])[:frames - W] / W
    pen = 0.4 * np.abs(np.log((loud[lo:frames - W] + 1e-6) / (loud[s] + 1e-6)))
    cand = np.where(okmask, cand - pen, -1)
    e = lo + int(cand.argmax())
    # Prefer longer loops slightly.
    score = cand.max() + 0.0005 * (e - s) / fps
    if score > best[0]: best = (score, s, e)
score, s, e = best
# The window started PRE before the seam.
s += PRE; e += PRE
s_smp, e_smp = s * hop * 2, e * hop * 2
# --at=START,END (seconds) uses those loop points instead (still rhythm- and phase-aligned).
at = next((a.split('=')[1] for a in sys.argv if a.startswith('--at=')), None)
if at:
    s_smp, e_smp = (int(float(v) * SR) for v in at.split(','))
# Rhythm alignment: shift the end within +-0.3 s so the onsets after it line up with those after
# the start (beats land on beats across the seam).
oh = 128; on_n = 1024
def onsets(start, secs):
    seg = mono[start:start + int(secs * SR) + on_n]
    fr = 1 + (len(seg) - on_n) // oh
    ix = np.arange(on_n)[None, :] + oh * np.arange(fr)[:, None]
    M = np.log1p(np.abs(np.fft.rfft(seg[ix] * np.hanning(on_n), axis=1)))
    o = np.maximum(0, np.diff(M, axis=0)).sum(1)
    o = np.maximum(0, o - np.convolve(o, np.ones(24) / 24, 'same'))
    return o / (np.linalg.norm(o) + 1e-9)
ref_on = onsets(s_smp, 6)
best_d, best_c = 0, -1
# --exact keeps --at's points as given (for example two near-silent moments between phrases).
exact = '--exact' in sys.argv
for d in ([] if exact else range(-int(0.3 * SR), int(0.3 * SR), oh)):
    c = float(np.dot(ref_on, onsets(e_smp + d, 6)[:len(ref_on)]))
    if c > best_c: best_c, best_d = c, d
e_smp += best_d
print(f'rhythm shift {best_d / SR * 1000:.0f} ms, onset match {best_c:.2f}')
# Fine phase alignment: cross-correlate 50 ms after each point, shift e within +-15 ms.
L = int(0.05 * SR); R = int(0.015 * SR)
ref = mono[s_smp:s_smp + L]
cc = [np.dot(ref, mono[e_smp + d:e_smp + d + L]) / (np.linalg.norm(mono[e_smp + d:e_smp + d + L]) + 1e-9) for d in range(-R, R)]
if not exact: e_smp += int(np.argmax(cc)) - R
# A short crossfade: a clean edit on matched material, not a long blend of two passages.
X = int(float(next((a.split('=')[1] for a in sys.argv if a.startswith('--fade=')), '1')) * SR)
assert s_smp >= X
loop = st[s_smp:e_smp].copy()
t = np.linspace(0, 1, X)[:, None]
fo, fi = np.cos(t * np.pi / 2), np.sin(t * np.pi / 2)
loop[-X:] = st[e_smp - X:e_smp] * fo + st[s_smp - X:s_smp] * fi
# With --intro, keep everything before the loop: play from the start, then loop [intro, end).
if '--intro' in sys.argv:
    loop = np.concatenate([st[:s_smp], loop])
    print(f'intro samples {s_smp}, total samples {len(loop)}')
print(f'loop {s_smp / SR:.2f}s -> {e_smp / SR:.2f}s, length {(e_smp - s_smp) / SR:.2f}s, similarity {score:.3f}')
subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '2', '-i', '-', dst], input=loop.astype(np.float32).tobytes(), check=True)
