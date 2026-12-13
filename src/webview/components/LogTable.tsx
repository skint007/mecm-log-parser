import {
  useMemo,
  useCallback,
  useEffect,
  useRef,
  useState,
  forwardRef,
  useImperativeHandle,
} from 'react';
import { AgGridReact } from 'ag-grid-react';
import {
  type ColDef,
  type GetRowIdParams,
  type RowClassParams,
  type GridApi,
  type GridReadyEvent,
  AllCommunityModule,
  ModuleRegistry,
} from 'ag-grid-community';
import type { LogEntry } from '../../shared/types.js';
import { Severity } from '../../shared/types.js';
import type { FilterPreset } from '../../shared/filterPreset.js';
import { SeverityBadge } from './SeverityBadge.js';

// AG Grid 33 requires explicit module registration.
ModuleRegistry.registerModules([AllCommunityModule]);

// Apply VS Code theme colors to the AG Grid CSS theme via CSS custom properties
// set directly on the wrapper element. Inline element.style.setProperty() takes
// precedence over any class-scoped AG Grid CSS, so the colors are guaranteed
// to apply correctly regardless of theme or specificity.
function applyVsCodeTheme(el: HTMLElement) {
  const s = getComputedStyle(document.body);
  const get = (v: string, fb: string) => s.getPropertyValue(v).trim() || fb;
  const isDark = document.body.getAttribute('data-vscode-theme-kind') !== 'vscode-light';

  const vars: Record<string, string> = {
    '--ag-background-color':             get('--vscode-editor-background',                isDark ? '#1e1e1e' : '#ffffff'),
    '--ag-foreground-color':             get('--vscode-editor-foreground',                isDark ? '#d4d4d4' : '#333333'),
    '--ag-border-color':                 get('--vscode-panel-border',                     isDark ? '#474747' : '#d4d4d4'),
    '--ag-header-background-color':      get('--vscode-editorGroupHeader-tabsBackground', isDark ? '#252526' : '#f3f3f3'),
    '--ag-header-foreground-color':      get('--vscode-editor-foreground',                isDark ? '#d4d4d4' : '#333333'),
    '--ag-row-hover-color':              get('--vscode-list-hoverBackground',             isDark ? '#2a2d2e' : '#f0f0f0'),
    '--ag-selected-row-background-color':get('--vscode-list-activeSelectionBackground',   isDark ? '#094771' : '#0060c0'),
    '--ag-odd-row-background-color':     get('--vscode-editor-background',                isDark ? '#1e1e1e' : '#ffffff'),
    '--ag-popup-background-color':       get('--vscode-editorWidget-background',          isDark ? '#252526' : '#f3f3f3'),
    '--ag-font-family':                  get('--vscode-font-family',                      'sans-serif'),
    '--ag-font-size':                    get('--vscode-font-size',                        '13px'),
  };

  for (const [prop, value] of Object.entries(vars)) {
    el.style.setProperty(prop, value);
  }
}

export interface LogTableHandle {
  exportCsv(): void;
}

interface LogTableProps {
  entries: LogEntry[];
  quickFilterText?: string;
  showLogFileColumn?: boolean;
  filterPreset?: FilterPreset;
  columnFilters?: Record<string, string>;
  onColumnFilterClick?: (field: string, value: string) => void;
  /** Id of the selected entry. The grid mirrors it; the caller owns it. */
  selectedId: string | null;
  /** Reports user selection changes; feed the id back through `selectedId`. */
  onSelect?: (id: string | null) => void;
}

