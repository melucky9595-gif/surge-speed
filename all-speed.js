// 全部节点下载测速（通用版，第十一版）
//
// 第十一版：全部节点都测，不只前几名。延迟没过的也下，
// 万一延迟那步是误杀，下载还能救回来。最后按下载速度排好名，
// 失败的排最后。一趟 16 个节点，每名下 1 兆，总共 16 兆流量。
// 第七版：失败也要把原因写出来。第六版跑完了但通知只说下载一个都没通，
// 看不出是延迟没过还是下载没过。这一版延迟测完先发一条通知，
// 最后没跑出结果也把每个节点的失败原因贴出来。
// 第六版：下载源换了。诊断三证明测速点那个地址走节点下不动，
// 10 秒就超时、一个字节都没下来，直连却能下；缓存飞走同一个节点
// 1.3 秒就下完了 1 兆。所以改用缓存飞的 5 兆文件测速。
// 按克劳德评审清单改的，改动都在这：
// 1. 节点来源：总组里匹配不上，就取全部有标识符的外部节点，去重，通知写明来源；
//    不再拿名字当标识符兜底，外部节点按名字走不通。
// 2. 备用路径过滤直连、拒绝、子组名，不拿它们当节点测。
// 3. 通知和日志里带版本号，先排除跑的还是旧版。
// 4. 加了 270 秒看门狗，回调一直不回来也能收尾出榜。
// 5. 延迟超时改回 5 秒，通知写明延迟通过、失败、没测各多少个。
// 6. 先小步跑通：只取前 4 名，每名下 5 兆文件（约 20 兆），下载超时 25 秒；
//    跑通以后再把前几名和文件大小往上加。
// 做法还是不切总组，直接用节点标识符走节点，总组原来的选择不动。
//
// 流程：先用接口拿总组里所有外部节点的标识符；
// 延迟 8 个一组并行测，只取最快的前几名；
// 再一个一个下文件计时，排好名发通知。
const VERSION = "第十一版";

let PARENT_GROUP = "♻️ ALL";
try {
  if (typeof $argument === "string" && $argument && $argument.indexOf("{{{") < 0) {
    const arg = $argument.trim();
    const m = arg.match(/GROUP\s*=\s*"?([^"]+)"?/);
    if (m && m[1]) PARENT_GROUP = m[1].trim();
    else if (arg) PARENT_GROUP = arg;
  }
} catch (e) {}

const MB = 1;                        // 测速文件大小（兆），跑通后再往上加
const TEST_URL = "https://cachefly.cachefly.net/" + MB + "mb.test";
const LAT_URL = "http://cp.cloudflare.com/generate_204";

const TIMEOUT_LAT = 5;               // 单次延迟超时（秒）
const TIMEOUT_DL = 25;               // 单次下载超时（秒）
const MAX_SIZE = -1;                 // -1 = 不限制响应体大小（按手册，0 不管用）
const CONCURRENCY = 8;               // 延迟同时测几个
const START_MS = Date.now();
const LAT_BUDGET_MS = 120000;        // 延迟阶段最多 120 秒
const TOTAL_BUDGET_MS = 240000;      // 全部最多 240 秒，留时间收尾
const WATCHDOG_MS = 270000;          // 看门狗：270 秒还没完就强制收尾

const wait = typeof setTimeout === "function"
  ? setTimeout
  : function (fn) { fn(); };

function log(m) { try { console.log("[批量测速] " + m); } catch (e) {} }

let doneCalled = false;
function finishOnce(fn) {
  if (doneCalled) return;
  doneCalled = true;
  try { fn(); } catch (e) { try { $done(); } catch (e2) {} }
}

