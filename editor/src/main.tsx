/** @file @brief Shared browser and VS Code entry point. */
import {createRoot} from 'react-dom/client';
import {App} from './App.tsx';
import {browserPlatform} from './platform/browser.ts';
import {vscodePlatform} from './platform/vscode.ts';
import './styles/theme.css';

const isWebview=typeof (window as unknown as {acquireVsCodeApi?:unknown}).acquireVsCodeApi==='function';
const platform=isWebview?vscodePlatform():browserPlatform();
createRoot(document.getElementById('root')!).render(<App platform={platform}/>);
if (!isWebview && import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register(new URL('./sw.js', document.baseURI).href).catch(error=>console.error('Offline registration failed',error));
}
