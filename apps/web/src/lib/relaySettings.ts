/**
 * Phone/web-side pairing info for the Cloudflare-native desktop relay (see
 * worker/src/routes/relay.ts, F:\Personal Assistant\app\backend\desktop_relay.py). The desktop
 * agent generates the device secret (via its own /desktop-relay/pair call) and the user pastes
 * the three values it returns — worker URL, device id, secret — in here once. Persisted to
 * localStorage per device/browser; there is deliberately no cross-device sync of this value
 * (pasting it IS the sync step, same as pairing a Bluetooth device).
 *
 * A user can have several desktops paired at once (laptop + desktop — the Worker's
 * desktop_devices table has never limited a user to one row), so this module stores the whole
 * list plus which entry is "active" under a single key. Pairings written by the older
 * single-object format (`rivly-relay-pairing`) are migrated into the list on first read.
 */
import { useCallback, useEffect, useState } from 'react';

export interface RelaySettings {
  workerUrl: string;
  deviceId: string;
  secret: string;
}

/** A stored pairing. `label` is whatever the desktop called itself when pairing (optional —
 * nothing in the manual paste form collects one), see deviceLabel() for the display fallback. */
export interface PairedDevice extends RelaySettings {
  label?: string;
}

export interface RelayDeviceStore {
  devices: PairedDevice[];
  /** May point at a device that is no longer in the list; activeDevice() falls back to the first. */
  activeDeviceId: string | null;
}

const STORAGE_KEY = 'rivly-relay-devices';
const LEGACY_STORAGE_KEY = 'rivly-relay-pairing';

export const EMPTY_STORE: RelayDeviceStore = { devices: [], activeDeviceId: null };

/** Accepts anything shaped like a pairing (hash payload, legacy localStorage row, pasted form) and
 * returns a normalized device, or null when one of the three required values is missing. */
function normalize(raw: unknown): PairedDevice | null {
  const d = raw as Partial<PairedDevice> | null | undefined;
  if (!d || !d.workerUrl || !d.deviceId || !d.secret) return null;
  const device: PairedDevice = {
    workerUrl: String(d.workerUrl).replace(/\/$/, ''),
    deviceId: String(d.deviceId),
    secret: String(d.secret),
  };
  if (d.label) device.label = String(d.label);
  return device;
}

/** One-tap pairing: the desktop's pair page (QR/link) puts the three values in the URL fragment
 * (`#pair=<base64url JSON>`) — fragments never leave the browser. Returns the decoded settings and
 * strips the fragment from the address bar so the secret doesn't linger in history/screenshots. */
export function consumePairingFromHash(): PairedDevice | null {
  try {
    const match = window.location.hash.match(/^#pair=([A-Za-z0-9_-]+)$/);
    if (!match) return null;
    const padded = match[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
    const device = normalize(JSON.parse(json));
    if (!device) return null;
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    return device;
  } catch {
    return null;
  }
}

function writeStore(store: RelayDeviceStore): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    return true;
  } catch {
    return false; /* storage unavailable — pairing just won't persist this session */
  }
}

/** Reads the device list, migrating a legacy single-object pairing into it on the way. */
export function readStore(): RelayDeviceStore {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<RelayDeviceStore>;
      const devices = Array.isArray(parsed.devices)
        ? (parsed.devices.map(normalize).filter(Boolean) as PairedDevice[])
        : [];
      return { devices, activeDeviceId: parsed.activeDeviceId ? String(parsed.activeDeviceId) : null };
    }
    const legacy = normalize(JSON.parse(localStorage.getItem(LEGACY_STORAGE_KEY) || 'null'));
    if (!legacy) return EMPTY_STORE;
    const migrated: RelayDeviceStore = { devices: [legacy], activeDeviceId: legacy.deviceId };
    // Only drop the old copy once the new one is safely written, so a failed write can't lose it.
    if (writeStore(migrated)) localStorage.removeItem(LEGACY_STORAGE_KEY);
    return migrated;
  } catch {
    return EMPTY_STORE;
  }
}

export function activeDevice(store: RelayDeviceStore): PairedDevice | null {
  return store.devices.find((d) => d.deviceId === store.activeDeviceId) ?? store.devices[0] ?? null;
}

/** Adds (or re-pairs, by device id) a device and makes it active. */
export function addDevice(store: RelayDeviceStore, device: PairedDevice): RelayDeviceStore {
  return {
    devices: [...store.devices.filter((d) => d.deviceId !== device.deviceId), device],
    activeDeviceId: device.deviceId,
  };
}

export function removeDevice(store: RelayDeviceStore, deviceId: string): RelayDeviceStore {
  const devices = store.devices.filter((d) => d.deviceId !== deviceId);
  return { devices, activeDeviceId: store.activeDeviceId === deviceId ? (devices[0]?.deviceId ?? null) : store.activeDeviceId };
}

export function setActiveDevice(store: RelayDeviceStore, deviceId: string): RelayDeviceStore {
  if (!store.devices.some((d) => d.deviceId === deviceId)) return store;
  return { ...store, activeDeviceId: deviceId };
}

/** Display name for a device: its label, or a short form of its id when it never had one. */
export function deviceLabel(device: PairedDevice): string {
  return device.label || `Desktop ••${device.deviceId.slice(-4)}`;
}

export interface RelayDevices {
  devices: PairedDevice[];
  /** The pairing every relay call should use. Null until loaded / when nothing is paired. */
  active: PairedDevice | null;
  add: (device: PairedDevice) => void;
  remove: (deviceId: string) => void;
  setActive: (deviceId: string) => void;
}

export function useRelayDevices(): RelayDevices {
  const [store, setStore] = useState<RelayDeviceStore>(EMPTY_STORE);

  useEffect(() => {
    const fromLink = consumePairingFromHash();
    const loaded = readStore();
    // A pairing link adds a desktop to the list and takes over as active — it never replaces the rest.
    const next = fromLink ? addDevice(loaded, fromLink) : loaded;
    if (fromLink) writeStore(next);
    setStore(next);
  }, []);

  const apply = useCallback((next: RelayDeviceStore) => {
    setStore(next);
    writeStore(next);
  }, []);

  return {
    devices: store.devices,
    active: activeDevice(store),
    add: (device) => apply(addDevice(store, device)),
    remove: (deviceId) => apply(removeDevice(store, deviceId)),
    setActive: (deviceId) => apply(setActiveDevice(store, deviceId)),
  };
}