// 拿节点清单：接口给标识符，拿不到就退回策略组名单
function getCandidates(cb) {
  const BAD = /^(DIRECT|REJECT[\w-]*)$/i;
  function fromSelectGroups() {
    try {
      if (typeof $surge !== "undefined" && $surge.selectGroupDetails) {
        const d = $surge.selectGroupDetails();
        const names = d && d.groups && d.groups[PARENT_GROUP];
        if (names && names.length) {
          return names
            .filter(function (n) { return !BAD.test(n); })
            .map(function (n) { return { name: n, id: n }; });
        }
      }
    } catch (e) {}
    return [];
  }
  try {
    if (typeof $httpAPI === "undefined") { cb(fromSelectGroups(), "按名字测，外部节点可能失败"); return; }
    $httpAPI("GET", "/v1/policies?include_external=true", null, function (result) {
      try {
        let obj = result;
        if (typeof obj === "string") { try { obj = JSON.parse(obj); } catch (e) { obj = null; } }
        const ext = (obj && obj["external-policies"]) || [];
        let list = ext.filter(function (e) { return e.identifier && e.group === PARENT_GROUP; });
        let src = "总组";
        if (!list.length && ext.length) {
          list = ext.filter(function (e) { return e.identifier; });
          src = "全部外部节点";
        }
        const seen = {};
        list = list
          .filter(function (e) { return !seen[e.identifier] && (seen[e.identifier] = 1); })
          .map(function (e) { return { name: e.name, id: e.identifier }; });
        if (list.length) { cb(list, src); return; }
      } catch (e) {}
      cb(fromSelectGroups(), "按名字测，外部节点可能失败");
    });
  } catch (e) {
    cb(fromSelectGroups(), "按名字测，外部节点可能失败");
  }
}

