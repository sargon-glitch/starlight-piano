---
name: starlight-piano
license: MIT
description: Turn a piano score, scanned sheet, MIDI, MusicXML or solo-piano recording into an MP4 with synchronized grand staff, a clear twilight skyline with occasional meteors, and score-driven articulated crystal piano hands with warm and violet reflections. 钢琴可视化、钢琴曲演奏视频、谱子转视频、看手弹琴、保留原演奏视频里的手型、生成水晶手、自然手势、手腕律动、指尖电流、琴键跟拍、跨曲复用手型、原视频水晶手、音频转谱、钢琴扒谱、悬浮跟谱、录音对齐、星空流星钢琴，默认无舞者。
---

# 暮色钢琴

首次运行请先阅读 [README.md](README.md) 的安装说明。以下命令从包含本文件的技能目录执行。其他工作目录中的输入文件和输出目录建议用绝对路径。内置 Basic Pitch 模型遵循 [Apache 2.0 许可](assets/BASIC-PITCH-LICENSE.txt)。

将用户提供的曲子做成可播放的钢琴视频，附上可编辑的谱和 MIDI。上方五线谱跟随音符点亮，中间的晚霞城市保留空景，流星偶尔划过。下方默认用同一套透明水晶手。左手带暖橙反光，右手带淡紫反光。默认不放舞者、片头、账号名、字幕和水印。

## 跨曲复用水晶手

用户说“沿用之前的手型”“像 City 一样”“换首曲子”或只给了新谱、新音频时，默认用 `--hands crystal --view floating --fps 60`。沿用 1.7 的手型和材质。1.8 保持双手共 28 节指骨的长度，按各指可及范围提前移掌，离键后手指随掌回收。拇指侧面触键，末节顺势内收，大跨度时放开。小指外侧平滑收向手腕，拇指根部和虎口顺着掌缘展开，去掉拇指根部的环形高光，保留弧形指节、能透出键缝的掌背、窄边冷光和腕部暖色反光。按新曲的音符、手别、力度和节奏重新规划落键、腕部起落和拇指避让。曲谱和琴键共用一条时间轴。不要把别的曲子的手部画面铺到新曲子上，也不需要用户再找演奏视频。用户偏好静止读谱时用 `--view classic`，明确指定旧简化手型才用 `--hands simple`。

两手都按拇指 1、食指 2、中指 3、无名指 4、小指 5 编号。双谱表 MusicXML 中能够明确对应到音符的指号优先。未标指法时，再根据前后和弦、已按住的音和移动距离安排手指。左手重复弹单独的纯五度时可优先用 5＋1，拇指被占用时可改用 5＋2。对照 `timeline.json` 中的 `writtenFinger` 和 `finger`。部分标注、替换指法或冲突要查看 `warnings` 并提示复核。

保留随乐句起落的手腕和前臂。镜头只跟随琴键区，谱子和天际线沿用自身的运动。落键时，细电光从对应指尖向指节传递。用户要固定机位时加 `--steady-camera`，只保留键光和水晶反光时加 `--no-current`，两者可合用。两个选项仅用于生成的水晶手。

先选包含换位或和弦的 6 到 10 秒试片，可用 `--start` 取样。运行 `node scripts/check-hands.js "/path/preview/timeline.json"` 检查每帧和精确起音时刻。长片交付前对完整时间轴再查一次。

