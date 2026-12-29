/** @file @brief Exercise the real VS Code text-document adapter and standard editor commands. */
const assert=require('node:assert/strict');
const vscode=require('vscode');
const {chromium} = require('@playwright/test');
const {setTimeout: delay} = require('node:timers/promises');

/** @brief Wait for a condition inside the isolated test process.
 * @param [in] check Asynchronous probe
 * @param [in] message Failure message
 * @param [in] timeout Time limit in milliseconds
 * @return First successful probe result */
async function waitFor(check, message, timeout = 20000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await delay(100);
  }
  throw Error(message);
}

/** @brief Check live theme changes without reloading the open document.
 * @param [in] frame Active editor Webview in the isolated test workspace. */
async function verifyTheme(frame) {
  const config = vscode.workspace.getConfiguration('workbench');
  const previous = config.inspect('colorTheme').workspaceValue;
  try {
    for (const [name, kind] of [['Default Light Modern', 'vscode-light'], ['Default Dark Modern', 'vscode-dark'],
      ['Default High Contrast', 'vscode-high-contrast'], ['Default High Contrast Light', 'vscode-high-contrast-light']]) {
      await config.update('colorTheme', name, vscode.ConfigurationTarget.Workspace);
      await waitFor(() => frame.evaluate(expected => {
        const body = document.body;
        if (!body.classList.contains(expected)) return false;
        const probe = document.createElement('span');
        probe.style.backgroundColor = 'var(--vscode-editor-background)';
        probe.style.color = 'var(--vscode-editor-foreground)';
        body.append(probe);
        const palette = getComputedStyle(probe);
        const actual = getComputedStyle(body);
        const matches = palette.backgroundColor === actual.backgroundColor && palette.color === actual.color;
        probe.remove();
        return matches && body.innerText.includes('BeforeWebview');
      }, kind), 'Theme mismatch: ' + name, 8000);
      console.log('PASS live theme ' + name);
    }
  } finally {
    await config.update('colorTheme', previous, vscode.ConfigurationTarget.Workspace);
  }
}

/** @brief Verify real clicks, history and save through the installed Webview bridge.
 * @param [in] folder Isolated workspace root */
async function verifyWebview(folder) {
  const uri = vscode.Uri.joinPath(folder, 'actual-webview.json');
  const before = {schemaVersion:1, titleHeading:true, title:'BeforeWebview', roots:[], crossLinks:[]};
  await vscode.workspace.fs.writeFile(uri, Buffer.from(JSON.stringify(before)));
  const browser = await chromium.connectOverCDP('http://127.0.0.1:' + process.env.TOTONOU_TEST_DEBUG_PORT);
  try {
    await vscode.commands.executeCommand('vscode.openWith', uri, 'totonou.editor');
    const frame = await waitFor(async () => {
      for (const context of browser.contexts()) {
        for (const page of context.pages()) {
          for (const candidate of page.frames()) {
            if (await candidate.locator('[data-root=true]').filter({hasText:'BeforeWebview'}).isVisible().catch(() => false)) return candidate;
          }
        }
      }
    }, 'VS CodeのWebviewにマップが表示されません。');
    await verifyTheme(frame);
    const root = frame.locator('[data-root=true]');
    await root.dblclick({timeout:10000});
    await frame.getByLabel('項目名', {exact:true}).fill('AfterWebview', {timeout:10000});
    await frame.getByLabel('項目名', {exact:true}).press('F2', {timeout:10000});
    await root.filter({hasText:'AfterWebview'}).waitFor({timeout:10000});
    await frame.getByRole('button', {name:'保存', exact:true}).click({timeout:10000});
    await waitFor(async () => {
      // VS Code may truncate the file before writing the new JSON. Wait for save completion.
      const document = vscode.workspace.textDocuments.find(item => item.uri.toString() === uri.toString());
      if (!document || document.isDirty || !document.getText().includes('AfterWebview')) return false;
      const text = Buffer.from(await vscode.workspace.fs.readFile(uri)).toString();
      return JSON.parse(text).title === 'AfterWebview';
    }, 'Webviewの保存がファイルに反映されません。');
    await vscode.commands.executeCommand('undo');
    await root.filter({hasText:'BeforeWebview'}).waitFor({timeout:10000});
    await vscode.commands.executeCommand('redo');
    await root.filter({hasText:'AfterWebview'}).waitFor({timeout:10000});
    console.log('PASS actual VS Code Webview map edit, save, undo and redo');
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
    await vscode.commands.executeCommand('totonou.newDocument');
    await waitFor(async () => {
      for (const page of browser.contexts().flatMap(context => context.pages())) {
        for (const candidate of page.frames()) {
          if (await candidate.locator('[data-root=true]').filter({hasText:'無題'}).isVisible().catch(() => false)) return true;
        }
      }
    }, '新規文書がマップで開きません。');
    assert.equal(vscode.window.tabGroups.activeTabGroup.activeTab.input.uri.scheme, 'untitled');
    console.log('PASS untitled map displayed');
  } finally {
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
    await browser.close();
  }
}

/** @brief Integration test entry point. */
async function run(){
  const root=vscode.workspace.workspaceFolders[0].uri;
  const extension=vscode.extensions.getExtension('chuta2323.totonou-editor');
  assert.ok(extension);
  await extension.activate();
  assert.ok((await vscode.commands.getCommands()).includes('totonou.newDocument'));
  const {replaceDocument} = require('../extension/extension.cjs');
  const cases=[
    ['fixture.json','{"schemaVersion":1,"titleHeading":true,"title":"before","roots":[],"crossLinks":[]}','{"schemaVersion":1,"titleHeading":true,"title":"after","roots":[],"crossLinks":[]}'],
    ['fixture.md','# before\n- item\n','# after\n- item\n']
  ];
  for(const [name,before,after] of cases){
    const uri=vscode.Uri.joinPath(root,name);
    await vscode.workspace.fs.writeFile(uri,Buffer.from(before));
    const document=await vscode.workspace.openTextDocument(uri);
    await vscode.commands.executeCommand('vscode.openWith',uri,'totonou.editor');
    const revision=document.version;
    await replaceDocument(document,revision,after);
    assert.equal(document.getText(),after);
    assert.equal(document.isDirty,true);
    await assert.rejects(()=>replaceDocument(document,revision,before));
    await vscode.commands.executeCommand('undo');
    assert.equal(document.getText(),before,'standard undo');
    await vscode.commands.executeCommand('redo');
    assert.equal(document.getText(),after,'standard redo');
    await vscode.commands.executeCommand('workbench.action.files.save');
    assert.equal(Buffer.from(await vscode.workspace.fs.readFile(uri)).toString(),after,'standard save');
    assert.equal(document.isDirty,false);
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    console.log('PASS VS Code custom editor '+name+' edit/undo/redo/save');
  }
  await verifyWebview(root);
}
module.exports={run};
