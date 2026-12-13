import { useReducer, useEffect, useMemo, useCallback, useRef } from 'react';
import type { HostToWebviewMessage, LogEntry } from '../shared/types.js';
import { Severity } from '../shared/types.js';
import type { FilterPreset } from '../shared/filterPreset.js';
import { useReadySignal, useVsCodeApi } from './hooks/useVsCodeApi.js';
import { LogTable, type LogTableHandle } from './components/LogTable.js';
import { Toolbar } from './components/Toolbar.js';
import { TabBar, type FileTab } from './components/TabBar.js';
import { EntryDetail } from './components/EntryDetail.js';
import {
  viewerReducer,
  initialViewerState,
  activeEntries as selectActiveEntries,
  MERGED_TAB,
} from './viewerState.js';

export function App() {
  useReadySignal();
  const vscodeApi = useVsCodeApi();
  const [state, dispatch] = useReducer(viewerReducer, initialViewerState);
  const { files, activeTab, search, filterPreset, columnFilters, selectedId, errorMessage } = state;
  const logTableRef = useRef<LogTableHandle>(null);

  // -------------------------------------------------------------------------
  // Host messages go straight into the reducer
  // -------------------------------------------------------------------------

  useEffect(() => {
    function handleMessage(event: MessageEvent<HostToWebviewMessage>) {
      dispatch(event.data);
    }
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  // -------------------------------------------------------------------------
  // Drag-and-drop files onto the panel
  // -------------------------------------------------------------------------

  useEffect(() => {
    function onDragOver(e: DragEvent) {
      e.preventDefault();
    }
    function onDrop(e: DragEvent) {
      e.preventDefault();
      const paths: string[] = [];
      for (const file of Array.from(e.dataTransfer?.files ?? [])) {
        const p = (file as File & { path?: string }).path;
        if (p) {
          paths.push(p);
        }
      }
      if (paths.length > 0) {
        vscodeApi.postMessage({ type: 'openFiles', paths });
      }
    }

    document.addEventListener('dragover', onDragOver);
    document.addEventListener('drop', onDrop);
    return () => {
      document.removeEventListener('dragover', onDragOver);
      document.removeEventListener('drop', onDrop);
    };
  }, [vscodeApi]);

  // -------------------------------------------------------------------------
  // Keyboard navigation: F8 / Shift+F8 → next / prev error
  //                      Alt+F8 / Shift+Alt+F8 → next / prev warning
  // -------------------------------------------------------------------------

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== 'F8') return;
      e.preventDefault();
      const severity = e.altKey ? Severity.Warning : Severity.Error;
      const direction = e.shiftKey ? 'prev' : 'next';
      logTableRef.current?.navigateTo(direction, severity);
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  // -------------------------------------------------------------------------
  // Derived data
  // -------------------------------------------------------------------------

  const tabs: FileTab[] = useMemo(
    () =>
      [...files.entries()].map(([filePath, data]) => ({
        filePath,
        fileName: data.fileName,
        entryCount: data.entries.length,
      })),
    [files]
  );

  const activeEntries = useMemo(
    () => selectActiveEntries({ files, activeTab }),
    [files, activeTab]
  );

  const selectedEntry = useMemo(
    () => (selectedId === null ? null : activeEntries.find(e => e.id === selectedId) ?? null),
    [activeEntries, selectedId]
  );

  const activeFileName =
    activeTab === MERGED_TAB ? 'Merged view' : files.get(activeTab)?.fileName ?? '';

  // -------------------------------------------------------------------------
  // UI callbacks
  // -------------------------------------------------------------------------

  const handleTabChange = useCallback((tab: string) => {
    dispatch({ type: 'selectTab', tab });
    logTableRef.current?.clearSelection();
  }, []);

  const handleTabClose = useCallback((filePath: string) => {
    dispatch({ type: 'closeFile', filePath });
    vscodeApi.postMessage({ type: 'closeFile', filePath });
  }, [vscodeApi]);

  const handleSearchChange = useCallback((search: string) => {
    dispatch({ type: 'setSearch', search });
  }, []);

  const handleFilterPresetChange = useCallback((preset: FilterPreset) => {
    dispatch({ type: 'setFilterPreset', preset });
  }, []);

  const handleColumnFilterClick = useCallback((field: string, value: string) => {
    dispatch({ type: 'toggleColumnFilter', field, value });
  }, []);

  const handleClearColumnFilters = useCallback(() => {
    dispatch({ type: 'clearColumnFilters' });
  }, []);

  const handleExportCsv = useCallback(() => {
    logTableRef.current?.exportCsv();
  }, []);

  const handleEntrySelected = useCallback((entry: LogEntry | null) => {
    dispatch({ type: 'selectEntry', id: entry?.id ?? null });
  }, []);

  const handleDetailClose = useCallback(() => {
    dispatch({ type: 'selectEntry', id: null });
    logTableRef.current?.clearSelection();
  }, []);

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  if (errorMessage && files.size === 0) {
    return (
      <div className="app-error">
        <strong>Error:</strong> {errorMessage}
      </div>
    );
  }

  if (files.size === 0) {
    return (
      <div className="app-loading">
        <span className="loading-spinner" />
        <span>Parsing log file…</span>
      </div>
    );
  }

  return (
    <div className="app-root">
      <TabBar
        tabs={tabs}
        activeTab={activeTab}
        onTabChange={handleTabChange}
        onTabClose={handleTabClose}
      />
      <Toolbar
        fileName={activeFileName}
        entryCount={activeEntries.length}
        search={search}
        onSearchChange={handleSearchChange}
        filterPreset={filterPreset}
        onFilterPresetChange={handleFilterPresetChange}
        columnFilters={columnFilters}
        onClearColumnFilters={handleClearColumnFilters}
        onExportCsv={handleExportCsv}
      />
      <div className="app-grid-container">
        <div className="app-grid-wrapper">
          <LogTable
            ref={logTableRef}
            entries={activeEntries}
            quickFilterText={search}
            showLogFileColumn={activeTab === MERGED_TAB}
            filterPreset={filterPreset}
            columnFilters={columnFilters}
            onColumnFilterClick={handleColumnFilterClick}
            onEntrySelected={handleEntrySelected}
          />
        </div>
        {selectedEntry && (
          <EntryDetail entry={selectedEntry} onClose={handleDetailClose} />
        )}
      </div>
    </div>
  );
}
