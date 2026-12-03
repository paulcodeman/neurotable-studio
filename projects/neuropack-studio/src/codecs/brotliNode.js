// SPDX-License-Identifier: GPL-3.0-or-later
import {createRequire} from 'node:module';

export default createRequire(import.meta.url)('brotli-wasm');
