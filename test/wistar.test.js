'use strict';

// Encoder tests: node test/wistar.test.js

const assert = require('assert');
const w = require('../lib/wistar');

const hex = bytes => bytes.map(b => b.toString(16).padStart(2, '0')).join(' ');

// Example published by the reference project (WSRE1101N, type 0x00):
// address 0x5A3CFF, UP, counter 0x24.
assert.strictEqual(hex(w.buildFrame(w.CMD.UP, 0x5A3CFF, 0x24)), '4e 4e ce 14 72 b1 a4 4e');
assert.deepStrictEqual(w.parseFrame([0x4e, 0x4e, 0xce, 0x14, 0x72, 0xb1, 0xa4, 0x4e]), {
  x: 0x00, command: 0x80, address: 0x5A3CFF, counter: 0x24,
});

// WSRE901 format (type 0x01, address ending with 0x00). The formula was
// checked against real recorded frames; the address below is made up.
const f901 = w.buildFrame(w.CMD.DOWN, 0x2B4E00, 0x51, 0x01);
assert.strictEqual(f901[1], f901[0] ^ 0x01);
assert.deepStrictEqual(w.parseFrame(f901), {
  x: 0x01, command: 0x20, address: 0x2B4E00, counter: 0x51,
});
// A damaged frame is rejected.
assert.strictEqual(w.parseFrame([f901[0], f901[0], ...f901.slice(2)]), null);

assert.strictEqual(w.PROFILES.wsre901.counterStep, 1);
assert.strictEqual(w.PROFILES.wsre1101n.counterStep, -1);

// Encode / decode round trip for all types, commands and counters.
for (const x of [0x00, 0x01]) {
  for (const cmd of Object.values(w.CMD)) {
    for (let counter = 0; counter < 256; counter += 17) {
      const address = x ? 0x7E1200 : 0x7E12FF;
      assert.deepStrictEqual(w.parseFrame(w.buildFrame(cmd, address, counter, x)), {
        x, command: cmd, address, counter,
      });
    }
  }
}

// 65 bits, start bit set.
const bits = w.frameBits(w.buildFrame(w.CMD.STOP, 0x5A3CFF, 0x80));
assert.strictEqual(bits.length, 65);
assert.strictEqual(bits[0], 1);

// Homey radio limits: at most 256 units, silence of at most 32.767 ms.
const maxLowUs = units => {
  let run = 0; let max = 0;
  for (const v of units) { run = v ? 0 : run + 1; max = Math.max(max, run); }
  return max * 405;
};
for (const pairs of [0, 1, 30, w.MAX_PREAMBLE_PAIRS, 500]) {
  for (const trailing of [0, w.TRAILING_GAP_WORDS]) {
    if (pairs > 0 && trailing > 0) continue;
    for (const cmd of Object.values(w.CMD)) {
      for (let counter = 0; counter < 256; counter++) {
        const payload = w.buildPayload({
          command: cmd, address: 0x7E1200, counter, x: 1, preamblePairs: pairs, trailingGapWords: trailing,
        });
        const units = w.toUnits(payload);
        assert.ok(units.length <= w.MAX_UNITS, `too many units: ${units.length}`);
        assert.ok(maxLowUs(units) <= 32767, `silence too long: ${maxLowUs(units)} µs`);
        assert.ok(payload.length >= 65 && payload.length <= 130, `length ${payload.length}`);
      }
    }
  }
}

// Preamble: ends with carrier, followed by 10 units of silence (4.05 ms).
const p = w.toUnits(w.buildPayload({ command: w.CMD.UP, address: 0x5A3CFF, counter: 0x24 }));
const start = w.MAX_PREAMBLE_PAIRS * 2 - 2;
assert.deepStrictEqual(p.slice(start, start + 12), [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);

// Random addresses per profile.
for (let i = 0; i < 1000; i++) {
  const a = w.randomAddress([], 'wsre1101n');
  assert.ok(w.isValidAddress(a, 'wsre1101n') && (a & 0xFF) === 0xFF);
  const b = w.randomAddress([], 'wsre901');
  assert.ok(w.isValidAddress(b, 'wsre901') && (b & 0xFF) === 0x00);
}

console.log('Wistar encoder: all tests passed');
