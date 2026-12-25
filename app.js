/* 교대근무 달력 — 입력 시트, .ics, 공유, 백업, 미리보기 기능 */
(function (S) {
  'use strict';
  var A = S.app, $ = S.$, h = S.h, fill = S.fill, T = S.T, won = S.won;
  var web = /^https?:$/.test(location.protocol);

  /* ================= 계산: 공제(추정) =================
     요율표 확인일 2026-12-24. 출처와 한계는 README. 단위 %, 근로자 부담분 */
  var RATE = {
    2026: { np: 4.75, hi: 3.595, ltc: 0.4724, ei: 0.9, min: 10320 },
    2027: { np: 5, hi: 3.595, ltc: 0.4997, ei: 0.9, min: 10700 }
  };
  var NP_LO = 410000, NP_HI = 6590000; /* 2026-07 ~ 2027-06 기준소득월액 */
  S.RATE = RATE;
  function rates(st, y) { var b = RATE[y] || RATE[y < 2026 ? 2026 : 2027], r = {}, k; for (k in b) r[k] = st.pay.rate[k] === undefined ? b[k] : st.pay.rate[k]; return r; }
  function f10(v) { return Math.floor((v + 1e-6) / 10) * 10; }

  /* 근로소득 간이세액표(2026-02-27 개정) 공제대상가족 1명, 100% 기준 */
  function incomeTax(pay) {
    if (pay < 1060000) return 0;
    if (pay >= 1e7) {
      var t = 1507400, q = [[1e7, 14e6, 25000, .343], [14e6, 28e6, 1397000, .3724], [28e6, 30e6, 6610600, .392], [30e6, 45e6, 7394600, .4], [45e6, 87e6, 13394600, .42], [87e6, 1 / 0, 31034600, .45]], i;
      if (pay === 1e7) return t;
      for (i = 0; i < q.length; i++) if (pay <= q[i][1]) return f10(t + q[i][2] + (pay - q[i][0]) * q[i][3]);
    }
    var w = pay < 15e5 ? 5000 : pay < 3e6 ? 10000 : 20000, g = (Math.floor(pay / w) * w + w / 2) * 12;
    var d = g <= 15e6 ? 35e5 + (g - 5e6) * .4 : g <= 45e6 ? 75e5 + (g - 15e6) * .15 : g <= 1e8 ? 12e6 + (g - 45e6) * .05 : 1475e4 + (g - 1e8) * .02;
    var s = 31e5 + (g <= 3e7 ? g * .04 : g <= 45e6 ? g * .04 - (g - 3e7) * .05 : g <= 7e7 ? g * .015 : g * .005);
    var b = Math.max(0, g - d - 15e5 - Math.min(g / 12, 449e4) * .54 - s);
    var x = b <= 14e6 ? b * .06 : b <= 5e7 ? 84e4 + (b - 14e6) * .15 : b <= 88e6 ? 624e4 + (b - 5e7) * .24 : 1536e4 + (b - 88e6) * .35;
    var c = Math.min(x <= 5e5 ? x * .55 : 275000 + (x - 5e5) * .3, g <= 33e6 ? 74e4 : g <= 55e6 ? 66e4 : g <= 7e7 ? 63e4 : 5e5);
    return f10((x - c) / 12);
  }
  function deduct(st, y, total) {
    var r = rates(st, y), tx = Math.max(0, total - st.pay.taxfree);
    var np = tx > 0 ? f10(Math.floor(Math.min(NP_HI, Math.max(NP_LO, tx)) / 1000) * 1000 * r.np / 100) : 0;
    var hi = f10(tx * r.hi / 100), lt = f10(tx * r.ltc / 100), ei = f10(tx * r.ei / 100);
    var it = st.pay.rate.tax === undefined ? incomeTax(tx) : st.pay.rate.tax, lo = f10(it * .1);
    var pc = function (v) { return String(+v.toFixed(4)) + '%'; };
    var rows = [['국민연금', pc(r.np), np], ['건강보험', pc(r.hi), hi], ['장기요양보험', pc(r.ltc), lt], ['고용보험', pc(r.ei), ei],
      ['소득세', st.pay.rate.tax === undefined ? '간이세액 1인 기준' : '직접 입력', it], ['지방소득세', '소득세의 10%', lo]];
    var sum = np + hi + lt + ei + it + lo;
    return { rows: rows, sum: sum, net: total - sum, taxable: tx };
  }
  S.incomeTax = incomeTax; S.deduct = deduct;

  function compare(pay, slip) { /* 명세서와 비교. 빈 칸은 비교하지 않음 */
    var out = [], hint = [];
    [['night', '야간 수당', pay.by.night], ['hol', '휴일 수당', pay.by.hol], ['ot', '연장·특근 수당', pay.by.ot], ['gross', '총 지급액(세전)', pay.total]].forEach(function (x) {
      if (slip[x[0]] === undefined) return;
      var diff = slip[x[0]] - x[2]; out.push({ k: x[0], n: x[1], exp: x[2], act: slip[x[0]], diff: diff });
      if (diff < -1000 && -diff > x[2] * .01) hint.push({ k: x[0], n: x[1], miss: -diff, none: slip[x[0]] === 0 });
    });
    return { rows: out, hint: hint };
  }
  S.compare = compare;

  /* ================= .ics (RFC 5545) ================= */
  function bytes(c) { var n = c.codePointAt(0); return n < 128 ? 1 : n < 2048 ? 2 : n < 65536 ? 3 : 4; }
  function fold(l) { var o = '', n = 0; Array.from(l).forEach(function (c) { var b = bytes(c); if (n + b > 75) { o += '\r\n '; n = 1; } o += c; n += b; }); return o; }
  function esc(s) { return String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ''); }
  /* 알림을 켜고 출근 시각이 있는 근무는 '시각 일정 + VALARM', 나머지는 종일 일정.
     시각은 기기 시간대로 읽어 UTC로 적으므로 VTIMEZONE이 필요 없음 */
  function utc(d) { return d.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, ''); }
  function ics(st, y, m, months, opt, now) {
    opt = opt || {}; var z = utc(now || new Date());
    var d8 = function (n) { return S.iso(n).replace(/-/g, ''); };
    var L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Shift Calendar//Shift Calendar 1.0//KO', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:교대근무'];
    var a = S.dn(y, m, 1), e = S.dn(y + Math.floor((m - 1 + months) / 12), (m - 1 + months) % 12 + 1, 1), n;
    for (n = a; n < e; n++) {
      var q = S.eff(st, n); if (q.s === 'X' || (!opt.off && !S.isWork(q.s))) continue;
      var k = S.mark(q), tm = opt.al && S.isWork(q.s) ? opt.al.t[q.s] : '', nm = T[q.s].n + (k ? ' (' + k + ')' : ''), g = S.ymd(n);
      var t0 = tm && new Date(g[0], g[1] - 1, g[2], +tm.slice(0, 2), +tm.slice(3));
      L.push('BEGIN:VEVENT', 'UID:' + d8(n) + '-' + (st.id || 'example') + '@shift-calendar', 'DTSTAMP:' + z,
        tm ? 'DTSTART:' + utc(t0) : 'DTSTART;VALUE=DATE:' + d8(n), tm ? 'DTEND:' + utc(new Date(+t0 + 18e5)) : 'DTEND;VALUE=DATE:' + d8(n + 1), 'SUMMARY:' + esc(nm + (tm ? ' ' + tm + ' 출근' : '')));
      if (opt.memo && q.m) L.push('DESCRIPTION:' + esc(q.m));
      L.push('TRANSP:TRANSPARENT');
      if (tm) L.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + esc(nm + ' ' + tm + ' 출근'), 'TRIGGER:' + (opt.al.lead ? '-PT' + opt.al.lead + 'M' : 'PT0S'), 'END:VALARM');
      L.push('END:VEVENT');
    }
    L.push('END:VCALENDAR'); return L.map(fold).join('\r\n') + '\r\n';
  }
  S.ics = ics;

  /* ================= 연차 추천 =================
     쉬는 날 사이에 낀 근무 1~2일을 연차로 바꿔 이어지는 휴식을 찾는다 */
  function offDay(st, n) {
    var e = S.eff(st, n); if (e.s === 'X') return null;
    return !!(S.isRest(e.s, st) || (st.opt.holOff && S.hol(n) && !e.t));
  }
  function leaves(st, k, months, td) {
    var a = S.ymd(td), i = a[1] - 1 + months, ey = a[0] + Math.floor(i / 12), em = i % 12 + 1, end = S.dn(ey, em, Math.min(a[2], S.days(ey, em)));
    var out = [], pick = [], max = 0, run = 0, unk = 0, d, x;
    var can = function (n) { var e = S.eff(st, n); return n > td && n <= end && S.isWork(e.s) && !e.t && offDay(st, n) === false; };
    var right = function (n) { var z = n; while (z - n < 60 && offDay(st, z + 1) === true) z++; return z; };
    for (d = td; d <= end; d++) {
      x = offDay(st, d); run = x ? run + 1 : 0; max = Math.max(max, run); if (x === null) unk++;
      if (!can(d)) continue;
      var s = d, z = right(d), use = [d]; while (s > td && offDay(st, s - 1) === true) s--;
      if (k === 2) { if (!can(z + 1)) continue; use.push(z + 1); z = right(z + 1); }
      if (z - s + 1 < k + 2) continue;
      var w = 0; for (i = s; i <= z; i++) if (S.dow(i) % 6 === 0 || S.hol(i)) w++;
      out.push({ a: s, z: z, len: z - s + 1, use: use, wk: w, night: 'NG'.indexOf(S.eff(st, s - 1).s) >= 0 });
    }
    out.sort(function (p, q) { return q.len - p.len || q.wk - p.wk || p.a - q.a; });
    out.forEach(function (o) { if (pick.length < 5 && pick.every(function (p) { return o.a > p.z || o.z < p.a; })) pick.push(o); });
    return { list: pick, now: max, unknown: unk, end: end };
  }
  S.leaves = leaves;

  /* ================= 잠금화면 사진 ================= */
  var CV = { D: ['#FFF0B8', '#5E4700'], E: ['#D6E4F2', '#1F3F63'], N: ['#4A4A4A', '#FFFFFF'], G: ['#E3C58E', '#4A3300'], B: ['#DCEBDD', '#23512A'], O: ['#EFEFEF', '#5C5C5C'], Y: ['#F6E0E3', '#8A1023'], X: ['#FFFFFF', '#8A8A8A'] };
  var FF = '"Apple SD Gothic Neo","Noto Sans KR","Noto Sans CJK KR","Malgun Gothic",sans-serif';
  function wall(c, W, H, st, y, m, ff) { /* 위 32%는 시계, 아래 12%는 단축 버튼 자리로 비움 */
    var f = function (w, z) { c.font = w + ' ' + Math.round(z) + 'px ' + (ff || FF); }, a = S.dn(y, m, 1), L = S.days(y, m), p = S.dow(a), rows = Math.ceil((p + L) / 7);
    var M = W * .05, cw = (W - 2 * M) / 7, top = H * .32, bot = H * .88, u = W / 1080, i, g = 4 * u;
    var y0 = top + 150 * u, ch = Math.min(170 * u, (bot - 60 * u - y0) / rows);
    c.fillStyle = '#FFFFFF'; c.fillRect(0, 0, W, H); c.textBaseline = 'middle';
    c.textAlign = 'left'; c.fillStyle = '#1A1A1A'; f(700, 54 * u); c.fillText(y + '년 ' + m + '월', M + g, top + 36 * u);
    c.textAlign = 'center'; f(700, 32 * u);
    for (i = 0; i < 7; i++) { c.fillStyle = i === 0 ? '#C62828' : i === 6 ? '#1D5FA8' : '#1A1A1A'; c.fillText(S.WD[i], M + cw * (i + .5), top + 116 * u); }
    for (i = 0; i < L; i++) {
      var n = a + i, e = S.eff(st, n), k = S.mark(e), q = CV[e.s], x = M + cw * ((p + i) % 7), t = y0 + ch * Math.floor((p + i) / 7), h2 = ch - 2 * g, red = S.dow(n) === 0 || S.hol(n);
      c.fillStyle = q[0]; c.fillRect(x + g, t + g, cw - 2 * g, h2);
      if (e.s === 'X') { c.strokeStyle = '#BDBDBD'; c.lineWidth = 2 * u; c.strokeRect(x + g + u, t + g + u, cw - 2 * g - 2 * u, h2 - 2 * u); }
      c.fillStyle = red ? (e.s === 'N' ? '#FFB4A8' : '#C62828') : q[1]; f(700, Math.min(42 * u, ch * .3)); c.fillText(String(i + 1), x + cw / 2, t + ch * (k ? .25 : .33));
      c.fillStyle = q[1]; f(500, Math.min(33 * u, ch * .23)); if (e.s !== 'X') c.fillText(T[e.s].n, x + cw / 2, t + ch * (k ? .53 : .67));
      if (k) { f(700, Math.min(26 * u, ch * .18)); c.fillText(k, x + cw / 2, t + ch * .78); }
    }
    c.fillStyle = '#5C5C5C'; f(500, 30 * u); c.fillText(S.countText(S.counts(st, y, m)), W / 2, y0 + ch * rows + 36 * u);
    return { top: top, bottom: y0 + ch * rows + 56 * u };
  }
  S.wall = wall;

  /* ================= 공통 UI ================= */
  var sheet = $('sheet'), box = $('box'), back = null, skipPop = 0;
  function open(title, body) {
    var was = !sheet.hidden, f = document.activeElement, sel = was && f && box.contains(f) && f.dataset.act ? find(f) : '';
    if (!was) { back = document.activeElement; try { history.pushState({ sheet: 1 }, ''); } catch (e) { } }
    fill(box, h('div', { class: 'bh' }, h('h2', { id: 'bt', tabindex: '-1' }, title), h('button', { type: 'button', class: 'x', 'data-act': 'close', 'aria-label': '닫기' }, '닫기')), body);
    sheet.hidden = false; box.scrollTop = 0; document.documentElement.classList.add('lock'); 
    var nx = sel && box.querySelector(sel); (nx || $('bt')).focus({ preventScroll: true });
  }
  function find(e) { return '[data-act="' + e.dataset.act + '"]' + (e.dataset.n ? '[data-n="' + e.dataset.n + '"]' : '') + (e.dataset.v ? '[data-v="' + e.dataset.v + '"]' : ''); }
  function hide() { if (sheet.hidden) return; sheet.hidden = true; fill(box); document.documentElement.classList.remove('lock'); if (back && !document.contains(back) && back.dataset.act) back = document.querySelector(find(back)); if (back && document.contains(back)) back.focus({ preventScroll: true }); }
  function close() { if (sheet.hidden) return; hide(); try { if (history.state && history.state.sheet) { skipPop++; history.back(); } } catch (e) { } }
  window.addEventListener('popstate', function () { if (skipPop) { skipPop--; return; } if (D !== null && $('memo') && readDay()) commit(); D = null; hide(); });
  var tt; function toast(msg, act, fn) {
    fill($('toast'), h('span', null, msg), act && h('button', { type: 'button' }, act)); $('toast').hidden = false;
    if (act) $('toast').lastChild.onclick = function () { $('toast').hidden = true; fn(); };
    clearTimeout(tt); tt = setTimeout(function () { $('toast').hidden = true; }, 6000);
  }
  function commit() { S.save(); S.render(); }
  function field(label, input, hint) { return h('label', { class: 'f' }, h('span', null, label), input, hint && h('small', null, hint)); }
  function nval(e) { var s = e.value.replace(/[,\s원%]/g, ''); return s === '' ? null : /^\d+(\.\d+)?$/.test(s) ? +s : NaN; }
  function numIn(id, v, ph) { return h('input', { id: id, type: 'text', inputmode: 'decimal', autocomplete: 'off', value: v === null || v === undefined ? '' : (+v).toLocaleString('ko-KR', { maximumFractionDigits: 4 }), placeholder: ph || '' }); }
  function chips(list, on, name) { return h('div', { class: 'chips' }, list.map(function (x) { return h('button', { type: 'button', 'data-act': name, 'data-v': x[0], 'aria-pressed': x[0] === on ? 'true' : 'false', class: x[2] || null }, x[1]); })); }
  function dayName(n) { var a = S.ymd(n); return a[1] + '월 ' + a[2] + '일 ' + S.WD[S.dow(n)] + '요일'; }
  function posOptions(pat) { return pat.split('').map(function (c, i) { return h('option', { value: i }, (i + 1) + '일째 · ' + T[c].n); }); }
  function download(name, text, type) {
    var u = URL.createObjectURL(typeof text === 'string' ? new Blob([text], { type: type }) : text), a = h('a', { href: u, download: name }); document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(u); }, 30000);
  }

  function works() { /* 이 근무표에 나오는 일하는 근무 종류 */
    var st = A.st, t = st.segs.map(function (g) { return g.pat; }).join('') + Object.keys(st.hand).map(function (k) { return st.hand[k]; }).join('') + Object.keys(st.ex).map(function (k) { return st.ex[k].s || ''; }).join('');
    var w = S.ORDER.split('').filter(function (c) { return S.isWork(c) && t.indexOf(c) >= 0; }); return w.length ? w : ['D'];
  }

  /* ================= 날짜 수정 ================= */
  var D = null;
  function dayBody() {
    var st = A.st, e = S.eff(st, D), x = st.ex[S.iso(D)] || {}, wb = S.isWork(e.b);
    var kinds = [['Y', '연차'], ['D', '대근'], ['T', '특근'], ['E', '조퇴'], ['O', '휴무']];
    return [
      h('p', { class: 'sub' }, (S.handAt(st, D) ? '직접 찍은 근무: ' : '원래 근무: ') + T[e.b].n + (S.hol(D) ? ' · ' + S.hol(D) : '') + (e.t ? ' → 지금: ' + (e.t === 'Y' ? '연차' : e.t === 'O' ? '휴무로 변경' : T[e.s].n + ' ' + S.EX[e.t]) : '')),
      h('div', { class: 'acts' }, kinds.map(function (k) { return h('button', { type: 'button', 'data-act': 'ex', 'data-v': k[0], 'aria-pressed': x.t === k[0] ? 'true' : 'false', disabled: k[0] === 'E' && !wb }, k[1]); }),
        h('button', { type: 'button', 'data-act': 'restore', disabled: !x.t }, '원래대로')),
      (x.t === 'D' || (x.t === 'T' && !wb)) && [h('p', { class: 'lb' }, S.EX[x.t] + ' 근무'), chips(S.ORDER.split('').filter(S.isWork).map(function (c) { return [c, T[c].n]; }), x.s, 'exs')],
      (x.t === 'T' || x.t === 'E' || (x.t === 'D' && !wb)) && field(x.t === 'E' ? '일찍 나온 시간' : x.t === 'T' && wb ? '더 일한 시간' : '일한 시간', numIn('exh', S.exHours(st.pay, e)), x.t === 'E' ? '이 시간만큼 급여에서 빼고 계산합니다.' : '연장 배율로 급여에 더합니다.'),
      x.t === 'D' && wb && h('p', { class: 'sub' }, '원래 일하는 날의 대근은 근무를 맞바꾼 것으로 보고 추가 수당을 더하지 않습니다.'),
      e.b === 'X' && !x.t && h('button', { type: 'button', class: 'line', 'data-act': 'stampat' }, '이 날부터 근무 찍기'),
      field('메모', h('textarea', { id: 'memo', rows: 2, maxlength: 200 }), '메모는 이 기기에만 저장되고 공유 링크에 들어가지 않습니다.'),
      h('button', { type: 'button', class: 'main', 'data-act': 'daydone' }, '완료')];
  }
  function showDay() { open(dayName(D), dayBody()); $('memo').value = (A.st.ex[S.iso(D)] || {}).m || ''; }
  function setEx(o) { var k = S.iso(D), c = S.cleanEx(o); if (c) A.st.ex[k] = c; else delete A.st.ex[k]; }
  function readDay() { /* 닫거나 다른 버튼을 눌러도 적던 값이 사라지지 않게 */
    if (D === null || !$('memo')) return true;
    var x = Object.assign({}, A.st.ex[S.iso(D)]), i = $('exh'); x.m = $('memo').value;
    if (i) { var v = nval(i); if (v !== null && !(v >= 0 && v <= 24)) { toast('시간은 0에서 24 사이로 적어 주세요.'); return false; } if (v !== null) x.h = v; }
    setEx(x); return true;
  }
  function pickEx(t) {
    if (!readDay()) return;
    var k = S.iso(D), old = A.st.ex[k], prev = old && Object.assign({}, old), b = S.org(A.st, D), x = { t: t, m: old && old.m };
    if (t === 'D' || t === 'T') x.s = S.isWork(b) ? b : works()[0];
    setEx(x); commit();
    if (t === 'Y' || t === 'O') {
      var day = D; close(); D = null;
      toast(S.ymd(day)[1] + '/' + S.ymd(day)[2] + ' ' + (t === 'Y' ? '연차' : '휴무') + '로 바꿨습니다.', '되돌리기', function () { if (prev) A.st.ex[k] = prev; else delete A.st.ex[k]; commit(); });
    } else showDay();
  }

  /* ================= 근무 패턴 ================= */
  var P = null, brush = 'D';
  function patBody() {
    var ps = Object.keys(S.PRESET), custom = P.custom, none = P.none, from = P.mode === 'from', sg = A.st.segs;
    return [
      h('div', { class: 'opts', role: 'group', 'aria-label': '교대 패턴' }, ps.map(function (k) { return h('button', { type: 'button', 'data-act': 'preset', 'data-v': k, 'aria-pressed': !custom && !none && P.pat === k ? 'true' : 'false' }, h('b', null, S.PRESET[k]), h('span', null, k.split('').map(function (x) { return h('q', { class: 's' + x }, T[x].c); }))); }),
        h('button', { type: 'button', 'data-act': 'custom', 'aria-pressed': custom ? 'true' : 'false' }, h('b', null, '직접 만들기'), h('span', null, '최대 60일 주기')),
        h('button', { type: 'button', 'data-act': 'nopat', 'aria-pressed': none ? 'true' : 'false' }, h('b', null, '패턴 없음'), h('span', null, '매달 직접 찍기'))),
      custom && h('div', { class: 'cust' },
        h('div', { class: 'len' }, h('span', null, '주기'), h('button', { type: 'button', 'data-act': 'len', 'data-v': -1, 'aria-label': '하루 줄이기', disabled: P.pat.length <= 1 }, '−'), h('b', null, P.pat.length + '일'), h('button', { type: 'button', 'data-act': 'len', 'data-v': 1, 'aria-label': '하루 늘리기', disabled: P.pat.length >= 60 }, '+')),
        h('p', { class: 'lb' }, '근무를 고른 뒤 아래 칸을 누르세요'),
        chips(S.ORDER.split('').map(function (x) { return [x, T[x].n, 's' + x]; }), brush, 'brush'),
        h('div', { class: 'pc' }, P.pat.split('').map(function (x, i) { return h('button', { type: 'button', 'data-act': 'pcell', 'data-v': i, class: 's' + x, 'aria-label': (i + 1) + '일째 ' + T[x].n }, h('small', null, i + 1), T[x].c); })),
        field('글자로 한 번에 넣기', h('input', { id: 'ptxt', type: 'text', autocomplete: 'off', placeholder: '예: 주주주휴야야야휴휴' }), '주·오·야·당·비·휴 여섯 글자를 씁니다.'),
        h('button', { type: 'button', class: 'lnk', 'data-act': 'ptxt' }, '이 글자로 채우기')),
      !!A.st.set && [h('p', { class: 'lb' }, '언제부터 바꿀까요?'),
        h('div', { class: 'seg', role: 'group', 'aria-label': '적용 범위' }, h('button', { type: 'button', 'data-act': 'pfrom', 'data-v': 'from', 'aria-pressed': from ? 'true' : 'false' }, '날짜를 정해서'), h('button', { type: 'button', 'data-act': 'pfrom', 'data-v': 'all', 'aria-pressed': from ? 'false' : 'true' }, '처음부터 전부')),
        h('p', { class: 'sub' }, from ? '시작일 전의 근무와 급여는 그대로 둡니다. 조가 바뀌었을 때 고르세요.' : '지난 달까지 모두 새 근무로 바뀝니다. 잘못 넣은 것을 고칠 때 고르세요.')],
      (from || !none) && field(from ? '바뀐 근무 시작일' : '기준일', h('input', { id: 'pdate', type: 'date', min: '2000-01-02', max: '2099-12-31', value: P.date }), from ? null : '근무를 확실히 아는 날이면 아무 날이나 괜찮습니다.'),
      !none && field(from ? '시작일의 근무' : '그날의 근무', h('select', { id: 'ppos' }, posOptions(P.pat)), '같은 근무가 이어지면 며칠째인지까지 골라 주세요.'),
      h('p', { class: 'chk', id: 'pchk' }, checkText()),
      Object.keys(A.st.hand).length > 0 && h('p', { class: 'sub' }, '직접 찍은 날은 그대로 둡니다.'),
      h('button', { type: 'button', class: 'main', 'data-act': 'psave' }, '저장'),
      sg.length > 1 && [h('p', { class: 'lb' }, '지금까지 바뀐 근무'), sg.map(function (g, i) { return h('div', { class: 'cr' }, h('b', null, i ? S.iso(g.from).replace(/-/g, '.') + '부터' : '처음부터'), h('span', null, S.patName(g.pat)), i > 0 && h('button', { type: 'button', class: 'lnk', 'data-act': 'segdel', 'data-v': i }, '지우기')); })]];
  }
  function checkText() {
    var n = S.parse(P.date), t = S.today(), o = [], i; if (n === null) return '날짜를 골라 주세요.';
    var md = function (d) { var a = S.ymd(d); return a[1] + '/' + a[2]; }, c = { pat: P.none ? '' : P.pat, base: n, pos: P.pos }, from = P.mode === 'from', b = from ? n : t;
    if (P.none) return (from ? md(n) + '부터 ' : '') + '빈 달력에 근무를 직접 찍습니다.';
    for (i = 0; i < 4; i++) o.push((b + i === t ? '오늘' : md(b + i)) + ' ' + T[S.at(c, b + i)].n);
    return (from ? '이대로 저장하면 ' + md(n - 1) + '까지는 그대로, ' : '이대로 저장하면: ') + o.join(', ');
  }
  function showPat() { var top = box.scrollTop, was = !sheet.hidden; open(A.st.set ? '근무 패턴 바꾸기' : '내 근무 패턴', patBody()); if ($('ppos')) $('ppos').value = String(P.pos); if (was) box.scrollTop = top; }
  function readPat() { if ($('pdate')) P.date = $('pdate').value; if ($('ppos')) P.pos = +$('ppos').value; }
  function newPat(p) { P.pat = p; if (P.pos >= p.length) P.pos = 0; }
  function parseText(s) { var m = {}, o = ''; 'DENGBO'.split('').forEach(function (k) { m[T[k].c] = k; }); Array.from(s.replace(/[\s·,.\/-]/g, '')).forEach(function (c) { o += m[c] || '?'; }); return S.okPat(o) ? o : null; }
  S.parseText = parseText;

  /* ================= 급여 조건 ================= */
  function payBody() {
    var p = A.st.pay, W = works(), y = A.y, r = rates(A.st, y), key = A.y + '-' + S.p2(A.m);
    return [
      h('div', { class: 'seg', role: 'group', 'aria-label': '급여 방식' }, h('button', { type: 'button', 'data-act': 'pmode', 'data-v': 'h', 'aria-pressed': p.mode === 'h' ? 'true' : 'false' }, '시급'), h('button', { type: 'button', 'data-act': 'pmode', 'data-v': 'm', 'aria-pressed': p.mode === 'm' ? 'true' : 'false' }, '월급')),
      h('div', { id: 'boxh', hidden: p.mode !== 'h' }, field('시급(원)', numIn('wage', p.wage), y + '년 최저임금은 ' + (RATE[y] || RATE[2027]).min.toLocaleString('ko-KR') + '원입니다.' + (RATE[y] ? '' : ' (2027년 기준)'))),
      h('div', { id: 'boxm', hidden: p.mode !== 'm' }, field('월 기본급(원)', numIn('salary', p.salary), '수당을 뺀 기본급을 적어 주세요.')),
      field('월 소정근로시간', numIn('hours', p.hours), '주 40시간 근무는 보통 209시간입니다(주휴 포함).'),
      h('p', { class: 'lb' }, '근무 1회당 시간'),
      h('div', { class: 'wt' }, h('span'), h('span', null, '일한 시간'), h('span', null, '그중 밤 10시~아침 6시'), W.map(function (c) { return [h('b', null, T[c].n), numIn('w' + c, p.work[c]), numIn('n' + c, p.night[c])]; })),
      h('p', { class: 'sub' }, '휴게시간은 빼고 적어 주세요. 하루 8시간을 넘으면 넘은 만큼 연장 수당으로 계산합니다.'),
      field(A.m + '월에 더 일한 연장시간', numIn('mot', p.ot[key] || 0), '달력에 표시하지 않은 연장근로만 적어 주세요.'),
      h('label', { class: 'tg' }, h('span', null, h('b', null, '상시 5인 이상 사업장'), h('small', null, '끄면 아래 배율이 연장 1배, 야간·휴일 0배로 바뀝니다.')), h('input', { type: 'checkbox', id: 'five', checked: p.five })),
      h('div', { class: 'two' }, field('연장 배율', numIn('mot1', p.mul.ot)), field('야간 가산', numIn('mnight', p.mul.night)), field('휴일 배율(8시간까지)', numIn('mhol', p.mul.hol)), field('휴일 배율(8시간 초과)', numIn('mhol8', p.mul.hol8))),
      h('details', null, h('summary', null, '공제 요율 직접 고치기 (' + y + '년, 근로자 부담 %)'),
        h('div', { class: 'two' }, field('국민연금', numIn('rnp', p.rate.np, r.np)), field('건강보험', numIn('rhi', p.rate.hi, r.hi)), field('장기요양(소득 대비)', numIn('rltc', p.rate.ltc, r.ltc)), field('고용보험', numIn('rei', p.rate.ei, r.ei))),
        field('월 소득세(원)', numIn('rtax', p.rate.tax, '비우면 간이세액 1인 기준'), '부양가족이 있으면 명세서의 소득세를 적는 편이 정확합니다.'),
        field('비과세 금액(원)', numIn('tfree', p.taxfree), '식대처럼 예상 급여 안에 든 비과세 금액이 있으면 적어 주세요.'),
        h('p', { class: 'sub' }, '비워 두면 앱에 든 요율을 씁니다. 2027년 고용보험은 인상안이 확정되기 전 요율(0.9%)입니다.')),
      h('p', { class: 'est' }, '[추정] 법정 기준과 다를 수 있음, 참고용. 회사 규정과 근로계약이 우선입니다.'),
      h('button', { type: 'button', class: 'main', 'data-act': 'paysave' }, '저장')];
  }
  function savePay() {
    var p = JSON.parse(JSON.stringify(A.st.pay)), bad = null;
    var g = function (id, lo, hi, d) { var e = $(id); if (!e) return d; var v = nval(e); e.removeAttribute('aria-invalid'); if (v === null) return d; if (!(v >= lo && v <= hi)) { e.setAttribute('aria-invalid', 'true'); bad = bad || e; return d; } return v; };
    p.mode = $('boxh').hidden ? 'm' : 'h';
    p.wage = g('wage', 0, 1e6, p.wage); p.salary = g('salary', 0, 1e8, p.salary); p.hours = g('hours', 1, 400, p.hours);
    'DENG'.split('').forEach(function (c) { p.work[c] = g('w' + c, 0, 24, p.work[c]); p.night[c] = g('n' + c, 0, 8, p.night[c]); });
    var key = A.y + '-' + S.p2(A.m), o = g('mot', 0, 300, 0); if (o) p.ot[key] = o; else delete p.ot[key];
    p.five = $('five').checked ? 1 : 0;
    p.mul = { ot: g('mot1', 0, 5, 1.5), night: g('mnight', 0, 5, .5), hol: g('mhol', 0, 5, 1.5), hol8: g('mhol8', 0, 5, 2) };
    p.rate = {}; [['np', 20], ['hi', 20], ['ltc', 20], ['ei', 20], ['tax', 1e8]].forEach(function (x) { var v = g('r' + x[0], 0, x[1], null); if (v !== null) p.rate[x[0]] = v; });
    p.taxfree = g('tfree', 0, 1e7, 0); p.ex = 0;
    if (bad) { var d = bad.closest('details'); if (d) d.open = true; bad.focus(); toast('빨간 칸의 숫자를 확인해 주세요.'); return; }
    A.st.pay = p; close(); commit();
  }

  /* ================= 내보내기·공유·백업 ================= */
  var X = { n: 1, off: true, memo: false };
  var LEAD = [[0, '정각'], [30, '30분 전'], [60, '1시간 전'], [90, '1시간 30분 전'], [120, '2시간 전'], [180, '3시간 전']];
  function icsBody() {
    return [chips([['1', A.m + '월만'], ['3', A.m + '월부터 3개월']], String(X.n), 'icsn'),
      h('label', { class: 'tg' }, h('span', null, h('b', null, '비번·휴무·연차도 넣기')), h('input', { type: 'checkbox', id: 'xoff', checked: X.off })),
      h('label', { class: 'tg' }, h('span', null, h('b', null, '메모도 넣기'), h('small', null, '캘린더를 다른 사람과 같이 쓰면 메모가 보일 수 있습니다.')), h('input', { type: 'checkbox', id: 'xmemo', checked: X.memo })),
      h('label', { class: 'tg' }, h('span', null, h('b', null, '출근 알림 넣기'), h('small', null, '근무마다 출근 시각과 알림을 함께 넣습니다.')), h('input', { type: 'checkbox', id: 'xal', checked: A.st.al.on })),
      !!A.st.al.on && h('div', { class: 'pn' },
        h('div', { class: 'two' }, works().map(function (c) { return field(T[c].n + ' 출근 시각', h('input', { type: 'time', 'data-al': c, value: A.st.al.t[c] || '' })); })),
        field('알림', h('select', { id: 'xlead' }, LEAD.map(function (l) { return h('option', { value: l[0] }, l[1]); }))),
        h('p', { class: 'sub' }, '시각을 비운 근무는 알림 없이 종일 일정으로 들어갑니다.'),
        h('p', { class: 'warn' }, '가져올 때 알림을 빼는 캘린더 앱도 있습니다. 알림이 실제로 울리는 것을 확인하기 전까지는 평소 알람을 끄지 마세요.')),
      h('button', { type: 'button', class: 'main', 'data-act': 'icsgo' }, '.ics 파일 저장'),
      canFile() && h('button', { type: 'button', class: 'line', 'data-act': 'icsshare' }, '캘린더 앱으로 보내기'),
      h('p', { class: 'sub' }, '저장한 파일을 열어 휴대폰 캘린더에 추가하세요. 이미 넣은 달을 다시 넣으면 캘린더 앱에 따라 일정이 겹칠 수 있으니, 먼저 넣은 일정을 지우고 넣는 편이 안전합니다.')];
  }
  function icsName() { return 'shift-calendar-' + A.y + '-' + S.p2(A.m) + (X.n > 1 ? '-3months' : '') + '.ics'; }
  function showIcs() { open('캘린더로 내보내기', icsBody()); if ($('xlead')) $('xlead').value = String(A.st.al.lead); }
  function keepIcs() {
    X.off = $('xoff').checked; X.memo = $('xmemo').checked; var al = A.st.al; al.on = $('xal').checked ? 1 : 0; if ($('xlead')) al.lead = +$('xlead').value;
    box.querySelectorAll('[data-al]').forEach(function (e) { if (/^\d{2}:\d{2}$/.test(e.value)) al.t[e.dataset.al] = e.value; else delete al.t[e.dataset.al]; }); S.save();
  }
  function readIcs() {
    keepIcs(); var al = A.st.al; X.al = al.on ? al : null;
    if (al.on && !works().some(function (c) { return al.t[c]; })) { toast('출근 시각을 하나 이상 적어 주세요. 알림이 필요 없으면 꺼 주세요.'); return null; }
    return ics(A.st, A.y, A.m, X.n, X);
  }
  function icsFile(t) { return new File([t], icsName(), { type: 'text/calendar' }); }
  function canFile() { try { return !!(navigator.canShare && navigator.canShare({ files: [icsFile('x')] })); } catch (e) { return false; } }
  function link() { var a = S.ymd(S.today()); return location.href.split('#')[0] + '#s=' + S.encode(A.st, S.dn(a[1] === 1 ? a[0] - 1 : a[0], a[1] === 1 ? 12 : a[1] - 1, 1)); }
  S.link = link;
  function shareBody() {
    return [h('p', null, '받는 분은 로그인이나 설치 없이 내 근무표를 볼 수 있고, 고칠 수는 없습니다.'),
      h('input', { id: 'slink', type: 'text', readonly: true, value: link(), 'aria-label': '공유 링크' }),
      h('button', { type: 'button', class: 'main', 'data-act': 'copy' }, '링크 복사'),
      web && navigator.share && h('button', { type: 'button', class: 'line', 'data-act': 'sendlink' }, '메신저로 보내기'),
      !web && h('p', { class: 'warn' }, '지금은 파일로 연 상태라 이 링크는 이 기기에서만 열립니다. 다른 사람에게 보내려면 웹 주소에 올린 뒤 그 주소에서 복사하세요.'),
      h('ul', { class: 'li' }, h('li', null, '링크에 들어가는 것: 교대 패턴과 바뀐 날짜, 지난달 이후에 직접 찍은 근무와 연차·대근 같은 변경 표시'), h('li', null, '들어가지 않는 것: 메모, 급여, 일한 시간, 이름'), h('li', null, '링크를 가진 사람은 누구나 볼 수 있습니다. 근무가 바뀌면 새 링크를 보내 주세요.'))];
  }
  function moreBody() {
    return [h('p', null, '근무표는 서버가 아니라 이 브라우저에만 저장됩니다. 방문 기록을 지우거나 기기를 바꾸면 사라지니 가끔 백업해 두세요.'),
      h('button', { type: 'button', class: 'main', 'data-act': 'backup' }, '백업 파일 저장'),
      h('button', { type: 'button', class: 'line', 'data-act': 'restorefile' }, '백업 파일 불러오기'),
      h('input', { type: 'file', id: 'bfile', accept: '.json,application/json', hidden: true }),
      h('p', { class: 'sub' }, '백업 파일에는 메모와 급여 정보가 들어 있으니 다른 사람에게 보내지 마세요.'),
      h('hr'), h('button', { type: 'button', class: 'line', 'data-act': 'wipe' }, '모두 지우고 처음부터')];
  }

  /* ================= 도구: 직접 찍기, 사진 ================= */
  function toolBody() {
    return h('div', { class: 'opts tools' }, [['stamp', '근무표 직접 찍기', '매달 근무가 바뀌면 주·야·휴를 눌러 채웁니다'], ['pattern', '조 변경', '시작일을 정해 새 근무로 바꿉니다'], ['photo', '잠금화면 사진', '이번 달 근무표를 배경화면 크기로 저장합니다'], ['alarm', '출근 알림', '캘린더로 내보낼 때 알림을 함께 넣습니다'], ['leavego', '연차 추천', '길게 이어 쉬는 날을 찾습니다 (유료 예정 미리보기)']]
      .map(function (t) { return h('button', { type: 'button', 'data-act': t[0] }, h('b', null, t[1], h('small', null, t[2]))); }));
  }
  var K = null;
  function month0(y, m, d) { K.y = y; K.m = m; var L = S.days(y, m), t = A.st.hand[S.ym(y, m)], i = t ? t.indexOf('.') + 1 : 1; K.d = d || i; if (K.d < 1) K.d = L + 1; A.y = y; A.m = m; A.year = false; }
  function stampBody() {
    var st = A.st, a = S.dn(K.y, K.m, 1), L = S.days(K.y, K.m), g = [], i, done = K.d > L, nx = K.m % 12 + 1;
    for (i = 0; i < S.dow(a); i++) g.push(h('span'));
    for (i = 1; i <= L; i++) { var e = S.eff(st, a + i - 1), red = S.dow(a + i - 1) === 0 || S.hol(a + i - 1); g.push(h('button', { type: 'button', 'data-act': 'scell', 'data-v': i, class: 's' + e.s, 'aria-pressed': i === K.d ? 'true' : 'false', 'aria-label': i + '일 ' + T[e.s].n }, h('small', { class: red ? 'red' : null }, i), e.s === 'X' ? '' : T[e.s].c)); }
    return [
      h('div', { class: 'bar' }, h('b', { class: 'mt' }, K.y + '년 ' + K.m + '월'), h('div', { class: 'nav' }, h('button', { type: 'button', 'data-act': 'smon', 'data-v': -1, 'aria-label': '이전 달' }, '‹'), h('button', { type: 'button', 'data-act': 'smon', 'data-v': 1, 'aria-label': '다음 달' }, '›'))),
      !st.set && h('p', { class: 'sub' }, '첫 근무를 누르면 예시는 사라지고 빈 달력에서 시작합니다.'),
      h('p', { class: 'chk' }, done ? K.m + '월을 끝까지 채웠습니다.' : dayName(a + K.d - 1) + ' 근무를 누르세요'),
      h('div', { class: 'pc st' }, S.WD.split('').map(function (w, j) { return h('span', { class: 'w' + j, 'aria-hidden': 'true' }, w); }), g),
      done ? h('button', { type: 'button', class: 'main', 'data-act': 'smon', 'data-v': 1 }, nx + '월 이어서 찍기')
        : h('div', { class: 'chips pad' }, S.ORDER.split('').map(function (c) { return h('button', { type: 'button', 'data-act': 'put', 'data-v': c, class: 's' + c }, T[c].n); })),
      h('div', { class: 'seg' }, h('button', { type: 'button', 'data-act': 'sback', disabled: !K.h.length && K.d <= 1 }, '← 지우기'), !done && h('button', { type: 'button', 'data-act': 'sskip' }, '건너뛰기'), h('button', { type: 'button', 'data-act': 'sclear', disabled: !st.hand[S.ym(K.y, K.m)] }, '이 달 비우기')),
      h('p', { class: 'sub' }, '누를 때마다 저장되고 다음 날로 넘어갑니다. 날짜를 누르면 그날부터 다시 찍을 수 있습니다.'),
      h('button', { type: 'button', class: 'line', 'data-act': 'close' }, '완료')];
  }
  function showStamp() { var t = box.scrollTop, was = !sheet.hidden; open('근무표 직접 찍기', stampBody()); if (was) box.scrollTop = t; }
  function snap() { return JSON.stringify({ segs: A.st.segs, set: A.st.set, hand: A.st.hand, ex: A.st.ex }); }
  function undo(j) { Object.assign(A.st, JSON.parse(j)); commit(); }
  S.snap = snap;

  var IMG = '';
  function photoSize() { var a = Math.min(screen.width, screen.height), b = Math.max(screen.width, screen.height), q = b / a; return [1080, a > 0 && a < 600 && q >= 1.6 && q <= 2.5 ? Math.round(1080 * q) : 2340]; }
  function makePhoto() { var z = photoSize(), c = document.createElement('canvas'), x; c.width = z[0]; c.height = z[1]; x = c.getContext && c.getContext('2d'); if (!x) return ''; wall(x, z[0], z[1], A.st, A.y, A.m); return c.toDataURL('image/png'); }
  function photoName() { return 'shift-calendar-' + A.y + '-' + S.p2(A.m) + '.png'; }
  function photoBlob() { var b = atob(IMG.split(',')[1]), u = new Uint8Array(b.length), i; for (i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return new Blob([u], { type: 'image/png' }); }
  function photoFile() { return new File([photoBlob()], photoName(), { type: 'image/png' }); }
  function photoBody() {
    var sh = false; try { sh = !!(IMG && navigator.canShare && navigator.canShare({ files: [photoFile()] })); } catch (e) { }
    return [
      h('div', { class: 'bar' }, h('b', { class: 'mt' }, A.y + '년 ' + A.m + '월'), h('div', { class: 'nav' }, h('button', { type: 'button', 'data-act': 'pmon', 'data-v': -1, 'aria-label': '이전 달' }, '‹'), h('button', { type: 'button', 'data-act': 'pmon', 'data-v': 1, 'aria-label': '다음 달' }, '›'))),
      !A.st.set && h('p', { class: 'warn' }, '지금은 예시 근무표입니다. 먼저 내 근무로 바꿔 주세요.'),
      IMG ? h('img', { class: 'ph0', src: IMG, alt: A.m + '월 근무표 사진 미리보기' }) : h('p', { class: 'warn' }, '이 브라우저에서는 사진을 만들 수 없습니다.'),
      IMG && h('button', { type: 'button', class: 'main', 'data-act': 'psavefile' }, '사진 저장'),
      sh && h('button', { type: 'button', class: 'line', 'data-act': 'pshare' }, '사진첩에 넣거나 보내기'),
      h('p', { class: 'sub' }, '위쪽은 시계 자리로 비워 두었습니다. 메모와 급여는 들어가지 않습니다. 저장한 뒤 휴대폰 설정에서 배경화면으로 고르고, 근무가 바뀌면 다시 저장해 주세요.')];
  }
  function showPhoto() { try { IMG = makePhoto(); } catch (e) { IMG = ''; } open('잠금화면 사진', photoBody()); }

  /* ================= 유료 예정 기능 미리보기 ================= */
  function panels() {
    var ro = !!A.view, o = A.st.opt;
    fill($('prev'), ro || A.year ? null : [
      h('h2', null, '유료 예정 기능 미리보기'), h('p', { class: 'sub' }, '지금은 결제 없이 켜서 써 볼 수 있습니다.'),
      h('label', { class: 'tg' }, h('span', null, h('b', null, '급여 대조'), h('small', null, '실수령 추정, 급여명세서와 비교')), h('input', { type: 'checkbox', id: 'tpay', checked: o.pay })),
      !!o.pay && h('div', { class: 'pn', id: 'ppay' }, payPanel()),
      h('label', { class: 'tg' }, h('span', null, h('b', null, '근무조 비교'), h('small', null, '최대 3개 조와 겹쳐 보고 같이 쉬는 날 찾기')), h('input', { type: 'checkbox', id: 'tcrew', checked: o.crew })),
      !!o.crew && h('div', { class: 'pn' }, crewPanel()),
      h('label', { class: 'tg' }, h('span', null, h('b', null, '연차 추천'), h('small', null, '연차 1~2개로 길게 이어 쉬는 날 찾기')), h('input', { type: 'checkbox', id: 'tleave', checked: o.leave })),
      !!o.leave && h('div', { class: 'pn', id: 'pleave' }, leavePanel())]);
    $('acts').hidden = ro; $('home').hidden = !ro;
    if (ro) $('home').firstChild.textContent = A.st.set ? '내 근무표로 돌아가기' : '내 근무표 만들기';
  }
  var SL = [['gross', '총 지급액(세전)'], ['night', '야간 수당'], ['hol', '휴일 수당'], ['ot', '연장·특근 수당'], ['net', '실수령액']];
  function payPanel() {
    var p = S.pay(A.st, A.y, A.m), d = deduct(A.st, A.y, p.total), sl = A.st.pay.slip[A.y + '-' + S.p2(A.m)] || {}, r = RATE[A.y];
    return [
      A.st.pay.ex && h('p', { class: 'warn' }, '예시 시급으로 계산 중입니다. 먼저 내 급여를 입력해 주세요.'),
      r && p.hourly < r.min && h('p', { class: 'warn' }, '입력한 조건의 통상시급이 ' + A.y + '년 최저임금 ' + won(r.min) + '보다 낮게 나옵니다. 입력값을 확인해 주세요.'),
      h('h3', null, A.m + '월 실수령 [추정]'),
      h('div', { class: 'pr' }, h('b', null, '예상 급여(세전)'), h('strong', null, won(p.total))),
      d.rows.map(function (x) { return h('div', { class: 'pr' }, h('b', null, x[0]), h('span', null, x[1]), h('strong', null, won(-x[2]))); }),
      h('div', { class: 'pr sum' }, h('b', null, '실수령 추정'), h('strong', null, won(d.net))),
      h('p', { class: 'est' }, '[추정] 법정 기준과 다를 수 있음, 참고용. ' + (r ? A.y + '년 요율' : '가장 가까운 연도의 요율') + ' 기준이며 부양가족, 상여, 정산은 반영하지 않습니다.'),
      h('h3', null, A.m + '월 급여명세서와 비교'),
      h('p', { class: 'sub' }, '명세서에 있는 항목만 적으면 됩니다. 항목이 아예 없으면 0을 적어 주세요.'),
      h('div', { class: 'two' }, SL.map(function (x) { return field(x[1], h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', 'data-slip': x[0], value: sl[x[0]] === undefined ? '' : sl[x[0]].toLocaleString('ko-KR') })); })),
      h('div', { id: 'cmp', 'aria-live': 'polite' }, cmpView())];
  }
  function cmpView() {
    var p = S.pay(A.st, A.y, A.m), sl = A.st.pay.slip[A.y + '-' + S.p2(A.m)]; if (!sl) return null;
    var c = compare(p, sl), rows = c.rows.slice(), sg = function (v) { return (v > 0 ? '+' : '') + won(v); };
    if (sl.net !== undefined) { var nt = deduct(A.st, A.y, p.total).net; rows.push({ n: '실수령액', exp: nt, act: sl.net, diff: sl.net - nt }); }
    return [rows.map(function (x) { return h('div', { class: 'pr' }, h('b', null, x.n), h('span', null, '예상 ' + won(x.exp)), h('strong', { class: x.diff < 0 ? 'red' : null }, x.diff ? sg(x.diff) : '같음')); }),
      c.hint.length ? h('div', { class: 'warn' }, h('b', null, '확인해 볼 항목'), h('ul', { class: 'li' }, c.hint.map(function (x) { return h('li', null, x.none ? x.n + '이 명세서에는 없는데, 입력한 조건으로는 약 ' + won(x.miss) + '이 나옵니다.' : x.n + '이 예상보다 ' + won(x.miss) + ' 적습니다.'); })), h('p', null, '빠졌다고 단정할 수는 없습니다. 근무일수와 배율, 다른 이름의 수당에 포함됐는지 먼저 확인해 보세요.'))
        : rows.length && c.rows.length ? h('p', { class: 'sub' }, '적은 항목 가운데 예상보다 눈에 띄게 적은 것은 없습니다.') : null,
      h('p', { class: 'est' }, '[추정] 법정 기준과 다를 수 있음, 참고용')];
  }
  function crewPanel() {
    var st = A.st, a = S.dn(A.y, A.m, 1), L = S.days(A.y, A.m), i, o = [], t = S.today(); for (i = 0; i < L; i++) if (S.restAll(st, a + i)) o.push((i + 1) + '일(' + S.WD[S.dow(a + i)] + ')');
    return [st.crews.map(function (c, j) { return h('div', { class: 'cr' }, h('b', null, 'ABC'[j] + '. ' + (c.n || '이름 없음')), h('span', null, S.patName(c.pat) + ' · 오늘 ' + T[S.at(c, t)].n), h('button', { type: 'button', class: 'lnk', 'data-act': 'crew', 'data-v': j }, '고치기')); }),
      st.crews.length < 3 && h('button', { type: 'button', class: 'line', 'data-act': 'crew', 'data-v': st.crews.length }, '비교할 조 추가'),
      st.crews.length > 0 && [restSeg(),
        h('p', { class: 'tog' }, h('b', null, A.m + '월 같이 쉬는 날 ' + o.length + '일'), o.length ? h('span', null, o.join(', ')) : h('span', null, '이번 달에는 없습니다.')),
        h('p', { class: 'sub' }, '달력 칸 아래 작은 글자가 ' + st.crews.map(function (c, j) { return 'ABC'[j]; }).join('·') + ' 순서의 근무이고, 초록 테두리가 같이 쉬는 날입니다.')]];
  }
  function restSeg() { var b = A.st.opt.restB; return h('div', { class: 'seg', role: 'group', 'aria-label': '쉬는 날 기준' }, h('button', { type: 'button', 'data-act': 'restb', 'data-v': 1, 'aria-pressed': b ? 'true' : 'false' }, '비번도 쉬는 날'), h('button', { type: 'button', 'data-act': 'restb', 'data-v': 0, 'aria-pressed': b ? 'false' : 'true' }, '휴무·연차만')); }
  function leavePanel() {
    var st = A.st, o = st.opt, r = leaves(st, o.lk, o.lm, S.today()), md = function (n) { var a = S.ymd(n); return a[1] + '/' + a[2] + '(' + S.WD[S.dow(n)] + ')'; }, e = S.ymd(r.end);
    return [!st.set && h('p', { class: 'warn' }, '지금은 예시 근무표로 찾은 결과입니다.'),
      chips([['1', '연차 1개'], ['2', '연차 2개']], String(o.lk), 'lk'), chips([['3', '3개월'], ['6', '6개월'], ['12', '1년']], String(o.lm), 'lm'), restSeg(),
      h('label', { class: 'tg' }, h('span', null, h('b', null, '공휴일에는 쉽니다'), h('small', null, '켜면 근무표에 근무로 적힌 공휴일도 쉬는 날로 봅니다. 추천에만 쓰이고 달력과 급여는 그대로입니다.')), h('input', { type: 'checkbox', id: 'thol', checked: o.holOff })),
      h('p', { class: 'sub' }, '연차 없이 가장 길게 쉬는 기간은 ' + r.now + '일입니다.'),
      r.list.length ? r.list.map(function (x) { return h('div', { class: 'lv' }, h('div', null, h('b', null, md(x.a) + '~' + md(x.z) + ' ' + x.len + '일 연속'), h('span', null, '연차 ' + x.use.map(md).join(', ') + (x.wk ? ' · 주말·공휴일 ' + x.wk + '일 포함' : '') + (x.night ? ' · 첫날 아침에 야간 퇴근' : ''))), h('button', { type: 'button', class: 'lnk', 'data-act': 'leaveadd', 'data-v': x.use.join(',') }, '연차 넣기')); })
        : h('p', null, '이 조건으로 이어 쉴 수 있는 날을 찾지 못했습니다.'),
      r.unknown > 0 && h('p', { class: 'sub' }, '근무가 정해지지 않은 날이 ' + r.unknown + '일 있어, 그 앞뒤는 이어서 세지 않았습니다.'),
      !S.HOL[e[0]] && h('p', { class: 'sub' }, e[0] + '년 공휴일은 아직 들어 있지 않습니다.'),
      h('p', { class: 'sub' }, '연차를 쓸 수 있는지는 회사와 먼저 확인해 주세요.')];
  }
  var C = null;
  function myPos(t) { var g = S.seg(A.st, t); return g.pat ? S.mod(t - g.base + g.pos, g.pat.length) : 0; }
  function myPat() { return S.seg(A.st, S.today()).pat || 'DDNNBO'; }
  function crewBody() {
    var ps = Object.keys(S.PRESET), mp = myPat(), same = ps.indexOf(mp) < 0;
    return [field('이름', h('input', { id: 'cn', type: 'text', maxlength: 10, autocomplete: 'off', placeholder: '예: 옆 조, 지훈', value: C.n })),
      field('교대 패턴', h('select', { id: 'cp' }, same && h('option', { value: mp }, '내 패턴과 같음'), ps.map(function (k) { return h('option', { value: k }, S.PRESET[k]); }), C.pat !== mp && ps.indexOf(C.pat) < 0 && h('option', { value: C.pat }, S.patName(C.pat)), h('option', { value: '*' }, '글자로 직접 입력'))),
      C.txt !== null && field('패턴 글자', h('input', { id: 'ct', type: 'text', autocomplete: 'off', value: C.txt, placeholder: '예: 주주휴야야휴' }), '주·오·야·당·비·휴, 최대 60일'),
      C.txt !== null && h('button', { type: 'button', class: 'lnk', 'data-act': 'ctxt' }, '이 글자로 적용'),
      field('이 조의 오늘 근무', h('select', { id: 'cs' }, posOptions(C.pat)), '오늘 며칠째 근무인지 골라 주세요.'),
      h('button', { type: 'button', class: 'main', 'data-act': 'crewsave' }, '저장'), C.i < A.st.crews.length && h('button', { type: 'button', class: 'line', 'data-act': 'crewdel' }, '이 조 빼기')];
  }
  function showCrew() { open('비교할 조 ' + 'ABC'[C.i], crewBody()); $('cp').value = C.txt !== null ? '*' : C.pat; $('cs').value = String(C.pos); }

  /* ================= 이벤트 ================= */
  function go(d) { if (A.year) A.y += d; else { A.m += d; if (A.m < 1) { A.m = 12; A.y--; } if (A.m > 12) { A.m = 1; A.y++; } } if (A.y < 2000) { A.y = 2000; A.m = 1; } if (A.y > 2099) { A.y = 2099; A.m = 12; } S.render(); }
  function copy() {
    var i = $('slink'), ok = function () { toast('링크를 복사했습니다.'); }, old = function () { i.focus(); i.select(); i.setSelectionRange(0, 9999); var r = false; try { r = document.execCommand('copy'); } catch (e) { } if (r) ok(); else toast('자동 복사가 막혀 있습니다. 선택된 링크를 길게 눌러 복사해 주세요.'); };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(i.value).then(ok, old); else old();
  }
  var RO = { prev: 1, next: 1, today: 1, year: 1, month: 1, home: 1, close: 1 };
  var act = {
    prev: function () { go(-1); }, next: function () { go(1); },
    today: function () { var a = S.ymd(S.today()); A.y = a[0]; A.m = a[1]; A.year = false; S.render(); },
    year: function () { A.year = !A.year; S.render(); }, month: function (b) { A.m = +b.dataset.m; A.year = false; S.render(); window.scrollTo(0, 0); },
    home: function () { try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { location.hash = ''; } S.route(); S.render(); if (!A.st.set) act.pattern(); },
    close: function () { if (D !== null && $('memo')) { if (!readDay()) return; commit(); D = null; close(); } else close(); },
    day: function (b) { D = +b.dataset.n; showDay(); },
    ex: function (b) { pickEx(b.dataset.v); }, exs: function (b) { if (!readDay()) return; var x = Object.assign({}, A.st.ex[S.iso(D)]); x.s = b.dataset.v; delete x.h; setEx(x); commit(); showDay(); },
    restore: function () { if (!readDay()) return; setEx({ m: (A.st.ex[S.iso(D)] || {}).m }); commit(); showDay(); toast('원래 패턴으로 되돌렸습니다.'); },
    daydone: function () { act.close(); },
    pattern: function () {
      var t = S.today(), g = S.seg(A.st, t), p = g.pat || 'DDNNBO';
      P = { pat: p, none: !g.pat, custom: !!g.pat && !S.PRESET[p], date: S.iso(t), pos: g.pat ? S.mod(t - g.base + g.pos, p.length) : 0, mode: A.st.set ? 'from' : 'all' }; showPat();
    },
    nopat: function () { readPat(); P.none = true; P.custom = false; showPat(); }, pfrom: function (b) { readPat(); P.mode = b.dataset.v; showPat(); },
    preset: function (b) { readPat(); P.custom = false; P.none = false; P.pos = 0; newPat(b.dataset.v); showPat(); },
    custom: function () { readPat(); P.custom = true; P.none = false; showPat(); },
    len: function (b) { readPat(); newPat(+b.dataset.v > 0 ? P.pat + 'O' : P.pat.slice(0, -1)); showPat(); },
    brush: function (b) { readPat(); brush = b.dataset.v; showPat(); },
    pcell: function (b) { readPat(); var i = +b.dataset.v; newPat(P.pat.slice(0, i) + brush + P.pat.slice(i + 1)); showPat(); },
    ptxt: function () { var p = parseText($('ptxt').value); if (!p) return toast('주·오·야·당·비·휴 글자로 1~60일을 적어 주세요.'); readPat(); newPat(p); showPat(); },
    psave: function () {
      readPat(); var st = A.st, n = S.parse(P.date), from = P.mode === 'from', first = !st.set, j = snap(), none = P.none;
      if (n === null || (from && n <= S.MIN)) return toast('날짜를 골라 주세요.');
      var g = { from: from ? n : S.MIN, pat: none ? '' : P.pat, base: n, pos: none ? 0 : P.pos }, o = S.seg(st, n);
      if (from && o.pat === g.pat && (none || S.mod(n - o.base + o.pos - g.pos, g.pat.length) === 0)) return toast('그날부터의 근무가 지금과 같습니다. 패턴이나 시작일을 바꿔 주세요.');
      st.segs = from ? st.segs.filter(function (x) { return x.from !== n; }).concat(g).sort(function (a, b) { return a.from - b.from; }) : [g];
      st.set = 1; if (first && none) { commit(); act.stamp(); return; }
      close(); commit();
      if (first) toast('근무표를 만들었습니다.'); else toast(from ? S.ymd(n)[1] + '월 ' + S.ymd(n)[2] + '일부터 바꿨습니다.' : '근무표를 모두 바꿨습니다.', '되돌리기', function () { undo(j); });
    },
    segdel: function (b) { readPat(); var j = snap(); A.st.segs.splice(+b.dataset.v, 1); commit(); showPat(); toast('바뀐 근무를 지웠습니다.', '되돌리기', function () { undo(j); if (P && $('pchk')) showPat(); }); },
    tools: function () { open('근무표 도구', toolBody()); },
    stamp: function () { K = { h: [] }; month0(A.y, A.m); S.render(); showStamp(); },
    stampat: function () { if (!readDay()) return; var a = S.ymd(D); D = null; K = { h: [] }; month0(a[0], a[1], a[2]); commit(); showStamp(); },
    scell: function (b) { K.d = +b.dataset.v; showStamp(); }, sskip: function () { K.d++; showStamp(); },
    smon: function (b) { var i = K.y * 12 + K.m - 1 + +b.dataset.v; if (i < 24000 || i > 25199) return; month0(Math.floor(i / 12), i % 12 + 1); S.render(); showStamp(); },
    put: function (b) {
      var st = A.st, n = S.dn(K.y, K.m, K.d), k = S.iso(n); K.h.push({ n: n, j: snap() });
      if (!st.set) { st.set = 1; st.segs = [{ from: S.MIN, pat: '', base: n, pos: 0 }]; }
      S.setHand(st, n, b.dataset.v); if (st.ex[k] && st.ex[k].t) { var e = S.cleanEx({ m: st.ex[k].m }); if (e) st.ex[k] = e; else delete st.ex[k]; }
      K.d++; commit(); showStamp();
    },
    sback: function () {
      var o = K.h.pop(), a;
      if (o) { undo(o.j); a = S.ymd(o.n); month0(a[0], a[1], a[2]); S.render(); }
      else { K.d = Math.max(1, K.d - 1); S.setHand(A.st, S.dn(K.y, K.m, K.d), ''); commit(); }
      showStamp();
    },
    sclear: function () { var j = snap(), y = K.y, m = K.m; delete A.st.hand[S.ym(y, m)]; K.h = []; K.d = 1; commit(); showStamp(); toast(m + '월에 찍은 근무를 비웠습니다.', '되돌리기', function () { undo(j); if ($('box').querySelector('.st')) { month0(y, m); S.render(); showStamp(); } }); },
    photo: function () { A.year = false; S.render(); showPhoto(); }, pmon: function (b) { go(+b.dataset.v); showPhoto(); },
    psavefile: function () { download(photoName(), photoBlob()); toast(photoName() + ' 저장을 시작했습니다.'); },
    pshare: function () { navigator.share({ files: [photoFile()] }).catch(function (e) { if (e.name !== 'AbortError') toast('보내지 못했습니다. 사진 저장을 눌러 주세요.'); }); },
    alarm: function () { X.n = 1; A.st.al.on = 1; S.save(); showIcs(); },
    leavego: function () { A.st.opt.leave = 1; A.year = false; close(); commit(); var e = $('tleave'); e.focus({ preventScroll: true }); if (e.scrollIntoView) e.parentNode.scrollIntoView({ block: 'start' }); },
    lk: function (b) { A.st.opt.lk = +b.dataset.v; commit(); }, lm: function (b) { A.st.opt.lm = +b.dataset.v; commit(); },
    leaveadd: function (b) { var j = snap(), u = b.dataset.v.split(',').map(Number); u.forEach(function (n) { var k = S.iso(n); A.st.ex[k] = S.cleanEx({ t: 'Y', m: (A.st.ex[k] || {}).m }); }); commit(); toast(u.map(function (n) { return S.ymd(n)[1] + '/' + S.ymd(n)[2]; }).join(', ') + ' 연차를 넣었습니다.', '되돌리기', function () { undo(j); }); },
    paycfg: function () { open('급여 조건', payBody()); }, pmode: function (b) { var m = b.dataset.v === 'm'; $('boxh').hidden = m; $('boxm').hidden = !m; b.parentNode.childNodes.forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); }); },
    paysave: savePay,
    ics: function () { X.n = 1; showIcs(); }, icsn: function (b) { keepIcs(); X.n = +b.dataset.v; showIcs(); },
    icsgo: function () { var t = readIcs(); if (!t) return; download(icsName(), t, 'text/calendar;charset=utf-8'); toast(icsName() + ' 저장을 시작했습니다.'); },
    icsshare: function () { var t = readIcs(); if (!t) return; navigator.share({ files: [icsFile(t)] }).catch(function (e) { if (e.name !== 'AbortError') toast('보내지 못했습니다. 파일로 저장해 주세요.'); }); },
    share: function () { open('가족·연인에게 공유', shareBody()); }, copy: copy,
    sendlink: function () { navigator.share({ title: '내 근무표', url: $('slink').value }).catch(function (e) { if (e.name !== 'AbortError') copy(); }); },
    more: function () { open('백업과 초기화', moreBody()); },
    backup: function () { if (!A.st.id) S.save(); download('shift-calendar-backup-' + S.iso(S.today()) + '.json', JSON.stringify(A.st), 'application/json'); },
    restorefile: function () { $('bfile').click(); },
    wipe: function (b) { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = '한 번 더 누르면 모두 지웁니다'; return; } A.st = S.def(); try { localStorage.removeItem(S.KEY); localStorage.removeItem(S.OLD); } catch (e) { } close(); S.render(); toast('모두 지웠습니다.'); },
    crew: function (b) { var i = +b.dataset.v, c = A.st.crews[i], t = S.today(); C = c ? { i: i, n: c.n, pat: c.pat, pos: S.mod(t - c.base + c.pos, c.pat.length), txt: null } : { i: i, n: '', pat: myPat(), pos: myPos(t), txt: null }; showCrew(); },
    ctxt: function () { var p = parseText($('ct').value); if (!p) return toast('주·오·야·당·비·휴 글자로 1~60일을 적어 주세요.'); C.n = $('cn').value; C.txt = $('ct').value; C.pat = p; C.pos = 0; showCrew(); },
    crewsave: function () { if (C.txt !== null && parseText($('ct').value) !== C.pat) return toast('패턴 글자를 먼저 적용해 주세요.'); A.st.crews[C.i] = { n: $('cn').value.trim().slice(0, 10), pat: C.pat, base: S.today(), pos: +$('cs').value }; close(); commit(); },
    crewdel: function () { A.st.crews.splice(C.i, 1); close(); commit(); },
    restb: function (b) { A.st.opt.restB = +b.dataset.v; commit(); }
  };
  document.addEventListener('click', function (e) {
    if (e.target === sheet) return act.close();
    var b = e.target.closest && e.target.closest('[data-act]'); if (!b || b.disabled) return;
    var k = b.dataset.act; if (A.view && !RO[k]) return; /* 받은 근무표에서는 보기 동작만 허용 */
    act[k](b);
  });
  document.addEventListener('keydown', function (e) {
    if (sheet.hidden) return;
    if (e.key === 'Escape') { e.preventDefault(); act.close(); }
    if (e.key === 'Tab') { var q = [].filter.call(box.querySelectorAll('button,input,select,textarea,summary'), function (x) { return !x.disabled && !x.closest('[hidden]'); }), a = document.activeElement; if (!q.length) return; if (e.shiftKey && (a === q[0] || a === $('bt'))) { e.preventDefault(); q[q.length - 1].focus(); } else if (!e.shiftKey && a === q[q.length - 1]) { e.preventDefault(); q[0].focus(); } }
  });
  document.addEventListener('change', function (e) {
    var t = e.target; if (A.view) return;
    if (t.id === 'tpay') { A.st.opt.pay = t.checked ? 1 : 0; commit(); $('tpay').focus(); }
    if (t.id === 'tcrew') { A.st.opt.crew = t.checked ? 1 : 0; commit(); $('tcrew').focus(); }
    if (t.id === 'tleave') { A.st.opt.leave = t.checked ? 1 : 0; commit(); $('tleave').focus(); }
    if (t.id === 'thol') { A.st.opt.holOff = t.checked ? 1 : 0; commit(); $('thol').focus(); }
    if (t.id === 'xal') { keepIcs(); showIcs(); }
    if (t.id === 'pdate' || t.id === 'ppos') { readPat(); $('pchk').textContent = checkText(); }
    if (t.id === 'five') { var on = t.checked; $('mot1').value = on ? '1.5' : '1'; $('mnight').value = on ? '0.5' : '0'; $('mhol').value = on ? '1.5' : '0'; $('mhol8').value = on ? '2' : '0'; }
    if (t.id === 'cp') { C.n = $('cn').value; if (t.value === '*') C.txt = ''; else { C.txt = null; C.pat = t.value; C.pos = 0; } showCrew(); }
    if (t.id === 'bfile' && t.files[0]) {
      if (t.files[0].size > 1e6) return toast('백업 파일이 아닌 것 같습니다.');
      var r = new FileReader(); r.onload = function () { var s = null; try { s = S.clean(JSON.parse(r.result)); } catch (x) { } if (!s) return toast('백업 파일을 읽을 수 없습니다. 지금 근무표는 그대로입니다.'); var old = A.st; A.st = s; close(); commit(); toast('백업을 불러왔습니다.', '되돌리기', function () { A.st = old; commit(); }); }; r.readAsText(t.files[0]);
    }
  });
  document.addEventListener('input', function (e) {
    var k = e.target.dataset && e.target.dataset.slip; if (!k || A.view) return;
    var v = nval(e.target), key = A.y + '-' + S.p2(A.m), o = A.st.pay.slip[key] || {};
    if (Number.isNaN(v) || v > 1e8) { e.target.setAttribute('aria-invalid', 'true'); return; } e.target.removeAttribute('aria-invalid');
    if (v === null) delete o[k]; else o[k] = v;
    if (Object.keys(o).length) A.st.pay.slip[key] = o; else delete A.st.pay.slip[key];
    S.save(); fill($('cmp'), cmpView());
  });
  window.addEventListener('hashchange', function () { hide(); D = null; S.route(); S.render(); });
  var last = S.today(); document.addEventListener('visibilitychange', function () { if (!document.hidden && S.today() !== last) { last = S.today(); if (sheet.hidden) S.render(); } });
  window.addEventListener('storage', function (e) { if (e.key === S.KEY && sheet.hidden) { A.st = S.load(); S.render(); } });

  A.hooks.push(panels); S.render();
  if (web && 'serviceWorker' in navigator && document.querySelector('link[rel=manifest]')) navigator.serviceWorker.register('sw.js', { scope: './' }).catch(function () { });
})(SC);
