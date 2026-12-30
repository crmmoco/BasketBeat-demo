import type { Product, Purchase, ShoppingItem } from "../api/types";

export interface OfflineSnapshot {
  products: Product[];
  purchases: Purchase[];
  shoppingItems: ShoppingItem[];
  lastSyncedAt: string;
}

const databaseName = "basketbeat-offline";
const databaseVersion = 1;
const snapshotsStore = "snapshots";

function openDatabase(): Promise<IDBDatabase> {
  if (!("indexedDB" in window)) return Promise.reject(new Error("IndexedDB is unavailable"));

  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(databaseName, databaseVersion);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(snapshotsStore)) database.createObjectStore(snapshotsStore);
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onerror = () => reject(request.error ?? new Error("Could not open offline storage"));
    request.onblocked = () => reject(new Error("Offline storage upgrade is blocked"));
  });
}

export async function readOfflineSnapshot(mode: "live" | "mock"): Promise<OfflineSnapshot | null> {
  const database = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(snapshotsStore, "readonly");
      const request = transaction.objectStore(snapshotsStore).get(mode);
      request.onsuccess = () => resolve((request.result as OfflineSnapshot | undefined) ?? null);
      request.onerror = () => reject(request.error ?? new Error("Could not read offline data"));
    });
  } finally {
    database.close();
  }
}

export async function saveOfflineSnapshot(mode: "live" | "mock", snapshot: OfflineSnapshot): Promise<void> {
  const database = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(snapshotsStore, "readwrite");
      transaction.objectStore(snapshotsStore).put(snapshot, mode);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Could not save offline data"));
      transaction.onabort = () => reject(transaction.error ?? new Error("Offline save was aborted"));
    });
  } finally {
    database.close();
  }
}
