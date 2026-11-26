"""草图生图插件（PromptStudio × ComfyUI）。

用户在这块面板里随手画一张草图（或拿参考图/上一张结果当底图描），写一句提示词，
插件把「草图 + 提示词」按内置的 Qwen-Image-2.1 图像编辑工作流提交给 ComfyUI 出图。

数据流：
    画布合成 dataURL ──POST /run──> 上传到 ComfyUI input/ ──> 改写 data/workflow.json ──> /prompt
    轮询 /status?prompt_id= ──> 产物落盘 data/out/<pid>/ 并通过 /view 回读

内置工作流 data/workflow.json 的关键节点（改它的时候对着看）：
    470 LoadImage(草图) · 475 LoadImage(参考2) · 502 LoadImage(参考3)
    459:485 BatchImagesNode 把上面几张打包给 459:500 TextGenerate 做提示词润色
    459:484 ComfySwitchNode  switch=true → 用 459:500 润色结果；false → 用 on_false 原文
    459:480 PreviewAny（已从工作流里删掉，459:474.prompt 直连 459:484）
    459:474 TextEncodeQwenImage21  正向/负向/参考图 → 459:458 KSampler → 459:457 VAEDecode → 461 SaveImageAdvanced
    459:468 ComfySwitchNode 起始 latent：true=空 latent（按草图重画），false=草图 latent
"""

import base64
import json
import os
import random
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

ID = "sketch2img"

# 尺寸预设（值写进 459:456 EmptyLatentImage；16 的倍数最稳）
SIZES = [
    (1024, 1024, "1024×1024（1:1）"),
    (832, 1216, "832×1216（竖 2:3）"),
    (1216, 832, "1216×832（横 3:2）"),
    (896, 1152, "896×1152（竖 3:4）"),
    (1152, 896, "1152×896（横 4:3）"),
    (768, 1344, "768×1344（竖 9:16）"),
    (1344, 768, "1344×768（横 16:9）"),
    (1536, 864, "1536×864（横 16:9 大）"),
]

N_SKETCH = "470"     # 草图 / 底图（image_1）
N_REF2 = "475"       # 参考图 2（image_2）
N_REF3 = "502"       # 参考图 3（image_3）
N_SIZE = "459:456"
N_SAMPLER = "459:458"
N_SWITCH = "459:484"   # 提示词开关：true=用润色结果，false=用原文
N_LAT = "459:468"      # 起始 latent 开关：true=空 latent（自由重绘），false=草图 latent（贴合形状）
N_GEN = "459:500"
N_ENC = "459:474"
N_BATCH = "459:485"
N_SAVE = "461"


# ------------------------------------------------------------------ 小工具
def _base(ctx):
    url = str(ctx.get("comfy_url") or "http://127.0.0.1:8188").strip().rstrip("/")
    if not url.startswith("http"):
        url = "http://" + url
    return url


