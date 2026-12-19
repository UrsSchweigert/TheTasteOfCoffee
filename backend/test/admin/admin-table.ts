// An in-memory DynamoDB document client for the admin read tests: GetCommand,
// QueryCommand (the key condition forms of AdminRepository on the table and on
// `gsi1`, Limit, ExclusiveStartKey, Select COUNT, ScanIndexForward) and the Put
// and TransactWrite of Puts that AuditRepository sends, so the audit items in it
// are the real ones. Any other command throws, so a new access pattern is noticed.
// A Limit that is reached always comes back with a LastEvaluatedKey, as DynamoDB does.
import { ConditionalCheckFailedException, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { GetCommand, PutCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

export type Item = Record<string, unknown>;

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

interface Conditional {
  readonly ConditionExpression?: string | undefined;
  readonly ExpressionAttributeNames?: Record<string, string> | undefined;
  readonly ExpressionAttributeValues?: Record<string, unknown> | undefined;
}

/** The condition forms of the writes: clauses joined by OR, or by AND, of attribute_exists, attribute_not_exists, `=`, `<>` and `>`. No parentheses. */
function holds(condition: Conditional, existing: Item | undefined): boolean {
  const expression = condition.ConditionExpression;
  if (expression === undefined) return true;
  const names = condition.ExpressionAttributeNames ?? {};
  const values = condition.ExpressionAttributeValues ?? {};
  const attribute = (name: string): unknown => existing?.[names[name] ?? name];
  const clause = (text_: string): boolean => {
    const t = text_.trim();
    let m = /^attribute_exists\((#?\w+)\)$/.exec(t);
    if (m?.[1] !== undefined) return attribute(m[1]) !== undefined;
    m = /^attribute_not_exists\((#?\w+)\)$/.exec(t);
    if (m?.[1] !== undefined) return attribute(m[1]) === undefined;
    m = /^(#?\w+) (=|<>|>) (:\w+)$/.exec(t);
    if (m?.[1] === undefined || m[3] === undefined) throw new Error(`the admin table does not implement the condition ${t}`);
    const left = attribute(m[1]);
    const right = values[m[3]];
    if (m[2] === '=') return left === right;
    // A comparison with an attribute that is not there is false, `<>` included.
    if (left === undefined) return false;
    if (m[2] === '<>') return left !== right;
    return typeof left === 'number' && typeof right === 'number' && left > right;
  };
  return expression.split(' OR ').some((alternative) => alternative.split(' AND ').every(clause));
}

export class AdminTable {
  public readonly items = new Map<string, Item>();
  public queries: { index: string | undefined; condition: string | undefined }[] = [];
  /** Every send fails with this error name. */
  public broken = false;

  public put(item: Item): this {
    this.items.set(`${text(item.pk)}\u0000${text(item.sk)}`, structuredClone(item));
    return this;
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
    if (this.broken) throw Object.assign(new Error('table is down'), { name: 'InternalServerError' });
    if (command instanceof GetCommand) {
      const key = command.input.Key ?? {};
      const found = this.items.get(`${text(key.pk)}\u0000${text(key.sk)}`);
      return found === undefined ? {} : { Item: structuredClone(found) };
    }
    if (command instanceof PutCommand) {
      if (!holds(command.input, this.items.get(`${text(command.input.Item?.pk)}\u0000${text(command.input.Item?.sk)}`))) throw new ConditionalCheckFailedException({ message: 'condition', $metadata: {} });
      this.#putAll([command.input.Item ?? {}]);
      return {};
    }
    if (command instanceof TransactWriteCommand) return this.#transact(command.input.TransactItems ?? []);
    if (command instanceof QueryCommand) return this.#query(command.input);
    throw new Error('the admin table does not implement this command');
  }

  /** All or nothing: every condition is checked against the table as it was, then the writes are made. */
  #transact(entries: NonNullable<ConstructorParameters<typeof TransactWriteCommand>[0]['TransactItems']>): unknown {
    this.transactions += 1;
    this.beforeTransaction?.();
    const at = (key: Item | undefined): string => `${text(key?.pk)}\u0000${text(key?.sk)}`;
    // DynamoDB refuses a transaction that names one item twice.
    const targets = entries.map((entry) => {
      const op = entry.Put ?? entry.Delete ?? entry.ConditionCheck;
      return at(entry.Put === undefined ? (op as { Key?: Item }).Key : entry.Put.Item);
    });
    if (new Set(targets).size !== targets.length) throw Object.assign(new Error('Transaction request cannot include multiple operations on one item'), { name: 'ValidationException' });
    const reasons = entries.map((entry) => {
      const op = entry.Put ?? entry.Delete ?? entry.ConditionCheck;
      const key = entry.Put === undefined ? (op as { Key?: Item }).Key : entry.Put.Item;
      const conditional = op as Conditional | undefined;
      const existing = this.items.get(at(key));
      // A Put with no condition overwrites, as in DynamoDB; the old fake refused every repeat, which only audit puts (conditional) rely on.
      return { Code: conditional !== undefined && holds(conditional, existing) ? 'None' : 'ConditionalCheckFailed' };
    });
    if (reasons.some((reason) => reason.Code !== 'None')) {
      throw new TransactionCanceledException({ message: 'cancelled', $metadata: {}, CancellationReasons: reasons });
    }
    for (const entry of entries) {
      if (entry.Put !== undefined) this.put(entry.Put.Item ?? {});
      if (entry.Delete !== undefined) this.items.delete(at(entry.Delete.Key));
    }
    return {};
  }

  /** Runs at the start of each transaction, before its conditions are checked: a test's way of letting another writer in between a read and the write. */
  public beforeTransaction: (() => void) | undefined;

  /** Transactions sent, cancelled ones included. */
  public transactions = 0;

  #putAll(puts: Item[]): void {
    for (const item of puts) {
      if (this.items.has(`${text(item.pk)}\u0000${text(item.sk)}`)) throw new ConditionalCheckFailedException({ message: 'exists', $metadata: {} });
    }
    for (const item of puts) this.put(item);
  }

  #query(input: NonNullable<ConstructorParameters<typeof QueryCommand>[0]>): unknown {
    const values = input.ExpressionAttributeValues ?? {};
    const condition = input.KeyConditionExpression ?? '';
    this.queries.push({ index: input.IndexName, condition });
    const indexed = input.IndexName === 'gsi1';
    if (input.IndexName !== undefined && !indexed) throw new Error('unknown index');
    const partitionAttribute = indexed ? 'gsi1pk' : 'pk';
    const sortAttribute = indexed ? 'gsi1sk' : 'sk';
    const partition = text(values[indexed ? ':p' : ':pk']);
    // The aggregate reads write the key condition without names.
    const bare = condition === 'pk = :pk';
    let inRange = (_sort: string): boolean => true;
    const name = indexed ? '#s' : '#sk';
    if (bare || condition === (indexed ? '#p = :p' : '#pk = :pk')) {
      // the whole partition
    } else if (condition === `${indexed ? '#p = :p' : '#pk = :pk'} AND ${name} < :${indexed ? 'after' : 'below'}`) {
      const bound = text(values[indexed ? ':after' : ':below']);
      inRange = (sort) => sort < bound;
    } else if (condition === '#pk = :pk AND #sk > :after') {
      const bound = text(values[':after']);
      inRange = (sort) => sort > bound;
    } else if (condition === `${indexed ? '#p = :p' : '#pk = :pk'} AND ${name} BETWEEN :from AND :to`) {
      const [from, to] = [text(values[':from']), text(values[':to'])];
      inRange = (sort) => sort >= from && sort <= to;
    } else if (condition === '#pk = :pk AND begins_with(#sk, :prefix)') {
      const prefix = text(values[':prefix']);
      inRange = (sort) => sort.startsWith(prefix);
    } else {
      throw new Error(`the admin table does not implement the key condition ${condition}`);
    }
    let rows = [...this.items.values()]
      .filter((item) => text(item[partitionAttribute]) === partition && inRange(text(item[sortAttribute])))
      .sort((a, b) => (text(a[sortAttribute]) < text(b[sortAttribute]) ? -1 : text(a[sortAttribute]) > text(b[sortAttribute]) ? 1 : 0));
    if (input.ScanIndexForward === false) rows = rows.reverse();
    // On the index the position is the index's sort attribute (the table's sort key is the same for every bean).
    const start: unknown = indexed ? input.ExclusiveStartKey?.gsi1sk : input.ExclusiveStartKey?.sk;
    if (typeof start === 'string') {
      const at = rows.findIndex((row) => text(row[sortAttribute]) === start);
      rows = rows.slice(at + 1);
    }
    const limited = input.Limit === undefined ? rows : rows.slice(0, input.Limit);
    // A FilterExpression drops items after they were read (the page and its LastEvaluatedKey are decided before it), as in DynamoDB.
    const kept = input.FilterExpression === undefined ? limited : limited.filter((row) => holds({ ConditionExpression: input.FilterExpression, ExpressionAttributeNames: input.ExpressionAttributeNames, ExpressionAttributeValues: input.ExpressionAttributeValues }, row));
    const last = limited[limited.length - 1];
    const more = input.Limit !== undefined && limited.length === input.Limit;
    const page = {
      Count: kept.length,
      ...(more && last !== undefined ? { LastEvaluatedKey: indexed ? { pk: last.pk, sk: last.sk, gsi1pk: last.gsi1pk, gsi1sk: last.gsi1sk } : { pk: last.pk, sk: last.sk } } : {}),
    };
    return input.Select === 'COUNT' ? page : { ...page, Items: kept.map((row) => structuredClone(row)) };
  }
}
