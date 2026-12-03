import {defineConfig} from '@playwright/test';
const mode=process.env.NEUROFONT_TEST_PREVIEW==='1'?'preview':'dev';
export default defineConfig({testDir:'./tests',testMatch:'**/*.spec.js',timeout:90000,use:{baseURL:'http://127.0.0.1:4173',channel:'chromium',acceptDownloads:true},webServer:{command:`npm run ${mode} -- --host 127.0.0.1 --port 4173 --strictPort`,url:'http://127.0.0.1:4173',timeout:90000}});
