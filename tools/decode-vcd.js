#!/usr/bin/env node
'use strict';

/**
 * Decodes a 433 MHz recording made with the Homey developer tools
 * (tools.developer.homey.app/tools/signals, .vcd file) and prints the Wistar
 * frames found: remote type, command, address, counter.
 *
 * Usage: node tools/decode-vcd.js recording.vcd
 *
 * Tip: record several SHORT presses on different buttons (DOWN, then STOP,
 * then UP) to see which way the counter goes.
 *
 * Warning: the address printed is the one of YOUR remote. Do not post it
 * as is on a forum.
 */

const fs = require('fs');
const path = require('path');
const w = require(path.join(__dirname, '..', 'lib', 'wistar'));

const UNIT_US = 402;
const SPLIT_US = 2000;   // a longer silence splits two segments
const GLITCH_US = 30;    // recorder glitches, ignored
const NAMES = { 0x80: 'UP', 0x40: 'STOP', 0x20: 'DOWN', 0xA0: 'UP+DOWN' };

const file = process.argv[2];
if (!file) {
  console.error('Usage: node tools/decode-vcd.js recording.vcd');
  process.exit(1);
}

// Edges of the VCD file
const events = [];
let t = null;
for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
  if (line.startsWith('#')) t = Number(line.slice(1));
  else if ((line === '1!' || line === '0!') && t !== null) events.push(t);
}

// Segments: durations in units, split by long silences.
// The recorder sometimes loses the polarity after a long silence: only the
// durations are trusted and both polarities are tried when decoding.
const segments = [];
let current = [];
let segStart = null;
for (let i = 0; i + 1 < events.length; i++) {
  const d = events[i + 1] - events[i];
  if (d > SPLIT_US) {
    if (current.length) segments.push({ at: segStart, units: current });
    current = [];
    segStart = null;
  } else if (d >= GLITCH_US) {
    if (segStart === null) segStart = events[i];
    current.push(Math.max(1, Math.round(d / UNIT_US)));
  }
}
if (current.length) segments.push({ at: segStart, units: current });

function framesIn(runLengths) {
  const found = [];
  for (const startLevel of [1, 0]) {
    const u = [];
    let level = startLevel;
    for (const n of runLengths) {
      for (let k = 0; k < n; k++) u.push(level);
      level ^= 1;
    }
    for (let s = 0; s + 130 <= u.length;) {
      let ok = u[s] === 1 && u[s + 1] === 0;
      const bits = [];
      for (let i = 0; ok && i < 130; i += 2) {
        if (u[s + i] === u[s + i + 1]) ok = false;
        else bits.push(u[s + i]);
      }
      if (ok) {
        const o = [];
        for (let b = 0; b < 8; b++) o.push(parseInt(bits.slice(1 + b * 8, 9 + b * 8).join(''), 2));
        const parsed = w.parseFrame(o);
        // A run of zeros (end of a preamble) passes the check: skip it.
        if (parsed && parsed.command !== 0 && parsed.address !== 0) {
          found.push({ ...parsed, raw: o });
          s += 130;
          continue;
        }
      }
      s += 1;
    }
    if (found.length) break;
  }
  return found;
}

const all = [];
for (const seg of segments) {
  const preamble = seg.units.length > 300 && seg.units.slice(0, 50).every(n => n === 1);
  const frames = framesIn(seg.units);
  const ms = ((seg.at - events[0]) / 1000).toFixed(1).padStart(8);
  if (preamble && !frames.length) {
    console.log(`${ms} ms  preamble (start of a press)`);
  } else if (frames.length) {
    for (const f of frames) {
      all.push(f);
      console.log(`${ms} ms  ${(NAMES[f.command] || w.formatHex(f.command, 2)).padEnd(8)}`
        + ` type ${w.formatHex(f.x, 2)}  address ${w.formatHex(f.address, 6)}`
        + `  counter ${w.formatHex(f.counter, 2)}  [${f.raw.map(b => b.toString(16).padStart(2, '0')).join(' ')}]`);
    }
  }
}

if (!all.length) {
  console.log('\nNo valid Wistar frame found. Bring the remote closer to Homey and try again.');
  process.exit(0);
}

// Summary
const presses = [];
for (const f of all) {
  const last = presses[presses.length - 1];
  if (last && last.counter === f.counter && last.command === f.command) last.frames += 1;
  else presses.push({ command: f.command, counter: f.counter, frames: 1 });
}
console.log('\nSummary');
console.log(`  Remote type: ${[...new Set(all.map(f => w.formatHex(f.x, 2)))].join(', ')}`
  + ' (0x00 = WSRE1101N profile, 0x01 = WSRE901 profile)');
console.log(`  Last address byte: ${[...new Set(all.map(f => w.formatHex(f.address & 0xFF, 2)))].join(', ')}`);
for (const pr of presses) {
  console.log(`  Press ${(NAMES[pr.command] || w.formatHex(pr.command, 2)).padEnd(8)} counter ${w.formatHex(pr.counter, 2)}, ${pr.frames} frame(s) decoded`);
}
if (presses.length > 1) {
  const steps = presses.slice(1).map((pr, i) => ((pr.counter - presses[i].counter + 256) % 256));
  const up = steps.every(s => s > 0 && s < 128);
  const down = steps.every(s => s > 128);
  console.log(`  Counter direction: ${up ? 'UP (+1 per press)' : down ? 'DOWN (-1 per press)' : 'unknown'}`);
}
