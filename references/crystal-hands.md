# 水晶手与动作验收

## 换曲流程

每次从新曲的音符重算动作。沿用 `--hands crystal` 即可固定掌形、指节轮廓、手腕比例、暖橙与淡紫键光。使用 `--view floating` 生成上方的悬浮谱，用 `--fps 60` 获得较密的运动采样。只有原曲音频时，先用主流程转谱，复核音符和分手。

```bash
python scripts/render.py piece.musicxml --hands crystal --view floating --fps 60 --size 1080 --out out/song
node scripts/check-hands.js out/song/timeline.json
```

有独奏录音时加上 `--recording take.wav --align`。如果素材另附与双谱表 MusicXML 一一对应的逐音时间表，就用下列命令。选段的开始位置和长度以秒为单位。把示意文件名、时间和输出目录换成本次输入。

```bash
python scripts/render.py piece.musicxml --recording take.mp3 --note-times note_real_times.json --start 152.8 --seconds 10 --view floating --hands crystal --fps 60 --size 1080 --out out/check
node scripts/check-hands.js out/check/timeline.json
```

时间表是包含 `notes` 数组的 JSON。每个音提供 `measure` 小节号、`staff` 谱表号（上 1 下 2）、`midi` 音高、`onset` 起音秒、`offset` 结束秒和可选的 `vel` 力度。时间从原录音开头算起。相同小节内同一谱表、同一音高按先后配对，连音按合并后的音符数。与谱面不符时要查明哪一稿对应录音。没有时间表时直接走乐谱、MIDI 或独奏音频流程。

选段时保留前后的谱面和动作准备时间。MP4 只输出指定区间，MusicXML 和 MIDI 仍保留整曲。时间轴中的起音、检查报告里的时间都是原曲秒数。查看样片时要减去 `timeline.json` 中的 `start`。

## 核对动作

1. 查看 `attacks` 与 `missing`。前者统计区间内的音符起音数，和弦按音分别计数。后者记录没能分配手指或触键时被占用的音。检查 `issues` 提示处的左右手分配、延音和跨手。单手同刻六音或更大跨度可能需要人工调整。
2. `contactFramesByFinger` 是逐帧按手指累计的接触数。核对 `maxProjectedKeyErrorPx`，它衡量指尖端点与琴键中线的横向距离，单位是 1280 × 720 画面上的逻辑像素。检查覆盖黑键和白键的落点范围。不能据此推断真实三维指尖误差或演奏者的原指法。
3. `thumbProximityFrames` 统计两个拇指末端投影重叠的帧数。回看拇指接近、连续重复和弦、黑键八度、最高移腕速度 `peakTime` 前后各半秒。确认按住时指尖留在键上，换位时手指先抬起，拇指不会穿过对方手掌。重看首尾和谱表过渡。
4. 执行 `ffprobe -v error -show_entries stream=codec_name,duration,nb_frames,r_frame_rate -of json out/check/piano.mp4`，分别检查音轨和视频时长。

## 模型与边界

- `scripts/fingering.py` 从音域、和弦和前后音推算手指与手腕的舒适位置。1 为拇指，5 为小指。
- `scripts/crystal-pose.js` 在各指可及范围内规划手腕路径。连续同向移腕在途经音符时共享速度，换向时收速。独立处理重复敲击、预备、触键、避让和松键。手指松开后，录音的踏板余音可以继续。
- `scripts/crystal.js` 将弯曲的手指和掌腕曲面写进深度图，根据表面法线采样下方琴键，叠加边缘反光和触键光。采用固定机位和屏幕空间折射，无需手部素材、显卡或外部三维手模。
- 手型是演示用的程序模型。参考演奏视频里的真实动作、特定指法和遮挡关系无法由琴谱唯一还原。需要保留同一次演奏的原手部画面时，改用 `--keyboard-crop`，并省略 `--hands`。
