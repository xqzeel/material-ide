import {
  EditorState,
  Compartment,
  StateEffect,
  StateField,
  Annotation,
  RangeSetBuilder,
} from "@codemirror/state";
import {
  EditorView,
  Decoration,
  ViewPlugin,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  drawSelection,
  dropCursor,
  rectangularSelection,
  crosshairCursor,
  highlightSpecialChars,
} from "@codemirror/view";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from "@codemirror/commands";
import {
  indentOnInput,
  syntaxHighlighting,
  syntaxTree,
  HighlightStyle,
  bracketMatching,
  foldGutter,
  foldKeymap,
  defaultHighlightStyle,
} from "@codemirror/language";
import {
  search,
  searchKeymap,
  highlightSelectionMatches,
  selectNextOccurrence,
} from "@codemirror/search";
import {
  autocompletion,
  completionKeymap,
  closeBrackets,
  closeBracketsKeymap,
} from "@codemirror/autocomplete";
import { setDiagnostics, lintGutter } from "@codemirror/lint";
import { tags } from "@lezer/highlight";

import { javascript } from "@codemirror/lang-javascript";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { rust } from "@codemirror/lang-rust";
import { python } from "@codemirror/lang-python";
import { cpp } from "@codemirror/lang-cpp";

const syntaxCompartment = new Compartment();
const baseThemeCompartment = new Compartment();

export const syncFromSiblingAnnotation = Annotation.define();

// =========================================================================
// Jump-to-Line Flash Highlight Effect
// =========================================================================
const setJumpHighlight = StateEffect.define();

