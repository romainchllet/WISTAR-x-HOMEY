'use strict';

/**
 * Wistar roller shutter remote protocol (433.92 MHz, OOK, Manchester).
 *
 * Based on the MIT project "wistar-volet-mqtt" by bricodx, which decoded a
 * WSRE1101N remote, and extended after recording a WSRE901 (Saray Roll)
 * remote with the Homey developer tools.
 *
 *   frame = 1 start bit (1) + 8 bytes o0..o7, most significant bit first
 *   o0 = o7 = K
 *   o1 = K ^ X
 *   o2 = K ^ C
 *   o3..o5 = K ^ A0..A2
 *   o6 = N ^ C
 *   K = CRC-8/SMBUS (poly 0x07, init 0x00) over [X, C, A0, A1, A2, o6]
 *
 *   X = remote type: 0x00 on the WSRE1101N (this gives back the exact
 *       formula of the reference project), 0x01 on the WSRE901
 *   C = command (UP 0x80, STOP 0x40, DOWN 0x20, UP+DOWN 0xA0 for pairing)
 *   A = 24-bit remote address (last byte 0xFF on WSRE1101N, 0x00 on WSRE901)
 *   N = 8-bit rolling counter, sent in clear: -1 per press on the WSRE1101N,
 *       +1 per press on the WSRE901
 *
 * Radio: bit 1 = carrier then silence, bit 0 = silence then carrier,
 * half symbol of about 405 µs.
 */

const CMD = Object.freeze({
  UP: 0x80,
  STOP: 0x40,
  DOWN: 0x20,
  PAIR: 0xA0, // UP + DOWN pressed together
});

// Words of the Homey signal definition (Manchester mode, 1 unit = 405 µs).
// Payload values are indexes into these words.
const WORD = Object.freeze({
  BIT0: 0, // [0, 1]: silence then carrier
  BIT1: 1, // [1, 0]: carrier then silence
  GAP: 2, // [0, 0, 0]: 3 units of silence
});

const WORD_UNITS = [[0, 1], [1, 0], [0, 0, 0]];

// Homey's radio refuses transmissions longer than 256 intervals.
// We count Manchester units, which is the safest assumption.
const MAX_UNITS = 256;
const FRAME_BITS = 65;
const FRAME_UNITS = FRAME_BITS * 2; // 130
const SILENCE_GAP_WORDS = 3; // 1 unit (end of the last "1") + 3 x 3 = 10 units = 4.05 ms
const MAX_PREAMBLE_PAIRS = Math.floor((MAX_UNITS - FRAME_UNITS - SILENCE_GAP_WORDS * 3) / 2); // 58

function crc8(bytes) {
  let c = 0x00;
  for (const byte of bytes) {
    c ^= byte & 0xFF;
    for (let b = 0; b < 8; b++) {
      c = (c & 0x80) ? ((c << 1) ^ 0x07) & 0xFF : (c << 1) & 0xFF;
    }
  }
  return c;
}

/** Builds the 8 bytes of a frame. x = remote type byte (see above). */
function buildFrame(command, address, counter, x = 0x00) {
  const a0 = (address >> 16) & 0xFF;
  const a1 = (address >> 8) & 0xFF;
  const a2 = address & 0xFF;
  const o6 = (counter ^ command) & 0xFF;
  const k = crc8([x & 0xFF, command, a0, a1, a2, o6]);
  return [k, k ^ x, k ^ command, a0 ^ k, a1 ^ k, a2 ^ k, o6, k].map(v => v & 0xFF);
}

/** Decodes a frame (8 bytes); returns null if the check fails. */
function parseFrame(o) {
  const k = o[0];
  if (o[7] !== k) return null;
  const x = o[1] ^ k;
  const command = o[2] ^ k;
  const a = [o[3] ^ k, o[4] ^ k, o[5] ^ k];
  if (crc8([x, command, ...a, o[6]]) !== k) return null;
  return {
    x, command, address: (a[0] << 16) | (a[1] << 8) | a[2], counter: o[6] ^ command,
  };
}

