// SPDX-License-Identifier: GPL-3.0-or-later
import {defineConfig} from 'vite';

export default defineConfig({base: './', publicDir: false, build: {
  target: 'es2022', outDir: 'dist/runtime', assetsInlineLimit: 0,
  rollupOptions: {input: 'src/runtime/NeuroPack.js', preserveEntrySignatures: 'strict',
    output: {entryFileNames: 'neuropack.js', chunkFileNames: '[name]-[hash].js'}}
}});