const jumpHighlightField = StateField.define({
  create() {
    return Decoration.none;
  },
  update(decorations, tr) {
    decorations = decorations.map(tr.changes);
    for (const effect of tr.effects) {
      if (effect.is(setJumpHighlight)) {
        if (effect.value == null) return Decoration.none;
        return Decoration.set([
          Decoration.line({ class: "cm-jump-highlight" }).range(effect.value),
        ]);
      }
    }
    return decorations;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const clearHighlightTimers = new WeakMap();

export function jumpToLine(view, lineNumber = 1, column = 1) {
  if (!view || !view.state) return;
  const doc = view.state.doc;
  const safeLineNum = Math.max(1, Math.min(doc.lines, Number(lineNumber) || 1));
  const line = doc.line(safeLineNum);
  const safeCol = Math.max(1, Math.min(line.length + 1, Number(column) || 1));
  const pos = line.from + (safeCol - 1);

  view.dispatch({
    selection: { anchor: pos },
    effects: [
      EditorView.scrollIntoView(pos, { y: "center" }),
      setJumpHighlight.of(line.from),
    ],
  });
  view.focus();

  const prevTimer = clearHighlightTimers.get(view);
  if (prevTimer) window.clearTimeout(prevTimer);
  const timerId = window.setTimeout(() => {
    clearHighlightTimers.delete(view);
    try {
      view.dispatch({ effects: setJumpHighlight.of(null) });
    } catch (_) {}
  }, 1500);
  clearHighlightTimers.set(view, timerId);
}

// =========================================================================
// Real-Time Diagnostics -> CodeMirror Lint Squiggles & Tooltips
// =========================================================================
export function applyDiagnostics(view, items = []) {
  if (!view || !view.state) return;
  const doc = view.state.doc;
  const cmDiags = [];

  for (const d of items) {
    const lineNum = Math.max(1, Math.min(doc.lines, Number(d.line) || 1));
    const line = doc.line(lineNum);
    const colOffset = Math.max(0, Math.min(line.length, (Number(d.column) || 1) - 1));
    const from = line.from + colOffset;
    let to = from + 1;
    if (d.endColumn && Number(d.endColumn) > Number(d.column || 1)) {
      to = Math.min(line.to, line.from + (Number(d.endColumn) - 1));
    } else {
      // Extend nicely to end of current word token if available
      const rest = line.text.slice(colOffset);
      const wordMatch = rest.match(/^[A-Za-z0-9_]+/);
      if (wordMatch && wordMatch[0].length > 1) {
        to = Math.min(line.to, from + wordMatch[0].length);
      }
    }
    if (to <= from) {
      to = Math.min(doc.length, from + 1);
    }
    const safeFrom = Math.min(from, to);

    cmDiags.push({
      from: safeFrom,
      to,
      severity: d.severity === "warning" ? "warning" : "error",
      message: d.message || "Issue detected",
      source: d.source || undefined,
    });
  }

  view.dispatch(setDiagnostics(view.state, cmDiags));
}

// =========================================================================
// Subtle Vertical Indent Guides Plugin (Zero-Lag Visible Viewport Only)
// =========================================================================
const indentGuideMark = Decoration.mark({ class: "cm-indent-guide" });

function detectIndentStep(state) {
  const maxLines = Math.min(state.doc.lines, 80);
  let twoSpace = 0;
  let fourSpace = 0;
  for (let i = 1; i <= maxLines; i++) {
    const text = state.doc.line(i).text;
    const m = text.match(/^( +)\S/);
    if (!m) continue;
    const len = m[1].length;
    if (len === 2) twoSpace++;
    else if (len === 4) fourSpace++;
  }
  return twoSpace > fourSpace ? 2 : 4;
}

function buildIndentGuides(view) {
  const builder = new RangeSetBuilder();
  const step = detectIndentStep(view.state);

  for (const { from, to } of view.visibleRanges) {
    let pos = from;
    while (pos <= to) {
      const line = view.state.doc.lineAt(pos);
      const text = line.text;
      let i = 0;
      while (i < text.length && (text[i] === " " || text[i] === "\t")) {
        if (text[i] === "\t") {
          builder.add(line.from + i, line.from + i + 1, indentGuideMark);
          i++;
        } else {
          if (i % step === 0 && i + step <= text.length) {
            builder.add(line.from + i, line.from + i + 1, indentGuideMark);
          }
          i++;
        }
      }
      pos = line.to + 1;
    }
  }
  return builder.finish();
}

const indentGuidesPlugin = ViewPlugin.fromClass(
  class {
    constructor(view) {
      this.decorations = buildIndentGuides(view);
    }
    update(update) {
      if (update.docChanged || update.viewportChanged) {
        this.decorations = buildIndentGuides(update.view);
      }
    }
  },
  { decorations: (v) => v.decorations }
);

// =========================================================================
// Subtle Bracket Pair Colorization (Visible Viewport, Skips Strings/Comments)
// =========================================================================
const BRACKET_MARKS = [
  Decoration.mark({ class: "cm-bracket-d0" }),
  Decoration.mark({ class: "cm-bracket-d1" }),
  Decoration.mark({ class: "cm-bracket-d2" }),
];

function buildBracketColorizations(view) {
  const builder = new RangeSetBuilder();
  const doc = view.state.doc;
  const tree = syntaxTree(view.state);

  for (const { from, to } of view.visibleRanges) {
    // Collect ranges of strings/comments so brackets inside them stay uncolored
    const ignoredRanges = [];
    tree.iterate({
      from,
      to,
      enter(node) {
        const name = node.name;
        if (/String|Comment|Template|RegExp/i.test(name)) {
          ignoredRanges.push([node.from, node.to]);
          return false;
        }
      },
    });

    const slice = doc.sliceString(from, to);
    let depth = 0;
    let ignoreIdx = 0;

    for (let i = 0; i < slice.length; i++) {
      const ch = slice[i];
      if (ch !== "(" && ch !== ")" && ch !== "[" && ch !== "]" && ch !== "{" && ch !== "}") {
        continue;
      }
      const absPos = from + i;
      while (ignoreIdx < ignoredRanges.length && ignoredRanges[ignoreIdx][1] <= absPos) {
        ignoreIdx++;
      }
      if (
        ignoreIdx < ignoredRanges.length &&
        absPos >= ignoredRanges[ignoreIdx][0] &&
        absPos < ignoredRanges[ignoreIdx][1]
      ) {
        continue;
      }

      if (ch === "(" || ch === "[" || ch === "{") {
        builder.add(absPos, absPos + 1, BRACKET_MARKS[depth % 3]);
        depth++;
      } else {
        depth = Math.max(0, depth - 1);
        builder.add(absPos, absPos + 1, BRACKET_MARKS[depth % 3]);
      }
    }
  }
  return builder.finish();
}

const rainbowBracketsPlugin = ViewPlugin.fromClass(
  class {
    constructor(view) {
      this.decorations = buildBracketColorizations(view);
    }
    update(update) {
      if (update.docChanged || update.viewportChanged) {
        this.decorations = buildBracketColorizations(update.view);
      }
    }
  },
  { decorations: (v) => v.decorations }
);

// =========================================================================
// Palette-Harmonized M3 Expressive Syntax Highlighting
// =========================================================================
const SYNTAX_PALETTES = {
  dark: {
    cobalt: {
      keyword: "#C6A8FF",
      text: "#E3E7F0",
      property: "#9CC4FF",
      fn: "#80D8FF",
      constant: "#F6C177",
      type: "#F5C28B",
      operator: "#94E2D5",
      comment: "#8893A8",
      link: "#A8C7FA",
      atom: "#F2B8B5",
      string: "#A6E3A1",
      tag: "#F2B8B5",
      invalid: "#F2B8B5",
    },
    iris: {
      keyword: "#D8BFFF",
      text: "#E9E3F5",
      property: "#B7C5FF",
      fn: "#96D7FF",
      constant: "#F8C88C",
      type: "#F4B8E4",
      operator: "#A4E6D6",
      comment: "#998FAD",
      link: "#D0BCFF",
      atom: "#FFB4AB",
      string: "#B3E5B0",
      tag: "#F4B8E4",
      invalid: "#FFB4AB",
    },
    sage: {
      keyword: "#B7E3C6",
      text: "#E1EBE4",
      property: "#9AD6C2",
      fn: "#8BD7DF",
      constant: "#F2CE8A",
      type: "#E9C08B",
      operator: "#A9E4D2",
      comment: "#879B8F",
      link: "#9FD9B3",
      atom: "#F4B6B2",
      string: "#CBE698",
      tag: "#F4B6B2",
      invalid: "#F4B6B2",
    },
    sakura: {
      keyword: "#FFB6CF",
      text: "#F3E4EA",
      property: "#D6BFFF",
      fn: "#9CD4FF",
      constant: "#F8C894",
      type: "#F5BFAD",
      operator: "#A8E2D8",
      comment: "#A68E97",
      link: "#FFB2C9",
      atom: "#FF9FB8",
      string: "#B8E3A8",
      tag: "#FFB6CF",
      invalid: "#FF9E9A",
    },
  },
  light: {
    cobalt: {
      keyword: "#6938B8",
      text: "#181C24",
      property: "#1B57B5",
      fn: "#0E6985",
      constant: "#A25008",
      type: "#984A0C",
      operator: "#0B6E68",
      comment: "#5E6778",
      link: "#1B57B5",
      atom: "#B3261E",
      string: "#1E6F3A",
      tag: "#B3261E",
      invalid: "#B3261E",
    },
    iris: {
      keyword: "#6246B0",
      text: "#1D1926",
      property: "#3354B8",
      fn: "#136B8A",
      constant: "#9E4F12",
      type: "#8E3272",
      operator: "#0D6E64",
      comment: "#68607A",
      link: "#6246B0",
      atom: "#B3261E",
      string: "#236D3B",
      tag: "#8E3272",
      invalid: "#B3261E",
    },
    sage: {
      keyword: "#1D6B43",
      text: "#17201B",
      property: "#15636E",
      fn: "#1E5B9A",
      constant: "#96540C",
      type: "#844F14",
      operator: "#0F6D59",
      comment: "#596B60",
      link: "#1D6B43",
      atom: "#B3261E",
      string: "#3C6E1C",
      tag: "#A5333A",
      invalid: "#B3261E",
    },
    sakura: {
      keyword: "#A6345C",
      text: "#24191D",
      property: "#5F43A8",
      fn: "#15648F",
      constant: "#9E4E10",
      type: "#963E2A",
      operator: "#0E6E64",
      comment: "#755E66",
      link: "#A6345C",
      atom: "#B3261E",
      string: "#246D3C",
      tag: "#A6345C",
      invalid: "#B3261E",
    },
  },
};

function buildHighlightStyle(mode = "dark", palette = "cobalt", customSyntax = null) {
  const modeGroup = SYNTAX_PALETTES[mode] || SYNTAX_PALETTES.dark;
  const c = customSyntax || modeGroup[palette] || modeGroup.cobalt;

  return HighlightStyle.define([
    { tag: [tags.keyword, tags.controlKeyword, tags.moduleKeyword, tags.operatorKeyword], color: c.keyword, fontWeight: "500" },
    { tag: [tags.name, tags.deleted, tags.character, tags.macroName], color: c.text },
    { tag: [tags.propertyName, tags.attributeName], color: c.property },
    { tag: [tags.function(tags.variableName), tags.labelName], color: c.fn },
    { tag: [tags.color, tags.constant(tags.name), tags.standard(tags.name)], color: c.constant },
    { tag: [tags.definition(tags.name), tags.separator], color: c.text },
    { tag: [tags.typeName, tags.className, tags.number, tags.changed, tags.annotation, tags.modifier, tags.self, tags.namespace], color: c.type },
    { tag: [tags.operator, tags.url, tags.escape, tags.regexp, tags.link, tags.special(tags.string)], color: c.operator },
    { tag: [tags.meta, tags.comment, tags.lineComment, tags.blockComment, tags.docComment], color: c.comment, fontStyle: "italic" },
    { tag: tags.strong, fontWeight: "700", color: c.text },
    { tag: tags.emphasis, fontStyle: "italic", color: c.text },
    { tag: tags.strikethrough, textDecoration: "line-through" },
    { tag: tags.link, color: c.link, textDecoration: "underline" },
    { tag: tags.heading, fontWeight: "700", color: c.link },
    { tag: [tags.atom, tags.bool, tags.special(tags.variableName)], color: c.atom },
    { tag: [tags.processingInstruction, tags.string, tags.inserted], color: c.string },
    { tag: tags.tagName, color: c.tag },
    { tag: tags.invalid, color: c.invalid, textDecoration: `underline wavy ${c.invalid}` },
  ]);
}

function buildEditorTheme(mode = "dark") {
  const isDark = mode === "dark";
  const warnColor = isDark ? "#F6C177" : "#A25008";

  return EditorView.theme(
    {
      "&": {
        color: "var(--md-sys-color-on-surface)",
        backgroundColor: "transparent",
        height: "100%",
        fontSize: "var(--editor-font-size, 14px)",
        fontFamily: "var(--md-sys-typescale-code-font)",
      },
      ".cm-scroller": {
        fontFamily: "var(--md-sys-typescale-code-font)",
        lineHeight: "1.65",
        padding: "10px 0 32px 0",
        overflow: "auto",
        scrollbarWidth: "thin",
        scrollbarColor: "var(--md-sys-color-surface-container-highest) transparent",
      },
      ".cm-content": {
        caretColor: "var(--md-sys-color-primary)",
        padding: "0 24px 0 10px",
      },
      ".cm-cursor, .cm-dropCursor": {
        borderLeftColor: "var(--md-sys-color-primary)",
        borderLeftWidth: "2px",
      },
      "&.cm-focused, &:focus, &:focus-visible": {
        outline: "none !important",
        boxShadow: "none !important",
      },
      ".cm-scroller:focus, .cm-scroller:focus-visible, .cm-content:focus, .cm-content:focus-visible": {
        outline: "none !important",
        boxShadow: "none !important",
      },
      "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
        backgroundColor: "color-mix(in srgb, var(--md-sys-color-primary) 24%, transparent)",
      },
      ".cm-activeLine": {
        backgroundColor: "color-mix(in srgb, var(--md-sys-color-surface-container-high) 46%, transparent)",
        borderRadius: "6px",
      },
      ".cm-jump-highlight": {
        backgroundColor: "color-mix(in srgb, var(--md-sys-color-primary) 24%, transparent)",
        borderRadius: "6px",
      },
      ".cm-indent-guide": {
        backgroundImage:
          "linear-gradient(to right, color-mix(in srgb, var(--md-sys-color-outline-variant) 44%, transparent) 1px, transparent 1px)",
        backgroundRepeat: "no-repeat",
        backgroundPosition: "left top",
      },
      ".cm-bracket-d0": {
        color: "var(--md-sys-color-primary) !important",
      },
      ".cm-bracket-d1": {
        color: "var(--md-sys-color-tertiary) !important",
      },
      ".cm-bracket-d2": {
        color: isDark ? "#94E2D5 !important" : "#0B6E68 !important",
      },
      ".cm-gutters": {
        backgroundColor: "transparent",
        color: "var(--md-sys-color-on-surface-muted)",
        border: "none",
        paddingLeft: "8px",
        paddingRight: "8px",
        userSelect: "none",
      },
      ".cm-lineNumbers .cm-gutterElement": {
        minWidth: "34px",
        padding: "0 6px 0 4px",
        fontSize: "12.5px",
      },
      ".cm-activeLineGutter": {
        backgroundColor: "transparent",
        color: "var(--md-sys-color-primary)",
        fontWeight: "600",
      },
      ".cm-foldGutter .cm-gutterElement": {
        padding: "0 4px",
        color: "var(--md-sys-color-on-surface-muted)",
        transition: "color 150ms ease",
      },
      ".cm-foldGutter .cm-gutterElement:hover": {
        color: "var(--md-sys-color-on-surface)",
      },
      ".cm-foldPlaceholder": {
        backgroundColor: "var(--md-sys-color-secondary-container)",
        color: "var(--md-sys-color-on-secondary-container)",
        border: "none",
        borderRadius: "9999px",
        padding: "0 8px",
        margin: "0 4px",
        fontSize: "11.5px",
      },
      ".cm-gutter-lint": {
        width: "14px",
      },
      ".cm-lint-marker": {
        width: "10px",
        height: "10px",
      },
      ".cm-lintRange-error": {
        backgroundImage: "none",
        textDecoration: "underline wavy var(--md-sys-color-error)",
        textUnderlineOffset: "3px",
      },
      ".cm-lintRange-warning": {
        backgroundImage: "none",
        textDecoration: `underline wavy ${warnColor}`,
        textUnderlineOffset: "3px",
      },
      ".cm-tooltip-lint": {
        backgroundColor: "var(--md-sys-color-surface-container-high)",
        color: "var(--md-sys-color-on-surface)",
        border: "none",
        borderRadius: "14px",
        padding: "6px",
        fontFamily: "var(--md-sys-typescale-ui-font)",
        fontSize: "12.5px",
        boxShadow: "0 12px 30px rgba(0, 0, 0, 0.34)",
      },
      ".cm-diagnostic": {
        borderLeft: "none",
        borderRadius: "10px",
        padding: "6px 10px",
        margin: "2px 0",
      },
      ".cm-diagnostic-error": {
        backgroundColor: "color-mix(in srgb, var(--md-sys-color-error-container) 55%, transparent)",
        color: "var(--md-sys-color-on-error-container)",
      },
      ".cm-diagnostic-warning": {
        backgroundColor: `color-mix(in srgb, ${warnColor} 16%, transparent)`,
        color: "var(--md-sys-color-on-surface)",
      },
      ".cm-diagnosticSource": {
        opacity: "0.75",
        fontSize: "11px",
        marginLeft: "6px",
      },
      ".cm-selectionMatch": {
        backgroundColor: "color-mix(in srgb, var(--md-sys-color-tertiary) 24%, transparent)",
        borderRadius: "3px",
      },
      "&.cm-focused .cm-matchingBracket, &.cm-focused .cm-nonmatchingBracket": {
        backgroundColor: "color-mix(in srgb, var(--md-sys-color-primary) 26%, transparent)",
        borderRadius: "4px",
        outline: "none",
      },
      ".cm-panels": {
        backgroundColor: "transparent",
        color: "var(--md-sys-color-on-surface)",
        border: "none",
      },
      ".cm-panels.cm-panels-top": {
        position: "absolute",
        top: "12px",
        right: "16px",
        left: "auto",
        zIndex: "25",
        maxWidth: "min(560px, calc(100% - 32px))",
        backgroundColor: "var(--md-sys-color-surface-container-high)",
        borderRadius: "28px",
        borderBottom: "none",
        padding: "6px 12px",
        boxShadow: "0 12px 32px rgba(0, 0, 0, 0.34)",
        animation: "cm-search-pop 240ms var(--md-sys-motion-spring-fast) both",
      },
      ".cm-panels.cm-panels-bottom": {
        borderTop: "none",
      },
      ".cm-search": {
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        gap: "6px",
        padding: "2px 2px",
        fontFamily: "var(--md-sys-typescale-ui-font)",
        fontSize: "12.5px",
      },
      ".cm-search br": {
        display: "none",
      },
      ".cm-search label": {
        display: "inline-flex",
        alignItems: "center",
        gap: "4px",
        padding: "4px 8px",
        borderRadius: "9999px",
        color: "var(--md-sys-color-on-surface-variant)",
        fontSize: "12px",
        cursor: "pointer",
      },
      ".cm-search label:hover": {
        backgroundColor: "color-mix(in srgb, var(--md-sys-color-on-surface) 8%, transparent)",
      },
      ".cm-textfield": {
        backgroundColor: "var(--md-sys-color-surface-container-highest)",
        color: "var(--md-sys-color-on-surface)",
        border: "none",
        borderRadius: "9999px",
        padding: "6px 14px",
        fontSize: "13px",
        minWidth: "150px",
        outline: "none",
      },
      ".cm-textfield:focus": {
        boxShadow: "0 0 0 2px var(--md-sys-color-primary)",
      },
      ".cm-button": {
        backgroundImage: "none",
        backgroundColor: "var(--md-sys-color-secondary-container)",
        color: "var(--md-sys-color-on-secondary-container)",
        border: "none",
        borderRadius: "9999px",
        padding: "5px 12px",
        fontSize: "12px",
        fontWeight: "500",
        cursor: "pointer",
        textTransform: "capitalize",
      },
      ".cm-button:hover": {
        filter: "brightness(1.06)",
      },
      ".cm-search button[name=close]": {
        backgroundColor: "transparent",
        color: "var(--md-sys-color-on-surface-variant)",
        borderRadius: "9999px",
        width: "26px",
        height: "26px",
        padding: "0",
        fontSize: "16px",
        lineHeight: "1",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        position: "static",
      },
      ".cm-search button[name=close]:hover": {
        backgroundColor: "color-mix(in srgb, var(--md-sys-color-on-surface) 12%, transparent)",
        color: "var(--md-sys-color-on-surface)",
      },
      ".cm-tooltip": {
        backgroundColor: "var(--md-sys-color-surface-container-high)",
        color: "var(--md-sys-color-on-surface)",
        border: "none",
        borderRadius: "14px",
        boxShadow: "0 8px 24px rgba(0, 0, 0, 0.28)",
        overflow: "hidden",
      },
      ".cm-tooltip-autocomplete > ul": {
        fontFamily: "var(--md-sys-typescale-code-font)",
        fontSize: "13px",
        padding: "4px",
      },
      ".cm-tooltip-autocomplete > ul > li": {
        borderRadius: "10px",
        padding: "5px 10px",
      },
      ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
        backgroundColor: "var(--md-sys-color-secondary-container)",
        color: "var(--md-sys-color-on-secondary-container)",
      },
    },
    { dark: isDark }
  );
}

export function getThemeReconfigureEffects(mode = "dark", palette = "cobalt", customSyntax = null) {
  return [
    syntaxCompartment.reconfigure(
      syntaxHighlighting(buildHighlightStyle(mode, palette, customSyntax))
    ),
    baseThemeCompartment.reconfigure(buildEditorTheme(mode)),
  ];
}

export function getLanguageExtension(filename = "") {
  const lower = filename.toLowerCase();
  const ext = lower.includes(".") ? lower.split(".").pop() : "";

  switch (ext) {
    case "cpp":
    case "cc":
    case "cxx":
    case "hpp":
    case "hh":
    case "hxx":
    case "c":
    case "h":
      return { name: "C++", extension: cpp() };
    case "js":
    case "mjs":
    case "cjs":
      return { name: "JavaScript", extension: javascript() };
    case "jsx":
      return { name: "JSX", extension: javascript({ jsx: true }) };
    case "ts":
    case "mts":
    case "cts":
      return { name: "TypeScript", extension: javascript({ typescript: true }) };
    case "tsx":
      return { name: "TSX", extension: javascript({ jsx: true, typescript: true }) };
    case "html":
    case "htm":
    case "svg":
      return { name: "HTML", extension: html() };
    case "css":
    case "scss":
      return { name: "CSS", extension: css() };
    case "json":
    case "jsonc":
      return { name: "JSON", extension: json() };
    case "md":
    case "markdown":
      return { name: "Markdown", extension: markdown() };
    case "rs":
      return { name: "Rust", extension: rust() };
    case "py":
    case "pyw":
      return { name: "Python", extension: python() };
    case "sh":
    case "bash":
    case "zsh":
      return { name: "Shell", extension: [] };
    default:
      return { name: "Plain Text", extension: [] };
  }
}

export function createEditorExtensions({
  filename,
  mode = "dark",
  palette = "cobalt",
  customSyntax = null,
  onSave,
  onFormat,
  onDocChange,
  onCursorChange,
}) {
  const lang = getLanguageExtension(filename);

  const customKeymap = keymap.of([
    {
      key: "Mod-s",
      preventDefault: true,
      run: () => {
        if (typeof onSave === "function") onSave();
        return true;
      },
    },
    {
      key: "Mod-d",
      preventDefault: true,
      run: selectNextOccurrence,
    },
    {
      key: "Shift-Alt-f",
      preventDefault: true,
      run: () => {
        if (typeof onFormat === "function") onFormat();
        return true;
      },
    },
  ]);

  const updateListener = EditorView.updateListener.of((update) => {
    if (update.docChanged && typeof onDocChange === "function") {
      const isSiblingSync = update.transactions.some((tr) =>
        tr.annotation(syncFromSiblingAnnotation)
      );
      onDocChange(update.state.doc.toString(), {
        isSiblingSync,
        changes: update.changes,
        view: update.view,
      });
    }
    if ((update.selectionSet || update.docChanged) && typeof onCursorChange === "function") {
      const head = update.state.selection.main.head;
      const line = update.state.doc.lineAt(head);
      onCursorChange({
        line: line.number,
        col: head - line.from + 1,
        lines: update.state.doc.lines,
      });
    }
  });

  return {
    languageName: lang.name,
    extensions: [
      lintGutter(),
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightSpecialChars(),
      history(),
      foldGutter({
        openText: "▾",
        closedText: "▸",
      }),
      drawSelection(),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      syntaxCompartment.of(
        syntaxHighlighting(buildHighlightStyle(mode, palette, customSyntax))
      ),
      syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
      bracketMatching(),
      closeBrackets(),
      autocompletion(),
      rectangularSelection(),
      crosshairCursor(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      indentGuidesPlugin,
      rainbowBracketsPlugin,
      jumpHighlightField,
      search({ top: true }),
      lang.extension,
      baseThemeCompartment.of(buildEditorTheme(mode)),
      customKeymap,
      keymap.of([
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...searchKeymap,
        ...historyKeymap,
        ...foldKeymap,
        ...completionKeymap,
        indentWithTab,
      ]),
      updateListener,
    ],
  };
}

export { EditorState, EditorView, Compartment };
