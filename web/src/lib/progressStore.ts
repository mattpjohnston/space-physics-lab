export interface MasteryEntry {
  chosenOption?: string;
  updatedAt: string;
  attempts: number;
}

export interface ProgressSnapshotV1 {
  schemaVersion: 1;
  labId: "f1-strategy-lab" | "space-physics-lab";
  updatedAt: string;
  decisions: Record<string, MasteryEntry>;
  preferences: Record<string, string>;
}

export interface ProgressStore {
  load(): Promise<ProgressSnapshotV1>;
  save(snapshot: ProgressSnapshotV1): Promise<void>;
  recordDecision(missionId: string, chosenOption: string): Promise<ProgressSnapshotV1>;
  setPreference(key: string, value: string): Promise<ProgressSnapshotV1>;
  exportJson(): Promise<string>;
  importJson(raw: string): Promise<ProgressSnapshotV1>;
}

export function createEmptySnapshot(
  labId: ProgressSnapshotV1["labId"],
  nowIso: string = new Date().toISOString(),
): ProgressSnapshotV1 {
  return {
    schemaVersion: 1,
    labId,
    updatedAt: nowIso,
    decisions: {},
    preferences: {},
  };
}

/**
 * Deterministic, idempotent snapshot merge ready for Phase-2 Cloudflare D1
 * sync across devices (Passkeys / OAuth).
 */
export function mergeProgressSnapshots(
  local: ProgressSnapshotV1,
  remote: ProgressSnapshotV1,
): ProgressSnapshotV1 {
  if (local.labId !== remote.labId) {
    throw new Error(`Cannot merge snapshots for ${local.labId} and ${remote.labId}`);
  }

  const mergedDecisions: Record<string, MasteryEntry> = {};
  const allMissionIds = new Set([
    ...Object.keys(local.decisions),
    ...Object.keys(remote.decisions),
  ]);

  for (const id of allMissionIds) {
    const a = local.decisions[id];
    const b = remote.decisions[id];
    if (!a) {
      if (b) mergedDecisions[id] = { ...b };
      continue;
    }
    if (!b) {
      mergedDecisions[id] = { ...a };
      continue;
    }
    const newer = a.updatedAt >= b.updatedAt ? a : b;
    mergedDecisions[id] = {
      chosenOption: newer.chosenOption ?? a.chosenOption ?? b.chosenOption,
      updatedAt: newer.updatedAt,
      attempts: Math.max(a.attempts, b.attempts),
    };
  }

  const localWins = local.updatedAt >= remote.updatedAt;
  const mergedPrefs = localWins
    ? { ...remote.preferences, ...local.preferences }
    : { ...local.preferences, ...remote.preferences };

  return {
    schemaVersion: 1,
    labId: local.labId,
    updatedAt: localWins ? local.updatedAt : remote.updatedAt,
    decisions: mergedDecisions,
    preferences: mergedPrefs,
  };
}

export function migrateLegacyDecisions(
  labId: ProgressSnapshotV1["labId"],
  rawLegacy: string | null,
  nowIso: string = new Date().toISOString(),
): ProgressSnapshotV1 | null {
  if (!rawLegacy) return null;
  try {
    const parsed = JSON.parse(rawLegacy) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const snap = createEmptySnapshot(labId, nowIso);
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "string" && v.length > 0) {
        snap.decisions[k] = { chosenOption: v, updatedAt: nowIso, attempts: 1 };
      }
    }
    return Object.keys(snap.decisions).length > 0 ? snap : null;
  } catch {
    return null;
  }
}

