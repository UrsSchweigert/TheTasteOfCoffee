// An in-memory DynamoDB document client that evaluates condition expressions, for the
// subscription tests (M4-T10): GetItem, Query (one partition, optional begins_with on the
// sort key), DeleteItem, BatchWriteItem (deletes) and TransactWriteItems (Put, Update with
// `SET path = :value`, ConditionCheck, all or nothing). Condition grammar: attribute_exists,
// attribute_not_exists, = <> < <= > >=, AND, OR and parentheses, with #names, :values and
// dotted paths. Anything else throws, so a test notices a new expression shape.
import { ConditionalCheckFailedException, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { BatchWriteCommand, DeleteCommand, GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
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

const TOKEN = /\s*(attribute_not_exists|attribute_exists|\(|\)|AND\b|OR\b|<>|<=|>=|=|<|>|[#:]?[A-Za-z_][A-Za-z0-9_.#]*)/y;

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
        if (typeof left !== 'number' || typeof right !== 'number') return fail('ordering needs numbers');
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

export class ConditionTable {
  public readonly items = new Map<string, Doc>();
  /** Every TransactWriteItems that reached the table (committed or not), for shape assertions. */
  public readonly transactions: Doc[][] = [];
  /** Called once before the next TransactWriteItems is evaluated: a place to let a concurrent write in. */
  public beforeTransaction: (() => void) | undefined;
  public gets = 0;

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
      const found = [...this.items.values()]
        .filter((item) => item.pk === values[':pk'] && (prefix === undefined || String(item.sk).startsWith(prefix)))
        .sort((a, b) => String(a.sk).localeCompare(String(b.sk)))
        .map((item) => structuredClone(item));
      return { Items: found };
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
    if (command instanceof BatchWriteCommand) {
      for (const requests of Object.values(command.input.RequestItems ?? {})) {
        for (const request of requests) {
          const key = request.DeleteRequest?.Key as { pk: string; sk: string } | undefined;
          if (key === undefined) throw new Error('condition table: only deletes in a batch');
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
    const staged = new Map<string, Doc>();
    const codes = entries.map((entry): string => {
      const op = entry.Put ?? entry.Update ?? entry.ConditionCheck ?? fail('unexpected transaction item');
      const key = (entry.Put === undefined ? op.Key : (op.Item as Doc)) as { pk: string; sk: string };
      const current = this.items.get(id(key));
      const condition = op.ConditionExpression as string | undefined;
      const names = op.ExpressionAttributeNames as Names | undefined;
      const values = op.ExpressionAttributeValues as Values | undefined;
      if (condition !== undefined && !evaluate(condition, current, names, values)) return 'ConditionalCheckFailed';
      if (entry.Put !== undefined) staged.set(id(key), structuredClone(op.Item as Doc));
      if (entry.Update !== undefined) {
        const expression = String(op.UpdateExpression);
        const match = /^SET (#?\w+) = (:\w+)$/.exec(expression);
        if (match === null) fail(`update expression ${expression}`);
        const name = match[1] ?? '';
        const attribute = name.startsWith('#') ? (names?.[name] ?? fail('unknown name')) : name;
        const base = staged.get(id(key)) ?? current ?? { ...key };
        staged.set(id(key), { ...structuredClone(base), [attribute]: structuredClone(values?.[match[2] ?? '']) });
      }
      return 'None';
    });
    if (codes.some((code) => code !== 'None')) {
      throw new TransactionCanceledException({ message: 'cancelled', $metadata: {}, CancellationReasons: codes.map((Code) => ({ Code })) });
    }
    for (const [key, item] of staged) this.items.set(key, item);
    return {};
  }
}
