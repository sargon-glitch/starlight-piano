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

## 镜头与指尖电流

默认以双手的中点和跨度调整键盘的取景。手分开时镜头稍退，靠近时缓慢推近。镜头的摇转受限，谱子和天际线不随键盘摇转。左手发出暖橙电光，右手发出浅紫电光。起音时电光沿指尖和指节传到掌背，随后衰减。延音踏板不会持续触发电光。

- 演奏示范或初学读谱时，可加 `--steady-camera` 固定机位。按键前抬腕和连续触键动作保留。
- 要减少光效时，可加 `--no-current`。琴键和指尖的颜色仍会响应力度。
- 两个选项可合用，仅适用于 `--hands crystal`。上方乐谱的滚动独立控制，分行显示用 `--view classic`。

## 核对动作

1. 查看 `attacks` 与 `missing`。前者统计区间内的音符起音数，和弦按音分别计数。后者记录没能分配手指或触键时被占用的音。检查 `issues` 提示处的左右手分配、延音和跨手。单手同刻六音或更大跨度可能需要人工调整。
2. `contactFramesByFinger` 是逐帧按手指累计的接触数。核对 `maxProjectedKeyErrorPx`，它衡量经过镜头投影后，指尖端点与对应琴键中线同一深度处的距离，单位是 1280 × 720 画面上的逻辑像素。检查黑键和白键的落点范围，确认 `clippedContactFrames` 为 0。不能据此推断真实三维指尖误差或演奏者的原指法。
3. `thumbProximityFrames` 统计两个拇指末端投影重叠的帧数。回看拇指接近、连续重复和弦、黑键八度、最高移腕速度 `peakTime` 前后各半秒。确认按住时指尖留在键上，换位时手指先抬起，拇指不会穿过对方手掌。重看首尾和谱表过渡。
4. 查看 `motion.L` 和 `motion.R`。其中 `wristRelativeYRangePx` 为腕部相对于手掌纵向收放的范围。`palmPeakAccelerationPxPerFrame2` 和 `palmJerkRmsPxPerFrame3` 分别记录掌心位置二阶差分的峰值与三阶差分的均方根。两者均在镜头变换前测量。只比较同一乐段、相同键宽和相同帧率。数值低也可能是动作过小。始终按原速复看，再慢放核对指尖落键、腕部回弹和镜头反向位置。
5. 执行 `ffprobe -v error -show_entries stream=codec_name,duration,nb_frames,r_frame_rate -of json out/check/piano.mp4`，分别检查音轨和视频时长。

## 模型与边界

- `scripts/fingering.py` 从音域、和弦和前后音推算手指与手腕的舒适位置。1 为拇指，5 为小指。
- `scripts/crystal-pose.js` 在各指可及范围内规划手腕路径。连续同向移腕在途经音符时共享速度，换向时收速。独立处理重复敲击、预备、触键、避让和松键。手指松开后，录音的踏板余音可以继续。
- `scripts/phrasing.js` 读取前后乐句，按音符力度、间隔和指位规划预备、落腕、回收。和弦共享一次重心转移。对手掌轨迹施加三阶差分惩罚，单独计算腕部收放和转向。指尖在最后一步落到琴键上。
- `scripts/piano-camera.js` 把同一个镜头变换用于双手、光线和琴键。镜头的水平转角最多约 0.46°。`scripts/filaments.js` 让电光沿各指关节传递，逐帧采用确定的时间与形状。
- `scripts/crystal.js` 将弯曲的手指和掌腕曲面写进深度图，根据表面法线采样下方琴键，叠加边缘反光和触键光。快速移动的手在单帧内按对称时间点取三个姿势，限制曝光宽度。以当前帧的起音时刻计算亮度，避免提前闪光。采用屏幕空间折射，无需手部素材、显卡或外部三维手模。
- 手型是演示用的程序模型。参考演奏视频里的真实动作、特定指法和遮挡关系无法由琴谱唯一还原。需要保留同一次演奏的原手部画面时，改用 `--keyboard-crop`，并省略 `--hands`。

## 动作设计所参考的研究

- [Furuya 等，2010](https://doi.org/10.1186/1471-2202-11-82) 研究了不同触键方式下手指和上肢多个关节的配合。[Verdugo 等](https://doi.org/10.1080/00222895.2021.1962237) 分析了专业演奏者在特定断奏动作里发力和回收的顺序。本工具据此分别处理手指、手掌和腕部，时间参数由样片调试确定。
- [Flash 与 Hogan，1985](https://www.jneurosci.org/content/5/7/1688) 用最小急动度模型研究手臂运动。本工具在固定采样率下求解带三阶差分惩罚的曲线，兼顾轨迹连贯性和目标位置。
- [PianoMotion10M](https://github.com/agnJason/PianoMotion10M) 与 [Tipiano 预印本](https://arxiv.org/abs/2604.09692) 提供钢琴手部动作生成的研究背景。当前实现使用程序规划，无需下载这些项目的动作数据和模型权重。

## 检查实现

在 Skill 根目录执行 `python -m unittest discover -s tests -p 'test_crystal.py' -v`。内置测试包含黑键八度复奏、时间表映射、腕部活动范围、按键出画、指尖电光开关、改变帧率和跳转回放。使用 `node scripts/check-hands.js out/song/timeline.json` 检查自己的曲子。两个命令分别检查实现和具体演奏。
