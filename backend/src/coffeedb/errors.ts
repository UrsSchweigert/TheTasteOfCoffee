// The typed failures of the CoffeeDB client (M7-T5, M7-T73; ADR 0053 point 4,
// ADR 0067). The lookup logs a fixed outcome word only, and every message is
// fixed text: no key, no URL, nothing from a response and no `cause`.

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
  | 'status'
  | 'content_type'
  | 'too_large'
  | 'malformed';

/** Any other call that gave no usable answer. */
export class CoffeeDbRequestError extends Error {
  public override readonly name = 'CoffeeDbRequestError';
  public readonly reason: CoffeeDbFailureReason;

  public constructor(reason: CoffeeDbFailureReason) {
    super('CoffeeDB request failed');
    this.reason = reason;
  }
}
