import { docsChannels } from './_data.ts';

export const url = '/versions.json';
export const layout = undefined;

export default function (): string {
  return `${JSON.stringify({ schemaVersion: 1, channels: docsChannels }, null, 2)}\n`;
}
