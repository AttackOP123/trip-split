/**
 * Shared HTTP-aware domain error hierarchy (safe for both Node API and browser modules).
 */

/**
 * Structured application error carrying an HTTP status code and optional metadata.
 */
export class AppError extends Error {
  /**
   * @param {number} status
   * @param {string} message
   * @param {Record<string, unknown>} [extras={}]
   */
  constructor(status, message, extras = {}) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.extras = extras;
  }
}

/**
 * Optimistic concurrency conflict error (HTTP 409) carrying the latest persisted trip version.
 */
export class ConflictError extends AppError {
  /**
   * @param {string} message
   * @param {number} latestVersion
   */
  constructor(message, latestVersion) {
    super(409, message, { conflict: true, latestVersion });
    this.name = 'ConflictError';
    this.latestVersion = latestVersion;
  }
}
