import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const sampleRate = 48_000;
const tempo = 108;
const beatsPerBar = 4;
const barCount = 16;
const secondsPerBeat = 60 / tempo;
const frameCount = Math.round(barCount * beatsPerBar * secondsPerBeat * sampleRate);
const tau = 2 * Math.PI;
const sine = Math.sin;
const exp = Math.exp;
const hz = (note) => 440 * 2 ** ((note - 69) / 12);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const decay = (t, attack, release) => Math.min(1, t / attack) * exp(-t / release);

function rng(seed) {
  return () => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return seed / 4_294_967_296;
  };
}

class Mix {
  constructor(seed) {
    this.random = rng(seed);
    this.left = new Float32Array(frameCount);
    this.right = new Float32Array(frameCount);
    this.room = new Float32Array(frameCount);
  }

  voice(beat, duration, volume, pan, wet, synth) {
    const start = Math.round(beat * secondsPerBeat * sampleRate);
    const count = Math.round(duration * sampleRate);
    const leftGain = volume * Math.cos((pan + 1) * Math.PI / 4);
    const rightGain = volume * Math.sin((pan + 1) * Math.PI / 4);
    const roomGain = volume * wet;
    const tailRampFrames = Math.min(1152, Math.floor(count / 4));
    for (let sample = 0; sample < count; sample++) {
      const frame = (start + sample + frameCount) % frameCount;
      const tail = Math.min(1, (count - 1 - sample) / tailRampFrames);
      const value = synth(sample / sampleRate, sample) * tail;
      this.left[frame] += value * leftGain;
      this.right[frame] += value * rightGain;
      this.room[frame] += value * roomGain;
    }
  }

  addRoom() {
    const taps = [
      [0.037, 0.17, 0.05], [0.053, 0.07, 0.16], [0.083, -0.04, 0.10],
      [0.101, 0.13, -0.03], [0.142, 0.04, 0.08], [0.187, -0.06, 0.03],
      [0.229, 0.07, 0.015], [0.274, 0.01, -0.06], [0.309, 0.035, 0.045],
      [secondsPerBeat * 0.75, 0.13, 0.055], [secondsPerBeat * 1.5, 0.035, 0.09],
    ];
    const dark = new Float32Array(frameCount);
    let filtered = this.room[frameCount - 1];
    for (let pass = 0; pass < 2; pass++) {
      for (let frame = 0; frame < frameCount; frame++) {
        filtered += (this.room[frame] - filtered) * 0.19;
        dark[frame] = filtered;
      }
    }
    for (const [delaySeconds, leftGain, rightGain] of taps) {
      const delay = Math.round(delaySeconds * sampleRate);
      for (let frame = 0; frame < frameCount; frame++) {
        const index = (frame + delay) % frameCount;
        this.left[index] += dark[frame] * leftGain;
        this.right[index] += dark[frame] * rightGain;
      }
    }
  }

  output(name, intendedRmsDb) {
    this.addRoom();
    let energy = 0;
    for (let frame = 0; frame < frameCount; frame++) {
      energy += this.left[frame] ** 2 + this.right[frame] ** 2;
    }
    const rms = Math.sqrt(energy / (frameCount * 2));
    const busGain = 10 ** (intendedRmsDb / 20) / rms;
    const pcm = Buffer.alloc(44 + frameCount * 4);
    pcm.write('RIFF', 0);
    pcm.writeUInt32LE(pcm.length - 8, 4);
    pcm.write('WAVEfmt ', 8);
    pcm.writeUInt32LE(16, 16);
    pcm.writeUInt16LE(1, 20);
    pcm.writeUInt16LE(2, 22);
    pcm.writeUInt32LE(sampleRate, 24);
    pcm.writeUInt32LE(sampleRate * 4, 28);
    pcm.writeUInt16LE(4, 32);
    pcm.writeUInt16LE(16, 34);
    pcm.write('data', 36);
    pcm.writeUInt32LE(frameCount * 4, 40);
    const quantize = (value) => {
      const sample = Math.tanh(value * busGain) * 29200;
      return Math.round(sample + this.random() - this.random());
    };
    for (let frame = 0; frame < frameCount; frame++) {
      pcm.writeInt16LE(quantize(this.left[frame]), 44 + frame * 4);
      pcm.writeInt16LE(quantize(this.right[frame]), 46 + frame * 4);
    }
    writeFileSync(new URL(name, import.meta.url), pcm);
    return inspect(name);
  }
}

