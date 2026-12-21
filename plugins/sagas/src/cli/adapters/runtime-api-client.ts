import { pluginApiHeaders } from '@netscript/service/internal-credential';

/** Minimal JSON request accepted by the sagas runtime API client. */
export type SagasRuntimeRequest = Readonly<{
  method?: 'GET' | 'POST';
  query?: Readonly<Record<string, string | number | boolean | undefined>>;
  body?: unknown;
}>;

/** Runtime API seam consumed by durable sagas CLI commands. */
export interface SagasRuntimeApiClient {
  /** Request a sagas API route and return its decoded JSON body. */
  request(path: string, request?: SagasRuntimeRequest): Promise<unknown>;
}

/** Options for the fetch-backed sagas runtime API adapter. */
export type FetchSagasRuntimeApiClientOptions = Readonly<{
  baseUrl?: string;
  fetcher?: typeof fetch;
}>;

/** Fetch-backed adapter for the sagas OpenAPI projection. */
export class FetchSagasRuntimeApiClient implements SagasRuntimeApiClient {
  readonly #baseUrl?: string;
  readonly #fetcher: typeof fetch;
  readonly #managed: boolean;

  /** Create a client targeting an explicit or Aspire-discovered sagas API. */
  constructor(options: FetchSagasRuntimeApiClientOptions = {}) {
    const discoveredUrl = options.baseUrl ??
      Deno.env.get('services__sagas-api__https__0') ??
      Deno.env.get('services__sagas-api__http__0') ??
      Deno.env.get('SAGAS_API_URL') ??
      Deno.env.get('NETSCRIPT_SAGAS_URL');
    this.#baseUrl = discoveredUrl === undefined
      ? undefined
      : `${discoveredUrl.replace(/\/$/, '')}/api/v1/sagas`.replace(
        '/api/v1/sagas/api/v1/sagas',
        '/api/v1/sagas',
      );
    this.#fetcher = options.fetcher ?? fetch;
    this.#managed = options.baseUrl === undefined && options.fetcher === undefined;
  }

  /** Request a sagas route and decode a successful JSON response. */
  async request(path: string, request: SagasRuntimeRequest = {}): Promise<unknown> {
    if (this.#baseUrl === undefined) {
      throw new Error(
        'Sagas API endpoint was not discovered. Configure an Aspire service reference or SAGAS_API_URL.',
      );
    }
    const url = new URL(`${this.#baseUrl}/${path.replace(/^\//, '')}`);
    for (const [name, value] of Object.entries(request.query ?? {})) {
      if (value !== undefined) url.searchParams.set(name, String(value));
    }
    const headers: Record<string, string> = {};
    if (request.body !== undefined) headers['content-type'] = 'application/json';
    const response = await this.#fetcher(url, {
      method: request.method ?? 'GET',
      headers: this.#managed ? await pluginApiHeaders('sagas-api', url.href, headers) : headers,
      ...(this.#managed ? { redirect: 'error' } : {}),
      body: request.body === undefined ? undefined : JSON.stringify(request.body),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`Sagas API ${response.status} ${response.statusText}: ${text}`.trim());
    }
    return text.length ? JSON.parse(text) : undefined;
  }
}
