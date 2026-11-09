'use strict';
// ================= storage =================
var LS = { cfg:'pos.cfg', session:'pos.session', master:'pos.master', roster:'pos.roster',
           lastyear:'pos.lastyear', queue:'pos.queue', theme:'pos.theme', avatars:'pos.avatars',
           nosack:'pos.nosack', day:function(d){return 'pos.day.'+d;} };
function load(k, def){ try { var v = JSON.parse(localStorage.getItem(k)); return v==null?def:v; } catch(e){ return def; } }
function save(k, v){ localStorage.setItem(k, JSON.stringify(v)); }
function fmt(n){ return (Number(n)||0).toLocaleString('th-TH'); }
function todayStr(){ var d=new Date(); return d.getDate()+'/'+(d.getMonth()+1)+'/'+d.getFullYear(); }
function $(id){ return document.getElementById(id); }
function showEl(id, on){ $(id).classList.toggle('hidden', !on); }
// แจ้งเตือนแบบไม่บล็อก (แทน alert ของเบราว์เซอร์ — พนักงานไม่ต้องกดตกลง)
function toast(msg){
  var t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(function(){ t.classList.remove('show'); }, 2600);
}
// ยืนยันแบบแตะซ้ำ (แทน confirm): แตะแรกเปลี่ยนข้อความปุ่ม แตะซ้ำใน 4 วิ = ยืนยัน
function arm(btn, label, fn){
  if (btn.dataset.armed){ delete btn.dataset.armed; btn.textContent = btn.dataset.orig; clearTimeout(arm._t); fn(); return; }
  btn.dataset.orig = btn.textContent; btn.dataset.armed = '1'; btn.textContent = label;
  clearTimeout(arm._t);
  arm._t = setTimeout(function(){ if (btn.dataset.armed){ delete btn.dataset.armed; btn.textContent = btn.dataset.orig; } }, 4000);
}

// URL ค่าตั้งต้น — พนักงานเปิดแอปแล้วล็อกอินได้เลย ไม่ต้องกรอกเอง (เปลี่ยนได้ในหน้าตั้งค่า)
var DEFAULT_URL = 'https://script.google.com/macros/s/AKfycbzI4QLD2rqskgPwq64jxdToU0xvg0qCXiohDIJWiwSCV2FAgUtXN_knRaIdQQTGu35n/exec';
var cfg = load(LS.cfg, { url: DEFAULT_URL });
if (!cfg.url) { cfg.url = DEFAULT_URL; save(LS.cfg, cfg); }
var session = load(LS.session, null);
var master = load(LS.master, { products:[], customers:[], roster:[] });
var roster = load(LS.roster, { employees:[], lines:[] });
var noSackPrefs = load(LS.nosack, {}); // จำต่อลูกค้าในเครื่อง: ลูกค้าที่ซื้อซองเป็นก้อน (ไม่ใช้กระสอบ)
var vehicles = load('pos.vehicles', []);  // รถจากสมุดประจำรถ TSM [{plate,name,line,lastKm}] — cache ไว้ใช้ตอน offline
var day = null;
var editKey = null, payMode = 'เงินสด', modalCust = null;
var pendingLogin = null, selectedLine = null, pinBuf = '';

// ================= theme =================
var THEMES = [
  { id:'gold',   name:'ทอง',  accent:'#B08D2E' },
  { id:'blue',   name:'ฟ้า',   accent:'#33699E' },
  { id:'purple', name:'ม่วง',  accent:'#7551A8' },
  { id:'green',  name:'เขียว', accent:'#3B7D53' },
  { id:'orange', name:'ส้ม',   accent:'#C0722A' }
];
function applyTheme(id){
  var t = THEMES.filter(function(x){ return x.id===id; })[0] || THEMES[0];
  if (t.id==='gold') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t.id;
  document.querySelector('meta[name=theme-color]').setAttribute('content', t.accent);
  save(LS.theme, t.id);
}
applyTheme(load(LS.theme, 'gold'));
function renderThemePick(){
  var cur = load(LS.theme, 'gold');
  $('themePick').innerHTML = THEMES.map(function(t){
    return '<button onclick="applyTheme(\''+t.id+'\');renderThemePick()" title="'+t.name+'"'
      +' style="width:44px;height:44px;border-radius:99px;cursor:pointer;background:'+t.accent+';'
      +'border:3px solid '+(t.id===cur?'var(--ink)':'transparent')+';outline:2px solid var(--line)"></button>';
  }).join('');
}

// ================= avatars =================
var avatars = load(LS.avatars, {});
function loadAvatars(){
  apiGet('avatars').then(function(j){
    if (j.ok){ avatars = j.avatars||{}; save(LS.avatars, avatars); }
  }).catch(function(){});  // offline ใช้ cache เดิม
}
function avatarHTML(name, cls){
  var n = String(name||'').trim();
  if (avatars[n]) return '<span class="'+cls+'" style="overflow:hidden"><img src="'+avatars[n]+'" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:99px"></span>';
  return '<span class="'+cls+'">'+(n[0]||'?')+'</span>';
}
function pickAvatar(input){
  var f = input.files && input.files[0]; input.value='';
  if (!f) return;
  $('avMsg').textContent = 'กำลังย่อรูป…';
  var img = new Image(), rd = new FileReader();
  rd.onload = function(){ img.src = rd.result; };
  img.onload = function(){
    var S = 96, c = document.createElement('canvas'); c.width = c.height = S;
    var m = Math.min(img.width, img.height); // ครอปสี่เหลี่ยมจัตุรัสกลางภาพ
    c.getContext('2d').drawImage(img, (img.width-m)/2, (img.height-m)/2, m, m, 0, 0, S, S);
    var data = c.toDataURL('image/jpeg', .72);
    $('avMsg').textContent = 'กำลังบันทึก…';
    apiPost({ action:'saveAvatar', name:session.name, img:data }).then(function(j){
      if (!j.ok) throw j.error;
      avatars[session.name] = data; save(LS.avatars, avatars);
      renderCfgAvatar(); $('avMsg').textContent = '✓ บันทึกแล้ว';
    }).catch(function(e){ $('avMsg').textContent = '✗ บันทึกไม่ได้ ('+e+')'; });
  };
  img.onerror = function(){ $('avMsg').textContent = '✗ อ่านรูปไม่ได้'; };
  rd.readAsDataURL(f);
}
function renderCfgAvatar(){
  var n = session.name;
  $('cfgAv').innerHTML = avatars[n] ? '<img src="'+avatars[n]+'" alt="" style="width:100%;height:100%;object-fit:cover">' : (n[0]||'?');
}

// ================= api =================
function apiGet(action, params){
  var q = '?action=' + encodeURIComponent(action);
  for (var k in (params||{})) q += '&' + k + '=' + encodeURIComponent(params[k]);
  return fetch(cfg.url + q).then(function(r){ return r.json(); });
}
// ms = ตัดคำขอที่เงียบเกินเวลา — คำขอที่ค้างไม่จบ (เจอจริง L7 19–22 ต.ค.) ทำให้ syncQueue คิดว่ายังส่งอยู่ตลอด คิวไม่ขยับหลายวัน
function apiPost(body, ms){
  var ac = ms && window.AbortController ? new AbortController() : null;
  if (ac) setTimeout(function(){ ac.abort(); }, ms);
  return fetch(cfg.url, { method:'POST', body: JSON.stringify(body), signal: ac ? ac.signal : undefined }).then(function(r){ return r.json(); });
}

// ================= boot =================
function boot(){
  if (!cfg.url){ showLoginStage('needCfg'); return; }
  if (session){ enterApp(); return; }
  showLoginStage('empPin'); loadRoster(); loadAvatars();
}
function showLoginStage(which){
  $('login').classList.remove('hidden'); $('app').classList.add('hidden');
  ['needCfg','empPin','chooseName','confirmLine','adminBox'].forEach(function(s){ showEl(s, s===which); });
  $('loginTag').textContent = which==='needCfg' ? 'ตั้งค่าการเชื่อมต่อครั้งแรก' : 'ระบบขายหน้ารถ';
}

// ---- first url ----
function saveFirstUrl(){
  cfg.url = $('firstUrl').value.trim(); save(LS.cfg, cfg);
  $('cfgMsg').textContent = 'กำลังเชื่อมต่อ…';
  apiGet('ping').then(function(j){
    if (!j.ok) throw 'ตอบกลับผิดปกติ';
    $('cfgMsg').textContent = '✓ เชื่อมต่อสำเร็จ';
    showLoginStage('empPin'); loadRoster();
  }).catch(function(e){ $('cfgMsg').textContent = '✗ เชื่อมต่อไม่ได้: ' + e; });
}

// ---- roster (ใช้เป็นรายชื่อสาย + รายชื่อพนักงานหน้าปิดวัน) ----
function loadRoster(){
  apiGet('roster').then(function(j){
    if (!j.ok) throw j.error;
    roster = { employees:j.employees||[], lines:j.lines||[] }; save(LS.roster, roster);
  }).catch(function(){});  // offline ใช้ cache เดิม
}