function kick(mix, beat, volume, intense = false) {
  const bodyFrequency = intense ? 47 : 54;
  mix.voice(beat, 0.40, volume, 0, 0.03, (t) => {
    const bend = 1.42 * (1 - exp(-t / 0.015));
    const body = sine(tau * (bodyFrequency * t + bend)) * decay(t, 0.002, 0.092);
    const knock = sine(tau * (146 * t + 0.35 * (1 - exp(-t / 0.004)))) * decay(t, 0.001, 0.012);
    return body + 0.24 * knock;
  });
}

function snare(mix, beat, volume, pan = 0) {
  const noise = rng(Math.round(beat * 2113) + 326);
  let low = 0;
  let mids = 0;
  mix.voice(beat, 0.34, volume, pan, 0.29, (t) => {
    const raw = noise() * 2 - 1;
    low += 0.06 * (raw - low);
    mids += 0.37 * (raw - mids);
    const bursts = decay(t, 0.001, 0.010)
      + (t > 0.009 ? 0.52 * decay(t - 0.009, 0.001, 0.009) : 0)
      + (t > 0.018 ? 0.75 * decay(t - 0.018, 0.001, 0.075) : 0);
    return (mids - low + 0.26 * (raw - mids)) * bursts
      + 0.19 * sine(tau * 176 * t) * decay(t, 0.001, 0.028);
  });
}

function hat(mix, beat, volume, pan, open = false) {
  const noise = rng(Math.round(beat * 6143) + 104);
  let filtered = 0;
  const life = open ? 0.089 : 0.019;
  mix.voice(beat, open ? 0.42 : 0.11, volume, pan, 0.12, (t) => {
    const raw = noise() * 2 - 1;
    filtered += 0.56 * (raw - filtered);
    const metal = sine(tau * 7111 * t) * sine(tau * 1493 * t);
    return (0.74 * (raw - filtered) + 0.16 * metal) * decay(t, 0.001, life);
  });
}

function tom(mix, beat, note, volume, pan) {
  const frequency = hz(note);
  mix.voice(beat, 0.58, volume, pan, 0.23, (t) => {
    const phase = tau * (frequency * t + 0.70 * (1 - exp(-t / 0.031)));
    return sine(phase + 0.57 * sine(1.72 * phase) * exp(-13 * t)) * decay(t, 0.003, 0.127)
      + 0.24 * sine(2.21 * phase) * decay(t, 0.002, 0.073);
  });
}

function bass(mix, beat, note, beats, volume, picked = false) {
  const frequency = hz(note);
  const hold = beats * secondsPerBeat;
  mix.voice(beat, hold + 0.14, volume, 0, 0.03, (t) => {
    const phase = tau * frequency * t;
    const envelope = Math.min(1, t / 0.011) * exp(-Math.max(0, t - hold) / 0.036);
    const harmonics = picked
      ? 0.68 * sine(phase) + 0.29 * sine(2 * phase) + 0.20 * sine(3 * phase) * exp(-3 * t)
      : 0.76 * sine(phase) + 0.20 * sine(2 * phase) + 0.14 * sine(3 * phase);
    return (harmonics + 0.12 * sine(5 * phase) * exp(-16 * t)) * envelope;
  });
}

function pluck(mix, beat, note, volume, pan, electric = false) {
  const frequency = hz(note);
  const phase = mix.random() * tau;
  mix.voice(beat, electric ? 1.65 : 1.20, volume, pan, electric ? 0.39 : 0.27, (t) => {
    const pitch = tau * frequency * t;
    const wobble = 0.024 * sine(tau * 4.9 * t + phase);
    const fundamental = sine(pitch + wobble);
    const second = 0.36 * sine(2.002 * pitch + phase) * exp(-3.9 * t);
    const top = 0.22 * sine(3.007 * pitch + 0.4) * exp(-8.6 * t)
      + 0.17 * sine(5.011 * pitch + 0.8) * exp(-19 * t);
    return (fundamental + second + top) * decay(t, 0.007, electric ? 0.47 : 0.28);
  });
}

