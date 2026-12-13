import { describe, it, expect } from 'vitest';
import { Severity, type LogEntry } from '../shared/types.js';
import {
  viewerReducer,
  initialViewerState,
  activeEntries,
  MERGED_TAB,
  type ViewerAction,
} from './viewerState.js';

// Parser ids restart at 0 in every file, which is what made the merged view
// drop rows (AG Grid keys rows by id). See commit 1b2afaf.
function entries(count: number, hour: number): LogEntry[] {
  return Array.from({ length: count }, (_, i) => ({
    id: String(i),
    timestamp: `2026-01-01T${String(hour).padStart(2, '0')}:00:0${i}.000Z`,
    timestampDisplay: '',
    severity: Severity.Info,
    component: 'Comp',
    thread: '1',
    message: `msg ${i}`,
    sourceFile: '',
    context: '',
  }));
}

function run(...actions: ViewerAction[]) {
  return actions.reduce(viewerReducer, initialViewerState);
}

describe('viewerReducer merged view', () => {
  it('keeps row ids unique across files, including after a refresh', () => {
    const state = run(
      { type: 'addFile', filePath: '/logs/a.log', fileName: 'a.log', entries: entries(3, 1), defaultFilterPreset: 'all' },
      { type: 'addFile', filePath: '/logs/b.log', fileName: 'b.log', entries: entries(3, 2), defaultFilterPreset: 'all' },
      { type: 'refreshFile', filePath: '/logs/a.log', entries: entries(4, 1) },
      { type: 'selectTab', tab: MERGED_TAB },
    );

    const merged = activeEntries(state);
    expect(merged).toHaveLength(7);
    expect(new Set(merged.map(e => e.id)).size).toBe(7);
    expect(merged.map(e => e.logFile)).toEqual(['a.log', 'a.log', 'a.log', 'a.log', 'b.log', 'b.log', 'b.log']);
  });
});