function frameBits(frame) {
  const bits = [1]; // start bit
  for (const byte of frame) {
    for (let i = 7; i >= 0; i--) bits.push((byte >> i) & 1);
  }
  return bits;
}

/**
 * Builds the payload for ONE transmission:
 * [short wake-up preamble + 4.05 ms silence] then the frame
 * [then optional trailing silence].
 * With preamblePairs = 0, only the frame is sent.
 */
function buildPayload({
  command, address, counter, x = 0x00, preamblePairs = MAX_PREAMBLE_PAIRS, trailingGapWords = 0,
}) {
  const pairs = Math.max(0, Math.min(MAX_PREAMBLE_PAIRS, Math.round(preamblePairs)));
  const payload = [];
  if (pairs > 0) {
    for (let i = 0; i < pairs; i++) payload.push(WORD.BIT1);
    for (let i = 0; i < SILENCE_GAP_WORDS; i++) payload.push(WORD.GAP);
  }
  for (const bit of frameBits(buildFrame(command, address, counter, x))) {
    payload.push(bit ? WORD.BIT1 : WORD.BIT0);
  }
  for (let i = 0; i < trailingGapWords; i++) payload.push(WORD.GAP);
  return payload;
}

/** Expands a payload into Manchester units (1 = carrier, 0 = silence). */
function toUnits(payload) {
  return payload.flatMap(word => WORD_UNITS[word]);
}

/** Number of real intervals (runs of identical units merged). */
function countRuns(units) {
  let runs = 0;
  let prev = null;
  for (const u of units) {
    if (u !== prev) runs++;
    prev = u;
  }
  return runs;
}

/**
 * Remote profiles.
 *
 * wsre901 (recorded on a Saray Roll WSRE901): counter goes UP by 1 per press,
 * a short press sends 8 frames at least 65 ms apart, the wake-up preamble is
 * only sent before the first frame. On the tested motor a short press only
 * makes a small step: Up and Down must mimic a long press to travel all the way.
 *
 * wsre1101n (reference project): counter goes DOWN, frames 6.19 ms apart.
 */
const PROFILES = Object.freeze({
  wsre901: {
    x: 0x01, addressLow: 0x00, counterStep: +1, slow: true,
    framesPerPress: 8, framesMove: 15, framesStop: 4, framesLongPress: 40,
  },
  wsre1101n: {
    x: 0x00, addressLow: 0xFF, counterStep: -1, slow: false,
    framesPerPress: 4, framesMove: 4, framesStop: 4, framesLongPress: 10,
  },
});

// Silence appended to each frame when the wake-up preamble is only sent once:
// 26 words of 3 units = 31.6 ms. Homey's radio cannot hold a silence longer
// than 32.767 ms, and in practice it drops trailing silence, so the gap between
// repeated frames is only the signal interval (32.7 ms). That is why the app
// sends the wake-up signal before every frame by default.
const TRAILING_GAP_WORDS = 26;

function profileOf(name) {
  return PROFILES[name] || PROFILES.wsre1101n;
}

function isValidAddress(address, profile = 'wsre1101n') {
  return Number.isInteger(address) && address > 0 && address <= 0xFFFFFF
    && (address & 0xFF) === profileOf(profile).addressLow;
}

/** Random 24-bit address, with the last byte the profile expects. */
function randomAddress(exclude = [], profile = 'wsre1101n') {
  const low = profileOf(profile).addressLow;
  let address;
  do {
    const high = 0x0100 + Math.floor(Math.random() * 0xFEFF); // avoids 0x00xx
    address = ((high & 0xFFFF) << 8) | low;
  } while (exclude.includes(address));
  return address;
}

function formatHex(value, digits) {
  return `0x${value.toString(16).toUpperCase().padStart(digits, '0')}`;
}

module.exports = {
  CMD,
  WORD,
  WORD_UNITS,
  MAX_UNITS,
  MAX_PREAMBLE_PAIRS,
  PROFILES,
  TRAILING_GAP_WORDS,
  profileOf,
  crc8,
  buildFrame,
  parseFrame,
  frameBits,
  buildPayload,
  toUnits,
  countRuns,
  isValidAddress,
  randomAddress,
  formatHex,
};