function pad(mix, beat, notes, beats, volume, airy = false) {
  const hold = beats * secondsPerBeat;
  for (const [index, note] of notes.entries()) {
    const pan = [-0.56, 0.52, -0.27, 0.32][index % 4];
    const frequency = hz(note);
    const phase = mix.random() * tau;
    mix.voice(beat + index * 0.033, hold + 0.51, volume, pan, 0.32, (t) => {
      const pitch = tau * frequency * t;
      const rise = Math.min(1, t / 0.23);
      const release = exp(-Math.max(0, t - hold) / 0.19);
      const tremolo = 0.81 + 0.18 * sine(tau * (0.79 + 0.06 * index) * t + phase);
      const warmth = 0.43 * sine(pitch) + 0.21 * sine(1.0025 * pitch + phase)
        + 0.15 * sine(0.9977 * pitch - phase) + 0.09 * sine(2 * pitch);
      return (warmth + (airy ? 0.10 : 0.03) * sine(3.001 * pitch + phase)) * rise * release * tremolo;
    });
  }
}

function key(mix, beat, note, length, volume, pan) {
  const frequency = hz(note);
  const hold = length * secondsPerBeat;
  mix.voice(beat, hold + 0.46, volume, pan, 0.41, (t) => {
    const phase = tau * frequency * t;
    const overtones = 0.56 * sine(phase + 0.8 * exp(-6 * t) * sine(2 * phase))
      + 0.29 * sine(2.004 * phase) * exp(-5 * t);
    return overtones * Math.min(1, t / 0.024) * exp(-1.6 * t - Math.max(0, t - hold) / 0.115);
  });
}

function skyline() {
  const mix = new Mix(40_167);
  const chords = [
    { root: 45, bassNotes: [45, 52, 47], notes: [57, 61, 64, 71] },
    { root: 44, bassNotes: [44, 52, 49], notes: [56, 59, 64, 73] },
    { root: 42, bassNotes: [42, 49, 52], notes: [57, 61, 64, 69] },
    { root: 38, bassNotes: [38, 45, 47], notes: [57, 61, 66, 76] },
    { root: 47, bassNotes: [47, 54, 49], notes: [57, 62, 66, 73] },
    { root: 40, bassNotes: [40, 47, 44], notes: [56, 61, 64, 71] },
  ];
  const progression = [0, 1, 2, 3, 0, 1, 4, 3, 2, 3, 0, 5, 4, 3, 0, 5];
  const arpeggio = [[0, 0], [0.52, 2], [1.26, 1], [1.75, 3], [2.27, 2], [3.02, 1], [3.51, 2]];
  for (const [bar, chordId] of progression.entries()) {
    const beat = bar * beatsPerBar;
    const chord = chords[chordId];
    const wide = bar >= 4 && bar !== 8 && bar !== 9;
    const high = bar >= 10 && bar < 15;
    pad(mix, beat, chord.notes, 4.03, wide ? 0.095 : 0.071, high);
    for (const [index, [at, tone]] of arpeggio.entries()) {
      const accent = index === 0 || index === 3 ? 1.17 : 0.89;
      pluck(mix, beat + at, chord.notes[tone], 0.115 * accent, -0.34, true);
      if (wide && index % 2 === 1) {
        pluck(mix, beat + at + 0.018, chord.notes[tone] + 12, 0.051, 0.47, false);
      }
    }
    bass(mix, beat, chord.root, 1.23, 0.31, true);
    bass(mix, beat + 1.50, chord.bassNotes[1], 0.38, 0.15, true);
    bass(mix, beat + 2.0, chord.root, 1.18, 0.24, true);
    bass(mix, beat + 3.50, chord.bassNotes[2], 0.41, 0.18, true);
    kick(mix, beat, 0.43);
    kick(mix, beat + (high ? 2.24 : 2.0), 0.32);
    if (wide) kick(mix, beat + 3.52, 0.16);
    snare(mix, beat + 1.012, wide ? 0.47 : 0.30, 0.07);
    snare(mix, beat + 3.016, wide ? 0.52 : 0.36, 0.06);
    for (let step = 0; step < 8; step++) {
      const weak = step % 2 === 1;
      hat(mix, beat + step * 0.5 + (weak ? 0.026 : 0), weak ? 0.11 : 0.18, weak ? 0.38 : -0.21, high && step === 7);
    }
  }
  const phrases = [
    [[0.73, 76, 0.58], [1.73, 80, 0.52], [2.50, 78, 1.12], [4.24, 73, 0.82], [5.54, 76, 0.55], [6.23, 73, 1.04]],
    [[0.48, 74, 0.63], [1.52, 78, 0.65], [2.52, 81, 1.18], [4.28, 80, 0.43], [5.27, 78, 0.43], [6.13, 76, 1.28]],
    [[0.73, 76, 0.66], [1.74, 80, 0.61], [2.75, 85, 0.98], [4.50, 83, 0.48], [5.28, 80, 0.4], [6.26, 78, 1.29]],
    [[0.46, 74, 0.49], [1.16, 76, 0.51], [1.99, 73, 1.46], [4.59, 71, 0.54], [5.51, 73, 0.61], [6.51, 76, 0.88]],
  ];
  for (const [section, phrase] of phrases.entries()) {
    const base = [8, 24, 40, 56][section];
    for (const [at, note, length] of phrase) {
      key(mix, base + at, note, length, section === 2 ? 0.27 : 0.22, 0.22);
    }
  }
  return mix.output('MX_HorizonteLibre.wav', -16);
}