- 核对漏配指法、谱面指号冲突、指尖偏差、拇指相碰和触键出画。`attackContacts` 应等于 `attacks`，`clippedAttackContacts` 和 `clippedContactFrames` 应为 0。
- 确认 `bones.maxRelativeError` 小于 1e-9。`metacarpal.maxLength` 超过 1.20 个手模单位时，按 `metacarpal.peakFinger` 和 `metacarpal.peakTime` 复看，超过 1.25 时优先排查掌骨拉伸。极端和弦可能无法同时满足指法、落点与跨度，说明尚存的问题。
- 查看 `wideChords.examples` 和 `issues`。先对照原谱和录音核实分手、踏板、琶音和转谱误检。保留短音，不能仅凭时长、速度或跨度删音。确认需要修正的误检时，在副本上修改并说明变化。
- 在命令后加 `--strip "/path/preview/hands.png"` 可查看连续动作中的三帧。图片路径后可指定原曲秒数。优先看最快移腕的 `peakTime` 和镜头转向的 `camera.peakTime` 附近。比较两版时对齐片段、帧率和键盘范围，先看原速，再看慢放。按[水晶手与动作验收](references/crystal-hands.md)检查八度、和弦、虎口接缝、指尖滑动和重奏回弹。对照参考片时标明哪些层来自原视频，哪些层按谱生成。

### 仅在明确要求保留同一次演奏的原画面时

同一段演奏视频可以用 `--keyboard-crop` 保留整个键盘和手的区域。省略 `--hands`，使用视频原声对齐上方的谱子。仅作造型参考的视频不进入这一步。

对示例尺寸 1024 × 576、琴键右侧比左侧高 28 像素的画面，若校正后演奏区域从第 250 行开始，高 302 像素，可运行以下命令。其他视频先对照首段、中段和结尾，量取演奏区域并替换参数。参数单位和校正方向见 [安装及使用说明](README.md)。

```bash
python scripts/render.py "/path/score.musicxml" --recording "/path/performance.mp4" --align --view floating --keyboard-crop 0:250:1024:302 --keyboard-tilt 14 --size 1080 --out "/path/follow"
```

只有视频时，使用视频路径作为主输入，省去 `--recording` 和 `--align`，其余参数不变。只有乐谱或录音时，使用音符推算的双手并明确说明。原视频模式只能保留视频中已有的手和光影，不能把普通手部录像变成水晶手。

## 执行顺序

1. 找到本文件所在目录。在该目录执行下方命令，输入和输出使用绝对路径，运行前把示意路径替换为当前实际文件。首次运行按 [安装说明](README.md) 准备 Python、Node 和 FFmpeg。用户素材保存在本次任务的输出目录之外。不要把用户的文件复制进 Skill 仓库或发送给在线识谱服务。
2. 先选音符来源。若用户同时给了 MIDI、谱图和音频，优先使用与演奏对应的双轨 MIDI 或双谱表 MusicXML，用谱图核对。需要原声时检查速度、起拍和小节是否一致。音频与谱子有删节、长前奏或不同速度处理时，先对齐时间，或从原声重新转录。不要仅按总时长拉伸画面。
3. 先做短样片并检查下方的验收项。已确定效果且未要求等候的任务，继续生成完整成片。样片和成片用不同输出目录。用户只要求预览时，先交付预览。
4. 必须检查实际产物，回复中直接链接 MP4、MusicXML、MIDI。说明是原录音还是合成琴声。使用原视频时标明演奏画面来源，生成手部动画时区分原谱标注和自动推算的指法。转谱时说明哪些小节或声部需要校对。缺少依赖时优先在独立环境安装并复试，保留已有成功产物。

## 输入

### MusicXML、MXL、MIDI、已录入的 JSON

```bash
python scripts/render.py "/path/piece.musicxml" --hands crystal --view floating --fps 60 --out "/path/preview" --seconds 6
python scripts/render.py "/path/piece.musicxml" --hands crystal --view floating --fps 60 --out "/path/final" --size 1080
```

将输入路径替换为 .mid、.midi、.mxl 或 .json 即可。双谱表 MusicXML 采用上右下左，两条含音符的 MIDI 轨按音区分手。单轨输入会推算左右手。指定 `--split 60` 会强制以中央 C 为右手下限，仅在适合该曲时使用。尊重谱内速度。没有速度标记时先参考曲风与用户给出的速度，脚本默认每分钟 120 个四分音符。手动 `--bpm` 会覆盖变速。

### 同时给了乐谱和演奏录音

