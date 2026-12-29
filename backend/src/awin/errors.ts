/**
 * Why a scan failed, as a fixed word. The message is the word and nothing else:
 * no token, no offer text, no address and no cause, because the Lambda runtime
 * logs a thrown error.
 */
export type AwinScanFailure =
  | 'table_name'
  | 'publisher_id'
  | 'merchant_list'
  | 'switch_unread'
  | 'token_unreadable'
  | 'token_invalid'
  | 'network'
  | 'timeout'
  | 'redirect'
  | 'status'
  | 'bad_body'
  | 'store'
  | 'unexpected';

export class AwinScanError extends Error {
  public override readonly name = 'AwinScanError';
  public readonly reason: AwinScanFailure;

  public constructor(reason: AwinScanFailure) {
    super(reason);
    this.reason = reason;
  }
}
