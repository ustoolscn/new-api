# 豆包 Seedream 5.5 图像生成与编辑 API 接口文档

更新日期：2026-12-03（北京时间）

模型：`doubao-seedream-5.5`

本文面向调用方开发者，提供 `doubao-seedream-5.5` 图像生成与编辑模型的完整接口说明，涵盖文生图、图生图 / 多图融合、本地文件上传编辑、高清 3K 输出、原生透明背景（RGBA）以及图层拆分与富文本 OCR 等能力。

---

## 1. 调用前准备

| 项目 | 说明 |
| --- | --- |
| **服务根地址（Base URL）** | `https://your-domain.com`（替换为实际部署地址） |
| **认证方式** | `Authorization: Bearer sk-...`（使用平台生成的 API Key） |
| **模型名称** | `doubao-seedream-5.5` |
| **请求格式** | `application/json`（推荐）或 `multipart/form-data`（本地图片上传编辑） |
| **核心能力** | 文生图、单图/多图参考编辑（最多 10 张）、高清 3K（最大 `8,294,400` 像素）、原生 RGBA 透明背景、图层拆分（2–100 层）+ 富文本 OCR |

> 所有示例中的域名、API Key 与图片 URL 均为占位值，调用时请替换为真实值。

---

## 2. 接口清单

| 功能 | 方法 | 路径 | 说明 |
| --- | :---: | --- | --- |
| 查询可用模型 | `GET` | `/v1/models` | 返回当前令牌可用的模型列表 |
| 图像生成（统一入口） | `POST` | `/v1/images/generations` | 支持文生图、图生图、多图融合、透明背景、图层拆分 |
| 图像编辑 | `POST` | `/v1/images/edits` | 要求至少提供 1 张参考图；支持 JSON 与 `multipart/form-data` 本地文件上传 |

所有请求均需携带认证头：

```http
Authorization: Bearer YOUR_API_KEY
```

---

## 3. 请求参数说明

### 3.1 基础参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `model` | `string` | 是 | 固定填写 `doubao-seedream-5.5`。 |
| `prompt` | `string` | 条件必填 | 生成或编辑提示词。开启 `layer_decomposition: true` 时可省略；其余所有场景必填。 |
| `image` | `string \| string[]` | 否（`/v1/images/edits` 必填） | 参考图，支持单张字符串或数组（最多 **10 张**）：<br>• 公网可访问的 `http://` 或 `https://` 图片直链；<br>• **小写 MIME** 的 Base64 Data URI：`data:image/<format>;base64,<data>`（如 `data:image/png;base64,...`）；<br>• 兼容别名字段：`image_urls`、`images`、`image_url`；<br>• `multipart/form-data` 上传支持文件字段 `image`、`image[]`、`image[0]` 等，单张文件大小上限 **30 MiB**。 |
| `size` | `string` | 否 | 输出尺寸，支持 4 种写法：<br>1. **分辨率预设**：`"1K"`、`"1.5K"`、`"2K"`、`"3K"`（传 `"3K"` 自动映射为 `"2880x2880"`）；<br>2. **精确像素**：`"宽x高"`，如 `"2048x2048"`、`"3840x2160"`（必须用英文 `x`，**不可使用全角乘号 `×`**）；<br>3. **宽高比**：如 `"16:9"`、`"3:4"`，配合 `resolution` 自动映射为像素（见第 4 节）；<br>4. **图层拆分模式**：仅支持 `"1K"`、`"1.5K"`、`"2K"`、`"auto"`。 |
| `resolution` | `string` | 否 | 清晰度档位，可选 `"1K"`、`"1.5K"`、`"2K"`、`"3K"`：<br>• 与宽高比 `size`（如 `"16:9"`）组合使用时，默认 `"2K"`；<br>• 省略 `size` 仅传 `resolution`（非图层拆分模式）时，自动按档位映射（`"3K"` → `"2880x2880"`）。 |
| `response_format` | `string` | 否 | 响应图像格式：`"url"` 或 `"b64_json"`。 |
| `output_format` | `string` | 否 | 输出图片编码格式：`"png"` 或 `"jpeg"`（兼容自动转换：`"jpg"` → `"jpeg"`，`"webp"` → `"png"`）。 |
| `watermark` | `boolean` | 否 | 是否在生成图中添加水印（如 `false` 关闭水印）。 |
| `stream` | `boolean` | 否 | 是否以 SSE 流式返回事件（默认 `false`）。 |
| `seed` | `integer` | 否 | 随机种子，用于复现相近结果。 |
| `guidance_scale` | `number` | 否 | 提示词遵循强度。 |
| `safety_identifier` | `string` | 否 | 终端用户安全标识（最多 64 字符）。若未传此字段，服务端会自动回退读取 OpenAI 标准字段 `user`（≤ 64 字符）。 |

