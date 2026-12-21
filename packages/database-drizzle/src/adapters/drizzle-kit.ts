import type { KitRunner } from '../ports/kit-runner.ts';

/** Keep all SDK resolution on the control plane. SDK parameter changes break this assignment. */
export const drizzleKit: KitRunner = {
  async check(options) {
    return await (await import('drizzle-kit/cli')).check(options);
  },
  async up(options) {
    return await (await import('drizzle-kit/cli')).up(options);
  },
  async exportSql(options) {
    return await (await import('drizzle-kit/cli')).exportSql(options);
  },
  async generate(options) {
    return await (await import('drizzle-kit/cli')).generate(options);
  },
  async pull(options) {
    return await (await import('drizzle-kit/cli')).pull(options);
  },
  async push(options) {
    return await (await import('drizzle-kit/cli')).push(options);
  },
};
