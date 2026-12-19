# 钢琴专用转录与跟谱

**先决定手里哪份材料最可靠。** 双谱表给出音高、分手和谱面时值，演奏录音能告诉我们实际的快慢、力度和留白。两者都有时，优先保留谱面，用录音确定画面何时动。只有音频时，转录出的双谱表需要校对。

## 可选模型

默认内置 Basic Pitch。要加强独奏钢琴转录，在 Skill 根目录下用已经安装依赖的 Python 执行一次。

```bash
python scripts/fetch_model.py
```

此命令从 Hugging Face 下载约 154 MB，验证大小及 SHA-256 后写到 `~/.cache/starlight-piano/piano.onnx`。下载单独进行，程序不上传演奏录音。已存在的文件先校验，校验失败会提示并停止。可以把 `--out /path/piano.onnx` 指定为其他位置，然后在渲染时附加 `--piano-model /path/piano.onnx`。也可用环境变量 `STARLIGHT_PIANO_MODEL` 统一指定路径。渲染本身不联网。

- `--engine auto` 使用已安装的钢琴模型。未安装时使用内置 Basic Pitch。
- `--engine basic` 固定使用轻量模型，适合快速试片。
- `--engine piano` 需要上述模型，适合钢琴独奏。缺少模型时明确报错。它占用更多内存和处理时间。CPU 跑长曲前可先截取一段录音试验。渲染参数 `--seconds` 只限制输出视频长度，仍分析完整输入。
- 推断力度是近似值。钢琴模型会另存 `pedal-candidates.json`，时间单位为秒。候选值 127 表示踩下，0 表示抬起。建议先听回放、对照谱中踏板标记。加 `--include-pedal` 可将模型候选写入演奏 MIDI。此选项重新推断，不会读取手工修改的候选文件。已有 MIDI 踏板优先保留。录音中没有明确的踏板信号时，候选可能为空或不可靠，特别是合成钢琴和混响较大的录音。
- 纯音频的初始调号为无升降号，已知调号可用 `--fifths -3` 等指定。原有双谱表 MusicXML 保留其调号。默认谱面采用 4/4，其他拍号请用已整理的谱子或 MIDI。计拍及调号不会改变原录音音高。

## 录音与乐谱配对

```bash
python scripts/render.py piece.musicxml --recording take.wav --align --view floating --out out/take
```

按音高与先后关系，匹配谱面和演奏中的起音组，允许局部快慢、短暂漏音和前奏留白。对齐结果会保存到 `timeline.json`。这里的 `tempo` 是书面速度，实际播放使用 `alignment.anchors` 中的四分音符位置与录音秒数。演奏 MIDI 也会带上对应的速度变化与起拍前的等待。用 `--align` 时不必先手动裁掉开头的静音。

1. 先看 `alignment.matched` 和 `groups`。同一和弦可能有多个音，但只占一组。覆盖率衡量起音组的匹配程度，不能当成逐音准确率。
2. 查看 `individualAttacks` 与 `fromScore`。后者列出没能在录音中独立找到、沿用谱面及邻近节拍的音。每条记录包含自开头起的四分音符数、MIDI 音高、手别及秒数。
3. 在钢琴模型模式中，匹配的音还会参考力度与松键时间。极短的触键在跟谱时保留约 85 毫秒的可见时间，上限受谱面时值和同音下一击限制。谱面高亮有短余辉。这个处理只用于演示与演奏 MIDI，原录音保持不变。
4. 开头、中段、尾奏都要抽查。如果编配明显不同、移调、反复段增删或录音被剪辑，先修正谱面或切成对应片段。大面积失配会停止输出。重复和弦可能产生看似合理的错误匹配，检查弱起、休止及重复段。对本来就同步的演奏 MIDI 直接配 `--recording`，可省去重新识别。

## 来源

采用 Qiuqiang Kong 等人的 [高分辨率钢琴转录研究](https://github.com/bytedance/piano_transcription) 与 [原始检查点](https://doi.org/10.5281/zenodo.4034264)。本 Skill 使用 [Ossia 发布的 ONNX 社区转换版](https://huggingface.co/ossia-music/piano-transcription-onnx/tree/909c172ce0fc045c2953644aa7b9c85a7d428447)，模型卡标注 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。转换版由 Ossia 导出，未另行训练。此包不分发该权重，下载时锁定的 SHA-256 为 `0e451a3dc04c4eba1b7ba980264ccaeafe45b115252d3d5892bbc5764c45356e`。商用或转发前请查看模型卡中关于权重、训练数据和其他权利的说明。

用现有 ONNX Runtime 推理，独立实现分窗、起音、力度、松键及踏板候选解析，未打包 PyTorch 或官方推理代码。浮动谱面借鉴 [AI 有谱](https://github.com/Fallonwong/aiyoupu) 的分手光轨与运镜思路，采用本 Skill 自己的 Verovio、Canvas 与 FFmpeg 渲染流程。无须单独安装 Remotion、librosa 或 yt-dlp。
