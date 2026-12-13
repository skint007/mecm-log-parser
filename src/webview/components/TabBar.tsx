import { MERGED_TAB } from '../viewerState.js';

export interface FileTab {
  filePath: string;
  fileName: string;
  entryCount: number;
}

interface TabBarProps {
  tabs: FileTab[];
  activeTab: string; // filePath or MERGED_TAB
  onTabChange: (tab: string) => void;
  onTabClose: (filePath: string) => void;
}

export function TabBar({ tabs, activeTab, onTabChange, onTabClose }: TabBarProps) {
  const showMerged = tabs.length >= 2;

  function closeTab(filePath: string, e: React.MouseEvent) {
    e.stopPropagation();
    onTabClose(filePath);
  }

  return (
    <div className="tab-bar">
      {showMerged && (
        <button
          className={`tab${activeTab === MERGED_TAB ? ' tab-active' : ''}`}
          onClick={() => onTabChange(MERGED_TAB)}
          title="Merged chronological view of all open files"
        >
          <span className="tab-label">Merged</span>
          <span className="tab-count">
            {tabs.reduce((n, t) => n + t.entryCount, 0).toLocaleString()}
          </span>
        </button>
      )}
      {tabs.map(tab => (
        <button
          key={tab.filePath}
          className={`tab${activeTab === tab.filePath ? ' tab-active' : ''}`}
          onClick={() => onTabChange(tab.filePath)}
          onMouseDown={e => { if (e.button === 1) { e.preventDefault(); closeTab(tab.filePath, e); } }}
          title={tab.filePath}
        >
          <span className="tab-label">{tab.fileName}</span>
          <span className="tab-count">{tab.entryCount.toLocaleString()}</span>
          <span
            className="tab-close"
            role="button"
            aria-label={`Close ${tab.fileName}`}
            onClick={e => closeTab(tab.filePath, e)}
          >
            ×
          </span>
        </button>
      ))}
    </div>
  );
}
