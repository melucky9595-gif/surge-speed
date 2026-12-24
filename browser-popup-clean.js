// Surge http-response 脚本：浏览器弹窗广告清理（色虎 / 黑桃这类站）
// 原理：广告和公告弹窗都是站内写死的，拦域名杀不掉。
// 在回包的网页最前面注入一段清理代码：
// 1. 先用样式藏掉已知的广告位、公告弹窗、底部固定条、侧边浮窗
// 2. 再定时巡逻，把带广告关键词的弹窗、下载条、信息流广告卡整块删掉
// 3. 掐掉自动弹新窗口
// 正文、视频播放器不动。

var body = $response.body || '';
var headers = $response.headers || {};
var ctype = '';
for (var k in headers) {
  if (k.toLowerCase() === 'content-type') ctype = String(headers[k]).toLowerCase();
}
if (!body || (ctype && ctype.indexOf('text/html') === -1)) {
  $done({});
} else {
  // 服务端直出时，先删掉站内广告函数的调用（整页编码时匹配不到，靠下面的巡逻兜底）
  body = body.replace(/<script[^>]*>\s*Xj\.adv\.(swiper|banner|app|texts|text|vodItem|popup)\([^<]*?<\/script>/g, '');

  var inject = '<style id="fish-clean-css">' +
    '.abk-swiper,.abk-banner,.abk-frame,.ad-nav-box,#bottomFixed,.dl,.close_dl,' +
    '.popup-notice,.popup-abk,.popup-overlay,.notice-tip,a[aid],a.downurl,' +
    '[class*="leftFloat"],[class*="rightFloat"],[class*="bottomFloat"],' +
    '[class*="floatAd"],[class*="popImgAd"],[class*="topDownload"],' +
    '[class*="noticeDialog"],[class*="adv-notice"]' +
    '{display:none!important;visibility:hidden!important}' +
    'body{overflow:auto!important}' +
    '</style>' +
    '<script id="fish-clean-js">(function(){' +
    'if(window.__fishClean)return;window.__fishClean=1;' +
    // 掐自动弹新窗口
    'try{window.open=function(){return null};}catch(e){}' +
    'var STRONG=["同城约炮","全国空降","上门约爱","最新公告","系统公告","当天不再展示","永久官网地址","请截屏保存","請截屏保存","截屏保存","截图保存","下载不迷路","下載不迷路","APP下载","立即下载","兼职模特","在校学妹","寂寞少妇","高端外围","空降外围","点击查看联系方式","全国高端","私密配送","车模学生妹"];' +
    'var CARD=["同城约炮","开元棋牌","PG娱乐","孔雀直播","春药商城","极品嫩模","少妇上门","同城学妹","美高梅","必赢国际","直播做爱","澳门新葡京","澳門新葡京","太阳城集团","威尼斯人","小姐上门","调教嫩模","重金破处","大发娱乐","上流名媛","同城上门"];' +
    'function txt(el){return (el&&el.textContent||"").replace(/\\s+/g,"");}' +
    'function has(list,t){for(var i=0;i<list.length;i++){if(t.indexOf(list[i])!==-1)return true;}return false;}' +
    'function kill(el){try{el.parentNode&&el.parentNode.removeChild(el);}catch(e){try{el.style.display="none";}catch(e2){}}}' +
    // 从命中元素往上找弹窗外壳：固定定位或高层级的祖先，但别删到整个页面
    'function overlayRoot(el){var n=el,root=null,hop=0;' +
    'while(n&&n!==document.body&&hop<8){var cs=null;try{cs=getComputedStyle(n);}catch(e){}' +
    'if(cs&&(cs.position==="fixed"||parseInt(cs.zIndex,10)>=1000)){root=n;}' +
    'if(n.className&&/popup|dialog|modal|overlay|notice/i.test(String(n.className)))root=n;' +
    'n=n.parentElement;hop++;}' +
    'return root||el;}' +
    'function sweep(){' +
    'try{document.body&&(document.body.style.overflow="auto");document.documentElement.style.overflow="auto";}catch(e){}' +
    // 已知广告位
    'var known=document.querySelectorAll(".abk-swiper,.abk-banner,.abk-frame,.ad-nav-box,#bottomFixed,.dl,.popup-notice,.popup-abk,.popup-overlay,a[aid],a.downurl");' +
    'for(var i=0;i<known.length;i++)kill(known[i]);' +
    // 强关键词：弹窗、公告、下载条
    'var all=document.querySelectorAll("div,section,aside,a");' +
    'for(var j=0;j<all.length;j++){var el=all[j];if(!el.parentNode)continue;' +
    'var t=txt(el);if(!t||t.length>300)continue;' +
    'if(has(STRONG,t)){var r=overlayRoot(el);' +
    // 外壳太大了说明是正文容器，只藏命中块本身
    'if(r!==el&&txt(r).length>600)r=el;kill(r);continue;}' +
    // 信息流广告卡：标题命中且链接跳站外，或卡片很小
    'if(has(CARD,t)&&t.length<=60){var a=el.tagName==="A"?el:el.querySelector&&el.querySelector("a");' +
    'var ext=false;if(a&&a.href){try{ext=new URL(a.href).host!==location.host;}catch(e){}}' +
    'if(ext||!a){var card=el;var p=el.parentElement;' +
    'if(p&&txt(p).length<=80&&p!==document.body)card=p;kill(card);}}' +
    '}' +
    // 站外小框架广告
    'var fr=document.querySelectorAll("iframe");' +
    'for(var f=0;f<fr.length;f++){var s=fr[f].src||"";' +
    'if(s&&s.indexOf(location.host)===-1&&/adv|ad\\.|popup/i.test(s))kill(fr[f]);}' +
    '}' +
    'var timer=null;function soon(){if(timer)return;timer=setTimeout(function(){timer=null;sweep();},300);}' +
    'function start(){sweep();try{new MutationObserver(soon).observe(document.documentElement,{childList:true,subtree:true});}catch(e){}' +
    'setInterval(sweep,1500);}' +
    'if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",start);else start();' +
    'setTimeout(sweep,500);setTimeout(sweep,2000);' +
    '})();<\/script>';

  if (body.indexOf('fish-clean-js') === -1) {
    var headEnd = body.search(/<head[^>]*>/i);
    if (headEnd !== -1) {
      var insertAt = body.indexOf('>', headEnd) + 1;
      body = body.slice(0, insertAt) + inject + body.slice(insertAt);
    } else if (/^\s*<!DOCTYPE[^>]*>/i.test(body)) {
      // 整页编码的站没有 head：放在 doctype 后面、编码脚本前面，
      // 巡逻代码先活着，页面解码出来就开始清，又不触发怪异模式
      body = body.replace(/^(\s*<!DOCTYPE[^>]*>)/i, '$1' + inject);
    } else {
      body = inject + body;
    }
  }
  $done({ body: body });
}
