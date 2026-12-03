/** Options accepted by `netscript ui:add`. */
export interface UiAddCommandInput {
  readonly projectRoot?: string;
  readonly app?: string;
  readonly registryRoot?: string;
  readonly theme?: string;
  readonly force?: boolean;
  readonly diff?: boolean;
  readonly json?: boolean;
  readonly dryRun?: boolean;
  readonly route?: string;
  readonly island?: boolean;
  readonly query?: boolean;
  readonly client?: string;
  /** `--nav [label]` (true or the label) or `--no-nav` (false); page scaffolds only. */
  readonly nav?: boolean | string;
  /** Scaffold optional Fresh API routes and two-origin sandbox config for `a2ui` / `mcp-apps`. */
  readonly routes?: boolean;
  /** Dedicated cookieless sandbox origin for `mcp-apps --routes`. */
  readonly sandboxOrigin?: string;
  /** Allowed host origin for `mcp-apps --routes`. */
  readonly hostOrigin?: string;
}
