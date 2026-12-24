/* 演唱會接駁車（林憶蓮鐵粉挑戰賽） */
/* ===== 演唱會接駁車：規則核心（遊戲、關卡產生、提示共用） ===== */
var CBCore = (function () {
  "use strict";

  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffle(arr, r) {
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(r() * (i + 1));
      var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }

  var LEVELS = 30;

  /* 每關參數：越後面越大、越多顏色、道路越緊 */
  function params(lv) {
    var i = lv - 1;
    var cols = i < 5 ? 6 : i < 13 ? 7 : i < 21 ? 8 : 9;
    var rows = cols + (i < 3 ? 0 : i < 13 ? 1 : 2) + (i % 3 === 2 ? 1 : 0);
    var k = i < 3 ? 3 : i < 8 ? 4 : i < 14 ? 5 : i < 21 ? 6 : i < 26 ? 7 : 8;
    var maxLen = i < 5 ? 3 : i < 16 ? 4 : 5;
    // 轉盤容量：模擬「有想但不完美」的玩家，前面的關卡大多數人不用加座位就能過，後面約四成
    var passRate = 0.9 - 0.5 * (i / (LEVELS - 1));
    return { cols: cols, rows: rows, k: k, maxLen: maxLen, passRate: passRate };
  }

  /* 把停車場切成一台台巴士 */
  function tile(p, r) {
    var occ = [];
    for (var y = 0; y < p.rows; y++) { occ.push([]); for (var x = 0; x < p.cols; x++) occ[y].push(false); }
    var buses = [];
    for (var y2 = 0; y2 < p.rows; y2++) {
      for (var x2 = 0; x2 < p.cols; x2++) {
        if (occ[y2][x2]) continue;
        var opts = [];
        for (var len = 2; len <= p.maxLen; len++) {
          var okH = x2 + len <= p.cols, okV = y2 + len <= p.rows;
          for (var t = 0; t < len; t++) {
            if (okH && occ[y2][x2 + t]) okH = false;
            if (okV && occ[y2 + t][x2]) okV = false;
          }
          var w = len === 2 ? 1 : len === 3 ? 1.3 : 1;
          if (okH) opts.push({ h: true, len: len, w: w });
          if (okV) opts.push({ h: false, len: len, w: w });
        }
        if (!opts.length) { occ[y2][x2] = true; continue; } // 留一格空地
        var tot = 0; opts.forEach(function (o) { tot += o.w; });
        var pick = r() * tot, o = opts[0];
        for (var q = 0; q < opts.length; q++) { pick -= opts[q].w; if (pick <= 0) { o = opts[q]; break; } }
        for (var t2 = 0; t2 < o.len; t2++) {
          if (o.h) occ[y2][x2 + t2] = true; else occ[y2 + t2][x2] = true;
        }
        buses.push({ x: x2, y: y2, len: o.len, h: o.h, front: r() < 0.5 ? 0 : 1 });
      }
    }
    return buses;
  }

  /* 產生一個關卡：巴士位置、顏色、車上乘客 */
  function generate(lv) {
    var p = params(lv);
    for (var attempt = 0; attempt < 60; attempt++) {
      var r = rng(lv * 7919 + attempt * 104729 + 17);
      var buses = tile(p, r);
      if (buses.length < p.k * 2) continue;
      if (!fixFronts(buses, p, r)) continue;
      // 顏色：盡量平均
      var cols = [];
      for (var i = 0; i < buses.length; i++) cols.push(i % p.k);
      shuffle(cols, r);
      buses.forEach(function (b, i) { b.color = cols[i]; b.cap = 4 * b.len; });
      // 乘客：以「一排 2 人」為單位，同色連成一段
      var units = [];
      for (var c = 0; c < p.k; c++) {
        var n = 0;
        buses.forEach(function (b) { if (b.color === c) n += 2 * b.len; });
        while (n > 0) {
          var run = Math.min(n, 1 + Math.floor(r() * 3));
          units.push({ c: c, n: run });
          n -= run;
        }
      }
      shuffle(units, r);
      var flat = [];
      units.forEach(function (u) { for (var t = 0; t < u.n; t++) flat.push(u.c); });
      var order = shuffle(buses.map(function (b, i) { return i; }), r);
      var pos = 0;
      order.forEach(function (bi) {
        var b = buses[bi];
        b.rows = flat.slice(pos, pos + 2 * b.len);
        pos += 2 * b.len;
      });
      // 每台車至少要有 2 排是別的顏色、也至少要有空位可以接人
      var ok = fixBuses(buses, r);
      if (!ok) continue;
      buses.forEach(function (b) {
        b.seats = [];
        b.rows.forEach(function (c) { b.seats.push(c, c); });
        b.foreign = b.seats.filter(function (c) { return c !== b.color; }).length;
        delete b.rows;
      });
      var blocks = buildBlocks(buses);
      var L = { lv: lv, p: p, k: p.k, buses: buses, blocks: blocks };
      var plan = solve(L, null, Infinity, 160);
      if (!plan) continue;
      L.cap = Math.max(plan.peak + 2, typicalPeak(L, p.passRate, r));
      L.best = plan.peak;
      L.plan = plan.moves;
      return L;
    }
    throw new Error("level gen failed " + lv);
  }

  /* ---- 車頭方向：滿座的車只能從車頭直直開出停車場，前方有車就要等 ---- */
  function cellsOf(b) {
    var out = [];
    for (var t = 0; t < b.len; t++) out.push(b.h ? [b.x + t, b.y] : [b.x, b.y + t]);
    return out;
  }
  // 車頭前方直到停車場邊緣的格子
  function pathOf(b, p) {
    var out = [], x, y;
    if (b.h) {
      y = b.y;
      if (b.front === 0) for (x = b.x - 1; x >= 0; x--) out.push([x, y]);
      else for (x = b.x + b.len; x < p.cols; x++) out.push([x, y]);
    } else {
      x = b.x;
      if (b.front === 0) for (y = b.y - 1; y >= 0; y--) out.push([x, y]);
      else for (y = b.y + b.len; y < p.rows; y++) out.push([x, y]);
    }
    return out;
  }
  function occGrid(buses, p, gone) {
    var g = [];
    for (var y = 0; y < p.rows; y++) g.push(new Array(p.cols).fill(-1));
    buses.forEach(function (b, i) {
      if (gone && gone[i]) return;
      cellsOf(b).forEach(function (c) { g[c[1]][c[0]] = i; });
    });
    return g;
  }
  function pathClear(buses, p, i, gone) {
    var g = occGrid(buses, p, gone);
    return pathOf(buses[i], p).every(function (c) { return g[c[1]][c[0]] < 0; });
  }
  // 確認所有車最後都開得出去（不會兩台車頭對頭互卡）
  function exitOrder(buses, p) {
    var gone = new Array(buses.length).fill(false), left = buses.length, order = [];
    while (left) {
      var moved = false;
      for (var i = 0; i < buses.length; i++) {
        if (gone[i] || !pathClear(buses, p, i, gone)) continue;
        gone[i] = true; left--; moved = true; order.push(i);
      }
      if (!moved) return { ok: false, gone: gone };
    }
    return { ok: true, order: order };
  }
  function fixFronts(buses, p, r) {
    // 先讓車頭偏向比較近的出口
    buses.forEach(function (b) {
      var a = b.h ? b.x : b.y, n = b.h ? p.cols : p.rows;
      var toStart = a, toEnd = n - (a + b.len);
      b.front = r() < 0.65 ? (toStart <= toEnd ? 0 : 1) : (r() < 0.5 ? 0 : 1);
    });
    for (var tries = 0; tries < 200; tries++) {
      var res = exitOrder(buses, p);
      if (res.ok) return true;
      var stuck = [];
      res.gone.forEach(function (g, i) { if (!g) stuck.push(i); });
      var b = buses[stuck[Math.floor(r() * stuck.length)]];
      b.front = 1 - b.front;
    }
    return false;
  }

  function fixBuses(buses, r) {
    for (var pass = 0; pass < 4; pass++) {
      var bad = false;
      for (var i = 0; i < buses.length; i++) {
        var b = buses[i];
        var f = b.rows.filter(function (c) { return c !== b.color; }).length;
        if (f >= Math.min(2, b.rows.length)) continue;
        bad = true;
        // 跟別台交換一排
        var cand = shuffle(buses.map(function (x, j) { return j; }), r);
        for (var q = 0; q < cand.length; q++) {
          var o = buses[cand[q]];
          if (o === b) continue;
          var vi = o.rows.findIndex(function (c) { return c !== b.color && c !== o.color; });
          var ui = b.rows.indexOf(b.color);
          if (vi < 0 || ui < 0) continue;
          var t = o.rows[vi]; o.rows[vi] = b.rows[ui]; b.rows[ui] = t;
          break;
        }
      }
      if (!bad) return true;
    }
    return buses.every(function (b) {
      return b.rows.filter(function (c) { return c !== b.color; }).length >= 2;
    });
  }

  /* ---- 坐錯車的歌迷：同一台車裡連在一起、同顏色的一段算一組 ---- */
  function buildBlocks(buses) {
    var blocks = [];
    buses.forEach(function (b, bi) {
      b.blockIds = [];
      b.seatBlock = new Array(b.seats.length).fill(-1);
      var cols = b.seats.length / 2, cur = null;
      for (var j = 0; j < cols; j++) {
        var c = b.seats[2 * j];
        if (c === b.color) { cur = null; continue; }
        if (!cur || cur.c !== c) {
          cur = { id: blocks.length, bus: bi, c: c, seats: [] };
          blocks.push(cur);
          b.blockIds.push(cur.id);
        }
        cur.seats.push(2 * j, 2 * j + 1);
        b.seatBlock[2 * j] = b.seatBlock[2 * j + 1] = cur.id;
      }
    });
    blocks.forEach(function (k) { k.n = k.seats.length; });
    return blocks;
  }

  /* ---- 道路人數：s[c] 已下車的 c 色歌迷，d[c] c 色車空出來的位子 ----
     道路上的人 = Σ max(0, s[c] − d[c])（有位子的人會自己上車） */
  function newAcc(k) { return { s: new Array(k).fill(0), d: new Array(k).fill(0), road: 0 }; }
  function over(s, d) { return s > d ? s - d : 0; }
  function deltaOf(acc, L, blk) {
    var x = blk.c, b = L.buses[blk.bus].color, n = blk.n;
    return over(acc.s[x] + n, acc.d[x]) - over(acc.s[x], acc.d[x]) +
           over(acc.s[b], acc.d[b] + n) - over(acc.s[b], acc.d[b]);
  }
  function addBlock(acc, L, blk) {
    acc.road += deltaOf(acc, L, blk);
    acc.s[blk.c] += blk.n;
    acc.d[L.buses[blk.bus].color] += blk.n;
  }
  function roadAfter(acc, L, blk) { return acc.road + deltaOf(acc, L, blk); }

  function typicalPeak(L, passRate, r) {
    var peaks = [];
    for (var t = 0; t < 120; t++) {
      var acc = newAcc(L.k), rem = L.blocks.map(function (b, i) { return i; }), peak = 0;
      while (rem.length) {
        var k = 0;
        if (r() < 0.4) k = Math.floor(r() * rem.length);
        else {
          var best = 1e9;
          for (var j = 0; j < rem.length; j++) {
            var v = roadAfter(acc, L, L.blocks[rem[j]]) + r() * 3;
            if (v < best) { best = v; k = j; }
          }
        }
        var bi = rem.splice(k, 1)[0];
        addBlock(acc, L, L.blocks[bi]);
        if (acc.road > peak) peak = acc.road;
      }
      peaks.push(peak);
    }
    peaks.sort(function (a, b) { return a - b; });
    return peaks[Math.min(peaks.length - 1, Math.floor(passRate * peaks.length))];
  }

  /* 光束搜尋：找一個讓道路人數峰值最低的點擊順序（done：已點過的組） */
  function solve(L, done, cap, width) {
    var n = L.blocks.length;
    var zr = rng(9173), z1 = [], z2 = [];
    for (var q = 0; q < n; q++) { z1.push((zr() * 4294967296) >>> 0); z2.push((zr() * 4294967296) >>> 0); }
    var start = { done: new Uint8Array(n), acc: newAcc(L.k), peak: 0, h1: 0, h2: 0, parent: null, mv: -1 };
    var left = n;
    if (done) for (var i0 = 0; i0 < n; i0++) if (done[i0]) {
      start.done[i0] = 1; addBlock(start.acc, L, L.blocks[i0]); left--;
      start.h1 ^= z1[i0]; start.h2 ^= z2[i0];
    }
    start.peak = start.acc.road;
    var beam = [start];
    for (var s = 0; s < left; s++) {
      var next = [], seen = new Set();
      for (var bi = 0; bi < beam.length; bi++) {
        var st = beam[bi];
        for (var i = 0; i < n; i++) {
          if (st.done[i]) continue;
          var rd = roadAfter(st.acc, L, L.blocks[i]);
          if (rd > cap) continue;
          var h1 = (st.h1 ^ z1[i]) >>> 0, h2 = (st.h2 ^ z2[i]) >>> 0;
          var key = h1 + ":" + h2;
          if (seen.has(key)) continue;
          seen.add(key);
          next.push({ st: st, i: i, road: rd, peak: Math.max(st.peak, rd), h1: h1, h2: h2 });
        }
      }
      if (!next.length) return null;
      next.sort(function (a, b) { return a.peak - b.peak || a.road - b.road; });
      if (next.length > width) next.length = width;
      beam = next.map(function (m) {
        var acc = { s: m.st.acc.s.slice(), d: m.st.acc.d.slice(), road: m.st.acc.road };
        addBlock(acc, L, L.blocks[m.i]);
        var dn = m.st.done.slice(); dn[m.i] = 1;
        return { done: dn, acc: acc, peak: m.peak, h1: m.h1, h2: m.h2, parent: m.st, mv: m.i };
      });
    }
    var moves = [], node = beam[0];
    while (node && node.mv >= 0) { moves.unshift(node.mv); node = node.parent; }
    return { peak: beam[0].peak, moves: moves };
  }

  return {
    LEVELS: LEVELS, pathClear: pathClear, pathOf: pathOf, cellsOf: cellsOf, exitOrder: exitOrder, params: params, generate: generate, solve: solve,
    newAcc: newAcc, addBlock: addBlock, roadAfter: roadAfter, buildBlocks: buildBlocks, rng: rng
  };
})();
if (typeof module !== "undefined" && module.exports) module.exports = CBCore;

