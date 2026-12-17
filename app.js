/* ==== Job Eval: chế độ hàng đợi ====
   App gửi link → backend đọc JD và ghi vào tab Queue → scheduled task Claude (mỗi giờ)
   chạy /resume-evaluator, ghi kết quả về sheet → app đọc và hiển thị. */
var $ = function (id) { return document.getElementById(id); };
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
var items = [], openId = null, pollTimer = null, loading = false;

try { items = JSON.parse(localStorage.getItem('queue') || '[]'); } catch (e) { items = []; }

function pending() { return items.some(function (x) { return x.status === 'Chờ' || x.status === 'Đang chấm'; }); }

function refresh(quiet) {
  if (loading) return; loading = true;
  if (!quiet) $('syncPill').classList.remove('hide');
  api('list').then(function (r) {
    items = r || []; try { localStorage.setItem('queue', JSON.stringify(items)); } catch (e) {}
    render();
  }).catch(function (e) { if (!quiet) toast('Không tải được danh sách: ' + e.message); })
    .then(function () { loading = false; $('syncPill').classList.add('hide'); schedule(); });
}
function schedule() {
  clearTimeout(pollTimer);
  if (pending() && document.visibilityState === 'visible') pollTimer = setTimeout(function () { refresh(true); }, 60000);
}
document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') refresh(true); else clearTimeout(pollTimer); });

function toast(msg) { var t = $('toast'); t.textContent = msg; t.classList.add('on'); setTimeout(function () { t.classList.remove('on'); }, 3500); }

function pill(x) {
  var cls = { 'Chờ': 'wait', 'Đang chấm': 'run', 'Xong': 'ok', 'Lỗi': 'bad' }[x.status] || 'wait';
  var label = x.status === 'Xong' ? (x.applied ? 'Đã apply' : 'Xong') : x.status;
  return '<span class="pill ' + cls + '">' + esc(label) + '</span>';
}

function render() {
  if (openId) { var it = items.filter(function (x) { return x.id === openId; })[0]; if (it) return renderDetail(it); openId = null; }
  $('detail').classList.add('hide'); $('applyBar').style.display = 'none';
  $('home').classList.remove('hide');
  $('list').innerHTML = items.length ? items.map(function (x) {
    var score = x.status === 'Xong' && x.overall !== '' ? '<b class="sc ' + tone(x.overall) + '">' + esc(x.overall) + '</b>' : '';
    return '<a href="#" class="item" data-id="' + esc(x.id) + '"><div class="t"><b>' + esc(x.title || x.link) + '</b><small>' +
      esc(x.company || '') + (x.company ? ' · ' : '') + esc(x.created) + '</small></div><div class="r">' + score + pill(x) + '</div></a>';
  }).join('') : '<p class="note">Chưa có job nào. Dán link ở trên hoặc share từ app LinkedIn.</p>';
  tick();
}

/* Màu điểm: >=8 xanh lá · 7–7.9 xanh ngọc · 5–6.9 cam · <5 đỏ */
function tone(v) { v = Number(v); return v >= 8 ? 's-hi' : v >= 7 ? 's-ok' : v >= 5 ? 's-mid' : 's-lo'; }

/* Trạng thái hàng đợi: Claude được gọi ngay khi có job mới; 21:47 mỗi tối có 1 lượt quét dự phòng */
function tick() {
  var el = $('qNote'); if (!el) return;
  var wait = items.filter(function (x) { return x.status === 'Chờ'; }).length;
  var run = items.filter(function (x) { return x.status === 'Đang chấm'; }).length;
  var h = run ? '⚙️ Claude đang chấm <b>' + run + '</b> job' : wait ? '⏳ <b>' + wait + '</b> job đang chờ Claude nhận' : '✅ Hàng đợi trống';
  h += '<br><small>Claude bắt đầu chấm ngay khi có job mới. Lượt quét dự phòng: 21:47 mỗi tối.</small>';
  if (wait && !run) h += '<br><button id="kickBtn" class="btn ghost" type="button" style="margin-top:8px;padding:9px">Gọi Claude chấm ngay</button>';
  el.innerHTML = h;
  var kb = $('kickBtn');
  if (kb) kb.onclick = function () {
    kb.disabled = true; kb.textContent = 'Đang gọi...';
    api('kick').then(function (r) { toast(r.ok ? 'Đã gọi Claude, kết quả sẽ tự hiện' : r.error); })
      .catch(function (e) { toast(e.message); }).then(function () { kb.disabled = false; kb.textContent = 'Gọi Claude chấm ngay'; });
  };
}

