import type { VNode } from 'preact';
import type { ChartContent } from '../domain/content.ts';
import type { ChartMessages } from '../domain/messages.ts';
import type { ChartSettings } from '../domain/questions.ts';
import {
  mergeSettings,
  SETTINGS_ID,
  SettingsContext,
  type SharedSettings,
  useSharedSettings,
} from './settings.ts';

/**
 * The properties of {@link ChartProvider} and {@link ChartScope}.
 *
 * @example
 * ```ts
 * import type { ChartProviderProps } from '@netscript/charts';
 *
 * const german: Omit<ChartProviderProps, 'children'> = {
 *   settings: { marks: 'ticks', forms: { time: 'bars' } },
 *   locale: 'de-CH',
 *   timeZone: 'Europe/Zurich',
 *   messages: { loading: 'Wird geladen' },
 * };
 * ```
 */
export interface ChartProviderProps {
  /** The chart settings of the theme. */
  readonly settings?: ChartSettings;
  /** The language of numbers and dates. */
  readonly locale?: string;
  /** The time zone in which a day, a week and a month start. */
  readonly timeZone?: string;
  /** Replaces the English texts of the package. */
  readonly messages?: Partial<ChartMessages>;
  /** The page, or a part of it. */
  readonly children?: ChartContent;
}

/** The stylesheets read four settings from attributes. The nearest element that has one applies. */
function Scope({ own, shared, script, children }: {
  readonly own: ChartSettings | undefined;
  readonly shared: SharedSettings;
  readonly script?: VNode;
  readonly children?: ChartContent;
}): VNode {
  return (
    <div
      style={{ display: 'contents' }}
      data-chart-marks={own?.marks}
      data-chart-axis={own?.axis}
      data-chart-grid={own?.grid}
      data-chart-readout={own?.readout}
    >
      {script}
      <SettingsContext.Provider value={shared}>{children}</SettingsContext.Provider>
    </div>
  );
}

/**
 * Give the settings of the theme, the language and the time zone to every chart of an app.
 *
 * The provider stands once in the app shell. It also writes the settings into the page as JSON,
 * because the script of an island cannot read the context of the page.
 *
 * @example
 * ```tsx
 * import { ChartProvider } from '@netscript/charts';
 * import type { ComponentChildren } from 'preact';
 *
 * export function Shell(props: { children: ComponentChildren }) {
 *   return (
 *     <ChartProvider settings={{ forms: { time: 'bars' } }} locale='de-CH' timeZone='Europe/Zurich'>
 *       {props.children}
 *     </ChartProvider>
 *   );
 * }
 * ```
 *
 * @param props The settings and the page.
 * @returns The page in an element without a box of its own.
 */
export function ChartProvider({ children, ...shared }: ChartProviderProps): ChartContent {
  const { settings = {}, locale, timeZone, messages } = shared;
  const { forms, curve, highlight } = settings;
  const json = JSON.stringify({
    settings: { forms, curve, highlight },
    locale,
    timeZone,
    messages,
  });
  return (
    <Scope
      own={settings}
      shared={shared}
      script={
        <script
          type='application/json'
          id={SETTINGS_ID}
          // A text with `</script>` would close the element.
          // deno-lint-ignore react-no-danger
          dangerouslySetInnerHTML={{ __html: json.replaceAll('<', '\\u003c') }}
        />
      }
    >
      {children}
    </Scope>
  );
}

/**
 * Change the settings for the charts in one part of a page or of an island.
 *
 * Settings that the scope does not have come from the place around it.
 *
 * @example
 * ```tsx
 * import { ChartScope } from '@netscript/charts';
 * import { OverTime } from '@netscript/charts/over-time';
 *
 * export const Sent = (props: { days: { day: Date; invitations: number }[] }) => (
 *   <ChartScope settings={{ marks: 'hatch', forms: { time: 'bars' } }}>
 *     <OverTime title='Invitations' data={props.days} x='day' y='invitations' label='Sent' />
 *   </ChartScope>
 * );
 * ```
 *
 * @param props The settings and the charts.
 * @returns The charts in an element without a box of its own.
 */
export function ChartScope({ children, ...own }: ChartProviderProps): ChartContent {
  return (
    <Scope own={own.settings} shared={mergeSettings(useSharedSettings(), own)}>{children}</Scope>
  );
}
