# MECM Log Viewer

A VS Code extension for reading MECM (SCCM, ConfigMgr) client and server logs as a filterable table instead of raw text.

## Log data

**Log file**:
One MECM log on disk, written in the CMTrace format where each record carries its time, component, thread and type.
_Avoid_: trace file, CMTrace file

**Log entry**:
One record from a log file, including any continuation lines that follow it.
_Avoid_: line, row, event

**Severity**:
How serious a log entry is: Info, Warning or Error, taken from the record's `type`. Type 0 counts as Info.
_Avoid_: level, type (except when quoting the raw field)

**Skipped line**:
A line that is neither the start of a log entry nor a continuation of one, such as a truncated record at the top of a file.
_Avoid_: bad line, parse error

## Viewing

**Open file**:
A log file the viewer is showing as its own tab. It stays open until the user closes the tab or the panel.
_Avoid_: loaded file, tab (the tab is only how an open file is shown)

**Merged view**:
All open files' log entries in one list, in timestamp order, with a column naming each entry's log file.
_Avoid_: combined view, all files

**Filter preset**:
A severity filter the user picks from a fixed list: All, Warnings+ or Errors. Each open file starts with the preset from the user's settings.
_Avoid_: severity filter, quick filter

**Column filter**:
An exact-match filter on a component or thread, set by clicking that cell.
_Avoid_: cell filter, drill-down

**Viewer state**:
What the viewer is showing right now: its open files, the active tab, the search text, the filter preset, any column filters and the selected log entry.
_Avoid_: app state, UI state