function renderDetail(x) {
  $('home').classList.add('hide'); var d = $('detail'); d.classList.remove('hide');
  var r = x.result || {}, h = '<button class="back" id="backBtn" type="button">‹ Danh sách</button>';
  h += '<div class="card"><div class="job"><h2>' + esc(x.title || 'Job') + '</h2><p>' + esc(x.company || '') + ' · gửi ' + esc(x.created) + '</p>' +
       '<p style="margin-top:6px">' + pill(x) + (x.applied ? ' <span class="note">apply ngày ' + esc(x.applied) + '</span>' : '') + '</p></div>';

  if (x.status === 'Chờ' || x.status === 'Đang chấm') {
    h += '<p class="note">' + (x.status === 'Chờ' ? 'Đang chờ Claude nhận job. Có thể đóng app, xong sẽ có thông báo. Nếu chờ lâu, bấm \"Gọi Claude chấm ngay\" ở danh sách.' : 'Claude đang chấm job này.') + '</p></div>';
  } else if (x.status === 'Lỗi') {
    h += '<p class="err">' + esc(x.error || 'Lỗi không rõ') + '</p><button class="btn" id="retryBtn" type="button">Xếp hàng lại</button></div>';
  } else {
    h += '<div class="score"><div class="big ' + tone(x.overall) + '">' + esc(x.overall) + '<small>/10</small></div><div><b>' + esc(r.band || '') + '</b><div class="note" style="margin:2px 0 0">' + esc(r.verdict || '') + '</div></div></div>';
    h += '<div class="kpis"><div class="kpi"><b>' + esc(x.jobFit) + '%</b><span>Job fit</span></div><div class="kpi"><b>' + esc(x.quality) + '</b><span>Chất lượng' +
         (r.passed != null ? ' ' + esc(r.passed) + '/22' : '') + '</span></div><div class="kpi"><b>' + esc(x.interview) + '%</b><span>Khả năng phỏng vấn</span></div></div>';
    if (r.required != null) h += '<p class="note">Bắt buộc ' + esc(r.required) + '% · Kinh nghiệm ' + esc(r.experience) + '% · Quy mô ' + esc(r.scope) + '%</p>';
    h += '</div>';
    if (x.docx || x.pdf) h += '<div class="card files"><h3>CV đã xuất</h3><div class="row">' +
      (x.docx ? '<a class="main" href="' + esc(x.docx) + '" target="_blank" rel="noopener">Tải .docx</a>' : '') +
      (x.pdf ? '<a href="' + esc(x.pdf) + '" target="_blank" rel="noopener">Xem PDF</a>' : '') + '</div>' +
      (r.pages ? '<p class="note">' + esc(r.pages) + ' trang</p>' : '') + '</div>';
    var gaps = r.residual_gaps || [];
    h += '<div class="card"><h3>Gaps còn lại (' + gaps.length + ')</h3>' + (gaps.length ? '' : '<p class="note">Không còn gap quan trọng.</p>');
    gaps.forEach(function (g) {
      h += '<div class="gap"><b>' + esc(g.requirement) + '</b><div class="why">' + esc(g.why) + '</div><div>' + esc(g.close) + '</div>' +
           (g.question ? '<div class="q">❓ ' + esc(g.question) + '</div>' : '') + '</div>';
    });
    h += '</div><div class="card"><h3>Gợi ý chỉnh tiếp</h3><ul class="sug">' + (r.suggestions || []).map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul>';
    if ((r.changes || []).length) h += '<details><summary>CV đã thay đổi gì</summary><ul class="sug">' + r.changes.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul></details>';
    if ((r.keywords || []).length) h += '<details><summary>Từ khoá JD</summary><p class="note">' + esc(r.keywords.join(' · ')) + '</p></details>';
    h += '<p class="note">Trả lời câu hỏi gap: mở Claude, chạy /resume-evaluator với link này và gửi câu trả lời để chấm lại.</p></div>';
  }
  h += '<div class="card"><a href="' + esc(x.link) + '" target="_blank" rel="noopener" class="lnk">Mở job post</a>' +
       (x.status !== 'Đang chấm' ? ' · <a href="#" id="delBtn" class="lnk bad">Xoá khỏi danh sách</a>' : '') + '</div>';
  d.innerHTML = h;
  $('backBtn').onclick = function () { openId = null; render(); window.scrollTo(0, 0); };
  if ($('retryBtn')) $('retryBtn').onclick = function () { this.disabled = true; act(api('retry', x.id), 'Đã xếp hàng lại'); };
  if ($('delBtn')) $('delBtn').onclick = function (e) { e.preventDefault(); if (confirm('Xoá job này khỏi hàng đợi? (Không ảnh hưởng sheet tracker và file trên Drive)')) { openId = null; act(api('remove', x.id), 'Đã xoá'); } };
  var bar = $('applyBar');
  bar.style.display = x.status === 'Xong' && !x.applied ? 'block' : 'none';
  $('applyMsg').textContent = x.notYet ? 'Đã đánh dấu chưa apply. Nộp rồi thì bấm Đã apply.' : 'Anh đã nộp đơn cho job này chưa?';
  $('notYet').classList.toggle('hide', !!x.notYet);
}

