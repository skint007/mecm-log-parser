/**
 * Severity presets offered in the toolbar and by the
 * `mecmLogViewer.defaultSeverityFilter` setting. The setting's enum in
 * package.json is a separate copy of this list; unknown values fall back to 'all'.
 */
export const FILTER_PRESETS = ['all', 'warnings+', 'errors'] as const;

export type FilterPreset = (typeof FILTER_PRESETS)[number];

/** Narrows an untrusted value (a setting, a message field) to a FilterPreset. */
export function parseFilterPreset(value: unknown): FilterPreset {
  return FILTER_PRESETS.find(p => p === value) ?? 'all';
}
