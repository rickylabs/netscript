import { type Context, createContext } from 'preact';
import { useContext, useMemo } from 'preact/hooks';
import type { ChartMessages } from '../domain/messages.ts';
import {
  type CHART_SETTINGS,
  type ChartQuestion,
  type ChartSettings,
  type Curve,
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
export function useMessages<Texts extends object>(
  english: Texts,
  own?: Partial<ChartMessages>,
): Texts {
  const { messages } = useSharedSettings();
  return useMemo(() => Object.assign({}, english, messages, own), [messages, own]);
}

/**
 * The form of a chart: its own one, the one of the theme, then the first of the question.
 *
 * @param forms The forms of the question. The component has them, so a page does not load the forms
 * of other questions.
 * @param suggested The form that suits the data, when neither the chart nor the theme names one.
 */
export function useForm<Question extends ChartQuestion, Form extends FormOf<Question>>(
  question: Question,
  forms: readonly Form[],
  own: string | undefined,
  suggested?: string,
): Form {
  return firstKnown(forms, own, useSharedSettings().settings?.forms?.[question], suggested);
}

/**
 * The form of a chart whose forms do not all have their data. When the form of the theme lacks its
 * data, the chart takes the suggested one.
 *
 * @param lacks Whether the chart has no data for a form.
 */
export function useFormWithData<Question extends ChartQuestion, Form extends FormOf<Question>>(
  question: Question,
  forms: readonly Form[],
  lacks: (form: Form) => boolean,
  own: string | undefined,
  suggested?: string,
): Form {
  const form = useForm(question, forms, own, suggested);
  return form !== own && lacks(form) ? firstKnown(forms, suggested, form) : form;
}

/** The compiler compares the list with the one of the package. */
const CURVES: typeof CHART_SETTINGS.curve = ['smooth', 'straight', 'step'];

/** A setting that changes the HTML: the one of the chart, then the one of the theme. */
export function useCurve(own?: string): Curve {
  return firstKnown(CURVES, own, useSharedSettings().settings?.curve);
}
