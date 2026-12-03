/**
 * Widget dimension clamping and leading + trailing resize throttling for MCP Apps iframes.
 *
 * @module
 */

/** Bounds applied by {@link clampWidgetDimensions}. */
export interface WidgetDimensionBounds {
  /** Minimum height in CSS pixels (default `100`). */
  readonly minHeight?: number;
  /** Maximum height in CSS pixels (default `2000`). */
  readonly maxHeight?: number;
  /** Minimum width in CSS pixels (default `200`). */
  readonly minWidth?: number;
  /** Maximum width in CSS pixels (default `3000`). */
  readonly maxWidth?: number;
  /** Minimum pixel change required to emit an update (default `5`). */
  readonly minDeltaPx?: number;
}

/** Clamped widget dimensions produced by {@link clampWidgetDimensions}. */
export interface ClampedWidgetDimensions {
  /** Clamped CSS pixel height when supplied and finite. */
  readonly height?: number;
  /** Clamped CSS pixel width when supplied and finite. */
  readonly width?: number;
}

/** Stateful leading + trailing dimension resize throttle enforcing `minDeltaPx` and `throttleMs`. */
export interface WidgetDimensionThrottle {
  /**
   * Evaluate a candidate resize update; returns clamped dimensions immediately when outside the
   * throttle window, or records the latest update as pending and returns `null` when inside it.
   */
  accept(
    input: { readonly width?: unknown; readonly height?: unknown },
    nowMs?: number,
  ): ClampedWidgetDimensions | null;
  /** Emit the latest pending trailing resize once `throttleMs` has elapsed (else `null`). */
  flush(nowMs?: number): ClampedWidgetDimensions | null;
  /** Milliseconds remaining until a pending trailing resize becomes flushable, or `null` if none. */
  remainingMs(nowMs?: number): number | null;
}

/**
 * Clamp untrusted guest resize dimensions into safe host bounds
 * (`height: 100..2000`, `width: 200..3000` by default).
 */
export function clampWidgetDimensions(
  input: { readonly width?: unknown; readonly height?: unknown },
  bounds: WidgetDimensionBounds = {},
): ClampedWidgetDimensions {
  const minH = bounds.minHeight ?? 100;
  const maxH = bounds.maxHeight ?? 2_000;
  const minW = bounds.minWidth ?? 200;
  const maxW = bounds.maxWidth ?? 3_000;

  const clampAxis = (val: unknown, min: number, max: number): number | undefined => {
    if (typeof val !== 'number' || !Number.isFinite(val)) return undefined;
    return Math.round(Math.max(min, Math.min(max, val)));
  };

  const width = clampAxis(input.width, minW, maxW);
  const height = clampAxis(input.height, minH, maxH);
  return Object.freeze({
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
  });
}

/**
 * Create a leading + trailing resize throttle enforcing {@link clampWidgetDimensions},
 * `minDeltaPx` (`5`), and `throttleMs` (`100`) without silently dropping the final size of a burst.
 */
export function createDimensionThrottle(
  options: WidgetDimensionBounds & { readonly throttleMs?: number } = {},
): WidgetDimensionThrottle {
  const minDelta = options.minDeltaPx ?? 5;
  const throttleMs = options.throttleMs ?? 100;
  let lastEmitMs = -Infinity;
  let lastWidth: number | undefined;
  let lastHeight: number | undefined;
  let pending: ClampedWidgetDimensions | null = null;

  const exceedsDelta = (clamped: ClampedWidgetDimensions): boolean => {
    const widthChanged = clamped.width !== undefined &&
      (lastWidth === undefined || Math.abs(clamped.width - lastWidth) >= minDelta);
    const heightChanged = clamped.height !== undefined &&
      (lastHeight === undefined || Math.abs(clamped.height - lastHeight) >= minDelta);
    return widthChanged || heightChanged;
  };

  const commit = (clamped: ClampedWidgetDimensions, nowMs: number): ClampedWidgetDimensions => {
    lastEmitMs = nowMs;
    if (clamped.width !== undefined) lastWidth = clamped.width;
    if (clamped.height !== undefined) lastHeight = clamped.height;
    pending = null;
    return clamped;
  };

  return {
    accept(
      input: { readonly width?: unknown; readonly height?: unknown },
      nowMs = Date.now(),
    ): ClampedWidgetDimensions | null {
      const clamped = clampWidgetDimensions(input, options);
      if (clamped.width === undefined && clamped.height === undefined) return null;
      if (nowMs - lastEmitMs < throttleMs) {
        pending = {
          ...(clamped.width !== undefined
            ? { width: clamped.width }
            : pending?.width !== undefined
            ? { width: pending.width }
            : {}),
          ...(clamped.height !== undefined
            ? { height: clamped.height }
            : pending?.height !== undefined
            ? { height: pending.height }
            : {}),
        };
        return null;
      }
      pending = null;
      if (!exceedsDelta(clamped)) return null;
      return commit(clamped, nowMs);
    },

    flush(nowMs = Date.now()): ClampedWidgetDimensions | null {
      if (!pending || nowMs - lastEmitMs < throttleMs) return null;
      const candidate = Object.freeze(pending);
      pending = null;
      if (!exceedsDelta(candidate)) return null;
      return commit(candidate, nowMs);
    },

    remainingMs(nowMs = Date.now()): number | null {
      if (!pending) return null;
      return Math.max(0, throttleMs - (nowMs - lastEmitMs));
    },
  };
}
