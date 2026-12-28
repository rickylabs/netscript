import { Registry } from '../abstracts/registry.ts';
import { ScaffoldValidationError } from '../../domain/errors.ts';
import {
  ANALYTICS_STARTER,
  ASSISTANT_STARTER,
  FINANCE_STARTER,
  SHOP_STARTER,
  type Starter,
} from '../../domain/scaffold/starters.ts';

/** Registry of the starters that `init --from` and `init --list-starters` offer. */
export class StarterRegistry extends Registry<string, Starter> {
  override readonly id = 'init-starters';
  readonly #starters = new Map<string, Starter>();

  constructor() {
    super();
    for (const starter of [SHOP_STARTER, ASSISTANT_STARTER, ANALYTICS_STARTER, FINANCE_STARTER]) {
      this.register(starter.id, starter);
    }
  }

  override register(key: string, value: Starter): void {
    this.#starters.set(key, value);
  }

  /** Resolve a starter by its name or by an earlier name. */
  override get(key: string): Starter | undefined {
    return this.#starters.get(key) ??
      [...this.#starters.values()].find(({ aliases }) => aliases.includes(key));
  }

  /** List the starters in the order in which they were registered. */
  override entries(): readonly (readonly [string, Starter])[] {
    return [...this.#starters.entries()];
  }

  /** Resolve a starter, or fail with the names that exist. */
  require(key: string): Starter {
    const starter = this.get(key);
    if (starter === undefined) {
      throw new ScaffoldValidationError(
        `Unknown starter "${key}". Available starters: ${[...this.#starters.keys()].join(', ')}.`,
      );
    }
    return starter;
  }
}

/** The starters shipped with the CLI. */
export const DEFAULT_STARTER_REGISTRY: StarterRegistry = new StarterRegistry();
