/** @file @brief VS Code text-document adapter; one WorkspaceEdit per logical edit. */
import * as vscode from 'vscode';
import * as fs from 'node:fs/promises';
import * as crypto from 'node:crypto';

/** @brief Apply exactly one workspace text edit at the expected version.
 * @param [in] document VS Code TextDocument
 * @param [in] version Expected version
 * @param [in] text Replacement text */
export async function replaceDocument(document: vscode.TextDocument, version: number, text: unknown) {
  if(document.version!==version||typeof text!=='string'||text.length>24_000_000)throw Error('文書が更新されたか、サイズが上限を超えています。再操作してください。');
  if(text===document.getText())return;
  const edit=new vscode.WorkspaceEdit();
  const original = document.getText();
  let start = 0;
  let suffix = 0;
  while (start < original.length && start < text.length && original[start] === text[start]) start++;
  while (suffix < original.length - start && suffix < text.length - start &&
      original[original.length - suffix - 1] === text[text.length - suffix - 1]) suffix++;

  // TextDocument offsets cannot address the interior of a CRLF line ending.
  if (original[start - 1] === '\r' && original[start] === '\n') start--;
  const end = original.length - suffix;
  if (original[end - 1] === '\r' && original[end] === '\n') suffix--;
  const range = new vscode.Range(document.positionAt(start), document.positionAt(original.length - suffix));
  edit.replace(document.uri, range, text.slice(start, text.length - suffix));
  if(!await vscode.workspace.applyEdit(edit))throw Error('変更を反映できませんでした。');
}

/** @brief Register a shared webview editor.
 * @param [in] context Extension context */
export function activate(context: vscode.ExtensionContext) {
  const provider: vscode.CustomTextEditorProvider = {
    async resolveCustomTextEditor(document,panel) {
      const dist=vscode.Uri.joinPath(context.extensionUri,'dist');
      panel.webview.options={enableScripts:true,localResourceRoots:[dist]};
      const nonce=crypto.randomBytes(18).toString('base64');
      const format=/\.md$/i.test(document.uri.path)?'markdown':'json';
      /** @brief Send the authoritative text and version.
       * @param [in] error Optional error */
      function publish(error?: string, requestId?: number) {
        return panel.webview.postMessage({type:'document',text:document.getText(),version:document.version,format,name:document.fileName,dirty:document.isDirty,error,requestId});
      }
      let pending = Promise.resolve();
      let applying = false;
      let disposed = false;
      const change=vscode.workspace.onDidChangeTextDocument(event=>{if(event.document===document&&!applying)void publish();});
      const save=vscode.workspace.onDidSaveTextDocument(saved=>{if(saved===document)void publish();});
      const receive = panel.webview.onDidReceiveMessage(message => {
        pending = pending.then(async () => {
          if (disposed) return;
          applying = true;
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
          await publish(undefined, message.requestId);
          } catch (error) {
            await publish(String(error), message.requestId);
          } finally {
            applying = false;
          }
        }).catch(error => console.error(error));
      });
      panel.onDidDispose(() => {
        disposed = true;
        change.dispose();
        save.dispose();
        receive.dispose();
      });
      const html=await fs.readFile(vscode.Uri.joinPath(dist,'index.html').fsPath,'utf8');
      const csp=`default-src 'none'; script-src 'nonce-${nonce}' ${panel.webview.cspSource}; style-src ${panel.webview.cspSource} 'unsafe-inline'; img-src ${panel.webview.cspSource} data:; font-src ${panel.webview.cspSource};`;
      panel.webview.html=html.replace(/<link[^>]*rel="manifest"[^>]*>/g,'').replace('<head>',`<head><meta http-equiv="Content-Security-Policy" content="${csp}">`).replace(/(src|href)="\.\/([^"]+)"/g,(_,attr,path)=>`${attr}="${panel.webview.asWebviewUri(vscode.Uri.joinPath(dist,path))}"`).replace(/<script /g,`<script nonce="${nonce}" `);
    }
  };
  context.subscriptions.push(vscode.window.registerCustomEditorProvider('totonou.editor',provider,{supportsMultipleEditorsPerDocument:true}));
}
