import type { DbSpaceDescriptor } from '../domain/space.ts';
export interface PhysicalRelation {
  name: string;
  schema?: string;
  indexes: readonly string[];
  references: readonly { name: string; schema?: string }[];
}
export type SchemaInspector = (space: DbSpaceDescriptor) => readonly PhysicalRelation[];
