<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
# Сторонние компоненты NeuroPack Studio

Точные версии и транзитивные зависимости фиксируются в `package-lock.json`.
Собственный код имеет лицензию GPL-3.0-or-later. Сторонние компоненты сохраняют
свои лицензии. Apache-2.0, MIT и BSD-3-Clause совместимы с GNU GPL v3 при
сохранении их уведомлений. Production-сборка копирует тексты из установленных
пакетов в `third-party-licenses.zip`; ZIP автономного runtime содержит уведомления
о зависимостях именно этого runtime.

| Компонент | Лицензия | Назначение / исходники |
|---|---|---|
| TensorFlow.js, CPU, WebGL, WebGPU | Apache-2.0 | [TensorFlow.js](https://github.com/tensorflow/tfjs), обучение, не входит в runtime |
| `brotli-wasm` | Apache-2.0 | [httptoolkit/brotli-wasm](https://github.com/httptoolkit/brotli-wasm), включает Rust Brotli [dropbox/rust-brotli](https://github.com/dropbox/rust-brotli) (BSD-3-Clause / MIT) |
| `@bokuweb/zstd-wasm` | MIT, как объявлено в манифесте пакета | [bokuweb/zstd-wasm](https://github.com/bokuweb/zstd-wasm), WASM-обёртка, автор указан в манифесте upstream |
| Zstandard внутри WASM | BSD-3-Clause (альтернатива, предложенная upstream) | [facebook/zstd](https://github.com/facebook/zstd/blob/dev/LICENSE), лицензия ниже |
| `@noble/hashes` | MIT | [paulmillr/noble-hashes](https://github.com/paulmillr/noble-hashes), потоковый SHA-256 |
| `fflate` | MIT | [101arrowz/fflate](https://github.com/101arrowz/fflate), ZIP для сборки runtime и синтетического образца |
| Vite, Playwright | MIT, Apache-2.0 соответственно | [vitejs/vite](https://github.com/vitejs/vite), [microsoft/playwright](https://github.com/microsoft/playwright); сборка и тестирование |

Gzip использует нативные `CompressionStream` и `DecompressionStream` браузера.
FFmpeg использован только для генерации синтетических медиа; исполняемый файл и
его библиотеки не распространяются с приложением. Команды приведены в `public/samples/README.md`.
NeuroFont Studio изучен как архитектурный и визуальный референс; файлов и фрагментов
его кода в NeuroPack Studio нет, поскольку у локальной копии не найдено явного разрешения на переиспользование.

## Zstandard upstream notice

```
BSD License

For Zstandard software

Copyright (c) Meta Platforms, Inc. and affiliates. All rights reserved.

Redistribution and use in source and binary forms, with or without modification,
are permitted provided that the following conditions are met:

 * Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

 * Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

 * Neither the name Facebook, nor Meta, nor the names of its contributors may
   be used to endorse or promote products derived from this software without
   specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR
ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```
