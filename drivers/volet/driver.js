'use strict';

const Homey = require('homey');
const wistar = require('../../lib/wistar');

const INITIAL_COUNTER = 0x80;
const DEFAULT_PROFILE = 'wsre901';

class WistarDriver extends Homey.Driver {

  async onInit() {
    this.homey.flow.getActionCard('send_pair_sequence')
      .registerRunListener(async ({ device }) => device.sendPairSequence());

    this.homey.flow.getActionCard('favorite_position')
      .registerRunListener(async ({ device }) => device.sendCommand(wistar.CMD.STOP, { long: true }));
  }

  usedAddresses() {
    return this.getDevices().map(device => device.getStoreValue('address'));
  }

  async onPair(session) {
    // The profile is chosen on the pairing screen; the address is drawn on
    // the first send and kept for the whole session.
    let profileName = DEFAULT_PROFILE;
    let address = null;
    let counter = INITIAL_COUNTER;
    let preamblePairs = wistar.MAX_PREAMBLE_PAIRS;

    session.setHandler('send_pair', async (data = {}) => {
      const wanted = wistar.PROFILES[data.profile] ? data.profile : DEFAULT_PROFILE;
      if (address === null || wanted !== profileName) {
        profileName = wanted;
        address = wistar.randomAddress(this.usedAddresses(), profileName);
        counter = INITIAL_COUNTER;
      }
      preamblePairs = clampPreamble(data.preamblePairs);
      const profile = wistar.profileOf(profileName);
      counter = await this.homey.app.pairSequence({
        profile, address, counter, preamblePairs,
      });
      return { address: wistar.formatHex(address, 6) };
    });

    session.setHandler('list_devices', async () => {
      if (address === null) return [];
      const profile = wistar.profileOf(profileName);
      const id = wistar.formatHex(address, 6);
      return [{
        name: this.homey.__('pair.default_name'),
        data: { id },
        store: {
          address, counter, profile: profileName, position: 1,
        },
        settings: {
          preamble_pairs: preamblePairs,
          repetitions: profile.framesMove,
          stop_frames: profile.framesStop,
          preamble_each_frame: true,
          travel_up_s: 22.6,
          travel_down_s: 20.9,
          profile: profileName.toUpperCase(),
          address: id,
          counter: wistar.formatHex(counter, 2),
        },
      }];
    });
  }

  async onRepair(session, device) {
    session.setHandler('send_pair', async (data = {}) => {
      const preamblePairs = clampPreamble(data.preamblePairs);
      await device.setSettings({ preamble_pairs: preamblePairs });
      await device.sendPairSequence();
      return { address: wistar.formatHex(device.getStoreValue('address'), 6) };
    });
  }

}

function clampPreamble(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return wistar.MAX_PREAMBLE_PAIRS;
  return Math.max(0, Math.min(wistar.MAX_PREAMBLE_PAIRS, Math.round(n)));
}

module.exports = WistarDriver;
