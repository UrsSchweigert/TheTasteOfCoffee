// An in-memory DynamoDB document client for the curated tests (M8-T8 to T10): GetItem, Query
// (the table's partition with an optional begins_with on the sort key, and the index `gsi1`, with
// Limit, ExclusiveStartKey and ScanIndexForward), BatchGetItem (with UnprocessedKeys on demand),
// Scan, and TransactWriteItems of Put, Update, Delete and ConditionCheck, all or nothing. Condition
// grammar: that of condition-table.ts. Update grammar: `SET a = :v, #b = :w, c.#d = :x REMOVE e, f`
// (a dotted path sets inside a map that must exist). Anything else throws, so a new expression
// shape is noticed. A Limit that is reached always comes back with a LastEvaluatedKey, as DynamoDB's.
import { ConditionalCheckFailedException, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { BatchGetCommand, BatchWriteCommand, DeleteCommand, GetCommand, PutCommand, QueryCommand, ScanCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { evaluate } from './condition-table.ts';
import type { Doc } from './condition-table.ts';

type Names = Record<string, string>;
type Values = Record<string, unknown>;
const id = (key: Doc): string => `${String(key.pk)}\u0000${String(key.sk)}`;
const fail = (message: string): never => {
  throw new Error(`curated table: ${message}`);
};

function pathOf(token: string, names: Names): string[] {
  return token.split('.').map((part) => (part.startsWith('#') ? (names[part] ?? fail(`unknown name ${part}`)) : part));
}

export function applyCuratedUpdate(expression: string, base: Doc, names: Names = {}, values: Values = {}): Doc {
  const found = /^(?:SET (.+?))?\s*(?:REMOVE (.+?))?\s*(?:ADD (.+))?$/.exec(expression.trim());
  if (found === null || (found[1] === undefined && found[2] === undefined && found[3] === undefined)) return fail(`update expression ${expression}`);
  const match = found;
  const next: Doc = structuredClone(base);
  const parentOf = (path: string[]): Doc => {
    let node = next;
    for (const part of path.slice(0, -1)) {
      const child = node[part];
      if (typeof child !== 'object' || child === null) return fail(`no map at ${part}`);
      node = child as Doc;
    }
    return node;
  };
  // Split on the commas between clauses, not the one inside if_not_exists( , ).
  for (const clause of (match[1] ?? '').split(/,\s*(?![^()]*\))/).filter((part) => part !== '')) {
    const kept = /^(\w+) = if_not_exists\(\1, (:\w+)\)$/.exec(clause.trim());
    if (kept !== null) {
      next[kept[1] ?? ''] ??= values[kept[2] ?? ''];
      continue;
    }
    const set = /^([#\w.]+) = (:\w+)$/.exec(clause.trim());
    if (set === null) return fail(`set clause ${clause}`);
    const path = pathOf(set[1] ?? '', names);
    const value = values[set[2] ?? ''];
    if (value === undefined) fail(`unknown value in ${clause}`);
    parentOf(path)[path.at(-1) ?? ''] = structuredClone(value);
  }
  for (const clause of (match[2] ?? '').split(/,\s*/).filter((part) => part !== '')) {
    const path = pathOf(clause.trim(), names);
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
    delete parentOf(path)[path.at(-1) ?? ''];
  }
  // ADD: a number to a number, or ids to a string set.
  for (const clause of (match[3] ?? '').split(/,\s*/).filter((part) => part !== '')) {
    const add = /^([#\w]+) (:\w+)$/.exec(clause.trim());
    if (add === null) return fail(`add clause ${clause}`);
    const target = pathOf(add[1] ?? '', names)[0] ?? '';
    const amount = values[add[2] ?? ''];
    if (typeof amount === 'number') next[target] = Number(next[target] ?? 0) + amount;
    else if (amount instanceof Set) next[target] = new Set([...((next[target] as Set<unknown> | undefined) ?? []), ...(amount as Set<unknown>)]);
    else return fail('ADD needs a number or a set');
  }
  return next;
}

export class CuratedTable {
  public readonly items = new Map<string, Doc>();
  public readonly transactions: Doc[][] = [];
  /** Called once before the next TransactWriteItems is evaluated: a place to let a concurrent write in. */
  public beforeTransaction: (() => void) | undefined;
  /** BatchGetItem requests that reached the table, and how many keys each held. */
  public readonly batchGets: number[] = [];
  /** The next BatchGetItems leave this many keys unprocessed each (then answer fully), to test the retry. */
  public unprocessedRounds = 0;
  public failScan = false;
  public broken = false;

  public put(item: Doc): this {
    this.items.set(id(item), structuredClone(item));
    return this;
  }

  public get(pk: string, sk: string): Doc | undefined {
    const found = this.items.get(id({ pk, sk }));
    return found === undefined ? undefined : structuredClone(found);
  }

  public keys(prefix = ''): string[] {
    return [...this.items.values()].filter((item) => String(item.pk).startsWith(prefix)).map((item) => `${String(item.pk)} | ${String(item.sk)}`).sort();
  }

  public get client(): DynamoDBDocumentClient {
    const send = (command: unknown): Promise<unknown> => {
      try {
        return Promise.resolve(this.#handle(command));
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error('curated table failure'));
      }
    };
    return { send } as unknown as DynamoDBDocumentClient;
  }

  #check(op: Doc, current: Doc | undefined): boolean {
    const condition = op.ConditionExpression as string | undefined;
    return condition === undefined || evaluate(condition, current, op.ExpressionAttributeNames as Names | undefined, op.ExpressionAttributeValues as Values | undefined);
  }

  #query(input: Doc): unknown {
    const values = (input.ExpressionAttributeValues ?? {}) as Values;
    const condition = String(input.KeyConditionExpression);
    const indexed = input.IndexName === 'gsi1';
    const partitionAttr = indexed ? 'gsi1pk' : 'pk';
    const sortAttr = indexed ? 'gsi1sk' : 'sk';
    const keyMatch = new RegExp(`^${partitionAttr} = (:\\w+)(?: AND begins_with\\(sk, (:\\w+)\\))?$`).exec(condition);
    if (keyMatch === null) return fail(`key condition ${condition}`);
    const partition = values[keyMatch[1] ?? ''];
    const prefix = keyMatch[2] === undefined ? undefined : String(values[keyMatch[2]]);
    const forward = input.ScanIndexForward !== false;
    let found = [...this.items.values()].filter((item) => item[partitionAttr] === partition && (prefix === undefined || String(item.sk).startsWith(prefix)));
    found.sort((a, b) => (String(a[sortAttr]) < String(b[sortAttr]) ? -1 : String(a[sortAttr]) > String(b[sortAttr]) ? 1 : String(a.pk) < String(b.pk) ? -1 : 1));
    if (!forward) found.reverse();
    const start = input.ExclusiveStartKey as Doc | undefined;
    if (start !== undefined) {
      const at = found.findIndex((item) => item.pk === start.pk && item.sk === start.sk);
      found = at < 0 ? found : found.slice(at + 1);
    }
    const limit = typeof input.Limit === 'number' ? input.Limit : undefined;
    const page = limit === undefined ? found : found.slice(0, limit);
    const last = page.at(-1);
    const withKey = limit !== undefined && page.length === limit && last !== undefined;
    return {
      Items: page.map((item) => structuredClone(item)),
      ...(withKey ? { LastEvaluatedKey: { pk: last.pk, sk: last.sk, ...(indexed ? { gsi1pk: last.gsi1pk, gsi1sk: last.gsi1sk } : {}) } } : {}),
    };
  }

  #handle(command: unknown): unknown {
    if (this.broken) throw Object.assign(new Error('table is down'), { name: 'InternalServerError' });
    if (command instanceof GetCommand) {
      const item = this.items.get(id(command.input.Key ?? {}));
      return { Item: item === undefined ? undefined : structuredClone(item) };
    }
    if (command instanceof QueryCommand) return this.#query(command.input);
    if (command instanceof ScanCommand) {
      if (this.failScan) throw Object.assign(new Error('scan failed'), { name: 'ProvisionedThroughputExceededException' });
      const all = [...this.items.values()].sort((a, b) => (id(a) < id(b) ? -1 : 1));
      const start = command.input.ExclusiveStartKey as Doc | undefined;
      const from = start === undefined ? 0 : all.findIndex((item) => item.pk === start.pk && item.sk === start.sk) + 1;
      const limit = command.input.Limit ?? all.length;
      const page = all.slice(from, from + limit);
      const last = page.at(-1);
      return { Items: page.map((item) => structuredClone(item)), ...(from + limit < all.length && last !== undefined ? { LastEvaluatedKey: { pk: last.pk, sk: last.sk } } : {}) };
    }
    if (command instanceof BatchGetCommand) {
      const found: Doc[] = [];
      const unprocessed: Record<string, { Keys: Doc[] }> = {};
      for (const [table, request] of Object.entries(command.input.RequestItems ?? {})) {
        this.batchGets.push(request.Keys?.length ?? 0);
        let keys = request.Keys ?? [];
        if (this.unprocessedRounds > 0 && keys.length > 0) {
          this.unprocessedRounds -= 1;
          unprocessed[table] = { Keys: keys.slice(Math.floor(keys.length / 2)) };
          keys = keys.slice(0, Math.floor(keys.length / 2));
        }
        for (const key of keys) {
          const item = this.items.get(id(key));
          if (item === undefined) continue;
          // Only the projected attribute, as `ProjectionExpression` asks.
          if (request.ProjectionExpression === undefined) found.push(structuredClone(item));
          else found.push(project(item, request.ProjectionExpression, request.ExpressionAttributeNames ?? {}));
        }
      }
      const tableName = Object.keys(command.input.RequestItems ?? {})[0] ?? '';
      return { Responses: { [tableName]: found }, UnprocessedKeys: Object.keys(unprocessed).length === 0 ? {} : unprocessed };
    }
    if (command instanceof PutCommand) {
      const item = command.input.Item as Doc;
      if (!this.#check(command.input, this.items.get(id(item)))) throw new ConditionalCheckFailedException({ message: 'condition failed', $metadata: {} });
      this.items.set(id(item), structuredClone(item));
      return {};
    }
    if (command instanceof UpdateCommand) {
      const key = command.input.Key as Doc;
      const existing = this.items.get(id(key));
      if (!this.#check(command.input, existing)) throw new ConditionalCheckFailedException({ message: 'condition failed', $metadata: {} });
      this.items.set(id(key), applyCuratedUpdate(String(command.input.UpdateExpression), existing ?? { ...key }, command.input.ExpressionAttributeNames, command.input.ExpressionAttributeValues));
      return {};
    }
    if (command instanceof DeleteCommand) {
      const key = command.input.Key as Doc;
      if (!this.#check(command.input, this.items.get(id(key)))) throw new ConditionalCheckFailedException({ message: 'condition failed', $metadata: {} });
      this.items.delete(id(key));
      return {};
    }
    if (command instanceof BatchWriteCommand) {
      for (const request of Object.values(command.input.RequestItems ?? {}).flat()) {
        if (request.DeleteRequest === undefined) return fail('only deletes in a batch');
        this.items.delete(id(request.DeleteRequest.Key ?? {}));
      }
      return { UnprocessedItems: {} };
    }
    if (command instanceof TransactWriteCommand) return this.#transact(command.input.TransactItems ?? []);
    throw new Error('curated table: unexpected command');
  }

  #transact(entries: readonly Record<string, Doc | undefined>[]): unknown {
    this.transactions.push(structuredClone(entries) as Doc[]);
    const hook = this.beforeTransaction;
    this.beforeTransaction = undefined;
    hook?.();
    const staged = new Map<string, Doc | null>();
    const codes = entries.map((entry): string => {
      const op = entry.Put ?? entry.Update ?? entry.Delete ?? entry.ConditionCheck ?? fail('unexpected transaction item');
      const key = (entry.Put === undefined ? op.Key : (op.Item as Doc)) as Doc;
      const current = this.items.get(id(key));
      if (!this.#check(op, current)) return 'ConditionalCheckFailed';
      const base = staged.has(id(key)) ? (staged.get(id(key)) ?? undefined) : current;
      if (entry.Put !== undefined) staged.set(id(key), structuredClone(op.Item as Doc));
      if (entry.Update !== undefined) staged.set(id(key), applyCuratedUpdate(String(op.UpdateExpression), base ?? { ...key }, op.ExpressionAttributeNames as Names | undefined, op.ExpressionAttributeValues as Values | undefined));
      if (entry.Delete !== undefined) staged.set(id(key), null);
      return 'None';
    });
    if (codes.some((code) => code !== 'None')) throw new TransactionCanceledException({ message: 'cancelled', $metadata: {}, CancellationReasons: codes.map((Code) => ({ Code })) });
    for (const [key, item] of staged) {
      if (item === null) this.items.delete(key);
      else this.items.set(key, item);
    }
    return {};
  }
}

/** `#a.#b` style projections of one path. */
function project(item: Doc, expression: string, names: Names): Doc {
  const out: Doc = {};
  for (const path of expression.split(',').map((part) => part.trim())) {
    const parts = pathOf(path, names);
    let from: unknown = item;
    for (const part of parts) from = typeof from === 'object' && from !== null ? (from as Doc)[part] : undefined;
    if (from === undefined) continue;
    let to = out;
    for (const part of parts.slice(0, -1)) to = (to[part] ??= {}) as Doc;
    to[parts.at(-1) ?? ''] = from;
  }
  return out;
}