/* ===== 演唱會接駁車：畫面與操作 ===== */
(function () {
  "use strict";
  if (typeof document === "undefined") return;
  var C = CBCore;
  var $ = function (id) { return document.getElementById(id); };

  /* 歌迷／車身顏色（不使用紫色） */
  var COLORS = [
    { name: "紅", fill: "#E14B3B", dark: "#A3302A", light: "#F7C4BC" },
    { name: "黃", fill: "#F2C12E", dark: "#A97F0E", light: "#FBE7A6" },
    { name: "藍", fill: "#2F6CD8", dark: "#1C4597", light: "#BCD0F4" },
    { name: "綠", fill: "#3EA54E", dark: "#236F31", light: "#BFE4C4" },
    { name: "粉", fill: "#EE6F9C", dark: "#B4416A", light: "#F9CADB" },
    { name: "青", fill: "#17B2A6", dark: "#0E7C74", light: "#B3E8E3" },
    { name: "橘", fill: "#F0862A", dark: "#AE5A12", light: "#FAD3AE" },
    { name: "白", fill: "#F6F1E6", dark: "#9C927F", light: "#FFFFFF" }
  ];
  var W = 400;
  var BOOSTS = 2;           // 每關可加座位次數
  var HINTS = 3;
  var LISTEN_SEC = 15;      // 加座位要先聽幾秒林憶蓮的歌
  var KEY = { done: "cb_done", stars: "cb_stars", best: "cb_best", mute: "cb_mute", name: "cb_name" };

  function load(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function fmt(sec) { sec = Math.round(sec); return Math.floor(sec / 60) + ":" + ("0" + (sec % 60)).slice(-2); }

  /* ---------- 專輯資料 ---------- */
  var ALBUMS = [];
  var albumsReady = Promise.resolve();     // [{name, cover, songs:[{title, preview}]}]
  var coverImgs = {};
  function coverImg(src) {
    if (!coverImgs[src]) { var im = new Image(); im.src = src; coverImgs[src] = im; }
    return coverImgs[src];
  }

  /* ---------- 音效 ---------- */
  var actx = null, muted = load(KEY.mute, false);
  function beep(freq, dur, type, vol) {
    if (muted) return;
    try {
      if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
      var o = actx.createOscillator(), g = actx.createGain();
      o.type = type || "sine"; o.frequency.value = freq;
      g.gain.setValueAtTime(vol || 0.06, actx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + dur);
      o.connect(g); g.connect(actx.destination);
      o.start(); o.stop(actx.currentTime + dur);
    } catch (e) {}
  }
  function horn() { beep(392, 0.16, "square", 0.04); setTimeout(function () { beep(523, 0.22, "square", 0.04); }, 140); }

  /* ---------- 遊戲狀態 ---------- */
  var cache = {};
  var S = null;
  var canvas, ctx, dpr = 1, raf = 0, lastT = 0, speed = 1;

  function getLevel(lv) {
    if (!cache[lv]) cache[lv] = C.generate(lv);
    return cache[lv];
  }

  function concertsFor(lv, k) {
    var r = C.rng(lv * 3571 + 11);
    var pool = ALBUMS.slice();
    var out = [];
    for (var c = 0; c < k; c++) {
      if (!pool.length) pool = ALBUMS.slice();
      var a = pool.splice(Math.floor(r() * pool.length), 1)[0];
      out.push(a || { name: "林憶蓮", cover: "", songs: [] });
    }
    return out;
  }

  function startLevel(lv) {
    var L = getLevel(lv);
    var p = L.p;
    var cell = Math.floor((W - 24) / p.cols);
    var bw = cell * p.cols, bh = cell * p.rows;
    var bx = Math.round((W - bw) / 2), by = 14;
    var roadY = by + bh + 34, roadH = 104;
    var H = roadY + roadH + 14;
    S = {
      lv: lv, L: L, p: p, k: L.k, cap: L.cap,
      cell: cell, bx: bx, by: by, bw: bw, bh: bh, H: H,
      road: { x: 14, y: roadY, w: W - 28, h: roadH },
      acc: C.newAcc(L.k),
      buses: L.buses.map(function (b, i) {
        return {
          i: i, x: b.x, y: b.y, len: b.len, h: b.h, front: b.front, color: b.color,
          seats: b.seats.slice(), cur: b.seats.slice(), reserved: new Array(b.seats.length).fill(false),
          seatBlock: b.seatBlock, state: "park", t: 0, shake: 0
        };
      }),
      agents: [], done: new Uint8Array(L.blocks.length), overflow: false, overflowAt: 0,
      concerts: concertsFor(lv, L.k),
      busTotal: new Array(L.k).fill(0), busGone: new Array(L.k).fill(0),
      hints: HINTS, boosts: BOOSTS, usedHint: false, usedBoost: false,
      moves: 0, started: 0, elapsed: 0, ended: false, stuck: false,
      hintBlock: -1, hintUntil: 0
    };
    S.buses.forEach(function (b) { S.busTotal[b.color]++; });
    S.concerts.forEach(function (a) { if (a.cover) coverImg(a.cover); });
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(S.H * dpr);
    canvas.style.aspectRatio = W + " / " + S.H;
    $("cbLevelLabel").textContent = "第 " + lv + " 關";
    $("cbDiff").textContent = diffLabel(lv);
    $("cbResult").hidden = true;
    $("cbStuck").hidden = true;
    $("cbListen").hidden = true;
    setMsg("點車上坐錯車的歌迷，那一段同色的歌迷就會下車到轉盤");
    renderLegend();
    updateHud();
  }
  function diffLabel(lv) {
    return lv <= 5 ? "暖身場" : lv <= 12 ? "小巨蛋" : lv <= 20 ? "紅館" : lv <= 26 ? "體育場" : "世界巡迴";
  }

  /* ---------- 幾何 ---------- */
  function busRect(b) {
    var c = S.cell;
    return {
      x: S.bx + b.x * c + 2, y: S.by + b.y * c + 2,
      w: (b.h ? b.len : 1) * c - 4, h: (b.h ? 1 : b.len) * c - 4
    };
  }
  // 依「沿車身方向 a（0=車頭）、橫向 s（0..1）」換成畫面座標
  function busGeom(b) {
    var r = busRect(b), c = S.cell;
    var along = b.h ? r.w : r.h, cross = b.h ? r.h : r.w;
    var fz = Math.round(c * 0.36), bz = Math.round(c * 0.1);
    return { r: r, along: along, cross: cross, fz: fz, bz: bz };
  }
  function toXY(b, g, a, s) {
    // a：從車頭量起的距離；s：橫向距離
    var r = g.r, along;
    if (b.h) {
      along = b.front === 0 ? r.x + a : r.x + r.w - a;
      return [along, r.y + s];
    }
    along = b.front === 0 ? r.y + a : r.y + r.h - a;
    return [r.x + s, along];
  }
  function seatXY(b, idx) {
    var g = busGeom(b);
    var cols = 2 * b.len, col = Math.floor(idx / 2), side = idx % 2;
    var trayA = g.along - g.fz - g.bz - 4, trayC = g.cross - 8;
    var a = g.fz + 2 + (col + 0.5) * trayA / cols;
    var s = 4 + (side + 0.5) * trayC / 2;
    return toXY(b, g, a, s);
  }
  function seatR(b) {
    var g = busGeom(b);
    var trayA = g.along - g.fz - g.bz - 4, trayC = g.cross - 8;
    return Math.max(3, Math.min(trayA / (2 * b.len), trayC / 2) * 0.43);
  }

  /* 環狀道路（跑道形） */
  function roadGeom() {
    var R = S.road, rad = R.h / 2 - 13;
    var cy = R.y + R.h / 2, x1 = R.x + R.h / 2, x2 = R.x + R.w - R.h / 2;
    return { rad: rad, cy: cy, x1: x1, x2: x2, len: 2 * (x2 - x1) + 2 * Math.PI * rad };
  }
  function roadPoint(d) {
    var g = roadGeom(), L = g.len, s = g.x2 - g.x1, arc = Math.PI * g.rad;
    d = ((d % L) + L) % L;
    if (d < s) return [g.x1 + d, g.cy - g.rad];
    d -= s;
    if (d < arc) { var a = -Math.PI / 2 + d / g.rad; return [g.x2 + Math.cos(a) * g.rad, g.cy + Math.sin(a) * g.rad]; }
    d -= arc;
    if (d < s) return [g.x2 - d, g.cy + g.rad];
    d -= s;
    var a2 = Math.PI / 2 + d / g.rad;
    return [g.x1 + Math.cos(a2) * g.rad, g.cy + Math.sin(a2) * g.rad];
  }

  /* ---------- 規則 ---------- */
  // 轉盤上（已經站上去、還沒有位子可坐）的歌迷
  function ringCount() {
    var n = 0;
    S.agents.forEach(function (a) { if (a.state === "road" && !a.target) n++; });
    return n;
  }
  function queueCount() {
    var n = 0;
    S.agents.forEach(function (a) { if (a.state === "queue") n++; });
    return n;
  }

  // 點了某一格歌迷：只有那一段同色的歌迷下車，先走到下方轉盤
  function tapBlock(b, id) {
    if (S.ended || S.overflow || S.done[id]) return;
    var blk = S.L.blocks[id];
    if (!S.started) S.started = performance.now();
    S.moves++;
    S.done[id] = 1;
    C.addBlock(S.acc, S.L, blk);
    if (S.hintBlock === id) S.hintBlock = -1;
    blk.seats.forEach(function (idx, n) {
      var xy = seatXY(b, idx);
      var c = b.cur[idx];
      b.cur[idx] = null;
      S.agents.push({ c: c, x: xy[0], y: xy[1], state: "wait", delay: n * 45, target: null, d: 0, home: b, seat: idx });
    });
    beep(660, 0.08, "triangle", 0.05);
    dispatch();
    updateHud();
  }

  // 轉盤上的歌迷，看到自己那場演唱會的車有空位就走過去坐
  function dispatch() {
    S.buses.forEach(function (b) {
      if (b.state !== "park") return;
      for (var i = 0; i < b.cur.length; i++) {
        if (b.cur[i] != null || b.reserved[i]) continue;
        if (S.agents.some(function (a) { return a.state === "wait" && a.home === b && a.seat === i; })) continue;
        var best = null, bd = 1e9;
        var sxy = seatXY(b, i);
        S.agents.forEach(function (a) {
          if (a.target || a.c !== b.color || (a.state !== "road" && a.state !== "queue")) return;
          var dd = Math.hypot(a.x - sxy[0], a.y - sxy[1]);
          if (dd < bd) { bd = dd; best = a; }
        });
        if (!best) continue;
        best.target = { b: b, i: i };
        b.reserved[i] = true;
        best.state = "toBus";
      }
    });
  }

  function seatFilled(b) {
    if (b.cur.every(function (c) { return c === b.color; })) b.state = "full";
  }

  function tryDepart() {
    var gone = S.buses.map(function (b) { return b.state === "gone" || b.state === "leaving"; });
    S.buses.forEach(function (b) {
      if (b.state !== "full") return;
      if (!C.pathClear(S.L.buses, S.p, b.i, gone)) return;
      b.state = "leaving"; b.t = 0;
      gone[b.i] = true;
      horn();
      var a = S.concerts[b.color];
      var song = a.songs.length ? a.songs[Math.floor(Math.random() * a.songs.length)].title : "";
      toast("🎤 《" + a.name + "》演唱會接駁車滿座出發！" + (song ? "車上大合唱〈" + song + "〉" : ""));
    });
  }

  function busGoneDone(b) {
    b.state = "gone";
    S.busGone[b.color]++;
    renderLegend();
    if (S.buses.every(function (x) { return x.state === "gone"; })) win();
  }

  /* ---------- 動畫更新 ---------- */
  var WALK = 0.30, RUN = 0.055;
  function entryOf(a) {
    var rg = roadGeom();
    return [Math.max(rg.x1, Math.min(rg.x2, a.x)), rg.cy - rg.rad];
  }
  function update(dt) {
    var rg = roadGeom();
    for (var i = S.agents.length - 1; i >= 0; i--) {
      var a = S.agents[i];
      if (a.state === "wait") {
        a.delay -= dt;
        if (a.delay <= 0) { a.state = "toRoad"; dispatch(); }
        continue;
      }
      if (a.state === "toRoad") {
        var e = entryOf(a);
        if (step(a, e[0], e[1], WALK * dt)) {
          a.d = e[0] - rg.x1;
          a.state = "road";
          dispatch();
          if (!a.target && ringCount() > S.cap && S.acc.road > S.cap) {
            // 轉盤客滿：在入口排隊
            a.state = "queue";
            a.qx = e[0] + (Math.random() - 0.5) * 26;
            a.qy = rg.cy - rg.rad - 16 - Math.random() * 12;
            if (!S.overflow) { S.overflow = true; S.overflowAt = performance.now(); }
          }
        }
      } else if (a.state === "queue") {
        step(a, a.qx, a.qy, WALK * 0.5 * dt);
      } else if (a.state === "road") {
        a.d += RUN * dt;
        var pt = roadPoint(a.d); a.x = pt[0]; a.y = pt[1];
      } else if (a.state === "toBus") {
        var sxy = seatXY(a.target.b, a.target.i);
        if (step(a, sxy[0], sxy[1], WALK * dt)) {
          var b = a.target.b;
          b.cur[a.target.i] = a.c;
          b.reserved[a.target.i] = false;
          S.agents.splice(i, 1);
          beep(880 + Math.random() * 120, 0.04, "sine", 0.03);
          seatFilled(b);
        }
      }
    }
    // 排隊的人，轉盤有空位就站上去
    S.agents.forEach(function (a) {
      if (a.state === "queue" && ringCount() < S.cap) {
        a.state = "road"; a.d = Math.max(0, a.x - rg.x1);
        dispatch();
      }
    });
    if (queueCount() === 0) S.overflow = false;
    else if (!S.overflow) { S.overflow = true; S.overflowAt = performance.now(); }
    tryDepart();
    S.buses.forEach(function (b) {
      if (b.shake > 0) b.shake = Math.max(0, b.shake - dt / 450);
      if (b.state === "leaving") {
        b.t += dt / 900;
        if (b.t >= 1) busGoneDone(b);
      }
    });
    if (S.started && !S.ended) S.elapsed = (performance.now() - S.started) / 1000;
    if (S.overflow && !S.ended && $("cbStuck").hidden && $("cbListen").hidden &&
        performance.now() - S.overflowAt > 700 && !S.agents.some(function (a) { return a.state === "wait" || a.state === "toRoad"; })) {
      showStuck();
    }
  }
  function step(a, tx, ty, d) {
    var dx = tx - a.x, dy = ty - a.y, L = Math.hypot(dx, dy);
    if (L <= d) { a.x = tx; a.y = ty; return true; }
    a.x += dx / L * d; a.y += dy / L * d;
    return false;
  }

  /* ---------- 繪圖 ---------- */
  var sprite = {};
  function fanSprite(c, r) {
    var key = c + "_" + r.toFixed(1);
    if (sprite[key]) return sprite[key];
    var col = COLORS[c], s = Math.ceil((r * 2 + 4) * dpr);
    var cv = document.createElement("canvas"); cv.width = cv.height = s;
    var g = cv.getContext("2d"); g.scale(dpr, dpr);
    var m = r + 2;
    g.fillStyle = "rgba(20,20,30,.22)";
    g.beginPath(); g.arc(m + 0.6, m + 1.1, r, 0, 7); g.fill();
    var gr = g.createRadialGradient(m - r * 0.35, m - r * 0.4, r * 0.1, m, m, r);
    gr.addColorStop(0, col.light); gr.addColorStop(0.45, col.fill); gr.addColorStop(1, col.dark);
    g.fillStyle = gr;
    g.beginPath(); g.arc(m, m, r, 0, 7); g.fill();
    g.strokeStyle = "rgba(0,0,0,.18)"; g.lineWidth = 0.7; g.stroke();
    sprite[key] = cv;
    return cv;
  }
  function drawFan(x, y, c, r) {
    var sp = fanSprite(c, r);
    ctx.drawImage(sp, x - r - 2, y - r - 2, r * 2 + 4, r * 2 + 4);
  }
  function drawWalker(x, y, c) {
    var col = COLORS[c];
    ctx.fillStyle = col.dark;
    ctx.beginPath(); ctx.ellipse(x, y + 3.2, 3.6, 4.4, 0, 0, 7); ctx.fill();
    drawFan(x, y - 2.5, c, 3.6);
  }
  function rr(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  function drawBus(b, now) {
    var g = busGeom(b), r = g.r, col = COLORS[b.color];
    ctx.save();
    var ox = 0, oy = 0, alpha = 1;
    if (b.shake > 0) ox = Math.sin(now / 22) * 3 * b.shake;
    if (b.state === "leaving") {
      var t = b.t, dist = t * t * (S.cell * 6);
      var dir = b.front === 0 ? -1 : 1;
      if (b.h) ox += dir * dist; else oy += dir * dist;
      alpha = Math.max(0, 1 - t * 1.1);
    }
    ctx.globalAlpha = alpha;
    ctx.translate(ox, oy);
    var rad = Math.min(9, S.cell * 0.24);
    // 影子
    ctx.fillStyle = "rgba(40,36,30,.16)";
    rr(r.x + 1.5, r.y + 2.5, r.w, r.h, rad); ctx.fill();
    // 車身
    ctx.fillStyle = col.fill;
    rr(r.x, r.y, r.w, r.h, rad); ctx.fill();
    ctx.strokeStyle = col.dark; ctx.lineWidth = 1.5; ctx.stroke();
    // 車頭：擋風玻璃＋封面當路線牌
    var fz = g.fz, ws;
    if (b.h) ws = b.front === 0 ? [r.x + 2, r.y + 3, fz - 3, r.h - 6] : [r.x + r.w - fz + 1, r.y + 3, fz - 3, r.h - 6];
    else ws = b.front === 0 ? [r.x + 3, r.y + 2, r.w - 6, fz - 3] : [r.x + 3, r.y + r.h - fz + 1, r.w - 6, fz - 3];
    ctx.fillStyle = "#2A3340";
    rr(ws[0], ws[1], ws[2], ws[3], Math.min(5, rad * 0.6)); ctx.fill();
    var im = S.concerts[b.color].cover ? coverImg(S.concerts[b.color].cover) : null;
    var sz = Math.min(ws[2], ws[3]) - 3;
    if (im && im.complete && im.naturalWidth && sz > 5) {
      ctx.drawImage(im, ws[0] + (ws[2] - sz) / 2, ws[1] + (ws[3] - sz) / 2, sz, sz);
    }
    // 車燈
    ctx.fillStyle = "#FFE9A8";
    var hl = 2.2;
    if (b.h) {
      var hx = b.front === 0 ? r.x + 1.2 : r.x + r.w - 1.2;
      [r.y + 4, r.y + r.h - 4].forEach(function (yy) { ctx.beginPath(); ctx.arc(hx, yy, hl, 0, 7); ctx.fill(); });
    } else {
      var hy = b.front === 0 ? r.y + 1.2 : r.y + r.h - 1.2;
      [r.x + 4, r.x + r.w - 4].forEach(function (xx) { ctx.beginPath(); ctx.arc(xx, hy, hl, 0, 7); ctx.fill(); });
    }
    // 座位區
    var trayA = g.along - g.fz - g.bz - 4, trayC = g.cross - 8;
    var p0 = toXY(b, g, g.fz + 2, 4), p1 = toXY(b, g, g.fz + 2 + trayA, 4 + trayC);
    var tx = Math.min(p0[0], p1[0]), ty = Math.min(p0[1], p1[1]);
    ctx.fillStyle = "rgba(255,253,247,.88)";
    rr(tx, ty, Math.abs(p1[0] - p0[0]), Math.abs(p1[1] - p0[1]), 4); ctx.fill();
    var sr = seatR(b);
    for (var i = 0; i < b.cur.length; i++) {
      var xy = seatXY(b, i);
      if (b.cur[i] != null) drawFan(xy[0], xy[1], b.cur[i], sr);
      else {
        // 空位：用車身顏色淡淡標出，等同色歌迷來坐
        ctx.fillStyle = col.light;
        ctx.beginPath(); ctx.arc(xy[0], xy[1], sr * 0.85, 0, 7); ctx.fill();
        ctx.strokeStyle = col.fill; ctx.lineWidth = 1; ctx.setLineDash([2, 2]); ctx.stroke(); ctx.setLineDash([]);
      }
    }
    // 滿座但前方被擋住
    if (b.state === "full") {
      var pulse = 0.5 + 0.5 * Math.sin(now / 260);
      ctx.strokeStyle = "rgba(255,255,255," + (0.5 + 0.4 * pulse) + ")";
      ctx.lineWidth = 2;
      rr(r.x + 1, r.y + 1, r.w - 2, r.h - 2, rad); ctx.stroke();
    }
    // 提示
    if (S.hintBlock >= 0 && now < S.hintUntil && S.L.blocks[S.hintBlock].bus === b.i) {
      var k = 0.5 + 0.5 * Math.sin(now / 160);
      ctx.strokeStyle = "rgba(224,176,66," + (0.6 + 0.4 * k) + ")";
      ctx.lineWidth = 3;
      S.L.blocks[S.hintBlock].seats.forEach(function (idx) {
        var xy = seatXY(b, idx);
        ctx.beginPath(); ctx.arc(xy[0], xy[1], sr + 2.5, 0, 7); ctx.stroke();
      });
    }
    ctx.restore();
  }

  function drawRoad(now) {
    var R = S.road, g = roadGeom();
    var n = ringCount(), qn = queueCount();
    // 外圈柏油
    ctx.fillStyle = "rgba(40,36,30,.14)";
    rr(R.x + 2, R.y + 4, R.w, R.h, R.h / 2); ctx.fill();
    ctx.fillStyle = "#565E6B";
    rr(R.x, R.y, R.w, R.h, R.h / 2); ctx.fill();
    ctx.strokeStyle = "#F6F2EA"; ctx.lineWidth = 3; ctx.stroke();
    // 中線
    ctx.save();
    ctx.setLineDash([7, 7]); ctx.strokeStyle = "rgba(255,255,255,.28)"; ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (var d = 0; d <= g.len; d += 4) { var p = roadPoint(d); if (d === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]); }
    ctx.closePath(); ctx.stroke();
    ctx.restore();
    // 中間島：人數
    var ix = R.x + 28, iy = R.y + 27, iw = R.w - 56, ih = R.h - 54;
    ctx.fillStyle = "#FBF8F1";
    rr(ix, iy, iw, ih, ih / 2); ctx.fill();
    var ratio = n / S.cap;
    var colr = ratio >= 1 ? "#C8372D" : ratio >= 0.75 ? "#C97A1E" : "#4A5562";
    var sc = 1;
    if (ratio >= 1) sc = 1 + 0.05 * Math.sin(now / 90);
    ctx.save();
    ctx.translate(W / 2, iy + ih / 2);
    ctx.scale(sc, sc);
    ctx.fillStyle = colr;
    ctx.font = '700 22px "Noto Sans TC", sans-serif';
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(n + " / " + S.cap, 0, 1);
    ctx.restore();
    ctx.fillStyle = "#8A8F98";
    ctx.font = '500 10px "Noto Sans TC", sans-serif';
    ctx.textAlign = "left"; ctx.textBaseline = "middle";
    ctx.fillText("轉盤上的歌迷", ix + 14, iy + ih / 2 + 1);
    if (qn) {
      ctx.fillStyle = "#C8372D";
      ctx.font = '700 11px "Noto Sans TC", sans-serif';
      ctx.textAlign = "right";
      ctx.fillText("+" + qn + " 擠不上去", ix + iw - 14, iy + ih / 2 + 1);
    }
  }

  function draw(now) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, S.H);
    // 停車場
    ctx.fillStyle = "#E7E1D4";
    rr(S.bx - 6, S.by - 6, S.bw + 12, S.bh + 12, 12); ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,.55)"; ctx.lineWidth = 1;
    for (var x = 0; x <= S.p.cols; x++) {
      ctx.beginPath(); ctx.moveTo(S.bx + x * S.cell, S.by); ctx.lineTo(S.bx + x * S.cell, S.by + S.bh); ctx.stroke();
    }
    // 出口標示：停車場與道路之間
    ctx.fillStyle = "#C9C1AF";
    ctx.font = '600 10px "Noto Sans TC", sans-serif';
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText("▼ 下車的歌迷先到轉盤，再去坐自己的車 ▼", W / 2, S.by + S.bh + 17);
    drawRoad(now);
    var leaving = [];
    S.buses.forEach(function (b) {
      if (b.state === "gone") return;
      if (b.state === "leaving") leaving.push(b); else drawBus(b, now);
    });
    leaving.forEach(function (b) { drawBus(b, now); });
    // 走動中的歌迷
    S.agents.forEach(function (a) {
      if (a.state === "wait") {
        var r = seatR(a.home);
        drawFan(a.x, a.y, a.c, r);
      } else drawWalker(a.x, a.y, a.c);
    });
  }

  function loop(t) {
    raf = requestAnimationFrame(loop);
    if (!S) return;
    var dt = Math.min(50, t - (lastT || t)) * speed;
    lastT = t;
    update(dt);
    draw(t);
    if ((t | 0) % 4 === 0) updateHud();
  }

  /* ---------- 介面 ---------- */
  function setMsg(s) { $("cbMsg").textContent = s; }
  var toastTimer = 0;
  function toast(s) {
    var el = $("cbToast");
    el.textContent = s;
    el.style.top = Math.max(2, (S.by + S.bh - 40) / S.H * 100) + "%";
    el.hidden = false;
    el.classList.remove("show"); void el.offsetWidth; el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 2600);
  }
  function updateHud() {
    if (!S) return;
    var left = S.buses.filter(function (b) { return b.state !== "gone"; }).length;
    $("cbBusLeft").textContent = "🚌 剩 " + left + " 台";
    $("cbTime").textContent = "⏱ " + fmt(S.elapsed);
    $("cbMoves").textContent = "點車 " + S.moves + " 次";
    $("cbHintBtn").textContent = "💡 提示（剩 " + S.hints + " 次）";
    $("cbHintBtn").disabled = S.hints <= 0 || S.ended;
    $("cbBoostBtn").textContent = "🎧 聽歌加座位（剩 " + S.boosts + " 次）";
    $("cbBoostBtn").disabled = S.boosts <= 0 || S.ended;
  }
  function renderLegend() {
    var html = "";
    S.concerts.forEach(function (a, c) {
      var col = COLORS[c];
      var done = S.busGone[c] >= S.busTotal[c];
      var edge = c === 7 ? col.dark : col.fill; // 白色車要用深色邊才看得到
      html += '<div class="cb-chip' + (done ? " done" : "") + '" style="--c:' + edge + ";--cd:" + col.dark + '">' +
        (a.cover ? '<img src="' + esc(a.cover) + '" alt="">' : "") +
        '<span class="cb-chip-name">' + esc(a.name) + "</span>" +
        '<span class="cb-chip-cnt">' + S.busGone[c] + "/" + S.busTotal[c] + "</span></div>";
    });
    $("cbLegend").innerHTML = html;
  }

  function hint() {
    if (S.ended || S.hints <= 0) return;
    if (S.overflow) return;
    var plan = C.solve(S.L, S.done, S.cap, 120) || C.solve(S.L, S.done, Infinity, 80);
    if (!plan || !plan.moves.length) return;
    S.hints--; S.usedHint = true;
    S.hintBlock = plan.moves[0];
    S.hintUntil = performance.now() + 4000;
    setMsg("試試看發光的那幾位歌迷");
    updateHud();
  }

  /* 聽一段林憶蓮的歌，換道路加座位 */
  var listenAudio = null, listenTimer = 0;
  function startListen() {
    if (S.ended || S.boosts <= 0) return;
    var pool = [];
    S.concerts.forEach(function (a) { a.songs.forEach(function (s) { if (s.preview) pool.push({ s: s, a: a }); }); });
    if (!pool.length) ALBUMS.forEach(function (a) { a.songs.forEach(function (s) { if (s.preview) pool.push({ s: s, a: a }); }); });
    var pick = pool[Math.floor(Math.random() * pool.length)];
    var add = Math.max(4, Math.ceil(S.L.cap * 0.3));
    $("cbStuck").hidden = true;
    $("cbListen").hidden = false;
    setTimeout(function () { $("cbListen").querySelector(".cb-ask-card").scrollIntoView({ behavior: "smooth", block: "center" }); }, 30);
    $("cbListenCover").src = pick ? pick.a.cover : "";
    $("cbListenSong").textContent = pick ? "〈" + pick.s.title + "〉" : "";
    $("cbListenAlbum").textContent = pick ? "《" + pick.a.name + "》" : "";
    $("cbListenAdd").textContent = add;
    var btn = $("cbListenDone");
    btn.disabled = true;
    var left = LISTEN_SEC;
    btn.textContent = "再聽 " + left + " 秒";
    try {
      if (listenAudio) listenAudio.pause();
      listenAudio = new Audio(pick.s.preview);
      listenAudio.volume = 0.8;
      var pr = listenAudio.play();
      if (pr && pr.catch) pr.catch(function () {});
    } catch (e) {}
    clearInterval(listenTimer);
    listenTimer = setInterval(function () {
      // 音檔還沒開始播（載入中）就先不倒數
      if (listenAudio && !listenAudio.paused && listenAudio.currentTime <= 0 && !listenAudio.error) return;
      left--;
      if (left > 0) { btn.textContent = "再聽 " + left + " 秒"; return; }
      clearInterval(listenTimer);
      btn.disabled = false;
      btn.textContent = "🎉 轉盤加大 +" + add;
    }, 1000);
    btn.onclick = function () {
      clearInterval(listenTimer);
      if (listenAudio) listenAudio.pause();
      $("cbListen").hidden = true;
      S.boosts--; S.usedBoost = true;
      S.cap += add;
      S.overflow = false;
      setMsg("轉盤加大了！現在可以站 " + S.cap + " 位歌迷");
      updateHud();
    };
    $("cbListenCancel").onclick = function () {
      clearInterval(listenTimer);
      if (listenAudio) listenAudio.pause();
      $("cbListen").hidden = true;
    };
  }

  function showStuck() {
    $("cbStuck").hidden = false;
    setTimeout(function () { $("cbStuck").querySelector(".cb-ask-card").scrollIntoView({ behavior: "smooth", block: "center" }); }, 30);
    $("cbStuckTitle").textContent = S.boosts > 0 ? "轉盤客滿了！" : "挑戰失敗";
    $("cbStuckText").textContent = "轉盤已經站滿 " + S.cap + " 位歌迷，還有 " + queueCount() + " 位擠不上去。" +
      (S.boosts > 0 ? "聽一段林憶蓮的歌，就能把轉盤加大！" : "加座位的機會用完了，重新挑戰吧！");
    $("cbStuckBoost").hidden = S.boosts <= 0;
    $("cbStuckBoost").textContent = "🎧 聽歌加座位（剩 " + S.boosts + " 次）";
  }

  function win() {
    S.ended = true;
    var stars = 3 - (S.usedHint ? 1 : 0) - (S.usedBoost ? 1 : 0);
    if (stars < 1) stars = 1;
    var done = load(KEY.done, []), st = load(KEY.stars, {}), best = load(KEY.best, {});
    if (done.indexOf(S.lv) < 0) done.push(S.lv);
    if (!st[S.lv] || st[S.lv] < stars) st[S.lv] = stars;
    if (!best[S.lv] || best[S.lv] > S.elapsed) best[S.lv] = Math.round(S.elapsed);
    save(KEY.done, done); save(KEY.stars, st); save(KEY.best, best);
    $("cbResult").hidden = false;
    $("cbResultTitle").textContent = S.lv === C.LEVELS ? "全部演唱會都順利開唱！" : "全員準時入場！";
    var sh = "";
    for (var i = 1; i <= 3; i++) sh += '<span class="' + (i <= stars ? "on" : "") + '">★</span>';
    $("cbResultStars").innerHTML = sh;
    $("cbResultDetail").textContent = "用時 " + fmt(S.elapsed) + "．點車 " + S.moves + " 次" +
      (S.usedHint ? "．用了提示" : "") + (S.usedBoost ? "．加過座位" : "");
    $("cbNextBtn").hidden = S.lv >= C.LEVELS;
    setMsg("");
    beep(523, 0.12); setTimeout(function () { beep(659, 0.12); }, 120); setTimeout(function () { beep(784, 0.25); }, 240);
    $("cbResult").scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  /* ---------- 選關與排行榜 ---------- */
  function totals() {
    var done = load(KEY.done, []), st = load(KEY.stars, {}), best = load(KEY.best, {});
    var stars = 0, time = 0;
    done.forEach(function (lv) { stars += st[lv] || 0; time += best[lv] || 0; });
    return { cleared: done.length, stars: stars, time: time, done: done, st: st };
  }
  function renderLevels() {
    var t = totals(), html = "";
    for (var lv = 1; lv <= C.LEVELS; lv++) {
      var cl = t.done.indexOf(lv) >= 0, s = t.st[lv] || 0, stars = "";
      for (var i = 1; i <= 3; i++) stars += i <= s ? "★" : "☆";
      html += '<button class="cb-level' + (cl ? " cleared" : "") + '" data-lv="' + lv + '" type="button">' +
        '<span class="cb-level-no">' + lv + "</span>" +
        '<span class="cb-level-stars">' + (cl ? stars : "") + "</span></button>";
    }
    $("cbLevels").innerHTML = html;
    $("cbProgressText").textContent = "已完成 " + t.cleared + " / " + C.LEVELS + " 關．★ " + t.stars + " / " + C.LEVELS * 3;
    var next = 1;
    while (t.done.indexOf(next) >= 0 && next < C.LEVELS) next++;
    $("cbContinueBtn").textContent = t.cleared ? "繼續第 " + next + " 關" : "從第 1 關開始";
    $("cbContinueBtn").dataset.lv = next;
    $("cbMyRecord").textContent = t.cleared
      ? "你的成績：過關 " + t.cleared + " 關．★ " + t.stars + "．總時間 " + fmt(t.time)
      : "過一關之後就能登上排行榜";
    $("cbSubmitBtn").disabled = !t.cleared;
    $("cbPlayerName").value = load(KEY.name, "");
  }
  function loadLeaderboard() {
    var box = $("cbLeaderboard");
    box.innerHTML = '<p class="leaderboard-loading">載入排行榜中...</p>';
    fetch("/.netlify/functions/get-bus-leaderboard")
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (!data || !data.length) { box.innerHTML = '<p class="leaderboard-empty">目前還沒有紀錄，等你來挑戰！</p>'; return; }
        var h = '<div class="leaderboard-card"><table class="leaderboard-table"><thead><tr><th>#</th><th>選手</th><th>星星</th><th>過關</th><th>總時間</th></tr></thead><tbody>';
        data.forEach(function (e) {
          h += '<tr><td class="rank-col">' + e.rank + '</td><td class="name-col">' + esc(e.name) + "</td><td>★ " + e.stars +
            "</td><td>" + e.cleared + "</td><td>" + fmt(e.time) + "</td></tr>";
        });
        box.innerHTML = h + "</tbody></table></div>";
      })
      .catch(function () { box.innerHTML = '<p class="leaderboard-empty">載入失敗，請稍後再試</p>'; });
  }
  function submitScore() {
    var name = $("cbPlayerName").value.trim();
    if (!name) { $("cbPlayerName").focus(); return; }
    var t = totals();
    if (!t.cleared) return;
    save(KEY.name, name);
    var btn = $("cbSubmitBtn");
    btn.disabled = true; btn.textContent = "提交中...";
    fetch("/.netlify/functions/submit-bus-score", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: name, stars: t.stars, cleared: t.cleared, time: t.time })
    })
      .then(function (r) { if (!r.ok) throw 0; return r.json(); })
      .then(function () {
        btn.textContent = "提交成績"; btn.disabled = false;
        $("cbSubmitted").hidden = false;
        loadLeaderboard();
      })
      .catch(function () {
        btn.textContent = "提交成績"; btn.disabled = false;
        $("cbSubmitted").textContent = "提交失敗，請稍後再試";
        $("cbSubmitted").hidden = false;
      });
  }

  function showScreen(id) {
    ["cb-intro", "cb-game"].forEach(function (s) { $(s).hidden = s !== id; });
    window.scrollTo(0, 0);
  }
  function play(lv) {
    showScreen("cb-game");
    setMsg("排班中…");
    albumsReady.then(function () { setTimeout(function () { startLevel(lv); }, 20); });
  }
  function backToIntro() {
    if (listenAudio) listenAudio.pause();
    S = null;
    renderLevels();
    showScreen("cb-intro");
  }

  function canvasPoint(e) {
    var r = canvas.getBoundingClientRect();
    return [(e.clientX - r.left) * W / r.width, (e.clientY - r.top) * S.H / r.height];
  }

  function init() {
    canvas = $("cbCanvas");
    ctx = canvas.getContext("2d");
    dpr = Math.min(3, window.devicePixelRatio || 1);
    canvas.addEventListener("pointerdown", function (e) {
      if (!S || S.ended) return;
      var p = canvasPoint(e);
      for (var i = 0; i < S.buses.length; i++) {
        var b = S.buses[i];
        if (b.state === "gone" || b.state === "leaving") continue;
        var r = busRect(b);
        if (p[0] < r.x - 1 || p[0] > r.x + r.w + 1 || p[1] < r.y - 1 || p[1] > r.y + r.h + 1) continue;
        if (S.overflow) { setMsg("轉盤客滿了，先讓歌迷上車或加大轉盤"); return; }
        if (b.state === "full") { setMsg("這台車坐滿了，但車頭前面有車擋住，要等前方的車先開走"); return; }
        // 找最接近的座位
        var best = -1, bd = 1e9;
        for (var s = 0; s < b.cur.length; s++) {
          var xy = seatXY(b, s), dd = Math.hypot(xy[0] - p[0], xy[1] - p[1]);
          if (dd < bd) { bd = dd; best = s; }
        }
        var id = b.seatBlock[best];
        if (id < 0 || S.done[id] || b.cur[best] == null || b.cur[best] === b.color) {
          b.shake = 0.5;
          setMsg(b.cur[best] == null ? "這個位子在等 " + COLORS[b.color].name + "色的歌迷來坐" : "這些歌迷已經坐對車了");
          return;
        }
        tapBlock(b, id);
        return;
      }
    });
    $("cbContinueBtn").onclick = function () { play(+this.dataset.lv || 1); };
    $("cbLevels").onclick = function (e) {
      var b = e.target.closest(".cb-level");
      if (b) play(+b.dataset.lv);
    };
    $("cbBackBtn").onclick = backToIntro;
    $("cbRestartBtn").onclick = function () { if (S) startLevel(S.lv); };
    $("cbRetryBtn").onclick = function () { if (S) startLevel(S.lv); };
    $("cbStuckRetry").onclick = function () { if (S) startLevel(S.lv); };
    $("cbStuckBoost").onclick = startListen;
    $("cbNextBtn").onclick = function () { if (S) play(S.lv + 1); };
    $("cbHintBtn").onclick = hint;
    $("cbBoostBtn").onclick = startListen;
    $("cbMuteBtn").textContent = muted ? "🔇" : "🔊";
    $("cbMuteBtn").onclick = function () {
      muted = !muted; save(KEY.mute, muted);
      this.textContent = muted ? "🔇" : "🔊";
    };
    $("cbSubmitBtn").onclick = submitScore;
    renderLevels();
    loadLeaderboard();
    raf = requestAnimationFrame(loop);

    albumsReady = fetch("data/songs.json").then(function (r) { return r.json(); }).then(function (songs) {
      var map = {};
      songs.forEach(function (s) {
        if (!s.cover) return;
        if (!map[s.album]) map[s.album] = { name: s.album, cover: s.cover, songs: [] };
        map[s.album].songs.push({ title: s.title, preview: s.preview_url || "" });
      });
      ALBUMS = Object.keys(map).sort().map(function (k) { return map[k]; });
    }).catch(function () {});
  }

  // 測試用：網址加 ?debug 才會開放
  if (/[?&]debug\b/.test(location.search)) {
    window.__cb = {
      state: function () { return S; },
      tap: function (id) { tapBlock(S.buses[S.L.blocks[id].bus], id); },
      speed: function (k) { speed = k; },
      plan: function () { var p = C.solve(S.L, S.done, S.cap, 120); return p && p.moves; }
    };
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
