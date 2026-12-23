// An in-memory DynamoDB document client that evaluates condition expressions, for the
// subscription tests (M4-T10) and the CoffeeDB lookup store (M7-T74): GetItem, PutItem
// (with a condition), Query (one partition, optional begins_with on the sort key),
// DeleteItem, UpdateItem (with a condition), BatchWriteItem (deletes and puts) and
// TransactWriteItems (Put, Update, Delete, ConditionCheck, all or nothing). Update grammar: `SET a = :v, b = if_not_exists(b, :v)`
// and `ADD c :n` (numbers). Condition grammar: attribute_exists, attribute_not_exists, contains(list, :v),
// = <> < <= > >=, AND, OR and parentheses, with #names, :values and dotted paths.
// Anything else throws, so a test notices a new expression shape.
import { ConditionalCheckFailedException, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { BatchGetCommand, BatchWriteCommand, DeleteCommand, GetCommand, PutCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

export type Doc = Record<string, unknown>;
type Names = Record<string, string>;
type Values = Record<string, unknown>;

function resolvePath(path: string, names: Names): string[] {
  return path.split('.').map((part) => (part.startsWith('#') ? (names[part] ?? fail(`unknown name ${part}`)) : part));
}

function fail(message: string): never {
  throw new Error(`condition table: ${message}`);
}

function read(item: Doc | undefined, path: string[]): unknown {
  let node: unknown = item;
  for (const part of path) {
    if (typeof node !== 'object' || node === null || !Object.hasOwn(node, part)) return undefined;
    node = (node as Doc)[part];
  }
  return node;
}

const TOKEN = /\s*(attribute_not_exists|attribute_exists|contains|,|\(|\)|AND\b|OR\b|<>|<=|>=|=|<|>|[#:]?[A-Za-z_][A-Za-z0-9_.#]*)/y;

export function evaluate(expression: string, item: Doc | undefined, names: Names = {}, values: Values = {}): boolean {
  const tokens: string[] = [];
  TOKEN.lastIndex = 0;
  let at = 0;
  while (at < expression.trimEnd().length) {
    TOKEN.lastIndex = at;
    const match = TOKEN.exec(expression);
    if (match === null) fail(`cannot read the expression at ${String(at)}`);
    tokens.push(match[1] ?? '');
    at = TOKEN.lastIndex;
  }
  let index = 0;
  const peek = (): string | undefined => tokens[index];
  const next = (): string => tokens[index++] ?? fail('unexpected end');
  const operand = (token: string): unknown => (token.startsWith(':') ? (Object.hasOwn(values, token) ? values[token] : fail(`unknown value ${token}`)) : read(item, resolvePath(token, names)));
  const primary = (): boolean => {
    const token = next();
    if (token === '(') {
      const inner = or();
      if (next() !== ')') fail('missing )');
      return inner;
    }
    if (token === 'attribute_exists' || token === 'attribute_not_exists') {
      if (next() !== '(') fail('missing (');
      const exists = read(item, resolvePath(next(), names)) !== undefined;
      if (next() !== ')') fail('missing )');
      return token === 'attribute_exists' ? exists : !exists;
    }
    if (token === 'contains') {
      if (next() !== '(') fail('missing (');
      const container = operand(next());
      if (next() !== ',') fail('missing ,');
      const wanted = operand(next());
      if (next() !== ')') fail('missing )');
      return Array.isArray(container) && container.includes(wanted);
    }
    const left = operand(token);
    const op = next();
    const right = operand(next());
    // A missing attribute compares false with every operator (DynamoDB).
    if (left === undefined || right === undefined) return false;
    switch (op) {
      case '=':
        return left === right;
      case '<>':
        return left !== right;
      default: {
        if (!((typeof left === 'number' && typeof right === 'number') || (typeof left === 'string' && typeof right === 'string'))) return fail('ordering needs two numbers or two strings');
        if (op === '<') return left < right;
        if (op === '<=') return left <= right;
        if (op === '>') return left > right;
        if (op === '>=') return left >= right;
        return fail(`operator ${op}`);
      }
    }
  };
  const and = (): boolean => {
    let result = primary();
    while (peek() === 'AND') {
      next();
      const right = primary();
      result = result && right;
    }
    return result;
  };
  const or = (): boolean => {
    let result = and();
    while (peek() === 'OR') {
      next();
      const right = and();
      result = result || right;
    }
    return result;
  };
  const result = or();
  if (index !== tokens.length) fail('trailing tokens');
  return result;
}

const id = (key: { pk: string; sk: string }): string => `${key.pk}\u0000${key.sk}`;

const SET_CLAUSE = /^(#?\w+) = (?:if_not_exists\((#?\w+), (:\w+)\)|(:\w+))$/;
const ADD_CLAUSE = /^(#?\w+) (:\w+)$/;

/** Applies `SET ... [REMOVE a, b] [ADD ...]`, `REMOVE ...` or `ADD ...` to `base`; throws on any other shape. */
export function applyUpdate(expression: string, base: Doc, names: Names = {}, values: Values = {}): Doc {
  const match = /^(?:SET (.+?))?\s*(?:REMOVE (.+?))?\s*(?:ADD (.+))?$/.exec(expression.trim());
  if (match === null || (match[1] === undefined && match[2] === undefined && match[3] === undefined)) fail(`update expression ${expression}`);
  const name = (token: string): string => (token.startsWith('#') ? (names[token] ?? fail(`unknown name ${token}`)) : token);
  const value = (token: string): unknown => (Object.hasOwn(values, token) ? values[token] : fail(`unknown value ${token}`));
  const next: Doc = structuredClone(base);
  // Split on the commas between clauses, not the one inside if_not_exists( , ).
  const sets = match[1] === undefined ? [] : match[1].split(/,\s*(?![^()]*\))/);
  for (const clause of sets) {
    const set = SET_CLAUSE.exec(clause.trim());
    if (set === null) fail(`set clause ${clause}`);
    const target = name(set[1] ?? '');
    if (set[2] !== undefined) {
      if (name(set[2]) !== target) fail('if_not_exists of another attribute');
      if (next[target] === undefined) next[target] = structuredClone(value(set[3] ?? ''));
    } else {
      next[target] = structuredClone(value(set[4] ?? ''));
    }
  }
  for (const target of match[2] === undefined ? [] : match[2].split(/,\s*/)) {
    if (!/^#?\w+$/.test(target.trim())) fail(`remove clause ${target}`);
    Reflect.deleteProperty(next, name(target.trim()));
  }
  const adds = match[3] === undefined ? [] : match[3].split(/,\s*/);
  for (const clause of adds) {
    const add = ADD_CLAUSE.exec(clause.trim());
    if (add === null) fail(`add clause ${clause}`);
    const target = name(add[1] ?? '');
    const amount = value(add[2] ?? '');
    const current = next[target] ?? 0;
    if (typeof amount !== 'number' || typeof current !== 'number') fail('ADD needs numbers');
    next[target] = current + amount;
  }
  return next;
}

export class ConditionTable {
  public readonly items = new Map<string, Doc>();
  /** Every TransactWriteItems that reached the table (committed or not), for shape assertions. */
  public readonly transactions: Doc[][] = [];
  /** Called once before the next TransactWriteItems is evaluated: a place to let a concurrent write in. */
  public beforeTransaction: (() => void) | undefined;
  public gets = 0;
  /** The next this-many TransactWriteItems are cancelled as `TransactionConflict` (a concurrent transaction on an item), writing nothing. */
  public conflictNext = 0;
  /** The most items one Query reads before it answers with a LastEvaluatedKey (DynamoDB's 1 MB page); unlimited when undefined. */
  public pageSize: number | undefined;
  public queries = 0;
  /** Single PutItem calls, and puts inside BatchWriteItem calls. */
  public puts = 0;
  public batchPuts = 0;

  public put(item: Doc): this {
    this.items.set(id(item as { pk: string; sk: string }), structuredClone(item));
    return this;
  }

  public get(pk: string, sk: string): Doc | undefined {
    const found = this.items.get(id({ pk, sk }));
    return found === undefined ? undefined : structuredClone(found);
  }

  /** The keys (`pk | sk`) whose partition key starts with `prefix`, sorted. */
  public keys(prefix = ''): string[] {
    return [...this.items.values()].filter((item) => String(item.pk).startsWith(prefix)).map((item) => `${String(item.pk)} | ${String(item.sk)}`).sort();
  }

  public get client(): DynamoDBDocumentClient {
    const send = (command: unknown): Promise<unknown> => {
      try {
        return Promise.resolve(this.#handle(command));
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error('condition table failure'));
      }
    };
    return { send } as unknown as DynamoDBDocumentClient;
  }

  #handle(command: unknown): unknown {
    if (command instanceof GetCommand) {
      this.gets += 1;
      const item = this.items.get(id(command.input.Key as { pk: string; sk: string }));
      return { Item: item === undefined ? undefined : structuredClone(item) };
    }
    if (command instanceof QueryCommand) {
      const values = command.input.ExpressionAttributeValues ?? {};
      const prefix = values[':prefix'] as string | undefined;
      const between = /\bBETWEEN\b/.test(command.input.KeyConditionExpression ?? '');
      this.queries += 1;
      const filter = command.input.FilterExpression;
      const inRange = [...this.items.values()]
        .filter((item) => item.pk === values[':pk'])
        .filter((item) => prefix === undefined || String(item.sk).startsWith(prefix))
        .filter((item) => !between || (String(item.sk) >= String(values[':from']) && String(item.sk) <= String(values[':to'])))
        .sort((a, b) => (String(a.sk) < String(b.sk) ? -1 : String(a.sk) > String(b.sk) ? 1 : 0));
      const ordered = command.input.ScanIndexForward === false ? inRange.reverse() : inRange;
      const startKey = command.input.ExclusiveStartKey as { sk?: string } | undefined;
      const from = startKey?.sk === undefined ? 0 : ordered.findIndex((item) => String(item.sk) === startKey.sk) + 1;
      // DynamoDB: Limit counts the items read, the filter then drops some of them.
      const cap = command.input.Limit === undefined ? this.pageSize : Math.min(command.input.Limit, this.pageSize ?? Infinity);
      const read = ordered.slice(from, cap === undefined ? undefined : from + cap);
      const last = read.at(-1);
      const more = from + read.length < ordered.length;
      const found = read
        .filter((item) => filter === undefined || evaluate(filter, item, command.input.ExpressionAttributeNames, values))
        .map((item) => structuredClone(item));
      return { Items: found, ...(cap !== undefined && more && last !== undefined ? { LastEvaluatedKey: { pk: last.pk, sk: last.sk } } : {}) };
    }
    if (command instanceof PutCommand) {
      this.puts += 1;
      const item = command.input.Item as Doc;
      const existing = this.items.get(id(item as { pk: string; sk: string }));
      const condition = command.input.ConditionExpression;
      if (condition !== undefined && !evaluate(condition, existing, command.input.ExpressionAttributeNames, command.input.ExpressionAttributeValues)) {
        throw new ConditionalCheckFailedException({ message: 'condition failed', $metadata: {} });
      }
      this.items.set(id(item as { pk: string; sk: string }), structuredClone(item));
      return {};
    }
    if (command instanceof UpdateCommand) {
      const key = command.input.Key as { pk: string; sk: string };
      const existing = this.items.get(id(key));
      const condition = command.input.ConditionExpression;
      const names = command.input.ExpressionAttributeNames;
      const values = command.input.ExpressionAttributeValues;
      if (condition !== undefined && !evaluate(condition, existing, names, values)) {
        throw new ConditionalCheckFailedException({ message: 'condition failed', $metadata: {} });
      }
      this.items.set(id(key), applyUpdate(String(command.input.UpdateExpression), existing ?? { ...key }, names, values));
      return {};
    }
    if (command instanceof DeleteCommand) {
      const key = command.input.Key as { pk: string; sk: string };
      const existing = this.items.get(id(key));
      const condition = command.input.ConditionExpression;
      if (condition !== undefined && !evaluate(condition, existing, command.input.ExpressionAttributeNames, command.input.ExpressionAttributeValues)) {
        throw new ConditionalCheckFailedException({ message: 'condition failed', $metadata: {} });
      }
      this.items.delete(id(key));
      return {};
    }
    if (command instanceof BatchGetCommand) {
      this.gets += 1;
      const responses: Record<string, Doc[]> = {};
      for (const [table, request] of Object.entries(command.input.RequestItems ?? {})) {
        responses[table] = (request.Keys ?? []).flatMap((key) => {
          const found = this.items.get(id(key as { pk: string; sk: string }));
          return found === undefined ? [] : [structuredClone(found)];
        });
      }
      return { Responses: responses };
    }
    if (command instanceof BatchWriteCommand) {
      for (const requests of Object.values(command.input.RequestItems ?? {})) {
        for (const request of requests) {
          const put = request.PutRequest?.Item as Doc | undefined;
          if (put !== undefined) {
            this.batchPuts += 1;
            this.items.set(id(put as { pk: string; sk: string }), structuredClone(put));
            continue;
          }
          const key = request.DeleteRequest?.Key as { pk: string; sk: string } | undefined;
          if (key === undefined) throw new Error('condition table: only deletes and puts in a batch');
          this.items.delete(id(key));
        }
      }
      return { UnprocessedItems: {} };
    }
    if (command instanceof TransactWriteCommand) return this.#transact(command.input.TransactItems ?? []);
    throw new Error('condition table: unexpected command');
  }

  #transact(entries: readonly Record<string, Doc | undefined>[]): unknown {
    this.transactions.push(structuredClone(entries) as Doc[]);
    const hook = this.beforeTransaction;
    this.beforeTransaction = undefined;
    hook?.();
    if (this.conflictNext > 0) {
      this.conflictNext -= 1;
      throw new TransactionCanceledException({ message: 'cancelled', $metadata: {}, CancellationReasons: entries.map(() => ({ Code: 'TransactionConflict' })) });
    }
    const staged = new Map<string, Doc>();
    const removed = new Set<string>();
    const codes = entries.map((entry): string => {
      const op = entry.Put ?? entry.Update ?? entry.Delete ?? entry.ConditionCheck ?? fail('unexpected transaction item');
      const key = (entry.Put === undefined ? op.Key : (op.Item as Doc)) as { pk: string; sk: string };
      const current = this.items.get(id(key));
      const condition = op.ConditionExpression as string | undefined;
      const names = op.ExpressionAttributeNames as Names | undefined;
      const values = op.ExpressionAttributeValues as Values | undefined;
      // DynamoDB refuses a name that no expression uses (a ValidationException); the in-memory table does the same.
      const expressions = `${typeof op.UpdateExpression === 'string' ? op.UpdateExpression : ''} ${condition ?? ''}`;
      for (const name of Object.keys(names ?? {})) {
        if (!expressions.includes(name)) throw new Error(`Value provided in ExpressionAttributeNames unused in expressions: keys: {${name}}`);
      }
      if (condition !== undefined && !evaluate(condition, current, names, values)) return 'ConditionalCheckFailed';
      if (entry.Put !== undefined) staged.set(id(key), structuredClone(op.Item as Doc));
      if (entry.Delete !== undefined) removed.add(id(key));
      if (entry.Update !== undefined) {
        const base = staged.get(id(key)) ?? current ?? { ...key };
        staged.set(id(key), applyUpdate(String(op.UpdateExpression), base, names, values));
      }
      return 'None';
    });
    if (codes.some((code) => code !== 'None')) {
      throw new TransactionCanceledException({ message: 'cancelled', $metadata: {}, CancellationReasons: codes.map((Code) => ({ Code })) });
    }
    for (const key of removed) this.items.delete(key);
    for (const [key, item] of staged) this.items.set(key, item);
    return {};
  }
}
