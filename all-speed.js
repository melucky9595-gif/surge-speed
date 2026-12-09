// 全部节点下载测速（通用版，改自库里已有的日本节点测速）
//
// 做法：先把总组「♻️ ALL」逐个切到每个节点，测延迟；
// 只取延迟最快的前 8 名，每名下 10 兆文件计时，排好名；
// 全部测完自动切回原来的节点。
// 只测前 8 名是为了省流量：8 名 × 10 兆约 80 兆，全测的话节点一多流量就翻倍。
//
// 测速源：测速点文件，大小改 MB 即可。
// 之前那个自建测速地址在云端试已经连不上了，改用这个。
//
// 第三版改动：真机跑了很久最后报控制器连接已关闭，就是总耗时超过了
// 300 秒超时。这一版把单次延迟超时从 5 秒改成 3 秒，间隔从 500 毫秒
// 改成 200 毫秒，还加了总时间上限：延迟阶段最多 150 秒，全部最多
// 270 秒，时间到了就拿已经测到的结果收尾，不再硬撑到被掐断。
const PARENT_GROUP = "♻️ ALL";

const TOP_N = 8;                     // 延迟前几名进下载
const MB = 10;                       // 测速文件大小（兆），想改大小只改这里
const TEST_URL = "https://speed.cloudflare.com/__down?bytes=" + (MB * 1000000);
const LAT_URL = "http://cp.cloudflare.com/generate_204";

const TIMEOUT_LAT = 3;               // 单次延迟超时（秒）
const TIMEOUT_DL = 15;               // 单次下载超时（秒）
const MAX_SIZE = 0;                  // 0 = 不限制响应体大小（默认上限很小，会报文件太大）
const GAP_MS = 200;                  // 两个节点之间的间隔
const RETRY_WAIT_MS = 1000;          // 遇到 429 后等待多久再重试
const MAX_RETRY = 1;                 // 429 最多重试次数
const START_MS = Date.now();         // 脚本开始时间
const LAT_BUDGET_MS = 150000;        // 延迟阶段最多 150 秒
const TOTAL_BUDGET_MS = 270000;      // 全部最多 270 秒，留 30 秒给收尾

const wait = typeof setTimeout === "function"
  ? setTimeout
  : function (fn) { fn(); };

let doneCalled = false;
function finishOnce(fn) {
  if (doneCalled) return;
  doneCalled = true;
  try { fn(); } catch (e) { try { $done(); } catch (e2) {} }
}

const details = $surge.selectGroupDetails();
const groups = details && details.groups ? details.groups : {};
const decisions = details && details.decisions ? details.decisions : {};
const parentNodes = groups[PARENT_GROUP];
const originalChoice = decisions[PARENT_GROUP];
const nodes = Array.isArray(parentNodes) ? parentNodes.slice() : [];

if (nodes.length === 0) {
  finishOnce(function () {
    if ($script && $script.type === "panel") {
      $done({
        title: "批量测速",
        content:
          "未找到可测速的节点。\n" +
          "查找的策略组：" + PARENT_GROUP + "\n\n" +
          "实际识别到的策略组：\n" +
          Object.keys(groups).join("\n"),
        style: "error"
      });
    } else {
      try { $notification.post("批量测速没找到节点", "", "总组 " + PARENT_GROUP + " 里没找到节点，先确认订阅拉到了、总组名字没改。"); } catch (e) {}
      $done();
    }
  });
} else {
  const latResults = [];
  const results = [];
  let index = 0;

  function restore() {
    let restored = "";
    if (originalChoice) {
      const ok = $surge.setSelectGroupPolicy(PARENT_GROUP, originalChoice);
      restored = ok
        ? "\n\n已切回：" + originalChoice
        : "\n\n切回原节点失败，请手动选择：" + originalChoice;
    }
    return restored;
  }

  function finish() {
    const restored = restore();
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
      lines.join("\n") + restored;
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

  // 第一轮：逐个切节点测延迟，失败的直接淘汰
  function nextLatency() {
    if (index >= nodes.length || Date.now() - START_MS > LAT_BUDGET_MS) {
      try { $surge.logbook("批量测速：延迟测了 " + index + "/" + nodes.length + " 个，通过 " + latResults.length + " 个"); } catch (e) {}
      latResults.sort(function (a, b) { return a.latency - b.latency; });
      const shortlist = latResults.slice(0, TOP_N);
      index = 0;
      nextDownload(shortlist);
      return;
    }
    const name = nodes[index++];
    if (!$surge.setSelectGroupPolicy(PARENT_GROUP, name)) {
      wait(nextLatency, GAP_MS);
      return;
    }
    const start = Date.now();
    $httpClient.get({ url: LAT_URL, policy: PARENT_GROUP, timeout: TIMEOUT_LAT }, function (error, response) {
      const ms = Date.now() - start;
      const ok = !error && response && (response.status === 204 || response.status === 200 || response.statusCode === 204 || response.statusCode === 200);
      if (ok) latResults.push({ name: name, latency: ms });
      wait(nextLatency, GAP_MS);
    });
  }

  // 第二轮：只测延迟前几名，串行下文件，互不抢带宽
  function nextDownload(shortlist) {
    if (index >= shortlist.length || Date.now() - START_MS > TOTAL_BUDGET_MS) {
      if (index < shortlist.length) {
        for (var k = index; k < shortlist.length; k++) {
          results.push({ name: shortlist[k].name, latency: shortlist[k].latency, error: "时间到了没测" });
        }
      }
      finish(); return;
    }
    const item = shortlist[index++];
    const name = item.name;
    if (!$surge.setSelectGroupPolicy(PARENT_GROUP, name)) {
      results.push({ name: name, latency: item.latency, error: "切换节点失败" });
      wait(function () { nextDownload(shortlist); }, GAP_MS);
      return;
    }
    attempt(name, item.latency, 0, shortlist);
  }

  function attempt(name, latency, tries, shortlist) {
    const start = Date.now();
    $httpClient.get({
      url: TEST_URL,
      policy: PARENT_GROUP,
      timeout: TIMEOUT_DL,
      "max-size": MAX_SIZE,
      "binary-mode": true
    }, function (error, response, data) {
      const elapsed = (Date.now() - start) / 1000;
      const bytes = data && data.byteLength ? data.byteLength : (data && data.length ? data.length : 0);
      if (response && response.status === 429 && tries < MAX_RETRY) {
        wait(function () { attempt(name, latency, tries + 1, shortlist); }, RETRY_WAIT_MS);
        return;
      }
      if (!error && response && response.status >= 200 && response.status < 300 && bytes > 0 && elapsed > 0) {
        results.push({ name: name, latency: latency, speed: bytes / elapsed / 1048576, seconds: elapsed });
      } else if (error && /size limit|too large/i.test(String(error))) {
        results.push({ name: name, latency: latency, seconds: elapsed, capped: true });
      } else {
        results.push({ name: name, latency: latency, error: error || (response ? "HTTP " + response.status : "请求失败") });
      }
      wait(function () { nextDownload(shortlist); }, GAP_MS);
    });
  }

  nextLatency();
}
