/** @file @brief Browser checks against the static build. */
import {fileURLToPath} from 'node:url';
import {defineConfig} from '@playwright/test';
export default defineConfig({testDir:'.',testMatch:'browser.spec.mjs',use:{launchOptions:{executablePath:process.env.TOTONOU_CHROMIUM},baseURL:'http://127.0.0.1:4173'},webServer:{cwd:fileURLToPath(new URL('..',import.meta.url)),command:'node tests/server.mjs',url:'http://127.0.0.1:4173/one/',reuseExistingServer:false},reporter:'list',timeout:60000});
