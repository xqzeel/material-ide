import {
  Hct,
  SchemeFidelity,
  SchemeContent,
  Blend,
  argbFromHex,
  hexFromArgb,
} from "@material/material-color-utilities";

function normalizeHex(input) {
  if (typeof input !== "string") return "#4A7CF0";
  let cleaned = input.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    cleaned = cleaned
      .split("")
      .map((ch) => ch + ch)
      .join("");
  }
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return "#4A7CF0";
  }
  return `#${cleaned.toUpperCase()}`;
}

function sanitizeHue(deg) {
  let d = deg % 360;
  if (d < 0) d += 360;
  return d;
}

function hctHex(hue, chroma, tone) {
  return hexFromArgb(Hct.from(sanitizeHue(hue), chroma, tone).toInt());
}

function harmonizedHex(designHex, seedArgb, chroma, tone) {
  const blended = Blend.harmonize(argbFromHex(designHex), seedArgb);
  const h = Hct.fromInt(blended);
  return hexFromArgb(Hct.from(h.hue, Math.max(chroma, Math.min(h.chroma, 72)), tone).toInt());
}

/**
 * Generates a faithful Material 3 tonal theme from any hex seed using
 * @material/material-color-utilities (Hct + SchemeFidelity / SchemeContent).
 * Preserves the exact picked seed hue and chroma without unexpected hue rotation.
 */
