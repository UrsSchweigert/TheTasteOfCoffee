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
  | 'offer_store'
  | 'feed_id'
  | 'picture_hosts'
  | 'photo_bucket'
  | 'feed_key_unreadable'
  | 'feed_key_invalid'
  | 'feed_network'
  | 'feed_timeout'
  | 'feed_redirect'
  | 'feed_status'
  | 'feed_too_large'
  | 'feed_body'
  | 'feed_columns'
  | 'picture_store'
  | 'picture_delete'
  | 'unexpected';

export class AwinScanError extends Error {
  public override readonly name = 'AwinScanError';
  public readonly reason: AwinScanFailure;

  public constructor(reason: AwinScanFailure) {
    super(reason);
    this.reason = reason;
  }
}
