/** @file @brief Exercise the real VS Code text-document adapter and standard editor commands. */
const assert=require('node:assert/strict');
const vscode=require('vscode');
const {replaceDocument}=require('../extension/extension.cjs');
/** @brief Integration test entry point. */
async function run(){
  const root=vscode.workspace.workspaceFolders[0].uri;
  const extension=vscode.extensions.getExtension('chuta2323.totonou-phase1');
  assert.ok(extension);
  await extension.activate();
  const cases=[
    ['fixture.json','{"schemaVersion":1,"titleHeading":true,"title":"before","roots":[],"crossLinks":[]}','{"schemaVersion":1,"titleHeading":true,"title":"after","roots":[],"crossLinks":[]}'],
    ['fixture.md','# before\n- item\n','# after\n- item\n']
  ];
  for(const [name,before,after] of cases){
    const uri=vscode.Uri.joinPath(root,name);
    await vscode.workspace.fs.writeFile(uri,Buffer.from(before));
    const document=await vscode.workspace.openTextDocument(uri);
    await vscode.commands.executeCommand('vscode.openWith',uri,'totonou.phase1');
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
}
module.exports={run};