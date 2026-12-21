// An in-memory DynamoDB document client for the coach tests: GetCommand, PutCommand,
// UpdateCommand (`SET ... ADD ...`), TransactWriteCommand (Put, Update and ConditionCheck), and for the account deletion test QueryCommand
// (`pk = :pk`) and BatchWriteCommand (DeleteRequest). It implements exactly the condition forms
// the coach repository writes (clauses joined by OR and AND of `attribute_not_exists(a)`, `a = :v`,
// `a < :v`, `a <= :v` and `a > :v`); any other command or condition throws, so a new access pattern is noticed.
//
// Every send yields to the event loop first (a macrotask), so concurrent requests really
// interleave between their read and their write; a transaction applies all its items at once or
// none (TransactionCanceledException with one reason per item), as DynamoDB does.
import { ConditionalCheckFailedException, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { BatchWriteCommand, GetCommand, PutCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

export type Item = Record<string, unknown>;

interface Conditional {
  readonly ConditionExpression?: string | undefined;
  readonly ExpressionAttributeNames?: Record<string, string> | undefined;
  readonly ExpressionAttributeValues?: Record<string, unknown> | undefined;
}

const keyOf = (item: { pk?: unknown; sk?: unknown } | undefined): string => `${String(item?.pk)}\u0000${String(item?.sk)}`;

const nameOf = (token: string, names: Record<string, string>): string => (token.startsWith('#') ? (names[token] ?? token) : token);

/** One clause: attribute_not_exists(a), or `a = :v`, `a < :v`, `a <= :v`, `a > :v` (the comparisons on numbers). */
function clauseHolds(t: string, existing: Item | undefined, names: Record<string, string>, values: Record<string, unknown>): boolean {
  let m = /^attribute_not_exists\((#?\w+)\)$/.exec(t);
  if (m?.[1] !== undefined) return existing?.[nameOf(m[1], names)] === undefined;
  m = /^(#?\w+) (=|<|<=|>) (:\w+)$/.exec(t);
  if (m?.[1] === undefined || m[3] === undefined) throw new Error(`the fake table does not implement the condition ${t}`);
  const left = existing?.[nameOf(m[1], names)];
  const right = values[m[3]];
  if (left === undefined) return false;
  if (m[2] === '=') return left === right;
  if (typeof left !== 'number' || typeof right !== 'number') return false;
  if (m[2] === '<') return left < right;
  if (m[2] === '>') return left > right;
  return left <= right;
}

/** Clauses joined by OR of clauses joined by AND (AND binds first, as in DynamoDB). */
function holds(condition: Conditional, existing: Item | undefined): boolean {
  const expression = condition.ConditionExpression;
  if (expression === undefined) return true;
  const values = condition.ExpressionAttributeValues ?? {};
  const names = condition.ExpressionAttributeNames ?? {};
  return expression.split(' OR ').some((alternative) => alternative.split(' AND ').every((clause) => clauseHolds(clause.trim(), existing, names, values)));
}

interface Updating extends Conditional {
  readonly Key?: Record<string, unknown> | undefined;
  readonly UpdateExpression?: string | undefined;
}

/** `SET a = :x, #b = :y ADD c :z` (either part optional) applied to a copy of `existing`, or a new item from the key. */
function updated(update: Updating, existing: Item | undefined): Item {
  const names = update.ExpressionAttributeNames ?? {};
  const values = update.ExpressionAttributeValues ?? {};
  const item: Item = existing === undefined ? { ...update.Key } : structuredClone(existing);
  const m = /^(?:SET (.+?))?\s*(?:ADD (.+))?$/.exec(update.UpdateExpression ?? '');
  if (m === null) throw new Error('the fake table does not implement this update');
  for (const part of m[1]?.split(',') ?? []) {
    const [name, value] = part.split('=').map((token) => token.trim());
    if (name === undefined || value === undefined) throw new Error('the fake table does not implement this SET');
    item[nameOf(name, names)] = values[value];
  }
  for (const part of m[2]?.split(',') ?? []) {
    const [name, value] = part.trim().split(/\s+/);
    if (name === undefined || value === undefined) throw new Error('the fake table does not implement this ADD');
    const before = item[nameOf(name, names)];
    item[nameOf(name, names)] = (typeof before === 'number' ? before : 0) + Number(values[value]);
  }
  return item;
}

export class FakeTable {
  public readonly items = new Map<string, Item>();
  /** Every command's class name, in order. */
  public readonly commands: string[] = [];
  /** When set, every send fails with an error of this name. */
  public failWith: string | undefined;

  public put(item: Item): this {
    this.items.set(keyOf(item), structuredClone(item));
    return this;
  }

  public get(pk: string, sk: string): Item | undefined {
    return this.items.get(keyOf({ pk, sk }));
  }

  /** The items whose partition key starts with `prefix`. */
  public partition(prefix: string): Item[] {
    return [...this.items.values()].filter((item) => String(item.pk).startsWith(prefix));
  }

  public get client(): DynamoDBDocumentClient {
    const send = async (command: unknown): Promise<unknown> => {
      await new Promise((resolve) => setImmediate(resolve));
      this.commands.push((command as { constructor: { name: string } }).constructor.name);
      if (this.failWith !== undefined) throw Object.assign(new Error('table is down'), { name: this.failWith });
      return this.#handle(command);
    };
    return { send } as unknown as DynamoDBDocumentClient;
  }

  #handle(command: unknown): unknown {
    if (command instanceof GetCommand) {
      const found = this.items.get(keyOf(command.input.Key));
      return found === undefined ? {} : { Item: structuredClone(found) };
    }
    if (command instanceof PutCommand) {
      const item = command.input.Item ?? {};
      if (!holds(command.input, this.items.get(keyOf(item)))) throw new ConditionalCheckFailedException({ message: 'condition', $metadata: {} });
      this.put(item);
      return {};
    }
    if (command instanceof UpdateCommand) {
      const existing = this.items.get(keyOf(command.input.Key));
      if (!holds(command.input, existing)) throw new ConditionalCheckFailedException({ message: 'condition', $metadata: {} });
      this.put(updated(command.input, existing));
      return {};
    }
    if (command instanceof TransactWriteCommand) {
      const entries = command.input.TransactItems ?? [];
      const reasons = entries.map((entry) => {
        if (entry.Put !== undefined) return holds(entry.Put, this.items.get(keyOf(entry.Put.Item))) ? 'None' : 'ConditionalCheckFailed';
        if (entry.Update !== undefined) return holds(entry.Update, this.items.get(keyOf(entry.Update.Key))) ? 'None' : 'ConditionalCheckFailed';
        if (entry.ConditionCheck !== undefined) return holds(entry.ConditionCheck, this.items.get(keyOf(entry.ConditionCheck.Key))) ? 'None' : 'ConditionalCheckFailed';
        throw new Error('the fake table implements Put, Update and ConditionCheck in transactions only');
      });
      if (reasons.some((code) => code !== 'None')) {
        throw new TransactionCanceledException({ message: 'cancelled', $metadata: {}, CancellationReasons: reasons.map((Code) => ({ Code })) });
      }
      for (const entry of entries) {
        if (entry.Put !== undefined) this.put(entry.Put.Item ?? {});
        if (entry.Update !== undefined) this.put(updated(entry.Update, this.items.get(keyOf(entry.Update.Key))));
      }
      return {};
    }
    if (command instanceof QueryCommand) {
      if (command.input.KeyConditionExpression !== 'pk = :pk') throw new Error('the fake table implements `pk = :pk` queries only');
      const pk: unknown = command.input.ExpressionAttributeValues?.[':pk'];
      const items = [...this.items.values()].filter((item) => item.pk === pk).map((item) => (command.input.ProjectionExpression === 'pk, sk' ? { pk: item.pk, sk: item.sk } : structuredClone(item)));
      return { Items: items };
    }
    if (command instanceof BatchWriteCommand) {
      for (const requests of Object.values(command.input.RequestItems ?? {})) {
        for (const request of requests) {
          if (request.DeleteRequest === undefined) throw new Error('the fake table implements batch deletes only');
          this.items.delete(keyOf(request.DeleteRequest.Key));
        }
      }
      return { UnprocessedItems: {} };
    }
    throw new Error(`the fake table does not implement ${(command as { constructor: { name: string } }).constructor.name}`);
  }
}
