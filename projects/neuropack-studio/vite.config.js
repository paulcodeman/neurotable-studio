// SPDX-License-Identifier: GPL-3.0-or-later
import {defineConfig} from 'vite';

export default defineConfig({
  base: './', worker: {format: 'es'}, build: {target: 'es2022'},
  optimizeDeps: {
    include: ['@tensorflow/tfjs', '@tensorflow/tfjs-backend-webgpu'],
    // Their WASM loaders resolve binaries next to the shipped JS; prebundling
    // into .vite/deps would relocate the JS away from those binaries in dev.
    exclude: ['brotli-wasm', '@bokuweb/zstd-wasm']
  }
});
