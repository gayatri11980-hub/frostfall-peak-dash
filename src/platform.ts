import { ytPlayables } from './ytPlayables';

const memoryStore = new Map<string, unknown>();

const SAVE_DATA_KEY = 'frostfall_peak_dash_save_v1';
const BEST_DISTANCE_KEY = 'frostfall_best_distance';
const MUTED_KEY = 'frostfall_muted';
const HIGHEST_LEVEL_KEY = 'frostfall_highest_level';
const PENDING_FLARES_KEY = 'frostfall_pending_flares';

export interface PersistedRecords {
  bestDistance: number;
  muted: boolean;
  highestUnlockedLevel: number;
  pendingFlares: number;
}

interface CloudSavePayload {
  schemaVersion: 1;
  bestDistance: number;
  highestUnlockedLevel: number;
  pendingFlares: number;
}

let cachedSnapshot: PersistedRecords = {
  bestDistance: 0,
  muted: false,
  highestUnlockedLevel: 1,
  pendingFlares: 0,
};
let lastSavedSerialized = '';

function sanitizeInt(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

function readLocalFallback<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw !== null) {
      return JSON.parse(raw) as T;
    }
  } catch {
    // Sandboxed iframe — use in-memory fallback
  }
  return memoryStore.has(key) ? (memoryStore.get(key) as T) : fallback;
}

function writeLocalFallback(key: string, value: unknown): void {
  memoryStore.set(key, value);
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Sandboxed iframe — ignore
  }
}

function parseCloudPayload(raw: string | null): Partial<CloudSavePayload> | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    const obj = parsed as Record<string, unknown>;
    return {
      schemaVersion: 1,
      bestDistance: sanitizeInt(obj.bestDistance, 0),
      highestUnlockedLevel: sanitizeInt(obj.highestUnlockedLevel, 1),
      pendingFlares: sanitizeInt(obj.pendingFlares, 0, 3),
    };
  } catch {
    return null;
  }
}

function buildCloudPayload(rec: PersistedRecords): CloudSavePayload {
  // Never store language or YouTube system audio state in cloud save.
  return {
    schemaVersion: 1,
    bestDistance: sanitizeInt(rec.bestDistance, 0),
    highestUnlockedLevel: sanitizeInt(rec.highestUnlockedLevel, 1),
    pendingFlares: sanitizeInt(rec.pendingFlares, 0, 3),
  };
}

function flushRecords(rec: PersistedRecords, force = false): Promise<void> {
  const payload = buildCloudPayload(rec);
  const serialized = JSON.stringify(payload);
  cachedSnapshot = {
    bestDistance: payload.bestDistance,
    muted: Boolean(rec.muted),
    highestUnlockedLevel: payload.highestUnlockedLevel,
    pendingFlares: payload.pendingFlares,
  };

  if (ytPlayables.isInPlayablesEnv()) {
    if (!force && serialized === lastSavedSerialized) {
      return Promise.resolve();
    }
    lastSavedSerialized = serialized;
    return ytPlayables.saveData(serialized).then((ok) => {
      if (!ok) {
        // Allow retry on the next save attempt if the SDK rejected this write.
        lastSavedSerialized = '';
      }
    });
  }

  writeLocalFallback(SAVE_DATA_KEY, payload);
  writeLocalFallback(BEST_DISTANCE_KEY, payload.bestDistance);
  writeLocalFallback(HIGHEST_LEVEL_KEY, payload.highestUnlockedLevel);
  writeLocalFallback(PENDING_FLARES_KEY, payload.pendingFlares);
  writeLocalFallback(MUTED_KEY, Boolean(rec.muted));
  lastSavedSerialized = serialized;
  return Promise.resolve();
}

export async function loadRecords(): Promise<PersistedRecords> {
  if (ytPlayables.isInPlayablesEnv()) {
    const raw = await ytPlayables.loadData(2500);
    const parsed = parseCloudPayload(raw);
    const result: PersistedRecords = {
      bestDistance: parsed?.bestDistance ?? 0,
      muted: !ytPlayables.isAudioEnabled(),
      highestUnlockedLevel: parsed?.highestUnlockedLevel ?? 1,
      pendingFlares: parsed?.pendingFlares ?? 0,
    };
    cachedSnapshot = { ...result };
    lastSavedSerialized = JSON.stringify(buildCloudPayload(result));
    return result;
  }

  const localUnified = parseCloudPayload(
    (() => {
      try {
        return window.localStorage.getItem(SAVE_DATA_KEY);
      } catch {
        return null;
      }
    })()
  );
  const localBest = sanitizeInt(readLocalFallback<number>(BEST_DISTANCE_KEY, 0), 0);
  const localLevel = sanitizeInt(readLocalFallback<number>(HIGHEST_LEVEL_KEY, 1), 1);
  const localFlares = sanitizeInt(readLocalFallback<number>(PENDING_FLARES_KEY, 0), 0, 3);
  const localMuted = Boolean(readLocalFallback<boolean>(MUTED_KEY, false));

  const result: PersistedRecords = {
    bestDistance: Math.max(localUnified?.bestDistance ?? 0, localBest),
    muted: localMuted,
    highestUnlockedLevel: Math.max(localUnified?.highestUnlockedLevel ?? 1, localLevel),
    pendingFlares: Math.max(localUnified?.pendingFlares ?? 0, localFlares),
  };
  cachedSnapshot = { ...result };
  lastSavedSerialized = JSON.stringify(buildCloudPayload(result));
  return result;
}

export function saveRecords(records: PersistedRecords, force = false): Promise<void> {
  return flushRecords(records, force);
}

export function saveBestDistance(bestDistance: number): void {
  const clean = sanitizeInt(bestDistance, 0);
  void flushRecords({
    ...cachedSnapshot,
    bestDistance: Math.max(cachedSnapshot.bestDistance, clean),
  });
}

export function saveHighestUnlockedLevel(level: number): void {
  const clean = sanitizeInt(level, 1);
  void flushRecords({
    ...cachedSnapshot,
    highestUnlockedLevel: Math.max(cachedSnapshot.highestUnlockedLevel, clean),
  });
}

export function savePendingFlares(pendingFlares: number): void {
  const clean = sanitizeInt(pendingFlares, 0, 3);
  void flushRecords({
    ...cachedSnapshot,
    pendingFlares: clean,
  });
}

export function saveMuted(muted: boolean): void {
  cachedSnapshot = {
    ...cachedSnapshot,
    muted: Boolean(muted),
  };
  // Only persist user mute preference outside Playables; YouTube controls audio state in Playables.
  if (!ytPlayables.isInPlayablesEnv()) {
    writeLocalFallback(MUTED_KEY, Boolean(muted));
  }
}

export function registerAutoSave(getRecords: () => PersistedRecords, intervalMs = 15000): () => void {
  const id = window.setInterval(() => {
    void flushRecords(getRecords(), false);
  }, intervalMs);
  return () => {
    window.clearInterval(id);
  };
}
