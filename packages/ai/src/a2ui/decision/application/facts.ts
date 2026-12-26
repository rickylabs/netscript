/**
 * Finds the values in the facts of an application that can fill a slot.
 *
 * @module
 */

import { checkSafeData } from '../../application/catalog-check.ts';
import { encodeJsonPointerSegment } from '../../domain/json-pointer.ts';
import { A2uiInferenceError } from '../../inference/domain/errors.ts';
import { type A2uiSlot, readSlotValue, type SlotData } from '../domain/slots.ts';

const MAX_DEPTH = 8;
const MAX_VALUES = 10_000;
const MAX_PREVIEW_LENGTH = 80;

/** A value in the facts. */
export interface Fact {
  /** JSON pointer to the value. */
  readonly pointer: string;
  readonly value: unknown;
}

/** A value that fits a slot. */
export interface Candidate {
  readonly pointer: string;
  readonly value: SlotData;
}

function refused(problem: string): A2uiInferenceError {
  return new A2uiInferenceError('validation', problem, { code: 'A2UI_DECISION_FACTS_REJECTED' });
}

/** Tells whether an object is a map or a list, and not an instance of a class. */
function isPlain(value: object): boolean {
  if (Array.isArray(value)) return true;
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
}

/**
 * Lists the values in the facts, in the order of their keys.
 *
 * @throws {A2uiInferenceError} For a cycle, a prototype key, a secret, a number that is not finite,
 * more than 8 levels or more than 10,000 values.
 */
export function readFacts(facts: Readonly<Record<string, unknown>>): readonly Fact[] {
  const found: Fact[] = [];
  const parents = new Set<object>();
  const visit = (value: unknown, pointer: string, depth: number): void => {
    if (pointer !== '') found.push({ pointer, value });
    if (found.length > MAX_VALUES) throw refused(`The facts have more than ${MAX_VALUES} values.`);
    if (value === null || typeof value !== 'object' || !isPlain(value)) return;
    if (parents.has(value)) throw refused('The facts contain a cycle.');
    if (depth > MAX_DEPTH) throw refused(`The facts have more than ${MAX_DEPTH} levels.`);
    parents.add(value);
    for (const [key, item] of Object.entries(value)) {
      visit(item, `${pointer}/${encodeJsonPointerSegment(key)}`, depth + 1);
    }
    parents.delete(value);
  };
  visit(facts, '', 0);
  // After the walk, so that a cycle or an endless structure cannot reach the check.
  const violation = checkSafeData(facts, 'The value of "facts"');
  if (violation) throw refused(violation.message);
  return found;
}

/** Returns the facts that fit a slot. A text that is empty fits none. */
export function findCandidates(facts: readonly Fact[], slot: A2uiSlot): readonly Candidate[] {
  return facts.flatMap(({ pointer, value }) => {
    if (value === '') return [];
    const reading = readSlotValue(value, slot, true);
    return reading.ok ? [{ pointer, value: reading.value }] : [];
  });
}

/** Describes a candidate in at most 80 characters of its value. */
export function previewCandidate({ value }: Candidate): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  const line = text.replace(/\s+/g, ' ');
  return line.length > MAX_PREVIEW_LENGTH ? `${line.slice(0, MAX_PREVIEW_LENGTH - 1)}…` : line;
}
