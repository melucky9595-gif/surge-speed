// 诊断脚本：一步一步试，每步完成就发一条通知
// 哪步没收到通知，就说明卡在哪步
// 用法和批量测速一样：通用脚本，长按运行，别锁屏
(function () {
  var doneCalled = false;
  function log(m) { try { console.log("[诊断] " + m); } catch (e) {} }
  function note(title, body) {
    try { $notification.post(title, "", body); } catch (e) { log("通知发不出：" + e); }
  }
  function finish() {
    if (doneCalled) return;
    doneCalled = true;
    try { $done(); } catch (e) {}
  }

  log("诊断开始");
  note("诊断第1步", "脚本跑起来了，版本号能对上就说明不是缓存旧版");

  // 环境检查
  var env = "httpAPI=" + (typeof $httpAPI) + "，httpClient=" + (typeof $httpClient) +
    "，surge=" + (typeof $surge) + "，setTimeout=" + (typeof setTimeout);
  log(env);

  // 10 秒看门狗：接口一直不回也收尾
  try {
    if (typeof setTimeout === "function") {
      setTimeout(function () {
        if (!doneCalled) {
          log("10 秒看门狗：接口一直没回，强制收尾");
          note("诊断看门狗", "10 秒到了，接口一直没回就收尾了，说明接口那步卡住了");
          finish();
        }
      }, 10000);
    }
  } catch (e) {}

  // 第 2 步：只调接口拿节点清单，不测延迟、不下载
  try {
    if (typeof $httpAPI === "undefined") {
      log("没有 httpAPI，直接走策略组名单");
      note("诊断第2步", "没有接口，改走策略组名单");
      stepGroups();
      return;
    }
    $httpAPI("GET", "/v1/policies?include_external=true", null, function (result) {
      try {
        var obj = result;
        if (typeof obj === "string") { try { obj = JSON.parse(obj); } catch (e) { obj = null; } }
        var ext = (obj && obj["external-policies"]) || [];
        log("接口回来了，外部节点 " + ext.length + " 个");
        note("诊断第2步", "接口回来了，外部节点 " + ext.length + " 个");
        stepGroups(ext);
      } catch (e) {
        log("接口解析失败：" + e);
        note("诊断第2步", "接口回来了但解析失败：" + e);
        finish();
      }
    });
  } catch (e) {
    log("调接口异常：" + e);
    note("诊断第2步", "调接口就异常：" + e);
    finish();
  }

  // 第 3 步：只读策略组名单，不走节点
  function stepGroups(ext) {
    try {
      var d = $surge.selectGroupDetails();
      var names = d && d.groups && d.groups["♻️ ALL"];
      var count = names ? names.length : 0;
      log("策略组名单 " + count + " 个");
      note("诊断第3步", "策略组名单 " + count + " 个，接口外部节点 " + (ext ? ext.length : -1) + " 个");
    } catch (e) {
      log("读策略组失败：" + e);
      note("诊断第3步", "读策略组失败：" + e);
    }
    finish();
  }
})();
