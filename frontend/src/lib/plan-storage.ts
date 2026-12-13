/**
 * Browser IndexedDB client storage for high-resolution floor plans (PDFs and images).
 * Keeps heavy binary payloads out of SQLite / JSON project metadata.
 */

const DB_NAME = 'AutoTrayPlanStore';
const DB_VERSION = 1;
const STORE_NAME = 'floor_plans';

export interface StoredPlanRecord {
  id: string; // `plan_${projectId}_${level}`
  projectId: string;
  level: string;
  blob: Blob | ArrayBuffer;
  mimeType: string;
  updatedAt: number;
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('IndexedDB is not supported in this environment.'));
      return;
    }

    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('projectId', 'projectId', { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function makePlanKey(projectId: string, level: string): string {
  return `plan_${projectId}_${level}`;
}

export async function savePlanBlob(
  projectId: string,
  level: string,
  blob: Blob | ArrayBuffer,
  mimeType: string
): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);

    const record: StoredPlanRecord = {
      id: makePlanKey(projectId, level),
      projectId,
      level,
      blob,
      mimeType,
      updatedAt: Date.now(),
    };

    const request = store.put(record);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

export async function getPlanBlob(
  projectId: string,
  level: string
): Promise<StoredPlanRecord | null> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const key = makePlanKey(projectId, level);

    const request = store.get(key);
    request.onsuccess = () => {
      resolve(request.result || null);
    };
    request.onerror = () => reject(request.error);
  });
}

export async function deletePlanBlob(
  projectId: string,
  level: string
): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const key = makePlanKey(projectId, level);

    const request = store.delete(key);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

export async function clearProjectPlans(projectId: string): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const index = store.index('projectId');
    const request = index.getAllKeys(projectId);

    request.onsuccess = () => {
      const keys = request.result;
      keys.forEach((k) => store.delete(k));
      resolve();
    };
    request.onerror = () => reject(request.error);
  });
}

export async function renamePlanBlob(
  projectId: string,
  oldLevel: string,
  newLevel: string
): Promise<void> {
  if (!projectId || !oldLevel || !newLevel || oldLevel === newLevel) return;
  const existing = await getPlanBlob(projectId, oldLevel);
  if (!existing) return;
  await savePlanBlob(projectId, newLevel, existing.blob, existing.mimeType);
  await deletePlanBlob(projectId, oldLevel);
}

export interface PlanBlobStorageAdapter {
  get: (
    projectId: string,
    level: string
  ) => Promise<{ blob: Blob | ArrayBuffer; mimeType: string } | null>;
  save: (
    projectId: string,
    level: string,
    blob: Blob | ArrayBuffer,
    mimeType: string
  ) => Promise<void>;
  del: (projectId: string, level: string) => Promise<void>;
}

const defaultPlanBlobAdapter: PlanBlobStorageAdapter = {
  get: getPlanBlob,
  save: savePlanBlob,
  del: deletePlanBlob,
};

/**
 * Atomically renames a batch of level blobs (e.g. L1 <-> L2 swap or L1 -> L2, L2 -> L3 chain)
 * by snapshotting all source blobs into memory before deleting stale keys and writing targets.
 */
export async function renamePlanBlobsBatch(
  projectId: string,
  pairs: Array<{ oldName: string; newName: string }>,
  adapter: PlanBlobStorageAdapter = defaultPlanBlobAdapter
): Promise<void> {
  if (!projectId || !pairs || pairs.length === 0) return;

  const effectivePairs = pairs.filter(
    (p) => p.oldName && p.newName && p.oldName !== p.newName
  );
  if (effectivePairs.length === 0) return;

  // 1. Read all existing source blobs into memory before mutating storage
  const snapshots = await Promise.all(
    effectivePairs.map(async ({ oldName, newName }) => ({
      oldName,
      newName,
      data: await adapter.get(projectId, oldName),
    }))
  );

  // 2. Delete old keys that are not overwritten by any target write
  const targetNames = new Set(snapshots.filter((s) => s.data !== null).map((s) => s.newName));
  await Promise.all(
    snapshots
      .filter((s) => s.data !== null && !targetNames.has(s.oldName))
      .map((s) => adapter.del(projectId, s.oldName))
  );

  // 3. Write all snapshotted blobs to their new level names
  await Promise.all(
    snapshots
      .filter((s): s is { oldName: string; newName: string; data: { blob: Blob | ArrayBuffer; mimeType: string } } => s.data !== null)
      .map((s) => adapter.save(projectId, s.newName, s.data.blob, s.data.mimeType))
  );
}
