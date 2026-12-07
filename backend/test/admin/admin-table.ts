// An in-memory DynamoDB document client for the admin read tests: GetCommand,
// QueryCommand (the key condition forms of AdminRepository on the table and on
// `gsi1`, Limit, ExclusiveStartKey, Select COUNT, ScanIndexForward) and the Put
// and TransactWrite of Puts that AuditRepository sends, so the audit items in it
// are the real ones. Any other command throws, so a new access pattern is noticed.
// A Limit that is reached always comes back with a LastEvaluatedKey, as DynamoDB does.
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { GetCommand, PutCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

export type Item = Record<string, unknown>;

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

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
      this.#putAll([command.input.Item ?? {}]);
      return {};
    }
    if (command instanceof TransactWriteCommand) {
      this.#putAll((command.input.TransactItems ?? []).map((entry) => entry.Put?.Item ?? {}));
      return {};
    }
    if (command instanceof QueryCommand) return this.#query(command.input);
    throw new Error('the admin table does not implement this command');
  }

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
    let inRange = (_sort: string): boolean => true;
    const name = indexed ? '#s' : '#sk';
    if (condition === (indexed ? '#p = :p' : '#pk = :pk')) {
      // the whole partition
    } else if (condition === `${indexed ? '#p = :p' : '#pk = :pk'} AND ${name} < :${indexed ? 'after' : 'below'}`) {
      const bound = text(values[indexed ? ':after' : ':below']);
      inRange = (sort) => sort < bound;
    } else if (condition === '#pk = :pk AND #sk > :after') {
      const bound = text(values[':after']);
      inRange = (sort) => sort > bound;
    } else if (condition === '#pk = :pk AND #sk BETWEEN :from AND :to') {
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
    const start: unknown = input.ExclusiveStartKey?.sk;
    if (typeof start === 'string') {
      const at = rows.findIndex((row) => text(row.sk) === start);
      rows = rows.slice(at + 1);
    }
    const limited = input.Limit === undefined ? rows : rows.slice(0, input.Limit);
    const last = limited[limited.length - 1];
    const more = input.Limit !== undefined && limited.length === input.Limit;
    const page = { Count: limited.length, ...(more && last !== undefined ? { LastEvaluatedKey: { pk: last.pk, sk: last.sk } } : {}) };
    return input.Select === 'COUNT' ? page : { ...page, Items: limited.map((row) => structuredClone(row)) };
  }
}
