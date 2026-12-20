/**
 * relaySettings.test.ts — the multi-device pairing store (laptop + PC paired at once).
 *
 * The thing worth protecting here is the migration: before this, a pairing lived as a single
 * object under `rivly-relay-pairing`, and pairing a second desktop overwrote it. Users on that
 * old key must come out the other side still paired, so that path is asserted directly rather
 * than through the UI.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import {
  readStore,
  activeDevice,
  addDevice,
  removeDevice,
  setActiveDevice,
  deviceLabel,
  EMPTY_STORE,
  type PairedDevice,
} from '@/lib/relaySettings';

const LEGACY_KEY = 'rivly-relay-pairing';
const KEY = 'rivly-relay-devices';

const laptop: PairedDevice = { workerUrl: 'https://w.example.com', deviceId: 'abcd1234', secret: 's1', label: 'Laptop' };
const pc: PairedDevice = { workerUrl: 'https://w.example.com', deviceId: 'wxyz9876', secret: 's2' };

describe('relaySettings store', () => {
  beforeEach(() => localStorage.clear());

  it('returns an empty store when nothing was ever paired', () => {
    expect(readStore()).toEqual(EMPTY_STORE);
    expect(activeDevice(EMPTY_STORE)).toBeNull();
  });

  it('migrates a legacy single-object pairing into the list as the active device', () => {
    localStorage.setItem(LEGACY_KEY, JSON.stringify({ workerUrl: 'https://w.example.com/', deviceId: 'abcd1234', secret: 's1' }));
    const store = readStore();
    expect(store.devices).toHaveLength(1);
    // Trailing slash normalized, same as the old readSettings did.
    expect(store.devices[0]).toEqual({ workerUrl: 'https://w.example.com', deviceId: 'abcd1234', secret: 's1' });
    expect(activeDevice(store)?.deviceId).toBe('abcd1234');
    // Persisted under the new key, and the old copy only dropped once that succeeded.
    expect(JSON.parse(localStorage.getItem(KEY)!).devices).toHaveLength(1);
    expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
  });

  it('ignores a legacy row missing one of the three required values', () => {
    localStorage.setItem(LEGACY_KEY, JSON.stringify({ workerUrl: 'https://w.example.com', deviceId: 'abcd1234' }));
    expect(readStore()).toEqual(EMPTY_STORE);
  });

  it('round-trips a multi-device store and survives corrupt json', () => {
    const store = addDevice(addDevice(EMPTY_STORE, laptop), pc);
    localStorage.setItem(KEY, JSON.stringify(store));
    expect(readStore()).toEqual(store);
    localStorage.setItem(KEY, '{not json');
    expect(readStore()).toEqual(EMPTY_STORE);
  });

  it('adds a second desktop without dropping the first, and makes it active', () => {
    const store = addDevice(addDevice(EMPTY_STORE, laptop), pc);
    expect(store.devices.map((d) => d.deviceId)).toEqual(['abcd1234', 'wxyz9876']);
    expect(activeDevice(store)).toEqual(pc);
  });

  it('re-pairing the same device id replaces its secret instead of duplicating the row', () => {
    const store = addDevice(addDevice(EMPTY_STORE, laptop), { ...laptop, secret: 'rotated' });
    expect(store.devices).toHaveLength(1);
    expect(store.devices[0].secret).toBe('rotated');
  });

  it('switches the active device, and refuses an id that is not paired', () => {
    const store = addDevice(addDevice(EMPTY_STORE, laptop), pc);
    expect(activeDevice(setActiveDevice(store, 'abcd1234'))).toEqual(laptop);
    expect(setActiveDevice(store, 'nope')).toBe(store);
  });

  it('removing the active device falls back to a remaining one, not to unpaired', () => {
    const store = addDevice(addDevice(EMPTY_STORE, laptop), pc); // pc is active
    const after = removeDevice(store, 'wxyz9876');
    expect(after.devices).toHaveLength(1);
    expect(activeDevice(after)).toEqual(laptop);
    expect(activeDevice(removeDevice(after, 'abcd1234'))).toBeNull();
  });

  it('removing an inactive device leaves the active one alone', () => {
    const store = setActiveDevice(addDevice(addDevice(EMPTY_STORE, laptop), pc), 'abcd1234');
    expect(activeDevice(removeDevice(store, 'wxyz9876'))).toEqual(laptop);
  });

  it('falls back to the first device when activeDeviceId points at something gone', () => {
    expect(activeDevice({ devices: [laptop], activeDeviceId: 'stale' })).toEqual(laptop);
  });

  it('labels a device by its own name, or a short form of its id', () => {
    expect(deviceLabel(laptop)).toBe('Laptop');
    expect(deviceLabel(pc)).toBe('Desktop ••9876');
  });
});
