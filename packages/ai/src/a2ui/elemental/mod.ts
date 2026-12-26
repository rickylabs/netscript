/**
 * @module @netscript/ai/a2ui/elemental
 *
 * **Experimental.** A2UI Elemental, a format in which the model writes a screen as HTML-like markup
 * with an element for each component of a catalog.
 *
 * It follows a proposal of the A2UI project that is not a part of the A2UI specification. A release
 * of NetScript may change or remove this entry. The other A2UI entries do not depend on it.
 *
 * The entry has no runtime dependency and runs in a browser. It never creates a DOM and never runs
 * a script: a `<script>` holds JSON, and everything else in it is an error.
 *
 * @experimental It follows a proposal for A2UI. A release may change or remove it.
 * @example Compile a screen and write it back
 * ```ts
 * import { compileElemental, decompileToElemental } from '@netscript/ai/a2ui/elemental';
 *
 * const messages = compileElemental(`
 *   <body id="profile">
 *     <script type="application/json">{"user": {"name": "Ada"}}</script>
 *     <ui-card id="root">
 *       <ui-column>
 *         <ui-text text="{$/user/name}" />
 *         <ui-button onclick="{Event('edit')}"><ui-text text="Edit" /></ui-button>
 *       </ui-column>
 *     </ui-card>
 *   </body>
 * `);
 * const source = decompileToElemental(messages);
 * source.includes('<ui-button'); // true
 * ```
 */

export { A2uiElementalError } from './domain/errors.ts';
export { compileElemental, type CompileElementalOptions } from './application/compiler.ts';
export { decompileToElemental } from './application/decompiler.ts';
export { createElementalInferenceFormat } from './application/elemental-format.ts';
