/** @file @brief Run integration tests in a disposable VS Code workspace. */
import {runTests} from '@vscode/test-electron';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
const work=await mkdtemp(join(tmpdir(),'totonou-phase1-'));
await runTests({extensionDevelopmentPath:resolve('.'),extensionTestsPath:resolve('tests/vscode-suite.cjs'),launchArgs:[work,'--disable-extensions','--disable-workspace-trust','--skip-welcome','--skip-release-notes','--no-sandbox']});