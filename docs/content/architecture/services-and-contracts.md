---
type: overview
title: Services and contracts
status: planned
task: Follow a request from an SDK client to a service
when: You are choosing where to start in the documentation
---

<!-- role: title -->

# Services and contracts

<!-- role: lede -->

The client uses the same contract for HTTP and in-process calls. The service checks access and
validates the input before the handler runs. A transactional command can store a change and an
outbox entry together.

<!-- role: section -->

## Related pages

<!-- role: body -->

- [Define a contract](/guides/apis/define-a-contract/)
- [Create a client](/reference/sdk/client/)