// ---- PIN-first login: ใส่ PIN อย่างเดียว ระบบหาคนให้ ----
function renderPinDots(){ var d=$('pinDots').children; for (var i=0;i<4;i++) d[i].classList.toggle('f', i<pinBuf.length); }
function buildPinPad(){
  var keys = ['1','2','3','4','5','6','7','8','9','','0','⌫'];
  $('pinKeys').innerHTML = '';
  keys.forEach(function(k){
    var b = document.createElement('button'); b.textContent = k; if (!k) b.className='blank';
    if (k) b.onclick = function(){
      if (k==='⌫') pinBuf = pinBuf.slice(0,-1);
      else if (pinBuf.length<4) pinBuf += k;
      renderPinDots();
      if (pinBuf.length===4) submitEmpPin();
    };
    $('pinKeys').appendChild(b);
  });
}
function backToPin(){ pinBuf=''; renderPinDots(); $('empErr').textContent=''; showLoginStage('empPin'); }
function submitEmpPin(name){
  $('empErr').textContent = 'กำลังตรวจสอบ…';
  var body = { action:'loginEmployee', pin:pinBuf };
  if (name) body.name = name;
  apiPost(body).then(function(j){
    if (j.choose){  // PIN ตรงหลายคน → เลือกชื่อ
      $('candList').innerHTML = j.choose.map(function(n){
        return '<button onclick="submitEmpPin(\''+n.replace(/'/g,"\\'")+'\')">'
          + avatarHTML(n,'av') + '<span class="nm">'+n+'</span></button>';
      }).join('');
      showLoginStage('chooseName'); return;
    }
    if (!j.ok){ $('empErr').textContent = j.error||'PIN ไม่ถูกต้อง'; pinBuf=''; renderPinDots(); showLoginStage('empPin'); return; }
    pendingLogin = { name:j.name, line:j.line||'', token:j.token };
    selectedLine = j.line || (roster.lines[0]||'');
    $('pinAv').innerHTML = avatars[j.name]
      ? '<img src="'+avatars[j.name]+'" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:99px">'
      : (j.name[0]||'?');
    $('pinName').textContent = j.name;
    updatePinLine();
    showLoginStage('confirmLine');
  }).catch(function(e){ $('empErr').textContent = 'เชื่อมต่อไม่ได้ ('+e+')'; pinBuf=''; renderPinDots(); showLoginStage('empPin'); });
}
function updatePinLine(){ $('pinLine').innerHTML = 'สายวันนี้ · <span class="linechip">❄ '+ (selectedLine||'—') +'</span>'; }
function changeLine(){
  if (!roster.lines.length){ toast('ยังไม่มีรายชื่อสาย — ให้แอดมินเพิ่มสายในชีต lines ก่อน'); return; }
  // แสดงรายชื่อสายทั้งหมดให้แตะเลือก (เดิมใช้วิธีวนสายถัดไป — มีสายเดียวจะเหมือนปุ่มไม่ทำงาน)
  var el = $('linePick');
  el.innerHTML = roster.lines.map(function(l){
    return '<span class="emp-tag '+(l===selectedLine?'on':'')+'" onclick="pickLine(\''+String(l).replace(/'/g,"\\'")+'\')">❄ '+l+'</span>';
  }).join('');
  el.classList.toggle('hidden');
}
function pickLine(l){ selectedLine=l; updatePinLine(); $('linePick').classList.add('hidden'); }
function startWork(){
  if (!pendingLogin) { backToPin(); return; }
  if (!selectedLine){ toast('ยังไม่มีสาย — ให้แอดมินเพิ่มสายก่อน'); return; }
  session = { role:'employee', name:pendingLogin.name, line:selectedLine, token:pendingLogin.token };
  save(LS.session, session); pinBuf=''; renderPinDots(); enterApp();
}

// ---- admin login: บัตร RFID / รหัส ----
function showAdminLogin(){ $('admErr').textContent=''; $('admPin').value=''; showLoginStage('adminBox'); setTimeout(function(){ $('admPin').focus(); }, 100); }
function doAdminLogin(){
  $('admErr').textContent = 'กำลังตรวจสอบ…';
  apiPost({ action:'loginAdmin', pin:$('admPin').value.trim() }).then(function(j){
    if (!j.ok){ $('admErr').textContent = j.error||'ไม่ถูกต้อง'; $('admPin').value=''; return; }
    session = { role:'admin', name:j.name, token:j.token }; save(LS.session, session); enterApp();
  }).catch(function(e){ $('admErr').textContent = 'เชื่อมต่อไม่ได้ ('+e+')'; });
}
function logout(btn){
  arm(btn, 'แตะอีกครั้ง เพื่อออกจากระบบ', function(){
    localStorage.removeItem(LS.session); session=null;
    pinBuf=''; renderPinDots(); pendingLogin=null; $('admPin').value='';  // ล้างสถานะ login ทั้งหมด
    boot();
  });
}

// ================= enter app =================
var NAVS = {
  employee: [['sell','🛒','ขาย'],['close','📋','ปิดวัน'],['cfg','⚙️','ตั้งค่า']],
  admin:    [['monitor','📡','มอนิเตอร์'],['history','📈','ประวัติ'],['products','📦','สินค้า'],['lines','🚚','สาย'],['cfg','⚙️','ตั้งค่า']]
};
function enterApp(){
  $('login').classList.add('hidden'); $('app').classList.remove('hidden');
  var _d = load(LS.day(todayStr()), null);
  day = _d ? Object.assign(newDay(), _d) : newDay();  // เติมฟิลด์ใหม่ให้ day เก่าครบ (backward compatible)
  // คนที่ login = ไปสายนี้วันนี้โดยอัตโนมัติ (เลือกเพิ่ม/เอาออกได้ในหน้าปิดวัน)
  if (session.role==='employee' && day.employees.indexOf(session.name)<0){
    day.employees.push(session.name); save(LS.day(day.date), day);
  }
  $('hSub').textContent = session.role==='admin' ? '· แอดมิน' : '· ' + session.line + ' · ' + session.name;
  // nav
  var navs = NAVS[session.role];
  $('nav').innerHTML = navs.map(function(n,i){
    return '<button class="'+(i===0?'on':'')+'" onclick="go(\''+n[0]+'\',this)"><span class="ic">'+n[1]+'</span>'+n[2]+'</button>';
  }).join('');
  go(navs[0][0], $('nav').children[0]);
  if (session.role==='employee') loadVehicles();  // ดึงรายการรถตั้งแต่เข้าแอป — ไม่ต้องรอเปิดหน้าปิดวัน (เคยปิดวันก่อนรายการรถโหลดเสร็จ → ไม่ได้ส่งรถ)
  renderChip(load(LS.queue,[]).length);
  loadAvatars();
  if (session.role==='employee'){ ensureMaster(); }
}
function go(id, btn){
  document.querySelectorAll('.screen').forEach(function(s){ s.classList.remove('active'); });
  $('scr-'+id).classList.add('active');
  Array.prototype.forEach.call($('nav').children, function(b){ b.classList.remove('on'); });
  if (btn) btn.classList.add('on');
  if (id==='sell'){ renderChallenge(); renderCustomers(); sendHeartbeat(); }  // sync กับเครื่องบัดดี้ทันทีที่เปิดหน้า
  if (id==='close'){ renderSummary(); loadVehicles(); loadWithdraw(); loadSackRet(); sendHeartbeat(); loadHistory(); }
  if (id==='monitor') loadMonitor();
  if (id==='history' && !hist.j) setGran(hist.gran);
  if (id==='products') loadProducts();
  if (id==='lines'){ renderLineProducts(); loadSackDeductAdmin(); }
  if (id==='cfg') renderCfg();
}

// ================= master =================
function ensureMaster(){
  if (master.products.length && master.line===session.line){ renderChallenge(); renderCustomers(); }
  refreshMaster(true);
}
function refreshMaster(silent){
  if (session.role!=='employee') return;
  apiGet('master', { line:session.line }).then(function(j){
    if (!j.ok) throw j.error;
    master = j; master.line = session.line; save(LS.master, master);
    renderChallenge(); renderCustomers();
  }).catch(function(e){ if(!silent) toast('โหลดข้อมูลไม่ได้: '+e+' (ใช้ข้อมูลเดิม)'); });
  apiGet('lastyear', { line:session.line }).then(function(j){
    if (j.ok){ save(lyKey(), j); renderChallenge(); }
  }).catch(function(){});
}

// ================= day state =================
// tomb = บิลที่ลบไปแล้ว {ชื่อลูกค้า:เวลา} — ต้องเก็บไว้ ไม่งั้น sync จะดึงบิลที่ลบแล้วกลับมาจากเครื่องบัดดี้
function newDay(){ return { date:todayStr(), entries:{}, tomb:{}, employees:[], withdraw:{}, grokk:{},
  fuel:'', gas:'', liters:'', plate:'', startKm:'', endKm:'', sackAdd:'', sackRet:'', sackCarry:0, sackDeductOn:false, sackDeduct:0, sendMethod:'โอนเข้าบัญชี' }; }
function saveDay(){ save(LS.day(day.date), day); scheduleHeartbeat(); }

// ================= sell: challenge =================
// คีย์ต้องมีสาย — เครื่องเดียวเคยล็อกอินหลายสายได้ ถ้าไม่แยกสาย ยอดปีที่แล้วของสายอื่นจะรั่วมาแสดง
function lyKey(){ return LS.lastyear+'.'+session.line+'.'+todayStr(); }
function renderChallenge(){
  var ly = load(lyKey(), null);
  var el = $('challenge'); if (!el) return;
  if (!ly || !ly.total){ el.innerHTML=''; return; }
  var now = totals().send, pct = ly.total ? Math.min(100, Math.round(now*100/ly.total)) : 0;
  // คีย์ = product id (backend เปลี่ยนจากชื่อเป็น id แล้ว) แคชเก่าอาจยังเป็นชื่อ — ทั้งคู่อ่านออกอยู่แล้ว
  var chips = Object.keys(ly.products||{}).filter(function(k){ return ly.products[k]; })
    .map(function(k){ return '<span>'+k+' '+fmt(ly.products[k])+'</span>'; }).join('');
  el.innerHTML = '<div class="challenge"><div class="eb">วันนี้เมื่อปีที่แล้ว</div>'
    + '<div class="amt">'+fmt(ly.total)+' <small>บาท · '+(ly.date||'')+'</small></div>'
    + '<div class="prods">'+chips+'</div>'
    + '<div class="bar"><i style="width:'+pct+'%"></i></div>'
    + '<div class="now"><span>วันนี้ทำได้ '+fmt(now)+'</span><span>'+pct+'% ของปีที่แล้ว'+(pct>=100?' · เยี่ยม! 🎉':' · สู้ๆ!')+'</span></div></div>';
}

// ================= sell: customer list =================
function myCustomers(){ return master.customers.slice().sort(function(a,b){ return a.order-b.order; }); }
function custByName(name){ return master.customers.filter(function(c){ return c.name===name; })[0] || null; }
function productById(id){ return master.products.filter(function(p){ return p.id===id; })[0] || null; }
// ราคา: ดีลรายลูกค้า > ราคาขั้นบันได(ตามจำนวน) > ราคากลาง
function unitPrice(cust, p, qty){
  if (cust && cust.prices && cust.prices[p.id]!=null) return cust.prices[p.id];
  if (p.tiers && p.tiers.length){ qty = qty||0;
    for (var i=0;i<p.tiers.length;i++) if (qty>=p.tiers[i].min) return p.tiers[i].price; // เรียง min มาก→น้อย
  }
  return p.price;
}

function renderCustomers(){
  var q = ($('search').value||'').trim();
  var names = myCustomers().map(function(c){ return c.name; });
  Object.keys(day.entries).forEach(function(n){ if (names.indexOf(n)<0) names.push(n); });
  var html = names.filter(function(n){ return !q || n.indexOf(q)>=0; }).map(function(n, i){
    var c = custByName(n), e = day.entries[n];
    var ord = (c && c.order && c.order < 999) ? c.order : (i+1);  // ไม่มีลำดับในชีต → ใช้ลำดับในลิสต์
    var usual = c && c.usual && c.usual.length ? '<div class="usual">'+ c.usual.map(pnameOf).join(' · ') +'</div>' : '';
    var amt = e ? (e.owed>0 ? '<span class="amt o">ค้าง '+fmt(e.owed)+'</span>' : '<span class="amt g">'+fmt(e.paid+e.paidDebt)+'</span>')
                : '';
    return '<div class="cust '+(e?'done':'')+'" onclick="openEntry(\''+n.replace(/'/g,"\\'")+'\')">'
      + '<div class="ord">'+ord+'</div><div style="flex:1"><div class="nm">'+n+'</div>'+usual+'</div>'+amt+'</div>';
  }).join('');
  $('custList').innerHTML = html || '<p class="note">ยังไม่มีลูกค้า — โหลดข้อมูลในหน้าตั้งค่า</p>';
}
function pnameOf(id){ var p = master.products.filter(function(x){return x.id===id;})[0]; return p?p.name:id; }

// ================= modal =================
function openEntry(name){
  editKey = name;
  var cust = name ? custByName(name) : null;
  var e = name ? day.entries[name] : null;
  modalCust = cust;
  $('mName').value = name||''; $('mName').readOnly = !!cust;
  var usualIds = cust ? cust.usual.slice() : master.products.map(function(p){return p.id;});
  // สินค้าที่เคยซื้อเพิ่มไว้ในบิลนี้ ให้ถือเป็นของประจำด้วย
  if (e) Object.keys(e.items).forEach(function(pid){ if (usualIds.indexOf(pid)<0) usualIds.push(pid); });
  var extraIds = master.products.map(function(p){return p.id;}).filter(function(id){ return usualIds.indexOf(id)<0; });
  $('mUsual').innerHTML = usualIds.map(function(id){ return prodRow(id, e, true); }).join('');
  $('mExtra').innerHTML = extraIds.map(function(id){ return prodRow(id, e, false); }).join('');
  $('mExtra').classList.remove('show');
  $('mAddBtn').style.display = extraIds.length ? '' : 'none';
  $('mAddBtn').textContent = '＋ เพิ่มสินค้าอื่น ('+ extraIds.map(pnameOf).join(' · ') +')';
  $('mDebt').value = (e&&e.paidDebt)?e.paidDebt:'';
  // ซองเป็นก้อน (ไม่ใช้กระสอบ): บิลนี้ถ้ามีค่าใช้ค่าบิล ไม่งั้น default จากที่จำไว้ต่อลูกค้าในเครื่อง
  $('mNoSack').checked = (e && typeof e.noSack==='boolean') ? e.noSack : !!noSackPrefs[name];
  updateNoSackRow();
  setPay(e? e.payment : 'เงินสด');  // จ่ายมาจริงคำนวณอัตโนมัติใน renderEntryTotal
  $('modal').classList.add('open');
}
// แสดงแถวเมื่อลูกค้ามีซองเป็นของประจำ หรือใส่จำนวนซองในบิลนี้ หรือเคยติ๊กไว้
// เดิมต้องใส่จำนวนซองก่อนแถวถึงโผล่ ลูกค้าที่ยังไม่เคยติ๊กจึงดูเหมือนไม่มีช่องให้ติ๊ก
function updateNoSackRow(){
  var el = $('q-ซอง'); var qty = el ? (Number(el.value)||0) : 0;
  var isUsual = !!(el && el.closest('#mUsual'));
  $('mNoSackRow').style.display = (isUsual || qty>0 || $('mNoSack').checked) ? 'flex' : 'none';
}
function prodRow(id, e, usual){
  var p = productById(id); if (!p) return '';
  var qty = e && e.items[id] ? e.items[id] : 0;
  var price = unitPrice(modalCust, p, qty||1);
  var tierTag = (p.tiers && p.tiers.length) ? ' <span class="tag">ขั้นบันได</span>' : '';
  return '<div class="prod-row"><span class="pn">'+p.name+(usual&&modalCust?' <span class="tag">ประจำ</span>':'')+tierTag
    +'<small id="pl-'+id+'">'+fmt(price)+' บาท</small></span>'
    +'<div class="qty"><button onclick="bump(\''+id+'\',-1)">−</button>'
    +'<input type="number" inputmode="numeric" min="0" id="q-'+id+'" data-pid="'+id+'" value="'+(qty||'')+'" oninput="renderEntryTotal()">'
    +'<button onclick="bump(\''+id+'\',1)">＋</button></div></div>';
}
function showExtra(){ $('mExtra').classList.add('show'); $('mAddBtn').style.display='none'; }
function closeEntry(){ $('modal').classList.remove('open'); }
function bump(id, d){ var el=$('q-'+id); el.value = Math.max(0,(Number(el.value)||0)+d)||''; renderEntryTotal(); }
function setPay(mode){ payMode=mode; Array.prototype.forEach.call($('mPay').children, function(b){ b.classList.toggle('on', b.textContent.indexOf(mode)===0); }); renderEntryTotal(); }
function entryTotal(){
  var t=0;
  document.querySelectorAll('#modal .qty input').forEach(function(el){
    var q=Number(el.value)||0; if(!q) return;
    t += q * unitPrice(modalCust, productById(el.dataset.pid), q);
  });
  return t;
}
function renderEntryTotal(){
  // อัปเดตราคาต่อหน่วยตามจำนวน (ราคาขั้นบันไดเปลี่ยนตามจำนวนที่ซื้อ)
  document.querySelectorAll('#modal .qty input').forEach(function(el){
    var q=Number(el.value)||0, p=productById(el.dataset.pid), lbl=$('pl-'+el.dataset.pid);
    if (lbl && p) lbl.textContent = fmt(unitPrice(modalCust, p, q||1)) + ' บาท';
  });
  // เงินสด = จ่ายเต็มก้อน · เครดิต = ค้างเต็มก้อน — ไม่ให้แบ่งจ่าย ช่องจ่ายมาจริงแก้ไม่ได้
  var t = entryTotal(), paid = payMode==='เงินสด' ? t : 0;
  $('mPaid').value = paid||'';
  $('mTotal').textContent = fmt(t); $('mOwed').textContent = fmt(Math.max(0, t-paid));
  updateNoSackRow();
}
function collectItems(){ var it={}; document.querySelectorAll('#modal .qty input').forEach(function(el){ var q=Number(el.value)||0; if(q>0) it[el.dataset.pid]=q; }); return it; }
function saveEntry(){
  var name = $('mName').value.trim(); if (!name){ toast('ใส่ชื่อลูกค้าก่อน'); return; }
  var items = collectItems(), total = entryTotal();
  var paid = payMode==='เงินสด' ? total : 0, paidDebt = Number($('mDebt').value)||0;
  if (!total && !paidDebt){ deleteEntry(); return; }
  // เปลี่ยนชื่อลูกค้า = ลบชื่อเดิม ต้องปัก tomb ด้วย ไม่งั้นเครื่องบัดดี้ส่งชื่อเดิมกลับมาเป็นแถวซ้ำ
  if (editKey && editKey!==name){ delete day.entries[editKey]; day.tomb[editKey]=Date.now(); }
  var noSack = $('mNoSack').checked;
  // ts = เวลาที่แก้ล่าสุด ใช้ตัดสินตอน merge กับเครื่องบัดดี้ (ใครแก้ทีหลังชนะ)
  day.entries[name] = { items:items, total:total, paid:paid, paidDebt:paidDebt, owed:Math.max(0,total-paid), payment:payMode, noSack:noSack, ts:Date.now() };
  delete day.tomb[name];
  if (noSack) noSackPrefs[name]=true; else delete noSackPrefs[name];  // จำต่อลูกค้าในเครื่อง
  save(LS.nosack, noSackPrefs);
  saveDay(); closeEntry(); renderCustomers(); renderChallenge();
}
function deleteEntry(){ if (editKey){ day.tomb[editKey]=Date.now(); delete day.entries[editKey]; saveDay(); } closeEntry(); renderCustomers(); renderChallenge(); }

// ================= close / summary =================
function totals(){
  var cash=0, debt=0, owed=0, sold={};
  if (day) Object.keys(day.entries).forEach(function(n){ var e=day.entries[n];
    cash+=e.paid; debt+=e.paidDebt; owed+=e.owed;
    Object.keys(e.items).forEach(function(pid){ sold[pid]=(sold[pid]||0)+e.items[pid]; });
  });
  var fuel=Number(day?day.fuel:0)||0, gas=Number(day?day.gas:0)||0;
  var send = cash+debt-fuel-gas;  // ยอดขาย = ฐานคอม = คอลัมน์ I — ห้ามบวกค่าหักกระสอบเข้าตัวนี้
  // ค่าหักกระสอบเพิ่ม "เงินสดที่ต้องวาง" (deposit) เท่านั้น ไม่เข้า send/คอม/คอลัมน์ I
  var deduct = (day && day.sackDeductOn) ? (Number(day.sackDeduct)||0) : 0;
  return { cash:cash, debt:debt, owed:owed, sold:sold, fuel:fuel, gas:gas,
           send:send, deduct:deduct, deposit:send+deduct };
}
function setSendMethod(m){ day.sendMethod=m; Array.prototype.forEach.call($('paySeg').children,function(b){ b.classList.toggle('on', b.textContent===m); });
  $('payHint').textContent = m==='โอนเข้าบัญชี' ? 'โอนแล้วแนบใบนำฝากมากับใบรายงาน A4' : 'ส่งเงินสดพร้อมใบรายงาน'; saveDay(); }
function setFuelGas(k, v){ day[k]=v; renderSummary(); }  // ต้นเหตุบั๊กเดิม: renderSummary เคยอ่าน input ทับ day ทำให้ค่าหายตอน reload
function renderSummary(){
  var t = totals();
  // กระสอบค้างเพิ่ม: หลอดใหญ่+หลอดเล็ก+โม่ ทุกคน · ซอง×6 เฉพาะลูกค้าที่ใช้กระสอบ (noSack = ซื้อซองเป็นก้อน ตัดซองออก)
  var sackAdd = 0;
  Object.keys(day.entries).forEach(function(n){ var e=day.entries[n];
    sackAdd += (e.items['หลอดใหญ่']||0)+(e.items['หลอดเล็ก']||0)+(e.items['โม่']||0);
    if (!e.noSack) sackAdd += (e.items['ซอง']||0)*6;
  });
  day.sackAdd = sackAdd;
  saveDay();
  // พนักงาน
  var emps = roster.employees.slice().sort(function(a,b){ return (a.line===session.line?0:1)-(b.line===session.line?0:1); });
  $('empPick').innerHTML = emps.map(function(e){
    return '<span class="emp-tag '+(day.employees.indexOf(e.name)>=0?'on':'')+'" onclick="toggleEmp(\''+e.name.replace(/'/g,"\\'")+'\')">'+e.name+(e.spare?' (สแปร์)':'')+'</span>';
  }).join('') || '<span class="note">ไม่มีรายชื่อพนักงาน</span>';
  // ตาราง เบิก/ขาย/กรอก/คืน
  var rows = '<tr><th>สินค้า</th><th>เบิก</th><th>ขาย</th><th>กรอก</th><th>คืน</th></tr>';
  master.products.forEach(function(p){
    var wd = day.withdraw[p.id]||0, s = t.sold[p.id]||0, g = Number(day.grokk[p.id])||0;
    if (!wd && !s && !g) return;
    var ret = wd - s - g;
    rows += '<tr><td>'+p.name+'</td><td>'+fmt(wd)+'</td><td>'+fmt(s)+'</td>'
      + '<td><input type="number" inputmode="numeric" value="'+(g||'')+'" style="width:44px;text-align:right;padding:3px 4px;font-size:13px" oninput="setGrokk(\''+p.id+'\',this.value)"></td>'
      + '<td'+(ret<0?' style="color:var(--red)"':'')+'>'+fmt(ret)+'</td></tr>';
  });
  $('stockTbl').innerHTML = rows;
  $('tCash').textContent=fmt(t.cash); $('tDebt').textContent=fmt(t.debt); $('tOwed').textContent=fmt(t.owed);
  $('tSend').textContent=fmt(t.send); $('tDeposit').textContent=fmt(t.deposit);
  var n = day.employees.length||1;
  $('tComm').textContent = fmt(Math.round(t.send*0.05/n))+' /คน ('+n+' คน)';
  // หักค่ากระสอบค้างส่ง — แอดมินกำหนดต่อสาย พนักงานแก้ไม่ได้ · โผล่เมื่อมีค่าหัก (>0)
  var dd = Number(day.sackDeduct)||0;
  showEl('sackDeductBox', dd>0);
  if (dd>0) $('sackDeductAmt').textContent = fmt(dd);
  var sackNet = (Number(day.sackAdd)||0)-(Number(day.sackRet)||0);
  $('sackCarry').textContent = fmt(day.sackCarry);
  $('sackNet').textContent = fmt(sackNet);
  $('sackTotal').textContent = fmt((Number(day.sackCarry)||0) + sackNet);
  $('inFuel').value=day.fuel; $('inGas').value=day.gas; $('inSackAdd').value=day.sackAdd; $('inSackRet').value=day.sackRet;
  showEl('amendBtn', !!day.closed);
  setSendMethod(day.sendMethod||'โอนเข้าบัญชี');
  renderVehicle();
}

// ================= รถวันนี้ → สมุดประจำรถ TSM =================
// รถประจำสายขึ้นให้อัตโนมัติ (ตั้งสายที่หน้าผู้ดูแลของ TSM) · สลับรถได้จาก dropdown · ส่งไป TSM พร้อมปิดวัน
function vehOf(plate){ return vehicles.filter(function(v){ return v.plate===plate; })[0]; }
function loadVehicles(){
  apiGet('vehicles').then(function(j){
    if (!j.ok) return;
    vehicles = j.data; save('pos.vehicles', vehicles);
    if ($('scr-close').classList.contains('active')) renderVehicle();
    // รถประจำสายใกล้ต่อทะเบียน/ภาษี (TSM คำนวณให้) → เด้งเตือนวันละครั้ง
    var mine = vehicles.filter(function(v){ return v.line===session.line; })[0];
    if (mine && (mine.alerts||[]).length && load('pos.vehAlertDay','')!==todayStr()){
      save('pos.vehAlertDay', todayStr());
      toast('🚚 '+mine.plate+': '+vehAlertText(mine));
    }
  }).catch(function(){});
}
function vehAlertText(v){ return (v.alerts||[]).map(function(a){ return a.text; }).join(' · '); }
function renderVehicle(){
  showEl('vehCard', vehicles.length>0);
  if (!vehicles.length) return;
  if (day.plate===undefined || day.plate===''){
    var mine = vehicles.filter(function(v){ return v.line===session.line; })[0];
    if (mine && !day.vehPicked){ day.plate = mine.plate; }
  }
  var v = vehOf(day.plate);
  if (v && !day.startKm && v.lastKm) day.startKm = v.lastKm;
  saveDay();
  $('vehSel').innerHTML = '<option value="">— ไม่บันทึกรถ —</option>' + vehicles.map(function(x){
    return '<option value="'+x.plate+'"'+(x.plate===day.plate?' selected':'')+'>'+x.plate+(x.line?' · สาย '+x.line:'')+(x.name?' · '+x.name:'')+'</option>';
  }).join('');
  $('inStartKm').value=day.startKm||''; $('inEndKm').value=day.endKm||''; $('inLiters').value=day.liters||'';
  showEl('vehFields', !!day.plate);
  $('vehAlert').textContent = v ? vehAlertText(v) : '';
  renderDist();
}
function renderDist(){
  var d = (Number(day.endKm)||0) - (Number(day.startKm)||0);
  $('vehDist').textContent = day.startKm && day.endKm ? fmt(d)+' กม.' : '–';
  $('vehDist').style.color = d<0 ? 'var(--red)' : '';
}
function setPlate(p){
  day.plate = p; day.vehPicked = true;
  var v = vehOf(p); day.startKm = v && v.lastKm ? v.lastKm : '';
  renderVehicle();
}
function setVeh(k, val){ day[k]=val; saveDay(); renderDist(); }
// คืนข้อความเตือนถ้ากรอกไม่ครบ (ไม่บล็อกถ้าเลือก "ไม่บันทึกรถ")
function vehicleProblem(){
  if (!day.plate) return '';
  if (!day.startKm || !day.endKm) return 'กรอกเลขไมล์ออกและไมล์กลับ';
  if (Number(day.endKm) < Number(day.startKm)) return 'ไมล์กลับต้องไม่น้อยกว่าไมล์ออก';
  var fuel = Number(day.fuel)||0, liters = Number(day.liters)||0;
  if (fuel>0 && !(liters>0)) return 'กรอกจำนวนลิตรน้ำมันที่เติม';
  // กันกรอกบาทลงช่องลิตร (เจอจริง: 1700 บาท → 1700 ลิตร)
  if (fuel>0 && (fuel/liters < 15 || fuel/liters > 80)) return 'น้ำมันตกลิตรละ '+fmt(Math.round(fuel/liters))+' บาท ผิดปกติ — ช่องลิตรต้องเป็นจำนวนลิตร ไม่ใช่บาท';
  return '';
}
function setGrokk(pid, v){ day.grokk[pid]=v; saveDay(); }
function toggleEmp(name){ var i=day.employees.indexOf(name); if(i>=0)day.employees.splice(i,1); else day.employees.push(name); saveDay(); renderSummary(); }
function loadWithdraw(){
  $('wdStatus').textContent='กำลังดึง…';
  apiGet('withdraw',{ line:session.line }).then(function(j){
    if (!j.ok) throw j.error;
    day.withdraw={}; Object.keys(j.items).forEach(function(nm){
      var p = master.products.filter(function(x){ return x.name===nm||x.id===nm; })[0];
      if (p) day.withdraw[p.id]=j.items[nm];
    });
    saveDay(); renderSummary(); $('wdStatus').textContent='✓ ดึงแล้ว '+Object.keys(j.items).length+' รายการ · '+new Date().toLocaleTimeString('th-TH');
  }).catch(function(e){ $('wdStatus').textContent='✗ ดึงไม่ได้ (offline?) จะลองใหม่อัตโนมัติ'; });
}
// กระสอบวันนี้: คืนที่โรงงานรับไว้ (facdata) + ค้างสะสมยกมา — ดึงอัตโนมัติ
function loadSackRet(){
  apiGet('sackret',{ line:session.line }).then(function(j){
    if (!j.ok) throw j.error;
    day.sackRet = j.total; day.sackCarry = j.carry||0;
    // ค่าหักกระสอบ = แอดมินตั้งต่อสาย (พนักงานแก้ไม่ได้) · cap ไม่เกินมูลค่ากระสอบที่ค้างจริง carry×10
    var cap = (Number(j.carry)||0)*10, dd = Math.max(0, Number(j.deduct)||0);
    day.sackDeduct = Math.min(dd, cap); day.sackDeductOn = day.sackDeduct>0;
    saveDay(); renderSummary();
  }).catch(function(){});  // offline ใช้ค่าที่ดึงไว้ล่าสุด
}
// ยอดขายย้อนหลังของสาย (รวมทุกเครื่อง) — ไว้ดูว่าวันก่อนๆ ขายอะไรไปเท่าไร จะได้เอาของขึ้นรถพอดี
function loadHistory(){
  apiGet('daylog',{ line:session.line, days:3 }).then(function(j){
    if (!j.ok) throw j.error;
    if (!j.days.length){ $('histBox').innerHTML='<p class="note">ยังไม่มีข้อมูลย้อนหลัง (เริ่มเก็บตั้งแต่วันนี้)</p>'; return; }
    var rows = '<tr><th>สินค้า</th>'+ j.days.map(function(d){ return '<th>'+d.date+'</th>'; }).join('') +'</tr>';
    master.products.forEach(function(p){
      if (!j.days.some(function(d){ return d.sold[p.id]; })) return;   // สินค้าที่ไม่ได้ขายเลย ไม่ต้องรก
      rows += '<tr><td>'+p.name+'</td>'+ j.days.map(function(d){ return '<td>'+fmt(d.sold[p.id]||0)+'</td>'; }).join('') +'</tr>';
    });
    rows += '<tr><td>ลูกค้า</td>'+ j.days.map(function(d){ return '<td>'+fmt(d.customers)+'</td>'; }).join('') +'</tr>';
    $('histBox').innerHTML = '<table class="mini">'+rows+'</table>';
  }).catch(function(){ $('histBox').innerHTML='<p class="note">ดึงไม่ได้ (ไม่มีสัญญาณ?)</p>'; });
}
// รีเฟรชเบิก+คืนกระสอบทุก 1 นาทีระหว่างเปิดหน้าปิดวัน
setInterval(function(){
  if (session && session.role==='employee' && $('scr-close').classList.contains('active')){ loadWithdraw(); loadSackRet(); }
}, 60000);

// ================= heartbeat + แชร์การขายกับเครื่องบัดดี้ =================
// ส่งรายบิลของเครื่องนี้ขึ้นไป แล้วรับก้อนที่รวมของทั้งสายกลับมา merge — สองเครื่องในสายเดียวกันจึงเห็นเหมือนกัน
var hbTimer = null;
function scheduleHeartbeat(){ if (session && session.role==='employee'){ clearTimeout(hbTimer); hbTimer=setTimeout(sendHeartbeat, 8000); } }
function sendHeartbeat(){
  if (!session || session.role!=='employee' || !navigator.onLine) return;
  var t = totals();
  apiPost({ action:'syncday', date:day.date, line:session.line, employees:day.employees,
    customers:Object.keys(day.entries).length, cash:t.cash, owed:t.owed, moneySent:t.send,
    sold:t.sold, status: day.closed ? 'closed' : 'running',
    entries:day.entries, tomb:day.tomb }).then(applySync).catch(function(){});  // offline = เก็บไว้ในเครื่อง ส่งรอบหน้า
}
// รับก้อนที่ server รวมแล้วมาผสานลงเครื่องนี้ — เทียบ ts รายลูกค้า ของที่แก้ทีหลังชนะ
function applySync(j){
  if (!j || !j.ok || !j.entries) return;
  if ($('modal').classList.contains('open')) return;  // กำลังกรอกบิลอยู่ อย่าเปลี่ยนของใต้มือ (รอบหน้าค่อยผสาน)
  var changed = false;
  Object.keys(j.entries).forEach(function(n){
    var v = j.entries[n], cur = day.entries[n];
    if ((day.tomb[n]||0) > (v.ts||0)) return;                       // เครื่องนี้ลบทีหลัง
    if (!cur || (cur.ts||0) < (v.ts||0)){ day.entries[n]=v; changed=true; }
  });
  Object.keys(j.tomb||{}).forEach(function(n){
    var ts = j.tomb[n]||0;
    if ((day.tomb[n]||0) < ts){ day.tomb[n]=ts; changed=true; }
    if (day.entries[n] && (day.entries[n].ts||0) <= ts){ delete day.entries[n]; changed=true; }
  });
  if (!changed) return;
  save(LS.day(day.date), day);   // ห้ามใช้ saveDay() — จะสั่ง heartbeat ต่อทันทีเป็นวงวน
  renderCustomers(); renderChallenge();
  if ($('scr-close').classList.contains('active')) renderSummary();
}
setInterval(sendHeartbeat, 180000); // ทุก 3 นาที (เปิดหน้าขาย/ปิดวัน หรือบันทึกบิล จะ sync ทันทีอยู่แล้ว)

// ================= submit + queue =================
function buildPayload(){
  var t = totals();
  return { action:'submit',
    date:day.date, line:session.line, employees:day.employees,
    sold:t.sold, moneySent:t.send, fuelTotal:t.fuel+t.gas, cash:t.cash, owed:t.owed, debtPaid:t.debt,
    customers:Object.keys(day.entries).length, sendMethod:day.sendMethod,
    plate:day.plate||'', startKm:day.startKm||'', endKm:day.endKm||'', fuel:t.fuel, gas:t.gas, liters:day.liters||'',
    sackAdd:Number(day.sackAdd)||0, sackRet:Number(day.sackRet)||0, sackDeduct:t.deduct };
    // ไม่ส่งรายบิลรายลูกค้า — หนี้บันทึกเป็นยอดรวมสาย/วันฝั่ง server, รายละเอียดอยู่ในใบ A4
}
function submitDay(btn){
  if (!day.employees.length){ toast('เลือกพนักงานที่ไปวันนี้ก่อน'); return; }
  if (!Object.keys(day.entries).length){ toast('ยังไม่มีรายการขาย'); return; }
  // ยังไม่เคยได้รายการรถเลย (เพิ่งเปิดแอป/เน็ตช้า) → ดึงก่อน 1 รอบ ไม่ให้ปิดวันหลุดไปโดยไม่มีรถ · กดซ้ำได้ถ้า TSM ล่ม
  if (!vehicles.length && !submitDay.vehTried){ submitDay.vehTried = true; loadVehicles(); toast('กำลังดึงรายการรถ… รอสักครู่แล้วกดปิดวันอีกครั้ง'); return; }
  var vp = vehicleProblem(); if (vp){ toast(vp); $('vehCard').scrollIntoView({behavior:'smooth', block:'center'}); return; }
  if (day.closed){ toast('ปิดวันนี้ส่งไปแล้ว — กด "แก้ไขรายงานที่ส่งแล้ว" ถ้าต้องแก้'); syncQueue(); return; }
  arm(btn, 'แตะอีกครั้ง · ยืนยันส่งเงิน '+fmt(totals().deposit)+' บาท', function(){
    var q = load(LS.queue,[]); q.push(buildPayload()); save(LS.queue,q);
    day.closed = true; save(LS.day(day.date), day);  // heartbeat หลังจากนี้ต้องไม่ทับสถานะ closed
    showEl('amendBtn', true);
    $('submitNote').textContent = 'เข้าคิวส่งแล้ว — ถ้าไม่มีสัญญาณจะส่งเองเมื่อออนไลน์';
    syncQueue();
  });
}
// ส่งแก้ไข: ปลดล็อกให้แก้ตัวเลขแล้วปิดวันใหม่ — server เขียนทับแถวเดิม (วัน+สาย) ไม่เพิ่มแถว
function amendDay(btn){
  arm(btn, 'แตะอีกครั้ง · แก้ไขรายงานที่ส่งไปแล้ว', function(){
    day.closed = false; save(LS.day(day.date), day);
    $('submitNote').textContent = 'แก้ตัวเลขแล้วกดปิดวันอีกครั้ง — ระบบจะเขียนทับรายงานเดิม';
    renderSummary();
  });
}
var syncing=false;
function syncQueue(){
  if (syncing) return Promise.resolve();
  var q = load(LS.queue,[]); renderChip(q.length);
  if (!q.length || !navigator.onLine || !cfg.url) return Promise.resolve();
  syncing=true;
  return (function next(){
    var qq = load(LS.queue,[]);
    if (!qq.length){ syncing=false; $('submitNote').textContent='✓ ส่งรายงานเข้าชีตแล้ว'; renderChip(0); return; }
    return apiPost(qq[0], 90000).then(function(j){   // ส่งซ้ำหลัง timeout ปลอดภัย: server เขียนทับตาม วัน+สาย ทั้ง solddata/หนี้/TSM
      if (!j.ok && j.fatal){  // เช่น พนักงานซ้ำสาย — ห้าม retry ให้ผู้ใช้แก้แล้วส่งใหม่
        qq.shift(); save(LS.queue,qq); renderChip(qq.length);
        syncing=false;
        day.closed = false; save(LS.day(day.date), day);  // ให้กดปิดวันใหม่ได้หลังแก้
        $('submitNote').textContent='✗ '+j.error+' — แก้รายชื่อพนักงานแล้วกดปิดวันใหม่';
        toast('ส่งรายงานไม่ผ่าน: '+j.error);
        return;
      }
      if (!j.ok) throw j.error;
      if (j.warn) toast('ส่งสำเร็จ แต่: '+j.warn);
      qq.shift(); save(LS.queue,qq); renderChip(qq.length); return next();
    }).catch(function(e){ syncing=false; $('submitNote').textContent='ยังส่งไม่สำเร็จ จะลองใหม่ ('+(e && e.name==='AbortError' ? 'รอนานเกินไป' : e)+')'; });
  })();
}
function renderChip(n){
  var c=$('syncChip');
  if (n>0){ c.textContent='⏳ รอส่ง '+n; c.className='chip wait'; }
  else if (!navigator.onLine){ c.textContent='⚡ offline'; c.className='chip'; }
  else { c.textContent='✓ พร้อม'; c.className='chip ok'; }
}
window.addEventListener('online', function(){ syncQueue(); sendHeartbeat(); });
window.addEventListener('offline', function(){ renderChip(load(LS.queue,[]).length); });
setInterval(syncQueue, 60000);

// ================= admin: monitor =================
function loadMonitor(){
  $('monStatus').textContent='กำลังโหลด…';
  apiGet('monitor').then(function(j){
    if (!j.ok) throw j.error;
    $('monTotal').textContent = fmt(j.total);
    $('monRunning').textContent = j.running+' / '+j.count;
    $('monStatus').textContent = 'อัปเดต '+ new Date().toLocaleTimeString('th-TH');
    monSold = j.sold || {}; renderSoldSum();
    $('monList').innerHTML = j.lines.sort(function(a,b){ return a.line<b.line?-1:1; })
      .map(monCard).join('') || '<p class="note">ยังไม่มีสายที่เริ่มขายวันนี้</p>';
  }).catch(function(e){ $('monStatus').textContent='โหลดไม่ได้ ('+e+')'; });
  loadLastYearAll();
}
// ยอดขายรายสินค้ารวมทุกสาย เทียบวันเดียวกันปีที่แล้ว (ปีที่แล้วนิ่งทั้งวัน → แคชไว้ ไม่ยิงซ้ำทุกนาที)
var monSold = null, lyAll = null;
function loadLastYearAll(){
  var k = LS.lastyear+'.ALL.'+todayStr();
  if (!lyAll) lyAll = load(k, null);
  if (lyAll) return renderSoldSum();
  apiGet('lastyear').then(function(j){ if (j.ok){ lyAll=j; save(k,j); renderSoldSum(); } }).catch(function(){});
}
function renderSoldSum(){
  var el = $('monSold'); if (!el || !monSold) return;
  var ly = (lyAll && lyAll.products) || {};
  var keys = Object.keys(monSold).concat(Object.keys(ly))
    .filter(function(k,i,a){ return a.indexOf(k)===i && (monSold[k] || ly[k]); })
    .sort(function(a,b){ return (monSold[b]||0)-(monSold[a]||0); });
  if (!keys.length){ el.innerHTML=''; return; }
  el.innerHTML = '<div class="card sumtab"><h2>ยอดขายรวมวันนี้ · ทุกสาย</h2>'
    + '<div class="sr hd"><span>สินค้า</span><span>วันนี้</span><span>ปีที่แล้ว</span><span>เทียบ</span></div>'
    + keys.map(function(k){
        var n = monSold[k]||0, o = ly[k]||0, d = o ? Math.round((n-o)*100/o) : null;
        return '<div class="sr"><span>'+k+'</span><span class="q">'+fmt(n)+'</span>'
          + '<span class="o">'+(o?fmt(o):'–')+'</span>'
          + '<span class="d '+(d==null?'':(d>=0?'up':'down'))+'">'+(d==null?'–':(d>0?'+':'')+d+'%')+'</span></div>';
      }).join('')
    + '<p class="note">ปีที่แล้ว = '+((lyAll&&lyAll.date)||'—')+' · ซองไม่มีคอลัมน์ในฐานข้อมูลกลาง จึงไม่มียอดปีที่แล้ว</p></div>';
}
function monCard(l){
  if (l.status==='nodata')
    return '<div class="lineitem idle"><div class="h"><div class="badge">'+l.line+'</div>'
      +'<div class="who2"><b>—</b><small>ยังไม่มีข้อมูลวันนี้</small></div>'
      +'<span class="chip"><span class="dot"></span> ยังไม่เริ่ม</span></div></div>';
  // pending = เครื่องกดปิดวันแล้ว แต่รายงานยังไม่ถึงชีตกลาง (ค้างในคิวของเครื่อง) — ให้พนักงานเปิดแอปใหม่ตอนมีเน็ต
  var unsent = l.status==='pending';
  var fresh = unsent ? 'unsent' : l.status==='closed' ? 'offline' : (l.agoMin!=null && l.agoMin<=10 ? 'synced' : 'stale');
  var stt = unsent ? 'ปิดแล้ว · ยังส่งไม่ถึง' : l.status==='closed' ? 'ปิดวันแล้ว' : (l.agoMin!=null ? l.agoMin+' นาที' : '—');
  var emps = String(l.employees||'').split(',').map(function(s){ return s.trim(); }).filter(Boolean);
  var avs = emps.length ? '<span class="avs">'+emps.slice(0,3).map(function(n){ return avatarHTML(n,'av2'); }).join('')+'</span>' : '';
  // progress ลูกค้า: มีตัวหาร (ลูกค้าประจำของสาย) → bar เต็มรูปแบบ
  var prog = '';
  if (l.customers>0 && l.custTotal>0){
    var pc = Math.min(100, Math.round(l.customers*100/l.custTotal));
    prog = '<div class="prog"><div class="pl"><span>ขายแล้ว '+l.customers+'/'+l.custTotal+' ร้าน</span><span>'+pc+'%</span></div>'
      +'<div class="bar"><i style="width:'+pc+'%"></i></div></div>';
  }
  // ยอดขายรายสินค้า: bar เทียบสัดส่วนกับตัวที่ขายมากสุด (โชว์ 4 อันดับแรก)
  var ids = Object.keys(l.sold||{}).filter(function(k){ return l.sold[k]>0; })
    .sort(function(a,b){ return l.sold[b]-l.sold[a]; }).slice(0,4);
  var mx = ids.length ? l.sold[ids[0]] : 0;
  var bars = ids.length ? '<div class="soldbars">'+ids.map(function(k){
    return '<div class="sb"><span class="n">'+k+'</span><span class="t"><i style="width:'
      +Math.max(4, Math.round(l.sold[k]*100/mx))+'%"></i></span><span class="q">'+fmt(l.sold[k])+'</span></div>';
  }).join('')+'</div>' : '';
  // "ปิดผ่านระบบเดิม" ต้องผูกกับ status closed เท่านั้น — สาย running ที่ยังไม่บันทึกลูกค้า (customers=0) ไม่ใช่การปิดวัน
  var small = prog ? '' : (l.status==='closed' ? 'ปิดผ่านระบบเดิม — ไม่มีรายละเอียด'
    : l.customers>0 ? 'ลูกค้าแล้ว '+l.customers+' ราย' : 'ยังไม่บันทึกการขายในแอป');
  return '<div class="lineitem"><div class="h"><div class="badge">'+l.line+'</div>'
    +'<div class="who2"><b>'+(l.employees||'—')+'</b>'+(small?'<small>'+small+'</small>':'')+'</div>'
    +avs
    +'<span class="chip '+(fresh==='synced'?'ok':(fresh==='stale'?'wait':(unsent?'bad':'')))+'"><span class="dot"></span> '+stt+'</span></div>'
    +prog+bars
    +'<div class="foot"><span class="'+fresh+'">'+(unsent?'⚠ รายงานค้างในเครื่อง':l.status==='closed'?'ส่งรายงานแล้ว ✓':'ค้างใหม่ '+fmt(l.owed))+'</span>'
    +'<span class="money">'+fmt(l.moneySent)+'</span></div></div>';
}
setInterval(function(){ if ($('scr-monitor').classList.contains('active')) loadMonitor(); }, 60000);

// ================= admin: ประวัติการขาย =================
// server ส่งแถวดิบ [iso, สาย, ส่งเงิน, qty...] ของช่วงที่เลือก + ปีก่อนหน้า → จัดกลุ่ม/กรองสาย/เปลี่ยนตัวชี้วัด ฝั่งนี้ทั้งหมด (ไม่ยิงซ้ำ)
var hist = { gran:'month', j:null, pick:-1 };
var TH_M = ['ม.ค.','ก.พ.','มี.ค.','เม.ย.','พ.ค.','มิ.ย.','ก.ค.','ส.ค.','ก.ย.','ต.ค.','พ.ย.','ธ.ค.'];
function p2(n){ return ('0'+n).slice(-2); }
function isoD(d){ return d.getFullYear()+'-'+p2(d.getMonth()+1)+'-'+p2(d.getDate()); }
function shiftYear(iso, n){ return (Number(iso.slice(0,4))+n)+iso.slice(4); }
function histKey(iso, g){ return g==='day' ? iso : g==='month' ? iso.slice(0,7) : iso.slice(0,4); }
function histLabel(k, g, long){
  var p = k.split('-');
  if (g==='year') return p[0];
  if (g==='month') return TH_M[p[1]-1]+' '+(long?p[0]:p[0].slice(2));
  return Number(p[2])+'/'+Number(p[1])+(long?'/'+p[0]:'');
}
// คีย์ครบทุกช่วง (วัน/เดือน/ปีที่ไม่มีขายก็ต้องโผล่เป็น 0 ไม่งั้นกราฟหลอกตา)
function histBuckets(f, t, g){
  var out = [], d = new Date(f.slice(0,4), f.slice(5,7)-1, g==='day'?f.slice(8):1), end = histKey(t, g);
  for (var k = histKey(isoD(d), g); k <= end; k = histKey(isoD(d), g)){
    out.push(k);
    if (g==='day') d.setDate(d.getDate()+1); else if (g==='month') d.setMonth(d.getMonth()+1); else d.setFullYear(d.getFullYear()+1);
  }
  return out;
}
function setGran(g){
  hist.gran = g;
  Array.prototype.forEach.call($('hGran').children, function(b,i){ b.classList.toggle('on', ['day','month','year'][i]===g); });
  var t = new Date(), f = g==='day' ? new Date(t.getFullYear(), t.getMonth(), 1)
        : g==='month' ? new Date(t.getFullYear(), 0, 1) : new Date(t.getFullYear()-4, 0, 1);
  $('hFrom').value = isoD(f); $('hTo').value = isoD(t);
  loadHist();
}
function loadHist(){
  var f = $('hFrom').value, t = $('hTo').value;
  if (!f || !t || f > t) return toast('เลือกช่วงวันที่ให้ถูกต้อง');
  $('hStatus').textContent = 'กำลังโหลด…';
  apiGet('history', { from: shiftYear(f,-1), to: t }).then(function(j){
    if (!j.ok) throw j.error;
    hist.j = j; hist.from = f; hist.to = t; hist.pick = -1;
    var lines = j.rows.map(function(r){ return r[1]; }).filter(function(x,i,a){ return a.indexOf(x)===i; })
      .sort(function(a,b){ return a.localeCompare(b, undefined, {numeric:true}); });
    var ln = $('hLine').value, mt = $('hMetric').value;
    $('hLine').innerHTML = '<option value="">ทุกสาย</option>' + lines.map(function(l){ return '<option>'+l+'</option>'; }).join('');
    $('hMetric').innerHTML = '<option value="money">ยอดส่งเงิน (บาท)</option>' + j.products.map(function(p){ return '<option value="'+p+'">'+p+' (หน่วย)</option>'; }).join('');
    if (lines.indexOf(ln)>=0) $('hLine').value = ln;
    if (mt==='money' || j.products.indexOf(mt)>=0) $('hMetric').value = mt;
    $('hStatus').textContent = j.rows.length ? '' : 'ไม่มีข้อมูลในช่วงนี้';
    showEl('hBody', true); renderHist();
  }).catch(function(e){ $('hStatus').textContent = 'โหลดไม่ได้ ('+e+')'; });
}
// คำนวณล้วน (ไม่แตะ DOM) — แยกไว้ให้ทดสอบได้
function histCalc(j, f, t, g, line, metric){
  var vi = metric==='money' ? 2 : 3 + j.products.indexOf(metric);
  var lf = shiftYear(f,-1), lt = shiftYear(t,-1);
  var cur = {}, ly = {}, byLine = {}, lyLine = {}, prod = {}, prodLy = {}, days = {};
  j.rows.forEach(function(r){
    var inCur = r[0]>=f && r[0]<=t, inLy = r[0]>=lf && r[0]<=lt, v = r[vi]||0;
    if (inCur) byLine[r[1]] = (byLine[r[1]]||0) + v;
    if (inLy) lyLine[r[1]] = (lyLine[r[1]]||0) + v;
    if (line && r[1]!==line) return;
    j.products.forEach(function(p, i){
      if (inCur) prod[p] = (prod[p]||0) + (r[3+i]||0);
      if (inLy) prodLy[p] = (prodLy[p]||0) + (r[3+i]||0);
    });
    if (inCur){ var k = histKey(r[0], g); cur[k] = (cur[k]||0) + v; days[r[0]] = 1; }
    if (inLy){ var k2 = histKey(shiftYear(r[0],1), g); ly[k2] = (ly[k2]||0) + v; }
  });
  var keys = histBuckets(f, t, g);
  var sum = function(o){ return Object.keys(o).reduce(function(s,k){ return s+o[k]; }, 0); };
  var total = sum(cur), lyTotal = sum(ly), nd = Object.keys(days).length;
  return { keys:keys, cur:cur, ly:ly, byLine:byLine, lyLine:lyLine, prod:prod, prodLy:prodLy,
           total:total, lyTotal:lyTotal, avg: nd ? Math.round(total/nd) : 0 };
}
function pct(n, o){ return o ? Math.round((n-o)*100/o) : null; }
function pctHTML(d){ return d==null ? '<span>–</span>' : '<span class="'+(d>=0?'up':'down')+'">'+(d>0?'+':'')+d+'%</span>'; }
function shortNum(n){ return n>=1e6 ? (n/1e6).toFixed(n>=1e7?0:1)+'M' : n>=1e3 ? Math.round(n/1e3)+'k' : String(Math.round(n)); }
function fmtR(n){ return fmt(Math.round(n||0)); }  // ส่งเงินในฐานกลางมีเศษสตางค์
function renderHist(){
  var j = hist.j; if (!j) return;
  var g = hist.gran, line = $('hLine').value, metric = $('hMetric').value;
  var c = hist.c = histCalc(j, hist.from, hist.to, g, line, metric);
  var d = pct(c.total, c.lyTotal);
  $('hTotal').textContent = fmtR(c.total);
  $('hDelta').innerHTML = d==null ? '–' : (d>0?'+':'')+d+'%';
  $('hDelta').className = 'v ' + (d==null ? '' : d>=0 ? 'up' : 'down');
  $('hAvg').textContent = fmtR(c.avg);
  $('hChartTitle').textContent = (metric==='money' ? 'ยอดส่งเงิน' : metric) + ' · ' + (line || 'ทุกสาย');
  hist.pick = Math.min(hist.pick, c.keys.length-1);
  drawHistChart(); renderHistPick(); $('hChart').scrollLeft = 1e9;  // เปิดมาเห็นช่วงล่าสุดก่อน
  // เปรียบเทียบรายสาย (ใช้ตัวชี้วัดเดียวกัน ทุกสายเสมอ — สายที่เลือกไว้ไฮไลต์)
  var ls = Object.keys(c.byLine).sort(function(a,b){ return c.byLine[b]-c.byLine[a]; });
  var mx = ls.length ? c.byLine[ls[0]] : 0;
  $('hLines').innerHTML = ls.map(function(l){
    var v = c.byLine[l];
    return '<div class="hl '+(line ? (l===line?'sel':'dim') : '')+'" onclick="pickHistLine(\''+l+'\')"><b>'+l+'</b>'
      + '<span class="t"><i style="width:'+(mx?Math.max(3,Math.round(v*100/mx)):0)+'%"></i></span>'
      + '<span class="q">'+fmtR(v)+'</span><span class="d">'+pctHTML(pct(v, c.lyLine[l]||0))+'</span></div>';
  }).join('') || '<p class="note">ไม่มีข้อมูล</p>';
  // รายสินค้า (ตามสายที่กรอง)
  $('hProds').innerHTML = '<div class="sr hd"><span>สินค้า</span><span>ช่วงนี้</span><span>ปีที่แล้ว</span><span>เทียบ</span></div>'
    + j.products.filter(function(p){ return c.prod[p] || c.prodLy[p]; }).map(function(p){
        return '<div class="sr"><span>'+p+'</span><span class="q">'+fmtR(c.prod[p]||0)+'</span><span class="o">'
          + (c.prodLy[p] ? fmtR(c.prodLy[p]) : '–')+'</span><span class="d">'+pctHTML(pct(c.prod[p]||0, c.prodLy[p]||0))+'</span></div>';
      }).join('')
    + '<p class="note">ซองไม่มีคอลัมน์ในฐานข้อมูลกลาง · ข้อมูลเก่าคอลัมน์น้ำถังคือ "น้ำถ้วย"</p>';
  // ตารางรายละเอียด (ล่าสุดก่อน)
  $('hTable').innerHTML = '<tr><th>ช่วง</th><th>ช่วงนี้</th><th>ปีที่แล้ว</th><th>เทียบ</th></tr>'
    + c.keys.slice().reverse().map(function(k){
        return '<tr><td>'+histLabel(k, g, true)+'</td><td>'+fmtR(c.cur[k]||0)+'</td><td>'+(c.ly[k]?fmtR(c.ly[k]):'–')+'</td><td>'+pctHTML(pct(c.cur[k]||0, c.ly[k]||0))+'</td></tr>';
      }).join('');
}
function pickHistLine(l){ $('hLine').value = $('hLine').value===l ? '' : l; renderHist(); }
// กราฟแท่ง SVG + เส้นประปีที่แล้ว — แท่งไม่ต่ำกว่า 8px ถ้าเกินจอให้เลื่อนแนวนอน (ดูรายวันทั้งปีได้)
function drawHistChart(){
  var c = hist.c, el = $('hChart'), n = c.keys.length;
  var H = 190, L = 40, B = 22, T = 8, avail = Math.max(240, el.clientWidth - L - 4);
  var bw = Math.max(8, Math.floor(avail / n)), W = L + bw*n + 4;
  var vals = c.keys.map(function(k){ return c.cur[k]||0; }), lys = c.keys.map(function(k){ return c.ly[k]; });
  var mx = Math.max.apply(null, vals.concat(lys.map(function(v){ return v||0; }), [1]));
  var y = function(v){ return T + (H-T-B) * (1 - v/mx); };
  var s = '<svg width="'+W+'" height="'+H+'">';
  [0, .5, 1].forEach(function(f){ var yy = y(mx*f);
    s += '<line class="grid" x1="'+L+'" x2="'+W+'" y1="'+yy+'" y2="'+yy+'"/><text x="'+(L-5)+'" y="'+(yy+3)+'" text-anchor="end">'+shortNum(mx*f)+'</text>'; });
  var gap = Math.max(1, Math.round(bw*0.18)), step = Math.ceil(38 / bw), pts = [];
  vals.forEach(function(v, i){
    var x = L + i*bw;
    s += '<rect class="bar'+(i===hist.pick?' sel':'')+'" x="'+(x+gap)+'" y="'+y(v)+'" width="'+(bw-2*gap)+'" height="'+(H-B-y(v))+'" rx="2" onclick="pickHist('+i+')"/>';
    if (i % step === 0) s += '<text x="'+(x+bw/2)+'" y="'+(H-7)+'" text-anchor="middle">'+histLabel(c.keys[i], hist.gran)+'</text>';
    if (lys[i] != null) pts.push((x+bw/2)+','+y(lys[i]));
  });
  if (pts.length > 1) s += '<polyline class="ly" points="'+pts.join(' ')+'"/>';
  else if (pts.length) s += '<circle cx="'+pts[0].split(',')[0]+'" cy="'+pts[0].split(',')[1]+'" r="3" fill="var(--frost)"/>';
  el.innerHTML = s + '</svg>';
}
addEventListener('resize', function(){ if (hist.c && $('scr-history').classList.contains('active')) drawHistChart(); });  // หมุนจอแล้วกราฟพอดีจอใหม่
function pickHist(i){ hist.pick = hist.pick===i ? -1 : i; drawHistChart(); renderHistPick(); }
function renderHistPick(){
  var c = hist.c, k = c.keys[hist.pick];
  if (!k){ $('hPick').textContent = 'แตะแท่งกราฟเพื่อดูตัวเลข'; return; }
  var v = c.cur[k]||0, o = c.ly[k]||0;
  $('hPick').innerHTML = '<b>'+histLabel(k, hist.gran, true)+'</b> · '+fmtR(v)+' · ปีที่แล้ว '+(o?fmtR(o):'–')+' '+pctHTML(pct(v,o));
}

// ================= admin: add line =================
var lineProdSel = {};
function renderLineProducts(){
  var prods = master.products.length ? master.products : [
    {id:'หลอดใหญ่',name:'หลอดใหญ่'},{id:'หลอดเล็ก',name:'หลอดเล็ก'},{id:'โม่',name:'น้ำแข็งโม่'},
    {id:'ลูก',name:'น้ำแข็งลูก'},{id:'น้ำโหล',name:'น้ำโหล'},{id:'น้ำถ้วย',name:'น้ำถ้วย'},{id:'ซอง',name:'น้ำแข็งซอง'}];
  $('lnProds').innerHTML = prods.map(function(p){
    return '<span class="emp-tag '+(lineProdSel[p.id]?'on':'')+'" onclick="toggleLineProd(\''+p.id+'\')">'+p.name+'</span>';
  }).join('');
}
function toggleLineProd(id){ lineProdSel[id]=!lineProdSel[id]; renderLineProducts(); }
// หักค่ากระสอบรายสาย (แอดมิน) — พนักงานแก้ไม่ได้ · หักไม่เกินมูลค่ากระสอบที่ค้างจริง (cap ฝั่งพนักงาน)
function loadSackDeductAdmin(){
  $('sackDeductAdmin').innerHTML = '<p class="note">กำลังโหลด…</p>';
  apiGet('sackdeducts').then(function(j){
    if (!j.ok) throw j.error;
    var lines = roster.lines||[];
    if (!lines.length){ $('sackDeductAdmin').innerHTML='<p class="note">ยังไม่มีสาย — เพิ่มสายด้านบนก่อน</p>'; return; }
    $('sackDeductAdmin').innerHTML = lines.map(function(l){
      var v = (j.deducts||{})[l]||0, safe=String(l).replace(/'/g,"\\'");
      return '<div class="row" style="align-items:center;margin-bottom:8px">'
        +'<label style="margin:0;flex:0 0 56px">❄ '+l+'</label>'
        +'<input type="number" min="0" inputmode="numeric" id="sd-'+l+'" value="'+(v||'')+'" placeholder="0 (ไม่หัก)" style="flex:1">'
        +'<button class="emp-tag" style="margin:0" onclick="saveSackDeductAdmin(\''+safe+'\')">บันทึก</button></div>';
    }).join('');
    $('sdMsg').textContent='';
  }).catch(function(e){ $('sackDeductAdmin').innerHTML='<p class="warn">โหลดไม่ได้ ('+e+')</p>'; });
}
function saveSackDeductAdmin(line){
  var amt = Number($('sd-'+line).value)||0;
  $('sdMsg').textContent='กำลังบันทึกสาย '+line+'…';
  apiPost({ action:'saveSackDeduct', line:line, amount:amt }).then(function(j){
    if (!j.ok) throw j.error;
    $('sdMsg').textContent = amt>0 ? ('✓ สาย '+line+' หัก '+fmt(amt)+' บาท/วัน') : ('✓ สาย '+line+' ยกเลิกการหักแล้ว');
  }).catch(function(e){ $('sdMsg').textContent='✗ '+e; });
}
function doAddLine(){
  var code=$('lnCode').value.trim(); if (!code){ toast('ใส่รหัสสาย'); return; }
  var prods = Object.keys(lineProdSel).filter(function(k){ return lineProdSel[k]; });
  $('lnMsg').textContent='กำลังสร้าง…';
  apiPost({ action:'addLine', line:code, zone:$('lnZone').value.trim(),
    employees:$('lnEmps').value.split(',').map(function(s){return s.trim();}).filter(Boolean), products:prods
  }).then(function(j){
    if (!j.ok) throw j.error;
    $('lnMsg').textContent='✓ สร้างสาย '+code+' แล้ว'; $('lnCode').value=''; $('lnZone').value=''; $('lnEmps').value=''; lineProdSel={}; renderLineProducts();
  }).catch(function(e){ $('lnMsg').textContent='✗ '+e; });
}

// ================= admin: จัดการสินค้า =================
var allProds = [], editingProdId = null;
function loadProducts(){
  $('prodList').innerHTML = '<p class="note">กำลังโหลด…</p>';
  apiGet('allproducts').then(function(j){
    if (!j.ok) throw j.error;
    allProds = j.products; renderProducts();
  }).catch(function(e){ $('prodList').innerHTML = '<p class="warn">โหลดไม่ได้ ('+e+')</p>'; });
}
function renderProducts(){
  $('prodList').innerHTML = allProds.map(function(p){
    var priceTxt = p.tiers ? ('ขั้นบันได '+p.tiers) : (fmt(p.price)+' บาท');
    return '<div class="cust" style="cursor:default">'
      + '<div style="flex:1"><div class="nm">'+p.name+(p.active?'':' <span style="color:var(--muted)">(ปิด)</span>')+'</div>'
      + '<div class="usual">'+priceTxt+(p.col?(' · คอลัมน์ '+p.col):'')+'</div></div>'
      + '<button class="emp-tag" onclick="editProduct(\''+p.id.replace(/'/g,"\\'")+'\')">แก้ไข</button>'
      + '<button class="emp-tag" style="color:var(--red)" onclick="doDeleteProduct(\''+p.id.replace(/'/g,"\\'")+'\',this)">ลบ</button></div>';
  }).join('') || '<p class="note">ยังไม่มีสินค้า</p>';
}
function editProduct(id){
  var p = allProds.filter(function(x){return x.id===id;})[0]; if(!p) return;
  editingProdId = id;
  $('pFormTitle').textContent = 'แก้ไข: '+p.name;
  $('pId').value=p.id; $('pName').value=p.name; $('pPrice').value=p.price; $('pCol').value=p.col; $('pTiers').value=p.tiers||'';
  $('pMsg').textContent=''; window.scrollTo(0,0);
}
function clearProdForm(){
  editingProdId=null; $('pFormTitle').textContent='เพิ่มสินค้าใหม่';
  ['pId','pName','pPrice','pCol','pTiers'].forEach(function(i){ $(i).value=''; }); $('pMsg').textContent='';
}
function doSaveProduct(){
  var id=$('pId').value.trim(); if(!id){ toast('ใส่รหัสสินค้า'); return; }
  $('pMsg').textContent='กำลังบันทึก…';
  apiPost({ action:'saveProduct', id:id, origId:editingProdId, name:$('pName').value.trim(),
    price:Number($('pPrice').value)||0, col:$('pCol').value.trim(), tiers:$('pTiers').value.trim() })
  .then(function(j){ if(!j.ok) throw j.error; $('pMsg').textContent='✓ บันทึกแล้ว'; clearProdForm(); loadProducts(); refreshMaster(true); })
  .catch(function(e){ $('pMsg').textContent='✗ '+e; });
}
function doDeleteProduct(id, btn){
  arm(btn, 'แตะอีกครั้ง ยืนยันลบ', function(){
    apiPost({ action:'deleteProduct', id:id }).then(function(j){ if(!j.ok) throw j.error; loadProducts(); refreshMaster(true); })
    .catch(function(e){ toast('ลบไม่ได้: '+e); });
  });
}

// ================= settings =================
function renderCfg(){
  $('cfgUser').textContent=session.name; $('cfgRole').textContent = session.role==='admin'?'แอดมิน':'พนักงาน';
  showEl('cfgLineWrap', session.role==='employee'); if (session.role==='employee') $('cfgLine').textContent=session.line;
  $('cfgTarget').textContent = (master.target==='prod'?'ฐานจริง (1zd1)':'ฐานทดสอบ');
  $('cfgDate').textContent=todayStr(); $('cfgCount').textContent=day?Object.keys(day.entries).length:0;
  renderThemePick(); renderCfgAvatar();
}
// ล้างแล้วต้องส่ง tombstone ขึ้นไปด้วย ไม่งั้น sync จะดึงบิลกลับมาจากเครื่องบัดดี้ทันที
// → ผลคือล้างทั้งสาย (ทั้ง 2 เครื่อง) ปุ่มจึงต้องบอกให้ชัด · ยังไม่แตะรายงานที่ส่งเข้าชีตแล้ว
function clearDay(btn){
  arm(btn, 'แตะอีกครั้ง ยืนยันล้าง (ทั้งสาย ทุกเครื่อง)', function(){
    var t = Date.now(), tomb = {};
    Object.keys(day.entries).forEach(function(n){ tomb[n]=t; });
    day=newDay(); day.tomb=tomb; saveDay(); sendHeartbeat();
    toast('ล้างข้อมูลขายวันนี้ของสายแล้ว — รายงานที่ส่งเข้าชีตไปแล้วไม่กระทบ');
    go('sell',$('nav').children[0]);
  });
}

// ================= พิมพ์ A4 (Android-safe: หน้าเอกสารแยก) =================
function reportHTML(){
  var t=totals(), n=day.employees.length||1;
  var ly = load(lyKey(), null);
  var lyRows = (ly && ly.total)
    ? '<tr><td>วันนี้เมื่อปีที่แล้ว ('+(ly.date||'')+')</td><td>'+fmt(ly.total)+'</td></tr>'
      + '<tr><td>เทียบปีที่แล้ว</td><td>'+Math.round(t.send*100/ly.total)+'%</td></tr>'
    : '';
  var sackNet = (Number(day.sackAdd)||0)-(Number(day.sackRet)||0), sackCarry = Number(day.sackCarry)||0;
  var stock = master.products.map(function(p){ var wd=day.withdraw[p.id]||0, s=t.sold[p.id]||0, g=Number(day.grokk[p.id])||0;
    if(!wd&&!s&&!g) return ''; return '<tr><td>'+p.name+'</td><td>'+fmt(wd)+'</td><td>'+fmt(s)+'</td><td>'+fmt(g)+'</td><td>'+fmt(wd-s-g)+'</td></tr>'; }).join('');
  var credit = Object.keys(day.entries).filter(function(k){return day.entries[k].owed>0;})
    .map(function(k){ return '<tr><td>'+k+'</td><td>'+fmt(day.entries[k].owed)+'</td></tr>'; }).join('') || '<tr><td colspan="2">— ไม่มี —</td></tr>';
  var detail = Object.keys(day.entries).map(function(k){ var e=day.entries[k];
    var items = master.products.filter(function(p){return e.items[p.id];}).map(function(p){return p.name+'×'+e.items[p.id]+((p.id==='ซอง'&&e.noSack)?' (ก้อน)':'');}).join(', ');
    return '<tr><td>'+k+'</td><td style="text-align:left">'+items+'</td><td>'+fmt(e.total)+'</td><td>'+fmt(e.paid)+'</td><td>'+fmt(e.paidDebt)+'</td><td>'+fmt(e.owed)+'</td><td>'+(e.payment||'')+'</td></tr>';
  }).join('') || '<tr><td colspan="7">— ไม่มี —</td></tr>';
  return '<h1>รายงานขายประจำวัน — สาย '+session.line+'</h1>'
    + '<div class="sub">วันที่ '+day.date+' · พนักงาน: '+(day.employees.join(', ')||'-')+' · ส่งเงินโดย: '+(day.sendMethod||'-')+'</div>'
    + '<div class="cols"><div>'
    + '<table><tr><th>สินค้า</th><th>เบิก</th><th>ขาย</th><th>กรอก</th><th>คืน</th></tr>'+stock+'</table>'
    + '<table><tr><th colspan="2">ลูกค้าค้างจ่ายวันนี้</th></tr>'+credit+'</table></div><div>'
    + '<table><tr><td>ลูกค้าจ่าย</td><td>'+fmt(t.cash)+'</td></tr><tr><td>เก็บหนี้เก่า</td><td>'+fmt(t.debt)+'</td></tr>'
    + '<tr><td>ค้างใหม่วันนี้</td><td>'+fmt(t.owed)+'</td></tr><tr><td>ค่าน้ำมัน+แก๊ส</td><td>'+fmt(t.fuel+t.gas)+'</td></tr>'
    + '<tr><td>ส่งเงิน (ยอดขาย)</td><td>'+fmt(t.send)+'</td></tr>'
    + (t.deduct ? '<tr><td>หักค่ากระสอบค้างส่ง</td><td>'+fmt(t.deduct)+'</td></tr>' : '')
    + '<tr><th>เงินสดที่ต้องส่ง</th><th>'+fmt(t.deposit)+'</th></tr>'+lyRows
    + '<tr><td>คอมมิชชั่น 5% ÷ '+n+' คน</td><td>'+fmt(Math.round(t.send*0.05/n))+' /คน</td></tr></table>'
    + '<table><tr><th colspan="2">กระสอบ</th></tr><tr><td>ค้างยกมา</td><td>'+fmt(sackCarry)+'</td></tr>'
    + '<tr><td>ค้างเพิ่มวันนี้</td><td>'+fmt(day.sackAdd)+'</td></tr>'
    + '<tr><td>คืนวันนี้</td><td>'+fmt(day.sackRet)+'</td></tr><tr><td>ค้างสุทธิวันนี้</td><td>'+fmt(sackNet)+'</td></tr>'
    + '<tr><th>ค้างสะสมรวม</th><th>'+fmt(sackCarry+sackNet)+'</th></tr></table>'
    + '</div></div>'
    + '<table><tr><th colspan="7">รายละเอียดการซื้อรายลูกค้า</th></tr>'
    + '<tr><th>ลูกค้า</th><th>รายการ</th><th>ยอด</th><th>จ่าย</th><th>ชำระหนี้เก่า</th><th>ค้าง</th><th>การจ่าย</th></tr>'+detail+'</table>'
    + '<div class="sub" style="margin-top:6px">'+(day.sendMethod==='โอนเข้าบัญชี'?'* แนบใบนำฝากธนาคารมากับรายงานนี้':'')+'</div>'
    + '<div class="sign"><div>ลงชื่อพนักงานขาย</div><div>ลงชื่อพนักงานโรงกระสอบ<br>(ยืนยันจำนวนกระสอบคืน)</div><div>ผู้รับเงิน</div></div>';
}
// กลไกพิมพ์เวอร์ชัน 31 กค. — เปิดหน้าเอกสารแยก (popup ก่อน, iframe fallback ถ้าโดนบล็อก)
// เนื้อรายงานใช้ reportHTML() ปัจจุบัน (มีหักค่ากระสอบ + ป้าย (ก้อน) ครบ)
var PRINT_CSS = '@page{size:A4;margin:8mm}*{font-family:\'Sarabun\',\'Leelawadee UI\',sans-serif}body{color:#000;font-size:10px}'
    + 'h1{font-size:15px;margin:0}.sub{color:#444;margin-bottom:5px;font-size:10px}table{width:100%;border-collapse:collapse;margin-bottom:5px}'
    + 'th,td{border:1px solid #999;padding:1px 4px;text-align:right;line-height:1.25}th:first-child,td:first-child{text-align:left}'
    + '.cols{display:flex;gap:12px}.cols>div{flex:1}.sign{display:flex;gap:24px;margin-top:14px}'
    + '.sign div{flex:1;border-top:1px dotted #000;text-align:center;padding-top:4px;font-size:11px}.pbtn{margin:8px 0}'
    // อ่านบนจอเท่านั้น — กระดาษที่พิมพ์ออกมาคุมด้วย @page + @media print เหมือนเดิมทุกตัว ห้ามย้ายกฎพวกนี้ออกนอก screen
    + '@media screen{body{font-size:14px;margin:0;padding:10px 12px 40px}table{font-size:13px}th,td{padding:5px 6px}'
    + 'h1{font-size:19px}.sub{font-size:13px}.cols{display:block}'   // จอแคบวางสองคอลัมน์ซ้อนกัน (พิมพ์ยังเป็น flex)
    + '.pbtn{position:sticky;top:0;z-index:2;width:100%;padding:15px;font-size:17px;font-weight:700;'
    + 'color:#fff;background:#B08D2E;border:0;border-radius:12px;margin:0 0 12px}}'
    + '@media print{.pbtn{display:none}body{font-size:9.5px}}';
function printDoc(){
  return '<!DOCTYPE html><html lang="th"><head><meta charset="utf-8">'
    // 🔴 ขาดบรรทัดนี้ = มือถือเรนเดอร์หน้าที่ความกว้างสมมติ 980px แล้วย่อทั้งหน้าลงพอดีจอ
    //    ตัวหนังสือ 10px เหลือ ~4px ปุ่มพิมพ์ก็จิ๋วตาม (อาการที่พนักงานแจ้ง 4 ส.ค. 2026)
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<title>รายงานขาย '+session.line+' '+day.date+'</title>'
    + '<style>' + PRINT_CSS + '</style></head><body>'
    + '<button class="pbtn" onclick="window.print()">🖨 พิมพ์ / บันทึกเป็น PDF</button>'
    + reportHTML() + '</body></html>';
}
var IS_IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);
function printReport(){
  // iPhone: หลังอัปเดต iOS (แจ้ง 18 ต.ค. 2026) popup about:blank ไม่พาไปหน้าพิมพ์ → พิมพ์จากหน้าแอปเองด้วย
  // stylesheet media=print ที่ซ่อนทุกอย่างยกเว้น #printArea · Android ไม่แตะ (ยังใช้ popup แบบ 31 กค. ข้างล่าง)
  if (IS_IOS){
    var a = $('printArea');
    if (!a){
      a = document.createElement('div'); a.id = 'printArea'; a.hidden = true; document.body.appendChild(a);
      var s = document.createElement('style'); s.media = 'print';
      s.textContent = 'html,body{height:auto!important;overflow:visible!important;background:#fff!important}'
        + 'body>*:not(#printArea){display:none!important}#printArea{display:block}' + PRINT_CSS;
      document.head.appendChild(s);
    }
    a.innerHTML = reportHTML();
    window.print();
    return;
  }
  var w = window.open('', '_blank');
  if (w){ w.document.open(); w.document.write(printDoc()); w.document.close(); }
  else {
    // popup ถูกบล็อก → fallback ในหน้าเดิม (บาง Android)
    var f = document.createElement('iframe'); f.style.position='fixed'; f.style.right='0'; f.style.bottom='0';
    f.style.width='0'; f.style.height='0'; f.style.border='0'; document.body.appendChild(f);
    f.contentDocument.open(); f.contentDocument.write(printDoc()); f.contentDocument.close();
    setTimeout(function(){ f.contentWindow.focus(); f.contentWindow.print(); }, 400);
  }
}

// ================= service worker + start =================
// ตัวเลขทุกช่องห้ามติดลบ (capture ก่อน handler อื่นเห็นค่า)
document.addEventListener('input', function(e){
  var t = e.target;
  if (t && t.type==='number' && t.value!=='' && Number(t.value)<0) t.value = 0;
}, true);
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js');
  // มี controller อยู่แล้ว = เคยโหลดผ่าน SW → controllerchange ครั้งถัดไป = SW ใหม่หลัง deploy → reload ให้ได้โค้ดใหม่ทันที (data อยู่ใน localStorage ไม่หาย)
  if (navigator.serviceWorker.controller)
    navigator.serviceWorker.addEventListener('controllerchange', function(){ location.reload(); });
}
boot();
buildPinPad();
$('admPin').addEventListener('keydown', function(e){ if (e.key==='Enter') doAdminLogin(); }); // เครื่องอ่าน RFID พิมพ์รหัส+Enter
syncQueue();
