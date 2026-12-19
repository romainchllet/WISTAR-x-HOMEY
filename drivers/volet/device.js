'use strict';

const Homey = require('homey');
const wistar = require('../../lib/wistar');

const LABELS = {
  0x80: 'UP', 0x40: 'STOP', 0x20: 'DOWN', 0xA0: 'UP+DOWN',
};

// Delay between the start of a transmission and the end of its first frame,
// when the motor reacts (radio setup + wake-up + frame). It is the same for
// starting and stopping, so it cancels out in position maths; it is only
// used to timestamp the movement.
const RADIO_REACTION_MS = 300;

// Margin added to a full travel before declaring the shutter arrived.
const END_MARGIN_MS = 1500;

// Default travel times, measured on a large patio door shutter.
// Each user should time their own shutter once.
const DEFAULT_TRAVEL_UP_S = 22.6;
const DEFAULT_TRAVEL_DOWN_S = 20.9;

// Below this gap (fraction of the travel), the shutter does not move.
const MIN_STEP = 0.03;

const clamp01 = v => Math.min(1, Math.max(0, v));

class WistarDevice extends Homey.Device {

  async onInit() {
    // Devices without a stored profile use the WSRE1101N format.
    this.profileName = this.getStoreValue('profile') || 'wsre1101n';
    this.profile = wistar.profileOf(this.profileName);
    this.motion = null;

    for (const cap of ['windowcoverings_set', 'wistar_diag']) {
      if (!this.hasCapability(cap)) {
        await this.addCapability(cap).catch(err => this.error(`Cannot add ${cap}`, err));
      }
    }

    const address = this.getStoreValue('address');
    if (!wistar.isValidAddress(address, this.profileName)) {
      await this.setUnavailable(this.homey.__('device.invalid_address'));
      return;
    }

    if (typeof this.getStoreValue('position') !== 'number') {
      // No known position yet: start from the last command received.
      const state = this.getCapabilityValue('windowcoverings_state');
      await this.setStoreValue('position', state === 'up' ? 1 : state === 'down' ? 0 : 0.5);
    }
    await this.setCapabilityValue('windowcoverings_set', this.getStoreValue('position')).catch(this.error);

    this.registerCapabilityListener('windowcoverings_state', async value => {
      if (value === 'up') return this.moveToEnd('up');
      if (value === 'down') return this.moveToEnd('down');
      if (value === 'idle') return this.stopMotion();
      throw new Error(`Unknown state: ${value}`);
    });

    this.registerCapabilityListener('windowcoverings_set', async value => this.moveTo(value));

    this.log(`Shutter ready, profile ${this.profileName}, address ${wistar.formatHex(address, 6)}`);
  }

  setting(id, fallback) {
    const value = Number(this.getSetting(id));
    return Number.isFinite(value) ? value : fallback;
  }

  travelMs(dir) {
    const seconds = dir === 'up' ? this.setting('travel_up_s', DEFAULT_TRAVEL_UP_S) : this.setting('travel_down_s', DEFAULT_TRAVEL_DOWN_S);
    return Math.max(1, seconds) * 1000;
  }

  radioSettings() {
    return {
      profile: this.profile,
      address: this.getStoreValue('address'),
      preamblePairs: this.setting('preamble_pairs', wistar.MAX_PREAMBLE_PAIRS),
      frames: this.setting('repetitions', this.profile.framesMove),
      preambleEachFrame: this.getSetting('preamble_each_frame') !== false,
    };
  }

  /** Frames per command: long press to move, short press for Stop. */
  framesFor(command, long) {
    if (long) return this.profile.framesLongPress;
    if (command === wistar.CMD.UP || command === wistar.CMD.DOWN) {
      return this.setting('repetitions', this.profile.framesMove);
    }
    return this.setting('stop_frames', this.profile.framesStop);
  }

  // ---------------------------------------------------------------------
  // Time-based position (the motor never reports anything back)
  // ---------------------------------------------------------------------

  /** Estimated position at time t for a given motion (1 = open, 0 = closed). */
  estimate(m, t) {
    if (!m || m.motorStartAt === null) return m ? m.fromPos : this.getStoreValue('position');
    const ran = Math.max(0, t - m.motorStartAt);
    const delta = ran / this.travelMs(m.dir);
    return clamp01(m.fromPos + (m.dir === 'up' ? delta : -delta));
  }

  positionAt(t = Date.now()) {
    return this.estimate(this.motion, t);
  }

  clearTimers() {
    if (!this.motion) return;
    this.homey.clearTimeout(this.motion.endTimer);
    this.homey.clearTimeout(this.motion.stopTimer);
  }

  async settle(position) {
    this.clearTimers();
    this.motion = null;
    const p = clamp01(position);
    await this.setStoreValue('position', p);
    await this.setCapabilityValue('windowcoverings_set', Math.round(p * 100) / 100).catch(this.error);
    await this.setCapabilityValue('windowcoverings_state', 'idle').catch(this.error);
    await this.diag(`${this.lastTxDiag ? `${this.lastTxDiag} | ` : ''}position ${Math.round(p * 100)} %`);
  }

