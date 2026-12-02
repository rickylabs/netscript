/**
 * Shared zero-runtime-dependency validation primitives for A2UI v1.0 wire schemas.
 *
 * Enforces UAX #31 identifiers, reserved `a2ui_*` extension key protection, non-empty component
 * lists, duplicate-ID rejection, and forbidden `"Surface"` component type rejection.
 *
 * @module
 */

import {
  A2UI_RESERVED_EXTENSION_PREFIX,
  type A2uiComponentNode,
  type A2uiExtensions,
  type A2uiFunctionCall,
  type A2uiFunctionResponse,
  isValidUax31Identifier,
} from './types.ts';

/** Validation issue matching `StandardSchemaV1.Issue`. */
export interface A2uiValidationIssue {
  /** Diagnostic message. */
  readonly message: string;
  /** Optional property path segments. */
  readonly path?: readonly (string | number)[];
}

const FUNCTION_RESPONSE_KEYS = new Set(['functionCallId', 'value', 'error']);
const FUNCTION_ERROR_KEYS = new Set(['code', 'message']);
const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function pushIssue(
  issues: A2uiValidationIssue[],
  path: readonly (string | number)[],
  message: string,
): void {
  issues.push({ message, path });
}

/** Type guard for non-array plain object records. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Type guard for non-empty strings. */
export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

/** Recursively reject forbidden prototype keys (`__proto__`, `constructor`, `prototype`). */
export function checkNoForbiddenKeysDeep(
  value: unknown,
  basePath: readonly (string | number)[],
  issues: A2uiValidationIssue[],
  seen: WeakSet<object> = new WeakSet<object>(),
): void {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      checkNoForbiddenKeysDeep(value[i], [...basePath, i], issues, seen);
    }
    return;
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.getOwnPropertyNames(record)) {
    if (FORBIDDEN_OBJECT_KEYS.has(key)) {
      issues.push({ message: `Forbidden prototype key "${key}".`, path: [...basePath, key] });
    } else {
      checkNoForbiddenKeysDeep(record[key], [...basePath, key], issues, seen);
    }
  }
}

/** Validate that an object contains no forbidden prototype keys and only allowlisted properties. */
export function checkAllowedKeys(
  record: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  basePath: readonly (string | number)[],
  issues: A2uiValidationIssue[],
): void {
  for (const key of Object.keys(record)) {
    if (FORBIDDEN_OBJECT_KEYS.has(key)) {
      issues.push({ message: `Forbidden prototype key "${key}".`, path: [...basePath, key] });
    } else if (!allowed.has(key)) {
      issues.push({ message: `Unexpected property "${key}".`, path: [...basePath, key] });
    }
  }
}

/** Validate extension map keys against UAX #31 and reject reserved `a2ui_*` prefix. */
export function validateExtensionKeys(
  record: Record<string, unknown>,
  basePath: readonly (string | number)[],
  issues: A2uiValidationIssue[],
): void {
  for (const key of Object.keys(record)) {
    if (FORBIDDEN_OBJECT_KEYS.has(key)) {
      issues.push({ message: `Forbidden prototype key "${key}".`, path: [...basePath, key] });
    } else if (!isValidUax31Identifier(key)) {
      issues.push({
        message: `Extension key "${key}" must be a valid UAX #31 identifier.`,
        path: [...basePath, key],
      });
    } else if (key.startsWith(A2UI_RESERVED_EXTENSION_PREFIX)) {
      issues.push({
        message: `Extension key "${key}" uses reserved "${A2UI_RESERVED_EXTENSION_PREFIX}" prefix.`,
        path: [...basePath, key],
      });
    }
  }
}

/** Parse and validate a `FunctionCall` payload (`@call`, optional/required `catalogId`, `args`). */
export function parseFunctionCall(
  value: unknown,
  basePath: readonly (string | number)[],
  requireCatalogId: boolean,
  issues: A2uiValidationIssue[],
): A2uiFunctionCall | undefined {
  if (!isRecord(value)) {
    issues.push({ message: 'callFunction must be an object.', path: basePath });
    return undefined;
  }
  const fnName = value['@call'];
  if (!isNonEmptyString(fnName)) {
    issues.push({ message: '"@call" must be a non-empty string.', path: [...basePath, '@call'] });
  } else if (
    !(fnName.startsWith('@')
      ? isValidUax31Identifier(fnName.slice(1))
      : isValidUax31Identifier(fnName))
  ) {
    issues.push({
      message: `Invalid function identifier "${fnName}".`,
      path: [...basePath, '@call'],
    });
  }
  if (requireCatalogId && !isNonEmptyString(value.catalogId)) {
    issues.push({ message: '"catalogId" is required.', path: [...basePath, 'catalogId'] });
  } else if (value.catalogId !== undefined && !isNonEmptyString(value.catalogId)) {
    issues.push({
      message: '"catalogId" must be a non-empty string.',
      path: [...basePath, 'catalogId'],
    });
  }
  if (value.args !== undefined) {
    if (!isRecord(value.args)) {
      issues.push({ message: '"args" must be an object.', path: [...basePath, 'args'] });
    } else {
      checkNoForbiddenKeysDeep(value.args, [...basePath, 'args'], issues);
    }
  }
  if (issues.length > 0 || !isNonEmptyString(fnName)) return undefined;
  return {
    '@call': fnName,
    ...(isNonEmptyString(value.catalogId) ? { catalogId: value.catalogId } : {}),
    ...(isRecord(value.args) ? { args: value.args } : {}),
  };
}

