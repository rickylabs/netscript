/**
 * @module @netscript/plugin-streams-core/config
 *
 * Stream URL, header and read-request resolution for browser and server consumers.
 * This entry point has no dependency on the server producer or installation credentials.
 */

export {
  buildStreamUrl,
  getStreamsAuth,
  getStreamsUrl,
} from '../application/stream-url-resolver.ts';
export { createStreamReadFetch } from '../application/stream-read-fetch.ts';
