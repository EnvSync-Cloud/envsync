const DB_NAME = "envsync-dpop";
const STORE = "keys";
const RECORD = "device";

export type DeviceKeyRecord = {
  privateKey: CryptoKey;
  publicJwk: JsonWebKey;
};

type KeyStore = {
  read(): Promise<DeviceKeyRecord | null>;
  write(record: DeviceKeyRecord): Promise<void>;
  delete(): Promise<void>;
};

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

const indexedDbStore: KeyStore = {
  async read() {
    const db = await database();
    const value = await requestToPromise(db.transaction(STORE).objectStore(STORE).get(RECORD));
    db.close();
    return (value as DeviceKeyRecord | undefined) ?? null;
  },
  async write(record) {
    const db = await database();
    await requestToPromise(db.transaction(STORE, "readwrite").objectStore(STORE).put(record, RECORD));
    db.close();
  },
  async delete() {
    const db = await database();
    await requestToPromise(db.transaction(STORE, "readwrite").objectStore(STORE).delete(RECORD));
    db.close();
  },
};

let store: KeyStore = indexedDbStore;

/** Tests pass a memory store. Production uses this origin's IndexedDB. */
export function useDeviceKeyStore(next: KeyStore | null) {
  store = next ?? indexedDbStore;
}

/** A new ES256 key that is not stored until the caller commits it. */
export async function generateDeviceKey(): Promise<DeviceKeyRecord> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  if (pair.privateKey.extractable) {
    throw new Error("DPoP private key must not be extractable");
  }
  const publicJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  if (publicJwk.d) throw new Error("DPoP public JWK must not carry a private scalar");
  return { privateKey: pair.privateKey, publicJwk };
}

export async function createDeviceKey(): Promise<DeviceKeyRecord> {
  const record = await generateDeviceKey();
  await store.write(record);
  return record;
}

/** Replace the IndexedDB key only after Atrium has bound a token to it. */
export async function commitDeviceKey(record: DeviceKeyRecord): Promise<void> {
  if (record.privateKey.extractable) {
    throw new Error("DPoP private key must not be extractable");
  }
  if (record.publicJwk.d) throw new Error("DPoP public JWK must not carry a private scalar");
  await store.write(record);
}

export async function loadDeviceKey(): Promise<DeviceKeyRecord | null> {
  const record = await store.read();
  if (record?.privateKey.extractable) {
    await store.delete();
    return null;
  }
  return record;
}

export async function loadOrCreateDeviceKey(): Promise<DeviceKeyRecord> {
  return (await loadDeviceKey()) ?? createDeviceKey();
}

/** Next sign-in binds a new ES256 key. Refresh keeps the key Atrium already bound. */
export async function rotateDeviceKey(): Promise<DeviceKeyRecord> {
  await store.delete();
  return createDeviceKey();
}

export async function deleteDeviceKey(): Promise<void> {
  await store.delete();
}