/** Parse and validate a `FunctionResponse` payload (`functionCallId` + strictly `value` XOR `error`). */
export function parseFunctionResponse(
  value: unknown,
  basePath: readonly (string | number)[],
  issues: A2uiValidationIssue[],
): A2uiFunctionResponse | undefined {
  if (!isRecord(value)) {
    issues.push({ message: 'FunctionResponse must be an object.', path: basePath });
    return undefined;
  }
  checkAllowedKeys(value, FUNCTION_RESPONSE_KEYS, basePath, issues);
  if (!isNonEmptyString(value.functionCallId)) {
    pushIssue(
      issues,
      [...basePath, 'functionCallId'],
      '"functionCallId" must be a non-empty string.',
    );
  }
  const hasValue = Object.hasOwn(value, 'value');
  const hasError = Object.hasOwn(value, 'error');
  if (hasValue === hasError) {
    pushIssue(issues, basePath, 'FunctionResponse must contain exactly one of "value" or "error".');
    return undefined;
  }
  if (hasError) {
    if (!isRecord(value.error)) {
      pushIssue(issues, [...basePath, 'error'], '"error" must be an object.');
      return undefined;
    }
    checkAllowedKeys(value.error, FUNCTION_ERROR_KEYS, [...basePath, 'error'], issues);
    if (!isNonEmptyString(value.error.code)) {
      pushIssue(issues, [...basePath, 'error', 'code'], '"error.code" must be a non-empty string.');
    }
    if (!isNonEmptyString(value.error.message)) {
      pushIssue(
        issues,
        [...basePath, 'error', 'message'],
        '"error.message" must be a non-empty string.',
      );
    }
    if (
      issues.length > 0 || !isNonEmptyString(value.functionCallId) ||
      !isNonEmptyString(value.error.code) || !isNonEmptyString(value.error.message)
    ) return undefined;
    return {
      functionCallId: value.functionCallId,
      error: { code: value.error.code, message: value.error.message },
    };
  }
  if (issues.length > 0 || !isNonEmptyString(value.functionCallId)) return undefined;
  return { functionCallId: value.functionCallId, value: value.value };
}

/** Parse and validate a non-empty flat adjacency component list (`id`, `component`, `@metadata`). */
export function parseComponentsList(
  value: unknown,
  basePath: readonly (string | number)[],
  issues: A2uiValidationIssue[],
): readonly A2uiComponentNode[] | undefined {
  if (!Array.isArray(value) || value.length === 0) {
    issues.push({ message: '"components" must be a non-empty array.', path: basePath });
    return undefined;
  }
  const nodes: A2uiComponentNode[] = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    const itemPath = [...basePath, i];
    if (!isRecord(item)) {
      issues.push({ message: 'Component entry must be an object.', path: itemPath });
      continue;
    }
    const id = item.id;
    const comp = item.component;
    if (!isNonEmptyString(id) || !isValidUax31Identifier(id)) {
      pushIssue(issues, [...itemPath, 'id'], 'Component "id" must be a valid UAX #31 identifier.');
    } else if (seenIds.has(id)) {
      pushIssue(issues, [...itemPath, 'id'], `Duplicate component id "${id}" in single message.`);
    } else {
      seenIds.add(id);
    }
    if (!isNonEmptyString(comp) || !isValidUax31Identifier(comp) || comp === 'Surface') {
      pushIssue(
        issues,
        [...itemPath, 'component'],
        'Component "component" must be a valid non-Surface UAX #31 identifier.',
      );
    }
    if (item['@catalogId'] !== undefined && !isNonEmptyString(item['@catalogId'])) {
      pushIssue(issues, [...itemPath, '@catalogId'], '"@catalogId" must be a non-empty string.');
    }
    if (item['@metadata'] !== undefined) {
      if (!isRecord(item['@metadata'])) {
        pushIssue(issues, [...itemPath, '@metadata'], '"@metadata" must be an object.');
      } else {
        validateExtensionKeys(item['@metadata'], [...itemPath, '@metadata'], issues);
      }
    }
    for (const key of Object.keys(item)) {
      if (FORBIDDEN_OBJECT_KEYS.has(key)) {
        pushIssue(issues, [...itemPath, key], `Forbidden prototype key "${key}".`);
      }
    }
    if (isNonEmptyString(id) && isNonEmptyString(comp)) {
      nodes.push({ ...item, id, component: comp });
    }
  }
  return issues.length === 0 ? nodes : undefined;
}

/** Parse and validate an optional surface/action `metadata` envelope (enforcing UAX #31 & `a2ui_*`). */
export function parseMetadata(
  value: unknown,
  basePath: readonly (string | number)[],
  issues: A2uiValidationIssue[],
): { readonly extensions?: A2uiExtensions } | undefined {
  if (!isRecord(value)) {
    issues.push({ message: '"metadata" must be an object.', path: basePath });
    return undefined;
  }
  for (const key of Object.keys(value)) {
    if (key !== 'extensions') {
      issues.push({ message: `Unexpected metadata key "${key}".`, path: [...basePath, key] });
    }
  }
  if (value.extensions !== undefined) {
    if (!isRecord(value.extensions)) {
      issues.push({
        message: '"metadata.extensions" must be an object.',
        path: [...basePath, 'extensions'],
      });
      return undefined;
    }
    validateExtensionKeys(value.extensions, [...basePath, 'extensions'], issues);
    return { extensions: value.extensions };
  }
  return {};
}
