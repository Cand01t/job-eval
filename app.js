/* ==== Hireme: chế độ hàng đợi ====
   App gửi link → backend đọc JD, ghi vào tab Queue và gọi scheduled task Claude qua API
   → Claude chạy /resume-evaluator, ghi kết quả về sheet → app đọc và hiển thị. */
var $ = function (id) { return document.getElementById(id); };
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
var hashJob = function () { var m = location.hash.match(/^#job=([\w-]+)/); return m ? m[1] : null; };   // link riêng cho từng job: …/#job=<id>
var items = [], itemsFresh = false, openId = (history.state && history.state.job) || hashJob() || null, pollTimer = null, loading = false, showHidden = false;
/* 8 trạng thái: Chờ và Đã chấm do hệ thống đặt; các trạng thái còn lại anh tự chọn trong trang chi tiết */
var STAGES = ['Chờ', 'Đã chấm', 'Đã apply', 'Không apply', 'Đã phỏng vấn', 'Đã bị từ chối', 'Đã nhận offer', 'Từ chối offer'];
var STAGE_CLS = { 'Bị loại': 'bad', 'Chờ': 'wait', 'Chờ đọc JD': 'wait', 'Đang chấm': 'run', 'Đang sửa': 'run', 'Đã chấm': 'ok', 'Đã apply': 'app', 'Không apply': 'mute', 'Đã phỏng vấn': 'int',
                  'Đã bị từ chối': 'bad', 'Đã nhận offer': 'win', 'Từ chối offer': 'mute', 'Lỗi': 'bad' };
var HIDDEN = ['Không apply', 'Đã bị từ chối', 'Bị loại'];
function disp(x) { return x.display || x.stage || ({ 'Chờ': 'Chờ', 'Đang chấm': 'Chờ', 'Xong': 'Đã chấm' }[x.status] || x.status); }
var sortBy = (function () { try { return localStorage.getItem('sortBy') || 'new'; } catch (e) { return 'new'; } })();
var STAT_F = ['chua', 'da', 'an', 'all'], STAT_L = { chua: 'Chưa apply', da: 'Đã apply', an: 'Đã ẩn', all: 'Tất cả' };   // bộ lọc trạng thái: chọn một
var statF = (function () { try { var v = localStorage.getItem('statF'); return STAT_L[v] ? v : 'chua'; } catch (e) { return 'chua'; } })();
function statOf(x) { return isHidden(x) ? 'an' : applied(x) ? 'da' : 'chua'; }
showHidden = statF === 'an' || statF === 'all';
var searchQ = '';   // ô tìm kiếm: lọc theo tên vị trí hoặc tên công ty, không phân biệt dấu và hoa thường
function fold(t) { return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase(); }
function matchQ(x) { if (!searchQ) return true; var hay = fold((x.title || '') + ' ' + (x.company || '')); return fold(searchQ).split(/\s+/).filter(Boolean).every(function (w) { return hay.indexOf(w) >= 0; }); }
var JUNIOR_MAX = 4;   // JD đòi trung bình ≤4 năm kinh nghiệm (vd. 2–6 năm = 4) → cờ vàng
function junior(x) { return x.yearsReq > 0 && x.yearsReq <= JUNIOR_MAX; }
$('searchIn').oninput = function () { searchQ = this.value.trim(); $('searchBtn').classList.toggle('on', true); render(); };
$('searchIn').onkeydown = function (e) { if (e.key === 'Enter') this.blur(); };
$('searchX').onclick = function () { searchQ = ''; $('searchIn').value = ''; $('searchBox').classList.add('hide'); $('searchBtn').classList.remove('on'); render(); };
$('sortBar').onclick = function (e) {
  if (e.target.closest && e.target.closest('#searchBtn')) {
    var bx = $('searchBox'), open = bx.classList.toggle('hide') === false;
    $('searchBtn').classList.toggle('on', open || !!searchQ);
    if (open) $('searchIn').focus(); else if (searchQ) { searchQ = ''; $('searchIn').value = ''; render(); }
    return;
  }
  var sf = e.target.closest && e.target.closest('button[data-f]');
  if (sf) { statF = sf.getAttribute('data-f'); showHidden = statF === 'an' || statF === 'all'; try { localStorage.setItem('statF', statF); } catch (er) {} render(); return; }
  var s = e.target.getAttribute && e.target.getAttribute('data-s'); if (!s) return;
  sortBy = s; try { localStorage.setItem('sortBy', s); } catch (er) {} render();
};
$('rescoreBtn').onclick = function () {
  var b = this; b.disabled = true;
  api('rescoreAll', true).then(function (p) {
    var n = p.revise + p.fresh;
    if (!n) { toast(p.running ? p.running + ' job đang được chấm, đợi xong rồi bấm lại' : 'Không có job nào cần chấm lại (job đã apply hoặc đã ẩn thì không chấm lại hàng loạt; mở job và bấm Chấm lại job này)'); return; }
    var ok = confirm('Chấm lại ' + n + ' job đang hiện theo skill mới nhất (dựng lại CV từ đầu, ra phiên bản mới, giữ trạng thái apply).\n' +
      (p.skipped ? 'Bỏ qua ' + p.skipped + ' job đã ẩn, đã apply trở lên, chưa có JD hoặc đang chấm.\n' : '') + 'Mỗi job tốn 1 lượt chạy Claude trong hạn mức gói Pro. Tiếp tục?');
    if (!ok) return;
    return api('rescoreAll').then(function (r) { toast('Đã xếp ' + (r.revise + r.fresh) + ' job chấm lại' + (r.fire && !r.fire.ok ? '. Chưa gọi được Claude ngay, app tự gọi lại sau 5 phút (' + r.fire.error + ')' : '')); refresh(true); });
  }).catch(function (e) { toast(e.message); }).then(function () { b.disabled = false; });
};
$('stopBtn').onclick = function () {
  var n = items.filter(function (x) { return /^(Chờ|Chờ JD|Đang chấm|Chờ sửa|Đang sửa)$/.test(x.status); }).length;
  if (!n || !confirm('Dừng ' + n + ' job đang chờ hoặc đang chấm?\n• Job mới về "Lỗi" (bấm Thử lại khi muốn chấm).\n• Job đang sửa / chấm lại giữ nguyên bản CV cũ.\nPhiên Claude đang chạy (nếu có) sẽ bỏ kết quả của job đó.')) return;
  var b = this; b.disabled = true;
  api('stopAll').then(function (r) {
    toast('Đã dừng ' + (r.fresh + r.jd + r.revise) + ' job' + (r.running ? '. Phiên Claude đang chạy sẽ tự bỏ kết quả' : ''));
    refresh(true);
  }).catch(function (e) { toast(e.message); }).then(function () { b.disabled = false; });
};
/* ================= Tab "Thống kê" (nhu cầu JD + gap) ================= */
var tab = (function () { try { return localStorage.getItem('tab') || 'queue'; } catch (e) { return 'queue'; } })();
/* Bộ nhớ đệm: mở tab là hiện ngay bản đã lưu; chỉ tải lại khi dữ liệu có thể đã đổi */
function readCache(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
function saveCache(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
// Dấu vân tay hàng đợi: đổi khi có job mới, job chấm xong / chấm lại / sửa xong
function qSig() { return items.map(function (x) { return x.id + '|' + x.status + '|' + x.overall + '|' + (x.versions || []).length; }).join(';'); }
var gapState = (function () { var c = readCache('gapCache'); return c ? { loaded: true, loading: false, status: c.status, updated: c.updated, groups: c.groups || [], demand: c.demand || [] } : { loaded: false, loading: false, status: '', updated: '', groups: [], demand: [] }; })(), gapTimer = null;

function ensureTab(t) {
  if (t === 'gaps') loadGaps();   // mỗi lần mở tab Thống kê đều tải lại (vẫn hiện bản lưu trên máy trong lúc tải)
  if (t === 'bank') loadBank();   // mỗi lần mở tab Kho đều tải lại (vẫn hiện bản lưu trên máy trong lúc tải), vì kho có thể đổi ngoài app
  else if (t === 'bank' && (bankState.edits || []).length) loadKhoEdits();
}
/* Chạm logo Có Việc ở bất cứ đâu: đóng popup, về tab Hàng đợi */
document.querySelector('header h1').onclick = function () {
  var n = 0;
  while (sheetStack.length && n < 20) { n++; try { sheetStack[sheetStack.length - 1]({ fromPop: true }); } catch (er) { sheetStack.pop(); } }
  if (n) { ignorePop++; history.go(-n); setTimeout(home, 60); return; }   // bỏ các bước lịch sử của popup rồi mới về danh sách
  home();
};
function home() {
  if (openId) { openId = null; try { history.replaceState(null, '', location.pathname + location.search); } catch (er) {} }
  if (tab !== 'queue') { tab = 'queue'; try { localStorage.setItem('tab', 'queue'); } catch (er) {} ensureTab('queue'); }
  render(); window.scrollTo(0, 0);
}
$('tabs').onclick = function (e) {
  var btn = e.target.closest && e.target.closest('button[data-tab]'); if (!btn) return;
  var t = btn.getAttribute('data-tab');
  if (openId) { openId = null; try { history.replaceState(null, '', location.pathname + location.search); } catch (er) {} }   // đang xem chi tiết job: về danh sách của tab
  else if (t === tab) { window.scrollTo(0, 0); return; }
  tab = t; try { localStorage.setItem('tab', t); } catch (er) {}
  ensureTab(t); render(); window.scrollTo(0, 0);
};
function gapPending() { return /^(Chờ|Đang làm)$/.test(gapState.status) || (gapState.demand || []).some(function (d) { return d.draft && /^(Chờ|Đang viết)$/.test(d.draft.status); }); }
function loadGaps() {
  if (gapState.loading) return; gapState.loading = true;
  api('getGapStats').then(function (g) { gapState = { loaded: true, loading: false, status: g.status, updated: g.updated, groups: g.groups || [], demand: g.demand || [] }; saveCache('gapCache', { status: g.status, updated: g.updated, groups: g.groups || [], demand: g.demand || [] }); if (tab === 'gaps' && !openId) render(); })
    .catch(function (e) { gapState.loading = false; toast(e.message); });
  clearTimeout(gapTimer);
  gapTimer = setTimeout(function () { if (tab === 'gaps' && gapPending()) loadGaps(); }, 20000);
}
var APPLIED_RE = /^(Đã apply|Đã phỏng vấn|Đã bị từ chối|Đã nhận offer|Từ chối offer)$/;
var demWeak = false;   // bộ lọc "Yếu / Chưa có": chỉ hiện chỗ cần cải thiện
function demRows(g) {
  var keep = function () { return true; };   // tính trên mọi job đã chấm (bỏ job Không apply)
  var pool = {}; (g.demand || []).forEach(function (d) { d.jobs.forEach(function (j) { if (keep(j)) pool[j.id] = 1; }); });
  // Mức khớp = kho (Kho gốc + Bank mới) đáp ứng yêu cầu tới đâu, Claude đánh giá lúc thống kê; không so với CV từng job
  var LV = { ok: ['Mạnh', 'dg'], half: ['Yếu', 'dy'], miss: ['Chưa có', 'dr'] };
  var rows = (g.demand || []).map(function (d) {
    var js = d.jobs.filter(keep), req = js.filter(function (j) { return j.req; }).length;
    return { d: d, js: js, req: req, lv: LV[d.kho] || ['?', ''] };
  }).filter(function (x) { return x.js.length >= 2 && (!demWeak || (x.d.kho && x.d.kho !== 'ok')); }).sort(function (a, b) { return b.js.length - a.js.length || b.req - a.req; });   // tổng số job trước, bằng nhau mới tới số job bắt buộc / việc chính
  return { rows: rows, total: Object.keys(pool).length };
}
function draftTag(dr) {
  if (!dr) return '';
  var t = /^(Chờ|Đang viết)$/.test(dr.status) ? 'Claude đang soạn' : dr.status === 'Xong' ? 'Bản soạn chờ duyệt' : dr.status === 'Đã lưu' ? 'Đã lưu vào kho' : 'Soạn lỗi';
  return '<small class="dtag">' + t + '</small>';
}
function demandHtml(g) {
  if (!g.loaded) return '<p class="note">Đang tải…</p>';
  var h = '<div class="dfil"><button type="button" id="demWeak" class="' + (demWeak ? 'on' : '') + '">Yếu / Chưa có</button></div>';
  if (!(g.demand || []).length) return h + '<p class="note">' + (g.updated ? 'Chưa có thống kê nhu cầu. Bấm "Cập nhật thống kê".' : 'Bấm "Cập nhật thống kê" để Claude gom yêu cầu của các JD.') + '</p>';
  var R = demRows(g);
  if (!R.rows.length) return h + '<p class="note">' + (demWeak ? 'Không còn yêu cầu nào Yếu / Chưa có.' : 'Chưa có yêu cầu nào xuất hiện ở từ 2 job trở lên.') + '</p>';
  h += '<section class="card dcard"><p class="note" style="margin:0 0 4px">' + 'Chạm vào một yêu cầu để xem chi tiết và khai thêm kinh nghiệm.</p>';
  R.rows.forEach(function (x) {
    h += '<div class="drow" role="button" tabindex="0" data-d="' + esc(x.d.id) + '"><div class="dt"><span>' + esc(x.d.title) + '</span><span class="dlv ' + x.lv[1] + '">' + x.lv[0] + '</span></div>' +
      (x.d.suggest && x.d.suggest.gap ? '<p class="dgap">' + esc(x.d.suggest.gap) + '</p>' : '') + '<small>' + x.js.length + '/' + R.total + ' job · ' + x.req + ' bắt buộc</small>' + draftTag(x.d.draft) + '</div>';
  });
  h += '</section>';
  return h;
}
// Job sẽ được sửa CV khi lưu: có yêu cầu này, chưa ẩn, chưa apply, đang Đã chấm
function demTargets(d) {
  return d.jobs.filter(function (j) { var it = items.filter(function (y) { return y.id === j.id; })[0]; return it && it.status === 'Xong' && !String(it.stage || '').trim(); });
}
function roleSections() {
  return (bankState.sections || []).map(function (s) { return s.name; }).filter(function (n) { return n.indexOf(' — ') > 0; });
}
/* Popup một yêu cầu: chi tiết + khai thông tin thật → Claude soạn → duyệt → lưu kho & sửa CV */
function openDemand(tid) {
  var d = (gapState.demand || []).filter(function (x) { return x.id === tid; })[0]; if (!d) return;
  var old = $('demSheet'); if (old) old.remove();
  var R = demRows(gapState).rows.filter(function (x) { return x.d.id === tid; })[0], lv = R ? R.lv : ['', ''], dr = d.draft, targets = demTargets(d), dk = 'dem_' + tid;
  var draft = khoDraft[dk] || {}, secs = roleSections();
  var h = '<div class="fithd"><div class="sheethd"><b>' + esc(d.title) + '</b><span class="note">' + d.jobs.length + ' job yêu cầu' + (lv[0] && lv[0] !== '?' ? ' · Kho: ' + lv[0] : '') + '</span></div><button class="btn sec" type="button" id="demClose">Đóng</button></div>';
  if ((d.examples || []).length) h += '<div class="plabel">JD viết</div><ul class="gex">' + d.examples.map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ul>';
  h += '<div class="plabel">Job yêu cầu</div><div class="djobs">' + d.jobs.map(function (j) { return '<button type="button" data-job="' + esc(j.id) + '">' + esc(j.company || j.title) + (j.req ? ' · bắt buộc' : '') + '</button>'; }).join('') + '</div>' +
    '<div class="plabel">Kho hiện có</div><p class="note" style="margin:0">' + (d.kho_ref ? esc(d.kho_ref) : 'Chưa có mục nào trong kho đáp ứng yêu cầu này.') + '</p>';
  if (dr && /^(Chờ|Đang viết)$/.test(dr.status)) h += '<p class="note" style="margin-top:14px">Claude đang soạn mục mới cho ' + esc(dr.section) + ', thường mất vài phút. Xong sẽ hiện ở đây để anh duyệt.</p>';
  else if (dr && dr.status === 'Xong') h += '<div class="plabel">Bản Claude soạn (sửa tay được) · ' + esc(dr.section) + '</div><textarea id="demNew" rows="5">' + esc(dr.result) + '</textarea>' +
    (dr.note ? '<p class="note">' + esc(dr.note) + '</p>' : '') +
    '<p class="note">Lưu sẽ thêm mục này vào kho (Bank mới)' + (targets.length ? ' và sửa CV ' + targets.length + ' job có yêu cầu này mà chưa ẩn, chưa apply: ' + targets.map(function (j) { return esc(j.company || j.title); }).join(', ') + '.' : '. Không có job nào cần sửa CV: các job có yêu cầu này đều đã ẩn hoặc đã apply.') + '</p>' +
    '<div class="sheetft"><button class="btn sec" type="button" id="demNo">Bỏ</button><button class="btn" type="button" id="demOk">Lưu' + (targets.length ? ' & sửa CV ' + targets.length + ' job' : ' vào kho') + '</button></div>';
  else {
    if (dr && dr.status === 'Đã lưu') h += '<p class="note" style="margin-top:14px">Đã lưu vào kho lúc ' + esc(fd(dr.at)) + ': ' + esc(dr.result) + '</p>';
    if (dr && dr.status === 'Lỗi') h += '<p class="note" style="margin-top:14px;color:var(--bad)">Lần trước Claude chưa soạn được: ' + esc(dr.note || 'lỗi') + '</p>';
    h += '<div class="plabel">Lưu vào đâu trong kho</div><select id="demSec" class="stsel">' + (secs.length ? '' : '<option value="">Đang tải danh sách vai trò…</option>') +
      secs.map(function (n) { return '<option' + (draft.sec === n ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('') + '</select>' +
      // Claude gợi ý (soạn lúc cập nhật thống kê, chỉ cho nhóm Yếu / Chưa có): JD đòi gì, kho có gì, nên kể từ đâu
      (d.suggest ? '<div class="sugbox"><div class="plabel" style="margin-top:0">JD đòi hỏi</div><p class="note" style="margin:0">' + esc(d.suggest.jd || '') + '</p>' +
        '<div class="plabel">Kho đang có</div><p class="note" style="margin:0">' + esc(d.suggest.kho || '') + '</p>' +
        ((d.suggest.angles || []).length ? '<div class="plabel">Gợi ý:</div><ul class="gex">' + d.suggest.angles.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' : '') + '</div>' : '') +
      '<div class="plabel">Thông tin thật</div><textarea id="demAns" rows="5" placeholder="Việc gì, ở đâu, quy mô, con số, kết quả">' + esc(draft.text || '') + '</textarea>' +
      '<div class="sheetft"><button class="btn" type="button" id="demGo">Nhờ Claude soạn</button></div>';
  }
  var sh = document.createElement('div'); sh.id = 'demSheet'; sh.className = old ? 'sheet' : 'sheet sin'; sh.innerHTML = h;
  document.body.appendChild(sh); document.body.classList.add('sheetopen');
  var close = sheetHook(function () { sh.remove(); document.body.classList.remove('sheetopen'); });
  $('demClose').onclick = function () { close(); };
  [].forEach.call(sh.querySelectorAll('.djobs button'), function (b) { b.onclick = function () {   // thay bước popup bằng trang job
    var id = b.getAttribute('data-job'); close({ noBack: true }); openId = id; history.replaceState({ job: id }, '', '#job=' + id); render(); window.scrollTo(0, 0);
  }; });
  var ta = $('demAns'), sel = $('demSec');
  if (sel && !roleSections().length) api('getBank').then(function (b) {   // chưa có danh sách vai trò trên máy: tải kho rồi điền vào ô chọn
    if (!b || !b.sections) return;
    bankState.sections = b.sections; bankState.added = b.added || 0; bankState.edits = b.edits || []; bankState.loaded = true; saveBank();
    if ($('demSec')) $('demSec').innerHTML = roleSections().map(function (n) { return '<option' + (draft.sec === n ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('');
  }).catch(function () {});
  function keepDraft() { khoDraft[dk] = { text: ta.value, sec: sel.value }; if (!ta.value.trim()) delete khoDraft[dk]; saveKhoDraft(); }
  if (ta) { ta.oninput = keepDraft; sel.onchange = keepDraft; }
  if ($('demGo')) $('demGo').onclick = function () {
    var b = this, ans = ta.value.trim();
    if (ans.length < 10) { toast('Viết rõ hơn một chút: việc gì, quy mô, kết quả'); return; }
    if (!sel.value) { toast('Chọn vai trò trong kho để lưu'); return; }
    b.disabled = true; b.textContent = 'Đang gửi…';
    api('requestDemandDraft', { tid: tid, section: sel.value, answer: ans }).then(function (r) {
      delete khoDraft[dk]; saveKhoDraft();
      d.draft = { id: r.id, section: sel.value, status: 'Chờ', result: '', note: '' }; saveCache('gapCache', gapState);
      toast(r.fire && !r.fire.ok ? 'Đã xếp, app tự gọi Claude sau ít phút' : 'Claude đang soạn, xong sẽ hiện ở đây');
      close(); renderGaps(); clearTimeout(gapTimer); gapTimer = setTimeout(loadGaps, 20000);
    }).catch(function (e) { toast(e.message); b.disabled = false; b.textContent = 'Nhờ Claude soạn'; });
  };
  if ($('demOk')) $('demOk').onclick = function () {
    var b = this, txt = $('demNew').value.trim();
    if (!txt) { toast('Bản soạn đang trống'); return; }
    b.disabled = true; b.textContent = 'Đang lưu…';
    api('acceptKhoEdit', dr.id, txt).then(function (r) {
      d.draft.status = 'Đã lưu'; d.draft.result = txt; saveCache('gapCache', gapState);
      toast('Đã lưu vào kho' + (r.queued ? ', xếp sửa CV ' + r.queued + ' job' : ''));
      close(); renderGaps(); refresh(true);
    }).catch(function (e) { toast(e.message); b.disabled = false; b.textContent = 'Lưu'; });
  };
  if ($('demNo')) $('demNo').onclick = function () {
    api('rejectKhoEdit', dr.id).catch(function () {});
    delete d.draft; saveCache('gapCache', gapState); close(); renderGaps();
  };
}
function renderGaps() {
  var g = gapState;
  var h = '<section class="card"><div class="hd"><h3>Thống kê nhu cầu JD</h3></div>' +
    '<p class="note">' + (g.updated ? 'Cập nhật lúc ' + esc(fd(g.updated)) : 'Chưa có thống kê') + (/^Lỗi/.test(g.status) ? ' · <span style="color:var(--bad)">' + esc(g.status) + '</span>' : '') + '</p>' +
    '<button class="btn" id="gapRefresh" type="button"' + (/^(Chờ|Đang làm)$/.test(g.status) ? ' disabled>Claude đang thống kê…' : /^Lỗi/.test(g.status) ? '>Thử lại' : '>Cập nhật thống kê') + '</button></section>';
  h += demandHtml(g);
  var el = $('gaps'); el.innerHTML = h;
  if ($('demWeak')) $('demWeak').onclick = function () { demWeak = !demWeak; renderGaps(); };
  [].forEach.call(el.querySelectorAll('.drow'), function (b) {
    b.onclick = function () { openDemand(b.getAttribute('data-d')); };
    b.onkeydown = function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDemand(b.getAttribute('data-d')); } };
  });
  $('gapRefresh').onclick = function () {
    var b = this; b.disabled = true; b.textContent = 'Đang gửi…';
    api('requestGapStats').then(function (r) { toast('Claude đang thống kê yêu cầu của ' + (r.demandJobs || 0) + ' job' + (r.fire && !r.fire.ok ? '. ' + r.fire.error : '')); gapState.status = 'Chờ'; render(); setTimeout(loadGaps, 20000); })
      .catch(function (e) { toast(e.message); b.disabled = false; b.textContent = 'Cập nhật thống kê'; });
  };
}

/* ================= Tab "Kho kinh nghiệm" ================= */
var bankState = (function () { var c = readCache('bankCache'); return c ? { loaded: true, loading: false, sections: c.sections || [], added: c.added || 0, sig: c.sig, edits: c.edits || [] } : { loaded: false, loading: false, sections: [], added: 0, edits: [] }; })(), bankOpen = {};
var khoTimer = null, khoShown = {};
var khoDraft = (function () { try { return JSON.parse(localStorage.getItem('khoDraft') || '{}'); } catch (e) { return {}; } })();   // nháp chữ đang gõ, giữ cả khi thoát app
function saveKhoDraft() { try { localStorage.setItem('khoDraft', JSON.stringify(khoDraft)); } catch (e) {} }
/* Trình sửa phủ kín màn hình: che danh sách + thanh tab để không chạm nhầm khi bàn phím bật */
function khoSheet(o) {
  if ($('khoSheet')) return;
  var sh = document.createElement('div'); sh.id = 'khoSheet'; sh.className = 'sheet sin';
  sh.innerHTML = '<div class="sheethd"><b>' + esc(o.title) + '</b><span class="note">' + esc(o.sub) + '</span></div>' +
    (o.orig ? '<div class="plabel">Nội dung hiện tại</div><div class="pold">' + esc(o.orig) + '</div>' : '') +
    (o.sig ? '<button type="button" class="sigbtn' + (o.sig.on ? ' on' : '') + '" id="khoSig">' + (o.sig.on ? '★ Dấu ấn · chạm để bỏ' : '☆ Đặt làm dấu ấn') + '</button><p class="note">Dấu ấn: mục CV nào cũng nên có để anh nổi bật. Mỗi CV dùng ít nhất 2 mục dấu ấn. Nên giữ 4–6 mục.</p>' : '') +
    '<div class="plabel">' + esc(o.label) + '</div><textarea id="khoTa" rows="6" placeholder="' + esc(o.ph) + '">' + esc(khoDraft[o.dk] || '') + '</textarea>' +
    '<div class="sheetft"><button class="btn sec" id="khoCancel">Huỷ</button><button class="btn" id="khoGo">' + esc(o.go) + '</button></div>';
  document.body.appendChild(sh); document.body.classList.add('sheetopen');
  var ta = $('khoTa');
  ta.oninput = function () { if (ta.value.trim()) khoDraft[o.dk] = ta.value; else delete khoDraft[o.dk]; saveKhoDraft(); };
  var close = sheetHook(function () { sh.remove(); document.body.classList.remove('sheetopen'); if (tab === 'bank' && !openId) renderBank(); });
  $('khoCancel').onclick = function () { close(); };   // nháp vẫn giữ, mở lại là còn
  if (o.sig) $('khoSig').onclick = function () {
    var b = this, on = !o.sig.on; b.disabled = true;
    api('setSignature', o.sig.it.src, o.sig.it.text, on).then(function () {
      o.sig.it.sig = on; o.sig.on = on; saveBank(); b.disabled = false; b.classList.toggle('on', on);
      b.textContent = on ? '★ Dấu ấn · chạm để bỏ' : '☆ Đặt làm dấu ấn'; toast(on ? 'Đã đặt làm dấu ấn' : 'Đã bỏ dấu ấn');
    }).catch(function (e) { b.disabled = false; toast(e.message); });
  };
  $('khoGo').onclick = function () { o.send(ta.value, this, function () { delete khoDraft[o.dk]; saveKhoDraft(); close(); }); };
  setTimeout(function () { ta.focus(); }, 50);
}
function saveBank() { saveCache('bankCache', { sections: bankState.sections, added: bankState.added, sig: bankState.sig, edits: bankState.edits }); }
function editFor(text) { return (bankState.edits || []).filter(function (e) { return e.text === text; })[0]; }
function khoBusy() { return (bankState.edits || []).some(function (e) { return /^(Chờ|Đang viết)$/.test(e.status); }); }
function loadKhoEdits() {
  api('getKhoEdits').then(function (r) { bankState.edits = r.edits || []; saveBank(); if (tab === 'bank' && !openId) { renderBank(); showKhoResult(); } schedKho(); }).catch(function () { schedKho(); });
}
function schedKho() { clearTimeout(khoTimer); if (khoBusy() && tab === 'bank') khoTimer = setTimeout(loadKhoEdits, 20000); }
function sendKhoEdit(sc, it, ins, btn, done) {
  if (ins.trim().length < 5) { toast('Ghi rõ hơn muốn Claude viết lại thế nào'); return; }
  btn.disabled = true; btn.textContent = 'Đang gửi...';
  api('requestKhoEdit', { section: sc.name, src: it.src === 'Bank mới' ? 'Bank mới' : 'Kho', text: it.text, kind: it.kind, instruction: ins.trim() }).then(function (r) {
    done();
    bankState.edits = (bankState.edits || []).concat([{ id: r.id, text: it.text, section: sc.name, instruction: ins.trim(), status: 'Chờ', result: '', note: '' }]); saveBank();
    toast(r.fire && !r.fire.ok ? 'Đã lưu yêu cầu, nhưng ' + r.fire.error : 'Đã gửi, Claude đang viết lại (khoảng vài phút)');
    renderBank(); schedKho();
  }).catch(function (e) { toast(e.message); btn.disabled = false; btn.textContent = 'Gửi Claude viết lại'; });
}
// Mục khai mới quá sơ sài → Claude hỏi thêm; anh trả lời thì gửi lại để viết bullet
function askMore(e) {
  var qs = String(e.note || '').split(/\n+/).filter(function (q) { return q.trim(); });
  var pop = document.createElement('div'); pop.id = 'khoPop'; pop.className = 'pop';
  pop.innerHTML = '<div class="popbox"><h3>Claude cần thêm thông tin</h3><p class="note">' + esc(e.section) + '</p>' +
    '<div class="plabel">Anh đã khai</div><div class="pold">' + esc(e.text) + '</div>' +
    '<div class="plabel">Claude hỏi</div><ul class="gex">' + qs.map(function (q) { return '<li>' + esc(q.replace(/^[-•\d.)\s]+/, '')) + '</li>'; }).join('') + '</ul>' +
    '<div class="plabel">Trả lời</div><textarea id="khoAns" rows="5" placeholder="Trả lời những gì anh nhớ, không cần đủ hết">' + esc(khoDraft['ans:' + e.id] || '') + '</textarea>' +
    '<div class="row"><button class="btn sec" id="khoLater">Để sau</button><button class="btn" id="khoSend">Gửi Claude viết</button></div></div>';
  document.body.appendChild(pop);
  var closeH = sheetHook(function () { pop.remove(); renderBank(); });
  $('khoAns').oninput = function () { khoDraft['ans:' + e.id] = this.value; try { localStorage.setItem('khoDraft', JSON.stringify(khoDraft)); } catch (x) {} };
  $('khoLater').onclick = function () { closeH(); };   // giữ nguyên lời khai trong kho, chạm vào mục để trả lời sau
  $('khoSend').onclick = function () {
    var b = this, val = $('khoAns').value.trim();
    if (val.length < 5) { toast('Trả lời rõ hơn một chút'); return; }
    b.disabled = true; b.textContent = 'Đang gửi...';
    api('answerKhoEdit', e.id, val).then(function (r) {
      delete khoDraft['ans:' + e.id]; try { localStorage.setItem('khoDraft', JSON.stringify(khoDraft)); } catch (x) {}
      bankState.edits = bankState.edits.filter(function (y) { return y.id !== e.id; }).concat([{ id: r.id, text: e.text, section: e.section, src: e.src, instruction: KHAI_MOI, status: 'Chờ', result: '', note: '' }]);
      saveBank(); closeH(); schedKho(); toast('Đã gửi, Claude đang viết thành bullet');
    }).catch(function (er) { toast(er.message); b.disabled = false; b.textContent = 'Gửi Claude viết'; });
  };
}
// Bản viết lại xong → popup so sánh, OK thì lưu đè
var KHAI_MOI = '[Khai mới] Viết thành bullet CV. Quá sơ sài thì hỏi thêm.';
function showKhoResult(pick) {
  var e = pick || (bankState.edits || []).filter(function (x) { return /^(Xong|Lỗi|Cần thêm)$/.test(x.status) && !khoShown[x.id]; })[0];
  if (e && e.status === 'Cần thêm') { if (document.getElementById('khoPop')) return; khoShown[e.id] = 1; return askMore(e); }
  if (!e || document.getElementById('khoPop')) return;
  khoShown[e.id] = 1;
  var ok = e.status === 'Xong', pop = document.createElement('div'); pop.id = 'khoPop'; pop.className = 'pop';
  pop.innerHTML = '<div class="popbox"><h3>' + (ok ? (/^\[Khai mới\]/.test(e.instruction || '') ? 'Claude đã viết thành bullet' : 'Claude đã viết lại') : 'Claude chưa viết lại được') + '</h3><p class="note">' + esc(e.section) + (/^\[Khai mới\]/.test(e.instruction || '') ? ' · mục anh vừa khai' : ' · hướng dẫn: ' + esc(e.instruction)) + '</p>' +
    '<div class="plabel">' + (/^\[Khai mới\]/.test(e.instruction || '') ? 'Anh đã khai' : 'Bản cũ') + '</div><div class="pold">' + esc(e.text) + '</div>' +
    (ok ? '<div class="plabel">Bản mới (sửa tay được)</div><textarea id="khoNew" rows="6">' + esc(e.result) + '</textarea>' : '') +
    (e.note ? '<p class="note">' + esc(e.note) + '</p>' : '') +
    '<div class="row"><button class="btn sec" id="khoNo">' + (ok ? 'Bỏ' : 'Đóng') + '</button>' + (ok ? '<button class="btn" id="khoOk">OK, lưu đè</button>' : '<button class="btn" id="khoRetry">Thử lại</button>') + '</div></div>';
  document.body.appendChild(pop);
  // Đóng bằng nút Back (chưa chọn OK hay Bỏ): giữ bản viết trong danh sách để duyệt sau, không mất
  var again = false, decided = false, closeH = sheetHook(function () { pop.remove(); if (decided) { bankState.edits = bankState.edits.filter(function (x) { return x.id !== e.id; }); saveBank(); } renderBank(); if (again) setTimeout(showKhoResult, 350); });
  function close(done) { again = !!done; decided = true; closeH(); }
  $('khoNo').onclick = function () { api('rejectKhoEdit', e.id).catch(function () {}); close(true); };
  if (!ok) $('khoRetry').onclick = function () {
    var b = this; b.disabled = true; b.textContent = 'Đang gửi...';
    api('rejectKhoEdit', e.id).catch(function () {}).then(function () { return api('requestKhoEdit', { section: e.section, src: e.src === 'Bank mới' ? 'Bank mới' : 'Kho', text: e.text, instruction: e.instruction }); })
      .then(function (r) { pop.remove(); bankState.edits = bankState.edits.filter(function (y) { return y.id !== e.id; }).concat([{ id: r.id, text: e.text, section: e.section, src: e.src, instruction: e.instruction, status: 'Chờ', result: '', note: '' }]); saveBank(); renderBank(); schedKho(); toast('Đã gửi lại, Claude đang viết'); })
      .catch(function (er) { toast(er.message); b.disabled = false; b.textContent = 'Thử lại'; });
  };
  if (ok) $('khoOk').onclick = function () {
    var b = this, val = $('khoNew').value.trim(); b.disabled = true; b.textContent = 'Đang lưu...';
    api('acceptKhoEdit', e.id, val).then(function (r) {
      bankState.sections.forEach(function (sc) { sc.items.forEach(function (it) { if (it.text === e.text) { it.text = r.text; if (it.src === 'Bank mới') it.state = 'done'; } }); });
      toast(r.saved === 'Kho' ? 'Đã lưu. Skill sẽ dùng bản mới từ lần chấm tới' : 'Đã lưu vào Bank mới');
      close(true);
    }).catch(function (er) { toast(er.message); b.disabled = false; b.textContent = 'OK, lưu đè'; });
  };
}
function loadBank() {
  if (bankState.loading) return; bankState.loading = true; var sig = qSig();
  api('getBank').then(function (b) {
    if (!b || !b.sections) { bankState.loading = false; if (!loadBank.retried) { loadBank.retried = 1; return setTimeout(loadBank, 1500); } throw new Error('Máy chủ chưa trả dữ liệu kho, bấm lại tab Kho sau ít phút'); }
    loadBank.retried = 0; bankState = { loaded: true, loading: false, sections: b.sections || [], added: b.added || 0, sig: sig, edits: b.edits || [] }; saveBank(); if (tab === 'bank' && !openId) { render(); showKhoResult(); } schedKho(); })
    .catch(function (e) { bankState.loading = false; toast(e.message); });
}
// Nhãn loại mục, hiện nổi bật đầu mỗi mục: Bullet / Vế gộp / Số liệu / Giải thưởng…
function kindTag(it) {
  var k = String(it.kind || '').split('·')[0].trim(), lab;
  if (it.src === 'Bank mới') lab = /chỉ dẫn/i.test(k) ? 'Chỉ dẫn' : it.type === 'Bổ sung' ? 'Vế gộp' : /số liệu/i.test(k) ? 'Số liệu' : /giải thưởng/i.test(k) ? 'Giải thưởng' : /chứng chỉ/i.test(k) ? 'Chứng chỉ' : /kỹ năng/i.test(k) ? 'Kỹ năng' : 'Bullet';
  else lab = /^vế gộp/i.test(k) ? 'Vế gộp' : /^bullet/i.test(k) ? 'Bullet' : k.length <= 14 ? k : 'Tham chiếu';
  var cls = { 'Bullet': 'kb', 'Vế gộp': 'kv', 'Chỉ dẫn': 'kg' }[lab] || 'ko';
  return '<span class="ktag ' + cls + '">' + esc(lab) + '</span>';
}
function kindRest(it) { var p = String(it.kind || '').split('·'); p.shift(); return p.map(function (x) { return x.trim(); }).filter(Boolean).join(' · '); }
function renderBank() {
  var b = bankState;
  var h = '<section class="card"><div class="hd"><h3>Kho kinh nghiệm</h3></div><p class="note">Toàn bộ kinh nghiệm Claude dùng khi viết CV: kho trong skill' +
    (b.added ? ' và ' + b.added + ' mục anh khai thêm' : ' và các mục anh khai thêm ở tab Bank mới') + '. Chạm vào một mục để nhờ Claude viết lại.</p>' +
    (function () { var n = (b.edits || []).filter(function (x) { return /^(Xong|Cần thêm)$/.test(x.status); }).length;
      return n ? '<button type="button" class="btn" id="khoReview">Duyệt ' + n + ' bản Claude đã viết</button>' : ''; })() + '</section>';
  if (!b.loaded) h += '<p class="note">Đang tải…</p>';
  b.sections.forEach(function (sc, i) {
    var nNew = sc.items.filter(function (it) { var e = editFor(it.text); return it.src === 'Bank mới' && it.state === 'raw' && !(e && /^(Xong|Chờ|Đang viết|Cần thêm)$/.test(e.status)); }).length;
    h += '<details class="card bsec" data-i="' + i + '"' + (bankOpen[sc.name] ? ' open' : '') + '><summary><span>' + esc(sc.name) + (nNew ? ' <span class="bnew">' + nNew + ' chưa viết</span>' : '') + '</span><span class="gcount">' + sc.items.length + '</span></summary><ul class="bitems">' +
      sc.items.map(function (it, j) {
        var isNew = it.src === 'Bank mới', key = i + ':' + j, ed = editFor(it.text), busy = ed && /^(Chờ|Đang viết)$/.test(ed.status);
        return '<li class="bitem' + (it.sig ? ' sig' : '') + '" data-k="' + key + '">' + (it.sig ? '<span class="bsig">★ Dấu ấn</span>' : '') + kindTag(it) + (isNew && it.state === 'raw' ? '<span class="bnew">' + (ed && ed.status === 'Xong' ? 'Chờ duyệt' : 'Chưa viết') + '</span>' : '') + esc(it.text) +
          '<span class="bmeta">' + (kindRest(it) ? esc(kindRest(it)) + ' · ' : '') + esc(isNew ? 'Bank mới' + (it.date ? ', ' + fd(it.date) : '') : it.src) + (it.ref ? ' · bổ sung cho: ' + esc(it.ref) : '') + '</span>' +
          (busy ? '<span class="bwait">Claude đang viết lại…</span>' : ed && ed.status === 'Xong' ? '<span class="bwait">Claude đã viết xong, chạm để duyệt</span>' : ed && ed.status === 'Cần thêm' ? '<span class="bwait">Claude cần anh trả lời thêm, chạm để xem</span>' : khoDraft[it.text] ? '<span class="bwait">Có nháp hướng dẫn chưa gửi</span>' : '') + '</li>';
      }).join('') + (/ — /.test(sc.name) ? '<li class="badd"><button type="button" class="linkbtn" data-addopen="' + i + '">+ Thêm kinh nghiệm mới' + (khoDraft['add:' + sc.name] ? ' (có nháp)' : '') + '</button></li>' : '') + '</ul></details>';
  });
  var el = $('bank'); el.innerHTML = h;
  if ($('khoReview')) $('khoReview').onclick = function () { khoShown = {}; showKhoResult(); };
  [].forEach.call(el.querySelectorAll('details.bsec'), function (d) { d.ontoggle = function () { bankOpen[b.sections[+d.getAttribute('data-i')].name] = d.open; }; });
  function itemOf(key) { var p = key.split(':'), sc = b.sections[+p[0]]; return { sc: sc, it: sc.items[+p[1]] }; }
  el.onclick = function (ev) {
    var t = ev.target, ao = t.getAttribute && t.getAttribute('data-addopen');
    if (ao != null) {
      var sc = b.sections[+ao];
      return khoSheet({ title: 'Thêm kinh nghiệm mới', sub: sc.name, label: 'Kinh nghiệm mới', go: 'Lưu vào kho', dk: 'add:' + sc.name,
        ph: 'Việc gì, quy mô (team, ngân sách, số người), kết quả có số. Viết tiếng Việt hay tiếng Anh đều được.',
        send: function (val, btn, done) {
          if (val.trim().length < 10) { toast('Viết rõ hơn một chút: việc gì, quy mô, kết quả'); return; }
          btn.disabled = true; btn.textContent = 'Đang lưu...';
          api('addBankItem', { section: sc.name, text: val.trim() }).then(function (r) {
            sc.items.push(r.item); bankState.added = (bankState.added || 0) + 1;
            if (r.edit) bankState.edits = (bankState.edits || []).concat([{ id: r.edit.id, text: r.item.text, section: sc.name, src: 'Bank mới', instruction: KHAI_MOI, status: 'Chờ', result: '', note: '' }]);
            saveBank(); done(); renderBank(); schedKho();
            toast(r.edit ? 'Đã lưu. Claude đang viết thành bullet cho anh duyệt (vài phút)' : 'Đã lưu vào kho');
          }).catch(function (e) { toast(e.message); btn.disabled = false; btn.textContent = 'Lưu vào kho'; });
        } });
    }
    var li = t.closest('li.bitem'); if (!li) return;
    var o = itemOf(li.getAttribute('data-k')); openRewrite(o.sc, o.it);
  };
  function openRewrite(sc, it) {
    var ed = editFor(it.text);
    if (ed && /^(Chờ|Đang viết)$/.test(ed.status)) return;
    if (ed && /^(Cần thêm|Xong)$/.test(ed.status)) { delete khoShown[ed.id]; return showKhoResult(ed); }
    khoSheet({ title: 'Nhờ Claude viết lại', sub: sc.name, orig: it.text, label: 'Muốn Claude viết lại thế nào?', go: 'Gửi Claude viết lại', dk: it.text,
      ph: 'Ví dụ: ngắn hơn, nhấn vai trò quản lý, thêm con số 2.000 tiểu thương…', sig: { on: !!it.sig, it: it },
      send: function (val, btn, done) { sendKhoEdit(sc, it, val, btn, done); } });
  }
}

document.addEventListener('focusin', function (e) { if (/^(TEXTAREA|INPUT)$/.test(e.target.tagName)) document.body.classList.add('typing'); });
document.addEventListener('focusout', function () { setTimeout(function () { var a = document.activeElement; if (!a || !/^(TEXTAREA|INPUT)$/.test(a.tagName)) document.body.classList.remove('typing'); }, 100); });

// Đã apply = đã nộp hồ sơ, kể cả job bị từ chối sau đó (đã ẩn). Không apply / Bị loại vẫn tính là chưa apply
function applied(x) { return /^(Đã apply|Đã phỏng vấn|Đã bị từ chối|Đã nhận offer|Từ chối offer)$/.test(x.stage || ''); }
function isHidden(x) { return HIDDEN.indexOf(disp(x)) >= 0; }

try { items = JSON.parse(localStorage.getItem('queue') || '[]'); } catch (e) { items = []; }

function coverBusy() { return items.some(function (x) { return x.cover && /^(Chờ|Đang viết)$/.test(x.cover.status); }); }
function pending() { return items.some(function (x) { return /^(Chờ|Chờ JD|Đang chấm|Chờ sửa|Đang sửa)$/.test(x.status); }); }
/* Nháp câu trả lời gap / yêu cầu sửa: giữ lại khi app tự làm mới hoặc đóng app */
var drafts = {}; try { drafts = JSON.parse(localStorage.getItem('drafts') || '{}'); } catch (e) {}
// Nháp của một job luôn có đủ a (trả lời gap) và note, kể cả khi mới chỉ có nháp link JD
function draftOf(id) {
  var o = drafts[id] = drafts[id] || {}, x = items.filter(function (y) { return y.id === id; })[0], nv = x ? (x.versions || []).length : 0;
  // Nháp trả lời gap gắn với bản CV lúc gõ: CV đã có bản mới (sửa xong, kể cả gửi từ máy khác) thì bỏ nháp cũ, vì gap đã đổi
  if (o.v != null && nv > o.v) { o.a = {}; o.note = ''; o.k = {}; }
  o.v = nv;
  if (!o.a) o.a = {}; if (!o.k) o.k = {}; if (o.note == null) o.note = ''; return o;
}
function saveDrafts() { try { localStorage.setItem('drafts', JSON.stringify(drafts)); } catch (e) {} }

// Đang tải dở mà có yêu cầu làm mới mới (bấm Làm mới, vừa xếp chấm lại) thì tải lại ngay khi lượt trước xong, không bỏ qua.
// Lượt tải treo quá 25 giây thì coi như hỏng, cho phép tải lượt mới.
var refreshAgain = false, loadingAt = 0;
function refresh(quiet) {
  if (loading && Date.now() - loadingAt < 25000) { refreshAgain = true; if (!quiet) $('syncPill').classList.remove('hide'); return; }
  loading = true; loadingAt = Date.now(); refreshAgain = false;
  if (!quiet) $('syncPill').classList.remove('hide');
  api('list').then(function (r) {
    items = r || []; itemsFresh = true; try { localStorage.setItem('queue', JSON.stringify(items)); } catch (e) {}
    if (tab === 'bank' && bankState.loaded && bankState.sig !== qSig()) loadBank();
    var f = document.activeElement;
    if (openId && f && f.tagName === 'TEXTAREA' && $('detail').contains(f)) return;   // đang gõ thì không vẽ lại
    render();
  }).catch(function (e) { if (!quiet) toast('Không tải được danh sách: ' + e.message); })
    .then(function () { loading = false; $('syncPill').classList.add('hide'); if (refreshAgain) { refreshAgain = false; return refresh(true); } schedule(); });
}
// Có job đang chấm / đang sửa / chờ: hỏi lại mỗi 20 giây để thấy kết quả sớm; chỉ có việc chờ khác (cover letter) thì 60 giây
function schedule() {
  clearTimeout(pollTimer);
  if (document.visibilityState !== 'visible') return;
  if (pending()) pollTimer = setTimeout(function () { refresh(true); }, 20000);
  else if (coverBusy()) pollTimer = setTimeout(function () { refresh(true); }, 60000);
}
// Máy chủ trả lại job vừa đổi (xếp chấm lại, gửi sửa…): cập nhật ngay trên máy, không chờ tải cả danh sách
function putItem(it) {
  if (!it || !it.id) return;
  var i = items.map(function (x) { return x.id; }).indexOf(it.id);
  if (i >= 0) items[i] = Object.assign({}, items[i], it); else items.unshift(it);
  try { localStorage.setItem('queue', JSON.stringify(items)); } catch (e) {}
  render();
}
document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') refresh(true); else clearTimeout(pollTimer); });

function toast(msg, act) {   // act: hàm chạy khi chạm vào thông báo (thông báo chỉ bấm được khi có act)
  var t = $('toast'); t.textContent = msg; t.classList.add('on'); t.classList.toggle('act', !!act);
  t.onclick = act ? function () { t.classList.remove('on', 'act'); t.onclick = null; act(); } : null;
  clearTimeout(toast.tm); toast.tm = setTimeout(function () { t.classList.remove('on', 'act'); t.onclick = null; }, act ? 6000 : 3500);
}

// Ngày hiển thị dạng dd-mm-yyyy (dữ liệu trong sheet vẫn yyyy-mm-dd)
function fd(s) { return String(s == null ? '' : s).replace(/(\d{4})-(\d{1,2})-(\d{1,2})/g, function (m, y, mo, d) { return ('0' + d).slice(-2) + '-' + ('0' + mo).slice(-2) + '-' + y; }); }
function pill(x) {
  var label = x.status === 'Chờ JD' ? 'Chờ đọc JD' : x.status === 'Đang chấm' ? 'Đang chấm' : /^(Chờ sửa|Đang sửa)$/.test(x.status) ? (x.revision && x.revision.rescore ? 'Đang chấm lại' : 'Đang sửa') : disp(x);
  var txt = label;
  if (label === 'Đã apply' && x.applied) txt += ' ' + fd(String(x.applied).slice(0, 10));   // "Đã apply 25-12-2026"
  return '<span class="pill ' + (STAGE_CLS[label] || 'wait') + '">' + esc(txt) + '</span>';
}

// Hiệu ứng vào trang như app Chi tiêu: chỉ chạy khi đổi tab / mở trang job, không chạy lại mỗi lần làm mới dữ liệu
var lastView = null, enterT = null;
function markEnter() {
  var v = openId ? 'job:' + openId : tab;
  if (v === lastView) return; lastView = v;
  while (sheetStack.length) sheetStack[sheetStack.length - 1]({ noBack: true });
  var b = document.body; b.classList.remove('enter'); void b.offsetWidth; b.classList.add('enter');
  clearTimeout(enterT); enterT = setTimeout(function () { b.classList.remove('enter'); }, 800);
}
function render() {
  markEnter();
  if (openId) { var it = items.filter(function (x) { return x.id === openId; })[0]; if (it) return renderDetail(it); if (itemsFresh) { openId = null; try { history.replaceState(null, '', location.pathname + location.search); } catch (er) {} } }
  $('detail').classList.add('hide');
  [].forEach.call($('tabs').querySelectorAll('button'), function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === tab); });
  if (tab === 'gaps' && !gapState.loaded && !gapState.loading) loadGaps();
  if (tab === 'bank' && !bankState.loaded && !bankState.loading) loadBank();
  if (tab === 'bank') { $('home').classList.add('hide'); $('gaps').classList.add('hide'); $('rescoreBox').classList.add('hide'); $('bank').classList.remove('hide'); return renderBank(); }
  $('bank').classList.add('hide');
  if (tab === 'gaps') { $('home').classList.add('hide'); $('rescoreBox').classList.add('hide'); $('gaps').classList.remove('hide'); return renderGaps(); }
  $('gaps').classList.add('hide'); $('rescoreBox').classList.remove('hide');
  $('home').classList.remove('hide');
  $('stopBtn').classList.toggle('hide', !pending());
  var cnt = { chua: 0, da: 0, an: 0, all: items.length }; items.forEach(function (x) { cnt[statOf(x)]++; });
  var shown = items.filter(function (x) { return (statF === 'all' || statOf(x) === statF) && matchQ(x); });
  if (sortBy === 'score') {
    // Đã có điểm: cao → thấp; job đang chờ/chấm xếp sau; còn lại (lỗi, bị loại...) cuối cùng
    var rank = function (x) { return x.status === 'Xong' && x.overall !== '' ? 0 : /^(Chờ|Chờ JD|Đang chấm|Chờ sửa|Đang sửa)$/.test(x.status) ? 1 : 2; };
    shown = shown.slice().sort(function (a, b) { return rank(a) - rank(b) || (rank(a) === 0 ? Number(b.overall) - Number(a.overall) : 0); });
  }
  [].forEach.call($('sortBar').querySelectorAll('button[data-s]'), function (b) { b.classList.toggle('on', b.getAttribute('data-s') === sortBy); });
  [].forEach.call($('statSeg').querySelectorAll('button[data-f]'), function (b) { var f = b.getAttribute('data-f'); b.classList.toggle('on', f === statF); b.innerHTML = STAT_L[f] + (f !== 'all' ? '<b>' + cnt[f] + '</b>' : ''); });
  $('list').innerHTML = (shown.length ? shown.map(function (x) {
    var score = x.status === 'Xong' && x.overall !== '' ? '<b class="sc ' + (isHidden(x) ? 's-off' : tone(x.overall)) + '">' + esc(x.overall) + '</b>' : '';
    if (score) {   // điểm tăng so với bản đầu (v nhỏ nhất); không tăng hoặc giảm thì không ghi
      var vs0 = (x.versions || []).filter(function (y) { return y.overall !== '' && y.overall != null; }).sort(function (a, b) { return (+a.v || 1) - (+b.v || 1); })[0];
      var gain = vs0 ? Math.round((+x.overall - +vs0.overall) * 10) / 10 : 0;
      if (gain > 0) score = '<span class="scrow"><span class="gain">+' + gain.toFixed(1) + '</span>' + score + '</span>';
    }
    return '<a href="#job=' + esc(x.id) + '" class="item' + (isHidden(x) ? ' dim' : '') + '" data-id="' + esc(x.id) + '"><div class="t"><b>' + esc(x.title || x.link) + '</b><small>' +
      esc(x.company || '') + (x.company ? ' · ' : '') + esc(fd(x.created)) + '</small></div><div class="r">' + score + (x.flags ? '<span class="pill bad" title="Không nên apply">Không nên</span>' : (x.near ? '<span class="pill run" title="Làm việc ở tỉnh gần TP.HCM">Ngoài TP.HCM</span>' : '') + (junior(x) ? '<span class="pill run" title="JD đòi ' + esc(x.yearsTxt) + ' năm kinh nghiệm">Yêu cầu ' + esc(x.yearsTxt) + ' năm</span>' : '')) + (score && disp(x) === 'Đã chấm' ? '' : pill(x)) + '</div></a>';
  }).join('') : '<p class="note">' + (searchQ ? 'Không có job nào khớp "' + esc(searchQ) + '"' + (statF !== 'all' ? ' trong mục ' + STAT_L[statF] : '') + '.' : (items.length ? 'Không có job nào trong mục ' + STAT_L[statF] + '.' : 'Chưa có job nào. Dán link ở trên hoặc share từ app LinkedIn.')) + '</p>');
  tick();
}

/* Màu điểm: >=8 xanh lá · 7–7.9 xanh ngọc · 5–6.9 cam · <5 đỏ */
/* Một thang duy nhất cho cả màu và nhãn: ≥9 Excellent · 7–8.9 Good · 5–6.9 Fair · 3–4.9 Weak · <3 Poor */
var BANDS = [[9, 'Excellent', 's-hi'], [7, 'Good', 's-ok'], [5, 'Fair', 's-mid'], [3, 'Weak', 's-lo'], [-1, 'Poor', 's-poor']];
function bandOf(v) { v = Number(v); for (var i = 0; i < BANDS.length; i++) if (v >= BANDS[i][0]) return BANDS[i]; return BANDS[BANDS.length - 1]; }
function tone(v) { return bandOf(v)[2]; }

/* Trạng thái hàng đợi: Claude được gọi ngay khi có job mới */
function tick() {
  var el = $('qNote'); if (!el) return;
  var wait = items.filter(function (x) { return x.status === 'Chờ' || x.status === 'Chờ JD'; }).length;
  var run = items.filter(function (x) { return x.status === 'Đang chấm'; }).length;
  var fix = items.filter(function (x) { return /^(Chờ sửa|Đang sửa)$/.test(x.status); }).length;
  wait += items.filter(function (x) { return x.status === 'Chờ sửa'; }).length;
  var h = run || fix ? 'Claude đang ' + (run ? 'chấm <b>' + run + '</b> job' : '') + (run && fix ? ', ' : '') + (fix ? 'sửa <b>' + fix + '</b> CV' : '')
        : wait ? '<b>' + wait + '</b> job đang chờ Claude nhận' : 'Hàng đợi trống';
  h += '<br><small>Claude bắt đầu chấm ngay khi có job mới.</small>';
  var busyNow = items.some(function (x) { return /^Đang (chấm|sửa)$/.test(x.status); });
  if (wait && !busyNow) h += '<br><button id="kickBtn" class="btn ghost" type="button" style="margin-top:8px;padding:9px">Gọi Claude chấm ngay</button>';
  el.innerHTML = h;
  var kb = $('kickBtn');
  if (kb) kb.onclick = function () {
    kb.disabled = true; kb.textContent = 'Đang gọi...';
    api('kick').then(function (r) { toast(r.ok ? 'Đã gọi Claude, kết quả sẽ tự hiện' : r.error); })
      .catch(function (e) { toast(e.message); }).then(function () { kb.disabled = false; kb.textContent = 'Gọi Claude chấm ngay'; });
  };
}

function rescoring(x) { return /^(Chờ sửa|Đang sửa)$/.test(x.status) && !!(x.revision && x.revision.rescore); }
/* Đầu trang job: mở trang ứng tuyển + cover letter (Claude viết từ JD + CV mới nhất, qua /humanizer) */
function topActions(x) {
  var c = x.cover, busy = c && /^(Chờ|Đang viết)$/.test(c.status), hasCv = (x.versions || []).length > 0;
  var vs = (x.versions || []).slice().sort(function (p, q) { return q.v - p.v; }), last = vs[0] || { docx: x.docx, pdf: x.pdf };
  var h = '<div class="acts4"></div>';
  var cvTxt = busy ? 'Đang viết thư...' : c && c.status === 'Xong' ? 'Viết lại cover letter' : c && c.status === 'Lỗi' ? 'Thử lại cover letter' : 'Viết cover letter';
  var row2 = '<button class="btn sec" type="button" id="coverBtn"' + (busy || !hasCv ? ' disabled' : '') + '>' + cvTxt + '</button>' +
    (rescoring(x) ? '<button class="btn sec" type="button" disabled>Đang chấm lại...</button>' : x.status === 'Xong' && x.result ? '<button class="btn sec" type="button" id="rescoreOneBtn">Chấm lại</button>' : '');
  if (/^(Xong|Lỗi)$/.test(x.status)) h = h.replace(/<\/div>$/, row2 + '</div>');
  var mm = '<div class="moremenu' + (moreOpen[x.id] ? '' : ' hide') + '" id="moreMenu">' +
    (last.docx ? '<a href="' + esc(last.docx) + '" target="_blank" rel="noopener">Tải CV (.docx)</a>' : '') +
    (/^(Xong|Lỗi)$/.test(x.status) ? '<details id="newJdBox"' + (newJdOpen === x.id ? ' open' : '') + '><summary>Cập nhật JD từ link mới</summary>' +
      '<p class="note">Dán link tin tuyển dụng mới của job này. JD đổi thì lưu link mới và chấm lại theo JD mới (1 lượt Claude); JD không đổi thì chỉ cập nhật link.</p>' +
      '<input id="newJdUrl" type="url" inputmode="url" placeholder="https://..." value="' + esc((drafts[x.id] || {}).newJd || '') + '">' +
      '<button class="btn sec" type="button" id="newJdBtn" style="margin-top:10px">Đọc JD mới</button></details>' : '') +
    (x.status !== 'Đang chấm' ? '<a href="#" id="delBtn" class="bad">Xoá khỏi danh sách</a>' : '') + '</div>';
  moreHtml = mm;
  if (busy) h += '<p class="note">' + (c.fb ? 'Claude đang sửa cover letter theo góp ý của anh' : 'Claude đang viết cover letter từ JD và CV v' + esc(c.v)) + ', thường mất vài phút. Đóng app vẫn chạy tiếp.</p>';
  if (c && c.status === 'Lỗi') h += '<p class="note">Chưa viết được cover letter: ' + esc(c.note) + '</p>';
  if (c && c.status === 'Xong' && c.text) h += '<details class="cover card"' + (coverOpen[x.id] ? ' open' : '') + ' data-id="' + esc(x.id) + '"><summary>Cover letter <small>(CV v' + esc(c.v) + (c.at ? ', ' + esc(fd(c.at)) : '') + ')</small></summary>' +
    '<div class="ctext">' + esc(c.text) + '</div>' + (c.note ? '<p class="note">' + esc(c.note) + '</p>' : '') + '<button class="btn" type="button" id="coverCopy">Copy</button>' +
    '<div class="cfb"><label for="coverFb">Góp ý cho Claude sửa thư</label><textarea id="coverFb" rows="3" placeholder="Ví dụ: mở đầu bằng chuyện rebrand, bớt số liệu, giọng ấm hơn, ngắn lại còn 250 từ…">' + esc(coverFb[x.id] || '') + '</textarea>' +
    '<button class="btn sec" type="button" id="coverFbGo">Gửi Claude sửa thư</button></div></details>';
  return h;
}
var moreOpen = {}, moreHtml = '';
var coverOpen = {}, coverFb = {};
try { coverFb = JSON.parse(localStorage.getItem('coverFb') || '{}'); } catch (e) {}
document.addEventListener('toggle', function (e) { var d = e.target; if (d.classList && d.classList.contains('cover')) coverOpen[d.getAttribute('data-id')] = d.open; }, true);
function wireTop(x) {
  var b = $('coverBtn');
  if (b) b.onclick = function () {
    // Bấm 2 lần mới gửi, tránh bấm nhầm: lần 1 chỉ đổi nút sang trạng thái chờ xác nhận trong 4 giây
    if (!b.armed) {
      var label = b.textContent; b.armed = true; b.classList.add('armed');
      b.textContent = x.cover && x.cover.status === 'Xong' ? 'Bấm lần nữa: thay thư' : 'Bấm lần nữa';
      b.disarm = setTimeout(function () { b.armed = false; b.classList.remove('armed'); b.textContent = label; }, 4000);
      return;
    }
    clearTimeout(b.disarm); b.armed = false; b.classList.remove('armed');
    b.disabled = true; b.textContent = 'Đang gửi...';
    api('requestCover', x.id).then(function (r) {
      x.cover = r.cover; try { localStorage.setItem('queue', JSON.stringify(items)); } catch (e) {}
      toast(r.fire && !r.fire.ok ? 'Đã xếp hàng, nhưng ' + r.fire.error : 'Claude đang viết cover letter');
      render(); clearTimeout(pollTimer); pollTimer = setTimeout(function () { refresh(true); }, 60000);
    }).catch(function (e) { toast(e.message); b.disabled = false; b.textContent = 'Viết cover letter'; });
  };
  var rb = $('rescoreOneBtn');
  if (rb) rb.onclick = function () {
    // Bấm 2 lần như nút cover letter: tốn 1 lượt Claude, dựng lại CV từ đầu theo skill mới nhất
    if (!rb.armed) {
      rb.armed = true; rb.classList.add('armed'); rb.textContent = 'Bấm lần nữa';
      rb.disarm = setTimeout(function () { rb.armed = false; rb.classList.remove('armed'); rb.textContent = 'Chấm lại'; }, 4000);
      return;
    }
    clearTimeout(rb.disarm); rb.disabled = true; rb.textContent = 'Đang gửi...';
    api('rescoreOne', x.id).then(function (r) {
      toast(r.fire && !r.fire.ok ? 'Đã xếp chấm lại. Chưa gọi được Claude ngay, app tự gọi lại sau ít phút' : 'Đã xếp chấm lại job này theo skill mới nhất');
      putItem(r); refresh(true);
    }).catch(function (e) { toast(e.message); render(); });
  };
  var fbT = $('coverFb'), fbB = $('coverFbGo');
  if (fbT) fbT.oninput = function () { coverFb[x.id] = this.value; try { localStorage.setItem('coverFb', JSON.stringify(coverFb)); } catch (e) {} };
  if (fbB) fbB.onclick = function () {
    var val = fbT.value.trim();
    if (val.length < 5) { toast('Góp ý rõ hơn một chút'); return; }
    fbB.disabled = true; fbB.textContent = 'Đang gửi...';
    api('requestCover', x.id, val).then(function (r) {
      delete coverFb[x.id]; try { localStorage.setItem('coverFb', JSON.stringify(coverFb)); } catch (e) {}
      x.cover = r.cover; try { localStorage.setItem('queue', JSON.stringify(items)); } catch (e) {}
      toast(r.fire && !r.fire.ok ? 'Đã xếp hàng, nhưng ' + r.fire.error : 'Claude đang sửa thư theo góp ý');
      render(); clearTimeout(pollTimer); pollTimer = setTimeout(function () { refresh(true); }, 60000);
    }).catch(function (e) { toast(e.message); fbB.disabled = false; fbB.textContent = 'Gửi Claude sửa thư'; });
  };
  var cp = $('coverCopy');
  if (cp) cp.onclick = function () {
    var t = x.cover.text;
    (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(function () { toast('Đã copy cover letter'); }).catch(function () {
      var ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); toast('Đã copy cover letter'); } catch (e) { toast('Không copy được, chọn và copy tay'); } ta.remove();
    });
  };
}

function renderDetail(x) {
  $('home').classList.add('hide'); $('gaps').classList.add('hide'); $('bank').classList.add('hide'); $('rescoreBox').classList.add('hide'); var d = $('detail'); d.classList.remove('hide');
  var r = x.result || {}, h = '<button class="back" id="backBtn" type="button">‹ Danh sách</button>';
  var done = x.status === 'Xong' || x.revising, cur = disp(x);
  var ta = topActions(x);
  // Đầu trang gọn: tên, một dòng công ty · lương · ngày, trạng thái dạng nút nhỏ, một câu "cần"
  var meta = [x.company, 'gửi ' + fd(x.created)].filter(Boolean).map(esc).join(' · ');
  var facts = [['Lương', x.salary || 'không có thông tin'], ['Loại vai trò', roleOf(x)], ['Báo cáo cho', x.reportsTo], ['Chức năng quản lý', x.team || (x.hasJD ? 'Cần xác nhận' : '')]].filter(function (f) { return f[1]; });
  var factsHtml = '<dl class="jfacts">' + facts.map(function (f) { return '<dt>' + f[0] + '</dt><dd>' + esc(f[1]) + '</dd>'; }).join('') + '</dl>';
  h += '<div class="jhead"><h2>' + (/^https?:\/\//.test(x.link || '') ? '<a href="' + esc(x.link) + '" target="_blank" rel="noopener">' + esc(x.title || 'Job') + ' <span class="ext">↗</span></a>' : esc(x.title || 'Job')) + '</h2><p class="jmeta">' + meta + '</p>' +
       (done && !rescoring(x) ? '<span class="stwrap"><button type="button" class="stchip st-' + STAGES.indexOf(cur) + '" id="stageBtn">' + esc(cur) + '</button><div class="moremenu stmenu hide" id="stageMenu">' + STAGES.filter(function (s) { return s !== 'Chờ'; }).map(function (s) { return '<button type="button" data-s="' + esc(s) + '"' + (s === cur ? ' class="cur"' : '') + '><i class="dot st-' + STAGES.indexOf(s) + '"></i>' + esc(s) + (s === cur ? '<b>✓</b>' : '') + '</button>'; }).join('') + '</div></span>' : pill(x)) +
       (x.applied && cur !== 'Đã apply' ? ' <span class="note">apply ngày ' + esc(fd(x.applied)) + '</span>' : '') +
       '<span class="morewrap"><button class="more" type="button" id="moreBtn" aria-label="Thêm thao tác">⋯</button>' + moreHtml + '</span>' + factsHtml + (r.need ? '<p class="jneed"><b>Cần:</b> ' + esc(r.need) + '</p>' : '') + '</div>';

  if (x.status === 'Chờ' || x.status === 'Chờ JD' || x.status === 'Đang chấm') {
    h += '<div class="card"><p class="note">' + (x.status === 'Chờ JD' ? 'Đang chờ đến lượt đọc JD. Để LinkedIn không chặn, app đọc JD từng job một, trong lúc Claude chấm job trước.' + (x.error ? ' (' + esc(x.error) + ')' : '') : x.status === 'Chờ' ? 'Đang chờ Claude nhận job. Có thể đóng app, xong sẽ có thông báo. Nếu chờ lâu, bấm \"Gọi Claude chấm ngay\" ở danh sách.' : 'Claude đang chấm job này.') + '</p>' + (x.status === 'Chờ JD' ? '<details><summary>Không muốn chờ? Dán JD tay</summary>' + jdBox(x) + '</details>' : '') + '</div>';
  } else if (x.status === 'Loại') {
    h += '<div class="card"><p class="err">Bị loại tự động, chưa đọc JD và không chấm: ' + esc(x.error || '') + '</p><button class="btn" id="retryBtn" type="button">Vẫn chấm job này</button></div>';
  } else if (x.status === 'Lỗi') {
    h += '<div class="card"><p class="err">' + esc(x.error || 'Lỗi không rõ') + '</p>' + (x.hasJD ? '<button class="btn" id="retryBtn" type="button">Xếp hàng lại</button>' : jdBox(x) + '<button class="linkbtn" id="retryBtn" type="button">Thử đọc lại JD từ link</button>') + '</div>';
  } else {
    if (x.error && !x.revising) h += '<div class="notice" style="color:var(--bad)">' + esc(x.error) + (x.revision && /chưa được|lỗi/i.test(x.error) ? '<br><button class="btn" id="revRetry" type="button" style="margin-top:8px">Thử lại</button>' : '') + '</div>';
    if (x.revising) h += '<div class="notice">Claude ' + (x.status === 'Đang sửa' ? 'đang sửa' : 'sắp sửa') + ' CV theo yêu cầu gửi lúc ' + esc(fd((x.revision || {}).at || '')) + '. Bản mới sẽ hiện ở mục CV, xong sẽ có thông báo.</div>';
    var rf = r.red_flags || [], RFL = { reporting: 'Cấp báo cáo thấp hơn cấp của anh', industry: 'Ngành có rủi ro pháp lý / đạo đức', unclear_jd: 'JD sơ sài, mập mờ hoặc mâu thuẫn', hard_requirement: 'Thiếu yêu cầu bắt buộc', location: 'Không làm việc tại TP.HCM', contract: 'Hợp đồng không chính thức', sales_role: 'Thực chất là việc sales' };
    var rfHard = rf.filter(function (f) { return f.type !== 'location_near'; }), rfNear = rf.filter(function (f) { return f.type === 'location_near'; });
    if (rfHard.length) h += '<div class="notice" style="color:var(--bad)"><b>Không nên apply</b><ul class="sug">' + rfHard.map(function (f) { return '<li><b>' + esc(RFL[f.type] || f.type) + ':</b> ' + esc(f.detail || '') + '</li>'; }).join('') + '</ul></div>';
    if (rfNear.length) h += '<div class="notice" style="color:var(--warn)"><b>Ngoài TP.HCM (tỉnh lân cận)</b><ul class="sug">' + rfNear.map(function (f) { return '<li>' + esc(f.detail || '') + '</li>'; }).join('') + '</ul></div>';
    if (junior(x)) h += '<div class="notice" style="color:var(--warn)"><b>Yêu cầu ít năm kinh nghiệm</b><ul class="sug"><li>JD đòi ' + esc(x.yearsTxt) + ' năm kinh nghiệm, anh đã có khoảng 10 năm.</li></ul></div>';
    // Ô điểm: chạm mở bảng đối chiếu (Job fit, 3 phần điểm, kiểm tra chất lượng nằm trong đó)
    var qc = r.quality_check || null, seedMode = r.mode === 'seed' || /^(Đạt|Lỗi)/.test(String(x.quality)), qOk = /^Đạt/.test(String(x.quality));
    var extra = '<div class="kpis"><div class="kpi"><b>' + esc(x.jobFit) + '%</b><span>Job fit</span></div><div class="kpi"><b' + (seedMode ? ' style="color:var(' + (qOk ? '--ok' : '--bad') + ')"' : '') + '>' + (seedMode ? (qOk ? 'Đạt' : esc(x.quality)) : esc(x.quality)) + '</b><span>' + (seedMode ? 'Kiểm tra chất lượng' : 'Chất lượng' + (r.passed != null ? ' ' + esc(r.passed) + '/22' : '')) + '</span></div></div>' +
      (qc && qc.note ? '<p class="note">' + esc(qc.note) + '</p>' : '');
    fitCard(x, r, extra);
    h += '<div class="hero" id="fitOpen" role="button" tabindex="0"><div class="big ' + tone(x.overall) + '">' + esc(x.overall) + '<small>/10</small></div><div class="hv"><b>' + esc(x.overall !== '' ? bandOf(x.overall)[1] : (r.band || '')) + '</b>' + esc(r.verdict || '') + (r.required != null ? '<span class="hpct"><i>Bắt buộc <b>' + esc(r.required) + '%</b></i><i>Kinh nghiệm <b>' + esc(r.experience) + '%</b></i><i>Quy mô <b>' + esc(r.scope) + '%</b></i></span>' : '') + '<span class="hbtn">Xem đối chiếu JD ↔ CV ›</span></div></div>';
    if (qc && (qc.fails || []).length) h += '<div class="notice" style="color:var(--bad)"><b>Lỗi chất lượng còn lại:</b><ul class="sug">' + qc.fails.map(function (f) { return '<li>#' + esc(f.id) + ' ' + esc(f.name || '') + (f.fix ? ': ' + esc(f.fix) : '') + '</li>'; }).join('') + '</ul></div>';
  }
  if (done && x.status !== 'Lỗi') h += versionsCard(x, r);
  h += ta;
  if (done && x.status !== 'Lỗi') {
    var gaps = r.residual_gaps || [];
    h += '<div class="card hero2" id="gapOpen" role="button" tabindex="0"><span class="n">' + gaps.length + '</span><div><b>Cải thiện CV</b><small>' + (x.revising ? 'Claude đang sửa theo câu trả lời đã gửi' : gaps.length ? gaps.length + ' câu hỏi gap · trả lời để chấm lại' : 'Không còn gap quan trọng · gửi yêu cầu sửa khác') + '</small>' + (gaps.length ? '<ul class="gapl">' + gaps.map(function (g) { return '<li>' + esc(g.requirement || '') + '</li>'; }).join('') + '</ul>' : '') + '</div><span class="chev">›</span></div>';
    var rows = '';
    if ((r.suggestions || []).length) rows += '<details class="lrow"><summary>Gợi ý cho phỏng vấn<small>' + r.suggestions.length + '</small></summary><ul class="sug">' + r.suggestions.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul></details>';
    if ((r.changes || []).length) rows += '<details class="lrow"><summary>CV đã thay đổi gì</summary><ul class="sug">' + r.changes.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul></details>';
    if ((r.bank || []).length) rows += '<details class="lrow"><summary>Đã ghi vào kho kinh nghiệm<small>' + r.bank.length + '</small></summary><ul class="sug">' + r.bank.map(function (b) {
      var upd = /bổ sung/i.test(b.kind || '');
      return '<li><b>' + (upd ? 'Bổ sung' : 'Mới') + '</b>' + (upd && b.target ? ' cho “' + esc(b.target) + '”' : '') + ': ' + esc(b.text || '') + '</li>';
    }).join('') + '</ul></details>';
    if ((r.keywords || []).length) rows += '<details class="lrow"><summary>Từ khoá JD<small>' + r.keywords.length + '</small></summary><p class="note">' + esc(r.keywords.join(' · ')) + '</p></details>';
    if (rows) h += '<div class="card lrows">' + rows + '</div>';
  }
  d.innerHTML = h;
  var fo = $('fitOpen'); if (fo) { fo.onclick = openFit; fo.onkeydown = function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openFit(); } }; }
  var nb = $('newJdBox');
  if (nb) {
    nb.ontoggle = function () { newJdOpen = nb.open ? x.id : null; };
    $('newJdUrl').oninput = function () { draftOf(x.id).newJd = this.value; saveDrafts(); };
    $('newJdBtn').onclick = function () {
      var u = $('newJdUrl').value.trim(), btn = this;
      if (!/^https?:\/\/\S+$/.test(u)) { toast('Dán link bắt đầu bằng http'); return; }
      btn.disabled = true; btn.textContent = 'Đang đọc JD...';
      api('refetchJD', x.id, u).then(function (r) {
        delete (drafts[x.id] || {}).newJd; saveDrafts(); newJdOpen = null;
        toast(r.changed ? 'JD đã đổi: đã lưu link mới, đang chấm lại theo JD mới' : 'JD không đổi, đã cập nhật link mới');
        refresh(true);
      }).catch(function (e) { toast(e.message); btn.disabled = false; btn.textContent = 'Đọc JD mới'; });
    };
  }
  $('backBtn').onclick = function () { goBack(); };
  wireTop(x);
  if ($('oldBtn')) $('oldBtn').onclick = function () { openOld(x); };
  var go = $('gapOpen'); if (go) { go.onclick = function () { openGaps(x); }; go.onkeydown = function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openGaps(x); } }; }
  if ($('moreBtn')) document.onclick = function (e) { var m = $('moreMenu'); if (m && moreOpen[x.id] && !e.target.closest('.morewrap')) { moreOpen[x.id] = false; m.classList.add('hide'); } var t = $('stageMenu'); if (t && !e.target.closest('.stwrap')) t.classList.add('hide'); };
  if ($('moreBtn')) $('moreBtn').onclick = function () { var t = $('stageMenu'); if (t) t.classList.add('hide'); moreOpen[x.id] = !moreOpen[x.id]; $('moreMenu').classList.toggle('hide', !moreOpen[x.id]); this.setAttribute('aria-expanded', !!moreOpen[x.id]); };
  Array.prototype.forEach.call(d.querySelectorAll('.vchip[data-k]'), function (c) { c.onclick = function () { var o = verOpen[x.id] = verOpen[x.id] || {}, k = c.getAttribute('data-k'); o[k] = !o[k]; render(); }; });
  var sb = $('stageBtn'), sm = $('stageMenu');
  if (sb) {
    sb.onclick = function () { var mm = $('moreMenu'); if (mm) { mm.classList.add('hide'); moreOpen[x.id] = false; } sm.classList.toggle('hide'); };
    Array.prototype.forEach.call(sm.querySelectorAll('button[data-s]'), function (o) { o.onclick = function () { sm.classList.add('hide'); pickStage(x, o.getAttribute('data-s'), sb); }; });
  }
  Array.prototype.forEach.call(d.querySelectorAll('input.kuse'), function (c) {
    c.onchange = function () { var o = draftOf(x.id), i = c.getAttribute('data-i'); if (c.checked) o.k[i] = 1; else delete o.k[i]; saveDrafts(); };
  });
  Array.prototype.forEach.call(d.querySelectorAll('textarea.ans'), function (t) {
    t.oninput = function () { var o = draftOf(x.id); o.a[t.getAttribute('data-i')] = t.value; saveDrafts(); };
  });
  if ($('revNote')) $('revNote').oninput = function () { var o = draftOf(x.id); o.note = this.value; saveDrafts(); };
  if ($('revBtn')) $('revBtn').onclick = function () { sendRevision(x, this); };
  if ($('fixJd')) $('fixJd').oninput = function () { var o = draftOf(x.id); o.jd = this.value; saveDrafts(); };
  if ($('fixJdBtn')) $('fixJdBtn').onclick = function () {
    var t = $('fixJd').value.trim();
    var isLink = t.length < 600 && /https?:\/\/\S+/.test(t), b = this;
    if (!isLink && t.length < 200) { toast('JD quá ngắn, dán đầy đủ nội dung tin tuyển dụng hoặc một link'); return; }
    b.disabled = true; b.textContent = isLink ? 'Đang đọc JD từ link...' : 'Đang gửi...';
    api('setJD', x.id, t).then(function (it) { delete (drafts[x.id] || {}).jd; saveDrafts(); toast(it.status === 'Chờ JD' ? 'LinkedIn đang tạm chặn, app sẽ tự đọc lại JD sau' : 'Đã có JD, Claude sẽ chấm ngay'); refresh(true); })
      .catch(function (e) { toast(e.message); b.disabled = false; b.textContent = 'Gửi & chấm'; });
  };
  if ($('revRetry')) $('revRetry').onclick = function () { this.disabled = true; act(api('retryRevision', x.id), 'Đã xếp hàng sửa lại'); };
  if ($('retryBtn')) $('retryBtn').onclick = function () { this.disabled = true; act(api('retry', x.id), 'Đã xếp hàng lại'); };
  if ($('cmpBtn')) $('cmpBtn').onclick = function () { openCompare(x); };
  if ($('delBtn')) $('delBtn').onclick = function (e) { e.preventDefault(); if (confirm('Xoá job này khỏi hàng đợi? (Không ảnh hưởng sheet tracker và file trên Drive)')) { goBack(); act(api('remove', x.id), 'Đã xoá'); } };
}

/* Bảng đối chiếu từng dòng JD ↔ CV mới nhất, mặc định thu gọn. Dữ liệu: result.fit_breakdown (Claude ghi khi chấm theo rubric) */
var FIT_GROUPS = [['required', 'Yêu cầu (40% job fit)', 'Required'], ['duties', 'Trách nhiệm (độ phủ, trong Experience)', ''], ['other', 'Kinh nghiệm khác', ''], ['scope', 'Quy mô (30% job fit)', 'Scope']];
var fitSheet = null;
function openFit() {
  if (!fitSheet || $('fitSheet')) return;
  var sh = document.createElement('div'); sh.id = 'fitSheet'; sh.className = 'sheet fit sin';
  sh.innerHTML = '<div class="fithd"><div class="sheethd"><b>' + esc(fitSheet.title) + '</b><span class="note">' + fitSheet.sub + '</span></div><button class="btn sec" type="button" id="fitClose">Đóng</button></div>' + fitSheet.html;
  document.body.appendChild(sh); document.body.classList.add('sheetopen');
  var close = sheetHook(function () { sh.remove(); document.body.classList.remove('sheetopen'); });
  $('fitClose').onclick = function () { close(); };
}
function fitCard(x, r, extra) {
  var fb = r.fit_breakdown; extra = extra || '';
  if (!fb) { fitSheet = { title: 'Điểm chi tiết', sub: esc(x.title || ''), html: extra }; return ''; }
  var vs = x.versions || [], v = vs.length ? Math.max.apply(null, vs.map(function (y) { return +y.v || 1; })) : 1, mk = { ok: ['✓', 'm-ok'], half: ['½', 'm-half'], no: ['✗', 'm-no'] };
  var num = function (n) { n = Number(n) || 0; return (Math.round(n * 10) / 10).toFixed(1).replace(/\.0$/, ''); };
  var body = '', total = 0;
  FIT_GROUPS.forEach(function (g) {
    var rows = fb[g[0]] || []; if (!rows.length) return;
    var sub = g[2] && r[g[2].toLowerCase()] != null ? g[2] + ' ' + esc(r[g[2].toLowerCase()]) + '/100' : (g[0] === 'duties' && fb.duties_coverage != null ? 'Phủ ' + esc(fb.duties_coverage) + '%' : '');
    body += '<tr class="grp"><td colspan="3">' + g[1] + (sub ? '<span>' + sub + '</span>' : '') + '</td></tr>';
    rows.forEach(function (it) {
      var m = mk[it.match] || mk.no; total += Number(it.pts) || 0;
      body += '<tr><td><b>' + esc(it.jd) + '</b>' + (it.type ? '<small>' + esc(it.type) + '</small>' : '') + '</td><td><span class="mk ' + m[1] + '">' + m[0] + '</span>' + esc(it.comment || '') + '</td>' +
              '<td class="pt"><b>+' + num(it.pts) + '</b><small>/' + num(it.max) + '</small></td></tr>';
    });
  });
  var fit = x.fit !== '' && x.fit != null ? x.fit : Math.round(total);
  // Chạm vào thì mở bảng đối chiếu thành popup toàn màn hình (thay vì trải ra trong trang)
  fitSheet = { title: 'Đối chiếu JD ↔ CV (v' + v + ')', sub: esc(x.title || '') + (x.company ? ' · ' + esc(x.company) : ''), html: extra + '<table>' + body + '</table>' +
    '<div class="sum"><span>Job fit</span><span>' + esc(fit) + '/100 → ' + (fit / 10).toFixed(1) + '/10</span></div>' +
    '<p class="note" style="margin-top:8px">✓ có bằng chứng rõ · ½ một phần / gián tiếp · ✗ chưa có. Số bên phải = điểm dòng đó góp vào job fit / tối đa của dòng.</p>' };
  return '';
}

function roleOf(x) {
  var r = (x.result || {}).role_type; if (r) return r;
  var vs = (x.versions || []).slice().sort(function (p, q) { return q.v - p.v; });
  return vs.length && vs[0].role ? vs[0].role : '';
}
function verList_(x) {
  var vs = (x.versions || []).slice();
  if (!vs.length && (x.docx || x.pdf)) vs = [{ v: 1, overall: x.overall, docx: x.docx, pdf: x.pdf, at: x.updated || x.created }];
  return vs.sort(function (p, q) { return q.v - p.v; });
}
function verRow_(vs, i) {
  var v = vs[i], prev = vs[i + 1], delta = prev && v.overall !== '' && prev.overall !== '' ? Math.round((v.overall - prev.overall) * 10) / 10 : null;
  return '<div class="ver"><div class="vh"><b>v' + esc(v.v) + '</b>' + (v.overall !== '' && v.overall != null ? '<span class="sc ' + tone(v.overall) + '">' + esc(v.overall) + '</span>' : '') +
    (delta ? '<span class="delta ' + (delta > 0 ? 'up' : 'down') + '">' + (delta > 0 ? '+' : '') + delta + '</span>' : '') + '</div><small>' + esc(fd(v.at || '')) + (v.note ? ' · ' + esc(v.note) : '') + '</small>' +
    (v.files_deleted && !v.docx && !v.pdf ? '<small class="note">' + (v.purged ? 'Đã xoá file (job ẩn hoặc bị từ chối quá 30 ngày)' : 'Đã xoá file (chỉ giữ file của 3 bản gần nhất)') + '</small>' : '<div class="vlinks">' + (v.pdf ? '<a class="vchip" href="' + esc(v.pdf) + '" target="_blank" rel="noopener">Xem PDF</a>' : '') + (v.docx ? '<a class="vchip" href="' + esc(v.docx) + '" target="_blank" rel="noopener">Tải .docx</a>' : '') + '</div>') + '</div>';
}
/* Thẻ CV mới nhất: chạm thẻ hoặc nút Xem PDF để mở PDF; Trang ứng tuyển ngay cạnh; So sánh và bản cũ mở popup */
function versionsCard(x, r) {
  var vs = verList_(x); if (!vs.length) return '';
  var v0 = vs[0], o = verOpen[x.id] || {}, p = vs[1], link = /^https?:\/\//.test(x.link || '') ? x.link : '';
  var dd = p && v0.overall !== '' && p.overall !== '' && v0.overall != null && p.overall != null ? Math.round((v0.overall - p.overall) * 10) / 10 : null;
  var sub = [dd == null ? '' : '<span class="vdelta ' + (dd > 0 ? 'up' : dd < 0 ? 'down' : '') + '">' + (dd > 0 ? '+' + dd : dd < 0 ? dd : '±0') + ' so với v' + esc(p.v) + '</span>', v0.note ? esc(v0.note) : ''].filter(Boolean).join(' · ');
  var head = '<div class="cvico">PDF</div><div class="cvt"><b>CV v' + esc(v0.v) + '</b>' + (v0.overall !== '' && v0.overall != null ? ' <span class="cvsc ' + tone(v0.overall) + '">' + esc(v0.overall) + '</span>' : '') + ' <i>' + esc(fd(v0.at || '').slice(0, 5)) + '</i>' + (sub ? '<small>' + sub + '</small>' : '') + '</div><span class="chev">›</span>';
  var h = '<div class="card vcard">' + (v0.pdf ? '<a class="cvh" href="' + esc(v0.pdf) + '" target="_blank" rel="noopener">' + head + '</a>' : '<div class="cvh">' + head + '</div>') +
    '<div class="cvbtns">' + (link ? '<a class="btn sec" href="' + esc(link) + '" target="_blank" rel="noopener">Trang ứng tuyển</a>' : '<button class="btn sec" type="button" disabled>Không có link</button>') +
    (v0.pdf ? '<a class="btn" href="' + esc(v0.pdf) + '" target="_blank" rel="noopener">Xem PDF</a>' : '<button class="btn" type="button" disabled>' + (v0.purged ? 'Đã xoá file' : 'Chưa có PDF') + '</button>') + '</div>';
  var chips = '';
  if (v0.sig && v0.sig.length) chips += '<button type="button" class="vchip' + (o.sig ? ' on' : '') + '" data-k="sig">★ ' + v0.sig.length + ' dấu ấn</button>';
  if (x.cmp) chips += '<button type="button" class="vchip" id="cmpBtn">So sánh v' + esc(x.cmp.o) + ' → v' + esc(x.cmp.n) + '</button>';
  if (vs.length > 1) chips += '<button type="button" class="vchip" id="oldBtn">' + (vs.length - 1) + ' bản cũ</button>';
  if (chips) h += '<div class="vchips">' + chips + '</div>';
  if (o.sig && v0.sig) h += '<ul class="sug vsig">' + v0.sig.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul>';
  return h + '</div>';
}
function openOld(x) {
  if ($('oldSheet')) return;
  var vs = verList_(x), sh = document.createElement('div'); sh.id = 'oldSheet'; sh.className = 'sheet sin';
  sh.innerHTML = '<div class="fithd"><div class="sheethd"><b>Các bản CV cũ</b><span class="note">' + esc(x.title || '') + (x.company ? ' · ' + esc(x.company) : '') + '</span></div><button class="btn sec" type="button" id="oldClose">Đóng</button></div>' +
    '<div class="oldlist">' + vs.slice(1).map(function (v, j) { return verRow_(vs, j + 1); }).join('') + '</div>';
  document.body.appendChild(sh); document.body.classList.add('sheetopen');
  var close = sheetHook(function () { sh.remove(); document.body.classList.remove('sheetopen'); });
  $('oldClose').onclick = function () { close(); };
}
/* Popup "Cải thiện CV": câu hỏi gap, mục có trong kho, yêu cầu sửa khác, nút gửi */
function openGaps(x) {
  if ($('gapSheet')) return;
  var r = x.result || {}, gaps = r.residual_gaps || [], dr = draftOf(x.id), lock = x.revising ? ' disabled' : '', h = '';
  gaps.forEach(function (g, i) {
    h += '<div class="gap"><b>' + esc(g.requirement) + '</b><div class="why">' + esc(g.why) + '</div>' +
      (g.question ? '<div class="q">' + esc(g.question) + '</div>' : '<div>' + esc(g.close) + '</div>') +
      (g.kho ? '<label class="kho1"><input type="checkbox" class="kuse" data-i="' + i + '"' + (dr.k[i] ? ' checked' : '') + lock + '><span><small>Có trong kho, đưa vào CV:</small> ' + esc(g.kho) + '</span></label>' : '') +
      '<textarea class="ans" data-i="' + i + '" rows="2" placeholder="Trả lời bằng chi tiết thật: làm gì, quy mô, con số. Bỏ trống nếu không có."' + lock + '>' + esc(dr.a[i] || '') + '</textarea></div>';
  });
  h += '<div class="gap"><b>Yêu cầu sửa khác</b><textarea id="revNote" rows="3" placeholder="VD: đổi title thành Brand Manager, bỏ bullet Year-End Party, nhấn mạnh kinh nghiệm APAC..."' + lock + '>' + esc(dr.note || '') + '</textarea></div>' +
    '<p class="note">Gom hết câu trả lời rồi gửi một lần: mỗi lần gửi tốn một lượt Claude. Câu trả lời được lưu vào "Bank mới" để dùng cho các job sau.</p>' +
    '<div class="sheetact"><button class="btn" id="revBtn" type="button"' + lock + '>' + (x.revising ? 'Claude đang sửa…' : 'Gửi Claude sửa & chấm lại') + '</button></div>';
  var sh = document.createElement('div'); sh.id = 'gapSheet'; sh.className = 'sheet sin';
  sh.innerHTML = '<div class="fithd"><div class="sheethd"><b>Cải thiện CV</b><span class="note">' + esc(x.title || '') + (x.company ? ' · ' + esc(x.company) : '') + '</span></div><button class="btn sec" type="button" id="gapClose">Đóng</button></div>' + h;
  document.body.appendChild(sh); document.body.classList.add('sheetopen');
  var close = sheetHook(function () { sh.remove(); document.body.classList.remove('sheetopen'); });
  $('gapClose').onclick = function () { close(); };
  Array.prototype.forEach.call(sh.querySelectorAll('input.kuse'), function (c) { c.onchange = function () { var o = draftOf(x.id), i = c.getAttribute('data-i'); if (c.checked) o.k[i] = 1; else delete o.k[i]; saveDrafts(); }; });
  Array.prototype.forEach.call(sh.querySelectorAll('textarea.ans'), function (t) { t.oninput = function () { var o = draftOf(x.id); o.a[t.getAttribute('data-i')] = t.value; saveDrafts(); }; });
  $('revNote').oninput = function () { var o = draftOf(x.id); o.note = this.value; saveDrafts(); };
  $('revBtn').onclick = function () { var b = this, items0 = items; sendRevision(x, b, close); };
}
var verOpen = {};

/* So sánh CV: 3 cột JD | bản trước lần tăng điểm | bản mới nhất. Dữ liệu từ tab "So sánh CV" (getCompare) */
function wdiff(a, b) {   // so khớp theo từ (LCS): trả về [phần cũ có đánh dấu xoá, phần mới có đánh dấu thêm]
  var A = a ? a.split(/\s+/) : [], B = b ? b.split(/\s+/) : [], n = A.length, m = B.length, i, j, L = [];
  var nz = function (w) { return w.toLowerCase().replace(/[.,;:()]/g, ''); };
  for (i = 0; i <= n; i++) { L.push(new Array(m + 1).fill(0)); }
  for (i = n - 1; i >= 0; i--) for (j = m - 1; j >= 0; j--) L[i][j] = nz(A[i]) === nz(B[j]) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  var oa = [], ob = []; i = 0; j = 0;
  var wrap = function (arr, tag, run) { if (run.length) arr.push('<' + tag + '>' + esc(run.join(' ')) + '</' + tag + '>'); };
  var da = [], db = [];
  while (i < n || j < m) {
    if (i < n && j < m && nz(A[i]) === nz(B[j])) { wrap(oa, 'del', da); wrap(ob, 'ins', db); da = []; db = []; oa.push(esc(A[i])); ob.push(esc(B[j])); i++; j++; }
    else if (j < m && (i >= n || L[i][j + 1] >= L[i + 1][j])) db.push(B[j++]);
    else da.push(A[i++]);
  }
  wrap(oa, 'del', da); wrap(ob, 'ins', db);
  return [oa.join(' '), ob.join(' ')];
}
function openCompare(x) {
  if ($('cmpSheet')) return;
  var sh = document.createElement('div'); sh.id = 'cmpSheet'; sh.className = 'sheet cmp sin';
  sh.innerHTML = '<div class="fithd"><div class="sheethd"><b>So sánh v' + esc(x.cmp.o) + ' → v' + esc(x.cmp.n) + '</b><span class="note">' + esc(x.title || '') + (x.company ? ' · ' + esc(x.company) : '') + '</span></div><button class="btn sec" type="button" id="cmpClose">Đóng</button></div><p class="note">Đang tải…</p>';
  document.body.appendChild(sh); document.body.classList.add('sheetopen');
  var close = sheetHook(function () { sh.remove(); document.body.classList.remove('sheetopen'); });
  $('cmpClose').onclick = function () { close(); };
  api('getCompare', x.id).then(function (c) {
    var O = c.old.data || {}, N = c.new.data || {}, ob = O.bullets || [], nb = N.bullets || [];
    var txt = function (arr, ev) { return (ev || []).map(function (k) { return arr[k] ? arr[k].t : ''; }).filter(Boolean).join(' ¶ '); };
    var num = function (v) { return (Math.round(v * 10) / 10).toFixed(1).replace(/\.0$/, ''); };
    var oldBy = {}; (O.lines || []).forEach(function (l) { oldBy[l.jd] = l; });
    var secs = { req: ['Yêu cầu', ''], duty: ['Nhiệm vụ chính', ''], other: ['Số năm và ngành', ''], scope: ['Quy mô', ''] }, nrow = 0, nup = 0;
    (N.lines || []).forEach(function (l) {
      var o = oldBy[l.jd] || {}, a = txt(ob, o.ev), b = txt(nb, l.ev);
      if (a === b && !(o.pts != null && l.pts != null && Math.abs(l.pts - o.pts) >= 0.05)) return;
      var d = wdiff(a, b), dp = o.pts != null && l.pts != null ? l.pts - o.pts : null;
      if (dp != null && Math.abs(dp) >= 0.05) nup++;
      var cell = function (t, e) { return t ? t.replace(/\s*¶\s*/g, '<br><br>') : '<span class="none">' + e + '</span>'; };
      (secs[l.kind] || (secs[l.kind] = ['Khác', '']))[1] += '<div class="cr"><div class="jd"><b>' + esc(l.jd) + '</b>' + (l.type ? '<span class="w">' + esc(l.type) + '</span>' : '') +
        (dp != null && Math.abs(dp) >= 0.05 ? '<span class="pt' + (dp < 0 ? ' neg' : '') + '">' + (dp > 0 ? '+' : '') + num(dp) + ' điểm</span>' : '') + '</div>' +
        '<div class="old">' + cell(d[0], 'Không có bằng chứng') + '</div><div class="nw">' + cell(d[1], 'Không còn bằng chứng') + '</div></div>';
      nrow++;
    });
    var body = '';
    ['req', 'duty', 'other', 'scope'].concat(Object.keys(secs).filter(function (k) { return ['req', 'duty', 'other', 'scope'].indexOf(k) < 0; })).forEach(function (k) { if (secs[k] && secs[k][1]) body += '<div class="csec">' + secs[k][0] + '</div>' + secs[k][1]; });
    if ((O.summary || '') !== (N.summary || '')) { var ds = wdiff(O.summary || '', N.summary || ''); body += '<div class="csec">Tóm tắt</div><div class="cr"><div class="jd"><b>Summary</b></div><div class="old">' + ds[0] + '</div><div class="nw">' + ds[1] + '</div></div>'; nrow++; }
    var fitc = function (v) { return v !== '' && v != null ? esc(v) + '%' : '–'; };
    var nv = (x.versions || []).filter(function (v) { return +v.v === +c.new.v; })[0] || {}, ch = ((x.result || {}).changes || []), rc = (x.result || {}).rescore_changes;
    var why = (nv.note ? '<p><b>Ghi chú khi chấm v' + esc(c.new.v) + ':</b> ' + esc(nv.note) + '</p>' : '') + (ch.length ? '<ul>' + ch.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul>' : '') +
      (rc ? (rc.length ? '<p><b>Dòng đổi điểm khi chấm lại:</b></p><ul>' + rc.map(function (t) { return '<li>' + esc(t.jd) + ': ' + esc(t.from) + ' → ' + esc(t.to) + (t.why ? ' (' + esc(t.why) + ')' : '') + '</li>'; }).join('') + '</ul>' : '<p>Khi chấm lại, không dòng nào đổi điểm ngoài các dòng có bằng chứng mới.</p>') : '') +
      (O.est && !nup && +c.new.overall > +c.old.overall ? '<p class="warn">Đối chiếu từng dòng: bằng chứng cho mọi dòng JD giữ nguyên mức khớp giữa hai bản. Điểm tăng không đến từ nội dung mới trong CV mà nhiều khả năng do lần chấm sau đánh giá khác ở phần ngành hoặc quy mô.</p>' : '');
    sh.innerHTML = sh.firstChild.outerHTML + (why ? '<div class="cwhy"><div class="csec" style="margin-top:0">Vì sao điểm tăng</div>' + why + '</div>' : '') +
      '<p class="note">Chỉ hiện yêu cầu JD có thay đổi. Chữ tô cam là phần mới thêm, chữ gạch là phần đã bỏ.</p>' +
      '<div class="chd"><div>JD</div><div>v' + esc(c.old.v) + ' · ' + esc(Number(c.old.overall).toFixed(1)) + '</div><div class="n">v' + esc(c.new.v) + ' · ' + esc(Number(c.new.overall).toFixed(1)) + '</div></div>' +
      '<div class="chd tot"><div>Job fit</div><div>' + fitc(c.old.fit) + '</div><div class="n">' + fitc(c.new.fit) + '</div></div>' +
      (nrow ? body : '<p class="note">Hai bản không khác nhau ở phần bằng chứng cho JD.</p>') +
      '<p class="note">v' + esc(c.old.v) + ' là bản gần nhất có điểm thấp hơn bản mới nhất.' + (O.est ? ' Bản cũ không lưu điểm từng dòng: mức khớp của nó do Claude đối chiếu lại, là ước tính.' : '') + '</p>';
    $('cmpClose').onclick = function () { close(); };
  }).catch(function (e) { var p = sh.querySelector('p.note'); if (p) p.textContent = 'Không tải được: ' + (e.message || e); });
}

function sendRevision(x, btn, done) {
  var gaps = (x.result || {}).residual_gaps || [], dr = draftOf(x.id);
  var answers = gaps.map(function (g, i) { return { requirement: g.requirement, question: g.question, answer: (dr.a[i] || '').trim() }; })
                    .filter(function (a) { return a.answer; });
  var note = (dr.note || '').trim();
  var kho = gaps.map(function (g, i) { return dr.k[i] && g.kho ? '- Gap "' + g.requirement + '": đưa vào CV mục có sẵn trong kho: ' + g.kho : ''; }).filter(Boolean);
  if (kho.length) note = (note ? note + '\n' : '') + 'Đưa các mục CÓ SẴN trong kho sau vào CV (dùng đúng mục trong kho, không ghi thêm vào Bank mới; cần chỗ để vừa 2 trang thì bỏ bullet ít liên quan tới JD nhất):\n' + kho.join('\n');
  if (!answers.length && !note) { toast('Nhập ít nhất một câu trả lời, chọn một mục trong kho, hoặc ghi yêu cầu sửa'); return; }
  btn.disabled = true; btn.textContent = 'Đang gửi...';
  api('requestRevision', x.id, { answers: answers, note: note }).then(function (it) {
    delete drafts[x.id]; saveDrafts(); if (done) done();
    items = items.map(function (y) { return y.id === it.id ? it : y; });
    toast(it.fire && !it.fire.ok ? 'Đã lưu yêu cầu, nhưng ' + it.fire.error : 'Đã gửi, Claude đang sửa CV');
    render(); refresh(true);
  }).catch(function (e) { toast(e.message); btn.disabled = false; btn.textContent = 'Gửi Claude sửa & chấm lại'; });
}

function pickStage(x, s, btn) {
  if (s === disp(x)) return;
  var prev = { stage: x.stage, display: x.display, applied: x.applied };
  x.stage = s === 'Đã chấm' ? '' : s; x.display = s; render();          // đổi ngay trên màn hình, lỗi thì hoàn lại
  api('setStage', x.id, s).then(function (r) {
    x.applied = r.applied || x.applied;
    try { localStorage.setItem('queue', JSON.stringify(items)); } catch (e) {}
    if (HIDDEN.indexOf(s) >= 0 && !showHidden) { toast('Đã chuyển sang "' + s + '", job được ẩn khỏi danh sách'); goBack(); }
    else toast('Đã chuyển sang "' + s + '"' + (r.tracker ? ' · đã cập nhật tracker' : ''));
  }).catch(function (e) { x.stage = prev.stage; x.display = prev.display; x.applied = prev.applied; render(); toast('Chưa lưu được: ' + e.message); });
}

/* Nút Back của điện thoại: trang chi tiết là 1 bước trong lịch sử, Back quay về danh sách thay vì thoát app */
var newJdOpen = null;
/* Popup (sheet) có một bước trong lịch sử: nút Back của điện thoại đóng popup thay vì thoát app */
var sheetStack = [], ignorePop = 0;
function sheetHook(fn) {
  var done = false;
  function close(opt) {
    if (done) return; done = true;
    var i = sheetStack.indexOf(close); if (i >= 0) sheetStack.splice(i, 1);
    fn(opt);
    if (!(opt && opt.fromPop) && !(opt && opt.noBack)) { ignorePop++; history.back(); }
  }
  sheetStack.push(close);
  history.pushState({ sheet: 1, job: openId }, '', location.href);
  return close;
}
function openDetail(id) { openId = id; history.pushState({ job: id }, '', '#job=' + id); render(); window.scrollTo(0, 0); }
function goBack() { if (history.state && history.state.job && history.length > 1 && !goBack.direct) history.back(); else { openId = null; goBack.direct = false; history.replaceState(null, '', location.pathname + location.search); render(); } }
window.addEventListener('popstate', function (e) { if (ignorePop) { ignorePop--; return; } if (sheetStack.length) { sheetStack[sheetStack.length - 1]({ fromPop: true }); return; } openId = e.state && e.state.job || hashJob() || null; render(); window.scrollTo(0, 0); });

function jdBox(x) {
  return '<label for="fixJd">Dán nội dung JD, hoặc link tới tin tuyển dụng này ở trang khác</label><textarea id="fixJd" rows="6" placeholder="Nội dung JD, hoặc link (trang tuyển dụng của công ty, ITviec, TopCV...)">' + esc((drafts[x.id] || {}).jd || '') + '</textarea>' +
    '<button class="btn" id="fixJdBtn" type="button">Gửi & chấm</button>';
}

function act(p, msg) {
  return p.then(function (r) { toast(msg); if (r && r.id) putItem(r); refresh(true); }).catch(function (e) { toast(e.message); render(); });
}

$('list').onclick = function (e) {
  var a = e.target.closest('a.item'); if (!a) return;
  if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;   // Ctrl/Cmd/Shift-click: để trình duyệt mở tab mới
  e.preventDefault();
  openDetail(a.dataset.id);
};

function submit(link, jd, hint) {
  if (!link && !(jd && jd.length > 200)) { toast('Dán link job hoặc nội dung JD trước đã.'); return; }
  var b = $('goBtn'); b.disabled = true; b.textContent = 'Đang đọc JD...';
  api('enqueue', link, jd || '', hint ? { title: hint.title, company: hint.company } : null).then(function (it) {
    $('link').value = ''; $('jd').value = ''; $('jdBox').open = false;
    if (it.already && /^(Xong|Lỗi)$/.test(it.status)) {   // link đã chấm: hỏi có quét lại JD không
      items = [it].concat(items.filter(function (x) { return x.id !== it.id; })); render();
      if (confirm('"' + (it.title || 'Job này') + '" đã ' + (it.status === 'Lỗi' ? 'có (lỗi lần trước)' : 'chấm rồi') + '.\n\nQuét lại nội dung JD? Nếu JD đã đổi, app chấm lại theo JD mới (tốn 1 lượt Claude). JD không đổi thì không làm gì.')) refetch([it.id]);
      return;
    }
    toast(it.status === 'Loại' && !it.duplicate && !it.already ? 'Đã loại, không chấm: ' + it.error : it.duplicate ? 'Bị từ chối: job này đang chờ chấm' : it.already ? (it.status === 'Lỗi' ? 'Bị từ chối: job này đã có (lỗi lần trước), mở job và bấm Thử lại' : 'Bị từ chối: job này đã chấm rồi') : it.fire && !it.fire.ok ? 'Đã xếp hàng, nhưng ' + it.fire.error : 'Đã xếp hàng, Claude đang bắt đầu chấm: ' + (it.title || 'job mới'));
    items = [it].concat(items.filter(function (x) { return x.id !== it.id; })); render(); refresh(true);
  }).catch(function (e) {
    toast(e.message); if (/JD/.test(e.message)) $('jdBox').open = true;
  }).then(function () { b.disabled = false; b.textContent = 'Xếp hàng chấm CV'; });
}
/* Tách nội dung ô link thành từng job: "1. Tên job, Công ty: https://..." (mỗi dòng một job) */
function parseJobs(text) {
  var out = [], seen = {};
  String(text || '').split(/\n+/).forEach(function (line) {
    var m = line.match(/https?:\/\/\S+/); if (!m) return;
    var url = m[0].replace(/[).,;]+$/, ''), key = url.replace(/[?#].*$/, '').replace(/\/+$/, '');
    if (seen[key]) return; seen[key] = 1;
    var label = line.slice(0, m.index).replace(/^\s*\d+\s*[.)-]\s*/, '').replace(/[\s:–—-]+$/, '').trim();
    var cut = label.lastIndexOf(','), title = label, company = '';
    if (cut > 0) { title = label.slice(0, cut).trim(); company = label.slice(cut + 1).trim(); }
    out.push({ url: url, title: title, company: company, line: line.trim() });
  });
  return out;
}

function submitMany(jobs) {
  var b = $('goBtn'); b.disabled = true; b.textContent = 'Đang xếp hàng ' + jobs.length + ' job...';
  api('enqueueMany', jobs.map(function (j) { return { url: j.url, title: j.title, company: j.company }; })).then(function (r) {
    var res = r.results || [], bad = res.filter(function (x) { return !x.ok; });
    var dup = res.filter(function (x) { return x.ok && (x.duplicate || x.already); }), rej = res.filter(function (x) { return x.rejected; });
    var msg = 'Đã xếp hàng ' + r.added + ' job' + (rej.length ? ', loại ' + rej.length + ' job (cấp thấp / ngoài TP.HCM)' : '') + (dup.length ? ', từ chối ' + dup.length + ' job đã có' : '') + (bad.length ? ', ' + bad.length + ' job lỗi (giữ lại trong ô)' : '');
    if (r.fire && !r.fire.ok) msg += '. ' + r.fire.error;
    toast(msg);
    // Giữ lại các dòng lỗi để anh xử lý tiếp (dán JD thủ công từng job)
    $('link').value = bad.map(function (x) {
      var j = jobs.filter(function (y) { return y.url === x.url; })[0];
      return (j ? j.line : x.url) + '\n   → ' + x.error;
    }).join('\n');
    var redo = dup.filter(function (x) { return x.already && /^(Xong|Lỗi)$/.test(x.status) && x.id; });
    $('batchNote').innerHTML = esc((dup.length ? 'Bị từ chối vì đã có: ' + dup.map(function (x) { return x.title || x.url; }).join('; ') + '. ' : '') +
      (bad.length ? 'Job lỗi: gửi lại từng link một kèm JD dán tay ở ô bên dưới.' : '')) +
      (redo.length ? ' <button type="button" class="linkbtn" id="redoJD">Quét lại JD ' + redo.length + ' job đã chấm</button>' : '');
    if (redo.length) $('redoJD').onclick = function () { this.remove(); refetch(redo.map(function (x) { return x.id; })); };
    refresh(true);
  }).catch(function (e) { toast(e.message); })
    .then(function () { b.disabled = false; b.textContent = 'Xếp hàng chấm CV'; });
}

/* Quét lại JD cho các job đã chấm (gửi lại link). Gọi lần lượt, cách nhau vài giây để LinkedIn không chặn */
function refetch(ids) {
  var n = { changed: 0, same: 0, err: [] }, i = 0;
  toast('Đang quét lại JD' + (ids.length > 1 ? ' ' + ids.length + ' job' : '') + '...');
  (function next() {
    if (i >= ids.length) {
      var m = [];
      if (n.changed) m.push(n.changed + ' job JD đã đổi, đang chấm lại');
      if (n.same) m.push(n.same + ' job JD không đổi, giữ nguyên');
      if (n.err.length) m.push(n.err.length + ' job lỗi: ' + n.err[0]);
      toast(ids.length === 1 ? (n.changed ? 'JD đã đổi, đang chấm lại theo JD mới' : n.same ? 'JD không đổi, giữ nguyên kết quả cũ' : n.err[0]) : m.join('; '));
      return refresh(true);
    }
    api('refetchJD', ids[i++]).then(function (r) { if (r.changed) n.changed++; else n.same++; })
      .catch(function (e) { n.err.push(e.message); })
      .then(function () { setTimeout(next, i < ids.length ? 4000 : 0); });
  })();
}

$('goBtn').onclick = function () {
  var raw = $('link').value.trim(), jd = $('jd').value.trim(), jobs = parseJobs(raw);
  if (jobs.length > 1) {
    if (jobs.length > 15) { toast('Tối đa 15 job mỗi lần. Anh tách làm nhiều đợt nhé.'); return; }
    if (jd) { toast('JD dán tay chỉ dùng được khi gửi 1 link.'); return; }
    return submitMany(jobs);
  }
  submit(jobs.length ? jobs[0].url : raw, jd, jobs[0]);
};
$('refBtn').onclick = function () { refresh(false); if (tab === 'gaps') loadGaps(); if (tab === 'bank') loadBank(); };   // bấm Làm mới: tải lại cả tab đang mở

/* Share link từ app LinkedIn vào Hireme → xếp hàng luôn */
(function () {
  var q = new URLSearchParams(location.search), raw = [q.get('url'), q.get('text'), q.get('title')].filter(Boolean).join(' ');
  var m = raw.match(/https?:\/\/\S+/);
  if (m) { history.replaceState(null, '', location.pathname); $('link').value = m[0]; submit(m[0], ''); }
})();

$('ver').textContent = 'v' + APP_VERSION;
if (history.state && history.state.job) history.replaceState(null, '');
if (openId && !(history.state && history.state.job)) { goBack.direct = true; history.replaceState({ job: openId }, '', '#job=' + openId); }   // mở thẳng link job (tab mới): nút Danh sách về danh sách tại chỗ
render(); refresh(true); if (tab === 'gaps') ensureTab('gaps');
if (navigator.storage && navigator.storage.persist) navigator.storage.persist();   // xin trình duyệt không tự xoá dữ liệu đăng nhập
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
