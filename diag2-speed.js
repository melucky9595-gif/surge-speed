// 诊断第二步：只试一个节点，先测延迟、再下 1 兆文件
// 每步完成就发一条通知，哪步没收到就说明卡在哪步
// 用法和上次一样：通用脚本，长按运行，别锁屏
(function () {
  var doneCalled = false;
  function log(m) { try { console.log("[诊断2] " + m); } catch (e) {} }
  function note(title, body) {
    try { $notification.post(title, "", body); } catch (e) { log("通知发不出：" + e); }
  }
  function finish() {
    if (doneCalled) return;
    doneCalled = true;
    try { $done(); } catch (e) {}
  }

  log("诊断2开始");
  note("诊断2第1步", "脚本跑起来了，先只试一个节点");

  try {
    if (typeof setTimeout === "function") {
      setTimeout(function () {
        if (!doneCalled) {
          log("30 秒看门狗收尾");
          note("诊断2看门狗", "30 秒到了还没完就收尾了，说明那步卡住了");
          finish();
        }
      }, 30000);
    }
  } catch (e) {}

  $httpAPI("GET", "/v1/policies?include_external=true", null, function (result) {
    try {
      var obj = result;
      if (typeof obj === "string") { try { obj = JSON.parse(obj); } catch (e) { obj = null; } }
      var ext = (obj && obj["external-policies"]) || [];
      var list = ext.filter(function (e) { return e.identifier && e.group === "♻️ ALL"; });
      if (!list.length) list = ext.filter(function (e) { return e.identifier; });
      if (!list.length) { note("诊断2第2步", "接口里一个节点都没找到"); finish(); return; }
      var first = list[0];
      log("第一个节点：" + first.name + "，标识符前 20 个字符：" + String(first.identifier).slice(0, 20) + "，总共 " + list.length + " 个");
      note("诊断2第2步", "拿到 " + list.length + " 个节点，先试第一个：" + first.name);

      // 第 3 步：只给这一个节点测延迟
      var t0 = Date.now();
      $httpClient.get({ url: "http://cp.cloudflare.com/generate_204", policy: first.identifier, timeout: 5 }, function (error, response) {
        var ms = Date.now() - t0;
        log("延迟结果：错=" + error + "，状态=" + (response && (response.status || response.statusCode)) + "，用时 " + ms + " 毫秒");
        if (error || !response || (response.status !== 204 && response.status !== 200 && response.statusCode !== 204 && response.statusCode !== 200)) {
          note("诊断2第3步", "延迟没通，错=" + error + "，状态=" + (response && (response.status || response.statusCode)));
          finish();
          return;
        }
        note("诊断2第3步", "延迟通了，" + first.name + " " + ms + " 毫秒");

        // 第 4 步：只给这一个节点下 1 兆文件
        var d0 = Date.now();
        $httpClient.get({ url: "https://speed.cloudflare.com/__down?bytes=1000000", policy: first.identifier, timeout: 25, "max-size": 0, "binary-mode": true }, function (err2, resp2, data) {
          var elapsed = (Date.now() - d0) / 1000;
          var bytes = data && data.byteLength ? data.byteLength : (data && data.length ? data.length : 0);
          log("下载结果：错=" + err2 + "，状态=" + (resp2 && (resp2.status || resp2.statusCode)) + "，字节=" + bytes + "，用时 " + elapsed + " 秒");
          if (!err2 && resp2 && (resp2.status === 200 || resp2.statusCode === 200) && bytes > 0) {
            note("诊断2第4步", "下载通了，1 兆用了 " + elapsed.toFixed(2) + " 秒，约 " + (bytes / 1048576 / elapsed).toFixed(2) + " 兆/秒");
          } else {
            note("诊断2第4步", "下载没通，错=" + err2 + "，状态=" + (resp2 && (resp2.status || resp2.statusCode)));
          }
          finish();
        });
      });
    } catch (e) {
      log("诊断2异常：" + e);
      note("诊断2异常", String(e));
      finish();
    }
  });
})();
