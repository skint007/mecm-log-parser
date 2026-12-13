import type { HostToWebviewMessage, LogEntry } from '../shared/types.js';
import type { FilterPreset } from '../shared/filterPreset.js';

/** Tab key of the merged view. Every other tab key is a file path. */
export const MERGED_TAB = 'merged';

export interface OpenFile {
  fileName: string;
  /** Entries with ids unique across files (`filePath:id`) and `logFile` set. */
  entries: LogEntry[];
  defaultFilterPreset: FilterPreset;
}

/** Everything the viewer shows apart from the grid's own scroll and focus. */
export interface ViewerState {
  /** Open files in tab order, keyed by file path. */
  files: ReadonlyMap<string, OpenFile>;
  /** A file path, MERGED_TAB, or '' before the first file arrives. */
  activeTab: string;
  search: string;
  filterPreset: FilterPreset;
  /** Exact-match filters set by clicking a cell, keyed by column field. */
  columnFilters: Readonly<Record<string, string>>;
  selectedId: string | null;
  errorMessage: string | null;
}

/** Actions that start in the webview UI. */
export type UiAction =
  | { type: 'selectTab'; tab: string }
  | { type: 'closeFile'; filePath: string }
  | { type: 'setSearch'; search: string }
  | { type: 'setFilterPreset'; preset: FilterPreset }
  | { type: 'toggleColumnFilter'; field: string; value: string }
  | { type: 'clearColumnFilters' }
  | { type: 'selectEntry'; id: string | null };

/** Host messages are dispatched as-is, alongside UI actions. */
export type ViewerAction = HostToWebviewMessage | UiAction;

export const initialViewerState: ViewerState = {
  files: new Map(),
  activeTab: '',
  search: '',
  filterPreset: 'all',
  columnFilters: {},
  selectedId: null,
  errorMessage: null,
};

/** The single place viewer state changes. Pure, so tests drive it directly. */
export function viewerReducer(state: ViewerState, action: ViewerAction): ViewerState {
  switch (action.type) {
    case 'addFile': {
      const files = new Map(state.files).set(action.filePath, {
        fileName: action.fileName,
        entries: tagEntries(action.filePath, action.fileName, action.entries),
        defaultFilterPreset: action.defaultFilterPreset,
      });
      return {
        ...state,
        files,
        // The first file to arrive becomes active and applies its default preset.
        activeTab: state.activeTab === '' ? action.filePath : state.activeTab,
        filterPreset: state.files.size === 0 ? action.defaultFilterPreset : state.filterPreset,
      };
    }

    case 'refreshFile': {
      const existing = state.files.get(action.filePath);
      if (!existing) {
        return state;
      }
      const entries = tagEntries(action.filePath, existing.fileName, action.entries);
      // Keep the selection if its id still exists in the refreshed file.
      const selectionLost =
        state.selectedId !== null &&
        isFromFile(state.selectedId, action.filePath) &&
        !entries.some(e => e.id === state.selectedId);
      return {
        ...state,
        files: new Map(state.files).set(action.filePath, { ...existing, entries }),
        selectedId: selectionLost ? null : state.selectedId,
      };
    }

    case 'closeFile': {
      const files = new Map(state.files);
      files.delete(action.filePath);
      return {
        ...state,
        files,
        activeTab:
          state.activeTab === action.filePath ? nextTabAfterClose(files) : state.activeTab,
        selectedId:
          state.selectedId !== null && isFromFile(state.selectedId, action.filePath)
            ? null
            : state.selectedId,
      };
    }

    case 'selectTab':
      return {
        ...state,
        activeTab: action.tab,
        search: '',
        filterPreset: state.files.get(action.tab)?.defaultFilterPreset ?? 'all',
        columnFilters: {},
        selectedId: null,
      };

    case 'setSearch':
      return { ...state, search: action.search };

    case 'setFilterPreset':
      return { ...state, filterPreset: action.preset };

    case 'toggleColumnFilter': {
      const { [action.field]: current, ...rest } = state.columnFilters;
      return {
        ...state,
        columnFilters: current === action.value ? rest : { ...rest, [action.field]: action.value },
      };
    }

    case 'clearColumnFilters':
      return { ...state, columnFilters: {} };

    case 'selectEntry':
      return { ...state, selectedId: action.id };

    case 'error':
      return { ...state, errorMessage: action.message };
  }
}

/** Entries for the active tab. The merged view sorts every open file by UTC timestamp. */
export function activeEntries(state: Pick<ViewerState, 'files' | 'activeTab'>): LogEntry[] {
  if (state.activeTab === MERGED_TAB) {
    return [...state.files.values()]
      .flatMap(f => f.entries)
      .sort((a, b) => (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0));
  }
  return state.files.get(state.activeTab)?.entries ?? [];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Parser ids restart at 0 per file; AG Grid silently drops rows with duplicate
// ids in the merged view, so prefix each id with its file path.
function tagEntries(filePath: string, fileName: string, entries: LogEntry[]): LogEntry[] {
  return entries.map(e => ({ ...e, id: `${filePath}:${e.id}`, logFile: fileName }));
}

function isFromFile(id: string, filePath: string): boolean {
  return id.startsWith(`${filePath}:`);
}

function nextTabAfterClose(remaining: ReadonlyMap<string, OpenFile>): string {
  if (remaining.size >= 2) {
    return MERGED_TAB;
  }
  return remaining.keys().next().value ?? '';
}
