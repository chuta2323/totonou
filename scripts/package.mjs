/** @file @brief Package and verify the Vite build for static hosting or VS Code. */
import {mkdir, mkdtemp, readFile, readdir, rm, stat} from 'node:fs/promises';
import {resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';

const manifest = JSON.parse(await readFile('package.json', 'utf8'));
const stem = `${manifest.name.replace(/-editor$/, '')}-${manifest.version}`;
const format = process.argv[2];
const output = resolve('.pack');
await stat('dist/sw.js');
await mkdir(output, {recursive: true});

/** @brief Compare archive contents against the build directory.
 * @param [in] archive Path to the artifact.
 * @param [in] prefix Archive path of Vite files.
 * @param [in] excluded Files intentionally omitted from the extension.
 */
async function verify(archive, prefix, excluded = []) {
  const directory = await mkdtemp(resolve(tmpdir(), 'verify-editor-'));
  try {
    execFileSync('unzip', ['-q', archive, '-d', directory]);
    const expected = (await readdir('dist', {recursive: true, withFileTypes: true}))
      .filter(entry => entry.isFile()).map(entry => resolve(entry.parentPath, entry.name));
    const actual = resolve(directory, prefix);
    const build = resolve('dist');
    const paths = expected.map(file => file.slice(build.length + 1)).filter(file => !excluded.includes(file));
    const archived = (await readdir(actual, {recursive: true, withFileTypes: true}))
      .filter(entry => entry.isFile()).map(entry => resolve(entry.parentPath, entry.name).slice(actual.length + 1));
    if (paths.sort().join('\n') !== archived.sort().join('\n')) throw Error('配布ファイルの一覧がビルドと一致しません。');
    for (const path of paths) {
      const [built, packed] = await Promise.all([readFile(resolve(build, path)), readFile(resolve(actual, path))]);
      if (!built.equals(packed)) throw Error('配布ファイルがビルドと一致しません: ' + path);
    }
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
}

if (format === 'pwa') {
  const archive = resolve(output, stem + '-pwa.zip');
  await rm(archive, {force: true});
  execFileSync('zip', ['-qr', archive, '.'], {cwd: 'dist'});
  await verify(archive, '.');
} else if (format === 'vscode') {
  const archive = resolve(output, stem + '.vsix');
  execFileSync('npm', ['exec', '--yes', '--package=@vscode/vsce@3.7.1', '--', 'vsce', 'package',
    '--no-dependencies', '--out', archive], {stdio: 'inherit'});
  await verify(archive, 'extension/dist', ['web.config', '.nojekyll']);
} else {
  throw Error('pwa または vscode を指定してください。');
}
