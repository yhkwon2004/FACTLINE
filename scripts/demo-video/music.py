"""The film's music, synthesised here: soft plucked notes over a pad, 96 beats a minute.

    python music.py out.wav

Nothing is sampled or downloaded. Every sound is a sum of sine waves shaped by an
envelope, with a reverb made from decaying noise, so the track belongs to this project.
"""
import sys, wave
import numpy as np

SR, DUR = 48000, 57.6
N = int(SR * DUR)
L, R = np.zeros(N), np.zeros(N)
rng = np.random.default_rng(7)
hz = lambda note: 440.0 * 2 ** ((note - 69) / 12)

def put(start, sound, gain=1.0, pan=0.0):
    i = int(start * SR)
    n = min(len(sound), N - i)
    if n <= 0 or i < 0: return
    L[i:i + n] += sound[:n] * gain * np.cos((pan + 1) * np.pi / 4)
    R[i:i + n] += sound[:n] * gain * np.sin((pan + 1) * np.pi / 4)

def pluck(note, length=2.4, bright=0.8):
    """A felt-piano-like note: harmonics that die away faster the higher they are."""
    t = np.arange(int(length * SR)) / SR
    f, out = hz(note), np.zeros(int(length * SR))
    for k, amp in enumerate([1.0, 0.5, 0.26, 0.13, 0.06, 0.03], 1):
        out += amp * bright ** (k - 1) * np.sin(2 * np.pi * f * k * (1 + 0.0004 * k * k) * t) * np.exp(-t * (1.5 + 0.95 * k))
    return out * np.minimum(1, t / 0.007)

def bell(note, length=3.2):
    t = np.arange(int(length * SR)) / SR
    f = hz(note)
    out = np.sin(2 * np.pi * f * t) * np.exp(-t * 1.5) + 0.22 * np.sin(2 * np.pi * f * 2.76 * t) * np.exp(-t * 3.4) + 0.12 * np.sin(2 * np.pi * f * 5.4 * t) * np.exp(-t * 6)
    return out * np.minimum(1, t / 0.004)

def pad(notes, start, length, gain, attack=1.1, release=1.6):
    """A held chord: two slightly detuned sines per note, tuned differently in each ear."""
    t = np.arange(int((length + release) * SR)) / SR
    envelope = np.minimum(1, t / attack) * np.where(t < length, 1.0, np.exp(-(t - length) / (release / 3.5)))
    envelope *= 1 + 0.06 * np.sin(2 * np.pi * 0.23 * t)
    for index, note in enumerate(notes):
        f = hz(note)
        for channel, spread in ((L, 0.35), (R, -0.35)):
            sound = (np.sin(2 * np.pi * (f + spread + 0.11 * index) * t) + np.sin(2 * np.pi * (f - spread * 1.7) * t) + 0.16 * np.sin(2 * np.pi * 2 * f * t)) * envelope
            i = int(start * SR); n = min(len(sound), N - i)
            if n > 0: channel[i:i + n] += sound[:n] * gain / len(notes)

def bass(note, start, length, gain):
    t = np.arange(int((length + 0.5) * SR)) / SR
    envelope = np.minimum(1, t / 0.05) * np.where(t < length, 1.0, np.exp(-(t - length) / 0.14))
    put(start, (np.sin(2 * np.pi * hz(note) * t) + 0.2 * np.sin(2 * np.pi * 2 * hz(note) * t)) * envelope, gain)

def tick(start, gain):
    t = np.arange(int(0.05 * SR)) / SR
    put(start, rng.standard_normal(len(t)) * np.exp(-t * 110) * np.sin(2 * np.pi * 5200 * t), gain, pan=0.25)

BAR, STEP = 2.5, 2.5 / 8          # a bar of four beats; the plucked line moves in eighth notes
FIRST = 6.6                        # the first feature scene; bars are counted from here
CHORDS = [                         # root for the bass, held notes, notes the plucked line walks through
    (36, [48, 55, 62, 64], [60, 64, 67, 74, 72, 67, 64, 67]),   # C add9
    (33, [45, 52, 55, 60], [57, 60, 64, 72, 71, 67, 64, 60]),   # A minor 7
    (29, [41, 48, 57, 60], [57, 60, 65, 72, 69, 65, 64, 60]),   # F major 7
    (31, [43, 50, 59, 62], [59, 62, 67, 74, 71, 67, 62, 67]),   # G
]

# Night: one held minor chord and two notes as the two lines appear.
pad([45, 52, 59, 60, 64], 0.0, 3.9, 0.20, attack=0.6)
put(0.38, pluck(76, 3.0), 0.16, -0.2)
put(1.38, pluck(71, 3.0), 0.15, 0.2)
put(2.3, pluck(69, 3.0), 0.10, 0.0)

