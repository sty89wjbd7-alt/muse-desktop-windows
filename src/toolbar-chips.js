(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.MuseToolbarChips = factory();
  }
}(typeof globalThis !== "undefined" ? globalThis : window, function () {
  "use strict";

  /**
   * Normalize a root filesystem path for render-layer deduplication:
   * trims whitespace, collapses repeated separators to `\`, strips trailing `\`,
   * and lowercases (Windows paths are case-insensitive).
   */
  function normalizeRootPathKey(p) {
    if (typeof p !== "string") return "";
    let s = p.trim();
    if (!s) return "";
    s = s.replace(/[/\\]+/g, "\\");
    if (s.length > 3 && s.endsWith("\\")) {
      s = s.replace(/\\+$/, "");
    }
    return s.toLowerCase();
  }

  /**
   * Deduplicate authorized root chips at render time without mutating inputs.
   * - Semantic roots (with `short` or `sem:` id) dedupe by `short || id`.
   * - Custom roots dedupe by `(name.toLowerCase(), normalizeRootPathKey(path))`
   *   when `path` is present, falling back to `id`.
   * - If duplicates disagree on `paused`, prefer the non-paused entry.
   */
  function dedupeChips(chips) {
    if (!Array.isArray(chips) || chips.length === 0) return [];
    const result = [];
    const indexByKey = new Map();

    for (let i = 0; i < chips.length; i++) {
      const chip = chips[i];
      if (!chip || typeof chip !== "object") continue;

      const isSemantic = Boolean(chip.short) || (typeof chip.id === "string" && chip.id.startsWith("sem:"));
      let key;
      if (isSemantic) {
        key = `sem:${chip.short || chip.id}`;
      } else {
        const normPath = normalizeRootPathKey(chip.path);
        const nameKey = String(chip.name || "").trim().toLowerCase();
        key = normPath ? `custom:${nameKey}\0${normPath}` : `id:${chip.id || i}`;
      }

      if (!indexByKey.has(key)) {
        indexByKey.set(key, result.length);
        result.push(chip);
      } else {
        const existingIdx = indexByKey.get(key);
        const existing = result[existingIdx];
        if (existing && existing.paused && !chip.paused) {
          result[existingIdx] = chip;
        }
      }
    }

    return result;
  }

  /**
   * Compute Settings checkbox state for semantic roots strictly from authz.json:
   * - `effectiveAuthorization.semanticRoots` (or fallback `authorization.semanticRoots`)
   * - `pausedRoots` ("sem-<short>")
   * Never depends on inferred UI state.
   */
  function computeSemanticCheckboxStates(authzDoc) {
    const effList =
      authzDoc &&
      authzDoc.effectiveAuthorization &&
      Array.isArray(authzDoc.effectiveAuthorization.semanticRoots)
        ? authzDoc.effectiveAuthorization.semanticRoots
        : authzDoc &&
          authzDoc.authorization &&
          Array.isArray(authzDoc.authorization.semanticRoots)
          ? authzDoc.authorization.semanticRoots
          : [];
    const effSet = new Set(effList);
    const pausedSet = new Set();
    const pausedList = Array.isArray(authzDoc && authzDoc.pausedRoots) ? authzDoc.pausedRoots : [];
    for (const p of pausedList) {
      if (typeof p === "string" && p.startsWith("sem-")) {
        pausedSet.add(p.slice(4));
      }
    }
    const out = {};
    for (const short of ["desktop", "documents", "downloads", "other"]) {
      const paused = pausedSet.has(short);
      out[short] = {
        checked: effSet.has(short) && !paused,
        paused,
      };
    }
    return out;
  }

  return {
    normalizeRootPathKey,
    dedupeChips,
    computeSemanticCheckboxStates,
  };
}));
