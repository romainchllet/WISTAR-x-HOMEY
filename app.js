'use strict';

const Homey = require('homey');
const wistar = require('./lib/wistar');

const PAIR_GAP_MS = 1500; // gap UP+DOWN -> STOP, like a human press

class WistarApp extends Homey.App {

  async onInit() {
    this.signal = this.homey.rf.getSignal433('wistar');
    this.slowSignal = this.homey.rf.getSignal433('wistar_slow');
    this.queue = Promise.resolve();
    this.log('Wistar Shutters ready');
  }

  sleep(ms) {
    return new Promise(resolve => this.homey.setTimeout(resolve, ms));
  }

  /**
   * Sends one press. Transmissions go through a queue so they never overlap
   * (two shutters commanded at the same time, for example).
   *
   * WSRE901 profile, wake-up before every frame (default): every frame is
   * preceded by the short wake-up signal, frames chained by the radio.
   * WSRE901 profile, single wake-up: wake-up + first frame, then bare frames.
   * WSRE1101N profile: wake-up + frame repeated, 6.19 ms apart.
   */
  transmit({
    command, address, counter, profile, preamblePairs, frames, preambleEachFrame = false, onStart,
  }) {
    const requestedAt = Date.now();
    const run = async () => {
      const startedAt = Date.now();
      // Tell the caller when the transmission really starts (after queuing).
      if (onStart) {
        try { onStart(startedAt); } catch (err) { this.error(err); }
      }
      const stats = { waitMs: startedAt - requestedAt, txMs: [], totalMs: 0 };
      const { x } = profile;
      const timedTx = async (signal, payload, repetitions) => {
        const t = Date.now();
        await signal.tx(payload, { repetitions });
        stats.txMs.push(Date.now() - t);
      };
      this.log(
        `TX cmd=${wistar.formatHex(command, 2)} type=${wistar.formatHex(x, 2)}`
        + ` address=${wistar.formatHex(address, 6)} counter=${wistar.formatHex(counter, 2)}`
        + ` wake-up=${preamblePairs}${preambleEachFrame ? ' (every frame)' : ''} frames=${frames}`,
      );
      if (profile.slow && preambleEachFrame) {
        // Homey's radio cannot leave more than 32.7 ms of silence between two
        // frames, and the motor only seems to recognise a frame after a
        // wake-up signal or a long silence.
        await timedTx(this.slowSignal, wistar.buildPayload({
          command, address, counter, x, preamblePairs: Math.max(preamblePairs, 1),
        }), frames);
      } else if (profile.slow) {
        let remaining = frames;
        if (preamblePairs > 0) {
          await timedTx(this.signal, wistar.buildPayload({
            command, address, counter, x, preamblePairs,
          }), 1);
          remaining -= 1;
        }
        if (remaining > 0) {
          await timedTx(this.slowSignal, wistar.buildPayload({
            command, address, counter, x, preamblePairs: 0, trailingGapWords: wistar.TRAILING_GAP_WORDS,
          }), remaining);
        }
      } else {
        await timedTx(this.signal, wistar.buildPayload({
          command, address, counter, x, preamblePairs,
        }), frames);
      }
      stats.totalMs = Date.now() - startedAt;
      this.log(`TX done: queued ${stats.waitMs} ms, tx ${stats.txMs.join('/')} ms, total ${stats.totalMs} ms`);
      return stats;
    };
    const job = this.queue.then(run, run);
    this.queue = job.catch(() => {});
    return job;
  }

  /**
   * "New remote" sequence of the copy pairing method:
   * UP+DOWN with counter c, then STOP with the next counter 1.5 s later.
   * Returns the counter value to use next.
   */
  async pairSequence({ counter, profile, ...radio }) {
    const step = profile.counterStep;
    await this.transmit({
      ...radio, profile, command: wistar.CMD.PAIR, counter, frames: profile.framesPerPress,
    });
    await this.sleep(PAIR_GAP_MS);
    const next = (counter + step) & 0xFF;
    await this.transmit({
      ...radio, profile, command: wistar.CMD.STOP, counter: next, frames: profile.framesPerPress,
    });
    return (next + step) & 0xFF;
  }

}

module.exports = WistarApp;
