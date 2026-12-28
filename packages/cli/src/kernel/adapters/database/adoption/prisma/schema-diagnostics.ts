/**
 * @module kernel/adapters/database/adoption/prisma/schema-diagnostics
 *
 * Collects every reason why a schema cannot be converted, so that one run names all of them, and
 * reads attribute arguments without dropping any.
 */

import type { AdoptSchemaProblem } from '../../../../application/database/adopt-schema-plan.ts';
import type { PrismaAttribute, PrismaValue } from './schema-parser.ts';

/** Reports one problem at a fixed place in the schema. */
export type ReportProblem = (message: string, line?: number) => void;

/** Problems of one schema. */
export class SchemaDiagnostics {
  readonly problems: AdoptSchemaProblem[] = [];

  /** Report problems at a block and, when given, at one of its fields. */
  at(
    block: { readonly file: string; readonly line: number; readonly name?: string },
    field?: { readonly name: string; readonly line: number },
  ): ReportProblem {
    return (message, line = field?.line ?? block.line) => {
      this.problems.push({
        file: block.file,
        line,
        ...(block.name === undefined ? {} : { model: block.name }),
        ...(field === undefined ? {} : { field: field.name }),
        message,
      });
    };
  }
}

/**
 * Read the arguments of an attribute by name.
 *
 * @param attribute Attribute to read.
 * @param known Names that the converter handles. An argument without a name takes the first one.
 * @param report Receives each argument that the converter does not know.
 */
export function readArguments(
  attribute: PrismaAttribute,
  known: readonly string[],
  report: ReportProblem,
): ReadonlyMap<string, PrismaValue> {
  const values = new Map<string, PrismaValue>();
  for (const { name = known[0], value } of attribute.args) {
    if (name === undefined || !known.includes(name) || values.has(name)) {
      report(
        `The argument ${
          name === undefined ? '' : `"${name}" `
        }of @${attribute.name} is not supported.`,
        attribute.line,
      );
    } else {
      values.set(name, value);
    }
  }
  return values;
}

/** Read a text argument. Any other kind of value is reported. */
export function textArgument(
  values: ReadonlyMap<string, PrismaValue>,
  name: string,
  report: ReportProblem,
): string | undefined {
  const value = values.get(name);
  if (value === undefined) return undefined;
  if (value.kind === 'string' && value.text !== '') return value.text;
  report(`The argument "${name}" must be a text.`);
  return undefined;
}

/** Read the single text of `@map("...")`, `@@map("...")` or `@@schema("...")`. */
export function readName(
  attributes: readonly PrismaAttribute[],
  name: 'map' | 'schema',
  report: ReportProblem,
): string | undefined {
  const attribute = attributes.find((candidate) => candidate.name === name);
  if (!attribute) return undefined;
  const text = textArgument(readArguments(attribute, ['name', 'map'], report), 'name', report);
  if (text === undefined) report(`@${name} needs a name.`, attribute.line);
  return text;
}
