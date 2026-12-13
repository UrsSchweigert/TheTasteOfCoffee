// A small in-memory IndexedDB: only what src/capture/store.ts uses (open with an upgrade,
// transactions, get, getAll, put, delete). Data lives in `databases`, so a second open of the
// same name sees what the first one wrote, like a reload.
type Row = Record<string, unknown>;
// A shallow copy: a real IndexedDB clones blobs by value, a plain copy is enough here.
const copy = (row: Row | undefined): Row | undefined => (row === undefined ? undefined : { ...row });

export function fakeIndexedDB(databases: Map<string, Map<string, Map<string, Row>>> = new Map()): IDBFactory {
  const asRequest = <T>(work: () => T): IDBRequest<T> => {
    const request = { result: undefined as T, onsuccess: null as null | (() => void), onerror: null as null | (() => void) };
    queueMicrotask(() => {
      request.result = work();
      request.onsuccess?.();
    });
    return request as unknown as IDBRequest<T>;
  };
  const open = (name: string): IDBOpenDBRequest => {
    const existing = databases.get(name);
    const tables = existing ?? new Map<string, Map<string, Row>>();
    databases.set(name, tables);
    const db = {
      createObjectStore: (table: string) => {
        tables.set(table, new Map());
      },
      transaction: (table: string) => {
        const rows = tables.get(table);
        if (rows === undefined) throw new Error('no such store');
        return {
          objectStore: () => ({
            get: (id: string) => asRequest(() => copy(rows.get(id))),
            getAll: () => asRequest(() => [...rows.values()].map((r) => ({ ...r }))),
            put: (row: Row) => asRequest(() => {
              rows.set(String(row.id), { ...row });
              return row.id;
            }),
            delete: (id: string) => asRequest(() => {
              rows.delete(id);
              return undefined;
            }),
          }),
        };
      },
    };
    const request = { result: db, onupgradeneeded: null as null | (() => void), onsuccess: null as null | (() => void), onerror: null as null | (() => void) };
    queueMicrotask(() => {
      if (existing === undefined) request.onupgradeneeded?.();
      request.onsuccess?.();
    });
    return request as unknown as IDBOpenDBRequest;
  };
  return { open } as unknown as IDBFactory;
}
