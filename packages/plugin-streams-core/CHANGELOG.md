# Changelog

## Unreleased

- Add `createStreamReadFetch` to the root and `./config`. It wraps the fetch function of a stream
  reader, rejects redirects with an error that is not retried, and can be called as a method.

- Publish factory-owned discovery axes and exclusions through `./discovery`.

- Add the checked command sink awaiting actual stream delivery; serialize existing message identity in State Protocol headers.
