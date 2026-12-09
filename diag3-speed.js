// 诊断第三步：同一个节点，换几个下载源，各下 1 兆，看哪个能通
// 每测完一个源就发一条通知
// 用法：通用脚本，长按运行，别锁屏，控制台报错不用管，等通知
(function () {
  var doneCalled = false;
  function log(m) { try { console.log("[诊断3] " + m); } catch (e) {} }
  function note(title, body) {
    try { $notification.post(title, "", body); } catch (e) { log("通知发不出：" + e); }
  }
  function finish() {
    if (doneCalled) return;
    doneCalled = true;
    try { $done(); } catch (e) {}
  }

  var SOURCES = [
    { name: "测速点", url: "https://speed.cloudflare.com/__down?bytes=1000000" },
    { name: "缓存飞", url: "https://cachefly.cachefly.net/1mb.test" },
    { name: "赫兹纳", url: "https://speed.hetzner.de/1MB.bin" },
    { name: "直连测速点", url: "https://speed.cloudflare.com/__down?bytes=1000000", policy: "DIRECT" }
  ];

  log("诊断3开始");
  note("诊断3第1步", "脚本跑起来了，换几个下载源各下 1 兆试");

  try {
    if (typeof setTimeout === "function") {
      setTimeout(function () {
        if (!doneCalled) {
          note("诊断3看门狗", "60 秒到了还没完就收尾了");
          finish();
        }
      }, 60000);
    }
  } catch (e) {}

  $httpAPI("GET", "/v1/policies?include_external=true", null, function (result) {
    try {
      var obj = result;
      if (typeof obj === "string") { try { obj = JSON.parse(obj); } catch (e) { obj = null; } }
      var ext = (obj && obj["external-policies"]) || [];
      var list = ext.filter(function (e) { return e.identifier && e.group === "♻️ ALL"; });
      if (!list.length) list = ext.filter(function (e) { return e.identifier; });
      if (!list.length) { note("诊断3第2步", "接口里一个节点都没找到"); finish(); return; }
      var first = list[0];
      log("试的节点：" + first.name);
      note("诊断3第2步", "试的节点：" + first.name + "，共 " + list.length + " 个");

      var i = 0;
      function next() {
        if (i >= SOURCES.length) { finish(); return; }
        var s = SOURCES[i++];
        var policy = s.policy || first.identifier;
        var t0 = Date.now();
        $httpClient.get({ url: s.url, policy: policy, timeout: 10, "max-size": 0, "binary-mode": true }, function (error, response, data) {
          var elapsed = (Date.now() - t0) / 1000;
          var bytes = data && data.byteLength ? data.byteLength : (data && data.length ? data.length : 0);
          var ok = !error && response && (response.status === 200 || response.statusCode === 200) && bytes > 0;
          log(s.name + "：错=" + error + "，状态=" + (response && (response.status || response.statusCode)) + "，字节=" + bytes + "，用时 " + elapsed + " 秒");
          if (ok) note("诊断3：" + s.name, "通了，1 兆用了 " + elapsed.toFixed(2) + " 秒，约 " + (bytes / 1048576 / elapsed).toFixed(2) + " 兆/秒");
          else note("诊断3：" + s.name, "没通，错=" + error + "，状态=" + (response && (response.status || response.statusCode)) + "，用了 " + elapsed.toFixed(1) + " 秒");
          next();
        });
      }
      next();
    } catch (e) {
      log("诊断3异常：" + e);
      note("诊断3异常", String(e));
      finish();
    }
  });
})();