export const LogTable = forwardRef<LogTableHandle, LogTableProps>(
  function LogTable(
    { entries, quickFilterText, showLogFileColumn, filterPreset, columnFilters, onColumnFilterClick, selectedId, onSelect },
    ref
  ) {
    const wrapperRef = useRef<HTMLDivElement>(null);
    const [gridApi, setGridApi] = useState<GridApi<LogEntry> | null>(null);

    // Stable refs so callbacks don't cause re-memoization of column defs
    const onColumnFilterClickRef = useRef(onColumnFilterClick);
    onColumnFilterClickRef.current = onColumnFilterClick;
    const onSelectRef = useRef(onSelect);
    onSelectRef.current = onSelect;

    useEffect(() => {
      if (wrapperRef.current) {
        applyVsCodeTheme(wrapperRef.current);
      }
    }, []);

    // Apply AG Grid filter model whenever the preset or column filters change
    useEffect(() => {
      if (!gridApi) return;

      const model: Record<string, object> = {};

      if (filterPreset === 'errors') {
        model.severity = { filterType: 'number', type: 'equals', filter: Severity.Error };
      } else if (filterPreset === 'warnings+') {
        model.severity = { filterType: 'number', type: 'greaterThanOrEqual', filter: Severity.Warning };
      }

      for (const [field, value] of Object.entries(columnFilters ?? {})) {
        model[field] = { filterType: 'text', type: 'equals', filter: value };
      }

      void gridApi.setFilterModel(Object.keys(model).length > 0 ? model : null);
    }, [gridApi, filterPreset, columnFilters]);

    // Last id the grid and the caller agreed on. If the grid's selection differs
    // from it, the user has clicked and AG Grid's async selectionChanged is
    // still on its way, so the sync effect must not overwrite that click.
    const syncedIdRef = useRef<string | null>(null);

    const onSelectionChanged = useCallback(() => {
      const id = gridApi?.getSelectedRows()[0]?.id ?? null;
      syncedIdRef.current = id;
      onSelectRef.current?.(id);
    }, [gridApi]);

    // Mirror the caller's selectedId into the grid. Not keyed on `entries`:
    // getRowId keeps selection across rowData updates.
    useEffect(() => {
      if (!gridApi) return;
      const gridId = gridApi.getSelectedRows()[0]?.id ?? null;
      if (gridId === selectedId || gridId !== syncedIdRef.current) return;
      syncedIdRef.current = selectedId;
      if (selectedId === null) {
        gridApi.deselectAll();
        return;
      }
      gridApi.getRowNode(selectedId)?.setSelected(true, true);
    }, [gridApi, selectedId]);

    // Keyboard navigation: F8 / Shift+F8 → next / prev error
    //                      Alt+F8 / Shift+Alt+F8 → next / prev warning
    // Moves cell focus only; selection is unchanged.
    useEffect(() => {
      if (!gridApi) return;
      const api = gridApi;

      function navigateTo(direction: 'next' | 'prev', severity: Severity) {
        const focused = api.getFocusedCell();
        const currentRowIndex = focused?.rowIndex ?? -1;

        const matches: number[] = [];
        api.forEachNodeAfterFilterAndSort(node => {
          if (node.rowIndex !== null && node.data?.severity === severity) {
            matches.push(node.rowIndex);
          }
        });

        if (matches.length === 0) return;

        let targetIndex: number;
        if (direction === 'next') {
          targetIndex = matches.find(i => i > currentRowIndex) ?? matches[0];
        } else {
          targetIndex =
            [...matches].reverse().find(i => i < currentRowIndex) ??
            matches[matches.length - 1];
        }

        api.ensureIndexVisible(targetIndex, 'middle');
        api.setFocusedCell(targetIndex, 'timestampDisplay');
      }

      function onKeyDown(e: KeyboardEvent) {
        if (e.key !== 'F8') return;
        e.preventDefault();
        navigateTo(e.shiftKey ? 'prev' : 'next', e.altKey ? Severity.Warning : Severity.Error);
      }
      document.addEventListener('keydown', onKeyDown);
      return () => document.removeEventListener('keydown', onKeyDown);
    }, [gridApi]);

    useImperativeHandle(ref, () => ({
      exportCsv() {
        gridApi?.exportDataAsCsv({ fileName: 'mecm-log-export.csv' });
      },
    }), [gridApi]);

    const onGridReady = useCallback((e: GridReadyEvent<LogEntry>) => {
      setGridApi(e.api);
    }, []);

    const columnDefs = useMemo<ColDef<LogEntry>[]>(
      () => [
        {
          field: 'timestampDisplay',
          headerName: 'Timestamp',
          width: 190,
          minWidth: 150,
          resizable: true,
          sortable: true,
          filter: 'agTextColumnFilter',
          // Sort by the UTC ISO string for correct chronological ordering
          comparator: (_a, _b, nodeA, nodeB) => {
            const tsA = nodeA.data?.timestamp ?? '';
            const tsB = nodeB.data?.timestamp ?? '';
            return tsA < tsB ? -1 : tsA > tsB ? 1 : 0;
          },
        },
        {
          field: 'severity',
          headerName: 'Severity',
          width: 100,
          minWidth: 80,
          resizable: true,
          sortable: true,
          filter: 'agNumberColumnFilter',
          cellRenderer: (params: { value: Severity }) => (
            <SeverityBadge severity={params.value} />
          ),
        },
        {
          field: 'component',
          headerName: 'Component',
          width: 160,
          minWidth: 100,
          resizable: true,
          sortable: true,
          filter: 'agTextColumnFilter',
          cellStyle: { cursor: 'pointer' } as Record<string, string>,
          onCellClicked: params => {
            if (params.value != null) {
              onColumnFilterClickRef.current?.('component', String(params.value));
            }
          },
        },
        {
          field: 'thread',
          headerName: 'Thread',
          width: 90,
          minWidth: 70,
          resizable: true,
          sortable: true,
          filter: 'agTextColumnFilter',
          cellStyle: { cursor: 'pointer' } as Record<string, string>,
          onCellClicked: params => {
            if (params.value != null) {
              onColumnFilterClickRef.current?.('thread', String(params.value));
            }
          },
        },
        {
          field: 'message',
          headerName: 'Message',
          flex: 1,
          minWidth: 200,
          resizable: true,
          sortable: true,
          filter: 'agTextColumnFilter',
          wrapText: true,
          autoHeight: true,
          cellStyle: { whiteSpace: 'pre-wrap', lineHeight: '1.4' },
        },
        {
          field: 'sourceFile',
          headerName: 'Source File',
          width: 200,
          minWidth: 120,
          resizable: true,
          sortable: true,
          filter: 'agTextColumnFilter',
        },
        {
          field: 'logFile',
          headerName: 'Log File',
          width: 160,
          minWidth: 100,
          resizable: true,
          sortable: true,
          filter: 'agTextColumnFilter',
          hide: !showLogFileColumn,
        },
      ],
      [showLogFileColumn]
    );

    const defaultColDef = useMemo<ColDef>(
      () => ({
        movable: true,
        suppressMovable: false,
      }),
      []
    );

    const getRowId = useCallback(
      (params: GetRowIdParams<LogEntry>) => params.data.id,
      []
    );

    const getRowClass = useCallback(
      (params: RowClassParams<LogEntry>): string | undefined => {
        if (!params.data) return undefined;
        if (params.data.severity === Severity.Error) return 'row-error';
        if (params.data.severity === Severity.Warning) return 'row-warning';
        return undefined;
      },
      []
    );

    return (
      <div ref={wrapperRef} className="ag-theme-quartz" style={{ height: '100%', width: '100%' }}>
        <AgGridReact<LogEntry>
          theme="legacy"
          rowData={entries}
          columnDefs={columnDefs}
          defaultColDef={defaultColDef}
          getRowId={getRowId}
          getRowClass={getRowClass}
          quickFilterText={quickFilterText}
          onGridReady={onGridReady}
          rowSelection="single"
          onSelectionChanged={onSelectionChanged}
          rowBuffer={20}
          suppressCellFocus={false}
          enableCellTextSelection={true}
          suppressColumnVirtualisation={false}
          domLayout="normal"
        />
      </div>
    );
  }
);
