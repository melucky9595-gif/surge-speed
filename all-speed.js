// 全部节点下载测速（通用版，第四版）
//
// 做法变了：不再一个一个切总组。
// 之前那版切总组切几十次，跑几分钟就报控制器连接已关闭。
// 这一版直接拿每个节点的标识符，用标识符走节点下文件，
// 总组原来的选择一点都不动，也不用测完再切回来。
//
// 流程：先用接口拿总组里所有外部节点的标识符；
// 延迟 8 个一组并行测，只取最快的前 8 名；
// 再一个一个下 10 兆文件计时，排好名发通知。
// 只测前 8 名是为了省流量：8 名 × 10 兆约 80 兆。
//
// 测速源：测速点文件，大小改 MB 即可。
const PARENT_GROUP = "♻️ ALL";

const TOP_N = 8;                     // 延迟前几名进下载
const MB = 10;                       // 测速文件大小（兆），想改大小只改这里
const TEST_URL = "https://speed.cloudflare.com/__down?bytes=" + (MB * 1000000);
const LAT_URL = "http://cp.cloudflare.com/generate_204";

const TIMEOUT_LAT = 3;               // 单次延迟超时（秒）
const TIMEOUT_DL = 15;               // 单次下载超时（秒）
const MAX_SIZE = 0;                  // 0 = 不限制响应体大小
const CONCURRENCY = 8;               // 延迟同时测几个
const START_MS = Date.now();
const LAT_BUDGET_MS = 120000;        // 延迟阶段最多 120 秒
const TOTAL_BUDGET_MS = 240000;      // 全部最多 240 秒，留时间收尾

const wait = typeof setTimeout === "function"
  ? setTimeout
  : function (fn) { fn(); };

let doneCalled = false;
function finishOnce(fn) {
  if (doneCalled) return;
  doneCalled = true;
  try { fn(); } catch (e) { try { $done(); } catch (e2) {} }
}

// 拿节点清单：接口给标识符，拿不到就退回策略组名单
function getCandidates(cb) {
  function fromSelectGroups() {
    try {
      if (typeof $surge !== "undefined" && $surge.selectGroupDetails) {
        const d = $surge.selectGroupDetails();
        const names = d && d.groups && d.groups[PARENT_GROUP];
        if (names && names.length) {
          return names.map(function (n) { return { name: n, id: n }; });
        }
      }
    } catch (e) {}
    return [];
  }
  try {
    if (typeof $httpAPI === "undefined") { cb(fromSelectGroups()); return; }
    $httpAPI("GET", "/v1/policies?include_external=true", null, function (result) {
      try {
        let obj = result;
        if (typeof obj === "string") { try { obj = JSON.parse(obj); } catch (e) { obj = null; } }
        const ext = obj && obj["external-policies"];
        if (ext && ext.length) {
          const list = [];
          for (let i = 0; i < ext.length; i++) {
            if (ext[i].group === PARENT_GROUP) {
              list.push({ name: ext[i].name, id: ext[i].identifier || ext[i].name });
            }
          }
          if (list.length) { cb(list); return; }
        }
      } catch (e) {}
      cb(fromSelectGroups());
    });
  } catch (e) {
    cb(fromSelectGroups());
  }
}

function main() {
  getCandidates(function (nodes) {
    if (!nodes || nodes.length === 0) {
      finishOnce(function () {
        try { $notification.post("批量测速没找到节点", "", "总组 " + PARENT_GROUP + " 里没找到节点，先确认订阅拉到了、总组名字没改。"); } catch (e) {}
        $done();
      });
      return;
    }

    const latResults = [];
    const results = [];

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
        return (i + 1) + ". " + r.name + " — " + r.speed.toFixed(2) + " 兆/秒（" + r.seconds.toFixed(1) + " 秒，延迟 " + r.latency + " 毫秒）";
      });
      const top = results.filter(function (r) { return !r.error && !r.capped; })[0];
      const content =
        "测速文件：" + MB + "兆　节点数：" + nodes.length +
        "（延迟通过 " + latResults.length + "，下载成功 " + okCount + "）\n\n" +
        lines.join("\n");
      finishOnce(function () {
        try {
          if (top) $notification.post("批量测速完成", "最快：" + top.name + " " + top.speed.toFixed(2) + " 兆/秒", lines.slice(0, 5).join("\n"), { action: "clipboard", text: content });
          else $notification.post("批量测速没跑出结果", "", "下载一个都没跑通，先看节点是不是都挂了。");
        } catch (e) {}
        try { $surge.logbook("批量测速完成" + (top ? "，最快 " + top.name + " " + top.speed.toFixed(2) + " 兆/秒" : "")); } catch (e) {}
        if ($script && $script.type === "panel") {
          $done({ title: "全部节点下载测速", content: content, style: "info" });
        } else {
          $done();
        }
      });
    }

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
            launch();
            checkDone();
          });
        }
        checkDone();
      }
      launch();
    }

    // 下载：只测延迟前几名，串行下文件，互不抢带宽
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
      latResults.sort(function (a, b) { return a.latency - b.latency; });
      const shortlist = latResults.slice(0, TOP_N);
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
