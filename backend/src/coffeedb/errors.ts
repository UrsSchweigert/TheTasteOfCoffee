// The typed failures of the CoffeeDB client (M7-T5, ADR 0053 points 1 and 4).
// The import logs a class name only (M7-T7), so every message is fixed text:
// no key, no URL, nothing from a response and no `cause`.

/** Why the key could not be used. */
export type CoffeeDbConfigurationReason = 'parameter_name' | 'unreadable' | 'not_secure_string' | 'malformed_key';

/** COFFEEDB_KEY_PARAMETER or the parameter behind it is missing or unusable; no call was made. */
export class CoffeeDbConfigurationError extends Error {
  public override readonly name = 'CoffeeDbConfigurationError';
  public readonly reason: CoffeeDbConfigurationReason;

  public constructor(reason: CoffeeDbConfigurationReason) {
    super('CoffeeDB key not usable');
    this.reason = reason;
  }
}

/** `403 access_withdrawn`: CoffeeDB has ended the access. The owner has to act (ADR 0053 point 12). */
export class CoffeeDbAccessWithdrawnError extends Error {
  public override readonly name = 'CoffeeDbAccessWithdrawnError';

  public constructor() {
    super('CoffeeDB access withdrawn');
  }
}

export type CoffeeDbFailureReason =
  | 'invalid_request'
  | 'timeout'
  | 'network'
  | 'redirect'
  | 'unauthorized'
  | 'forbidden'
  /** The plan does not allow a cursor walk. */
  | 'bulk_export_not_allowed'
  | 'status'
  | 'content_type'
  | 'too_large'
  | 'malformed';

/** Any other call that gave no usable page. */
export class CoffeeDbRequestError extends Error {
  public override readonly name = 'CoffeeDbRequestError';
  public readonly reason: CoffeeDbFailureReason;

  public constructor(reason: CoffeeDbFailureReason) {
    super('CoffeeDB request failed');
    this.reason = reason;
  }
}
