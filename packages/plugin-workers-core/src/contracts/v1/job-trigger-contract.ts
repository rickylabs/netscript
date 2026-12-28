/** Record-shaped payload supported by the workers trigger wire schema. */
export type JobPayloadRecord = Readonly<Record<string, unknown>>;

/** Literal job-id-to-payload registry accepted by typed workers clients. */
export type JobPayloadRegistry = Readonly<Record<string, JobPayloadRecord>>;

/** Input accepted by `triggerJob`, optionally bound to a literal payload registry. */
export type JobTriggerInput<
  TPayloads extends JobPayloadRegistry = JobPayloadRegistry,
> = string extends keyof TPayloads ? Readonly<
    {
      /** Required merged input id; REST obtains it from `{id}`, not the request body. */
      id: string;
      payload?: JobPayloadRecord;
      priority?: number;
      delay?: number;
      correlationId?: string;
      traceparent?: string;
      tracestate?: string;
      /**
       * Stable key of this trigger, at most 256 characters. The same key and payload give the first
       * receipt again and one run. Reusing the key with another payload is a validation error.
       */
      idempotencyKey?: string;
    }
  >
  : {
    [TId in keyof TPayloads & string]: Readonly<
      & {
        id: TId;
        priority?: number;
        delay?: number;
        correlationId?: string;
        traceparent?: string;
        tracestate?: string;
        /**
         * Stable key of this trigger, at most 256 characters. The same key and payload give the first
         * receipt again and one run. Reusing the key with another payload is a validation error.
         */
        idempotencyKey?: string;
      }
      & (undefined extends TPayloads[TId] ? Readonly<{ payload?: TPayloads[TId] }>
        : Readonly<{ payload: TPayloads[TId] }>)
    >;
  }[keyof TPayloads & string];