### 3.2 高级功能参数

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| `background` | `string` | 原生 RGBA 背景模式，可选 `"auto"`、`"transparent"`、`"opaque"`：<br>• 支持文生图直接输出透明背景 PNG，也支持图生图去背；<br>• **不可**与 `layer_decomposition: true` 同时使用；<br>• `"transparent"` **不可**与 `output_format: "jpeg"` 同时使用。 |
| `layer_decomposition` | `boolean` | 是否启用图层拆分（将单张图片拆分为独立图层）。启用时须满足：<br>• 必须且仅能传入 **1 张**输入图；<br>• `prompt` 可省略；<br>• `size` 仅支持 `"1K"`、`"1.5K"`、`"2K"`、`"auto"`；<br>• 不可同时传 `background`。 |
| `layer_decomposition_options` | `object` | 图层拆分详细选项（仅在 `layer_decomposition: true` 时可用）：<br>• `max_images` (`integer`)：最大拆分图层数，范围 **`2` ~ `100`**；<br>• `text_recognition` (`boolean`)：是否启用富文本 OCR 识别。 |
| `optimize_prompt` | `boolean` | 是否启用提示词优化。 |
| `optimize_prompt_options` | `object` | 提示词优化选项：`{"mode": "standard"}`（`doubao-seedream-5.5` 仅支持 `"standard"`，不支持 `"fast"`）。 |

### 3.3 限制与 OpenAI 兼容差异

- **像素范围**：自定义 `宽x高` 的总像素数须在 **`921,600` ~ `8,294,400`** 之间（例如 `960x960` 到 `2880x2880` / `3840x2160`），且宽高比在 **`1:16` ~ `16:1`** 之间。
- **单次生成数量 `n`**：仅允许省略或传 `1`，传入 `n > 1` 会返回参数错误。
- **不支持的字段**：
  - `mask`：不支持（传入 JSON 字段或上传 `mask` 文件均会报错）。
  - `tools`：`doubao-seedream-5.5` 不支持工具调用参数。
  - `quality`、`style`、`moderation`、`output_compression`、`partial_images`、`input_fidelity`：兼容 OpenAI SDK 调用时可忽略，网关会自动剥离，不产生报错。
- **multipart 表单传嵌套对象**：通过 `multipart/form-data` 提交 `layer_decomposition_options`、`optimize_prompt_options` 时，表单值传 JSON 字符串即可。

---

## 4. 宽高比（`size`）与清晰度档位（`resolution`）映射表

非图层拆分模式下，当 `size` 传入以下宽高比（支持 `:`、`/`、`x` 分隔）时，服务端按 `resolution`（未传则默认 `2K`）自动转换为精确像素尺寸：

| `size` 宽高比 | `1K` | `1.5K` | `2K`（默认） | `3K`（高清档） |
| :---: | :---: | :---: | :---: | :---: |
| `1:1` | `1024x1024` | `1536x1536` | `2048x2048` | `2880x2880` |
| `16:9` | `1280x720` | `1920x1080` | `2560x1440` | `3840x2160` |
| `9:16` | `720x1280` | `1080x1920` | `1440x2560` | `2160x3840` |
| `4:3` | `1152x864` | `1728x1296` | `2304x1728` | `3200x2400` |
| `3:4` | `864x1152` | `1296x1728` | `1728x2304` | `2400x3200` |
| `3:2` | `1248x832` | `1920x1280` | `2496x1664` | `3456x2304` |
| `2:3` | `832x1248` | `1280x1920` | `1664x2496` | `2304x3456` |
| `21:9` | `1512x648` | `2268x972` | `3024x1296` | `4200x1800` |
| `2:1` | `1440x720` | `2048x1024` | `2880x1440` | `4000x2000` |
| `1:2` | `720x1440` | `1024x2048` | `1440x2880` | `2000x4000` |