function main() {
  try { console.log("all-speed " + VERSION + " start，总组=" + PARENT_GROUP); } catch (e) {}
  getCandidates(function (nodes, sourceNote) {
    if (!nodes || nodes.length === 0) {
      finishOnce(function () {
        try { $notification.post("批量测速没找到节点", "", VERSION + "：总组 " + PARENT_GROUP + " 里没找到节点，先确认订阅拉到了、总组名字没改。"); } catch (e) {}
        $done();
      });
      return;
    }

    const latResults = [];
    const results = [];
    let latFailed = 0;
    let latSkipped = 0;

    function finish() {
      function rank(r) { return r.error ? 2 : (r.capped ? 1 : 0); }
      results.sort(function (a, b) {
        if (rank(a) !== rank(b)) return rank(a) - rank(b);
        if (a.capped) return a.seconds - b.seconds;
        return (b.speed || 0) - (a.speed || 0);
      });
      const okCount = results.filter(function (r) { return !r.error; }).length;
      const lines = results.map(function (r, i) {
        if (r.error) return (i + 1) + ". " + r.name + "：失败（" + r.error + "）";
        if (r.capped) return (i + 1) + ". " + r.name + " — 达到大小上限，耗时 " + r.seconds.toFixed(1) + " 秒（越短越快）";
        return (i + 1) + ". " + r.name + " — " + r.speed.toFixed(2) + " 兆/秒（" + r.seconds.toFixed(1) + " 秒，延迟 " + (r.latency == null ? "失败" : r.latency + " 毫秒") + "）";
      });
      const top = results.filter(function (r) { return !r.error && !r.capped; })[0] ||
        results.filter(function (r) { return !r.error && r.capped; })[0];
      const content =
        "批量测速" + VERSION + "　来源：" + (sourceNote || "总组") + "\n" +
        "测速文件：" + MB + "兆　节点数：" + nodes.length +
        "（延迟通过 " + latResults.length + "，失败 " + latFailed + "，没测 " + latSkipped + "，下载成功 " + okCount + "）\n\n" +
        lines.join("\n");
      finishOnce(function () {
        try {
          if (top && !top.capped) $notification.post("批量测速完成", "最快：" + top.name + " " + top.speed.toFixed(2) + " 兆/秒", lines.slice(0, 5).join("\n"), { action: "clipboard", text: content });
          else if (top) $notification.post("批量测速完成", "最快（按耗时）：" + top.name + " " + top.seconds.toFixed(1) + " 秒", lines.slice(0, 5).join("\n"), { action: "clipboard", text: content });
          else $notification.post("批量测速没跑出结果", "", content, { action: "clipboard", text: content });
        } catch (e) {}
        try { $surge.logbook("批量测速" + VERSION + "完成" + (top ? ("，最快 " + top.name + (top.capped ? "（按耗时）" : " " + top.speed.toFixed(2) + " 兆/秒")) : "")); } catch (e) {}
        if ($script && $script.type === "panel") {
          $done({ title: "全部节点下载测速", content: content, style: "info" });
        } else {
          $done();
        }
      });
    }

    // 看门狗：270 秒还没完就强制收尾，不挂到 300 秒被强杀
    try {
      if (typeof setTimeout === "function") {
        setTimeout(function () { if (!doneCalled) finish(); }, WATCHDOG_MS);
      }
    } catch (e) {}

    // 延迟：8 个一组并行测，不切组
    function latencyPhase(done) {
      let nextIndex = 0;
      let running = 0;
      let finished = false;
      function checkDone() {
        if (finished) return;
        if (nextIndex >= nodes.length && running === 0) {
          finished = true;
          done();
        }
      }
      function launch() {
        if (finished) return;
        if (Date.now() - START_MS > LAT_BUDGET_MS) {
          latSkipped = nodes.length - nextIndex;
          nextIndex = nodes.length;
          checkDone();
          return;
        }
        while (running < CONCURRENCY && nextIndex < nodes.length) {
          const c = nodes[nextIndex++];
          running++;
          const start = Date.now();
          $httpClient.get({ url: LAT_URL, policy: c.id, timeout: TIMEOUT_LAT }, function (error, response) {
            running--;
            const ms = Date.now() - start;
            const ok = !error && response && (response.status === 204 || response.status === 200 || response.statusCode === 204 || response.statusCode === 200);
            if (ok) latResults.push({ name: c.name, id: c.id, latency: ms });
            else { latFailed++; latResults.push({ name: c.name, id: c.id, latency: null }); }
            launch();
            checkDone();
          });
        }
        checkDone();
      }
      launch();
    }

    // 下载：全部节点都测，串行下文件，互不抢带宽，最后按速度排好名
    function downloadPhase(shortlist) {
      let index = 0;
      function next() {
        if (index >= shortlist.length || Date.now() - START_MS > TOTAL_BUDGET_MS) {
          if (index < shortlist.length) {
            for (let k = index; k < shortlist.length; k++) {
              results.push({ name: shortlist[k].name, latency: shortlist[k].latency, error: "时间到了没测" });
            }
          }
          finish();
          return;
        }
        const item = shortlist[index++];
        attempt(item, 0);
      }
      function attempt(item, tries) {
        const start = Date.now();
        $httpClient.get({
          url: TEST_URL,
          policy: item.id,
          timeout: TIMEOUT_DL,
          "max-size": MAX_SIZE,
          "binary-mode": true
        }, function (error, response, data) {
          const elapsed = (Date.now() - start) / 1000;
          const bytes = data && data.byteLength ? data.byteLength : (data && data.length ? data.length : 0);
          if (response && response.status === 429 && tries < 1) {
            wait(function () { attempt(item, tries + 1); }, 1000);
            return;
          }
          log(item.name + " 下载：错=" + error + "，状态=" + (response && (response.status || response.statusCode)) + "，字节=" + bytes + "，用时 " + elapsed.toFixed(2) + " 秒");
          if (!error && response && response.status >= 200 && response.status < 300 && bytes > 0 && elapsed > 0) {
            results.push({ name: item.name, latency: item.latency, speed: bytes / elapsed / 1048576, seconds: elapsed });
          } else if (error && /size limit|too large/i.test(String(error))) {
            results.push({ name: item.name, latency: item.latency, seconds: elapsed, capped: true });
          } else {
            results.push({ name: item.name, latency: item.latency, error: error || (response ? "HTTP " + response.status : "请求失败") });
          }
          wait(next, 200);
        });
      }
      next();
    }

    latencyPhase(function () {
      latResults.sort(function (a, b) { return (a.latency == null ? 999999 : a.latency) - (b.latency == null ? 999999 : b.latency); });
      const shortlist = latResults.slice();
      log("延迟测完：通过 " + (latResults.length - latFailed) + "，失败 " + latFailed + "，没测 " + latSkipped + "，下载全部 " + shortlist.length + " 个");
      try { $notification.post("延迟测完了", "", VERSION + "：通过 " + (latResults.length - latFailed) + "，失败 " + latFailed + "，没测 " + latSkipped + "，全部 " + shortlist.length + " 个都下，不只前几名"); } catch (e) {}
      if (!shortlist.length) { finish(); return; }
      downloadPhase(shortlist);
    });
  });
}

try { main(); } catch (e) {
  finishOnce(function () {
    try { $notification.post("批量测速出错了", "", String(e)); } catch (e2) {}
    $done();
  });
}