function altitude() {
  const mix = new Mix(52_087);
  const sections = [
    { root: 42, fifth: 49, chord: [54, 57, 61, 68] },
    { root: 42, fifth: 52, chord: [54, 57, 64, 69] },
    { root: 38, fifth: 45, chord: [54, 57, 61, 66] },
    { root: 40, fifth: 47, chord: [56, 59, 64, 71] },
  ];
  const progression = [0, 0, 1, 3, 0, 1, 2, 3, 2, 2, 1, 3, 0, 1, 2, 3];
  for (const [bar, chordId] of progression.entries()) {
    const beat = bar * beatsPerBar;
    const chord = sections[chordId];
    const sparse = bar >= 8 && bar < 10;
    const lift = bar >= 12;
    const isFill = bar % 4 === 3;
    pad(mix, beat, chord.chord, 3.63, sparse ? 0.10 : 0.065);
    for (const at of sparse ? [0, 2.75] : [0, 0.75, 1.75, 2.5, 3.25]) {
      const note = at === 1.75 || at === 3.25 ? chord.fifth : chord.root;
      bass(mix, beat + at, note, at === 0 ? 0.58 : 0.33, at === 0 ? 0.43 : 0.29);
    }
    const kicks = sparse ? [0] : (isFill ? [0, 0.75, 2.0, 3.5] : [0, 0.75, 2.5]);
    for (const at of kicks) kick(mix, beat + at, at === 0 ? 0.60 : 0.40, true);
    if (!sparse) snare(mix, beat + 1.026, 0.46, -0.13);
    snare(mix, beat + 3.024, sparse ? 0.35 : 0.55, 0.13);
    for (const at of sparse ? [0.5, 2.5] : [0, 0.53, 1.53, 1.76, 2, 2.52, 3.53]) {
      hat(mix, beat + at, at === 1.76 ? 0.08 : 0.19, at < 2 ? -0.36 : 0.29, lift && at === 3.53);
    }
    for (const [index, at] of [0.25, 1.49, 2.02, 2.76, 3.74].entries()) {
      if (sparse && index !== 1 && index !== 4) continue;
      tom(mix, beat + at, (index % 2 ? [47, 49, 52, 54] : [42, 45, 47, 49])[chordId],
        lift ? 0.31 : 0.25, index % 2 ? 0.46 : -0.43);
    }
    if (isFill) {
      tom(mix, beat + 3.51, 55, 0.26, -0.47);
      tom(mix, beat + 3.87, 50, 0.32, 0.44);
    }
    if (!sparse) {
      for (const [index, at] of [0.51, 1.265, 2.75, 3.26].entries()) {
        pluck(mix, beat + at, chord.chord[(index + (bar % 2)) % 4] + 12,
          lift ? 0.15 : 0.11, index % 2 ? 0.56 : -0.41, false);
      }
    }
  }
  const motifs = [
    [[0.00, 66, 0.48], [1.47, 69, 0.24], [1.78, 73, 0.79], [3.23, 71, 0.38], [4.75, 66, 0.68], [6.28, 64, 0.79]],
    [[0.26, 76, 0.48], [1.29, 73, 0.34], [2.01, 71, 0.83], [3.72, 69, 0.37], [4.24, 73, 0.71], [5.73, 68, 1.34]],
  ];
  for (const [base, motif] of [[8, 0], [24, 1], [40, 1], [48, 0], [56, 1]]) {
    for (const [at, note, length] of motifs[motif]) {
      key(mix, base + at, note, length, base >= 48 ? 0.28 : 0.21, 0.03);
      if (base >= 48 && length >= 0.70) key(mix, base + at + 0.05, note + 12, length, 0.082, -0.3);
    }
  }
  return mix.output('MX_PulsoDeAltura.wav', -14.5);
}