---

## 5. 调用示例

### 5.1 文生图（16:9 + 3K 高清）

```bash
curl -X POST "https://your-domain.com/v1/images/generations" \
  -H "Authorization: Bearer YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "doubao-seedream-5.5",
    "prompt": "赛博朋克雨夜里的东京街头咖啡馆，霓虹灯倒映在湿润路面上，电影级光影，超高清细节",
    "size": "16:9",
    "resolution": "3K",
    "output_format": "png",
    "response_format": "url",
    "watermark": false
  }'
```

### 5.2 图生图 / 多图融合（JSON 传入 URL 或 Base64）

```bash
curl -X POST "https://your-domain.com/v1/images/generations" \
  -H "Authorization: Bearer YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "doubao-seedream-5.5",
    "prompt": "将图 1 的人物自然融合到图 2 的海边日落场景中，保持人物五官与服装一致，暖色调逆光",
    "image": [
      "https://example.com/person.png",
      "https://example.com/beach.jpg"
    ],
    "size": "2K",
    "output_format": "png",
    "watermark": false
  }'
```

### 5.3 本地图片上传编辑（`multipart/form-data`）

```bash
curl -X POST "https://your-domain.com/v1/images/edits" \
  -H "Authorization: Bearer YOUR_API_KEY" \
  -F "model=doubao-seedream-5.5" \
  -F "prompt=把背景替换为清晨的雪山湖泊，提升画面整体通透感" \
  -F "image=@/path/to/photo.png;type=image/png" \
  -F "size=2K" \
  -F "output_format=png" \
  -F "watermark=false"
```

> 多张本地图片上传示例：`-F "image[]=@a.png;type=image/png" -F "image[]=@b.jpg;type=image/jpeg"`。

### 5.4 原生透明背景 RGBA 生图

```bash
curl -X POST "https://your-domain.com/v1/images/generations" \
  -H "Authorization: Bearer YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "doubao-seedream-5.5",
    "prompt": "一只 Q 版橘猫抱着热咖啡杯的扁平贴纸插画，边缘干净利落",
    "background": "transparent",
    "output_format": "png",
    "size": "2K",
    "watermark": false
  }'
```

### 5.5 图层拆分 + 富文本 OCR（无需 `prompt`）

```bash
curl -X POST "https://your-domain.com/v1/images/generations" \
  -H "Authorization: Bearer YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "doubao-seedream-5.5",
    "image": "https://example.com/poster.png",
    "layer_decomposition": true,
    "layer_decomposition_options": {
      "max_images": 10,
      "text_recognition": true
    },
    "size": "auto",
    "output_format": "png",
    "watermark": false
  }'
```

### 5.6 Python 调用示例

#### 方式 A：使用 `requests`（支持全部扩展字段）

```python
import requests

BASE_URL = "https://your-domain.com"
API_KEY = "YOUR_API_KEY"

resp = requests.post(
    f"{BASE_URL}/v1/images/generations",
    headers={
        "Authorization": f"Bearer {API_KEY}",
        "Content-Type": "application/json",
    },
    json={
        "model": "doubao-seedream-5.5",
        "prompt": "极简北欧风格陶瓷台灯，放置在原木书桌上，自然窗光摄影",
        "size": "3:4",
        "resolution": "3K",
        "output_format": "png",
        "response_format": "url",
        "watermark": False,
    },
    timeout=180,
)
resp.raise_for_status()
data = resp.json()
print(data["data"][0]["url"])
```

#### 方式 B：使用官方 `openai` Python SDK（通过 `extra_body` 传扩展参数）

```python
from openai import OpenAI

client = OpenAI(
    base_url="https://your-domain.com/v1",
    api_key="YOUR_API_KEY",
)

resp = client.images.generate(
    model="doubao-seedream-5.5",
    prompt="水墨风格的江南古镇清晨，薄雾缭绕，小桥流水",
    size="16:9",
    response_format="url",
    extra_body={
        "resolution": "3K",
        "output_format": "png",
        "watermark": False,
    },
)

print(resp.data[0].url)
```

