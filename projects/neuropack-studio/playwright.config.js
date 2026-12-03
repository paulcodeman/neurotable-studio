// SPDX-License-Identifier: GPL-3.0-or-later
import {defineConfig} from '@playwright/test';

export default defineConfig({
  testDir: './tests', testMatch: '**/*.spec.js', timeout: 90_000, workers: 1,
  use: {browserName: 'chromium', baseURL: 'http://127.0.0.1:4173/studio/', headless: true, trace: 'retain-on-failure'},
  webServer: {command: 'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort --base /studio/', url: 'http://127.0.0.1:4173/studio/', timeout: 35_000}
});
