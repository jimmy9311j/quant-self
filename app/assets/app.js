/* 晨虹选股 App 前端逻辑（依赖 core.js 的 window.QCore） */
(function () {
  'use strict';
  var C = window.QCore;
  var $ = function (s, el) { return (el || document).querySelector(s); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function todayStr() { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function nowTime() { var d = new Date(); return todayStr() + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()); }
  function utcIso() { return new Date().toISOString(); }
  function utcDayKey() { return utcIso().slice(0, 10).replace(/-/g, ''); }
  /* ---------------- 日志轮转（按 UTC 日分片，每片≤200条，保留最近 7 片） ---------------- */
  var LOG_MAX_SHARDS = 7, LOG_MAX_PER_SHARD = 200;
  function appendLog(level, kind, msg) {
    try {
      var dk = utcDayKey(), shard = store.get('log_' + dk, []);
      shard.push({ atUtc: utcIso(), atLocal: nowTime(), level: level, kind: kind, msg: String(msg == null ? '' : msg).slice(0, 300) });
      if (shard.length > LOG_MAX_PER_SHARD) shard.splice(0, shard.length - LOG_MAX_PER_SHARD);
      store.set('log_' + dk, shard);
      var keys = []; for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k && k.indexOf('quant_log_') === 0) keys.push(k); }
      keys.sort();
      while (keys.length > LOG_MAX_SHARDS) localStorage.removeItem(keys.shift());
    } catch (e) {}
  }
  function readLogs(limit) {
    try {
      var keys = []; for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k && k.indexOf('quant_log_') === 0) keys.push(k); }
      keys.sort();
      var out = [];
      for (var j = keys.length - 1; j >= 0 && out.length < (limit || 50); j--) {
        var shard = store.get('log_' + keys[j].replace('quant_log_', ''), []);
        for (var m = shard.length - 1; m >= 0 && out.length < (limit || 50); m--) out.push(shard[m]);
      }
      return out;
    } catch (e) { return []; }
  }
  function logStats() {
    var keys = []; try { for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k && k.indexOf('quant_log_') === 0) keys.push(k); } } catch (e) {}
    var n = 0; keys.forEach(function (k) { try { n += (JSON.parse(localStorage.getItem(k)) || []).length; } catch (e) {} });
    return { shards: keys.length, entries: n };
  }
  function num(v) { if (v === '-' || v == null || v === '') return null; var n = Number(v); return isFinite(n) ? n : null; }
  var store = {
    get: function (k, def) { try { var v = localStorage.getItem('quant_' + k); return v == null ? def : JSON.parse(v); } catch (e) { return def; } },
    set: function (k, v) { try { localStorage.setItem('quant_' + k, JSON.stringify(v)); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem('quant_' + k); } catch (e) {} }
  };
  // 全市场快照本地缓存：二次打开秒显（明确标注「缓存」与时间），后台静默刷新覆盖
  function loadSnapCache() {
    var c = store.get('snapcache', null);
    return c && Array.isArray(c.rows) && c.rows.length > 500 && c.at ? c : null;
  }
  function applySnapCache(c) {
    State.snap = c.rows; State.snapAt = c.at; State.snapAtLocal = c.atLocal || ''; State.snapCached = true;
    State.dataStatus.quoteSource = c.src || '本地缓存'; State.dataStatus.quoteAt = c.atLocal || ''; State.dataStatus.quoteCount = c.rows.length;
  }
  function saveSnapCache(rows, src) {
    store.set('snapcache', { at: Date.now(), atLocal: nowTime(), src: src || '行情', rows: rows });
  }
  var fmt = {
    num: function (v, d) { if (v == null || !isFinite(v)) return '--'; return Number(v).toFixed(d == null ? 2 : d); },
    pct: function (v, d) { if (v == null || !isFinite(v)) return '--'; return (v > 0 ? '+' : '') + (v * 100).toFixed(d == null ? 2 : d) + '%'; },
    pctRaw: function (v, d) { if (v == null || !isFinite(v)) return '--'; return (v > 0 ? '+' : '') + Number(v).toFixed(d == null ? 2 : d) + '%'; },
    money: function (v) { if (v == null || !isFinite(v)) return '--'; var a = Math.abs(v); if (a >= 1e8) return (v / 1e8).toFixed(2) + '亿'; if (a >= 1e4) return (v / 1e4).toFixed(a >= 1e6 ? 0 : 1) + '万'; return v.toFixed(0); },
    yuan: function (v, d) { if (v == null || !isFinite(v)) return '--'; return Number(v).toLocaleString('zh-CN', { minimumFractionDigits: d == null ? 2 : d, maximumFractionDigits: d == null ? 2 : d }); }
  };
  function cls(v) { return v > 0 ? 'up' : (v < 0 ? 'down' : ''); }
  function pctSpan(v, d) { return '<span class="' + cls(v) + '">' + fmt.pctRaw(v, d) + '</span>'; }

  var ETFS = [
    { code: '510300', name: '沪深300ETF' }, { code: '510500', name: '中证500ETF' }, { code: '159915', name: '创业板ETF' },
    { code: '518880', name: '黄金ETF' }, { code: '510050', name: '上证50ETF' }, { code: '512100', name: '中证1000ETF' }, { code: '588000', name: '科创50ETF' }
  ];
  var SYS_PROMPT = '你是一位严谨的A股量化研究助手，服务于用户的自用量化模拟盘App。要求：1) 用简体中文，条理清楚，给数字和依据，不确定就明说；2) 只基于给出的真实数据做分析，不编造行情；3) 结论必须附带风险提示，不承诺收益；4) 不推荐具体买卖指令，只给研究视角与可验证的下一步；5) 回答控制在 400 字以内，除非用户要求展开。';

  var State = {
    tab: 'templates', snap: null, snapAt: 0, snapLoading: false, indices: null, quotes: {},
    watch: store.get('watch', ['600519', '300750', '510300']),
    sel: { preset: 'momentum', topN: 20, result: null, loading: false },
    strat: {
      mode: 'single', code: '510300', name: '沪深300ETF', key: 'dualMA',
      params: { dualMA: { fast: 10, slow: 30 }, trendMA: { n: 120 }, breakout: { n: 20, m: 10 }, rsiRev: { period: 14, buy: 30, sell: 55 } },
      run: null, loading: false,
      rotParams: { lookback: 20, hold: 2, ma: 200, rebal: 5 }, rotRun: null, rotLoading: false
    },
    paper: store.get('paper', null),
    ai: store.get('ai', { baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', apiKey: '', temp: 0.4, session: '' }),
    chat: store.get('chat', []),
    cfg: Object.assign({}, C.DEFAULT_PAPER_CFG, store.get('cfg', {})),
    net: { state: '未知', lastOkAt: 0, lastErr: '', errCount: 0, failAt: 0, recoverMs: null },
    dataStatus: { source: '未加载', updatedAt: '', complete: false, issues: 0, totalIssues: 0, staleDays: null, note: '', latencyMs: null },
    errors: store.get('errors', []),
    strategies: store.get('strategies', []),
    runLogs: store.get('runlog', []),
    aiLog: store.get('ailog', []),
    aiCalls: [], aiCache: {},
    aiCfg: Object.assign({ timeoutMs: 20000, retries: 1, minIntervalMs: 1500, maxPerMin: 10, cacheTtlMs: 600000 }, store.get('aicfg', {})),
    stability: { running: false, intervalMs: 15 * 60 * 1000, timer: null, samples: store.get('stability', []), startedAtUtc: '' },
    klineSrc: Object.assign({ em: 0, txWeb: 0, txProxy: 0, sina: 0 }, store.get('klsrc', {})),
    aiBusy: false, aiOffline: false, trade: null, paperBusy: false, tsigBusy: false
  };

  /* ---------------- 错误与网络状态（有界日志 + 恢复时间） ---------------- */
  function netOk() {
    if (State.net.failAt) { State.net.recoverMs = Date.now() - State.net.failAt; State.net.failAt = 0; }
    State.net.state = '已连接'; State.net.lastOkAt = Date.now(); State.net.lastErr = '';
  }
  function netFail(msg) {
    if (!State.net.failAt) State.net.failAt = Date.now();
    State.net.state = '连接异常'; State.net.lastErr = String(msg || '').slice(0, 160); State.net.errCount++;
  }
  function recordError(kind, msg) {
    var e = { kind: kind, msg: String(msg == null ? '' : msg).slice(0, 260), at: utcIso() };
    State.errors.unshift(e);
    if (State.errors.length > 50) State.errors.length = 50;
    store.set('errors', State.errors);
    appendLog('error', kind, e.msg);
    State.net.errCount = (State.net.errCount || 0) + 1;
    State.net.lastErr = e.msg;
    if (State.stability.running) { var last = State.stability.samples[State.stability.samples.length - 1]; if (last) last.errors = State.net.errCount; }
    refreshStatusBar();
  }
  var __sbPending = false;
  function refreshStatusBar() {
    if (__sbPending) return;
    __sbPending = true;
    var run = function () {
      __sbPending = false;
      var el = document.querySelector('#statusBar');
      if (el && typeof statusBarHtml === 'function') el.outerHTML = statusBarHtml();
    };
    if (window.requestAnimationFrame) requestAnimationFrame(run); else setTimeout(run, 0);
  }
  window.addEventListener('error', function (ev) { recordError('未捕获异常', ev.message || (ev.error && ev.error.message) || '未知'); });
  window.addEventListener('unhandledrejection', function (ev) {
    var r = ev.reason; recordError('未处理异步错误', r && r.message ? r.message : r);
    if (ev.preventDefault) ev.preventDefault();
  });

  /* ---------------- 网络 ---------------- */
  // 安卓异步桥接：请求在后台线程执行，界面主线程不阻塞；旧桥接/浏览器端自动回退
  var __qSeq = 0, __qWait = {};
  window.__qBridgeCb = function (id, body) {
    var f = __qWait[id]; if (!f) return; delete __qWait[id];
    try { f(body); } catch (e) { }
  };
  function qAsync(method, args) {
    return new Promise(function (resolve, reject) {
      var id = 'q' + (++__qSeq);
      __qWait[id] = resolve;
      try { window.Q[method].apply(window.Q, args.concat([id])); }
      catch (e) { delete __qWait[id]; reject(e); }
    });
  }
  function httpGet(url) {
    if (window.Q && window.Q.httpGetAsync) {
      try { return qAsync('httpGetAsync', [url]).then(function (t) { netOk(); return t; }, function (e) { netFail(e && e.message); throw e; }); }
      catch (e) { netFail(e && e.message); return Promise.reject(e); }
    }
    if (window.Q && window.Q.httpGet) {
      try { return Promise.resolve(window.Q.httpGet(url)).then(function (t) { netOk(); return t; }, function (e) { netFail(e && e.message); throw e; }); }
      catch (e) { netFail(e && e.message); return Promise.reject(e); }
    }
    return fetch(url).then(function (r) { if (!r.ok) netFail('HTTP ' + r.status); else netOk(); return r.text(); }, function (e) { netFail(e && e.message); throw e; });
  }
  function httpPost(url, headers, body, timeoutMs) {
    if (window.Q && window.Q.httpPostAsync) {
      try { return qAsync('httpPostAsync', [url, JSON.stringify(headers || {}), body, Math.round(timeoutMs || 0)]).then(function (t) { netOk(); return t; }, function (e) { netFail(e && e.message); throw e; }); }
      catch (e) { netFail(e && e.message); return Promise.reject(e); }
    }
    if (window.Q && window.Q.httpPost) {
      try {
        var raw = (timeoutMs && window.Q.httpPostTimeout)
          ? window.Q.httpPostTimeout(url, JSON.stringify(headers || {}), body, Math.round(timeoutMs))
          : window.Q.httpPost(url, JSON.stringify(headers || {}), body);
        return Promise.resolve(raw).then(function (t) { netOk(); return t; }, function (e) { netFail(e && e.message); throw e; });
      }
      catch (e) { netFail(e && e.message); return Promise.reject(e); }
    }
    return fetch(url, { method: 'POST', headers: headers, body: body }).then(function (r) { if (!r.ok) netFail('HTTP ' + r.status); else netOk(); return r.text(); }, function (e) { netFail(e && e.message); throw e; });
  }
  function emJson(url) {
    var t0 = Date.now();
    return httpGet(url).then(function (t) {
      State.dataStatus.latencyMs = Date.now() - t0;
      var j; try { j = JSON.parse(t); } catch (e) { netFail('返回不是JSON'); throw new Error('返回不是JSON: ' + String(t).slice(0, 80)); }
      if (j && j.__err) { netFail(j.__err); throw new Error(j.__err + (j.__body ? ' ' + j.__body : '')); }
      return j;
    });
  }
  function secid(code) { code = String(code); return (/^(6|5)/.test(code) || /^900/.test(code)) ? '1.' + code : '0.' + code; } // 6/5=沪A基金 900=沪B；8/4/92=北交所走深市场段（已实测 0.920002 可用）

  var API = {
    // 概念板块榜：东财 clist m:90+t:3（板块涨跌 + 主力净流入 + 上涨/下跌家数）；被限流时静默失败由调用方降级
    concepts: function () {
      var mk = function (x) { return { code: x.f12, name: x.f14, pct: num(x.f3), mainIn: num(x.f62), up: num(x.f104), down: num(x.f105) }; };
      return Promise.all([
        emJson('https://push2.eastmoney.com/api/qt/clist/get?pn=1&pz=50&po=1&np=1&fltt=2&invt=2&fid=f3&fs=m:90+t:3&fields=f12,f14,f3,f62,f104,f105').then(function (j) { return ((j.data && j.data.diff) || []).map(mk); }),
        emJson('https://push2.eastmoney.com/api/qt/clist/get?pn=1&pz=8&po=0&np=1&fltt=2&invt=2&fid=f3&fs=m:90+t:3&fields=f12,f14,f3,f62,f104,f105').then(function (j) { return ((j.data && j.data.diff) || []).map(mk); })
      ]).then(function (rs) {
        var seen = {}, all = [];
        rs[0].concat(rs[1]).forEach(function (x) { if (x.name && x.pct != null && !seen[x.code]) { seen[x.code] = 1; all.push(x); } });
        if (all.length < 10) throw new Error('概念板块数据不足');
        return all;
      });
    },
    boardMembers: function (bk) {
      return emJson('https://push2.eastmoney.com/api/qt/clist/get?pn=1&pz=50&po=1&np=1&fltt=2&invt=2&fid=f3&fs=b:' + bk + '&fields=f12,f14,f2,f3,f6,f8,f10,f24').then(function (j) {
        return (((j.data && j.data.diff) || [])).map(function (x) { return { code: x.f12, name: x.f14, price: num(x.f2), pct: num(x.f3), amount: num(x.f6), turnover: num(x.f8), volRatio: num(x.f10), mom60: num(x.f24) }; });
      });
    },
    // 全市场快照：首选东财 clist（字段全）；东财被限流/断连时自动回退新浪 Market_Center（无60日涨幅/主力等字段）
    snapshot: function (onProgress) {
      return API._emSnapshot(onProgress).then(function (rows) { API._snapSource = 'eastmoney'; return rows; }).catch(function (err) {
        if (onProgress) onProgress(1, 1);
        return API.sinaSnapshot(onProgress).then(function (rows) {
          if (!rows || rows.length < 500) throw new Error((err && err.message ? err.message + '；' : '') + '新浪备用源也没有取到数据');
          API._snapSource = 'sina'; return rows;
        });
      });
    },
    sinaSnapshot: function (onProgress) {
      var base = 'https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?num=100&sort=symbol&asc=1&node=hs_a&page=';
      function norm(r) {
        var mkt = num(r.mktcap), nmc = num(r.nmc);
        return { code: r.code, name: r.name, price: num(r.trade), pct: num(r.changepercent), amount: num(r.amount), turnover: num(r.turnoverratio), pe: num(r.per), pb: num(r.pb), volRatio: null, mom60: null, ytd: null, mainIn: null, floatCap: nmc != null ? nmc * 1e4 : null, mktCap: mkt != null ? mkt * 1e4 : null, listDate: null, industry: '' };
      }
      function page(pn) { return httpGet(base + pn).then(function (t) { var a = JSON.parse(t); return Array.isArray(a) ? a.map(norm) : []; }); }
      return httpGet('https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeStockCount?node=hs_a').then(function (t) {
        var total = parseInt(String(t).replace(/[^0-9]/g, ''), 10) || 5600, pages = Math.ceil(total / 100), all = [];
        if (window.Q && window.Q.httpGetBatch) {
          var urls = []; for (var p = 1; p <= pages; p++) urls.push(base + p);
          if (onProgress) onProgress(1, pages);
          return httpGetBatch(urls).then(function (arr) {
            var failed = [];
            arr.forEach(function (t2, i) { if (t2 == null) { failed.push(i + 1); return; } try { var j = JSON.parse(t2); if (Array.isArray(j)) all = all.concat(j.map(norm)); else failed.push(i + 1); } catch (e) { failed.push(i + 1); } });
            if (onProgress) onProgress(pages, pages);
            var rp = Promise.resolve(); failed.slice(0, 10).forEach(function (pn) { rp = rp.then(function () { return page(pn).then(function (rows) { all = all.concat(rows); }).catch(function () {}); }); });
            return rp.then(function () { return all; });
          });
        }
        var chain = Promise.resolve();
        for (var p2 = 1; p2 <= pages; p2++) { (function (pn) { chain = chain.then(function () { if (onProgress) onProgress(pn, pages); return page(pn).then(function (rows) { all = all.concat(rows); }).catch(function () {}); }); })(p2); }
        return chain.then(function () { return all; });
      });
    },
    _emSnapshot: function (onProgress) {
      // 接口单页最多返回 100 条，需要按 total 翻页拉全市场（约 56 页）
      var base = 'https://push2.eastmoney.com/api/qt/clist/get?pz=100&po=1&np=1&ut=bd1d9ddb04089700cf9c27f6f7426281&fltt=2&invt=2&fid=f3&fs=m:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23&fields=f2,f3,f6,f8,f9,f10,f12,f14,f20,f21,f23,f24,f25,f26,f62,f100';
      function norm(d) { return { code: d.f12, name: d.f14, price: num(d.f2), pct: num(d.f3), amount: num(d.f6), turnover: num(d.f8), pe: num(d.f9), pb: num(d.f23), volRatio: num(d.f10), mom60: num(d.f24), ytd: num(d.f25), mainIn: num(d.f62), floatCap: num(d.f21), mktCap: num(d.f20), listDate: num(d.f26), industry: d.f100 || '' }; }
      function page(pn) { return emJson(base + '&pn=' + pn); }
      var all = [];
      function take(t) { var jj = JSON.parse(t); all = all.concat(((jj.data && jj.data.diff) || []).map(norm)); }
      return page(1).then(function (j) {
        var total = (j.data && j.data.total) || 0;
        all = ((j.data && j.data.diff) || []).map(norm);
        var pages = Math.max(1, Math.ceil(total / 100));
        if (pages < 2) return all;
        // 优先走安卓桥接的并发批量接口（6 线程），否则逐页串行
        if (window.Q && window.Q.httpGetBatch) {
          var urls = []; for (var k = 2; k <= pages; k++) urls.push(base + '&pn=' + k);
          if (onProgress) onProgress(2, pages);
          return httpGetBatch(urls).then(function (arr) {
            var failed = [];
            arr.forEach(function (t, i) { if (t == null) { failed.push(i + 2); return; } try { take(t); } catch (e) { failed.push(i + 2); } });
            if (onProgress) onProgress(pages, pages);
            var rp = Promise.resolve();
            failed.slice(0, 12).forEach(function (pn) { rp = rp.then(function () { return page(pn).then(take).catch(function () {}); }); });
            return rp.then(function () {
              if (all.length < 500) throw new Error('东方财富快照仅取到 ' + all.length + ' 只');
              return all;
            });
          });
        }
        var p = Promise.resolve();
        for (var pn = 2; pn <= pages; pn++) {
          (function (pn) {
            p = p.then(function () { if (onProgress) onProgress(pn, pages); return page(pn).then(take).catch(function () {}); });
          })(pn);
        }
        return p.then(function () { return all; });
      });
    },
    quotes: function (codes) {
      if (!codes.length) return Promise.resolve({});
      var url = 'https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&invt=2&ut=bd1d9ddb04089700cf9c27f6f7426281&secids=' + codes.map(secid).join(',') + '&fields=f2,f3,f4,f12,f14,f15,f16,f17,f18,f10,f8';
      return emJson(url).then(function (j) {
        var m = {}; ((j.data && j.data.diff) || []).forEach(function (d) {
          m[d.f12] = { code: d.f12, name: d.f14, price: num(d.f2), pct: num(d.f3), chg: num(d.f4), high: num(d.f15), low: num(d.f16), open: num(d.f17), prevClose: num(d.f18), volRatio: num(d.f10), turnover: num(d.f8) };
        });
        return m;
      });
    },
    indices: function () {
      var url = 'https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&invt=2&ut=bd1d9ddb04089700cf9c27f6f7426281&secids=1.000001,0.399001,0.399006,1.000300,0.399005,1.000688&fields=f2,f3,f4,f12,f14';
      return emJson(url).then(function (j) {
        var m = {}; ((j.data && j.data.diff) || []).forEach(function (d) { m[d.f12] = { code: d.f12, name: d.f14, price: num(d.f2), pct: num(d.f3), chg: num(d.f4) }; });
        return ['000001', '399001', '399006', '000300', '399005', '000688'].map(function (c) { return m[c]; }).filter(Boolean);
      });
    },
    kline: function (code, years, klt) {
      var kk = klt || '101', beg = '0';
      if (years > 0) { var y = new Date(); y.setFullYear(y.getFullYear() - years); beg = y.getFullYear() + pad(y.getMonth() + 1) + pad(y.getDate()); }
      var emUrl = 'https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=' + secid(code) + '&klt=' + kk + '&fqt=1&beg=' + beg + '&end=20500101&lmt=100000&ut=fa5fd1943c7b386f172d6893dbfba10b&fields1=f1,f2,f3&fields2=f51,f52,f53,f54,f55,f56,f57';
      var t0 = Date.now(), done = function (bars) { State.dataStatus.latencyMs = Date.now() - t0; return bars; };
      // 东财 → 腾讯 → 新浪（仅日K）；失败源静默，成功源写数据状态；东财失败触发 5 分钟熔断
      var fromEm = function () {
        return httpGet(emUrl).then(function (t) {
          var b = parseKline(t, { silent: true, klt: kk }); if (b.length) return done(b);
          throw new Error('东方财富K线为空');
        });
      };
      var fromTencentHost = function (host) {
        return httpGet(tencentKlineUrl(code, years, kk, host)).then(function (t) {
          var b = parseKline(t, { silent: true, klt: kk }); if (b.length) return done(b);
          markSrcDown(tencentHostKey(host), '腾讯行情(' + tencentHostLabel(host) + ')');
          throw new Error('腾讯K线为空');
        }, function (e) {
          markSrcDown(tencentHostKey(host), '腾讯行情(' + tencentHostLabel(host) + ')');
          throw e;
        });
      };
      var fromTencent = function () {
        var p = Promise.reject(new Error('no-host'));
        tencentHosts().forEach(function (host) { p = p.catch(function () { return fromTencentHost(host); }); });
        return p;
      };
      var fromSina = function () {
        return httpGet(sinaKlineUrl(code, years)).then(function (t) {
          var b = parseKline(t, { silent: true, klt: kk }); if (b.length) return done(b);
          recordDataStatus('K线', null, '全部数据源失败：新浪K线为空'); return done([]);
        }).catch(function (e3) { recordDataStatus('K线', null, '全部数据源失败：' + (e3 && e3.message ? e3.message : e3)); return done([]); });
      };
      var p = emKlineDown() ? Promise.reject(new Error('em-down')) : fromEm().catch(function () { markEmKlineDown(); throw new Error('em-fail'); });
      return p.catch(function () {
        return fromTencent().catch(function (e2) {
          if (kk !== '101') { recordDataStatus('K线', null, '全部数据源失败：' + e2.message); return done([]); }
          return fromSina();
        });
      });
    }
  };

  function loadSnapshot(force) {
    if (!force && State.snap && !State.snapCached && Date.now() - State.snapAt < 180000) return Promise.resolve(State.snap);
    if (State.snapLoading) return State.snapLoading;
    State.snapProg = { pn: 1, pages: 1 };
    State.snapLoading = API.snapshot(function (pn, pages) {
      State.snapProg = { pn: pn, pages: pages };
      var e = document.querySelector('#snapProg'); if (e) e.textContent = '正在加载全市场行情 ' + pn + '/' + pages + ' 页…';
    }).then(function (rows) {
      // 东财按涨幅排序分页，盘中排序变动会造成跨页重复/遗漏：按代码去重
      var seen = {}, uniq = [];
      for (var i = 0; i < rows.length; i++) { var c = rows[i] && rows[i].code; if (c && !seen[c]) { seen[c] = 1; uniq.push(rows[i]); } }
      State.snap = uniq; State.snapAt = Date.now(); State.snapCached = false; State.snapLoading = null;
      State.dataStatus.quoteSource = (API._snapSource === 'sina' ? '新浪' : '东方财富'); State.dataStatus.quoteAt = nowTime(); State.dataStatus.quoteCount = uniq.length;
      saveSnapCache(uniq, State.dataStatus.quoteSource);
      setTimeout(diyMonitorTick, 1200); // DIY 监控：行情刷新后按监控规则扫描（延迟避让主渲染）
      setTimeout(function () { autoArchiveTick(false); }, 2600); // 每日自动留档：再避让监控与批量K线
      return uniq;
    }).catch(function (e) { State.snapLoading = null; throw e; });
    return State.snapLoading;
  }
  function setStamp() { var e = $('#dataStamp'); if (e) e.textContent = State.snapCached ? ('缓存 ' + String(State.snapAtLocal || '').slice(11) + ' · 更新中') : ('更新 ' + nowTime().slice(11)); }
  function recordDataStatus(source, v, err) {
    var d = State.dataStatus;
    d.source = source; d.updatedAt = nowTime();
    if (err) { d.complete = false; d.note = '解析失败：' + err; d.totalIssues = (d.totalIssues || 0) + 1; recordError('数据解析', err); return; }
    if (!v) return;
    d.issues = v.issues.length;
    d.totalIssues = (d.totalIssues || 0) + v.issues.length;
    d.staleDays = v.staleDays;
    d.complete = v.issues.length === 0 && v.bars.length > 0;
    d.note = v.issues.length ? ('异常 ' + v.issues.length + ' 条：' + v.issues.slice(0, 2).map(function (x) { return x.d + ' ' + x.msg; }).join('、')) : (v.bars.length + ' 根K线校验通过');
    if (v.staleDays != null && v.staleDays > 5) d.note += ' · 未更新 ' + v.staleDays + ' 天';
    refreshStatusBar();
  }
  function statusBarHtml() {
    var d = State.dataStatus, p = State.paper, net = State.net;
    var dataText = d.source === '未加载' ? (d.quoteSource ? '行情已加载' : '未加载') : (d.complete ? '完整' : '异常 ' + (d.totalIssues || d.issues || 1) + ' 条');
    var srcText = State.snapCached && d.quoteSource ? (d.quoteSource + '快照缓存 ' + (d.quoteCount || '') + ' 只')
      : (d.source === '未加载' && d.quoteSource ? (d.quoteSource + '快照 ' + (d.quoteCount || '') + ' 只') : d.source);
    var posCnt = p && p.positions ? p.positions.length : 0;
    var pnlText = '--', pnl = 0;
    if (p) { pnl = paperTotal(p) - p.initCash; pnlText = (pnl >= 0 ? '+' : '') + fmt.yuan(pnl, 0); }
    var lastErr = State.errors && State.errors.length ? (State.errors[0].kind + ' · ' + State.errors[0].msg.slice(0, 60)) : '无';
    var aiOff = (!State.ai.apiKey || State.aiOffline);
    var enabledStrats = (State.strategies || []).filter(function (s) { return s.enabled; });
    var curStrat = enabledStrats.length ? enabledStrats.map(function (s) { return s.name + ' v' + s.version; }).join('、') : '模板选股（手动）';
    var h = '<div class="card statusbar" id="statusBar">';
    h += '<div class="row between"><b>运行状态</b><small class="muted">' + esc(nowTime()) + '</small></div>';
    h += '<div class="sgrid">';
    h += '<div><span>连接状态</span><b>' + esc(net.state) + '</b></div>';
    h += '<div><span>数据状态</span><b class="' + (d.complete ? '' : 'down') + '">' + esc(dataText) + '</b></div>';
    h += '<div><span>行情来源</span><b>' + esc(srcText) + '</b></div>';
    h += '<div><span>数据更新</span><b>' + esc(d.updatedAt || d.quoteAt || '未更新') + '</b></div>';
    h += '<div><span>当前策略</span><b>' + esc(curStrat) + '</b></div>';
    h += '<div><span>运行状态</span><b>' + (p && p.halted ? '模拟策略已停止' : (State.paperBusy ? '模拟下单处理中' : (State.stability.running ? '稳定性采样中' : '正常·未启用自动交易'))) + '</b></div>';
    h += '<div><span>模拟持仓</span><b>' + posCnt + ' 只</b></div>';
    h += '<div><span>模拟盈亏</span><b class="' + cls(pnl) + '">' + pnlText + '</b></div>';
    h += '</div>';
    h += '<div class="small muted" id="dataStatusNote" style="margin-top:6px">数据说明：' + esc(d.note || '等待行情校验') + (d.staleDays != null ? ' · 最新K线距今 ' + d.staleDays + ' 天' : '') + (d.latencyMs != null ? ' · 延迟 ' + d.latencyMs + ' ms' : '') + (State.snapAt ? ' · 快照更新 ' + Math.max(0, Math.round((Date.now() - State.snapAt) / 1000)) + ' 秒前' : ' · 全市场快照未加载') + (State.snapCached ? ' · 本地缓存 ' + esc(State.snapAtLocal || '') + '（后台更新中）' : '') + (net.recoverMs != null ? ' · 上次断线恢复 ' + (net.recoverMs / 1000).toFixed(1) + ' 秒' : '') + '</div>';
    h += '<div class="small muted" style="margin-top:2px" id="lastError">最近错误：' + esc(lastErr) + '</div>';
    if (aiOff) h += '<div class="ai-offline" id="aiOffline">AI 离线（未配置或请求失败）· 模板选股与模拟盘照常运行，不依赖 AI</div>';
    if (p && p.halted) h += '<div class="halt-bar" id="haltBar">模拟策略已停止：' + esc(p.haltReason || '资金或数据异常') + ' · 请核对成交与持仓后手动恢复</div>';
    h += '</div>';
    return h;
  }

  /* ---------------- 小组件 ---------------- */
  function toast(msg) {
    if (window.Q && window.Q.toast) { try { Q.toast(msg); } catch (e) {} }
    var t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.remove('show'); }, 1800);
  }
  function openSheet(html) { $('#sheet').innerHTML = html; $('#mask').classList.add('open'); }
  function closeSheet() {
    // DIY 弹层关闭时自动把当前条件存为草稿，下次打开免重填（清空按钮可清掉）
    if ($('#diy_name')) { try { var f = readDiyForm(); if (f.condCount) store.set('diyLast', f); } catch (e) {} }
    $('#mask').classList.remove('open'); State.trade = null;
  }
  function drawLines(canvas, series, opts) {
    if (!canvas) return;
    opts = opts || {};
    var dpr = window.devicePixelRatio || 1;
    var w = canvas.clientWidth || 320, h = canvas.clientHeight || 150;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    var ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    var vals = []; series.forEach(function (s) { s.values.forEach(function (v) { if (v != null && isFinite(v)) vals.push(v); }); });
    if (!vals.length) return;
    var mn = Math.min.apply(null, vals), mx = Math.max.apply(null, vals); if (mn === mx) { mn -= 1; mx += 1; }
    var pd = (mx - mn) * 0.1; mn -= pd; mx += pd;
    var L = 4, R = 4, T = 8, B = 14;
    var X = function (i, n) { return L + (w - L - R) * (n <= 1 ? 0 : i / (n - 1)); };
    var Y = function (v) { return T + (h - T - B) * (1 - (v - mn) / (mx - mn)); };
    ctx.strokeStyle = 'rgba(255,255,255,.06)'; ctx.lineWidth = 1;
    for (var g = 1; g <= 3; g++) { var gy = T + (h - T - B) * g / 4; ctx.beginPath(); ctx.moveTo(L, gy); ctx.lineTo(w - R, gy); ctx.stroke(); }
    series.forEach(function (s) {
      var n = s.values.length; ctx.beginPath(); var started = false;
      for (var i = 0; i < n; i++) { var v = s.values[i]; if (v == null || !isFinite(v)) { started = false; continue; } var x = X(i, n), y = Y(v); if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y); }
      ctx.strokeStyle = s.color || '#ffb648'; ctx.lineWidth = s.width || 1.6; ctx.stroke();
      if (s.fill) { ctx.lineTo(X(n - 1, n), h - B); ctx.lineTo(X(0, n), h - B); ctx.closePath(); var grad = ctx.createLinearGradient(0, T, 0, h - B); grad.addColorStop(0, s.fillColor || 'rgba(255,182,72,.25)'); grad.addColorStop(1, 'rgba(255,182,72,0)'); ctx.fillStyle = grad; ctx.fill(); }
    });
    ctx.fillStyle = '#7c8798'; ctx.font = '10px sans-serif';
    if (opts.yLabels !== false) {
      ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillText(mx.toFixed(2), L + 2, T + 1);
      ctx.textBaseline = 'bottom'; ctx.fillText(mn.toFixed(2), L + 2, h - B - 1);
      ctx.textAlign = 'right'; ctx.textBaseline = 'top'; ctx.fillText(((mx + mn) / 2).toFixed(2), w - R - 2, T + 1);
    }
    if (opts.labels && opts.labels.length) {
      var lb = opts.labels; ctx.textBaseline = 'bottom';
      ctx.textAlign = 'left'; ctx.fillText(String(lb[0]).slice(0, 10), L, h - 1);
      if (lb.length > 2) { ctx.textAlign = 'center'; ctx.fillText(String(lb[Math.floor((lb.length - 1) / 2)]).slice(0, 10), w / 2, h - 1); }
      ctx.textAlign = 'right'; ctx.fillText(String(lb[lb.length - 1]).slice(0, 10), w - R, h - 1);
    }
  }
  function mdLite(s) {
    var out = esc(s);
    out = out.replace(/^#{1,4}\s*(.+)$/gm, '<h4>$1</h4>');
    out = out.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
    return out;
  }

  /* ---------------- 页面：模板（选股标准 + 交易规则） ---------------- */
  function TPL() { return (window.__TEMPLATES__ && window.__TEMPLATES__.templates) || []; }
  function tplById(id) { return TPL().filter(function (t) { return t.id === id; })[0]; }
  function drawSpark(cv, curve, color) {
    if (!cv) return;
    var dpr = window.devicePixelRatio || 1, w = cv.clientWidth || 320, h = cv.clientHeight || 46;
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    var ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    var v = curve.map(function (c) { return c[1]; }); if (v.length < 2) return;
    var mn = Math.min.apply(null, v), mx = Math.max.apply(null, v); if (mx === mn) mx = mn + 1;
    var X = function (i) { return 1 + (w - 2) * i / (v.length - 1); }, Y = function (x) { return 4 + (h - 8) * (1 - (x - mn) / (mx - mn)); };
    ctx.beginPath(); v.forEach(function (x, i) { if (i === 0) ctx.moveTo(X(i), Y(x)); else ctx.lineTo(X(i), Y(x)); });
    ctx.strokeStyle = color; ctx.lineWidth = 1.6; ctx.stroke();
    ctx.lineTo(X(v.length - 1), h); ctx.lineTo(X(0), h); ctx.closePath();
    var g = ctx.createLinearGradient(0, 0, 0, h); g.addColorStop(0, color === '#ffb648' ? 'rgba(255,182,72,.20)' : 'rgba(38,194,142,.18)'); g.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = g; ctx.fill();
  }
  function ruleSummary(t) { return (t.rule_select[1] || t.rule_select[0]) + '；' + (t.rule_trade[0] || ''); }
  function renderTemplates() {
    var ts = TPL().slice().sort(function (a, b) { return b.metrics.cagr - a.metrics.cagr }); if (!ts.length) { $('#view').innerHTML = '<div class="empty">模板数据缺失</div>'; return; }
    var D = window.__TEMPLATES__;
    var h = statusBarHtml() + '<div class="hero"><div class="hero-t">晨虹选股</div><div class="hero-s">选股标准 + 交易规则 = 一套模板<br>看回测比收益 · 按模板选今日股票 · 一键模拟</div></div>';
    // 收益对比
    h += '<div class="card cmp"><div class="row between" style="margin-bottom:4px"><b>收益对比</b><small class="muted">' + esc(D.start) + ' ~ ' + esc(D.updated) + ' · 含成本</small></div>';
    h += '<div class="cmp-head"><span>模板</span><span>年化</span><span>回撤</span><span>夏普</span></div>';
    ts.forEach(function (t, i) {
      h += '<div class="cmp-row" onclick="App.openTemplate(\'' + t.id + '\')"><span class="cmp-name"><i class="cmp-rank ' + (i === 0 ? 'top' : '') + '">' + (i + 1) + '</i>' + esc(t.name) + '</span><span class="' + cls(t.metrics.cagr) + '"><b>' + fmt.pct(t.metrics.cagr, 1) + '</b></span><span class="down">' + fmt.pct(t.metrics.mdd, 1) + '</span><span>' + fmt.num(t.metrics.sharpe, 2) + '</span></div>';
    });
    h += '<div class="muted tiny" style="margin-top:6px">同区间 沪深300ETF 买入持有 ' + fmt.pct(ts[0].metrics.benchReturn, 1) + ' · 历史回测不代表未来</div></div>';
    // 模板卡片
    ts.forEach(function (t) {
      var up = t.metrics.cagr >= 0;
      h += '<div class="tcard" onclick="App.openTemplate(\'' + t.id + '\')">' +
        '<div class="row between" style="align-items:flex-start"><div class="tcard-l"><div class="tname">' + esc(t.name) + '<span class="ttag ' + (t.readonly ? 'gold' : '') + '">' + esc(t.tag) + '</span></div><div class="tdesc">' + esc(t.desc) + '</div></div><div class="tret ' + cls(t.metrics.cagr) + '">' + fmt.pct(t.metrics.cagr, 1) + '<small>年化</small></div></div>' +
        '<canvas class="tspark" data-tpl="' + t.id + '"></canvas>' +
        '<div class="tstats"><span>最大回撤 <b class="down">' + fmt.pct(t.metrics.mdd, 1) + '</b></span><span>夏普 <b>' + fmt.num(t.metrics.sharpe, 2) + '</b></span>' + (t.metrics.winRate != null ? '<span>胜率 <b>' + Math.round(t.metrics.winRate * 100) + '%</b></span>' : '<span>12年 <b>10</b> 年正收益</span>') + '</div>' +
        '<div class="trule"><span>选</span>' + esc((t.rule_select[t.rule_select.length - 1] || t.rule_select[0]).slice(0, 40)) + '<br><span>做</span>' + esc(t.rule_trade[0] + ' · ' + (t.rule_trade[1] || t.rule_trade[2])) + '</div>' +
        '</div>';
    });
    h += '<div class="disclaimer">回测用本地历史日线按规则逐日撮合：含佣金、印花税、滑点与涨跌停/停牌约束；股票模板在沪深300成分股内选股，ETF 模板在 7 只 ETF 内轮动。历史回测不预示未来收益。</div>';
    $('#view').innerHTML = h;
    ts.forEach(function (t) { drawSpark(document.querySelector('.tspark[data-tpl="' + t.id + '"]'), t.curve, t.metrics.cagr >= 0 ? '#ffb648' : '#26c28e'); });
  }
  function drawTplChart(cv, curve) {
    if (!cv) return;
    var v0 = curve[0][1], b0 = null; for (var i = 0; i < curve.length; i++) { if (curve[i][2] != null) { b0 = curve[i][2]; break; } }
    var strat = curve.map(function (c) { return c[1] / v0 * 100; });
    var bench = curve.map(function (c) { return c[2] != null && b0 ? c[2] / b0 * 100 : null; });
    drawLines(cv, [{ values: bench, color: '#7f8cab', width: 1.2 }, { values: strat, color: '#ffb648', fill: true }], { labels: curve.map(function (c) { return c[0]; }) });
  }
  function openTemplate(id) {
    var t = tplById(id); if (!t) return; var m = t.metrics;
    var h = '<h2><span>' + esc(t.name) + ' <span class="ttag ' + (t.readonly ? 'gold' : '') + '">' + esc(t.tag) + '</span></span><button class="icon-btn" onclick="App.closeSheet()">✕</button></h2>';
    h += '<div class="note" style="margin-bottom:10px">' + esc(t.desc) + '</div>';
    h += '<div class="rblock"><div class="rblock-t">选股标准</div><ol class="rlist">' + t.rule_select.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ol></div>';
    h += '<div class="rblock"><div class="rblock-t">交易规则</div><ol class="rlist">' + t.rule_trade.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ol></div>';
    h += '<div class="grid4">' +
      '<div class="stat"><div class="k">总收益</div><div class="v ' + cls(m.totalReturn) + '">' + fmt.pct(m.totalReturn, 0) + '</div></div>' +
      '<div class="stat"><div class="k">年化</div><div class="v ' + cls(m.cagr) + '">' + fmt.pct(m.cagr, 1) + '</div></div>' +
      '<div class="stat"><div class="k">最大回撤</div><div class="v down">' + fmt.pct(m.mdd, 1) + '</div></div>' +
      '<div class="stat"><div class="k">夏普</div><div class="v">' + fmt.num(m.sharpe, 2) + '</div></div>' +
      (m.winRate != null ? '<div class="stat"><div class="k">胜率</div><div class="v">' + Math.round(m.winRate * 100) + '%</div></div><div class="stat"><div class="k">交易次数</div><div class="v">' + m.trades + '</div></div>' : '<div class="stat"><div class="k">正收益年份</div><div class="v">10 / 12</div></div><div class="stat"><div class="k">口径</div><div class="v sm">含杠杆</div></div>') +
      '<div class="stat"><div class="k">沪深300ETF</div><div class="v ' + cls(m.benchReturn) + '">' + fmt.pct(m.benchReturn, 1) + '</div></div>' +
      '</div>';
    h += '<canvas id="tplChart" class="chart" style="margin-top:10px"></canvas><div class="row between small muted" style="margin-top:2px"><span><span style="color:#ffb648">━</span> ' + esc(t.name) + '</span><span><span style="color:#7f8cab">━</span> 沪深300ETF</span></div>';
    h += '<div class="note" style="margin-top:6px">' + esc(m.start) + ' ~ ' + esc(m.end) + (t.note ? ' · ' + esc(t.note) : '') + '</div>';
    if (t.readonly) {
      h += '<div class="disclaimer" style="margin-top:10px">这是研究组验证过的组合（含杠杆与融资成本），App 内不复算、也不生成每日信号；想看同类 ETF 轮动的可执行版本，选「ETF 动量轮动」。</div>';
    } else {
      h += '<button class="btn gold block" style="margin-top:12px" onclick="App.openTemplateSignals(\'' + t.id + '\')">看它今天选什么（' + esc(D_U_NAME(t)) + '）</button>';
    }
    h += '<div class="row" style="margin-top:8px"><button class="btn block" onclick="App.closeSheet()">关闭</button></div>';
    openSheet(h);
    drawTplChart($('#tplChart'), t.curve);
  }
  function D_U_NAME(t) { return t.universe === 'etf7' ? 'ETF 池' : '沪深300 成分股'; }
  function closeTsig() { var el = $('#tsig'); if (el) el.classList.remove('open'); document.body.style.overflow = ''; }
  function openTemplateSignals(id) {
    var t = tplById(id); if (!t || t.readonly) return;
    closeSheet();
    State.tsig = { id: id, loading: true, list: [], err: '', prog: '' };
    var el = $('#tsig'); el.classList.add('open'); document.body.style.overflow = 'hidden';
    renderTsig();
    var key = id + '_' + todayStr();
    var cache = store.get('tsigcache', {}) || {};
    if (State.tsigForce) { delete cache[key]; store.set('tsigcache', cache); State.tsigForce = false; }
    if (cache[key]) { State.tsig.loading = false; State.tsig.list = cache[key]; State.tsig.at = Date.now(); renderTsig(); return; }
    computeTemplateSignals(t).then(function (list) {
      cache[key] = list; State.tsig.loading = false; State.tsig.list = list; State.tsig.at = Date.now(); renderTsig();
      var keys = Object.keys(cache).sort();
      while (keys.length > 8) { delete cache[keys.shift()]; }
      store.set('tsigcache', cache);
    }).catch(function (e) { State.tsig.loading = false; State.tsig.err = e.message; renderTsig(); });
  }
  function computeTemplateSignals(t) {
    var U = window.__TEMPLATES__;
    if (t.id === 'etf_rot') {
      var etfs = [['510300', '沪深300ETF'], ['510500', '中证500ETF'], ['159915', '创业板ETF'], ['518880', '黄金ETF'], ['510050', '上证50ETF'], ['512100', '中证1000ETF'], ['588000', '科创50ETF']];
      return fetchKlineTexts(etfs.map(function (e) { return e[0]; })).then(function (texts) {
        var sig = [], valid = 0;
        etfs.forEach(function (e, i) {
          var bars = parseKline(texts[i], { silent: true, klt: '101' }); if (bars.length < 201) return;
          valid++;
          var cl = bars.map(function (b) { return b.c; }), n = cl.length, last = cl[n - 1];
          var mom = last / cl[n - 21] - 1, ma = 0; for (var k = n - 200; k < n; k++) ma += cl[k]; ma /= 200;
          if (last > ma && mom > 0) sig.push({ code: e[0], name: e[1], price: last, score: mom, note: '20日 ' + fmt.pct(mom, 1) + ' · MA200 ' + fmt.num(ma, 3) });
        });
        if (valid < 3) throw new Error('行情数据获取失败（7 只 ETF 仅 ' + valid + ' 只拿到有效K线），请稍后点「重算」重试');
        sig.sort(function (a, b) { return b.score - a.score; });
        return sig.slice(0, 2);
      });
    }
    var uni = U.universe || [];
    var nameMap = {}; uni.forEach(function (u) { nameMap[u.code] = u.name; });
    return fetchKlineTexts(uni.map(function (u) { return u.code; })).then(function (texts) {
      var sig = [], valid = 0;
      uni.forEach(function (u, i) {
        var bars = parseKline(texts[i], { silent: true, klt: '101' }); var n = bars.length; if (n < 61) return;
        valid++;
        var cl = bars.map(function (b) { return b.c; });
        var last = cl[n - 1], ma20 = 0, ma60 = 0;
        for (var k = n - 20; k < n; k++) ma20 += cl[k]; ma20 /= 20;
        for (var k2 = n - 60; k2 < n; k2++) ma60 += cl[k2]; ma60 /= 60;
        var mom60 = last / cl[n - 61] - 1;
        var s = 0, s2 = 0, cnt = 0; for (var k3 = n - 59; k3 < n; k3++) { var r = cl[k3] / cl[k3 - 1] - 1; s += r; s2 += r * r; cnt++; }
        var mean = s / cnt, vol60 = Math.sqrt(Math.max(0, s2 / cnt - mean * mean) * 244);
        var hi60 = -1; for (var k4 = n - 61; k4 < n - 1; k4++) if (bars[k4].h > hi60) hi60 = bars[k4].h;
        var amt20 = 0; for (var k5 = n - 20; k5 < n; k5++) amt20 += (bars[k5].amt || 0); amt20 /= 20;
        var ok = amt20 > 5e7;
        if (t.id === 'trend') ok = ok && last > ma20 && ma20 > ma60 && mom60 > 0;
        else if (t.id === 'lowvol') ok = ok && last > ma60 && vol60 > 0;
        else if (t.id === 'breakout') ok = ok && last > hi60 && last > ma20;
        if (!ok) return;
        sig.push({ code: u.code, name: nameMap[u.code] || u.code, price: last, score: t.id === 'lowvol' ? -vol60 : mom60, note: t.id === 'lowvol' ? ('60日波动率 ' + (vol60 * 100).toFixed(1) + '% · 60日 ' + fmt.pct(mom60, 1) + ' · MA60 ' + fmt.num(ma60)) : ('60日 ' + fmt.pct(mom60, 1) + ' · MA20 ' + fmt.num(ma20) + ' · MA60 ' + fmt.num(ma60)) });
      });
      if (uni.length && valid < Math.min(30, uni.length)) throw new Error('行情数据获取失败（' + uni.length + ' 只成分股中仅 ' + valid + ' 只拿到有效K线，数据源可能被限流），请稍后点「重算」重试');
      sig.sort(function (a, b) { return b.score - a.score; });
      return sig.slice(0, t.hold || 5);
    });
  }
  function renderTsig() {
    var s = State.tsig, el = $('#tsig'); if (!s || !el) return;
    var t = tplById(s.id) || {};
    var h = '<div class="kbar"><button class="icon-btn" onclick="App.closeTsig()">✕</button><div class="ktitle"><b>' + esc(t.name) + '</b> <span class="muted small">今日选股 · ' + todayStr() + '</span></div><button class="btn sm" onclick="App.reloadTsig()">重算</button></div>';
    h += '<div class="tsig-rule small muted">' + esc((t.rule_select || []).slice(1).join(' · ')) + '　|　' + esc(t.rule_trade && t.rule_trade[0]) + ' · ' + esc(t.rule_trade && t.rule_trade[2]) + '</div>';
    if (s.loading) h += '<div class="empty" style="padding:80px 0"><span class="spinner"></span> 正在拉取' + (s.id === 'etf_rot' ? ' 7 只 ETF ' : ' 300 只沪深300成分股 ') + '日K并按模板规则计算…<div class="note" style="margin-top:8px">首次约 10～30 秒，结果当天缓存</div></div>';
    else if (s.err) h += '<div class="empty">计算失败：' + esc(s.err) + '</div>';
    else if (!s.list.length) h += '<div class="empty">今天没有股票满足这套模板的条件 → 按规则应当空仓等待。</div>';
    else {
      h += '<div class="card" style="padding:10px 12px"><div class="row between"><b>今日筛出 ' + s.list.length + ' 只</b><small class="muted">' + (s.id === 'etf_rot' ? 'ETF 池' : '沪深300 成分股') + ' · 按评分排序</small></div><div class="list">';
      s.list.forEach(function (x, i) {
        h += '<div class="item" onclick="App.openStock(\'' + x.code + '\')"><div class="rank ' + (i < 3 ? 'top' : '') + '">' + (i + 1) + '</div><div class="mid"><div class="nm">' + esc(x.name) + ' <span class="cd">' + x.code + '</span></div><div class="cd">' + esc(x.note) + '</div></div><div class="rt"><div class="px">' + fmt.num(x.price) + '</div></div></div>';
      });
      h += '</div></div>';
      h += '<button class="btn gold block" id="btnBuyBasket" ' + (State.paperBusy ? 'disabled' : '') + ' onclick="App.paperBuyBasket()">' + (State.paperBusy ? '模拟买入处理中，请勿重复点击…' : '模拟等权买入这 ' + s.list.length + ' 只（各 ' + (100 / s.list.length).toFixed(1) + '%）') + '</button>';
      h += '<div class="note" style="margin-top:8px">买入后按模板规则跟踪：' + esc((t.rule_trade || []).slice(2).join('；')) + '。下次调仓约为 ' + (t.rebal || 5) + ' 个交易日后。</div>';
    }
    h += '<div class="row" style="margin-top:10px"><button class="btn block" onclick="App.closeTsig()">返回</button></div>';
    el.innerHTML = h;
  }
  function reloadTsig() { if (!State.tsig) return; State.tsigForce = true; var id = State.tsig.id; openTemplateSignals(id); }
  function paperBuyList(list, batchKey, onDone) {
    if (!list || !list.length) return;
    if (State.paperBusy) { toast('模拟买入处理中，请勿重复点击'); return; }
    var p = migratePaper(State.paper); if (!p) { toast('先去「模拟盘」创建账户（默认 10 万）'); return; }
    if (p.halted) { toast('模拟策略已停止：' + (p.haltReason || '资金或数据异常')); return; }
    var batchId = 'basket_' + batchKey + '_' + todayStr() + '_' + list.map(function (x) { return x.code; }).join(',');
    if ((p.orders || []).some(function (o) { return o.batchId === batchId; })) { toast('该批次模拟订单已提交过，未重复下单'); return; }
    State.paperBusy = true; if (onDone) onDone();
    openSheet('<div class="empty"><span class="spinner"></span> 获取行情并模拟等权买入（模拟，非真实成交）…</div>');
    API.quotes(list.map(function (x) { return x.code; })).then(function (m) {
      var cfg = tradeCfg(p);
      // 预检：账户现金是否够每只至少买 1 手（含最低佣金）；不够就整体不下单，避免写一堆无意义的拒单记录
      var minNeed = 0, nQuoted = 0;
      list.forEach(function (x) {
        var q0 = m[x.code]; if (!q0 || !(q0.price > 0)) return;
        nQuoted++;
        var f0 = C.fillPrice(q0.price, 'buy', cfg), lotAmt = f0 * cfg.lot;
        minNeed += lotAmt + Math.max(lotAmt * cfg.commission, cfg.minComm);
      });
      if (nQuoted && p.cash < minNeed) {
        State.paperBusy = false; closeSheet();
        toast('模拟资金不足：等权买入这 ' + list.length + ' 只、每只至少 1 手约需 ¥' + fmt.yuan(minNeed, 0) + '，当前可用 ¥' + fmt.yuan(p.cash, 0) + '，未生成模拟订单');
        return;
      }
      // 等权预算：总资产 / 只数，且受「单笔上限 maxSingleRatio」约束（留 2% 给滑点/佣金，避免刚好越线被拒；1 只时也只买上限内）
      var mv0 = (p.positions || []).reduce(function (a, x) { return a + x.qty * (x.last || x.cost); }, 0);
      var equity0 = p.cash + mv0;
      var perBudget = Math.min(p.cash / Math.max(1, list.length), cfg.maxSingleRatio < 1 ? equity0 * cfg.maxSingleRatio * 0.98 : Infinity);
      var done = 0, fail = 0, reasons = [], remaining = list.length;
      list.forEach(function (x) {
        remaining--;
        var q = m[x.code];
        if (!q || !(q.price > 0)) { fail++; reasons.push((x.name || x.code) + ' 无行情'); return; }
        var budget = Math.min(perBudget, p.cash);
        var estFill = C.fillPrice(q.price, 'buy', cfg);
        var qty = Math.floor(budget / (estFill * (1 + cfg.commission)) / cfg.lot) * cfg.lot;
        if (!(qty >= cfg.lot)) {
          var oneLot = estFill * cfg.lot + Math.max(estFill * cfg.lot * cfg.commission, cfg.minComm);
          fail++; reasons.push((x.name || x.code) + ' 可用预算 ¥' + fmt.yuan(budget, 0) + '，不足 1 手（约需 ¥' + fmt.yuan(oneLot, 0) + '）'); return;
        }
        var r = paperExecute({ id: batchId + ':' + x.code, batchId: batchId, code: x.code, name: q.name || x.name, side: 'buy', qty: qty, refPrice: q.price, quote: q });
        if (r.ok) done++; else { fail++; reasons.push((q.name || x.name || x.code) + '：' + (r.reason || '未知')); }
      });
      State.paperBusy = false; savePaper(); closeSheet(); State.tab = 'paper'; renderTab();
      toast('模拟等权买入 ' + done + ' 只' + (fail ? '，' + fail + ' 只未成交（' + reasons.slice(0, 2).join('；') + '）' : '') + ' · 模拟成交非真实交易');
    }).catch(function (e) {
      State.paperBusy = false; recordError('模拟等权买入', e.message); closeSheet(); toast('模拟买入失败：' + e.message);
    });
  }
  function paperBuyBasket() {
    var s = State.tsig; if (!s || !s.list.length) return;
    paperBuyList(s.list, s.id + '_' + (s.at || 0), closeTsig);
  }
  function pickBuyBasket() {
    var r = State.sel.result; if (!r || !r.list.length) return;
    paperBuyList(r.list, 'pick_' + r.preset + '_' + (r.timeLabel || ''), null);
  }

  /* ---------------- 页面：行情 ---------------- */
  function idxCard(q) {
    return '<div class="idx" onclick="App.openStock(\'' + q.code + '\')"><div class="nm">' + esc(q.name) + '</div><div class="val ' + cls(q.pct) + '">' + fmt.num(q.price, 2) + '</div><div class="pct ' + cls(q.pct) + '">' + fmt.pctRaw(q.pct) + '</div></div>';
  }
  /* ---- 行情页榜单（同花顺风格：行业板块 + 异动榜） ---- */
  var MKT_TABS = [['up', '涨幅榜'], ['down', '跌幅榜'], ['turnover', '换手榜'], ['amount', '成交额榜'], ['volr', '量比榜'], ['mainIn', '主力净流入']];
  function mktTabRows(k) {
    var pool = (State.snap || []).filter(function (r) { return r && r.price > 0 && r.name && r.name.indexOf('ST') < 0 && r.name.indexOf('退') < 0; });
    var key = k === 'up' || k === 'down' ? 'pct' : (k === 'turnover' ? 'turnover' : (k === 'volr' ? 'volRatio' : k));
    var asc = k === 'down';
    return pool.filter(function (r) { return r[key] != null; }).sort(function (a, b) { return asc ? a[key] - b[key] : b[key] - a[key]; }).slice(0, 10);
  }
  function mktRowHtml(r, sub) {
    return '<div class="item" onclick="App.openStock(\'' + r.code + '\')"><div class="mid"><div class="nm">' + esc(r.name) + '</div><div class="cd">' + r.code + (r.industry ? ' · ' + esc(r.industry) : '') + ' · ' + esc(sub) + '</div></div><div class="rt"><div class="px">' + fmt.num(r.price) + '</div><div class="pc ' + cls(r.pct) + '">' + fmt.pctRaw(r.pct) + '</div></div></div>';
  }
  function industryStats() {
    var map = {};
    (State.snap || []).forEach(function (r) {
      if (!r || !r.industry || !(r.price > 0) || !r.name || r.name.indexOf('ST') >= 0) return;
      var a = map[r.industry] || (map[r.industry] = { name: r.industry, sum: 0, n: 0, up: 0 });
      if (r.pct == null) return;
      a.sum += r.pct; a.n++; if (r.pct > 0) a.up++;
    });
    return Object.keys(map).map(function (k) { var a = map[k]; return { name: a.name, avg: a.n ? a.sum / a.n : 0, n: a.n, up: a.up }; }).filter(function (a) { return a.n >= 4; }).sort(function (x, y) { return y.avg - x.avg; });
  }
  function renderHome() {
    var h = statusBarHtml();
    h += '<div class="grid2" id="idxGrid">';
    if (State.indices && State.indices.length) { State.indices.forEach(function (q) { h += idxCard(q); }); }
    else { for (var i = 0; i < 4; i++) h += '<div class="idx"><div class="nm muted">加载中…</div><div class="val muted">--</div><div class="pct muted">--</div></div>'; }
    h += '</div>';
    if (State.snap) {
      var up = 0, dn = 0, flat = 0, limU = 0, limD = 0, amt = 0, pcts = [];
      State.snap.forEach(function (r) { if (r.pct == null) return; if (r.pct > 0) up++; else if (r.pct < 0) dn++; else flat++; if (r.pct >= 9.8) limU++; if (r.pct <= -9.8) limD++; if (r.amount) amt += r.amount; pcts.push(r.pct); });
      pcts.sort(function (a, b) { return a - b; });
      var med = pcts.length ? pcts[Math.floor(pcts.length / 2)] : null;
      h += '<div class="card" style="margin-top:10px"><h3>市场温度 <small>' + State.snap.length + ' 只A股</small></h3>' +
        '<div class="grid4"><div class="stat"><div class="k">上涨</div><div class="v up">' + up + '</div></div><div class="stat"><div class="k">下跌</div><div class="v down">' + dn + '</div></div><div class="stat"><div class="k">涨停</div><div class="v up">' + limU + '</div></div><div class="stat"><div class="k">跌停</div><div class="v down">' + limD + '</div></div></div>' +
        '<div class="row between" style="margin-top:8px"><span class="small muted">涨跌中位数 ' + pctSpan(med) + '</span><span class="small muted">两市成交 ' + fmt.money(amt) + '</span></div>' +
        '<div class="bar" style="margin-top:8px"><i style="width:' + (up + dn ? (up / (up + dn) * 100).toFixed(1) : 0) + '%;background:var(--up)"></i></div></div>';
      // 行业板块榜：按申万行业聚合涨幅（前8 + 后3）；新浪备用源无行业字段时降级提示
      var inds = industryStats();
      if (inds.length) {
        h += '<div class="card"><h3>行业板块 <small>按涨幅 · ' + inds.length + ' 个行业</small></h3>';
        var rows = inds.slice(0, 8);
        if (State.mktIndAll) rows = inds;
        rows.forEach(function (a) {
          h += '<div class="item" onclick="App.industryDetail(\'' + esc(a.name) + '\')"><div class="mid"><div class="nm">' + esc(a.name) + '</div><div class="cd">' + a.n + ' 只 · ' + a.up + ' 涨</div></div><div class="rt"><div class="px ' + cls(a.avg) + '">' + fmt.pctRaw(a.avg, 1) + '</div><div class="pc muted">均涨跌</div></div></div>';
        });
        if (!State.mktIndAll && inds.length > 8) {
          h += '<div class="row between" style="margin-top:4px"><span class="small muted">最弱：' + esc(inds[inds.length - 1].name) + ' ' + fmt.pctRaw(inds[inds.length - 1].avg, 1) + '</span><button class="btn sm" onclick="App.toggleIndAll()">展开全部 ' + inds.length + ' 个</button></div>';
        }
        h += '</div>';
      } else {
        h += '<div class="card"><h3>行业板块 <small>暂不可用</small></h3><div class="note">当前快照来自新浪备用源（东财接口被限流），没有行业字段；行情源恢复东财后自动显示行业涨跌榜。</div></div>';
      }
      // 概念板块榜（东财源可用时显示，失败静默隐藏整卡）
      if (State.concepts && State.concepts.list && State.concepts.list.length >= 10) {
        h += '<div class="card"><h3>概念板块 <small>涨幅前8 · 右侧为主力净流入</small></h3>';
        State.concepts.list.slice(0, 8).forEach(function (a) {
          h += '<div class="item" onclick="App.conceptDetail(\'' + a.code + '\',\'' + esc(a.name) + '\')"><div class="mid"><div class="nm">' + esc(a.name) + '</div><div class="cd">' + (a.up != null && a.down != null ? a.up + ' 涨 / ' + a.down + ' 跌' : '') + '</div></div><div class="rt"><div class="px ' + cls(a.pct) + '">' + fmt.pctRaw(a.pct, 1) + '</div><div class="pc muted">' + (a.mainIn != null ? fmt.money(a.mainIn) : '--') + '</div></div></div>';
        });
        h += '</div>';
      }
      // 异动榜单
      var mt = State.mktTab || 'up';
      h += '<div class="card"><h3>异动榜 <small>点股票看详情</small></h3><div class="seg" style="margin-bottom:6px">';
      MKT_TABS.forEach(function (x) { h += '<button class="' + (mt === x[0] ? 'on' : '') + '" onclick="App.setMktTab(\'' + x[0] + '\')">' + x[1] + '</button>'; });
      h += '</div><div class="list">';
      var sub = MKT_TABS.filter(function (x) { return x[0] === mt; })[0][1];
      mktTabRows(mt).forEach(function (r) { h += mktRowHtml(r, sub); });
      h += '</div></div>';
    } else {
      h += '<div class="card" style="margin-top:10px"><h3>市场温度 <small>加载中…</small></h3><div class="note" id="snapProg">正在加载全市场行情…</div></div>';
    }
    h += '<div class="disclaimer">数据来源：东方财富公开行情接口，可能存在延迟；自选股在「自选」页签；本 App 仅供个人量化研究与模拟训练，不构成投资建议，不接入实盘交易。</div>';
    $('#view').innerHTML = h;
  }
  function loadHome() {
    if (!State.snap) { var c = loadSnapCache(); if (c) applySnapCache(c); }
    setStamp();
    var now = Date.now();
    // 概念板块（东财源；15 分钟缓存；失败静默）
    if (!State.concepts || now - State.concepts.at > 15 * 60 * 1000) {
      API.concepts().then(function (list) { State.concepts = { list: list, at: Date.now() }; if (State.tab === 'home') renderHome(); }).catch(function () { State.concepts = null; });
    }
    // 15 秒内重复切入行情页直接复用指数/自选行情，避免无意义重复请求
    if (!State.indices || !State.indices.length || !State.lastHomeAt || now - State.lastHomeAt > 15000) {
      State.lastHomeAt = now;
      var jobs = [];
      jobs.push(API.indices().then(function (x) { State.indices = x; }).catch(function (e) { toast('指数加载失败：' + e.message); }));
      jobs.push(API.quotes(State.watch).then(function (m) { Object.assign(State.quotes, m); }).catch(function (e) { toast('自选行情失败：' + e.message); }));
      Promise.all(jobs).then(function () { if (State.tab === 'home') renderHome(); });
    }
    if (!State.snap) { loadSnapshot(false).then(function () { if (State.tab === 'home') renderHome(); }).catch(function (e) {}); }
    else {
      renderHome();
      if (State.snapCached) loadSnapshot(true).then(function () { if (State.tab === 'home') renderHome(); }).catch(function () {});
    }
  }
  function addWatchCode(code) {
    if (State.watch.indexOf(code) >= 0) { toast('已在自选里'); return; }
    API.quotes([code]).then(function (m) {
      var q = m[code];
      if (!q || !(q.price > 0)) { toast('没取到该代码的行情，请检查是否输错'); return; }
      State.watch.push(code); store.set('watch', State.watch); Object.assign(State.quotes, m); toast('已加入自选');
      if (State.tab === 'watch') renderWatch();
    }).catch(function (e) { toast('行情失败：' + e.message); });
  }
  function removeWatch(code) {
    var i = State.watch.indexOf(code); if (i < 0) return;
    State.watch.splice(i, 1); store.set('watch', State.watch);
    if (State.tab === 'watch') renderWatch(); else if (State.tab === 'home') renderHome();
    toast('已移出自选');
  }
  /* ---- 自选页 ---- */
  function renderWatch() {
    var h = statusBarHtml();
    h += '<div class="card"><h3>自选股 <small>' + State.watch.length + ' 只 · 点看详情/交易</small></h3>';
    h += '<div class="row" style="margin-top:6px"><input id="watchInput" placeholder="搜索代码或名称，如 600519 / 茅台" style="flex:1" onkeydown="if(event.key===\'Enter\')App.searchStock()"><button class="btn gold sm" onclick="App.searchStock()">搜索</button></div>';
    if (!State.watch.length) h += '<div class="empty">还没有自选股，搜索代码或名称加入</div>';
    else {
      h += '<div class="list">';
      State.watch.forEach(function (code) {
        var q = State.quotes[code];
        var row = (State.snap || []).filter(function (r) { return r.code === code; })[0];
        var nm = q && q.name ? q.name : (row && row.name ? row.name : code);
        var dead = q && !(q.price > 0);
        var ind = row && row.industry ? ' · ' + row.industry : '';
        var extra = q && q.price > 0 && q.turnover != null ? ' · 换手 ' + fmt.num(q.turnover, 2) + '%' : '';
        h += '<div class="item" onclick="App.openStock(\'' + code + '\')"><div class="mid"><div class="nm">' + esc(nm) + '</div><div class="cd">' + code + ind + extra + (dead ? ' · 无行情' : '') + '</div></div><div class="rt"><div class="px ' + cls(q && q.pct) + '">' + (q && q.price > 0 ? fmt.num(q.price) : '--') + '</div><div class="pc ' + cls(q && q.pct) + '">' + (q && q.price > 0 ? fmt.pctRaw(q.pct) : '--') + '</div></div><button class="icon-btn" style="width:28px;font-size:14px" title="移出自选" onclick="event.stopPropagation();App.removeWatch(\'' + code + '\')">✕</button></div>';
      });
      h += '</div>';
    }
    h += '</div>';
    // 自选概览
    var vals = State.watch.map(function (c) { return State.quotes[c]; }).filter(function (q) { return q && q.pct != null; });
    if (vals.length) {
      var avg = vals.reduce(function (s, q) { return s + q.pct; }, 0) / vals.length;
      var ups = vals.filter(function (q) { return q.pct > 0; }).length;
      h += '<div class="card"><h3>自选概览</h3><div class="grid3"><div class="stat"><div class="k">平均涨跌</div><div class="v sm ' + cls(avg) + '">' + fmt.pctRaw(avg, 2) + '</div></div><div class="stat"><div class="k">上涨 / 下跌</div><div class="v sm"><span class="up">' + ups + '</span> / <span class="down">' + (vals.length - ups) + '</span></div></div><div class="stat"><div class="k">样本</div><div class="v sm">' + vals.length + '</div></div></div></div>';
    }
    h += '<div class="disclaimer">自选与搜索共用全市场数据；加入/移出即时落盘，不上传。</div>';
    $('#view').innerHTML = h;
  }
  function loadWatch() {
    if (!State.snap) { var c = loadSnapCache(); if (c) applySnapCache(c); renderWatch(); }
    setStamp();
    API.quotes(State.watch).then(function (m) { Object.assign(State.quotes, m); if (State.tab === 'watch') renderWatch(); }).catch(function () {});
  }
  function setMktTab(k) { State.mktTab = k; renderHome(); }
  function toggleIndAll() { State.mktIndAll = !State.mktIndAll; renderHome(); }
  function industryDetail(name) {
    var pool = (State.snap || []).filter(function (r) { return r.industry === name && r.price > 0; }).sort(function (a, b) { return (b.pct || 0) - (a.pct || 0); });
    if (!pool.length) { toast('没有该行业数据'); return; }
    var avg = pool.reduce(function (s, r) { return s + (r.pct || 0); }, 0) / pool.length;
    var h = '<h2><span>' + esc(name) + ' <span class="muted small">' + pool.length + ' 只 · 均涨跌 ' + fmt.pctRaw(avg, 2) + '</span></span><button class="icon-btn" onclick="App.closeSheet()">✕</button></h2><div class="list">';
    pool.slice(0, 40).forEach(function (r) { h += mktRowHtml(r, esc(name)); });
    if (pool.length > 40) h += '<div class="note" style="padding:6px 2px">仅显示前 40 只（按涨幅）</div>';
    openSheet(h + '</div>');
  }
  function conceptDetail(bk, name) {
    openSheet('<div class="empty"><span class="spinner"></span> 加载「' + esc(name) + '」成分股…</div>');
    API.boardMembers(bk).then(function (list) {
      if (!list.length) { openSheet('<h2>加载失败</h2><div class="muted">没有取到成分股数据</div>'); return; }
      var avg = list.reduce(function (s, r) { return s + (r.pct || 0); }, 0) / list.length;
      var h = '<h2><span>' + esc(name) + ' <span class="muted small">' + list.length + ' 只 · 均涨跌 ' + fmt.pctRaw(avg, 2) + '</span></span><button class="icon-btn" onclick="App.closeSheet()">✕</button></h2><div class="list">';
      list.forEach(function (r) { h += mktRowHtml(r, esc(name)); });
      openSheet(h + '</div>');
    }).catch(function (e) { openSheet('<h2>加载失败</h2><div class="muted">' + esc(e.message) + '</div>'); });
  }
  function searchStock() {
    var el = $('#watchInput');
    var v = (el ? el.value : (State.searchTerm || '')).trim();
    if (!v && el == null) { openSheet('<h2>搜索</h2><div class="field"><input id="watchInput" placeholder="输入代码或名称" onkeydown="if(event.key===\'Enter\')App.searchAgain()"></div><button class="btn gold block" onclick="App.searchAgain()">搜索</button>'); return; }
    if (!v) return;
    if (/^\d{6}$/.test(v)) { openStock(v); return; }
    if (!State.snap) { toast('全市场行情还在加载，请稍候；或直接输入 6 位代码（北交所 4/8/92 开头也可）'); return; }
    var res = State.snap.filter(function (r) { return r.name && r.name.indexOf(v) >= 0; }).slice(0, 30);
    if (!res.length) {
      if (/^[48]\d{5}$/.test(v) || /^92\d{4}$/.test(v)) {
        openSheet('<h2>按代码打开（北交所）</h2><div class="note">名称搜索基于沪深快照，没有北交所名单。点击下方按钮直接打开该代码的行情详情。</div><button class="btn gold block" style="margin-top:8px" onclick="App.openStock(\'' + v + '\')">打开 ' + esc(v) + '</button>');
        return;
      }
      toast('没找到「' + v + '」相关的股票'); return;
    }
    var h = '<h2><span>搜索「' + esc(v) + '」<span class="muted small"> ' + res.length + ' 只</span></span><button class="icon-btn" onclick="App.closeSheet()">✕</button></h2><div class="list">';
    res.forEach(function (r) {
      var inW = State.watch.indexOf(r.code) >= 0;
      h += '<div class="item"><div class="mid" onclick="App.openStock(\'' + r.code + '\')"><div class="nm">' + esc(r.name) + '</div><div class="cd">' + r.code + (r.industry ? ' · ' + esc(r.industry) : '') + '</div></div><div class="rt"><div class="px">' + fmt.num(r.price) + '</div><div class="pc ' + cls(r.pct) + '">' + fmt.pctRaw(r.pct) + '</div></div><button class="btn sm ' + (inW ? '' : 'gold') + '" onclick="App.toggleWatch(\'' + r.code + '\');App.searchAgain()">' + (inW ? '已自选' : '+ 自选') + '</button></div>';
    });
    h += '</div>';
    State.searchTerm = v; openSheet(h);
  }
  function searchAgain() { var v = State.searchTerm; if (!v) return; var el = $('#watchInput'); if (el) el.value = v; searchStock(); }
  function toggleWatch(code) {
    var i = State.watch.indexOf(code);
    if (i >= 0) { State.watch.splice(i, 1); toast('已移出自选'); } else { State.watch.push(code); toast('已加入自选'); }
    store.set('watch', State.watch);
  }

  /* ---------------- 股票详情 ---------------- */
  function openStock(code) {
    openSheet('<div class="empty"><span class="spinner"></span> 加载 ' + code + ' …</div>');
    Promise.all([API.quotes([code]), API.kline(code, 120)]).then(function (res) {
      var q = res[0][code] || { code: code, name: code, price: null, pct: null };
      var bars = res[1];
      var row = (State.snap || []).filter(function (r) { return r.code === code; })[0] || {};
      if (!q.name || q.name === code) q.name = row.name || code;
      var closes = bars.map(function (b) { return b.c; });
      var ma5 = C.smaSeries(closes, 5), ma20 = C.smaSeries(closes, 20), ma60 = C.smaSeries(closes, 60);
      var last = closes.length - 1;
      var inWatch = State.watch.indexOf(code) >= 0;
      var pe = row.pe != null ? row.pe : null;
      var mom60 = row.mom60;
      if (mom60 == null && closes.length > 61) mom60 = closes[last] / closes[last - 60] - 1;
      var html = '<h2><span>' + esc(q.name) + ' <span class="muted small">' + code + '</span></span><button class="icon-btn" onclick="App.closeSheet()">✕</button></h2>';
      html += '<div class="row between"><div><div style="font-size:26px;font-weight:800" class="' + cls(q.pct) + '">' + fmt.num(q.price) + '</div><div class="' + cls(q.pct) + '" style="font-weight:600">' + fmt.pctRaw(q.pct) + (q.chg != null ? '　' + (q.chg > 0 ? '+' : '') + fmt.num(q.chg) : '') + '</div></div><div class="small muted" style="text-align:right">今开 ' + fmt.num(q.open) + '<br>最高 ' + fmt.num(q.high) + '　最低 ' + fmt.num(q.low) + '</div></div>';
      html += '<canvas id="stkChart" class="chart mini" style="margin-top:8px" onclick="App.openKline(\'' + code + '\')"></canvas>';
      if (bars.length) {
        html += '<div class="grid4" style="margin-top:8px"><div class="stat"><div class="k">MA5</div><div class="v sm">' + fmt.num(ma5[last]) + '</div></div><div class="stat"><div class="k">MA20</div><div class="v sm">' + fmt.num(ma20[last]) + '</div></div><div class="stat"><div class="k">MA60</div><div class="v sm">' + fmt.num(ma60[last]) + '</div></div><div class="stat"><div class="k">60日涨幅</div><div class="v sm ' + cls(mom60) + '">' + fmt.pctRaw(mom60) + '</div></div></div>';
      }
      html += '<div class="grid3" style="margin-top:8px"><div class="stat"><div class="k">换手率</div><div class="v sm">' + (q.turnover != null ? fmt.num(q.turnover) + '%' : '--') + '</div></div><div class="stat"><div class="k">量比</div><div class="v sm">' + fmt.num(q.volRatio) + '</div></div><div class="stat"><div class="k">市盈率(动)</div><div class="v sm">' + fmt.num(pe) + '</div></div></div>';
      html += '<div class="row" style="margin-top:12px;flex-wrap:wrap"><button class="btn sm" onclick="App.toggleWatch(\'' + code + '\');App.openStock(\'' + code + '\')">' + (inWatch ? '移出自选' : '加自选') + '</button><button class="btn sm blue" onclick="App.openKline(\'' + code + '\')">K线·指标</button><button class="btn sm red" onclick="App.openTrade(\'' + code + '\',\'buy\')">模拟买入</button><button class="btn sm green" onclick="App.openTrade(\'' + code + '\',\'sell\')">模拟卖出</button><button class="btn sm blue" onclick="App.aiAsk(\'请结合技术面和基本面，分析 ' + code + ' ' + esc(q.name) + ' 当前处于什么状态，风险和关注点是什么？\')">AI 诊断</button></div>';
      html += '<div class="note" style="margin-top:8px">K线为前复权日线（近 ' + bars.length + ' 个交易日），黄线收盘价，灰线 MA20。</div>';
      openSheet(html);
      var cv = $('#stkChart');
      if (cv && closes.length) drawLines(cv, [{ values: closes, color: '#ffb648', fill: true }, { values: ma20, color: '#7f8cab', width: 1.2 }], { labels: bars.map(function (b) { return b.d; }) });
      // 缓存给 AI 用
      State.lastStock = { code: code, name: q.name, price: q.price, pct: q.pct, mom60: mom60, pe: pe, pb: row.pb, ma5: ma5[last], ma20: ma20[last], ma60: ma60[last], bars: bars.length, recent: bars.slice(-20).map(function (b) { return b.c; }), recentFrom: bars.length ? bars[Math.max(0, bars.length - 20)].d : '' };
    }).catch(function (e) { openSheet('<h2>加载失败</h2><div class="muted">' + esc(e.message) + '</div><div class="row" style="margin-top:10px"><button class="btn" onclick="App.closeSheet()">关闭</button></div>'); });
  }

  /* ---------------- K线（日/周/月 + 成交量 + 均线 + MACD/KDJ） ---------------- */
  function klineYears(klt) { return klt === '101' ? 2 : (klt === '102' ? 5 : 0); }
  function openKline(code, name) {
    State.kline = { code: code, name: name || code, klt: '101', ind: 'macd', bars: [], quote: (State.quotes || {})[code] || null, loading: true, err: '', view: null, cursor: null };
    var el = $('#kline'); el.classList.add('open');
    document.body.style.overflow = 'hidden';
    renderKline(); loadKlineData();
  }
  function closeKline() { var el = $('#kline'); if (el) el.classList.remove('open'); document.body.style.overflow = ''; }
  function setKlt(k) { if (State.kline.klt === k) return; State.kline.klt = k; State.kline.loading = true; State.kline.bars = []; State.kline.err = ''; renderKline(); loadKlineData(); }
  function setInd(i) { State.kline.ind = i; renderKline(); }
  function loadKlineData() {
    var k = State.kline; if (!k || !k.code) return;
    var reqCode = k.code, reqKlt = k.klt;
    Promise.all([API.kline(k.code, klineYears(k.klt), k.klt), API.quotes([k.code]).catch(function () { return {}; })]).then(function (res) {
      if (State.kline !== k || k.code !== reqCode || k.klt !== reqKlt) return;
      k.bars = res[0]; if (res[1][reqCode]) { k.quote = res[1][reqCode]; if (k.quote.name) k.name = k.quote.name; }
      k.loading = false; k.view = klDefaultView(k.bars.length); k.cursor = null; renderKline();
    }).catch(function (e) { if (State.kline !== k) return; k.loading = false; k.err = e.message; renderKline(); });
  }
  function klineLegend(bars, ind) {
    var n = bars.length, c = bars.map(function (b) { return b.c; }); if (n < 2) return '';
    var i = n - 1, s = '';
    var ma5 = C.smaSeries(c, 5), ma10 = C.smaSeries(c, 10), ma20 = C.smaSeries(c, 20), ma60 = C.smaSeries(c, 60);
    s += '<span style="color:#f7d154">MA5 ' + fmt.num(ma5[i]) + '</span> <span style="color:#4c8dff">MA10 ' + fmt.num(ma10[i]) + '</span> <span style="color:#ff8a3d">MA20 ' + fmt.num(ma20[i]) + '</span> <span style="color:#b07cff">MA60 ' + fmt.num(ma60[i]) + '</span>';
    if (ind === 'macd') { var m = C.macd(c); s += '<br><span style="color:#f7d154">DIF ' + fmt.num(m.dif[i], 3) + '</span> <span style="color:#4c8dff">DEA ' + fmt.num(m.dea[i], 3) + '</span> <span style="color:' + (m.hist[i] >= 0 ? '#f04a4a' : '#26c28e') + '">MACD ' + fmt.num(m.hist[i], 3) + '</span>'; }
    else { var k2 = C.kdj(bars); s += '<br><span style="color:#f7d154">K ' + fmt.num(k2.k[i], 1) + '</span> <span style="color:#4c8dff">D ' + fmt.num(k2.d[i], 1) + '</span> <span style="color:#ff6ac1">J ' + fmt.num(k2.j[i], 1) + '</span>'; }
    return s;
  }
  function klDefaultView(n) { return { start: Math.max(0, n - Math.min(140, n)), visN: Math.min(140, n) }; }
  function drawKlineChart(canvas, bars, indKey) {
    if (!canvas) return;
    var k = State.kline || {};
    var view = k.view || klDefaultView(bars.length);
    var dpr = window.devicePixelRatio || 1;
    var w = canvas.clientWidth || 360, h = canvas.clientHeight || 430;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    var ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    var n = bars.length; if (n < 2) { ctx.fillStyle = '#7c8798'; ctx.font = '13px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('K线数据不足', w / 2, h / 2); return; }
    var start = Math.max(0, Math.min(view.start, n - 2));
    var visN = Math.max(20, Math.min(view.visN, n - start));
    k._geom = { padL: 2, padR: 44, start: start, visN: visN };
    var sub = bars.slice(start, start + visN);
    var m = sub.length;
    var c = bars.map(function (b) { return b.c; });
    var ma5 = C.smaSeries(c, 5), ma10 = C.smaSeries(c, 10), ma20 = C.smaSeries(c, 20), ma60 = C.smaSeries(c, 60);
    var padL = 2, padR = 44, top = 8, gap = 14, bottomPad = 16;
    var usableH = h - top - bottomPad;
    var indH = usableH * 0.20, volH = usableH * 0.14;
    var priceH = usableH - volH - indH - gap * 2;
    var priceTop = top, priceBot = priceTop + priceH;
    var volTop = priceBot + gap, volBot = volTop + volH;
    var indTop = volBot + gap, indBot = indTop + indH;
    var plotW = w - padL - padR;
    var mx = -Infinity, mn = Infinity;
    sub.forEach(function (b) { if (b.h > mx) mx = b.h; if (b.l < mn) mn = b.l; });
    [ma5, ma10, ma20, ma60].forEach(function (mm) { for (var q = start; q < start + visN; q++) { var v = mm[q]; if (v != null) { if (v > mx) mx = v; if (v < mn) mn = v; } } });
    var pd = (mx - mn) * 0.04 || 1; mn -= pd; mx += pd;
    var step = plotW / m;
    var bw = Math.max(1, Math.min(10, step * 0.68));
    var X = function (i) { return padL + step * (i - start) + step / 2; };
    var Y = function (v) { return priceTop + priceH * (1 - (v - mn) / (mx - mn)); };
    ctx.font = '10px sans-serif'; ctx.textBaseline = 'middle';
    // 价格轴网格 + 右侧刻度（保留 2 位小数）
    for (var g = 0; g <= 4; g++) {
      var gy = priceTop + priceH * g / 4;
      ctx.strokeStyle = 'rgba(255,255,255,.06)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(padL, gy); ctx.lineTo(w - padR, gy); ctx.stroke();
      ctx.fillStyle = '#7c8798'; ctx.textAlign = 'left'; ctx.fillText((mx - (mx - mn) * g / 4).toFixed(2), w - padR + 3, gy);
    }
    ctx.strokeStyle = 'rgba(255,255,255,.06)'; ctx.beginPath(); ctx.moveTo(padL, volBot); ctx.lineTo(w - padR, volBot); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(padL, indBot); ctx.lineTo(w - padR, indBot); ctx.stroke();
    var UP = '#f04a4a', DN = '#26c28e';
    var vmx = 0; sub.forEach(function (b) { if (b.v > vmx) vmx = b.v; });
    for (var i = start; i < start + visN; i++) {
      var b = bars[i], x = X(i), up = b.c >= b.o, col = up ? UP : DN;
      ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, Y(b.h)); ctx.lineTo(x, Y(b.l)); ctx.stroke();
      var y1 = Y(Math.max(b.o, b.c)), y2 = Y(Math.min(b.o, b.c));
      ctx.fillRect(x - bw / 2, y1, bw, Math.max(1, y2 - y1));
      if (vmx > 0) { var vh = (b.v || 0) / vmx * (volH - 2); ctx.globalAlpha = 0.78; ctx.fillRect(x - bw / 2, volBot - vh, bw, Math.max(1, vh)); ctx.globalAlpha = 1; }
    }
    [[ma5, '#f7d154'], [ma10, '#4c8dff'], [ma20, '#ff8a3d'], [ma60, '#b07cff']].forEach(function (mm) {
      ctx.strokeStyle = mm[1]; ctx.lineWidth = 1.1; ctx.beginPath(); var st = false;
      for (var i2 = start; i2 < start + visN; i2++) { var v = mm[0][i2]; if (v == null) { st = false; continue; } var px = X(i2), py = Y(v); if (!st) { ctx.moveTo(px, py); st = true; } else ctx.lineTo(px, py); }
      ctx.stroke();
    });
    var mxv2 = 0;
    if (indKey === 'macd') {
      var md = C.macd(c);
      md.dif.concat(md.dea, md.hist).forEach(function (v) { if (v != null && Math.abs(v) > mxv2) mxv2 = Math.abs(v); }); if (!mxv2) mxv2 = 0.01;
      var mid = indTop + indH / 2;
      var IY = function (v) { return mid - v / mxv2 * (indH / 2 - 2); };
      ctx.strokeStyle = 'rgba(255,255,255,.08)'; ctx.beginPath(); ctx.moveTo(padL, mid); ctx.lineTo(w - padR, mid); ctx.stroke();
      for (var j = start; j < start + visN; j++) {
        if (md.hist[j] == null) continue;
        ctx.fillStyle = md.hist[j] >= 0 ? UP : DN; var hy = IY(md.hist[j]);
        ctx.fillRect(X(j) - Math.max(1, bw * 0.35), Math.min(mid, hy), Math.max(1, bw * 0.7), Math.max(1, Math.abs(hy - mid)));
      }
      [[md.dif, '#f7d154'], [md.dea, '#4c8dff']].forEach(function (s) {
        ctx.strokeStyle = s[1]; ctx.lineWidth = 1.1; ctx.beginPath(); var st2 = false;
        for (var kk = start; kk < start + visN; kk++) { if (s[0][kk] == null) { st2 = false; continue; } var px2 = X(kk), py2 = IY(s[0][kk]); if (!st2) { ctx.moveTo(px2, py2); st2 = true; } else ctx.lineTo(px2, py2); }
        ctx.stroke();
      });
      ctx.fillStyle = '#7c8798'; ctx.textAlign = 'left'; ctx.fillText('MACD(12,26,9)', padL + 2, indTop + 8);
    } else {
      var kj = C.kdj(bars), lo = Infinity, hi = -Infinity;
      [kj.k, kj.d, kj.j].forEach(function (a) { a.forEach(function (v) { if (v != null) { if (v < lo) lo = v; if (v > hi) hi = v; } }); });
      if (!isFinite(lo)) { lo = 0; hi = 100; }
      var pd2 = (hi - lo) * 0.05 || 1; lo -= pd2; hi += pd2;
      var JY = function (v) { return indTop + indH * (1 - (v - lo) / (hi - lo)); };
      [20, 50, 80].forEach(function (lv) { if (lv > lo && lv < hi) { ctx.strokeStyle = 'rgba(255,255,255,.07)'; ctx.beginPath(); ctx.moveTo(padL, JY(lv)); ctx.lineTo(w - padR, JY(lv)); ctx.stroke(); } });
      [[kj.k, '#f7d154'], [kj.d, '#4c8dff'], [kj.j, '#ff6ac1']].forEach(function (s) {
        ctx.strokeStyle = s[1]; ctx.lineWidth = 1.1; ctx.beginPath(); var st3 = false;
        for (var kk2 = start; kk2 < start + visN; kk2++) { if (s[0][kk2] == null) { st3 = false; continue; } var px3 = X(kk2), py3 = JY(s[0][kk2]); if (!st3) { ctx.moveTo(px3, py3); st3 = true; } else ctx.lineTo(px3, py3); }
        ctx.stroke();
      });
      ctx.fillStyle = '#7c8798'; ctx.textAlign = 'left'; ctx.fillText('KDJ(9,3,3)', padL + 2, indTop + 8);
    }
    // X 轴：5 个日期刻度 + 竖网格线
    ctx.fillStyle = '#7c8798'; ctx.textBaseline = 'bottom';
    for (var g2 = 0; g2 <= 4; g2++) {
      var gx = padL + plotW * g2 / 4;
      if (g2 > 0 && g2 < 4) { ctx.strokeStyle = 'rgba(255,255,255,.05)'; ctx.beginPath(); ctx.moveTo(gx, top); ctx.lineTo(gx, indBot); ctx.stroke(); }
      var ix = Math.min(n - 1, Math.max(0, Math.round(start + (visN - 1) * g2 / 4)));
      ctx.textAlign = g2 === 0 ? 'left' : (g2 === 4 ? 'right' : 'center');
      ctx.fillText(String(bars[ix].d).slice(4), Math.min(Math.max(gx, padL + 12), w - padR - 12), h - 1);
    }
    // 最新价虚线
    var lastBar = bars[n - 1];
    ctx.setLineDash([3, 3]); ctx.strokeStyle = lastBar.c >= lastBar.o ? 'rgba(240,74,74,.5)' : 'rgba(38,194,142,.5)';
    ctx.beginPath(); ctx.moveTo(padL, Y(lastBar.c)); ctx.lineTo(w - padR, Y(lastBar.c)); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = lastBar.c >= lastBar.o ? UP : DN; ctx.fillRect(w - padR + 1, Y(lastBar.c) - 7, padR - 2, 14);
    ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(lastBar.c.toFixed(2), w - padR + 3, Y(lastBar.c));
    // 十字光标
    if (k.cursor != null && k.cursor >= start && k.cursor < start + visN) {
      var cx = X(k.cursor);
      ctx.setLineDash([4, 3]); ctx.strokeStyle = 'rgba(255,214,140,.75)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(cx, top); ctx.lineTo(cx, indBot); ctx.stroke();
      var cyv = bars[k.cursor].c;
      ctx.beginPath(); ctx.moveTo(padL, Y(cyv)); ctx.lineTo(w - padR, Y(cyv)); ctx.stroke();
      ctx.setLineDash([]);
      // 底部日期标签
      ctx.fillStyle = 'rgba(255,182,72,.9)'; ctx.fillRect(Math.max(padL, Math.min(cx - 26, w - padR - 52)), h - 14, 52, 13);
      ctx.fillStyle = '#0b0f1a'; ctx.textAlign = 'center'; ctx.fillText(String(bars[k.cursor].d), Math.max(padL + 26, Math.min(cx, w - padR - 26)), h - 7);
      // 右侧价格标签
      ctx.fillStyle = 'rgba(255,182,72,.9)'; ctx.fillRect(w - padR + 1, Y(cyv) - 7, padR - 2, 14);
      ctx.fillStyle = '#0b0f1a'; ctx.textAlign = 'left'; ctx.fillText(cyv.toFixed(2), w - padR + 3, Y(cyv));
    }
    k._geom.Y = Y; k._geom.X = X;
  }
  /* ---- K线手势：单指横滑平移 / 竖滑或点按十字光标 / 双指捏合缩放 ---- */
  function klIdxAtX(px) {
    var k = State.kline, geo = k && k._geom; if (!geo) return null;
    var step = (360 - geo.padL - geo.padR) / geo.visN; // 由调用方传宽度，这里用 canvas 实宽重算
    var cv = $('#kchart'); if (cv) step = (cv.clientWidth - geo.padL - geo.padR) / geo.visN;
    var i = geo.start + Math.floor((px - geo.padL) / step);
    return Math.max(geo.start, Math.min(geo.start + geo.visN - 1, i));
  }
  function klSetCursor(i) {
    var k = State.kline; if (!k) return;
    k.cursor = (i == null || k.bars[i] == null) ? null : i;
    redrawK();
  }
  function klCursorAt(clientX) {
    var k = State.kline; if (!k || !k.bars.length) return;
    var cv = $('#kchart'); if (!cv) return;
    var rect = cv.getBoundingClientRect();
    klSetCursor(klIdxAtX(clientX - rect.left));
  }
  function klZoom(factor) {
    var k = State.kline; if (!k || !k.bars.length || !k._geom) return;
    var n = k.bars.length, geo = k._geom;
    var anchor = k.cursor != null ? k.cursor : geo.start + geo.visN - 1;
    var rel = (anchor - geo.start) / geo.visN;
    var visN = Math.round(geo.visN * factor);
    visN = Math.max(20, Math.min(n, visN));
    var start = Math.round(anchor - rel * visN);
    start = Math.max(0, Math.min(n - visN, start));
    k.view = { start: start, visN: visN };
    redrawK();
  }
  function klPan(dxBars) {
    var k = State.kline; if (!k || !k.bars.length || !k._geom) return;
    var n = k.bars.length, geo = k._geom;
    var start = Math.round(geo.start + dxBars);
    start = Math.max(0, Math.min(n - geo.visN, start));
    if (start === geo.start) return;
    k.view = { start: start, visN: geo.visN };
    redrawK();
  }
  function redrawK() {
    var k = State.kline; if (!k || !k.bars.length) return;
    drawKlineChart($('#kchart'), k.bars, k.ind);
    var lg = $('#klegend'); if (lg) lg.innerHTML = klineLegendAt(k.bars, k.ind, k.cursor);
    var st = $('#kstats');
    if (st) {
      var i = k.cursor != null ? k.cursor : k.bars.length - 1;
      var b = k.bars[i], prev = k.bars[i - 1];
      var pc = prev ? (b.c / prev.c - 1) * 100 : null;
      st.textContent = (k.cursor != null ? '【十字光标】' : '') + String(b.d) + ' · 开' + fmt.num(b.o) + ' 高' + fmt.num(b.h) + ' 低' + fmt.num(b.l) + ' 收' + fmt.num(b.c) + (pc != null ? ' 涨跌' + fmt.pctRaw(pc, 2) : '') + ' 量' + fmt.money(b.v) + ' 额' + fmt.money(b.a || (b.v * b.c));
    }
  }
  function klineLegendAt(bars, ind, cursor) {
    var n = bars.length, c = bars.map(function (b) { return b.c; }); if (n < 2) return '';
    var i = cursor != null && bars[cursor] ? cursor : n - 1, s = '';
    var ma5 = C.smaSeries(c, 5), ma10 = C.smaSeries(c, 10), ma20 = C.smaSeries(c, 20), ma60 = C.smaSeries(c, 60);
    s += '<span style="color:#f7d154">MA5 ' + fmt.num(ma5[i]) + '</span> <span style="color:#4c8dff">MA10 ' + fmt.num(ma10[i]) + '</span> <span style="color:#ff8a3d">MA20 ' + fmt.num(ma20[i]) + '</span> <span style="color:#b07cff">MA60 ' + fmt.num(ma60[i]) + '</span>';
    if (ind === 'macd') { var mm = C.macd(c); s += '<br><span style="color:#f7d154">DIF ' + fmt.num(mm.dif[i], 3) + '</span> <span style="color:#4c8dff">DEA ' + fmt.num(mm.dea[i], 3) + '</span> <span style="color:' + (mm.hist[i] >= 0 ? '#f04a4a' : '#26c28e') + '">MACD ' + fmt.num(mm.hist[i], 3) + '</span>'; }
    else { var k2 = C.kdj(bars); s += '<br><span style="color:#f7d154">K ' + fmt.num(k2.k[i], 1) + '</span> <span style="color:#4c8dff">D ' + fmt.num(k2.d[i], 1) + '</span> <span style="color:#ff6ac1">J ' + fmt.num(k2.j[i], 1) + '</span>'; }
    return s;
  }
  function klBind() {
    var cv = $('#kchart'); if (!cv) return;
    var tg = { mode: '', x0: 0, y0: 0, moved: false, d0: 0 };
    var dist2 = function (ts) { var dx = ts[0].clientX - ts[1].clientX, dy = ts[0].clientY - ts[1].clientY; return Math.sqrt(dx * dx + dy * dy); };
    cv.addEventListener('touchstart', function (e) {
      if (e.touches.length === 2) { tg.mode = 'pinch'; tg.d0 = dist2(e.touches); }
      else { tg.mode = 'down'; tg.x0 = e.touches[0].clientX; tg.y0 = e.touches[0].clientY; tg.moved = false; }
    }, { passive: true });
    cv.addEventListener('touchmove', function (e) {
      var k = State.kline; if (!k || !k.bars.length) return;
      if (tg.mode === 'pinch' && e.touches.length === 2) {
        e.preventDefault();
        var d = dist2(e.touches); if (tg.d0 > 0 && d > 0) klZoom(tg.d0 / d);
        tg.d0 = d; tg.moved = true; return;
      }
      if (e.touches.length !== 1) return;
      var dx = e.touches[0].clientX - tg.x0, dy = e.touches[0].clientY - tg.y0;
      if (!tg.moved && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) { tg.moved = true; tg.mode = 'pan'; }
      else if (!tg.moved && Math.abs(dy) > 10) { tg.moved = true; tg.mode = 'cross'; }
      if (tg.mode === 'pan') { e.preventDefault(); klPan(-(dx > 0 ? Math.ceil(dx / 22) : Math.floor(dx / 22))); tg.x0 = e.touches[0].clientX; }
      else if (tg.mode === 'cross') { e.preventDefault(); klCursorAt(e.touches[0].clientX); }
    }, { passive: false });
    cv.addEventListener('touchend', function (e) {
      var k = State.kline; if (!k) { tg.mode = ''; return; }
      if (tg.mode === 'down' && !tg.moved && e.changedTouches.length === 1) {
        var rect = cv.getBoundingClientRect();
        var idx = klIdxAtX(tg.x0 - rect.left);
        if (k.cursor != null && k.cursor === idx) klSetCursor(null);
        else klSetCursor(idx);
      }
      tg.mode = '';
    });
    cv.addEventListener('mousewheel', function (e) { e.preventDefault(); klZoom(e.deltaY > 0 ? 1.12 : 0.9); }, { passive: false });
  }
  function renderKline() {
    var k = State.kline, el = $('#kline'); if (!el || !k) return;
    var q = k.quote || {};
    var h = '<div class="kbar"><button class="icon-btn" onclick="App.closeKline()">✕</button><div class="ktitle"><b>' + esc(k.name) + '</b> <span class="muted small">' + esc(k.code) + '</span></div><div class="kprice ' + cls(q.pct) + '">' + fmt.num(q.price) + ' <span class="small">' + fmt.pctRaw(q.pct) + '</span></div></div>';
    h += '<div class="kchips">';
    [['101', '日K'], ['102', '周K'], ['103', '月K']].forEach(function (x) { h += '<button class="chip ' + (k.klt === x[0] ? 'on' : '') + '" onclick="App.setKlt(\'' + x[0] + '\')">' + x[1] + '</button>'; });
    h += '<span class="small muted" style="margin-left:auto">点按=十字光标 · 横滑=平移 · 双指=缩放</span></div>';
    if (k.loading) h += '<div class="empty" style="padding:120px 0"><span class="spinner"></span> 加载 K 线…</div>';
    else if (k.err) h += '<div class="empty">K线加载失败：' + esc(k.err) + '</div>';
    else if (!k.bars.length) h += '<div class="empty">没有K线数据</div>';
    else {
      h += '<canvas id="kchart" class="kcanvas"></canvas>';
      h += '<div class="klegend" id="klegend"></div>';
      var bars = k.bars, last = bars[bars.length - 1];
      h += '<div class="kchips" style="margin-top:8px"><span class="small muted">副图</span><button class="chip ' + (k.ind === 'macd' ? 'on' : '') + '" onclick="App.setInd(\'macd\')">MACD</button><button class="chip ' + (k.ind === 'kdj' ? 'on' : '') + '" onclick="App.setInd(\'kdj\')">KDJ</button></div>';
      h += '<div class="kstats small muted" id="kstats">' + bars.length + ' 根K线 · ' + esc(bars[0].d) + ' ~ ' + esc(last.d) + '　最新 开' + fmt.num(last.o) + ' 高' + fmt.num(last.h) + ' 低' + fmt.num(last.l) + ' 收' + fmt.num(last.c) + '</div>';
    }
    h += '<div class="row" style="margin-top:12px;gap:8px"><button class="btn sm red" style="flex:1" onclick="App.openTrade(\'' + k.code + '\',\'buy\')">模拟买入</button><button class="btn sm green" style="flex:1" onclick="App.openTrade(\'' + k.code + '\',\'sell\')">模拟卖出</button><button class="btn sm blue" style="flex:1" onclick="App.aiAsk(\'请结合' + (k.klt === '101' ? '日K' : (k.klt === '102' ? '周K' : '月K')) + '、均线、MACD/KDJ 和量能，分析 ' + k.code + ' ' + esc(k.name) + ' 当前的位置、趋势与风险。\')">AI 诊断</button></div>';
    el.innerHTML = h;
    if (!k.loading && !k.err && k.bars.length) {
      drawKlineChart($('#kchart'), k.bars, k.ind);
      klBind();
      var lg = $('#klegend'); if (lg) lg.innerHTML = klineLegendAt(k.bars, k.ind, k.cursor);
    }
  }

  /* ---------------- DIY 选股：自定义条件 + AI 推荐 + 交易规则 + 监控 ---------------- */
  var DIY_FIELDS = [
    { k: 'pct', label: '当日涨跌幅 %' },
    { k: 'mom60', label: '60日涨幅 %' },
    { k: 'ytd', label: '年初至今 %' },
    { k: 'turnover', label: '换手率 %' },
    { k: 'volRatio', label: '量比' },
    { k: 'pe', label: '市盈率(动)' },
    { k: 'pb', label: '市净率' },
    { k: 'mktCap', label: '总市值 亿', scale: 1e8 },
    { k: 'floatCap', label: '流通市值 亿', scale: 1e8 },
    { k: 'amount', label: '成交额 万', scale: 1e4 },
    { k: 'mainIn', label: '主力净流入 万', scale: 1e4 }
  ];
  var DIY_SORTS = [['pct', '当日涨幅 高→低', false], ['mom60', '60日涨幅 高→低', false], ['ytd', '年初至今 高→低', false], ['turnover', '换手率 高→低', false], ['volRatio', '量比 高→低', false], ['mainIn', '主力净流入 高→低', false], ['amount', '成交额 高→低', false], ['mktCap', '总市值 低→高（小市值优先）', true], ['floatCap', '流通市值 低→高', true]];
  var DIY_PLACEHOLDERS = { pct: '如 -5 ~ 5；强势可 0 ~ 9.8', mom60: '如 0 ~ 30', ytd: '如 -10 ~ 40', turnover: '如 3 ~ 15（过高过热）', volRatio: '如 1 ~ 3', pe: '如 0 ~ 60（0可留空）', pb: '如 0 ~ 8', mktCap: '如 20 ~ 200（亿）', floatCap: '如 10 ~ 100（亿）', amount: '如 8000（万）以上流动性', mainIn: '如 500（万）以上' };
  /* 一键模板：点一下填好整组条件，用户可直接选股或微调 */
  var DIY_TEMPLATES = [
    { id: 'tpl_breakout', name: '放量突破', desc: '今日放量上涨：涨0~9.8%、量比1.5~5、换手3~15%、成交额≥8000万，按量比排序', conds: { pct: { on: 1, min: 0, max: 9.8 }, volRatio: { on: 1, min: 1.5, max: 5 }, turnover: { on: 1, min: 3, max: 15 }, amount: { on: 1, min: 8000, max: null } }, sortBy: 'volRatio', topN: 20 },
    { id: 'tpl_value', name: '低估值蓝筹', desc: 'PE 0~30、PB 0~5、总市值≥100亿、当日 -3~5% 不追高，按主力净流入排序', conds: { pe: { on: 1, min: 0, max: 30 }, pb: { on: 1, min: 0, max: 5 }, mktCap: { on: 1, min: 100, max: null }, pct: { on: 1, min: -3, max: 5 } }, sortBy: 'mainIn', topN: 20 },
    { id: 'tpl_small', name: '小市值活跃', desc: '总市值 10~80 亿、换手 3~20%、成交额≥5000万，按市值从小到大（⚠ 小市值波动大）', conds: { mktCap: { on: 1, min: 10, max: 80 }, turnover: { on: 1, min: 3, max: 20 }, amount: { on: 1, min: 5000, max: null } }, sortBy: 'mktCap', topN: 20 },
    { id: 'tpl_main', name: '主力抢筹', desc: '主力净流入≥1000万、当日上涨 0~9.8%、成交额≥1亿，按主力净流入排序', conds: { mainIn: { on: 1, min: 1000, max: null }, pct: { on: 1, min: 0, max: 9.8 }, amount: { on: 1, min: 10000, max: null } }, sortBy: 'mainIn', topN: 20 },
    { id: 'tpl_rebound', name: '超跌反弹', desc: '60日跌 15~40%、今日 -3~6% 止跌企稳、换手≥2%，按当日涨幅排序', conds: { mom60: { on: 1, min: -40, max: -15 }, pct: { on: 1, min: -3, max: 6 }, turnover: { on: 1, min: 2, max: null } }, sortBy: 'pct', topN: 20 },
    { id: 'tpl_warm', name: '温和放量红盘', desc: '涨 0~5%、量比 1~2.5、换手 2~10%，不追涨停的温和强势股', conds: { pct: { on: 1, min: 0, max: 5 }, volRatio: { on: 1, min: 1, max: 2.5 }, turnover: { on: 1, min: 2, max: 10 } }, sortBy: 'pct', topN: 20 }
  ];
  /* 常用档位：点一下填 min/max，避免逐行敲数字 */
  var DIY_QUICK = {
    pct: [[0, 6, '涨0~6'], [-6, 6, '±6内'], [0, null, '仅上涨'], [5, null, '强势≥5']],
    mom60: [[0, null, '≥0'], [0, 30, '0~30'], [-30, 0, '-30~0']],
    ytd: [[0, null, '≥0'], [20, null, '≥20'], [-10, 20, '-10~20']],
    turnover: [[3, null, '≥3'], [5, null, '≥5'], [10, null, '≥10'], [null, 3, '≤3']],
    volRatio: [[1.5, null, '≥1.5'], [2, null, '≥2'], [1, 3, '1~3']],
    pe: [[0, 30, '0~30'], [0, 60, '0~60'], [15, null, '≥15']],
    pb: [[0, 5, '0~5'], [0, 10, '0~10'], [3, null, '≥3']],
    mktCap: [[null, 50, '≤50亿'], [null, 100, '≤100亿'], [100, null, '≥100亿'], [300, null, '≥300亿']],
    floatCap: [[null, 100, '≤100亿'], [30, null, '≥30亿'], [null, 30, '≤30亿']],
    amount: [[8000, null, '≥8000万'], [20000, null, '≥2亿'], [100000, null, '≥10亿']],
    mainIn: [[500, null, '≥500万'], [2000, null, '≥2000万'], [null, 0, '净流出']]
  };
  var DIY_COMMON = ['pct', 'mom60', 'turnover', 'volRatio', 'amount', 'mktCap', 'pe'];
  function diyMoreOn() { return store.get('diyMore', false); }
  function diyPresets() { return store.get('diyPresets', []); }
  function diyFieldVal(row, k) {
    var f = DIY_FIELDS.filter(function (x) { return x.k === k; })[0]; if (!f) return row[k];
    var v = row[k];
    if (v == null) return null;
    return f.scale ? v / f.scale : v;
  }
  function diyFieldRow(f, c) {
    var h = '<div class="row" style="margin-bottom:6px;gap:6px;align-items:center"><input type="checkbox" id="diy_f_' + f.k + '" style="width:auto;flex:none"' + (c.on ? ' checked' : '') + '><label style="flex:none;margin:0;font-size:12.5px;width:96px">' + f.label + '</label><input id="diy_f_' + f.k + '_min" type="number" step="any" placeholder="最小" style="flex:1;padding:6px 8px" value="' + (c.min != null ? c.min : '') + '" onclick="App.diyToggle(\'' + f.k + '\')"><input id="diy_f_' + f.k + '_max" type="number" step="any" placeholder="最大" style="flex:1;padding:6px 8px" value="' + (c.max != null ? c.max : '') + '" onclick="App.diyToggle(\'' + f.k + '\')"></div>';
    var q = DIY_QUICK[f.k];
    if (q) {
      h += '<div class="chips" style="margin:-3px 0 7px 106px">';
      q.forEach(function (x, i) {
        var on = c.on && c.min == x[0] && c.max == x[1] && (x[0] != null || x[1] != null);
        h += '<button class="chip' + (on ? ' on' : '') + '" style="padding:3px 10px;font-size:11.5px" onclick="App.diyQuick(\'' + f.k + '\',' + i + ')">' + x[2] + '</button>';
      });
      h += '</div>';
    }
    return h;
  }
  function diyFormHtml(p) {
    p = p || {};
    var conds = p.conds || {};
    var more = diyMoreOn();
    var h = '<h2><span>' + (p.name ? '编辑规则 · ' + esc(p.name) : 'DIY 自定义选股') + '</span><button class="icon-btn" onclick="App.closeSheet()">✕</button></h2>';
    h += '<div class="rblock"><div class="rblock-t">常用组合（点一下填好条件 → 再点下方大按钮直接选股）</div><div class="chips">';
    DIY_TEMPLATES.forEach(function (t) { h += '<button class="chip" onclick="App.diyApplyTemplate(\'' + t.id + '\')">' + t.name + '</button>'; });
    h += '</div><div class="tiny muted" style="margin-top:5px">套用后可任意微调；想知道每个组合筛什么，点了看条件行就知道。</div></div>';
    h += '<div class="field" style="margin-top:8px"><label>让 AI 帮你配条件（说一句思路就行）</label><textarea id="diy_goal" rows="2" placeholder="如：我想要流动性好一点的低估值蓝筹，最近别追高"></textarea></div><div class="row" style="margin-top:-4px"><button class="btn sm blue" style="flex:1" onclick="App.aiDiy()">AI 按思路填条件</button></div>';
    h += '<div class="rblock" style="margin-top:8px"><div class="rblock-t">选股条件' + (more ? '' : '（常用 ' + DIY_COMMON.length + ' 项）') + '</div>';
    DIY_FIELDS.forEach(function (f) {
      if (DIY_COMMON.indexOf(f.k) < 0 && !more) return;
      h += diyFieldRow(f, conds[f.k] || {});
    });
    h += '<button class="chip" style="margin:0 0 4px 106px" onclick="App.diyToggleMore()">' + (more ? '收起不常用条件' : '更多条件（' + (DIY_FIELDS.length - DIY_COMMON.length) + ' 项）') + '</button>';
    h += '<div class="row" style="margin-top:6px;gap:10px"><label class="small" style="display:flex;align-items:center;gap:5px"><input type="checkbox" id="diy_exSt" style="width:auto"' + (p.exSt !== false ? ' checked' : '') + '>剔除ST/退</label><label class="small" style="display:flex;align-items:center;gap:5px"><input type="checkbox" id="diy_exNew" style="width:auto"' + (p.exNew !== false ? ' checked' : '') + '>剔除次新（&lt;120天）</label></div>';
    h += '<div class="field" style="margin-top:6px"><label>行业包含（可选，逗号分隔关键词）</label><input id="diy_ind" value="' + esc((p.industries || []).join(',')) + '" placeholder="如：电子,医药"></div>';
    h += '</div>';
    h += '<div class="grid2" style="margin-top:8px"><div class="field"><label>排序方式</label><select id="diy_sort">';
    DIY_SORTS.forEach(function (s) { h += '<option value="' + s[0] + '"' + (p.sortBy === s[0] || (!p.sortBy && s[0] === 'mom60') ? ' selected' : '') + '>' + s[1] + '</option>'; });
    h += '</select></div><div class="field"><label>取前 N 只</label><input id="diy_topn" type="number" value="' + (p.topN || 20) + '"></div></div>';
    h += '<div class="field" style="margin-top:2px"><label>规则名称（保存用，可不填）</label><input id="diy_name" value="' + esc(p.name || '') + '" placeholder="如：低波大盘蓝筹"></div>';
    h += '<button class="btn gold block" style="margin-top:8px" onclick="App.runDiyForm()">按当前条件选股</button>';
    h += '<div class="row" style="margin-top:6px"><button class="btn sm" style="flex:1" onclick="App.saveDiy()">保存为规则</button><button class="btn sm" style="flex:1" onclick="App.diyReset()">清空条件</button></div>';
    h += '<div class="rblock" style="margin-top:10px"><div class="rblock-t">监控与提醒（可选）</div><div class="grid2"><div class="field" style="margin:0"><label>个股止损提醒 %（0=关）</label><input id="diy_stop" type="number" step="any" value="' + (p.rules && p.rules.stopLoss != null ? p.rules.stopLoss : 0) + '"></div><div class="field" style="margin:0"><label>调仓提醒（天，0=关）</label><input id="diy_rebal" type="number" value="' + (p.rules && p.rules.rebalanceDays != null ? p.rules.rebalanceDays : 0) + '"></div></div>';
    h += '<label class="small" style="display:flex;align-items:center;gap:5px;margin-top:8px"><input type="checkbox" id="diy_monitor" style="width:auto"' + (p.rules && p.rules.monitor ? ' checked' : '') + '>开启监控：每次刷新行情自动按此规则扫描，命中新股票时提醒</label></div>';
    var alerts = store.get('diyAlerts', []);
    if (alerts.length) {
      h += '<div class="rblock" style="margin-top:10px"><div class="rblock-t">监控提醒（最近 ' + Math.min(8, alerts.length) + ' 条）</div>';
      alerts.slice(0, 8).forEach(function (a) {
        h += '<div class="tiny" style="margin:3px 0"><span class="gold">' + esc(a.t) + '</span> · ' + esc(a.presetName) + '：' + esc(a.msg) + '</div>';
      });
      h += '</div>';
    }
    var ps = diyPresets();
    h += '<div class="rblock" style="margin-top:8px"><div class="rblock-t">已存规则（' + ps.length + '）</div>';
    if (!ps.length) h += '<div class="tiny muted">还没有保存过规则。跑完一次选股后点「保存为规则」，以后一键复跑。</div>';
    ps.forEach(function (x) {
      h += '<div class="item"><div class="mid" onclick="App.openDiy(\'' + esc(x.id) + '\')"><div class="nm">' + esc(x.name) + (x.rules && x.rules.monitor ? ' <span class="tag gold">监控中</span>' : '') + '</div><div class="cd">' + esc(diyCondSummary(x)) + '</div></div><div class="rt"><div class="row" style="gap:4px"><button class="btn sm gold" onclick="App.runDiy(\'' + esc(x.id) + '\')">跑</button><button class="btn sm blue" onclick="App.diyToStrategy(\'' + esc(x.id) + '\')">存策略</button><button class="btn sm" onclick="App.delDiy(\'' + esc(x.id) + '\')">删</button></div></div></div>';
    });
    h += '</div>';
    h += '<div class="disclaimer">DIY 条件全部来自公开行情快照字段，选股在本机计算；交易规则只做「提醒」（止损/调仓/新增命中），不会自动下单；模拟盘收益可在选股留档里对比。</div>';
    return h;
  }
  function diyToggle(k) { var cb = $('#diy_f_' + k); if (cb && !cb.checked) cb.checked = true; }
  function diyQuick(k, i) {
    var q = (DIY_QUICK[k] || [])[i]; if (!q) return;
    var cb = $('#diy_f_' + k); if (cb) cb.checked = true;
    var mn = $('#diy_f_' + k + '_min'), mx = $('#diy_f_' + k + '_max');
    if (mn) mn.value = q[0] == null ? '' : q[0];
    if (mx) mx.value = q[1] == null ? '' : q[1];
  }
  function diyToggleMore() {
    var f = readDiyForm();
    store.set('diyMore', !diyMoreOn());
    openSheet(diyFormHtml({ name: f.name, conds: f.conds, exSt: f.exSt, exNew: f.exNew, industries: f.industries, sortBy: f.sortBy, topN: f.topN, rules: f.rules }));
  }
  function diyApplyTemplate(tid) {
    var t = DIY_TEMPLATES.filter(function (x) { return x.id === tid; })[0]; if (!t) return;
    if (!$('#diy_sort')) openDiy();
    DIY_FIELDS.forEach(function (f) {
      var cb = $('#diy_f_' + f.k); if (!cb) return;
      var c = t.conds[f.k];
      cb.checked = !!c;
      var mn = $('#diy_f_' + f.k + '_min'), mx = $('#diy_f_' + f.k + '_max');
      if (mn) mn.value = c && c.min != null ? c.min : '';
      if (mx) mx.value = c && c.max != null ? c.max : '';
    });
    var s = $('#diy_sort'); if (s) s.value = t.sortBy;
    var tn = $('#diy_topn'); if (tn) tn.value = t.topN;
    var nm = $('#diy_name'); if (nm && !nm.value) nm.value = t.name;
    toast('已套用「' + t.name + '」，可直接选股或微调条件');
  }
  function diyCondSummary(p) {
    var parts = [];
    DIY_FIELDS.forEach(function (f) {
      var c = p.conds && p.conds[f.k];
      if (!c || !c.on) return;
      var seg = f.label.replace(' %', '').replace(' 亿', '').replace(' 万', '');
      if (c.min != null && c.max != null) parts.push(seg + ' ' + c.min + '~' + c.max);
      else if (c.min != null) parts.push(seg + '≥' + c.min);
      else if (c.max != null) parts.push(seg + '≤' + c.max);
    });
    if (!parts.length) parts.push('无条件（全市场按排序）');
    var sort = DIY_SORTS.filter(function (s) { return s[0] === p.sortBy; })[0];
    parts.push('Top ' + (p.topN || 20));
    return parts.join(' · ') + (sort ? '' : '');
  }
  function readDiyForm() {
    var conds = {}, on = 0;
    DIY_FIELDS.forEach(function (f) {
      var cb = $('#diy_f_' + f.k); if (!cb) return;
      var mn = parseFloat($('#diy_f_' + f.k + '_min').value), mx = parseFloat($('#diy_f_' + f.k + '_max').value);
      var hasMin = isFinite(mn), hasMax = isFinite(mx);
      if (cb.checked && (hasMin || hasMax)) { conds[f.k] = { on: true, min: hasMin ? mn : null, max: hasMax ? mx : null }; on++; }
    });
    var sortEl = $('#diy_sort');
    return {
      name: ($('#diy_name').value || '').trim() || 'DIY规则',
      conds: conds, condCount: on,
      exSt: $('#diy_exSt').checked, exNew: $('#diy_exNew').checked,
      industries: ($('#diy_ind').value || '').split(/[,，]/).map(function (s) { return s.trim(); }).filter(Boolean),
      sortBy: sortEl ? sortEl.value : 'mom60',
      topN: Math.max(1, Math.min(100, parseInt($('#diy_topn').value, 10) || 20)),
      rules: { stopLoss: Math.max(0, parseFloat($('#diy_stop').value) || 0), rebalanceDays: Math.max(0, parseFloat($('#diy_rebal').value) || 0), monitor: $('#diy_monitor').checked }
    };
  }
  function diyReset() { store.del('diyLast'); openDiy(); toast('已清空条件'); }
  function openDiy(id) {
    var p = null;
    if (id) p = diyPresets().filter(function (x) { return x.id === id; })[0] || null;
    // 打开空白 DIY 时自动恢复上一次的条件（清空按钮会清掉），避免重填
    if (!p && !id) {
      var last = store.get('diyLast', null);
      if (last && last.conds && Object.keys(last.conds).length) p = { name: last.name && last.name !== 'DIY规则' ? last.name : '', conds: last.conds, exSt: last.exSt, exNew: last.exNew, industries: last.industries || [], sortBy: last.sortBy, topN: last.topN, rules: last.rules };
    }
    openSheet(diyFormHtml(p));
  }
  function saveDiy() {
    var f = readDiyForm();
    if (!f.condCount) { toast('请至少勾选一个条件并填区间'); return; }
    store.set('diyLast', f);
    var ps = diyPresets();
    var id = 'diy_' + Date.now().toString(36);
    var exist = ps.filter(function (x) { return x.name === f.name; })[0];
    if (exist) { exist.conds = f.conds; exist.exSt = f.exSt; exist.exNew = f.exNew; exist.industries = f.industries; exist.sortBy = f.sortBy; exist.topN = f.topN; exist.rules = f.rules; }
    else ps.unshift({ id: id, name: f.name, conds: f.conds, exSt: f.exSt, exNew: f.exNew, industries: f.industries, sortBy: f.sortBy, topN: f.topN, rules: f.rules, created: todayStr(), lastRunTs: 0, lastCodes: [] });
    if (ps.length > 20) ps.length = 20;
    store.set('diyPresets', ps);
    toast('已保存规则「' + f.name + '」');
    openSheet(diyFormHtml(ps.filter(function (x) { return x.name === f.name; })[0]));
  }
  function delDiy(id) {
    var ps = diyPresets();
    var i = ps.findIndex(function (x) { return x.id === id; });
    if (i < 0) return;
    var nm = ps[i].name;
    ps.splice(i, 1); store.set('diyPresets', ps);
    toast('已删除「' + nm + '」');
    openSheet(diyFormHtml());
  }
  function diyPass(row, f) {
    if (f.exSt && row.name && (row.name.indexOf('ST') >= 0 || row.name.indexOf('退') >= 0)) return false;
    if (f.exNew && row.listDate) {
      var ld = String(row.listDate);
      if (/^\d{8}$/.test(ld)) { var days = (Date.now() - new Date(+ld.slice(0, 4), +ld.slice(4, 6) - 1, +ld.slice(6, 8)).getTime()) / 86400000; if (days < 120) return false; }
    }
    if (f.industries.length && !(row.industry && f.industries.some(function (kw) { return row.industry.indexOf(kw) >= 0; }))) return false;
    var keys = Object.keys(f.conds);
    for (var i = 0; i < keys.length; i++) {
      var c = f.conds[keys[i]], v = diyFieldVal(row, keys[i]);
      if (v == null) return false;
      if (c.min != null && v < c.min) return false;
      if (c.max != null && v > c.max) return false;
    }
    return true;
  }
  function diyCoverage(p) {
    // 当前快照里某条件字段有效率 < 30% 视为该行情源不支持（如新浪源无量比/60日涨幅/主力净流入）
    var out = [];
    if (!State.snap || State.snap.length < 100) return out;
    Object.keys(p.conds || {}).forEach(function (k) {
      var ok = 0;
      State.snap.forEach(function (r) { if (diyFieldVal(r, k) != null) ok++; });
      if (ok / State.snap.length < 0.3) out.push(k);
    });
    return out;
  }
  function diyDropUnsupported(p) {
    var missing = diyCoverage(p);
    if (!missing.length) return { p: p, missing: null };
    var p2 = Object.assign({}, p);
    p2.conds = Object.assign({}, p.conds);
    missing.forEach(function (k) { delete p2.conds[k]; });
    return { p: p2, missing: missing };
  }
  function diyMissingLabels(missing) {
    return (missing || []).map(function (k) { var f = DIY_FIELDS.filter(function (x) { return x.k === k; })[0]; return f ? f.label : k; }).join('、');
  }
  function diyRunCore(p) {
    if (!State.snap || State.snap.length < 100) return null;
    var missing = diyCoverage(p);
    if (missing.length) return { err: missing };
    var pool = State.snap.filter(function (r) { return r.price > 0 && diyPass(r, p); });
    var sort = DIY_SORTS.filter(function (s) { return s[0] === p.sortBy; })[0] || DIY_SORTS[1];
    pool.sort(function (a, b) { var va = diyFieldVal(a, sort[0]), vb = diyFieldVal(b, sort[0]); return (va == null || vb == null) ? 0 : (sort[2] ? va - vb : vb - va); });
    var list = pool.slice(0, p.topN);
    var out = list.map(function (r) { return Object.assign({}, r, { score: 0 }); });
    var denom = Math.max(1, out.length - 1);
    out.forEach(function (r, i) { r.score = out.length > 1 ? (1 - i / denom) * 100 : 100; });
    return { pool: pool, list: out };
  }
  function runDiy(id) {
    var ps = diyPresets();
    var p = id ? ps.filter(function (x) { return x.id === id; })[0] : null;
    if (!p) return;
    var pr = p, missing = null;
    if (State.snap && State.snap.length >= 100) {
      var d = diyDropUnsupported(p);
      pr = d.p; missing = d.missing;
    }
    var go = function () {
      var res = diyRunCore(pr);
      if (!res) { toast('全市场行情还没加载好，正在加载…'); loadSnapshot(false).then(function () { var d2 = diyDropUnsupported(p); var r2 = diyRunCore(d2.p); if (r2 && !r2.err) { if (d2.missing) r2.dropped = d2.missing; diyFinish(p, r2); } else if (r2 && r2.err) toast('当前行情源缺少 ' + diyMissingLabels(r2.err) + '，请刷新行情到东财源或去掉这些条件'); else toast('行情加载失败，请稍后重试'); }).catch(function (e) { toast('行情加载失败：' + e.message); }); return; }
      if (res.err) { toast('当前行情源缺少 ' + diyMissingLabels(res.err) + '，请刷新行情到东财源或去掉这些条件'); return; }
      if (missing) res.dropped = missing;
      diyFinish(p, res);
    };
    go();
  }
  function diyFinish(p, res) {
    p.lastRunTs = Date.now(); p.lastCodes = res.list.map(function (x) { return x.code; });
    var ps = diyPresets(); var idx = ps.findIndex(function (x) { return x.id === p.id; }); if (idx >= 0) ps[idx] = p;
    store.set('diyPresets', ps);
    var sort = DIY_SORTS.filter(function (s) { return s[0] === p.sortBy; })[0];
    var condsTxt = diyCondSummary(p);
    var dropTxt = res.dropped && res.dropped.length ? '；已忽略当前行情源不支持的字段：' + diyMissingLabels(res.dropped) : '';
    State.sel.result = { preset: 'diy_' + p.name, presetName: 'DIY·' + p.name, source: 'diy', poolSize: res.pool.length, timeLabel: timeLabel(Date.now()), list: res.list, note: '条件：' + condsTxt + (sort ? '；排序：' + sort[1] : '') + (p.rules && p.rules.stopLoss > 0 ? '；止损提醒 ' + p.rules.stopLoss + '%' : '') + (p.rules && p.rules.rebalanceDays > 0 ? '；调仓提醒 ' + p.rules.rebalanceDays + ' 天' : '') + dropTxt };
    State.sel.loading = false;
    closeSheet(); State.tab = 'pick'; renderTab();
    savePickHistory();
    if (p.rules && p.rules.stopLoss > 0 && res.list.length) {
      var batches = store.get('diyBatches', []);
      batches.unshift({ id: 'b_' + Date.now().toString(36), presetId: p.id, presetName: p.name, stopLoss: p.rules.stopLoss, t: todayStr(), ts: Date.now(), codes: res.list.slice(0, 20).map(function (x) { return { code: x.code, name: x.name, price: x.price }; }), alerted: {} });
      if (batches.length > 20) batches.length = 20;
      store.set('diyBatches', batches);
    }
    toast('DIY 选出 ' + res.list.length + ' 只（候选 ' + res.pool.length + '）' + (res.dropped && res.dropped.length ? '，已忽略不支持字段' : '') + (!res.list.length ? '，条件可能太严，试着放宽区间' : ''));
  }
  function runDiyForm() {
    var f = readDiyForm();
    if (!f.condCount) { toast('先点一个「常用组合」，或勾选条件填区间'); return; }
    var d = State.snap && State.snap.length >= 100 ? diyDropUnsupported(f) : { p: f, missing: null };
    var dropped = d.missing;
    if (dropped) {
      // 表单场景：直接去掉不支持的条件并同步 DOM，提示后继续跑
      d.missing.forEach(function (k) {
        var cb = $('#diy_f_' + k); if (cb) cb.checked = false;
        var mn = $('#diy_f_' + k + '_min'), mx = $('#diy_f_' + k + '_max');
        if (mn) mn.value = ''; if (mx) mx.value = '';
      });
      f = d.p;
      toast('当前行情源（' + (State.dataStatus.quoteSource || '') + '）没有 ' + diyMissingLabels(dropped) + '，已自动去掉并继续');
    }
    store.set('diyLast', f);
    var go = function () {
      var res = diyRunCore(f);
      if (!res) { toast('全市场行情还没加载好，正在加载…'); loadSnapshot(false).then(function () { var r2 = diyRunCore(f); if (r2 && !r2.err) diyFinish(f, r2); else if (r2 && r2.err) toast('当前行情源缺少 ' + diyMissingLabels(r2.err) + '，请刷新行情到东财源或去掉这些条件'); else toast('行情加载失败，请稍后重试'); }).catch(function (e) { toast('行情加载失败：' + e.message); }); return; }
      if (res.err) { toast('当前行情源缺少 ' + diyMissingLabels(res.err) + '，请刷新行情到东财源或去掉这些条件'); return; }
      if (dropped) res.dropped = dropped;
      diyFinish(f, res);
    };
    go();
  }
  function aiDiy() {
    var goal = ($('#diy_goal') ? $('#diy_goal').value : '').trim();
    if (!goal) { toast('先写一句你的选股思路'); return; }
    if (!State.ai.apiKey) { toast('AI 离线：请先在设置里配置 Key'); return; }
    var stat = { 样本数: (State.snap || []).length };
    if (State.snap && State.snap.length) {
      var arr = function (k, scale) { return State.snap.map(function (r) { return r[k] != null ? (scale ? r[k] / scale : r[k]) : null; }).filter(function (v) { return v != null; }).sort(function (a, b) { return a - b; }); };
      var med = function (a) { return a.length ? +a[Math.floor(a.length / 2)].toFixed(2) : null; };
      stat['当日涨跌幅中位数'] = med(arr('pct'));
      stat['换手率中位数'] = med(arr('turnover'));
      stat['总市值中位数(亿)'] = med(arr('mktCap', 1e8));
      stat['市盈率中位数'] = med(arr('pe'));
    }
    var fields = DIY_FIELDS.map(function (f) { return f.k + '(' + f.label + ')'; }).join('、');
    var sorts = DIY_SORTS.map(function (s) { return s[0]; }).join('/');
    var prompt = '你是A股选股助手。用户思路：' + goal + '\n当前市场概况：' + JSON.stringify(stat) + '\n可用条件字段（k）：' + fields + '\n可用排序 sortBy：' + sorts + '\n请只返回一个 JSON 对象（不要多余文字、不要代码块标记）：{"name":"简短规则名(≤8字)","fields":[{"k":"字段","min":数字或null,"max":数字或null}],"sortBy":"排序字段","topN":数字,"stopLoss":止损百分比数字或0,"rebalanceDays":调仓提醒天数或0,"note":"一句话说明理由"}。条件要符合用户思路并适配当前市场水平，最多选 4 个字段。';
    toast('AI 正在分析…');
    callAI([{ role: 'user', content: prompt }]).then(function (txt) {
      var raw = String(txt).replace(/```json|```/g, '');
      var m = raw.match(/\{[\s\S]*\}/);
      if (!m) throw new Error('AI 未返回 JSON');
      var j = JSON.parse(m[0]);
      DIY_FIELDS.forEach(function (f) {
        var cb = $('#diy_f_' + f.k); if (!cb) return;
        var hit = (j.fields || []).filter(function (x) { return x.k === f.k; })[0];
        cb.checked = !!hit;
        $('#diy_f_' + f.k + '_min').value = hit && hit.min != null ? hit.min : '';
        $('#diy_f_' + f.k + '_max').value = hit && hit.max != null ? hit.max : '';
      });
      if (j.sortBy) { var s = $('#diy_sort'); if (s) s.value = j.sortBy; }
      if (j.topN) $('#diy_topn').value = j.topN;
      if (j.stopLoss != null) $('#diy_stop').value = j.stopLoss;
      if (j.rebalanceDays != null) $('#diy_rebal').value = j.rebalanceDays;
      if (j.name) $('#diy_name').value = String(j.name).slice(0, 12);
      toast('AI 已填入条件' + (j.note ? '：' + String(j.note).slice(0, 60) : '') + '，请确认后运行');
    }).catch(function (e) { toast('AI 推荐失败：' + e.message); });
  }
  /* DIY 监控：快照刷新后扫描监控中规则 + 止损提醒 + 调仓提醒 */
  function diyMonitorTick() {
    try {
      var ps = diyPresets().filter(function (p) { return p.rules && p.rules.monitor && p.lastRunTs > 0; });
      if (!ps.length || !State.snap || State.snap.length < 100) return;
      var alerts = store.get('diyAlerts', []);
      var changed = false, toastMsg = '';
      ps.forEach(function (p) {
        var res = diyRunCore(p);
        if (!res || res.err) return;
        var codes = res.list.map(function (x) { return x.code; });
        var known = {};
        (p.lastCodes || []).forEach(function (c) { known[c] = 1; });
        var fresh = codes.filter(function (c) { return !known[c]; });
        if (fresh.length && p.lastRunTs > 0) {
          alerts.unshift({ t: timeLabel(Date.now()), presetName: p.name, msg: '新增命中 ' + fresh.length + ' 只：' + fresh.slice(0, 5).join('、') + (fresh.length > 5 ? ' 等' : '') });
          toastMsg = toastMsg || 'DIY「' + p.name + '」新增命中 ' + fresh.length + ' 只';
        }
        p.lastCodes = codes; changed = true;
        if (p.rules.rebalanceDays > 0 && p.lastRunTs > 0 && Date.now() - p.lastRunTs > p.rules.rebalanceDays * 86400000 && !p.rebalAlerted) {
          alerts.unshift({ t: timeLabel(Date.now()), presetName: p.name, msg: '距上次选股已 ' + Math.round((Date.now() - p.lastRunTs) / 86400000) + ' 天，按调仓周期提醒复跑' });
          p.rebalAlerted = true; toastMsg = toastMsg || 'DIY「' + p.name + '」到调仓周期了';
        }
      });
      if (changed) {
        var psAll = diyPresets();
        ps.forEach(function (p) { var i = psAll.findIndex(function (x) { return x.id === p.id; }); if (i >= 0) psAll[i] = p; });
        store.set('diyPresets', psAll);
      }
      // 止损提醒：检查 DIY 买入批次记录价
      var batches = store.get('diyBatches', []);
      var active = batches.filter(function (b) { return b.stopLoss > 0 && !b.done; });
      if (active.length) {
        var codes = []; active.forEach(function (b) { b.codes.forEach(function (x) { if (codes.indexOf(x.code) < 0) codes.push(x.code); }); });
        var need = codes.filter(function (c) { return !(State.quotes[c] && State.quotes[c].price > 0); });
        var fetch = need.length ? API.quotes(need).then(function (m) { Object.assign(State.quotes, m); }).catch(function () {}) : Promise.resolve();
        fetch.then(function () {
          active.forEach(function (b) {
            b.codes.forEach(function (x) {
              var q = State.quotes[x.code];
              if (!q || !(q.price > 0) || !x.price || b.alerted[x.code]) return;
              var drop = (x.price - q.price) / x.price * 100;
              if (drop >= b.stopLoss) {
                alerts.unshift({ t: timeLabel(Date.now()), presetName: b.presetName, msg: '止损提醒：' + x.name + '(' + x.code + ') 自记录价 ' + fmt.num(x.price) + ' 回撤 ' + fmt.num(drop, 1) + '% ≥ ' + b.stopLoss + '%' });
                b.alerted[x.code] = 1;
                toastMsg = toastMsg || '止损提醒：' + x.name + ' 回撤 ' + fmt.num(drop, 1) + '%';
              }
            });
          });
          store.set('diyBatches', batches);
          if (alerts.length > 50) alerts.length = 50;
          store.set('diyAlerts', alerts);
          if (toastMsg) { toast(toastMsg); draftReviewTick(toastMsg); }
        });
        return;
      }
      if (alerts.length > 50) alerts.length = 50;
      if (changed) store.set('diyAlerts', alerts);
      if (toastMsg) { toast(toastMsg); draftReviewTick(toastMsg); }
    } catch (e) { /* 监控不干扰主流程 */ }
  }

  /* ---- DIY 策略化闭环：存为策略 / 持仓偏离 / AI 每日复盘 ---- */
  function diyToStrategy(presetId) {
    var p = diyPresets().filter(function (x) { return x.id === presetId; })[0];
    if (!p) { toast('规则不存在'); return; }
    var exist = (State.strategies || []).filter(function (s) { return s.type === 'diy' && s.params && s.params.presetId === presetId; })[0];
    if (exist) { toast('已存在策略「' + exist.name + '」'); State.tab = 'strategy'; renderTab(); return; }
    var st = C.createStrategy({ name: 'DIY·' + p.name, type: 'diy', params: { presetId: presetId } }, utcIso());
    State.strategies.push(st); saveStrategies();
    toast('已存为策略「' + st.name + '」');
    State.tab = 'strategy'; renderTab();
  }
  function diyStrategyRule(s) {
    var pid = s.params && s.params.presetId;
    var p = diyPresets().filter(function (x) { return x.id === pid; })[0];
    if (!p) throw new Error('DIY 规则已被删除，请在「选股 → DIY 自定义」里重建规则');
    return p;
  }
  function diyStrategyFinish(s, p, res, done) {
    var list = res.list;
    State.sel.result = { preset: 'diy_' + p.name, presetName: 'DIY·' + p.name, source: 'diy', poolSize: res.pool.length, timeLabel: timeLabel(Date.now()), list: list, note: '条件：' + diyCondSummary(p) };
    savePickHistory();
    var input = { type: 'diy', presetId: p.id, pool: res.pool.length, snapshot: (State.snap || []).length, quoteSource: (State.dataStatus.quoteSource || '') };
    var output = { count: list.length, list: list.map(function (x) { return { code: x.code, name: x.name, price: x.price, score: +x.score.toFixed(2) }; }) };
    var h = '<div class="note">按 DIY 规则筛出 <b>' + list.length + '</b> 只（候选 ' + res.pool.length + ' · ' + esc(diyCondSummary(p)) + '）</div><div class="list" style="margin-top:6px">';
    list.forEach(function (x, i) {
      h += '<div class="item" style="padding:7px 2px" onclick="App.openStock(\'' + x.code + '\')"><div class="rank ' + (i < 3 ? 'top' : '') + '">' + (i + 1) + '</div><div class="mid"><div class="nm">' + esc(x.name) + ' <span class="cd">' + x.code + (x.industry ? ' · ' + esc(x.industry) : '') + '</span></div><div class="cd">换手 ' + fmt.num(x.turnover, 2) + '% · 60日 ' + fmt.pctRaw(x.mom60, 1) + '</div></div><div class="rt"><div class="px">' + fmt.num(x.price) + '</div><div class="pc ' + cls(x.pct) + '">' + fmt.pctRaw(x.pct) + '</div></div></div>';
    });
    h += '</div><div class="row" style="margin-top:8px;flex-wrap:wrap"><button class="btn gold" onclick="App.pickBuyBasket()">模拟等权买入这 ' + list.length + ' 只</button><button class="btn sm blue" onclick="App.deviationReport()">持仓偏离分析</button></div>';
    done(input, output, '筛出 ' + list.length + ' 只', h);
  }
  function deviationReport() {
    var p = State.paper;
    if (!p || !p.positions || !p.positions.length) { toast('模拟盘还没有持仓，先买入才有偏离分析'); return; }
    var r = State.sel.result;
    if (!r || !r.list || !r.list.length) { toast('还没有最新选股名单：先跑一次选股或 DIY 规则'); return; }
    var held = {};
    p.positions.forEach(function (pos) { held[pos.code] = pos; });
    var inList = {};
    r.list.forEach(function (x) { inList[x.code] = 1; });
    var toBuy = r.list.filter(function (x) { return !held[x.code]; });
    var toCut = p.positions.filter(function (pos) { return !inList[pos.code]; });
    var pnlSum = 0, pnlN = 0;
    p.positions.forEach(function (pos) { if (pos.cost > 0) { pnlSum += (pos.last || pos.cost) / pos.cost - 1; pnlN++; } });
    var h = '<h2><span>持仓 vs 名单偏离 <span class="muted small">' + esc(r.presetName) + '</span></span><button class="icon-btn" onclick="App.closeSheet()">✕</button></h2>';
    h += '<div class="grid3" style="margin-bottom:8px"><div class="stat"><div class="k">持仓</div><div class="v sm">' + p.positions.length + '</div></div><div class="stat"><div class="k">名单未持有</div><div class="v sm gold">' + toBuy.length + '</div></div><div class="stat"><div class="k">持有不在名单</div><div class="v sm ' + (toCut.length ? 'up' : '') + '">' + toCut.length + '</div></div></div>';
    h += '<div class="rblock"><div class="rblock-t">名单里有、还没买（按评分排序，前 8）</div>';
    toBuy.length ? toBuy.slice(0, 8).forEach(function (x) { h += '<div class="item" style="padding:6px 2px" onclick="App.openStock(\'' + x.code + '\')"><div class="mid"><div class="nm">' + esc(x.name) + '</div><div class="cd">' + x.code + ' · 评分 ' + x.score.toFixed(0) + '</div></div><div class="rt"><div class="px">' + fmt.num(x.price) + '</div></div></div>'; }) : (h += '<div class="tiny muted">名单全部已持有，无缺口气</div>');
    h += '</div>';
    h += '<div class="rblock"><div class="rblock-t">持有但不在最新名单（考虑减仓/换仓，前 8）</div>';
    toCut.length ? toCut.slice(0, 8).forEach(function (pos) { var px = pos.last || pos.cost, pnl = px / pos.cost - 1; h += '<div class="item" style="padding:6px 2px" onclick="App.openStock(\'' + pos.code + '\')"><div class="mid"><div class="nm">' + esc(pos.name) + '</div><div class="cd">成本 ' + fmt.num(pos.cost, 3) + ' · 现价 ' + fmt.num(px) + '</div></div><div class="rt"><div class="pc ' + cls(pnl) + '">' + fmt.pct(pnl) + '</div></div></div>'; }) : (h += '<div class="tiny muted">持仓全部在最新名单内，贴合度 100%</div>');
    h += '</div>';
    if (pnlN) h += '<div class="note">当前持仓平均浮动盈亏 <span class="' + cls(pnlSum / pnlN) + '">' + fmt.pct(pnlSum / pnlN) + '</span>（' + pnlN + ' 只）。偏离只是提示，是否调仓自行判断。</div>';
    openSheet(h);
  }
  function aiDailyReview() {
    if (!State.ai.apiKey) { toast('AI 离线：请先在设置里配置 Key'); return; }
    var p = State.paper;
    var posTxt = p && p.positions && p.positions.length
      ? p.positions.map(function (pos) { var px = pos.last || pos.cost; return pos.name + '(' + pos.code + ') 成本' + fmt.num(pos.cost, 3) + ' 现价' + fmt.num(px) + ' 盈亏' + fmt.pct(px / pos.cost - 1, 1); }).join('\n')
      : '（空仓）';
    var r = State.sel.result;
    var listTxt = r && r.list && r.list.length
      ? r.list.slice(0, 10).map(function (x, i) { return (i + 1) + '. ' + x.name + '(' + x.code + ') 现价' + fmt.num(x.price) + ' 今日' + fmt.pctRaw(x.pct, 1) + ' 60日' + fmt.pctRaw(x.mom60, 1); }).join('\n')
      : '（无最新名单）';
    var temp = '';
    if (State.snap && State.snap.length) {
      var up = 0, dn = 0;
      State.snap.forEach(function (x) { if (x.pct > 0) up++; else if (x.pct < 0) dn++; });
      temp = '全市场上涨 ' + up + ' 家 / 下跌 ' + dn + ' 家';
    }
    var prompt = '你是量化交易复盘助手。今天是 ' + todayStr() + '。\n【当前模拟持仓】\n' + posTxt + '\n【最新选股名单：' + (r ? r.presetName + '（' + (r.note || '') + '）' : '无') + '】\n' + listTxt + '\n【市场温度】' + (temp || '未知') + '\n请给出：1) 持仓健康度一句话评估；2) 名单与持仓的偏离与调仓建议（明确到股票、给理由，语气克制）；3) 主要风险提醒。300 字内，简体中文，只基于给出的数据，不构成投资建议。';
    toast('AI 复盘生成中…');
    callAI([{ role: 'user', content: prompt }]).then(function (txt) {
      openSheet('<h2><span>AI 每日复盘 <span class="muted small">' + nowTime() + '</span></span><button class="icon-btn" onclick="App.closeSheet()">✕</button></h2><div class="rblock"><div style="white-space:pre-wrap;line-height:1.85;font-size:14px">' + esc(String(txt)) + '</div></div><div class="note" style="margin-top:8px">AI 复盘仅基于当前持仓/最新名单/市场温度，不构成投资建议；调仓请自行判断后在模拟盘操作。</div>');
    }).catch(function (e) { toast('AI 复盘失败：' + e.message); });
  }

  /* ---------------- 页面：选股 ---------------- */
  function timeLabel(ts) {
    var d = new Date(ts);
    var t = d.getHours() * 60 + d.getMinutes(), wk = d.getDay();
    var open = wk >= 1 && wk <= 5 && ((t >= 570 && t <= 690) || (t >= 780 && t <= 900));
    return todayStr() + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + (open ? '（盘中）' : (wk >= 1 && wk <= 5 && t > 900 ? '（已收盘）' : '（非交易时段）'));
  }
  function renderPick() {
    var s = State.sel, h = '';
    h += '<div class="card"><h3>选股策略</h3><div class="chips">';
    Object.keys(C.PRESETS).forEach(function (k) { h += '<button class="chip ' + (s.preset === k ? 'on' : '') + '" onclick="App.setPreset(\'' + k + '\')">' + C.PRESETS[k].name + '</button>'; });
    h += '<button class="chip" onclick="App.openDiy()">⚙ DIY 自定义</button>';
    h += '</div>';
    var auditHint = (s.preset === 'impact' || s.preset === 'ilv')
      ? (s.preset === 'ilv' ? '⚠️ 审计结论：合成因子 RankIC 0.057 / IC_IR 1.18，优于单因子；但中性化残差检验显示仍含流动性暴露，本质是小市值风格，须控仓并靠留档验证。' : '⚠️ 审计结论：唯一在真实日线上 IC 显著为正的预设，但属于低流动性小市值风格，需靠选股留档做前瞻验证。')
      : '⚠️ 历史审计：动量/均衡类在真实日线上 IC≈0、RankIC 为负，仅作对照，不建议据此下单。';
    h += '<div class="note" style="margin-top:8px">' + C.PRESETS[s.preset].desc + '<br>筛选条件：' + C.PRESETS[s.preset].filters.join('、') + '<br>' + auditHint + '</div>';
    h += '<div class="row between" style="margin-top:10px"><span class="small muted">取前</span><div class="chips">';
    [10, 20, 30].forEach(function (n) { h += '<button class="chip ' + (s.topN === n ? 'on' : '') + '" onclick="App.setTopN(' + n + ')">' + n + '</button>'; });
    h += '</div><button class="btn gold sm" onclick="App.runPick()" ' + (s.loading ? 'disabled' : '') + '>' + (s.loading ? '处理中…' : '开始选股') + '</button></div>' + (s.loading ? '<div class="note" id="snapProg" style="margin-top:8px">' + esc(s.prog || '正在加载全市场行情…') + '</div>' : '') + '</div>';
    if (s.result) {
      var r = s.result;
      var srcName = r.source === 'impact_kline' ? '全市场快照 + 近20日日K（真实下行冲击）' : (r.source === 'sina' ? '新浪（东财限流备用）' : (r.source === 'sina+kline' ? '新浪候选 + 日K补算' : '东方财富'));
      h += '<div class="card"><h3>' + r.presetName + ' · Top ' + r.list.length + ' <small>候选池 ' + r.poolSize + ' 只</small></h3>';
      var scoreDesc = r.source === 'impact_kline' ? '评分 = 20日下行冲击在候选池中的百分位（100 = 最强）' : '评分 = 各因子横截面 z 分数 × 权重';
      h += '<div class="note" style="margin-bottom:6px">生成于 ' + esc(r.timeLabel || '') + ' · 数据源：' + srcName + '<br>' + scoreDesc + '，仅供研究排序，不代表未来收益。</div>' + (r.note ? '<div class="disclaimer">' + esc(r.note) + '</div>' : '') + '<div class="list">';
      r.list.forEach(function (x, i) {
        var det;
        if (r.source === 'impact_kline') det = (r.preset === 'ilv' ? '合成评分 ' + x.score.toFixed(0) + ' · 冲击 ' + fmt.num(x.downImpact, 1) + ' · 低波 ' + fmt.num(x.lowVol, 3) : '20日下行冲击 ' + fmt.num(x.downImpact, 1)) + ' · 成交 ' + fmt.money(x.amount) + ' · 60日 ' + fmt.pctRaw(x.mom60, 1);
        else if (r.source === 'sina') det = '今日 ' + fmt.pctRaw(x.pct, 1) + ' · 换手 ' + fmt.num(x.turnover, 2) + '% · 成交 ' + fmt.money(x.amount) + ' · PE ' + fmt.num(x.pe, 1);
        else det = '60日 ' + fmt.pctRaw(x.mom60, 1) + ' · 主力净占比 ' + (x.mainRatio != null ? fmt.pctRaw(x.mainRatio, 1) : '--') + ' · 量比 ' + fmt.num(x.volRatio, 1) + ' · PE ' + fmt.num(x.pe, 1);
        h += '<div class="item" onclick="App.openStock(\'' + x.code + '\')"><div class="rank ' + (i < 3 ? 'top' : '') + '">' + (i + 1) + '</div><div class="mid"><div class="nm">' + esc(x.name) + '<span class="tag">' + esc(x.industry || '--') + '</span><span class="tag gold">评分 ' + x.score.toFixed(2) + '</span></div><div class="cd">' + det + '</div></div><div class="rt"><div class="px">' + fmt.num(x.price) + '</div><div class="pc ' + cls(x.pct) + '">' + fmt.pctRaw(x.pct) + '</div></div></div>';
      });
      h += '</div><div class="row" style="margin-top:10px;flex-wrap:wrap"><button class="btn sm gold" onclick="App.pickBuyBasket()">模拟等权买入这 ' + r.list.length + ' 只</button><button class="btn sm blue" onclick="App.aiPick()">让 AI 解读这份名单</button><button class="btn sm blue" onclick="App.deviationReport()">持仓偏离</button><button class="btn sm blue" onclick="App.aiDailyReview()">AI 每日复盘</button>' + (r.source === 'diy' ? '<button class="btn sm" onclick="App.openDiy()">保存/微调这组条件</button>' : '') + '<button class="btn sm" onclick="App.runPick()">刷新重算</button><button class="btn sm" onclick="App.runPortfolio()" ' + (State.pf && State.pf.loading ? 'disabled' : '') + '>' + (State.pf && State.pf.loading ? '组合回测中…' : '回测这 ' + r.list.length + ' 只等权组合(3年)') + '</button></div></div>';
      if (State.pf && State.pf.run) {
        var pf = State.pf.run, pm = pf.metrics;
        h += '<div class="card"><h3>等权组合回测 <small>' + (pm ? pm.startDate + ' ~ ' + pm.endDate : '') + '</small></h3>' + metricCards(pm);
        h += '<canvas id="pfChart" class="chart" style="margin-top:10px"></canvas><div class="row between small muted" style="margin-top:2px"><span><span style="color:#ffb648">━</span> 组合（每20日再平衡）</span><span><span style="color:#7f8cab">━</span> 沪深300ETF</span></div>';
        h += '<div class="note" style="margin-top:6px">把上面这份「当前名单」等权持有、每 20 个交易日再平衡的历史表现（含费用、涨跌停/停牌限制）。⚠️ 名单是今天选出来的，用今天的名单回看过去有幸存者偏差，只能当参考，不等于策略历史回测。</div></div>';
      }
    }
    var hist = s.hist || (s.hist = store.get('pickHist', []));
    var todayArchived = hist.some(function (x) { return x.d === todayStr() && x.preset === 'ilv'; });
    h += '<div class="card"><h3>选股留档 <small>' + hist.length + ' 条 · 用来验证方法</small></h3>';
    h += '<div class="note">每次「开始选股」会自动把名单存下来' + (autoArchiveOn() ? '；工作日每次行情刷新后还会静默自动留档一次「冲击·低波合成」Top20（' + (todayArchived ? '今日已留档' : '今日待留档') + '），攒够期数就能看前瞻超额。' : '。') + '</div>';
    h += '<div class="row" style="margin-top:8px;flex-wrap:wrap"><button class="btn sm gold" onclick="App.openArchiveReport()">前瞻收益总览</button><button class="btn sm" onclick="App.toggleAutoArchive()">每日自动留档：' + (autoArchiveOn() ? '开' : '关') + '</button><button class="btn sm" onclick="App.openAutoArchiveLog()">留档记录</button><button class="btn sm blue" onclick="App.openReviewDrafts()">调仓草稿</button></div>';
    if (!hist.length) h += '<div class="note" style="margin-top:6px">还没有留档，跑一次选股或等自动留档后，点开可看它们后来涨跌，用来检验这套方法有没有效。</div>';
    hist.slice(0, 12).forEach(function (it) {
      h += '<div class="item" onclick="App.openPickHist(\'' + it.id + '\')"><div class="mid"><div class="nm">' + esc(it.presetName) + ' <span class="cd">' + esc(it.t) + '</span></div><div class="cd">Top ' + it.rows.length + ' · ' + (it.source === 'sina' ? '新浪备用源' : (it.source === 'sina+kline' ? '新浪+日K补算' : '东财')) + ' · 候选池 ' + it.poolSize + ' 只</div></div><div class="rt"><span class="small muted">查看 →</span></div></div>';
    });
    h += '</div>';
    h += '<div class="disclaimer">选股结果基于公开行情的横截面打分；回测已计涨跌停/停牌限制与交易成本，仍未考虑冲击成本与流动性；模拟盘才是检验场。</div>';
    $('#view').innerHTML = h;
    if (State.pf && State.pf.run && State.pf.run.metrics) drawPfChart(State.pf.run);
  }
  function drawPfChart(run) {
    var eq = run.equity.slice(run.warmup), first = eq[0].v;
    var strat = eq.map(function (e) { return e.v / first * 100; });
    var bench = run.bench.map(function (e) { return e.v / run.bench[0].v * 100; });
    drawLines($('#pfChart'), [{ values: bench, color: '#7f8cab', width: 1.2 }, { values: strat, color: '#ffb648', fill: true }], { labels: eq.map(function (e) { return e.d; }) });
  }
  function klineUrl(code) {
    var y = new Date(); y.setFullYear(y.getFullYear() - 3);
    var beg = y.getFullYear() + pad(y.getMonth() + 1) + pad(y.getDate());
    return 'https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=' + secid(code) + '&klt=101&fqt=1&beg=' + beg + '&end=20500101&lmt=100000&ut=fa5fd1943c7b386f172d6893dbfba10b&fields1=f1,f2,f3&fields2=f51,f52,f53,f54,f55,f56,f57';
  }
  /* K 线多数据源：东方财富 → 腾讯（web.ifzq / proxy.finance 双域名）→ 新浪（仅日K）；任一源失败熔断 5 分钟 */
  function klinePrefix(code) {
    code = String(code);
    if (/^(6|5)/.test(code) || /^900/.test(code)) return 'sh' + code;
    if (/^(4|8|92)/.test(code)) return 'bj' + code; // 北交所（430/83/87/920）走腾讯 bj 市场段
    return 'sz' + code;
  }
  function tencentParam(code, years, klt) {
    var type = klt === '102' ? 'week' : (klt === '103' ? 'month' : 'day');
    var perYear = type === 'day' ? 260 : (type === 'week' ? 55 : 14), base = type === 'day' ? 300 : 80;
    var cnt = years > 0 ? Math.min(1500, Math.round(years * perYear) + base) : 1500;
    return klinePrefix(code) + ',' + type + ',,,' + cnt + ',qfq';
  }
  function tencentKlineUrl(code, years, klt, host) {
    var q = tencentParam(code, years, klt);
    if (host === 'proxy') return 'https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get?param=' + q;
    return 'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=' + q;
  }
  function tencentHosts() {
    var hs = [];
    if (!srcDown('txWeb')) hs.push('web');
    if (!srcDown('txProxy')) hs.push('proxy');
    return hs.length ? hs : ['proxy', 'web'];
  }
  function tencentHostLabel(h) { return h === 'proxy' ? 'proxy.finance.qq.com' : 'web.ifzq.gtimg.cn'; }
  function tencentHostKey(h) { return h === 'proxy' ? 'txProxy' : 'txWeb'; }
  function sinaKlineUrl(code, years) {
    var n = years > 0 ? Math.min(1023, Math.round(years * 260) + 20) : 1023;
    return 'https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=' + klinePrefix(code) + '&scale=240&ma=no&datalen=' + n;
  }
  function parseKline(t, opt) {
    var o = opt || {}, silent = !!o.silent, klt = o.klt || '101';
    var suffix = klt === '102' ? '周K' : (klt === '103' ? '月K' : '日K');
    function fail(src, err) { if (!silent) recordDataStatus(src + suffix, null, err); return []; }
    if (!t) return fail('东方财富', '空响应');
    try {
      var j = JSON.parse(t), raw = [], src = '东方财富', alt = false;
      if (j && j.data && j.data.klines) {
        raw = j.data.klines.map(function (s) { var a = s.split(','); return { d: a[0], o: num(a[1]), c: num(a[2]), h: num(a[3]), l: num(a[4]), v: num(a[5]), amt: num(a[6]) }; });
      } else if (j && j.data && typeof j.data === 'object' && !Array.isArray(j)) {
        // 腾讯：{code:0,data:{"sh510300":{"qfqday":[["2026-11-20","4.014","4.018","4.035","3.970","45417170.000"],...]}}}
        var k = null; Object.keys(j.data).forEach(function (kk) { if (k == null && /^(sh|sz)\d{6}$/.test(kk)) k = kk; });
        var node = k ? j.data[k] : null;
        var rows = node ? (node.qfqday || node.day || node.qfqweek || node.week || node.qfqmonth || node.month || null) : null;
        if (!rows || !rows.length) return fail('腾讯', '空数据');
        src = '腾讯'; alt = true;
        raw = rows.map(function (a) {
          if (!Array.isArray(a) || a.length < 6) return { d: null, o: NaN, c: NaN, h: NaN, l: NaN, v: NaN, amt: NaN };
          var c = num(a[2]), v = (num(a[5]) || 0) * 100; // 腾讯成交量单位为手
          return { d: a[0], o: num(a[1]), c: c, h: num(a[3]), l: num(a[4]), v: v, amt: v * c };
        });
      } else if (Array.isArray(j)) {
        // 新浪：[{day:"2026-11-20",open:"4.014",high:"4.035",low:"3.970",close:"4.018",volume:"4541716993"},...]
        src = '新浪'; alt = true;
        raw = j.map(function (r) {
          if (!r || !r.day) return { d: null, o: NaN, c: NaN, h: NaN, l: NaN, v: NaN, amt: NaN };
          var c = num(r.close), v = num(r.volume) || 0;
          return { d: String(r.day).slice(0, 10), o: num(r.open), c: c, h: num(r.high), l: num(r.low), v: v, amt: v * c };
        });
      } else return fail('东方财富', '无K线字段');
      if (!raw.length) return fail(src, 'K线为空');
      var v = C.validateBars(raw);
      recordDataStatus(src + suffix, v);
      if (alt && State.dataStatus.complete) {
        State.dataStatus.note += ' · 回退源，成交额按量×收盘估算';
        refreshStatusBar();
      }
      return v.bars;
    } catch (e) { return fail('K线源', e.message); }
  }
  // K 线数据源熔断（落盘，重启后仍生效，避免每次重新等失败）
  function srcDown(k) { return Date.now() < ((State.klineSrc || {})[k] || 0); }
  function markSrcDown(k, label) {
    var was = srcDown(k);
    State.klineSrc = State.klineSrc || {};
    State.klineSrc[k] = Date.now() + 5 * 60 * 1000;
    store.set('klsrc', State.klineSrc);
    if (!was) appendLog('warn', '数据源', label + ' 不可用，已切换备用数据源（5 分钟内不再优先尝试）');
  }
  function emKlineDown() { return srcDown('em'); }
  function markEmKlineDown() { markSrcDown('em', '东方财富K线'); }
  // 批量取 K 线文本：东财 → 腾讯双域名 → 新浪，逐级补齐仍失败的代码（不逐个串行）
  function usableText(t) {
    if (!t) return false;
    try { var j = JSON.parse(t); return Array.isArray(j) ? j.length > 0 : !!(j && (j.data || j.rc === 0)); } catch (e) { return false; }
  }
  function fetchKlineTexts(codes) {
    var texts = codes.map(function () { return null; });
    function fill(idxs, urls, hostLabel, hostKey) {
      if (!idxs.length) return Promise.resolve([]);
      return httpGetBatch(urls).then(function (fb) {
        fb = fb || [];
        var still = [], ok = 0;
        idxs.forEach(function (i, k) {
          var t = fb[k];
          if (usableText(t)) { texts[i] = t; ok++; }
          else still.push(i);
        });
        if (idxs.length && ok === 0 && hostKey) markSrcDown(hostKey, hostLabel);
        return still;
      });
    }
    var first = srcDown('em') ? Promise.resolve(codes.map(function (c, i) { return i; })) : httpGetBatch(codes.map(klineUrl)).then(function (arr) {
      arr = arr || [];
      var still = [], ok = 0;
      codes.forEach(function (c, i) {
        var t = arr[i];
        if (t) { try { var j = JSON.parse(t); if (j && j.data && j.data.klines && j.data.klines.length) { texts[i] = t; ok++; return; } } catch (e) { } }
        still.push(i);
      });
      if (codes.length && ok === 0) markEmKlineDown();
      return still;
    });
    return first.then(function (still) {
      var chain = Promise.resolve(still);
      tencentHosts().forEach(function (host) {
        chain = chain.then(function (rest) {
          return fill(rest, rest.map(function (i) { return tencentKlineUrl(codes[i], 3, '101', host); }), '腾讯行情(' + tencentHostLabel(host) + ')', tencentHostKey(host));
        });
      });
      return chain;
    }).then(function (still) {
      if (!still.length) return texts;
      return fill(still, still.map(function (i) { return sinaKlineUrl(codes[i], 3); }), '新浪行情', null).then(function () { return texts; });
    });
  }
  function httpGetBatch(urls) {
    if (window.Q && window.Q.httpGetBatchAsync) {
      try { return qAsync('httpGetBatchAsync', [JSON.stringify(urls)]).then(function (t) { return JSON.parse(t) || []; }).catch(function () { return []; }); }
      catch (e) { return Promise.resolve([]); }
    }
    if (window.Q && window.Q.httpGetBatch) { try { return Promise.resolve(JSON.parse(window.Q.httpGetBatch(JSON.stringify(urls))) || []); } catch (e) { return Promise.resolve([]); } }
    return Promise.all(urls.map(function (u) { return httpGet(u).catch(function () { return null; }); }));
  }
  function enrichCandidates(cands, preset, topN, basePool) {
    return fetchKlineTexts(cands.map(function (x) { return x.code; })).then(function (texts) {
      var aug = [];
      cands.forEach(function (x, i) {
        var bars = parseKline(texts[i], { silent: true }); if (bars.length < 61) return;
        var cl = bars.map(function (b) { return b.c; });
        x.mom60 = cl[cl.length - 1] / cl[cl.length - 61] - 1;
        var v5 = 0, v20 = 0; for (var k = bars.length - 5; k < bars.length; k++) v5 += bars[k].v || 0; for (var k2 = bars.length - 25; k2 < bars.length - 5; k2++) v20 += bars[k2].v || 0;
        x.volRatio = v20 > 0 ? (v5 / 5) / (v20 / 20) : null;
        aug.push(x);
      });
      if (aug.length < 5) return null;
      var res = C.selectStocks(aug, preset, topN, todayStr());
      res.source = 'sina+kline'; res.presetName = C.PRESETS[preset].name + '（日K补算版）'; res.poolSize = aug.length;
      res.note = '东财全市场快照被限流：先用新浪快照（今日涨幅/换手/成交额）粗筛出 ' + cands.length + ' 只，再用日K补算真实 60 日涨幅和量比（5日均量/20日均量）后重新打分；仍缺主力净流入与年初至今，候选池 ' + basePool + ' 只。';
      return res;
    });
  }
  function savePickHistory(r, auto) {
    r = r || State.sel.result; if (!r || !r.list || !r.list.length) return null;
    var hist = State.sel.hist || (State.sel.hist = store.get('pickHist', []));
    var id = todayStr() + '_' + r.preset;
    var rec = { id: id, d: todayStr(), t: r.timeLabel || timeLabel(Date.now()), preset: r.preset, presetName: r.presetName, source: r.source, poolSize: r.poolSize, bench: State.quotes['510300'] && State.quotes['510300'].price > 0 ? State.quotes['510300'].price : null, rules: r.source === 'diy' && r.note ? r.note : undefined, rows: r.list.map(function (x) { return { code: x.code, name: x.name, price: x.price, pct: x.pct, score: +x.score.toFixed(2), mom60: x.mom60 }; }) };
    if (auto) rec.auto = true;
    var idx = hist.findIndex(function (h) { return h.id === id; });
    if (idx >= 0) hist.splice(idx, 1);
    hist.unshift(rec);
    if (hist.length > 90) hist.length = 90;
    store.set('pickHist', hist);
    return rec;
  }
  function openPickHist(id) {
    var hist = State.sel.hist || (State.sel.hist = store.get('pickHist', []));
    var it = hist.filter(function (h) { return h.id === id; })[0]; if (!it) return;
    openSheet('<div class="empty"><span class="spinner"></span> 获取现价…</div>');
    API.quotes(it.rows.map(function (x) { return x.code; }).concat(['510300'])).then(function (m) {
      var sum = 0, n = 0, h = '<h2><span>' + esc(it.presetName) + ' <span class="muted small">' + esc(it.t) + '</span></span><button class="icon-btn" onclick="App.closeSheet()">✕</button></h2>';
      var bq = m['510300'], benchRet = null;
      if (bq && bq.price > 0 && it.bench > 0) benchRet = bq.price / it.bench - 1;
      h += '<div class="list">';
      it.rows.forEach(function (x, i) {
        var q = m[x.code]; var cur = q && q.price > 0 ? q.price : null;
        var ret = cur != null && x.price > 0 ? cur / x.price - 1 : null;
        if (ret != null) { sum += ret; n++; }
        h += '<div class="item" onclick="App.openStock(\'' + x.code + '\')"><div class="rank ' + (i < 3 ? 'top' : '') + '">' + (i + 1) + '</div><div class="mid"><div class="nm">' + esc(x.name) + '</div><div class="cd">' + x.code + ' · 记录价 ' + fmt.num(x.price) + ' · 当时评分 ' + x.score.toFixed(2) + '</div></div><div class="rt"><div class="px">' + (cur != null ? fmt.num(cur) : '--') + '</div><div class="pc ' + cls(ret) + '">' + (ret != null ? fmt.pct(ret) : '--') + '</div></div></div>';
      });
      h += '</div>';
      h += '<div class="card" style="margin-top:10px"><b>记录日至今：</b>' + (n ? '平均 <span class="' + cls(sum / n) + '">' + fmt.pct(sum / n) + '</span>（' + n + ' 只有效）' : '现价缺失');
      if (benchRet != null) h += ' · 同期 沪深300ETF <span class="' + cls(benchRet) + '">' + fmt.pct(benchRet) + '</span> · 超额 <span class="' + cls(sum / n - benchRet) + '">' + fmt.pct(sum / n - benchRet) + '</span>';
      h += '<div class="note" style="margin-top:4px">记录价是选股当时的快照价，现价是此刻最新价；等权口径，未计交易成本；这里只做方法验证，不构成建议。</div></div>';
      h += '<div class="row"><button class="btn block" onclick="App.delPickHist(\'' + id + '\')">删除这条记录</button></div>';
      openSheet(h);
    }).catch(function (e) { openSheet('<h2>加载失败</h2><div class="muted">' + esc(e.message) + '</div>'); });
  }
  function delPickHist(id) {
    var hist = State.sel.hist || (State.sel.hist = store.get('pickHist', []));
    State.sel.hist = hist.filter(function (h) { return h.id !== id; });
    store.set('pickHist', State.sel.hist); closeSheet(); renderPick(); toast('已删除');
  }
  function runPortfolio() {
    var r = State.sel.result; if (!r || !r.list.length) return;
    if (State.pf && State.pf.loading) return;
    State.pf = { loading: true, run: null }; renderPick();
    var codes = r.list.map(function (x) { return x.code; });
    fetchKlineTexts(codes.concat(['510300'])).then(function (texts) {
      var list = []; codes.forEach(function (c, i) { var bars = parseKline(texts[i], { silent: true }); if (bars.length > 200) list.push({ code: c, name: (r.list[i] || {}).name || c, bars: bars }); });
      var benchBars = parseKline(texts[codes.length], { silent: true });
      if (list.length < 3) throw new Error('能取到足够历史的股票太少（' + list.length + ' 只）');
      var out = C.rotationBacktest(list, { equal: true, rebal: 20, lookback: 1, ma: 0, priceLimit: 0.095 });
      var w = out.warmup, eq = out.equity.slice(w);
      var cmap = {}; benchBars.forEach(function (b) { cmap[b.d] = b.c; });
      var bench = eq.map(function (e) { return cmap[e.d] != null ? { d: e.d, v: cmap[e.d] } : null; }).filter(Boolean);
      out.warmup = w;
      out.bench = bench;
      out.metrics = C.computeMetrics(eq, out.trades.filter(function (t) { return t.d >= eq[0].d; }), bench);
      State.pf = { loading: false, run: out }; renderPick();
    }).catch(function (e) { State.pf = { loading: false, run: null }; renderPick(); toast('组合回测失败：' + e.message); });
  }
  function runImpactPick(rows, topN, tl, silent, presetOverride) {
    var preset = presetOverride || (State.sel.preset === 'ilv' ? 'ilv' : 'impact');
    var pool = C.turnoverFilter(rows, preset, todayStr(), true).sort(function (a, b) { return a.amount - b.amount; }).slice(0, 600);
    if (pool.length < 50) return Promise.resolve(null);
    if (!silent) { State.sel.prog = '正在抓取 ' + pool.length + ' 只低成交额候选的近 20 日日K，计算因子' + (preset === 'ilv' ? '（下行冲击+低波动）' : '') + '…'; renderPick(); }
    return fetchKlineTexts(pool.map(function (x) { return x.code; })).then(function (texts) {
      var aug = [];
      pool.forEach(function (x, i) {
        var bars = parseKline(texts[i], { silent: true });
        var di = C.downsideImpact(bars, 20);
        if (di == null) return;
        if (preset === 'ilv') {
          var lv = C.lowVol20(bars, 20);
          if (lv == null) return;
          x.lowVol = lv;
        }
        x.downImpact = di; aug.push(x);
      });
      if (aug.length < 30) return null;
      var res = C.selectStocks(aug, preset, topN, todayStr());
      res.source = 'impact_kline'; res.timeLabel = tl; res.poolSize = aug.length;
      if (preset === 'ilv') {
        res.presetName = '冲击·低波合成 · 20日';
        var a2 = C.PRESETS.ilv.audit;
        res.note = '候选池为合格股按成交额升序的最低 ' + pool.length + ' 只，实际算出 ' + aug.length + ' 只（冲击+低波同一批K线合成）。真实日线审计 ' + a2.window + '：RankIC ' + a2.rankic + ' / IC_IR ' + a2.icIr + ' / 正向率 ' + Math.round(a2.hitRate * 100) + '%；' + a2.note + '。';
      } else {
        res.presetName = '下行冲击 · 20日';
        var a = C.PRESETS.impact.audit;
        res.note = '候选池为合格股按成交额升序的最低 ' + pool.length + ' 只，实际算出 ' + aug.length + ' 只（该因子仅在低成交额端有效，成交额>3亿衰减、>5亿 RankIC 转负）。真实日线审计 ' + a.window + '：IC ' + a.ic + ' / RankIC ' + a.rankic + ' / 月度 RankIC 正向率 ' + Math.round(a.hitRate * 100) + '%；' + a.note + '。';
      }
      return res;
    });
  }
  function runPick() {
    if (State.sel.loading) return;
    State.sel.loading = true; State.sel.prog = '正在加载全市场行情…'; renderPick();
    loadSnapshot(true).then(function (rows) {
      var preset = State.sel.preset, topN = State.sel.topN, tl = timeLabel(Date.now());
      var finish = function (finalRes) {
        finalRes.timeLabel = finalRes.timeLabel || tl;
        State.sel.result = finalRes; State.sel.loading = false; State.pf = { loading: false, run: null };
        savePickHistory(); setStamp(); renderPick();
        if (!finalRes.list.length) toast('当前条件下没有股票，试试换策略');
      };
      if (preset === 'impact' || preset === 'ilv') {
        return runImpactPick(rows, topN, tl).then(function (r2) {
          if (r2 && r2.list.length) finish(r2);
          else { State.sel.loading = false; renderPick(); toast('因子计算失败：近20日日K不足，请稍后重试'); }
        }).catch(function (e) { State.sel.loading = false; renderPick(); toast((preset === 'ilv' ? '合成因子' : '下行冲击') + '选股失败：' + e.message); });
      }
      var res = C.selectStocks(rows, preset, preset === 'value' ? topN : 60, todayStr());
      res.timeLabel = tl;
      if (res.source === 'sina' && preset !== 'value' && res.list.length) {
        State.sel.prog = '东财快照被限流，正在用日K补算 ' + res.list.length + ' 只候选的 60 日涨幅/量比…'; renderPick();
        return enrichCandidates(res.list, preset, topN, res.poolSize).then(function (r2) {
          if (r2 && r2.list.length) { r2.timeLabel = res.timeLabel; finish(r2); }
          else { res.list = res.list.slice(0, topN); res.presetName = res.presetName; finish(res); }
        }).catch(function () { res.list = res.list.slice(0, topN); finish(res); });
      }
      if (res.source === 'eastmoney') res.list = res.list.slice(0, topN);
      finish(res);
    }).catch(function (e) { State.sel.loading = false; renderPick(); toast('选股失败：' + e.message); });
  }

  /* ---------------- 前瞻验证：每日自动留档 / 收益总览 / 监控调仓草稿 ---------------- */
  var AUTO_ARCHIVE_PRESET = 'ilv';
  function autoArchiveOn() { return store.get('autoArchive', true) !== false; }
  function autoDraftOn() { return store.get('autoDraft', false) === true; }
  function archiveWindow() {
    var d = new Date(), wk = d.getDay(), t = d.getHours() * 60 + d.getMinutes();
    if (wk === 0 || wk === 6) return false; // 仅按工作日判定，节假日不校验
    return t >= 9 * 60 + 35;               // 开盘后才有有效快照价
  }
  /* 行情刷新后自动跑一次 ilv 选股并静默留档：当日幂等、不覆盖用户当前选股结果、不弹提示 */
  function autoArchiveTick(force) {
    try {
      if (!force && !autoArchiveOn()) return Promise.resolve({ skipped: 'off' });
      if (!force && store.get('autoArchiveAt', '') === todayStr()) return Promise.resolve({ skipped: 'done' });
      if (!force && isE2EEnv()) return Promise.resolve({ skipped: 'e2e' });
      if (!force && !archiveWindow()) return Promise.resolve({ skipped: 'window' });
      if (State.sel.loading || State.snapLoading || State.autoArchiveBusy) return Promise.resolve({ skipped: 'busy' });
      var rows = State.snap;
      if (!rows || rows.length < 500) return Promise.resolve({ skipped: 'noSnap' });
      var d = todayStr();
      var hist = State.sel.hist || (State.sel.hist = store.get('pickHist', []));
      if (!force && hist.some(function (x) { return x.d === d && x.preset === AUTO_ARCHIVE_PRESET; })) {
        store.set('autoArchiveAt', d);
        return Promise.resolve({ skipped: 'alreadyHasToday' });
      }
      State.autoArchiveBusy = true;
      var t0 = Date.now();
      return runImpactPick(rows, 20, timeLabel(Date.now()), true, AUTO_ARCHIVE_PRESET).then(function (res) {
        State.autoArchiveBusy = false;
        if (!res || !res.list || !res.list.length) return { ok: false, msg: '因子计算无结果' };
        res.timeLabel = timeLabel(Date.now());
        var rec = savePickHistory(res, true);
        store.set('autoArchiveAt', d);
        var lg = store.get('autoArchiveLog', []);
        lg.unshift({ d: d, t: nowTime(), n: res.list.length, pool: res.poolSize, top: res.list[0].name, topCode: res.list[0].code, ms: Date.now() - t0 });
        if (lg.length > 30) lg.length = 30;
        store.set('autoArchiveLog', lg);
        appendLog('info', '自动留档', d + ' ilv Top' + res.list.length + ' 已留档（候选 ' + res.poolSize + '，' + (Date.now() - t0) + 'ms）');
        if (State.tab === 'pick' && !$('#mask').classList.contains('open')) renderPick();
        return { ok: true, n: res.list.length, pool: res.poolSize, ms: Date.now() - t0, top: res.list[0].name, id: rec ? rec.id : '' };
      }).catch(function (e) {
        State.autoArchiveBusy = false;
        appendLog('warn', '自动留档', '失败：' + (e && e.message ? e.message : e));
        return { ok: false, msg: String(e && e.message ? e.message : e) };
      });
    } catch (e) { State.autoArchiveBusy = false; return Promise.resolve({ ok: false, msg: String(e) }); }
  }
  function toggleAutoArchive() {
    var on = !autoArchiveOn();
    store.set('autoArchive', on);
    if (State.tab === 'pick') renderPick();
    toast(on ? '已开启每日自动留档（行情刷新后）' : '已关闭每日自动留档');
    return on;
  }
  function toggleAutoDraft() {
    var on = !autoDraftOn();
    store.set('autoDraft', on);
    toast(on ? '已开启监控自动调仓草稿（需 AI 已配置）' : '已关闭监控自动调仓草稿');
    openSettings();
    return on;
  }
  function openAutoArchiveLog() {
    var lg = store.get('autoArchiveLog', []);
    var h = '<h2><span>自动留档记录 <span class="muted small">' + lg.length + ' 条</span></span><button class="icon-btn" onclick="App.closeSheet()">✕</button></h2>';
    h += '<div class="note">行情刷新后按工作日自动跑一次「冲击·低波合成」Top20 并留档，用于攒前瞻收益数据；同一天不重复，手动跑同预设会复用同一条记录。不是后台定时，需 App 在前台加载过行情。</div>';
    if (!lg.length) h += '<div class="empty">暂无自动留档记录</div>';
    else {
      h += '<div class="list" style="margin-top:8px">';
      lg.forEach(function (x) {
        h += '<div class="item"><div class="mid"><div class="nm">' + esc(x.d) + ' <span class="cd">ilv Top' + x.n + '</span></div><div class="cd">' + esc(x.t) + ' · 候选 ' + x.pool + ' 只 · 耗时 ' + x.ms + 'ms · 首位 ' + esc(x.top || '--') + '</div></div></div>';
      });
      h += '</div>';
    }
    openSheet(h);
  }
  function batchQuotes(codes) {
    var chunks = [];
    for (var i = 0; i < codes.length; i += 60) chunks.push(codes.slice(i, i + 60));
    return Promise.all(chunks.map(function (c) { return API.quotes(c).catch(function () { return {}; }); })).then(function (ms) {
      var out = {}; ms.forEach(function (m) { Object.assign(out, m); }); return out;
    });
  }
  function archiveStats(hist, qm) {
    var bq = qm['510300'];
    return hist.map(function (it) {
      var sum = 0, n = 0;
      (it.rows || []).forEach(function (x) { var q = qm[x.code]; if (q && q.price > 0 && x.price > 0) { sum += q.price / x.price - 1; n++; } });
      var ret = n ? sum / n : null;
      var bench = bq && bq.price > 0 && it.bench > 0 ? bq.price / it.bench - 1 : null;
      var dt = new Date(it.d + 'T00:00:00');
      var days = isFinite(dt.getTime()) ? Math.max(0, Math.round((Date.now() - dt.getTime()) / 86400000)) : 0;
      return { it: it, ret: ret, n: n, bench: bench, excess: (ret != null && bench != null) ? ret - bench : null, days: days };
    });
  }
  function openArchiveReport() {
    var hist = State.sel.hist || (State.sel.hist = store.get('pickHist', []));
    if (!hist.length) { toast('还没有选股留档，先跑一次选股或等自动留档'); return; }
    var codes = [];
    hist.forEach(function (it) { (it.rows || []).forEach(function (x) { if (codes.indexOf(x.code) < 0) codes.push(x.code); }); });
    if (codes.indexOf('510300') < 0) codes.push('510300');
    openSheet('<div class="empty"><span class="spinner"></span> 批量获取 ' + codes.length + ' 只现价…</div>');
    batchQuotes(codes).then(function (qm) {
      var st = archiveStats(hist, qm);
      var valid = st.filter(function (x) { return x.ret != null; });
      var ex = st.filter(function (x) { return x.excess != null; });
      var avg = function (a) { return a.length ? a.reduce(function (s, x) { return s + x; }, 0) / a.length : null; };
      var avgRet = avg(valid.map(function (x) { return x.ret; }));
      var avgEx = avg(ex.map(function (x) { return x.excess; }));
      var winEx = ex.filter(function (x) { return x.excess > 0; }).length;
      var best = ex.slice().sort(function (a, b) { return b.excess - a.excess; })[0];
      var worst = ex.slice().sort(function (a, b) { return a.excess - b.excess; })[0];
      var bq = qm['510300'];
      var h = '<h2><span>前瞻收益总览 <span class="muted small">' + hist.length + ' 期留档</span></span><button class="icon-btn" onclick="App.closeSheet()">✕</button></h2>';
      h += '<div class="grid4"><div class="stat"><div class="k">留档期数</div><div class="v sm">' + hist.length + '</div></div><div class="stat"><div class="k">平均收益</div><div class="v sm ' + cls(avgRet) + '">' + fmt.pct(avgRet, 1) + '</div></div><div class="stat"><div class="k">平均超额</div><div class="v sm ' + cls(avgEx) + '">' + fmt.pct(avgEx, 1) + '</div></div><div class="stat"><div class="k">跑赢基准</div><div class="v sm">' + (ex.length ? Math.round(winEx / ex.length * 100) + '%' : '--') + '</div></div></div>';
      h += '<div class="note" style="margin-top:6px">口径：每期名单等权，记录价 → 此刻现价，同期基准 沪深300ETF ' + (bq && bq.price > 0 ? fmt.num(bq.price) : '--') + '；' + (best ? '最佳 ' + esc(best.it.d) + ' 超额 ' + fmt.pct(best.excess, 1) + '，最差 ' + esc(worst.it.d) + ' ' + fmt.pct(worst.excess, 1) + '。' : '') + '未计交易成本与冲击成本，仅用于验证方法，不构成投资建议。</div>';
      h += '<div class="rblock" style="margin-top:8px"><div class="rblock-t">逐期表现（条形 = 相对沪深300ETF 超额）</div>';
      var maxAbs = 0.01;
      ex.forEach(function (x) { maxAbs = Math.max(maxAbs, Math.abs(x.excess)); });
      st.forEach(function (x) {
        var w = x.excess == null ? 0 : Math.min(48, Math.abs(x.excess) / maxAbs * 48);
        var bar = x.excess == null ? '' : '<div style="height:4px;border-radius:3px;background:' + (x.excess >= 0 ? '#ff5d6c' : '#26c28e') + ';width:' + w.toFixed(1) + '%;margin-top:4px"></div>';
        h += '<div class="item" style="padding:7px 2px;display:block" onclick="App.openPickHist(\'' + x.it.id + '\')"><div class="row between"><div><b>' + esc(x.it.d) + '</b> <span class="cd">' + esc(x.it.presetName) + (x.it.auto ? ' · 自动' : '') + ' · Top' + (x.it.rows || []).length + ' · ' + x.days + '天</span></div><div class="small ' + cls(x.ret) + '">' + fmt.pct(x.ret, 1) + '</div></div><div class="row between"><span class="tiny muted">有效 ' + x.n + ' 只 · 基准 ' + fmt.pct(x.bench, 1) + '</span><span class="small ' + cls(x.excess) + '">超额 ' + fmt.pct(x.excess, 1) + '</span></div>' + bar + '</div>';
      });
      h += '</div>';
      h += '<div class="row" style="margin-top:8px;flex-wrap:wrap"><button class="btn sm" onclick="App.openAutoArchiveLog()">自动留档记录</button><button class="btn sm blue" onclick="App.runPick()">立即跑一次选股</button></div>';
      openSheet(h);
    }).catch(function (e) { openSheet('<h2>加载失败</h2><div class="muted">' + esc(e.message) + '</div>'); });
  }
  /* DIY 监控发现新命中/止损时，若开关开启且 AI 可用，当天自动生成一份调仓草稿（静默落盘） */
  function draftReviewTick(reason) {
    if (!autoDraftOn() || !State.ai.apiKey || isE2EEnv()) return;
    if (State.draftBusy) return;
    var d = todayStr();
    if (store.get('reviewDraftAt', '') === d) return;
    var drafts = store.get('reviewDrafts', []);
    if (drafts.length && drafts[0].d === d) { store.set('reviewDraftAt', d); return; }
    var p = State.paper, r = State.sel.result;
    var posTxt = p && p.positions && p.positions.length
      ? p.positions.map(function (x) { var px = x.last || x.cost; return x.name + '(' + x.code + ') 盈亏' + fmt.pct(px / x.cost - 1, 1); }).join('、') : '（空仓）';
    var listTxt = r && r.list && r.list.length ? r.list.slice(0, 10).map(function (x) { return x.name + '(' + x.code + ')'; }).join('、') : '（无最新名单）';
    State.draftBusy = true;
    var prompt = '你是量化模拟盘复盘助手。今天是 ' + d + '。监控触发原因：' + String(reason || '规则命中变化').slice(0, 120) + '。\n当前模拟持仓：' + posTxt + '\n最新选股名单：' + listTxt + '\n请给一份 200 字内的「调仓草稿」：1) 是否值得调仓及理由；2) 具体到股票的候选动作（只写研究草稿，不写指令）；3) 风险提示。简体中文，只基于给出的数据，不构成投资建议。';
    callAI([{ role: 'user', content: prompt }]).then(function (txt) {
      State.draftBusy = false;
      drafts.unshift({ d: d, t: nowTime(), reason: String(reason || '').slice(0, 120), text: String(txt).slice(0, 1200) });
      if (drafts.length > 10) drafts.length = 10;
      store.set('reviewDrafts', drafts); store.set('reviewDraftAt', d);
      appendLog('info', '调仓草稿', d + ' 已自动生成（监控触发）');
    }).catch(function (e) {
      State.draftBusy = false;
      appendLog('warn', '调仓草稿', '生成失败：' + (e && e.message ? e.message : e));
    });
  }
  function openReviewDrafts() {
    var ds = store.get('reviewDrafts', []);
    var h = '<h2><span>监控调仓草稿 <span class="muted small">' + ds.length + ' 份</span></span><button class="icon-btn" onclick="App.closeSheet()">✕</button></h2>';
    h += '<div class="note">设置里开启「监控自动调仓草稿」后，DIY 监控发现新命中/止损提醒且 AI 已配置时，每天最多自动生成一份草稿并落盘；不会自动下单。' + (autoDraftOn() ? '当前：已开启' : '当前：未开启') + '</div>';
    if (!ds.length) h += '<div class="empty">暂无草稿</div>';
    ds.forEach(function (x) {
      h += '<div class="rblock" style="margin-top:8px"><div class="rblock-t">' + esc(x.t) + ' · 触发：' + esc(x.reason) + '</div><div style="white-space:pre-wrap;line-height:1.8;font-size:14px">' + esc(x.text) + '</div></div>';
    });
    h += '<div class="row" style="margin-top:8px"><button class="btn sm blue" onclick="App.aiDailyReview()">手动生成今日复盘</button></div>';
    openSheet(h);
  }

  /* ---------------- 页面：策略回测 ---------------- */
  function metricCards(m) {
    if (!m) return '';
    return '<div class="grid4">' +
      '<div class="stat"><div class="k">总收益</div><div class="v ' + cls(m.totalReturn) + '">' + fmt.pct(m.totalReturn, 1) + '</div></div>' +
      '<div class="stat"><div class="k">年化</div><div class="v ' + cls(m.cagr) + '">' + fmt.pct(m.cagr, 1) + '</div></div>' +
      '<div class="stat"><div class="k">最大回撤</div><div class="v down">' + fmt.pct(m.mdd, 1) + '</div></div>' +
      '<div class="stat"><div class="k">夏普</div><div class="v">' + fmt.num(m.sharpe, 2) + '</div></div>' +
      '<div class="stat"><div class="k">交易次数</div><div class="v">' + m.trades + '</div></div>' +
      '<div class="stat"><div class="k">胜率</div><div class="v">' + (m.winRate * 100).toFixed(0) + '%</div></div>' +
      '<div class="stat"><div class="k">盈亏比</div><div class="v">' + (m.profitFactor >= 99 ? '∞' : fmt.num(m.profitFactor, 2)) + '</div></div>' +
      '<div class="stat"><div class="k">连续亏损</div><div class="v">' + (m.maxConsecLoss != null ? m.maxConsecLoss + ' 次' : '--') + '</div></div>' +
      '<div class="stat"><div class="k">买入持有</div><div class="v ' + cls(m.benchReturn) + '">' + fmt.pct(m.benchReturn, 1) + '</div></div>' +
      '</div>';
  }
  function renderStrat() {
    var s = State.strat, h = '';
    h += '<div class="seg"><button class="' + (s.mode === 'single' ? 'on' : '') + '" onclick="App.stratMode(\'single\')">单标的策略回测</button><button class="' + (s.mode === 'rot' ? 'on' : '') + '" onclick="App.stratMode(\'rot\')">ETF 动量轮动</button></div>';
    if (s.mode === 'single') {
      h += '<div class="card"><h3>标的与策略</h3><div class="row"><div style="flex:1"><input id="stCode" value="' + esc(s.code) + '" placeholder="代码，如 510300 / 600519" onchange="App.syncStratCode()"></div><span class="small muted" id="stName">' + esc(s.name) + '</span></div>';
      h += '<div class="field" style="margin-top:8px"><label>策略</label><select id="stKey" onchange="App.stratChanged(this.value)">';
      Object.keys(C.STRATS).forEach(function (k) { h += '<option value="' + k + '" ' + (s.key === k ? 'selected' : '') + '>' + C.STRATS[k].name + '</option>'; });
      h += '</select></div><div class="note">' + C.STRATS[s.key].desc + '</div>';
      h += '<div class="grid3" style="margin-top:8px">';
      C.STRATS[s.key].params.forEach(function (p) { h += '<div class="field" style="margin:0"><label>' + p.label + '</label><input id="stP_' + p.k + '" type="number" inputmode="decimal" value="' + s.params[s.key][p.k] + '" min="' + p.min + '" max="' + p.max + '"></div>'; });
      h += '</div><button class="btn gold block" style="margin-top:10px" onclick="App.runSingle()" ' + (s.loading ? 'disabled' : '') + '>' + (s.loading ? '回测中…' : '运行回测（近3年日线）') + '</button></div>';
      if (s.run) {
        var r = s.run, m = r.metrics;
        h += '<div class="card"><h3>' + esc(s.name) + ' <small>' + r.bars + ' 根日K · ' + (m ? m.startDate + ' ~ ' + m.endDate : '') + '</small></h3>' + metricCards(m);
        h += '<canvas id="eqChart" class="chart" style="margin-top:10px"></canvas><div class="row between small muted" style="margin-top:2px"><span><span style="color:#ffb648">━</span> 策略净值</span><span><span style="color:#7f8cab">━</span> 买入持有</span></div>';
        h += '<div class="note" style="margin-top:6px">按次日开盘价成交，含佣金万2.5（最低5元）、卖出印花税0.05%' + (r.fund ? '（ETF免印花税）' : '') + '、滑点0.1%；开盘涨停不买、开盘跌停不卖（顺延到下一日再试）、停牌日不成交' + (r.blockedDays ? '（本次被涨跌停拦截 ' + r.blockedDays + ' 次）' : '') + '。</div>';
        h += tradesHtml(r.trades.slice(-12).reverse());
        h += '<div class="row" style="margin-top:10px;flex-wrap:wrap"><button class="btn sm blue" onclick="App.aiStrat()">让 AI 点评这次回测</button></div></div>';
      }
    } else {
      var rp = s.rotParams;
      h += '<div class="card"><h3>ETF 动量轮动</h3><div class="note">每日收盘按过去 N 日涨幅给 ETF 排名，只买涨幅为正且站上长期均线的 Top K，等权持有，每 R 个交易日调仓一次，次日开盘成交。</div>';
      h += '<div class="grid4" style="margin-top:8px">';
      [['lookback', '动量天数', 5, 120], ['hold', '持有只数', 1, 4], ['ma', '均线过滤', 0, 250], ['rebal', '调仓间隔', 1, 60]].forEach(function (x) { h += '<div class="field" style="margin:0"><label>' + x[1] + '</label><input id="rot_' + x[0] + '" type="number" inputmode="decimal" value="' + rp[x[0]] + '" min="' + x[2] + '" max="' + x[3] + '"></div>'; });
      h += '</div><div class="note" style="margin-top:8px">池子：' + ETFS.map(function (e) { return e.name; }).join('、') + '（均线过滤填 0 表示不过滤）。</div>';
      h += '<button class="btn gold block" style="margin-top:10px" onclick="App.runRot()" ' + (s.rotLoading ? 'disabled' : '') + '>' + (s.rotLoading ? '拉取 ' + ETFS.length + ' 只ETF行情并回测…' : '运行轮动回测（近3年日线）') + '</button></div>';
      if (s.rotRun) {
        var rr = s.rotRun, rm = rr.metrics;
        h += '<div class="card"><h3>轮动结果 <small>' + (rm ? rm.startDate + ' ~ ' + rm.endDate : '') + '</small></h3>' + metricCards(rm);
        h += '<canvas id="eqChart" class="chart" style="margin-top:10px"></canvas><div class="row between small muted" style="margin-top:2px"><span><span style="color:#ffb648">━</span> 策略净值</span><span><span style="color:#7f8cab">━</span> 沪深300ETF 买入持有</span></div>';
        h += '<div class="note" style="margin-top:6px">含佣金万2.5（最低5元）、滑点0.1%，ETF 不收印花税；开盘涨停不买、跌停不卖、停牌不成交（本次拦截 ' + rr.blockedDays + ' 次）；结果已剔除前 ' + rr.warmup + ' 根建仓预热期。</div>';
        if (rr.open && rr.open.length) h += '<div class="note" style="margin-top:6px">期末参考持仓：' + rr.open.map(function (o) { return esc(o.name) + ' ' + o.qty + '份'; }).join('、') + '</div>';
        h += tradesHtml(rr.trades.slice(-12).reverse());
        h += '<div class="row" style="margin-top:10px;flex-wrap:wrap"><button class="btn sm blue" onclick="App.aiRot()">让 AI 点评这次轮动</button></div></div>';
      }
    }
    h += '<div class="disclaimer">历史回测不代表未来收益；参数是你在调，过拟合的风险也在你。建议固定一套参数，在模拟盘里跟单验证。</div>';
    $('#view').innerHTML = h;
    if (s.mode === 'single' && s.run && s.run.metrics) drawEquity(s.run);
    if (s.mode === 'rot' && s.rotRun && s.rotRun.metrics) drawRotEquity(s.rotRun);
  }
  function tradesHtml(list) {
    if (!list || !list.length) return '<div class="note" style="margin-top:8px">区间内没有成交。</div>';
    var h = '<div class="list" style="margin-top:8px">';
    list.forEach(function (t) {
      h += '<div class="item" style="padding:7px 2px"><div class="mid"><div class="sm"><b class="' + (t.side === '买' ? 'up' : 'down') + '">' + t.side + '</b> ' + esc(t.name || '') + ' <span class="cd">' + esc(t.d) + '</span></div><div class="cd">' + fmt.num(t.price, 3) + ' × ' + t.qty + '　费用 ' + fmt.num(t.fee) + (t.pnl != null ? '　盈亏 <span class="' + cls(t.pnl) + '">' + (t.pnl > 0 ? '+' : '') + fmt.num(t.pnl) + ' (' + fmt.pct(t.pnlPct, 1) + ')</span>' : '') + '</div></div></div>';
    });
    return h + '</div>';
  }
  function drawEquity(run) {
    var eq = run.equity, first = eq[0].v;
    var strat = eq.map(function (e) { return e.v / first * 100; });
    var bench = run.bench.map(function (e) { return e.v / run.bench[0].v * 100; });
    drawLines($('#eqChart'), [{ values: bench, color: '#7f8cab', width: 1.2 }, { values: strat, color: '#ffb648', fill: true }], { labels: eq.map(function (e) { return e.d; }) });
  }
  function drawRotEquity(run) {
    var eq = run.equity.slice(run.warmup); var first = eq[0].v;
    var strat = eq.map(function (e) { return e.v / first * 100; });
    var bench = run.bench.map(function (e) { return e.v / run.bench[0].v * 100; });
    drawLines($('#eqChart'), [{ values: bench, color: '#7f8cab', width: 1.2 }, { values: strat, color: '#ffb648', fill: true }], { labels: eq.map(function (e) { return e.d; }) });
  }
  function syncStratCode() {
    var c = ($('#stCode').value || '').trim(); if (/^\d{6}$/.test(c)) { State.strat.code = c; State.strat.name = c; }
  }
  function stratChanged(k) {
    readStratParams();
    State.strat.key = k; renderStrat();
  }
  function readStratParams() {
    var s = State.strat, def = C.STRATS[s.key];
    def.params.forEach(function (p) { var el = $('#stP_' + p.k); if (el) { var v = Number(el.value); if (isFinite(v)) s.params[s.key][p.k] = Math.max(p.min, Math.min(p.max, v)); } });
    var cEl = $('#stCode'); if (cEl && /^\d{6}$/.test(cEl.value.trim())) { s.code = cEl.value.trim(); if (!s.run || s.run.code !== s.code) s.name = s.code; }
    var rp = s.rotParams; ['lookback', 'hold', 'ma', 'rebal'].forEach(function (k) { var el = $('#rot_' + k); if (el) { var v = Number(el.value); if (isFinite(v)) rp[k] = v; } });
    rp.lookback = Math.max(5, Math.round(rp.lookback)); rp.hold = Math.max(1, Math.round(rp.hold)); rp.ma = Math.max(0, Math.round(rp.ma)); rp.rebal = Math.max(1, Math.round(rp.rebal));
  }
  function runSingle() {
    var s = State.strat; if (s.loading) return;
    readStratParams();
    if (s.key === 'dualMA' && s.params.dualMA.fast >= s.params.dualMA.slow) { toast('快线要小于慢线'); return; }
    s.loading = true; renderStrat();
    var code = s.code;
    Promise.all([API.kline(code, 3), API.quotes([code]).catch(function () { return {}; })]).then(function (res) {
      var bars = res[0]; if (bars.length < 60) throw new Error('该标的历史K线不足 60 根');
      var q = res[1][code]; if (q && q.name) s.name = q.name;
      var fund = /^(5|1[5-8])/.test(code);
      var out = C.runSingleBacktest(bars, s.key, s.params[s.key], { capital: 100000, fund: fund });
      out.bench = bars.map(function (b) { return { d: b.d, v: b.c }; });
      out.code = code; out.bars = bars.length; out.fund = fund;
      s.run = out; s.loading = false; setStamp(); renderStrat();
    }).catch(function (e) { s.loading = false; renderStrat(); toast('回测失败：' + e.message); });
  }
  function runRot() {
    var s = State.strat; if (s.rotLoading) return;
    readStratParams(); s.rotLoading = true; renderStrat();
    Promise.all(ETFS.map(function (e) { return API.kline(e.code, 4).then(function (bars) { return { code: e.code, name: e.name, bars: bars }; }).catch(function () { return null; }); })).then(function (list) {
      list = list.filter(function (x) { return x && x.bars.length > 300; });
      if (list.length < 2) throw new Error('ETF 行情拉取不足');
      var out = C.rotationBacktest(list, s.rotParams);
      var start = Math.max(s.rotParams.lookback + 1, s.rotParams.ma, 1);
      out.warmup = start; out.names = list.map(function (x) { return x.name; });
      s.rotRun = out; s.rotLoading = false; setStamp(); renderStrat();
    }).catch(function (e) { s.rotLoading = false; renderStrat(); toast('轮动回测失败：' + e.message); });
  }

  /* ---------------- 页面：模拟盘 ---------------- */
  function isWeekday(d) { var w = d.getDay(); return w >= 1 && w <= 5; }
  function marketOpenNow() { var d = new Date(); if (!isWeekday(d)) return false; var t = d.getHours() * 60 + d.getMinutes(); return (t >= 570 && t <= 690) || (t >= 780 && t <= 900); }
  function addDaysStr(ds, n) { var d = new Date(ds + 'T12:00:00'); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function loadPaper() {
    var p = State.paper; if (!p) return null;
    var t = todayStr(), canUnlock = isWeekday(new Date()); // 周末不解锁（法定节假日未含，近似）
    p.positions.forEach(function (pos) { if (pos.availDate !== t && canUnlock) { pos.avail = pos.qty; pos.availDate = t; } });
    return p;
  }
  function savePaper() { store.set('paper', State.paper); }
  function migratePaper(p) {
    if (!p) return p;
    if (!Array.isArray(p.orders)) {
      p.orders = (p.trades || []).slice().reverse().map(function (t) {
        return {
          id: 'legacy_' + t.t + '_' + t.code + '_' + t.side + '_' + t.qty,
          batchId: null, simulated: true, status: 'filled', reason: '',
          code: t.code, name: t.name || t.code, side: t.side, qty: t.qty,
          refPrice: t.price, fill: t.price, amt: t.amt, fee: t.fee || 0, pnl: t.pnl == null ? null : t.pnl,
          t: t.t, atMs: 0, createdAtUtc: '', config: {}, events: [{ status: 'filled', t: t.t }]
        };
      });
      p.cfg = p.cfg || Object.assign({}, State.cfg);
      p.halted = false; p.haltReason = '';
      savePaper();
    }
    if (!p.cfg) { p.cfg = Object.assign({}, State.cfg); savePaper(); }
    if (!(p.peakEquity > 0)) {
      var eq = (p.cash || 0) + (p.positions || []).reduce(function (a, x) { return a + x.qty * (x.last || x.cost); }, 0);
      p.peakEquity = Math.max(p.initCash || 0, eq); savePaper();
    }
    return p;
  }
  // 唯一模拟下单入口：幂等订单号 + 统一撮合 + 资金重放校验 + 异常即停策略
  function paperExecute(order) {
    var p = migratePaper(State.paper);
    if (!p) return { ok: false, reason: '请先创建模拟账户' };
    var nowMs = Date.now(), nowLocal = nowTime(), nowUtc = new Date().toISOString();
    var cfg = tradeCfg(p);
    if ((p.orders || []).some(function (x) { return x.id === order.id; })) {
      return { ok: false, reason: '该模拟订单已提交过，未重复下单', duplicate: true };
    }
    if (p.halted) return { ok: false, reason: '模拟策略已停止：' + (p.haltReason || '资金或数据异常') };
    var rec = {
      id: order.id, batchId: order.batchId || null, simulated: true, status: 'created', reason: '',
      code: order.code, name: order.name || order.code, side: order.side, qty: order.qty,
      refPrice: order.refPrice, fill: null, amt: 0, fee: 0, pnl: null,
      t: nowLocal, atMs: nowMs, createdAtUtc: nowUtc,
      config: { commission: cfg.commission, minComm: cfg.minComm, stamp: cfg.stamp, slippage: cfg.slippage, lot: cfg.lot, maxSingleRatio: cfg.maxSingleRatio, maxPositionRatio: cfg.maxPositionRatio, maxTradesPerMin: cfg.maxTradesPerMin },
      events: [{ status: 'created', t: nowLocal, utc: nowUtc }]
    };
    p.orders.push(rec); // 先占位，防止同一订单并发/重复点击
    if (order.defer) {
      // 挂单：在克隆账户上预检，不动真实资金；状态 created → pending → filled/cancelled
      var probe = JSON.parse(JSON.stringify(p));
      probe.orders = []; probe.halted = false;
      var pr = C.simExecuteOrder(probe, Object.assign({}, rec, { id: rec.id + '_probe', quote: undefined }), cfg, order.quote, { nowMs: nowMs, todayStr: todayStr() });
      if (!pr.ok) {
        rec.status = 'rejected'; rec.reason = pr.reason || '预检未通过';
        rec.events.push({ status: 'rejected', t: nowLocal, utc: nowUtc, reason: rec.reason });
        savePaper();
        return { ok: false, status: 'rejected', reason: rec.reason, rec: rec, duplicate: false };
      }
      rec.status = 'pending'; rec.reason = '挂单等待成交';
      rec.quote = { price: order.quote.price, prevClose: order.quote.prevClose, at: order.quote.at || nowMs, name: order.quote.name || rec.name };
      rec.events.push({ status: 'pending', t: nowLocal, utc: nowUtc, reason: '挂单等待成交' });
      savePaper();
      return { ok: true, status: 'pending', reason: '', rec: rec, duplicate: false };
    }
    var res = C.simExecuteOrder(p, rec, cfg, order.quote, { nowMs: nowMs, todayStr: todayStr() });
    rec.status = res.status; rec.reason = res.reason || '';
    if (res.ok) {
      rec.fill = res.fill; rec.fee = res.fee; rec.amt = res.amt; rec.pnl = res.pnl;
      rec.events.push({ status: 'filled', t: nowLocal, utc: nowUtc, fill: res.fill, fee: res.fee });
      p.trades.unshift({ t: nowLocal, code: rec.code, name: rec.name, side: rec.side, price: res.fill, qty: rec.qty, amt: res.amt, fee: res.fee, pnl: res.pnl, simulated: true, orderId: rec.id, batchId: rec.batchId });
    } else rec.events.push({ status: 'rejected', t: nowLocal, utc: nowUtc, reason: res.reason });
    var chk = C.verifyPaperConsistency(p, cfg);
    if (!chk.ok) {
      p.halted = true; p.haltReason = '资金/持仓差异：' + chk.diffs.join('；');
      rec.events.push({ status: 'halted', t: nowLocal, utc: nowUtc, reason: p.haltReason });
      recordError('资金一致性', p.haltReason);
    } else if (res.ok) {
      var ddRes = C.checkDrawdownHalt(p, cfg);
      p.peakEquity = ddRes.peak;
      if (ddRes.halt) {
        p.halted = true; p.haltReason = ddRes.reason;
        rec.events.push({ status: 'halted', t: nowLocal, utc: nowUtc, reason: p.haltReason });
        recordError('组合回撤熔断', p.haltReason);
      }
    }
    savePaper(); recordEquity();
    return { ok: res.ok, reason: res.reason, duplicate: false, rec: rec, consistency: chk };
  }
  // 模拟交易生效配置：默认 < 账户创建时记录 < 当前设置（当前设置里改的滑点/佣金/仓位立刻对后续新订单生效；initCash 不覆盖账户本金）
  function tradeCfg(p) {
    var sc = Object.assign({}, State.cfg || {}); delete sc.initCash;
    return Object.assign({}, C.DEFAULT_PAPER_CFG, p && p.cfg ? p.cfg : {}, sc);
  }
  function cfgOf(p) { return tradeCfg(p); }
  function cancelOrder(id) {
    var p = migratePaper(State.paper); if (!p) return;
    var r = C.cancelPendingOrder(p, id, { nowLocal: nowTime(), nowUtc: utcIso() });
    if (!r.ok) { toast('撤单失败：' + r.reason); return; }
    appendLog('info', '模拟撤单', '订单 ' + id + ' 已撤销');
    savePaper(); renderPaper(); toast('模拟挂单已撤单（未成交，资金未变动）');
  }
  function fillPendingOrder(id) {
    var p = migratePaper(State.paper); if (!p) return;
    if (p.halted) { toast('模拟策略已停止：' + (p.haltReason || '资金或数据异常')); return; }
    var o = (p.orders || []).filter(function (x) { return x.id === id; })[0];
    if (!o || o.status !== 'pending') { toast('只有待成交订单可以成交'); return; }
    openSheet('<div class="empty"><span class="spinner"></span> 获取最新行情并模拟成交…</div>');
    API.quotes([o.code]).then(function (m) {
      var q = m[o.code];
      if (!q || !(q.price > 0)) { closeSheet(); toast('行情无效，无法成交'); return; }
      q.code = o.code; q.at = Date.now();
      var chk = C.assertPendingFillable(p, id, cfgOf(p), q, { nowMs: Date.now() });
      if (!chk.ok) { closeSheet(); toast('成交失败：' + chk.reason); return; }
      var res = C.simExecuteOrder(p, o, cfgOf(p), q, { nowMs: Date.now(), todayStr: todayStr() });
      if (!res.ok) { closeSheet(); toast('成交失败：' + res.reason); return; }
      o.status = 'filled'; o.reason = ''; o.fill = res.fill; o.fee = res.fee; o.amt = res.amt; o.pnl = res.pnl; o.atMs = Date.now();
      o.events.push({ status: 'filled', t: nowTime(), utc: utcIso(), fill: res.fill, fee: res.fee });
      p.trades.unshift({ t: nowTime(), code: o.code, name: o.name, side: o.side, price: res.fill, qty: o.qty, amt: res.amt, fee: res.fee, pnl: res.pnl, simulated: true, orderId: o.id, batchId: o.batchId || null });
      var chk2 = C.verifyPaperConsistency(p, cfgOf(p));
      if (!chk2.ok) { p.halted = true; p.haltReason = '资金/持仓差异：' + chk2.diffs.join('；'); recordError('资金一致性', p.haltReason); }
      savePaper(); recordEquity(); closeSheet(); renderPaper();
      toast('模拟' + (o.side === 'buy' ? '买入' : '卖出') + ' ' + o.name + ' ' + o.qty + ' 股 @ ' + fmt.num(res.fill) + '（模拟成交，非真实交易）');
    }).catch(function (e) { closeSheet(); recordError('模拟挂单成交', e.message); toast('成交失败：' + e.message); });
  }
  function checkPaperOnLoad() {
    var p = migratePaper(State.paper); if (!p) return;
    var chk = C.verifyPaperConsistency(p, tradeCfg(p));
    if (!chk.ok && !p.halted) {
      p.halted = true; p.haltReason = '资金/持仓差异：' + chk.diffs.join('；');
      recordError('资金一致性', p.haltReason); savePaper();
    }
  }
  function haltPaper(reason) {
    var p = State.paper; if (!p) return;
    p.halted = true; p.haltReason = reason || '手动一键停止';
    savePaper(); renderPaper(); toast('模拟策略已停止，不再生成新模拟订单');
  }
  function resumePaper() {
    var p = migratePaper(State.paper); if (!p) return;
    var chk = C.verifyPaperConsistency(p, tradeCfg(p));
    if (!chk.ok) { toast('资金/持仓仍不一致，禁止恢复：' + chk.diffs[0]); return; }
    p.halted = false; p.haltReason = ''; savePaper(); renderPaper(); toast('对账一致，已恢复模拟策略');
  }
  function exportDiagnostics() {
    var payload = {
      version: window.Q && Q.version ? Q.version() : 'web', exportedAtUtc: new Date().toISOString(),
      config: Object.assign({}, State.cfg, State.paper ? State.paper.cfg : {}),
      net: State.net, dataStatus: State.dataStatus,
      ai: { baseUrl: State.ai.baseUrl, model: State.ai.model, apiKey: '[已隐藏]', offline: State.aiOffline || !State.ai.apiKey },
      errors: State.errors,
      paper: State.paper ? { initCash: State.paper.initCash, cash: State.paper.cash, halted: State.paper.halted, haltReason: State.paper.haltReason, orderCount: (State.paper.orders || []).length, positions: State.paper.positions, orders: State.paper.orders, trades: State.paper.trades } : null,
      consistency: State.paper ? C.verifyPaperConsistency(State.paper, Object.assign({}, State.cfg, State.paper.cfg || {})) : null,
      tests: State.testResults || [],
      logs: readLogs(100), logStats: logStats(),
      strategies: State.strategies, runlog: State.runLogs.slice(0, 50), ailog: State.aiLog.slice(0, 50),
      stability: { summary: stabilitySummary(), samples: State.stability.samples.slice(-48) }
    };
    var txt = JSON.stringify(payload, null, 2).replace(/sk-[A-Za-z0-9_\-]+/g, '[已隐藏]');
    var blob = new Blob([txt], { type: 'application/json' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = 'quantself_diag_' + todayStr() + '.json'; a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
    State.lastDiagText = txt;
    toast('诊断包已导出（密钥已隐藏）');
    return txt;
  }
  function paperTotal(p) { return p.cash + p.positions.reduce(function (a, pos) { return a + pos.qty * (pos.last || pos.cost); }, 0); }
  function recordEquity() {
    var p = State.paper; if (!p) return;
    var v = paperTotal(p), t = todayStr(), hist = p.equityHist || (p.equityHist = []);
    if (hist.length) {
      var last = hist[hist.length - 1];
      if (last.d < t) {
        // 补齐中间缺失的工作日（沿用上一日净值），曲线按交易日连续
        var cur = last.d, guard = 0;
        while (guard++ < 60) { cur = addDaysStr(cur, 1); if (cur >= t) break; if (isWeekday(new Date(cur + 'T12:00:00'))) hist.push({ d: cur, v: last.v }); }
      }
    }
    if (hist.length && hist[hist.length - 1].d === t) hist[hist.length - 1].v = v; else hist.push({ d: t, v: v });
    if (hist.length > 600) hist.splice(0, hist.length - 600);
  }
  function renderPaper() {
    var p = State.paper, h = '';
    if (!p) {
      h += '<div class="card"><h3>开始模拟盘</h3><div class="note">用虚拟资金按真实行情价模拟买卖，检验你的选股与策略。A股规则：100股一手、T+1、佣金万2.5（最低5元）、卖出印花税0.05%。</div><div class="field" style="margin-top:10px"><label>初始虚拟资金（元）</label><input id="pInit" type="number" inputmode="numeric" value="100000"></div><button class="btn gold block" onclick="App.paperInit()">创建模拟账户</button></div>';
      h += '<div class="disclaimer">模拟盘所有成交均为虚拟，不涉及真实资金与真实委托。</div>';
      $('#view').innerHTML = h; return;
    }
    var total = paperTotal(p), ret = total / p.initCash - 1;
    var hist = p.equityHist || [];
    // 今日盈亏 = Σ 持仓数量 ×（最新价 − 昨收），现金不产生盈亏
    var todayPnl = 0;
    p.positions.forEach(function (pos) { if (pos.last && pos.prevClose > 0) todayPnl += (pos.last - pos.prevClose) * pos.qty; });
    var fees = 0; p.trades.forEach(function (t) { fees += t.fee || 0; });
    var mv = total - p.cash, posPct = total > 0 ? mv / total : 0;
    h += '<div class="card"><h3>模拟账户 <small>创建于 ' + p.created + '</small></h3>';
    h += '<div class="muted small">总资产（元）</div><div style="font-size:30px;font-weight:800" class="' + cls(ret) + '">' + fmt.yuan(total) + '</div>';
    h += '<div class="row" style="margin-top:4px"><span class="' + cls(ret) + '" style="font-weight:600">' + fmt.pct(ret) + '　' + (total - p.initCash >= 0 ? '+' : '') + fmt.yuan(total - p.initCash) + '</span><span class="muted small">今日 <span class="' + cls(todayPnl) + '">' + (todayPnl >= 0 ? '+' : '') + fmt.yuan(todayPnl) + '</span>（较昨收）</span></div>';
    h += '<div class="tiny muted" style="margin-top:2px">今日盈亏按昨收算，总盈亏按建仓成本算</div>';
    h += '<div class="grid3" style="margin-top:10px"><div class="stat"><div class="k">可用现金</div><div class="v sm">' + fmt.yuan(p.cash, 0) + '</div></div><div class="stat"><div class="k">持仓市值</div><div class="v sm">' + fmt.yuan(mv, 0) + '</div></div><div class="stat"><div class="k">仓位</div><div class="v sm">' + (posPct * 100).toFixed(1) + '%</div></div></div>';
    h += '<div class="grid3" style="margin-top:8px"><div class="stat"><div class="k">已实现盈亏（卖出累计）</div><div class="v sm ' + cls(p.realized || 0) + '">' + (p.realized ? (p.realized > 0 ? '+' : '') + fmt.num(p.realized, 0) : '0') + '</div></div><div class="stat"><div class="k">累计手续费</div><div class="v sm">' + fmt.num(fees, 0) + '</div></div><div class="stat"><div class="k">成交笔数</div><div class="v sm">' + p.trades.length + '</div></div></div>';
    var chk = C.verifyPaperConsistency(p, tradeCfg(p));
    h += '<div class="note" style="margin-top:6px" id="paperConsistency">资金对账：' + (chk.ok ? '通过（订单 ' + (p.orders || []).length + ' 笔，均与持仓/现金一致）' : '异常 · ' + esc(chk.diffs.join('；'))) + '</div>';
    if (p.halted) h += '<div class="halt-bar" id="paperHaltBar">模拟策略已停止：' + esc(p.haltReason || '手动停止') + ' · 停止后不会生成新的模拟订单</div>';
    h += '<div class="row" style="margin-top:10px;flex-wrap:wrap"><button class="btn gold sm" onclick="App.openTrade(\'\',\'buy\')" ' + (p.halted ? 'disabled' : '') + '>模拟买入</button><button class="btn sm" onclick="App.refreshPaper(true)">刷新行情</button>' + (p.halted ? '<button class="btn sm blue" onclick="App.resumePaper()">对账并恢复</button>' : '<button class="btn sm red" onclick="App.haltPaper()">一键停止策略</button>') + '<button class="btn sm" onclick="App.paperConfirmReset()">重置账户</button></div></div>';
    if (hist.length >= 2) { h += '<div class="card"><h3>净值曲线 <small>' + hist.length + ' 个交易日</small></h3><canvas id="paperChart" class="chart"></canvas></div>'; }
    h += '<div class="card"><h3>持仓 <small>' + p.positions.length + ' 只</small></h3>';
    if (!p.positions.length) h += '<div class="empty">还没有持仓，去「选股」里挑一只，或者点上面「买入」</div>';
    p.positions.forEach(function (pos) {
      var px = pos.last || pos.cost, val = pos.qty * px, pnl = (px - pos.cost) * pos.qty, pnlPct = px / pos.cost - 1;
      h += '<div class="item" onclick="App.openStock(\'' + pos.code + '\')"><div class="mid"><div class="nm">' + esc(pos.name) + '</div><div class="cd">' + pos.code + ' · 持仓 ' + pos.qty + '（可卖 ' + pos.avail + '）· 成本 ' + fmt.num(pos.cost, 3) + '</div></div><div class="rt"><div class="px ' + cls(pnl) + '">' + fmt.num(px) + '</div><div class="pc ' + cls(pnl) + '">' + fmt.pct(pnlPct) + '　' + (pnl >= 0 ? '+' : '') + fmt.num(pnl, 0) + '</div></div></div>';
    });
    h += '</div>';
    var allOrders = (p.orders || []).slice().reverse();
    var pendingCnt = allOrders.filter(function (o) { return o.status === 'pending'; }).length;
    h += '<div class="card"><h3>模拟订单记录 <small>' + allOrders.length + ' 笔 · 待成交 ' + pendingCnt + '</small></h3>';
    if (!allOrders.length) h += '<div class="empty">还没有模拟订单</div>';
    else {
      var stMap = { pending: '待成交', filled: '已成交', cancelled: '已撤单', rejected: '已拒绝', halted: '已停止', created: '已创建' };
      h += '<div class="list">';
      allOrders.slice(0, 12).forEach(function (o) {
        h += '<div class="item" data-oid="' + esc(o.id) + '" style="padding:7px 2px"><div class="mid"><div class="sm"><span class="tag gold">模拟</span> <b class="' + (o.side === 'buy' ? 'up' : 'down') + '">' + (o.side === 'buy' ? '买入' : '卖出') + '</b> ' + esc(o.name) + ' ' + o.qty + ' 股 <span class="tag">' + (stMap[o.status] || o.status) + '</span> <span class="cd">' + esc(o.t || '') + '</span></div><div class="cd">成交价 ' + (o.fill != null ? fmt.num(o.fill, 3) : '--') + ' · 费用 ' + fmt.num(o.fee || 0) + (o.reason ? ' · ' + esc(o.reason) : '') + '</div></div>';
        if (o.status === 'pending') h += '<div class="row"><button class="btn sm" onclick="App.fillPendingOrder(\'' + o.id + '\')">成交</button><button class="btn sm red" onclick="App.cancelOrder(\'' + o.id + '\')">撤单</button></div>';
        h += '</div>';
      });
      h += '</div>';
    }
    h += '</div>';
    h += '<div class="card"><h3>成交记录 <small>' + p.trades.length + ' 笔</small></h3>';
    if (!p.trades.length) h += '<div class="empty">暂无成交</div>';
    else {
      h += '<div class="list">';
      p.trades.slice(0, 30).forEach(function (t) {
        h += '<div class="item" style="padding:7px 2px"><div class="mid"><div class="sm"><span class="tag gold">模拟</span> <b class="' + (t.side === 'buy' ? 'up' : 'down') + '">' + (t.side === 'buy' ? '模拟买入' : '模拟卖出') + '</b> ' + esc(t.name) + ' <span class="cd">' + esc(t.t) + '</span></div><div class="cd">' + fmt.num(t.price, 3) + ' × ' + t.qty + '　金额 ' + fmt.yuan(t.amt) + '　费用 ' + fmt.num(t.fee) + (t.pnl != null ? '　已实现盈亏 <span class="' + cls(t.pnl) + '">' + (t.pnl >= 0 ? '+' : '') + fmt.num(t.pnl) + '</span>' : '') + (t.orderId ? '　订单 ' + esc(t.orderId.slice(0, 18)) : '') + '</div></div></div>';
      });
      h += '</div>';
    }
    h += '</div>';
    h += '<div class="disclaimer">模拟盘按最新行情价成交（真实市场未必能以此价成交），仅用于训练与验证；不构成投资建议。</div>';
    $('#view').innerHTML = h;
    var cv = $('#paperChart');
    if (cv && hist.length >= 2) drawLines(cv, [{ values: hist.map(function (x) { return x.v; }), color: '#ffb648', fill: true }], { labels: hist.map(function (x) { return x.d; }) });
  }
  function paperInit() {
    var v = Number(($('#pInit').value || '').replace(/[^\d.]/g, '')); if (!(v >= 1000)) { toast('初始资金至少 1000 元'); return; }
    var cfg = Object.assign({}, State.cfg, { initCash: v });
    State.paper = { created: todayStr(), createdAtUtc: new Date().toISOString(), initCash: v, cash: v, peakEquity: v, positions: [], trades: [], orders: [], cfg: cfg, equityHist: [{ d: todayStr(), v: v }], realized: 0, halted: false, haltReason: '' };
    savePaper(); renderPaper(); toast('模拟账户已创建：' + fmt.yuan(v, 0) + ' 元（模拟资金）');
  }
  function paperConfirmReset() {
    openSheet('<h2>重置模拟账户</h2><div class="note">会清空当前持仓与全部成交记录，重新开始。</div><div class="row" style="margin-top:14px"><button class="btn block" onclick="App.closeSheet()">取消</button><button class="btn red block" onclick="App.paperReset()">确认重置</button></div>');
  }
  function paperReset() { State.paper = null; savePaper(); closeSheet(); renderPaper(); toast('已重置'); }
  function refreshPaper(manual) {
    var p = State.paper; if (!p) return Promise.resolve();
    var codes = p.positions.map(function (x) { return x.code; });
    if (!codes.length) { recordEquity(); if (manual) { savePaper(); renderPaper(); toast('已刷新'); } return Promise.resolve(); }
    return API.quotes(codes).then(function (m) {
      Object.assign(State.quotes, m);
      p.positions.forEach(function (pos) { var q = m[pos.code]; if (q && q.price > 0) { pos.last = q.price; pos.lastPct = q.pct; pos.prevClose = q.prevClose; pos.lastAt = nowTime(); } });
      recordEquity(); savePaper(); if (State.tab === 'paper') renderPaper(); if (manual) toast('行情已刷新');
    }).catch(function (e) { if (manual) toast('刷新失败：' + e.message); });
  }
  function openTrade(code, side, posCode) {
    var p = State.paper;
    if (!p) { toast('请先创建模拟账户'); return; }
    if (p.halted) { toast('模拟策略已停止：' + (p.haltReason || '资金或数据异常')); return; }
    if (side === 'sell' && !p.positions.length) { toast('没有持仓可卖'); return; }
    if (!code && side === 'sell') code = p.positions[0].code;
    var orderId = newOrderId();
    State.trade = { code: code || '', side: side, quote: null, qty: 0, orderId: orderId, submitting: false };
    if (code) loadTradeQuote(code); else renderTradeSheet();
  }
  function loadTradeQuote(code) {
    openSheet('<div class="empty"><span class="spinner"></span> 获取 ' + code + ' 行情…</div>');
    API.quotes([code]).then(function (m) {
      var q = m[code];
      if (!q || !(q.price > 0)) { openSheet('<h2>没有找到行情</h2><div class="muted">请检查代码是否正确（6位数字）</div><div style="margin-top:10px"><button class="btn" onclick="App.closeSheet()">关闭</button></div>'); return; }
      q.code = code; q.at = Date.now();
      State.trade.quote = q; State.trade.code = code; State.trade.qty = 0;
      renderTradeSheet();
    }).catch(function (e) { recordError('模拟交易行情', e.message); openSheet('<h2>行情失败</h2><div class="muted">' + esc(e.message) + '</div>'); });
  }
  function renderTradeSheet() {
    var p = State.paper, t = State.trade; if (!t) return;
    var side = t.side, isBuy = side === 'buy', q = t.quote;
    var isOpen = marketOpenNow();
    var pos = isBuy ? null : p.positions.filter(function (x) { return x.code === t.code; })[0];
    var h = '<h2><span>' + (isBuy ? '模拟买入' : '模拟卖出') + '</span><button class="icon-btn" onclick="App.closeSheet()">✕</button></h2>';
    if (!t.code) {
      h += '<div class="field"><label>股票/ETF 代码</label><input id="tCode" type="number" inputmode="numeric" placeholder="6位代码，如 600519" value=""></div><button class="btn gold block" onclick="App.lookupTrade()">查询行情</button>';
      openSheet(h); return;
    }
    h += '<div class="row between"><div><div style="font-size:17px;font-weight:700">' + esc(q.name) + ' <span class="muted small">' + t.code + '</span></div><div class="muted small">' + (isOpen ? '现价' : '最新价（非交易时段）') + ' <span class="' + cls(q.pct) + '" style="font-size:18px;font-weight:700">' + fmt.num(q.price) + '</span> <span class="' + cls(q.pct) + '">' + fmt.pctRaw(q.pct) + '</span></div></div><button class="btn sm" onclick="App.relookupTrade()">换代码</button></div>';
    if (pos) h += '<div class="note" style="margin-top:6px">当前持仓 ' + pos.qty + ' 股，可卖 ' + pos.avail + ' 股，成本 ' + fmt.num(pos.cost, 3) + '</div>';
    else if (!isBuy) h += '<div class="note" style="margin-top:6px">你当前没有这只股票的持仓。</div>';
    h += '<div class="field" style="margin-top:10px"><label>数量（股，100 的整数倍）</label><input id="tQty" type="number" inputmode="numeric" placeholder="如 100" oninput="App.tradeQtyInput(this.value)"></div>';
    h += '<div class="chips" style="margin-bottom:10px"><button class="chip" onclick="App.tradeQuick(0.25)">1/4</button><button class="chip" onclick="App.tradeQuick(0.33)">1/3</button><button class="chip" onclick="App.tradeQuick(0.5)">1/2</button><button class="chip" onclick="App.tradeQuick(1)">全部</button></div>';
    h += '<div class="note" id="tEst">输入数量后显示预估金额与费用</div>';
    var cfg = tradeCfg(p);
    h += '<div class="note" style="color:#c9a227;margin-top:4px">' + (isOpen ? '交易时段内按最新价模拟成交' : '非交易时段按最近收盘价模拟成交') + ' · 滑点 ' + (cfg.slippage * 100).toFixed(2) + '% · 单笔≤' + Math.round(cfg.maxSingleRatio * 100) + '% · 仓位≤' + Math.round(cfg.maxPositionRatio * 100) + '% · 每分钟≤' + cfg.maxTradesPerMin + ' 笔 · 全部为模拟成交，非真实交易</div>';
    h += '<div class="row" style="margin-top:12px"><button class="btn block" onclick="App.closeSheet()">取消</button><button class="btn block" id="btnDeferTrade" ' + (t.submitting ? 'disabled' : '') + ' onclick="App.deferTrade()">模拟挂单</button><button class="btn ' + (isBuy ? 'red' : 'green') + ' block" id="btnConfirmTrade" ' + (t.submitting ? 'disabled' : '') + ' onclick="App.confirmTrade()">' + (t.submitting ? '提交中…' : (isBuy ? '确认模拟买入' : '确认模拟卖出')) + '</button></div>';
    openSheet(h);
    if (t.qty) { var el = $('#tQty'); if (el) el.value = t.qty; updateTradeEst(); }
  }
  function lookupTrade() { var c = ($('#tCode').value || '').trim(); if (!/^\d{6}$/.test(c)) { toast('请输入6位代码'); return; } State.trade.code = c; loadTradeQuote(c); }
  function relookupTrade() { State.trade = { code: '', side: State.trade.side, quote: null, qty: 0 }; renderTradeSheet(); }
  function newOrderId() { return 'ord_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8); }
  function maxQty() {
    var p = State.paper, t = State.trade, q = t.quote; if (!q || !p) return 0;
    var cfg = tradeCfg(p);
    if (t.side === 'buy') {
      var fill = C.fillPrice(q.price, 'buy', cfg);
      var qty = Math.floor((p.cash || 0) / Math.max(0.01, fill * (1 + cfg.commission)) / cfg.lot) * cfg.lot;
      // 用含最低佣金的真实费用回退，保证「全部」不会因费用被拒
      while (qty > 0 && qty * fill + C.feeOf(qty * fill, 'buy', cfg, C.isFundCode(t.code)) > p.cash + 1e-9) qty -= cfg.lot;
      return Math.max(0, qty);
    }
    var pos = p.positions.filter(function (x) { return x.code === t.code; })[0]; return pos ? Math.floor(pos.avail / cfg.lot) * cfg.lot : 0;
  }
  function tradeQtyInput(v) { State.trade.qty = Math.floor((Number(v) || 0) / 100) * 100; updateTradeEst(); }
  function tradeQuick(f) { var mq = maxQty(); var q = Math.floor(mq * f / 100) * 100; State.trade.qty = q; var el = $('#tQty'); if (el) el.value = q; updateTradeEst(); }
  function updateTradeEst() {
    var t = State.trade, q = t && t.quote, el = $('#tEst'); if (!el || !q) return;
    var p = State.paper || {}, cfg = tradeCfg(p);
    var qty = t.qty || 0;
    if (!qty) { el.textContent = '最多可' + (t.side === 'buy' ? '买' : '卖') + ' ' + maxQty() + ' 股'; return; }
    var fill = C.fillPrice(q.price, t.side, cfg), amt = qty * fill, fee = C.feeOf(amt, t.side, cfg, C.isFundCode(t.code));
    el.innerHTML = '预估成交价 <b>' + fmt.num(fill, 3) + '</b>（含滑点 ' + (cfg.slippage * 100).toFixed(2) + '%）　金额 ' + fmt.yuan(amt) + ' 元　费用 ' + fmt.yuan(fee) + ' 元　' + (t.side === 'buy' ? '合计需 ' + fmt.yuan(amt + fee) + ' 元（可用 ' + fmt.yuan(p.cash || 0) + '）' : '预计到账 ' + fmt.yuan(amt - fee) + ' 元');
  }
  function confirmTrade() {
    var p = State.paper, t = State.trade; if (!p || !t || !t.quote) return;
    if (t.submitting) { toast('该模拟订单提交中，请勿重复点击'); return; }
    var q = t.quote, qty = Math.floor((Number(($('#tQty') || {}).value) || t.qty || 0) / 100) * 100;
    if (!(qty >= 100)) { toast('数量至少 100 股'); return; }
    if (t.lastFailAt && Date.now() - t.lastFailAt < 2000 && t.lastFailQty === qty && t.lastFailSide === t.side) { toast('该模拟订单刚提交过（已拒绝），未重复下单；修改数量后可重试'); return; }
    t.submitting = true;
    var btn = $('#btnConfirmTrade'); if (btn) { btn.disabled = true; btn.textContent = '提交中…'; }
    try {
      var r = paperExecute({ id: t.orderId, code: t.code, name: q.name, side: t.side, qty: qty, refPrice: q.price, quote: q });
      if (!r.ok) {
        t.submitting = false; if (btn) { btn.disabled = false; btn.textContent = t.side === 'buy' ? '确认模拟买入' : '确认模拟卖出'; }
        if (!r.duplicate) { t.lastFailAt = Date.now(); t.lastFailQty = qty; t.lastFailSide = t.side; t.orderId = newOrderId(); }
        toast('模拟' + (t.side === 'buy' ? '买入' : '卖出') + '失败：' + r.reason);
        return;
      }
      closeSheet(); renderPaper();
      toast('模拟' + (t.side === 'buy' ? '买入' : '卖出') + ' ' + q.name + ' ' + qty + ' 股 @ ' + fmt.num(r.rec.fill) + '（模拟成交，非真实交易）');
    } catch (e) {
      t.submitting = false; if (btn) { btn.disabled = false; btn.textContent = t.side === 'buy' ? '确认模拟买入' : '确认模拟卖出'; }
      recordError('模拟下单', e.message); toast('模拟下单异常：' + e.message);
    }
  }
  function deferTrade() {
    var p = State.paper, t = State.trade; if (!p || !t || !t.quote) return;
    if (t.submitting) { toast('该模拟订单提交中，请勿重复点击'); return; }
    var q = t.quote, qty = Math.floor((Number(($('#tQty') || {}).value) || t.qty || 0) / 100) * 100;
    if (!(qty >= 100)) { toast('数量至少 100 股'); return; }
    if (t.lastFailAt && Date.now() - t.lastFailAt < 2000 && t.lastFailQty === qty && t.lastFailSide === t.side) { toast('该模拟订单刚提交过（已拒绝），未重复下单；修改数量后可重试'); return; }
    t.submitting = true;
    var btn = $('#btnDeferTrade'); if (btn) { btn.disabled = true; btn.textContent = '提交中…'; }
    try {
      var r = paperExecute({ id: t.orderId + '_p', code: t.code, name: q.name, side: t.side, qty: qty, refPrice: q.price, quote: q, defer: true });
      if (!r.ok) {
        t.submitting = false; if (btn) { btn.disabled = false; btn.textContent = '模拟挂单'; }
        if (!r.duplicate) { t.lastFailAt = Date.now(); t.lastFailQty = qty; t.lastFailSide = t.side; t.orderId = newOrderId(); }
        toast('模拟挂单失败：' + r.reason); return;
      }
      closeSheet(); renderPaper();
      toast('模拟挂单已创建（待成交），可在模拟盘撤单或按现价模拟成交');
    } catch (e) {
      t.submitting = false; if (btn) { btn.disabled = false; btn.textContent = '模拟挂单'; }
      recordError('模拟挂单', e.message); toast('模拟挂单异常：' + e.message);
    }
  }

  /* ---------------- 页面：AI ---------------- */
  function aiEndpoint() {
    var b = (State.ai.baseUrl || '').trim().replace(/\/+$/, '');
    if (/\/chat\/completions$/.test(b)) return b;
    if (/\/v\d+$/.test(b)) return b + '/chat/completions'; // https://api.deepseek.com/v1 → /v1/chat/completions
    return b + '/v1/chat/completions';
  }
  function buildContext() {
    var parts = [], d = new Date();
    parts.push('【当前时间】' + d.toLocaleString('zh-CN'));
    if (State.indices && State.indices.length) parts.push('【大盘指数】' + State.indices.map(function (q) { return q.name + ' ' + fmt.num(q.price) + '（' + fmt.pctRaw(q.pct) + '）'; }).join('；'));
    if (State.snap) {
      var up = 0, dn = 0, amt = 0; State.snap.forEach(function (r) { if (r.pct > 0) up++; else if (r.pct < 0) dn++; if (r.amount) amt += r.amount; });
      parts.push('【市场宽度】上涨 ' + up + ' 家 / 下跌 ' + dn + ' 家，两市成交 ' + fmt.money(amt));
    }
    if (State.sel.result) parts.push('【今日选股：' + State.sel.result.presetName + ' Top ' + Math.min(10, State.sel.result.list.length) + '】\n' + State.sel.result.list.slice(0, 10).map(function (x, i) { return (i + 1) + '. ' + x.name + '(' + x.code + ') 评分' + x.score.toFixed(2) + ' 现价' + fmt.num(x.price) + ' 今日' + fmt.pctRaw(x.pct) + ' 60日' + fmt.pctRaw(x.mom60, 1) + ' 主力净占比' + (x.mainRatio != null ? fmt.pctRaw(x.mainRatio, 1) : '--') + ' PE' + fmt.num(x.pe, 1) + ' PB' + fmt.num(x.pb, 2) + ' 行业' + (x.industry || '--'); }).join('\n'));
    if (State.paper) {
      var p = State.paper, total = paperTotal(p);
      parts.push('【模拟盘】初始资金 ' + fmt.yuan(p.initCash, 0) + '，总资产 ' + fmt.yuan(total) + '，收益率 ' + fmt.pct(total / p.initCash - 1) + '，可用现金 ' + fmt.yuan(p.cash) + '，持仓 ' + (p.positions.length ? p.positions.map(function (x) { return x.name + '(' + x.code + ') ' + x.qty + '股 成本' + fmt.num(x.cost, 3) + ' 现价' + fmt.num(x.last || x.cost) + ' 浮盈' + fmt.pct((x.last || x.cost) / x.cost - 1); }).join('；') : '无') + '，已成交 ' + p.trades.length + ' 笔');
    }
    if (State.strat.mode === 'single' && State.strat.run && State.strat.run.metrics) {
      var r = State.strat.run, m = r.metrics;
      parts.push('【最近回测：' + State.strat.name + '(' + r.code + ') ' + C.STRATS[State.strat.key].name + ' ' + JSON.stringify(State.strat.params[State.strat.key]) + '】区间 ' + m.startDate + '~' + m.endDate + '：总收益 ' + fmt.pct(m.totalReturn, 1) + '，年化 ' + fmt.pct(m.cagr, 1) + '，最大回撤 ' + fmt.pct(m.mdd, 1) + '，夏普 ' + fmt.num(m.sharpe) + '，交易 ' + m.trades + ' 次，胜率 ' + (m.winRate * 100).toFixed(0) + '%，买入持有 ' + fmt.pct(m.benchReturn, 1));
    }
    if (State.strat.mode === 'rot' && State.strat.rotRun && State.strat.rotRun.metrics) {
      var rr = State.strat.rotRun, rm = rr.metrics;
      parts.push('【最近轮动回测】参数 ' + JSON.stringify(State.strat.rotParams) + '，区间 ' + rm.startDate + '~' + rm.endDate + '：总收益 ' + fmt.pct(rm.totalReturn, 1) + '，年化 ' + fmt.pct(rm.cagr, 1) + '，最大回撤 ' + fmt.pct(rm.mdd, 1) + '，夏普 ' + fmt.num(rm.sharpe) + '，成交 ' + rr.trades.length + ' 笔，期末持仓 ' + (rr.open || []).map(function (o) { return o.name; }).join('、') + '；基准 ' + fmt.pct(rm.benchReturn, 1));
    }
    if (State.lastStock) { var ls = State.lastStock; parts.push('【刚刚查看的个股】' + ls.name + '(' + ls.code + ') 现价 ' + fmt.num(ls.price) + ' 今日' + fmt.pctRaw(ls.pct) + ' 60日' + fmt.pctRaw(ls.mom60, 1) + ' MA5 ' + fmt.num(ls.ma5) + ' MA20 ' + fmt.num(ls.ma20) + ' MA60 ' + fmt.num(ls.ma60) + ' PE ' + fmt.num(ls.pe, 1) + ' PB ' + fmt.num(ls.pb, 2) + (ls.recent ? '；近20日收盘（自 ' + ls.recentFrom + '）：' + ls.recent.map(function (v) { return fmt.num(v, 2); }).join(' → ') : '')); }
    return parts.join('\n');
  }
  function newAiSession() {
    var r = '';
    try { if (window.crypto && window.crypto.randomUUID) r = window.crypto.randomUUID().replace(/-/g, '').slice(0, 24); } catch (e) { r = ''; }
    if (!r) r = Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
    return r;
  }
  function aiHeaders(ai) {
    var h = { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + ai.apiKey };
    // 仅 OpenCode 系中转需要会话头（总控确认 amr-link 中转不需要，带上反而可能干扰）
    if (/opencode\.ai/.test(ai.baseUrl || '')) { if (!ai.session) ai.session = newAiSession(); h['x-opencode-session'] = ai.session; }
    return h;
  }
  function pushAiLog(rec) {
    var e = Object.assign({ atUtc: utcIso(), atLocal: nowTime() }, rec);
    State.aiLog.unshift(e);
    if (State.aiLog.length > 100) State.aiLog.length = 100;
    store.set('ailog', State.aiLog);
  }
  function aiTimeoutAfter(ms) {
    return new Promise(function (_, rej) { setTimeout(function () { rej(new Error('AI 请求超时（' + ms + 'ms）')); }, ms); });
  }
  function aiRequestOnce(msgs) {
    var ai = State.ai, ms = State.aiCfg.timeoutMs || 20000, t0 = Date.now();
    var body = JSON.stringify({ model: ai.model, messages: msgs, temperature: Number(ai.temp) || 0.4, stream: false });
    // 真机桥接耗时：httpPostTimeout 由 Java 侧设置连接/读取超时；桥接为同步调用时再按耗时兜底判定超时
    return Promise.race([httpPost(aiEndpoint(), aiHeaders(ai), body, ms).then(function (t) {
      if (Date.now() - t0 > ms) throw new Error('AI 请求超时（' + ms + 'ms）');
      return t;
    }), aiTimeoutAfter(ms)]);
  }
  // AI 统一入口：缓存（不重复扣费/不重复记录）/ 限流 / 超时 / 重试 / 失败降级 / 每次输出留痕
  function callAI(msgs, opts) {
    var ai = State.ai, oc = opts || {}, t0 = Date.now();
    var key = C.aiCacheKey(ai.model, msgs), cache = State.aiCache[key];
    if (!oc.noCache && cache && Date.now() - cache.at < (State.aiCfg.cacheTtlMs || 600000)) {
      pushAiLog({ model: ai.model, baseUrl: ai.baseUrl, input: msgs, raw: '(cache)', parsed: String(cache.content).slice(0, 500), ms: 0, cached: true, ok: true });
      State.aiOffline = false;
      return Promise.resolve(cache.content);
    }
    var lim = C.aiLimiterCheck(State.aiCalls, Date.now(), State.aiCfg);
    if (!lim.ok) {
      pushAiLog({ model: ai.model, baseUrl: ai.baseUrl, input: msgs, raw: '', parsed: lim.reason, ms: 0, ok: false, error: lim.reason });
      return Promise.reject(new Error(lim.reason));
    }
    State.aiCalls = lim.times;
    var maxRetries = State.aiCfg.retries == null ? 1 : State.aiCfg.retries, attempt = 0;
    function run() {
      return aiRequestOnce(msgs).then(function (t) {
        var parsed;
        try { parsed = JSON.parse(t); } catch (e) { throw { msg: '返回异常：' + String(t).slice(0, 120), raw: t }; }
        if (parsed.__err) throw { msg: parsed.__err + (parsed.__body ? ' ' + parsed.__body : ''), raw: t };
        if (parsed.error) throw { msg: parsed.error.message || JSON.stringify(parsed.error), raw: t };
        var c = parsed.choices && parsed.choices[0] && parsed.choices[0].message && parsed.choices[0].message.content;
        if (!c) throw { msg: '模型未返回内容', raw: t };
        State.aiCache[key] = { at: Date.now(), content: c };
        State.aiOffline = false;
        pushAiLog({ model: ai.model, baseUrl: ai.baseUrl, input: msgs, raw: String(t).slice(0, 2000), parsed: String(c).slice(0, 500), ms: Date.now() - t0, attempt: attempt + 1, ok: true });
        return c;
      }).catch(function (e) {
        var msg = e && e.msg ? e.msg : (e && e.message ? e.message : String(e));
        if (C.shouldRetryAi(msg, attempt, maxRetries)) { attempt++; return run(); }
        State.aiOffline = true;
        pushAiLog({ model: ai.model, baseUrl: ai.baseUrl, input: msgs, raw: e && e.raw ? String(e.raw).slice(0, 1000) : '', parsed: '', ms: Date.now() - t0, attempt: attempt + 1, ok: false, error: msg });
        recordError('AI 接口', msg);
        throw new Error(msg);
      });
    }
    return run();
  }
  function renderAI() {
    var ai = State.ai, h = '';
    if (!ai.apiKey) {
      h += '<div class="card"><h3>配置模型 API</h3><div class="note">填入你自己的 OpenAI 兼容接口。默认 DeepSeek：地址 https://api.deepseek.com ，模型 deepseek-chat。Key 只保存在本机。</div>';
      h += '<div class="field" style="margin-top:8px"><label>接口地址 Base URL</label><input id="aiBase" value="' + esc(ai.baseUrl) + '" placeholder="https://api.deepseek.com"></div>';
      h += '<div class="field"><label>模型名</label><input id="aiModel" value="' + esc(ai.model) + '" placeholder="deepseek-chat"></div>';
      h += '<div class="field"><label>API Key</label><input id="aiKey" type="password" value="' + esc(ai.apiKey) + '" placeholder="sk-..."></div>';
      h += '<button class="btn gold block" onclick="App.saveAI()">保存并开始</button><button class="btn block" style="margin-top:8px" onclick="App.testAI()">测试连接</button>';
      h += '<div class="note" style="margin-top:8px">DeepSeek：地址填 https://api.deepseek.com 或 https://api.deepseek.com/v1 都行，模型 deepseek-chat。地址与 Key 只存在这台手机本地，不会进代码库。没有 Key 也可以只用行情/选股/回测/模拟盘。</div></div>';
    } else {
      h += '<div class="card" style="padding:8px 12px"><div class="row between"><span class="small muted">模型：' + esc(ai.model) + (ai.builtin ? '（内置）' : '') + ' · ' + esc(ai.baseUrl.replace(/^https?:\/\//, '')) + '</span><span><button class="btn sm" onclick="App.openSettings()">修改</button> <button class="btn sm" onclick="App.clearChat()">清空</button></span></div></div>';
      h += '<div class="card" id="chatBox">';
      if (!State.chat.length) h += '<div class="note">问它任何关于选股、策略、模拟盘的问题。每次提问会自动附上 App 里最新的行情、选股名单、回测与模拟盘数据。</div>';
      State.chat.forEach(function (m) { h += '<div class="msg ' + m.role + '"><div class="bub">' + (m.role === 'assistant' ? mdLite(m.content) : esc(m.content)) + '</div></div>'; });
      if (State.aiBusy) h += '<div class="msg assistant"><div class="bub" id="streamBub">' + (State.aiStream ? mdLite(State.aiStream) : '<span class="spinner"></span> 模型思考中…') + '</div></div>';
      h += '</div>';
      h += '<div class="chips" style="margin-bottom:8px">';
      var quick = [['解读今日选股', '请解读今日选股名单：哪些值得重点跟踪，逻辑是什么，风险在哪？'], ['诊断模拟盘', '请诊断我的模拟盘：持仓结构、集中度、盈亏与纪律上有什么问题，下一步怎么改进？'], ['今天大盘怎么样', '请概括今天A股大盘和情绪面的情况，并说明对我策略的含义。'], ['怎么改进策略', '结合我最近的回测数据，说说这个策略的优点、隐患和可以检验的改进方向。']];
      quick.forEach(function (q) { h += '<button class="chip" onclick="App.aiAsk(\'' + q[1] + '\')">' + q[0] + '</button>'; });
      h += '</div>';
      h += '<div class="chatbar"><textarea id="aiInput" rows="1" placeholder="输入问题…" oninput="App.aiInput(this)"></textarea><button class="btn gold" onclick="App.aiSend()">发送</button></div>';
    }
    h += '<div class="disclaimer">AI 回复由大模型生成，可能有错误或过时信息，不等于投资建议；请把它当研究助手，不要当交易信号。</div>';
    $('#view').innerHTML = h;
    scrollChat();
  }
  function scrollChat() { var b = $('#chatBox'); if (b && State.tab === 'ai') { var m = $('#view'); if (m) window.scrollTo(0, document.body.scrollHeight); } }
  function saveAI() {
    var base = ($('#aiBase').value || '').trim(), model = ($('#aiModel').value || '').trim(), key = ($('#aiKey').value || '').trim();
    if (!base || !model || !key) { toast('三项都要填'); return; }
    State.ai.baseUrl = base; State.ai.model = model; State.ai.apiKey = key; store.set('ai', State.ai);
    toast('已保存'); renderAI();
  }
  function clearChat() { State.chat = []; store.set('chat', State.chat); renderAI(); }
  function finishStream(err) {
    if (!State.aiBusy) return; // 防止 done/error 双重回调重复生成记录
    if (State.aiStreamTimer) { clearTimeout(State.aiStreamTimer); State.aiStreamTimer = null; }
    var content = State.aiStream || '';
    State.aiBusy = false; State.aiStream = ''; State.aiErr = '';
    if (err && !content) content = '请求失败：' + err + '\n\n请检查 API 地址、Key、模型名与网络。';
    else if (err) content = content + '\n\n（中断：' + err + '）';
    if (content) { State.chat.push({ role: 'assistant', content: content, t: Date.now(), atUtc: utcIso(), err: err ? true : undefined }); store.set('chat', State.chat); }
    pushAiLog({ model: State.ai.model, baseUrl: State.ai.baseUrl, input: State.aiLastInput || [], raw: String(content).slice(0, 1000), parsed: String(content).slice(0, 500), ms: Date.now() - (State.aiT0 || Date.now()), ok: !err, error: err || '', stream: true });
    if (State.tab === 'ai') renderAI();
  }
  function sendAI(text) {
    text = String(text || '').trim(); if (!text || State.aiBusy) return;
    if (!State.ai.apiKey) { toast('请先配置模型 API'); return; }
    State.chat.push({ role: 'user', content: text, t: Date.now() });
    if (State.chat.length > 60) State.chat = State.chat.slice(-60);
    State.aiBusy = true; State.aiStream = ''; State.aiT0 = Date.now(); store.set('chat', State.chat);
    State.chat[State.chat.length - 1].atUtc = utcIso();
    if (State.tab === 'ai') renderAI(); else { State.tab = 'ai'; renderTab(); }
    var msgs = [{ role: 'system', content: SYS_PROMPT + '\n\n以下是 App 里此刻的真实数据快照（只可据此分析，不要编造）：\n' + buildContext() }];
    State.chat.slice(-8).forEach(function (m) { if (m.role === 'user' || m.role === 'assistant') msgs.push({ role: m.role, content: m.content }); });
    State.aiLastInput = msgs;
    var ai = State.ai, headers = aiHeaders(ai);
    if (window.Q && window.Q.httpPostStream) {
      // 安卓桥接流式输出（SSE）：模型吐一个字，页面更新一次
      State.aiStreamTimer = setTimeout(function () { State.aiOffline = true; recordError('AI 流式', '请求超时'); finishStream('超时'); }, State.aiCfg.timeoutMs || 20000);
      window.__aiDelta = function (txt) {
        if (!State.aiBusy) return;
        State.aiStream += txt;
        var el = document.querySelector('#streamBub');
        if (el) { el.innerHTML = mdLite(State.aiStream); if (State.tab === 'ai') window.scrollTo(0, document.body.scrollHeight); }
      };
      window.__aiDone = function () { State.aiOffline = false; finishStream(null); };
      window.__aiError = function (msg) { State.aiOffline = true; recordError('AI 流式', msg); finishStream(msg || '请求失败'); };
      try { Q.httpPostStream(aiEndpoint(), JSON.stringify(headers), JSON.stringify({ model: ai.model, messages: msgs, temperature: Number(ai.temp) || 0.4, stream: true })); }
      catch (e) { finishStream(e.message); }
      return;
    }
    callAI(msgs).then(function (reply) {
      if (State.aiStreamTimer) { clearTimeout(State.aiStreamTimer); State.aiStreamTimer = null; }
      State.aiBusy = false; State.aiStream = ''; State.chat.push({ role: 'assistant', content: reply, t: Date.now(), atUtc: utcIso() }); store.set('chat', State.chat);
      if (State.tab === 'ai') renderAI();
    }).catch(function (e) {
      State.aiOffline = true;
      State.aiBusy = false; State.aiStream = ''; State.chat.push({ role: 'assistant', content: '请求失败：' + e.message + '\n\n请检查 API 地址、Key、模型名与网络。', t: Date.now(), err: true, atUtc: utcIso() }); store.set('chat', State.chat);
      if (State.tab === 'ai') renderAI();
    });
  }
  function testAI() {
    var base = ($('#aiBase') || {}).value, model = ($('#aiModel') || {}).value, key = ($('#aiKey') || {}).value;
    if (!base || !model || !key) { toast('三项都要填'); return; }
    var old = State.ai; State.ai = Object.assign({}, old, { baseUrl: base.trim(), model: model.trim(), apiKey: key.trim() });
    toast('正在测试连接…');
    callAI([{ role: 'user', content: '只回复两个字：正常' }], { noCache: true }).then(function (r) { toast('连接成功：' + String(r).slice(0, 20)); })
      .catch(function (e) { State.ai = old; toast('连接失败：' + e.message + '（未保存，原配置保持不变）'); });
  }
  function aiAsk(text) { closeSheet(); State.tab = 'ai'; renderTab(); sendAI(text); }
  function aiPick() {
    if (!State.sel.result) { toast('还没有选股结果：请先在「选股」里点一次「开始选股」'); return; }
    var r = State.sel.result;
    var list = r.list.slice(0, 10).map(function (x, i) { return (i + 1) + '. ' + x.name + '(' + x.code + ') 评分' + x.score.toFixed(2) + ' 60日' + fmt.pctRaw(x.mom60, 1) + ' 主力净占比' + (x.mainRatio != null ? fmt.pctRaw(x.mainRatio, 1) : '--') + ' PE' + fmt.num(x.pe, 1) + ' 行业' + (x.industry || '--'); }).join('\n');
    aiAsk('这是今天「' + r.presetName + '」策略选出的前 10 只（全市场 ' + (State.snap ? State.snap.length : '--') + ' 只中筛出 ' + r.poolSize + ' 只候选）：\n' + list + '\n\n请解读：1) 这批股票体现什么风格、是否拥挤；2) 其中哪 3 只值得重点跟踪及理由；3) 最大风险与需要补充验证的数据。');
  }
  function aiStrat() {
    var r = State.strat.run; if (!r || !r.metrics) { toast('还没有回测结果：请先点一次「运行回测」'); return; }
    var m = r.metrics;
    aiAsk('我刚回测了 ' + r.code + '（' + State.strat.name + '）用「' + C.STRATS[State.strat.key].name + '」策略，参数 ' + JSON.stringify(State.strat.params[State.strat.key]) + '。结果：总收益 ' + fmt.pct(m.totalReturn, 1) + '，年化 ' + fmt.pct(m.cagr, 1) + '，最大回撤 ' + fmt.pct(m.mdd, 1) + '，夏普 ' + fmt.num(m.sharpe) + '，交易 ' + m.trades + ' 次，胜率 ' + (m.winRate * 100).toFixed(0) + '%，盈亏比 ' + fmt.num(m.profitFactor) + '，同期买入持有 ' + fmt.pct(m.benchReturn, 1) + '。请点评：这个结果可信吗？有没有过拟合迹象？如果放进模拟盘跟单，需要注意什么？');
  }
  function aiRot() {
    var rr = State.strat.rotRun; if (!rr || !rr.metrics) { toast('还没有轮动回测结果：请先点一次「运行轮动回测」'); return; }
    var m = rr.metrics;
    aiAsk('我刚回测了 ETF 动量轮动策略（池子：' + rr.names.join('、') + '；参数 ' + JSON.stringify(State.strat.rotParams) + '）。结果：总收益 ' + fmt.pct(m.totalReturn, 1) + '，年化 ' + fmt.pct(m.cagr, 1) + '，最大回撤 ' + fmt.pct(m.mdd, 1) + '，夏普 ' + fmt.num(m.sharpe) + '，成交 ' + rr.trades.length + ' 笔，同期沪深300ETF 买入持有 ' + fmt.pct(m.benchReturn, 1) + '。请点评：它的收益来源、失效场景、参数是否过拟合，以及放进模拟盘跟踪时该看哪些指标。');
  }

  /* ---------------- 页面：策略中心（创建/编辑/复制/删除/启停/参数版本/运行记录） ---------------- */
  function strategyTypeName(t) { return ({ template: '模板策略', single: '单标的策略', rot: 'ETF轮动策略', diy: 'DIY选股规则' })[t] || t; }
  function seedStrategies() {
    if (State.strategies && State.strategies.length) return;
    State.strategies = (TPL() || []).map(function (t) {
      return C.createStrategy({ id: 'st_tpl_' + t.id, name: t.name, type: 'template', templateId: t.id, params: {} }, utcIso());
    });
    store.set('strategies', State.strategies);
  }
  function stratById(id) { return (State.strategies || []).filter(function (s) { return s.id === id; })[0]; }
  function saveStrategies() { store.set('strategies', State.strategies); refreshStatusBar(); }
  function pushRunLog(rec) {
    var r = Object.assign({ atUtc: utcIso(), atLocal: nowTime() }, rec);
    State.runLogs.unshift(r);
    if (State.runLogs.length > 200) State.runLogs.length = 200;
    store.set('runlog', State.runLogs);
  }
  function strategySummary(s) {
    if (s.type === 'template') { var t = tplById(s.templateId); return '模板：' + (t ? t.name : (s.templateId || '未指定')); }
    if (s.type === 'single') { var d = C.STRATS[s.stratKey]; return '标的 ' + s.code + ' · ' + (d ? d.name : s.stratKey) + ' · 参数 ' + JSON.stringify(s.params || {}); }
    if (s.type === 'diy') {
      var p = null;
      try { p = diyPresets().filter(function (x) { return x.id === (s.params || {}).presetId; })[0]; } catch (e) {}
      return 'DIY 规则：' + (p ? diyCondSummary(p) : '规则已删除（presetId ' + ((s.params || {}).presetId || '?') + '）');
    }
    return '7 只 ETF 动量轮动 · 参数 ' + JSON.stringify(s.params || {});
  }
  function renderStrategy() {
    var list = State.strategies || [];
    var h = statusBarHtml();
    h += '<div class="hero"><div class="hero-t">策略中心</div><div class="hero-s">创建/编辑/复制/删除/启停 · 参数版本与回滚 · 每次运行留档（策略ID/版本/参数/时间/输入/输出/错误）</div></div>';
    h += '<div class="row" style="margin-bottom:10px"><button class="btn gold" style="flex:1" onclick="App.openStrategyEditor(\'\')">＋ 新建策略</button><button class="btn sm" onclick="App.openStrategyLogs()">全部运行记录</button><button class="btn sm" onclick="App.openAILog()">AI 调用记录</button></div>';
    if (!list.length) h += '<div class="card"><div class="empty">还没有策略，点上面「新建策略」或刷新恢复默认模板策略</div></div>';
    list.forEach(function (s) {
      h += '<div class="card scard" data-sid="' + esc(s.id) + '">';
      h += '<div class="row between" style="align-items:flex-start"><div class="mid"><div class="nm"><b>' + esc(s.name) + '</b> <span class="tag">' + strategyTypeName(s.type) + '</span> <span class="tag gold">v' + s.version + '</span> <span class="tag ' + (s.enabled ? 'gold' : '') + '">' + (s.enabled ? '已启用' : '已停用') + '</span></div><div class="cd small muted" style="margin-top:3px">' + esc(strategySummary(s)) + '</div></div></div>';
      h += '<div class="row" style="margin-top:8px;flex-wrap:wrap"><button class="btn sm ' + (s.enabled ? '' : 'gold') + '" onclick="App.toggleStrategy(\'' + s.id + '\')">' + (s.enabled ? '停用' : '启用') + '</button><button class="btn sm blue" onclick="App.runStrategy(\'' + s.id + '\')">运行</button><button class="btn sm" onclick="App.editStrategy(\'' + s.id + '\')">编辑</button><button class="btn sm" onclick="App.cloneStrategyUI(\'' + s.id + '\')">复制</button><button class="btn sm" onclick="App.openStrategyVersions(\'' + s.id + '\')">版本 ' + (s.versions || []).length + '</button><button class="btn sm red" onclick="App.delStrategyConfirm(\'' + s.id + '\')">删除</button></div>';
      h += '</div>';
    });
    h += '<div class="card"><h3>最近运行记录 <small>' + State.runLogs.length + ' 条</small></h3>';
    if (!State.runLogs.length) h += '<div class="note">运行任意策略后，这里会保存策略ID、版本、参数、时间、输入数据、输出结果和错误信息。</div>';
    else {
      h += '<div class="list">';
      State.runLogs.slice(0, 8).forEach(function (r) {
        h += '<div class="item" style="padding:7px 2px"><div class="mid"><div class="sm"><b>' + esc(r.strategyName) + '</b> <span class="tag">v' + r.strategyVersion + '</span> <span class="cd">' + esc(r.atLocal) + '</span></div><div class="cd">' + esc(r.error ? ('失败：' + r.error) : (r.summary || '')) + '</div></div></div>';
      });
      h += '</div>';
    }
    h += '</div>';
    h += '<div class="disclaimer">策略为本地配置，保存在本机；回测与选股均为历史数据模拟，不代表未来收益。</div>';
    $('#view').innerHTML = h;
  }
  function strategyFormHtml(f) {
    var isEdit = !!f.id, h = '';
    h += '<h2><span>' + (isEdit ? '编辑策略' : '新建策略') + '</span><button class="icon-btn" onclick="App.closeSheet()">✕</button></h2>';
    h += '<div class="field"><label>策略名称</label><input id="stName" value="' + esc(f.name || '') + '" placeholder="如：低波稳健-自用"></div>';
    if (!isEdit) {
      h += '<div class="field"><label>类型</label><select id="stType" onchange="App.stTypeChanged()">';
      ['template', 'single', 'rot'].forEach(function (t) { h += '<option value="' + t + '" ' + (f.type === t ? 'selected' : '') + '>' + strategyTypeName(t) + '</option>'; });
      h += '</select></div>';
    } else h += '<div class="note" style="margin-bottom:8px">类型：' + strategyTypeName(f.type) + '（编辑时不可改类型）</div>';
    if (f.type === 'template') {
      h += '<div class="field"><label>选择模板</label><select id="stTpl">';
      TPL().forEach(function (t) { h += '<option value="' + t.id + '" ' + (f.templateId === t.id ? 'selected' : '') + '>' + esc(t.name) + (t.readonly ? '（只读对照）' : '') + '</option>'; });
      h += '</select></div>';
    } else if (f.type === 'single') {
      h += '<div class="field"><label>标的代码（6 位）</label><input id="stCode" value="' + esc(f.code || '510300') + '" inputmode="numeric"></div>';
      h += '<div class="field"><label>策略</label><select id="stKey" onchange="App.stTypeChanged()">';
      Object.keys(C.STRATS).forEach(function (k) { h += '<option value="' + k + '" ' + (f.stratKey === k ? 'selected' : '') + '>' + esc(C.STRATS[k].name) + '</option>'; });
      h += '</select></div><div class="grid3">';
      var sk = f.stratKey || 'dualMA', defs = C.STRATS[sk] ? C.STRATS[sk].params : [];
      defs.forEach(function (p) { var v = f.params && f.params[p.k] != null ? f.params[p.k] : p.def; h += '<div class="field" style="margin:0"><label>' + esc(p.label) + '</label><input id="stParam_' + p.k + '" type="number" value="' + v + '" min="' + p.min + '" max="' + p.max + '"></div>'; });
      h += '</div>';
    } else {
      var rp = Object.assign({ lookback: 20, hold: 2, ma: 200, rebal: 5 }, f.params || {});
      h += '<div class="grid4">';
      [['lookback', '动量天数', 5, 120], ['hold', '持有只数', 1, 4], ['ma', '均线过滤', 0, 250], ['rebal', '调仓间隔', 1, 60]].forEach(function (x) {
        h += '<div class="field" style="margin:0"><label>' + x[1] + '</label><input id="stParam_' + x[0] + '" type="number" value="' + rp[x[0]] + '" min="' + x[2] + '" max="' + x[3] + '"></div>';
      });
      h += '</div>';
    }
    h += '<div class="field" style="margin-top:8px"><label>版本备注（可选）</label><input id="stNote" placeholder="如：调参/研究记录"></div>';
    h += '<button class="btn gold block" onclick="App.saveStrategyForm(\'' + (f.id || '') + '\')">' + (isEdit ? '保存（参数变化自动升版本）' : '创建策略') + '</button>';
    return h;
  }
  function stFormToDraft(f) {
    var d = Object.assign({}, f || {});
    var n = $('#stName'); if (n) d.name = n.value;
    var t = $('#stType'); if (t) d.type = t.value;
    var tp = $('#stTpl'); if (tp) d.templateId = tp.value;
    var c = $('#stCode'); if (c) d.code = (c.value || '').trim();
    var k = $('#stKey'); if (k) d.stratKey = k.value;
    var p = {};
    if (d.type === 'single' && C.STRATS[d.stratKey]) C.STRATS[d.stratKey].params.forEach(function (x) { var el = $('#stParam_' + x.k); p[x.k] = el ? Math.max(x.min, Math.min(x.max, Number(el.value) || x.def)) : x.def; });
    if (d.type === 'rot') [['lookback', 5, 120], ['hold', 1, 4], ['ma', 0, 250], ['rebal', 1, 60]].forEach(function (x) { var el = $('#stParam_' + x[0]); p[x[0]] = el ? Math.max(x[1], Math.min(x[2], Math.round(Number(el.value)) || x[1])) : 20; });
    if (d.type !== 'template') d.params = p;
    var note = $('#stNote'); if (note) d.note = note.value;
    return d;
  }
  function openStrategyEditor(id) {
    if (id) { var s = stratById(id); if (!s) return; State.stFormDraft = JSON.parse(JSON.stringify(s)); openSheet(strategyFormHtml(State.stFormDraft)); return; }
    State.stFormDraft = { type: 'single', name: '', templateId: (TPL()[1] || TPL()[0] || {}).id || '', code: '510300', stratKey: 'dualMA', params: {} };
    openSheet(strategyFormHtml(State.stFormDraft));
  }
  function editStrategy(id) { openStrategyEditor(id); }
  function stTypeChanged() { State.stFormDraft = stFormToDraft(State.stFormDraft); openSheet(strategyFormHtml(State.stFormDraft)); }
  function saveStrategy(input) {
    var errs = [];
    if (!input || !String(input.name || '').trim()) errs.push('名称必填');
    if (input && input.type === 'single') {
      if (!/^\d{6}$/.test(String(input.code || ''))) errs.push('标的代码需 6 位数字');
      if (!C.STRATS[input.stratKey]) errs.push('单标的策略无效');
    }
    if (input && input.type === 'template' && !tplById(input.templateId)) errs.push('请选择有效模板');
    if (errs.length) return { ok: false, reason: errs.join('；') };
    if (input.id) {
      var s = stratById(input.id); if (!s) return { ok: false, reason: '策略不存在' };
      C.updateStrategy(s, { name: input.name, code: input.code, templateId: input.templateId, stratKey: input.stratKey, params: input.params, note: input.note }, utcIso());
      saveStrategies(); appendLog('info', '策略更新', s.name + ' → v' + s.version);
      return { ok: true, strategy: s };
    }
    var ns = C.createStrategy(input, utcIso());
    if (input.enabled) ns.enabled = true;
    State.strategies.push(ns); saveStrategies();
    appendLog('info', '策略创建', ns.name + ' (' + ns.type + ') v1');
    return { ok: true, strategy: ns };
  }
  function saveStrategyForm(id) {
    var d = stFormToDraft(Object.assign({}, State.stFormDraft || {}, id ? { id: id } : {}));
    var r = saveStrategy(d);
    if (!r.ok) { toast('保存失败：' + r.reason); return; }
    closeSheet();
    if (State.tab !== 'strategy') { State.tab = 'strategy'; renderTab(); } else renderStrategy();
    toast((id ? '策略已保存' : '策略已创建') + '（v' + r.strategy.version + '）');
  }
  function toggleStrategy(id) {
    var s = stratById(id); if (!s) return;
    s.enabled = !s.enabled; s.updatedAtUtc = utcIso();
    saveStrategies(); appendLog('info', '策略启停', s.name + ' → ' + (s.enabled ? '已启用' : '已停用'));
    if (State.tab === 'strategy') renderStrategy(); else refreshStatusBar();
    toast(s.name + ' 已' + (s.enabled ? '启用' : '停用'));
  }
  function cloneStrategyUI(id) {
    var s = stratById(id); if (!s) return;
    var ns = C.cloneStrategy(s, utcIso());
    State.strategies.push(ns); saveStrategies();
    appendLog('info', '策略复制', s.name + ' → ' + ns.name);
    renderStrategy(); toast('已复制为「' + ns.name + '」');
  }
  function delStrategyConfirm(id) {
    var s = stratById(id); if (!s) return;
    openSheet('<h2><span>删除策略</span><button class="icon-btn" onclick="App.closeSheet()">✕</button></h2><div class="note">将删除「' + esc(s.name) + '」及其 ' + (s.versions || []).length + ' 个版本记录（运行记录保留）。</div><div class="row" style="margin-top:12px"><button class="btn block" onclick="App.closeSheet()">取消</button><button class="btn red block" onclick="App.delStrategy(\'' + id + '\')">确认删除</button></div>');
  }
  function delStrategy(id) {
    var s = stratById(id); if (!s) return;
    State.strategies = State.strategies.filter(function (x) { return x.id !== id; });
    saveStrategies(); closeSheet(); renderStrategy(); toast('已删除「' + s.name + '」');
  }
  function openStrategyVersions(id) {
    var s = stratById(id); if (!s) return;
    var h = '<h2><span>' + esc(s.name) + ' 版本历史</span><button class="icon-btn" onclick="App.closeSheet()">✕</button></h2>';
    (s.versions || []).slice().reverse().forEach(function (v) {
      h += '<div class="item" style="padding:8px 2px"><div class="mid"><div class="sm"><b>v' + v.v + '</b> <span class="cd">' + esc(v.atUtc) + '</span> ' + (v.v === s.version ? '<span class="tag gold">当前</span>' : '') + '</div><div class="cd">' + esc(v.note || '') + ' · 参数 ' + esc(JSON.stringify(v.params || {})) + '</div></div>' + (v.v === s.version ? '' : '<button class="btn sm" onclick="App.rollbackStrategyUI(\'' + id + '\',' + v.v + ')">回滚</button>') + '</div>';
    });
    h += '<div class="note" style="margin-top:6px">回滚会基于历史版本参数生成一个新版本号，旧版本记录保留。</div>';
    openSheet(h);
  }
  function rollbackStrategyUI(id, v) {
    var s = stratById(id); if (!s) return;
    var r = C.rollbackStrategy(s, v, utcIso());
    if (!r.ok) { toast(r.reason); return; }
    saveStrategies(); closeSheet(); renderStrategy(); toast('已回滚到 v' + v + '（生成新版本 v' + s.version + '）');
  }
  function runStrategy(id) {
    var s = stratById(id); if (!s) return;
    if (!s.enabled) { toast('策略已停用，请先启用后再运行'); return; }
    if (State.stratRunBusy) { toast('策略运行中，请稍候'); return; }
    State.stratRunBusy = true;
    var baseLog = { strategyId: s.id, strategyName: s.name, strategyVersion: s.version, params: JSON.parse(JSON.stringify(s.params || {})) };
    openSheet('<div class="empty"><span class="spinner"></span> 正在运行「' + esc(s.name) + '」v' + s.version + '…</div>');
    var fail = function (e) {
      State.stratRunBusy = false;
      var msg = e && e.message ? e.message : String(e);
      pushRunLog(Object.assign({}, baseLog, { input: null, output: null, summary: '运行失败：' + msg, error: msg }));
      openSheet('<h2><span>运行失败</span><button class="icon-btn" onclick="App.closeSheet()">✕</button></h2><div class="muted">' + esc(msg) + '</div><div class="row" style="margin-top:12px"><button class="btn block" onclick="App.closeSheet()">关闭</button><button class="btn gold block" onclick="App.runStrategy(\'' + id + '\')">重试</button></div>');
    };
    var done = function (input, output, summary, html) {
      State.stratRunBusy = false;
      pushRunLog(Object.assign({}, baseLog, { input: input, output: output, summary: summary, error: '' }));
      appendLog('info', '策略运行', s.name + ' v' + s.version + '：' + summary);
      openSheet('<h2><span>' + esc(s.name) + ' v' + s.version + '</span><button class="icon-btn" onclick="App.closeSheet()">✕</button></h2>' + html + '<div class="note" style="margin-top:8px">本次运行已保存：策略ID ' + esc(s.id) + ' · 版本 v' + s.version + ' · 参数 ' + esc(JSON.stringify(s.params || {})) + ' · ' + esc(nowTime()) + '（UTC ' + esc(utcIso()) + '）</div><div class="row" style="margin-top:10px"><button class="btn block" onclick="App.closeSheet()">关闭</button><button class="btn gold block" onclick="App.runStrategy(\'' + id + '\')">再运行</button></div>');
    };
    try {
      if (s.type === 'template') {
        var t = tplById(s.templateId); if (!t) throw new Error('模板不存在：' + s.templateId);
        if (t.readonly) throw new Error('该模板为研究组只读数据，App 内不复算、不出信号');
        computeTemplateSignals(t).then(function (list) {
          var out = { count: list.length, list: list.map(function (x) { return { code: x.code, name: x.name, price: x.price, score: x.score, note: x.note }; }) };
          var h = '<div class="note">按模板规则筛出 <b>' + list.length + '</b> 只</div><div class="list" style="margin-top:6px">' + (list.length ? list.map(function (x, i) { return '<div class="item" style="padding:7px 2px"><div class="rank ' + (i < 3 ? 'top' : '') + '">' + (i + 1) + '</div><div class="mid"><div class="nm">' + esc(x.name) + ' <span class="cd">' + x.code + '</span></div><div class="cd">' + esc(x.note) + '</div></div><div class="rt"><div class="px">' + fmt.num(x.price) + '</div></div></div>'; }).join('') : '<div class="empty">今日没有符合条件的标的（空仓等待）</div>') + '</div>';
          done({ type: 'template', templateId: t.id, source: (State.dataStatus.source || '未标注'), universe: t.universe || 'hs300' }, out, '筛出 ' + list.length + ' 只', h);
        }).catch(fail);
      } else if (s.type === 'single') {
        if (!C.STRATS[s.stratKey]) throw new Error('未知策略：' + s.stratKey);
        API.kline(s.code, 3).then(function (bars) {
          if (bars.length < 60) throw new Error('历史K线不足 60 根（' + bars.length + '）');
          var out = C.runSingleBacktest(bars, s.stratKey, s.params, { capital: 100000, fund: C.isFundCode(s.code) });
          var m = out.metrics;
          var input = { type: 'single', code: s.code, bars: bars.length, range: (m.startDate + ' ~ ' + m.endDate), source: (State.dataStatus.source || '未标注') };
          var output = { metrics: m, trades: out.trades.slice(-30), blockedDays: out.blockedDays };
          var h = metricCards(m) + '<canvas id="stRunChart" class="chart" style="margin-top:10px"></canvas><div class="note" style="margin-top:6px">次日开盘成交，含佣金/印花税/滑点，涨跌停/停牌已处理（拦截 ' + out.blockedDays + ' 次）；连续亏损 ' + (m.maxConsecLoss != null ? m.maxConsecLoss + ' 次' : '--') + '。</div>';
          done(input, output, '总收益 ' + fmt.pct(m.totalReturn, 1) + ' / 年化 ' + fmt.pct(m.cagr, 1) + ' / 回撤 ' + fmt.pct(m.mdd, 1), h);
          var cv = $('#stRunChart'); if (cv) drawLines(cv, [{ values: bars.map(function (b) { return b.c; }), color: '#7f8cab', width: 1.2 }, { values: out.equity.map(function (e) { return e.v; }), color: '#ffb648', fill: true }], {});
        }).catch(fail);
      } else if (s.type === 'rot') {
        Promise.all(ETFS.map(function (e) { return API.kline(e.code, 4).then(function (bars) { return { code: e.code, name: e.name, bars: bars }; }).catch(function () { return null; }); })).then(function (list) {
          list = list.filter(function (x) { return x && x.bars.length > 300; });
          if (list.length < 2) throw new Error('ETF 行情拉取不足（' + list.length + ' 只）');
          var out = C.rotationBacktest(list, s.params);
          var m = out.metrics;
          var input = { type: 'rot', pool: list.map(function (x) { return x.code; }), bars: list.map(function (x) { return x.bars.length; }), range: m ? (m.startDate + ' ~ ' + m.endDate) : '', source: (State.dataStatus.source || '未标注') };
          var output = { metrics: m, trades: out.trades.slice(-30), blockedDays: out.blockedDays, open: out.open };
          var h = metricCards(m) + '<div class="note" style="margin-top:6px">ETF 轮动含佣金/滑点、免印花税；涨跌停/停牌已处理（拦截 ' + out.blockedDays + ' 次）；连续亏损 ' + (m.maxConsecLoss != null ? m.maxConsecLoss + ' 次' : '--') + '。</div>';
          done(input, output, '总收益 ' + fmt.pct(m.totalReturn, 1) + ' / 年化 ' + fmt.pct(m.cagr, 1) + ' / 回撤 ' + fmt.pct(m.mdd, 1), h);
        }).catch(fail);
      } else if (s.type === 'diy') {
        var dpc = diyStrategyRule(s);
        var runDiyOnce = function () {
          var d = State.snap && State.snap.length >= 100 ? diyDropUnsupported(dpc) : { p: dpc, missing: null };
          var res = diyRunCore(d.p);
          if (!res) {
            loadSnapshot(false).then(function () {
              var d2 = diyDropUnsupported(dpc);
              var r2 = diyRunCore(d2.p);
              if (r2 && !r2.err) { if (d2.missing) r2.dropped = d2.missing; diyStrategyFinish(s, dpc, r2, done); }
              else if (r2 && r2.err) fail(new Error('当前行情源缺少 ' + diyMissingLabels(r2.err) + '，请刷新行情到东财源后再运行该策略'));
              else fail(new Error('行情加载失败，请稍后重试'));
            }).catch(fail);
            return;
          }
          if (res.err) { fail(new Error('当前行情源缺少 ' + diyMissingLabels(res.err) + '，请刷新行情到东财源后再运行该策略')); return; }
          if (d.missing) res.dropped = d.missing;
          diyStrategyFinish(s, dpc, res, done);
        };
        runDiyOnce();
      } else throw new Error('未知策略类型：' + s.type);
    } catch (e) { fail(e); }
  }
  function openStrategyLogs() {
    var h = '<h2><span>运行记录</span><button class="icon-btn" onclick="App.closeSheet()">✕</button></h2>';
    if (!State.runLogs.length) h += '<div class="empty">暂无运行记录</div>';
    State.runLogs.slice(0, 50).forEach(function (r) {
      h += '<div class="item" style="padding:7px 2px"><div class="mid"><div class="sm"><b>' + esc(r.strategyName) + '</b> <span class="tag">v' + r.strategyVersion + '</span> <span class="cd">' + esc(r.atLocal) + ' · ' + esc(r.atUtc) + '</span></div><div class="cd">' + esc(r.strategyId) + ' · 参数 ' + esc(JSON.stringify(r.params || {})) + '</div><div class="cd">' + esc(r.error ? ('失败：' + r.error) : (r.summary || '')) + '</div></div></div>';
    });
    openSheet(h);
  }
  function openAILog() {
    var h = '<h2><span>AI 调用记录</span><button class="icon-btn" onclick="App.closeSheet()">✕</button></h2><div class="note">每次输出记录模型、时间、输入摘要、原始返回与解析结果；缓存命中标记为缓存，不重复请求。</div>';
    if (!State.aiLog.length) h += '<div class="empty">暂无 AI 调用记录</div>';
    State.aiLog.slice(0, 30).forEach(function (r) {
      h += '<div class="item" style="padding:7px 2px"><div class="mid"><div class="sm"><b>' + esc(r.model || '--') + '</b> <span class="tag ' + (r.ok ? '' : 'gold') + '">' + (r.ok ? (r.cached ? '缓存命中' : '成功') : '失败') + '</span> <span class="cd">' + esc(r.atLocal || '') + ' · ' + (r.ms || 0) + 'ms' + (r.attempt ? ' · 第' + r.attempt + '次' : '') + '</span></div><div class="cd">输入：' + esc(JSON.stringify((r.input || []).slice(-1)).slice(0, 120)) + '</div><div class="cd">解析：' + esc(String(r.parsed || r.error || '').slice(0, 120)) + '</div></div></div>';
    });
    openSheet(h);
  }

  /* ---------------- 稳定性采样（默认每 15 分钟，可配置间隔；6 小时实测由用户或下一轮跑满） ---------------- */
  function stabilitySampleOnce() {
    var st = State.stability, stats = null;
    try { if (window.Q && window.Q.stats) stats = JSON.parse(window.Q.stats()); } catch (e) {}
    var memKB = stats && stats.memKB != null ? stats.memKB : (window.performance && performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1024) : null);
    var cpuPct = stats && stats.cpuPct != null ? stats.cpuPct : null;
    var p = State.paper, dup = 0, seen = {};
    (p && p.orders || []).forEach(function (o) { if (seen[o.id]) dup++; seen[o.id] = 1; });
    var chk = p ? C.verifyPaperConsistency(p, cfgOf(p)) : { ok: true, diffs: [] };
    var s = { atUtc: utcIso(), atLocal: nowTime(), memKB: memKB, cpuPct: cpuPct, storageKB: Math.round(JSON.stringify(localStorage).length / 1024), net: State.net.state, dataUpdatedAt: State.dataStatus.updatedAt, errors: State.net.errCount || 0, duplicateOrders: dup, fundDiffs: chk.diffs.length, logs: logStats().entries };
    st.samples.push(s);
    if (st.samples.length > 200) st.samples.splice(0, st.samples.length - 200);
    store.set('stability', st.samples);
    appendLog('info', '稳定性采样', 'mem=' + (memKB == null ? '--' : memKB + 'KB') + ' cpu=' + (cpuPct == null ? '--' : cpuPct + '%') + ' net=' + State.net.state + ' data=' + (State.dataStatus.updatedAt || '--') + ' err=' + s.errors);
    refreshStatusBar();
    return s;
  }
  function stabilityStart(intervalMs, silent) {
    var st = State.stability;
    if (st.running) { if (!silent) toast('稳定性采样已在进行'); return; }
    st.intervalMs = Math.max(100, Number(intervalMs) || 15 * 60 * 1000);
    st.running = true; st.startedAtUtc = utcIso();
    stabilitySampleOnce();
    st.timer = setInterval(stabilitySampleOnce, st.intervalMs);
    appendLog('info', '稳定性', '开始采样，间隔 ' + st.intervalMs + ' ms');
    refreshStatusBar();
    if (!silent) toast('已开始稳定性采样（每 ' + Math.round(st.intervalMs / 600) / 100 + ' 分钟一次）');
  }
  function stabilityAutoStart() { stabilityStart(15 * 60 * 1000, true); }
  function stabilityStop() {
    var st = State.stability; if (!st.running) return;
    if (st.timer) clearInterval(st.timer);
    st.timer = null; st.running = false;
    appendLog('info', '稳定性', '停止采样，共 ' + st.samples.length + ' 条样本');
    refreshStatusBar();
    if (State.tab === 'strategy' || State.tab === 'templates') renderTab();
    toast('已停止稳定性采样');
  }
  function stabilitySummary() {
    var st = State.stability, all = st.samples || [];
    // 统计按「本次连续运行」口径：只算本次 startedAtUtc 之后的样本（历史样本保留但不混入内存变化/样本数）
    var s = st.startedAtUtc ? all.filter(function (x) { return x.atUtc && x.atUtc >= st.startedAtUtc; }) : all;
    if (!s.length) s = all.slice(-1);
    var first = s[0], last = s[s.length - 1];
    var crash = (State.errors || []).filter(function (e) { return /未捕获|未处理/.test(e.kind); }).length;
    var dup = 0, seen = {};
    (State.paper && State.paper.orders || []).forEach(function (o) { if (seen[o.id]) dup++; seen[o.id] = 1; });
    var chk = State.paper ? C.verifyPaperConsistency(State.paper, cfgOf(State.paper)) : { ok: true, diffs: [] };
    var memDelta = (first && last && first.memKB != null && last.memKB != null) ? (last.memKB - first.memKB) : null;
    return {
      samples: s.length, totalSamples: all.length, startedAtUtc: st.startedAtUtc, running: st.running, intervalMs: st.intervalMs,
      crashCount: crash, unhandled: crash, dataIssues: State.dataStatus.totalIssues || 0,
      duplicateOrders: dup, fundDiffs: chk.diffs.length,
      memStartKB: first ? first.memKB : null, memEndKB: last ? last.memKB : null, memDeltaKB: memDelta,
      recoverMs: State.net.recoverMs, lastSample: last || null,
      elapsedMin: st.startedAtUtc ? ((Date.now() - Date.parse(st.startedAtUtc)) / 60000).toFixed(1) : null
    };
  }
  function openStability() {
    var sm = stabilitySummary();
    var h = '<h2><span>稳定性采样</span><button class="icon-btn" onclick="App.closeSheet()">✕</button></h2>';
    h += '<div class="note">默认每 15 分钟记录内存、CPU、连接状态、数据更新时间与错误数量；连续 6 小时需保持 App 在前台或后台存活。</div>';
    h += '<div class="grid3" style="margin-top:8px">';
    h += '<div class="stat"><div class="k">样本数（本次）</div><div class="v sm">' + sm.samples + (sm.totalSamples > sm.samples ? ' <span class="muted" style="font-weight:400">/ 累计 ' + sm.totalSamples + '</span>' : '') + '</div></div>';
    h += '<div class="stat"><div class="k">已运行</div><div class="v sm">' + (sm.elapsedMin != null ? sm.elapsedMin + ' 分' : '--') + '</div></div>';
    h += '<div class="stat"><div class="k">采集间隔</div><div class="v sm">' + Math.round(sm.intervalMs / 600) / 100 + ' 分</div></div>';
    h += '<div class="stat"><div class="k">崩溃/未处理异常</div><div class="v sm">' + sm.crashCount + '</div></div>';
    h += '<div class="stat"><div class="k">数据缺失</div><div class="v sm">' + sm.dataIssues + '</div></div>';
    h += '<div class="stat"><div class="k">重复模拟订单</div><div class="v sm">' + sm.duplicateOrders + '</div></div>';
    h += '<div class="stat"><div class="k">资金差异</div><div class="v sm">' + sm.fundDiffs + '</div></div>';
    h += '<div class="stat"><div class="k">内存变化</div><div class="v sm">' + (sm.memDeltaKB != null ? ((sm.memDeltaKB >= 0 ? '+' : '') + sm.memDeltaKB + ' KB') : '--') + '</div></div>';
    h += '<div class="stat"><div class="k">断线恢复</div><div class="v sm">' + (sm.recoverMs != null ? (sm.recoverMs / 1000).toFixed(1) + ' 秒' : '--') + '</div></div>';
    h += '</div>';
    h += '<div class="row" style="margin-top:10px"><button class="btn ' + (sm.running ? 'red' : 'gold') + ' block" onclick="' + (sm.running ? 'App.stabilityStop()' : 'App.stabilityStart()') + '">' + (sm.running ? '停止采样' : '开始采样（15 分钟/次）') + '</button></div>';
    if (sm.lastSample) h += '<div class="note" style="margin-top:8px">最近样本：' + esc(sm.lastSample.atLocal) + ' · 内存 ' + (sm.lastSample.memKB == null ? '--' : sm.lastSample.memKB + ' KB') + ' · CPU ' + (sm.lastSample.cpuPct == null ? '--' : sm.lastSample.cpuPct + '%') + ' · 连接 ' + esc(sm.lastSample.net) + ' · 数据更新 ' + esc(sm.lastSample.dataUpdatedAt || '--') + ' · 错误 ' + sm.lastSample.errors + '</div>';
    h += '<div class="note" style="margin-top:4px">提示：网页端无 Java 内存/CPU 桥接时内存取 JS 堆、CPU 显示 --；真机 APK 通过 Q.stats() 读取。</div>';
    openSheet(h);
  }

  /* ---------------- 备份与恢复（导出不含 Key；恢复前校验格式 + 模拟资金重放对账） ---------------- */
  function exportBackup() {
    var payload = {
      schema: 'quantself-backup-v1', version: window.Q && Q.version ? Q.version() : 'web', exportedAtUtc: utcIso(),
      data: { strategies: State.strategies, paper: State.paper, cfg: State.cfg, runlog: State.runLogs, ailog: State.aiLog, stability: State.stability.samples, watch: State.watch, chat: State.chat, pickHist: store.get('pickHist', []), ai: { baseUrl: State.ai.baseUrl, model: State.ai.model, temp: State.ai.temp } }
    };
    var txt = JSON.stringify(payload, null, 2);
    try {
      var blob = new Blob([txt], { type: 'application/json' });
      var a = document.createElement('a'); a.href = URL.createObjectURL(blob);
      a.download = 'quantself_backup_' + todayStr() + '.json'; a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
    } catch (e) {}
    State.lastBackupText = txt;
    appendLog('info', '备份', '导出备份（不含 API Key）');
    toast('备份已导出（不含 API Key）');
    return txt;
  }
  function restoreBackup(text) {
    var obj; try { obj = JSON.parse(String(text || '')); } catch (e) { return { ok: false, reason: '备份不是合法 JSON：' + e.message }; }
    var v = C.validateBackup(obj);
    if (!v.ok) return { ok: false, reason: '备份校验失败：' + v.errors.join('；') };
    var d = obj.data || {};
    if (d.paper) {
      var chk = C.verifyPaperConsistency(d.paper, Object.assign({}, State.cfg, d.cfg || {}, d.paper.cfg || {}));
      if (!chk.ok) return { ok: false, reason: '备份内模拟账户对账不一致，拒绝恢复：' + chk.diffs.join('；') };
    }
    if (d.strategies) { State.strategies = d.strategies; store.set('strategies', State.strategies); }
    if (d.cfg) { State.cfg = Object.assign({}, C.DEFAULT_PAPER_CFG, d.cfg); store.set('cfg', State.cfg); }
    if (d.paper !== undefined) { State.paper = d.paper ? migratePaper(d.paper) : null; savePaper(); }
    if (d.runlog) { State.runLogs = d.runlog; store.set('runlog', State.runLogs); }
    if (d.ailog) { State.aiLog = d.ailog; store.set('ailog', State.aiLog); }
    if (d.stability) { State.stability.samples = d.stability; store.set('stability', d.stability); }
    if (d.watch) { State.watch = d.watch; store.set('watch', State.watch); }
    if (d.chat) { State.chat = d.chat; store.set('chat', State.chat); }
    if (d.pickHist) store.set('pickHist', d.pickHist);
    if (d.ai) { State.ai.baseUrl = d.ai.baseUrl || State.ai.baseUrl; State.ai.model = d.ai.model || State.ai.model; if (d.ai.temp != null) State.ai.temp = d.ai.temp; store.set('ai', State.ai); }
    if (State.paper) {
      var chk2 = C.verifyPaperConsistency(State.paper, cfgOf(State.paper));
      if (!chk2.ok) { State.paper.halted = true; State.paper.haltReason = '恢复后校验失败：' + chk2.diffs.join('；'); savePaper(); return { ok: false, reason: State.paper.haltReason }; }
    }
    var badStrat = (State.strategies || []).filter(function (s) { return !C.validateStrategy(s).ok; });
    if (badStrat.length) return { ok: false, reason: '恢复后策略校验失败' };
    appendLog('info', '备份恢复', '恢复 ' + ((d.strategies || []).length) + ' 个策略，对账通过');
    refreshStatusBar(); renderTab();
    return { ok: true, summary: { strategies: (State.strategies || []).length, paper: !!State.paper, consistent: State.paper ? C.verifyPaperConsistency(State.paper, cfgOf(State.paper)).ok : true } };
  }
  function openBackupRestore() {
    openSheet('<h2><span>恢复备份</span><button class="icon-btn" onclick="App.closeSheet()">✕</button></h2><div class="note">粘贴导出的备份 JSON；恢复前会校验格式与模拟账户资金对账，不一致将拒绝恢复。</div><div class="field" style="margin-top:8px"><textarea id="backupText" rows="8" placeholder="在此粘贴备份 JSON"></textarea></div><button class="btn gold block" onclick="App.confirmRestoreBackup()">校验并恢复</button>');
  }
  function confirmRestoreBackup() {
    var txt = ($('#backupText') || {}).value || '';
    var r = restoreBackup(txt);
    if (!r.ok) { toast(r.reason); return; }
    closeSheet(); toast('备份已恢复并通过完整性校验（策略 ' + r.summary.strategies + ' 个）');
  }

  /* ---------------- 设置 ---------------- */
  function runDiagnostics() {
    State.testResults = [];
    openSheet('<h2><span>一键自检</span><button class="icon-btn" onclick="App.closeSheet()">✕</button></h2><div class="empty"><span class="spinner"></span> 正在检查行情、AI 接口与模拟计算…</div>');
    var out = State.testResults, done = function () {
      if (out.length >= 3) {
        var h = '<h2><span>自检结果</span><button class="icon-btn" onclick="App.closeSheet()">✕</button></h2><div class="list">';
        out.forEach(function (r) { h += '<div class="item"><div class="mid"><div class="nm">' + esc(r.name) + ' · ' + (r.ok ? '通过' : '失败/离线') + ' <span class="cd">' + r.ms + ' ms</span></div><div class="cd">' + esc(r.detail) + '</div></div></div>'; });
        h += '</div><button class="btn gold block" style="margin-top:10px" onclick="App.exportDiagnostics()">导出诊断包（隐藏密钥）</button>';
        openSheet(h);
      }
    }, timed = function (name, fn) {
      var t0 = Date.now();
      return Promise.resolve().then(fn).then(function (d) { out.push({ name: name, ok: true, ms: Date.now() - t0, detail: d }); }, function (e) { out.push({ name: name, ok: false, ms: Date.now() - t0, detail: e && e.message ? e.message : String(e) }); }).then(done);
    };
    return Promise.all([
      timed('行情接口', function () {
        return API.quotes(['510300']).then(function (m) { var q = m['510300']; if (!q || !(q.price > 0)) throw new Error('未取到沪深300ETF行情'); return '来源 东方财富 push2 · 510300 最新价 ' + fmt.num(q.price) + ' · 数据状态 ' + (State.dataStatus.complete ? '完整' : '异常'); });
      }),
      timed('AI 接口', function () {
        return State.ai.apiKey ? callAI([{ role: 'user', content: '只回复两个字：正常' }]).then(function (r) { return '模型 ' + State.ai.model + ' · 返回 ' + String(r).slice(0, 30); }) : Promise.reject(new Error('AI 离线：未配置 Key'));
      }),
      timed('模拟计算', function () {
        var tmp = { initCash: 100000, cash: 100000, positions: [], trades: [], realized: 0, orders: [] };
        var q = { code: '510300', name: '沪深300ETF', price: 4, prevClose: 3.96, at: Date.now() };
        var r1 = C.simExecuteOrder(tmp, { id: 'selftest_1', code: '510300', side: 'buy', qty: 100 }, State.cfg, q, { nowMs: Date.now() });
        if (r1.ok && tmp.positions[0]) tmp.positions[0].avail = 100; // 模拟次日 T+1 解锁
        var r2 = C.simExecuteOrder(tmp, { id: 'selftest_2', code: '510300', side: 'sell', qty: 100 }, State.cfg, q, { nowMs: Date.now() + 1 });
        tmp.orders.push({ id: 'selftest_1', status: 'filled', code: '510300', side: 'buy', qty: 100, fill: r1.fill, fee: r1.fee, pnl: null });
        tmp.orders.push({ id: 'selftest_2', status: 'filled', code: '510300', side: 'sell', qty: 100, fill: r2.fill, fee: r2.fee, pnl: r2.pnl });
        var chk = C.verifyPaperConsistency(tmp, State.cfg);
        if (!r1.ok || !r2.ok || !chk.ok) throw new Error('模拟撮合或对账失败：' + (r1.reason || r2.reason || chk.diffs.join('；')));
        return '买入/卖出撮合与资金重放对账一致 · 滑点 ' + (State.cfg.slippage * 100).toFixed(2) + '%';
      })
    ]);
  }
  function openSettings() {
    var ai = State.ai, c = State.cfg;
    var h = '<h2><span>设置</span><button class="icon-btn" onclick="App.closeSheet()">✕</button></h2>';
    h += '<div class="rblock"><div class="rblock-t">模拟交易参数（仅影响新订单，逐笔记录）</div><div class="grid2">';
    [['slippage', '滑点(0.001=0.1%)'], ['commission', '佣金率'], ['minComm', '最低佣金(元)'], ['stamp', '卖出印花税'], ['maxSingleRatio', '单笔上限(0.5=50%)'], ['maxPositionRatio', '最大仓位(1=100%)'], ['maxTradesPerMin', '每分钟订单上限'], ['maxDrawdown', '组合回撤熔断(0.15=15%,0=关)']].forEach(function (f) {
      h += '<div class="field" style="margin:0"><label>' + f[1] + '</label><input id="cfg_' + f[0] + '" type="number" step="any" value="' + c[f[0]] + '"></div>';
    });
    h += '</div><button class="btn sm gold" style="margin-top:8px" onclick="App.saveCfg()">保存模拟参数</button></div>';
    h += '<div class="field"><label>AI 接口地址（OpenAI 兼容）</label><input id="aiBase" value="' + esc(ai.baseUrl) + '"></div>';
    h += '<div class="field"><label>模型名</label><input id="aiModel" value="' + esc(ai.model) + '"></div>';
    h += '<div class="field"><label>API Key（只存在本机）</label><input id="aiKey" type="password" value="' + esc(ai.apiKey) + '"></div>';
    h += '<button class="btn gold block" onclick="App.saveAI();App.closeSheet()">保存</button><button class="btn block" style="margin-top:8px" onclick="App.saveAI();App.testAI()">保存并测试连接</button>';
    h += '<div class="row" style="margin-top:8px"><button class="btn sm blue" style="flex:1" onclick="App.runDiagnostics()">一键自检（行情/AI/模拟）</button><button class="btn sm" style="flex:1" onclick="App.exportDiagnostics()">导出诊断包</button></div>';
    h += '<div class="row" style="margin-top:8px;flex-wrap:wrap"><button class="btn sm" onclick="App.openStability()">稳定性采样</button><button class="btn sm" onclick="App.exportBackup()">导出备份</button><button class="btn sm" onclick="App.openBackupRestore()">恢复备份</button><button class="btn sm" onclick="App.openAILog()">AI 调用记录</button><button class="btn sm" onclick="App.openStrategyLogs()">策略运行记录</button><button class="btn sm gold" onclick="App.showIntro(true)">使用引导</button></div>';
    h += '<div class="row" style="margin-top:8px;flex-wrap:wrap"><button class="btn sm ' + (autoArchiveOn() ? 'gold' : '') + '" onclick="App.toggleAutoArchive();App.openSettings()">每日自动留档：' + (autoArchiveOn() ? '开' : '关') + '</button><button class="btn sm ' + (autoDraftOn() ? 'gold' : '') + '" onclick="App.toggleAutoDraft()">监控调仓草稿：' + (autoDraftOn() ? '开' : '关') + '</button><button class="btn sm blue" onclick="App.openReviewDrafts()">查看调仓草稿</button></div>';
    h += '<div class="note" style="margin-top:6px">每日自动留档在 App 前台刷新行情后触发（工作日 09:35 之后、当天仅一次），非后台定时；监控调仓草稿需 DIY 监控有提醒且 AI 已配置，每天最多一份、不自动下单。</div>';
    h += '<div class="note" style="margin-top:12px">支持范围：沪深 A 股与 7 只 ETF、6 大指数；日K/周K/月K（前复权，近 2/5/全部年）；模板回测 2016-01-04 ~ 2026-12-15 静态历史数据 + 近 3~4 年日K动态回测；仅模拟盘，不接入实盘。<br>不支持（已隐藏）：分时/分钟线、自动交易、后台定时、云同步、iOS、实盘委托。<br>行情来源：东方财富公开接口（push2 / push2his），仅只读；失败可回退新浪快照。回测与模拟盘全部在本机计算，数据保存在手机本地，不上传。<br>时区：界面显示本地时间，订单与错误日志同时记录 UTC 标准时间。<br>版本 ' + (window.Q && Q.version ? Q.version() : 'web') + '<br>仅供个人量化研究与模拟训练，不构成投资建议。</div>';
    openSheet(h);
  }
  function saveCfg() {
    var c = State.cfg;
    [['slippage', 0, 0.05], ['commission', 0, 0.01], ['minComm', 0, 100], ['stamp', 0, 0.01], ['maxSingleRatio', 0.05, 1], ['maxPositionRatio', 0.05, 1], ['maxTradesPerMin', 1, 120], ['maxDrawdown', 0, 1]].forEach(function (f) {
      var el = $('#cfg_' + f[0]); if (el) { var v = Number(el.value); if (isFinite(v)) c[f[0]] = Math.max(f[1], Math.min(f[2], v)); }
    });
    store.set('cfg', c); toast('模拟参数已保存，后续订单生效');
    // 同步到现有模拟账户（保留账户本金 initCash 不被设置页默认值覆盖），保证后续订单与对账都用新参数
    var p = State.paper;
    if (p) {
      p.cfg = Object.assign({}, C.DEFAULT_PAPER_CFG, p.cfg || {}, c, { initCash: p.cfg && p.cfg.initCash != null ? p.cfg.initCash : p.initCash });
      savePaper();
      if (State.tab === 'paper') renderPaper();
    }
  }

  /* ---------------- 路由 ---------------- */
  var TITLES = { templates: '模板', home: '行情', watch: '自选', pick: '选股', strat: '策略回测', paper: '模拟盘', strategy: '策略', ai: 'AI 助手' };
  function renderTab() {
    var t = State.tab;
    Array.prototype.forEach.call(document.querySelectorAll('#tabbar button'), function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === t); });
    $('#pageTitle').textContent = TITLES[t] || '';
    window.scrollTo(0, 0);
    if (t === 'templates') renderTemplates();
    else if (t === 'home') { renderHome(); loadHome(); }
    else if (t === 'watch') { renderWatch(); loadWatch(); }
    else if (t === 'pick') renderPick();
    else if (t === 'strat') renderStrat();
    else if (t === 'paper') { loadPaper(); checkPaperOnLoad(); renderPaper(); if (State.paper) refreshPaper(false); }
    else if (t === 'strategy') renderStrategy();
    else if (t === 'ai') renderAI();
  }
  function tab(t) { if (State.tab === t) return; State.tab = t; renderTab(); }
  function refresh() {
    if (State.tab === 'templates') { renderTemplates(); toast('已刷新'); }
    else if (State.tab === 'home') {
      toast('正在刷新全市场行情…');
      State.snapAt = 0; State.lastHomeAt = 0;
      loadSnapshot(true).then(function () { if (State.tab === 'home') renderHome(); toast('行情已刷新'); }).catch(function (e) { toast('刷新失败：' + e.message); });
      loadHome();
    }
    else if (State.tab === 'pick') runPick();
    else if (State.tab === 'strat') { if (State.strat.mode === 'single') runSingle(); else runRot(); }
    else if (State.tab === 'paper') refreshPaper(true);
    else if (State.tab === 'strategy') { seedStrategies(); renderStrategy(); toast('已刷新策略列表'); }
    else if (State.tab === 'ai') { renderAI(); toast('已刷新最新数据快照'); }
  }
  function onResume() {
    if (document.visibilityState !== 'visible') return;
    var now = Date.now(); if (now - (State.lastAuto || 0) < 20000) return; State.lastAuto = now;
    if (State.tab === 'home') {
      loadHome();
      if (Date.now() - State.snapAt > 180000) loadSnapshot(true).then(function () { if (State.tab === 'home') renderHome(); }).catch(function () {});
    } else if (State.tab === 'paper') refreshPaper(false);
  }
  function cmpVer(a, b) { var x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (var i = 0; i < 3; i++) { var d = (x[i] || 0) - (y[i] || 0); if (d) return d; } return 0; }
  function openUrl(u) { if (window.Q && window.Q.openUrl) { try { window.Q.openUrl(u); return; } catch (e) {} } try { window.open(u, '_blank'); } catch (e2) {} }
  function showUpdateBar() {
    var bar = document.querySelector('#updateBar'); if (!bar || !State.update) return;
    bar.style.display = 'flex';
    bar.innerHTML = '<span>发现新版本 ' + esc(State.update.tag) + '</span><button class="btn sm gold" onclick="App.openUrl(\'' + State.update.url + '\')">下载新版</button><button class="icon-btn" style="width:26px" onclick="document.querySelector(\'#updateBar\').style.display=\'none\'">✕</button>';
  }
  function checkUpdate() {
    var cur = (window.Q && window.Q.version) ? window.Q.version() : '';
    if (!cur) return;
    httpGet('https://api.github.com/repos/jimmy9311j/quant-self/releases/latest').then(function (t) {
      var j; try { j = JSON.parse(t); } catch (e) { return; }
      var tag = j && j.tag_name; if (!tag) return;
      if (cmpVer(String(tag).replace(/^v/, ''), cur) > 0) {
        var asset = (j.assets || []).filter(function (a) { return /\.apk$/.test(a.name || ''); })[0];
        State.update = { tag: tag, url: asset ? asset.browser_download_url : j.html_url };
        showUpdateBar();
      }
    }).catch(function () {});
  }
  /* ---------------- 用户引导（首次启动 + 设置可重看） ---------------- */
  var INTRO_STEPS = [
    { k: 'welcome', t: '晨虹选股', s: '晨曦微光 · 量化自用\n真实行情 · 本机计算 · 仅模拟盘\n不接实盘，数据只存在这台手机上',
      art: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.7 4.6L18 9l-4.3 1.4L12 15l-1.7-4.6L6 9l4.3-1.4z"/><path d="M18.5 14.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/><path d="M5 15l.6 1.6L7.2 17l-1.6.6L5 19.2l-.6-1.6L2.8 17l1.6-.4z"/></svg>' },
    { k: 'quote', t: '行情 & 自选', s: '6 大指数 + 全市场快照，二次打开秒显\nK线自动多源回退：东财 → 腾讯 → 新浪\n搜索加自选；点个股看 日K/周K/MACD/KDJ',
      art: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 17l5-6 4 3 6-8"/><path d="M14 6h4v4"/><path d="M3 21h18"/></svg>' },
    { k: 'pick', t: '智能选股', s: '「下行冲击·实测优先」：唯一有历史审计的预设\nIC 0.064 / 正向率 68%（2024-07~2026-12）\n⚠ 小市值低流动性风格，务必控制仓位\n选完可直接一键模拟等权买入',
      art: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="2"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2"/></svg>' },
    { k: 'risk', t: '模拟盘 & 风控', s: '等权买入 / 逐笔资金对账 / 回撤熔断 15%\n挂单、撤单、T+1 与涨跌停约束全都有\n仅供个人量化研究与模拟训练\n不构成投资建议',
      art: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 3v5c0 4.6-3 8.4-7 10-4-1.6-7-5.4-7-10V6z"/><path d="M9.5 12l1.8 1.8 3.4-3.6"/></svg>' }
  ];
  var introState = { i: 0 };
  function isE2EEnv() { return location.protocol === 'http:' && (location.hostname === '127.0.0.1' || location.hostname === 'localhost'); }
  function introRender() {
    var card = document.querySelector('#intro .icard');
    if (!card) return;
    var st = INTRO_STEPS[introState.i], last = introState.i === INTRO_STEPS.length - 1;
    var dots = INTRO_STEPS.map(function (_, j) { return '<i class="' + (j === introState.i ? 'on' : '') + '"></i>'; }).join('');
    card.innerHTML =
      '<span class="istep">' + (introState.i + 1) + ' / ' + INTRO_STEPS.length + '</span>' +
      '<button class="iskip" onclick="App.closeIntro()">跳过</button>' +
      '<div class="iart">' + st.art + '</div>' +
      '<div class="ititle">' + esc(st.t) + '</div>' +
      '<div class="idesc">' + esc(st.s) + '</div>' +
      '<div class="idots">' + dots + '</div>' +
      '<div class="ibtns">' +
      (introState.i > 0 ? '<button class="btn" onclick="App.introGo(-1)">上一步</button>' : '') +
      '<button class="btn gold" onclick="App.introNext()">' + (last ? '开始使用' : '下一步') + '</button>' +
      '</div>';
  }
  function showIntro(force) {
    if (document.getElementById('intro')) return;
    if (!force && (store.get('introSeen') || isE2EEnv())) return;
    introState.i = 0;
    var el = document.createElement('div');
    el.id = 'intro';
    el.innerHTML = '<div class="icard"></div>';
    document.body.appendChild(el);
    introRender();
    var x0 = null;
    el.addEventListener('touchstart', function (e) { x0 = e.touches[0].clientX; }, { passive: true });
    el.addEventListener('touchend', function (e) {
      if (x0 == null) return;
      var dx = e.changedTouches[0].clientX - x0; x0 = null;
      if (dx < -40) introGo(1); else if (dx > 40) introGo(-1);
    }, { passive: true });
  }
  function introGo(d) { introState.i = Math.max(0, Math.min(INTRO_STEPS.length - 1, introState.i + d)); introRender(); }
  function introNext() { if (introState.i >= INTRO_STEPS.length - 1) closeIntro(); else introGo(1); }
  function closeIntro(mark) {
    if (mark !== false) store.set('introSeen', true);
    var el = document.getElementById('intro');
    if (!el) return;
    el.classList.add('bye');
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 280);
  }
  function init() {
    window.__state = State;
    State.paper = migratePaper(loadPaper());
    checkPaperOnLoad();
    State.pf = { loading: false, run: null };
    State.sel.hist = store.get('pickHist', []);
    var snapC = loadSnapCache(); if (snapC) applySnapCache(snapC);
    // 清理旧版本多源回退/候选池缺数据留下的「数据解析」噪音（v2.1.2 起失败源静默，不再写入）
    if (State.errors && State.errors.length) {
      var keptErrs = State.errors.filter(function (e) { return !(e && e.kind === '数据解析' && /^(无K线字段|空响应|空数据|K线为空)$/.test(e.msg || '')); });
      if (keptErrs.length !== State.errors.length) { State.errors = keptErrs; store.set('errors', State.errors); }
    }
    // 兼容旧版本：流式回复曾未写 atUtc，启动时用消息时间戳补齐标准时间（UTC）
    if (State.chat && State.chat.length) {
      var patchedChat = 0;
      State.chat.forEach(function (m) { if (m && !m.atUtc && m.t) { m.atUtc = new Date(m.t).toISOString(); patchedChat++; } });
      if (patchedChat) store.set('chat', State.chat);
    }
    seedStrategies();
    // 构建时注入的自用中转配置（仅自用 APK 有；源码仓库/公开 Release 不含密钥）
    var bi = window.__QUANT_BUILTIN_AI__;
    if (!State.ai.apiKey && bi && bi.apiKey) {
      State.ai.baseUrl = bi.baseUrl; State.ai.model = bi.model; State.ai.apiKey = bi.apiKey; State.ai.session = bi.session || newAiSession(); State.ai.builtin = true;
    }
    // 真机 APK：启动即自动开始 6 小时稳定性采样（15 分钟/次），无需手动开启
    if (window.Q && window.Q.stats) stabilityAutoStart();
    renderTab();
    $('#btnRefresh').onclick = refresh;
    $('#btnSettings').onclick = openSettings;
    document.addEventListener('visibilitychange', onResume);
    window.addEventListener('focus', onResume);
    setTimeout(checkUpdate, 1500);
    // 首次启动用户引导：看过（introSeen）或本地 e2e 测试环境不自动弹出
    setTimeout(function () { showIntro(false); }, 900);
  }
  window.onAndroidBack = function () {
    var iv = document.getElementById('intro');
    if (iv) { closeIntro(); return true; }
    var kv = $('#kline'); if (kv && kv.classList.contains('open')) { closeKline(); return true; }
    var tg = $('#tsig'); if (tg && tg.classList.contains('open')) { closeTsig(); return true; }
    if ($('#mask').classList.contains('open')) { closeSheet(); return true; }
    if (State.tab !== 'templates') { State.tab = 'templates'; renderTab(); return true; }
    return false;
  };
  window.App = {
    init: init, tab: tab, refresh: refresh, toast: toast, closeSheet: closeSheet, openSettings: openSettings,
    openStock: openStock, toggleWatch: toggleWatch, addWatch: addWatchCode, searchStock: searchStock, searchAgain: searchAgain, removeWatch: removeWatch,
    setPreset: function (k) { State.sel.preset = k; renderPick(); }, setTopN: function (n) { State.sel.topN = n; renderPick(); }, runPick: runPick, aiPick: aiPick, pickBuyBasket: pickBuyBasket,
    openPickHist: openPickHist, delPickHist: delPickHist, runPortfolio: runPortfolio, openUrl: openUrl,
    openKline: openKline, closeKline: closeKline, setKlt: setKlt, setInd: setInd,
    openTemplate: openTemplate, openTemplateSignals: openTemplateSignals, closeTsig: closeTsig, reloadTsig: reloadTsig, paperBuyBasket: paperBuyBasket,
    stratMode: function (m) { State.strat.mode = m; renderStrat(); }, syncStratCode: syncStratCode, stratChanged: stratChanged, runSingle: runSingle, runRot: runRot, aiStrat: aiStrat, aiRot: aiRot,
    paperInit: paperInit, paperConfirmReset: paperConfirmReset, paperReset: paperReset, refreshPaper: refreshPaper, openTrade: openTrade, lookupTrade: lookupTrade, relookupTrade: relookupTrade, tradeQtyInput: tradeQtyInput, tradeQuick: tradeQuick, confirmTrade: confirmTrade,
    paperExecute: paperExecute, haltPaper: haltPaper, resumePaper: resumePaper, exportDiagnostics: exportDiagnostics, runDiagnostics: runDiagnostics, saveCfg: saveCfg,
    dataApi: { quotes: API.quotes, kline: API.kline, indices: API.indices, snapshot: API.snapshot },
    deferTrade: deferTrade, cancelOrder: cancelOrder, fillPendingOrder: fillPendingOrder,
    seedStrategies: seedStrategies, openStrategyEditor: openStrategyEditor, editStrategy: editStrategy, stTypeChanged: stTypeChanged, saveStrategy: saveStrategy, saveStrategyForm: saveStrategyForm, toggleStrategy: toggleStrategy, cloneStrategyUI: cloneStrategyUI, delStrategyConfirm: delStrategyConfirm, delStrategy: delStrategy, openStrategyVersions: openStrategyVersions, rollbackStrategyUI: rollbackStrategyUI, runStrategy: runStrategy, openStrategyLogs: openStrategyLogs, openAILog: openAILog,
    stabilitySampleOnce: stabilitySampleOnce, stabilityStart: stabilityStart, stabilityStop: stabilityStop, stabilitySummary: stabilitySummary, openStability: openStability,
    exportBackup: exportBackup, restoreBackup: restoreBackup, openBackupRestore: openBackupRestore, confirmRestoreBackup: confirmRestoreBackup,
    saveAI: saveAI, testAI: testAI, clearChat: clearChat, aiApi: { endpoint: aiEndpoint, headers: aiHeaders, call: callAI }, aiSend: function () { var el = $('#aiInput'); var v = el ? el.value : ''; if (el) el.value = ''; sendAI(v); }, aiAsk: aiAsk,
    aiInput: function (el) { el.style.height = 'auto'; el.style.height = Math.min(120, el.scrollHeight) + 'px'; },
    showIntro: showIntro, introGo: introGo, introNext: introNext, closeIntro: closeIntro,
    openDiy: openDiy, saveDiy: saveDiy, delDiy: delDiy, runDiy: runDiy, runDiyForm: runDiyForm, aiDiy: aiDiy, diyReset: diyReset, diyToggle: diyToggle,
    diyApplyTemplate: diyApplyTemplate, diyQuick: diyQuick, diyToggleMore: diyToggleMore,
    diyToStrategy: diyToStrategy, deviationReport: deviationReport, aiDailyReview: aiDailyReview,
    autoArchiveTick: autoArchiveTick, toggleAutoArchive: toggleAutoArchive, toggleAutoDraft: toggleAutoDraft,
    openArchiveReport: openArchiveReport, openAutoArchiveLog: openAutoArchiveLog, openReviewDrafts: openReviewDrafts, archiveStats: archiveStats,
    setMktTab: setMktTab, toggleIndAll: toggleIndAll, industryDetail: industryDetail, conceptDetail: conceptDetail,
    klCursor: function (i) { klSetCursor(i); }, klZoom: klZoom, klPan: klPan
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();