export function parseProgressSnapshot(
  raw: string,
  expectedLabId?: ProgressSnapshotV1["labId"],
): ProgressSnapshotV1 {
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Invalid progress snapshot JSON.");
  }
  const obj = parsed as Partial<ProgressSnapshotV1>;
  if (obj.schemaVersion !== 1) {
    throw new Error(`Unsupported schemaVersion: ${String(obj.schemaVersion)}`);
  }
  if (obj.labId !== "f1-strategy-lab" && obj.labId !== "space-physics-lab") {
    throw new Error(`Unsupported labId: ${String(obj.labId)}`);
  }
  if (expectedLabId && obj.labId !== expectedLabId) {
    throw new Error(`Snapshot belongs to ${obj.labId}, expected ${expectedLabId}.`);
  }
  const decisions: Record<string, MasteryEntry> = {};
  if (obj.decisions && typeof obj.decisions === "object") {
    for (const [k, v] of Object.entries(obj.decisions)) {
      if (v && typeof v === "object") {
        const entry = v as Partial<MasteryEntry>;
        decisions[k] = {
          chosenOption: typeof entry.chosenOption === "string" ? entry.chosenOption : undefined,
          updatedAt:
            typeof entry.updatedAt === "string" ? entry.updatedAt : new Date().toISOString(),
          attempts: typeof entry.attempts === "number" && entry.attempts >= 0 ? entry.attempts : 1,
        };
      }
    }
  }
  const preferences: Record<string, string> = {};
  if (obj.preferences && typeof obj.preferences === "object") {
    for (const [k, v] of Object.entries(obj.preferences)) {
      if (typeof v === "string") preferences[k] = v;
    }
  }
  return {
    schemaVersion: 1,
    labId: obj.labId,
    updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : new Date().toISOString(),
    decisions,
    preferences,
  };
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function resolveBrowserStorage(): StorageLike | null {
  try {
    if (typeof globalThis !== "undefined" && "localStorage" in globalThis) {
      return globalThis.localStorage;
    }
  } catch {
    // Blocked by sandboxed iframe / strict privacy policy
  }
  return null;
}

/**
 * Local ProgressStore backed by StorageLike (defaulting to window.localStorage)
 * with versioned JSON export/import and seamless upgrade to Cloudflare D1 sync.
 */
export function createLocalProgressStore(
  labId: ProgressSnapshotV1["labId"],
  options?: {
    storageKey?: string;
    legacyKey?: string;
    storage?: StorageLike | null;
  },
): ProgressStore {
  const storageKey = options?.storageKey ?? `principia-progress-v1:${labId}`;
  const legacyKey = options?.legacyKey;
  const getStorage = () =>
    options && "storage" in options ? (options.storage ?? null) : resolveBrowserStorage();

  let memoryFallback: ProgressSnapshotV1 = createEmptySnapshot(labId);

  const loadSync = (): ProgressSnapshotV1 => {
    const store = getStorage();
    if (!store) return memoryFallback;
    try {
      const raw = store.getItem(storageKey);
      if (raw) {
        const snap = parseProgressSnapshot(raw, labId);
        memoryFallback = snap;
        return snap;
      }
      if (legacyKey) {
        const migrated = migrateLegacyDecisions(labId, store.getItem(legacyKey));
        if (migrated) {
          store.setItem(storageKey, JSON.stringify(migrated));
          memoryFallback = migrated;
          return migrated;
        }
      }
    } catch {
      // Ignore malformed storage entries and return safe empty state
    }
    return memoryFallback;
  };

  const saveSync = (snapshot: ProgressSnapshotV1): void => {
    memoryFallback = snapshot;
    const store = getStorage();
    if (!store) return;
    try {
      store.setItem(storageKey, JSON.stringify(snapshot));
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  };

  return {
    async load() {
      return loadSync();
    },
    async save(snapshot) {
      saveSync(snapshot);
    },
    async recordDecision(missionId, chosenOption) {
      const prev = loadSync();
      const nowIso = new Date().toISOString();
      const prevEntry = prev.decisions[missionId];
      const next: ProgressSnapshotV1 = {
        ...prev,
        updatedAt: nowIso,
        decisions: {
          ...prev.decisions,
          [missionId]: {
            chosenOption,
            updatedAt: nowIso,
            attempts: (prevEntry?.attempts ?? 0) + 1,
          },
        },
      };
      saveSync(next);
      return next;
    },
    async setPreference(key, value) {
      const prev = loadSync();
      const nowIso = new Date().toISOString();
      const next: ProgressSnapshotV1 = {
        ...prev,
        updatedAt: nowIso,
        preferences: {
          ...prev.preferences,
          [key]: value,
        },
      };
      saveSync(next);
      return next;
    },
    async exportJson() {
      return JSON.stringify(loadSync(), null, 2);
    },
    async importJson(raw) {
      const incoming = parseProgressSnapshot(raw, labId);
      const merged = mergeProgressSnapshots(loadSync(), incoming);
      saveSync(merged);
      return merged;
    },
  };
}