  /**
   * Starts a movement. stopAfterMs = wanted movement time, or null to go
   * all the way to the end stop.
   */
  async startMove(dir, stopAfterMs = null) {
    const previous = this.motion;
    this.clearTimers();
    const motion = {
      dir, fromPos: this.positionAt(), motorStartAt: null, endTimer: null, stopTimer: null,
    };
    this.motion = motion;
    await this.setCapabilityValue('windowcoverings_state', dir).catch(this.error);

    const command = dir === 'up' ? wistar.CMD.UP : wistar.CMD.DOWN;
    await this.sendCommand(command, {
      onStart: startedAt => {
        if (this.motion !== motion) return;
        motion.motorStartAt = startedAt + RADIO_REACTION_MS;
        // If the shutter was already moving, it kept going until this new command took effect.
        if (previous) motion.fromPos = this.estimate(previous, motion.motorStartAt);
        const target = dir === 'up' ? 1 : 0;
        const fullMs = Math.abs(target - motion.fromPos) * this.travelMs(dir);
        if (stopAfterMs !== null && stopAfterMs < fullMs) {
          // STOP takes as long as the start to act, so it is sent exactly
          // after the wanted time. If it has to wait for the current press to
          // end, the real position is recomputed when it is sent.
          motion.stopTimer = this.homey.setTimeout(() => {
            if (this.motion === motion) this.stopMotion().catch(this.error);
          }, stopAfterMs);
        } else {
          motion.endTimer = this.homey.setTimeout(() => {
            if (this.motion === motion) this.settle(target).catch(this.error);
          }, RADIO_REACTION_MS + fullMs + END_MARGIN_MS);
        }
      },
    });
  }

  async moveToEnd(dir) {
    await this.startMove(dir, null);
  }

  async moveTo(value) {
    const target = clamp01(Number(value));
    if (target >= 0.99) return this.moveToEnd('up');
    if (target <= 0.01) return this.moveToEnd('down');
    if (this.motion) await this.stopMotion();
    const current = this.positionAt();
    const diff = target - current;
    if (Math.abs(diff) < MIN_STEP) {
      await this.settle(current);
      return undefined;
    }
    const dir = diff > 0 ? 'up' : 'down';
    return this.startMove(dir, Math.abs(diff) * this.travelMs(dir));
  }

  async stopMotion() {
    const motion = this.motion;
    this.clearTimers();
    let stopAt = null;
    await this.sendCommand(wistar.CMD.STOP, {
      onStart: startedAt => { stopAt = startedAt + RADIO_REACTION_MS; },
    });
    if (this.motion !== motion) return; // another command arrived in the meantime
    await this.settle(this.positionAt(stopAt ?? Date.now()));
  }

  // ---------------------------------------------------------------------
  // Radio
  // ---------------------------------------------------------------------

  /** Takes the current counter value and stores the next one. */
  async takeCounter() {
    const counter = this.getStoreValue('counter') & 0xFF;
    await this.setStoreValue('counter', (counter + this.profile.counterStep) & 0xFF);
    return counter;
  }

  async sendCommand(command, { long = false, onStart } = {}) {
    const radio = this.radioSettings();
    radio.frames = this.framesFor(command, long);
    const counter = await this.takeCounter();
    const label = LABELS[command] || command;
    try {
      const stats = await this.homey.app.transmit({
        ...radio, command, counter, onStart,
      });
      this.lastTxDiag = `${label} ctr ${wistar.formatHex(counter, 2)} | ${radio.frames} frames`
        + ` | queued ${stats.waitMs} ms | tx ${stats.txMs.join('/')} ms | total ${stats.totalMs} ms`;
      await this.diag(this.lastTxDiag);
    } catch (err) {
      await this.diag(`${label} ctr ${wistar.formatHex(counter, 2)} | ERROR ${err.message}`);
      throw err;
    } finally {
      await this.updateCounterLabel();
    }
  }

  async sendPairSequence() {
    const counter = this.getStoreValue('counter') & 0xFF;
    const step = this.profile.counterStep;
    // Both values used (c and c + step) are reserved before sending.
    await this.setStoreValue('counter', (counter + 2 * step) & 0xFF);
    await this.homey.app.pairSequence({ ...this.radioSettings(), counter });
    await this.updateCounterLabel();
    await this.diag(`Pairing sent, ctr ${wistar.formatHex(counter, 2)}`);
  }

  async diag(text) {
    const time = new Date().toLocaleTimeString('en-GB', { timeZone: this.homey.clock.getTimezone() });
    this.log(text);
    if (this.hasCapability('wistar_diag')) {
      await this.setCapabilityValue('wistar_diag', `${time} ${text}`).catch(err => this.error(err));
    }
  }

  async updateCounterLabel() {
    await this.setSettings({
      counter: wistar.formatHex(this.getStoreValue('counter'), 2),
    }).catch(err => this.error('Cannot update the displayed counter', err));
  }

  async onDeleted() {
    this.clearTimers();
  }

}

module.exports = WistarDevice;