```bash
python scripts/render.py "/path/score.musicxml" --recording "/path/take.wav" --align --hands crystal --view floating --fps 60 --out "/path/follow"
```

如果附有逐音时间表，用 `--note-times` 替代 `--align`，详见[手势说明](references/crystal-hands.md)。没有时间表时先确认两份材料是同一调、同一段编配。使用 `--align`，保留谱面和原录音，按起音组推断时间轴。查看 `timeline.json` 内的 `alignment`，区分匹配的起音组数和独立匹配的音符数。检查 `fromScore` 中沿用乐谱的音，抽查重复段与最后一拍。匹配不足时检查漏掉的反复、移调或删节，不要强行导出。原本同步的演奏 MIDI 加原声时，直接使用 `--recording` 即可。

### 音频

钢琴独奏优先用已经安装的专用模型。需要安装时按 [模型与对齐说明](references/piano-model.md) 运行 `python scripts/fetch_model.py`，约 154 MB。默认自动选择已安装的模型，未安装时用内置 Basic Pitch。可指定 `--engine piano` 或 `--engine basic`。钢琴模型产生的踏板候选默认另存，先复核再决定是否用 `--include-pedal`。已有 MIDI 的延音踏板优先保留。报告实际使用的引擎，避免把模型推断当成核实的演奏指法或踏板。

```bash
python scripts/render.py "/path/solo.wav" --out "/path/transcription" --prepare-only
python scripts/render.py "/path/transcription/performance.mid" --recording "/path/solo.wav" --out "/path/final" --view floating --hands crystal --fps 60
```

第一步读取原声，离线推断音符、速度和分手。检查 timeline.json 的 tempo、warnings 和 line-*.png，对照开头、中间和结尾的重拍。用用户提供的速度重新分析时，例如加 `--bpm 130`。可用 `--fifths -3` 指定三个降号。误检余音时将 `--threshold` 从 0.70 提到 0.76，漏掉轻音时可试 0.58。检查结果后再选用。可编辑中间 MIDI 或换用校对好的带时间信息的 MIDI 进行第二步。原声是时间基准。若只需一次导出，直接用音频作为输入并省去 `--prepare-only`。混音、人声、混响、踏板和复杂和弦容易造成误差。无法保证还原原谱。

### 谱子照片、截图、扫描 PDF

```bash
python scripts/read_sheet.py "/path/score.pdf" --out "/path/pages"
```

读取每页图片，按系统、小节逐一识谱。若图片已在对话中清晰可读，可直接识读。按 [识谱与校对](references/score-entry.md) 录入双谱表 JSON 或 MusicXML。检查调号、八度、弱起、休止、连音与两手拍数。若已安装 Audiveris，可用 `--audiveris` 生成候选 MXL 后对照原图。无法看清的具体小节先标为待核对。不得把有疑点的音符假装成精确复原。将核对过的文件作为乐谱输入继续渲染。

## 验收

- 用 ffprobe 分别核对 H.264 视频和 AAC 音轨的帧数与时长，确认片尾没有截断。检查开头、中段、最后一个和弦及换行处。全曲的 note-on、谱面高亮、按键应在同一拍出现。
- 打开 timeline.json。谱行的 start 按秒递增。有 keyboardSource 时，核对原画面的琴键与高亮音符同拍，检查手腕、指尖、接缝和尾奏。原视频模式不写入推算指法。自动手型模式下每只手 finger 1 为拇指，5 为小指。双手交叉、超大跨度、单手六音以上的段落要复核。复杂指法是示意，不能声称与原演奏者一致。
- 确认天空无遮挡，流星只在景色层。可选 `--meteors sparse` 降低频率或 `--meteors off` 关闭。舞者留作独立创作步骤。
- 如果输出为分段试片，明确持续时间。用户要求保留原录音时避免交付重新合成的音轨。
- 手机播放沿用渲染器输出的 H.264、`yuv420p`、AAC 和 `faststart`。用 `ffprobe` 分别核对音视频时长。无需为添加色彩标记而再次压缩成片。
