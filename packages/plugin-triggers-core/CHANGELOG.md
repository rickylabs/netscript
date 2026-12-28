# Changelog

All notable changes to this package are documented here.

## Unreleased

- Honor `DbError.retryable` in `TriggerProcessor` retry classification so non-retryable database
  errors move straight to the dead-letter path while transient database outages continue to retry.

- Publish factory-owned discovery axes and exclusions through `./discovery`.