def _req(url, data=None, timeout=20):
    body = None
    headers = {}
    if data is not None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        headers["Content-Type"] = "application/json"
    rq = urllib.request.Request(url, data=body, method="POST" if body else "GET", headers=headers)
    with urllib.request.urlopen(rq, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8", "replace") or "{}")


def _truthy(v):
    if isinstance(v, bool):
        return v
    return str(v or "").strip().lower() in ("1", "true", "on", "yes", "y")


def _clamp(v, lo, hi, dflt):
    try:
        n = int(float(v))
    except (TypeError, ValueError):
        return dflt
    return max(lo, min(hi, n))


def _wf_path(ctx):
    return os.path.join(ctx.dir, "data", "workflow.json")


def _load_graph(ctx):
    with open(_wf_path(ctx), "r", encoding="utf-8") as f:
        g = json.load(f)
    if not isinstance(g, dict) or not g:
        raise ValueError("工作流文件是空的：%s" % _wf_path(ctx))
    return g


def _out_dir(ctx, prompt_id):
    d = os.path.join(ctx.data_dir, "out", str(prompt_id))
    os.makedirs(d, exist_ok=True)
    return d


def _mime_of(name):
    ext = os.path.splitext(str(name or ""))[1].lower()
    return {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
            ".webp": "image/webp"}.get(ext, "application/octet-stream")


def _upload(ctx, name, data_url):
    """把前端画布合成的 dataURL 传进 ComfyUI 的 input/，返回可用文件名。"""
    m = re.match(r"^data:(image/[a-zA-Z0-9.+-]+);base64,(.*)$", str(data_url or ""), re.S)
    if not m:
        raise ValueError("图片不是 dataURL（画布为空？）")
    blob = base64.b64decode(m.group(2))
    if not blob:
        raise ValueError("图片是空的")
    mt = m.group(1).lower()
    ext = ".png" if "png" in mt else (".webp" if "webp" in mt else ".jpg")
    stem = re.sub(r"[^0-9a-zA-Z_.-]+", "_", str(name or "sketch"))[:32].strip("._") or "sketch"
    if not stem.lower().endswith(ext):
        stem += ext
    fname = "pm_%d_%s" % (int(time.time()), stem)
    boundary = "----sk" + uuid.uuid4().hex
    parts = [
        ("--%s\r\n" % boundary).encode(),
        ('Content-Disposition: form-data; name="image"; filename="%s"\r\n' % fname).encode(),
        b"Content-Type: application/octet-stream\r\n\r\n",
        blob,
        b"\r\n",
        ("--%s\r\n" % boundary).encode(),
        b'Content-Disposition: form-data; name="overwrite"\r\n\r\ntrue\r\n',
        ("--%s--\r\n" % boundary).encode(),
    ]
    rq = urllib.request.Request(_base(ctx) + "/upload/image", data=b"".join(parts), method="POST",
                                headers={"Content-Type": "multipart/form-data; boundary=" + boundary})
    with urllib.request.urlopen(rq, timeout=120) as r:
        j = json.loads(r.read().decode("utf-8", "replace") or "{}")
    nm = j.get("name") or fname
    sub = j.get("subfolder") or ""
    return (sub + "/" + nm) if sub else nm


# ------------------------------------------------------------------ 拼图
def _build(ctx, body, uploaded, seed):
    """在副本上改工作流：提示词 / 尺寸 / 步数 / 种子 / 参考图槽位。"""
    g = json.loads(json.dumps(_load_graph(ctx)))
    for nid in (N_SIZE, N_SAMPLER, N_SWITCH, N_GEN, N_ENC):
        if nid not in g:
            raise ValueError("内置工作流缺少节点 %s，请检查 data/workflow.json" % nid)
    used = []

    # --- 尺寸
    w = _clamp(body.get("width"), 256, 2048, 1024)
    h = _clamp(body.get("height"), 256, 2048, 1024)
    w, h = w // 16 * 16, h // 16 * 16
    g[N_SIZE].setdefault("inputs", {}).update({"width": w, "height": h, "batch_size": 1})
    used.append("%d×%d" % (w, h))

    # --- 步数 / 种子
    steps = _clamp(body.get("steps"), 1, 80, 25)
    g[N_SAMPLER].setdefault("inputs", {})["steps"] = steps
    if g[N_SAMPLER]["inputs"].get("seed") is not None:
        g[N_SAMPLER]["inputs"]["seed"] = seed
    sm = (g.get(N_GEN) or {}).get("inputs") or {}
    if "sampling_mode.seed" in sm:
        sm["sampling_mode.seed"] = seed
    used.append("步数 %d" % steps)

    # --- 构图模式：贴合草图 = 用草图当初始 latent，形状约束更强
    lat = g.get(N_LAT)
    if isinstance(lat, dict):
        strict = _truthy(body.get("strict"))
        lat.setdefault("inputs", {})["switch"] = not strict
        used.append("贴合草图" if strict else "自由重绘")

    # --- 提示词
    prompt = str(body.get("prompt") or "").strip()
    if not prompt:
        raise ValueError("提示词是空的")
    sw = g[N_SWITCH].setdefault("inputs", {})
    if _truthy(body.get("enhance")):
        # 先让工作流自带的 Qwen3.5 文本模型把口语句子润色成精确的编辑指令
        g[N_GEN].setdefault("inputs", {})["prompt"] = prompt
        sw["switch"] = True
        used.append("自动润色")
    else:
        sw["switch"] = False
        sw["on_false"] = prompt
    neg = str(body.get("negative") or "").strip()
    if neg:
        g[N_ENC].setdefault("inputs", {})["negative_prompt"] = neg
        used.append("负向")

    # --- 参考图：草图必填，其余可选；没用到的槽位连节点一起摘掉
    slots = [(N_SKETCH, "images.image_1", "sketch"),
             (N_REF2, "images.image_2", "ref2"),
             (N_REF3, "images.image_3", "ref3")]
    keep, dropped = [], []
    for nid, field, key in slots:
        nm = uploaded.get(key)
        enc = g[N_ENC].setdefault("inputs", {})
        if nm and nid in g:
            g[nid].setdefault("inputs", {})["image"] = nm
            enc[field] = [nid, 0]
            keep.append(nid)
        else:
            enc.pop(field, None)
            g.pop(nid, None)
            dropped.append(nid)
    if not keep:
        raise ValueError("草图没有传上来")
    batch = (g.get(N_BATCH) or {}).get("inputs") or {}
    for k in list(batch.keys()):
        v = batch[k]
        if isinstance(v, list) and str(v[0]) in dropped:
            batch.pop(k)
    used.append("参考图 %d 张" % len(keep))

    g[N_SAVE].setdefault("inputs", {})["filename_prefix"] = "sketch2img"
    return g, {"width": w, "height": h, "steps": steps, "seed": seed, "used": used}


def _outputs_from(hist, prompt_id):
    node = (hist or {}).get(prompt_id) or {}
    outs = []
    for nid, o in (node.get("outputs") or {}).items():
        for f in (o.get("images") or []):
            if isinstance(f, dict) and f.get("filename"):
                outs.append({"filename": f["filename"], "subfolder": f.get("subfolder") or "",
                             "type": f.get("type") or "output", "node": nid})
    return outs, (node.get("status") or {})


def _cache(ctx, prompt_id, outs):
    d = _out_dir(ctx, prompt_id)
    for o in outs:
        name = os.path.basename(str(o.get("filename") or ""))
        if not name:
            continue
        path = os.path.join(d, name)
        if os.path.exists(path) and os.path.getsize(path) > 0:
            o["cached"] = True
            continue
        qs = urllib.parse.urlencode({"filename": o["filename"], "subfolder": o["subfolder"],
                                     "type": o["type"]})
        try:
            with urllib.request.urlopen(_base(ctx) + "/view?" + qs, timeout=180) as r:
                data = r.read()
            if data:
                with open(path, "wb") as f:
                    f.write(data)
                o["cached"] = True
        except Exception as e:  # noqa: BLE001
            ctx.log("缓存产物失败 %s：%s" % (name, e))


# ------------------------------------------------------------------ 注册
def register(ctx):
    ctx.log("草图生图插件加载，ComfyUI=%s" % _base(ctx))

    @ctx.route("ping", ["GET"])
    def _ping(body, query):
        try:
            s = _req(_base(ctx) + "/system_stats", timeout=5)
            dev = (s.get("devices") or [{}])[0]
            return {"ok": True, "comfy": _base(ctx), "device": dev.get("name") or "",
                    "vram_total": dev.get("vram_total"), "vram_free": dev.get("vram_free")}
        except Exception as e:  # noqa: BLE001
            return {"ok": False, "comfy": _base(ctx), "error": str(e)}

    @ctx.route("info", ["GET"])
    def _info(body, query):
        try:
            g = _load_graph(ctx)
        except Exception as e:  # noqa: BLE001
            return {"ok": False, "error": "读工作流失败：%s" % e}
        size = (g.get(N_SIZE) or {}).get("inputs") or {}
        sampler = (g.get(N_SAMPLER) or {}).get("inputs") or {}
        unet = ((g.get("459:451") or {}).get("inputs") or {}).get("unet_name") or ""
        return {"ok": True,
                "sizes": [{"w": w, "h": h, "label": lb} for w, h, lb in SIZES],
                "size": {"width": size.get("width"), "height": size.get("height")},
                "steps": sampler.get("steps"), "model": unet,
                "slots": {"sketch": N_SKETCH, "ref2": N_REF2, "ref3": N_REF3},
                "file": _wf_path(ctx)}

    @ctx.route("run", ["POST"])
    def _run(body, query):
        if _truthy(body.get("random_seed")) or body.get("seed") in (None, ""):
            seed = random.randint(1, 2 ** 48)
        else:
            seed = _clamp(body.get("seed"), 0, 2 ** 63 - 1, random.randint(1, 2 ** 48))
        uploaded = {}
        for key, label in (("sketch", "sketch"), ("ref2", "ref2"), ("ref3", "ref3")):
            src = body.get(key)
            if not isinstance(src, dict):
                continue
            src = src.get("data_url") or src.get("data") or ""
            if not str(src).startswith("data:"):
                continue
            try:
                uploaded[key] = _upload(ctx, body.get("name") or label, src)
            except Exception as e:  # noqa: BLE001
                return {"ok": False, "error": "%s 上传失败：%s（ComfyUI 是否在运行？）" % (label, e)}
        if "sketch" not in uploaded:
            return {"ok": False, "error": "画布是空的：先画两笔，或拿一张底图"}
        try:
            g, meta = _build(ctx, body, uploaded, seed)
        except ValueError as e:
            return {"ok": False, "error": str(e)}
        except Exception as e:  # noqa: BLE001
            return {"ok": False, "error": "改工作流失败：%s" % e}
        if body.get("dump"):
            with open(os.path.join(ctx.data_dir, "last_graph.json"), "w", encoding="utf-8") as f:
                json.dump(g, f, ensure_ascii=False, indent=1)
        try:
            res = _req(_base(ctx) + "/prompt",
                       {"prompt": g, "client_id": "sk-" + uuid.uuid4().hex[:8]}, timeout=60)
        except urllib.error.HTTPError as e:
            detail = ""
            try:
                detail = e.read().decode("utf-8", "replace")
            except Exception:  # noqa: BLE001
                pass
            ctx.log("ComfyUI 拒绝提交：%s" % detail[:1200])
            return {"ok": False, "error": "ComfyUI 拒绝了这次提交（HTTP %d）：%s" % (e.code, detail[:800])}
        except Exception as e:  # noqa: BLE001
            return {"ok": False, "error": "连不上 ComfyUI（%s）：%s" % (_base(ctx), e)}
        pid = res.get("prompt_id")
        if not pid:
            return {"ok": False, "error": "ComfyUI 没返回 prompt_id：%s" % json.dumps(res, ensure_ascii=False)[:300]}
        return dict(meta, ok=True, prompt_id=pid)

    @ctx.route("status", ["GET"])
    def _status(body, query):
        pid = str(query.get("prompt_id") or "")
        if not pid:
            return {"ok": False, "error": "缺少 prompt_id"}
        try:
            hist = _req(_base(ctx) + "/history/" + urllib.parse.quote(pid), timeout=20)
        except Exception as e:  # noqa: BLE001
            return {"ok": False, "error": "查询进度失败：%s" % e}
        node = (hist or {}).get(pid)
        if not node:
            # 还没进 history：从队列看排第几；既不在队列也没有历史 → missing（多半是排队阶段就报错了）
            state, left = "running", None
            try:
                q = _req(_base(ctx) + "/queue", timeout=8)
                run = [x for x in (q.get("queue_running") or []) if len(x) > 1 and x[1] == pid]
                pend = [x for x in (q.get("queue_pending") or []) if len(x) > 1 and x[1] == pid]
                left = len(q.get("queue_pending") or [])
                if not run and not pend:
                    state = "missing"
            except Exception:  # noqa: BLE001
                pass
            return {"ok": True, "state": state, "outputs": [], "ahead": left}
        outs, st = _outputs_from(hist, pid)
        state = "done" if outs else ("error" if str(st.get("status_str")) == "error" else "running")
        if state == "done":
            _cache(ctx, pid, outs)
        for o in outs:
            o["url"] = "/api/plugin/%s/view?%s" % (ID, urllib.parse.urlencode(
                {"prompt_id": pid, "filename": o["filename"], "subfolder": o["subfolder"],
                 "type": o["type"]}))
        return {"ok": True, "state": state, "outputs": outs, "status": st,
                "out_dir": _out_dir(ctx, pid) if state == "done" else ""}

    @ctx.route("view", ["GET"])
    def _view(body, query):
        name = os.path.basename(str(query.get("filename") or ""))
        pid = str(query.get("prompt_id") or "")
        ctype = _mime_of(name)
        if pid and name:
            p = os.path.join(_out_dir(ctx, pid), name)
            if os.path.exists(p) and os.path.getsize(p) > 0:
                with open(p, "rb") as f:
                    return {"_raw": {"mime": ctype, "data": f.read()}}
        qs = urllib.parse.urlencode({"filename": query.get("filename", ""),
                                     "subfolder": query.get("subfolder", ""),
                                     "type": query.get("type", "output")})
        try:
            with urllib.request.urlopen(_base(ctx) + "/view?" + qs, timeout=180) as r:
                data = r.read()
                ctype = r.headers.get("Content-Type") or ctype
        except Exception as e:  # noqa: BLE001
            return {"ok": False, "error": "取文件失败：%s" % e}
        if pid and name and data:
            try:
                with open(os.path.join(_out_dir(ctx, pid), name), "wb") as f:
                    f.write(data)
            except Exception:  # noqa: BLE001
                pass
        return {"_raw": {"mime": ctype, "data": data}}

    @ctx.route("cancel", ["POST"])
    def _cancel(body, query):
        pid = str(body.get("prompt_id") or query.get("prompt_id") or "")
        try:
            _req(_base(ctx) + "/interrupt", {}, timeout=8)
        except Exception as e:  # noqa: BLE001
            return {"ok": False, "error": "中断失败：%s" % e}
        return {"ok": True, "note": "已请求中断当前任务"}