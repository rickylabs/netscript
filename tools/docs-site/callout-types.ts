/** One public contract for rendered callouts and their Markdown alert markers. */
export const CALLOUT_TYPES = {
  note: { label: 'Note', tone: 'info', icon: 'info', markdown: 'NOTE' },
  tip: { label: 'Tip', tone: 'success', icon: 'lightbulb', markdown: 'TIP' },
  important: {
    label: 'Important',
    tone: 'important',
    icon: 'message-square-warning',
    markdown: 'IMPORTANT',
  },
  warning: { label: 'Warning', tone: 'warning', icon: 'triangle-alert', markdown: 'WARNING' },
  caution: { label: 'Caution', tone: 'destructive', icon: 'octagon-alert', markdown: 'CAUTION' },
  danger: { label: 'Danger', tone: 'destructive', icon: 'octagon-alert', markdown: 'CAUTION' },
  error: { label: 'Error', tone: 'destructive', icon: 'circle-x', markdown: 'CAUTION' },
} as const;

export type CalloutType = keyof typeof CALLOUT_TYPES;

/** Static outline geometry on a grid of 24; caution and danger intentionally share the octagon alert. */
export const CALLOUT_ICONS = {
  info:
    '<path d="M12 3.6a8.4 8.4 0 1 0 0 16.8 8.4 8.4 0 0 0 0-16.8M12 11.4V16"/><path stroke-width="2.4" d="M12 8.1h.01"/>',
  lightbulb:
    '<path d="M9.4 16.7C9.3 15 8.3 14.3 7.5 13.2A5.9 5.9 0 1 1 16.5 13.2C15.7 14.3 14.7 15 14.6 16.7ZM10.2 20.2H13.8"/>',
  'message-square-warning':
    '<path d="M7 4.4H17A3 3 0 0 1 20 7.4V13.4A3 3 0 0 1 17 16.4H12.8L8.6 20V16.4H7A3 3 0 0 1 4 13.4V7.4A3 3 0 0 1 7 4.4ZM12 7.6V10.4"/><path stroke-width="2.4" d="M12 13.2h.01"/>',
  'triangle-alert':
    '<path d="M10.3 4.9L3.4 16.9A2 2 0 0 0 5.1 19.9H18.9A2 2 0 0 0 20.6 16.9L13.7 4.9A2 2 0 0 0 10.3 4.9ZM12 9.4V13"/><path stroke-width="2.4" d="M12 16.3h.01"/>',
  'octagon-alert':
    '<path d="M9.6 3.8H14.4A2.4 2.4 0 0 1 16.1 4.5L19.5 7.9A2.4 2.4 0 0 1 20.2 9.6V14.4A2.4 2.4 0 0 1 19.5 16.1L16.1 19.5A2.4 2.4 0 0 1 14.4 20.2H9.6A2.4 2.4 0 0 1 7.9 19.5L4.5 16.1A2.4 2.4 0 0 1 3.8 14.4V9.6A2.4 2.4 0 0 1 4.5 7.9L7.9 4.5A2.4 2.4 0 0 1 9.6 3.8ZM12 7.8V12.4"/><path stroke-width="2.4" d="M12 15.9h.01"/>',
  'circle-x':
    '<path d="M12 3.6a8.4 8.4 0 1 0 0 16.8 8.4 8.4 0 0 0 0-16.8M9.2 9.2L14.8 14.8M14.8 9.2L9.2 14.8"/>',
} as const;

/** Omitted types default to Note; explicit unknown types must never downgrade a warning. */
export function calloutType(value: unknown): CalloutType {
  if (value === undefined || value === null || value === '') return 'note';
  if (typeof value === 'string') {
    const name = value.trim().toLowerCase();
    if (Object.hasOwn(CALLOUT_TYPES, name)) return name as CalloutType;
  }
  throw new Error(`Unsupported callout type: ${String(value)}`);
}
