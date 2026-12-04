// An in-memory DynamoDB document client for the audit tests: PutCommand and
// TransactWriteCommand of Puts, each only with `attribute_not_exists(pk)` (the
// audit items are append-only). Anything else throws, so a test notices an
// update, a delete or a read.
import { ConditionalCheckFailedException, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { PutCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

export type AuditItem = Record<string, unknown>;

interface PutInput {
  readonly Item?: AuditItem | undefined;
  readonly ConditionExpression?: string | undefined;
}

const keyOf = (item: AuditItem): string => `${String(item.pk)}|${String(item.sk)}`;

export class AuditTable {
  public readonly items = new Map<string, AuditItem>();
  /** Every send is refused with an error of this name. */
  public broken = false;
  public sends = 0;

  public get client(): DynamoDBDocumentClient {
    const send = (command: unknown): Promise<unknown> => {
      this.sends += 1;
      try {
        this.#handle(command);
        return Promise.resolve({});
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error('fake table failure'));
      }
    };
    return { send } as unknown as DynamoDBDocumentClient;
  }

  /** The records of the monthly log (not the per-account copies or the markers), oldest first. */
  public records(): AuditItem[] {
    return [...this.items.values()].filter((item) => String(item.pk).startsWith('AUDIT#')).sort((a, b) => (String(a.sk) < String(b.sk) ? -1 : 1));
  }

  #handle(command: unknown): void {
    if (this.broken) throw Object.assign(new Error('table is down: secret detail'), { name: 'InternalServerError' });
    if (command instanceof PutCommand) {
      this.#putAll([command.input], () => new ConditionalCheckFailedException({ message: 'exists', $metadata: {} }));
      return;
    }
    if (command instanceof TransactWriteCommand) {
      const puts = (command.input.TransactItems ?? []).map((item) => {
        if (item.Put === undefined) throw new Error('the audit table only takes puts');
        return item.Put;
      });
      this.#putAll(puts, (failed) => {
        const reasons = puts.map((_, index) => ({ Code: failed.has(index) ? 'ConditionalCheckFailed' : 'None' }));
        return new TransactionCanceledException({ message: 'cancelled', $metadata: {}, CancellationReasons: reasons });
      });
      return;
    }
    throw new Error('the audit table does not implement this command');
  }

  #putAll(puts: readonly PutInput[], refusal: (failed: Set<number>) => Error): void {
    const failed = new Set<number>();
    puts.forEach((put, index) => {
      if (put.ConditionExpression !== 'attribute_not_exists(pk)') throw new Error('an audit put must not overwrite');
      if (this.items.has(keyOf(put.Item ?? {}))) failed.add(index);
    });
    if (failed.size > 0) throw refusal(failed);
    for (const put of puts) this.items.set(keyOf(put.Item ?? {}), structuredClone(put.Item ?? {}));
  }
}
