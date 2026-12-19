import { type Context, createContext } from 'preact';
import { useContext, useMemo } from 'preact/hooks';
import { type ChartMessages, ENGLISH } from '../domain/messages.ts';
import {
  CHART_QUESTIONS,
  CHART_SETTINGS,
  type ChartQuestion,
  type ChartSettings,
  firstKnown,
  type FormOf,
} from '../domain/questions.ts';

/** What an app sets once for all charts. */
export interface SharedSettings {
  readonly settings?: ChartSettings;
  readonly locale?: string;
  readonly timeZone?: string;
  readonly messages?: Partial<ChartMessages>;
}

/** The id of the element that carries the settings of a page to its islands. */
export const SETTINGS_ID = 'ns-chart-settings';

/** The settings around a chart, within one page or one island. */
export const SettingsContext: Context<SharedSettings | undefined> = createContext<
  SharedSettings | undefined
>(undefined);

let page: { readonly text: string; readonly settings: SharedSettings } | undefined;

/** Context does not cross from a page into the script of an island, so an island reads the page. */
function pageSettings(): SharedSettings {
  if (typeof document === 'undefined') return {};
  const text = document.getElementById(SETTINGS_ID)?.textContent || '{}';
  if (page?.text !== text) page = { text, settings: JSON.parse(text) };
  return page.settings;
}

/** Put the settings of a part over the ones around it. */
export function mergeSettings(around: SharedSettings, own: SharedSettings): SharedSettings {
  return {
    settings: {
      ...around.settings,
      ...own.settings,
      forms: { ...around.settings?.forms, ...own.settings?.forms },
    },
    locale: own.locale ?? around.locale,
    timeZone: own.timeZone ?? around.timeZone,
    messages: { ...around.messages, ...own.messages },
  };
}

/** The settings that apply at this place. */
export function useSharedSettings(): SharedSettings {
  return useContext(SettingsContext) ?? pageSettings();
}

/** The texts of a chart: its own ones, the ones of the app, then English. */
export function useMessages(own?: Partial<ChartMessages>): ChartMessages {
  const { messages } = useSharedSettings();
  return useMemo(() => ({ ...ENGLISH, ...messages, ...own }), [messages, own]);
}

/** The form of a chart: its own one, the one of the theme, then the first of the question. */
export function useForm<Question extends ChartQuestion>(
  question: Question,
  own: string | undefined,
): FormOf<Question> {
  const forms: readonly FormOf<Question>[] = CHART_QUESTIONS[question];
  return firstKnown(forms, own, useSharedSettings().settings?.forms?.[question]);
}

/** A setting that changes the HTML: the one of the chart, then the one of the theme. */
export function useCurve(own?: string): (typeof CHART_SETTINGS.curve)[number] {
  return firstKnown(CHART_SETTINGS.curve, own, useSharedSettings().settings?.curve);
}