export function generateM3Theme(seedHex, mode = "dark", variant = "fidelity") {
  const normalizedHex = normalizeHex(seedHex);
  const isDark = mode !== "light";
  const seedArgb = argbFromHex(normalizedHex);
  const sourceHct = Hct.fromInt(seedArgb);

  const scheme =
    variant === "content"
      ? new SchemeContent(sourceHct, isDark, 0.0)
      : new SchemeFidelity(sourceHct, isDark, 0.0);

  const hex = (argb) => hexFromArgb(argb);

  const surface = hex(scheme.surface);
  const surfaceDim = hex(scheme.surfaceDim);
  const surfaceContainerLowest = hex(scheme.surfaceContainerLowest);
  const surfaceContainerLow = hex(scheme.surfaceContainerLow);
  const surfaceContainer = hex(scheme.surfaceContainer);
  const surfaceContainerHigh = hex(scheme.surfaceContainerHigh);
  const surfaceContainerHighest = hex(scheme.surfaceContainerHighest);

  const onSurface = hex(scheme.onSurface);
  const onSurfaceVariant = hex(scheme.onSurfaceVariant);
  const onSurfaceMuted = hex(scheme.neutralVariantPalette.tone(isDark ? 64 : 44));

  const primary = hex(scheme.primary);
  const onPrimary = hex(scheme.onPrimary);
  const primaryContainer = hex(scheme.primaryContainer);
  const onPrimaryContainer = hex(scheme.onPrimaryContainer);

  const secondary = hex(scheme.secondary);
  const onSecondary = hex(scheme.onSecondary);
  const secondaryContainer = hex(scheme.secondaryContainer);
  const onSecondaryContainer = hex(scheme.onSecondaryContainer);

  const tertiary = hex(scheme.tertiary);
  const onTertiary = hex(scheme.onTertiary);
  const tertiaryContainer = hex(scheme.tertiaryContainer);
  const onTertiaryContainer = hex(scheme.onTertiaryContainer);

  const error = hex(scheme.error);
  const onError = hex(scheme.onError);
  const errorContainer = hex(scheme.errorContainer);
  const onErrorContainer = hex(scheme.onErrorContainer);

  const outline = hex(scheme.outline);
  const outlineVariant = hex(scheme.outlineVariant);

  const cssVars = {
    "--md-sys-color-surface": surface,
    "--md-sys-color-surface-dim": surfaceDim,
    "--md-sys-color-surface-container-lowest": surfaceContainerLowest,
    "--md-sys-color-surface-container-low": surfaceContainerLow,
    "--md-sys-color-surface-container": surfaceContainer,
    "--md-sys-color-surface-container-high": surfaceContainerHigh,
    "--md-sys-color-surface-container-highest": surfaceContainerHighest,

    "--md-sys-color-on-surface": onSurface,
    "--md-sys-color-on-surface-variant": onSurfaceVariant,
    "--md-sys-color-on-surface-muted": onSurfaceMuted,

    "--md-sys-color-primary": primary,
    "--md-sys-color-on-primary": onPrimary,
    "--md-sys-color-primary-container": primaryContainer,
    "--md-sys-color-on-primary-container": onPrimaryContainer,

    "--md-sys-color-secondary": secondary,
    "--md-sys-color-on-secondary": onSecondary,
    "--md-sys-color-secondary-container": secondaryContainer,
    "--md-sys-color-on-secondary-container": onSecondaryContainer,

    "--md-sys-color-tertiary": tertiary,
    "--md-sys-color-on-tertiary": onTertiary,
    "--md-sys-color-tertiary-container": tertiaryContainer,
    "--md-sys-color-on-tertiary-container": onTertiaryContainer,

    "--md-sys-color-error": error,
    "--md-sys-color-on-error": onError,
    "--md-sys-color-error-container": errorContainer,
    "--md-sys-color-on-error-container": onErrorContainer,

    "--md-sys-color-outline": outline,
    "--md-sys-color-outline-variant": outlineVariant,
    "--md-sys-color-scrim": isDark ? "rgba(6, 8, 12, 0.56)" : "rgba(18, 22, 32, 0.34)",
  };

  // Contrast-safe CodeMirror 6 syntax palette faithful to the picked seed hue
  const pHue = scheme.primaryPalette.hue;
  const tHue = scheme.tertiaryPalette.hue;
  const synTone = isDark ? 83 : 37;
  const synChroma = isDark ? 48 : 54;

  const syntax = {
    keyword: hctHex(pHue, Math.min(Math.max(sourceHct.chroma, 44), 66), isDark ? 82 : 38),
    text: onSurface,
    property: hctHex(pHue + 20, synChroma, synTone),
    fn: hctHex(tHue, synChroma + 4, isDark ? 84 : 36),
    constant: harmonizedHex("#E5A03E", seedArgb, 48, isDark ? 82 : 38),
    type: hctHex(tHue + 28, synChroma, isDark ? 82 : 38),
    operator: harmonizedHex("#26A69A", seedArgb, 46, isDark ? 82 : 36),
    comment: onSurfaceMuted,
    link: primary,
    atom: harmonizedHex("#E06C75", seedArgb, 50, isDark ? 80 : 40),
    string: harmonizedHex("#56B870", seedArgb, 46, isDark ? 82 : 36),
    tag: harmonizedHex("#E06C75", seedArgb, 52, isDark ? 80 : 40),
    invalid: error,
  };

  // Harmonious xterm.js ANSI colors matched to the active M3 tonal theme
  const ansiTone = isDark ? 80 : 38;
  const ansiBrightTone = isDark ? 88 : 30;
  const terminal = {
    background: surfaceContainer,
    foreground: onSurface,
    cursor: primary,
    cursorAccent: surfaceContainer,
    selectionBackground: secondaryContainer,
    black: isDark ? surfaceContainerLowest : onSurface,
    red: harmonizedHex("#E05D5D", seedArgb, 52, ansiTone),
    green: harmonizedHex("#4CAF50", seedArgb, 48, ansiTone),
    yellow: harmonizedHex("#E0A83B", seedArgb, 52, ansiTone),
    blue: primary,
    magenta: tertiary,
    cyan: harmonizedHex("#26A69A", seedArgb, 46, ansiTone),
    white: isDark ? onSurface : surfaceContainerHighest,
    brightBlack: onSurfaceMuted,
    brightRed: harmonizedHex("#F07575", seedArgb, 54, ansiBrightTone),
    brightGreen: harmonizedHex("#69C76D", seedArgb, 50, ansiBrightTone),
    brightYellow: harmonizedHex("#F0BC52", seedArgb, 54, ansiBrightTone),
    brightBlue: hctHex(pHue, 52, ansiBrightTone),
    brightMagenta: hctHex(tHue, 52, ansiBrightTone),
    brightCyan: harmonizedHex("#3EC2B5", seedArgb, 48, ansiBrightTone),
    brightWhite: "#FFFFFF",
  };

  const swatch = {
    bg: surfaceContainerLow,
    primary,
    secondary: secondaryContainer,
    tertiary,
  };

  return {
    seedHex: normalizedHex,
    mode: isDark ? "dark" : "light",
    cssVars,
    syntax,
    terminal,
    swatch,
  };
}

export { normalizeHex };
