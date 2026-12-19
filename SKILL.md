---
name: starlight-piano
description: Turn a piano score, scanned sheet, MIDI, MusicXML or solo-piano recording into an MP4 with synchronized grand staff, a clear twilight skyline with occasional meteors, and animated translucent hands on a piano. 钢琴可视化、钢琴曲演奏视频、谱子转视频、看手弹琴、保留原演奏视频里的手型、原视频水晶手、音频转谱、钢琴扒谱、悬浮跟谱、录音对齐、星空流星钢琴，默认无舞者。
---

# 暮色钢琴

将用户提供的曲子做成可播放的钢琴视频，附上可编辑的谱和 MIDI。上方五线谱跟随音符点亮，中间的晚霞城市保留空景，流星偶尔划过。下方的半透明双手随实际音高和节奏弹奏。左手暖金，右手淡紫。默认不放舞者、片头、账号名、字幕和水印。

用户希望悬浮跟谱、镜头跟随、移动谱面或音符飞行时选 `--view floating`，先看一段含换行位置的样片。该模式在同一条连续大谱表上分手连出弧形光轨。偏好静止读谱、练习跟弹或未指定外观时，保留原版分行视图 `--view classic`。

## 选择手部画面

先确认是否有用户提供的同一段钢琴演奏视频。用户希望沿用视频里的水晶手、原本的触键动作或手的橙紫色反光时，优先保留该视频的**琴键和手部整个区域**。用这段视频本身的声音对齐上方的谱子。不要叠第二套手。不要把其他曲目的按键动作移到当前曲子上。

对示例尺寸 1024 × 576、琴键右侧比左侧高 28 像素的画面，若校正后演奏区域从第 250 行开始，高 302 像素，可运行以下命令。其他视频先对照首段、中段和结尾，量取演奏区域并替换参数。参数单位和校正方向见 [安装及使用说明](README.md)。

```bash
python scripts/render.py "/path/score.musicxml" --recording "/path/performance.mp4" --align --view floating --keyboard-crop 0:250:1024:302 --keyboard-tilt 14 --size 1080 --out "/path/follow"
```

只有视频时，使用视频路径作为主输入，省去 `--recording` 和 `--align`，其余参数不变。只有乐谱或录音时，使用音符推算的双手并明确说明。原视频模式只能保留视频中已有的手和光影，不能把普通手部录像变成水晶手。

## 执行顺序

1. 找到本文件所在目录。在该目录执行下方命令，输入和输出使用绝对路径，运行前把示意路径替换为当前实际文件。首次运行按 [安装说明](README.md) 准备 Python、Node 和 FFmpeg。用户素材保存在本次任务的输出目录之外。不要把用户的文件复制进 Skill 仓库或发送给在线识谱服务。
2. 先选音符来源。若用户同时给了 MIDI、谱图和音频，优先使用与演奏对应的双轨 MIDI 或双谱表 MusicXML，用谱图核对。需要原声时检查速度、起拍和小节是否一致。音频与谱子有删节、长前奏或不同速度处理时，先对齐时间，或从原声重新转录。不要仅按总时长拉伸画面。
3. 先做短样片并检查下方的验收项。已确定效果且未要求等候的任务，继续生成完整成片。样片和成片用不同输出目录。用户只要求预览时，先交付预览。
4. 必须检查实际产物，回复中直接链接 MP4、MusicXML、MIDI。说明是原录音还是合成琴声。使用原视频时标明演奏画面来源，生成手部动画时标明指法为推算。转谱时说明哪些小节或声部需要校对。缺少依赖时优先在独立环境安装并复试，保留已有成功产物。

## 输入

### MusicXML、MXL、MIDI、已录入的 JSON

```bash
python scripts/render.py "/path/piece.musicxml" --out "/path/preview" --seconds 6
python scripts/render.py "/path/piece.musicxml" --out "/path/final" --size 1080
```

