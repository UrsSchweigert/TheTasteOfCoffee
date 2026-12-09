// The browser's own queue (IndexedDB, never localStorage, no server state). Three small tables:
// visits, bags and photos. A photo's JPEG stays here until the server has said "complete".
export type StoreName = 'visits' | 'bags' | 'photos';

export interface VisitRecord {
  readonly id: string;
  readonly seq: number;
  readonly shopKind: string;
  /** The closed chain id the operator accepted from the position lookup; never a place. */
  readonly chainId?: string;
  /** The server's visit id once it was started. */
  readonly visitId?: string;
  /** Photos the operator marked as "person in photo" (they are deleted, never uploaded). */
  readonly personMarked: number;
  readonly finished: boolean;
}

export interface BagRecord {
  readonly id: string;
  readonly visitLocal: string;
  readonly seq: number;
  readonly captureId?: string;
  /** The bag's barcode, read from a photo and checked (GS1) on the phone. Sent once the server is reachable. */
  readonly ean?: string;
  /** The server has stored `ean`. */
  readonly eanSent?: boolean;
  /** Closed by "Next bag". */
  readonly closed: boolean;
  /** Deleted by the operator; kept until the server has confirmed (404 counts as confirmed). */
  readonly deleted: boolean;
}

export type PhotoStatus = 'waiting' | 'uploading' | 'uploaded' | 'failed';

export interface PhotoRecord {
  readonly id: string;
  readonly bagLocal: string;
  readonly seq: number;
  readonly angle?: string;
  /** False while the angle choice is open; the queue skips such a photo. */
  readonly ready: boolean;
  readonly status: PhotoStatus;
  readonly attempts: number;
  readonly nextAt: number;
  /** The resized JPEG; removed once the server confirmed the upload. */
  readonly blob?: Blob;
  readonly thumb: Blob;
  readonly photoId?: string;
  /** Deleted by the operator; kept until the server has confirmed (404 counts as confirmed). */
  readonly deleted: boolean;
}

export interface Records {
  readonly visits: VisitRecord;
  readonly bags: BagRecord;
  readonly photos: PhotoRecord;
}

export interface Store {
  all<K extends StoreName>(name: K): Promise<Records[K][]>;
  get<K extends StoreName>(name: K, id: string): Promise<Records[K] | undefined>;
  put<K extends StoreName>(name: K, record: Records[K]): Promise<void>;
  remove(name: StoreName, id: string): Promise<void>;
}

export class MemoryStore implements Store {
  private readonly tables: Record<StoreName, Map<string, unknown>> = { visits: new Map(), bags: new Map(), photos: new Map() };

  public all<K extends StoreName>(name: K): Promise<Records[K][]> {
    return Promise.resolve([...this.tables[name].values()] as Records[K][]);
  }

  public get<K extends StoreName>(name: K, id: string): Promise<Records[K] | undefined> {
    return Promise.resolve(this.tables[name].get(id) as Records[K] | undefined);
  }

  public put<K extends StoreName>(name: K, record: Records[K]): Promise<void> {
    this.tables[name].set(record.id, record);
    return Promise.resolve();
  }

  public remove(name: StoreName, id: string): Promise<void> {
    this.tables[name].delete(id);
    return Promise.resolve();
  }
}

const NAMES: readonly StoreName[] = ['visits', 'bags', 'photos'];

function wrap<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(new Error('storage'));
    };
  });
}

export class IdbStore implements Store {
  private readonly db: IDBDatabase;

  private constructor(db: IDBDatabase) {
    this.db = db;
  }

  public static open(factory: IDBFactory, name = 'cupmark-capture'): Promise<IdbStore> {
    return new Promise((resolve, reject) => {
      const request = factory.open(name, 1);
      request.onupgradeneeded = () => {
        for (const table of NAMES) request.result.createObjectStore(table, { keyPath: 'id' });
      };
      request.onsuccess = () => {
        resolve(new IdbStore(request.result));
      };
      request.onerror = () => {
        reject(new Error('storage'));
      };
    });
  }

  public async all<K extends StoreName>(name: K): Promise<Records[K][]> {
    const tx = this.db.transaction(name, 'readonly');
    return (await wrap(tx.objectStore(name).getAll())) as Records[K][];
  }

  public async get<K extends StoreName>(name: K, id: string): Promise<Records[K] | undefined> {
    const tx = this.db.transaction(name, 'readonly');
    return (await wrap(tx.objectStore(name).get(id))) as Records[K] | undefined;
  }

  public async put<K extends StoreName>(name: K, record: Records[K]): Promise<void> {
    const tx = this.db.transaction(name, 'readwrite');
    await wrap(tx.objectStore(name).put(record));
  }

  public async remove(name: StoreName, id: string): Promise<void> {
    const tx = this.db.transaction(name, 'readwrite');
    await wrap(tx.objectStore(name).delete(id));
  }
}
