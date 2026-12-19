// An in-memory DynamoDB document client for the aggregate repository tests:
// Scan (Limit, ExclusiveStartKey, key order), Query (one partition key, ScanIndexForward, Limit), BatchGetItem (100 key limit, no repeated key,
// optional unprocessed keys), BatchWriteItem (25 request limit,
// no repeated key in one batch, optional unprocessed items) and GetItem. Only
// these commands exist; any other throws, so a test notices a new access
// pattern. Items are copied in and out, so nothing is shared by reference.
// DynamoDB Local runs the same scenarios in test/integration/aggregates.test.ts.
import { BatchGetCommand, BatchWriteCommand, GetCommand, QueryCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

export type Item = Record<string, unknown>;

const order = (item: Item): string => `${String(item.pk)}\u0000${String(item.sk)}`;

export class FakeTable {
  /** Read-only for callers: change the table only through put, remove and the commands. A direct `items.set` on an existing key leaves a stale cached key-ordered view (the Scan cache). */
  public readonly items = new Map<string, Item>();
  public readonly scanLimits: (number | undefined)[] = [];
  public scanCalls = 0;
  /** The `Segment` of every Scan call (undefined: not a segmented Scan). */
  public readonly scanSegments: (number | undefined)[] = [];
  public getCalls = 0;
  /** BatchGetItem calls, and the number of keys of each. */
  public readonly batchGets: number[] = [];
  /** For the first this-many BatchGetItem calls, returns every key but the first as unprocessed. */
  public leaveUnprocessedGets = 0;
  /** Every BatchGetItem returns all its keys as unprocessed. */
  public neverProcessGets = false;
  public queryCalls = 0;
  /** Put and delete requests that reached the table, in order. */
  public readonly writes: { op: 'put' | 'delete'; pk: string; sk: string }[] = [];
  public batchCalls = 0;
  /** Throws on this (1-based) Scan call. */
  public failScanOnCall: number | undefined;
  /** Throws on this (1-based) BatchWriteItem call. */
  public failBatchOnCall: number | undefined;
  /** For the first this-many BatchWriteItem calls, returns every request but the first as unprocessed. */
  public leaveUnprocessedCalls = 0;
  /** Always returns every request as unprocessed. */
  public neverProcess = false;

  /** The items in key order, kept between Scan pages (the replay test scans 20,000 items in many pages). Valid while `version` and the size are unchanged. */
  #sorted: { version: number; size: number; items: Item[] } | undefined;
  #version = 0;

  public put(item: Item): this {
    this.items.set(order(item), structuredClone(item));
    this.#version += 1;
    return this;
  }

  public remove(pk: string, sk: string): void {
    this.items.delete(`${pk}\u0000${sk}`);
    this.#version += 1;
  }

  #inKeyOrder(): Item[] {
    if (this.#sorted?.version !== this.#version || this.#sorted.size !== this.items.size) {
      this.#sorted = { version: this.#version, size: this.items.size, items: [...this.items.values()].sort((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0)) };
    }
    return this.#sorted.items;
  }

  public get(pk: string, sk: string): Item | undefined {
    const found = this.items.get(`${pk}\u0000${sk}`);
    return found === undefined ? undefined : structuredClone(found);
  }

  public keys(prefixPk?: string): string[] {
    return [...this.items.values()].filter((i) => prefixPk === undefined || String(i.pk).startsWith(prefixPk)).map((i) => `${String(i.pk)} | ${String(i.sk)}`).sort();
  }

  public get client(): DynamoDBDocumentClient {
    const send = (command: unknown): Promise<unknown> => {
      try {
        return Promise.resolve(this.#handle(command));
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error('fake table failure'));
      }
    };
    return { send } as unknown as DynamoDBDocumentClient;
  }

  #handle(command: unknown): unknown {
    if (command instanceof ScanCommand) {
      this.scanCalls += 1;
      if (this.failScanOnCall === this.scanCalls) throw new Error('injected scan failure');
      const { Limit, ExclusiveStartKey, Segment, TotalSegments } = command.input;
      this.scanLimits.push(Limit);
      this.scanSegments.push(TotalSegments === undefined ? undefined : Segment);
      // A segment holds whole partitions (DynamoDB hashes the partition key), each in key order.
      const all = TotalSegments === undefined ? this.#inKeyOrder() : this.#inKeyOrder().filter((i) => segmentOf(String(i.pk), TotalSegments) === Segment);
      const after = ExclusiveStartKey === undefined ? -1 : all.findIndex((i) => order(i) === `${String(ExclusiveStartKey.pk)}\u0000${String(ExclusiveStartKey.sk)}`);
      const page = all.slice(after + 1, after + 1 + (Limit ?? all.length));
      const last = page[page.length - 1];
      const more = after + 1 + page.length < all.length;
      return { Items: page.map((i) => structuredClone(i)), ...(more && last !== undefined ? { LastEvaluatedKey: { pk: last.pk, sk: last.sk } } : {}) };
    }
    if (command instanceof QueryCommand) {
      this.queryCalls += 1;
      const { ExpressionAttributeValues, ScanIndexForward, Limit, ExclusiveStartKey } = command.input;
      const pk = String(ExpressionAttributeValues?.[':pk']);
      const inPartition = this.#inKeyOrder().filter((i) => i.pk === pk);
      const ordered = ScanIndexForward === false ? inPartition.reverse() : inPartition;
      if (ExclusiveStartKey !== undefined) {
        const at = ordered.findIndex((i) => order(i) === order(ExclusiveStartKey));
        ordered.splice(0, at + 1);
      }
      return { Items: ordered.slice(0, Limit ?? ordered.length).map((i) => structuredClone(i)) };
    }
    if (command instanceof GetCommand) {
      this.getCalls += 1;
      const { pk, sk } = command.input.Key ?? {};
      const found = this.get(String(pk), String(sk));
      return found === undefined ? {} : { Item: found };
    }
    if (command instanceof BatchGetCommand) {
      this.batchGets.push(Object.values(command.input.RequestItems ?? {}).reduce((total, request) => total + (request.Keys?.length ?? 0), 0));
      const [name, request] = Object.entries(command.input.RequestItems ?? {})[0] ?? ['', { Keys: [] }];
      const keys = (request.Keys ?? []) as { pk: string; sk: string }[];
      if (keys.length === 0 || keys.length > 100) throw new Error('a batch read holds 1 to 100 keys');
      if (new Set(keys.map((k) => `${k.pk}\u0000${k.sk}`)).size !== keys.length) throw new Error('a batch read must not repeat a key');
      const left = this.neverProcessGets ? keys : this.batchGets.length <= this.leaveUnprocessedGets ? keys.slice(1) : [];
      const done = keys.filter((k) => !left.includes(k));
      const items = done.flatMap((k) => {
        const found = this.get(k.pk, k.sk);
        return found === undefined ? [] : [found];
      });
      return { Responses: { [name]: items }, ...(left.length === 0 ? {} : { UnprocessedKeys: { [name]: { Keys: left } } }) };
    }
    if (command instanceof BatchWriteCommand) {
      this.batchCalls += 1;
      if (this.failBatchOnCall === this.batchCalls) throw new Error('injected batch failure');
      const requests = Object.entries(command.input.RequestItems ?? {}).flatMap(([table, list]) => list.map((request) => ({ table, request })));
      if (requests.length === 0 || requests.length > 25) throw new Error('a batch holds 1 to 25 requests');
      const seen = new Set<string>();
      for (const { request } of requests) {
        const key = request.PutRequest?.Item ?? request.DeleteRequest?.Key ?? {};
        const text = order(key as Item);
        if (seen.has(text)) throw new Error('a batch must not repeat a key');
        seen.add(text);
      }
      const unprocessed = this.neverProcess ? requests : this.batchCalls <= this.leaveUnprocessedCalls ? requests.slice(1) : [];
      const done = requests.filter((r) => !unprocessed.includes(r));
      for (const { request } of done) {
        const put = request.PutRequest?.Item;
        if (put !== undefined) {
          this.put(put);
          this.writes.push({ op: 'put', pk: String(put.pk), sk: String(put.sk) });
        } else if (request.DeleteRequest !== undefined) {
          const { pk, sk } = request.DeleteRequest.Key ?? {};
          this.items.delete(`${String(pk)}\u0000${String(sk)}`);
          this.#version += 1;
          this.writes.push({ op: 'delete', pk: String(pk), sk: String(sk) });
        }
      }
      const table = requests[0]?.table ?? '';
      return unprocessed.length === 0 ? {} : { UnprocessedItems: { [table]: unprocessed.map((u) => u.request) } };
    }
    throw new Error('the fake table does not implement this command');
  }
}

/** A stand-in for DynamoDB's hash of the partition key: stable, spreads partitions, keeps one partition in one segment. */
function segmentOf(pk: string, total: number): number {
  let hash = 0;
  for (let i = 0; i < pk.length; i += 1) hash = (hash * 31 + pk.charCodeAt(i)) >>> 0;
  return hash % total;
}