# The name: a chord rolled upward, and a bell.
pad([48, 55, 62, 64, 67], 3.95, 2.65, 0.24, attack=0.5)
for i, note in enumerate([60, 64, 67, 74, 79]):
    put(4.02 + i * 0.075, pluck(note, 3.2), 0.17, -0.3 + i * 0.15)
put(4.1, bell(91), 0.05, 0.3)
bass(36, 4.0, 2.4, 0.16)

# The feature scenes: the line builds in three steps.
scenes = [6.6, 17.0, 24.6, 31.6, 39.2, 44.1]
bars = int(round((48.7 - FIRST) / BAR))
for bar in range(bars + 1):
    start = FIRST + bar * BAR
    if start >= 48.7: break
    root, held, line = CHORDS[bar % 4]
    length = min(BAR, 48.7 - start)
    pad(held, start, length, 0.17 if bar < 4 else 0.20)
    if bar >= 2: bass(root, start, length - 0.1, 0.20 if bar < 10 else 0.24)
    for step in range(8):
        at = start + step * STEP
        if at >= 48.6: break
        accent = 1.0 if step % 4 == 0 else 0.72 if step % 2 == 0 else 0.56
        put(at, pluck(line[step], 2.2, 0.78), 0.15 * accent * (0.8 if bar < 2 else 1.0), -0.35 if step % 2 else 0.3)
        if bar >= 4 and step in (0, 3, 6): put(at, pluck(line[step] + 12, 1.8, 0.6), 0.05, 0.5)      # an octave above, from the second scene
        if bar >= 10 and step % 2 == 0: tick(at, 0.035 if step % 4 else 0.05)                         # a light pulse from the map scene on
# A bell on each change of scene, moved to the nearest sixteenth so it sits in the rhythm.
for scene in scenes:
    at = FIRST + round((scene - FIRST) / (STEP / 2)) * (STEP / 2)
    put(at, bell(88 if scene != 31.6 else 91), 0.055, 0.35)

# Trust: the line stops; a low chord and three single notes, one for each point.
pad([45, 52, 55, 60, 64], 48.7, 2.2, 0.22, attack=0.5)
pad([41, 48, 57, 60, 64], 50.9, 2.1, 0.22, attack=0.5)
bass(33, 48.75, 2.1, 0.22); bass(29, 50.9, 2.0, 0.22)
for at, note in ((49.05, 76), (49.55, 72), (49.9, 69), (50.25, 72)):
    put(at, pluck(note, 3.0), 0.13, 0.0)

# The close: the first chord again, wide, and the bell that opened it.
pad([36, 48, 55, 62, 64, 67, 72], 53.0, 3.2, 0.34, attack=0.5, release=2.4)
bass(36, 53.0, 3.0, 0.24)
for i, note in enumerate([60, 64, 67, 72, 74, 79, 84]):
    put(53.05 + i * 0.09, pluck(note, 4.0), 0.16, -0.45 + i * 0.15)
put(53.15, bell(91, 4.0), 0.06, 0.3)
put(54.1, pluck(76, 4.0), 0.10, -0.2); put(54.6, pluck(79, 4.0), 0.09, 0.2); put(55.1, pluck(84, 4.0), 0.08, 0.0)

# A room around it: each channel convolved with its own decaying noise.
def room(dry, seed):
    t = np.arange(int(1.9 * SR)) / SR
    impulse = np.random.default_rng(seed).standard_normal(len(t)) * np.exp(-t / 0.5)
    impulse = np.convolve(impulse, np.ones(24) / 24, mode="same")       # duller, like a soft room
    impulse[: int(0.012 * SR)] = 0
    size = 1 << int(np.ceil(np.log2(len(dry) + len(impulse))))
    wet = np.fft.irfft(np.fft.rfft(dry, size) * np.fft.rfft(impulse, size), size)[: len(dry)]
    return wet / (np.sqrt(np.sum(impulse ** 2)) + 1e-9)
L, R = L + 0.30 * room(L, 11), R + 0.30 * room(R, 23)

mix = np.stack([L, R], axis=1)
t = np.arange(N) / SR
mix *= (np.minimum(1, t / 0.35) * np.minimum(1, np.maximum(0, (DUR - 0.05 - t) / 1.9)))[:, None]
mix = np.tanh(mix * 1.5 / np.max(np.abs(mix))) / np.tanh(1.5)             # a gentle ceiling instead of clipping
mix *= 10 ** (-2.0 / 20) / np.max(np.abs(mix))
with wave.open(sys.argv[1], "wb") as out:
    out.setnchannels(2); out.setsampwidth(2); out.setframerate(SR)
    out.writeframes((mix * 32767).astype("<i2").tobytes())
rms = np.sqrt(np.mean(mix ** 2))
print(f"wrote {sys.argv[1]}: {DUR}s, peak {20 * np.log10(np.max(np.abs(mix))):.1f} dBFS, rms {20 * np.log10(rms):.1f} dBFS")
