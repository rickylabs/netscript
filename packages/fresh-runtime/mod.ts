/**
 * Define typed route handlers, pages, layouts and middleware for the NetScript Fresh runtime.
 * Import route contracts from `@netscript/fresh-runtime/types` and HTTP errors from
 * `@netscript/fresh-runtime/errors`.
 *
 * @experimental
 * @module
 */
export {
  createDefine,
  type Define,
  type Handler,
  type HandlerContext,
  type HandlerResult,
  type HandlerReturn,
  type HttpMethod,
  type Middleware,
  type PageComponent,
  type PageContent,
  type PageData,
  type PageProps,
  type RequestHandler,
} from './src/domain/types.ts';
