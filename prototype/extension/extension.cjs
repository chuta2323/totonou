/** @file @brief VS Code text-document adapter; one WorkspaceEdit per logical edit. */
const vscode = require('vscode');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');

/** @brief Apply exactly one workspace text edit at the expected version.
 * @param [in] document VS Code TextDocument
 * @param [in] version Expected version
 * @param [in] text Replacement text */
async function replaceDocument(document,version,text) {
  if(document.version!==version||typeof text!=='string'||text.length>24_000_000)throw Error('文書が更新されたか、サイズが上限を超えています。再操作してください。');
  if(text===document.getText())return;
  const edit=new vscode.WorkspaceEdit();
  const range=new vscode.Range(document.positionAt(0),document.positionAt(document.getText().length));
  edit.replace(document.uri,range,text);
  if(!await vscode.workspace.applyEdit(edit))throw Error('変更を反映できませんでした。');
}

/** @brief Register a shared webview editor.
 * @param [in] context Extension context */
function activate(context) {
  const provider={
    async resolveCustomTextEditor(document,panel) {
      const dist=vscode.Uri.joinPath(context.extensionUri,'dist');
      panel.webview.options={enableScripts:true,localResourceRoots:[dist]};
      const nonce=crypto.randomBytes(18).toString('base64');
      const format=/\.md$/i.test(document.uri.path)?'markdown':'json';
      /** @brief Send the authoritative text and version.
       * @param [in] error Optional error */
      function publish(error) {
        return panel.webview.postMessage({type:'document',text:document.getText(),version:document.version,format,name:document.fileName,dirty:document.isDirty,error});
      }
      let inFlight=false;
      const change=vscode.workspace.onDidChangeTextDocument(event=>{if(event.document===document&&!inFlight)void publish();});
      const save=vscode.workspace.onDidSaveTextDocument(saved=>{if(saved===document)void publish();});
      const receive=panel.webview.onDidReceiveMessage(async message=>{
        if(inFlight)return;
        inFlight=true;
        try {
          if(message.type==='ready'){await publish();return;}
          if(message.type==='edit'){
            await replaceDocument(document,message.version,message.text);
          } else if(message.type==='save'){
            if(!await document.save())throw Error('保存できませんでした。');
          } else if(message.type==='undo'||message.type==='redo'){
            if(!panel.active)throw Error('対象エディターがアクティブではありません。');
            await vscode.commands.executeCommand(message.type);
          }
          await publish();
        } catch(error){await publish(String(error));}
        finally{inFlight=false;}
      });
      panel.onDidDispose(()=>{change.dispose();save.dispose();receive.dispose();});
      const html=await fs.readFile(vscode.Uri.joinPath(dist,'index.html').fsPath,'utf8');
      const csp=`default-src 'none'; script-src 'nonce-${nonce}' ${panel.webview.cspSource}; style-src ${panel.webview.cspSource} 'unsafe-inline'; img-src ${panel.webview.cspSource} data:; font-src ${panel.webview.cspSource};`;
      panel.webview.html=html.replace(/<link[^>]*rel="manifest"[^>]*>/g,'').replace('<head>',`<head><meta http-equiv="Content-Security-Policy" content="${csp}">`).replace(/(src|href)="\.\/([^"]+)"/g,(_,attr,path)=>`${attr}="${panel.webview.asWebviewUri(vscode.Uri.joinPath(dist,path))}"`).replace(/<script /g,`<script nonce="${nonce}" `);
    }
  };
  context.subscriptions.push(vscode.window.registerCustomEditorProvider('totonou.phase1',provider,{supportsMultipleEditorsPerDocument:true}));
}
module.exports={activate,replaceDocument};