function act(p, msg) {
  return p.then(function () { toast(msg); refresh(true); }).catch(function (e) { toast(e.message); render(); });
}

$('list').onclick = function (e) {
  var a = e.target.closest('a.item'); if (!a) return; e.preventDefault();
  openId = a.dataset.id; render(); window.scrollTo(0, 0);
};

$('didApply').onclick = function () {
  var b = this; b.disabled = true; b.textContent = 'Đang lưu...';
  api('markApplied', openId).then(function (r) {
    items.forEach(function (x) { if (x.id === openId) x.applied = r.applyDate; });
    toast(r.updated ? 'Đã cập nhật dòng có sẵn trong tracker' : 'Đã ghi vào tracker'); render(); refresh(true);
  }).catch(function (e) { toast('Chưa lưu được: ' + e.message); })
    .then(function () { b.disabled = false; b.textContent = 'Đã apply'; });
};
$('notYet').onclick = function () { items.forEach(function (x) { if (x.id === openId) x.notYet = true; }); render(); };

function submit(link, jd) {
  if (!link && !(jd && jd.length > 200)) { toast('Dán link job hoặc nội dung JD trước đã.'); return; }
  var b = $('goBtn'); b.disabled = true; b.textContent = 'Đang đọc JD...';
  api('enqueue', link, jd || '').then(function (it) {
    $('link').value = ''; $('jd').value = ''; $('jdBox').open = false;
    toast(it.duplicate ? 'Job này đã có trong hàng đợi' : it.fire && !it.fire.ok ? 'Đã xếp hàng, nhưng ' + it.fire.error : 'Đã xếp hàng, Claude đang bắt đầu chấm: ' + (it.title || 'job mới'));
    items = [it].concat(items.filter(function (x) { return x.id !== it.id; })); render(); refresh(true);
  }).catch(function (e) {
    toast(e.message); if (/JD/.test(e.message)) $('jdBox').open = true;
  }).then(function () { b.disabled = false; b.textContent = 'Xếp hàng chấm CV'; });
}
$('goBtn').onclick = function () { submit($('link').value.trim(), $('jd').value.trim()); };
$('refBtn').onclick = function () { refresh(false); };

/* Share link từ app LinkedIn vào Job Eval → xếp hàng luôn */
(function () {
  var q = new URLSearchParams(location.search), raw = [q.get('url'), q.get('text'), q.get('title')].filter(Boolean).join(' ');
  var m = raw.match(/https?:\/\/\S+/);
  if (m) { history.replaceState(null, '', location.pathname); $('link').value = m[0]; submit(m[0], ''); }
})();

render(); refresh(true);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
