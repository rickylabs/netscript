/** Keep what a function has made, because the formats of `Intl` are slow to make. */
function kept<Options, Format>(
  make: (locale: string, options?: Options) => Format,
): (locale: string, options?: Options) => Format {
  const formats = new Map<string, Format>();
  return (locale, options) => {
    const name = JSON.stringify([locale, options]);
    const format = formats.get(name) ?? make(locale, options);
    formats.set(name, format);
    return format;
  };
}

/** A format for numbers. All charts of a page use the same ones. */
export const numberFormat: (
  locale: string,
  options?: Intl.NumberFormatOptions,
) => Intl.NumberFormat = /* @__PURE__ */ kept((locale, options) =>
  new Intl.NumberFormat(locale, options)
);

/** A format for moments. All charts of a page use the same ones. */
export const dateFormat: (
  locale: string,
  options?: Intl.DateTimeFormatOptions,
) => Intl.DateTimeFormat = /* @__PURE__ */ kept((locale, options) =>
  new Intl.DateTimeFormat(locale, options)
);
