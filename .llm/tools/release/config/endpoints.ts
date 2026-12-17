/** Central maintenance point for external endpoints used by release automation. */

/** JSR management API used to provision packages and reconcile their settings. */
export const JSR_API_BASE_URL = 'https://api.jsr.io';

/** Public JSR registry metadata used for immutable version discovery. */
export const JSR_REGISTRY_BASE_URL = 'https://jsr.io';

/** GitHub REST API used to open release PRs, publish releases, and read commit statuses. */
export const GITHUB_API_BASE_URL = 'https://api.github.com';

/** Sigstore Rekor transparency log API used to verify JSR SLSA/OIDC provenance attestations. */
export const REKOR_API_BASE_URL = 'https://rekor.sigstore.dev';