---

## 6. 响应格式说明

### 6.1 非流式响应（默认）

服务端完整透传上游返回字段（包括尺寸、图层拆分结果、OCR 文本结构及用量统计）：

```json
{
  "model": "doubao-seedream-5.5",
  "created": 1764720000,
  "data": [
    {
      "url": "https://...",
      "size": "3840x2160"
    }
  ],
  "usage": {
    "generated_images": 1,
    "output_tokens": 16384,
    "total_tokens": 16384
  }
}
```

- 当 `response_format` 为 `"b64_json"` 时，`data[]` 中的图像内容位于 `b64_json` 字段。
- 当启用 `layer_decomposition: true` 时，`data[]` 会返回拆分出的各图层对象及对应的富文本 OCR 字段（按上游响应结构原样返回）。
- **长耗时心跳说明**：非流式生成等待超过 15 秒时，网关可能每隔 15 秒向连接发送换行符 `\n` 保持连接活跃；标准 JSON 解析器会自动忽略前导空白字符，无需额外处理。

### 6.2 流式响应（`stream: true`）

返回 `Content-Type: text/event-stream` 的 SSE 事件流，逐帧推送生成进度、结果与用量，末尾以 `data: [DONE]` 结束。

---

## 7. 常见报错速查

| 报错信息 | 原因与处理方式 |
| --- | --- |
| `model is required` | 缺少 `model` 字段，请填写 `doubao-seedream-5.5`。 |
| `prompt is required` | 非图层拆分场景必须提供非空 `prompt`。 |
| `image is required` | 调用 `/v1/images/edits` 时未提供参考图。 |
| `n must be 1; use sequential_image_generation for multiple images` | `n` 传入了大于 1 的值，请改为 `1` 或省略。 |
| `mask is not supported` | 传入了 `mask` 字段或文件，请删除后重试。 |
| `size an unexpected error occurred in the parameter, please use 'x' instead of the multiplication sign '×'` | `size` 使用了全角乘号 `×`，请改为英文 `x`（如 `2048x2048`）。 |
| `size is outside the model's pixel and aspect-ratio limits` | 自定义 `宽x高` 超出 `921,600 ~ 8,294,400` 像素或宽高比超出 `1:16 ~ 16:1`。 |
| `image must be an HTTP URL or a data:image/<format>;base64 URL with a lowercase format` | 参考图须为 `http(s)://` 直链或小写 MIME 的 Data URI（例如 `data:image/png;base64,...`，不能写 `image/PNG`）。 |
| `at most 10 reference images are supported` | 参考图超过 10 张上限，请减少图片数量。 |
| `input image exceeds maximum size of 31457280 bytes` | 单张上传或 Base64 参考图超过 30 MiB 限制，请压缩后再传。 |
| `background transparent cannot be combined with output_format jpeg` | 透明背景不支持 JPEG，请改用 `"png"` 或省略 `output_format`。 |
| `background is not supported with layer_decomposition` | `background` 与 `layer_decomposition: true` 互斥，不能同时传入。 |
| `layer decomposition requires exactly one input image` | 图层拆分必须且仅能提供 1 张参考图。 |
| `layer_decomposition_options.max_images must be an integer between 2 and 100` | 图层拆分数量须为 `2` ~ `100` 之间的整数。 |
| `optimize_prompt_options.mode fast is not supported by this model` | `doubao-seedream-5.5` 的提示词优化仅支持 `"standard"`。 |

---

## 8. 服务端渠道映射说明（管理员参考）

若上游渠道侧实际模型 ID 与对外名称 `doubao-seedream-5.5` 不同，可在后台 **火山引擎（VolcEngine）** 渠道中配置模型列表包含 `doubao-seedream-5.5`，并在**模型重定向（Model Mapping）**中填写对应映射即可：

- 对接火山引擎官方 Ark：
  ```json
  {"doubao-seedream-5.5": "doubao-seedream-5-5-261028"}
  ```
- 对接第三方 Ark 兼容中转（如 `https://api.apikey.fan`）：
  ```json
  {"doubao-seedream-5.5": "seedream-5-5"}
  ```
