import * as vscode from 'vscode';
import * as path from 'path';
import { readLogFile } from '../utils/fileHandler.js';
import { parseLogContent, type ParseResult, type SeverityCounts } from '../parser/mecmParser.js';
import { parseFilterPreset } from '../../shared/filterPreset.js';
import type {
  HostToWebviewMessage,
  WebviewToHostMessage,
} from '../../shared/types.js';

/** Host-side state for one log file open in the panel, keyed by fsPath. */
interface OpenFile {
  /** Set once a read succeeds; drives the status bar. */
  stats?: SeverityCounts & { total: number };
  /** Live-refresh watcher, set after the first successful load. */
  watcher?: vscode.Disposable;
}

export class LogViewerProvider {
  private panel: vscode.WebviewPanel | undefined;
  private isReady = false;
  private pendingUris: vscode.Uri[] = [];
  private openFiles = new Map<string, OpenFile>();

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly statusBar: vscode.StatusBarItem,
  ) {}

  /**
   * Opens one or more log files in the shared viewer panel.
   * Already-open files are skipped; new files are added as tabs.
   */
  async openLogFiles(uris: vscode.Uri[]): Promise<void> {
    // Dedupe by path so one request never starts two loads sharing one record
    const byPath = new Map(uris.map(u => [u.fsPath, u]));
    const newUris = [...byPath.values()].filter(u => !this.openFiles.has(u.fsPath));

    if (!this.panel) {
      this.createPanel();
    } else {
      this.panel.reveal();
    }

    // Record paths immediately so a second open while loading is a no-op
    for (const uri of newUris) {
      this.openFiles.set(uri.fsPath, {});
    }

    if (newUris.length === 0) {
      return;
    }

    if (this.isReady) {
      await this.addFiles(newUris);
    } else {
      this.pendingUris.push(...newUris);
    }
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  private createPanel(): void {
    const nonce = generateNonce();

    this.panel = vscode.window.createWebviewPanel(
      'mecmLogViewer',
      'MECM Log Viewer',
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [
          vscode.Uri.joinPath(this.extensionUri, 'dist'),
        ],
      }
    );

    this.panel.webview.html = this.buildHtml(this.panel.webview, nonce);

    this.panel.webview.onDidReceiveMessage(
      async (message: WebviewToHostMessage) => {
        if (message.type === 'ready') {
          this.isReady = true;
          const pending = this.pendingUris.splice(0);
          if (pending.length > 0) {
            await this.addFiles(pending);
          }
        } else if (message.type === 'closeFile') {
          this.closeFile(message.filePath);
        } else if (message.type === 'openFiles') {
          const uris = message.paths.map(p => vscode.Uri.file(p));
          await this.openLogFiles(uris);
        }
      }
    );

    this.panel.onDidDispose(() => {
      this.panel = undefined;
      this.isReady = false;
      this.pendingUris = [];
      for (const file of this.openFiles.values()) {
        file.watcher?.dispose();
      }
      this.openFiles.clear();
      this.statusBar.hide();
    });
  }

  private post(message: HostToWebviewMessage): void {
    void this.panel?.webview.postMessage(message);
  }

  private async addFiles(uris: vscode.Uri[]): Promise<void> {
    await Promise.all(uris.map(uri => this.addFile(uri)));
  }

  /** First load of a file: parse with progress, send `addFile`, start watching. */
  private async addFile(uri: vscode.Uri): Promise<void> {
    const filePath = uri.fsPath;
    const fileName = path.basename(filePath);
    const file = this.openFiles.get(filePath);

    if (!this.panel || !file) {
      return;
    }

    try {
      await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: `Parsing ${fileName}…`,
          cancellable: false,
        },
        async () => {
          const result = await this.readFile(uri, file);
          if (!result) {
            return;
          }

          const config = vscode.workspace.getConfiguration('mecmLogViewer');
          this.post({
            type: 'addFile',
            fileName,
            filePath,
            entries: result.entries,
            defaultFilterPreset: parseFilterPreset(config.get('defaultSeverityFilter')),
            skippedLines: result.skippedLines,
          });
          this.watch(uri, file);

          if (result.skippedLines > 0) {
            void vscode.window.showInformationMessage(
              `${fileName}: ${result.skippedLines} line(s) could not be parsed and were skipped.`
            );
          }
        }
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      void vscode.window.showErrorMessage(message);
      // Forget the file so opening it again retries the load. Skip if a newer
      // open (after a panel close) has replaced this record or the panel.
      if (this.openFiles.get(filePath) === file) {
        this.openFiles.delete(filePath);
        this.post({ type: 'error', message });
      }
    }
  }

  /**
   * Reads and parses a file, then records its stats and updates the status bar.
   * Shared by first load and live refresh. Returns undefined when `file` is no
   * longer the open record for this path (closed, or the panel disposed and the
   * file reopened) by the time the read finishes.
   *
   * @throws FileReadError if the file cannot be read.
   */
  private async readFile(uri: vscode.Uri, file: OpenFile): Promise<ParseResult | undefined> {
    const config = vscode.workspace.getConfiguration('mecmLogViewer');
    const content = await readLogFile(uri);
    const result = parseLogContent(content, { maxEntries: config.get<number>('maxEntries', 0) });

    if (!this.panel || this.openFiles.get(uri.fsPath) !== file) {
      return undefined;
    }

    file.stats = { total: result.entries.length, ...result.counts };
    this.updateStatusBar();
    return result;
  }

  /** Re-reads the file on change (debounced) and sends `refreshFile`. */
  private watch(uri: vscode.Uri, file: OpenFile): void {
    const filePath = uri.fsPath;
    if (file.watcher) {
      return;
    }

    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(
        vscode.Uri.file(path.dirname(filePath)),
        path.basename(filePath)
      )
    );

    let debounceTimer: ReturnType<typeof setTimeout> | undefined;

    watcher.onDidChange(() => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        this.readFile(uri, file).then(
          result => {
            if (result) {
              this.post({ type: 'refreshFile', filePath, entries: result.entries });
            }
          },
          // Ignore refresh errors (e.g. file temporarily locked); the next change retries.
          () => undefined
        );
      }, 500);
    });

    file.watcher = {
      dispose: () => {
        clearTimeout(debounceTimer);
        watcher.dispose();
      },
    };
  }

  private closeFile(filePath: string): void {
    this.openFiles.get(filePath)?.watcher?.dispose();
    this.openFiles.delete(filePath);
    this.updateStatusBar();
  }

  private updateStatusBar(): void {
    let loaded = 0, total = 0, errors = 0, warnings = 0;
    for (const { stats } of this.openFiles.values()) {
      if (!stats) continue;
      loaded++;
      total += stats.total;
      errors += stats.errors;
      warnings += stats.warnings;
    }

    if (loaded === 0) {
      this.statusBar.hide();
      return;
    }

    this.statusBar.text =
      `$(list-unordered) ${total.toLocaleString()}  $(error) ${errors.toLocaleString()}  $(warning) ${warnings.toLocaleString()}`;
    this.statusBar.show();
  }

  private buildHtml(webview: vscode.Webview, nonce: string): string {
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview.js')
    );
    const agGridCssUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'ag-grid.css')
    );
    const agGridThemeCssUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'ag-theme-quartz.css')
    );
    const webviewCssUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview.css')
    );

    const csp = [
      `default-src 'none'`,
      `script-src 'nonce-${nonce}'`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `font-src ${webview.cspSource} data:`,
      `img-src ${webview.cspSource} data:`,
    ].join('; ');

    return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <title>MECM Log Viewer</title>
  <link rel="stylesheet" href="${agGridCssUri}">
  <link rel="stylesheet" href="${agGridThemeCssUri}">
  <link rel="stylesheet" href="${webviewCssUri}">
</head>
<body>
  <div id="root"></div>
  <script type="module" nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}

function generateNonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  return Array.from({ length: 32 }, () =>
    chars[Math.floor(Math.random() * chars.length)]
  ).join('');
}
