FROM denoland/deno:2.9.8

WORKDIR /app
COPY deno.json ./
COPY packages/ ./packages/
COPY fixtures/ ./fixtures/

RUN deno cache --no-lock --unstable-kv --config /app/deno.json /app/fixtures/guarded-workload.ts

ENTRYPOINT ["deno", "run", "--no-lock", "--allow-all", "--unstable-kv", "--config", "/app/deno.json", "/app/fixtures/guarded-workload.ts"]
