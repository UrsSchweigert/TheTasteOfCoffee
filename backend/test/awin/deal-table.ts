// An in-memory document client with the two commands the deal list uses, GetItem
// and PutItem; any other throws. DynamoDB Local runs the store in
// test/integration/awin-deals.test.ts.
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

type Item = Record<string, unknown>;

const id = (pk: unknown, sk: unknown): string => `${String(pk)}|${String(sk)}`;

export class DealTable {
  readonly #items = new Map<string, Item>();
  /** The key of every PutItem, in order. */
  public readonly writes: { pk: unknown; sk: unknown }[] = [];

  public put(item: Item): void {
    this.#items.set(id(item.pk, item.sk), structuredClone(item));
  }

  public get(pk: string, sk: string): Item | undefined {
    return structuredClone(this.#items.get(id(pk, sk)));
  }

  public get client(): DynamoDBDocumentClient {
    const send = (command: unknown): Promise<unknown> => {
      if (command instanceof PutCommand) {
        const item = command.input.Item ?? {};
        this.writes.push({ pk: item.pk, sk: item.sk });
        this.put(item);
        return Promise.resolve({});
      }
      if (command instanceof GetCommand) return Promise.resolve({ Item: this.get(String(command.input.Key?.pk), String(command.input.Key?.sk)) });
      return Promise.reject(new Error('unexpected command'));
    };
    return { send } as unknown as DynamoDBDocumentClient;
  }
}
