---
type: reference
title: Diagrams and drawings
status: shipped
task: See every kind of diagram on one page
when: You check the look and the keyboard of the diagrams
symbols:
  - '@netscript/sdk/client#safe'
---

<!-- role: title -->

# Diagrams and drawings

<!-- role: lede -->

Every kind of diagram on one page. The tests and the pictures use it.

<!-- role: figure -->

```mermaid
erDiagram
  AuthUser {
    String id PK
    String email UK
    String name
    Boolean emailVerified
  }
  AuthSession {
    String id PK
    String userId FK
    String token UK
    DateTime expiresAt
    String ipAddress
  }
  AuthAccount {
    String id PK
    String userId FK
    String providerId
    String accountId
    String scope
  }
  AuthUser ||--o{ AuthSession : "signs in with"
  AuthUser ||--o{ AuthAccount : "is linked to"
```

<!-- role: figure -->

```mermaid
flowchart TB
  wait{"Does the caller need the result?"}
  steps{"Several steps, a timer or an undo?"}
  start{"What starts it?"}
  wait -->|Yes| operation["Contract operation<br/>Runs inside the request"]
  wait -->|No| steps
  steps -->|Yes| saga["Saga"]
  steps -->|No| start
  start -->|Your code| job["Job"]
  start -->|A webhook, a file or a schedule| trigger["Trigger"]
```

<!-- role: figure -->

```mermaid
%% The queue and the dead letters are stores. The worker is the part that retries.
flowchart LR
  web["Web app<br/>triggerJob"] --> api["workers-api"]
  api --> queue[("Queue<br/>Garnet")]
  subgraph process["Worker process"]
    worker["send-invitation<br/>5 retries, 1 to 16 s apart"]:::strong
  end
  queue -->|lease, 60 s| worker
  worker -->|idempotency key| mail["Mail server"]
  worker -.->|after the last retry| dead[("Dead letters")]
```

<!-- role: figure -->

```mermaid
sequenceDiagram
  participant web as Web app
  participant members
  participant db as Database
  web->>members: POST /members/invitations
  members->>members: Check session, access, size and input
  members->>db: Read the member by email
  db-->>members: Maya Rossi
  members-->>web: 409 ALREADY_MEMBER
```

<!-- role: figure -->

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> running: a worker starts it
  running --> completed: the handler succeeds
  running --> failed: the last retry fails
  running --> timeout: the time limit ends
  completed --> [*]
```

<!-- role: figure -->

```drawing
jobs
```

<!-- role: figure -->

```drawing
workflow
```

<!-- role: figure -->

```drawing
stream
```
