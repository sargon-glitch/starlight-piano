# 暮色钢琴 · Starlight Piano

[下载 v1.8.0](https://github.com/sargon-glitch/starlight-piano/archive/refs/tags/v1.8.0.zip) · [智能体使用说明](SKILL.md) · [English quick start](#english-quick-start) · [MIT](LICENSE)

把钢琴谱或独奏录音做成带声音的 MP4。上方五线谱逐音点亮，中间是晚霞中的城市与偶尔划过的流星，下方的水晶手按新曲谱演奏。左手反射暖橙键光，右手反射淡紫键光。天空保持空景，全程无舞者。

![暮色来信悬浮跟谱截帧](examples/floating.jpg)

**1.7 水晶手** 固定双手共 28 节指骨的长度。虎口和拇指根部共用连续的曲面，反光从掌缘延伸到拇指侧面。按黑键五度时拇指轻轻内收，弹八度时随手掌打开。换位前手腕抬起，带动手掌移向下一组键。镜头轻微跟拍，触键的指尖亮起细电光。

**1.8 真实手掌比例** 每根手指相对掌心都有按真人手掌比例设定的左右可及范围，拇指一侧伸得更远，小指一侧较短。按住的键超出范围时，整只手掌以最小幅度平移过去，不再把指节从掌心里拉出来。两次触键间隔不到 0.3 秒的快速大跳按直线移掌，较长的间隔先回到放松位置再移向下一组键，转折处做短暂平滑。`scripts/check-hands.js` 新增掌骨长度检查，报告中的 `metacarpal.maxLength` 应低于 1.25。

**如何选择手指**　两手都用 1 至 5 表示拇指到小指。左手连续弹同一组五度双音时，通常优先用小指和拇指。如果拇指需要按住更高的音，可以改用小指和食指。双谱表 MusicXML 中能明确对应到每个音的指号优先，其他位置由程序结合前后音推算。

可用 `--strip` 快速检查移腕前后或指定时间的三帧手势。也可直接看《暮色来信》的 [60 帧悬浮跟谱版](examples/floating.mp4) 和 [旧版简化手型](examples/dusk.mp4)。[手势参数、逐音时间表和检查方法](references/crystal-hands.md)

**原创示例文件**　·　[MusicXML](examples/dusk.musicxml)　·　[MIDI](examples/dusk.mid)　·　[输入文件](examples/dusk.json)

## 当作 Skill 使用

支持 Agent Skills 且能执行本地命令的智能体可以加载本项目。复制下面这段话给智能体即可开始。

> 请从 https://github.com/sargon-glitch/starlight-piano 获取 v1.8.0，阅读 README.md 和 SKILL.md，在独立环境安装依赖。用 examples/dusk.musicxml 渲染前 6 秒的水晶手悬浮跟谱视频，运行 scripts/check-hands.js 检查触键，返回 MP4、MIDI 和 MusicXML。

下载 ZIP 后，将解压出的顶层目录改名为 `starlight-piano`。使用 Git 时可以直接运行以下命令。

```bash
git clone --depth 1 --branch v1.8.0 https://github.com/sargon-glitch/starlight-piano.git
cd starlight-piano
```

将整个 `starlight-piano` 文件夹放入支持 Agent Skills 的客户端。以 Codex 为例，用户目录为 `~/.agents/skills/starlight-piano/`，该目录下一层应能直接看到 `SKILL.md`。也可把这个文件夹放在项目根目录的 `.agents/skills/` 下。重新载入技能后，附上音乐或谱子并说明需求。

> 用 $starlight-piano 把这份钢琴谱做成 1080p 视频。上方琴谱，中间保留夜景和流星，下方双手演奏，先给我看前 6 秒。

> 用 $starlight-piano 把这段钢琴录音转成可编辑的谱子，保留原声，做成无舞者的视频。请同时给我 MusicXML 和 MIDI。

> 用 $starlight-piano 把这份乐谱对齐到我的演奏录音。保留原声，做成悬浮跟谱版，告诉我哪些音需要核对。

## 安装和直接运行

在 Skill 文件夹内执行。建议使用 Python 3.11 或 3.12、Node.js 20 或更高版本、npm、FFmpeg 与 ffprobe（需支持 libx264 和 AAC）。CairoSVG 需要系统的 Cairo 库。建议安装 FluidSynth 共享库及支持原声钢琴的 GM 音色库。没有音色库时会自动使用较简单的合成音色，并在日志中注明。录音模式不需要音色库。

常见 Debian 或 Ubuntu 系统包包括 `ffmpeg`、`libcairo2`、`libfluidsynth3`、`timgm6mb-soundfont` 和 `poppler-utils`。macOS 可用 Homebrew 安装 `ffmpeg cairo fluidsynth poppler node`。Poppler 仅用于 PDF 分页。轻量转录模型已内置。可选的独奏钢琴模型另行下载一次，之后可以本地离线处理。

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
npm ci --ignore-scripts --no-audit --no-fund
python scripts/render.py examples/dusk.json --out out/demo
```

运行结果在 `out/demo/piano.mp4`。新任务请选择新目录，避免覆盖之前的版本。可在 `--sf2` 后指定本地 GM 音色库，或设置环境变量 `PIANO_SF2`。

## 悬浮跟谱与原声对齐

```bash
# 用内置原创示例直接生成悬浮跟谱版
python scripts/render.py examples/dusk.musicxml --hands crystal --view floating --fps 60 --out out/floating
node scripts/check-hands.js out/floating/timeline.json --strip out/floating/hands.png

# 有谱也有对应录音，双手按录音中的演奏速度跟随
python scripts/render.py piece.musicxml --recording take.wav --align --view floating --out out/take

# 只有钢琴音频时，可一次性安装专用转录模型，约 154 MB
python scripts/fetch_model.py
python scripts/render.py solo.wav --engine piano --view floating --out out/solo
```

[模型下载、复核与对齐说明](references/piano-model.md)　·　[同曲测试记录](references/checks.md)

## 在悬浮跟谱下保留一段已有的演奏画面

原视频中已有满意的手型、光影和琴键时，可把演奏区域和原音一起保留。上方继续生成琴谱和夜景。下方素材按视频帧时间取样。片中演奏必须和录音对应。仅有琴谱或音频时，仍由程序根据音符生成双手。

```bash
# 已有和乐谱对应的演奏视频
python scripts/render.py piece.musicxml --recording take.mp4 --align --view floating --keyboard-crop 0:250:1024:302 --keyboard-tilt 14 --out out/keep

# 只有演奏视频时，直接识别该视频音轨，同时保留其中的双手
python scripts/render.py take.mp4 --view floating --keyboard-crop 0:250:1024:302 --keyboard-tilt 14 --out out/transcribe
```

- `--keyboard-crop X:Y:W:H` 指定校正后的左上角横坐标、纵坐标、宽度与高度，单位为源视频像素。使用偶数。示例参数适用于特定 1024 × 576 参考画面，其他素材需重新量取。下方区域占画面高度的 276/720，宽高会适配这一窗口。先检查手指和键宽比例。
- `--keyboard-tilt 14` 从左侧向下取样 14 像素，右侧向上 14 像素，适合右高左低 28 像素的键盘。水平画面省略该参数。仅适合机位稳定的视频。
- 使用原片时检查开头、中间和尾奏。时间轴的 `keyboardSource` 会记录裁切位置及源尺寸，不写原片路径或虚构指法。渲染时仅从提供音频的这一个视频中取键盘画面。安装包未附带任何用户的演奏视频。

## 可用输入

| 输入 | 操作 | 需要检查的地方 |
|---|---|---|
| 双谱表 MusicXML、MXL | 直接渲染 | 优先保留原有的声部与节奏，复杂反复、装饰音、踏板需复核 |
| MIDI | 保留原演奏的起止时间与速度变化，另排双谱表 | 多轨混合、跨手与分手边界 |
| WAV、MP3、FLAC、M4A、视频音轨等 | 本地转录和排谱，成片使用录音 | 原声重新编码为 AAC。转谱结果为草稿，泛音、踏板与录音中的其他乐器可能引入错音 |
| 谱图、扫描 PDF | 先按 [识谱指南](references/score-entry.md) 读取，再渲染 | 需要视觉助手校对，或另装 Audiveris 生成 MXL。仅运行分页脚本不会识别音符 |
| 规则小节 JSON | 参照 [样例](examples/dusk.json) | 每手每小节的拍数要完整 |

## 常用命令

```bash
# 先看前六秒，再导出全曲
python scripts/render.py examples/dusk.mid --out out/preview --seconds 6
python scripts/render.py examples/dusk.musicxml --out out/full --size 1080 --meteors sparse

# 录音直接生成视频和转谱草稿
python scripts/render.py solo.wav --out out/listen

# 只转谱。校正 MIDI 后把它配回原录音
python scripts/render.py solo.wav --bpm 108 --out out/draft --prepare-only
python scripts/render.py corrected.mid --recording solo.wav --out out/reviewed

# 先把扫描谱分页，交给视觉助手识读
python scripts/read_sheet.py sheet.pdf --out out/pages
# 已安装 Audiveris 时可改用以下命令
python scripts/read_sheet.py sheet.pdf --out out/omr --audiveris
```

| 选项 | 默认行为 |
|---|---|
| `--hands crystal` 或 `simple` | 默认生成水晶手，保留旧简化手型选项。使用原视频裁切时省略该参数 |
| `--steady-camera` | 固定琴键区镜头，保留腕部动作。仅适用于水晶手 |
| `--no-current` | 关闭指尖电流，保留键光和手指反光。仅适用于水晶手 |
| `--start 12.5 --seconds 10` | 从第 12.5 秒预览 10 秒，保留前后乐谱。时间轴和 MIDI、MusicXML 使用原曲时间与范围 |
| `--note-times file.json` | 以双谱表 MusicXML、逐音时间表和对应的 `--recording` 驱动手指，替代自动对齐 |
| `--view classic` 或 `floating` | 命令行默认分行显示，Skill 默认选用连续滚动的悬浮版，分色光轨连接同一只手的音 |
| `--align` | 与 `--recording` 合用，按匹配到的音符自动跟随变速与开头留白 |
| `--engine auto` | 优先用已安装的钢琴模型，未安装时用内置模型。可固定 `basic` 或 `piano` |
| `--piano-model` | 指定已校验的本地专用权重路径 |
| `--include-pedal` | 将预测的踏板写入 MIDI，默认仅提供候选 JSON，保留原 MIDI 的 CC64 |
| `--fifths` | 为重新排版的谱子指定调号，降号用负数 |
| `--size 720` 或 `1080` | 1280 × 720，也可选 1920 × 1080 |
| `--fps` | 命令行默认每秒 30 帧，另支持 24、25、50、60。Skill 生成水晶手时选用 60 帧 |
| `--meteors normal` | 偶尔出现，也可选 `sparse` 或 `off` |
| `--bpm` | 采用谱内速度或估算录音速度，传入数值会覆盖变速 |
| `--grid 4` | 一个四分音符分成 4 份用于谱面简化。三连音可改为 3 或 6 |
| `--split 60` | 仅在指定时强制中央 C 起分到右手 |
| `--threshold 0.70` | 调高可减少录音中误检的音，调低可找回部分轻音 |
| `--recording` | 给谱或 MIDI 指定原声。需要自动对齐时再加 `--align` |
| `--prepare-only` | 保存转谱和时间线，跳过视频编码 |
| `--force` | 允许覆盖同一输出目录的同名产物 |

悬浮模式会另外生成连续谱面的 `ribbon-*.png`，使用钢琴模型时会生成 `pedal-candidates.json`。每次生成 `score.musicxml`、`performance.mid`、`timeline.json` 和分行谱面 `line-*.png`。完整渲染另有 `piano.mp4`。时间线记录音符起止秒数、手别、采用的指法和检查提示。生成手部动作时，`finger` 是实际使用的指号，`writtenFinger` 是可读出的谱面指号。给每首曲子重新计算键盘取景、按键、手指位置和谱行，从头生成画面。

## 适用范围

- 面向 88 键钢琴。采用程序生成的曲面和屏幕空间折射，按音高和跨度推算指法。按键、声音和手腕都在同一时间线上，遇到大跳时提前抬手。快速交叉、超大和弦与同手六音以上可能出现简化，适合观看与跟谱，不宜当作老师核定的指法。
- MIDI 和录音的谱面会量化节奏，同一手同一时刻的音组合成和弦，复杂复调会简化。原 MIDI 的发声时刻独立保留。仅录音转谱时使用一个参考速度。变速曲可给出同版乐谱并使用 `--align`，或使用带速度图的 MIDI。
- 轻量模式使用随包提供的 [Spotify Basic Pitch](https://github.com/spotify/basic-pitch) 0.4.0 ONNX 模型。模型文件取自官方 Python wheel 的 `basic_pitch/saved_models/icassp_2022/nmp.onnx`，未修改。见 [Apache 2.0 许可](assets/BASIC-PITCH-LICENSE.txt) 和 [声明](assets/BASIC-PITCH-NOTICE.txt)。不含用户提供的视频、音轨、曲谱或第三方音色库。

## English quick start

Starlight Piano renders scores, MIDI and solo piano audio as a synchronized MP4 with scrolling sheet music and animated crystal hands. Agents with shell access can use the command line directly. For Agent Skills clients, install the entire folder as `starlight-piano` with [SKILL.md](SKILL.md) at its root.

Use Python 3.11 or 3.12, Node.js 20+, npm, Cairo, FFmpeg with H.264/AAC support and ffprobe. FluidSynth and a GM soundfont improve synthesized piano audio. Run these commands in the project directory on macOS or Linux.

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
npm ci --ignore-scripts --no-audit --no-fund
python scripts/render.py examples/dusk.musicxml --hands crystal --view floating --fps 60 --seconds 6 --out out/first
node scripts/check-hands.js out/first/timeline.json
```

Since 1.8 each fingertip has a human-proportioned lateral reach around the palm. When held keys fall outside it, the whole palm shifts the minimum distance instead of stretching a knuckle out of the hand. `check-hands.js` reports the palm-to-knuckle length as `metacarpal`; `maxLength` should stay below the 1.25 limit.

Open `out/first/piano.mp4`. The same directory contains `performance.mid` and `score.musicxml`. For another piece, supply a MIDI, MusicXML or solo piano recording and choose a fresh output directory. Remove `--seconds 6` to render the whole piece. Review inferred notes and fingerings before using them for instruction. Scanned pages need optical music recognition or manual transcription first.

## 许可与第三方资源 · License

本项目的原创代码、文档和《暮色来信》示例采用 [MIT 许可证](LICENSE)，允许使用、修改、分发和商用。分发副本或实质性部分时请保留版权和许可声明。第三方模型、依赖和用户导入的曲谱、音视频各自适用其原有授权。

Original code, documentation and the original Dusk examples are available under the [MIT License](LICENSE). The bundled Spotify Basic Pitch model retains its [Apache 2.0 license](assets/BASIC-PITCH-LICENSE.txt) and [NOTICE](assets/BASIC-PITCH-NOTICE.txt). Other dependencies, optional models and user media remain subject to their own terms.

## 测试

```bash
VIDEO_TEST=1 python -m unittest discover -s tests -v
# 已安装专用模型时也可一起运行模型测试
PIANO_TEST=1 VIDEO_TEST=1 python -m unittest discover -s tests -v
```

测试覆盖虎口曲面与反光、谱面指号、双手重复五度、拇指避让、逐节指骨长度、掌骨伸展、跟谱对齐、错谱拦截、滚动镜头、和弦分音、踏板候选、小节校验、MIDI 变速及踏板、单轨分手、MusicXML 与 MXL、音符位置、手指落点、扫描件分页、音频识别与实际 MP4 编码。
