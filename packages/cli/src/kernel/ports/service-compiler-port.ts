/** Inputs to the single-service compiler. The caller supplies every runtime grant. */
export interface ServiceCompileInput {
  readonly root: string;
  readonly entry: string;
  readonly out: string;
  readonly target?: string;
  readonly profile: 'auto' | 'linux-container' | 'windows-service';
  readonly maxOldSpaceSize?: number;
  readonly bundle: boolean;
  readonly otel: boolean;
  readonly unstableNet: boolean;
  readonly permissions: readonly string[];
  readonly assets: readonly string[];
  readonly workers: readonly string[];
}

/** Report only effective settings and artifact metadata, never environment values. */
export interface ServiceArtifact {
  readonly path: string;
  readonly sizeBytes: number;
  readonly target: string;
  readonly profile: string;
  readonly maxOldSpaceSize: number;
  readonly workers: readonly string[];
  readonly diagnostics?: readonly string[];
}

/** Build one executable or fail before publishing it. */
export type ServiceCompilerPort = (input: ServiceCompileInput) => Promise<ServiceArtifact>;