将输入路径替换为 .mid、.midi、.mxl 或 .json 即可。双谱表 MusicXML 采用上右下左，两条含音符的 MIDI 轨按音区分手。单轨输入会推算左右手。指定 `--split 60` 会强制以中央 C 为右手下限，仅在适合该曲时使用。尊重谱内速度。没有速度标记时先参考曲风与用户给出的速度，脚本默认每分钟 120 个四分音符。手动 `--bpm` 会覆盖变速。

### 同时给了乐谱和演奏录音

```bash
python scripts/render.py "/path/score.musicxml" --recording "/path/take.wav" --align --view floating --out "/path/follow"
```

先确认两份材料是同一调、同一段编配。使用 `--align`，保留谱面和原录音，按起音组推断时间轴。查看 `timeline.json` 内的 `alignment`，区分匹配的起音组数和独立匹配的音符数。检查 `fromScore` 中沿用乐谱的音，抽查重复段与最后一拍。匹配不足时检查漏掉的反复、移调或删节，不要强行导出。原本同步的演奏 MIDI 加原声时，直接使用 `--recording` 即可。

### 音频

钢琴独奏优先用已经安装的专用模型。需要安装时按 [模型与对齐说明](references/piano-model.md) 运行 `python scripts/fetch_model.py`，约 154 MB。默认自动选择已安装的模型，未安装时用内置 Basic Pitch。可指定 `--engine piano` 或 `--engine basic`。钢琴模型产生的踏板候选默认另存，先复核再决定是否用 `--include-pedal`。已有 MIDI 的延音踏板优先保留。报告实际使用的引擎，避免把模型推断当成核实的演奏指法或踏板。

```bash
python scripts/render.py "/path/solo.wav" --out "/path/transcription" --prepare-only
python scripts/render.py "/path/transcription/performance.mid" --recording "/path/solo.wav" --out "/path/final"
```

第一步读取原声，离线推断音符、速度和分手。检查 timeline.json 的 tempo、warnings 和 line-*.png，对照开头、中间和结尾的重拍。用用户提供的速度重新分析时，例如加 `--bpm 130`。可用 `--fifths -3` 指定三个降号。误检余音时将 `--threshold` 从 0.70 提到 0.76，漏掉轻音时可试 0.58。检查结果后再选用。可编辑中间 MIDI 或换用校对好的带时间信息的 MIDI 进行第二步。原声是时间基准。若只需一次导出，直接用音频作为输入并省去 `--prepare-only`。混音、人声、混响、踏板和复杂和弦容易造成误差。无法保证还原原谱。

### 谱子照片、截图、扫描 PDF

```bash
python scripts/read_sheet.py "/path/score.pdf" --out "/path/pages"
```

读取每页图片，按系统、小节逐一识谱。若图片已在对话中清晰可读，可直接识读。按 [识谱与校对](references/score-entry.md) 录入双谱表 JSON 或 MusicXML。检查调号、八度、弱起、休止、连音与两手拍数。若已安装 Audiveris，可用 `--audiveris` 生成候选 MXL 后对照原图。无法看清的具体小节先标为待核对。不得把有疑点的音符假装成精确复原。将核对过的文件作为乐谱输入继续渲染。

## 验收

- 用 ffprobe 确认有 H.264 视频和 AAC 音轨，片尾没有被截断。检查开头、中段、最后一个和弦及换行处。全曲的 note-on、谱面高亮、按键应在同一拍出现。
- 打开 timeline.json。谱行的 start 按秒递增。有 keyboardSource 时，核对原画面的琴键与高亮音符同拍，检查手腕、指尖、接缝和尾奏。原视频模式不写入推算指法。自动手型模式下每只手 finger 1 为拇指，5 为小指。双手交叉、超大跨度、单手六音以上的段落要复核。复杂指法是示意，不能声称与原演奏者一致。
- 确认天空无遮挡，流星只在景色层。可选 `--meteors sparse` 降低频率或 `--meteors off` 关闭。舞者留作独立创作步骤。
- 如果输出为分段试片，明确持续时间。用户要求保留原录音时避免交付重新合成的音轨。
