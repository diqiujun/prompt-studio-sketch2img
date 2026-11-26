/* 草图生图插件 · 面板脚本：画布 + 提示词 → ComfyUI（Qwen-Image-2.1 编辑工作流） */
(function () {
  if (!window.PSPlugin) return;
  var API = "/api/plugin/sketch2img/";

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function render(el, api) {
    var S = {
      W: 1024, H: 1024, sizes: [], tool: "pen", color: "#111111", width: 8,
      pressure: true, pmin: 0.18, penSeen: false,
      undo: [], base: null, busy: false, last: null, cur: "", ahead: null
    };

    el.innerHTML =
      '<div class="sk-page">' +

      /* ---- 左：画布 ---- */
      '  <div class="sk-col">' +
      '    <div class="sk-card">' +
      '      <div class="sk-head">' +
      '        <span class="sk-dot" id="skDot" title="ComfyUI 连接状态"></span>' +
      '        <span class="mini" id="skConn">检测中…</span>' +
      '        <span style="flex:1"></span>' +
      '        <span class="sk-cap" id="skSize2" title="画布在屏幕上的显示尺寸（随窗口自适应）"></span>' +
      '        <select class="sk-sel" id="skSize" title="输出尺寸（画布同步）"></select>' +
      '      </div>' +
      '      <div class="sk-wrap" id="skWrap">' +
      '        <div class="sk-stage" id="skStage">' +
      '          <canvas id="skBase"></canvas>' +
      '          <canvas id="skDraw"></canvas>' +
      '          <div class="sk-hint" id="skHint">在这里画大概：人物位置、姿势、大结构</div>' +
      '        </div>' +
      '      </div>' +
      '      <div class="sk-tools">' +
      '        <span class="sk-seg">' +
      '          <button class="sk-tool on" data-tool="pen" title="画笔（画线条）" aria-label="画笔"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20l4.6-1.2L18.2 9.2a2.1 2.1 0 0 0-3-3L5.6 15.8 4 20z"/><path d="M14.6 5.6l3.8 3.8"/></svg></button>' +
      '          <button class="sk-tool" data-tool="eraser" title="橡皮（擦掉笔画，底图不受影响）" aria-label="橡皮"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 19.5H20"/><path d="M15.6 4.6l3.8 3.8a1.6 1.6 0 0 1 0 2.3l-7.3 7.3a1.6 1.6 0 0 1-2.3 0l-3.8-3.8a1.6 1.6 0 0 1 0-2.3l7.3-7.3a1.6 1.6 0 0 1 2.3 0z"/></svg></button>' +
      '        </span>' +
      '        <span class="sk-slider">' +
      '          <input type="range" id="skW" min="1" max="80" value="8" title="笔刷粗细">' +
      '          <span class="sk-wv" id="skWv">8</span>' +
      '        </span>' +
      '        <span class="sk-press" id="skPressWrap" title="数位板压感：按压力改变线条粗细（鼠标/触摸没有压感时按满压画）">' +
      '          <label class="sk-press-l" title="开启/关闭压感"><input type="checkbox" id="skPress" checked><span>压感</span></label>' +
      '          <i class="sk-pbar" title="当前压力：用笔在画布上划一下就会动"><b id="skPv"></b></i>' +
      '          <input type="range" id="skPmin" min="0" max="0.8" step="0.02" value="0.18" title="压感下限：最轻的笔画 = 笔宽 × 这个比例（默认 0.18）">' +
      '        </span>' +
      '        <span class="sk-colors" id="skColors">' +
      '          <i data-c="#111111" class="on" style="background:#111111"></i>' +
      '          <i data-c="#ffffff" style="background:#fff"></i>' +
      '          <i data-c="#8a8f98" style="background:#8a8f98"></i>' +
      '          <i data-c="#e5484d" style="background:#e5484d"></i>' +
      '          <i data-c="#5aa8ff" style="background:#5aa8ff"></i>' +
      '          <i data-c="#3ddc97" style="background:#3ddc97"></i>' +
      '          <i data-c="#f5a524" style="background:#f5a524"></i>' +
      '        </span>' +
      '        <span style="flex:1"></span>' +
      '        <button class="sk-ibtn" id="skZoom" title="全屏画布（Esc 退出）" aria-label="全屏画布"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4.5H4.5V9"/><path d="M15 4.5h4.5V9"/><path d="M15 19.5h4.5V15"/><path d="M9 19.5H4.5V15"/></svg></button>' +
      '      </div>' +
      '      <div class="sk-row sk-actions">' +
      '        <button class="btn sm" id="skUndo" title="撤销上一笔"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5.5L4 10.5l5 5"/><path d="M4 10.5h9.5a5.5 5.5 0 0 1 0 11H8"/></svg>撤销</button>' +
      '        <button class="btn sm" id="skClear" title="清空笔画（底图保留）"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 7h14"/><path d="M9.5 7V4.8h5V7"/><path d="M7.2 7l.9 12.2h7.8L16.8 7"/><path d="M10.4 10.6v5.6M13.6 10.6v5.6"/></svg>清空</button>' +
      '        <span class="sk-div" aria-hidden="true"></span>' +
      '        <button class="btn sm" id="skRefBase" title="把 PM 里的第一张参考图铺成底图，在上面描">底图←参考图</button>' +
      '        <button class="btn sm" id="skFileBase" title="选一张本地图片当底图">底图←文件</button>' +
      '        <button class="btn sm ghost" id="skNoBase" title="去掉底图">去掉底图</button>' +
      '      </div>' +
      '    </div>' +
      '    <div class="sk-out" id="skOut"></div>' +
      '  </div>' +

      /* ---- 右：参数 ---- */
      '  <div class="sk-col sk-side">' +
      '    <div class="sk-card">' +
      '      <label class="sk-lb">提示词 <span class="mini" id="skCnt"></span></label>' +
      '      <textarea class="sk-ta" id="skPrompt" rows="6" placeholder="这一张要什么画面：主体、穿着、场景、光线、风格；画中要出现的文字用引号括起来。"></textarea>' +
      '      <div class="sk-row">' +
      '        <button class="btn sm" id="skFromDesc" title="取「内容描述」里的文字">取描述</button>' +
      '        <button class="btn sm" id="skFromResult" title="取上一次生成的提示词">取结果</button>' +
      '      </div>' +
      '      <div class="sk-opts">' +
      '        <label class="sk-opt" title="让工作流自带的 Qwen3.5 先把你的口语句子润色成精确的编辑指令"><input type="checkbox" id="skEnh" checked><span class="sk-opt-t">自动润色</span></label>' +
      '        <label class="sk-opt" title="勾上：用草图当初始 latent，形状/构图更贴你的线稿；不勾：自由重绘，只看线条表达的位置关系"><input type="checkbox" id="skStrict"><span class="sk-opt-t">贴合草图</span></label>' +
      '        <label class="sk-opt" title="参考图区第 1 张当「参考2」，第 2 张当「参考3」"><input type="checkbox" id="skUseRefs" checked><span class="sk-opt-t">带参考图</span><span class="sk-opt-n" id="skRefN">0</span></label>' +
      '      </div>' +
      '      <div class="sk-refs">' +
      '        <div class="sk-row" style="margin:2px 0 6px">' +
      '          <span class="sk-lb" style="margin:0">参考图</span>' +
      '          <span style="flex:1"></span>' +
      '          <button class="btn sm" id="skRefAdd" title="也可以把图片直接拖到这个页面上">＋ 选择图片</button>' +
      '        </div>' +
      '        <div class="sk-refstrip" id="skRefStrip"></div>' +
      '        <div class="sk-refhint">拖图片到本页就加入参考图 · 拖到画布上会同时铺成底图 · 前 2 张 → <b>image_2</b> / <b>image_3</b></div>' +
      '      </div>' +
      '      <details class="sk-adv" id="skAdv"><summary>高级 · 种子 / 步数 / 负向</summary>' +
      '        <div class="sk-adv-body">' +
      '          <div class="sk-row"><label class="sk-chk">种子 <input class="sk-inp" id="skSeed" placeholder="留空＝随机" size="10"></label>' +
      '          <label class="sk-chk">步数 <input class="sk-inp" id="skSteps" value="25" size="4"></label></div>' +
      '          <textarea class="sk-ta" id="skNeg" rows="2" placeholder="负向提示词：留空＝不改工作流原值"></textarea>' +
      '          <div class="mini" id="skMeta"></div>' +
      '        </div>' +
      '      </details>' +
      '      <div class="sk-row sk-go">' +
      '        <button class="btn pri" id="skGo"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.6l1.9 5.6 5.6 1.9-5.6 1.9L12 17.6l-1.9-5.6L4.5 10.1l5.6-1.9z"/><path d="M18.6 15.2l.9 2.5 2.5.9-2.5.9-.9 2.5-.9-2.5-2.5-.9 2.5-.9z" opacity=".75"/></svg>生成</button>' +
      '        <button class="btn sm" id="skStop" style="display:none">中断</button>' +
      '        <span class="mini" id="skStat"></span>' +
      '      </div>' +
      '      <div class="sk-bar" id="skBar" style="display:none"><i></i></div>' +
      '    </div>' +
      '  </div>' +

      '</div>';

    var $ = function (s) { return el.querySelector(s); };
    var draw = $("#skDraw"), base = $("#skBase");
    var dctx = draw.getContext("2d"), bctx = base.getContext("2d");

    /* 画布盒自适应：整页高度 = 视口剩余高度（不写死魔数），画布再按容器真实框等比 contain；
       容器还没显示（0 宽/0 高）就下一帧再算；全屏按视口算。窗口/容器一变就重排。 */
    var secEl = document.getElementById("tab-sketch2img");
    function layout() {
      if (!secEl || secEl.style.display === "none") return;
      var page = $(".sk-page");
      if (page) {
        if ((window.innerWidth || 1200) <= 1180) {
          page.style.height = "";                      /* 单列：交给 CSS 的 clamp */
        } else {
          var hd = document.querySelector("header");
          var hh = hd && hd.getBoundingClientRect ? hd.getBoundingClientRect().height : 57;
          var h = Math.max(400, (window.innerHeight || 900) - (hh || 57) - 36);
          page.style.height = Math.round(h) + "px";
        }
      }
      fitStage();
    }
    function fitStage() {
      var wrap = $("#skWrap"), st = $("#skStage");
      if (!wrap || !st) return;
      var zoom = st.classList.contains("zoom");
      var cw, ch;
      if (zoom) {
        cw = (window.innerWidth || 1200) * 0.94;
        ch = (window.innerHeight || 900) * 0.92;
      } else {
        cw = (wrap.clientWidth || 0) - 4;
        ch = (wrap.clientHeight || 0) - 8;
        if (cw < 80 || ch < 60) {
          if (!fitStage._t) fitStage._t = setTimeout(function () { fitStage._t = 0; fitStage(); }, 90);
          return;
        }
      }
      var k = Math.min(cw / S.W, ch / S.H);
      var w = Math.max(96, Math.floor(S.W * k)), h = Math.max(96, Math.floor(S.H * k));
      st.style.width = w + "px";
      st.style.height = h + "px";
      var cap = $("#skSize2");
      if (cap) cap.textContent = w + " × " + h;
    }
    el.__fit = layout;                        /* 页签切回来时由 openPage() 再算一次 */
    el.__layout = layout;

    var _raf = 0;
    function schedule() {
      if (_raf) return;
      var raf = window.requestAnimationFrame || function (f) { return setTimeout(f, 16); };
      _raf = raf(function () { _raf = 0; layout(); });
    }
    window.addEventListener("resize", schedule);
    if (window.visualViewport) {
      try { window.visualViewport.addEventListener("resize", schedule); } catch (e) { /* ignore */ }
    }
    if (typeof ResizeObserver !== "undefined") {
      try {
        var ro = new ResizeObserver(function () { schedule(); });
        ro.observe($("#skWrap"));
        if (secEl) ro.observe(secEl);
      } catch (e) { /* ignore */ }
    }

    /* ---------------- 画布 ---------------- */
    function setSize(w, h, keep) {
      var old = null, oldBase = null;
      if (keep && draw.width && draw.height) {
        old = document.createElement("canvas");
        old.width = draw.width; old.height = draw.height;
        old.getContext("2d").drawImage(draw, 0, 0);
        oldBase = document.createElement("canvas");
        oldBase.width = base.width; oldBase.height = base.height;
        oldBase.getContext("2d").drawImage(base, 0, 0);
      }
      S.W = w; S.H = h;
      [draw, base].forEach(function (c) { c.width = w; c.height = h; });
      dctx = draw.getContext("2d");
      bctx = base.getContext("2d");
      dctx.lineCap = "round"; dctx.lineJoin = "round";
      if (S.base) paintBase();
      else { bctx.clearRect(0, 0, w, h); }
      if (old) {
        var k = Math.min(w / old.width, h / old.height);
        var dw = old.width * k, dh = old.height * k;
        dctx.drawImage(old, (w - dw) / 2, (h - dh) / 2, dw, dh);
      }
      S.undo = [];
      fitStage();
    }

    function paintBase() {
      bctx.clearRect(0, 0, S.W, S.H);
      if (!S.base) return;
      var iw = S.base.naturalWidth || S.base.width, ih = S.base.naturalHeight || S.base.height;
      if (!iw || !ih) return;
      var k = Math.max(S.W / iw, S.H / ih);           // cover：铺满画布
      var dw = iw * k, dh = ih * k;
      bctx.drawImage(S.base, (S.W - dw) / 2, (S.H - dh) / 2, dw, dh);
    }

    function setBase(src) {
      if (!src) { S.base = null; bctx.clearRect(0, 0, S.W, S.H); return; }
      var im = new Image();
      im.onload = function () { S.base = im; paintBase(); };
      im.onerror = function () { api.toast("底图加载失败", "e"); };
      im.src = src;
    }

    function snapshot() {
      try {
        S.undo.push(draw.toDataURL("image/png"));
        if (S.undo.length > 12) S.undo.shift();
      } catch (e) { /* ignore */ }
    }

    function undo() {
      var d = S.undo.pop();
      if (!d) { api.toast("没有可撤销的笔画"); return; }
      var im = new Image();
      im.onload = function () {
        dctx.clearRect(0, 0, S.W, S.H);
        dctx.drawImage(im, 0, 0, S.W, S.H);
      };
      im.src = d;
    }

    function pos(ev) {
      var r = draw.getBoundingClientRect();
      return { x: (ev.clientX - r.left) * draw.width / r.width,
               y: (ev.clientY - r.top) * draw.height / r.height };
    }

    var drawing = false, lastPt = null, lastP = 1;

    /* 把一次 pointermove 拆成浏览器缓存的多个采样点（数位板每秒几百个点，不拆会画成折线） */
    function evPts(ev) {
      if (ev.getCoalescedEvents) {
        try {
          var cs = ev.getCoalescedEvents();
          if (cs && cs.length) return cs;
        } catch (e) { /* ignore */ }
      }
      return [ev];
    }
    /* 压力：0~1；笔抬起/悬停会报 0，沿用上一次的值，别把线抽死 */
    function pressOf(ev) {
      var p = typeof ev.pressure === "number" ? ev.pressure : 0;
      if (p > 0) { lastP = p; return p; }
      return lastP || 0.5;
    }
    /* 压力 → 实际线宽 */
    function widthOf(p) {
      if (!S.pressure) return S.width;
      var k = S.pmin + (1 - S.pmin) * p;
      return Math.max(0.5, S.width * k);
    }
    function showP(p) {
      var b = $("#skPv");
      if (b) b.style.width = Math.round(Math.max(0, Math.min(1, p)) * 100) + "%";
    }

    function begin(ev) {
      if (ev.button !== undefined && ev.button !== 0 && ev.pointerType === "mouse") return;
      ev.preventDefault();
      snapshot();
      drawing = true;
      lastPt = pos(ev);
      lastP = pressOf(ev);
      showP(lastP);
      try { draw.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
      seg(lastPt, lastPt, widthOf(lastP), widthOf(lastP));
      hideHint();
    }
    function move(ev) {
      if (!drawing) return;
      ev.preventDefault();
      var list = evPts(ev);
      for (var i = 0; i < list.length; i++) {
        var e = list[i] || ev;
        var p = pressOf(e);
        var pt = pos(e);
        var w2 = widthOf(p);
        seg(lastPt, pt, widthOf(lastP), w2);
        lastPt = pt;
        lastP = p;
      }
      showP(lastP);
    }
    function end() { drawing = false; lastPt = null; }

    /* 一段笔触：两端宽度不同的梯形 + 圆头，压力一变粗细就跟着变 */
    function seg(a, b, wa, wb) {
      dctx.save();
      dctx.globalCompositeOperation = S.tool === "eraser" ? "destination-out" : "source-over";
      dctx.fillStyle = S.color;
      var dx = b.x - a.x, dy = b.y - a.y;
      var d = Math.sqrt(dx * dx + dy * dy);
      if (d < 0.02) {
        dctx.beginPath();
        dctx.arc(b.x, b.y, Math.max(0.3, wb / 2), 0, Math.PI * 2);
        dctx.fill();
      } else {
        var nx = -dy / d, ny = dx / d;
        dctx.beginPath();
        dctx.moveTo(a.x + nx * wa / 2, a.y + ny * wa / 2);
        dctx.lineTo(b.x + nx * wb / 2, b.y + ny * wb / 2);
        dctx.lineTo(b.x - nx * wb / 2, b.y - ny * wb / 2);
        dctx.lineTo(a.x - nx * wa / 2, a.y - ny * wa / 2);
        dctx.closePath();
        dctx.fill();
        /* 关节补圆：折线拐弯处不留缺口 */
        dctx.beginPath();
        dctx.arc(b.x, b.y, Math.max(0.3, wb / 2), 0, Math.PI * 2);
        dctx.fill();
      }
      dctx.restore();
    }

    /* 旧接口保留：外部若还调 stroke(a,b) 就走满压 */
    function stroke(a, b) { seg(a, b, widthOf(lastP), widthOf(lastP)); }

    draw.addEventListener("pointerdown", begin);
    draw.addEventListener("pointermove", move);
    draw.addEventListener("pointerup", end);
    draw.addEventListener("pointercancel", end);
    draw.addEventListener("pointerleave", function (e) { if (drawing && e.buttons === 0) end(); });
    draw.style.touchAction = "none";

    function hideHint() { var h = $("#skHint"); if (h) h.style.display = "none"; }

    /* ---------------- 工具 ---------------- */
    el.querySelectorAll(".sk-tool").forEach(function (b) {
      b.onclick = function () {
        S.tool = b.dataset.tool;
        el.querySelectorAll(".sk-tool").forEach(function (x) { x.classList.toggle("on", x === b); });
      };
    });
    $("#skW").oninput = function () { S.width = Number(this.value) || 8; $("#skWv").textContent = S.width; };
    $("#skPress").onchange = function () {
      S.pressure = !!this.checked;
      $("#skPressWrap").classList.toggle("off", !S.pressure);
      api.toast(S.pressure ? "压感：开（线条粗细跟压力走）" : "压感：关（所有笔画一样粗）");
    };
    $("#skPmin").oninput = function () {
      S.pmin = Math.max(0, Math.min(0.8, Number(this.value) || 0));
    };
    (function () {                       /* 检测到笔就把上限滤镜关掉，直接用真压感 */
      var st = $("#skStage");
      if (!st) return;
      st.addEventListener("pointerdown", function (e) {
        if (e.pointerType === "pen" && !S.penSeen) {
          S.penSeen = true;
          $("#skPressWrap").classList.add("pen");
          api.toast("检测到数位笔：压感已生效（工具条上的小条＝当前压力）");
        }
      }, { passive: true });
    })();
    el.querySelectorAll("#skColors i").forEach(function (i) {
      i.onclick = function () {
        S.color = i.dataset.c;
        el.querySelectorAll("#skColors i").forEach(function (x) { x.classList.toggle("on", x === i); });
        if (S.tool === "eraser") {
          S.tool = "pen";
          el.querySelectorAll(".sk-tool").forEach(function (x) { x.classList.toggle("on", x.dataset.tool === "pen"); });
        }
      };
    });
    /* 放大画布：整块 stage 按视口等比放到中央（同样走 fitStage 的 contain 算法） */
    function toggleZoom(on) {
      var stage = $("#skStage");
      var zoom = on === undefined ? !stage.classList.contains("zoom") : !!on;
      if (zoom === stage.classList.contains("zoom")) return;
      stage.classList.toggle("zoom", zoom);
      $("#skZoom").classList.toggle("on", zoom);
      document.body.classList.toggle("sk-zoomed", zoom);
      fitStage();
      if (zoom) api.toast("全屏画布：Esc 退出");
    }
    $("#skZoom").onclick = function () { toggleZoom(); };
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      if (!$("#skStage").classList.contains("zoom")) return;
      e.preventDefault();
      toggleZoom(false);
    });
    /* 页面层要在「关页/切页签/Esc」时先把全屏收掉，否则全屏浮层会留在别的页面上 */
    el.__isZoom = function () { return $("#skStage").classList.contains("zoom"); };
    el.__unzoom = function () { toggleZoom(false); };

    $("#skUndo").onclick = undo;
    $("#skClear").onclick = function () {
      snapshot();
      dctx.clearRect(0, 0, S.W, S.H);
      api.toast("笔画已清空");
    };
    $("#skRefBase").onclick = function () {
      var imgs = (api.images && api.images()) || [];
      if (!imgs.length) { api.toast("参考图是空的：先在左边加一张参考图", "e"); return; }
      setBase(imgs[0].data_url);
      api.toast("已铺底图（第 1 张参考图）");
    };
    $("#skFileBase").onclick = function () { $("#skFile").click(); };
    $("#skNoBase").onclick = function () { setBase(null); api.toast("底图已去掉"); };

    var fileIn = document.createElement("input");
    fileIn.type = "file"; fileIn.accept = "image/*"; fileIn.id = "skFile"; fileIn.style.display = "none";
    el.appendChild(fileIn);
    fileIn.onchange = function () {
      var f = fileIn.files && fileIn.files[0];
      if (!f) return;
      var fr = new FileReader();
      fr.onload = function () { setBase(fr.result); api.toast("已铺底图：" + f.name); };
      fr.readAsDataURL(f);
      fileIn.value = "";
    };

    /* ---------------- 提示词 ---------------- */
    function syncCnt() { $("#skCnt").textContent = ($("#skPrompt").value || "").length + " 字"; }
    $("#skPrompt").oninput = syncCnt;
    $("#skFromDesc").onclick = function () {
      var src = document.querySelector("#content");
      if (!src || !src.value.trim()) { api.toast("左边「内容描述」是空的", "e"); return; }
      $("#skPrompt").value = src.value.trim();
      syncCnt();
      api.toast("已取「内容描述」");
    };
    $("#skFromResult").onclick = function () {
      var box = document.querySelector("#result");
      var txt = ((box && box.textContent) || "").trim();
      if (!txt) { api.toast("右边还没有生成结果", "e"); return; }
      $("#skPrompt").value = txt;
      syncCnt();
      api.toast("已取生成结果（" + txt.length + " 字）");
    };

    /* ---------------- 尺寸 ---------------- */
    function fillSizes(list, cur) {
      var sel = $("#skSize");
      sel.innerHTML = (list || []).map(function (s) {
        return '<option value="' + s.w + "x" + s.h + '">' + esc(s.label) + "</option>";
      }).join("");
      if (cur && cur.w) sel.value = cur.w + "x" + cur.h;
      if (!sel.value && sel.options.length) sel.selectedIndex = 0;
      applySize();
    }
    function applySize() {
      var v = ($("#skSize").value || "1024x1024").split("x");
      setSize(Number(v[0]) || 1024, Number(v[1]) || 1024, true);
    }
    $("#skSize").onchange = function () {
      applySize();
      api.toast("画布 " + S.W + "×" + S.H + "（原笔画已按比例保留）");
    };

    /* ---------------- 连接 / 信息 ---------------- */
    async function boot() {
      try {
        var r = await (await fetch(API + "info")).json();
        if (r.ok) {
          S.sizes = r.sizes || [];
          fillSizes(S.sizes, r.size);
          $("#skSteps").value = r.steps || 25;
          $("#skMeta").textContent = "工作流：" + (r.model || "?") + " · " + (r.file || "");
        }
      } catch (e) { /* ignore */ }
      ping();
      setInterval(ping, 15000);
      refreshRefN();
      setInterval(refreshRefN, 3000);
    }
    function refreshRefN() {
      var ims = (api.images && api.images()) || [];
      $("#skRefN").textContent = String(ims.length);
      var nEl = $("#skUseRefs");
      if (nEl && nEl.parentNode && nEl.parentNode.classList) nEl.parentNode.classList.toggle("off", !ims.length);
      var strip = $("#skRefStrip");
      if (!strip) return;
      if (!ims.length) {
        strip.innerHTML = '<span class="sk-empty">还没有参考图 · 拖图片进来，或点右上「＋ 选择图片」</span>';
        return;
      }
      strip.innerHTML = ims.map(function (im, i) {
        var tag = i === 0 ? "→ image_2" : i === 1 ? "→ image_3" : "不送进工作流";
        return '<span class="sk-thumb' + (i > 1 ? " off" : "") + '" title="第 ' + (i + 1) + ' 张 · ' +
          esc(im.role || "参考图") + " · " + tag + '"><img src="' + esc(im.data_url) + '" alt=""><i>' + (i + 1) + "</i></span>";
      }).join("");
    }

    /* ---------------- 参考图：拖进来 / 选进来 / 粘贴 ---------------- */
    var refIn = document.createElement("input");
    refIn.type = "file";
    refIn.accept = "image/*";
    refIn.multiple = true;
    refIn.style.display = "none";
    el.appendChild(refIn);
    $("#skRefAdd").onclick = function () { refIn.click(); };
    refIn.onchange = function () {
      var fs = Array.prototype.slice.call(refIn.files || []);
      refIn.value = "";
      addRefs(fs);
    };

    function shrinkFile(f) {
      return new Promise(function (res, rej) {
        var rd = new FileReader();
        rd.onload = function () {
          var raw = rd.result;
          if (f.size < 380 * 1024) return res(raw);      /* 小图原样用 */
          var im = new Image();
          im.onload = function () {
            var sc = Math.min(1, 1568 / Math.max(im.width, im.height));
            var c = document.createElement("canvas");
            c.width = Math.max(1, Math.round(im.width * sc));
            c.height = Math.max(1, Math.round(im.height * sc));
            c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
            res(c.toDataURL("image/jpeg", 0.92));
          };
          im.onerror = function () { rej(new Error("图片解码失败")); };
          im.src = raw;
        };
        rd.onerror = function () { rej(new Error("读取文件失败")); };
        rd.readAsDataURL(f);
      });
    }

    async function addRefs(files, asBase) {
      var list = Array.prototype.slice.call(files || []).filter(function (f) {
        return f && f.type && f.type.indexOf("image/") === 0;
      });
      if (!list.length) { api.toast("这里只接受图片文件", "e"); return; }
      var ok = 0, first = null;
      for (var i = 0; i < list.length; i++) {
        try {
          var url = await shrinkFile(list[i]);
          if (first === null) first = url;
          await api.insertImage(url, "参考图");
          ok++;
        } catch (e) {
          api.toast((e && e.message) || "加参考图失败", "e");
          break;
        }
      }
      if (asBase && first) setBase(first);
      refreshRefN();
      if (!ok) return;
      var n = ((api.images && api.images()) || []).length;
      api.toast("已加入 " + ok + " 张参考图（现在 " + n + " 张" +
        (n > 2 ? "，只有前 2 张会送进工作流" : "") + "）" + (asBase ? "，并铺成了底图" : ""));
    }

    function hasFiles(e) {
      var t = (e.dataTransfer && e.dataTransfer.types) || [];
      for (var i = 0; i < t.length; i++) if (t[i] === "Files") return true;
      return false;
    }
    ["dragenter", "dragover"].forEach(function (ev) {
      el.addEventListener(ev, function (e) {
        if (!hasFiles(e)) return;
        e.preventDefault();
        try { e.dataTransfer.dropEffect = "copy"; } catch (err) { }
        el.classList.add("sk-dragging");
      });
    });
    el.addEventListener("dragleave", function (e) {
      if (!e.relatedTarget || !el.contains(e.relatedTarget)) el.classList.remove("sk-dragging");
    });
    el.addEventListener("drop", function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      el.classList.remove("sk-dragging");
      var onStage = !!(e.target && e.target.closest && e.target.closest("#skStage"));
      addRefs(e.dataTransfer.files, onStage);
    });
    /* 宿主在「提示词撰写」页也监听粘贴：它先处理过就让位（defaultPrevented） */
    document.addEventListener("paste", function (e) {
      if (e.defaultPrevented) return;
      var sec = document.getElementById("tab-sketch2img");
      if (!sec || sec.style.display === "none") return;
      var items = (e.clipboardData || {}).items || [], fs = [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].kind === "file" && String(items[i].type).indexOf("image/") === 0) fs.push(items[i].getAsFile());
      }
      if (fs.length) { e.preventDefault(); addRefs(fs); }
    });
    async function ping() {
      try {
        var r = await (await fetch(API + "ping")).json();
        var dot = $("#skDot"), t = $("#skConn");
        if (r.ok) {
          dot.className = "sk-dot ok";
          t.textContent = (r.device || "ComfyUI") + (r.vram_total ? " · " + Math.round(r.vram_total / 1073741824) + " GB" : "");
          t.title = r.comfy || "";
        } else {
          dot.className = "sk-dot bad";
          t.textContent = "ComfyUI 没连上";
          t.title = r.error || "";
        }
      } catch (e) { /* ignore */ }
    }

    /* ---------------- 生成 ---------------- */
    function composite() {
      var c = document.createElement("canvas");
      c.width = S.W; c.height = S.H;
      var x = c.getContext("2d");
      x.fillStyle = "#ffffff";
      x.fillRect(0, 0, S.W, S.H);
      x.drawImage(base, 0, 0);
      x.drawImage(draw, 0, 0);
      return c.toDataURL("image/png");
    }

    function hasInk() {
      try {
        var d = dctx.getImageData(0, 0, S.W, S.H).data;
        for (var i = 3; i < d.length; i += 4 * 97) { if (d[i] > 0) return true; }
      } catch (e) { return true; }
      return false;
    }

    async function run() {
      if (S.busy) return;
      var prompt = ($("#skPrompt").value || "").trim();
      if (!prompt) { api.toast("先写提示词（或点「取描述」）", "e"); $("#skPrompt").focus(); return; }
      if (!S.base && !hasInk()) { api.toast("画布还是空的：画两笔，或铺一张底图", "e"); return; }
      var body = {
        prompt: prompt,
        sketch: { data_url: composite(), name: "sketch" },
        width: S.W, height: S.H,
        steps: Number($("#skSteps").value) || 25,
        enhance: $("#skEnh").checked,
        strict: $("#skStrict").checked,
        negative: ($("#skNeg").value || "").trim()
      };
      var sd = ($("#skSeed").value || "").trim();
      if (sd) body.seed = sd; else body.random_seed = true;

      if ($("#skUseRefs").checked) {
        var imgs = (api.images && api.images()) || [];
        if (imgs[0]) body.ref2 = { data_url: imgs[0].data_url, name: "ref2" };
        if (imgs[1]) body.ref3 = { data_url: imgs[1].data_url, name: "ref3" };
      }

      setBusy(true);
      $("#skOut").innerHTML = '<div class="mini">已提交，等待 ComfyUI 出图…</div>';
      var t0 = Date.now(), cnt = 0;
      var tick = setInterval(function () {
        cnt++;
        barFill().style.width = Math.min(94, 4 + cnt * 3) + "%";
        $("#skStat").textContent = "已等 " + Math.round((Date.now() - t0) / 1000) + "s";
      }, 1000);
      try {
        var r = await (await fetch(API + "run", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
        })).json();
        if (!r.ok) {
          $("#skOut").innerHTML = '<div class="mini err">' + esc(r.error || "提交失败") + "</div>";
          api.toast("提交失败", "e");
          finish(tick);
          return;
        }
        S.cur = r.prompt_id;
        $("#skStop").style.display = "";
        $("#skMeta").textContent = "本次：" + (r.used || []).join(" · ") + " · seed " + r.seed;
        poll(r.prompt_id, t0, tick);
      } catch (e) {
        $("#skOut").innerHTML = '<div class="mini err">' + esc(e.message) + "</div>";
        finish(tick);
      }
    }

    function barFill() { return $("#skBar").querySelector("i") || { style: {} }; }

    function setBusy(b) {
      S.busy = b;
      $("#skGo").disabled = b;
      $("#skBar").style.display = b ? "block" : "none";
      if (!b) { barFill().style.width = "0"; $("#skStop").style.display = "none"; }
    }
    function finish(tick) {
      clearInterval(tick);
      setBusy(false);
      $("#skStat").textContent = "";
    }

    async function poll(pid, t0, tick) {
      var miss = 0, gone = 0;
      while (Date.now() - t0 < 30 * 60 * 1000) {
        await new Promise(function (r) { setTimeout(r, 2500); });
        var r;
        try {
          r = await (await fetch(API + "status?prompt_id=" + encodeURIComponent(pid))).json();
        } catch (e) { miss++; if (miss > 8) { $("#skOut").innerHTML = '<div class="mini err">查询进度一直失败：' + esc(e.message) + "</div>"; break; } continue; }
        miss = 0;
        if (!r.ok) { $("#skOut").innerHTML = '<div class="mini err">' + esc(r.error) + "</div>"; break; }
        if (r.state === "done") {
          barFill().style.width = "100%";
          showOut(r.outputs || [], Date.now() - t0);
          api.toast("出图了");
          break;
        }
        if (r.state === "missing") {
          if (++gone >= 4) {
            $("#skOut").innerHTML = '<div class="mini err">ComfyUI 里找不到这个任务了：可能一开始就报错（缺模型/节点名不对），去 ComfyUI 的控制台看红字。</div>';
            break;
          }
        } else { gone = 0; }
        if (r.state === "error") {
          $("#skOut").innerHTML = '<div class="mini err">生成失败：' + esc(JSON.stringify(r.status || {}).slice(0, 300)) + "</div>";
          break;
        }
        if (r.ahead != null && r.ahead > 0) $("#skStat").textContent = "排队中，前面 " + r.ahead + " 个";
      }
      finish(tick);
    }

    function showOut(outs, ms) {
      if (!outs.length) { $("#skOut").innerHTML = '<div class="mini">完成了，但没有找到产物文件。</div>'; return; }
      S.last = outs;
      $("#skOut").innerHTML = '<div class="mini">用时 ' + (ms / 1000).toFixed(1) + "s</div>" +
        outs.map(function (o, i) {
          return '<div class="sk-item"><img class="sk-img" data-big="' + i + '" src="' + esc(o.url) + '" alt="">' +
            '<div class="sk-row"><span class="mini" style="flex:1">' + esc(o.filename) + "</span>" +
            '<button class="btn sm" data-ref="' + i + '">存为参考图</button>' +
            '<button class="btn sm" data-base="' + i + '">作底图</button>' +
            '<a class="btn sm" href="' + esc(o.url) + '" download="' + esc(o.filename) + '">下载</a></div></div>';
        }).join("");
      $("#skOut").querySelectorAll("[data-big]").forEach(function (b) {
        b.onclick = function () { window.open(outs[Number(b.dataset.big)].url, "_blank"); };
      });
      $("#skOut").querySelectorAll("[data-ref]").forEach(function (b) {
        b.onclick = async function () {
          try { await api.insertImage(outs[Number(b.dataset.ref)].url, "参考图"); refreshRefN(); api.toast("已加入参考图"); }
          catch (e) { api.toast(e.message, "e"); }
        };
      });
      $("#skOut").querySelectorAll("[data-base]").forEach(function (b) {
        b.onclick = function () { setBase(outs[Number(b.dataset.base)].url); api.toast("已铺成底图，可以继续改"); };
      });
    }

    $("#skGo").onclick = run;
    $("#skStop").onclick = async function () {
      try { await fetch(API + "cancel", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }); api.toast("已请求中断"); }
      catch (e) { api.toast("中断失败：" + e.message, "e"); }
    };

    setSize(1024, 1024, false);
    syncCnt();
    boot();
  }

  /* ---------------- 挂成主界面的一整页（而不是侧栏页签） ---------------- */
  var TABS = ["prompt", "translate", "history", "settings"];

  function buildPage() {
    if (document.getElementById("tab-sketch2img")) return true;
    var main = document.querySelector("main");
    var nav = document.querySelector("nav");
    var promptSec = document.getElementById("tab-prompt");
    if (!main || !nav || !promptSec) return false;

    var sec = document.createElement("section");
    sec.id = "tab-sketch2img";
    sec.style.display = "none";
    main.insertBefore(sec, promptSec.nextSibling);

    var host = document.createElement("div");
    host.className = "sk-host";
    sec.appendChild(host);

    var btn = document.createElement("button");
    btn.dataset.tab = "sketch2img";
    btn.textContent = "草图生图";
    /* 放在「提示词撰写」右边，做成第二个页签 */
    if (nav.children && nav.children.length > 1) nav.insertBefore(btn, nav.children[1]);
    else nav.appendChild(btn);

    function openPage() {
      TABS.forEach(function (t) {
        var s = document.getElementById("tab-" + t);
        if (s) s.style.display = "none";
      });
      sec.style.display = "";
      nav.querySelectorAll("button").forEach(function (b) { b.classList.toggle("on", b === btn); });
      window.scrollTo(0, 0);
      /* 刚显示出来时容器才有尺寸（隐藏时 clientWidth=0），30ms/260ms 各量一次 */
      var h = sec.querySelector(".sk-host");
      [30, 260].forEach(function (ms) {
        setTimeout(function () { if (h && h.__layout) h.__layout(); }, ms);
      });
    }
    function closePage() {
      if (host.__unzoom) host.__unzoom();        /* 别把全屏浮层带到别的页面 */
      sec.style.display = "none";
    }

    /* 捕获阶段拦：点本页签打开本页，点别的页签先收起本页（先于宿主的 showTab 执行） */
    nav.addEventListener("click", function (e) {
      var b = e.target && e.target.closest ? e.target.closest("button") : null;
      if (!b) return;
      if (b === btn) { e.preventDefault(); e.stopPropagation(); openPage(); return; }
      closePage();
    }, true);
    /* Esc 只给「退全屏画布」用，不再关页面：主界面的一页不该被一个按键藏掉 */


    try {
      render(host, window.PSPlugin);
    } catch (err) {
      host.innerHTML = '<p class="mini err">面板出错：' + esc(err && err.message) + "</p>";
    }
    PSPlugin._sketch2imgOpen = openPage;
    var m = /[?&]tab=sketch2img\b/.exec(location.search);
    if (m) setTimeout(openPage, 400);
    return true;
  }

  var tries = 0;
  function bootPage() {
    if (buildPage()) return;
    if (++tries < 80) setTimeout(bootPage, 150);
  }
  window.PSPluginSketch2Img = { open: function () { if (window.PSPlugin._sketch2imgOpen) window.PSPlugin._sketch2imgOpen(); } };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bootPage);
  else bootPage();
})();