function inspect(file) {
  const pcm = readFileSync(new URL(file, import.meta.url));
  const frames = pcm.readUInt32LE(40) / pcm.readUInt16LE(32);
  if (pcm.toString('ascii', 0, 4) !== 'RIFF'
    || pcm.toString('ascii', 8, 16) !== 'WAVEfmt '
    || pcm.toString('ascii', 36, 40) !== 'data'
    || pcm.readUInt16LE(20) !== 1 || pcm.readUInt16LE(22) !== 2
    || pcm.readUInt32LE(24) !== sampleRate || pcm.readUInt16LE(34) !== 16
    || frames !== frameCount || pcm.length !== 44 + frames * 4) {
    throw new Error(`Cabecera WAV inesperada en ${file}`);
  }
  let peak = 0;
  let squareSum = 0;
  let sum = 0;
  let stereoDifference = 0;
  let firstWindowEnergy = 0;
  let lastWindowEnergy = 0;
  const sampleAt = (frame, channel) => pcm.readInt16LE(44 + frame * 4 + channel * 2);
  for (let frame = 0; frame < frames; frame++) {
    const left = sampleAt(frame, 0);
    const right = sampleAt(frame, 1);
    const energy = left * left + right * right;
    squareSum += energy;
    sum += left + right;
    peak = Math.max(peak, Math.abs(left), Math.abs(right));
    stereoDifference += Math.abs(left - right);
    if (frame < 2_400) firstWindowEnergy += energy;
    if (frame >= frames - 2_400) lastWindowEnergy += energy;
  }
  const seam = [0, 1].map((channel) => sampleAt(0, channel) - sampleAt(frames - 1, channel));
  let nearSeamPeak = 0;
  for (let offset = -240; offset <= 240; offset++) {
    const frame = (frames + offset) % frames;
    const prior = (frame + frames - 1) % frames;
    for (let channel = 0; channel < 2; channel++) {
      nearSeamPeak = Math.max(nearSeamPeak, Math.abs(sampleAt(frame, channel) - sampleAt(prior, channel)));
    }
  }
  const db = (value) => Math.round(20_00 * Math.log10(value / 32_768)) / 100;
  if (peak > 30_000 || Math.abs(sum / (frames * 2)) > 20
    || stereoDifference / frames < 100
    || Math.min(firstWindowEnergy, lastWindowEnergy) < 100_000_000
    || Math.max(...seam.map(Math.abs)) > nearSeamPeak * 0.75) {
    throw new Error(`La señal de ${file} no cumple los límites de mezcla o unión`);
  }
  return {
    file,
    bytes: pcm.length,
    pcmBits: 16,
    channels: 2,
    sampleRate,
    tempo,
    frames,
    durationSeconds: frames / sampleRate,
    peakDbFS: db(peak),
    rmsDbFS: db(Math.sqrt(squareSum / (frames * 2))),
    seamPcmDelta: { left: seam[0], right: seam[1], maxNearby: nearSeamPeak },
    sha256: createHash('sha256').update(pcm).digest('hex'),
  };
}

const filenames = ['MX_HorizonteLibre.wav', 'MX_PulsoDeAltura.wav'];
const results = process.argv.includes('--check') ? filenames.map(inspect) : [skyline(), altitude()];
if (!process.argv.includes('--check')) {
  const receiptPath = fileURLToPath(new URL('validacion.json', import.meta.url));
  writeFileSync(receiptPath, `${JSON.stringify(results, null, 2)}\n`);
}
console.log(JSON.stringify(results, null, 2));
