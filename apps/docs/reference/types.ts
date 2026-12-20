/** The records of the reference. They come from the source, so no list is written by hand. */

/** One module of a published package. */
export interface ModuleRecord {
  /** Package name, such as `@netscript/sdk`. */
  readonly package: string;
  /** What an import names, such as `@netscript/sdk/client`. */
  readonly specifier: string;
  /** Address of its page without slashes at its ends, such as `reference/sdk/client`. */
  readonly key: string;
  /** File and first line in the repository. */
  readonly source: SourcePlace;
  /** Text of the `@module` comment. Empty when the module has none. */
  readonly description: string;
  readonly names: readonly NameRecord[];
}

/** One exported name of a module. */
export interface NameRecord {
  readonly name: string;
  readonly kind: NameKind;
  /** Text of the JSDoc comment. Empty when the name has none. */
  readonly description: string;
  readonly deprecated?: string;
  readonly examples: readonly string[];
  readonly source: SourcePlace;
  /** One entry for each overload of a function, and one entry for every other name. */
  readonly forms: readonly FormRecord[];
}

export type NameKind =
  | 'function'
  | 'class'
  | 'interface'
  | 'type'
  | 'variable'
  | 'enum'
  | 'namespace';

export interface FormRecord {
  readonly signature: string;
  readonly parameters: readonly FieldRecord[];
  /** Fields of the parameters whose type is an interface of the same module. */
  readonly options: readonly OptionsRecord[];
  /** Fields of an interface or a class, the members of an enum and the methods of both. */
  readonly members: readonly FieldRecord[];
  readonly returns?: { readonly type: string; readonly description: string };
  /** The `@throws` tags. */
  readonly errors: readonly { readonly type: string; readonly description: string }[];
}

export interface OptionsRecord {
  readonly parameter: string;
  readonly type: string;
  readonly fields: readonly FieldRecord[];
}

export interface FieldRecord {
  readonly name: string;
  readonly type: string;
  readonly required: boolean;
  /** Value from an `@default` tag or from the code. Not set when neither names one. */
  readonly default?: string;
  readonly description: string;
}

export interface SourcePlace {
  readonly file: string;
  readonly line: number;
}

/** One command of the `netscript` CLI. */
export interface CommandRecord {
  /** Words of the command, such as `netscript service add`. */
  readonly command: string;
  readonly key: string;
  readonly description: string;
  readonly usage: string;
  readonly arguments: readonly FieldRecord[];
  readonly options: readonly OptionRecord[];
  readonly examples: readonly { readonly name: string; readonly text: string }[];
  readonly aliases: readonly string[];
  /** The commands below a group. */
  readonly commands: readonly {
    readonly command: string;
    readonly key: string;
    readonly description: string;
  }[];
}

export interface OptionRecord extends FieldRecord {
  /** Short and long form with the value, such as `-y, --yes` or `--port <port>`. */
  readonly flags: string;
}

/** Everything that the reference knows about the packages and the CLI. */
export interface Reference {
  readonly modules: readonly ModuleRecord[];
  readonly commands: readonly CommandRecord[];
}
