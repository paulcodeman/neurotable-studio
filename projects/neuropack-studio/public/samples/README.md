<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
# Синтетические медиа

`tone.mp3` — сигнал 440 Гц, `pattern.mp4` — синтетические цветовые полосы.
Байты сгенерированы FFmpeg (`sine` и `testsrc2`), без исходных аудио- и видеозаписей.

```sh
ffmpeg -f lavfi -i sine=frequency=440:sample_rate=22050 -t 0.25 -codec:a libmp3lame -b:a 32k -map_metadata -1 tone.mp3
ffmpeg -f lavfi -i testsrc2=size=64x64:rate=8 -t 0.5 -codec:v libx264 -pix_fmt yuv420p -movflags +faststart -map_metadata -1 pattern.mp4
```
