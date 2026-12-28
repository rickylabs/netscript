import { DbError } from '@netscript/database/contracts';
import type {
  ExtensionInstall,
  ExtensionRequirement,
  ExtensionState,
  MigrationSession,
  MigrationState,
  MigrationStep,
  MigrationStore,
} from '../ports/migration-store.ts';

/** Recording adapter for checking orchestration. No SQL engine is simulated. */
export class MemoryMigrationStore implements MigrationStore, MigrationSession {
  readonly target: string = 'app';
  readonly states: Map<string, MigrationState> = new Map();
  readonly extensions: Map<string, ExtensionState> = new Map();
  readonly writes: string[] = [];
  readonly reads: string[] = [];
  readonly statements: string[] = [];
  beforeLock?: () => void;
  afterRead?: () => void;
  abortAfterCommit?: () => void;
  lose?: 'before' | 'after';
  private held = false;
  private queue: Promise<void> = Promise.resolve();

  async withLock<T>(work: (session: MigrationSession) => Promise<T>): Promise<T> {
    const previous = this.queue;
    const next = Promise.withResolvers<void>();
    this.queue = next.promise;
    await previous;
    try {
      this.beforeLock?.();
      this.held = true;
      return await work(this);
    } finally {
      this.held = false;
      next.resolve();
    }
  }

  inspect(namespace: string): Promise<MigrationState> {
    this.reads.push((this.held ? 'held:' : 'free:') + namespace);
    const state = this.states.get(namespace) ??
      { catalogDigest: '0'.repeat(64), matchesSchema: true, journal: [] };
    this.afterRead?.();
    return Promise.resolve(state);
  }

  extension({ name }: ExtensionRequirement): Promise<ExtensionState | undefined> {
    return Promise.resolve(this.extensions.get(name));
  }

  install(install: ExtensionInstall): Promise<void> {
    if (!this.held) throw new Error('Installation outside lock.');
    this.writes.push('extension:' + install.name);
    this.extensions.set(install.name, { ...install, installed: true, permitted: true });
    return Promise.resolve();
  }

  async commit(step: MigrationStep): Promise<void | 'already-built'> {
    if (!this.held) throw new Error('Commit outside lock.');
    const { namespace, id, digest, statements } = step;
    const state = await this.inspect(namespace);
    if (this.lose === 'before') throw new DbError('db.tx.unknown_commit_outcome');
    const appliedAt = new Date().toISOString();
    this.states.set(namespace, {
      ...state,
      journal: [...state.journal, { id, digest, appliedAt }],
    });
    this.writes.push(namespace + '.' + id);
    this.statements.push(...statements);
    this.abortAfterCommit?.();
    if (this.lose === 'after') throw new DbError('db.tx.unknown_commit_outcome');
  }
}
