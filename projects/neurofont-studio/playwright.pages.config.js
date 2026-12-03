import {defineConfig} from '@playwright/test';
import config from './playwright.config.js';

// Emulate a GitHub Pages project site while serving the unmodified, relative-base build.
const prefix='/neurofont-studio/';
const url=`http://127.0.0.1:4173${prefix}`;
export default defineConfig({
  ...config,
  use:{...config.use,baseURL:url},
  webServer:{...config.webServer,url,command:`npm run preview -- --host 127.0.0.1 --port 4173 --strictPort --base ${prefix}`},
});
