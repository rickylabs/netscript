// deno-fmt-ignore-file The line breaks of the region belong to the page.
import type { ComponentChildren, JSX } from 'preact';

// The surface of the native renderer, as its design describes it.
interface HostServices {
  readonly url: string;
  readonly fetch: typeof fetch;
}
interface NativeHost {
  dataPath(name: string): string;
  connect(url: string): HostServices;
}
/** Gives the app its data folder, its store and the credentials of the user. */
declare function createNativeHost(options: { readonly appId: string }): Promise<NativeHost>;
/** Opens a native window and draws a Preact tree on the GPU. */
declare function render(
  tree: ComponentChildren,
  window: { readonly title: string; readonly width?: number; readonly height?: number },
): void;
declare function startWorkspaceService(
  options: { readonly kvPath: string },
): Promise<{ readonly url: string }>;
declare function App(props: { readonly host: HostServices }): JSX.Element;

// #region sample
const host = await createNativeHost({ appId: 'com.acme.studio' }); //@host
const service = await startWorkspaceService({ kvPath: host.dataPath('service.kv') }); //@service
render(<App host={host.connect(service.url)} />, { title: 'Acme Studio' }); //@render
// #endregion
