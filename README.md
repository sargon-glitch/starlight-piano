# 暮色钢琴 · Starlight Piano

把钢琴谱或独奏录音做成带声音的 MP4。上方五线谱逐音点亮，中间是晚霞中的城市与偶尔划过的流星，下方的半透明双手在琴键上演奏。左手为暖金色，右手为淡紫色。天空保持空景，全程无舞者。

![暮色来信演奏截帧](examples/preview.jpg)

**[观看 18.5 秒原创示例《暮色来信》](examples/dusk.mp4)**　·　[MusicXML](examples/dusk.musicxml)　·　[MIDI](examples/dusk.mid)　·　[输入文件](examples/dusk.json)

## 当作 Skill 使用

将整个 `starlight-piano` 文件夹放入支持 Agent Skills 的客户端。以 Codex 为例，用户目录为 `~/.agents/skills/starlight-piano/`，该目录下一层应能直接看到 `SKILL.md`。也可把这个文件夹放在项目根目录的 `.agents/skills/` 下。重新载入技能后，附上音乐或谱子并说明需求。

> 用 $starlight-piano 把这份钢琴谱做成 1080p 视频。上方琴谱，中间保留夜景和流星，下方双手演奏，先给我看前 6 秒。

> 用 $starlight-piano 把这段钢琴录音转成可编辑的谱子，保留原声，做成无舞者的视频。请同时给我 MusicXML 和 MIDI。

## 安装和直接运行

在 Skill 文件夹内执行。建议使用 Python 3.11 或 3.12、Node.js 20 或更高版本、npm、FFmpeg 与 ffprobe（需支持 libx264 和 AAC）。CairoSVG 需要系统的 Cairo 库。建议安装 FluidSynth 共享库及支持原声钢琴的 GM 音色库。没有音色库时会自动使用较简单的合成音色，并在日志中注明。录音模式不需要音色库。

常见 Debian 或 Ubuntu 系统包包括 `ffmpeg`、`libcairo2`、`libfluidsynth3`、`timgm6mb-soundfont` 和 `poppler-utils`。macOS 可用 Homebrew 安装 `ffmpeg cairo fluidsynth poppler node`。Poppler 仅用于 PDF 分页。转录模型内置，安装完成后可在本地离线处理。

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
npm ci --ignore-scripts --no-audit --no-fund
python scripts/render.py examples/dusk.json --out out/demo
```

运行结果在 `out/demo/piano.mp4`。新任务请选择新目录，避免覆盖之前的版本。可在 `--sf2` 后指定本地 GM 音色库，或设置环境变量 `PIANO_SF2`。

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
| `--size 720` 或 `1080` | 1280 × 720，也可选 1920 × 1080 |
| `--fps` | 每秒 30 帧，另支持 24、25、50、60 |
| `--meteors normal` | 偶尔出现，也可选 `sparse` 或 `off` |
| `--bpm` | 采用谱内速度或估算录音速度，传入数值会覆盖变速 |
| `--grid 4` | 一个四分音符分成 4 份用于谱面简化。三连音可改为 3 或 6 |
| `--split 60` | 仅在指定时强制中央 C 起分到右手 |
| `--threshold 0.70` | 调高可减少录音中误检的音，调低可找回部分轻音 |
| `--recording` | 给已对齐的谱或 MIDI 指定原声。不会自动消除前奏或对齐速度差异 |
| `--prepare-only` | 保存转谱和时间线，跳过视频编码 |
| `--force` | 允许覆盖同一输出目录的同名产物 |

每次生成 `score.musicxml`、`performance.mid`、`timeline.json` 和分行谱面 `line-*.png`。完整渲染另有 `piano.mp4`。时间线记录音符起止秒数、手别、推算指法和检查提示。给每首曲子重新计算键盘取景、按键、手指位置和谱行，从头生成画面。

## 适用范围

- 面向 88 键钢琴。手型为程序绘制的半透明动画，按音高和跨度估算指法。按键、声音和手腕都在同一时间线上，遇到大跳时提前抬手。快速交叉、超大和弦与同手六音以上可能出现简化，适合观看与跟谱，不宜当作老师核定的指法。
- MIDI 和录音的谱面会量化节奏，同一手同一时刻的音组合成和弦，复杂复调会简化。原 MIDI 的发声时刻独立保留。录音推断只有一个参考速度，变速曲优先用 MusicXML 或带速度图的 MIDI。
- 录音转谱使用随包提供的 [Spotify Basic Pitch](https://github.com/spotify/basic-pitch) 0.4.0 ONNX 模型。模型文件取自官方 Python wheel 的 `basic_pitch/saved_models/icassp_2022/nmp.onnx`，未修改。见 [Apache 2.0 许可](assets/BASIC-PITCH-LICENSE.txt) 和 [声明](assets/BASIC-PITCH-NOTICE.txt)。不含用户提供的视频、音轨、曲谱或第三方音色库。

## 测试

```bash
VIDEO_TEST=1 python -m unittest discover -s tests -v
```

测试覆盖小节校验、MIDI 变速及踏板、单轨分手、MusicXML 与 MXL、音符位置、手指落点、扫描件分页、音频识别与实际 MP4 编码。
