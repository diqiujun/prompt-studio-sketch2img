# 草图生图 sketch2img

**主界面独立一页**：左边画画，右边写提示词，交给 ComfyUI 按内置的
**Qwen-Image-2.1 图像编辑**工作流重绘成成品图。

装好并信任本插件后，顶部导航会在「提示词撰写」右边多出一个「草图生图」页签
（也可用 `?tab=sketch2img` 直达）。

## 安装

两种装法任选其一：

**装 zip（推荐）**：从本仓库 [Releases](../../releases) 下载
`prompt-studio-plugin-sketch2img-<版本>.zip` → 打开 PromptStudio →「设置」→ 插件卡片 →
「安装插件 (zip)」选中它 → 回到插件列表点「信任并加载」（代码插件信任后才会执行）。

**放文件夹**：把整个 `sketch2img\` 目录拷进 PromptStudio 的 `plugins\` 下
（安装版默认 `%LOCALAPPDATA%\Programs\PromptStudio\plugins\`），重启程序后在设置里点「信任并加载」。

前置条件：本机 ComfyUI 正在运行（默认 `http://127.0.0.1:8188`），且装好 Qwen-Image-2.1
图像编辑所需模型（清单见下方「内置工作流」）。ComfyUI 地址在「设置 → 插件 → 草图生图」里改。

## 用法

1. 顶部点「草图生图」。
2. **左栏画布**：白底，**整页高度 = 视口剩余高度、画布按容器真实框等比 contain**（窗口一拉就跟着变，头部 `1024 × 1024` 那串是当前显示尺寸）；窄窗口（<1180px）自动变单列。黑色笔画代表"主体在哪、什么姿势、多大、什么方向"。
   - **数位板压感**：工具条 `压感` 默认开（勾选框），线条粗细 = 笔宽 ×（下限 + (1−下限)×压力），换笔压力一变线就变粗变细；右边的细条是当前压力实时读数（用笔划过画布才出现），旁边的短滑块是压感下限（默认 0.18，拖到 0 就是最细能到 0.5px，拖高则轻重差别更小）。鼠标/触摸没有压力，按满压画；注意喷枪式硬笔、部分国产板子在系统里选了「鼠标模式」时不上报压力，要切成「笔模式 / Windows Ink」。
   - `底图←参考图`（拿参考图区第一张）/`底图←文件`（本地图）/上次结果点「作底图」，然后在上面描。
   - `⤢` 全屏画布（Esc 退出）；工具栏：画笔 / 橡皮 / 粗细 / 7 色 / 撤销 / 清空。
   - 尺寸下拉切换画布比例（8 档：1024×1024、832×1216、1216×832、896×1152、1152×896、
     768×1344、1344×768、1536×864），已画的笔画会等比保留。
3. **参考图**（右栏「参考图」框）：三种加法都行——
   - 把图片**拖到本页任意位置**：加进参考图（PromptStudio 参考图区同步出现，第 1 张＝`image_2`、
     第 2 张＝`image_3`，**第 3 张起不会送进工作流**，缩略图上会变灰）；
   - 拖到**画布上**：除了加参考图，还会同时铺成底图，可以直接照着描；
   - 点「＋ 选择图片」选文件，或在页面里 Ctrl+V 粘贴剪贴板里的图片。
   大图会自动压到长边 1568（小于 380KB 的原样用），不会把请求撑爆。
4. **右栏参数**：提示词可直接写，或点「取描述」抄「提示词撰写」页的「内容描述」、
   「取结果」抄上一轮的提示词。
   三个开关是一行等宽药丸（勾亮、未勾灰）：
   - `自动润色`＝走工作流里的 Qwen3.5 文本模型，把口语句子改写成精确的编辑指令；
   - `贴合草图`＝用草图当初始 latent，形状几乎照抄；不勾＝空 latent 自由重绘，只借草图的位置关系；
   - `带参考图`＝参考图区第 1 张当 image_2、第 2 张当 image_3（角色/风格参考）。
