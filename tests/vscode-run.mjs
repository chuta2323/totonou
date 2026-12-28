/** @file @brief Run VS Code integration and Webview checks in an isolated workspace. */
import {runTests} from '@vscode/test-electron';
import {mkdtemp} from 'node:fs/promises';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

const reservation = createServer();
reservation.listen(0, '127.0.0.1');
await once(reservation, 'listening');
const {port} = reservation.address();
const closed = once(reservation, 'close');
reservation.close();
await closed;

const work = await mkdtemp(join(tmpdir(), 'totonou-phase5-'));
// Exercise the oldest supported VS Code minor rather than relying on a moving target.
await runTests({
  version: process.env.VSCODE_TEST_VERSION || '1.100.3',
  extensionDevelopmentPath: resolve('.'),
  extensionTestsPath: resolve('tests/vscode-suite.cjs'),
  extensionTestsEnv: {TOTONOU_TEST_DEBUG_PORT: String(port)},
  vscodeExecutablePath: process.env.VSCODE_TEST_EXECUTABLE,
  launchArgs: [work, ...(process.env.VSCODE_TEST_HEADLESS ? ['--ozone-platform=headless', '--disable-gpu'] : []), '--disable-extensions', '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--no-sandbox',
    '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=' + port],
});
