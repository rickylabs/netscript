// Keep Fresh 2 in charge of the application until the coordinated runtime switch.
// Preserve constructor identity for app extensions and HttpError checks.
export {
  App,
  type FreshConfig,
  HttpError,
  type Middleware,
  type RouteConfig,
  staticFiles,
} from 'fresh';