5. 点「生成」，进度条走完后结果出现在画布下方，可 `存为参考图`（进 PromptStudio 参考图区）/
   `作底图`（继续精修）/ `下载` / 点开大图。

## 内置工作流 `data/workflow.json`

由 `image_qwen_image_2_1_image_edit` 那份 API 工作流改出来的（删掉了 ImageCompare、
PreviewAny 两个纯查看节点，提示词直连编码节点，示例正文清空）：

| 节点 | 作用 | 插件怎么改它 |
| --- | --- | --- |
| `470` LoadImage | 草图 / 底图（image_1） | 画布合成的 PNG 上传后写进 `image` |
| `475` `502` LoadImage | 参考图 2/3（image_2/image_3） | 有图才留，没图连节点一起删 |
| `459:456` EmptyLatentImage | 输出尺寸 | 按面板选的预设写 `width/height`（16 的倍数） |
| `459:458` KSampler | 采样 | `steps`（1–80，默认 25）、`seed` |
| `459:468` ComfySwitchNode | 起始 latent | `switch=true` 空 latent（自由重绘）/ `false` 草图 latent（贴合草图） |
| `459:474` TextEncodeQwenImage21 | 正/负向 + 参考图 | 负向非空时写 `negative_prompt`；`images.image_N` 指向上面的 LoadImage |
| `459:484` ComfySwitchNode | 提示词选路 | `switch=true` 用 `459:500` 润色结果，`false` 用 `on_false` 的原文 |
| `459:500` TextGenerate | 提示词润色 | `prompt` 放你的原句，`sampling_mode.seed` 与 KSampler 同步 |
| `461` SaveImageAdvanced | 出图 | `filename_prefix` 固定 `sketch2img` |

换工作流时，改 `plugin.py` 顶部的节点常量（`N_SKETCH / N_REF2 / N_REF3 / N_SIZE /
N_SAMPLER / N_SWITCH / N_LAT / N_GEN / N_ENC / N_BATCH / N_SAVE`）即可，其余逻辑不用动。

## 文件

| 文件 | 说明 |
| --- | --- |
| `plugin.json` | 插件声明（id `sketch2img`、设置 `comfy_url`、web js/css） |
| `plugin.py` | 路由 `ping/info/run/status/view/cancel` + 改工作流 |
| `web/panel.js` | 自己建「草图生图」页签与整页界面（不占用侧栏）；含拖放/选择/粘贴加参考图 |
| `web/panel.css` | 页面样式，只用宿主的 CSS 变量（`--bg/--line/--fg/--acc`） |
| `data/workflow.json` | 内置 API 工作流 |

## 设置

`设置页 → 插件 → 草图生图 → ComfyUI 地址`，默认 `http://127.0.0.1:8188`。

## 出问题先看

- 顶部没有「草图生图」页签：插件是否**已信任**（设置页插件卡片上的信任开关），
  未信任的代码插件不会加载 `web/panel.js`。
- 画布左上角圆点灰/红＝连不上 ComfyUI：确认 ComfyUI 已启动、端口对、地址无 `/` 结尾。
- 提交后立刻失败：多半是缺模型（`qwen_image_2.1_bf16.safetensors`、`qwen3vl_8b_w4a8`、
  `qwen3.5_9b_qwen_image_2.1_pe_i2i_w4a8`、`qwen_image_2.1_vae_bf16`）或自定义节点缺失
  （`ComfySwitchNode`/`QwenImage21Cache`/`TextEncodeQwenImage21`/`SaveImageAdvanced`）。
  去看 ComfyUI 控制台的红字，插件只会转述 HTTP 400 的原因。
- 产物缓存：`<数据目录>\plugins\sketch2img\out\<prompt_id>\`，出图后即使 ComfyUI 清空也能在面板里看。
- 调试：`POST /api/plugin/sketch2img/run` 带 `"dump": true`，会把真正提交的图存成
  `plugins/sketch2img/data/last_graph.json`。
