export interface MasteryEntry {
  chosenOption?: string;
  updatedAt: string;
  attempts: number;
}

export interface ProgressSnapshotV1 {
  schemaVersion: 1;
  labId: "space-physics-lab";
  updatedAt: string;
  decisions: Record<string, MasteryEntry>;
  preferences: Record<string, string>;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface ProgressStore {
  load(): Promise<ProgressSnapshotV1>;
  recordDecision(missionId: string, chosenOption: string): Promise<ProgressSnapshotV1>;
  setPreference(key: string, value: string): Promise<ProgressSnapshotV1>;
}

function createEmptySnapshot(nowIso: string = new Date().toISOString()): ProgressSnapshotV1 {
  return {
    schemaVersion: 1,
    labId: "space-physics-lab",
    updatedAt: nowIso,
    decisions: {},
    preferences: {},
  };
}

function parseSnapshot(raw: string): ProgressSnapshotV1 {
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Invalid progress snapshot JSON.");
  }
  const obj = parsed as Partial<ProgressSnapshotV1>;
  if (obj.schemaVersion !== 1 || obj.labId !== "space-physics-lab") {
    throw new Error("Unexpected snapshot schema or labId.");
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
    labId: "space-physics-lab",
    updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : new Date().toISOString(),
    decisions,
    preferences,
  };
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
 * behind an async contract ready to swap for Phase-2 D1 persistence.
 */
export function createLocalProgressStore(
  storageKey: string = "principia-progress-v1:space-physics-lab",
  storage?: StorageLike | null,
): ProgressStore {
  const getStorage = () => (storage !== undefined ? storage : resolveBrowserStorage());
  let memoryFallback = createEmptySnapshot();

  const loadSync = (): ProgressSnapshotV1 => {
    const store = getStorage();
    if (!store) return memoryFallback;
    try {
      const raw = store.getItem(storageKey);
      if (raw) {
        const snap = parseSnapshot(raw);
        memoryFallback = snap;
        return snap;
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
  };
}
