/**
 * The runtime plugin catalog, keyed by installation. Version observation, health, quarantine,
 * update availability, and doctor freshness are independent, so a plugin with no UI, an
 * unobserved running plugin, and an unhealthy plugin with an update are all representable. The
 * Fresh adapter implements the catalog; this module holds the contract only.
 *
 * @module
 */

import type { ContributionDiagnosisState, ContributionIdentity } from '@netscript/devtools-core';

/** Every {@linkcode PluginHealthStatus}. */
export const PLUGIN_HEALTH_STATUSES = ['Healthy', 'Degraded', 'Unhealthy', 'Unverified'] as const;

/**
 * A plugin's observed health. `'Unverified'` means no live observation exists; it is never
 * reported as `'Healthy'`.
 */
export type PluginHealthStatus = (typeof PLUGIN_HEALTH_STATUSES)[number];

/** One installation in the catalog. */
export interface FrontendPluginCatalogEntry {
  /** The installation's identity quartet. */
  readonly identity: ContributionIdentity;
  /** Display name. */
  readonly displayName: string;
  /** The version linked into the app. */
  readonly linkedVersion: string;
  /** The version the running process reports; `null` when the process is unobserved. */
  readonly observedVersion: string | null;
  /** Latest health observation. */
  readonly health: {
    /** Current status. */
    readonly status: PluginHealthStatus;
    /** When the status was observed. */
    readonly observedAt: string;
    /** Status message. */
    readonly message?: string;
    /** The previous verified observation, kept while the current one is `'Unverified'`. */
    readonly lastKnown?: {
      /** Previous status. */
      readonly status: PluginHealthStatus;
      /** When it was observed. */
      readonly observedAt: string;
    };
  };
  /** Quarantine state of the installation's contributions. */
  readonly quarantine: {
    /** Whether any contribution is quarantined. */
    readonly quarantined: boolean;
    /** The diagnosis states that apply. */
    readonly diagnosisStates: readonly ContributionDiagnosisState[];
    /** Fully-qualified ids of the quarantined contributions. */
    readonly quarantinedContributionIds: readonly string[];
  };
  /** Update availability. */
  readonly updateAvailable: {
    /** Whether a newer version exists. */
    readonly available: boolean;
    /** The newer version. */
    readonly targetVersion?: string;
  };
  /** Freshness of the doctor data. */
  readonly freshness: {
    /** When `plugin doctor` last ran; `null` when never. */
    readonly doctorCheckedAt: string | null;
    /** Whether the data is stale. */
    readonly stale: boolean;
    /** Where the data came from. */
    readonly source: 'runtime' | 'doctor' | 'cached';
  };
  /** Fully-qualified ids of the installation's contributions; may be empty. */
  readonly contributions: readonly string[];
  /** Zone ids the installation contributes to. */
  readonly zones: readonly string[];
}

/** Read access to the catalog. */
export interface FrontendPluginCatalog {
  /**
   * List every installation.
   *
   * @returns Every catalog entry.
   */
  list(): readonly FrontendPluginCatalogEntry[];
  /**
   * Look up one installation.
   *
   * @param installationId The host-assigned installation id.
   * @returns The entry, or `undefined` when the installation is unknown.
   */
  getByInstallation(installationId: string): FrontendPluginCatalogEntry | undefined;
  /**
   * List the installations contributing to one zone.
   *
   * @param zoneId A version-suffixed zone id.
   * @returns The contributing entries.
   */
  forZone(zoneId: string): readonly FrontendPluginCatalogEntry[];
}
