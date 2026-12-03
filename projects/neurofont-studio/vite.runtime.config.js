import {defineConfig} from 'vite';
export default defineConfig({publicDir:false,build:{outDir:'public/runtime',lib:{entry:'src/core/InferenceEngine.js',formats:['es'],fileName:()=> 'neurofont.js'},minify:'esbuild'}});
