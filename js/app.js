(function(){
'use strict';

function __init__(){
// ════════════════════════════════════════════════
// DATA
// ════════════════════════════════════════════════
// ════════════════════════════════════════════════
// ★ 安全 helper（XSS 防護 + 權限驗證）
// ════════════════════════════════════════════════
// ★ C2：DEBUG 模式判斷（localhost 或加上 ?debug=1 才開啟 console.log）
const DEBUG = (location.hostname==='localhost'||location.hostname==='127.0.0.1'||location.search.includes('debug=1'));
if(!DEBUG){
  // 生產環境：保留 warn/error，靜音 log（避免敏感資料外洩）
  const _origLog=console.log;
  console.log=()=>{};
  window._enableLog=()=>{console.log=_origLog;console.log('[DEBUG] log 已啟用');};
}
window.DEBUG=DEBUG;

// ★ 大螢幕展示模式：?display=1&room=xxx — 此視窗只顯示大電視畫面，跳過登入
// 資料完全由監考分頁透過 BroadcastChannel 送來（或跨裝置時由 Firebase liveScreen 輪詢）
if(new URLSearchParams(location.search).get('display')==='1'){
  const _bootDisplay=()=>{
    const ls=document.getElementById('login-screen'); if(ls)ls.classList.add('gone');
    if(typeof window._initDisplayMode==='function')window._initDisplayMode();
  };
  // 延遲到 init 結束、所有函式都掛上 window 後再啟動
  setTimeout(_bootDisplay,0);
}

// XSS 防護：所有使用者輸入插入 innerHTML 前都應該 escape
function escHtml(s){
  if(s==null)return '';
  return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
window.escHtml=escHtml;

// ★ 過濾 null/非物件評審記錄的 helper（防 Firebase delete 殘留導致 .absent 等存取錯誤）
function _safeJurors(jurorData){
  if(!jurorData)return [];
  return Object.values(jurorData).filter(s=>s&&typeof s==='object');
}
window._safeJurors=_safeJurors;

// ════════════════════════════════════════════════
// ★ 快取系統：學生/教師讀取靜態資料時使用 localStorage
//   降低 Firebase 讀取量（公告制：管理員按「公告」時才更新版本號）
// ════════════════════════════════════════════════
// 快取資料集定義
const CACHE_DATASETS = {
  scores:    {label:'成績總表', key:'_cache_scores'},
  comments:  {label:'評語',     key:'_cache_comments'},
  schedule:  {label:'考試順序', key:'_cache_schedule'},
  examRules: {label:'考試規則', key:'_cache_examRules'},
};
const CACHE_VERSION_KEY = '_cache_versions';

function getLocalCacheVersions(){
  try{const raw=localStorage.getItem(CACHE_VERSION_KEY);return raw?JSON.parse(raw):{};}catch(e){return {};}
}
function setLocalCacheVersions(versions){
  try{localStorage.setItem(CACHE_VERSION_KEY,JSON.stringify(versions));}catch(e){}
}
async function fetchSnapshotVersions(){
  if(!window._FB)return {};
  try{
    if(window._FB._rest){
      const v=await window._FB._get('config/snapshotVersions').catch(()=>null);
      return v||{};
    } else {
      const doc=await window._FB.db.collection('config').doc('snapshotVersions').get();
      return doc.exists?doc.data():{};
    }
  }catch(e){console.warn('[cache] 讀取版本號失敗',e);return {};}
}
async function publishSnapshot(dataset){
  if(!requireRole('admin'))return false;
  if(!CACHE_DATASETS[dataset]){console.warn('[publishSnapshot] 未知 dataset:',dataset);return false;}
  const versions=await fetchSnapshotVersions();
  versions[dataset]=new Date().toISOString();
  versions._lastPublishedBy=ST.user?.name||'admin';
  versions._lastPublishedAt=Date.now();
  if(window._FB){
    try{
      if(window._FB._rest){
        await window._FB._set('config/snapshotVersions',versions);
      } else {
        await window._FB.db.collection('config').doc('snapshotVersions').set(versions);
      }
      const local=getLocalCacheVersions();
      local[dataset]=versions[dataset];
      setLocalCacheVersions(local);
      return true;
    }catch(e){console.warn('[publishSnapshot] 寫入失敗',e);return false;}
  }
  return false;
}
function getCachedDataset(dataset){
  if(!CACHE_DATASETS[dataset])return null;
  try{const raw=localStorage.getItem(CACHE_DATASETS[dataset].key);return raw?JSON.parse(raw):null;}catch(e){return null;}
}
function setCachedDataset(dataset,data){
  if(!CACHE_DATASETS[dataset])return;
  try{localStorage.setItem(CACHE_DATASETS[dataset].key,JSON.stringify(data));}catch(e){
    console.warn('[cache] 寫入失敗（容量？），清空所有快取',e);
    Object.values(CACHE_DATASETS).forEach(d=>{try{localStorage.removeItem(d.key);}catch(e){}});
    try{localStorage.setItem(CACHE_DATASETS[dataset].key,JSON.stringify(data));}catch(e){}
  }
}
function shouldFetchFresh(dataset,remoteVersions){
  const local=getLocalCacheVersions();
  return (local[dataset]||'')!==(remoteVersions[dataset]||'');
}
window.publishSnapshot=publishSnapshot;
window.getLocalCacheVersions=getLocalCacheVersions;
window.fetchSnapshotVersions=fetchSnapshotVersions;
window.shouldFetchFresh=shouldFetchFresh;
window.getCachedDataset=getCachedDataset;
window.setCachedDataset=setCachedDataset;
window.setLocalCacheVersions=setLocalCacheVersions;



// 權限驗證：寫入操作前呼叫，非法時阻擋並提示
function requireRole(...allowedRoles){
  if(!allowedRoles.includes(ST.role)){
    if(typeof showToast==='function')showToast('權限不足，無法執行此操作','err');
    console.warn('[權限攔截] role='+ST.role+' 嘗試執行需要 '+allowedRoles.join('/')+' 權限的操作');
    return false;
  }
  return true;
}
window.requireRole=requireRole;

const DB = {
  classes: ['甲班','乙班','丙班'],
  instruments: {
    categories: [
      {id:'ww',name:'木管樂器',order:0},{id:'br',name:'銅管樂器',order:1},
      {id:'kb',name:'鍵盤樂器',order:2},{id:'st',name:'弦樂器',order:3},{id:'pc',name:'打擊樂器',order:4},
    ],
    items: [
      {id:'flute',cat:'ww',name:'長笛',order:0},{id:'oboe',cat:'ww',name:'雙簧管',order:1},
      {id:'clarinet',cat:'ww',name:'單簧管',order:2},{id:'bassoon',cat:'ww',name:'低音管',order:3},
      {id:'sax',cat:'ww',name:'薩克斯風',order:4},{id:'trumpet',cat:'br',name:'小號',order:0},
      {id:'trombone',cat:'br',name:'長號',order:1},{id:'horn',cat:'br',name:'法國號',order:2},
      {id:'tuba',cat:'br',name:'大號',order:3},{id:'piano',cat:'kb',name:'鋼琴',order:0},
      {id:'organ',cat:'kb',name:'管風琴',order:1},{id:'violin',cat:'st',name:'小提琴',order:0},
      {id:'viola',cat:'st',name:'中提琴',order:1},{id:'cello',cat:'st',name:'大提琴',order:2},
      {id:'bass',cat:'st',name:'低音提琴',order:3},{id:'marimba',cat:'pc',name:'木琴',order:0},
      {id:'timpani',cat:'pc',name:'定音鼓',order:1},
    ]
  },
  rooms: [
    {id:'r1',name:'木管考場',code:'WW2024',cats:['ww'],allowedCats:['ww'],allowedItems:[],location:''},
    {id:'r2',name:'銅管考場',code:'BR2024',cats:['br']},
    {id:'r3',name:'鍵盤弦樂考場',code:'KB2024',cats:['kb','st','pc']},
  ],
  users: [
    {id:'a001',name:'王國霖',account:'admin',pass:'000',role:'admin'},
    {id:'t001',name:'李老師',account:'teacher01',pass:'000',role:'teacher'},
    {id:'t002',name:'張老師',account:'teacher02',pass:'000',role:'teacher'},
    {id:'s001',name:'陳雅婷',account:'s001',pass:'000',role:'student',class:'甲班',seat:1,
      major:'flute',minor:'piano',elective:null,
      major_ac:'Mozart, W.A.',major_at:'Concerto in D major, K.314, 1st mvt.',
      major_fc:'Ibert, J.',major_ft:'Pièce pour flûte seule',
      minor_ac:'Chopin, F.',minor_at:'Nocturne Op.9 No.2',
      minor_fc:'Debussy, C.',minor_ft:'Clair de lune',
      repDone:true,teaDone:true},
    {id:'s002',name:'林宗翰',account:'s002',pass:'000',role:'student',class:'甲班',seat:2,
      major:'clarinet',minor:null,elective:'violin',
      major_ac:'Weber, C.M.',major_at:'Concerto No.1 Op.73',
      major_fc:'Brahms, J.',major_ft:'Sonata Op.120 No.1, 1st mvt.',
      elec_ac:'Bach, J.S.',elec_at:'Partita No.2 BWV 1004',
      elec_fc:'Bartók, B.',elec_ft:'Romanian Folk Dances',
      repDone:true,teaDone:true},
    {id:'s003',name:'黃詩涵',account:'s003',pass:'000',role:'student',class:'甲班',seat:3,
      major:'violin',minor:'piano',elective:null,
      major_ac:'Mendelssohn, F.',major_at:'Violin Concerto Op.64, 1st mvt.',
      major_fc:'Bach, J.S.',major_ft:'Partita No.3 BWV 1006',
      minor_ac:'Beethoven, L.',minor_at:'Sonata Op.27 No.2, 1st mvt.',
      minor_fc:'Schubert, F.',minor_ft:'Impromptu Op.90 No.3',
      repDone:false,teaDone:false},
    {id:'s004',name:'王建志',account:'s004',pass:'000',role:'student',class:'乙班',seat:1,
      major:'trumpet',minor:null,elective:null,
      major_ac:'Haydn, F.J.',major_at:'Trumpet Concerto in E♭, 3rd mvt.',
      major_fc:'Arutunian, A.',major_ft:'Trumpet Concerto in A♭',
      repDone:true,teaDone:true},
    {id:'s005',name:'李佳穎',account:'s005',pass:'000',role:'student',class:'乙班',seat:2,
      major:'piano',minor:'flute',elective:'clarinet',
      major_ac:'Beethoven, L.',major_at:'Sonata Op.2 No.1, 1st mvt.',
      major_fc:'Rachmaninoff, S.',major_ft:'Prelude Op.23 No.5',
      minor_ac:'Mozart, W.A.',minor_at:'Andante in C major K.315',
      minor_fc:'Doppler, F.',minor_ft:'Fantaisie pastorale hongroise',
      elec_ac:'Weber, C.M.',elec_at:'Concertino Op.26',
      elec_fc:'Saint-Saëns, C.',elec_ft:'Sonata Op.167, 1st mvt.',
      repDone:true,teaDone:false},
    {id:'s006',name:'張明哲',account:'s006',pass:'000',role:'student',class:'丙班',seat:1,
      major:'cello',minor:'piano',elective:null,
      major_ac:'Dvorak, A.',major_at:'Cello Concerto Op.104, 1st mvt.',
      major_fc:'Bach, J.S.',major_ft:'Suite No.1 BWV 1007',
      minor_ac:'Ravel, M.',minor_at:"Jeux d'eau",
      minor_fc:'Liszt, F.',minor_ft:'Liebestraum No.3',
      repDone:true,teaDone:true},
  ],
  juryScores: {}, // {roomId: {entryKey: {jurorId: {scale,assigned,free,comment,absent}}}}
  teacherComments: {}, // {studentId: {major/minor/elective: {score,comment}}}
  teacherStudents: {'t001':['s001','s002','s003'],'t002':['s004','s005','s006']}, // {teacherId: [studentId]}
  deductions: {}, // {entryKey: {amount, reason}}
  disqualified: {}, // {entryKey: {reason, note}} - 扣考名單
  blackSign: {}, // {roomId: {entryKey: true}} - 黑簽全曲
  liveExam: {}, // {roomId: {playing: entryKey, scaleKey: string}} - 現場演奏同步
  drawnScales: {}, // {roomId: {entryKey: '調性'}} - 考生預備席預抽的音階調性（暫存，上台才顯示於大螢幕）
  savedScheduleSnapshot: {}, // {roomId: [{entryKey,studentId,name,class,seat,instId,instName,type,order,...}]}
  jurySignup: {}, // {teacherId: {roomId, status, subName, subPhone, note, submittedAt}} - 評分報名
  pendingApprovals: {}, // ★ 90分以上分數審核：{id: {kind:'teacher'|'jury', score, reason, status:'pending'|'approved'|'rejected', submittedBy, submittedByName, submittedAt, reviewedAt, reviewedBy, ...其他依kind不同的欄位}}
  config: {
    repHint:'💡 示範寫法：作曲家 → Mozart, W.A. ／ 曲目 → Concerto in D major, K. 314, 1st mvt.',
    tyTitle:'感謝您的評分',
    tyText:'感謝老師本學期的辛苦指導與細心評分，您的專業意見將是學生最珍貴的回饋。',
    weights:{scale:0.2,assigned:0.4,free:0.4},
    scoreCaps:{1:85,2:87,3:89}, // ★ 各年級評分上限：超過需評審說明並經管理員審核
    // ★ 大螢幕：音階調性規則庫，按「年級_修別」存：{ '1_major':['C 大調','G 大調',...], ... }
    scaleRules:{},
    // ★ 大螢幕：每考場套用的調性規則模式（'auto'＝依考生年級×修別自動取池；或指定 key）
    roomScaleMode:{}, // {roomId:'auto'|'1_major'|...}
    hardCap:95, // ★ 全域硬上限：所有分數不得超過此值（輸入時直接擋下）
    trimRules:[
      {id:1,minJ:0,maxJ:3,trimH:0,trimT:0},
      {id:2,minJ:4,maxJ:5,trimH:0,trimT:1},
      {id:3,minJ:6,maxJ:99,trimH:1,trimT:1},
    ],
    pages:{
      rep:{open:'2024-01-01T08:00',close:'2024-12-31T23:59',visible:true,announce:''},
      scores:{open:'2024-01-01T08:00',close:'2024-12-31T23:59',visible:true,announce:''},
      jury:{open:'2024-01-01T08:00',close:'2024-12-31T23:59',visible:true,announce:''},
      teacher:{open:'2024-01-01T08:00',close:'2024-12-31T23:59',visible:true,announce:''},
      schedule:{open:'2024-01-01T08:00',close:'2024-12-31T23:59',visible:true,announce:''},
    },
    // access control per role: {pageId: true/false}
    studentAccess:{rep:true,scores:true,'stu-schedule':true,'exam-rules':true,'live-results':false},
    teacherAccess:{teacher:true,'tea-schedule':false,'jury-signup':true,'exam-rules':true,'live-results':false,'tea-jury-comments':false},
    teacherScheduleClosedMsg:'考試排程尚未開放查看，請等候管理員公告。',
    instRestrict:{major:[],minor:[],elective:[]},
    repConfirmMsg:'',
    pendingMsg:{},
    jurySignupNote:'有兩位（含）以上學生的老師需參與期末考現場評分。若考試當天有事無法出席，請務必自行安排代評老師，並填寫代評資訊。',
    bulletin:{student:'',teacher:''},  // 公布欄
    examRules:{classical:'',pop:'',assigned:''},  // ★ 考試規則 & 指定曲 HTML 內容
    assignedPieces:'',                              // 指定曲頁富文本（管理員自由說明）
    assignedPiecesRules:[],                         // ★ 指定曲自動帶入規則 [{id,catIds,instIds,types,classes,pieces:[{composer,title}]}]
    jurySignupOptions:[
      {id:'opt_attend',label:'確認參加',isAttend:true,isSub:false,hasText:false},
      {id:'opt_sub',label:'已找代評老師',isAttend:false,isSub:true,hasText:false},
      {id:'opt_one',label:'學生僅一人，免評',isAttend:false,isSub:false,hasText:false},
    ],
  }
};

window.DB = DB; // expose to Firebase callbacks
DB.repInstChanges = {}; // ★ 需求1：樂器異動通知（管理員用）
DB.jurySignup = DB.jurySignup || {};
DB.juryScores = DB.juryScores || {};
DB.deductions = DB.deductions || {};
DB.teacherComments = DB.teacherComments || {};
DB.blackSign = DB.blackSign || {};
DB.liveExam = DB.liveExam || {};
DB.drawnScales = DB.drawnScales || {};
DB.pendingApprovals = DB.pendingApprovals || {};
DB.teacherJuryRooms = DB.teacherJuryRooms || {}; // ★ 教師可勾選考場（手動指定）：{teacherId:[roomId,...]}；沒有紀錄 = 依專長自動比對
DB.teacherTypeOverrides = DB.teacherTypeOverrides || {}; // ★ 師生修別人工指定：key = studentId_type，值 = {teacherName} 或 {none:true}
const ST = {user:null,role:null,juryRoom:null,juryName:'',juryId:'',
  npTarget:null,npVal:'',npCallback:null,isOnline:navigator.onLine,
  invigRoom:null,invigName:'',_remarkFilterOn:false};
window.ST = ST; // ★ 修正：暴露 ST 給其他 IIFE（如 Firebase 輪詢）使用

// ★ #8 管理員重整不登出：從 sessionStorage 恢復登入狀態
(function restoreAdminSession(){
  try{
    const saved=sessionStorage.getItem('_adminSession');
    if(!saved)return;
    const sess=JSON.parse(saved);
    if(!sess||sess.role!=='admin')return;
    window._pendingAdminRestore=sess;
  }catch(e){}
})();

// ★ 移除 demo seed（避免污染真實資料）；若需測試請以管理員身分手動評分

// ════════════════════════════════════════════════
// HELPERS
// ════════════════════════════════════════════════
const iname = id => DB.instruments.items.find(i=>i.id===id)?.name||'—';

// ★ #5 取得考場的評分欄位設定（預設三欄：音階/指定/自選）
function getRoomFields(roomId){
  const room=DB.rooms.find(r=>r.id===roomId);
  if(room&&room.scoreFields&&room.scoreFields.length){
    const total=room.scoreFields.reduce((s,f)=>s+(f.pct||0),0);
    return room.scoreFields.map(f=>({
      ...f,
      pct:total?Math.round((f.pct||0)/total*100):Math.round(100/room.scoreFields.length),
      // skipRules: [{catId,type,cls}] — 符合任一rule（AND內部條件）即 skip
      skipRules:f.skipRules||[],
    }));
  }
  return [
    {id:'scale',label:'音階/視奏',pct:Math.round((DB.config.weights?.scale||0.2)*100),skipRules:[]},
    {id:'assigned',label:'指定曲',pct:Math.round((DB.config.weights?.assigned||0.4)*100),skipRules:[]},
    {id:'free',label:'自選曲',pct:Math.round((DB.config.weights?.free||0.4)*100),skipRules:[]},
  ];
}

// ★ 判斷某 entry 是否被某欄的 skipRules 命中（任一 rule OR；rule 內各條件 AND，空=不限）
// ★ 取得學生某修別的扣考資訊（若無則 null）
function _getDQ(studentId,type){
  return DB.disqualified?.[studentId+'_'+type]||null;
}
window._getDQ=_getDQ;

// ★ 扣考徽章 HTML（用於各考試順序頁面）
function _dqBadgeHtml(studentId,type){
  const dq=_getDQ(studentId,type);
  if(!dq)return '';
  const reason=escHtml(dq.reason||dq.note||'');
  return `<span class="badge b-absent" style="margin-left:6px;font-size:9px" title="扣考原因：${reason}">⛔ 扣考${reason?'：'+reason:''}</span>`;
}
window._dqBadgeHtml=_dqBadgeHtml;

function isFieldSkipped(field, entry){
  if(!field)return false;

  // ★ 個別學生例外：不分條件，直接以「學生×修別」(entryKey) 指定哪些考生此欄不計分
  //   （必須在 rules.length 檢查之前，否則「只設例外、沒設條件規則」時會被提前 return 跳過）
  const entryKey=(entry.studentId||'')+'_'+(entry.type||'');
  if((field.skipEntries||[]).includes(entryKey))return true;

  const rules=field.skipRules||[];
  if(!rules.length)return false;

  // ★ 修正：直接用 entry 本身的 type/catId 比對
  //   entry 結構：{studentId, type:'major'|'minor'|'elective', catId, class, ...}
  //   每筆 entry 代表「學生 × 修別」的特定組合，這正是要排除的對象
  //   舊邏輯會去查 DB.users 的所有修別，導致「主修豎笛 + 選修豎笛」的學生
  //   在評主修那欄時，因為選修也是木管而被誤跳。

  // ★ 取得 entry 的樂器大項（catId 可能為空，從 instruments 查）
  let entryCatId=entry.catId;
  if(!entryCatId&&entry.instId){
    const inst=DB.instruments.items.find(i=>i.id===entry.instId);
    entryCatId=inst?.cat||'';
  }

  return rules.some(r=>{
    // ① 班級條件（空=不限）
    const matchCls=!r.cls||r.cls===entry.class;
    if(!matchCls)return false;

    // ② 修別條件（空=不限；有指定則必須與 entry.type 相同）
    const matchType=!r.type||r.type===entry.type;
    if(!matchType)return false;

    // ③ 樂器大項條件（空=不限；有指定則必須與 entry 的 catId 相同）
    const matchCat=!r.catId||r.catId===entryCatId;
    if(!matchCat)return false;

    // ④ 細項樂器條件（空=不限；有指定則必須與 entry 的 instId 相同）
    const matchInst=!r.instId||r.instId===entry.instId;
    if(!matchInst)return false;

    return true;
  });
}
window.isFieldSkipped=isFieldSkipped;
window.getRoomFields=getRoomFields;
const cname = id => DB.instruments.categories.find(c=>c.id===id)?.name||'';
const students = () => DB.users.filter(u=>u.role==='student');
const teachers = () => DB.users.filter(u=>u.role==='teacher');
const admins = () => DB.users.filter(u=>u.role==='admin');
const typeName = t=>({major:'主修',minor:'副修',elective:'選修'}[t]||'');
const typeBadge = t=>`<span class="badge b-${t}">${typeName(t)}</span>`;
const scoreClass = v => (v!==null && v!==undefined && v!=='' && parseFloat(v)<60) ? 'red-score' : '';
const fmtScore = v => {
  if(v===null||v===undefined||v==='') return '—';
  const n = parseFloat(v);
  const cls = n < 60 ? ' class="red-score"' : '';
  return `<span${cls}>${n.toFixed(1)}</span>`;
};

// ════════════════════════════════════════════════
// LOGIN
// ════════════════════════════════════════════════
function doLogin(){
  const acc=document.getElementById('l-user').value.trim();
  const pass=document.getElementById('l-pass').value.trim()||'000';
  const errEl=document.getElementById('l-err');
  errEl.textContent='';

  function _tryLogin(){
    // ★ S1：先嘗試同步驗證（向下相容舊密碼），失敗再嘗試 async SHA-256
    const candidate=DB.users.find(u=>u.account===acc);
    if(!candidate){errEl.textContent='帳號不存在或密碼錯誤';return;}
    const tryProceed=u=>{
      ST.user=u;ST.role=u.role;
      if(u.role==='admin'){
        try{sessionStorage.setItem('_adminSession',JSON.stringify({id:u.id,role:u.role}));}catch(e){}
      }
      launchApp();
      if(pass==='000'&&u.role!=='jury'){
        setTimeout(()=>{
          document.getElementById('fl-new').value='';
          document.getElementById('fl-confirm').value='';
          document.getElementById('fl-err').textContent='';
          openOverlay('first-login-modal');
        },600);
      }
    };
    // 新版 SHA-256 ($S$) 必須走 async
    if(typeof candidate.pass==='string'&&candidate.pass.startsWith('$S$')){
      _passVerifyAsync(pass,candidate.pass,candidate.id).then(ok=>{
        if(ok)tryProceed(candidate);
        else errEl.textContent='密碼錯誤';
      });
      return;
    }
    // 舊版 $X$ 或明文走同步
    if(_passVerify(pass,candidate.pass,candidate.id))tryProceed(candidate);
    else errEl.textContent='密碼錯誤';
  }

  // ★ 若 preloadUsersForLogin 已同步 users（DB.users 有資料）就直接比對，省掉一次 fetch
  if(window._FB && DB.users.length===0){
    errEl.textContent='驗證中...';
    const authWait=window._fbAuthReady||Promise.resolve(null);
    authWait.then(()=>{
      fbLoad('users',docs=>{
        if(docs.length){
          DB.users.length=0;
          docs.forEach(fd=>{const{_updatedAt,...rest}=fd;DB.users.push(rest);});
          // ★ 標記 users 已是最新，loadAllFromFirebase 可跳過 users 重讀
          DB._usersFreshAt=Date.now();
        }
        errEl.textContent='';
        _tryLogin();
      });
    });
  } else {
    // DB.users 已由 preloadUsersForLogin 填充，直接比對
    errEl.textContent='';
    _tryLogin();
  }
}
window.doLogin=doLogin;
// Event listeners wrapped safely
(function(){
  function attachListeners(){
    var lp=document.getElementById('l-pass');
    var lu=document.getElementById('l-user');
    var jc=document.getElementById('l-jury-code');
    if(lp) lp.addEventListener('keydown',function(e){if(e.key==='Enter')doLogin();});
    if(lu) lu.addEventListener('keydown',function(e){if(e.key==='Enter')doLogin();});
    if(jc) jc.addEventListener('keydown',function(e){if(e.key==='Enter')doJuryDirectLogin();});
    const ic2=document.getElementById('l-invig-code');
    if(ic2) ic2.addEventListener('keydown',function(e){if(e.key==='Enter')doInvigLogin();});
    // overlay click-to-close
    document.querySelectorAll('.overlay').forEach(function(o){
      o.addEventListener('click',function(e){if(e.target===o)o.classList.remove('on');});
    });
  }
  if(document.readyState==='loading'){
    document.addEventListener('DOMContentLoaded',attachListeners);
  } else {
    attachListeners();
  }
})();

function doJuryDirectLogin(){
  const rawCode=document.getElementById('l-jury-code').value.trim();
  const code=rawCode.toUpperCase();
  const errEl=document.getElementById('l-jury-err');
  if(!code){errEl.textContent='請輸入考場代碼';return;}
  errEl.textContent='驗證中...';
  console.log('[jury login] 嘗試代碼:',code,'當前 rooms:',DB.rooms.length);

  function tryFindRoom(){
    errEl.textContent='';
    // ★ 列出所有可用代碼供 debug
    const allCodes=DB.rooms.map(r=>(r.code||'').toUpperCase()).filter(Boolean);
    console.log('[jury login] 所有考場代碼:',allCodes);
    const room=DB.rooms.find(r=>(r.code||'').toUpperCase()===code);
    if(!room){
      if(DB.rooms.length===0){
        errEl.textContent='系統尚未載入考場資料，請稍候再試';
      } else if(allCodes.length===0){
        errEl.textContent='考場尚未設定代碼，請聯絡管理員';
      } else {
        errEl.textContent='代碼錯誤（請確認大小寫和拼寫）';
      }
      return;
    }
    console.log('[jury login] 找到考場:',room.name,'(id=',room.id,', code=',room.code,')');
    ST.juryRoom=room;
    try{
      const savedJury=localStorage.getItem('_jurySession_'+room.id);
      if(savedJury){
        const sess=JSON.parse(savedJury);
        // ★ 修正：72 小時內的 session 才提示恢復（跨天考試常見）；超過視為過期
        const ageMs=Date.now()-(sess.savedAt||0);
        const ageOk=ageMs<72*3600*1000;
        if(sess.juryId&&sess.name&&ageOk){
          console.log('[jury login] 偵測到 72hr 內的舊 session:',sess.name,'asking confirm');
          if(confirm(
            `偵測到先前在此考場登入過：「${sess.name}」\n\n` +
            `★ 強烈建議按「確定」沿用此身分，分數會自動接續。\n` +
            `（按「取消」改用新身分輸入時，務必輸入完全相同的姓名，否則會視為新評審）\n\n` +
            `要繼續使用「${sess.name}」嗎？`
          )){
            ST.juryId=sess.juryId;ST.juryName=sess.name;ST.role='jury';
            ST.user={id:ST.juryId,name:sess.name,role:'jury'};
            console.log('[jury login] 沿用舊身分，啟動 launchApp');
            launchApp();return;
          }
          console.log('[jury login] 使用者選擇重新輸入');
        } else if(sess&&!ageOk){
          console.log('[jury login] 舊 session 已過期（>72hr），清除');
          try{localStorage.removeItem('_jurySession_'+room.id);}catch(e){}
        }
      }
    }catch(e){console.warn('[jury login] localStorage 讀取失敗',e);}
    console.log('[jury login] 開啟姓名輸入對話框');
    document.getElementById('jn-name').value='';
    document.getElementById('jn-err').textContent='';
    const nameEl=document.getElementById('jn-room-name');
    const locEl=document.getElementById('jn-room-loc');
    if(nameEl)nameEl.textContent=room.name;
    if(locEl)locEl.textContent=room.location?('📍 '+room.location):'';
    const modal=document.getElementById('jury-name-modal');
    if(!modal){
      errEl.textContent='系統錯誤：找不到姓名對話框元件';
      console.error('[jury login] 找不到 #jury-name-modal 元素');
      return;
    }
    modal.classList.add('on');
    setTimeout(()=>document.getElementById('jn-name')?.focus(),200);
  }

  // ★ 修正：先檢查記憶體（preloadUsersForLogin 應已載入 rooms）
  if(DB.rooms.length>0){
    tryFindRoom();
    return;
  }
  // ★ Firebase 不可用時直接報錯
  if(!window._FB){
    errEl.textContent='系統尚未連線，請重新整理頁面';
    return;
  }
  // ★ 主動載入 rooms（preload 可能還沒完成）
  let _done=false;
  const timeoutTimer=setTimeout(()=>{
    if(_done)return;_done=true;
    errEl.textContent='連線逾時，請重新整理頁面後再試';
    console.warn('[jury login] timeout 6s 等待 rooms 失敗');
  },6000);
  const authWait=window._fbAuthReady||Promise.resolve(null);
  authWait.then(()=>{
    if(_done)return;
    fbLoad('rooms',docs=>{
      if(_done)return;_done=true;clearTimeout(timeoutTimer);
      console.log('[jury login] 即時載入 rooms：', docs.length);
      if(docs.length){
        DB.rooms.length=0;
        docs.sort((a,b)=>(a._order||0)-(b._order||0)).forEach(d=>{const{id,_updatedAt,_order,...r}=d;DB.rooms.push({id,...r});});
      }
      tryFindRoom();
    });
  }).catch(err=>{
    if(_done)return;_done=true;clearTimeout(timeoutTimer);
    console.error('[jury login] auth 錯誤',err);
    errEl.textContent='連線失敗，請稍後重試';
  });
}
window.doJuryDirectLogin=doJuryDirectLogin;

function doJuryLogin(){
  const name=document.getElementById('jn-name').value.trim();
  const errEl=document.getElementById('jn-err');
  if(!name){if(errEl)errEl.textContent='請填入您的姓名';else showToast('請填入姓名','err');return;}
  if(errEl)errEl.textContent='';
  ST.juryName=name;
  // ★ 根本修正：以「考場ID + 姓名」作為穩定 juryId
  //   同一位評審重新登入永遠得到相同 key，徹底消除幽靈評審問題
  const roomId=ST.juryRoom?.id||'r';
  const stableId='JN_'+roomId+'_'+String(name).trim().replace(/\s+/g,'').replace(/[^a-zA-Z0-9_\u4e00-\u9fff]/g,'');
  ST.juryId=stableId;
  ST.role='jury';
  ST.user={id:ST.juryId,name,role:'jury'};
  // ★ 同名評審在不同考場不衝突（key 含 roomId），同一考場同名才需確認
  try{
    if(roomId&&DB.juryScores[roomId]){
      // 找出此考場中「同名但不同 key」的舊記錄，一併清理
      const existingNames=new Set();
      Object.entries(DB.juryScores[roomId]).forEach(([ek,entry])=>{
        Object.entries(entry||{}).forEach(([jid,data])=>{
          if(data&&data._jurorName===name&&jid!==stableId){
            // 有舊的非穩定 key，寫入 Firestore 時合併到新 key 並刪除舊 key
            console.log('[jury login] 偵測到同名舊 key：',jid,'→ 將合併至',stableId);
            if(!DB.juryScores[roomId][ek][stableId]){
              DB.juryScores[roomId][ek][stableId]={...data};
            }
            // 在 Firestore 更新：新 key 寫入，舊 key 設為 null（刪除欄位）
            if(window._FB){
              const {db,serverTimestamp,FieldValue}=window._FB;
              const patch={};
              patch[stableId]={...data,_jurorName:name};
              patch[jid]=FieldValue?.delete?.()??null;
              patch['_updatedAt']=serverTimestamp?.()??new Date().toISOString();
              db.collection('juryScores').doc(roomId)
                .collection('entries').doc(ek)
                .set(patch,{merge:true})
                .catch(e=>console.warn('[jury merge]',e));
            }
            delete DB.juryScores[roomId][ek][jid];
          }
        });
      });
    }
  }catch(e){console.warn('[jury login] 舊 key 合併失敗',e);}
  closeOverlay('jury-name-modal');
  // ★ 持久化評審身分到 localStorage
  try{
    if(roomId){
      localStorage.setItem('_jurySession_'+roomId,JSON.stringify({juryId:ST.juryId,name:ST.juryName,savedAt:Date.now()}));
    }
  }catch(e){}
  // ★ 離線化方案：第一次進入時提示重要事項（同一裝置只提示一次）
  try{
    const noticeKey='_jurySession_offlineNotice_'+roomId;
    if(!localStorage.getItem(noticeKey)){
      setTimeout(()=>{
        alert(
          '⚠️ 重要提醒（離線評分模式）\n\n' +
          '本系統採離線評分以節省網路用量：\n\n' +
          '• 評分過程「不會即時上傳」，請使用同一裝置全程評分\n' +
          '• 中途想備份可按「💾 中場儲存」按鈕\n' +
          '• 評分結束務必按「↑ 送出全部評分」\n' +
          '• 切勿中途清除瀏覽器資料或更換裝置'
        );
        try{localStorage.setItem(noticeKey,'1');}catch(e){}
      },500);
    }
  }catch(e){}
  launchApp();
}
window.doJuryLogin=doJuryLogin;

// ════════════════════════════════════════════════
// INVIGILATOR LOGIN
// ════════════════════════════════════════════════
function doInvigLogin(){
  const rawCode=(document.getElementById('l-invig-code')?.value||'').trim();
  const code=rawCode.toUpperCase();
  const errEl=document.getElementById('l-invig-err');
  if(!errEl)return;
  if(!code){errEl.textContent='請輸入監考代碼';return;}
  errEl.textContent='驗證中...';
  function tryFind(){
    errEl.textContent='';
    const room=DB.rooms.find(r=>{
      const ic=(r.invigCode||('I-'+r.code)).toUpperCase();
      return ic===code || (r.code||'').toUpperCase()===code;
    });
    if(!room){errEl.textContent='監考代碼錯誤，請重新輸入';return;}
    ST.invigRoom=room;
    ST.invigName='監考員';
    ST.role='invigilator';
    ST.user={id:'INVIG_'+Date.now()+'_'+Math.random().toString(36).slice(2,8),name:'監考員',role:'invigilator'};
    launchApp();
  }
  // ★ 修正 R3：與評審登入相同邏輯（記憶體優先 + timeout 保護）
  if(DB.rooms.length>0){tryFind();return;}
  if(!window._FB){errEl.textContent='系統尚未連線，請稍後再試';return;}
  let _done=false;
  const timeoutTimer=setTimeout(()=>{
    if(_done)return;_done=true;
    errEl.textContent='連線逾時，請檢查網路後重試';
  },6000);
  const authWait=window._fbAuthReady||Promise.resolve(null);
  authWait.then(()=>{
    if(_done)return;
    fbLoad('rooms',docs=>{
      if(_done)return;_done=true;clearTimeout(timeoutTimer);
      if(docs.length){
        DB.rooms.length=0;
        docs.sort((a,b)=>(a._order||0)-(b._order||0)).forEach(d=>{const{id,_updatedAt,_order,...r}=d;DB.rooms.push({id,...r});});
      }
      tryFind();
    });
  }).catch(()=>{
    if(_done)return;_done=true;clearTimeout(timeoutTimer);
    errEl.textContent='連線失敗，請稍後重試';
  });
}
window.doInvigLogin=doInvigLogin;

function doLogout(){
  // ★ 修正 #E5：清理輪詢 timer 防止登出後仍持續讀 Firebase
  try{
    if(window._pollTimers){
      Object.values(window._pollTimers).forEach(t=>{if(t.id)clearInterval(t.id);});
      window._pollTimers={};
    }
    // ★ C3：清理所有 debounce timer（評分輸入的 800ms 寫入）
    if(window._jcDebounce){
      Object.values(window._jcDebounce).forEach(t=>clearTimeout(t));
      window._jcDebounce={};
    }
  }catch(e){}

  // ★ 重置 ST 整個物件（保留 isOnline 因為這跟使用者無關）
  const wasOnline=ST.isOnline;
  Object.keys(ST).forEach(k=>{delete ST[k];});
  ST.user=null;ST.role=null;ST.juryRoom=null;ST.juryName='';ST.juryId='';
  ST.npTarget=null;ST.npVal='';ST.npCallback=null;ST.isOnline=wasOnline;
  ST.invigRoom=null;ST.invigName='';ST._remarkFilterOn=false;

  // ★ 徹底清空 DB（避免下個使用者看到上個人的資料殘影）
  //   保留 instruments/classes/rooms 等預設值由 Firebase 重載即可
  DB.users.length=0;
  DB.teacherStudents={};
  DB.juryScores={};
  DB.teacherComments={};
  DB.deductions={};
  DB.disqualified={};
  DB.teacherTypeOverrides={};
  DB.teacherJuryRooms={};
  DB.blackSign={};
  DB.liveExam={};
  DB.savedScheduleSnapshot={};
  DB.scheduleState={};
  DB.jurySignup={};
  DB.repInstChanges={};
  if(DB._jurorOrderCache)DB._jurorOrderCache={};
  delete DB._usersFreshAt;

  // ★ 清空所有頁面渲染內容，避免下個使用者看到舊畫面
  document.querySelectorAll('.pg').forEach(pg=>{
    // 找出每個頁面的主要 body 容器（含 -body 後綴的、或 tbody）
    pg.querySelectorAll('[id$="-body"], [id$="-tbody"], tbody').forEach(el=>{
      if(el.id!=='login-screen-body')el.innerHTML='';
    });
    // 移除頁面顯示狀態
    pg.classList.remove('on');
  });

  // 清除導覽列（角色不同會有不同 nav 項目）
  const nav=document.getElementById('nav');
  if(nav)nav.innerHTML='';

  // 清除浮動元素（toast、modal、覆蓋層）
  document.querySelectorAll('.overlay.show, .toast').forEach(el=>{
    if(el.classList.contains('overlay'))el.classList.remove('show');
  });

  try{sessionStorage.removeItem('_adminSession');}catch(e){}

  // 切換登入畫面
  document.getElementById('app').classList.remove('on');
  document.getElementById('login-screen').classList.remove('gone');
  document.getElementById('l-user').value='';
  document.getElementById('l-pass').value='';
  document.getElementById('l-jury-code').value='';
  document.getElementById('l-err').textContent='';
  const je=document.getElementById('l-jury-err');if(je)je.textContent='';
  const ie=document.getElementById('l-invig-err');if(ie)ie.textContent='';
  const ic=document.getElementById('l-invig-code');if(ic)ic.value='';

  // 清除可能殘留的「已送出評分」感謝畫面、「忘記密碼」之類的 modal 內容
  const tyTitle=document.getElementById('ty-title-el');if(tyTitle)tyTitle.textContent='';
  const tyText=document.getElementById('ty-text-el');if(tyText)tyText.textContent='';
}

function openChPwd(){
  if(!ST.user||ST.role==='jury'){showToast('評審帳號無需密碼','warn');return;}
  document.getElementById('chpwd-old').value='';
  document.getElementById('chpwd-new').value='';
  document.getElementById('chpwd-confirm').value='';
  document.getElementById('chpwd-err').textContent='';
  openOverlay('chpwd-modal');
  setTimeout(()=>document.getElementById('chpwd-old').focus(),200);
}
window.openChPwd=openChPwd;

async function saveFirstPassword(){
  const newVal=document.getElementById('fl-new').value;
  const cfmVal=document.getElementById('fl-confirm').value;
  const errEl=document.getElementById('fl-err');
  if(!newVal||newVal.length<1){errEl.textContent='請輸入新密碼';return;}
  if(newVal==='000'){errEl.textContent='新密碼不可與預設密碼相同';return;}
  if(newVal===cfmVal){}else{errEl.textContent='兩次輸入不一致';return;}
  // ★ S1：用 SHA-256 加密
  const encoded=await _passEncodeAsync(newVal,ST.user.id);
  ST.user.pass=encoded;
  fbSet('users',ST.user.id,{pass:encoded});
  closeOverlay('first-login-modal');
  showToast('密碼已設定完成 ✓','ok');
}
window.saveFirstPassword=saveFirstPassword;

async function doChangePassword(){
  const oldVal=document.getElementById('chpwd-old').value;
  const newVal=document.getElementById('chpwd-new').value;
  const cfmVal=document.getElementById('chpwd-confirm').value;
  const errEl=document.getElementById('chpwd-err');
  if(!ST.user){errEl.textContent='請先登入';return;}
  // ★ S1：用 async verify（支援 SHA-256 + 向下相容）
  const oldOk=await _passVerifyAsync(oldVal,ST.user.pass,ST.user.id);
  if(!oldOk){errEl.textContent='舊密碼錯誤';return;}
  if(!newVal){errEl.textContent='新密碼不可為空';return;}
  if(newVal!==cfmVal){errEl.textContent='兩次密碼不一致';return;}
  const encoded=await _passEncodeAsync(newVal,ST.user.id);
  ST.user.pass=encoded;
  fbSet('users',ST.user.id,{pass:encoded});
  closeOverlay('chpwd-modal');
  showToast('密碼已更新 ✓','ok');
}
window.doChangePassword=doChangePassword;


// ════ Firebase 共用 helper（REST 模式相容）════
function fbSet(col, docId, data){
  if(!window._FB)return;
  (window._fbAuthReady||Promise.resolve()).then(()=>{
    try{
      const clean=JSON.parse(JSON.stringify({...data}));
      if(window._FB._rest){
        // REST 模式
        window._FB._set(col+'/'+docId, {...clean, _updatedAt: new Date().toISOString()})
          .catch(e=>console.warn('[FB write]',col,docId,e));
      } else {
        const {db,serverTimestamp}=window._FB;
        db.collection(col).doc(docId)
          .set({...clean, _updatedAt:serverTimestamp()},{merge:true})
          .catch(e=>console.warn('[FB write]',col,docId,e));
      }
    }catch(e){console.warn('[fbSet]',e);}
  });
}
function fbDelete(col, docId){
  if(!window._FB)return;
  (window._fbAuthReady||Promise.resolve()).then(()=>{
    try{
      if(window._FB._rest){
        window._FB._delete(col+'/'+docId).catch(e=>console.warn('[FB delete]',col,docId,e));
      } else {
        window._FB.db.collection(col).doc(docId).delete()
          .catch(e=>console.warn('[FB delete]',col,docId,e));
      }
    }catch(e){console.warn('[fbDelete]',e);}
  });
}
function fbLoad(col, cb){
  if(!window._FB){cb([]);return;}
  (window._fbAuthReady||Promise.resolve()).then(()=>{
    try{
      if(window._FB._rest){
        // REST 模式：直接 fetch list
        window._FB._list(col)
          .then(docs=>cb(docs))
          .catch(e=>{console.warn('[FB load]',col,e);cb([]);});
      } else {
        window._FB.db.collection(col).get()
          .then(snap=>{const docs=[];snap.forEach(d=>docs.push({id:d.id,...d.data()}));cb(docs);})
          .catch(e=>{console.warn('[FB load]',col,e);cb([]);});
      }
    }catch(e){console.warn('[fbLoad]',e);cb([]);}
  });
}

// ════ 頁面一載入就預先從 Firebase 讀取 users，確保登入時帳密已同步 ════
// ════════════════════════════════════════════════
// ★ 修正 #F3：密碼混淆（不是強加密，但避免明文存於 Firestore）
// ════════════════════════════════════════════════
// ★ S1 安全升級：密碼改用 SHA-256 雜湊（瀏覽器原生 crypto.subtle）
//   - 新格式：'$S$' + base64(sha256(plain + '|' + salt))
//   - 向下相容：仍可驗證舊的 '$X$'（Base64）和明文密碼
async function _sha256Hex(text){
  const buf=new TextEncoder().encode(text);
  const hash=await crypto.subtle.digest('SHA-256',buf);
  return btoa(String.fromCharCode(...new Uint8Array(hash)));
}
async function _passEncodeAsync(plainPass,userId){
  if(plainPass==null||plainPass==='')return '';
  if(typeof plainPass==='string'&&(plainPass.startsWith('$S$')||plainPass.startsWith('$X$')))return plainPass;
  const salt='mep_v2_'+(userId||'').slice(-6);
  try{
    const hashed=await _sha256Hex(String(plainPass)+'|'+salt);
    return '$S$'+hashed;
  }catch(e){
    // crypto.subtle 不可用時 fallback 到舊 Base64
    return _passEncode(plainPass,userId);
  }
}
window._passEncodeAsync=_passEncodeAsync;

// 舊版 Base64 編碼（保留以驗證舊密碼）
function _passEncode(plainPass, userId){
  if(plainPass===undefined||plainPass===null)return '';
  if(plainPass==='')return '';
  // 已混淆的不再重複處理
  if(typeof plainPass==='string'&&(plainPass.startsWith('$X$')||plainPass.startsWith('$S$')))return plainPass;
  try{
    const salt='mep_'+(userId||'').slice(-4);
    const raw=String(plainPass)+'|'+salt;
    return '$X$'+btoa(unescape(encodeURIComponent(raw)));
  }catch(e){return plainPass;}
}
function _passVerify(input,stored,userId){
  if(stored===undefined||stored===null||stored==='')return input===''||input===undefined;
  // 新版 SHA-256：同步無法驗證，需要呼叫 _passVerifyAsync
  if(typeof stored==='string'&&stored.startsWith('$S$')){
    console.warn('[passVerify] $S$ 格式必須使用 _passVerifyAsync 驗證');
    return false;
  }
  // 舊版 $X$ Base64
  if(typeof stored==='string'&&stored.startsWith('$X$')){
    try{return _passEncode(input,userId)===stored;}catch(e){return false;}
  }
  // 明文（最舊版）
  return input===stored;
}
async function _passVerifyAsync(input,stored,userId){
  if(stored===undefined||stored===null||stored==='')return input===''||input===undefined;
  // 新版 $S$ SHA-256
  if(typeof stored==='string'&&stored.startsWith('$S$')){
    try{
      const hashed=await _passEncodeAsync(input,userId);
      return hashed===stored;
    }catch(e){return false;}
  }
  // 向下相容：$X$ Base64 或明文
  return _passVerify(input,stored,userId);
}
window._passEncode=_passEncode;
window._passVerify=_passVerify;
window._passVerifyAsync=_passVerifyAsync;

function preloadUsersForLogin(){
  if(!window._FB){return;}
  // ★ 修正：同時預先載入 users 和 rooms，讓評審/監考按鈕能立即用記憶體判斷代碼
  fbLoad('users',docs=>{
    if(docs.length){
      DB.users.length=0;
      docs.forEach(fd=>{const{_updatedAt,...rest}=fd;DB.users.push(rest);});
      if(ST.user&&ST.user.id){
        const fresh=DB.users.find(u=>u.id===ST.user.id);
        if(fresh){ST.user=fresh;}
      }
      console.log('[preload] users 已載入',DB.users.length);
    }
  });
  fbLoad('rooms',docs=>{
    if(docs.length){
      DB.rooms.length=0;
      docs.sort((a,b)=>(a._order||0)-(b._order||0)).forEach(d=>{const{id,_updatedAt,_order,...r}=d;DB.rooms.push({id,...r});});
      console.log('[preload] rooms 已載入',DB.rooms.length,DB.rooms.map(r=>r.code).join(','));
    }
  });
}

// ════ 啟動時從 Firebase 讀回所有資料（全並行版本） ════
function loadAllFromFirebase(done, lightMode){
  if(!window._FB){done();return;}

  // ★ 整體最長等待：12 秒後強制完成，避免任何情況卡死
  let _allDone=false;
  const forceDone=()=>{if(!_allDone){_allDone=true;done();}};
  const _forceTimer=setTimeout(()=>{console.warn('[loadAll] 整體超時，強制完成');forceDone();},12000);

  // ★ 登入時 doLogin 已讀過 users，跳過重讀（由呼叫端傳入 skipUsers=true）
  // lightMode：學生/評審/監考只需核心資料，跳過 juryScores/teacherComments/deductions/blackSign

  // 用 fbLoad 包成 Promise
  const load=col=>new Promise(res=>{
    try{fbLoad(col,docs=>res(docs));}catch(e){res([]);}
  });

  // ── 並行讀取所有需要的集合 ──
  // ★ juryScores 在 allSettled.then 後串行讀取（確保 DB.rooms 已載入後才執行）
  const _loadJuryScores=async ()=>{
    if(!window._FB)return;
    DB.juryScores={};

    // ★ 學生快取機制：先嘗試從 localStorage 載入（避免 ~830 文件讀取）
    if(lightMode&&ST.role==='student'){
      try{
        const remoteVersions=await fetchSnapshotVersions();
        const needScores=shouldFetchFresh('scores',remoteVersions);
        if(!needScores){
          const cached=getCachedDataset('scores')||getCachedDataset('comments');
          const cacheHasContent=cached&&cached.juryScores&&Object.keys(cached.juryScores||{}).some(rid=>{
            const room=cached.juryScores[rid];
            return room&&Object.keys(room).length>0;
          });
          if(cacheHasContent){
            DB.juryScores=cached.juryScores||{};
            console.log('[student] juryScores 命中快取（version='+(remoteVersions.scores||'?')+'），跳過 Firebase 讀取');
            return;
          }
        }
        // 快取未命中或無內容：往下走 fresh load + 寫入快取
      }catch(e){console.warn('[student] 快取檢查失敗，改走 fresh load',e);}
    } else if(lightMode && (ST.role==='jury' || ST.role==='invigilator')){
      // 評審/監考：不需要 juryScores
      return;
    }
    // ★ 教師(lightMode)：需要 juryScores 看成績總表，不 return，往下走 fresh load

    try{
      if(window._FB._rest){
        // ★ 此時 allSettled 已完成，DB.rooms 已載入，直接用 roomId 讀 entries
        const roomIds=(DB.rooms||[]).map(r=>r.id).filter(Boolean);
        if(!roomIds.length){console.warn('[juryScores] DB.rooms 空，無法讀取成績');return;}
        await Promise.all(roomIds.map(async roomId=>{
          const entryDocs=await window._FB._list('juryScores/'+roomId+'/entries').catch(()=>[]);
          if(!entryDocs||!entryDocs.length)return;
          DB.juryScores[roomId]={};
          entryDocs.forEach(ed=>{
            const{id,_updatedAt,...jurors}=ed;
            if(!id)return;
            // ★ 過濾 null/非物件評審 key（FieldValue.delete() 在 REST 模式下殘留）
            const cleanJurors={};
            Object.entries(jurors).forEach(([k,v])=>{if(v&&typeof v==='object')cleanJurors[k]=v;});
            DB.juryScores[roomId][id]=cleanJurors;
          });
        }));
      } else {
        // SDK 模式：collection().get() 可正常列出所有 roomId 文件（即使無欄位）
        const db=window._FB.db;
        // 同時用 DB.rooms 補充（防止 Firestore 沒有父文件的 roomId）
        const roomIds=new Set();
        try{
          const roomSnap=await db.collection('juryScores').get();
          roomSnap.docs.forEach(d=>roomIds.add(d.id));
        }catch(e){}
        (DB.rooms||[]).forEach(r=>r.id&&roomIds.add(r.id));
        await Promise.all([...roomIds].map(async roomId=>{
          try{
            DB.juryScores[roomId]={};
            const entrySnap=await db.collection('juryScores').doc(roomId).collection('entries').get();
            entrySnap.forEach(ed=>{
              const raw=ed.data();const jurors={};
              Object.keys(raw).forEach(k=>{
                if(k.startsWith('_'))return;
                if(raw[k]&&typeof raw[k]==='object')jurors[k]=raw[k];
              });
              DB.juryScores[roomId][ed.id]=jurors;
            });
          }catch(e){delete DB.juryScores[roomId];}
        }));
      }
      // 清理沒有成績的考場
      Object.keys(DB.juryScores).forEach(r=>{
        if(!Object.keys(DB.juryScores[r]).length)delete DB.juryScores[r];
      });

      // ★ 自動合併「同姓名的重複評審 ID」（根源解決幽靈評審）
      //   情境：同一位評審用不同 juryId 進入考場（早期版本的隨機 ID + 後期穩定 ID 並存）
      //   邏輯：以 _jurorName 為合併鍵，所有同名 ID 合併到「JN_{roomId}_{name}」標準 key
      try{
        await _autoMergeSameNameJurors();
      }catch(e){console.warn('[juryScores] 自動合併失敗',e);}

      console.log('[juryScores] 載入完成 ✓ 考場數：',Object.keys(DB.juryScores).length,
        '總成績筆數：',Object.values(DB.juryScores).reduce((s,r)=>s+Object.keys(r).length,0));

      // ★ 學生：把 fresh-loaded 資料寫入快取，下次登入可用
      if(lightMode&&ST.role==='student'){
        const totalEntries=Object.values(DB.juryScores||{}).reduce((s,r)=>s+Object.keys(r||{}).length,0);
        if(totalEntries>0){
          try{
            const remoteVersions=await fetchSnapshotVersions();
            const snapshot={juryScores:DB.juryScores};
            setCachedDataset('scores',snapshot);
            setCachedDataset('comments',snapshot);
            const local=getLocalCacheVersions();
            local.scores=remoteVersions.scores||('local-'+Date.now());
            local.comments=remoteVersions.comments||local.scores;
            setLocalCacheVersions(local);
            console.log('[student] 寫入快取，總成績筆數：',totalEntries);
          }catch(e){console.warn('[student] 寫入快取失敗',e);}
        }
      }
    }catch(e){console.warn('[juryScores] 載入失敗',e);}
  };

  // ★ 自動合併同名評審：在記憶體合併 + 寫回 Firebase
  async function _autoMergeSameNameJurors(){
    if(!window._FB)return;
    let totalMerged=0,totalRoomsAffected=0;
    const fv=window._FB?.FieldValue;
    const db=window._FB?.db;
    const st=window._FB?.serverTimestamp;
    const isRest=window._FB?._rest;

    for(const roomId of Object.keys(DB.juryScores)){
      const room=DB.juryScores[roomId];
      let roomDirty=false;
      const fields=(typeof getRoomFields==='function'?getRoomFields(roomId):[{id:'scale'},{id:'assigned'},{id:'free'}]).map(f=>f.id);

      // ★ 統一判斷：是否有實際分數或評語
      const SYS_KEYS=new Set(['comment','absent']);
      const hasContent=(data)=>{
        if(!data||typeof data!=='object')return false;
        const hasScore=Object.keys(data).some(fk=>{
          if(fk.startsWith('_')||SYS_KEYS.has(fk))return false;
          const v=data[fk];
          return v!==undefined&&v!==''&&v!==null&&v!=='*';
        });
        const hasComment=data.comment&&String(data.comment).trim();
        return hasScore||hasComment;
      };

      for(const entryKey of Object.keys(room)){
        const entry=room[entryKey];
        if(!entry||typeof entry!=='object')continue;
        // 依姓名分組
        const byName={};
        const namelessIds=[]; // 無姓名的幽靈
        Object.entries(entry).forEach(([jid,data])=>{
          if(jid.startsWith('_'))return;
          if(!data||typeof data!=='object'){namelessIds.push(jid);return;}
          const name=(data._jurorName||'').trim();
          if(!name){
            // ★ 修正：無姓名但「有實際分數或評語」的記錄一律保留，避免誤刪真實成績
            //   （例如批次編輯/老師帳號評分等流程產生、尚未補上姓名的記錄）
            //   只有「無姓名且無內容」才視為幽靈刪除；要強制清理請用手動按鈕。
            const SYS_KEYS=new Set(['comment','absent']);
            const hasContent=Object.keys(data).some(fk=>{
              if(fk.startsWith('_'))return false;
              const v=data[fk];
              if(SYS_KEYS.has(fk))return fk==='comment'&&v&&String(v).trim();
              return v!==undefined&&v!==null&&v!=='';
            });
            if(!hasContent)namelessIds.push(jid); // 無姓名又無內容 → 幽靈
            return;
          }
          // ★ 有姓名的評審一律保留參與合併（即使暫時沒分數），
          //   避免誤刪剛登入但還沒打分的評審。
          //   若要清「有姓名無分數」的殘留，請管理員手動按「清理幽靈評審」按鈕。
          if(!byName[name])byName[name]=[];
          byName[name].push([jid,data]);
        });

        // 找出有重複的姓名
        const patch={};let entryDirty=false;
        for(const [name,records] of Object.entries(byName)){
          if(records.length<=1)continue;
          // 標準穩定 key
          const stableId='JN_'+roomId+'_'+String(name).trim().replace(/\s+/g,'').replace(/[^a-zA-Z0-9_\u4e00-\u9fff]/g,'');
          // 取最新版本：依 _localUpdatedAt 排序，後來的覆蓋先前
          records.sort((a,b)=>(a[1]._localUpdatedAt||0)-(b[1]._localUpdatedAt||0));
          const merged={_jurorName:name};
          records.forEach(([,data])=>{
            Object.keys(data).forEach(k=>{
              if(k==='_jurorName')return;
              const v=data[k];
              if(v!==undefined&&v!==null&&v!=='')merged[k]=v;
            });
          });
          merged._localUpdatedAt=Date.now();

          // 寫入記憶體
          DB.juryScores[roomId][entryKey][stableId]=merged;
          patch[stableId]=merged;

          // 刪除舊 key（除了 stableId 本身）
          records.forEach(([jid])=>{
            if(jid===stableId)return;
            delete DB.juryScores[roomId][entryKey][jid];
            if(isRest)patch[jid]=null;
            else if(fv?.delete)patch[jid]=fv.delete();
            else patch[jid]=null;
            totalMerged++;
          });
          entryDirty=true;
        }

        // ★ 刪除無姓名的幽靈
        namelessIds.forEach(jid=>{
          delete DB.juryScores[roomId][entryKey][jid];
          if(isRest)patch[jid]=null;
          else if(fv?.delete)patch[jid]=fv.delete();
          else patch[jid]=null;
          totalMerged++;
          entryDirty=true;
        });

        // ★ 自動執行不刪「有姓名但無分數」的評審（避免誤刪剛登入未打分的）
        //   若有此類殘留需清理，請管理員手動執行「清理幽靈評審」按鈕

        // ★ 寫回 Firebase
        //   策略：REST 模式無法真正刪除 field，會留下 nullValue，
        //   改採「整個文件覆寫」或「整個文件刪除」確保 Firebase 也乾淨
        if(entryDirty&&db){
          const cleanData={...DB.juryScores[roomId][entryKey]};
          Object.keys(cleanData).forEach(k=>{if(k.startsWith('_'))delete cleanData[k];});
          try{
            if(Object.keys(cleanData).length===0){
              // 整個 entry 沒有任何有效評審，直接刪除整個文件
              if(isRest){
                await window._FB._delete('juryScores/'+roomId+'/entries/'+entryKey).catch(()=>{});
              } else {
                await db.collection('juryScores').doc(roomId).collection('entries').doc(entryKey).delete().catch(()=>{});
              }
              delete DB.juryScores[roomId][entryKey];
            } else {
              cleanData._updatedAt=st?.()??new Date().toISOString();
              if(isRest){
                await window._FB._delete('juryScores/'+roomId+'/entries/'+entryKey).catch(()=>{});
                await window._FB._set('juryScores/'+roomId+'/entries/'+entryKey,cleanData);
              } else {
                await db.collection('juryScores').doc(roomId).collection('entries').doc(entryKey).set(cleanData);
              }
            }
            roomDirty=true;
          }catch(e){console.warn('[autoMerge] 寫回失敗',entryKey,e);}
        }
      }
      if(roomDirty)totalRoomsAffected++;
    }
    if(totalMerged>0){
      // 清空評審順序快取（合併後需重建）
      DB._jurorOrderCache={};
      console.log('[autoMerge] ✓ 自動合併 '+totalMerged+' 筆同名重複/幽靈評審記錄，影響 '+totalRoomsAffected+' 個考場');
    }
  }

  const tasks={
    config:   load('config'),
    rooms:    load('rooms'),
    classes:  load('classes'),
    instruments: load('instruments'),
    teacherStudents: load('teacherStudents'),
    disqualified: load('disqualified'),
    teacherTypeOverrides: load('teacherTypeOverrides'),
    liveExam: load('liveExam'),
    jurySignup: load('jurySignup'),
    jurySignupConfig: load('jurySignupConfig'),
    scheduleState: load('scheduleState'),
    // ★ 快取機制：學生/教師 + 快取版本一致時，跳過 scheduleSnapshots 載入
    scheduleSnapshots: (async()=>{
      if(lightMode&&(ST.role==='student'||ST.role==='teacher')){
        try{
          const remoteVersions=await fetchSnapshotVersions();
          if(!shouldFetchFresh('schedule',remoteVersions)){
            const cached=getCachedDataset('schedule');
            if(cached&&cached.scheduleSnapshots){
              console.log('['+ST.role+'] scheduleSnapshots 命中快取，跳過 Firebase 讀取');
              // ★ 回傳格式必須符合 load() 慣例：[{id, entries:[...], _updatedAt}]
              //   下游程式碼 (r.scheduleSnapshots.forEach) 用 d.entries 取陣列
              return Object.entries(cached.scheduleSnapshots).map(([id,arr])=>({id,entries:arr||[]}));
            }
          }
        }catch(e){console.warn('[cache] schedule 版本檢查失敗，改為直接載入',e);}
      }
      return load('scheduleSnapshots');
    })(),
    repInstChanges: lightMode ? Promise.resolve([]) : load('repInstChanges'),
    // lightMode 跳過的慢速集合（但學生需要 teacherComments 看自己評語）
    teacherComments: (lightMode && ST.role!=='student') ? Promise.resolve([]) : load('teacherComments'),
    deductions: (lightMode && ST.role!=='student' && ST.role!=='teacher') ? Promise.resolve([]) : load('deductions'),
    blackSign: (lightMode && ST.role!=='jury' && ST.role!=='invigilator') ? Promise.resolve([]) : load('blackSign'),
    pendingApprovals: load('pendingApprovals'), // ★ 90分以上審核資料，所有角色都需載入
    users: load('users'),
    // juryScores 在 allSettled.then 後才讀（確保 DB.rooms 已載入）
  };

  // ★ 修正 #A3：用 allSettled 確保單一集合失敗不影響其他集合
  Promise.allSettled(Object.entries(tasks).map(([k,p])=>p.then(v=>({k,v})).catch(e=>({k,v:[],err:e})))).then(settled=>{
    const r={};
    Object.keys(tasks).forEach(k=>r[k]=[]);
    settled.forEach(res=>{
      if(res.status==='fulfilled'&&res.value){r[res.value.k]=res.value.v||[];}
    });

    // — users —
    if(r.users.length){
      const alreadyFresh=DB._usersFreshAt&&(Date.now()-DB._usersFreshAt<60000)&&DB.users.length>0;
      if(!alreadyFresh){
        DB.users.length=0;
        r.users.forEach(fd=>{const{_updatedAt,...rest}=fd;DB.users.push(rest);});
      }
      if(ST.user){const fresh=DB.users.find(u=>u.id===ST.user.id);if(fresh)ST.user=fresh;}
    }
    // ★ 費用優化：移除所有 else 分支的預設資料寫入，避免每次首次連線大量觸發 Firebase 寫入費用

    // — config —
    const cfg=r.config.find(d=>d.id==='main');
    if(cfg){
      const{id,_updatedAt,...rest}=cfg;
      if(rest.weights)DB.config.weights=rest.weights;
      if(rest.scoreCaps)DB.config.scoreCaps=rest.scoreCaps;
      if(rest.hardCap!=null)DB.config.hardCap=rest.hardCap;
      if(rest.trimRules)DB.config.trimRules=rest.trimRules;
      if(rest.pages)Object.assign(DB.config.pages,rest.pages);
      if(rest.studentAccess)Object.assign(DB.config.studentAccess,rest.studentAccess);
      if(rest.teacherAccess)Object.assign(DB.config.teacherAccess,rest.teacherAccess);
      if(DB.config.teacherAccess['jury-signup']===undefined)DB.config.teacherAccess['jury-signup']=true;
      if(DB.config.teacherAccess['tea-jury-comments']===undefined)DB.config.teacherAccess['tea-jury-comments']=false;
      // ★ 遷移：舊資料用 stu-schedule，新版改為 tea-schedule
      if(DB.config.teacherAccess['stu-schedule']!==undefined&&DB.config.teacherAccess['tea-schedule']===undefined){
        DB.config.teacherAccess['tea-schedule']=DB.config.teacherAccess['stu-schedule'];
      }
      delete DB.config.teacherAccess['stu-schedule'];
      if(DB.config.teacherAccess['tea-schedule']===undefined)DB.config.teacherAccess['tea-schedule']=false;
      if(rest.repHint)DB.config.repHint=rest.repHint;
      if(rest.tyTitle)DB.config.tyTitle=rest.tyTitle;
      if(rest.tyText)DB.config.tyText=rest.tyText;
      if(rest.teacherScheduleClosedMsg!==undefined)DB.config.teacherScheduleClosedMsg=rest.teacherScheduleClosedMsg;
      if(rest.instRestrict)DB.config.instRestrict=rest.instRestrict;
      if(rest.instRestrictMsg)DB.config.instRestrictMsg=rest.instRestrictMsg;
      if(rest.repConfirmMsg!==undefined)DB.config.repConfirmMsg=rest.repConfirmMsg;
      if(rest.pendingMsg)DB.config.pendingMsg=rest.pendingMsg;
      if(rest.bulletin)Object.assign(DB.config.bulletin,rest.bulletin);
      if(rest.examRules)Object.assign(DB.config.examRules,rest.examRules);
      if(rest.examRules)Object.assign(DB.config.examRules,rest.examRules);
      if(rest.assignedPieces!==undefined)DB.config.assignedPieces=rest.assignedPieces;
      if(rest.assignedPiecesRules!==undefined)DB.config.assignedPiecesRules=rest.assignedPiecesRules||[];
      if(rest.resultsPublished!==undefined)DB.config.resultsPublished=rest.resultsPublished; // ★ 需求4
      if(rest.resultsPublishedAt!==undefined)DB.config.resultsPublishedAt=rest.resultsPublishedAt; // ★ 需求4
      if(rest.scaleRules)DB.config.scaleRules=rest.scaleRules;                     // ★ 修正：音階調性規則先前漏載
      if(rest.roomScaleMode)DB.config.roomScaleMode=rest.roomScaleMode;            // ★ 修正
      if(rest.liveScreenCrossDevice!==undefined)DB.config.liveScreenCrossDevice=rest.liveScreenCrossDevice; // ★ 修正
    }
    // ★ 音階規則獨立文件（優先於 main 內的舊資料）
    const sclDoc=r.config.find(d=>d.id==='scaleRules');
    if(sclDoc){
      if(sclDoc.rules)DB.config.scaleRules=sclDoc.rules;
      if(sclDoc.roomScaleMode)DB.config.roomScaleMode=sclDoc.roomScaleMode;
      if(sclDoc.liveScreenCrossDevice!==undefined)DB.config.liveScreenCrossDevice=sclDoc.liveScreenCrossDevice;
      console.log('[音階規則] 已從 config/scaleRules 載入，規則數：',Object.keys(DB.config.scaleRules||{}).length);
      // ★ 若設定頁已先渲染（草稿卡住空資料），載入後強制以新資料重繪
      try{_sclDraft=null;if(typeof renderScaleRules==='function')renderScaleRules(false);}catch(e){}
    }

    // — rooms —
    if(r.rooms.length){
      DB.rooms.length=0;
      r.rooms.sort((a,b)=>(a._order||0)-(b._order||0));
      r.rooms.forEach(d=>{const{id,_updatedAt,_order,...rm}=d;DB.rooms.push({id,...rm});});
    }

    // — classes —
    if(r.classes.length){
      const cl=r.classes.find(d=>d.id==='main');
      if(cl&&cl.list)DB.classes.splice(0,DB.classes.length,...cl.list);
    }

    // — instruments —
    if(r.instruments.length){
      const cats=r.instruments.find(d=>d.id==='categories');
      const items=r.instruments.find(d=>d.id==='items');
      if(cats&&cats.list)DB.instruments.categories=cats.list;
      if(items&&items.list)DB.instruments.items=items.list;
    }

    // — teacherStudents —
    if(r.teacherStudents.length){
      r.teacherStudents.forEach(d=>{if(d.id)DB.teacherStudents[d.id]=(d.list||d.students||[]);});
    }

    // — disqualified —
    r.disqualified.forEach(d=>{const{id,_updatedAt,...rest}=d;DB.disqualified[id]=rest;});
    if(r.teacherTypeOverrides)r.teacherTypeOverrides.forEach(d=>{const{id,_updatedAt,...rest}=d;DB.teacherTypeOverrides[id]=rest;});

    // — teacherComments —
    r.teacherComments.forEach(d=>{const{id,_updatedAt,...rest}=d;DB.teacherComments[id]=rest;});

    // — pendingApprovals — ★ 90分以上審核資料
    if(r.pendingApprovals){
      DB.pendingApprovals={};
      r.pendingApprovals.forEach(d=>{const{id,_updatedAt,...rest}=d;DB.pendingApprovals[id]=rest;});
    }

    // — deductions —
    (r.deductions||[]).forEach(d=>{const{id,_updatedAt,...rest}=d;DB.deductions[id]=rest;});
    console.log('[載入] deductions 筆數：',Object.keys(DB.deductions).length,'（角色：'+ST.role+'）');

    // — blackSign —
    r.blackSign.forEach(d=>{const{id,_updatedAt,...rest}=d;DB.blackSign[id]=rest;});

    // — liveExam —
    r.liveExam.forEach(d=>{const{id,...rest}=d;DB.liveExam[id]=rest;});

    // — jurySignup —
    r.jurySignup.forEach(d=>{const{id,_updatedAt,...rest}=d;DB.jurySignup[id]=rest;});

    // — repInstChanges（需求1：樂器異動通知） —
    if(r.repInstChanges){
      DB.repInstChanges={};
      r.repInstChanges.forEach(d=>{const{id,_updatedAt,...rest}=d;DB.repInstChanges[id]=rest;});
    }

    // — jurySignupConfig —
    { const _tr=r.jurySignupConfig.find(d=>d.id==='teacherRooms'); DB.teacherJuryRooms=(_tr&&_tr.map&&typeof _tr.map==='object')?_tr.map:{}; }
    const jscfg=r.jurySignupConfig.find(d=>d.id==='main');
    if(jscfg){
      if(jscfg.note!==undefined)DB.config.jurySignupNote=jscfg.note;
      if(jscfg.options)DB.config.jurySignupOptions=jscfg.options;
      DB.config.jurySignupGroups=Array.isArray(jscfg.linkGroups)?jscfg.linkGroups:[];
      DB.config.jurySignupLocked=!!jscfg.locked;
      DB.config.jurySignupLockedAt=jscfg.lockedAt||'';
      DB.config.jurySignupLockedBy=jscfg.lockedBy||'';
    }

    // — scheduleState（同步快照，不阻塞主流程） —
    const stateDoc=r.scheduleState.find(d=>d.id==='main');
    const snapDoc=r.scheduleState.find(d=>d.id==='snapshot');
    if(stateDoc&&stateDoc.data){try{_applyScheduleState(JSON.parse(stateDoc.data));}catch(e){}}
    // ★ 修正 #F1：優先讀取分拆的 scheduleSnapshots collection
    if(r.scheduleSnapshots&&r.scheduleSnapshots.length){
      DB.savedScheduleSnapshot={};
      r.scheduleSnapshots.forEach(d=>{
        const{id,_updatedAt,_savedAt,entries,...rest}=d;
        DB.savedScheduleSnapshot[id]=entries||rest.data||[];
      });
      // ★ 防護：後台每次儲存都會同時存一份「完整備份」（scheduleState/snapshot）。
      //   舊版畫面（學生等）的自動清理／寫回，只會改各考場的名單文件，不會動備份；
      //   所以載入時用備份核對：某個考場的名單成員與備份不同，就以備份為準（管理員另外把名單文件寫回修復）。
      try{
        if(snapDoc&&snapDoc.data){
          const master=JSON.parse(snapDoc.data);
          const healed=[];
          Object.keys(master).forEach(rid=>{
            const m=master[rid];
            if(!Array.isArray(m))return;                                  // 例如 _ver
            if(!DB.rooms.some(r=>r.id===rid))return;                      // 已刪除的考場不還原
            if(!Object.prototype.hasOwnProperty.call(DB.savedScheduleSnapshot,rid))return; // 名單文件不存在（例如已重置）不還原
            if(_snapKeySig(DB.savedScheduleSnapshot[rid])!==_snapKeySig(m)){
              DB.savedScheduleSnapshot[rid]=m;healed.push(rid);
            }
          });
          if(healed.length){
            console.warn('[snapshot] 偵測到考場名單與備份不一致，已改用備份：',healed.join(','));
            window._snapshotHealedRooms=healed;
            if(window._FB&&ST.role==='admin'){
              healed.forEach(rid=>fbSet('scheduleSnapshots',rid,{entries:DB.savedScheduleSnapshot[rid],_savedAt:new Date().toISOString()}));
            }
          }
        }
      }catch(e){console.warn('[snapshot] 備份核對失敗',e&&e.message);}
      // ★ 學生/教師：把載入結果寫入快取（下次同版本時跳過 Firebase 讀取）
      if(lightMode&&(ST.role==='student'||ST.role==='teacher')){
        try{
          (async()=>{
            const remoteVersions=await fetchSnapshotVersions();
            setCachedDataset('schedule',{scheduleSnapshots:DB.savedScheduleSnapshot});
            const local=getLocalCacheVersions();
            // ★ 即使遠端沒有版本（管理員未公告），也設本地版本以避免反覆 fresh load
            local.schedule=remoteVersions.schedule||('local-'+Date.now());
            setLocalCacheVersions(local);
          })();
        }catch(e){}
      }
    } else if(snapDoc&&snapDoc.data){
      // 向下相容舊版 snapshot
      try{DB.savedScheduleSnapshot=JSON.parse(snapDoc.data);}catch(e){}
    }
    // ★ 修正：載入後自動去重（清理「同一學生同一修別在多考場」的歷史殘留資料）
    try{
      if(DB.savedScheduleSnapshot){
        // ★ 先深拷貝原始資料（避免邊讀邊改造成 race）
        const original={};
        Object.keys(DB.savedScheduleSnapshot).forEach(roomId=>{
          original[roomId]=(DB.savedScheduleSnapshot[roomId]||[]).slice();
        });
        const orderedRoomIds=[
          ...DB.rooms.map(r=>r.id),
          ...Object.keys(original).filter(id=>!DB.rooms.some(r=>r.id===id))
        ];
        const cleaned={};
        const claimed=new Set();
        const dirtyRooms=new Set();
        let dupCount=0;
        // ★ 修正：手動指派（_forceInclude）的「特例」可以同時出現在多個考場（例如同一主修要考兩次），不可清掉。
        //   只清理：①同一考場內重複的同一筆 ②非手動的重複（保留考場順序第一個）③已被手動指派到別處的非手動殘留
        // 第一輪：手動指派的全部保留（同一考場內重複才去掉）
        const forcedKeys=new Set();
        orderedRoomIds.forEach(roomId=>{
          const seenInRoom=new Set();
          (original[roomId]||[]).forEach(e=>{
            if(!e._forceInclude)return;
            const key=e.studentId+'_'+e.type;
            if(seenInRoom.has(key)){dupCount++;dirtyRooms.add(roomId);return;}
            seenInRoom.add(key);forcedKeys.add(key);
            if(!cleaned[roomId])cleaned[roomId]=[];
            cleaned[roomId].push(e);
          });
        });
        // 第二輪：非手動的，依考場順序取「第一個匹配」；若該修別已有手動指派則不保留
        orderedRoomIds.forEach(roomId=>{
          (original[roomId]||[]).forEach(e=>{
            if(e._forceInclude)return; // 已處理
            const key=e.studentId+'_'+e.type;
            if(forcedKeys.has(key)||claimed.has(key)){dupCount++;dirtyRooms.add(roomId);return;}
            claimed.add(key);
            if(!cleaned[roomId])cleaned[roomId]=[];
            cleaned[roomId].push(e);
          });
        });
        // 各考場維持原本的出場順序（第一輪、第二輪分開放入會打亂順序）
        Object.keys(cleaned).forEach(roomId=>{
          const idx=new Map((original[roomId]||[]).map((e,i)=>[e,i]));
          cleaned[roomId].sort((x,y)=>(idx.get(x)??0)-(idx.get(y)??0));
        });
        // 確保沒有遺漏的考場 key
        Object.keys(original).forEach(roomId=>{
          if(!cleaned[roomId])cleaned[roomId]=[];
        });
        DB.savedScheduleSnapshot=cleaned;
        if(dupCount>0){
          console.log('[snapshot] 自動清理',dupCount,'筆重複學生分配（同一修別出現在多考場）');
          // ★ 修正：只有管理員可以把修復後的結果寫回（其他角色的畫面可能是過期資料，不可寫入）
          if(window._FB&&ST.role==='admin'){
            dirtyRooms.forEach(roomId=>{
              fbSet('scheduleSnapshots',roomId,{entries:DB.savedScheduleSnapshot[roomId]||[],_savedAt:new Date().toISOString()});
            });
            console.log('[snapshot] 已寫回',dirtyRooms.size,'個考場到 Firebase');
          }
        }
      }
    }catch(e){console.warn('[snapshot] 去重失敗',e);}

    // ★ 其他集合已全部載入；接著讀 juryScores（此時 DB.rooms 已有資料）
    clearTimeout(_forceTimer);
    // ★ 在所有其他集合載入完後，才讀 juryScores（確保 DB.rooms 已有資料）
    _loadJuryScores().finally(()=>forceDone());

  }).catch(e=>{
    console.warn('[loadAll] Promise.all 失敗',e);
    clearTimeout(_forceTimer);
    forceDone();
  });
}

function launchApp(){
  // ★ 清除上一個使用者可能殘留的渲染（防止 session 切換時看到舊畫面）
  const nav=document.getElementById('nav');
  if(nav)nav.innerHTML='';
  document.querySelectorAll('.pg').forEach(pg=>pg.classList.remove('on'));

  document.getElementById('login-screen').classList.add('gone');
  document.getElementById('app').classList.add('on');
  document.getElementById('role-pill').textContent={admin:'管理員・教師',teacher:'教師',student:'學生',jury:'評審',invigilator:'監考'}[ST.role]||'';
  document.getElementById('tb-uname').textContent=ST.user.name;
  // 顯示載入提示
  const loadEl=document.createElement('div');
  loadEl.id='fb-loading';
  loadEl.style.cssText='position:fixed;inset:0;background:rgba(24,21,15,.55);z-index:9999;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:12px';
  loadEl.innerHTML='<div style="font-family:\'DM Mono\',monospace;font-size:13px;color:var(--gold);letter-spacing:3px" id="fb-load-msg">連線中...</div><div style="width:160px;height:3px;background:var(--border);border-radius:3px"><div id="fb-bar" style="height:100%;width:0%;background:var(--gold);border-radius:3px;transition:width .3s"></div></div>';
  document.body.appendChild(loadEl);
  const bar=document.getElementById('fb-bar');
  const loadMsg=document.getElementById('fb-load-msg');
  // ★ 效能修正③：更快的進度動畫，讓使用者感覺更流暢
  let prog=0;
  const progTimer=setInterval(()=>{
    prog=Math.min(prog+(prog<30?12:prog<70?6:2),92);
    if(bar)bar.style.width=prog+'%';
  },100);
  // ★ 等匿名 Auth 完成後再讀 Firestore
  const authWait = window._fbAuthReady || Promise.resolve(null);
  authWait.then(()=>{
    if(loadMsg)loadMsg.textContent='載入資料中...';
    // ★ 效能修正③：非管理員角色（學生/評審/監考）只需要最少資料集，快速完成
    const isLightRole=ST.role==='student'||ST.role==='jury'||ST.role==='invigilator';
    loadAllFromFirebase(()=>{
      clearInterval(progTimer);if(bar)bar.style.width='100%';
      setTimeout(()=>{
        loadEl.remove();
        // ★ #8 嘗試恢復管理員 session（重整後自動登回）
        if(window._pendingAdminRestore){
          const sess=window._pendingAdminRestore;
          window._pendingAdminRestore=null;
          const u=DB.users.find(x=>x.id===sess.id&&x.role==='admin');
          if(u){
            ST.user=u;ST.role='admin';
            document.getElementById('role-pill').textContent='管理員・教師';
            document.getElementById('tb-uname').textContent=u.name;
          }
        }
        buildNav();initDropdowns();renderAll();setTimeout(navFirst,80);
        // ★ 管理員：排程狀態已在記憶體，立即套用（不需要延遲）
        if(ST.role==='admin')schLoadSchedule();
        // ★ 延遲啟動輪詢監聽（不阻塞首屏渲染）
        setTimeout(()=>{
          if(window._startJuryListener)window._startJuryListener();
          // ★ 離線化方案：已停用 _startLiveExamListener（liveExam 不再雲端同步）
        },500);
        // ★ 改進 A+C：評審進場時一次性讀取自己考場的歷史分數（不啟動輪詢）
        //   ★ 離線化修正：先還原 localStorage 本機分數，再從 Firebase 補上「本機沒有」的部分
        //                 避免 Firebase 上的舊版本覆蓋掉本機未上傳的新分數
        if(ST.role==='jury'&&ST.juryRoom?.id&&window._FB){
          // ── Step 1: 立即從 localStorage 還原本機分數（不等 Firebase）──
          try{
            const myJurorId=ST.juryId;
            const roomId=ST.juryRoom.id;
            if(myJurorId){
              if(!DB.juryScores[roomId])DB.juryScores[roomId]={};
              let restoredCount=0;
              // ★ Bug 修正：原本用 split('_') 拆解 lsKey 會在 studentId/roomId 含底線時切錯
              //   例如 lsKey='jury_r1730_s1730_5_major_JN_r1730_王小明'，split 會切出 7 段
              //   導致 entryKey 變成 's1730_5'（漏掉 _major），jurorId 變成 'major_JN_r1730_王小明'
              //   修正：用「右側 myJurorId 的位置」反向切割，不依賴 split 段數
              const myJurorIdSuffix='_'+myJurorId;
              for(let i=0;i<localStorage.length;i++){
                const key=localStorage.key(i);
                if(!key||!key.startsWith('jury_'))continue;
                if(!key.endsWith(myJurorIdSuffix))continue;
                try{
                  const data=JSON.parse(localStorage.getItem(key)||'null');
                  if(!data||typeof data!=='object')continue;
                  // 去頭 'jury_' 與去尾 '_{myJurorId}'，剩下是 'roomId_studentId_type'
                  const middle=key.slice(5, key.length-myJurorIdSuffix.length);
                  // 從左找第一個 '_' 切出 roomId（roomId 格式 r{timestamp} 沒底線，安全）
                  const firstUnderscore=middle.indexOf('_');
                  if(firstUnderscore<0)continue;
                  const lsRoomId=middle.slice(0,firstUnderscore);
                  const entryKey=middle.slice(firstUnderscore+1); // 'studentId_type'
                  if(!entryKey)continue;
                  if(lsRoomId!==roomId)continue; // 只還原本考場
                  if(!DB.juryScores[lsRoomId])DB.juryScores[lsRoomId]={};
                  if(!DB.juryScores[lsRoomId][entryKey])DB.juryScores[lsRoomId][entryKey]={};
                  // ★ 永遠以 localStorage 為真相（離線優先架構）
                  DB.juryScores[lsRoomId][entryKey][myJurorId]=data;
                  restoredCount++;
                }catch(e){console.warn('[jury restore] 解析 lsKey 失敗:',key,e);}
              }
              if(restoredCount>0){
                console.log('[jury] 已從 localStorage 還原 '+restoredCount+' 筆本機分數');
                // ★ 不論 pg-jury 是否已 on，都嘗試 render（navFirst 80ms 後可能還沒切過去）
                //   若元素還沒準備好，renderJuryTable 自己會 return（line 5534）
                setTimeout(()=>{
                  try{if(typeof renderJuryTable==='function')renderJuryTable();}catch(e){}
                },150); // 等 navFirst (80ms) 切過去 + tbody DOM 就緒
              }
            }
          }catch(e){console.warn('[jury] 還原本機分數失敗',e);}

          // ── Step 2: 從 Firebase 補上「本機完全沒打過」的歷史分數（不覆蓋本機資料）──
          setTimeout(async()=>{
            try{
              const roomId=ST.juryRoom.id;
              const myJurorId=ST.juryId;
              const myJurorName=ST.juryName;
              if(typeof _fsList==='function'){
                const docs=await _fsList('juryScores/'+roomId+'/entries');
                if(!DB.juryScores[roomId])DB.juryScores[roomId]={};
                let mergedCount=0;
                let ghostMergedCount=0;
                const ghostIdsToDelete=new Set(); // 待刪的幽靈 ID
                docs.forEach(d=>{
                  const{id,...rest}=d;
                  if(!DB.juryScores[roomId][id])DB.juryScores[roomId][id]={};
                  // ★ 對每位評審分別處理
                  Object.keys(rest).forEach(jurorKey=>{
                    if(jurorKey.startsWith('_'))return;
                    if(!rest[jurorKey]||typeof rest[jurorKey]!=='object')return;
                    const remoteData=rest[jurorKey];

                    // ★ Case 1：「自己」的分數 → 本機才是最新，不覆蓋
                    if(jurorKey===myJurorId){
                      if(!DB.juryScores[roomId][id][jurorKey]){
                        DB.juryScores[roomId][id][jurorKey]=remoteData;
                        mergedCount++;
                      }
                      return;
                    }

                    // ★ Case 2：「同名但 ID 不同」→ 幽靈評審，自動合併到自己
                    //   這發生於：同一位評審用不同裝置/不同 session 進入過考場
                    //   合併策略：把 ghost 資料併入自己的 stableId
                    if(myJurorName && remoteData._jurorName === myJurorName){
                      console.log('[ghost merge] 偵測到幽靈評審',jurorKey,'→ 合併到',myJurorId,'(entry:',id,')');
                      // 合併：以「自己現有資料」為主，缺欄位才從 ghost 補
                      const myExisting=DB.juryScores[roomId][id][myJurorId]||{};
                      const merged={...remoteData,...myExisting,_jurorName:myJurorName};
                      DB.juryScores[roomId][id][myJurorId]=merged;
                      // 標記 ghost 為待刪
                      delete DB.juryScores[roomId][id][jurorKey];
                      ghostIdsToDelete.add(id+'|'+jurorKey);
                      ghostMergedCount++;
                      // ★ 把合併後的資料寫回 localStorage 並標記 pending
                      //   （送出時會上傳，順帶把 ghost 從 Firebase 刪除）
                      try{
                        const lsKey=`jury_${roomId}_${id}_${myJurorId}`;
                        merged._localUpdatedAt=Date.now();
                        localStorage.setItem(lsKey,JSON.stringify(merged));
                        markPending(lsKey);
                      }catch(e){}
                      return;
                    }

                    // ★ Case 3：其他評審的分數 → 照常帶進來（顯示用）
                    DB.juryScores[roomId][id][jurorKey]=remoteData;
                  });
                });

                // ★ 把待刪的 ghost ID 從 Firebase 真實刪除（背景執行，不阻塞）
                if(ghostIdsToDelete.size > 0 && navigator.onLine && window._FB){
                  setTimeout(()=>{
                    ghostIdsToDelete.forEach(async key=>{
                      const [entryId,ghostId] = key.split('|');
                      try{
                        // 用 set + null 的方式刪除欄位（REST 模式下沒有 FieldValue.delete）
                        const patch={};
                        patch[ghostId]=null;
                        if(window._FB._rest){
                          await window._FB._set('juryScores/'+roomId+'/entries/'+entryId,patch);
                        }else{
                          const {db,FieldValue,serverTimestamp}=window._FB;
                          const realPatch={};
                          realPatch[ghostId]=FieldValue?.delete?.()??null;
                          realPatch._updatedAt=serverTimestamp?.()??new Date().toISOString();
                          await db.collection('juryScores').doc(roomId).collection('entries').doc(entryId).set(realPatch,{merge:true});
                        }
                        console.log('[ghost merge] 已刪除幽靈評審',ghostId,'(entry:',entryId,')');
                      }catch(e){console.warn('[ghost merge] 刪除失敗',ghostId,e);}
                    });
                  },1500);
                }

                if(document.getElementById('pg-jury')?.classList.contains('on'))renderJuryTable();
                console.log('[jury] Firebase 補讀完成，本機新增',mergedCount,'筆，合併幽靈評審',ghostMergedCount,'筆');
                if(ghostMergedCount>0){
                  showToast(`已自動合併 ${ghostMergedCount} 筆先前的評分紀錄 ✓`,'ok');
                }
              }
            }catch(e){console.warn('[jury] 歷史分數載入失敗',e);}
          },800);
        }
        // ★ 學生快取邏輯已整合進主流程 _loadJuryScores（見上方），此處只保留教師延遲載入評語
        if(ST.role==='teacher'&&window._FB){
          // 教師走完整載入，已在主流程中讀取 juryScores，此處不需要額外動作
          // 但需要在資料就緒後重新渲染相關頁面
          setTimeout(()=>{
            if(typeof renderTeaJuryComments==='function')renderTeaJuryComments();
            if(typeof renderLiveResults==='function')renderLiveResults();
          },300);
        }
        if(ST.role==='student'&&window._FB){
          // 學生主流程已透過 _loadJuryScores 讀取（含快取），此處只觸發頁面渲染
          setTimeout(()=>{
            if(typeof renderScoresPage==='function')renderScoresPage();
            if(typeof renderLiveResults==='function')renderLiveResults();
          },300);
        }
        // ★ 修正 #O2：進入頁面時若已連線且有 pending，主動 sync 一次
        //   ★ 離線化修正：原本 sync 完後會做「localStorage merge 回 DB」的還原邏輯，
        //                 但該邏輯已移到 launchApp 上方（評審進場時立即還原），
        //                 此處只保留 sync 動作（把任何遺留的 pending 補傳）
        setTimeout(()=>{
          if(navigator.onLine&&window._FB&&typeof syncPendingToFirebase==='function'){
            syncPendingToFirebase();
          }
        },2000);
      },200);
    },isLightRole);
  });
}

// ════════════════════════════════════════════════
// NAV
// ════════════════════════════════════════════════
const NAV_MAP = {
  student:[
    {label:'曲目填寫',page:'rep'},
    {label:'評語',page:'scores'},
    {label:'考試順序',page:'stu-schedule'},
    {label:'考試規則與指定曲',page:'exam-rules'},
    {label:'成績總表',page:'live-results'},
  ],
  teacher:[{label:'平時評量',page:'teacher'},{label:'考試順序',page:'tea-schedule'},{label:'考試規則與指定曲',page:'exam-rules'},{label:'成績總表',page:'live-results'},{label:'學生評語',page:'tea-jury-comments'}],
  jury:[{label:'現場評分',page:'jury'}],
  invigilator:[{label:'監考管理',page:'invigilator'}],
  admin:[
    {label:'管理後台',page:'admin'},
    {label:'考試排程',page:'schedule'},
    {label:'術科成績',page:'results'},
    {label:'成績總表',page:'admin-results'},
    {label:'平時評量',page:'teacher'},
    {label:'現場評分',page:'jury'},
    {label:'監考管理',page:'invigilator'},
  ],
};

function buildNav(){
  const nav=document.getElementById('tb-nav');
  nav.innerHTML='';
  let items=(NAV_MAP[ST.role]||[]);
  if(ST.role==='student'){
    items=items.filter(item=>{
      const acc=DB.config.studentAccess;
      return acc[item.page]!==false; // false=完全隱藏；true或'pending'=顯示
    });
  }
  if(ST.role==='teacher'){
    items=items.filter(item=>{
      const acc=DB.config.teacherAccess;
      return acc[item.page]!==false;
    });
  }
  items.forEach((item,i)=>{
    const b=document.createElement('button');
    b.className='nb';b.textContent=item.label;b.dataset.page=item.page;
    b.onclick=()=>{
      nav.querySelectorAll('.nb').forEach(x=>x.classList.remove('on'));b.classList.add('on');
      // ★ 若為 pending，顯示提示頁而非正式頁面（管理員不受此限制，後台一律可見）
      if(ST.role==='admin'){
        showPage(item.page);
        return;
      }
      const accKey=ST.role==='student'?'studentAccess':'teacherAccess';
      const accVal=DB.config[accKey]?.[item.page];
      if(accVal==='pending'){
        showPendingPage(item.page,item.label);
      } else {
        showPage(item.page);
      }
    };
    nav.appendChild(b);
  });
}

function showPendingPage(pageId,label){
  document.querySelectorAll('.pg').forEach(p=>p.classList.remove('on'));
  // 顯示或建立 pending 佔位頁
  let pp=document.getElementById('pg-pending');
  if(!pp){
    pp=document.createElement('div');pp.id='pg-pending';pp.className='pg';
    document.querySelector('.main').appendChild(pp);
  }
  const msg=(DB.config.pendingMsg?.[pageId])||'此功能尚未開放，請等候管理員公告。';
  pp.innerHTML=`<div class="ph"><h1>${label}</h1><span>Not Yet Available</span></div>
    <div class="card" style="text-align:center;padding:40px 24px">
      <div style="font-size:36px;margin-bottom:14px">🔒</div>
      <div style="font-family:Cormorant Garamond,serif;font-size:22px;font-weight:300;margin-bottom:12px">尚未開放</div>
      <div style="font-size:13px;line-height:1.9;color:var(--muted);max-width:400px;margin:0 auto">${msg}</div>
    </div>`;
  pp.classList.add('on');
}
window.showPendingPage=showPendingPage;

function navFirst(){const f=document.querySelector('.nb');if(f)f.click();}
function showPage(id){
  // ★ #3 教師角色也需要檢查 pending 狀態
  if(ST.role==='teacher'){
    const accVal=DB.config.teacherAccess?.[id];
    if(accVal==='pending'){const label=document.querySelector(`.nb[data-page="${id}"]`)?.textContent||id;showPendingPage(id,label);return;}
    if(accVal===false){return;}
  }
  document.querySelectorAll('.pg').forEach(p=>p.classList.remove('on'));
  document.getElementById('pg-'+id)?.classList.add('on');
  if(id==='jury'){if(ST.role==='admin')initJuryAdminRoomBar();renderJuryTable();}
  if(id==='tea-schedule')renderTeaSchedulePage();
  if(id==='invigilator')renderInvigPage();
  // ★ 效能優化：切換到排程/成績頁時才 render（避免 renderAll 重複渲染）
  if(id==='schedule')renderSchedule();
  if(id==='results')renderResults();
  if(id==='live-results')renderLiveResults(); // ★ Bug8
  if(id==='admin-results')renderAdminResults(); // ★ 管理員成績總表
  if(id==='tea-jury-comments')renderTeaJuryComments(); // ★ 教師查看學生評語
  // ★ 切換到管理後台時重新診斷連動警告
  if(id==='admin'&&ST.role==='admin')_renderAdminLinkageWarnings();
  // ★ 進入考試規則頁時初始化並渲染
  if(id==='exam-rules')renderExamRulesPage();
}

// ════════════════════════════════════════════════
// DROPDOWNS INIT
// ════════════════════════════════════════════════
function initDropdowns(){
  // Rep instrument selects — 注意選修的 id 是 r-elec-cat 不是 r-elective-cat
  const catIds={major:'r-major-cat', minor:'r-minor-cat', elective:'r-elec-cat'};
  ['major','minor','elective'].forEach(t=>{
    const s=document.getElementById(catIds[t]);if(!s)return;
    while(s.options.length>1)s.remove(1);
    DB.instruments.categories.sort((a,b)=>a.order-b.order).forEach(c=>s.appendChild(new Option(c.name,c.id)));
  });
  // Lookup
  const li=document.getElementById('lookup-inst');
  if(li){li.innerHTML='<option value="">全部樂器</option>';DB.instruments.items.forEach(i=>li.appendChild(new Option(i.name,i.id)));}
  const lr=document.getElementById('lookup-room');
  if(lr){lr.innerHTML='<option value="">全部考場</option>';DB.rooms.forEach(r=>lr.appendChild(new Option(r.name,r.id)));}
  // Teacher class
  const tc=document.getElementById('tea-class');
  if(tc){const _v=tc.value;while(tc.options.length>1)tc.remove(1);DB.classes.forEach(c=>tc.appendChild(new Option(c,c)));tc.value=_v;}
  // Admin class filter
  const acf=document.getElementById('admin-class-filter');
  if(acf){const _v=acf.value;while(acf.options.length>1)acf.remove(1);DB.classes.forEach(c=>acf.appendChild(new Option(c,c)));acf.value=_v;}
  // Admin instrument filter
  const aif=document.getElementById('admin-inst-filter');
  if(aif){const _v=aif.value;aif.innerHTML='<option value="">全部樂器</option>';DB.instruments.items.forEach(i=>aif.appendChild(new Option(i.name,i.id)));aif.value=_v;}
  renderAdminStudents();
  // Room selects (result only; schedule now uses room tab buttons)
  const rs=document.getElementById('result-room');
  if(rs){const _v=rs.value;rs.innerHTML='<option value="">選擇考場</option>';DB.rooms.forEach(r=>rs.appendChild(new Option(r.name,r.id)));rs.value=_v;}
  // ★ Bug8：成績總表考場/班級下拉初始化
  const lrRoom=document.getElementById('lr-room');
  if(lrRoom){const _v=lrRoom.value;lrRoom.innerHTML='<option value="">全部考場</option>';DB.rooms.forEach(r=>lrRoom.appendChild(new Option(r.name,r.id)));lrRoom.value=_v;}
  const lrClass=document.getElementById('lr-class');
  if(lrClass){const _v=lrClass.value;lrClass.innerHTML='<option value="">全部班級</option>';DB.classes.forEach(c=>lrClass.appendChild(new Option(c,c)));lrClass.value=_v;}
  // ★ 管理員成績總表下拉初始化
  const arRoom=document.getElementById('ar-room');
  if(arRoom){const _v=arRoom.value;arRoom.innerHTML='<option value="">全部考場</option>';DB.rooms.forEach(r=>arRoom.appendChild(new Option(r.name,r.id)));arRoom.value=_v;}
  const arClass=document.getElementById('ar-class');
  if(arClass){const _v=arClass.value;arClass.innerHTML='<option value="">全部班級</option>';DB.classes.forEach(c=>arClass.appendChild(new Option(c,c)));arClass.value=_v;}
  // Schedule room tabs
  schInitRoomTabs();
  // Inst cat sel
  const ics=document.getElementById('inst-cat-sel');
  if(ics){ics.innerHTML='<option value="">選擇大項</option>';DB.instruments.categories.forEach(c=>ics.appendChild(new Option(c.name,c.id)));}
  // Jury room/name display
  if(ST.role==='jury'&&ST.juryRoom){
    document.getElementById('jury-room-disp').textContent=ST.juryRoom.name;
    document.getElementById('jury-name-disp').textContent=ST.juryName;
    const locEl=document.getElementById('jury-location-disp');
    if(locEl)locEl.textContent=ST.juryRoom.location?('📍 '+ST.juryRoom.location):'';
    const dtEl=document.getElementById('jury-datetime-disp');
    if(dtEl){
      const r=ST.juryRoom;
      const fmtDt=dt=>{if(!dt)return '';const d=new Date(dt);return isNaN(d)?dt:d.toLocaleString('zh-TW',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});};
      const dtStr=(r.dateStart)?`🗓 ${fmtDt(r.dateStart)}${r.dateEnd?' — '+fmtDt(r.dateEnd):''}` :'';
      dtEl.textContent=dtStr;
    }
  }
}

function filterRepInst(type){
  // ★ 修正：'elective' 在 HTML 中縮寫為 'elec'，需做 id 對照
  const idPrefix=type==='elective'?'r-elec':('r-'+type);
  const catEl=document.getElementById(idPrefix+'-cat');
  const sel=document.getElementById(idPrefix+'-inst');
  if(!catEl||!sel){console.warn('[filterRepInst] 找不到元素 type=',type);return;}
  const catId=catEl.value;
  sel.innerHTML='';sel.appendChild(new Option('— 請選 —',''));
  if(catId){
    let items=DB.instruments.items.filter(i=>i.cat===catId).sort((a,b)=>a.order-b.order);
    items.forEach(i=>sel.appendChild(new Option(i.name,i.id)));
  }
  if(type==='minor')document.getElementById('r-minor-rep').style.display=catId?'block':'none';
  // 清除之前的附加訊息框
  const msgBoxId='inst-restrict-msg-'+type;
  const old=document.getElementById(msgBoxId);if(old)old.remove();

  // ★ 抽出訊息顯示邏輯，供 onchange 和預填後共用
  function showInstMsg(){
    const old2=document.getElementById(msgBoxId);if(old2)old2.remove();
    const instId=sel.value;
    const restrict=DB.config.instRestrict?.[type]||[];
    if(instId&&restrict.includes(instId)){
      const msgData=DB.config.instRestrictMsg?.[type];
      const rawText=msgData?.text||'';
      if(rawText){
        // 解析 [文字](URL) 格式為可點擊連結
        const htmlText=rawText.replace(/\[([^\]]+)\]\((https?:\/\/[^\)]+)\)/g,
          `<a href="$2" target="_blank" rel="noopener" onclick="window.open('$2','_blank');return false;" style="color:var(--gold);text-decoration:underline;cursor:pointer">$1</a>`);
        const box=document.createElement('div');
        box.id=msgBoxId;
        box.style.cssText='margin-top:10px;background:#fff8e6;border:1px solid var(--gold);border-left:4px solid var(--gold);border-radius:var(--r);padding:12px 14px';
        box.innerHTML=`<div style="font-family:DM Mono,monospace;font-size:8px;letter-spacing:2px;color:var(--gold);margin-bottom:6px">📌 注意事項</div>
          <div style="font-size:13px;line-height:1.9;color:var(--ink)">${htmlText}</div>`;
        sel.parentNode.after(box);
      }
    }
  }

  // 監聽樂器選擇變化，顯示附加訊息
  sel.onchange=function(){
    showInstMsg();
    // ★ 樂器變更時觸發指定曲規則檢查
    aprApply(type);
  };
  // ★ Bug 修正：預填後立即執行一次，處理 .value 設值不觸發 onchange 的情況
  // 用 requestAnimationFrame 確保 setV() 已執行完畢後再讀取 sel.value
  requestAnimationFrame(()=>{showInstMsg();aprApply(type);});
}

// ════════════════════════════════════════════════
// ★ 指定曲自動帶入規則（APR = Assigned Pieces Rules）
// ════════════════════════════════════════════════

// 從學生班級名稱推測年級（取第一個中文數字字元，例：「音一莊」→ 1）
// ★ 取得某筆考試 entry 對應的評分上限（依學生班級年級）
function _scoreCapForEntry(e){
  const grade=aprGradeFromClass(e?.class);
  const caps=DB.config.scoreCaps||{1:85,2:87,3:89};
  return caps[grade]??99;
}
window._scoreCapForEntry=_scoreCapForEntry;

function aprGradeFromClass(cls){
  if(!cls)return '';
  const m=String(cls).match(/[一二三四五六七八九十1-9]/);
  if(!m)return '';
  const map={'一':'1','二':'2','三':'3','四':'4','五':'5','六':'6','七':'7','八':'8','九':'9','十':'10'};
  return map[m[0]]||m[0];
}

// 規則匹配
function aprFindMatchingRules(stu,type,instId,catId){
  const rules=DB.config.assignedPiecesRules||[];
  if(!rules.length)return [];
  const stuGrade=aprGradeFromClass(stu?.class);
  return rules.filter(r=>{
    if(r.types&&r.types.length&&!r.types.includes(type))return false;
    if(r.instIds&&r.instIds.length&&!r.instIds.includes(instId))return false;
    if(r.catIds&&r.catIds.length&&!r.catIds.includes(catId))return false;
    if(r.classes&&r.classes.length&&!r.classes.includes(stu?.class))return false;
    if(r.grades&&r.grades.length&&!r.grades.includes(stuGrade))return false;
    if(!r.pieces||!r.pieces.length)return false;
    return true;
  });
}

// 學生端：套用規則並渲染建議區
function aprApply(type){
  const _p=type==='elective'?'r-elec':'r-'+type; // ★ 選修的欄位 id 是 r-elec-*
  const box=document.getElementById(_p+'-apr');
  if(!box)return;
  const stu=ST.user;if(!stu||stu.role!=='student'){box.innerHTML='';return;}
  const catId=document.getElementById(_p+'-cat')?.value||'';
  const instId=document.getElementById(_p+'-inst')?.value||'';
  if(!instId||document.getElementById(_p+'-noassigned')?.checked){box.innerHTML='';return;}
  const rules=aprFindMatchingRules(stu,type,instId,catId);
  const allPieces=[];const seen=new Set();
  rules.forEach(r=>{
    (r.pieces||[]).forEach(p=>{
      const key=(p.composer||'')+'|'+(p.title||'');
      if(seen.has(key))return;
      seen.add(key);
      allPieces.push(p);
    });
  });
  if(!allPieces.length){box.innerHTML='';return;}
  const acEl=document.getElementById(_p+'-ac');
  const atEl=document.getElementById(_p+'-at');
  const curAc=acEl?.value||'';
  const curAt=atEl?.value||'';
  const html=`<div class="apr-suggest-card">
    <div class="apr-h">📋 系統偵測到適用此學生的指定曲（請選一首自動帶入）</div>
    ${allPieces.map((p,idx)=>{
      const isOn=(p.composer===curAc&&p.title===curAt);
      return `<label class="${isOn?'on':''}">
        <input type="radio" name="apr-${type}" ${isOn?'checked':''} onchange="aprPick('${type}',${idx})">
        <div class="apr-piece">
          <strong>${(p.title||'').replace(/</g,'&lt;')}</strong>
          ${p.composer?`<em>${p.composer.replace(/</g,'&lt;')}</em>`:''}
        </div>
      </label>`;
    }).join('')}
    <div class="apr-clear" onclick="aprClear('${type}')">✕ 清除帶入（手動填寫）</div>
  </div>`;
  box.innerHTML=html;
  box._pieces=allPieces;
}
window.aprApply=aprApply;

function aprPick(type,idx){
  const _p=type==='elective'?'r-elec':'r-'+type;
  const box=document.getElementById(_p+'-apr');
  const p=box?._pieces?.[idx];if(!p)return;
  const acEl=document.getElementById(_p+'-ac');
  const atEl=document.getElementById(_p+'-at');
  if(acEl)acEl.value=p.composer||'';
  if(atEl)atEl.value=p.title||'';
  aprApply(type);
}
window.aprPick=aprPick;

function aprClear(type){
  const _p=type==='elective'?'r-elec':'r-'+type;
  const acEl=document.getElementById(_p+'-ac');
  const atEl=document.getElementById(_p+'-at');
  if(acEl)acEl.value='';
  if(atEl)atEl.value='';
  aprApply(type);
}
window.aprClear=aprClear;

// ────── 後台管理：規則 CRUD ──────
function aprRender(){
  const list=document.getElementById('apr-rules-list');
  if(!list)return;
  const rules=DB.config.assignedPiecesRules||[];
  if(!rules.length){
    list.innerHTML='<div style="color:var(--muted);font-size:12px;font-style:italic;padding:12px">尚未設定任何規則。點下方「＋ 新增規則」開始。</div>';
    return;
  }
  const allGrades=Array.from(new Set(DB.classes.map(c=>aprGradeFromClass(c)).filter(Boolean))).sort();
  list.innerHTML=rules.map((r,idx)=>{
    const cats=DB.instruments.categories||[];
    const items=DB.instruments.items||[];
    const types=[{key:'major',l:'主修'},{key:'minor',l:'副修'},{key:'elective',l:'選修'}];
    const pillsCat=cats.map(c=>{
      const on=(r.catIds||[]).includes(c.id);
      return `<label class="${on?'on':''}"><input type="checkbox" data-rule="${r.id}" data-field="catIds" value="${c.id}" ${on?'checked':''} onchange="aprToggleCond(this)">${c.name}</label>`;
    }).join('');
    const pillsInst=items.map(i=>{
      const on=(r.instIds||[]).includes(i.id);
      const c=cats.find(x=>x.id===i.cat);
      return `<label class="${on?'on':''}"><input type="checkbox" data-rule="${r.id}" data-field="instIds" value="${i.id}" ${on?'checked':''} onchange="aprToggleCond(this)">${c?.name?c.name+'-':''}${i.name}</label>`;
    }).join('');
    const pillsType=types.map(t=>{
      const on=(r.types||[]).includes(t.key);
      return `<label class="${on?'on':''}"><input type="checkbox" data-rule="${r.id}" data-field="types" value="${t.key}" ${on?'checked':''} onchange="aprToggleCond(this)">${t.l}</label>`;
    }).join('');
    const pillsClass=DB.classes.map(cls=>{
      const on=(r.classes||[]).includes(cls);
      return `<label class="${on?'on':''}"><input type="checkbox" data-rule="${r.id}" data-field="classes" value="${cls}" ${on?'checked':''} onchange="aprToggleCond(this)">${cls}</label>`;
    }).join('');
    const pillsGrade=allGrades.map(g=>{
      const on=(r.grades||[]).includes(g);
      return `<label class="${on?'on':''}"><input type="checkbox" data-rule="${r.id}" data-field="grades" value="${g}" ${on?'checked':''} onchange="aprToggleCond(this)">${g}年級</label>`;
    }).join('');
    const piecesHtml=(r.pieces||[]).map((p,pidx)=>`
      <div class="apr-piece-row">
        <input type="text" placeholder="作曲家" value="${(p.composer||'').replace(/"/g,'&quot;')}" style="flex:1" oninput="aprUpdatePiece('${r.id}',${pidx},'composer',this.value)">
        <input type="text" placeholder="曲目名稱" value="${(p.title||'').replace(/"/g,'&quot;')}" style="flex:2" oninput="aprUpdatePiece('${r.id}',${pidx},'title',this.value)">
        <button class="apr-del-piece" onclick="aprDelPiece('${r.id}',${pidx})" title="刪除此曲">✕</button>
      </div>`).join('');
    return `<div class="apr-rule-row" data-rule-id="${r.id}">
      <div class="apr-rule-h">
        <span class="apr-rule-t">規則 #${idx+1}</span>
        <button class="btn btn-s btn-sm" onclick="aprDelRule('${r.id}')">🗑 刪除規則</button>
      </div>
      <div class="apr-cond-grid">
        <div><div class="apr-cond">大項（空=全部）</div><div class="apr-cond-pills">${pillsCat||'<span style="color:var(--muted);font-size:11px">無大項</span>'}</div></div>
        <div><div class="apr-cond">樂器（空=全部）</div><div class="apr-cond-pills" style="max-height:80px;overflow-y:auto">${pillsInst||'<span style="color:var(--muted);font-size:11px">無樂器</span>'}</div></div>
        <div><div class="apr-cond">修別（空=全部）</div><div class="apr-cond-pills">${pillsType}</div></div>
        <div><div class="apr-cond">班級（空=全部）</div><div class="apr-cond-pills">${pillsClass||'<span style="color:var(--muted);font-size:11px">無班級</span>'}</div></div>
        <div><div class="apr-cond">年級（空=全部）</div><div class="apr-cond-pills">${pillsGrade||'<span style="color:var(--muted);font-size:11px">無</span>'}</div></div>
      </div>
      <div class="apr-pieces">
        <div class="apr-cond" style="margin-bottom:5px">指定曲（學生會看到此清單，可選一首帶入）</div>
        ${piecesHtml||'<div style="font-size:11px;color:var(--muted);padding:4px 0">尚無曲目</div>'}
        <button class="btn btn-s btn-sm" onclick="aprAddPiece('${r.id}')" style="margin-top:5px">＋ 新增曲目</button>
      </div>
    </div>`;
  }).join('');
}
window.aprRender=aprRender;

function aprAddRule(){
  if(!DB.config.assignedPiecesRules)DB.config.assignedPiecesRules=[];
  DB.config.assignedPiecesRules.push({
    id:'apr_'+Date.now()+'_'+Math.random().toString(36).slice(2,6),
    catIds:[],instIds:[],types:[],classes:[],grades:[],pieces:[{composer:'',title:''}]
  });
  aprRender();
}
window.aprAddRule=aprAddRule;

function aprDelRule(id){
  if(!confirm('確定刪除此規則？'))return;
  DB.config.assignedPiecesRules=(DB.config.assignedPiecesRules||[]).filter(r=>r.id!==id);
  aprRender();
}
window.aprDelRule=aprDelRule;

function aprAddPiece(ruleId){
  const r=(DB.config.assignedPiecesRules||[]).find(x=>x.id===ruleId);if(!r)return;
  if(!r.pieces)r.pieces=[];
  r.pieces.push({composer:'',title:''});
  aprRender();
}
window.aprAddPiece=aprAddPiece;

function aprDelPiece(ruleId,pidx){
  const r=(DB.config.assignedPiecesRules||[]).find(x=>x.id===ruleId);if(!r)return;
  r.pieces.splice(pidx,1);
  aprRender();
}
window.aprDelPiece=aprDelPiece;

function aprUpdatePiece(ruleId,pidx,field,val){
  const r=(DB.config.assignedPiecesRules||[]).find(x=>x.id===ruleId);if(!r)return;
  if(!r.pieces[pidx])r.pieces[pidx]={};
  r.pieces[pidx][field]=val;
}
window.aprUpdatePiece=aprUpdatePiece;

function aprToggleCond(checkbox){
  const ruleId=checkbox.dataset.rule;
  const field=checkbox.dataset.field;
  const val=checkbox.value;
  const r=(DB.config.assignedPiecesRules||[]).find(x=>x.id===ruleId);if(!r)return;
  if(!r[field])r[field]=[];
  if(checkbox.checked){
    if(!r[field].includes(val))r[field].push(val);
  } else {
    r[field]=r[field].filter(x=>x!==val);
  }
  const label=checkbox.closest('label');
  if(label)label.classList.toggle('on',checkbox.checked);
}
window.aprToggleCond=aprToggleCond;

function aprSaveAll(){
  if(window._aprSaving)return;
  window._aprSaving=true;
  setTimeout(()=>{window._aprSaving=false;},2000);
  const rules=(DB.config.assignedPiecesRules||[]).filter(r=>{
    if(!r.pieces||!r.pieces.length)return false;
    const validPieces=r.pieces.filter(p=>(p.composer||'').trim()||(p.title||'').trim());
    if(!validPieces.length)return false;
    r.pieces=validPieces;
    return true;
  });
  DB.config.assignedPiecesRules=rules;
  if(typeof fbSaveConfig==='function'){
    fbSaveConfig();
    showToast(`已儲存 ${rules.length} 條指定曲規則 ✓`,'ok');
  }
  aprRender();
}
window.aprSaveAll=aprSaveAll;

function toggleElective(){
  const on=document.getElementById('r-elec-tog').checked;
  document.getElementById('r-elec-area').style.display=on?'block':'none';
  if(!on){
    ['r-elec-cat','r-elec-inst'].forEach(id=>{const e=document.getElementById(id);if(e)e.value='';});
    ['r-elec-ac','r-elec-at','r-elec-fc','r-elec-ft'].forEach(id=>{const e=document.getElementById(id);if(e)e.value='';});
    return;
  }
  // ★ Bug2：展開選修時確保大項下拉已有 options（若 initDropdowns 尚未填入）
  const catSel=document.getElementById('r-elec-cat');
  if(catSel&&catSel.options.length<=1){
    DB.instruments.categories.sort((a,b)=>a.order-b.order)
      .forEach(c=>catSel.appendChild(new Option(c.name,c.id)));
  }
  // 若已有大項值，補觸發細項填入
  if(catSel&&catSel.value)filterRepInst('elective');
}

// ════════════════════════════════════════════════
// RENDER ALL
// ════════════════════════════════════════════════
function renderAll(){
  // ★ 初次載入時設定教師 sub-tabs 預設狀態（只在尚未選擇時）
  const tsub=document.getElementById('tea-sub-tabs');
  if(tsub&&!tsub.dataset.initialized){
    const signupDiv=document.getElementById('tea-jury-signup');
    const overviewDiv=document.getElementById('tea-overview');
    if(signupDiv)signupDiv.style.display='none';
    if(overviewDiv)overviewDiv.style.display='block';
    tsub.querySelectorAll('.tab').forEach((t,i)=>{t.classList.toggle('on',i===0);});
    tsub.dataset.initialized='1';
  }
  // ★ 修正 #L3：依角色分流，避免不必要的 DOM 查詢和渲染
  const role=ST.role;
  const pgVisible=id=>!!document.getElementById(id)?.classList.contains('on');

  // 公用：所有角色都需要
  renderBulletin();updateStats();

  if(role==='admin'){
    renderRepPage();renderRepHint();renderTeaTable();
    renderAdminStudents();renderAdminTeachers();renderAdminAdmins();
    renderCatList();renderInstDropdown();renderRooms();renderClassList();renderTiming();
    renderTrimRules();renderRoomFields();renderScoreCapsConfig();renderScaleRules();schInitRoomTabs();schInitSortUI();
    if(pgVisible('pg-schedule'))renderSchedule();
    renderDisqList();
    if(pgVisible('pg-results'))renderResults();
    renderJuryTable();renderAccessControl();renderInstRestrictUI();
    renderTeaSchedulePage();renderInvigPage();
    adminCommentInit();_renderAdminLinkageWarnings();
  }
  else if(role==='teacher'){
    renderTeaTable();renderTeaSchedulePage();
  }
  else if(role==='student'){
    renderRepPage();renderRepHint();renderScoresPage();renderStuSchedule();
  }
  else if(role==='jury'){
    renderJuryTable();
  }
  else if(role==='invigilator'){
    renderInvigPage();
  }
  updateJurySignupTabVisibility();
}

// ════════════════════════════════════════════════
// STUDENT: REPERTOIRE
// ════════════════════════════════════════════════
function renderRepHint(){const e=document.getElementById('rep-hint');if(e)e.textContent=DB.config.repHint;}

// ════════════════════════════════════════════════
// ★ 學生填報：新增額外曲目（自己打標題、作曲家、曲目）
// ════════════════════════════════════════════════
const _REP_PREFIX={major:'major',minor:'minor',elective:'elec'};
function _repExtrasState(force){
  const uid=ST.user?.id||'';
  if(force||!ST._repExtras||ST._repExtrasUid!==uid){
    const u=ST.user||{};
    const _ex=(t,key)=>{
      if(!u[t]&&u.id){const r=_iaRec(u.id,t);if(r&&r.status==='pending')return _normExtras(r.extra);}
      return _normExtras(u[key]);
    };
    ST._repExtras={major:_ex('major','major_extra'),minor:_ex('minor','minor_extra'),elective:_ex('elective','elec_extra')};
    ST._repExtrasUid=uid;
  }
  return ST._repExtras;
}
function _renderRepExtras(k){
  const p=_REP_PREFIX[k];const box=document.getElementById('r-'+p+'-extra');if(!box)return;
  const list=_repExtrasState()[k];
  const inp=(i,f,ph,val,flex,ml)=>`<div class="fg" style="flex:${flex}"><label>${ph[0]}</label><input type="text" ${ml?`maxlength="${ml}"`:''} value="${escHtml(val)}" placeholder="${escHtml(ph[1])}" oninput="repExtraSet('${k}',${i},'${f}',this.value)"></div>`;
  box.innerHTML=list.map((x,i)=>`
    <div style="border:1px dashed var(--border);border-radius:var(--r);padding:8px 10px;margin:8px 0;background:var(--cream)">
      <div class="fr" style="align-items:flex-end">
        ${inp(i,'label',['曲目標題（自己命名）','例如：第二首自選曲'],x.label,1,20)}
        ${inp(i,'composer',['作曲家','Composer name'],x.composer,1,0)}
        ${inp(i,'title',['曲目名稱','Piece title, opus, movement...'],x.title,2,0)}
        <button type="button" class="btn btn-o btn-xs" style="margin-bottom:8px" onclick="repExtraDel('${k}',${i})">✕ 刪除</button>
      </div>
    </div>`).join('')+
    (list.length<_REP_EXTRA_MAX
      ?`<button type="button" class="btn btn-o btn-sm" style="margin:4px 0 10px" onclick="repExtraAdd('${k}')">＋ 新增曲目（指定曲、自選曲之外還要考的曲目）</button>`
      :`<div style="font-size:11px;color:var(--muted);margin:4px 0 10px">最多可新增 ${_REP_EXTRA_MAX} 首</div>`);
}
function _repExtraEnsureUI(){
  ['major','minor','elective'].forEach(k=>{
    const p=_REP_PREFIX[k];
    let box=document.getElementById('r-'+p+'-extra');
    if(!box){
      const ft=document.getElementById('r-'+p+'-ft');if(!ft)return;
      const row=ft.closest('.fr');if(!row)return;
      box=document.createElement('div');box.id='r-'+p+'-extra';
      row.insertAdjacentElement('afterend',box);
    }
    // 已經畫好且筆數相同就不重畫（避免學生輸入到一半時被重繪而失去游標）
    if(box.dataset.ready==='1'&&box.querySelectorAll('input').length===_repExtrasState()[k].length*3)return;
    _renderRepExtras(k);box.dataset.ready='1';
  });
}
function repExtraAdd(k){
  const list=_repExtrasState()[k];if(list.length>=_REP_EXTRA_MAX)return;
  list.push({label:'',composer:'',title:''});_renderRepExtras(k);
}
function repExtraDel(k,i){_repExtrasState()[k].splice(i,1);_renderRepExtras(k);}
function repExtraSet(k,i,f,v){const x=_repExtrasState()[k][i];if(x)x[f]=v;}
window.repExtraAdd=repExtraAdd;window.repExtraDel=repExtraDel;window.repExtraSet=repExtraSet;
window._repExtraEnsureUI=_repExtraEnsureUI;

// ════════════════════════════════════════════════
// ★ 「不需指定曲（無）」：部分學生沒有指定曲，勾選後直接帶入，不必填指定曲
// ════════════════════════════════════════════════
const _NO_ASSIGNED='不需指定曲（無）';
function _repNoAssigned(k){return !!document.getElementById('r-'+_REP_PREFIX[k]+'-noassigned')?.checked;}
// 回傳 [指定曲作曲家, 指定曲曲目]
function _repAssigned(k){
  const p=_REP_PREFIX[k];
  if(_repNoAssigned(k))return [_NO_ASSIGNED,''];
  return [document.getElementById('r-'+p+'-ac')?.value||'',document.getElementById('r-'+p+'-at')?.value||''];
}
function _repAssignedText(k){
  if(_repNoAssigned(k))return _NO_ASSIGNED;
  const [a,t]=_repAssigned(k);return (a||'—')+' — '+(t||'—');
}
function repNoAssigned(k,on){
  const p=_REP_PREFIX[k];
  const ac=document.getElementById('r-'+p+'-ac'),at=document.getElementById('r-'+p+'-at');
  const apr=document.getElementById('r-'+p+'-apr');
  if(!ac||!at)return;
  if(on){
    ac.dataset.prev=ac.value;at.dataset.prev=at.value;
    ac.value=_NO_ASSIGNED;at.value='';ac.disabled=true;at.disabled=true;
    if(apr)apr.innerHTML='';
  }else{
    ac.disabled=false;at.disabled=false;
    ac.value=(ac.value===_NO_ASSIGNED)?(ac.dataset.prev||''):ac.value;at.value=at.dataset.prev||'';
    try{aprApply(k);}catch(e){}
  }
}
window.repNoAssigned=repNoAssigned;
// 依輸入框內容同步勾選狀態（載入既有資料、修改填報時）
function _repNoAssignedSync(){
  ['major','minor','elective'].forEach(k=>{
    const p=_REP_PREFIX[k];const cb=document.getElementById('r-'+p+'-noassigned');if(!cb)return;
    const ac=document.getElementById('r-'+p+'-ac'),at=document.getElementById('r-'+p+'-at');
    if(ac&&ac.value===_NO_ASSIGNED&&!cb.checked){cb.checked=true;ac.disabled=true;if(at){at.value='';at.disabled=true;}const apr=document.getElementById('r-'+p+'-apr');if(apr)apr.innerHTML='';}
  });
}
function _repNoAssignedEnsureUI(){
  ['major','minor','elective'].forEach(k=>{
    const p=_REP_PREFIX[k];
    if(document.getElementById('r-'+p+'-noassigned'))return;
    const ac=document.getElementById('r-'+p+'-ac');if(!ac)return;
    const row=ac.closest('.fr');if(!row)return;
    row.insertAdjacentHTML('beforebegin',`<label style="display:flex;align-items:center;gap:8px;margin:2px 0 8px;font-size:12px;cursor:pointer;color:var(--ink)">
      <input type="checkbox" id="r-${p}-noassigned" style="width:15px;height:15px" onchange="repNoAssigned('${k}',this.checked)">
      <span>此修別<strong>不需指定曲（無）</strong>——勾選後免填指定曲</span></label>`);
  });
  _repNoAssignedSync();
}
window._repNoAssignedSync=_repNoAssignedSync;

function previewRep(){
  const majorInst=document.getElementById('r-major-inst').value;
  if(!majorInst){showToast('請選擇主修樂器','err');return;}
  const [majorAC,majorAT]=_repAssigned('major');
  if(!_repNoAssigned('major')&&(!majorAC||!majorAT)){showToast('請填寫主修指定曲作曲家及曲目；若沒有指定曲，請勾選「不需指定曲（無）」','err');return;}
  const minorInst=document.getElementById('r-minor-inst').value;
  const hasElec=document.getElementById('r-elec-tog').checked;
  const elecInst=hasElec?document.getElementById('r-elec-inst').value:'';
  const sections=[];
  sections.push({header:'主修 · '+iname(majorInst)+((ST.user&&ST.user.major)?'':'　⏳新增，需音樂科辦審核'),rows:[
    {lbl:'指定曲',val:escHtml(_repAssignedText('major'))},
    {lbl:'自選曲',val:(document.getElementById('r-major-fc').value||'—')+' — '+(document.getElementById('r-major-ft').value||'—')},
  ]});
  if(minorInst)sections.push({header:'副修 · '+iname(minorInst)+((ST.user&&ST.user.minor)?'':'　⏳新增，需音樂科辦審核'),rows:[
    {lbl:'指定曲',val:escHtml(_repAssignedText('minor'))},
    {lbl:'自選曲',val:(document.getElementById('r-minor-fc').value||'—')+' — '+(document.getElementById('r-minor-ft').value||'—')},
  ]});
  if(hasElec&&elecInst)sections.push({header:'選修 · '+iname(elecInst)+((ST.user&&ST.user.elective)?'':'　⏳新增，需音樂科辦審核'),rows:[
    {lbl:'指定曲',val:escHtml(_repAssignedText('elective'))},
    {lbl:'自選曲',val:(document.getElementById('r-elec-fc').value||'—')+' — '+(document.getElementById('r-elec-ft').value||'—')},
  ]});
  { // ★ 額外曲目也列入核對
    const _exs=_repExtrasState();
    sections.forEach(sec=>{
      const k=sec.header.startsWith('主修')?'major':sec.header.startsWith('副修')?'minor':'elective';
      _normExtras(_exs[k]).forEach(x=>sec.rows.push({lbl:escHtml(x.label||'加選曲'),val:escHtml(x.composer||'—')+' — '+escHtml(x.title||'—')}));
    });
  }
  document.getElementById('rep-preview-body').innerHTML=sections.map(s=>`
    <div style="margin-bottom:14px">
      <div style="background:var(--ink);color:var(--gold);padding:7px 13px;font-family:\'DM Mono\',monospace;font-size:9px;letter-spacing:2px;border-radius:var(--r) var(--r) 0 0">${s.header}</div>
      <div style="border:1px solid var(--border);border-top:none;border-radius:0 0 var(--r) var(--r)">
        ${s.rows.map(r=>`<div class="cp-row"><div class="cp-lbl">${r.lbl}</div><div class="cp-val">${r.val}</div></div>`).join('')}
      </div>
    </div>`).join('');
  document.getElementById('rep-form-area').style.display='none';
  document.getElementById('rep-preview').style.display='block';
}

function renderRepDoneInfo(){
  const el=document.getElementById('rep-done-info');if(!el)return;
  const u=ST.user;if(!u){el.innerHTML='';return;}
  // 基本資料列
  const infoRows=[
    {lbl:'姓名',val:u.name},
    {lbl:'班級',val:u.class||'—'},
    {lbl:'座號',val:u.seat||'—'},
  ];
  const infoHtml=`
    <div style="background:var(--cream);border-radius:var(--r);padding:12px 16px;margin-bottom:16px;display:flex;gap:24px;flex-wrap:wrap">
      ${infoRows.map(r=>`
        <div>
          <div style="font-family:\'DM Mono\',monospace;font-size:8px;letter-spacing:2px;color:var(--muted);text-transform:uppercase;margin-bottom:3px">${r.lbl}</div>
          <div style="font-size:15px;font-weight:600;color:var(--ink)">${r.val}</div>
        </div>`).join('')}
    </div>`;
  // 各修課區塊
  const sections=[];
  if(u.major){
    sections.push({
      icon:'♩',label:'主修',inst:iname(u.major),
      rows:[
        {lbl:'指定曲',composer:u.major_ac,title:u.major_at},
        {lbl:'自選曲',composer:u.major_fc,title:u.major_ft},
      ]
    });
  }
  if(u.minor){
    sections.push({
      icon:'♪',label:'副修',inst:iname(u.minor),
      rows:[
        {lbl:'指定曲',composer:u.minor_ac,title:u.minor_at},
        {lbl:'自選曲',composer:u.minor_fc,title:u.minor_ft},
      ]
    });
  }
  if(u.elective){
    sections.push({
      icon:'♫',label:'選修加考',inst:iname(u.elective),
      rows:[
        {lbl:'指定曲',composer:u.elec_ac,title:u.elec_at},
        {lbl:'自選曲',composer:u.elec_fc,title:u.elec_ft},
      ]
    });
  }
  sections.forEach(sec=>{ // ★ 額外曲目
    const key={'主修':'major_extra','副修':'minor_extra','選修加考':'elec_extra'}[sec.label];
    _normExtras(u[key]).forEach(x=>sec.rows.push({lbl:x.label||'加選曲',composer:x.composer,title:x.title}));
  });
  const sectHtml=sections.map(s=>`
    <div style="border:1px solid var(--border);border-radius:var(--r);overflow:hidden;margin-bottom:12px">
      <div style="background:var(--ink);color:var(--gold);padding:9px 16px;display:flex;align-items:center;gap:10px">
        <span style="font-family:Cormorant Garamond,serif;font-size:18px">${s.icon}</span>
        <span style="font-family:\'DM Mono\',monospace;font-size:9px;letter-spacing:2px;text-transform:uppercase">${s.label}</span>
        <span style="font-size:13px;font-weight:600;color:var(--paper)">${s.inst}</span>
        <span style="margin-left:auto;display:flex;gap:6px">
          <button type="button" class="btn btn-xs" style="background:var(--paper);color:var(--ink);border:1px solid var(--gold);font-size:10px;padding:5px 10px" onclick="editRep()" title="修改此次填報的曲目">✎ 修改曲目</button>
          <button type="button" class="btn btn-xs" style="background:var(--gold);color:var(--ink);border:1px solid var(--gold);font-size:10px;padding:5px 10px" onclick="repAddFromDone('${{'主修':'major','副修':'minor','選修加考':'elective'}[s.label]}')" title="除指定曲、自選曲外，再多報一首">＋ 新增曲目</button>
        </span>
      </div>
      <div style="background:var(--white)">
        ${s.rows.map(r=>`
          <div style="display:grid;grid-template-columns:96px 1fr;border-bottom:1px solid var(--cream)">
            <div style="padding:10px 14px;font-family:\'DM Mono\',monospace;font-size:9px;letter-spacing:1.5px;color:var(--muted);display:flex;align-items:center;background:var(--cream);text-transform:uppercase">${r.lbl}</div>
            <div style="padding:10px 14px">
              ${r.composer||r.title
                ? `<div style="font-size:12px;color:var(--muted);margin-bottom:2px">${escHtml(r.composer||'—')}</div>
                   <div style="font-size:14px;color:var(--ink);font-style:italic">${escHtml(r.title||'—')}</div>`
                : `<span style="font-family:DM Mono,monospace;font-size:11px;color:var(--border)">未填寫</span>`}
            </div>
          </div>`).join('')}
      </div>
    </div>`).join('');
  // ★ 待審核／未獲同意的新增修別
  const _cnT={major:'主修',minor:'副修',elective:'選修加考'};
  const pendHtml=['major','minor','elective'].map(t=>{
    if(u[t])return '';
    const r=_iaRec(u.id,t);if(!r)return '';
    const pcs=[[r.ac,r.at,'指定曲'],[r.fc,r.ft,'自選曲']].filter(x=>x[0]||x[1])
      .map(x=>`<div style="font-size:12px;color:var(--muted);margin-top:3px">${x[2]}：${escHtml(x[0]||'—')} — ${escHtml(x[1]||'—')}</div>`).join('');
    if(r.status==='pending')return `<div style="border:1px dashed var(--gold);background:#fff8e6;border-radius:var(--r);padding:12px 16px;margin-bottom:12px">
        <div style="font-weight:700;font-size:14px">⏳ ${_cnT[t]}：${escHtml(iname(r.inst))} <span style="font-size:11px;color:#856404;font-weight:600">（待音樂科辦審核，同意後才會生效）</span></div>${pcs}<button type=\"button\" class=\"btn btn-xs\" style=\"margin-top:8px;background:var(--paper);color:var(--ink);border:1px solid var(--gold);font-size:10px;padding:5px 10px\" onclick=\"editRep()\">✎ 修改申請</button></div>`;
    if(r.status==='rejected')return `<div style="border:1px solid var(--rust);background:#fdecea;border-radius:var(--r);padding:12px 16px;margin-bottom:12px">
        <div style="font-weight:700;font-size:14px;color:var(--rust)">✗ ${_cnT[t]}：${escHtml(iname(r.inst))} 未獲同意</div>
        ${r.reviewReason?`<div style="font-size:12px;margin-top:4px">音樂科辦說明：${escHtml(r.reviewReason)}</div>`:''}
        <div style="font-size:11px;color:var(--muted);margin-top:4px">如有疑問請聯絡音樂科辦；也可按上方「✎ 修改曲目」重新申請。</div></div>`;
    return '';
  }).join('');
  el.innerHTML = infoHtml + ((sectHtml+pendHtml) || '<p style="color:var(--muted);font-size:13px">無填報資料</p>');
}
window.renderRepDoneInfo=renderRepDoneInfo;

// ★ 在「已送出」的完成頁直接新增曲目：自動切回填報表單並加一組空白輸入
function repAddFromDone(k){
  editRep();
  repExtraAdd(k);
  const box=document.getElementById('r-'+_REP_PREFIX[k]+'-extra');
  const inputs=box?box.querySelectorAll('input'):[];
  if(inputs.length){const last=inputs[inputs.length-3];if(last){last.focus();try{last.scrollIntoView({block:'center'});}catch(e){}}}
}
window.repAddFromDone=repAddFromDone;

function backToRepForm(){document.getElementById('rep-form-area').style.display='block';document.getElementById('rep-preview').style.display='none';}
// 「修改曲目」提示列：已送出的資料會完整帶入表單，不會被清空；可隨時取消修改回到已送出的內容
function _repEditBanner(show){const b=document.getElementById('rep-edit-banner');if(b)b.style.display=show?'flex':'none';}
function cancelEditRep(){
  document.getElementById('rep-form-area').style.display='none';
  const pv=document.getElementById('rep-preview');if(pv)pv.style.display='none';
  document.getElementById('rep-done-card').style.display='block';
  _repEditBanner(false);
  renderRepDoneInfo();
}
window.cancelEditRep=cancelEditRep;
function editRep(){
  _repExtrasState(true);
  ['major','minor','elective'].forEach(k=>{const b=document.getElementById('r-'+_REP_PREFIX[k]+'-extra');if(b)b.dataset.ready='';});
  _repExtraEnsureUI();_repNoAssignedEnsureUI();
  document.getElementById('rep-done-card').style.display='none';
  document.getElementById('rep-form-area').style.display='block';
  _repEditBanner(true); // ★ 提示：這是「修改」，原資料已帶入
  // 預填回原本資料
  const u=ST.user;if(!u)return;
  const setV=(id,v)=>{const el=document.getElementById(id);if(el)el.value=v||'';};
  setTimeout(()=>{try{_repPendingPrefill();_repApplyInstLock();}catch(e){console.warn(e);}},0); // 待審核中的新增修別也帶回表單
  // 主修
  if(u.major){
    const inst=DB.instruments.items.find(i=>i.id===u.major);
    if(inst){setV('r-major-cat',inst.cat);filterRepInst('major');}
    setV('r-major-inst',u.major);
    setV('r-major-ac',u.major_ac);setV('r-major-at',u.major_at);
    setV('r-major-fc',u.major_fc);setV('r-major-ft',u.major_ft);
  }
  // 副修
  if(u.minor){
    const inst=DB.instruments.items.find(i=>i.id===u.minor);
    if(inst){setV('r-minor-cat',inst.cat);filterRepInst('minor');}
    setV('r-minor-inst',u.minor);
    setV('r-minor-ac',u.minor_ac);setV('r-minor-at',u.minor_at);
    setV('r-minor-fc',u.minor_fc);setV('r-minor-ft',u.minor_ft);
    document.getElementById('r-minor-rep').style.display='block';
  }
  // 選修
  if(u.elective){
    document.getElementById('r-elec-tog').checked=true;
    document.getElementById('r-elec-area').style.display='block';
    const inst=DB.instruments.items.find(i=>i.id===u.elective);
    if(inst){
      // ★ 確保 r-elec-cat 的 options 已填入
      const catSel=document.getElementById('r-elec-cat');
      if(catSel&&![...catSel.options].some(o=>o.value===inst.cat)){
        DB.instruments.categories.sort((a,b)=>a.order-b.order)
          .forEach(c=>catSel.appendChild(new Option(c.name,c.id)));
      }
      setV('r-elec-cat',inst.cat);
      filterRepInst('elective');
      // 若 options 裡沒有目標樂器，手動補入
      const instSel=document.getElementById('r-elec-inst');
      if(instSel&&![...instSel.options].some(o=>o.value===u.elective)){
        instSel.innerHTML='';
        DB.instruments.items.filter(i=>i.cat===inst.cat).sort((a,b)=>a.order-b.order)
          .forEach(i=>instSel.appendChild(new Option(i.name,i.id)));
      }
    }
    setV('r-elec-inst',u.elective);
    setV('r-elec-ac',u.elec_ac);setV('r-elec-at',u.elec_at);
    setV('r-elec-fc',u.elec_fc);setV('r-elec-ft',u.elec_ft);
    // 延遲確認
    requestAnimationFrame(()=>{
      const instSel2=document.getElementById('r-elec-inst');
      if(instSel2&&u.elective&&instSel2.value!==u.elective){
        const inst2=DB.instruments.items.find(i=>i.id===u.elective);
        if(inst2){const c=document.getElementById('r-elec-cat');if(c)c.value=inst2.cat;filterRepInst('elective');instSel2.value=u.elective;}
      }
    });
  }
  _repNoAssignedSync(); // ★ 已選「不需指定曲（無）」者，勾選狀態還原
}
function submitRep(){
  // ★ 修正 #E2：防重複送出
  if(window._submittingRep)return;
  window._submittingRep=true;
  setTimeout(()=>{window._submittingRep=false;},2000);
  const u=ST.user;if(!u)return;
  // ★ 主修／副修／選修樂器由音樂科辦設定，學生不得自行修改或刪除：送出時再擋一次（即使畫面被繞過也不會寫入）
  const _lock={major:u.major||'',minor:u.minor||'',elective:u.elective||''};
  // 送出前快照：後台尚未設定的修別不直接寫入學生資料（改走待審核），事後要還原
  const _prevKeys=['major','minor','elective'].reduce((a,t)=>a.concat([t],Object.values(_REP_UKEY[t])),[]);
  const _prev={};_prevKeys.forEach(k=>{_prev[k]=u[k];});
  let majorInst=document.getElementById('r-major-inst').value;
  if(_lock.major&&majorInst!==_lock.major){_repNotifyInstAttempt('major',majorInst?'modify':'delete',majorInst);majorInst=_lock.major;}
  if(!majorInst){showToast('請選擇主修樂器','err');window._submittingRep=false;return;}
  // ★ 修正 #E4：長度檢查（避免單一文件超過 1MB 上限）
  const tooLong=(s)=>s&&typeof s==='string'&&s.length>500;
  const checkFields=['r-major-ac','r-major-at','r-major-fc','r-major-ft','r-minor-ac','r-minor-at','r-minor-fc','r-minor-ft','r-elec-ac','r-elec-at','r-elec-fc','r-elec-ft'];
  for(const id of checkFields){
    const el=document.getElementById(id);
    if(el&&tooLong(el.value)){
      showToast('某欄位文字過長（請控制在 500 字以內）','err');
      window._submittingRep=false;return;
    }
  }
  { // ★ 額外曲目：長度檢查
    const _exs0=_repExtrasState();
    for(const k of ['major','minor','elective']){
      for(const x of _normExtras(_exs0[k])){
        if(x.label.length>20||x.composer.length>500||x.title.length>500){
          showToast('額外曲目的某欄位文字過長（標題 20 字、其餘 500 字以內）','err');window._submittingRep=false;return;
        }
      }
    }
  }
  // Save ALL rep fields in one atomic write
  u.major=majorInst;
  { const [_a,_t]=_repAssigned('major');u.major_ac=_a;u.major_at=_t; }
  u.major_fc=document.getElementById('r-major-fc').value;
  u.major_ft=document.getElementById('r-major-ft').value;
  let minorInst=document.getElementById('r-minor-inst').value;
  if(_lock.minor&&minorInst!==_lock.minor){_repNotifyInstAttempt('minor',minorInst?'modify':'delete',minorInst);minorInst=_lock.minor;}
  u.minor=minorInst||null;
  u.minor_ac=minorInst?_repAssigned('minor')[0]:'';
  u.minor_at=minorInst?_repAssigned('minor')[1]:'';
  u.minor_fc=minorInst?document.getElementById('r-minor-fc').value:'';
  u.minor_ft=minorInst?document.getElementById('r-minor-ft').value:'';
  const hasElec=document.getElementById('r-elec-tog').checked;
  let elecInst=hasElec?document.getElementById('r-elec-inst').value:'';
  if(_lock.elective&&elecInst!==_lock.elective){_repNotifyInstAttempt('elective',elecInst?'modify':'delete',elecInst);elecInst=_lock.elective;}
  u.elective=elecInst||null;
  u.elec_ac=elecInst?_repAssigned('elective')[0]:'';
  u.elec_at=elecInst?_repAssigned('elective')[1]:'';
  u.elec_fc=elecInst?document.getElementById('r-elec-fc').value:'';
  u.elec_ft=elecInst?document.getElementById('r-elec-ft').value:'';
  // ★ 需求1：偵測學生填報的樂器是否與管理員原設定不同，若有差異則寫入通知供管理員查看
  (function _checkInstChange(){
    // 從 DB 取得「送出前」的原始值（submit 前 u 已被覆蓋，需從 DB.users 取快照）
    const orig=DB.users.find(x=>x.id===u.id)||{};
    const diffs=[];
    const instLabel=(id)=>DB.instruments.items.find(i=>i.id===id)?.name||id||'（無）';
    const typeCN={major:'主修',minor:'副修',elective:'選修'};
    ['major','minor','elective'].forEach(t=>{
      // 原始值（submit 之前，在 _autoFillRepInstruments 帶入的）
      // 管理員設定的參考值儲存在 u._adminMajor 等，若無則 fallback 到 orig 值
      const adminVal=orig['_admin_'+t]||orig[t]||null;
      const newVal=u[t]||null;
      if(adminVal&&newVal&&adminVal!==newVal){
        diffs.push({type:t,label:typeCN[t],from:instLabel(adminVal),to:instLabel(newVal)});
      }
    });
    if(!diffs.length)return;
    // 寫入 repInstChanges collection，管理員後台可查看
    const notice={
      studentId:u.id,studentName:u.name,class:u.class,seat:u.seat,
      changes:diffs,
      at:new Date().toISOString(),
      read:false,
    };
    fbSet('repInstChanges',u.id+'_'+Date.now(),notice);
    // 在 DB 記憶體也記錄，讓後台即時顯示
    if(!DB.repInstChanges)DB.repInstChanges={};
    DB.repInstChanges[u.id]=notice;
    console.log('[需求1] 學生樂器與管理員設定不符，已通知：',diffs);
  })();
  { // ★ 額外曲目一併存入（副修／選修沒選樂器時一併清空）
    const _exs=_repExtrasState();
    const _clean=k=>_normExtras(_exs[k]).slice(0,_REP_EXTRA_MAX);
    u.major_extra=_clean('major');
    u.minor_extra=minorInst?_clean('minor'):[];
    u.elec_extra=elecInst?_clean('elective'):[];
  }
  { // ★ 後台尚未設定的修別：改建立「待審核申請」，還原學生資料（同意後才生效）
    const _forms={major:majorInst,minor:minorInst,elective:elecInst};
    const nowIso=new Date().toISOString();
    window._lastPendingTypes=[];
    ['major','minor','elective'].forEach(t=>{
      const id=_iaId(u.id,t);const ex=DB.pendingApprovals?.[id];
      if(!_lock[t]&&_forms[t]){
        const K=_REP_UKEY[t];
        const rec={kind:'instAdd',sid:u.id,studentName:u.name,class:u.class||'',seat:u.seat||'',scoreType:t,inst:_forms[t],
          ac:u[K.ac]||'',at:u[K.at]||'',fc:u[K.fc]||'',ft:u[K.ft]||'',extra:Array.isArray(u[K.ex])?u[K.ex]:[],
          status:'pending',submittedBy:u.id,submittedByName:u.name,submittedAt:nowIso,
          reviewReason:'',reviewedAt:'',reviewedBy:'',reviewedByName:''};
        if(!DB.pendingApprovals)DB.pendingApprovals={};
        DB.pendingApprovals[id]=rec;fbSet('pendingApprovals',id,rec);
        window._lastPendingTypes.push(t);
        // 還原學生本人資料（未經同意不生效）
        [t].concat(Object.values(K)).forEach(k=>{if(_prev[k]===undefined)delete u[k];else u[k]=_prev[k];});
      } else if(!_lock[t]&&ex&&ex.kind==='instAdd'&&ex.status==='pending'){
        // 學生把尚未審核的申請清空 → 視為撤回
        delete DB.pendingApprovals[id];fbDelete('pendingApprovals',id);
      }
    });
  }
  u.repDone=true;
  // ★ Write the COMPLETE user object to avoid partial-write data loss
  fbSet('users',u.id,u);
  // ★ Bug1 修正：曲目提交後同步更新已存檔排程快照，讓考試排程及現場評分立即看到最新曲目
  (function _syncRepToSnapshot(uid,pieces){
    const snap=DB.savedScheduleSnapshot||{};
    const dirtyRooms=new Set();
    Object.entries(snap).forEach(([roomId,entries])=>{
      if(!entries||!entries.length)return;
      entries.forEach(e=>{
        if(e.studentId!==uid)return;
        const p=pieces[e.type];if(!p)return;
        e.ac=p.ac||'';e.at=p.at||'';e.fc=p.fc||'';e.ft=p.ft||'';e.extra=p.extra||[];
        dirtyRooms.add(roomId);
      });
    });
    // ★ 修正：不再由學生端把整份考場快照寫回資料庫。
    //   學生的畫面可能是「開著很久的舊資料」，寫回去會用過期名單蓋掉後台剛存好的名單，造成現場評分／監考名單過一陣子又不一致。
    //   評審、監考畫面本來就會直接讀學生最新填報的曲目，所以不需要寫回快照。
    if(dirtyRooms.size>0)console.log('[Bug1] 已在本機更新曲目（不寫回快照）：',Array.from(dirtyRooms).join(','));
  })(u.id,{
    major:   {ac:u.major_ac, at:u.major_at, fc:u.major_fc, ft:u.major_ft, extra:u.major_extra||[]},
    minor:   {ac:u.minor_ac, at:u.minor_at, fc:u.minor_fc, ft:u.minor_ft, extra:u.minor_extra||[]},
    elective:{ac:u.elec_ac,  at:u.elec_at,  fc:u.elec_fc,  ft:u.elec_ft, extra:u.elec_extra||[]},
  });
  document.getElementById('rep-form-area').style.display='none';
  document.getElementById('rep-preview').style.display='none';
  document.getElementById('rep-done-card').style.display='block';_repEditBanner(false);
  renderRepDoneInfo();
  // ★ 顯示管理員設定的填報確認訊息
  const msg=DB.config.repConfirmMsg||'';
  const msgEl=document.getElementById('rep-confirm-msg');
  if(msgEl){msgEl.style.display=msg?'block':'none';msgEl.querySelector('.rep-confirm-text').textContent=msg;}
  renderAdminStudents();updateStats();
  showToast('曲目填報已送出 ✓','ok');
  if((window._lastPendingTypes||[]).length){
    const cn={major:'主修',minor:'副修',elective:'選修'};
    const names=window._lastPendingTypes.map(t=>cn[t]).join('、');
    setTimeout(()=>showToast('新增的「'+names+'」需音樂科辦審核同意後才會生效','warn'),1300);
  }
}


// ════════════════════════════════════════════════
// STUDENT: SCORES
// ════════════════════════════════════════════════
function renderRepPage(){
  if(!ST.user||ST.user.role!=='student')return;
  // ★ 確保 ST.user 是最新的 DB.users 物件（防止背景更新後引用失效）
  const _fresh=DB.users.find(u=>u.id===ST.user.id);if(_fresh)ST.user=_fresh;
  _repExtraEnsureUI(); // ★ 「新增曲目」按鈕與已填的額外曲目
  _repNoAssignedEnsureUI(); // ★ 「不需指定曲（無）」選項
  if(ST.user.repDone){
    document.getElementById('rep-done-card').style.display='block';_repEditBanner(false);
    document.getElementById('rep-form-area').style.display='none';
    document.getElementById('rep-preview').style.display='none';
    renderRepDoneInfo();
    const msg=DB.config.repConfirmMsg||'';
    const msgEl=document.getElementById('rep-confirm-msg');
    if(msgEl){msgEl.style.display=msg?'block':'none';if(msg)msgEl.querySelector('.rep-confirm-text').textContent=msg;}
  } else {
    document.getElementById('rep-done-card').style.display='none';
    document.getElementById('rep-form-area').style.display='block';
    // ★ 後台已設定樂器 → 自動帶入並鎖定，讓學生只需填曲目
    _autoFillRepInstruments();
  }
}

// ════════════════════════════════════════════════
// ★ 學生端：主修／副修／選修樂器鎖定
//   管理員（音樂科辦）已設定的樂器，學生不能自行更改或刪除；
//   若學生嘗試（改下拉、取消選修勾選、副修改成「不填」），畫面還原、跳出提示，並通知後台。
//   後台尚未設定（空白）的修別仍可由學生填報。
// ════════════════════════════════════════════════
const _REP_TYPE_CN={major:'主修',minor:'副修',elective:'選修'};
const _REP_LOCK_IDS={'r-major-cat':'major','r-major-inst':'major','r-minor-cat':'minor','r-minor-inst':'minor','r-elec-tog':'elective','r-elec-cat':'elective','r-elec-inst':'elective'};
function _repInstLabel(id){return DB.instruments.items.find(i=>i.id===id)?.name||id||'（無）';}
// 通知後台（寫入 repInstChanges，管理員首頁「樂器異動通知」會顯示）
function _repNotifyInstAttempt(type,action,toInst,toText){
  const u=ST.user;if(!u||!u.id)return;
  const now=Date.now();
  window._repAttemptAt=window._repAttemptAt||{};
  const key=u.id+'_'+type;
  if(now-(window._repAttemptAt[key]||0)<30000)return; // 30 秒內同一修別只通知一次，避免洗版
  window._repAttemptAt[key]=now;
  const notice={
    studentId:u.id,studentName:u.name,class:u.class,seat:u.seat,
    kind:'attempt',
    changes:[{type,label:_REP_TYPE_CN[type],from:_repInstLabel(u[type]),
      to:action==='delete'?'刪除此修別':(toText||('改為 '+_repInstLabel(toInst))),attempt:true}],
    at:new Date().toISOString(),read:false
  };
  const id=u.id+'_'+type+'_'+now;
  try{fbSet('repInstChanges',id,notice);}catch(e){console.warn('[樂器鎖定] 通知寫入失敗',e);}
  if(!DB.repInstChanges)DB.repInstChanges={};
  DB.repInstChanges[id]=notice;
}
// 把某修別的畫面還原成後台設定值
function _repRestoreInstUI(type){
  const u=ST.user;if(!u||!u[type])return;
  const setV=(id,v)=>{const el=document.getElementById(id);if(el)el.value=v||'';};
  const pre=type==='elective'?'r-elec':('r-'+type);
  const inst=DB.instruments.items.find(i=>i.id===u[type]);
  if(type==='elective'){
    const tog=document.getElementById('r-elec-tog');if(tog)tog.checked=true;
    const area=document.getElementById('r-elec-area');if(area)area.style.display='block';
  }
  if(!inst)return;
  const catSel=document.getElementById(pre+'-cat');
  if(catSel&&![...catSel.options].some(o=>o.value===inst.cat)){
    DB.instruments.categories.slice().sort((a,b)=>a.order-b.order).forEach(c=>catSel.appendChild(new Option(c.name,c.id)));
  }
  setV(pre+'-cat',inst.cat);
  filterRepInst(type);
  const instSel=document.getElementById(pre+'-inst');
  if(instSel&&![...instSel.options].some(o=>o.value===u[type])){
    instSel.innerHTML='';
    DB.instruments.items.filter(i=>i.cat===inst.cat).sort((a,b)=>a.order-b.order).forEach(i=>instSel.appendChild(new Option(i.name,i.id)));
  }
  setV(pre+'-inst',u[type]);
  if(type==='minor'){const r=document.getElementById('r-minor-rep');if(r)r.style.display='block';}
}
// 全域攔截（capture）：先於各欄位原本的 onchange 執行
document.addEventListener('change',function(e){
  const type=_REP_LOCK_IDS[e.target&&e.target.id];
  if(!type)return;
  const u=ST.user;
  if(!u||u.role!=='student'||!u[type])return; // 非學生，或後台尚未設定此修別 → 放行
  e.stopImmediatePropagation();e.stopPropagation();
  const id=e.target.id;
  let action='modify',toInst='',toText='';
  if(id==='r-elec-tog')action='delete';
  else if(id.endsWith('-cat')){
    action=e.target.value?'modify':'delete';
    const cn=DB.instruments.categories.find(c=>c.id===e.target.value)?.name;
    toText=cn?'更改大項類別為「'+cn+'」':'';
  }
  else{toInst=e.target.value;action=toInst?'modify':'delete';}
  _repRestoreInstUI(type);
  _repNotifyInstAttempt(type,action,toInst,toText);
  alert('【'+_REP_TYPE_CN[type]+'】樂器已由音樂科辦設定，學生無法自行修改或刪除。\n\n如有疑問，請聯絡音樂科辦。\n（系統已通知音樂科辦）');
},true);
function _repApplyInstLock(){
  const u=ST.user;if(!u)return;
  Object.keys(_REP_LOCK_IDS).forEach(id=>{
    const type=_REP_LOCK_IDS[id];const el=document.getElementById(id);if(!el)return;
    const locked=!!u[type];
    el.style.opacity=locked?'0.75':'';
    el.title=locked?'此樂器由音樂科辦設定，無法自行修改；如有疑問請聯絡音樂科辦':'';
  });
}
window._repApplyInstLock=_repApplyInstLock;window._repNotifyInstAttempt=_repNotifyInstAttempt;

// ════════════════════════════════════════════════
// ★ 學生自行新增「後台尚未設定」的修別 → 需音樂科辦審核同意後才生效
//   申請存在 pendingApprovals（kind:'instAdd'，id = ia_學生ID_修別），同意前不會寫入學生的 major/minor/elective，
//   所以不影響考程、排程、老師名單與任何後台設定。
// ════════════════════════════════════════════════
const _REP_UKEY={
  major:{ac:'major_ac',at:'major_at',fc:'major_fc',ft:'major_ft',ex:'major_extra'},
  minor:{ac:'minor_ac',at:'minor_at',fc:'minor_fc',ft:'minor_ft',ex:'minor_extra'},
  elective:{ac:'elec_ac',at:'elec_at',fc:'elec_fc',ft:'elec_ft',ex:'elec_extra'}
};
function _iaId(sid,t){return 'ia_'+sid+'_'+t;}
function _iaRec(sid,t){const r=(DB.pendingApprovals||{})[_iaId(sid,t)];return (r&&r.kind==='instAdd')?r:null;}
// 把「待審核」中的申請內容帶回填報表單（讓學生可繼續修改尚未審核的申請）
function _repPendingPrefill(){
  const u=ST.user;if(!u)return;
  const setV=(id,v)=>{const el=document.getElementById(id);if(el)el.value=v||'';};
  ['major','minor','elective'].forEach(t=>{
    if(u[t])return;
    const r=_iaRec(u.id,t);if(!r||r.status!=='pending')return;
    const inst=DB.instruments.items.find(i=>i.id===r.inst);if(!inst)return;
    const pre=t==='elective'?'r-elec':('r-'+t);
    if(t==='elective'){
      const tog=document.getElementById('r-elec-tog');if(tog)tog.checked=true;
      const area=document.getElementById('r-elec-area');if(area)area.style.display='block';
    }
    const catSel=document.getElementById(pre+'-cat');
    if(catSel&&![...catSel.options].some(o=>o.value===inst.cat)){
      DB.instruments.categories.slice().sort((a,b)=>a.order-b.order).forEach(c=>catSel.appendChild(new Option(c.name,c.id)));
    }
    setV(pre+'-cat',inst.cat);filterRepInst(t);
    const instSel=document.getElementById(pre+'-inst');
    if(instSel&&![...instSel.options].some(o=>o.value===r.inst)){
      instSel.innerHTML='';
      DB.instruments.items.filter(i=>i.cat===inst.cat).sort((a,b)=>a.order-b.order).forEach(i=>instSel.appendChild(new Option(i.name,i.id)));
    }
    setV(pre+'-inst',r.inst);
    setV(pre+'-ac',r.ac);setV(pre+'-at',r.at);setV(pre+'-fc',r.fc);setV(pre+'-ft',r.ft);
    if(t==='minor'){const rp=document.getElementById('r-minor-rep');if(rp)rp.style.display='block';}
  });
}
window._repPendingPrefill=_repPendingPrefill;

window._autoFillRepInstruments=_autoFillRepInstruments;
function _autoFillRepInstruments(){
  const u=ST.user;if(!u)return;
  const setV=(id,v)=>{const el=document.getElementById(id);if(el)el.value=v||'';};
  // ★ 已設定的樂器由 _repApplyInstLock 與全域 change 攔截鎖定（學生不得自行修改／刪除）
  // 顯示提示說明已有預設值
  const hasAdminSet=u.major||u.minor||u.elective;
  if(hasAdminSet){
    let hint=document.getElementById('rep-admin-set-hint');
    if(!hint){
      hint=document.createElement('div');hint.id='rep-admin-set-hint';
      hint.style.cssText='margin-bottom:10px;padding:8px 12px;background:#e8f4fd;border-left:3px solid var(--steel);border-radius:var(--r);font-family:DM Mono,monospace;font-size:10px;color:var(--steel)';
      hint.textContent='🔒 主修／副修／選修樂器由音樂科辦設定，無法自行修改或刪除；如有疑問請聯絡音樂科辦。';
      const formArea=document.getElementById('rep-form-area');
      if(formArea)formArea.insertBefore(hint,formArea.firstChild);
    }
  }
  // 主修：帶入但不鎖定
  if(u.major){
    const inst=DB.instruments.items.find(i=>i.id===u.major);
    if(inst){setV('r-major-cat',inst.cat);filterRepInst('major');}
    setV('r-major-inst',u.major);
    if(u.major_ac)setV('r-major-ac',u.major_ac);
    if(u.major_at)setV('r-major-at',u.major_at);
    if(u.major_fc)setV('r-major-fc',u.major_fc);
    if(u.major_ft)setV('r-major-ft',u.major_ft);
  }
  // 副修：帶入但不鎖定
  if(u.minor){
    const inst=DB.instruments.items.find(i=>i.id===u.minor);
    if(inst){setV('r-minor-cat',inst.cat);filterRepInst('minor');}
    setV('r-minor-inst',u.minor);
    document.getElementById('r-minor-rep').style.display='block';
    if(u.minor_ac)setV('r-minor-ac',u.minor_ac);
    if(u.minor_at)setV('r-minor-at',u.minor_at);
    if(u.minor_fc)setV('r-minor-fc',u.minor_fc);
    if(u.minor_ft)setV('r-minor-ft',u.minor_ft);
  }
  // 選修：帶入但不鎖定
  if(u.elective){
    const tog=document.getElementById('r-elec-tog');
    if(tog)tog.checked=true;
    document.getElementById('r-elec-area').style.display='block';
    const inst=DB.instruments.items.find(i=>i.id===u.elective);
    if(inst){
      // ★ 確保 r-elec-cat 選單已有此大項的 option（防止 initDropdowns 還沒跑完）
      const catSel=document.getElementById('r-elec-cat');
      if(catSel&&![...catSel.options].some(o=>o.value===inst.cat)){
        DB.instruments.categories.sort((a,b)=>a.order-b.order)
          .forEach(c=>catSel.appendChild(new Option(c.name,c.id)));
      }
      setV('r-elec-cat',inst.cat);
      filterRepInst('elective');
      // ★ 若 filterRepInst 後 r-elec-inst 還沒有目標樂器的 option，手動補入
      const instSel=document.getElementById('r-elec-inst');
      if(instSel&&![...instSel.options].some(o=>o.value===u.elective)){
        instSel.innerHTML='';
        DB.instruments.items.filter(i=>i.cat===inst.cat).sort((a,b)=>a.order-b.order)
          .forEach(i=>instSel.appendChild(new Option(i.name,i.id)));
      }
    }
    setV('r-elec-inst',u.elective);
    if(u.elec_ac)setV('r-elec-ac',u.elec_ac);
    if(u.elec_at)setV('r-elec-at',u.elec_at);
    if(u.elec_fc)setV('r-elec-fc',u.elec_fc);
    if(u.elec_ft)setV('r-elec-ft',u.elec_ft);
    // ★ 延遲再確認一次（應對 DOM 渲染時序問題）
    requestAnimationFrame(()=>{
      const instSel2=document.getElementById('r-elec-inst');
      if(instSel2&&u.elective&&instSel2.value!==u.elective){
        if(inst){
          const catSel2=document.getElementById('r-elec-cat');
          if(catSel2)catSel2.value=inst.cat;
          filterRepInst('elective');
          instSel2.value=u.elective;
        }
      }
    });
  }
  _repPendingPrefill();
  _repApplyInstLock();
  // ★ 載入完成後觸發指定曲規則建議
  setTimeout(()=>{
    if(u.major)aprApply('major');
    if(u.minor)aprApply('minor');
    if(u.elective)aprApply('elective');
  },50);
}
window.renderRepPage=renderRepPage;

function renderScoresPage(){
  const el=document.getElementById('scores-body');if(!el)return;
  const u=ST.user;if(!u||u.role!=='student'){el.innerHTML='';return;}
  const types=[];
  if(u.major)types.push({type:'major',inst:u.major,ac:u.major_ac,at:u.major_at,fc:u.major_fc,ft:u.major_ft});
  if(u.minor)types.push({type:'minor',inst:u.minor,ac:u.minor_ac,at:u.minor_at,fc:u.minor_fc,ft:u.minor_ft});
  if(u.elective)types.push({type:'elective',inst:u.elective,ac:u.elec_ac,at:u.elec_at,fc:u.elec_fc,ft:u.elec_ft});

  // ★ Bug1：types 為空時（管理員尚未設定樂器 or 成績未開放）顯示友善說明
  if(!types.length){
    // 確認存取控制狀態
    const access=DB.config.studentAccess?.scores;
    if(access===false){
      el.innerHTML=`<div class="card" style="text-align:center;padding:36px">
        <div style="font-size:36px;margin-bottom:12px">🔒</div>
        <div style="font-family:'DM Mono',monospace;font-size:12px;color:var(--muted)">此功能尚未開放</div>
      </div>`;
    } else {
      el.innerHTML=`<div class="card" style="text-align:center;padding:36px">
        <div style="font-size:36px;margin-bottom:12px">📭</div>
        <div style="font-size:15px;color:var(--ink);margin-bottom:8px">尚無評語資料</div>
        <div style="font-family:'DM Mono',monospace;font-size:11px;color:var(--muted);line-height:1.9">
          可能原因：<br>
          ① 管理員尚未設定您的樂器別<br>
          ② 評審尚未完成評分<br>
          ③ 成績尚未開放查閱
        </div>
      </div>`;
    }
    return;
  }

  el.innerHTML=types.map(t=>{
    const entryKey=u.id+'_'+t.type;
    const tCatId=DB.instruments.items.find(i=>i.id===t.inst)?.cat;
    const roomId=_findScoredRoomForEntry(u.id, t.type, tCatId);
    const jurorData=DB.juryScores[roomId]?.[entryKey]||{};
    const scoreArr=_safeJurors(jurorData).filter(s=>!s.absent);
    // ★ 修正：傳入 entry 資訊，讓 calcFinal 能正確處理 * 不計分欄位的權重重分配
    const _entryForCalc={studentId:u.id,type:t.type,catId:tCatId,instId:t.inst,class:u.class};
    let result=scoreArr.length?calcFinal(scoreArr,roomId,_entryForCalc):{finalScore:null,fS:null,fA:null,fF:null,fieldAvgs:{}};
    // ★ 修正：套用違規扣分（與後台/成績單一致）。學生頁先前漏算，導致該扣分的沒扣、原因也沒顯示。
    const ded=DB.deductions[entryKey]||{amount:0,reason:''};
    const _mr=_multiRoomExam(u.id,t.type,{catId:tCatId,instId:t.inst,class:u.class}); // ★ 同修別多考場：取平均
    if(_mr)result={finalScore:_mr.avg,fS:null,fA:null,fF:null,fieldAvgs:_mr.fieldAvgs};
    const fsRaw=result.finalScore;
    const fs=fsRaw!==null?Math.max(0,fsRaw-(ded.amount||0)):null;
    const hasDed=(ded.amount||0)>0;
    // ★ 動態欄位：只顯示「該生實際有考」的評分項目（過濾掉管理員設定不計分、或全體評審打 * 的欄）
    const _allFields=getRoomFields(roomId);
    let _shownFields=_allFields.filter(f=>{
      if(isFieldSkipped(f,_entryForCalc))return false;          // 管理員設定此生此欄不計分
      if(scoreArr.length&&scoreArr.every(s=>s[f.id]==='*'||s[f.id+'_skip']===true))return false; // 全體評審皆打 *
      return true;
    });
    // ★ H1：成績未發佈時隱藏分數區，只顯示評語
    const resultsPublished=!!DB.config.resultsPublished;

    // ① 老師平時評語（不顯示分數）
    const tc=DB.teacherComments[u.id]?.[t.type];
    const teacherComment=tc?.comment||'';

    // ② 現場評審期末評語（只顯示自己的，依評審順序）
    const _getSortedJurorIds=(rId,jData)=>{
      const allIds=new Set();
      Object.values(DB.juryScores[rId]||{}).forEach(ed=>{Object.keys(ed||{}).forEach(k=>{if(!k.startsWith('_'))allIds.add(k);});});
      const globalOrder=[...allIds].sort();
      const localIds=Object.keys(jData);
      const sorted=globalOrder.filter(id=>localIds.includes(id));
      localIds.forEach(id=>{if(!sorted.includes(id))sorted.push(id);});
      return sorted;
    };
    const sortedJurorIds=_getSortedJurorIds(roomId,jurorData);
    let juryComments=sortedJurorIds
      .map((jid,ji)=>({idx:ji+1,comment:(jurorData[jid]?.comment||''),absent:jurorData[jid]?.absent}))
      .filter(j=>!j.absent&&j.comment);
    if(_mr){ // 多考場：欄位取各考場聯集、評語合併並標示考場
      const seen=new Set(),flds=[];
      _mr.rooms.forEach(r=>getRoomFields(r.roomId).forEach(f=>{if(!seen.has(f.id)){seen.add(f.id);flds.push(f);}}));
      _shownFields=flds.filter(f=>_mr.fieldAvgs[f.id]!==null&&_mr.fieldAvgs[f.id]!==undefined);
      juryComments=_multiRoomJuryComments(_mr);
    }
    const _multiNoteHtml=_mr?`<div style="font-size:12px;color:var(--steel);background:var(--cream);border-radius:var(--r);padding:7px 10px;margin-bottom:12px">※ 此修別在多個考場考試，成績為各考場的平均。${escHtml(_multiRoomNoteText(_mr,ded))}</div>`:'';

    return `<div class="isb">
      <div class="isb-h">
        <div>
          <span style="font-family:'DM Mono',monospace;font-size:8px;letter-spacing:2px;color:rgba(181,137,42,.7)">${escHtml(typeName(t.type))} · </span>
          <span class="isb-h-name">${escHtml(iname(t.inst))}</span>
        </div>
        ${resultsPublished
          ? `<div class="isb-h-score ${fs!==null&&fs<60?'red-score':''}">${fs!==null?fs.toFixed(2):'—'}</div>`
          : `<div style="font-family:'DM Mono',monospace;font-size:9px;color:rgba(181,137,42,.6);letter-spacing:1px">成績待發佈</div>`}
      </div>
      <div class="isb-b">
        ${resultsPublished?_multiNoteHtml:''}
        ${resultsPublished&&hasDed?`<div style="color:var(--rust);font-size:13px;margin-bottom:12px;font-weight:500">⚠ 違規扣分 -${ded.amount}${ded.reason?`　原因：${escHtml(ded.reason)}`:''}</div>`:''}
        ${resultsPublished?`<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:12px;margin-bottom:14px">
          ${_shownFields.map(f=>{
            const avg=result.fieldAvgs?.[f.id]??null;
            // 內建欄位附帶曲目資訊（指定曲：ac—at；自選曲：fc—ft），自訂欄位則不顯示曲目
            let songInfo='';
            if(f.id==='assigned')songInfo=`${escHtml(t.ac||'')} — ${escHtml(t.at||'')}`;
            else if(f.id==='free')songInfo=`${escHtml(t.fc||'')} — ${escHtml(t.ft||'')}`;
            return `<div>
              <div style="font-family:'DM Mono',monospace;font-size:8px;color:var(--muted);letter-spacing:2px;margin-bottom:4px">${escHtml(f.label)}</div>
              <div style="font-family:Cormorant Garamond,serif;font-size:28px;color:var(--ink)" class="${avg!==null&&avg<60?'red-score':''}">${avg!==null?avg.toFixed(1):'—'}</div>
              ${songInfo.trim()!=='—'&&songInfo?`<div style="font-size:11px;color:var(--muted);margin-top:3px">${songInfo}</div>`:''}
            </div>`;
          }).join('')}
        </div>`:''}

        <!-- ① 老師的平時評語（不顯示分數） -->
        <div style="background:var(--cream);border-left:3px solid var(--steel);border-radius:0 var(--r) var(--r) 0;padding:10px 14px;margin-bottom:10px">
          <div style="font-family:'DM Mono',monospace;font-size:8px;letter-spacing:2px;color:var(--steel);margin-bottom:5px">評語 ① 指導老師平時評語</div>
          <div style="font-size:13px;line-height:1.9;color:var(--ink);white-space:pre-wrap">${escHtml(teacherComment)||'（老師尚未填寫評語）'}</div>
        </div>

        <!-- ② 現場評審期末評語（只顯示自己） -->
        <div style="background:#f0f4ff;border-left:3px solid var(--blue);border-radius:0 var(--r) var(--r) 0;padding:10px 14px">
          <div style="font-family:'DM Mono',monospace;font-size:8px;letter-spacing:2px;color:var(--blue);margin-bottom:5px">評語 ② 現場評審期末評語</div>
          ${juryComments.length
            ? juryComments.map(j=>`
                <div style="margin-bottom:${j===juryComments[juryComments.length-1]?'0':'8px'}">
                  <span style="font-family:'DM Mono',monospace;font-size:8px;color:var(--muted);margin-right:6px">${j.room?escHtml(j.room)+' · ':''}評審 ${j.idx}</span>
                  <span style="font-size:13px;line-height:1.9;color:var(--ink);white-space:pre-wrap">${escHtml(j.comment)}</span>
                </div>`).join('')
            : '<div style="font-size:12px;color:var(--muted)">（尚無評審評語）</div>'
          }
        </div>
      </div>
    </div>`;
  }).join('')||'<p style="color:var(--muted);font-family:\'DM Mono\',monospace;font-size:12px">尚無成績資料</p>';
}

// ════════════════════════════════════════════════
// STUDENT: SCHEDULE LOOKUP
// ════════════════════════════════════════════════
function _findRoomForCat(catId){
  // 先用 allowedCats，再 fallback 到 cats，最後 fallback 第一個考場
  return DB.rooms.find(r=>(r.allowedCats||[]).includes(catId))
      || DB.rooms.find(r=>(r.cats||[]).includes(catId))
      || DB.rooms[0]
      || null;
}
window._findRoomForCat=_findRoomForCat;

// ★ 修正：找出某學生某修別「實際被排入並有評分」的考場 id。
//   舊作法只用 _findRoomForCat（依樂器大項反查），當學生實際被排到非預設考場
//   （例如同一大項分多考場、手動排場、聲樂流行等跨類考場）時會抓錯考場，
//   導致成績單／我的成績「分數與評語整段帶不進來」。
//   ★ 再修正：原本優先用「排程快照」找考場，但快照只代表「排在哪」，不代表
//     「分數/評語存在哪」。若現場臨時換考場、或副修集中到另一考場評分，
//     快照考場可能沒有評語 → 出現「分數有、評語沒帶入」。
//   新優先順序：
//     ① DB.juryScores 中『同時存有評語(comment)』的考場（最可靠）
//     ② DB.juryScores 中存有任一評分資料的考場
//     ③ 排程快照中記錄此 studentId_type 的考場
//     ④ fallback：_findRoomForCat（樂器大項預設考場）
function _findScoredRoomForEntry(studentId, type, catId){
  const ek=studentId+'_'+type;
  const js=DB.juryScores||{};
  // ① 有「評語」的考場最優先
  for(const rId of Object.keys(js)){
    const ed=js[rId]?.[ek];
    if(ed&&Object.keys(ed).some(k=>!k.startsWith('_')&&ed[k]&&typeof ed[k]==='object'&&ed[k].comment))
      return rId;
  }
  // ② 有任一評分資料（含分數或缺考）的考場
  for(const rId of Object.keys(js)){
    const ed=js[rId]?.[ek];
    if(ed&&Object.keys(ed).some(k=>!k.startsWith('_')))
      return rId;
  }
  // ③ 排程快照
  const snap=DB.savedScheduleSnapshot||{};
  for(const rId of Object.keys(snap)){
    const arr=snap[rId]||[];
    if(arr.some(e=>e&&(e.entryKey===ek||(e.studentId===studentId&&e.type===type))))
      return rId;
  }
  // ④ fallback：樂器大項預設考場
  return _findRoomForCat(catId)?.id||'';
}
window._findScoredRoomForEntry=_findScoredRoomForEntry;
// ★ 某考場的排程名單（評審現場評分、監考、學生查詢、批次編輯共用）
//   1) 已「儲存排程」→ 用快照（順序與內容 = 存檔當下的考試排程）
//   2) 該考場沒有快照 → 依「考試排程」目前設定即時計算（原本會變成空白或錯誤的名單）
let _liveRoomCache=null,_liveRoomCacheAt=0;
function _liveScheduleCached(){
  const now=Date.now();
  if(_liveRoomCache&&now-_liveRoomCacheAt<800)return _liveRoomCache;
  try{_liveRoomCache=_computeLiveScheduleByRoom();}catch(e){console.warn('[liveSchedule]',e);_liveRoomCache={};}
  _liveRoomCacheAt=now;return _liveRoomCache;
}
function _liveRoomEntries(roomId){
  const v=_liveScheduleCached()[roomId];
  return v?v.entries.map(e=>({...e,roomId})):[];
}
function _roomHasSnapshot(roomId){
  const sn=(DB.savedScheduleSnapshot||{})[roomId];return Array.isArray(sn)&&sn.length>0;
}
function _publishedRoomEntries(roomId){
  if(_roomHasSnapshot(roomId))return DB.savedScheduleSnapshot[roomId].map(e=>({...e,roomId}));
  return _liveRoomEntries(roomId);
}
// ════════════════════════════════════════════════
// ★ 額外曲目（學生除了指定曲、自選曲之外，自己新增的曲目）
//   資料：users.major_extra / minor_extra / elec_extra = [{label,composer,title}]
//   label 是學生自訂的標題（例如「第二首自選曲」）
// ════════════════════════════════════════════════
const _EXTRA_KEY={major:'major_extra',minor:'minor_extra',elective:'elec_extra'};
const _REP_EXTRA_MAX=8;
function _normExtras(list){
  return (Array.isArray(list)?list:[]).map(x=>({
    label:String((x&&x.label)||'').trim(),composer:String((x&&x.composer)||'').trim(),title:String((x&&x.title)||'').trim()
  })).filter(x=>x.composer||x.title);
}
// 取得某筆名單（entry）的額外曲目：優先讀學生最新填報，沒有才用快照內的值
function _entryExtras(e){
  if(!e)return [];
  const stu=e.studentId?DB.users.find(u=>u.id===e.studentId):null;
  const key=_EXTRA_KEY[e.type];
  if(stu&&key&&(Array.isArray(stu[key])||stu.repDone))return _normExtras(stu[key]);
  return _normExtras(e.extra);
}
function _extraLabel(x){return x.label||'加選曲';}
// 一般文字（匯出用）：「第二首自選曲：作曲家 — 曲目」，多首用換行分隔
function _extrasText(list){
  return (list||[]).map(x=>_extraLabel(x)+'：'+(x.composer||'')+(x.title?' — '+x.title:'')).join('\n');
}
function _pieceCellHtml(a,b){
  if(!a&&!b)return '';
  return escHtml(a||'—')+(b?' — <em>'+escHtml(b)+'</em>':'');
}
// 表格中「自選曲」欄：自選曲 + 額外曲目
function _freeCellHtml(e,fc,ft){
  const ex=_entryExtras(e);
  const main=_pieceCellHtml(fc,ft);
  const exHtml=ex.map(x=>`<div style="margin-top:3px"><span style="font-size:10px;color:var(--muted)">${escHtml(_extraLabel(x))}</span> ${_pieceCellHtml(x.composer,x.title)}</div>`).join('');
  return (main||exHtml)?(main+exHtml):'—';
}

// ★ 全部考場的排程名單（已存檔的用快照；沒存檔的考場依考試排程即時算）
function _allPublishedSched(){
  const out=[];const snap=DB.savedScheduleSnapshot||{};
  DB.rooms.forEach(room=>{
    _publishedRoomEntries(room.id).forEach(e=>out.push({
      ...e,roomId:room.id,roomName:e.roomName||room.name||room.id,roomLocation:e.roomLocation||room.location||'',
      ac:e.ac||'',at:e.at||'',fc:e.fc||'',ft:e.ft||'',catId:e.catId||''}));
  });
  Object.keys(snap).filter(rid=>Array.isArray(snap[rid])&&snap[rid].length&&!DB.rooms.some(r=>r.id===rid)).forEach(rid=>{
    snap[rid].forEach(e=>out.push({...e,roomId:rid,roomName:e.roomName||rid}));
  });
  out.sort((a,b)=>{
    const ri=DB.rooms.findIndex(r=>r.id===a.roomId)-DB.rooms.findIndex(r=>r.id===b.roomId);
    return ri!==0?ri:(a.order||0)-(b.order||0);
  });
  return out;
}
function getScheduleEntries(){
  // ★ 每個學生每個修別都放入「全部考場清單」，roomId 固定為當前排程選擇的考場。
  // 考場歸屬完全由排程篩選決定，不依賴 allowedCats。
  const entries=[];
  students().forEach(s=>{
    const types=[];
    if(s.major)types.push({type:'major',instId:s.major,ac:s.major_ac,at:s.major_at,fc:s.major_fc,ft:s.major_ft,ex:_normExtras(s.major_extra)});
    if(s.minor)types.push({type:'minor',instId:s.minor,ac:s.minor_ac,at:s.minor_at,fc:s.minor_fc,ft:s.minor_ft,ex:_normExtras(s.minor_extra)});
    if(s.elective)types.push({type:'elective',instId:s.elective,ac:s.elec_ac,at:s.elec_at,fc:s.elec_fc,ft:s.elec_ft,ex:_normExtras(s.elec_extra)});
    types.forEach(t=>{
      const inst=DB.instruments.items.find(i=>i.id===t.instId)||DB.instruments.items.find(i=>i.name===t.instId);
      const cat=inst?DB.instruments.categories.find(c=>c.id===inst.cat):null;
      // 每個修別產生一筆 entry，roomId 由排程篩選時的 SCH_STATE.roomId 決定
      // 此處 roomId 預設空字串，renderSchedule 過濾時再比對
      entries.push({
        studentId:s.id,name:s.name,class:s.class,seat:s.seat,
        instId:inst?inst.id:t.instId,instName:inst?inst.name:(t.instId+'（未對應樂器）'),catId:inst?.cat,catOrder:cat?.order??99,
        type:t.type,typeOrder:{major:0,minor:1,elective:2}[t.type],
        ac:t.ac||'',at:t.at||'',fc:t.fc||'',ft:t.ft||'',extra:t.ex||[],
        roomId:SCH_STATE?.roomId||'',
        roomName:SCH_STATE?.roomId?(DB.rooms.find(r=>r.id===SCH_STATE.roomId)?.name||'—'):'全部考場',
        roomLocation:SCH_STATE?.roomId?(DB.rooms.find(r=>r.id===SCH_STATE.roomId)?.location||''):'',
        order:0,
      });
    });
  });
  entries.sort((a,b)=>a.catOrder-b.catOrder||a.typeOrder-b.typeOrder||DB.classes.indexOf(a.class)-DB.classes.indexOf(b.class)||a.seat-b.seat);
  let cnt=0;
  entries.forEach(e=>{e.order=++cnt;});
  return entries;
}

// ─── 學生考試順序：初始化考場按鈕 ───
function renderStuSchedule(){
  // 建立考場按鈕（與教師介面相同）
  const btnContainer=document.getElementById('stu-schedule-room-btns');
  if(btnContainer){
    const activeRooms=DB.rooms.filter(r=>_publishedRoomEntries(r.id).length>0);
    btnContainer.innerHTML=
      '<button class="btn btn-p btn-sm" onclick="stuSchSelectRoom(\'\',this)">全部考場</button>'+
      activeRooms.map(r=>`<button class="btn btn-s btn-sm" onclick="stuSchSelectRoom('${r.id}',this)">${r.name}</button>`).join('');
  }
  stuSchSelectRoom('',null);
}

let _stuSchActiveRoom='';
function stuSchSelectRoom(roomId,btn){
  _stuSchActiveRoom=roomId;
  // 高亮按鈕
  const bc=document.getElementById('stu-schedule-room-btns');
  if(bc){bc.querySelectorAll('button').forEach(b=>{b.className='btn btn-s btn-sm';});if(btn)btn.className='btn btn-p btn-sm';else{const f=bc.querySelector('button');if(f)f.className='btn btn-p btn-sm';}}

  // 顯示考場時間資訊
  const infoDiv=document.getElementById('stu-schedule-room-info');
  const infoText=document.getElementById('stu-schedule-room-info-text');
  if(infoDiv&&infoText){
    if(roomId){
      const room=DB.rooms.find(r=>r.id===roomId);
      if(room){
        const dt=_fmtRoomDatetime(room);
        const loc=room.location?'📍 '+room.location:'';
        const lines=[dt,loc].filter(Boolean);
        if(lines.length){
          infoText.innerHTML='<strong>'+escHtml(room.name)+'</strong>　'+lines.map(l=>escHtml(l)).join('　');
          infoDiv.style.display='block';
        } else {infoDiv.style.display='none';}
      } else {infoDiv.style.display='none';}
    } else {
      // 全部考場：列出所有有時間的考場
      const activeRooms=DB.rooms.filter(r=>_publishedRoomEntries(r.id).length>0);
      const lines=activeRooms.map(r=>{
        const dt=_fmtRoomDatetime(r);
        return dt?('<strong>'+escHtml(r.name)+'</strong>　'+escHtml(dt)+(r.location?'　📍 '+escHtml(r.location):'')):'';
      }).filter(Boolean);
      if(lines.length){infoText.innerHTML=lines.join('<br>');infoDiv.style.display='block';}
      else{infoDiv.style.display='none';}
    }
  }

  // 渲染名單（邏輯同教師介面 teaSchSelectRoom，並過濾 removedEntries）
  const tbody=document.getElementById('stu-sched-tbody');if(!tbody)return;
  const nameQ=(document.getElementById('lookup-name')?.value||'').toLowerCase();
  const instQ=(document.getElementById('lookup-inst')?.value||'');

  const snap=DB.savedScheduleSnapshot||{};
  const hasSnap=Object.values(snap).some(arr=>arr&&arr.length>0);
  let entries=[];

  const _getRemovedForRoom=(rid)=>{
    const st=(_SCH_ROOM_STATES&&_SCH_ROOM_STATES[rid])||{};
    const raw=st.removedEntries;
    return raw instanceof Set?raw:new Set(Array.isArray(raw)?raw:[]);
  };

  if(true){ // ★ 每個考場：有快照用快照，沒有就用即時排程
    if(roomId){
      const removed=_getRemovedForRoom(roomId);
      entries=_publishedRoomEntries(roomId)
        .filter(e=>!removed.has(e.studentId+'_'+e.type))
        .slice().sort((a,b)=>(a.order||0)-(b.order||0));
      const room=DB.rooms.find(r=>r.id===roomId);
      entries.forEach((e,i)=>{e._roomName=e.roomName||room?.name||roomId;e._roomLoc=e.roomLocation||room?.location||'';e._displayOrder=e.order||i+1;});
    } else {
      DB.rooms.forEach(r=>{
        const removed=_getRemovedForRoom(r.id);
        _publishedRoomEntries(r.id).filter(e=>!removed.has(e.studentId+'_'+e.type))
          .slice().sort((a,b)=>(a.order||0)-(b.order||0))
          .forEach(e=>{entries.push({...e,_roomName:e.roomName||r.name,_roomLoc:e.roomLocation||r.location||'',_displayOrder:e.order||0});});
      });
    }
  }

  const shown=entries.filter(e=>(!nameQ||e.name.toLowerCase().includes(nameQ))&&(!instQ||e.instId===instQ));
  tbody.innerHTML=shown.map(e=>{
    const {ac,at,fc,ft}=_getEntryRep(e);
    return `<tr>
    <td style="font-family:'DM Mono',monospace;color:var(--ink);font-weight:600">${e._displayOrder}</td>
    <td style="color:var(--ink)">${escHtml(e._roomName)}</td>
    <td style="color:var(--ink);font-family:'DM Mono',monospace;font-size:11px">${escHtml(e._roomLoc||'—')}</td>
    <td style="color:var(--ink)">${escHtml(e.class)}</td>
    <td style="color:var(--ink);font-weight:600">${escHtml(e.name)}${_dqBadgeHtml(e.studentId,e.type)}</td>
    <td style="color:var(--ink)">${escHtml(e.instName)}</td>
    <td>${typeBadge(e.type)}</td>
    <td style="font-size:12px;color:var(--ink)">${_pieceCellHtml(ac,at)||'—'}</td>
    <td style="font-size:12px;color:var(--ink)">${_freeCellHtml(e,fc,ft)}</td>
  </tr>`;}).join('')||'<tr><td colspan="9" style="text-align:center;color:var(--muted);padding:20px;font-family:\'DM Mono\',monospace;font-size:12px">查無資料（請確認管理員已存檔排程）</td></tr>';
}
window.stuSchSelectRoom=stuSchSelectRoom;

// ★ 即時姓名搜尋
function onStuNameInput(){
  const nameQ=(document.getElementById('lookup-name')?.value||'').trim();
  const infoBar=document.getElementById('stu-name-search-info');
  const roomBtns=document.getElementById('stu-schedule-room-btns');
  const roomInfo=document.getElementById('stu-schedule-room-info');
  const roomCard=roomBtns?.closest('.card');

  if(nameQ){
    // 有姓名：跨所有考場搜尋，隱藏考場按鈕區
    if(roomCard)roomCard.style.display='none';
    if(roomInfo)roomInfo.style.display='none';

    // 取全部快照資料
    const snap=DB.savedScheduleSnapshot||{};
    const hasSnap=Object.values(snap).some(arr=>arr&&arr.length>0);
    let allEntries=[];
    const _getRemovedForRoom=(rid)=>{const st=(_SCH_ROOM_STATES&&_SCH_ROOM_STATES[rid])||{};const raw=st.removedEntries;return raw instanceof Set?raw:new Set(Array.isArray(raw)?raw:[]);};

    DB.rooms.forEach(r=>{
      const removed=_getRemovedForRoom(r.id);
      _publishedRoomEntries(r.id).filter(e=>!removed.has(e.studentId+'_'+e.type))
        .slice().sort((a,b)=>(a.order||0)-(b.order||0))
        .forEach(e=>allEntries.push({...e,_roomName:e.roomName||r.name,_roomLoc:e.roomLocation||r.location||'',_displayOrder:e.order||0}));
    });

    // 模糊比對姓名
    const q=nameQ.toLowerCase();
    const matched=allEntries.filter(e=>e.name&&e.name.toLowerCase().includes(q));

    // 更新提示列
    if(infoBar){
      if(matched.length){
        // 找出匹配的不重複姓名
        const names=[...new Set(matched.map(e=>e.name))];
        infoBar.innerHTML='🔍 找到 <strong>'+escHtml(names.join('、'))+'</strong> 共 '+matched.length+' 筆考試記錄';
        infoBar.style.display='block';
      } else {
        infoBar.innerHTML='🔍 查無符合「'+escHtml(nameQ)+'」的學生';
        infoBar.style.display='block';
      }
    }

    // 渲染結果
    const tbody=document.getElementById('stu-sched-tbody');if(!tbody)return;
    tbody.innerHTML=matched.map(e=>{
      const {ac,at,fc,ft}=_getEntryRep(e);
      return `<tr>
      <td style="font-family:'DM Mono',monospace;color:var(--ink);font-weight:600">${e._displayOrder}</td>
      <td style="color:var(--ink)">${escHtml(e._roomName)}</td>
      <td style="color:var(--ink);font-family:'DM Mono',monospace;font-size:11px">${escHtml(e._roomLoc||'—')}</td>
      <td style="color:var(--ink)">${escHtml(e.class)}</td>
      <td style="color:var(--ink);font-weight:600">${escHtml(e.name)}</td>
      <td style="color:var(--ink)">${escHtml(e.instName)}</td>
      <td>${typeBadge(e.type)}</td>
      <td style="font-size:12px;color:var(--ink)">${_pieceCellHtml(ac,at)||'—'}</td>
      <td style="font-size:12px;color:var(--ink)">${_freeCellHtml(e,fc,ft)}</td>
    </tr>`;}).join('')||'<tr><td colspan="9" style="text-align:center;color:var(--muted);padding:20px;font-family:\'DM Mono\',monospace;font-size:12px">查無資料</td></tr>';
  } else {
    // 清空搜尋：恢復考場按鈕區，顯示目前選定考場
    if(roomCard)roomCard.style.display='';
    if(infoBar)infoBar.style.display='none';
    stuSchSelectRoom(_stuSchActiveRoom,null);
  }
}

function doLookup(){onStuNameInput();}
function clearLookup(){const n=document.getElementById('lookup-name');if(n)n.value='';onStuNameInput();}

// ════════════════════════════════════════════════
// TEACHER MODULE
// ════════════════════════════════════════════════
// ── 取得「該教師負責的學生」 ──
// ST._teaViewAll=true 時，admin 顯示全部學生；false 時依 teacherStudents 篩選
// ★ 目前登入教師是否「負責」某學生的某修別（交叉比對 + 人工指定）
function _teaOwnsType(s,k){
  if(ST.role==='admin'&&(ST._teaViewAll||!_teaMyStudentIds(ST.user?.id).length))return true;
  if(!s[k])return false;
  const info=_resolveTeacherForType(s.id,s[k],k);
  if(info.confidence==='override-none')return false;
  return info.names.includes(ST.user?.name);
}
// ★ 修正：學生「明明在老師的指導名單內」卻整個消失的問題。
//   原本只看系統「猜」的負責老師（依專長/評語作者比對），猜到別的老師就把該修別藏起來，
//   若學生所有修別都被藏起來，這位學生就完全不會出現在老師的評量頁。
//   現在：若依比對結果一個修別都沒有，但學生確實在「我的名單」中，則顯示所有「管理員沒有明確指定給別人」的修別。
function _teaIsMine(s){
  const tid=ST.user?.id;
  return !!tid&&_teaMyStudentIds(tid).includes(s.id);
}
function _teaVisibleTypes(s){
  const own=['major','minor','elective'].filter(k=>s[k]&&_teaOwnsType(s,k));
  if(own.length||!_teaIsMine(s))return own;
  // 只排除「管理員明確指定（且仍有效）給其他老師／指定不評」的修別；猜測得來的比對結果不算
  return ['major','minor','elective'].filter(k=>{
    if(!s[k])return false;
    const c=_resolveTeacherForType(s.id,s[k],k).confidence;
    return c!=='override-none'&&c!=='override';
  });
}
// 「我的名單」中但仍無法顯示的學生（原因：沒有設定修別樂器／管理員已指定給別的老師）
function _teaHiddenStudents(cf){
  return getMyStudents().filter(s=>!cf||s.class===cf).filter(s=>!_teaVisibleTypes(s).length).map(s=>{
    const has=['major','minor','elective'].some(k=>s[k]);
    return {name:s.name,cls:s.class,seat:s.seat,why:has?'管理員已將其修別指定給其他老師':'尚未設定任何修別樂器（主修／副修／選修）'};
  });
}
function _teaHiddenNoticeHtml(cf){
  if(ST.role==='admin'&&ST._teaViewAll)return '';
  const h=_teaHiddenStudents(cf);if(!h.length)return '';
  return `<div style="padding:10px 14px;margin-bottom:10px;background:#fff7e6;border-left:3px solid var(--gold);font-size:12px;line-height:1.8">
    ⚠ 您的名單中有 <strong>${h.length}</strong> 位學生目前無法評量：<br>`+
    h.map(x=>`${escHtml(x.cls||'')}${x.seat?'・座'+x.seat:''} <strong>${escHtml(x.name)}</strong>（${x.why}）`).join('<br>')+
    `<br><span style="color:var(--muted)">請聯絡管理員確認學生的修別樂器或師生對照；也可用「＋ 新增學生」自行加入。</span></div>`;
}
// ★ 修正：「是否已評量」一律從 DB.teacherComments 即時推算，不再依賴存在 users 文件上、
//   可能過期/被覆蓋的 teaDone 旗標。分數 0 也算已填；null / 空字串 / NaN 不算。
function _teaHasScore(sid,k){
  const v=DB.teacherComments?.[sid]?.[k]?.score;
  return v!==undefined&&v!==null&&v!==''&&!isNaN(Number(v));
}
function _teaStuDone(s,types){
  const ts=types||['major','minor','elective'].filter(k=>s[k]);
  return ts.some(k=>_teaHasScore(s.id,k));
}
window._teaHasScore=_teaHasScore;window._teaStuDone=_teaStuDone;
// ════════════════════════════════════════════════
// ★ 教師自行新增學生到「我的名單」
//   存在教師自己的使用者文件：users.selfStudents = { 學生ID: ['major','minor',...] }
//   （教師本來就能寫自己的使用者文件；後台看得到，也可調整）
// ════════════════════════════════════════════════
function _selfStudentsOf(tid){
  const u=DB.users.find(x=>x.id===tid);const m=u&&u.selfStudents;
  return (m&&typeof m==='object'&&!Array.isArray(m))?m:{};
}
function _teaMyStudentIds(tid){
  return [...new Set([...(DB.teacherStudents[tid]||[]),...Object.keys(_selfStudentsOf(tid))])];
}
function _persistSelfStudents(u){
  fbSet('users',u.id,{selfStudents:u.selfStudents||{}});
  if(ST.user&&ST.user.id===u.id)ST.user.selfStudents=u.selfStudents;
}
// ★ 老師自行新增學生 → 在「待處理」建立通知給後台（kind:'teaAdd'，id = ta_老師ID_學生ID），
//   後台可一鍵把學生放進該老師的正式指導名單。老師移出名單（或後台已加入正式名單）時通知自動消失。
function _taSync(me,sid){
  const id='ta_'+me.id+'_'+sid;
  const ex=(DB.pendingApprovals||{})[id];
  const types=(me.selfStudents&&Array.isArray(me.selfStudents[sid]))?me.selfStudents[sid]:[];
  const official=(DB.teacherStudents[me.id]||[]).includes(sid);
  if(!DB.pendingApprovals)DB.pendingApprovals={};
  if(!types.length||official){
    if(ex&&ex.kind==='teaAdd'&&ex.status==='pending'){delete DB.pendingApprovals[id];try{fbDelete('pendingApprovals',id);}catch(e){}}
    return;
  }
  const stu=DB.users.find(u=>u.id===sid);if(!stu)return;
  const keep=ex&&ex.kind==='teaAdd'&&ex.status==='pending';
  const rec={kind:'teaAdd',tid:me.id,teacherName:me.name,sid,studentName:stu.name,class:stu.class||'',seat:stu.seat||'',
    types:types.slice(),status:'pending',submittedAt:keep?(ex.submittedAt||new Date().toISOString()):new Date().toISOString(),
    reviewedAt:'',reviewedBy:'',reviewedByName:''};
  DB.pendingApprovals[id]=rec;
  try{fbSet('pendingApprovals',id,rec);}catch(e){console.warn('[teaAdd] 通知寫入失敗',e);}
}
function teaSelfAdd(sid,types){
  const me=DB.users.find(u=>u.id===ST.user?.id);if(!me)return false;
  const stu=DB.users.find(u=>u.id===sid&&u.role==='student');if(!stu)return false;
  if(!me.selfStudents||typeof me.selfStudents!=='object'||Array.isArray(me.selfStudents))me.selfStudents={};
  const arr=Array.isArray(me.selfStudents[sid])?me.selfStudents[sid]:(me.selfStudents[sid]=[]);
  (Array.isArray(types)?types:[types]).forEach(t=>{if(stu[t]&&!arr.includes(t))arr.push(t);});
  _persistSelfStudents(me);
  _taSync(me,sid);
  return true;
}
function teaSelfRemove(sid,type){
  const me=DB.users.find(u=>u.id===ST.user?.id);if(!me||!me.selfStudents||!Array.isArray(me.selfStudents[sid]))return;
  const stu=DB.users.find(u=>u.id===sid);
  if(!confirm('確定將「'+(stu?stu.name:'')+'」的'+typeName(type)+'移出您的名單？\n（已填寫的評量不會被刪除）'))return;
  me.selfStudents[sid]=me.selfStudents[sid].filter(t=>t!==type);
  if(!me.selfStudents[sid].length)delete me.selfStudents[sid];
  _persistSelfStudents(me);
  _taSync(me,sid);
  renderTeaTable();
  showToast('已移出名單','warn');
}
window.teaSelfAdd=teaSelfAdd;window.teaSelfRemove=teaSelfRemove;

function getMyStudents(){
  const tid=ST.user?.id;
  if(ST.role==='admin'){
    if(ST._teaViewAll)return students(); // 全部模式
    const ids=_teaMyStudentIds(tid);
    if(!ids.length)return students(); // 若尚未設定指導學生，顯示全部
    return students().filter(s=>ids.includes(s.id));
  }
  const ids=_teaMyStudentIds(tid);
  return students().filter(s=>ids.includes(s.id));
}

// ── 管理員教師模式切換 ──
function setTeaView(viewAll){
  ST._teaViewAll=!!viewAll;
  const mine=document.getElementById('tea-view-mine');
  const all=document.getElementById('tea-view-all');
  if(mine)mine.className='btn btn-xs '+(viewAll?'btn-s':'btn-p');
  if(all)all.className='btn btn-xs '+(viewAll?'btn-p':'btn-s');
  renderTeaTable();
}
window.setTeaView=setTeaView;

// ── 總覽表格 ──
// ════════════════════════════════════════════════
// ★ 建議扣考：老師在評語時勾選並寫原因 → 管理員審核（同意＝直接扣考並寫備註；不同意＝寫說明）→ 結果回到老師介面
//   存放在 pendingApprovals（老師本來就能寫入），kind:'disq'，id = dq_學生ID_修別
// ════════════════════════════════════════════════
const _tdqId=(sid,type)=>'dq_'+sid+'_'+type;
function _tdqRec(sid,type){return (DB.pendingApprovals||{})[_tdqId(sid,type)]||null;}
function _tdqEsc(x){return escHtml(x||'');}
// 老師名單每個修別下方的狀態說明
// ★ 高分（≥90）審核結果：顯示在老師的評量卡片上（管理員不同意時會附上原因）
function _hsStatusLine(sid,type){
  const r=(DB.pendingApprovals||{})['tea_'+sid+'_'+type];
  if(!r||r.kind!=='teacher')return '';
  const cur=DB.teacherComments?.[sid]?.[type]?.score;
  const box=(bg,bd,html)=>`<div style="margin:6px 14px 0;padding:7px 10px;background:${bg};border-left:3px solid ${bd};font-size:12px;line-height:1.7;color:var(--ink)">${html}</div>`;
  if(r.status==='pending'&&cur===r.score)return box('#fff7e6','var(--gold)',`⏳ <strong>${r.score} 分・待管理員審核</strong>（分數已儲存）`);
  if(r.status==='approved'&&cur===r.score)return box('#eef3ee','var(--sage)',`✓ <strong>管理員已同意 ${r.score} 分</strong>`);
  if(r.status==='rejected'&&(cur===r.finalScore||cur===r.score))return box('#fdecea','var(--rust)',`✗ <strong>管理員未同意 ${r.score} 分，已改為 ${r.finalScore??89} 分</strong><br>管理員說明：${_tdqEsc(r.reviewReason||'（未填寫說明）')}`);
  return '';
}
// 頁面上方提醒：管理員不同意的高分（老師按「知道了」後不再顯示）
function _hsRejectNoticeHtml(){
  const me=ST.user?.id;if(!me||ST.role!=='teacher')return '';
  const list=Object.entries(DB.pendingApprovals||{}).filter(([id,r])=>r&&r.kind==='teacher'&&r.status==='rejected'&&r.submittedBy===me&&!r.teacherAck);
  if(!list.length)return '';
  return `<div style="margin-bottom:12px;padding:12px 16px;background:#fdecea;border:1px solid var(--rust);border-left:4px solid var(--rust);border-radius:var(--r);font-size:13px;line-height:1.8">
    <div style="font-weight:700;margin-bottom:4px">⚠ 管理員未同意以下高分，已自動調整</div>
    ${list.map(([id,r])=>{const st=DB.users.find(u=>u.id===r.sid);return `<div style="padding:6px 0;border-top:1px dashed rgba(0,0,0,.12)"><strong>${_tdqEsc(st?st.name:r.sid)}</strong>（${typeName(r.scoreType)}）${r.score} 分 → <strong>${r.finalScore??89} 分</strong><br><span style="color:var(--muted)">管理員說明：${_tdqEsc(r.reviewReason||'（未填寫說明）')}</span>
      <button class="btn btn-s btn-xs" style="margin-left:8px" onclick="teaHsAck('${id}')">知道了</button></div>`;}).join('')}
  </div>`;
}
function teaHsAck(id){
  const r=DB.pendingApprovals?.[id];if(!r)return;
  r.teacherAck=true;fbSet('pendingApprovals',id,r);renderTeaTable();
}
window.teaHsAck=teaHsAck;
function _tdqStatusLine(sid,type){
  const r=_tdqRec(sid,type);if(!r||r.kind!=='disq')return '';
  const box=(bg,bd,html)=>`<div style="margin:6px 14px 0;padding:7px 10px;background:${bg};border-left:3px solid ${bd};font-size:12px;line-height:1.7;color:var(--ink)">${html}</div>`;
  const mine=`<div style="font-size:11px;color:var(--muted)">您的建議理由：${_tdqEsc(r.reason)}</div>`;
  if(r.status==='pending')return box('#fff7e6','var(--gold)',`🚫 <strong>已建議扣考・待管理員審核</strong><br>${mine}`);
  if(r.status==='approved')return box('#fdecea','var(--rust)',`🚫 <strong>管理員已同意扣考</strong>，此學生已列為扣考。<br>管理員備註：${_tdqEsc(r.reviewReason)}<br>${mine}`);
  if(r.status==='rejected')return box('#eef3ee','var(--sage)',`✗ <strong>管理員不同意扣考</strong><br>管理員說明：${_tdqEsc(r.reviewReason)}<br>${mine}`);
  if(r.status==='cancelled')return box('var(--cream)','var(--border)',`↺ <strong>原同意之扣考已由管理員取消</strong><br>${r.reviewReason?'原備註：'+_tdqEsc(r.reviewReason)+'<br>':''}${mine}`);
  return '';
}
// 評語表單中的「建議扣考」區塊（idp：'ti' 名單內表單、'tw' 逐位精靈）
function _tdqBlockHtml(sid,type,idp){
  const r=_tdqRec(sid,type);
  if(r&&r.kind==='disq'&&r.status==='approved')return ''; // 已扣考，不再重複建議
  const pending=!!(r&&r.kind==='disq'&&r.status==='pending');
  const chk=`${idp}-dq-chk-${sid}-${type}`,rs=`${idp}-dq-reason-${sid}-${type}`;
  return `<div style="margin-top:10px;padding:10px 12px;border:1px dashed var(--rust);border-radius:var(--r);background:var(--white)">
    <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px;color:var(--rust);font-weight:600">
      <input type="checkbox" id="${chk}" ${pending?'checked':''} style="width:15px;height:15px;accent-color:var(--rust)" onchange="document.getElementById('${rs}').style.display=this.checked?'block':'none'">
      🚫 建議扣考此學生（需管理員審核）</label>
    <textarea id="${rs}" placeholder="請寫明建議扣考的原因（必填）" style="display:${pending?'block':'none'};width:100%;min-height:56px;margin-top:8px;padding:8px 10px;border:1px solid var(--border);border-radius:var(--r);font-family:Noto Serif TC,serif;font-size:13px;line-height:1.7;resize:vertical;outline:none">${pending?_tdqEsc(r.reason):''}</textarea>
    <div style="margin-top:8px"><button type="button" class="btn btn-d btn-sm" onclick="teaDqSubmitOnly('${sid}','${type}','${idp}')">🚫 只送出扣考建議（不用填分數）</button></div>
    <div style="font-size:11px;color:var(--muted);margin-top:6px;line-height:1.6">送出後由管理員審核；同意會直接列為扣考，不同意也會把管理員的說明顯示在這裡。${(r&&r.status==='rejected')?'（上次未獲同意，可重新建議）':''}<br>若同時要儲存分數與評語，請按下方「✓ 儲存」，建議會一併送出。</div>
  </div>`;
}
// 讀取表單（儲存前驗證）
function _tdqRead(sid,type,idp){
  const chk=document.getElementById(`${idp}-dq-chk-${sid}-${type}`);
  if(!chk)return {skip:true};
  const reason=(document.getElementById(`${idp}-dq-reason-${sid}-${type}`)?.value||'').trim();
  if(chk.checked&&!reason)return {error:'勾選「建議扣考」時，請填寫原因'};
  return {checked:chk.checked,reason};
}
// 儲存結果
function _tdqCommit(sid,type,dq){
  if(!dq||dq.skip||dq.error)return;
  const id=_tdqId(sid,type);const rec=_tdqRec(sid,type);
  if(dq.checked){
    if(rec&&rec.kind==='disq'&&rec.status==='pending'&&rec.reason===dq.reason)return;
    const nr={kind:'disq',sid,scoreType:type,reason:dq.reason,status:'pending',
      submittedBy:ST.user?.id||'',submittedByName:ST.user?.name||'',submittedAt:new Date().toISOString(),
      reviewedAt:'',reviewedBy:'',reviewedByName:'',reviewReason:''};
    DB.pendingApprovals[id]=nr;fbSet('pendingApprovals',id,nr);
    showToast('已送出扣考建議，待管理員審核','warn');
  } else if(rec&&rec.kind==='disq'&&rec.status==='pending'){
    delete DB.pendingApprovals[id];fbDelete('pendingApprovals',id);
    showToast('已撤回扣考建議','ok');
  }
}

// ★ 一鍵展開並聚焦「建議扣考」（名單內）
function teaDqOpen(sid,type){
  teaInlineToggle(sid,type,true);
  const chk=document.querySelector(`#ttr-${sid}-${type} input[type=checkbox]`);if(chk)chk.checked=true;
  const c=document.getElementById(`ti-dq-chk-${sid}-${type}`),r=document.getElementById(`ti-dq-reason-${sid}-${type}`);
  if(c){c.checked=true;}
  if(r){r.style.display='block';setTimeout(()=>{try{r.focus();r.scrollIntoView({behavior:'smooth',block:'center'});}catch(e){}},80);}
}
// ★ 只送出扣考建議（不必填分數／評語）
function teaDqSubmitOnly(sid,type,idp){
  const c=document.getElementById(`${idp}-dq-chk-${sid}-${type}`);
  if(!c)return;
  if(!c.checked){showToast('請先勾選「建議扣考」並填寫原因','err');return;}
  const dq=_tdqRead(sid,type,idp);
  if(dq.error){showToast(dq.error,'err');return;}
  _tdqCommit(sid,type,dq);
  if(idp==='tw')_tdqWizRender(sid,type);
  renderTeaTable();
}
window.teaDqOpen=teaDqOpen;window.teaDqSubmitOnly=teaDqSubmitOnly;

function renderTeaTable(){
  // ★ 管理員顯示切換按鈕
  const toggleEl=document.getElementById('tea-view-toggle');
  if(toggleEl)toggleEl.style.display=ST.role==='admin'?'flex':'none';
  if(ST.role==='admin'&&ST._teaViewAll===undefined)ST._teaViewAll=false;
  const cf=document.getElementById('tea-class')?.value||'';
  // 教師模式：直接顯示全部學生，班級 select 只做快速篩選
  let stus=getMyStudents()
    .filter(s=>!cf||s.class===cf)
    .filter(s=>_teaVisibleTypes(s).length>0)
    .sort((a,b)=>DB.classes.indexOf(a.class)-DB.classes.indexOf(b.class)||a.seat-b.seat);
  const done=stus.filter(s=>_teaStuDone(s,_teaVisibleTypes(s))).length;
  const el1=document.getElementById('tea-done-n'),el2=document.getElementById('tea-total-n'),el3=document.getElementById('tea-prog');
  if(el1)el1.textContent=done;if(el2)el2.textContent=stus.length;
  if(el3)el3.style.width=stus.length?(done/stus.length*100)+'%':'0%';

  const ob=document.getElementById('tea-overview-body');if(!ob)return;
  if(!stus.length){
    const isAdminMine=ST.role==='admin'&&!ST._teaViewAll;
    ob.innerHTML=_teaHiddenNoticeHtml(cf)+`<div style="padding:16px;background:var(--cream);border-radius:var(--r);text-align:center">
      <div style="font-family:\'DM Mono\',monospace;font-size:11px;color:var(--muted);margin-bottom:12px">
        ${isAdminMine?'您目前在「我的學生」模式，尚未設定指導學生。可切換至「全部學生」，或至後台教師名單設定指導學生。':'目前尚無指派給您的學生。您可以自行搜尋並加入名單，或等候管理員指派。'}
      </div>
      <button class="btn btn-p btn-sm" onclick="openTeaSelfAddPanel()">＋ 搜尋並新增學生</button>
    </div>`;
    return;
  }
  ob.innerHTML=stus.map(s=>{
    const tc=DB.teacherComments[s.id]||{};
    const types=_teaVisibleTypes(s);
    // ★ 任一修別有填即為完成（綠點）
    const allDone=_teaStuDone(s,types);
    // 每個修別：inline 勾選框 + 展開填寫
    const typeRows=types.map(k=>{
      const t=tc[k];
      const done=_teaHasScore(s.id,k);
      const scoreColor=done&&t.score<60?'color:var(--red)':'color:var(--sage)';
      return `<div class="tea-type-row" id="ttr-${s.id}-${k}" style="border-bottom:1px solid var(--cream);padding:8px 14px">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <label style="display:flex;align-items:center;gap:7px;cursor:pointer;flex:1;min-width:160px">
            <input type="checkbox" ${done?'checked':''} style="width:15px;height:15px;cursor:pointer;accent-color:var(--gold)"
              onchange="teaInlineToggle('${s.id}','${k}',this.checked)">
            <span style="font-family:DM Mono,monospace;font-size:9px;letter-spacing:1px;color:${done?'var(--sage)':'var(--muted)'}">${typeName(k)}</span>
            <strong style="font-size:13px">${iname(s[k])}</strong>
            ${(_selfStudentsOf(ST.user?.id)[s.id]||[]).includes(k)?'<span class="badge b-minor" style="font-size:9px">自行新增</span>':''}
            ${done?`<span id="tsc-${s.id}-${k}" style="font-family:DM Mono,monospace;font-size:15px;font-weight:700;${scoreColor}">${t.score}</span>`:`<span id="tsc-${s.id}-${k}" style="font-family:DM Mono,monospace;font-size:11px;color:var(--border)">未填</span>`}
          </label>
          ${done?`<button class="btn btn-s btn-xs" onclick="teaInlineEdit('${s.id}','${k}')">修改</button>`:''}
          ${(()=>{const _r=_tdqRec(s.id,k);if(_r&&_r.kind==='disq'&&_r.status==='approved')return '';return `<button class="btn btn-xs" style="background:var(--white);color:var(--rust);border:1px solid var(--rust)" onclick="teaDqOpen('${s.id}','${k}')" title="建議管理員讓這位學生扣考（需寫原因，由管理員審核）">🚫 ${(_r&&_r.kind==='disq'&&_r.status==='pending')?'修改扣考建議':'建議扣考'}</button>`;})()}
          ${(_selfStudentsOf(ST.user?.id)[s.id]||[]).includes(k)?`<button class="btn btn-o btn-xs" onclick="teaSelfRemove('${s.id}','${k}')" title="只是移出名單，已填的評量不會刪除">移出名單</button>`:''}
        </div>
        ${_tdqStatusLine(s.id,k)}${_hsStatusLine(s.id,k)}
        <div id="tea-inline-form-${s.id}-${k}" style="display:none;margin-top:10px;padding:12px;background:var(--cream);border-radius:var(--r)">
          <div style="display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap">
            <div style="flex:0 0 120px">
              <div style="font-family:DM Mono,monospace;font-size:8px;letter-spacing:1px;color:var(--muted);margin-bottom:4px">平時成績（0–99）</div>
              <input type="text" inputmode="decimal" id="ti-score-${s.id}-${k}" value="${t?.score??''}"
                placeholder="輸入分數" readonly
                onclick="openNP('ti-score-${s.id}-${k}','平時成績',v=>{document.getElementById('ti-score-${s.id}-${k}').value=v;teaAutoSave('${s.id}','${k}',true);})"
                style="width:100%;padding:8px 10px;border:1px solid var(--border);border-radius:var(--r);font-family:DM Mono,monospace;font-size:20px;font-weight:700;text-align:center;cursor:pointer;outline:none;background:var(--white)">
            </div>
            <div style="flex:1;min-width:180px">
              <div style="font-family:DM Mono,monospace;font-size:8px;letter-spacing:1px;color:var(--muted);margin-bottom:4px">評語</div>
              <textarea id="ti-comment-${s.id}-${k}" oninput="teaAutoSaveSoon('${s.id}','${k}')" onblur="teaAutoSave('${s.id}','${k}')" style="width:100%;min-height:64px;padding:8px 10px;border:1px solid var(--border);border-radius:var(--r);font-family:Noto Serif TC,serif;font-size:13px;line-height:1.7;resize:vertical;outline:none;background:var(--white)" placeholder="填寫評語...">${t?.comment??''}</textarea>
            </div>
          </div>
          ${_tdqBlockHtml(s.id,k,'ti')}
          <div id="ti-status-${s.id}-${k}" style="margin-top:8px;font-size:12px;min-height:18px;color:var(--muted)">輸入分數或評語後會<strong>自動儲存</strong>，不需要再按儲存。</div>
          <div style="display:flex;gap:7px;margin-top:8px">
            <button class="btn btn-g btn-sm" onclick="teaInlineSave('${s.id}','${k}')">✓ 儲存</button>
            <button class="btn btn-s btn-sm" onclick="document.getElementById('tea-inline-form-${s.id}-${k}').style.display='none'">取消</button>
          </div>
        </div>
      </div>`;
    }).join('');
    return `<div style="border:1px solid var(--border);border-radius:var(--r);margin-bottom:10px;overflow:hidden" id="tcard-${s.id}">
      <div style="background:var(--cream);padding:8px 14px;display:flex;align-items:center;gap:12px;justify-content:space-between">
        <div>
          <strong>${s.name}</strong>
          <span style="font-family:DM Mono,monospace;font-size:9px;color:var(--muted);margin-left:8px">${s.class}·座${s.seat}</span>
          ${allDone?`<span id="tbadge-${s.id}" class="badge b-elective" style="margin-left:6px">已評量</span>`:`<span id="tbadge-${s.id}" class="badge b-absent" style="margin-left:6px">未評量</span>`}
          <span style="font-family:DM Mono,monospace;font-size:9px;margin-left:6px;color:${s.repDone?'var(--sage)':'var(--muted)'}" title="學生是否已完成曲目填報（與老師評量無關）">${s.repDone?'曲目已填':'曲目未填'}</span>
        </div>
        <span id="tdot-${s.id}" class="dot ${allDone?'dg':'dr'}" title="${allDone?'已完成評量':'尚未完成評量'}"></span>
      </div>
      ${typeRows}
    </div>`;
  }).join('');
  ob.innerHTML=_hsRejectNoticeHtml()+_teaHiddenNoticeHtml(cf)+ob.innerHTML;
}

window.renderTeaTable=renderTeaTable;

// ── Inline 評量：勾選修別展開表單 ──
function teaInlineToggle(sid,type,checked){
  const formEl=document.getElementById('tea-inline-form-'+sid+'-'+type);
  if(!formEl)return;
  if(checked){
    formEl.style.display='block';
    // 帶入現有分數
    const existing=DB.teacherComments[sid]?.[type]||{};
    const scoreEl=document.getElementById('ti-score-'+sid+'-'+type);
    const commentEl=document.getElementById('ti-comment-'+sid+'-'+type);
    if(scoreEl)scoreEl.value=existing.score??'';
    if(commentEl)commentEl.value=existing.comment??'';
    // scroll to form
    formEl.scrollIntoView({behavior:'smooth',block:'nearest'});
  } else {
    formEl.style.display='none';
  }
}
window.teaInlineToggle=teaInlineToggle;

function teaInlineEdit(sid,type){
  // 展開表單（修改模式）
  teaInlineToggle(sid,type,true);
  // 同時勾上 checkbox
  const chk=document.querySelector(`#ttr-${sid}-${type} input[type=checkbox]`);
  if(chk)chk.checked=true;
}
window.teaInlineEdit=teaInlineEdit;

// ════════════════════════════════════════════════
// ★ 平時評量：打完分數／評語就自動儲存（不需再按「儲存」）
// ════════════════════════════════════════════════
// 共用寫入：寫入分數＋評語、記錄評量老師、更新 teaDone、建議扣考
function _teaCommitScore(sid,type,score,comment,dq){
  if(!DB.teacherComments[sid])DB.teacherComments[sid]={};
  const _a=ST.user&&ST.user.role==='teacher'?ST.user:null;
  DB.teacherComments[sid][type]={score,comment,
    teacherId:_a?_a.id:(DB.teacherComments[sid][type]?.teacherId||''),
    teacherName:_a?_a.name:(DB.teacherComments[sid][type]?.teacherName||'')};
  const s=DB.users.find(u=>u.id===sid);
  if(s){s.teaDone=_teaStuDone(s);fbSet('users',s.id,{teaDone:s.teaDone});}
  fbSet('teacherComments',sid,{...DB.teacherComments[sid]});
  if(dq)_tdqCommit(sid,type,dq);
  // 若這筆分數已有「待審核」的高分紀錄，同步最新評語（讓管理員看到的是現在的評語）
  const pr=DB.pendingApprovals?.['tea_'+sid+'_'+type];
  if(pr&&pr.status==='pending'&&pr.score===score&&(pr.comment||'')!==comment){pr.comment=comment;fbSet('pendingApprovals','tea_'+sid+'_'+type,pr);}
}
// 自動儲存後只更新畫面上必要的部分（不重畫整個清單，避免老師正在輸入時游標跳掉）
function _teaAutoRefreshUI(sid,type){
  const s=DB.users.find(u=>u.id===sid);if(!s)return;
  const t=DB.teacherComments[sid]?.[type];
  const row=document.getElementById('ttr-'+sid+'-'+type);
  if(row&&t){
    const cb=row.querySelector('input[type=checkbox]');if(cb)cb.checked=true;
    const sc=document.getElementById('tsc-'+sid+'-'+type);
    if(sc){sc.textContent=t.score;sc.style.cssText='font-family:DM Mono,monospace;font-size:15px;font-weight:700;'+(t.score<60?'color:var(--red)':'color:var(--sage)');}
  }
  const types=_teaVisibleTypes(s);const all=_teaStuDone(s,types);
  const badge=document.getElementById('tbadge-'+sid);
  if(badge){badge.className='badge '+(all?'b-elective':'b-absent');badge.textContent=all?'已評量':'未評量';}
  const dot=document.getElementById('tdot-'+sid);if(dot)dot.className='dot '+(all?'dg':'dr');
  const body=document.getElementById('tea-overview-body');
  if(body){
    const n=body.querySelectorAll('.dot.dg').length,tot=body.querySelectorAll('[id^="tcard-"]').length;
    const dn=document.getElementById('tea-done-n'),tn=document.getElementById('tea-total-n'),pg=document.getElementById('tea-prog');
    if(dn)dn.textContent=n;if(tn)tn.textContent=tot;if(pg&&tot)pg.style.width=Math.round(n*100/tot)+'%';
  }
}
function _teaStatus(sid,type,html){const el=document.getElementById('ti-status-'+sid+'-'+type);if(el)el.innerHTML=html||'';}
function teaAutoSaveSoon(sid,type,ms){
  window._teaAutoT=window._teaAutoT||{};const k=sid+'_'+type;
  if(window._teaAutoT[k])clearTimeout(window._teaAutoT[k]);
  _teaStatus(sid,type,'<span style="color:var(--muted)">輸入中…停下來會自動儲存</span>');
  window._teaAutoT[k]=setTimeout(()=>{window._teaAutoT[k]=null;teaAutoSave(sid,type);},ms==null?1200:ms);
}
// fromScore：剛用數字鍵盤輸入分數 → 分數達 90（含）以上時，立刻請老師填寫理由
function teaAutoSave(sid,type,fromScore){
  const k=sid+'_'+type;
  if(window._teaAutoT&&window._teaAutoT[k]){clearTimeout(window._teaAutoT[k]);window._teaAutoT[k]=null;}
  const scoreEl=document.getElementById('ti-score-'+sid+'-'+type);
  const commentEl=document.getElementById('ti-comment-'+sid+'-'+type);
  if(!scoreEl)return;
  const score=parseFloat(scoreEl.value);
  const comment=(commentEl?.value||'').trim();
  if(isNaN(score)){_teaStatus(sid,type,comment?'<span style="color:var(--rust)">⚠ 請先輸入分數，評語尚未儲存（輸入分數後會自動儲存）</span>':'');return;}
  if(score>99||score<0){_teaStatus(sid,type,'<span style="color:var(--rust)">分數需介於 0–99</span>');return;}
  const dq=_tdqRead(sid,type,'ti');
  if(dq.error){_teaStatus(sid,type,'<span style="color:var(--rust)">⚠ '+escHtml(dq.error)+'（填好後才會儲存）</span>');return;}
  const cur=DB.teacherComments[sid]?.[type];
  const same=cur&&cur.score===score&&(cur.comment||'')===comment;
  if(!same){
    _teaCommitScore(sid,type,score,comment,dq);
    _teaAutoRefreshUI(sid,type);
  }
  const t=new Date().toLocaleTimeString('zh-TW',{hour:'2-digit',minute:'2-digit',hour12:false});
  _teaStatus(sid,type,`<span style="color:var(--sage)">✓ 已自動儲存（${t}）${comment?'':'　<span style="color:#b8860b">尚未填寫評語</span>'}</span>`);
  // 90 分（含）以上：需向管理員說明理由（只在剛輸入分數／按儲存時詢問，不在老師打評語時打擾）
  if(fromScore&&score>=90&&ST.role!=='admin'){
    const pendingId='tea_'+sid+'_'+type;const ex=DB.pendingApprovals?.[pendingId];
    if(!(ex&&ex.status==='pending'&&ex.score===score))openHighScoreReasonModal({kind:'teacher',score,comment,sid,scoreType:type,pendingId});
  }
}
window.teaAutoSave=teaAutoSave;window.teaAutoSaveSoon=teaAutoSaveSoon;

function teaInlineSave(sid,type){
  const scoreEl=document.getElementById('ti-score-'+sid+'-'+type);
  const commentEl=document.getElementById('ti-comment-'+sid+'-'+type);
  if(!scoreEl)return;
  const score=parseFloat(scoreEl.value);
  const comment=(commentEl?.value||'').trim();
  if(isNaN(score)){showToast('請填入有效分數','err');return;}
  // ★ 分數上限 99 分
  if(score>99){showToast('分數上限為 99 分','err');return;}
  if(score<0){showToast('分數不可為負','err');return;}
  const _dq=_tdqRead(sid,type,'ti'); // ★ 建議扣考：勾選時原因必填
  if(_dq.error){showToast(_dq.error,'err');return;}
  _teaCommitScore(sid,type,score,comment,_dq);
  showToast('已儲存 ✓','ok');
  renderTeaTable();
  setTimeout(teaCheckAllDone, 200);
  // ★ 90分（含）以上：背景送入審核佇列並請教師填理由（分數已生效不擋）
  if(score>=90 && ST.role!=='admin'){
    const pendingId='tea_'+sid+'_'+type;
    const existing=DB.pendingApprovals?.[pendingId];
    if(!(existing && existing.status==='pending' && existing.score===score)){
      openHighScoreReasonModal({
        kind:'teacher',
        score:score,
        comment:comment,
        sid:sid,
        scoreType:type,
        pendingId:pendingId,
      });
    }
  }
}
window.teaInlineSave=teaInlineSave;

// ── 匯出評量總覽 CSV ──
function exportTeaOverviewCSV(allClasses){
  const cf=allClasses?'':(document.getElementById('tea-class')?.value||'');
  let stus=getMyStudents().filter(s=>!cf||s.class===cf)
    .sort((a,b)=>DB.classes.indexOf(a.class)-DB.classes.indexOf(b.class)||a.seat-b.seat);
  const rows=[];
  stus.forEach(s=>{
    const tc=DB.teacherComments[s.id]||{};
    ['major','minor','elective'].filter(k=>s[k]).forEach(k=>{
      const t=tc[k]||{};
      rows.push({'班級':s.class,'座號':s.seat,'姓名':s.name,'修別':typeName(k),'樂器':iname(s[k]),'平時成績':(t.score??''),'評語':t.comment||''});
    });
  });
  const fname=cf?(cf+'評量總覽'):'全班評量總覽';
  exportCSV(rows,fname);
}
window.exportTeaOverviewCSV=exportTeaOverviewCSV;
const TWZ={cls:'',sid:'',type:'',remaining:[]};

// ★ #2 教師自行搜尋學生（無指派時）
function openTeaSelfAddPanel(){
  let panel=document.getElementById('tea-self-add-overlay');
  if(!panel){
    panel=document.createElement('div');panel.id='tea-self-add-overlay';panel.className='overlay';
    panel.innerHTML=`<div class="modal" style="width:560px">
      <h2 class="modal-t">＋ 新增學生到我的名單</h2>
      <p style="font-family:'DM Mono',monospace;font-size:10px;color:var(--muted);margin-bottom:12px;line-height:1.8">
        名單漏掉學生時，可在此搜尋並加入。加入後會<strong>固定出現在您的「平時評量」</strong>，不必每次重找；管理員也看得到。已填的評量不會因為移出名單而刪除。
      </p>
      <div style="display:flex;gap:8px;margin-bottom:8px">
        <input type="text" id="tsa-search" placeholder="輸入學生姓名、帳號或班級…" style="flex:1;padding:8px 12px;border:1px solid var(--border);border-radius:var(--r);font-size:14px;outline:none" oninput="tsaSearch()">
        <select id="tsa-class" style="padding:7px 10px;border:1px solid var(--border);border-radius:var(--r);font-size:13px;outline:none" onchange="tsaSearch()">
          <option value="">全部班級</option>
          ${DB.classes.map(c=>`<option value="${escHtml(c)}">${escHtml(c)}</option>`).join('')}
        </select>
      </div>
      <div id="tsa-results" style="max-height:340px;overflow-y:auto;border:1px solid var(--border);border-radius:var(--r)"></div>
      <div class="modal-ft">
        <button class="btn btn-s" onclick="closeOverlay('tea-self-add-overlay')">關閉</button>
      </div>
    </div>`;
    document.body.appendChild(panel);
    panel.addEventListener('click',e=>{if(e.target===panel)panel.classList.remove('on');});
  }
  document.getElementById('tsa-search').value='';
  tsaSearch();
  panel.classList.add('on');
}
window.openTeaSelfAddPanel=openTeaSelfAddPanel;

function tsaSearch(){
  const q=(document.getElementById('tsa-search')?.value||'').trim();
  const cls=document.getElementById('tsa-class')?.value||'';const res=document.getElementById('tsa-results');if(!res)return;
  const stus=students().filter(s=>(!q||(s.name||'').includes(q)||(s.account||'').includes(q)||(s.class||'').includes(q))&&(!cls||s.class===cls))
    .sort((a,b)=>DB.classes.indexOf(a.class)-DB.classes.indexOf(b.class)||a.seat-b.seat)
    .slice(0,30);
  res.innerHTML=stus.map(s=>{
    const types=['major','minor','elective'].filter(t=>s[t]);
    const notMine=types.filter(t=>!_teaOwnsType(s,t));
    return `<div style="padding:9px 14px;border-bottom:1px solid var(--cream)">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
        <strong>${escHtml(s.name)}</strong>
        <span style="font-family:'DM Mono',monospace;font-size:9px;color:var(--muted)">${escHtml(s.class)}·座${escHtml(String(s.seat))}</span>
        ${notMine.length>1?`<button class="btn btn-o btn-xs" style="margin-left:auto" onclick="tsaAdd('${s.id}','*')">全部加入</button>`:''}
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        ${types.map(t=>{
          if(_teaOwnsType(s,t)){
            const done=DB.teacherComments[s.id]?.[t];
            return `<button class="btn btn-g btn-xs" title="已在您的名單，點擊直接評量" onclick="teaWizOpenDirect('${s.id}','${t}');closeOverlay('tea-self-add-overlay')">✓ 已在名單·${typeName(t)}·${escHtml(iname(s[t]))}${done?'（已評）':''}</button>`;
          }
          return `<button class="btn btn-p btn-xs" onclick="tsaAdd('${s.id}','${t}')">＋ 加入 ${typeName(t)}·${escHtml(iname(s[t]))}</button>`;
        }).join('')||'<span style="font-size:11px;color:var(--muted)">此學生尚無修別樂器</span>'}
      </div>
    </div>`;
  }).join('') || '<div style="padding:12px;color:var(--muted);font-family:\'DM Mono\',monospace;font-size:11px">查無學生</div>';
}
function tsaAdd(sid,t){
  const s=DB.users.find(u=>u.id===sid);if(!s)return;
  const types=t==='*'?['major','minor','elective'].filter(k=>s[k]&&!_teaOwnsType(s,k)):[t];
  if(!teaSelfAdd(sid,types))return;
  renderTeaTable();tsaSearch();
  showToast('已將「'+s.name+'」加入您的名單 ✓','ok');
}
window.tsaAdd=tsaAdd;
window.tsaSearch=tsaSearch;

function teaWizStart(){
  const myStus=getMyStudents().sort((a,b)=>{
    const ci=DB.classes.indexOf(a.class)-DB.classes.indexOf(b.class);
    return ci!==0?ci:a.seat-b.seat;
  });
  // 班級下拉（快速跳轉用）
  const cls=[...new Set(myStus.map(s=>s.class))].sort((a,b)=>DB.classes.indexOf(a)-DB.classes.indexOf(b));
  const sel=document.getElementById('tea-wiz-class');
  sel.innerHTML='<option value="">— 班級 —</option>'+cls.map(c=>`<option value="${c}">${c}</option>`).join('');
  // 學生下拉：直接列出全部（按班級+座號）
  const stuSel=document.getElementById('tea-wiz-stu');
  stuSel.innerHTML='<option value="">— 請選學生 —</option>'+
    myStus.map(s=>{
      const done=_teaStuDone(s);
      return `<option value="${s.id}">${s.class}·${s.seat} ${s.name}${done?' ✓':''}`;
    }).join('');
  TWZ.cls='';TWZ.sid='';TWZ.type='';
  const s1inp=document.getElementById('tea-s1-name-search');if(s1inp)s1inp.value='';
  const s1hint=document.getElementById('tea-s1-name-hint');if(s1hint)s1hint.textContent='';
  teaWizShowStep(1);
  document.getElementById('tea-wizard').style.display='block';
  document.getElementById('tea-wizard').scrollIntoView({behavior:'smooth',block:'start'});
}
window.teaWizStart=teaWizStart;

// ★ Step 1 直接姓名搜尋（自動帶入班級並跳到修別步驟）
function teaWizS1NameSearch(){
  const q=(document.getElementById('tea-s1-name-search')?.value||'').trim();
  const hint=document.getElementById('tea-s1-name-hint');
  if(!q){if(hint)hint.textContent='';return;}
  const allStus=getMyStudents();
  const found=allStus.filter(s=>s.name.includes(q));
  if(!found.length){
    if(hint)hint.innerHTML='<span style="color:var(--rust)">查無此人，請確認姓名</span>';
    return;
  }
  if(found.length===1){
    const s=found[0];
    TWZ.cls=s.class;
    document.getElementById('tea-wiz-class').value=s.class;
    if(hint)hint.innerHTML=`<span style="color:var(--sage)">✓ 找到：${s.name}（${s.class}·座${s.seat}）</span>`;
    // 直接設定學生並跳到修別選擇
    const classStus=getMyStudents().filter(ss=>ss.class===s.class).sort((a,b)=>a.seat-b.seat);
    const stuSel=document.getElementById('tea-wiz-stu');
    stuSel.innerHTML='<option value="">— 請選學生 —</option>'+classStus.map(ss=>`<option value="${ss.id}">${ss.name}（座${ss.seat}）</option>`).join('');
    stuSel.value=s.id;
    TWZ.sid=s.id;
    teaWizPickStu();
  } else {
    if(hint)hint.innerHTML=`<span style="color:var(--muted)">找到 ${found.length} 位，請選擇班級後再從下拉選單挑選</span>`;
    // 把多個結果塞進 step 2 下拉並跳過去
    const stuSel=document.getElementById('tea-wiz-stu');
    stuSel.innerHTML='<option value="">— 請選學生 —</option>'+found.map(s=>`<option value="${s.id}">${s.name}（${s.class}·座${s.seat}）</option>`).join('');
    const ns=document.getElementById('tea-wiz-name-search');if(ns)ns.value=q;
    teaWizShowStep(2);
  }
}
window.teaWizS1NameSearch=teaWizS1NameSearch;

function teaWizShowStep(n){
  [1,2,3,4].forEach(i=>{
    document.getElementById('tea-s'+i).style.display=i===n?'block':'none';
    const el=document.getElementById('tstep-'+i);
    if(el){el.classList.toggle('on',i===n);el.classList.toggle('done',i<n);}
  });
}

function teaWizPickClass(){
  const cls=document.getElementById('tea-wiz-class').value;
  TWZ.cls=cls;
  // 重新過濾學生下拉（班級選了就篩，沒選就顯示全部）
  const myStus=getMyStudents()
    .filter(s=>!cls||s.class===cls)
    .sort((a,b)=>{const ci=DB.classes.indexOf(a.class)-DB.classes.indexOf(b.class);return ci!==0?ci:a.seat-b.seat;});
  const stuSel=document.getElementById('tea-wiz-stu');
  stuSel.innerHTML='<option value="">— 請選學生 —</option>'+
    myStus.map(s=>{
      const done=_teaStuDone(s);
      return `<option value="${s.id}">${s.class}·${s.seat} ${s.name}${done?' ✓':''}`;
    }).join('');
  // 保持在 step1，讓使用者繼續從學生下拉選
}
window.teaWizPickClass=teaWizPickClass;

function teaWizNameSearch(){
  const q=(document.getElementById('tea-wiz-name-search')?.value||'').trim();
  const hint=document.getElementById('tea-wiz-name-hint');
  const sel=document.getElementById('tea-wiz-stu');
  if(!q){if(hint)hint.textContent='';return;}
  // Search across all my students regardless of class filter
  const allStus=getMyStudents();
  const found=allStus.filter(s=>s.name.includes(q));
  if(!found.length){
    if(hint)hint.innerHTML='<span style="color:var(--rust)">查無此人，請確認姓名是否正確</span>';
    return;
  }
  if(found.length===1){
    const s=found[0];
    // switch class if needed
    TWZ.cls=s.class;
    document.getElementById('tea-wiz-class').value=s.class;
    // repopulate student dropdown for that class
    const classStus=getMyStudents().filter(ss=>ss.class===s.class).sort((a,b)=>a.seat-b.seat);
    sel.innerHTML='<option value="">— 請選學生 —</option>'+classStus.map(ss=>`<option value="${ss.id}">${ss.name}（座${ss.seat}）</option>`).join('');
    sel.value=s.id;
    if(hint)hint.innerHTML=`<span style="color:var(--sage)">✓ 找到：${s.name}（${s.class}·座${s.seat}）</span>`;
    TWZ.sid=s.id;
    teaWizPickStu();
  } else {
    if(hint)hint.innerHTML='<span style="color:var(--muted)">找到 '+found.length+' 位，請從下拉選單選擇</span>';
    // filter dropdown to matching students
    sel.innerHTML='<option value="">— 請選學生 —</option>'+found.map(s=>`<option value="${s.id}">${s.name}（${s.class}·座${s.seat}）</option>`).join('');
  }
}
window.teaWizNameSearch=teaWizNameSearch;

function teaWizPickStu(){
  const sid=document.getElementById('tea-wiz-stu').value;
  if(!sid)return;
  TWZ.sid=sid;
  const s=DB.users.find(u=>u.id===sid);if(!s)return;
  const types=[];
  if(s.major)types.push({key:'major',label:'主修 · '+iname(s.major)});
  if(s.minor)types.push({key:'minor',label:'副修 · '+iname(s.minor)});
  if(s.elective)types.push({key:'elective',label:'選修加考 · '+iname(s.elective)});
  TWZ.remaining=[...types];
  const btns=document.getElementById('tea-wiz-type-btns');
  btns.innerHTML=types.map(t=>{
    const done=DB.teacherComments[sid]?.[t.key];
    return `<button class="btn ${done?'btn-g':'btn-p'} btn-sm" onclick="teaWizPickType('${t.key}')">${t.label}${done?' ✓':''}</button>`;
  }).join('');
  // update the type dropdown to only show types this student has
  const typeSel=document.getElementById('tea-wiz-type-sel');
  if(typeSel){
    typeSel.innerHTML='<option value="">— 請選修別 —</option>';
    types.forEach(t=>typeSel.appendChild(new Option(t.label,t.key)));
  }
  teaWizShowStep(3);
}
window.teaWizPickStu=teaWizPickStu;

// ★ 逐位精靈的「建議扣考」區塊（兩個入口共用）
function _tdqWizRender(sid,type){
  let box=document.getElementById('tea-wiz-dq');
  if(!box){const ta=document.getElementById('tea-wiz-comment');if(!ta)return;box=document.createElement('div');box.id='tea-wiz-dq';(ta.closest('.fg')||ta.parentElement).insertAdjacentElement('afterend',box);}
  box.innerHTML=_tdqStatusLine(sid,type).replace('margin:6px 14px 0','margin:6px 0 0')+_tdqBlockHtml(sid,type,'tw');
}
function teaWizPickType(type){
  TWZ.type=type;
  const s=DB.users.find(u=>u.id===TWZ.sid);if(!s)return;
  const existing=DB.teacherComments[TWZ.sid]?.[type]||{};
  const acKey=type==='elective'?'elec_ac':type+'_ac';
  const atKey=type==='elective'?'elec_at':type+'_at';
  const fcKey=type==='elective'?'elec_fc':type+'_fc';
  const ftKey=type==='elective'?'elec_ft':type+'_ft';
  const instName=iname(s[type])||'—';
  document.getElementById('tea-wiz-info').innerHTML=
    `<strong>${s.name}</strong> <span style="color:var(--muted);font-size:12px">${s.class}·座${s.seat}</span>`+
    ` — <span style="font-family:DM Mono,monospace;font-size:11px;color:var(--steel)">${typeName(type)}</span>`+
    ` <strong style="color:var(--ink)">${instName}</strong>`+
    (s[acKey]?`<div style="font-size:11px;color:var(--muted);margin-top:4px">🎵 指定：${s[acKey]||''} — <em>${s[atKey]||''}</em></div>`:'<div style="font-size:10px;color:var(--border);margin-top:4px">（曲目尚未填報）</div>')+
    (s[fcKey]?`<div style="font-size:11px;color:var(--muted)">🎼 自選：${s[fcKey]||''} — <em>${s[ftKey]||''}</em></div>`:'');
  document.getElementById('tea-wiz-score').value=existing.score||'';
  document.getElementById('tea-wiz-comment').value=existing.comment||'';
  _tdqWizRender(TWZ.sid,type); // ★ 建議扣考區塊（逐位精靈）
  teaWizShowStep(4);
}
window.teaWizPickType=teaWizPickType;

function teaWizBack(toStep){teaWizShowStep(toStep);}
window.teaWizBack=teaWizBack;

// ★ 逐生評量精靈：打完分數／評語自動儲存（不需按「儲存並填下一位」）
function teaWizAutoSoon(){
  if(window._twAutoT)clearTimeout(window._twAutoT);
  const st=document.getElementById('tea-wiz-status');if(st)st.innerHTML='<span style="color:var(--muted)">輸入中…停下來會自動儲存</span>';
  window._twAutoT=setTimeout(()=>{window._twAutoT=null;teaWizAuto(false);},1200);
}
function teaWizAuto(fromScore){
  if(window._twAutoT){clearTimeout(window._twAutoT);window._twAutoT=null;}
  const sid=TWZ.sid,type=TWZ.type;if(!sid||!type)return;
  const st=document.getElementById('tea-wiz-status');
  const score=parseFloat(document.getElementById('tea-wiz-score').value);
  const comment=(document.getElementById('tea-wiz-comment').value||'').trim();
  if(isNaN(score)){if(st)st.innerHTML=comment?'<span style="color:var(--rust)">⚠ 請先輸入分數，評語尚未儲存（輸入分數後會自動儲存）</span>':'';return;}
  if(score>99||score<0){if(st)st.innerHTML='<span style="color:var(--rust)">分數需介於 0–99</span>';return;}
  const dq=_tdqRead(sid,type,'tw');
  if(dq.error){if(st)st.innerHTML='<span style="color:var(--rust)">⚠ '+escHtml(dq.error)+'（填好後才會儲存）</span>';return;}
  const cur=DB.teacherComments[sid]?.[type];
  if(!(cur&&cur.score===score&&(cur.comment||'')===comment)){_teaCommitScore(sid,type,score,comment,dq);_teaAutoRefreshUI(sid,type);}
  const t=new Date().toLocaleTimeString('zh-TW',{hour:'2-digit',minute:'2-digit',hour12:false});
  if(st)st.innerHTML=`<span style="color:var(--sage)">✓ 已自動儲存（${t}）${comment?'':'　<span style="color:#b8860b">尚未填寫評語</span>'}</span>`;
  if(fromScore&&score>=90&&ST.role!=='admin'){
    const pendingId='tea_'+sid+'_'+type;const ex=DB.pendingApprovals?.[pendingId];
    if(!(ex&&ex.status==='pending'&&ex.score===score))openHighScoreReasonModal({kind:'teacher',score,comment,sid,scoreType:type,pendingId});
  }
}
window.teaWizAuto=teaWizAuto;window.teaWizAutoSoon=teaWizAutoSoon;
function teaWizSave(){
  if(window._twAutoT){clearTimeout(window._twAutoT);window._twAutoT=null;}
  const sid=TWZ.sid;const type=TWZ.type;
  if(!sid||!type)return;
  const score=parseFloat(document.getElementById('tea-wiz-score').value);
  const comment=document.getElementById('tea-wiz-comment').value;
  if(isNaN(score)){showToast('請填入分數','err');return;}
  // ★ 分數上限 99 分
  if(score>99){showToast('分數上限為 99 分','err');return;}
  if(score<0){showToast('分數不可為負','err');return;}
  const _dq=_tdqRead(sid,type,'tw'); // ★ 建議扣考：勾選時原因必填
  if(_dq.error){showToast(_dq.error,'err');return;}
  // ★ 分數立刻生效寫入（不擋）
  if(!DB.teacherComments[sid])DB.teacherComments[sid]={};
  // ★ 記錄填寫此評語的老師（供成績單顯示指導老師用）
  {const _a=ST.user&&ST.user.role==='teacher'?ST.user:null;
   DB.teacherComments[sid][type]={score,comment,
     teacherId:_a?_a.id:(DB.teacherComments[sid][type]?.teacherId||''),
     teacherName:_a?_a.name:(DB.teacherComments[sid][type]?.teacherName||'')};}
  const s=DB.users.find(u=>u.id===sid);
  if(s){
    s.teaDone=_teaStuDone(s);
    fbSet('users',s.id,{teaDone:s.teaDone});
  }
  fbSet('teacherComments',sid,{...DB.teacherComments[sid]});
  _tdqCommit(sid,type,_dq);
  renderTeaTable();
  // ★ 90分（含）以上：要求教師填寫理由（背景送入審核佇列，分數已生效不擋）
  //   管理員自己改不需審核
  if(score>=90 && ST.role!=='admin'){
    const pendingId='tea_'+sid+'_'+type;
    const existing=DB.pendingApprovals?.[pendingId];
    // 已有相同 90+ 待審紀錄且分數一致 → 跳過避免重複打擾
    if(!(existing && existing.status==='pending' && existing.score===score)){
      // 開啟理由輸入彈窗（背景記錄，分數已生效）
      openHighScoreReasonModal({
        kind:'teacher',
        score:score,
        comment:comment,
        sid:sid,
        scoreType:type,
        pendingId:pendingId,
      });
      return 'pending_reason'; // 提示 caller：開了理由視窗，但分數已存
    }
  }
  return true;
}

function teaWizSaveAndNext(){
  const result=teaWizSave();
  // ★ 把「跳下一位」邏輯封裝成函式
  const doNext=()=>{
    const allStus=getMyStudents().sort((a,b)=>{
      const ci=DB.classes.indexOf(a.class)-DB.classes.indexOf(b.class);
      return ci!==0?ci:a.seat-b.seat;
    });
    const curIdx=allStus.findIndex(s=>s.id===TWZ.sid);
    // 從下一位開始找未完成的
    const nextPending=allStus.slice(curIdx+1).find(s=>{
      const types=['major','minor','elective'].filter(k=>s[k]);
      // ★ 任一修別填完就不算 incomplete
      return !_teaStuDone(s,types);
    });
    if(nextPending){
      const stuSel=document.getElementById('tea-wiz-stu');
      if(stuSel)stuSel.value=nextPending.id;
      showToast('已儲存 ✓，跳到：'+nextPending.name,'ok');
      TWZ.sid=nextPending.id;
      TWZ.cls=nextPending.class;
      teaWizPickStu();
    } else {
      document.getElementById('tea-wizard').style.display='none';
      renderTeaTable();
      teaCheckAllDone();
    }
  };
  // ★ 若觸發了 90+ 理由視窗 → 等填完理由再跳下一位（修正：避免視窗被「跳下一位」蓋掉）
  if(result==='pending_reason'){
    _hsAfterReason=doNext;
    return;
  }
  doNext();
}
window.teaWizSaveAndNext=teaWizSaveAndNext;

function teaWizSubmitAll(){
  const result=teaWizSave();
  // ★ 把「結束 wizard」邏輯封裝成函式
  const doFinish=()=>{
    document.getElementById('tea-wizard').style.display='none';
    renderTeaTable();
    showToast('評量已儲存 ✓','ok');
    teaCheckAllDone();
  };
  // ★ 若觸發了 90+ 理由視窗 → 等填完理由再結束（修正：避免視窗被結束流程蓋掉）
  if(result==='pending_reason'){
    _hsAfterReason=doFinish;
    return;
  }
  doFinish();
}
window.teaWizSubmitAll=teaWizSubmitAll;

// 全部學生評量完成後的提醒與跳轉
function teaCheckAllDone(){
  const allStus=getMyStudents();
  // ★ 修正：每位學生「任一修別」填寫即算完成（與 teaDone 邏輯一致）
  //   不再要求每個修別都填，老師只要在每位學生上選一樣修別打分就算完成
  const incomplete=allStus.filter(s=>{
    const types=['major','minor','elective'].filter(k=>s[k]);
    if(!types.length)return false;
    // ★ score===0 也算填寫完成（用 !== undefined 而非 truthy 判斷）
    // ★ 改為 some：只要有任一修別已填即算完成
    return !_teaStuDone(s,types);
  });
  if(!incomplete.length&&allStus.length>0){
    const confirmDiv=document.getElementById('tea-all-done-banner');
    if(confirmDiv){
      confirmDiv.style.display='block';
      confirmDiv.scrollIntoView({behavior:'smooth',block:'start'});
    }
  } else {
    const bannerDiv=document.getElementById('tea-all-done-banner');
    if(bannerDiv)bannerDiv.style.display='none';
    const incompleteDiv=document.getElementById('tea-incomplete-banner');
    if(incompleteDiv){
      incompleteDiv.style.display='block';
      incompleteDiv.innerHTML=`<div style="background:#fff8e6;border:1px solid var(--gold);border-left:4px solid var(--gold);border-radius:var(--r);padding:14px 16px;margin-bottom:14px">
        <div style="font-family:DM Mono,monospace;font-size:10px;letter-spacing:2px;color:var(--gold);margin-bottom:8px">⚠ 以下學生尚未填寫任何評量（每位學生只需任一修別即可）</div>
        ${incomplete.map(s=>{
          // ★ 因為改為 some 邏輯，這裡列出的學生代表「所有修別都沒填」
          //   提供任一修別讓他點進去填寫
          const availableTypes=['major','minor','elective'].filter(k=>s[k]);
          const firstType=availableTypes[0]||'major';
          return `<div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
            <span style="font-size:13px">${s.name} <span style="font-family:DM Mono,monospace;font-size:9px;color:var(--muted)">${s.class}·座${s.seat}</span></span>
            <span style="font-family:DM Mono,monospace;font-size:9px;color:var(--rust)">尚未評量（可填寫：${availableTypes.map(k=>typeName(k)).join('、')}）</span>
            <button class="btn btn-p btn-xs" onclick="teaWizOpenDirect('${s.id}','${firstType}')">去填寫</button>
          </div>`;
        }).join('')}
        <div class="bg" style="margin-top:12px">
          <button class="btn btn-p btn-sm" onclick="document.getElementById('tea-incomplete-banner').style.display='none'">先略過</button>
        </div>
      </div>`;
      incompleteDiv.scrollIntoView({behavior:'smooth',block:'start'});
    }
  }
}
window.teaCheckAllDone=teaCheckAllDone;

// 從總覽直接修改某學生某修別
function teaWizOpenDirect(sid,type){
  TWZ.sid=sid;TWZ.type=type;
  const s=DB.users.find(u=>u.id===sid);if(!s)return;
  TWZ.cls=s.class;
  const existing=DB.teacherComments[sid]?.[type]||{};
  document.getElementById('tea-wiz-info').innerHTML=
    `<strong>${s.name}</strong> <span style="color:var(--muted);font-size:12px">${s.class}·座${s.seat}</span> — ${typeName(type)} · ${iname(s[type])}`;
  document.getElementById('tea-wiz-score').value=existing.score||'';
  document.getElementById('tea-wiz-comment').value=existing.comment||'';
  _tdqWizRender(sid,type);
  [1,2,3].forEach(i=>{
    document.getElementById('tea-s'+i).style.display='none';
    const el=document.getElementById('tstep-'+i);if(el){el.classList.remove('on');el.classList.add('done');}
  });
  teaWizShowStep(4);
  document.getElementById('tea-wizard').style.display='block';
  document.getElementById('tea-wizard').scrollIntoView({behavior:'smooth',block:'start'});
}
window.teaWizOpenDirect=teaWizOpenDirect;

// ── 管理員指派學生 ──
function openTeaStuModal(tid){
  const t=DB.users.find(u=>u.id===tid);if(!t)return;
  document.getElementById('tsm-teacher-name').textContent=t.name;
  document.getElementById('tsm-teacher-name').dataset.tid=tid;
  const sel=DB.teacherStudents[tid]||[];
  // class tabs
  const clsEl=document.getElementById('tsm-class-tabs');
  clsEl.innerHTML=DB.classes.map((c,i)=>`<button class="btn btn-s btn-sm ${i===0?'btn-p':''}" onclick="tsmFilterClass('${c}',this)">${c}</button>`).join('')+
    `<button class="btn btn-s btn-sm" onclick="tsmFilterClass('',this)">全部</button>`;
  tsmRenderList(tid,'');
  openOverlay('tea-stu-modal');
}
window.openTeaStuModal=openTeaStuModal;

function tsmFilterClass(cls,btn){
  document.querySelectorAll('#tsm-class-tabs button').forEach(b=>b.classList.remove('btn-p'));
  btn.classList.add('btn-p');
  const tid=document.getElementById('tsm-teacher-name').dataset.tid;
  tsmRenderList(tid,cls);
}
window.tsmFilterClass=tsmFilterClass;

function tsmRenderList(tid,cls){
  const sel=DB.teacherStudents[tid]||[];
  const stus=students().filter(s=>!cls||s.class===cls).sort((a,b)=>DB.classes.indexOf(a.class)-DB.classes.indexOf(b.class)||a.seat-b.seat);
  document.getElementById('tsm-stu-list').innerHTML=stus.map(s=>`
    <label style="display:flex;align-items:center;gap:10px;padding:9px 14px;border-bottom:1px solid var(--cream);cursor:pointer;transition:background .15s" onmouseover="this.style.background='var(--gold-bg)'" onmouseout="this.style.background=''">
      <input type="checkbox" value="${s.id}" ${sel.includes(s.id)?'checked':''} style="width:15px;height:15px;accent-color:var(--gold)">
      <div>
        <strong>${s.name}</strong>
        <span style="font-family:\'DM Mono\',monospace;font-size:9px;color:var(--muted);margin-left:6px">${s.class}·座${s.seat}</span>
        <div style="font-size:11px;color:var(--muted)">${[s.major&&iname(s.major),s.minor&&iname(s.minor),s.elective&&iname(s.elective)].filter(Boolean).join(' / ')}</div>
      </div>
    </label>`).join('');
}
window.tsmRenderList=tsmRenderList;

function saveTeaStu(){
  const tid=document.getElementById('tsm-teacher-name').dataset.tid;
  const checked=[...document.querySelectorAll('#tsm-stu-list input[type=checkbox]:checked')].map(cb=>cb.value);
  DB.teacherStudents[tid]=checked;
  fbSet('teacherStudents',tid,{list:checked});
  closeOverlay('tea-stu-modal');
  renderAdminTeachers();
  showToast('學生指派已儲存 ✓','ok');
}
window.saveTeaStu=saveTeaStu;

// ── 舊 Modal 相容（admin 模式仍可用） ──
function openTeaModal(sid){
  teaWizOpenDirect(sid,'major');
}
function swTeaTab(key,el){}
function saveTeaComment(){teaWizSubmitAll();}

// ════════════════════════════════════════════════
// JURY MODULE
// ════════════════════════════════════════════════
function getJuryEntries(){
  // ★ 優先使用已存檔的排程快照（反映後台的篩選/排序/移除）
  const roomId=ST.juryRoom?.id||(ST.role==='admin'?(ST._adminJuryRoomId||DB.rooms[0]?.id||''):'');
  if(roomId&&DB.savedScheduleSnapshot[roomId]&&DB.savedScheduleSnapshot[roomId].length){
    // 從快照補回最新學生資料（曲目可能有更新）
    return DB.savedScheduleSnapshot[roomId].map((snap,idx)=>{
      const stu=DB.users.find(u=>u.id===snap.studentId)||{};
      const acKey=snap.type==='elective'?'elec_ac':(snap.type+'_ac');
      const atKey=snap.type==='elective'?'elec_at':(snap.type+'_at');
      const fcKey=snap.type==='elective'?'elec_fc':(snap.type+'_fc');
      const ftKey=snap.type==='elective'?'elec_ft':(snap.type+'_ft');
      // ★ Bug8：動態從 DB.users 補 instName（快照的 instName 可能是舊的或空的）
      const instKey=snap.type==='elective'?'elective':snap.type;
      const freshInstId=stu[instKey]||snap.instId||'';
      const freshInstName=freshInstId?iname(freshInstId):snap.instName||'—';
      return {...snap,
        instId:freshInstId, instName:freshInstName,
        ac:stu[acKey]??'',at:stu[atKey]??'',
        fc:stu[fcKey]??'',ft:stu[ftKey]??'',
        catOrder:snap.catOrder??99,typeOrder:{major:0,minor:1,elective:2}[snap.type]??99,
        order:idx+1,
      };
    });
  }
  // ★ fallback：該考場沒有快照時，依「考試排程」即時計算該考場名單（順序與內容同排程）
  if(!roomId)return getScheduleEntries();
  return _liveRoomEntries(roomId).map((e,idx)=>({...e,order:idx+1}));
}

function renderJuryTable(){
  const tbody=document.getElementById('jury-tbody');if(!tbody)return;
  // ★ Bug6 修正：管理員現場評分頁顯示唯讀提示橫幅
  const adminBanner=document.getElementById('jury-admin-readonly-banner');
  if(ST.role==='admin'){
    if(!adminBanner){
      const banner=document.createElement('div');
      banner.id='jury-admin-readonly-banner';
      banner.style.cssText='background:#fff3cd;border:1px solid #ffc107;border-left:4px solid var(--gold);border-radius:var(--r);padding:10px 16px;margin-bottom:14px;font-family:\'DM Mono\',monospace;font-size:11px;color:#856404;display:flex;align-items:center;gap:10px';
      banner.innerHTML='<span style="font-size:16px">👁</span><span><strong>管理員觀看模式（唯讀）</strong> — 此頁面僅供觀察現場評分狀況，管理員無法參與評分或送出分數，以防止產生無姓名的評審資料。</span>';
      const juryPg=document.getElementById('pg-jury');
      if(juryPg){const ph=juryPg.querySelector('.ph');if(ph)ph.insertAdjacentElement('afterend',banner);else juryPg.insertBefore(banner,juryPg.firstChild);}
    }
  } else {
    if(adminBanner)adminBanner.remove();
  }
  // ★ 管理員：初始化考場切換按鈕 & 設定 juryRoom
  if(ST.role==='admin')initJuryAdminRoomBar();
  const entries=getJuryEntries();
  const roomId=ST.juryRoom?.id||(ST.role==='admin'?(ST._adminJuryRoomId||DB.rooms[0]?.id||'r1'):'r1');
  if(!DB.juryScores[roomId])DB.juryScores[roomId]={};
  // ★ #5 動態取得考場評分欄位
  const roomFields=getRoomFields(roomId);
  // ★ 重建 thead：兩列 header，配合新版排版
  // 排版：序(r2) | 學生資訊(r2) | 扣/缺(r2) | [所有評分欄位](r2) | 曲目欄(r2) | 備註(r2)
  // 列2（評語列）：評語欄跨越所有評分欄位＋曲目欄
  const jthWrap=document.querySelector('#jury-table thead');
  if(jthWrap){
    const stickyBase='position:sticky;z-index:25;background:var(--ink)';
    const scoreColCount=roomFields.length;
    // 曲目欄 header：依後台有無 assigned/free 欄動態顯示
    const hasA=roomFields.some(f=>f.id==='assigned');
    const hasF=roomFields.some(f=>f.id==='free');
    // ★ 修正：自訂評分欄位的考場（如聲樂／流行演唱）也要顯示曲目欄標題
    const pieceColLabel=(hasA&&hasF)?'指定曲／自選曲':hasA?'指定曲':hasF?'自選曲':'曲目';
    jthWrap.innerHTML=
      '<tr>'+
        `<th rowspan="2" style="width:28px;${stickyBase};left:0">序</th>`+
        `<th rowspan="2" style="width:120px;text-align:left;padding-left:6px;${stickyBase};left:28px">學生資訊</th>`+
        `<th rowspan="2" style="width:36px">扣/<br>缺</th>`+
        roomFields.map(f=>`<th rowspan="2" style="width:58px;text-align:center;border-left:1px solid rgba(255,255,255,.15)">${f.label}<br><span style="font-size:7px;opacity:.6">${f.pct}%</span></th>`).join('')+
        `<th rowspan="2" style="min-width:220px;text-align:left;padding-left:8px;border-left:2px solid rgba(181,137,42,.4)">${pieceColLabel}<br><span style="font-size:7px;opacity:.6;font-weight:400">作曲家 · 曲目</span></th>`+
        `<th rowspan="2" style="width:90px;max-width:110px;text-align:left;padding-left:6px">備註<br><span style="font-size:7px;opacity:.6">REMARK</span></th>`+
      '</tr>'+
      '<tr></tr>';
  }
  // live exam state
  const liveState=DB.liveExam[roomId]||{};
  const liveEntryKey=liveState.playing||'';
  const liveScaleKey=liveState.scaleKey||'';

  const rows=[];
  entries.forEach((e,i)=>{
    const entryKey=e.studentId+'_'+e.type;
    if(!DB.juryScores[roomId][entryKey])DB.juryScores[roomId][entryKey]={};
    const myId=ST.juryId||ST.user?.id||'admin';
    const my=DB.juryScores[roomId][entryKey][myId]||{};
    const dq=DB.disqualified?.[entryKey];
    const absent=dq?true:(my.absent||false);
    if(dq&&!my._dqApplied){
      if(!DB.juryScores[roomId][entryKey][myId])DB.juryScores[roomId][entryKey][myId]={};
      (roomFields||[{id:'scale'},{id:'assigned'},{id:'free'}]).forEach(fld=>DB.juryScores[roomId][entryKey][myId][fld.id]=0);
      DB.juryScores[roomId][entryKey][myId].absent=true;
      DB.juryScores[roomId][entryKey][myId]._dqApplied=true;
    }
    const locked=dq||absent;

    // Black sign status
    const isBlack=!!(DB.blackSign[roomId]?.[entryKey]);
    // Live exam status
    const isLive=(liveEntryKey===entryKey);

    // Row class
    let rowClass='';
    if(locked)rowClass='jst-row-a';
    else if(isBlack)rowClass='jst-row-black';
    else if(isLive)rowClass='jst-row-live';

    // ★ 分數格（支援 * 跳過 + 動態欄位名稱 + 自動 skip 判斷）
    const sc=(f,lbl,fieldDef)=>{
      const autoSkip=fieldDef?isFieldSkipped(fieldDef,e):false;
      const rawVal=my[f]??'';
      const effectiveLocked=locked||autoSkip;
      const v=autoSkip?'*':(locked?'0':rawVal);
      const isSkipVal=v==='*';
      const isEmpty=!isSkipVal&&!effectiveLocked&&(rawVal===''||rawVal===null||rawVal===undefined);
      const red=!isSkipVal&&!effectiveLocked&&!isEmpty&&parseFloat(v)<60;
      const skipStyle=autoSkip?'background:rgba(202,111,30,0.08);color:var(--orange);font-weight:700;cursor:not-allowed':isSkipVal?'color:var(--orange);font-weight:700':'';
      if(autoSkip&&rawVal!=='*'&&!locked){
        if(!DB.juryScores[roomId][entryKey])DB.juryScores[roomId][entryKey]={};
        if(!DB.juryScores[roomId][entryKey][myId])DB.juryScores[roomId][entryKey][myId]={};
        DB.juryScores[roomId][entryKey][myId][f]='*';
      }
      return `<input class="score-inp${isEmpty?' empty-warn':''}${red?' red-score':''}" id="js-${f}-${i}" type="text" inputmode="decimal" value="${isSkipVal?'*':(effectiveLocked?'0':rawVal)}" placeholder="—" ${effectiveLocked?'disabled':''} style="${skipStyle}" title="${autoSkip?'管理員設定：此欄不適用此學生（不計分）':''}" onclick="if(!this.disabled)openNP('js-${f}-${i}','${lbl||f}',v=>{saveJCell(${i},'${roomId}','${entryKey}','${f}',v);})" readonly>`;
    };

    // 曲目格（直接從 DB.users 取最新填報值，確保永遠顯示最新資料）
    const _stu=DB.users.find(u=>u.id===e.studentId)||{};
    const _acKey=e.type==='elective'?'elec_ac':e.type+'_ac';
    const _atKey=e.type==='elective'?'elec_at':e.type+'_at';
    const _fcKey=e.type==='elective'?'elec_fc':e.type+'_fc';
    const _ftKey=e.type==='elective'?'elec_ft':e.type+'_ft';
    let _ac=_stu[_acKey]||e.ac||'';
    let _at=_stu[_atKey]||e.at||'';
    let _fc=_stu[_fcKey]||e.fc||'';
    let _ft=_stu[_ftKey]||e.ft||'';
    // ★ 修正：某些考場（如聲樂／流行演唱）學生的曲目可能填在「與本考場記錄修別不同」的修別下
    //   （例如以選修身分排入流行演唱考場，但曲目填在主修欄）。
    //   若本修別四個欄位皆為空，則自動回退到該生其他修別已填的曲目，避免曲目欄整列空白。
    if(!_ac&&!_at&&!_fc&&!_ft){
      const _fallbackTypes=['major','minor','elective'].filter(t=>t!==e.type);
      for(const _t of _fallbackTypes){
        const _ak=_t==='elective'?'elec_ac':_t+'_ac';
        const _tk=_t==='elective'?'elec_at':_t+'_at';
        const _ck=_t==='elective'?'elec_fc':_t+'_fc';
        const _fk=_t==='elective'?'elec_ft':_t+'_ft';
        if(_stu[_ak]||_stu[_tk]||_stu[_ck]||_stu[_fk]){
          _ac=_stu[_ak]||'';_at=_stu[_tk]||'';
          _fc=_stu[_ck]||'';_ft=_stu[_fk]||'';
          break;
        }
      }
    }
    const pieceCell=(composer,title)=>`<td class="piece-cell" style="min-width:180px">
      <div class="pc-composer" title="${composer||''}" style="word-break:break-word">${composer||'<span style="color:var(--border)">—</span>'}</div>
      <div class="pc-title" title="${title||''}" style="word-break:break-word;white-space:normal">${title||''}</div>
    </td>`;

    // 扣/缺考欄
    const absentCell=dq
      ?`<td style="text-align:center;padding:4px;vertical-align:middle">
          <span class="badge b-absent" style="font-size:8px;display:inline-block;line-height:1.4">⛔<br>扣考</span>
        </td>`
      :`<td class="absent-cell" style="vertical-align:middle">
          <input type="checkbox" ${absent?'checked':''} onchange="toggleAbsent(${i},'${roomId}','${entryKey}')" style="width:16px;height:16px;cursor:pointer;accent-color:var(--rust)">
        </td>`;

    // 學生資訊欄（字體放大、顏色清楚、寬度保持120px讓文字自然換行）
    const nameCell=`<td class="s-name-col" style="vertical-align:middle;padding:5px 7px;position:sticky;left:28px;z-index:10;background:inherit;width:120px;max-width:120px">
      <div style="font-size:14px;font-weight:800;color:var(--ink);word-break:break-word;white-space:normal;line-height:1.3;letter-spacing:.2px" title="${e.name}">${e.name}${isLive?`<span class="live-badge" style="margin-left:4px;font-size:11px">🎵</span>`:''}${isLive&&liveScaleKey?`<span class="scale-key-badge">${liveScaleKey}</span>`:''}
      </div>
      <div style="font-family:\'DM Mono\',monospace;font-size:10px;color:var(--steel);font-weight:600;margin-top:3px;line-height:1.4">${e.class} · 座${e.seat}</div>
      <div style="font-family:\'DM Mono\',monospace;font-size:10px;color:var(--ink);margin-top:1px;word-break:break-word;white-space:normal;line-height:1.4">${e.instName} <span style="color:var(--muted)">·</span> ${typeName(e.type)}</div>
      ${isBlack?`<div class="black-sign-badge" style="margin-top:3px${ST.role==='admin'?';cursor:pointer':''}" ${ST.role==='admin'?`onclick="clearOneBlackSign('${roomId}','${entryKey}')" title="這是舊版留下的標記（目前版本的監考端不會再寫入）。點一下可移除"`:''}>黑簽全曲${ST.role==='admin'?' ✕':''}</div>`:''}
      ${dq?`<div style="font-size:9px;font-weight:700;color:var(--red);word-break:break-word;white-space:normal;margin-top:2px" title="⛔ ${dq.reason}">⛔ ${dq.reason}</div>`:''}
    </td>`;

    // 備註欄
    const remarkVal=my._remark||'';
    const remarkText=my._remarkText||'';
    const remarkOptions=['','全曲未演奏完','曲目填寫不正確','曲目與演奏不符','樂曲不符合考試規定','未背譜（看譜演奏）','其他'];
    const remarkSel=`<select class="remark-sel${remarkVal?' has-remark':''}" id="jr-rem-${i}" onchange="saveJRemark(${i},'${roomId}','${entryKey}',this.value)">
      ${remarkOptions.map(o=>`<option value="${o}" ${remarkVal===o?'selected':''}>${o||'— 無備註 —'}</option>`).join('')}
    </select>
    ${remarkVal==='其他'?`<textarea class="remark-text-inp" id="jr-remtxt-${i}" placeholder="請說明..." onblur="saveJRemarkText(${i},'${roomId}','${entryKey}',this.value)">${remarkText}</textarea>`:''}`;

    const remarkCell=`<td class="remark-cell" style="vertical-align:top;border-left:1px solid var(--border)">${remarkSel}</td>`;

    // ★ 新版排版：
    // 列1（分數＋曲目行）：序(r2) | 學生(r2) | 扣缺(r2) | [評分欄×N] | 曲目欄 | 備註(r2)
    // 列2（評語行）      ：評語（colspan = 評分欄數+1，延伸至曲目欄下方）
    const scoreColCount=roomFields.length;

    // ★ 修正：曲目顯示不應綁定評分欄位 id。某些考場（如聲樂／流行演唱）使用自訂評分欄位
    //   （非 assigned/free），舊邏輯會因此完全不顯示曲目。改為「只要有指定曲或自選曲資料就顯示」，
    //   並在兩者皆無資料但有 assigned/free 欄位時仍保留空欄位提示。
    const _hasAssigned=roomFields.some(f=>f.id==='assigned');
    const _hasFree=roomFields.some(f=>f.id==='free');
    const _hasAssignedData=!!(_ac||_at);
    const _hasFreeData=!!(_fc||_ft);
    const _showAssigned=_hasAssigned||_hasAssignedData;
    const _showFree=_hasFree||_hasFreeData;
    const pieceLineStyle=`display:flex;gap:4px;align-items:baseline;line-height:1.55;word-break:break-word;flex-wrap:wrap`;
    const composerStyle=`font-size:12px;font-weight:600;color:var(--ink);white-space:nowrap`;
    const titleStyle=`font-size:11px;font-style:italic;color:var(--steel)`;
    const labelStyle=`font-family:DM Mono,monospace;font-size:9px;color:var(--muted);letter-spacing:.5px;white-space:nowrap;flex-shrink:0`;
    // ★ 學生自行新增的額外曲目（標題由學生自訂）也要出現在評分表
    const _extrasLines=_entryExtras(e).map(x=>`<div style="${pieceLineStyle};margin-top:4px;padding-top:4px;border-top:1px dashed var(--border)">
              <span style="${labelStyle}">${escHtml(_extraLabel(x))}</span>
              <span style="${composerStyle}">${x.composer?escHtml(x.composer):'<span style="color:var(--border)">—</span>'}</span>
              ${x.title?`<span style="font-size:10px;color:var(--border)">/</span><span style="${titleStyle}">${escHtml(x.title)}</span>`:''}
            </div>`).join('');
    const pieceCellContent=
      `<div style="padding:5px 0 4px 0">`+
        (_showAssigned
          ?`<div style="${pieceLineStyle}">
              <span style="${labelStyle}">指定</span>
              <span style="${composerStyle}">${_ac?escHtml(_ac):'<span style="color:var(--border)">—</span>'}</span>
              ${_at?`<span style="font-size:10px;color:var(--border)">/</span><span style="${titleStyle}">${escHtml(_at)}</span>`:''}
            </div>`
          :'')+
        (_showFree
          ?`<div style="${pieceLineStyle}${_showAssigned?';margin-top:4px;padding-top:4px;border-top:1px dashed var(--border)':''}">
              <span style="${labelStyle}">自選</span>
              <span style="${composerStyle}">${_fc?escHtml(_fc):'<span style="color:var(--border)">—</span>'}</span>
              ${_ft?`<span style="font-size:10px;color:var(--border)">/</span><span style="${titleStyle}">${escHtml(_ft)}</span>`:''}
            </div>`
          :'')+
        _extrasLines+
        ((!_showAssigned&&!_showFree&&!_extrasLines)
          ?`<div style="font-size:11px;color:var(--border)">—</div>`
          :'')+
      `</div>`;

    // 列1
    let _row1=`<tr id="jr-${i}" class="${rowClass}">`;
    _row1+=`<td rowspan="2" style="text-align:center;font-family:DM Mono,monospace;font-size:11px;color:var(--muted);vertical-align:middle;border-right:1px solid var(--border);width:28px;padding:4px 1px;position:sticky;left:0;z-index:10;background:inherit">${String(e.order).padStart(2,'0')}</td>`;
    _row1+=`<td rowspan="2" style="padding:0;border-right:1px solid var(--border);width:120px;max-width:120px;position:sticky;left:28px;z-index:10;background:inherit">${nameCell.replace(/<td[^>]*>/,'').replace('</td>','')}</td>`;
    _row1+=`<td rowspan="2" style="border-right:1px solid var(--border);text-align:center;vertical-align:middle;width:36px">${absentCell.replace(/<td[^>]*>/,'').replace('</td>','')}</td>`;
    // 所有評分欄位（分數格）
    roomFields.forEach(f=>{
      const isAutoSkip=isFieldSkipped(f,e);
      _row1+=`<td style="border-left:1px solid var(--border);text-align:center;padding:3px 2px;width:58px;vertical-align:middle;${isAutoSkip?'background:rgba(202,111,30,0.05);':''}">${sc(f.id,f.label,f)}</td>`;
    });
    // 曲目欄（只在列1，列2由評語colspan覆蓋）
    _row1+=`<td style="padding:4px 10px;vertical-align:top;border-left:2px solid var(--gold);min-width:220px;background:inherit">${pieceCellContent}</td>`;
    // 備註欄（跨兩列）
    _row1+=`<td rowspan="2" style="vertical-align:top;border-left:1px solid var(--border);width:90px;max-width:110px;overflow:hidden">${remarkSel}</td>`;
    _row1+='</tr>';

    // 列2（評語行）：colspan = 評分欄數 + 1（延伸至曲目欄下方）
    let _row2=`<tr class="${rowClass}" style="border-bottom:2px solid var(--border)">`;
    _row2+=`<td colspan="${scoreColCount+1}" style="padding:2px 4px;border-top:1px dashed var(--border);border-left:1px solid var(--border)">
      <textarea class="comment-inp" id="jco-${i}" ${locked?'disabled':''} placeholder="${dq?'扣考，無需評語':'請填寫評語，如音色、音準、詮釋、技巧等...'}" onblur="saveJCell(${i},'${roomId}','${entryKey}','comment',this.value)" data-jc-i="${i}" data-jc-room="${roomId}" data-jc-key="${entryKey}" style="height:72px;font-size:12px;width:100%">${dq?'':(my.comment||'')}</textarea>
    </td>`;
    _row2+='</tr>';

    rows.push(_row1+_row2);
  });
  tbody.innerHTML=rows.join('');
}

function toggleAbsent(i,roomId,entryKey){
  const cb=document.querySelector(`#jr-${i} input[type=checkbox]`);
  const absent=cb.checked;
  const myId=ST.juryId||ST.user?.id||'admin';
  if(!DB.juryScores[roomId][entryKey])DB.juryScores[roomId][entryKey]={};
  if(!DB.juryScores[roomId][entryKey][myId])DB.juryScores[roomId][entryKey][myId]={};
  DB.juryScores[roomId][entryKey][myId].absent=absent;
  const r1=document.getElementById(`jr-${i}`);
  // ★ Bug3：動態取得考場所有評分欄位（不寫死 scale/assigned/free）
  const fields=getRoomFields(roomId).map(f=>f.id);
  if(absent){
    fields.forEach(f=>{const inp=document.getElementById(`js-${f}-${i}`);if(inp){inp.value='0';inp.disabled=true;}});
    const ta=document.getElementById(`jco-${i}`);if(ta){ta.disabled=true;}
    if(r1)r1.classList.add('jst-row-a');
    fields.forEach(f=>saveJCell(i,roomId,entryKey,f,'0'));
  }else{
    fields.forEach(f=>{const inp=document.getElementById(`js-${f}-${i}`);if(inp){inp.value='';inp.disabled=false;inp.classList.add('empty-warn');}});
    const ta=document.getElementById(`jco-${i}`);if(ta){ta.disabled=false;}
    if(r1)r1.classList.remove('jst-row-a');
  }
}

function saveJCell(i,roomId,entryKey,field,val){
  // ★ Bug6/9：管理員及監考員角色為唯讀，禁止寫入評分
  if(ST.role==='admin'||ST.role==='invigilator'){
    if(ST.role==='admin')showToast('管理員模式為唯讀，無法參與評分','warn');
    const inp=document.getElementById(`js-${field}-${i}`);
    if(inp)inp.value=inp.defaultValue||'';
    return;
  }
  const myId=ST.juryId||ST.user?.id||'admin';
  if(!DB.juryScores[roomId])DB.juryScores[roomId]={};
  if(!DB.juryScores[roomId][entryKey])DB.juryScores[roomId][entryKey]={};
  if(!DB.juryScores[roomId][entryKey][myId])DB.juryScores[roomId][entryKey][myId]={};
  const isSkip=(field!=='comment'&&val==='*');
  const v=field==='comment'?val:(isSkip?'*':(parseFloat(val)??0));
  DB.juryScores[roomId][entryKey][myId][field]=v;
  if(isSkip)DB.juryScores[roomId][entryKey][myId][field+'_skip']=true;
  else if(field!=='comment')delete DB.juryScores[roomId][entryKey][myId][field+'_skip'];
  const _jn=ST.juryName||ST.user?.name||'';
  if(_jn)DB.juryScores[roomId][entryKey][myId]._jurorName=_jn;
  // ★ 修正 #A1+#O1：附加本地時間戳，用於衝突偵測
  DB.juryScores[roomId][entryKey][myId]._localUpdatedAt=Date.now();

  const inp=document.getElementById(`js-${field}-${i}`);
  if(inp&&field!=='comment'){
    inp.classList.remove('empty-warn','red-score');
    if(isSkip){inp.style.color='var(--orange)';}
    else{inp.style.color='';inp.classList.toggle('red-score',parseFloat(v)<60);}
  }

  // ── 1. 永遠先存 localStorage ──
  const lsKey=`jury_${roomId}_${entryKey}_${myId}`;
  const snapshot=JSON.stringify(DB.juryScores[roomId][entryKey][myId]);
  try{localStorage.setItem(lsKey,snapshot);}catch(e){}

  // ── 2. 標記 pending ──
  markPending(lsKey);

  // ── 3. ★ 離線化方案：所有評分僅寫 localStorage，等中場儲存或送出時才上傳 ──
  showSyncStatus('pend','已暫存（送出時上傳）');
}

// ════════════════════════════════════════════════
// JURY REMARKS (備註)
// ════════════════════════════════════════════════
function saveJRemark(i,roomId,entryKey,val){
  const myId=ST.juryId||ST.user?.id||'admin';
  if(!DB.juryScores[roomId])DB.juryScores[roomId]={};
  if(!DB.juryScores[roomId][entryKey])DB.juryScores[roomId][entryKey]={};
  if(!DB.juryScores[roomId][entryKey][myId])DB.juryScores[roomId][entryKey][myId]={};
  DB.juryScores[roomId][entryKey][myId]._remark=val;
  const sel=document.getElementById('jr-rem-'+i);
  if(sel){sel.className='remark-sel'+(val?' has-remark':'');}
  const cell=sel?.closest('td');
  if(cell){
    let ta=document.getElementById('jr-remtxt-'+i);
    if(val==='其他'&&!ta){
      ta=document.createElement('textarea');ta.className='remark-text-inp';ta.id='jr-remtxt-'+i;ta.placeholder='請說明...';ta.rows=2;
      ta.addEventListener('blur',()=>saveJRemarkText(i,roomId,entryKey,ta.value));
      cell.appendChild(ta);
    }else if(val!=='其他'&&ta){ta.remove();}
  }
  const data=DB.juryScores[roomId][entryKey][myId];
  // ★ 離線化：備註只寫 localStorage，送出時批次上傳
  try{const lsKey=`jury_${roomId}_${entryKey}_${myId}`;localStorage.setItem(lsKey,JSON.stringify(data));markPending(lsKey);}catch(e){}
}
window.saveJRemark=saveJRemark;

function saveJRemarkText(i,roomId,entryKey,val){
  const myId=ST.juryId||ST.user?.id||'admin';
  if(!DB.juryScores[roomId]?.[entryKey]?.[myId])return;
  DB.juryScores[roomId][entryKey][myId]._remarkText=val;
  const data=DB.juryScores[roomId][entryKey][myId];
  // ★ 離線化：備註說明只寫 localStorage，送出時批次上傳
  try{const lsKey=`jury_${roomId}_${entryKey}_${myId}`;localStorage.setItem(lsKey,JSON.stringify(data));markPending(lsKey);}catch(e){}
}
window.saveJRemarkText=saveJRemarkText;

// ════════════════════════════════════════════════
// INVIGILATOR MODULE
// ════════════════════════════════════════════════
// ════════════════════════════════════════════════
// ★ 監考：評分上傳確認（只看「已上傳／未上傳」，看不到任何分數）
//   評審若用離線電腦評分，考完連上網路才會把成績上傳；監考人員可在這裡直接從伺服器確認每位評審、每位考生都已上傳。
// ════════════════════════════════════════════════
const _invigUpload={}; // roomId → 最近一次檢查結果（只存布林與名稱，不存分數）
function _invigUploadCardEl(){
  let card=document.getElementById('invig-upload-card');
  if(!card){
    const anchor=document.getElementById('invig-room-tabs');if(!anchor)return null;
    card=document.createElement('div');card.id='invig-upload-card';
    card.style.cssText='margin:10px 0 14px;padding:12px 14px;background:var(--white);border:1px solid var(--border);border-left:3px solid var(--steel);border-radius:var(--r)';
    anchor.insertAdjacentElement('afterend',card);
  }
  return card;
}
function renderInvigUploadCard(){
  if(ST.role!=='invigilator'&&ST.role!=='admin')return;
  const card=_invigUploadCardEl();if(!card)return;
  const roomId=ST.invigRoom?.id;if(!roomId){card.innerHTML='';return;}
  const r=_invigUpload[roomId];
  const head=`<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
      <strong style="font-size:14px">📡 評分上傳確認</strong>
      <span style="font-size:11px;color:var(--muted)">只顯示「已上傳／未上傳」，不會顯示任何分數</span>
      <button class="btn btn-p btn-sm" style="margin-left:auto" onclick="invigCheckUploads()" id="invig-upload-btn">${r?'🔄 重新檢查':'🔍 檢查上傳狀態'}</button>
    </div>`;
  if(!r){
    card.innerHTML=head+`<div style="font-size:12px;color:var(--muted);line-height:1.8;margin-top:8px">評審若用離線電腦評分，要等考完連上網路才會上傳成績。<br>請在考完、評審連上網路並按「送出」後，按「檢查上傳狀態」，確認每位評審、每位考生的成績都已上傳，以免成績流失。</div>`;
    return;
  }
  if(r.error){card.innerHTML=head+`<div style="margin-top:8px;padding:8px 10px;background:#fdecea;border-left:3px solid var(--rust);font-size:12px;line-height:1.8">⚠ ${escHtml(r.error)}</div>`;return;}
  const bad=r.jurors.filter(j=>j.missing.length>0);
  const allOk=!bad.length&&r.jurors.length>0&&r.total>0;
  const banner=allOk
    ?`<div style="margin-top:8px;padding:9px 12px;background:#eef6ee;border-left:3px solid var(--sage);font-size:13px;line-height:1.8">✅ <strong>已送出成績的 ${r.jurors.length} 位評審，成績皆完整上傳</strong>（每位 ${r.total} 位考生都有成績）</div>`
    :`<div style="margin-top:8px;padding:9px 12px;background:#fff3e0;border-left:3px solid var(--gold);font-size:13px;line-height:1.8">⚠ ${r.jurors.length?`<strong>有 ${bad.length} 位評審的成績尚未完整上傳</strong>，請提醒他們連上網路並按「送出」，再按「重新檢查」。`:'<strong>目前沒有讀到任何評審的成績</strong>，請等評審連上網路送出後再按「重新檢查」。'}</div>`;
  const fmtT=ms=>{if(!ms)return '—';const d=new Date(ms);const p=n=>String(n).padStart(2,'0');return (d.getMonth()+1)+'/'+d.getDate()+' '+p(d.getHours())+':'+p(d.getMinutes());};
  const sentNames=r.jurors.map(j=>`<strong>${escHtml(j.name)}</strong>${j.missing.length?`<span style="color:var(--rust)">（${j.uploaded}/${r.total}）</span>`:''}`);
  const nameSummary=`<div style="margin-top:8px;font-size:13px;line-height:2">
      <div>✅ <strong>已送出成績的評審，共 ${r.jurors.length} 位：</strong>${sentNames.join('、')||'<span style="color:var(--muted)">目前沒有</span>'}</div>
    </div>`;
  const rows=r.jurors.map(j=>{
    const ok=j.missing.length===0;
    const miss=j.missing.length
      ?`<details style="margin-top:3px"><summary style="cursor:pointer;color:var(--rust);font-size:12px">缺 ${j.missing.length} 位考生（點開查看）</summary><div style="font-size:12px;line-height:1.8;margin-top:3px">${j.missing.map(m=>escHtml(m)).join('、')}</div></details>`:'';
    return `<tr style="border-bottom:1px solid var(--border);vertical-align:top">
      <td style="padding:7px 8px;white-space:nowrap"><strong>${escHtml(j.name)}</strong></td>
      <td style="padding:7px 8px;text-align:center;white-space:nowrap">${j.uploaded} / ${r.total}</td>
      <td style="padding:7px 8px;text-align:center;white-space:nowrap;font-size:12px;color:var(--muted)" title="依評審電腦上的時間">${fmtT(j.last)}</td>
      <td style="padding:7px 8px;text-align:center;white-space:nowrap">${ok?'<span style="color:var(--sage);font-weight:700">✓ 已完成</span>':'<span style="color:var(--rust);font-weight:700">✗ 未完成</span>'}</td>
      <td style="padding:7px 8px">${miss}</td></tr>`;
  }).join('');
  card.innerHTML=head+banner+nameSummary+`
    <div style="overflow-x:auto;margin-top:8px"><table style="width:100%;border-collapse:collapse;font-size:13px">
      <thead><tr style="background:var(--cream);text-align:left"><th style="padding:6px 8px">評審</th><th style="padding:6px 8px;text-align:center">已上傳</th><th style="padding:6px 8px;text-align:center">最後評分時間</th><th style="padding:6px 8px;text-align:center">狀態</th><th style="padding:6px 8px">未上傳的考生</th></tr></thead>
      <tbody>${rows||'<tr><td colspan="5" style="padding:10px;color:var(--muted)">沒有資料</td></tr>'}</tbody></table></div>
    <div style="display:flex;gap:8px;align-items:center;margin-top:8px;flex-wrap:wrap">
      <span style="font-size:11px;color:var(--muted)">檢查時間：${escHtml(r.at)}（資料直接讀自伺服器）</span>
      ${allOk?'':`<button class="btn btn-o btn-xs" onclick="invigCopyUploadSummary()">📋 複製未上傳摘要</button>`}
    </div>`;
}
async function invigCheckUploads(){
  const room=ST.invigRoom;const roomId=room?.id;if(!roomId)return;
  const btn=document.getElementById('invig-upload-btn');
  const setErr=msg=>{_invigUpload[roomId]={error:msg};renderInvigUploadCard();};
  if(!window._FB){setErr('目前無法連線到伺服器');return;}
  if(navigator.onLine===false){setErr('目前沒有網路連線，請連上網路後再檢查');return;}
  if(btn){btn.disabled=true;btn.textContent='檢查中…';}
  try{
    const fields=getRoomFields(roomId).map(f=>f.id);
    const entries=_invigEntries(roomId).filter(e=>!(DB.disqualified&&DB.disqualified[e.studentId+'_'+e.type]));
    const label=e=>{const u=DB.users.find(x=>x.id===e.studentId)||{};return (e.order?String(e.order).padStart(2,'0')+' ':'')+(e.name||u.name||e.studentId)+'（'+typeName(e.type)+'）';};
    const need=entries.map(e=>({key:e.studentId+'_'+e.type,label:label(e)}));
    // 直接從伺服器讀；只保留「有沒有成績」，立刻丟掉原始資料，不存分數
    const docs=await window._FB._list('juryScores/'+roomId+'/entries');
    const hasScore=v=>v!==''&&v!=='*'&&v!=null&&!isNaN(parseFloat(v));
    // 評審姓名：使用評審以登錄代碼進入時所輸入的姓名（存在成績紀錄的 _jurorName）；不使用後台報名名單
    const nameFor=(k,rec)=>{
      if(rec&&rec._jurorName&&String(rec._jurorName).trim())return String(rec._jurorName).trim();
      if(k.startsWith('JN_')){const n=k.split('_').slice(2).join('_');if(n)return n;} // 代號本身就是「JN_考場_輸入的姓名」
      return '（未留姓名）';
    };
    const byName={}; // 姓名 → {entries:{entryKey:true}, last:時間}（同一位評審若有多個代號，合併計算）
    (docs||[]).forEach(d=>{
      Object.keys(d).forEach(k=>{
        if(k==='id'||k.startsWith('_'))return;
        const v=d[k];if(!v||typeof v!=='object')return;
        const nm=nameFor(k,v);
        const g=byName[nm]=byName[nm]||{entries:{},last:0,keys:new Set()};
        g.keys.add(k);
        if(v._localUpdatedAt&&v._localUpdatedAt>g.last)g.last=v._localUpdatedAt;
        if(v.absent===true||fields.some(f=>hasScore(v[f])))g.entries[d.id]=true;
      });
    });
    // 只列出「伺服器上實際有成績」的評審（不對照後台報名名單）
    const jurors=[];
    Object.keys(byName).forEach(nm=>{
      const g=byName[nm];
      const missing=need.filter(n=>!g.entries[n.key]).map(n=>n.label);
      jurors.push({name:nm,uploaded:need.length-missing.length,missing,last:g.last});
    });
    jurors.sort((a,b)=>(b.missing.length>0)-(a.missing.length>0)||a.name.localeCompare(b.name,'zh-Hant'));
    const at=new Date().toLocaleString('zh-TW',{hour12:false});
    if(!docs||!docs.length){
      _invigUpload[roomId]={at,total:need.length,jurors,
        note:'沒有讀到任何成績'};
      if(!jurors.length){setErr('目前沒有讀到此考場任何評審的成績。可能評審還沒上傳，也可能網路不穩，請確認有網路後再按一次「重新檢查」。');return;}
    }
    _invigUpload[roomId]={at,total:need.length,jurors};
    renderInvigUploadCard();
  }catch(e){
    console.warn('[invig upload check]',e&&e.message);
    setErr('檢查失敗，請確認網路後重試');
  }
}
function invigCopyUploadSummary(){
  const roomId=ST.invigRoom?.id;const r=_invigUpload[roomId];if(!r||r.error)return;
  const bad=r.jurors.filter(j=>j.missing.length);
  const sent=r.jurors.map(j=>j.name).join('、')||'無';
  const text=`【${ST.invigRoom.name}】評分上傳檢查（${r.at}）\n已送出成績的評審（${r.jurors.length} 位）：${sent}\n`+bad.map(j=>`・${j.name}：已上傳 ${j.uploaded}/${r.total}，未上傳：${j.missing.join('、')||'全部'}`).join('\n');
  const done=()=>showToast('已複製未上傳摘要','ok');
  if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(text).then(done).catch(()=>{prompt('請複製：',text);});
  else prompt('請複製：',text);
}
window.renderInvigUploadCard=renderInvigUploadCard;window.invigCheckUploads=invigCheckUploads;window.invigCopyUploadSummary=invigCopyUploadSummary;

function renderInvigPage(){
  if(ST.role!=='invigilator'&&ST.role!=='admin')return;
  renderInvigRoomTabs();
  if(!ST.invigRoom&&DB.rooms.length)ST.invigRoom=DB.rooms[0];
  // 確保管理員也有 invigRoom（使用第一個考場）
  if(!ST.invigRoom&&DB.rooms.length)ST.invigRoom=DB.rooms[0];
  renderInvigTable();
  renderInvigUploadCard();
}
window.renderInvigPage=renderInvigPage;

function renderInvigRoomTabs(){
  const el=document.getElementById('invig-room-tabs');if(!el)return;
  const rooms=ST.role==='invigilator'?DB.rooms.filter(r=>r.id===ST.invigRoom?.id):DB.rooms;
  el.innerHTML=rooms.map(r=>
    `<button class="invig-room-btn${(ST.invigRoom?.id===r.id||(!ST.invigRoom&&r===DB.rooms[0]))?' on':''}" onclick="invigSelectRoom('${r.id}',this)">${r.name}</button>`
  ).join('');
}
window.renderInvigRoomTabs=renderInvigRoomTabs;

function invigSelectRoom(roomId,btn){
  if(ST.role==='invigilator'&&roomId!==ST.invigRoom?.id)return; // 監考員鎖定在登入的考場
  ST.invigRoom=DB.rooms.find(r=>r.id===roomId)||ST.invigRoom;
  document.querySelectorAll('.invig-room-btn').forEach(b=>b.classList.remove('on'));
  if(btn)btn.classList.add('on');
  renderInvigTable();
  renderInvigUploadCard();
}
window.invigSelectRoom=invigSelectRoom;

// ★ 取得某考場的排程 entries（供監考頁與大螢幕共用）
function _invigEntries(roomId){
  if(!roomId)return [];
  let entries;
  if(DB.savedScheduleSnapshot[roomId]&&DB.savedScheduleSnapshot[roomId].length){
    entries=DB.savedScheduleSnapshot[roomId].map(snap=>{
      const stu=DB.users.find(u=>u.id===snap.studentId)||{};
      const acKey=snap.type==='elective'?'elec_ac':(snap.type+'_ac');
      const atKey=snap.type==='elective'?'elec_at':(snap.type+'_at');
      const fcKey=snap.type==='elective'?'elec_fc':(snap.type+'_fc');
      const ftKey=snap.type==='elective'?'elec_ft':(snap.type+'_ft');
      return {...snap,ac:stu[acKey]??'',at:stu[atKey]??'',fc:stu[fcKey]??'',ft:stu[ftKey]??''};
    });
  } else {
    entries=_liveRoomEntries(roomId); // ★ 沒有快照時依考試排程即時計算
  }
  return entries;
}
window._invigEntries=_invigEntries;

// ★ 取得某考生（此修別）適用的音階調性池：依「樂器大項 × 年級 × 修別」
function _scalePoolFor(roomId,entry){
  const mode=(DB.config.roomScaleMode||{})[roomId]||'auto';
  const rules=DB.config.scaleRules||{};
  if(mode!=='auto'){return rules[mode]||[];}
  const grade=aprGradeFromClass(entry.class);
  // 取考生樂器的大項（catId）；若 entry 沒帶 catId 則從樂器表查
  let catId=entry.catId;
  if(!catId&&entry.instId){
    const inst=(DB.instruments.items||[]).find(i=>i.id===entry.instId);
    catId=inst?inst.cat:'';
  }
  // 優先：樂器大項_年級_修別；退而求其次：年級_修別（相容舊資料）
  const key3=catId+'_'+grade+'_'+entry.type;
  if(rules[key3]&&rules[key3].length)return rules[key3];
  const key2=grade+'_'+entry.type;
  return rules[key2]||[];
}
window._scalePoolFor=_scalePoolFor;

function renderInvigTable(){
  const tbody=document.getElementById('invig-tbody');if(!tbody)return;
  const roomId=ST.invigRoom?.id;
  _renderInvigBigScreenBar(roomId);
  if(!roomId){tbody.innerHTML='<tr><td colspan="6" style="padding:20px;text-align:center;color:var(--muted)">請先選擇考場</td></tr>';return;}
  const entries=_invigEntries(roomId);
  if(!entries.length){tbody.innerHTML='<tr><td colspan="6" style="padding:20px;text-align:center;color:var(--muted)">此考場目前沒有排程名單（請確認後台「考試排程」已為此考場設定樂器／條件）</td></tr>';return;}
  if(!DB.blackSign[roomId])DB.blackSign[roomId]={};
  if(!DB.drawnScales[roomId])DB.drawnScales[roomId]={};
  const liveState=DB.liveExam[roomId]||{};
  const liveKey=liveState.playing||'';
  const liveStatus=liveState.status||'';
  const drawn=DB.drawnScales[roomId]||{};

  tbody.innerHTML=entries.map((e,i)=>{
    const entryKey=e.studentId+'_'+e.type;
    const isLive=liveKey===entryKey;
    const isBlack=_invigMarks(roomId)[entryKey]==='black';
    const isAbsent=_invigMarks(roomId)[entryKey]==='absent';
    const isTemp=_invigMarks(roomId)[entryKey]==='temp';
    const pool=_scalePoolFor(roomId,e);
    const drawnVal=drawn[entryKey]||'';
    const hasDrawn=!!drawnVal;
    const rowBg=isBlack?'background:rgba(20,20,20,.10)':isAbsent?'background:rgba(166,77,53,.10)':isTemp?'background:rgba(123,79,160,.10)':isLive?'background:rgba(36,113,163,0.10)':'';
    // 抽籤欄：已抽→大字顯示調性(可改/重抽/清除)；未抽→抽籤鈕(有池) + 內建手動輸入(免彈窗)
    let drawCell;
    if(hasDrawn){
      drawCell=`<div style="display:flex;flex-direction:column;align-items:center;gap:5px">
        <div style="display:flex;align-items:center;gap:4px;background:var(--gold-bg);border:1.5px solid var(--gold);border-radius:14px;padding:3px 10px">
          <span style="font-family:'DM Mono',monospace;font-size:8px;color:var(--sage);font-weight:700">✓</span>
          <input class="scale-key-inp" id="iv-scale-${i}" type="text" value="${escHtml(drawnVal)}" style="width:84px;border:none;background:transparent;font-size:14px;font-weight:600;color:var(--ink);text-align:center" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" oninput="invigEditScale('${roomId}','${entryKey}',this.value)" onkeydown="if(event.key==='Enter'){this.blur();}">
        </div>
        <div style="display:flex;gap:5px">
          ${pool.length?`<button class="iv-draw-btn" style="font-size:8.5px;padding:3px 10px" onclick="invigDrawScale('${roomId}','${entryKey}',${i})" title="重新隨機抽一次">🎲 重抽</button>`:''}
          <button class="iv-st-btn" style="font-size:8px" onclick="invigResetScale('${roomId}','${entryKey}',${i})" title="清除此考生的抽籤">↺ 清除</button>
        </div>
      </div>`;
    } else {
      drawCell=`<div style="display:flex;flex-direction:column;align-items:center;gap:5px">
        ${pool.length?`<button class="iv-draw-btn" style="font-size:12px;padding:7px 18px" onclick="invigDrawScale('${roomId}','${entryKey}',${i})" title="${escHtml('調性池：'+pool.join('、'))}">🎲 抽籤</button>
        <span style="font-family:'DM Mono',monospace;font-size:7.5px;color:var(--muted)">考生上場前自行抽</span>`:''}
        <div style="display:flex;align-items:center;gap:3px;margin-top:${pool.length?'2px':'0'}">
          <input class="scale-key-inp" id="iv-scale-${i}" type="text" placeholder="或手動輸入調性" style="width:96px;font-size:12px" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" onkeydown="if(event.key==='Enter'){event.preventDefault();invigEditScale('${roomId}','${entryKey}',this.value,true);}" onblur="if(this.value.trim())invigEditScale('${roomId}','${entryKey}',this.value,true);">
        </div>
        ${pool.length?'':'<span style="font-family:\'DM Mono\',monospace;font-size:7.5px;color:var(--orange)">未設調性池·請手動輸入</span>'}
      </div>`;
    }
    return `<tr id="iv-row-${i}" style="${rowBg};transition:background .2s">
      <td style="font-family:'DM Mono',monospace;font-size:11px;color:var(--muted);text-align:center">${String(e.order).padStart(2,'0')}</td>
      <td>
        <div style="font-weight:600;font-size:13px">${escHtml(e.name)}${isLive?'<span style="margin-left:6px;font-size:10px;color:#2471a3;font-family:\'DM Mono\',monospace">● 螢幕顯示中</span>':''}${hasDrawn&&!isLive?'<span style="margin-left:6px;font-size:9px;color:var(--sage);font-family:\'DM Mono\',monospace">●已抽待上台</span>':''}${_dqBadgeHtml(e.studentId,e.type)}</div>
        <div style="font-family:'DM Mono',monospace;font-size:9px;color:var(--muted)">${escHtml(e.class)}·座${e.seat} · ${escHtml(e.instName)}·${typeName(e.type)}</div>
      </td>
      <td style="font-size:11px;color:var(--muted)">
        ${(e.ac||e.at)?`<div><span style="color:var(--ink)">${escHtml(e.ac||'—')}</span>${e.at?' — '+escHtml(e.at):''}</div>`:'—'}
        ${(e.fc||e.ft)?`<div style="margin-top:2px;opacity:.7"><span style="color:var(--ink)">${escHtml(e.fc||'—')}</span>${e.ft?' — '+escHtml(e.ft):''}</div>`:''}
        ${_entryExtras(e).map(x=>`<div style="margin-top:2px;opacity:.7"><span style="font-size:9px">${escHtml(_extraLabel(x))}</span> <span style="color:var(--ink)">${escHtml(x.composer||'—')}</span>${x.title?' — '+escHtml(x.title):''}</div>`).join('')}
      </td>
      <td style="text-align:center">
        <div class="iv-status-grp">
          <button class="iv-st-btn ${isBlack?'on-black':''}" onclick="invigSetStatus('${roomId}','${entryKey}',${i},'black')" title="黑籤：須演奏全曲">★ 黑籤</button>
          <button class="iv-st-btn ${isAbsent?'on-absent':''}" onclick="invigSetStatus('${roomId}','${entryKey}',${i},'absent')" title="缺考">缺考</button>
          <button class="iv-st-btn ${isTemp?'on-temp':''}" onclick="invigSetStatus('${roomId}','${entryKey}',${i},'temp')" title="臨時號">臨時號</button>
        </div>
      </td>
      <td style="text-align:center">
        <button class="playing-btn ${isLive?'playing':'idle'}" id="iv-play-${i}" onclick="toggleLivePlay('${roomId}','${entryKey}',${i})">
          ${isLive?'🎵 螢幕顯示中（點擊結束）':'▶ 上場顯示於大螢幕'}
        </button>
      </td>
      <td style="text-align:center">${drawCell}</td>
    </tr>`;
  }).join('');
}
window.renderInvigTable=renderInvigTable;

// ★ 監考頁頂部：大螢幕控制列
function _renderInvigBigScreenBar(roomId){
  let bar=document.getElementById('invig-bigscreen-bar');
  const tabs=document.getElementById('invig-room-tabs');
  if(!bar){
    bar=document.createElement('div');bar.id='invig-bigscreen-bar';bar.className='iv-bigscreen-bar';
    if(tabs&&tabs.parentNode)tabs.parentNode.insertBefore(bar,tabs.nextSibling);
  }
  const room=DB.rooms.find(r=>r.id===roomId);
  const mode=(DB.config.roomScaleMode||{})[roomId]||'auto';
  const modeLabel=mode==='auto'?'依考生年級×修別自動':_scaleRuleLabel(mode);
  bar.innerHTML=`
    <span class="lbl">🖥 大電視螢幕</span>
    <button class="iv-open-screen-btn" onclick="openBigScreen()">開啟大螢幕（新視窗）</button>
    <span class="lbl" style="margin-left:8px">音階規則：</span>
    <span class="iv-mode-pill" title="此考場套用的調性規則來源，可於管理後台設定">${escHtml(modeLabel)}</span>
    <span style="font-family:'DM Mono',monospace;font-size:8px;color:rgba(245,238,221,.5);margin-left:auto">${room?escHtml(room.name):''} · 上場時才把考生預抽的調性顯示到大螢幕</span>`;
}

// ★ 設定當前上場者狀態（black/absent/temp 三選一，再按一次取消）
function invigSetStatus(roomId,entryKey,rowIdx,status){
  // 只記錄該考生的狀態，不切換大螢幕；再按一次同一顆＝取消
  const marks=_invigMarks(roomId);
  if(marks[entryKey]===status)delete marks[entryKey];
  else marks[entryKey]=status;
  _saveInvigMarks(roomId);
  const cur=DB.liveExam[roomId];
  if(cur&&cur.playing===entryKey){ // 正在螢幕上的考生才同步更新大螢幕
    cur.status=marks[entryKey]||'';
    _afterLiveChange(roomId);
  }else renderInvigTable();
}
// 監考標記：存在本機，重新整理不會消失（只保留當天）
const _invigMarkCache={};
function _invigMarks(roomId){
  if(!_invigMarkCache[roomId]){
    let m={};
    try{
      const d=JSON.parse(localStorage.getItem('_invigMarks_'+roomId)||'null');
      if(d&&d.day===new Date().toDateString())m=d.marks||{};
    }catch(e){}
    _invigMarkCache[roomId]=m;
  }
  return _invigMarkCache[roomId];
}
function _saveInvigMarks(roomId){
  try{localStorage.setItem('_invigMarks_'+roomId,JSON.stringify({day:new Date().toDateString(),marks:_invigMarkCache[roomId]}));}catch(e){}
}
window.invigSetStatus=invigSetStatus;

// ★ 考生預抽：從調性池隨機抽一個，存到該考生暫存（不影響台上、不上大螢幕）
function invigDrawScale(roomId,entryKey,rowIdx){
  const entries=_invigEntries(roomId);
  const e=entries.find(x=>(x.studentId+'_'+x.type)===entryKey);
  if(!e)return;
  const pool=_scalePoolFor(roomId,e);
  if(!pool.length){
    // 沒有調性池：不彈窗（WebView/手機常被擋），改提示用該列的手動輸入框
    showToast(e.name+'：此樂器/年級/修別尚未設定調性池，請用右側欄位手動輸入調性','warn');
    // 把游標移到該列的手動輸入框，方便直接打字
    setTimeout(()=>{ const inp=document.getElementById('iv-scale-'+rowIdx); if(inp){inp.focus();} },50);
    return;
  }
  const pick=pool[Math.floor(Math.random()*pool.length)];
  if(!DB.drawnScales[roomId])DB.drawnScales[roomId]={};
  DB.drawnScales[roomId][entryKey]=pick;
  renderInvigTable();
  // 若這位剛好正在台上，立即同步到大螢幕
  if((DB.liveExam[roomId]||{}).playing===entryKey)_broadcastLive(roomId);
  showToast(e.name+' 抽到：'+pick,'ok');
}
window.invigDrawScale=invigDrawScale;

// ★ 監考手動修改/登記考生抽到的調性。commit=true 表示提交（會重繪以切換為「已抽」顯示）
function invigEditScale(roomId,entryKey,val,commit){
  if(!DB.drawnScales[roomId])DB.drawnScales[roomId]={};
  const had=!!DB.drawnScales[roomId][entryKey];
  if(val.trim()===''){delete DB.drawnScales[roomId][entryKey];}
  else DB.drawnScales[roomId][entryKey]=val.trim();
  const has=!!DB.drawnScales[roomId][entryKey];
  if((DB.liveExam[roomId]||{}).playing===entryKey)_broadcastLive(roomId);
  // 從「未抽」變「已抽」(或相反)時重繪，讓欄位切換成大字顯示／清除鈕
  if(commit||had!==has){
    const ae=document.activeElement;
    renderInvigTable();
    if(has){ const inp=document.getElementById('iv-scale-'+_rowIdxOf(roomId,entryKey)); if(inp&&ae&&ae.tagName==='INPUT'){/* 已切換顯示，不強制 focus */} }
  }
}
window.invigEditScale=invigEditScale;
// 找某 entryKey 在目前考場排序中的列索引
function _rowIdxOf(roomId,entryKey){
  const es=_invigEntries(roomId);
  for(let i=0;i<es.length;i++){ if((es[i].studentId+'_'+es[i].type)===entryKey)return i; }
  return -1;
}

// ★ 監考重置考生抽籤（清空，可重抽）
function invigResetScale(roomId,entryKey,rowIdx){
  if(DB.drawnScales[roomId])delete DB.drawnScales[roomId][entryKey];
  renderInvigTable();
  if((DB.liveExam[roomId]||{}).playing===entryKey)_broadcastLive(roomId);
  showToast('已重置，可重新抽籤','ok');
}
window.invigResetScale=invigResetScale;

// ★ 修正 R6：debounce helper for high-freq Firebase writes
const _fbDebouncers={};
function _debouncedFbSet(col,docId,data,ms=600){
  const k=col+'/'+docId;
  if(_fbDebouncers[k])clearTimeout(_fbDebouncers[k]);
  _fbDebouncers[k]=setTimeout(()=>{
    fbSet(col,docId,data);
    delete _fbDebouncers[k];
  },ms);
}

function toggleBlackSign(roomId,entryKey,rowIdx,checked){
  // ★ 舊黑簽改由 invigSetStatus('black') 處理，此函式保留相容
  invigSetStatus(roomId,entryKey,rowIdx,'black');
}
window.toggleBlackSign=toggleBlackSign;

function toggleLivePlay(roomId,entryKey,rowIdx){
  if(!DB.liveExam[roomId])DB.liveExam[roomId]={};
  const cur=DB.liveExam[roomId].playing||'';
  if(cur===entryKey){
    DB.liveExam[roomId]={playing:'',scaleKey:'',status:''};
  }else{
    DB.liveExam[roomId]={playing:entryKey,scaleKey:'',status:_invigMarks(roomId)[entryKey]||''}; // 上場時帶出預先標記
  }
  _afterLiveChange(roomId);
}
window.toggleLivePlay=toggleLivePlay;

function saveScaleKey(roomId,entryKey,val){
  if(!DB.liveExam[roomId])DB.liveExam[roomId]={};
  if(DB.liveExam[roomId].playing!==entryKey)DB.liveExam[roomId].playing=entryKey;
  DB.liveExam[roomId].scaleKey=val;
  // 不重建監考表格（保護輸入 focus），但要把狀態推到大螢幕
  _broadcastLive(roomId);
}
window.saveScaleKey=saveScaleKey;

// ════════════════════════════════════════════════
// ★ 大螢幕同步層（BroadcastChannel + 選用 Firebase）
// ════════════════════════════════════════════════
// 切換考生/狀態後：更新本機監考頁 + 廣播到大螢幕
function _afterLiveChange(roomId){
  if(document.getElementById('pg-invigilator')&&document.getElementById('pg-invigilator').classList.contains('on')){
    renderInvigTable();
  }
  _broadcastLive(roomId);
}
window._afterLiveChange=_afterLiveChange;

// 取得某考場目前要顯示的完整資料（給大螢幕用）
function _liveDisplayData(roomId){
  const room=DB.rooms.find(r=>r.id===roomId);
  const st=DB.liveExam[roomId]||{};
  const entries=_invigEntries(roomId);
  const liveKey=st.playing||'';
  let cur=null,curIdx=-1;
  entries.forEach((e,i)=>{ if((e.studentId+'_'+e.type)===liveKey){cur=e;curIdx=i;} });
  let nextEntry=null;
  for(let i=curIdx+1;i<entries.length;i++){ nextEntry=entries[i]; break; }
  return {
    roomId,
    roomName:room?room.name:'',
    roomLocation:room?(room.location||''):'',
    playing:liveKey,
    status:st.status||'',
    scaleKey: liveKey ? ((DB.drawnScales[roomId]||{})[liveKey]||'') : '',
    current: cur?{
      order:cur.order, name:cur.name, class:cur.class, seat:cur.seat,
      instName:cur.instName, type:cur.type, typeName:typeName(cur.type),
      ac:cur.ac||'', at:cur.at||'', fc:cur.fc||'', ft:cur.ft||'',
      extra:_entryExtras(cur)
    }:null,
    next: nextEntry?{order:nextEntry.order,name:nextEntry.name}:null,
    ts: Date.now()
  };
}
window._liveDisplayData=_liveDisplayData;

// BroadcastChannel（同瀏覽器跨分頁，零延遲、零 Firebase 讀取）
let _liveBC=null;
function _getLiveBC(){
  if(_liveBC)return _liveBC;
  try{ _liveBC=new BroadcastChannel('exam_live_screen'); }catch(e){ _liveBC=null; }
  return _liveBC;
}
function _broadcastLive(roomId){
  const data=_liveDisplayData(roomId);
  // 1) 本機（同一分頁就是大螢幕的情況）
  if(typeof window._renderBigScreen==='function')window._renderBigScreen(data);
  // 2) 跨分頁
  const bc=_getLiveBC();
  if(bc){ try{ bc.postMessage(data); }catch(e){} }
  // 3) 跨裝置（選用）：寫一份到 Firebase，讓另一台電腦的大螢幕輪詢
  if(window._FB && (DB.config.liveScreenCrossDevice)){
    if(typeof _debouncedFbSet==='function')_debouncedFbSet('liveScreen',roomId,data,400);
    else fbSet('liveScreen',roomId,data);
  }
}
window._broadcastLive=_broadcastLive;

// 規則 key → 標籤
function _scaleRuleLabel(key){
  if(!key||key==='auto')return '依考生樂器×年級×修別自動';
  const gname=g=>'高'+({'1':'一','2':'二','3':'三'}[g]||g);
  const m3=String(key).match(/^([a-zA-Z]+)_(\d+)_(major|minor|elective)$/);
  if(m3){
    const cat=(DB.instruments.categories||[]).find(c=>c.id===m3[1]);
    return (cat?cat.name:m3[1])+'·'+gname(m3[2])+'·'+typeName(m3[3]);
  }
  const m2=String(key).match(/^(\d+)_(major|minor|elective)$/);
  if(m2){ return gname(m2[1])+' · '+typeName(m2[2]); }
  return key;
}
window._scaleRuleLabel=_scaleRuleLabel;

// ════════ 大螢幕：開啟 / 渲染 / 離開 ════════
function openBigScreen(){
  const roomId=ST.invigRoom?.id;
  if(!roomId){showToast('請先選擇考場','warn');return;}
  // 在新視窗開啟同一頁，帶上 display 參數與考場
  const url=location.pathname+'?display=1&room='+encodeURIComponent(roomId);
  const w=window.open(url,'exam_bigscreen_'+roomId,'width=1280,height=720');
  if(!w){showToast('瀏覽器阻擋了新視窗，請允許彈出視窗','warn');return;}
  // 立即推一次目前狀態
  setTimeout(()=>_broadcastLive(roomId),600);
  showToast('已開啟大螢幕視窗，請拖曳到電視並按 F11 全螢幕','ok');
}
window.openBigScreen=openBigScreen;

function exitBigScreen(){
  const bs=document.getElementById('bigscreen');
  if(bs)bs.classList.remove('show');
  // 若是獨立 display 視窗，直接關閉
  if(new URLSearchParams(location.search).get('display')==='1'){ window.close(); }
}
window.exitBigScreen=exitBigScreen;

// 渲染大螢幕內容
window._renderBigScreen=function(data){
  const bs=document.getElementById('bigscreen');
  if(!bs)return;
  // 只有在「display 模式視窗」或使用者主動切到大螢幕時才顯示
  if(!bs.classList.contains('show') && new URLSearchParams(location.search).get('display')!=='1')return;
  const roomEl=document.getElementById('bs-room');
  const centerEl=document.getElementById('bs-center');
  const nextEl=document.getElementById('bs-next');
  if(roomEl)roomEl.textContent=(data.roomName||'考場')+(data.roomLocation?(' · '+data.roomLocation):'');
  const c=data.current;
  if(!c){
    centerEl.innerHTML='<div class="bs-idle">等待考生上場…</div>';
    if(nextEl)nextEl.innerHTML = data.next?('下一位：<b>'+escHtml(data.next.name)+'</b>'):'';
    return;
  }
  let html='';
  html+='<div class="bs-order">第 '+String(c.order).padStart(2,'0')+' 號</div>';
  html+='<div class="bs-name">'+escHtml(c.name)+'</div>';
  html+='<div class="bs-meta">'+escHtml(c.class)+'<span class="sep">·</span>座號 '+escHtml(String(c.seat))
      +'<span class="sep">·</span><span class="bs-type-'+c.type+'">'+escHtml(c.typeName)+'</span>'
      +'<span class="sep">·</span>'+escHtml(c.instName)+'</div>';
  // 曲目
  let pieces='';
  if(c.ac||c.at)pieces+='<div><span class="composer">指定曲</span>　'+escHtml(c.ac||'')+(c.at?' — '+escHtml(c.at):'')+'</div>';
  if(c.fc||c.ft)pieces+='<div style="margin-top:.8vh"><span class="composer">自選曲</span>　'+escHtml(c.fc||'')+(c.ft?' — '+escHtml(c.ft):'')+'</div>';
  (Array.isArray(c.extra)?c.extra:[]).forEach(function(x){pieces+='<div style="margin-top:.8vh"><span class="composer">'+escHtml(x.label||'加選曲')+'</span>　'+escHtml(x.composer||'')+(x.title?' — '+escHtml(x.title):'')+'</div>';});
  if(pieces)html+='<div class="bs-piece">'+pieces+'</div>';
  // 狀態 badge（黑籤/缺考/臨時號）優先大字顯示
  if(data.status==='black'){
    html+='<div class="bs-badge black">★ 黑　籤 ★</div><div class="bs-scale" style="margin-top:2vh"><div class="lbl">須演奏全曲</div></div>';
  }else if(data.status==='absent'){
    html+='<div class="bs-badge absent">缺　考</div>';
  }else if(data.status==='temp'){
    html+='<div class="bs-badge temp">臨　時　號</div>';
  }
  // 抽到的調性
  if(data.scaleKey){
    html+='<div class="bs-scale"><div class="lbl">抽　籤　調　性</div><div class="val">'+escHtml(data.scaleKey)+'</div></div>';
  }
  centerEl.innerHTML=html;
  if(nextEl)nextEl.innerHTML = data.next?('下一位：<b>'+escHtml(data.next.name)+'</b>'):'（最後一位）';
};

// 大螢幕時鐘
function _startBigScreenClock(){
  const tick=()=>{ const el=document.getElementById('bs-clock'); if(el){ const d=new Date(); el.textContent=String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0')+':'+String(d.getSeconds()).padStart(2,'0'); } };
  tick(); setInterval(tick,1000);
}

// ════════ display 模式啟動（獨立大螢幕視窗）════════
window._initDisplayMode=function(){
  const params=new URLSearchParams(location.search);
  if(params.get('display')!=='1')return false;
  const roomId=params.get('room')||'';
  const bs=document.getElementById('bigscreen');
  if(bs)bs.classList.add('show');
  _startBigScreenClock();
  // 接收 BroadcastChannel
  try{
    const bc=new BroadcastChannel('exam_live_screen');
    bc.onmessage=(ev)=>{ if(ev.data && (!roomId || ev.data.roomId===roomId)) window._renderBigScreen(ev.data); };
  }catch(e){}
  // 跨裝置 fallback：若啟用，輪詢 Firebase liveScreen/{roomId}
  let lastTs=0;
  async function pollScreen(){
    if(!window._FB || !roomId)return;
    try{
      const doc= window._FB._rest ? await window._FB._get('liveScreen/'+roomId).catch(()=>null) : null;
      if(doc && doc.ts && doc.ts!==lastTs){ lastTs=doc.ts; window._renderBigScreen(doc); }
    }catch(e){}
  }
  // 只有跨裝置模式才輪詢（3 秒），否則完全不碰 Firebase
  if(DB.config && DB.config.liveScreenCrossDevice){
    pollScreen(); setInterval(pollScreen,3000);
  }
  // 初始畫面
  window._renderBigScreen(_liveDisplayData(roomId));
  return true;
};


// ── 離線 Pending 管理 ──
const PENDING_KEY='jury_pending_queue';
function markPending(lsKey){
  const p=JSON.parse(localStorage.getItem(PENDING_KEY)||'[]');
  if(!p.includes(lsKey)){p.push(lsKey);localStorage.setItem(PENDING_KEY,JSON.stringify(p));}
}
function unmarkPending(lsKey){
  const p=JSON.parse(localStorage.getItem(PENDING_KEY)||'[]');
  localStorage.setItem(PENDING_KEY,JSON.stringify(p.filter(k=>k!==lsKey)));
}

// ── 重新連線後批次同步所有 pending ──
async function syncPendingToFirebase(){
  if(!window._FB)return;
  if(window._fbAuthReady)await window._fbAuthReady;
  const pending=JSON.parse(localStorage.getItem(PENDING_KEY)||'[]');
  if(!pending.length)return;
  showSyncStatus('sync',`同步 ${pending.length} 筆離線資料...`);
  let ok=0,fail=0;
  // ★ 離線化方案：改成並行寫入（10 筆一批），90 筆從 ~60 秒縮到 ~10 秒
  const BATCH=10;
  for(let i=0;i<pending.length;i+=BATCH){
    const batch=pending.slice(i,i+BATCH);
    await Promise.all(batch.map(async lsKey=>{
      try{
        const data=JSON.parse(localStorage.getItem(lsKey)||'null');
        if(!data){unmarkPending(lsKey);return;}
        const stripped=lsKey.replace(/^jury_/,'');
        // ★ 修正：roomId 一定是「第一個底線之前」的部分（格式 r+數字，本身不含底線）
        //   entryKey 一定以 _major / _minor / _elective 結尾，剩下的才是 jurorId
        //   這個方法不依賴 jurorId 的格式，無論是 JN_roomId_姓名 或老師帳號 ID（如 a001）都能正確切割
        let roomId='', entryKey='', jurorId='';
        const firstUnderscore=stripped.indexOf('_');
        if(firstUnderscore<0){console.warn('[sync] lsKey 缺少 roomId 分隔：',lsKey);return;}
        roomId=stripped.slice(0,firstUnderscore);
        const rest=stripped.slice(firstUnderscore+1); // studentId_type_jurorId
        const TYPES=['major','minor','elective'];
        for(const t of TYPES){
          const marker='_'+t;
          const idx=rest.lastIndexOf(marker);
          if(idx>=0){
            entryKey=rest.slice(0, idx+marker.length); // studentId_type
            jurorId=rest.slice(idx+marker.length+1);   // 剩下的是 jurorId（不限格式）
            break;
          }
        }
        if(!roomId||!entryKey||!jurorId){console.warn('[sync] lsKey 解析失敗：',lsKey);return;}
        const patch={};
        patch[jurorId]={...data};
        try{
          if(window._FB._rest){
            const success=await window._FB._set('juryScores/'+roomId+'/entries/'+entryKey,patch);
            if(success){unmarkPending(lsKey);ok++;}else{fail++;}
          }else{
            const {db,serverTimestamp}=window._FB;
            const finalPatch={...patch,_updatedAt:serverTimestamp()};
            await db.collection('juryScores').doc(roomId).collection('entries').doc(entryKey).set(finalPatch,{merge:true});
            unmarkPending(lsKey);ok++;
          }
        }catch(e){fail++;}
      }catch(e){fail++;}
    }));
    // 每批之間更新一下進度
    showSyncStatus('sync',`同步中... ${ok}/${pending.length}`);
  }
  if(fail>0)showSyncStatus('pend',`已同步 ${ok} 筆 ✓（${fail} 筆失敗，下次再試）`);
  else showSyncStatus('ok',`已同步 ${ok} 筆 ✓`);
}

window.addEventListener('online',()=>{
  ST.isOnline=true;
  document.getElementById('off-bar').classList.remove('show');
  showToast('已重新連線，正在同步...','ok');
  setTimeout(syncPendingToFirebase,800);
});

// ★ U2：頁面關閉/重整前 flush pending Firebase 寫入
window.addEventListener('beforeunload',()=>{
  // 立即執行所有 debounce 中的寫入
  if(window._jcDebounce){
    Object.entries(window._jcDebounce).forEach(([k,timerId])=>{
      clearTimeout(timerId);
      // 注意：beforeunload 只有 ~5ms，async 寫入可能無法完成
      // 但已先存到 localStorage，下次連線會 sync
    });
  }
  // 嘗試同步 pending 資料（瀏覽器可能阻擋 fetch，但已有 LS 備份）
  if(navigator.onLine&&window._FB&&typeof syncPendingToFirebase==='function'){
    try{syncPendingToFirebase();}catch(e){}
  }
});

// ★ 頁面隱藏時也 flush（更可靠，因為 beforeunload 在 mobile 不一定觸發）
document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState==='hidden'&&navigator.onLine&&window._FB){
    if(window._jcDebounce){
      Object.values(window._jcDebounce).forEach(t=>clearTimeout(t));
      window._jcDebounce={};
    }
    if(typeof syncPendingToFirebase==='function')syncPendingToFirebase();
  }
});

// ★ 管理員後台現場評分 - 考場切換按鈕 + 下拉選單
function initJuryAdminRoomBar(){
  const bar=document.getElementById('jury-admin-room-bar');
  if(!bar)return;
  if(ST.role!=='admin'){bar.style.display='none';return;}
  bar.style.display='flex';
  const curId=ST._adminJuryRoomId||(DB.rooms[0]?.id||'');
  if(!ST._adminJuryRoomId&&DB.rooms.length){
    ST._adminJuryRoomId=DB.rooms[0].id;
    ST.juryRoom=DB.rooms[0];
  }
  // ── 填入 select ──
  const sel=document.getElementById('jury-admin-room-select');
  if(sel){
    sel.innerHTML=DB.rooms.map(r=>`<option value="${r.id}"${r.id===curId?' selected':''}>${r.name}</option>`).join('');
  }
  // ── 填入按鈕列（輔助，小螢幕可自動換行） ──
  const btnsWrap=document.getElementById('jury-admin-room-btns');
  if(btnsWrap){
    btnsWrap.innerHTML='';
    DB.rooms.forEach(r=>{
      const btn=document.createElement('button');
      btn.className='btn btn-sm '+(r.id===curId?'btn-p':'btn-s');
      btn.textContent=r.name;
      btn.onclick=()=>adminJurySelectRoom(r.id,btn);
      btnsWrap.appendChild(btn);
    });
  }
  // 更新考場顯示標題
  const activeRoom=DB.rooms.find(r=>r.id===curId)||DB.rooms[0];
  if(activeRoom)_updateJuryRoomDisplay(activeRoom);
}
window.initJuryAdminRoomBar=initJuryAdminRoomBar;

function adminJurySelectRoom(roomId,btn){
  ST._adminJuryRoomId=roomId;
  const r=DB.rooms.find(x=>x.id===roomId);
  if(r){ST.juryRoom=r;_updateJuryRoomDisplay(r);}
  // 同步 select 選單
  const sel=document.getElementById('jury-admin-room-select');
  if(sel)sel.value=roomId;
  // 同步按鈕狀態
  const btnsWrap=document.getElementById('jury-admin-room-btns');
  if(btnsWrap)btnsWrap.querySelectorAll('button').forEach(b=>{
    b.className='btn btn-sm '+(b.textContent===(r?.name||'')&&b===btn?'btn-p':b===btn?'btn-p':'btn-s');
  });
  // 更精準：用 roomId 比較
  if(btnsWrap)btnsWrap.querySelectorAll('button').forEach(b=>{
    const isActive=DB.rooms.find(x=>x.id===roomId)?.name===b.textContent;
    b.className='btn btn-sm '+(isActive?'btn-p':'btn-s');
  });
  renderJuryTable();
}
window.adminJurySelectRoom=adminJurySelectRoom;

function _updateJuryRoomDisplay(r){
  const rd=document.getElementById('jury-room-disp');if(rd)rd.textContent=r.name||'—';
  const ld=document.getElementById('jury-location-disp');if(ld)ld.textContent=r.location||'';
  const dd=document.getElementById('jury-datetime-disp');
  if(dd){
    const fmt=dt=>{if(!dt)return'';const d=new Date(dt);return isNaN(d)?dt:d.toLocaleString('zh-TW',{year:'numeric',month:'2-digit',day:'2-digit',weekday:'short',hour:'2-digit',minute:'2-digit'});};
    if(r.dateStart)dd.textContent=fmt(r.dateStart)+(r.dateEnd?' ～ '+fmt(r.dateEnd):'');
    else dd.textContent='';
  }
  const nd=document.getElementById('jury-name-disp');if(nd)nd.textContent=ST.juryName||ST.user?.name||'—';
}

// Check before submit
// ★ 強制儲存所有尚未 blur 的評語（防止直接按送出/確認時評語遺漏）
function flushAllComments(){
  // ★ 修正 #FE1：用 dataset 而非 regex 解析 onblur 字串
  document.querySelectorAll('.comment-inp[id^="jco-"]').forEach(ta=>{
    const i=ta.dataset.jcI;
    const roomId=ta.dataset.jcRoom;
    const entryKey=ta.dataset.jcKey;
    if(i!==undefined&&roomId&&entryKey){
      saveJCell(parseInt(i),roomId,entryKey,'comment',ta.value);
    }
  });
}

function checkJuryBeforeSubmit(){
  // ★ Bug6 修正：管理員唯讀，禁止送出評分
  if(ST.role==='admin'){showToast('管理員模式為唯讀，無法送出評分','warn');return;}
  flushAllComments(); // ★ 先強制存評語
  const entries=getJuryEntries();
  const roomId=ST.juryRoom?.id||'r1';
  const myId=ST.juryId||ST.user?.id||'admin';
  // ★ 修正 #L1：用動態欄位（getRoomFields）而非硬編碼三欄位
  const allFields=getRoomFields(roomId);
  const missing=[];
  entries.forEach((e,i)=>{
    const entryKey=e.studentId+'_'+e.type;
    const my=DB.juryScores[roomId]?.[entryKey]?.[myId]||{};
    const isDQ=DB.disqualified?.[entryKey];if(my.absent||isDQ)return;
    // ★ 排除被 skipRules 命中的欄位（autoSkip 不需評）
    const activeFields=allFields.filter(f=>!isFieldSkipped(f,e));
    const emptyFields=activeFields.filter(f=>my[f.id]===undefined||my[f.id]===''||my[f.id]===null);
    if(emptyFields.length)missing.push({name:e.name,inst:e.instName,type:typeName(e.type),fields:emptyFields.map(f=>f.label||f.id)});
  });
  const body=document.getElementById('check-modal-body');
  const confirmBtn=document.getElementById('check-confirm-btn');
  if(missing.length){
    body.innerHTML=`<div style="color:var(--rust);font-family:DM Mono,monospace;font-size:11px;margin-bottom:14px">⚠ 以下學生尚有未填分數</div>`+
      missing.map(m=>`<div style="padding:8px 12px;background:var(--cream);border-radius:var(--r);margin-bottom:6px;font-size:13px">
        <strong>${m.name}</strong> <span style="color:var(--muted);font-size:11px">${m.inst}·${m.type}</span>
        <div style="font-family:'DM Mono',monospace;font-size:10px;color:var(--rust);margin-top:4px">未填：${m.fields.join('、')}</div>
      </div>`).join('');
    confirmBtn.style.display='none';
  }else{
    body.innerHTML=`<div style="color:var(--sage);font-family:DM Mono,monospace;font-size:12px;text-align:center;padding:16px">✓ 所有分數均已填寫完畢，可以送出。</div>`;
    confirmBtn.style.display='inline-flex';
  }
  openOverlay('check-modal');
}

function confirmSubmitJury(){closeOverlay('check-modal');submitJuryAll();}

// ★ 中場儲存：把目前 localStorage 的暫存推上 Firebase，但不結束評分流程
//   評審可隨時按此按鈕做雲端備份（如午休、休息時段）
async function midSaveJury(){
  if(ST.role==='admin'){showToast('管理員模式為唯讀','warn');return;}
  if(window._midSavingJury){return;}
  window._midSavingJury=true;

  flushAllComments(); // 把還在編輯中的評語先寫進 DB

  if(!navigator.onLine){
    showToast('目前離線，無法上傳。請連上網路後再試','err');
    window._midSavingJury=false;
    return;
  }
  if(!window._FB){
    showToast('系統未初始化，無法上傳','err');
    window._midSavingJury=false;
    return;
  }

  showSyncStatus('sync','中場儲存中...');
  try{
    await syncPendingToFirebase();
    const stillPending=JSON.parse(localStorage.getItem(PENDING_KEY)||'[]');
    // ★ 重新更新 session 時間戳（避免 72hr 過期）
    try{
      const roomId=ST.juryRoom?.id;
      if(roomId&&ST.juryId&&ST.juryName){
        localStorage.setItem('_jurySession_'+roomId,JSON.stringify({juryId:ST.juryId,name:ST.juryName,savedAt:Date.now()}));
      }
    }catch(e){}
    if(stillPending.length){
      showToast(`部分資料未上傳成功（${stillPending.length} 筆），下次儲存或送出時會再試`,'warn');
      showSyncStatus('pend',`${stillPending.length} 筆待上傳`);
    } else {
      showToast('✓ 中場儲存完成，可繼續評分','ok');
      showSyncStatus('ok','已儲存 ✓');
    }
  }catch(e){
    showToast('中場儲存失敗：'+(e.message||e),'err');
    showSyncStatus('pend','儲存失敗');
  }finally{
    setTimeout(()=>{window._midSavingJury=false;},2000);
  }
}
window.midSaveJury=midSaveJury;

async function submitJuryAll(){
  // ★ Bug6 修正：管理員唯讀，禁止送出
  if(ST.role==='admin'){showToast('管理員模式為唯讀，無法送出評分','warn');return;}
  // ★ 修正 #A2：真實等待 pending queue 同步完成
  flushAllComments();
  showSyncStatus('sync','正在送出...');
  // 防重複點擊
  if(window._submittingJury){return;}
  window._submittingJury=true;
  try{
    if(window._FB&&navigator.onLine){
      await syncPendingToFirebase();
      const stillPending=JSON.parse(localStorage.getItem(PENDING_KEY)||'[]');
      if(stillPending.length){
        showSyncStatus('pend',`${stillPending.length} 筆未同步，請保持連線後重試`);
        if(!confirm(`目前還有 ${stillPending.length} 筆評分等待上傳，是否仍要送出？\n（建議：點「取消」並等待網路恢復後再送出）`)){
          window._submittingJury=false;
          return;
        }
      }
    } else if(!navigator.onLine){
      const pending=JSON.parse(localStorage.getItem(PENDING_KEY)||'[]');
      if(!confirm(`目前離線，有 ${pending.length} 筆評分尚未上傳。\n離線送出後仍需等網路恢復才會同步至伺服器。確定送出？`)){
        window._submittingJury=false;
        return;
      }
    }
    document.getElementById('ty-title-el').textContent=DB.config.tyTitle||'感謝您的評分';
    document.getElementById('ty-text-el').textContent=DB.config.tyText||'';
    showSyncStatus('ok','全部已同步 ✓');
    openOverlay('ty-modal');
    // ★ Bug7：送出後重新讀取此考場的 juryScores，確保管理員介面立即看到最新成績
    const submitRoomId=ST.juryRoom?.id||DB.rooms[0]?.id||'';
    if(submitRoomId&&window._FB){
      try{
        const fresh=await window._FB._list('juryScores/'+submitRoomId+'/entries');
        if(fresh&&fresh.length){
          if(!DB.juryScores[submitRoomId])DB.juryScores[submitRoomId]={};
          fresh.forEach(d=>{const{id,...rest}=d;DB.juryScores[submitRoomId][id]=rest;});
          if(typeof renderResults==='function')renderResults();
          if(typeof renderAdminResults==='function')renderAdminResults();
        }
      }catch(e){console.warn('[Bug7] reload juryScores failed',e);}
    }

    // ★ 送出成功後清除 localStorage 中本評審的所有 jury_* 資料
    //   避免下次重新登入時舊資料被誤還原覆蓋掉 Firebase 上的最新版
    try{
      const myJurorId=ST.juryId;
      if(myJurorId){
        const keysToRemove=[];
        for(let i=0;i<localStorage.length;i++){
          const key=localStorage.key(i);
          if(!key||!key.startsWith('jury_'))continue;
          // 該 key 是否屬於本評審
          if(key.endsWith('_'+myJurorId))keysToRemove.push(key);
        }
        keysToRemove.forEach(k=>{
          try{localStorage.removeItem(k);}catch(e){}
        });
        // ★ 修正：pending queue 只移除自己的 key，不影響別人
        try{
          const p=JSON.parse(localStorage.getItem(PENDING_KEY)||'[]');
          const remaining=p.filter(k=>!k.endsWith('_'+myJurorId));
          if(remaining.length){
            localStorage.setItem(PENDING_KEY,JSON.stringify(remaining));
          }else{
            localStorage.removeItem(PENDING_KEY);
          }
        }catch(e){}
        // ★ 同時清掉本評審的 session（送出後不應再「沿用舊身分」）
        try{localStorage.removeItem('_jurySession_'+(ST.juryRoom?.id||''));}catch(e){}
        console.log('[jury submit] 已清除 '+keysToRemove.length+' 筆本機暫存資料 + session');
      }
    }catch(e){console.warn('[jury submit] 清除 localStorage 失敗',e);}
  }finally{
    setTimeout(()=>{window._submittingJury=false;},2000);
  }
}

// ════════════════════════════════════════════════
// SCORING ALGORITHM (per-item trimming)
// ════════════════════════════════════════════════
function getTrimRule(n){
  return DB.config.trimRules.find(r=>n>=r.minJ&&n<=r.maxJ)||{trimH:0,trimT:0};
}

function trimmedAvg(scores,field){
  // ★ #6 排除 * 標記的分數（評審選擇不評此項）
  const activeScores=scores.filter(s=>s[field]!=='*'&&s[field+'_skip']!==true);
  const vals=activeScores.map(s=>{
    // ★ 評分超過年級上限、尚待管理員審核時，暫以該年級上限計分
    if(s[field+'_pendingCap']!=null)return s[field+'_pendingCap'];
    return parseFloat(s[field])||0;
  });
  const n=vals.length;
  if(!n)return{avg:0,kept:[],removed:[],rule:{trimH:0,trimT:0},skipped:scores.length-n};
  const rule=getTrimRule(n);
  const sorted=[...vals].sort((a,b)=>a-b);
  const kept=sorted.slice(rule.trimT,rule.trimH?-rule.trimH:undefined);
  if(!kept.length)return{avg:0,kept,removed:[],rule,skipped:scores.length-n};
  return{avg:kept.reduce((s,v)=>s+v,0)/kept.length,kept,removed:sorted.filter(v=>!kept.includes(v)),rule,skipped:scores.length-n};
}

// ════════════════════════════════════════════════
// ★ 同一學生同修別在多個考場（例如主修考兩次）：成績單採「各考場成績的平均」
//   只計入「目前排程中確實有排這位學生，且已有評分」的考場；缺考的考場不計入平均（全部缺考才算缺考）
//   回傳 null 代表不是多考場情形，沿用原本單一考場的算法
// ════════════════════════════════════════════════
function _scheduledRoomIdsFor(studentId,type){
  return DB.rooms.filter(r=>_publishedRoomEntries(r.id).some(e=>e.studentId===studentId&&e.type===type)).map(r=>r.id);
}
function _multiRoomExam(studentId,type,ctx){
  const ek=studentId+'_'+type;
  const sched=_scheduledRoomIdsFor(studentId,type);
  if(sched.length<2)return null;
  const rooms=[];
  sched.forEach(rId=>{
    const jd=DB.juryScores?.[rId]?.[ek];if(!jd)return;
    const arr=_safeJurors(jd);if(!arr.length)return;
    const absent=arr.some(s=>s.absent);
    let result={finalScore:null,fieldAvgs:{}};
    if(!absent){try{result=calcFinal(arr.filter(s=>!s.absent),rId,{...(ctx||{}),studentId,type,roomId:rId})||result;}catch(e){}}
    rooms.push({roomId:rId,roomName:(DB.rooms.find(r=>r.id===rId)||{}).name||rId,absent,result,
      final:(result.finalScore===undefined?null:result.finalScore),jd});
  });
  if(rooms.length<2)return null;
  const nums=rooms.filter(r=>!r.absent&&r.final!==null&&!isNaN(r.final));
  const avg=nums.length?nums.reduce((a,r)=>a+r.final,0)/nums.length:null;
  const fieldAvgs={};const ids=new Set();
  nums.forEach(r=>Object.keys(r.result.fieldAvgs||{}).forEach(k=>ids.add(k)));
  ids.forEach(k=>{
    const v=nums.map(r=>r.result.fieldAvgs[k]).filter(x=>x!==null&&x!==undefined&&!isNaN(x));
    fieldAvgs[k]=v.length?v.reduce((a,b)=>a+b,0)/v.length:null;
  });
  return {rooms,avg,fieldAvgs,allAbsent:rooms.every(r=>r.absent),count:nums.length};
}
// 各考場評審評語（加上考場名稱）
function _multiRoomJuryComments(mr){
  const out=[];
  mr.rooms.forEach(r=>{
    const allIds=new Set();
    Object.values(DB.juryScores[r.roomId]||{}).forEach(ed=>Object.keys(ed||{}).forEach(k=>{if(!k.startsWith('_'))allIds.add(k);}));
    const order=[...allIds].sort();
    const local=Object.keys(r.jd).filter(k=>!k.startsWith('_'));
    const sorted=order.filter(id=>local.includes(id));local.forEach(id=>{if(!sorted.includes(id))sorted.push(id);});
    sorted.forEach((jid,ji)=>{const j=r.jd[jid];if(j&&!j.absent&&j.comment)out.push({idx:ji+1,name:j._jurorName||'',comment:j.comment,absent:false,room:r.roomName});});
  });
  return out;
}
function _multiRoomNoteText(mr,ded){
  const parts=mr.rooms.map(r=>r.roomName+' '+(r.absent?'缺考':(r.final!==null?r.final.toFixed(2):'尚無')));
  const avgTxt=mr.avg!==null?'平均 '+Math.max(0,mr.avg-((ded&&ded.amount)||0)).toFixed(2)+((ded&&ded.amount)?'（已扣違規分）':''):'無法計算';
  return '共 '+mr.rooms.length+' 個考場：'+parts.join('、')+' → '+avgTxt;
}

function calcFinal(scoreArr,roomId,entry){
  const active=scoreArr.filter(s=>!s.absent);
  if(!active.length)return{finalScore:0,fS:0,fA:0,fF:0,fieldAvgs:{},detail:{}};
  const fields=getRoomFields(roomId||'r1');
  const fieldRes={};

  // ★ 修正：對每個 entry 個別計算哪些欄被 skipRules 命中（autoSkip），
  //    被排除的欄不計分，其比重按「redistribution 設定」重分配給其他欄；
  //    若無設定 redistribution，則按其他欄各自的 pct 比例均攤。
  let finalScore=0;
  if(entry){
    // 計算各欄是否被 autoSkip（管理員設定的排除條件）
    const skipped=new Set(fields.filter(f=>isFieldSkipped(f,entry)).map(f=>f.id));
    // ★ 修正 Q2：即使管理員沒設排除條件，只要「全部評審」都把該欄打 *（不計分），
    //    也視為該欄被跳過，比重同樣按 redistribution 規則重分配給其他欄
    fields.forEach(f=>{
      if(skipped.has(f.id))return;
      const allStar=active.every(s=>s[f.id]==='*'||s[f.id+'_skip']===true);
      if(allStar)skipped.add(f.id);
    });
    const activeFields=fields.filter(f=>!skipped.has(f.id));
    const skippedFields=fields.filter(f=>skipped.has(f.id));

    // 計算各欄最終有效 pct（重分配後）
    const effectivePct={};
    activeFields.forEach(f=>effectivePct[f.id]=f.pct);

    // 處理 skipped 欄的 redistribution
    skippedFields.forEach(sf=>{
      const redist=sf.redistribution||[];
      if(redist.length){
        // 有明確的重分配設定：按設定把 sf.pct 分給指定欄
        const total=redist.reduce((s,r)=>s+(r.pct||0),0);
        redist.forEach(r=>{
          if(effectivePct[r.fieldId]!==undefined&&total>0){
            effectivePct[r.fieldId]+=(r.pct/total)*sf.pct;
          }
        });
      } else {
        // 無設定：按其他 active 欄的 pct 比例均攤
        const activePctSum=activeFields.reduce((s,f)=>s+(f.pct||0),0);
        if(activePctSum>0){
          activeFields.forEach(f=>{
            effectivePct[f.id]+=(f.pct/activePctSum)*sf.pct;
          });
        }
      }
    });

    // 計算最終分數
    fields.forEach(f=>{
      const res=trimmedAvg(active,f.id);
      fieldRes[f.id]=res;
      if(!skipped.has(f.id)){
        finalScore+=res.avg*((effectivePct[f.id]||0)/100);
      }
    });
  } else {
    // 無 entry 資訊時（舊相容模式）：直接用 pct 計算
    fields.forEach(f=>{
      const res=trimmedAvg(active,f.id);
      fieldRes[f.id]=res;
      finalScore+=res.avg*(f.pct/100);
    });
  }

  finalScore=Math.round(finalScore*100)/100;
  const fS=fieldRes['scale']?.avg??fieldRes[fields[0]?.id]?.avg??0;
  const fA=fieldRes['assigned']?.avg??fieldRes[fields[1]?.id]?.avg??0;
  const fF=fieldRes['free']?.avg??fieldRes[fields[2]?.id]?.avg??0;
  return{finalScore,fS,fA,fF,fieldAvgs:Object.fromEntries(fields.map(f=>[f.id,fieldRes[f.id]?.avg??0])),detail:fieldRes};
}

// ════════════════════════════════════════════════
// SCHEDULE
// ════════════════════════════════════════════════
function generateSchedule(){schApplySort();showToast('已自動生成出場順序 ✓','ok');}

// ── 排序狀態 ──
// instOrder: [{id,active}] / typeOrder: [{key,label,active}] / classOrder: [{cls,active}]
// ★ 每個考場有獨立狀態，用 _roomStates map 儲存
const _SCH_ROOM_STATES = {}; // {roomId: SCH_STATE_snapshot}

// ★ 考場的「考試樂器」規格：考場管理裡複選的樂器（room.allowedItems）。
//   - 有勾選樂器 → 以樂器為準（排程預設篩選、教師可報名考場都由它決定）
//   - 沒勾選但有舊的大項設定（allowedCats/cats）→ 沿用大項（相容舊資料）
//   - 兩者都沒有 → 視為「未設定」
function _roomExamSpec(room){
  const items=DB.instruments.items||[];
  const picked=((room&&room.allowedItems)||[]).filter(id=>items.some(i=>i.id===id));
  if(picked.length){
    return {cats:new Set(picked.map(id=>items.find(i=>i.id===id).cat)),insts:new Set(picked),byItem:true,empty:false};
  }
  const lc=room?(room.allowedCats||room.cats||[]):[];
  if(lc.length){
    return {cats:new Set(lc),insts:new Set(items.filter(i=>lc.includes(i.cat)).map(i=>i.id)),byItem:false,empty:false};
  }
  return {cats:new Set(),insts:new Set(),byItem:false,empty:true};
}

function _makeDefaultSchState(){
  return {
    roomId:'',
    catOrder:[],
    instOrder:[],
    typeOrder:[{key:'major',label:'主修',active:true},{key:'minor',label:'副修',active:true},{key:'elective',label:'選修',active:true}],
    classOrder:[],
    excludeRules:[],  // [{catId, type}] 排除這些「大項×修別」組合的學生
    seatDir:1,
    extraEntries:[],
    removedEntries:new Set(),
  };
}

let SCH_STATE=_makeDefaultSchState();

function _saveRoomState(roomId){
  const key=roomId||'__all__';
  _SCH_ROOM_STATES[key]={
    catOrder:SCH_STATE.catOrder.map(c=>({...c})),
    instOrder:SCH_STATE.instOrder.map(i=>({...i})),
    typeOrder:SCH_STATE.typeOrder.map(t=>({...t})),
    classOrder:SCH_STATE.classOrder.map(c=>({...c})),
    seatDir:SCH_STATE.seatDir,
    extraEntries:[...SCH_STATE.extraEntries],
    removedEntries:new Set(SCH_STATE.removedEntries),
    excludeRules:[...(SCH_STATE.excludeRules||[])],
    manualOrder:[...(SCH_STATE.manualOrder||[])],  // ★ 保留手動排序
  };
}
function _loadRoomState(roomId){
  const key=roomId||'__all__';
  const saved=_SCH_ROOM_STATES[key];
  if(saved){
    SCH_STATE.catOrder=saved.catOrder.map(c=>({...c}));
    SCH_STATE.instOrder=saved.instOrder.map(i=>({...i}));
    SCH_STATE.typeOrder=saved.typeOrder.map(t=>({...t}));
    SCH_STATE.classOrder=saved.classOrder.map(c=>({...c}));
    SCH_STATE.seatDir=saved.seatDir;
    SCH_STATE.extraEntries=[...saved.extraEntries];
    SCH_STATE.removedEntries=new Set(saved.removedEntries);
    SCH_STATE.excludeRules=[...(saved.excludeRules||[])];
    SCH_STATE.manualOrder=[...(saved.manualOrder||[])];  // ★ 還原手動排序
    return true;
  }
  // 新考場：清掉舊 manualOrder
  SCH_STATE.manualOrder=[];
  return false;
}

function schSelectRoom(roomId,btn){
  // 儲存目前考場的篩選狀態
  _saveRoomState(SCH_STATE.roomId);
  // 切換 roomId
  SCH_STATE.roomId=roomId;
  // 更新按鈕樣式
  document.querySelectorAll('#sch-room-tabs button').forEach(b=>{
    b.className='btn btn-s btn-sm';
  });
  if(btn){btn.className='btn btn-p btn-sm';}
  // 載入目標考場的篩選狀態（若有），否則重新初始化
  const hasState=_loadRoomState(roomId);
  if(!hasState){
    // 新考場，清空所有 order 讓 schInitSortUI 根據考場預設值重建
    SCH_STATE.catOrder=[];SCH_STATE.instOrder=[];SCH_STATE.classOrder=[];
    SCH_STATE.seatDir=1;
  } else {
    // 已有儲存狀態，但若考場 allowedCats 和已存的 catOrder 有衝突，不覆蓋（尊重使用者設定）
  }
  schInitSortUI();
  renderSchedule();
  // ★ 顯示考場時間資訊
  const _sd=document.getElementById('sch-room-info');
  const _st=document.getElementById('sch-room-info-text');
  if(_sd&&_st){
    if(roomId){
      const _r=DB.rooms.find(r=>r.id===roomId);
      if(_r){
        const dt=_fmtRoomDatetime(_r);
        const loc=_r.location?'📍 '+_r.location:'';
        const parts=[dt,loc].filter(Boolean);
        if(parts.length){_st.innerHTML='<strong>'+escHtml(_r.name)+'</strong>　'+parts.map(p=>escHtml(p)).join('　');_sd.style.display='block';}
        else _sd.style.display='none';
      } else _sd.style.display='none';
    } else {
      const lines=DB.rooms.map(r=>{const dt=_fmtRoomDatetime(r);return dt?('<strong>'+escHtml(r.name)+'</strong>　'+escHtml(dt)+(r.location?'　📍 '+escHtml(r.location):'')):'';}).filter(Boolean);
      if(lines.length){_st.innerHTML=lines.join('<br>');_sd.style.display='block';}
      else _sd.style.display='none';
    }
  }
}
window.schSelectRoom=schSelectRoom;

function schInitRoomTabs(){
  const el=document.getElementById('sch-room-tabs');if(!el)return;
  el.innerHTML='';
  const curId=SCH_STATE.roomId;
  const all=document.createElement('button');
  all.className='btn btn-sm '+(curId===''?'btn-p':'btn-s');
  all.textContent='全部考場';
  all.onclick=()=>schSelectRoom('',all);
  el.appendChild(all);
  DB.rooms.forEach(r=>{
    const btn=document.createElement('button');
    btn.className='btn btn-sm '+(curId===r.id?'btn-p':'btn-s');
    btn.textContent=r.name;
    btn.onclick=()=>schSelectRoom(r.id,btn);
    el.appendChild(btn);
  });
}

function schInitSortUI(){
  // ─── 決定此考場「預設應顯示」的 cats ───
  // 若選了特定考場，根據其 allowedCats/cats 判斷
  // 若為全部考場，全部 active
  const roomId=SCH_STATE.roomId;
  const curRoom=roomId?DB.rooms.find(r=>r.id===roomId):null;
  // allowedCats 作為「依考場重設」時的預設，不自動套用
  const _spec=curRoom?_roomExamSpec(curRoom):null; // ★ 以考場「考試樂器」為預設（沒有考場＝全部）

  const _defaultCatIds=DB.instruments.categories.slice().sort((a,b)=>a.order-b.order).map(c=>c.id);
  // ★ 保留使用者拖曳後的大項順序；新增的大項補在後面
  const _prevCatIds=SCH_STATE.catOrder.map(c=>c.id).filter(id=>_defaultCatIds.includes(id));
  const allCatIds=[..._prevCatIds,..._defaultCatIds.filter(id=>!_prevCatIds.includes(id))];
  const prevCatMap=Object.fromEntries(SCH_STATE.catOrder.map(c=>[c.id,c]));
  SCH_STATE.catOrder=allCatIds.map(cid=>{
    const cat=DB.instruments.categories.find(c=>c.id===cid);
    const prev=prevCatMap[cid];
    if(prev)return {id:cid,name:cat?.name||cid,active:prev.active};
    // 新考場：若有 allowedCats 就按它預設，無考場（全部）則全 active
    const defaultActive=_spec?_spec.cats.has(cid):true;
    return {id:cid,name:cat?.name||cid,active:defaultActive};
  });

  // instOrder — 全部樂器，依大項順序排列
  const _defaultInsts=DB.instruments.items.slice().sort((a,b)=>{
    const ci=allCatIds.indexOf(a.cat)-allCatIds.indexOf(b.cat);
    return ci!==0?ci:(a.order-b.order);
  });
  // ★ 保留使用者拖曳後的細項順序；新增的樂器補在後面
  const _prevInstIds=SCH_STATE.instOrder.map(i=>i.id).filter(id=>_defaultInsts.some(x=>x.id===id));
  const _instById=Object.fromEntries(_defaultInsts.map(i=>[i.id,i]));
  const allInsts=[..._prevInstIds.map(id=>_instById[id]),..._defaultInsts.filter(i=>!_prevInstIds.includes(i.id))];
  const prevInstMap=Object.fromEntries(SCH_STATE.instOrder.map(i=>[i.id,i]));
  SCH_STATE.instOrder=allInsts.map(i=>{
    const prev=prevInstMap[i.id];
    if(prev)return {id:i.id,name:i.name,active:prev.active};
    const ownCat=SCH_STATE.catOrder.find(c=>c.id===i.cat);
    const catActive=ownCat?ownCat.active:true;
    return {id:i.id,name:i.name,active:_spec?_spec.insts.has(i.id):catActive};
  });

  // 班級
  { // ★ 修正：原本只要順序和系統預設不同就整個重設，所以調整過的班級順序換考場/重新整理就消失。
    //   現在保留已設定的順序與勾選；只移除已刪除的班級、把新班級補在最後。
    const kept=(SCH_STATE.classOrder||[]).filter(c=>DB.classes.includes(c.cls));
    const have=new Set(kept.map(c=>c.cls));
    DB.classes.forEach(c=>{if(!have.has(c))kept.push({cls:c,active:true});});
    SCH_STATE.classOrder=kept;
  }
  renderSchCatUI();
  renderSchInstUI();
  renderSchTypeUI();
  renderSchClassUI();
  schRenderSeatBtns();
  renderSchExcludeUI();
}
window.schInitSortUI=schInitSortUI;

// ★ 排除規則 UI
function renderSchExcludeUI(){
  // 填入大項下拉
  const catSel=document.getElementById('sch-excl-cat');
  if(catSel){
    const prev=catSel.value;
    catSel.innerHTML='<option value="">全部大項</option>'+
      DB.instruments.categories.map(c=>`<option value="${c.id}">${c.name}</option>`).join('');
    catSel.value=prev;
  }
  // 填入班級下拉
  const clsSel=document.getElementById('sch-excl-cls');
  if(clsSel){
    const prev=clsSel.value;
    clsSel.innerHTML='<option value="">全部班級</option>'+
      DB.classes.map(c=>`<option value="${c}">${c}</option>`).join('');
    clsSel.value=prev;
  }
  // 顯示已加入的排除規則
  const listEl=document.getElementById('sch-excl-list');
  if(!listEl)return;
  const rules=SCH_STATE.excludeRules||[];
  if(!rules.length){
    listEl.innerHTML=`<span style="font-family:DM Mono,monospace;font-size:9px;color:var(--border)">尚無排除規則</span>`;
    return;
  }
  listEl.innerHTML='';
  rules.forEach((r,idx)=>{
    const catName=r.catId?DB.instruments.categories.find(c=>c.id===r.catId)?.name||r.catId:'全部大項';
    const typeName2={major:'主修',minor:'副修',elective:'選修'}[r.type]||'全部修別';
    const clsName=r.cls||'全部班級';
    const tag=document.createElement('div');
    tag.style.cssText="display:inline-flex;align-items:center;gap:5px;padding:4px 8px;background:#f8d7da;border:1px solid var(--rust);border-radius:20px;font-family:DM Mono,monospace;font-size:9px;color:var(--rust)";
    tag.innerHTML=`${catName} × ${typeName2} × ${clsName} <button onclick="schRemoveExcludeRule(${idx})" style="background:none;border:none;cursor:pointer;color:var(--rust);font-size:12px;padding:0;line-height:1;margin-left:2px">✕</button>`;
    listEl.appendChild(tag);
  });
}
window.renderSchExcludeUI=renderSchExcludeUI;

function schAddExcludeRule(){
  const catId=document.getElementById('sch-excl-cat')?.value||'';
  const type=document.getElementById('sch-excl-type')?.value||'';
  const cls=document.getElementById('sch-excl-cls')?.value||'';
  if(!catId&&!type&&!cls){showToast('請至少選擇一個條件','warn');return;}
  if(!SCH_STATE.excludeRules)SCH_STATE.excludeRules=[];
  const exists=SCH_STATE.excludeRules.some(r=>r.catId===catId&&r.type===type&&r.cls===cls);
  if(exists){showToast('此規則已存在','warn');return;}
  SCH_STATE.excludeRules.push({catId,type,cls});
  renderSchExcludeUI();
  renderSchedule();
  showToast('排除規則已加入','ok');
}
window.schAddExcludeRule=schAddExcludeRule;

function schRemoveExcludeRule(idx){
  if(!SCH_STATE.excludeRules)return;
  SCH_STATE.excludeRules.splice(idx,1);
  renderSchExcludeUI();
  renderSchedule();
}
window.schRemoveExcludeRule=schRemoveExcludeRule;

// ★ 勾選/取消/拖曳任何條件後，名單立即更新（不必再按「套用」；套用鈕仍可用來存檔提示）
function _schLive(){
  try{renderSchedule();}catch(e){console.warn('[schedule] 即時更新失敗',e);}
  _schAutoPersist();
}
// ★ 排程的「篩選／排序設定」變更後自動存到資料庫（只寫 scheduleState/main）。
//   不會更動學生、老師看到的已發布名單；那仍要按「儲存排程」。這樣調好的班級順序等設定，重新整理後才不會消失。
let _schPersistTimer=null;
function _schAutoPersist(){
  if(ST.role!=='admin')return;
  clearTimeout(_schPersistTimer);
  _schPersistTimer=setTimeout(()=>{
    try{
      _saveRoomState(SCH_STATE.roomId);
      const data={};
      Object.entries(_SCH_ROOM_STATES).forEach(([rid,st])=>{
        data[rid]={
          catOrder:st.catOrder||[],instOrder:st.instOrder||[],typeOrder:st.typeOrder||[],classOrder:st.classOrder||[],
          seatDir:st.seatDir||1,extraEntries:st.extraEntries||[],removedEntries:[...(st.removedEntries||[])],
          excludeRules:st.excludeRules||[],manualOrder:st.manualOrder||[],
        };
      });
      fbSet('scheduleState','main',{data:JSON.stringify(data)});
      try{localStorage.setItem('scheduleState',JSON.stringify(data));}catch(e){}
      showToast('排程設定已自動儲存 ✓（要讓學生/老師看到名單，請按「儲存排程」）','ok');
    }catch(e){console.warn('[schedule] 自動儲存失敗',e);}
  },1500);
}

function renderSchCatUI(){
  const el=document.getElementById('sch-cat-order');if(!el)return;
  el.innerHTML='';
  SCH_STATE.catOrder.forEach((c,idx)=>{
    const tag=document.createElement('div');
    tag.style.cssText=`display:inline-flex;align-items:center;gap:5px;padding:5px 12px;border:1px solid var(--border);border-radius:20px;cursor:grab;font-family:DM Mono,monospace;font-size:9px;transition:all .15s;background:${c.active?'var(--gold);color:var(--ink)':'var(--white)'}`;
    tag.draggable=true;tag.dataset.idx=idx;
    tag.innerHTML=c.name;
    tag.addEventListener('click',()=>{
      c.active=!c.active;
      // ★ 勾選大項時，該大項底下的細項預設全選（否則細項是灰的，名單依然空白）
      SCH_STATE.instOrder.forEach(i=>{ // 勾選：細項預設全選；取消：細項一併取消（避免殘留）
        if(DB.instruments.items.find(x=>x.id===i.id)?.cat===c.id)i.active=!!c.active;
      });
      tag.style.background=c.active?'var(--gold)':'var(--white)';tag.style.color=c.active?'var(--ink)':'';
      renderSchInstUI();
      _schLive();
    });
    tag.addEventListener('dragstart',e=>{e.dataTransfer.setData('text/plain','cat:'+idx);tag.style.opacity='.4';});
    tag.addEventListener('dragend',()=>{tag.style.opacity='1';});
    tag.addEventListener('dragover',e=>{e.preventDefault();});
    tag.addEventListener('drop',e=>{
      e.preventDefault();const data=e.dataTransfer.getData('text/plain');
      if(!data.startsWith('cat:'))return;
      const fromIdx=+data.split(':')[1];const toIdx=idx;
      if(fromIdx===toIdx)return;
      const moved=SCH_STATE.catOrder.splice(fromIdx,1)[0];
      SCH_STATE.catOrder.splice(toIdx,0,moved);renderSchCatUI();renderSchInstUI();_schLive();
    });
    el.appendChild(tag);
  });
}
window.renderSchCatUI=renderSchCatUI;

function renderSchInstUI(){
  // 細項樂器 chips
  const el=document.getElementById('sch-inst-order');if(!el)return;
  el.innerHTML='';
  // 依照 catOrder 分組顯示（只顯示已勾選的大項）
  SCH_STATE.catOrder.forEach(cat=>{
    if(!cat.active)return; // ★ 未勾選的大項，不顯示其樂器
    const insts=SCH_STATE.instOrder.filter(i=>DB.instruments.items.find(x=>x.id===i.id)?.cat===cat.id);
    if(!insts.length)return;
    // 大項分隔標題
    const header=document.createElement('div');
    header.style.cssText='width:100%;font-family:\'DM Mono\',monospace;font-size:8px;color:var(--muted);letter-spacing:1px;margin-bottom:4px;margin-top:6px;padding-bottom:2px;border-bottom:1px solid var(--cream)';
    header.textContent=cat.name;
    el.appendChild(header);
    insts.forEach(inst=>{
      const idx=SCH_STATE.instOrder.indexOf(inst);
      const tag=document.createElement('div');
      tag.style.cssText=`display:inline-flex;align-items:center;gap:5px;padding:4px 10px;border:1px solid var(--border);border-radius:20px;cursor:grab;font-family:DM Mono,monospace;font-size:9px;transition:all .15s;background:${inst.active?'var(--ink);color:var(--gold)':'var(--white)'}`;
      tag.draggable=true;tag.dataset.idx=idx;
      tag.innerHTML=inst.name;
      tag.addEventListener('click',()=>{
        inst.active=!inst.active;
        tag.style.background=inst.active?'var(--ink)':'var(--white)';
        tag.style.color=inst.active?'var(--gold)':'';
        _schLive();
      });
      tag.addEventListener('dragstart',e=>{e.dataTransfer.setData('text/plain','inst:'+idx);tag.style.opacity='.4';});
      tag.addEventListener('dragend',()=>{tag.style.opacity='1';});
      tag.addEventListener('dragover',e=>{e.preventDefault();});
      tag.addEventListener('drop',e=>{
        e.preventDefault();const data=e.dataTransfer.getData('text/plain');
        if(!data.startsWith('inst:'))return;
        const fromIdx=+data.split(':')[1];const toIdx=idx;
        if(fromIdx===toIdx)return;
        const moved=SCH_STATE.instOrder.splice(fromIdx,1)[0];
        SCH_STATE.instOrder.splice(toIdx,0,moved);renderSchInstUI();_schLive();
      });
      el.appendChild(tag);
    });
  });
}
function renderSchTypeUI(){
  const el=document.getElementById('sch-type-order');if(!el)return;
  el.innerHTML='';
  SCH_STATE.typeOrder.forEach((t,idx)=>{
    const tag=document.createElement('div');
    tag.style.cssText=`display:inline-flex;align-items:center;gap:5px;padding:4px 10px;border:1px solid var(--border);border-radius:20px;cursor:grab;font-family:DM Mono,monospace;font-size:9px;transition:all .15s;background:${t.active?'var(--steel);color:#fff':'var(--white)'}`;
    tag.draggable=true;tag.dataset.idx=idx;
    tag.innerHTML=t.label;
    tag.addEventListener('click',()=>{t.active=!t.active;tag.style.background=t.active?'var(--steel)':'var(--white)';tag.style.color=t.active?'#fff':'';_schLive();});
    tag.addEventListener('dragstart',e=>{e.dataTransfer.setData('text/plain','type:'+idx);tag.style.opacity='.4';});
    tag.addEventListener('dragend',()=>{tag.style.opacity='1';});
    tag.addEventListener('dragover',e=>{e.preventDefault();});
    tag.addEventListener('drop',e=>{
      e.preventDefault();const data=e.dataTransfer.getData('text/plain');
      if(!data.startsWith('type:'))return;
      const fromIdx=+data.split(':')[1];const toIdx=idx;
      if(fromIdx===toIdx)return;
      const moved=SCH_STATE.typeOrder.splice(fromIdx,1)[0];
      SCH_STATE.typeOrder.splice(toIdx,0,moved);renderSchTypeUI();_schLive();
    });
    el.appendChild(tag);
  });
}

function renderSchClassUI(){
  const el=document.getElementById('sch-class-order');if(!el)return;
  el.innerHTML='';
  SCH_STATE.classOrder.forEach((c,idx)=>{
    const tag=document.createElement('div');
    tag.style.cssText=`display:inline-flex;align-items:center;gap:5px;padding:4px 10px;border:1px solid var(--border);border-radius:20px;cursor:grab;font-family:DM Mono,monospace;font-size:9px;transition:all .15s;background:${c.active?'var(--sage);color:#fff':'var(--white)'}`;
    tag.draggable=true;tag.dataset.idx=idx;
    tag.innerHTML=c.cls;
    tag.addEventListener('click',()=>{c.active=!c.active;tag.style.background=c.active?'var(--sage)':'var(--white)';tag.style.color=c.active?'#fff':'';_schLive();});
    tag.addEventListener('dragstart',e=>{e.dataTransfer.setData('text/plain','cls:'+idx);tag.style.opacity='.4';});
    tag.addEventListener('dragend',()=>{tag.style.opacity='1';});
    tag.addEventListener('dragover',e=>{e.preventDefault();});
    tag.addEventListener('drop',e=>{
      e.preventDefault();const data=e.dataTransfer.getData('text/plain');
      if(!data.startsWith('cls:'))return;
      const fromIdx=+data.split(':')[1];const toIdx=idx;
      if(fromIdx===toIdx)return;
      const moved=SCH_STATE.classOrder.splice(fromIdx,1)[0];
      SCH_STATE.classOrder.splice(toIdx,0,moved);renderSchClassUI();_schLive();
    });
    el.appendChild(tag);
  });
}

function schRenderSeatBtns(){
  const a=document.getElementById('sch-seat-asc');const d=document.getElementById('sch-seat-desc');
  if(a){a.className='btn btn-sm '+(SCH_STATE.seatDir===1?'btn-p':'btn-s');}
  if(d){d.className='btn btn-sm '+(SCH_STATE.seatDir===-1?'btn-p':'btn-s');}
}
function schSeatDir(dir){SCH_STATE.seatDir=dir;schRenderSeatBtns();_schLive();}
window.schSeatDir=schSeatDir;

function schApplySort(){
  _saveRoomState(SCH_STATE.roomId); // ★ 套用時儲存此考場狀態
  renderSchedule();showToast('排序已套用 ✓','ok');
  _schAutoPersist();
}
window.schApplySort=schApplySort;

function renderSchedule(){
  const container=document.getElementById('sch-list');if(!container)return;
  const roomId=SCH_STATE.roomId;
  if(!roomId){
    container.innerHTML='<p style="color:var(--muted);font-family:\'DM Mono\',monospace;font-size:11px;padding:14px">請先選擇考場</p>';
    return;
  }

  // ★ 統一資料源：直接呼叫 _buildFilteredEntries 並做跨考場去重
  //    這樣排程頁、snapshot、評審頁三者順序完全一致
  const allCandidates=_collectAllRoomCandidates();

  // 跨考場去重：每個 (studentId, type) 只保留一個考場
  const assignment={}; // 'studentId_type' -> roomId
  // 第一輪：_forceInclude 優先佔位
  DB.rooms.forEach(room=>{
    (allCandidates[room.id]||[]).forEach(e=>{
      if(!e._forceInclude)return;
      const key=e.studentId+'_'+e.type;
      if(!assignment[key])assignment[key]=room.id;
    });
  });
  // 第二輪：自動篩選依考場順序取第一個
  DB.rooms.forEach(room=>{
    (allCandidates[room.id]||[]).forEach(e=>{
      const key=e.studentId+'_'+e.type;
      if(!assignment[key])assignment[key]=room.id;
    });
  });

  // 取出當前考場的 entries（依該考場 _buildFilteredEntries 已算好的順序）
  const entries=(allCandidates[roomId]||[]).filter(e=>{
    const key=e.studentId+'_'+e.type;
    return _keepInRoom(e,roomId,assignment,allCandidates);
  });

  // ★ entries 已由 _buildFilteredEntries 處理完所有篩選/排序/合併邏輯，直接使用
  entries.forEach((e,i)=>e._displayOrder=i+1);
  const titleEl=document.getElementById('sch-list-title');
  const countEl=document.getElementById('sch-count');
  const rName=roomId?DB.rooms.find(r=>r.id===roomId)?.name||'':'全部考場';
  if(titleEl)titleEl.textContent=`出場順序 — ${rName}（共 ${entries.length} 筆，可拖曳調整）`;
  if(countEl)countEl.textContent='';
  container.innerHTML='';
  const _asg=assignment; // 供下方提示使用
  // ★ 找出「樂器資料無法對應」的學生，避免默默消失
  const _unmapped=getScheduleEntries().filter(e=>!e.catId);
  const _warn=_unmapped.length?`<div style="margin:8px 0;padding:8px 12px;background:#fff3cd;border-left:3px solid var(--gold);font-size:12px;line-height:1.7">⚠ 有 ${_unmapped.length} 筆學生的樂器無法對應到樂器清單，所以不會出現在任何考場：${_unmapped.slice(0,8).map(e=>e.name+'('+e.instName+')').join('、')}${_unmapped.length>8?'…':''}。請到學生資料或樂器設定修正。</div>`:'';
  // ★ 符合條件但被其他考場佔走的名單：明確告知並提供一鍵處理
  let _takenBanner='';
  {
    const _tk=_takenByOtherRooms(roomId,allCandidates,_asg);
    if(_tk.length){
      const byOwner={};
      _tk.forEach(t=>{const n=DB.rooms.find(r=>r.id===t.owner)?.name||'其他考場';byOwner[n]=(byOwner[n]||0)+1;});
      const txt=Object.entries(byOwner).map(([n,c])=>escHtml(n)+' '+c+' 筆').join('、');
      _takenBanner=`<div style="margin:8px 0;padding:10px 12px;background:#e8f1fb;border-left:3px solid var(--steel);font-size:12px;line-height:1.8">
        ℹ 本考場條件符合的有 <strong>${_tk.length}</strong> 筆，但已排在：${txt}（同一學生同修別預設只排在一個考場）。<br>
        <button class="btn btn-o btn-xs" onclick="schClaimTaken(false)">改排到本考場（從原考場移出）</button>
        <button class="btn btn-o btn-xs" onclick="schClaimTaken(true)">本考場也要，原考場保留（特例）</button></div>`;
    }
  }
  if(!entries.length){
    const noCat=!SCH_STATE.catOrder.some(c=>c.active);
    container.innerHTML=_warn+_takenBanner+'<p style="color:var(--muted);font-family:\'DM Mono\',monospace;font-size:11px;padding:14px">'+(noCat?'尚未勾選大項：請在上方「大項」點選要出現在此考場的樂器大項，再按「套用」。':(_takenBanner?'':'無符合條件的資料'))+'</p>';
    return;
  }
  if(_warn||_takenBanner)container.insertAdjacentHTML('afterbegin',_warn+_takenBanner);
  entries.forEach((e,i)=>{
    const entryKey=e.studentId+'_'+e.type;
    const dq=DB.disqualified[entryKey];
    const isExtra=!!e._extra;
    const div=document.createElement('div');div.className='exam-item'+(dq?' jst-row-a':'')+(isExtra?' ':'')+'';div.draggable=true;
    if(isExtra)div.style.cssText='border-left:3px solid var(--steel)';
    div.innerHTML=`<div class="dh">⠿</div>
      <div class="ei-num" style="${dq?'color:var(--red)':''}">${String(e._displayOrder).padStart(2,'0')}</div>
      <div class="ei-info" style="flex:1">
        <div class="ei-name">${e.name} <span style="font-size:12px;font-weight:400;color:var(--muted)">${e.class}·座${e.seat}</span>${dq?`<span class="badge b-absent" style="margin-left:6px">⛔ 扣考</span>`:''} ${isExtra?'<span style="font-family:\'DM Mono\',monospace;font-size:8px;color:var(--steel);margin-left:4px">手動加入</span>':''}</div>
        <div class="ei-detail">${e.instName}·${typeName(e.type)}·${e.roomName}${e.roomLocation?' 📍'+e.roomLocation:''}</div>
        ${dq?`<div style="font-family:DM Mono,monospace;font-size:9px;color:var(--red);margin-top:2px">原因：${dq.reason}${dq.note?' ／ '+dq.note:''}</div>`:''}
        <div class="ei-rep">${escHtml([(e.ac||e.at)?'指定：'+(e.ac||'')+(e.at?' — '+e.at:''):'',(e.fc||e.ft)?'自選：'+(e.fc||'')+(e.ft?' — '+e.ft:''):'',..._entryExtras(e).map(x=>_extraLabel(x)+'：'+(x.composer||'')+(x.title?' — '+x.title:''))].filter(Boolean).join('\n'))}</div>
      </div>
      ${typeBadge(e.type)}
      <div class="bg" style="margin-left:8px;flex-shrink:0">
        <button class="btn ${dq?'btn-s':'btn-o'} btn-xs" onclick="openDisqModal('${e.studentId}','${e.type}','${e.name}','${e.instName}')">${dq?'修改扣考':'設扣考'}</button>
        ${dq?`<button class="btn btn-s btn-xs" onclick="removeDisq('${entryKey}')">取消扣考</button>`:''}
        <button class="btn btn-d btn-xs" onclick="schRemoveEntry('${entryKey}')" title="從本排程移除">✕ 移除</button>
      </div>`;
    setupDrag(div,container);container.appendChild(div);
  });
}

// ★ 共用：算出每個 (學生×修別) 預設歸屬哪個考場（手動指派優先，其次考場順序）
function _computeAssignment(allCandidates){
  const assignment={};
  DB.rooms.forEach(room=>{(allCandidates[room.id]||[]).forEach(e=>{
    if(!e._forceInclude)return;
    const k=e.studentId+'_'+e.type;if(!assignment[k])assignment[k]=room.id;});});
  DB.rooms.forEach(room=>{(allCandidates[room.id]||[]).forEach(e=>{
    const k=e.studentId+'_'+e.type;if(!assignment[k])assignment[k]=room.id;});});
  return assignment;
}
// ★ 目前考場「符合條件、但被其他考場佔走」的筆數（同修別預設只在一個考場），避免靜悄悄變空白
function _takenByOtherRooms(roomId,allCandidates,assignment){
  const taken=[];
  (allCandidates[roomId]||[]).forEach(e=>{
    if(_keepInRoom(e,roomId,assignment,allCandidates))return;
    taken.push({e,owner:assignment[e.studentId+'_'+e.type]||''});
  });
  return taken;
}
// ★ 認領：把「被別的考場佔走」的人改排到本考場；keepBoth=true 則原考場也保留（特例，同時出現在兩個考場）
function schClaimTaken(keepBoth){
  const roomId=SCH_STATE.roomId;if(!roomId)return;
  const allC=_collectAllRoomCandidates();
  const asg=_computeAssignment(allC);
  const taken=_takenByOtherRooms(roomId,allC,asg);
  if(!taken.length){showToast('沒有需要認領的名單','warn');return;}
  taken.forEach(({e,owner})=>{
    SCH_STATE.removedEntries.delete(e.studentId+'_'+e.type);
    if(!SCH_STATE.extraEntries.some(x=>x.studentId===e.studentId&&x.type===e.type))
      SCH_STATE.extraEntries.push({studentId:e.studentId,type:e.type,roomId});
    if(keepBoth&&owner&&owner!==roomId){
      const oroom=DB.rooms.find(r=>r.id===owner);
      if(oroom){
        if(!_SCH_ROOM_STATES[owner])_SCH_ROOM_STATES[owner]=_roomDefaultState(oroom);
        const os=_SCH_ROOM_STATES[owner];
        if(!(os.extraEntries||[]).some(x=>x.studentId===e.studentId&&x.type===e.type))
          (os.extraEntries=os.extraEntries||[]).push({studentId:e.studentId,type:e.type,roomId:owner});
      }
    }
  });
  _saveRoomState(roomId);
  renderSchedule();
  showToast((keepBoth?'已加入本考場，原考場也保留 ':'已改排到本考場 ')+taken.length+' 筆，記得按「儲存排程」✓','ok');
}
window.schClaimTaken=schClaimTaken;

function schResetFilters(){
  SCH_STATE.catOrder.forEach(c=>c.active=true);
  SCH_STATE.instOrder.forEach(i=>i.active=true);
  SCH_STATE.typeOrder.forEach(t=>t.active=true);
  SCH_STATE.classOrder.forEach(c=>c.active=true);
  SCH_STATE.seatDir=1;
  SCH_STATE.excludeRules=[];
  renderSchCatUI();renderSchInstUI();renderSchTypeUI();renderSchClassUI();schRenderSeatBtns();
  renderSchedule();
  _saveRoomState(SCH_STATE.roomId); // ★ 重設後也儲存
  showToast('篩選已重設','ok');
}
window.schResetFilters=schResetFilters;

// ★ 依目前考場的 allowedCats 強制重設篩選（清空已儲存狀態再重建）
function schResetToRoomDefaults(){
  const roomId=SCH_STATE.roomId;
  delete _SCH_ROOM_STATES[roomId];  // 清掉儲存的狀態
  SCH_STATE.catOrder=[];SCH_STATE.instOrder=[];SCH_STATE.classOrder=[];
  SCH_STATE.seatDir=1;
  schInitSortUI();renderSchedule();
  showToast('已依考場設定重設篩選','ok');
}
window.schResetToRoomDefaults=schResetToRoomDefaults;

// ★ 儲存排程（所有考場的篩選/排序狀態 + removed/extra entries）
function schSaveSchedule(){
  // ★ 修正 #E1：先檢查伺服器版本，防止多管理員同時編輯互相覆蓋
  if(window._schSaving){showToast('儲存中，請稍候...','warn');return;}
  window._schSaving=true;
  const _doSave=()=>{
    _saveRoomState(SCH_STATE.roomId);
    const data={};
    Object.entries(_SCH_ROOM_STATES).forEach(([roomId,st])=>{
      data[roomId]={
        catOrder:st.catOrder,instOrder:st.instOrder,
        typeOrder:st.typeOrder,classOrder:st.classOrder,
        seatDir:st.seatDir,
        extraEntries:st.extraEntries,
        removedEntries:[...st.removedEntries],
        excludeRules:st.excludeRules||[],
        manualOrder:st.manualOrder||[],  // ★ 新增：拖曳手動排序
      };
    });
    const curId=SCH_STATE.roomId;
    if(curId){
      data[curId]={
        catOrder:SCH_STATE.catOrder.map(c=>({...c})),
        instOrder:SCH_STATE.instOrder.map(i=>({...i})),
        typeOrder:SCH_STATE.typeOrder.map(t=>({...t})),
        classOrder:SCH_STATE.classOrder.map(c=>({...c})),
        seatDir:SCH_STATE.seatDir,
        extraEntries:[...SCH_STATE.extraEntries],
        removedEntries:[...SCH_STATE.removedEntries],
        excludeRules:[...(SCH_STATE.excludeRules||[])],
        manualOrder:[...(SCH_STATE.manualOrder||[])],  // ★ 新增：當前考場的手動排序
      };
    }
    const snapshot={};
    // ★ 收集每個考場的 candidate entries（已含 manualOrder 排序）
    const allCandidates=_collectAllRoomCandidates(); // {roomId: entries[]}

    // ★ 修正：去重邏輯——「同一學生同修別跨多考場」只保留一個
    //   優先順序：(1) 該考場有 _forceInclude 標記的優先（手動指派）
    //            (2) 否則依 DB.rooms 順序取第一個出現的考場
    //   ★ 重要：保留每個考場內 _buildFilteredEntries 已算好的「行內順序」（含 manualOrder）
    
    // Step 1：先掃描所有考場，建立「每個 (studentId,type) 應分配給哪個考場」的決策表
    const assignment={}; // 'studentId_type' -> roomId
    // 第一輪：_forceInclude 優先佔位
    DB.rooms.forEach(room=>{
      (allCandidates[room.id]||[]).forEach(e=>{
        if(!e._forceInclude)return;
        const key=e.studentId+'_'+e.type;
        if(!assignment[key])assignment[key]=room.id;
      });
    });
    // 第二輪：自動篩選依考場順序取第一個
    DB.rooms.forEach(room=>{
      (allCandidates[room.id]||[]).forEach(e=>{
        const key=e.studentId+'_'+e.type;
        if(!assignment[key])assignment[key]=room.id;
      });
    });
    
    // Step 2：依各考場原順序產生 snapshot（順序完全等同 _buildFilteredEntries 的回傳順序）
    DB.rooms.forEach(room=>{
      const candidates=allCandidates[room.id]||[];
      // 在該考場的原順序中，過濾出「分配給這個考場」的學生
      const filtered=candidates.filter(e=>{
        const key=e.studentId+'_'+e.type;
        return _keepInRoom(e,room.id,assignment,allCandidates);
      });
      if(filtered.length){
        snapshot[room.id]=filtered;
      }
    });
    // 確保每個考場都有（即使空）
    DB.rooms.forEach(room=>{
      if(!snapshot[room.id])snapshot[room.id]=[];
    });
    // 排序與重新編號：每個考場內依原本 entries 的順序
    Object.keys(snapshot).forEach(roomId=>{
      snapshot[roomId]=snapshot[roomId].map((e,idx)=>({
        entryKey:e.studentId+'_'+e.type,
        studentId:e.studentId,name:e.name,class:e.class,seat:e.seat,
        instId:e.instId,instName:e.instName,catId:e.catId,
        type:e.type,order:idx+1,
        ac:e.ac,at:e.at,fc:e.fc,ft:e.ft,extra:e.extra||[],
        roomId:roomId,
        roomName:DB.rooms.find(r=>r.id===roomId)?.name||'—',
        roomLocation:DB.rooms.find(r=>r.id===roomId)?.location||'',
        // ★ 關鍵修正：保留強制加入標記，否則重新整理後手動指派失效
        ...(e._forceInclude?{_forceInclude:true}:{}),
        ...(e._extra?{_extra:true}:{}),
      }));
    });
    DB.savedScheduleSnapshot=snapshot;

    // ★ 修正 #E3：空排程警告
    const totalEntries=Object.values(snapshot).reduce((s,arr)=>s+(arr?.length||0),0);
    if(totalEntries===0){
      if(!confirm('目前排程沒有任何學生（可能尚未填曲目或被排除規則過濾）。確定要儲存空排程？')){
        window._schSaving=false;return;
      }
    }

    // 寫入版本號
    const newVer=(DB.savedScheduleSnapshot._ver||0)+1;
    fbSet('scheduleState','main',{data:JSON.stringify(data),_ver:newVer});
    Object.entries(snapshot).forEach(([roomId,entries])=>{
      fbSet('scheduleSnapshots',roomId,{entries:entries||[],_savedAt:new Date().toISOString(),_ver:newVer});
    });
    try{
      const snapStr=JSON.stringify(snapshot);
      if(snapStr.length<800000)fbSet('scheduleState','snapshot',{data:snapStr,_ver:newVer});
    }catch(e){}
    try{
      localStorage.setItem('scheduleState',JSON.stringify(data));
      localStorage.setItem('scheduleSnapshot',JSON.stringify(snapshot));
    }catch(e){}
    renderAdminStudents();
    renderStuSchedule();
    showToast('排程已儲存 ✓（學生考場分配已同步）','ok');
    window._schSaving=false;
  };

  // 先讀取伺服器版本比對
  if(window._FB){
    fbLoad('scheduleState',docs=>{
      const cur=docs.find(d=>d.id==='main');
      const curVer=cur?._ver||0;
      const myVer=DB.savedScheduleSnapshot?._ver||0;
      if(curVer>myVer&&myVer>0){
        if(!confirm(`偵測到其他管理員已修改排程（伺服器版本 ${curVer} > 你的版本 ${myVer}）\n\n你存檔會覆蓋對方的修改。\n\n確定繼續？\n（建議：先重新整理頁面看最新版本，再決定是否覆蓋）`)){
          window._schSaving=false;return;
        }
      }
      _doSave();
    });
  } else {
    _doSave();
  }
}

// ★ 依目前 SCH_STATE 篩選/排序，回傳此考場的 entry 陣列（不修改 DOM）
// ★ 修正：計算「所有考場」的候選名單。
//   舊版問題：沒存過篩選狀態的考場會沿用上一個考場殘留的篩選（甚至完全不篩），
//   又因為去重時「排在前面的考場先搶」，導致你設定好的考場名單被前面未設定的考場搶光 → 名單空白。
//   新版：沒存過狀態的考場，改用該考場的 allowedCats 當預設；若連 allowedCats 都沒設定，視為「未設定」→ 不參與搶名單。
// ★ 考場的考試樂器改了：同步該考場排程的大項／細項勾選（其餘條件如修別、班級、手動名單不動）
function _syncRoomStateToExam(room){
  const spec=_roomExamSpec(room);
  const apply=st=>{
    (st.catOrder||[]).forEach(c=>{c.active=spec.cats.has(c.id);});
    (st.instOrder||[]).forEach(i=>{i.active=spec.insts.has(i.id);});
  };
  if(_SCH_ROOM_STATES[room.id])apply(_SCH_ROOM_STATES[room.id]);
  if(SCH_STATE.roomId===room.id){
    apply(SCH_STATE);
    try{renderSchCatUI();renderSchInstUI();renderSchedule();}catch(e){}
  }
}
function _roomDefaultState(room){
  const spec=_roomExamSpec(room);
  const cats=(DB.instruments.categories||[]).slice().sort((a,b)=>(a.order??99)-(b.order??99));
  const allCatIds=cats.map(c=>c.id);
  const insts=(DB.instruments.items||[]).slice().sort((a,b)=>{
    const ci=allCatIds.indexOf(a.cat)-allCatIds.indexOf(b.cat);
    return ci!==0?ci:((a.order??0)-(b.order??0));
  });
  return {
    catOrder:cats.map(c=>({id:c.id,name:c.name,active:spec.cats.has(c.id)})),
    instOrder:insts.map(i=>({id:i.id,name:i.name,active:spec.insts.has(i.id)})),
    typeOrder:[{key:'major',label:'主修',active:true},{key:'minor',label:'副修',active:true},{key:'elective',label:'選修',active:true}],
    classOrder:(DB.classes||[]).map(c=>({cls:c,active:true})),
    seatDir:1,extraEntries:[],removedEntries:new Set(),excludeRules:[],manualOrder:[],
  };
}
function _collectAllRoomCandidates(){
  const origRoomId=SCH_STATE.roomId;
  _saveRoomState(origRoomId);
  // ★ 重要：先記住 SCH_STATE 目前的「物件參照」。畫面上每個勾選晶片的 click 事件，
  //   都綁在這些物件上；若計算完後把它們換成複製品，畫面上的勾選就改不到真正的狀態
  //   （表現為：勾了大項細項沒出現、勾了條件名單沒變、排序設定無效）。
  const keep={
    catOrder:SCH_STATE.catOrder,instOrder:SCH_STATE.instOrder,typeOrder:SCH_STATE.typeOrder,
    classOrder:SCH_STATE.classOrder,seatDir:SCH_STATE.seatDir,extraEntries:SCH_STATE.extraEntries,
    removedEntries:SCH_STATE.removedEntries,excludeRules:SCH_STATE.excludeRules,manualOrder:SCH_STATE.manualOrder,
  };
  const out={};
  try{
    DB.rooms.forEach(room=>{
      if(room.id===origRoomId){ // 目前考場：還原畫面上的即時狀態再計算（前面的考場迴圈可能已改動 SCH_STATE）
        Object.assign(SCH_STATE,keep);
        SCH_STATE.roomId=origRoomId;
        out[room.id]=_buildFilteredEntries(room.id);
        return;
      }
      const hadSaved=!!_SCH_ROOM_STATES[room.id];
      if(!hadSaved){
        if(_roomExamSpec(room).empty){out[room.id]=[];return;} // 完全未設定的考場：不參與
        _SCH_ROOM_STATES[room.id]=_roomDefaultState(room); // 暫時使用，不寫入永久狀態
      }
      SCH_STATE.roomId=room.id;
      _loadRoomState(room.id);
      out[room.id]=_buildFilteredEntries(room.id);
      if(!hadSaved)delete _SCH_ROOM_STATES[room.id];
    });
  } finally {
    Object.assign(SCH_STATE,keep);
    SCH_STATE.roomId=origRoomId;
  }
  return out;
}

// ★ 預設：同一學生同修別只出現在一個考場（自動比對取考場順序第一個）。
//   例外：手動指派（強制加入）的考場一律保留，可同時出現在多個考場；
//   有手動指派的修別，不再被自動比對放進其他考場（維持「手動指派優先」）。
const _forcedKeyCache=new WeakMap();
function _keepInRoom(e,roomId,assignment,allCandidates){
  if(e._forceInclude)return true;
  let forced=_forcedKeyCache.get(allCandidates);
  if(!forced){
    forced=new Set();
    Object.values(allCandidates).forEach(arr=>(arr||[]).forEach(x=>{if(x._forceInclude)forced.add(x.studentId+'_'+x.type);}));
    _forcedKeyCache.set(allCandidates,forced);
  }
  const key=e.studentId+'_'+e.type;
  if(forced.has(key))return false;
  return assignment[key]===roomId;
}

function _buildFilteredEntries(roomId){
  let entries=getScheduleEntries();
  // ★ 修正：依 roomId 取對應考場的 state（不再只看當前 SCH_STATE）
  const isCurRoom=(SCH_STATE.roomId===roomId);
  const targetState=isCurRoom?SCH_STATE:(_SCH_ROOM_STATES[roomId]||{});
  const targetExtra=targetState.extraEntries||[];
  const targetRemovedRaw=targetState.removedEntries;
  const targetRemoved=targetRemovedRaw instanceof Set?targetRemovedRaw:new Set(Array.isArray(targetRemovedRaw)?targetRemovedRaw:[]);

  entries=entries.filter(e=>!targetRemoved.has(e.studentId+'_'+e.type));
  // ★ 把 entry 的 roomId 都改寫為目標 roomId
  { const _rm=DB.rooms.find(r=>r.id===roomId);
    entries.forEach(e=>{e.roomId=roomId;e.roomName=_rm?.name||e.roomName;e.roomLocation=_rm?.location||'';}); }

  // ★ 修正核心：建立「強制加入」的索引（含手動指派的學生）
  //    若 entry 在 targetExtra 中，標記 _forceInclude=true，後續篩選會 bypass
  const forceKeys=new Set(targetExtra.map(ex=>ex.studentId+'_'+ex.type));
  entries.forEach(e=>{
    if(forceKeys.has(e.studentId+'_'+e.type)){
      e._forceInclude=true;
      e._extra=true;
    }
  });
  // 若 targetExtra 的學生不在 entries 裡（沒有相關修別資料）才 push 新 entry
  targetExtra.forEach(ex=>{
    const key=ex.studentId+'_'+ex.type;
    if(targetRemoved.has(key))return;
    const alreadyIn=entries.some(e=>e.studentId===ex.studentId&&e.type===ex.type);
    if(alreadyIn)return; // 已在 entries 且已標記 _forceInclude
    const stu=DB.users.find(u=>u.id===ex.studentId);if(!stu)return;
    const inst=stu[ex.type]?DB.instruments.items.find(i=>i.id===stu[ex.type]):null;
    const cat=inst?DB.instruments.categories.find(c=>c.id===inst.cat):null;
    const room=DB.rooms.find(r=>r.id===ex.roomId)||DB.rooms.find(r=>r.id===roomId)||_findRoomForCat(inst?.cat)||DB.rooms[0];
    const acKey=ex.type==='elective'?'elec_ac':(ex.type+'_ac');
    const atKey=ex.type==='elective'?'elec_at':(ex.type+'_at');
    const fcKey=ex.type==='elective'?'elec_fc':(ex.type+'_fc');
    const ftKey=ex.type==='elective'?'elec_ft':(ex.type+'_ft');
    entries.push({
      studentId:stu.id,name:stu.name,class:stu.class,seat:stu.seat,
      instId:inst?.id||'',instName:inst?iname(inst.id):'（無樂器）',catId:inst?.cat||'',
      type:ex.type,typeOrder:{major:0,minor:1,elective:2}[ex.type],
      ac:stu[acKey]||'',at:stu[atKey]||'',fc:stu[fcKey]||'',ft:stu[ftKey]||'',
      roomId:roomId,roomName:room?.name||'—',roomLocation:room?.location||'',order:0,
      _extra:true,_forceInclude:true,
    });
  });
  // ★ 修正核心：用目標考場（targetState）的篩選條件，而非 SCH_STATE 的
  const tCatOrder=targetState.catOrder||[];
  const tInstOrder=targetState.instOrder||[];
  const tTypeOrder=targetState.typeOrder||SCH_STATE.typeOrder||[];
  const tClassOrder=targetState.classOrder||[];
  const tExcludeRules=targetState.excludeRules||[];

  // ★ 修正：沒勾任何大項 → 不顯示名單（舊版會變成「不篩選」或被別的狀態污染）
  const activeCats=new Set(tCatOrder.filter(c=>c.active).map(c=>c.id));
  entries=entries.filter(e=>e._forceInclude||activeCats.has(e.catId));
  // ★ 修正：細項只約束「狀態裡已知」的樂器；後來新增、舊設定裡沒有的樂器，依大項放行，不會整批消失
  const activeInsts=new Set(tInstOrder.filter(i=>i.active).map(i=>i.id));
  const knownInsts=new Set(tInstOrder.map(i=>i.id));
  entries=entries.filter(e=>e._forceInclude||!knownInsts.has(e.instId)||activeInsts.has(e.instId));
  const activeTypes=new Set(tTypeOrder.filter(t=>t.active).map(t=>t.key));
  if(activeTypes.size)entries=entries.filter(e=>e._forceInclude||activeTypes.has(e.type));
  const activeClasses=new Set(tClassOrder.filter(c=>c.active).map(c=>c.cls));
  if(activeClasses.size)entries=entries.filter(e=>e._forceInclude||activeClasses.has(e.class));
  if(tExcludeRules.length){
    entries=entries.filter(e=>{
      if(e._forceInclude)return true;
      const stu=DB.users.find(u=>u.id===e.studentId)||{};
      return !tExcludeRules.some(r=>{
        const matchCls=!r.cls||r.cls===e.class;
        if(!matchCls)return false;
        if(!r.catId&&!r.type)return true;
        if(r.type&&!r.catId)return !!stu[r.type];
        const typesToCheck=r.type?[r.type]:['major','minor','elective'];
        return typesToCheck.some(t=>{
          const instId=stu[t];if(!instId)return false;
          const inst=DB.instruments.items.find(i=>i.id===instId);
          return inst&&inst.cat===r.catId;
        });
      });
    });
  }
  // ★ 修正：排序也用 targetState（與篩選一致），否則跨考場呼叫時用錯狀態
  const sortCatOrder=targetState.catOrder||SCH_STATE.catOrder||[];
  const sortInstOrder=targetState.instOrder||SCH_STATE.instOrder||[];
  const sortTypeOrder=targetState.typeOrder||SCH_STATE.typeOrder||[
    {key:'major',label:'主修',active:true},
    {key:'minor',label:'副修',active:true},
    {key:'elective',label:'選修',active:true}
  ];
  const sortClassOrder=targetState.classOrder||SCH_STATE.classOrder||[];
  const sortSeatDir=targetState.seatDir||SCH_STATE.seatDir||1;
  const catIndexOf=catId=>{const i=sortCatOrder.findIndex(c=>c.id===catId);return i>=0?i:999;};
  const instIndexOf=id=>{const i=sortInstOrder.findIndex(it=>it.id===id);return i>=0?i:999;};
  const typeIndexOf=key=>{const i=sortTypeOrder.findIndex(t=>t.key===key);return i>=0?i:({major:0,minor:1,elective:2}[key]??99);};
  const classIndexOf=cls=>{const i=sortClassOrder.findIndex(c=>c.cls===cls);return i>=0?i:999;};
  // ★ 修正：優先使用使用者拖曳的順序（manualOrder）
  const manualOrder=targetState.manualOrder||[];
  if(manualOrder.length){
    const manualIdx=new Map(manualOrder.map((k,i)=>[k,i]));
    entries.sort((a,b)=>{
      const ka=a.studentId+'_'+a.type, kb=b.studentId+'_'+b.type;
      const ia=manualIdx.has(ka)?manualIdx.get(ka):999999;
      const ib=manualIdx.has(kb)?manualIdx.get(kb):999999;
      if(ia!==ib)return ia-ib;
      // fallback：不在 manualOrder 中的（新加入的學生）依五層排序
      const dc=catIndexOf(a.catId||'')-catIndexOf(b.catId||'');if(dc!==0)return dc;
      const di=instIndexOf(a.instId)-instIndexOf(b.instId);if(di!==0)return di;
      const dt=typeIndexOf(a.type)-typeIndexOf(b.type);if(dt!==0)return dt;
      const dcl=classIndexOf(a.class)-classIndexOf(b.class);if(dcl!==0)return dcl;
      return (a.seat-b.seat)*sortSeatDir;
    });
  } else {
    entries.sort((a,b)=>{
      const dc=catIndexOf(a.catId||'')-catIndexOf(b.catId||'');if(dc!==0)return dc;
      const di=instIndexOf(a.instId)-instIndexOf(b.instId);if(di!==0)return di;
      const dt=typeIndexOf(a.type)-typeIndexOf(b.type);if(dt!==0)return dt;
      const dcl=classIndexOf(a.class)-classIndexOf(b.class);if(dcl!==0)return dcl;
      return (a.seat-b.seat)*sortSeatDir;
    });
  }
  return entries;
}
window._buildFilteredEntries=_buildFilteredEntries;
window.schSaveSchedule=schSaveSchedule;

// ★ 載入排程狀態（launchApp 後呼叫）
function schLoadSchedule(cb){
  // ★ loadAllFromFirebase 已將 scheduleState 並行讀入並呼叫 _applyScheduleState
  if(!window._FB){
    try{
      const raw=localStorage.getItem('scheduleState');
      if(raw)_applyScheduleState(JSON.parse(raw));
      const snap=localStorage.getItem('scheduleSnapshot');
      if(snap)DB.savedScheduleSnapshot=JSON.parse(snap);
    }catch(e){}
  }
  // 資料已在記憶體中，直接重新渲染
  schInitSortUI();
  renderSchedule();
  // ★ 修正：快照載入後同步更新後台學生名單的考場欄位
  if(ST.role==='admin'&&typeof renderAdminStudents==='function')renderAdminStudents();
  if(cb)cb();
}
window.schLoadSchedule=schLoadSchedule;

function _applyScheduleState(data){
  if(!data)return;
  Object.entries(data).forEach(([roomId,st])=>{
    _SCH_ROOM_STATES[roomId]={
      catOrder:st.catOrder||[],instOrder:st.instOrder||[],
      typeOrder:st.typeOrder||[{key:'major',label:'主修',active:true},{key:'minor',label:'副修',active:true},{key:'elective',label:'選修',active:true}],
      classOrder:st.classOrder||[],seatDir:st.seatDir||1,
      extraEntries:st.extraEntries||[],
      removedEntries:new Set(st.removedEntries||[]),
      excludeRules:st.excludeRules||[],
      manualOrder:st.manualOrder||[],  // ★ 還原拖曳排序
    };
  });
  _loadRoomState(SCH_STATE.roomId);
}

// ★ 手動移除出場名單中的某項目（同時清除 extraEntries，確保真正消失）
function schRemoveEntry(entryKey){
  SCH_STATE.removedEntries.add(entryKey);
  // 同時從 extraEntries 移除，避免 extra 把人加回來
  const _ix=entryKey.lastIndexOf('_');const sid=entryKey.slice(0,_ix),type=entryKey.slice(_ix+1);
  SCH_STATE.extraEntries=SCH_STATE.extraEntries.filter(e=>!(e.studentId===sid&&e.type===type));
  renderSchedule();
  _schAutoPersist();
  showToast('已從排程移除','warn');
}
window.schRemoveEntry=schRemoveEntry;

// ★ 開啟「手動加入出場名單」視窗
function openSchAddModal(){
  let modal=document.getElementById('sch-add-modal');
  const roomOpts='<option value="">（不指定考場）</option>'+DB.rooms.map(r=>`<option value="${r.id}">${r.name}</option>`).join('');
  if(!modal){
    modal=document.createElement('div');modal.id='sch-add-modal';modal.className='overlay';
    modal.innerHTML=`<div class="modal" style="width:620px;max-width:98vw">
      <h2 class="modal-t">＋ 手動加入出場名單</h2>
      <p style="font-family:DM Mono,monospace;font-size:10px;color:var(--muted);margin-bottom:10px;line-height:1.8">
        可搜尋<strong style="color:var(--ink)">任意學生</strong>，強制加入（覆蓋排除規則、篩選條件），<br>
        包含未填樂器資料的學生，所有修別（主修／副修／選修）均可加入。<br>
        點「移出」可從目前考場名單移除。
      </p>
      <div style="display:flex;gap:8px;margin-bottom:10px;flex-wrap:wrap;align-items:center">
        <input type="text" id="sch-add-search" placeholder="搜尋姓名或帳號…" style="flex:1;min-width:120px;padding:8px 12px;border:1px solid var(--border);border-radius:var(--r);font-size:14px;outline:none" oninput="schAddSearch()">
        <select id="sch-add-room-sel" style="padding:7px 10px;border:1px solid var(--border);border-radius:var(--r);font-size:12px;outline:none;max-width:140px">
          ${roomOpts}
        </select>
      </div>
      <div id="sch-add-results" style="max-height:380px;overflow-y:auto;border:1px solid var(--border);border-radius:var(--r)"></div>
      <div class="modal-ft">
        <button class="btn btn-s" onclick="closeOverlay('sch-add-modal')">關閉</button>
      </div>
    </div>`;
    document.body.appendChild(modal);
    modal.addEventListener('click',e=>{if(e.target===modal)modal.classList.remove('on');});
  } else {
    const roomSel=document.getElementById('sch-add-room-sel');
    if(roomSel)roomSel.innerHTML=roomOpts;
    // 預設選目前考場
    if(SCH_STATE.roomId&&roomSel)roomSel.value=SCH_STATE.roomId;
  }
  document.getElementById('sch-add-search').value='';
  // 預設選目前考場
  const rs=document.getElementById('sch-add-room-sel');
  if(rs&&SCH_STATE.roomId)rs.value=SCH_STATE.roomId;
  schAddSearch();
  modal.classList.add('on');
}
window.openSchAddModal=openSchAddModal;

function schAddSearch(){
  const q=(document.getElementById('sch-add-search')?.value||'').trim();
  const res=document.getElementById('sch-add-results');if(!res)return;
  // ★ 修正①：搜尋範圍擴大——無論是否有樂器、任何修別都可搜尋並強制加入
  const allStus=students();
  const stus=allStus.filter(s=>!q||s.name.includes(q)||(s.account||'').includes(q)||(s.class||'').includes(q)).slice(0,60);
  if(!stus.length){res.innerHTML=`<div style="padding:14px;color:var(--muted);font-family:DM Mono,monospace;font-size:11px;text-align:center">查無學生</div>`;return;}

  // 取得目前排程中實際在名單的 entryKeys（不受排除規則影響，只看 extra+正常通過的）
  const currentKeys=new Set();
  {
    let tmp=getScheduleEntries();
    // 僅過濾 removedEntries，不再套用排除規則（手動加入模式應顯示完整狀態）
    tmp.filter(e=>!SCH_STATE.removedEntries.has(e.studentId+'_'+e.type)).forEach(e=>currentKeys.add(e.studentId+'_'+e.type));
    SCH_STATE.extraEntries.filter(ex=>!SCH_STATE.removedEntries.has(ex.studentId+'_'+ex.type)).forEach(ex=>currentKeys.add(ex.studentId+'_'+ex.type));
  }

  // ★ 修正②：所有修別（major/minor/elective）都顯示，不再因為 s[t] 為空就跳過
  const ALL_TYPES=['major','minor','elective'];
  const typeLabels={major:'主修',minor:'副修',elective:'選修'};

  res.innerHTML=stus.map(s=>{
    const rows=ALL_TYPES.map(t=>{
      const key=s.id+'_'+t;
      const inList=currentKeys.has(key);
      const isRemoved=SCH_STATE.removedEntries.has(key);
      const isExtra=SCH_STATE.extraEntries.some(ex=>ex.studentId===s.id&&ex.type===t);
      const hasInst=!!s[t]; // 是否已設定樂器
      // ★ 判斷被排除規則過濾（僅用於顯示標記，不阻止加入）
      const rules=SCH_STATE.excludeRules||[];
      const isExcluded=!isExtra&&rules.length&&rules.some(r=>{
        if(r.cls&&r.cls!==s.class)return false;
        if(!r.catId&&!r.type)return true;
        if(r.type&&!r.catId)return !!s[r.type];
        const ch=r.type?[r.type]:['major','minor','elective'];
        return ch.some(tt=>{const inst=DB.instruments.items.find(x=>x.id===s[tt]);return inst&&inst.cat===r.catId;});
      });

      let statusBadge='';
      if(isExtra||inList)statusBadge=`<span style="font-family:DM Mono,monospace;font-size:8px;color:var(--sage);background:#d4edda;border:1px solid #c3e6cb;border-radius:10px;padding:1px 7px">✓ 已在名單${isExtra?' (手動)':''}</span>`;
      else if(isRemoved)statusBadge=`<span style="font-family:DM Mono,monospace;font-size:8px;color:var(--rust);background:#f8d7da;border:1px solid #f5c6cb;border-radius:10px;padding:1px 7px">已移出</span>`;
      else if(isExcluded)statusBadge=`<span style="font-family:DM Mono,monospace;font-size:8px;color:var(--orange);background:#fff3cd;border:1px solid #ffc107;border-radius:10px;padding:1px 7px">排除規則</span>`;
      else if(!hasInst)statusBadge=`<span style="font-family:DM Mono,monospace;font-size:8px;color:var(--muted);background:var(--cream);border:1px solid var(--border);border-radius:10px;padding:1px 7px">無樂器資料</span>`;

      // ★ 修正③：任何狀態都能加入（強制覆蓋），包含無樂器、排除規則、不同修別
      const addBtn=`<button class="btn btn-g btn-xs" onclick="schAddEntry('${s.id}','${t}')" title="強制加入（忽略排除規則和篩選條件）" style="${isExtra||inList?'opacity:.55':''}">＋ 強制加入</button>`;
      const removeBtn=(inList||isExtra)&&!isRemoved?`<button class="btn btn-d btn-xs" onclick="schRemoveEntry('${key}')">移出</button>`:'';
      const restoreBtn=isRemoved?`<button class="btn btn-b btn-xs" onclick="schRestoreEntry('${key}')">恢復</button>`:'';

      const instDisplay=hasInst?`<span style="font-family:DM Mono,monospace;font-size:10px;color:var(--steel);margin-left:3px">${iname(s[t])}</span>`:`<span style="font-family:DM Mono,monospace;font-size:9px;color:var(--border);margin-left:3px">（未設定樂器）</span>`;

      return `<div style="display:flex;align-items:center;gap:8px;padding:7px 14px;border-bottom:1px solid var(--cream);flex-wrap:wrap${!hasInst?';opacity:.8':''}">
        <div style="flex:1;min-width:0">
          <span style="font-size:12px;font-weight:600">${s.name}</span>
          <span style="font-family:DM Mono,monospace;font-size:9px;color:var(--muted);margin-left:5px">${s.class||'—'}·座${s.seat||'?'}</span>
          ${typeBadge(t)}
          ${instDisplay}
        </div>
        <div style="display:flex;gap:5px;align-items:center;flex-shrink:0;flex-wrap:wrap">
          ${statusBadge}
          ${restoreBtn}
          ${removeBtn}
          ${addBtn}
        </div>
      </div>`;
    }).join('');
    // 學生標題行
    return `<div style="background:var(--ink);color:var(--paper);padding:5px 14px;font-family:DM Mono,monospace;font-size:9px;letter-spacing:1.5px">
      ${s.name} <span style="opacity:.6">${s.class||'（無班級）'}・${s.account||''}</span>
    </div>${rows}`;
  }).join('')||'<div style="padding:14px;color:var(--muted);font-family:DM Mono,monospace;font-size:11px;text-align:center">查無學生</div>';
}
window.schAddSearch=schAddSearch;

// ★ 把「強制加入」寫進指定考場的設定（不一定是目前畫面上的考場）
function _addForcedToRoom(roomId,studentId,type){
  const room=DB.rooms.find(r=>r.id===roomId);
  let st;
  if(SCH_STATE.roomId===roomId)st=SCH_STATE;
  else{
    if(!_SCH_ROOM_STATES[roomId])_SCH_ROOM_STATES[roomId]=_roomDefaultState(room||{id:roomId});
    st=_SCH_ROOM_STATES[roomId];
  }
  const key=studentId+'_'+type;
  if(st.removedEntries instanceof Set)st.removedEntries.delete(key);
  else if(Array.isArray(st.removedEntries))st.removedEntries=st.removedEntries.filter(k=>k!==key);
  if(!Array.isArray(st.extraEntries))st.extraEntries=[];
  const i=st.extraEntries.findIndex(e=>e.studentId===studentId&&e.type===type);
  const rec={studentId,type,roomId,_forceInclude:true};
  if(i>-1)st.extraEntries[i]=rec;else st.extraEntries.push(rec);
}
let _schAddCtx=null;
function schAddEntry(studentId,type){
  const roomSel=document.getElementById('sch-add-room-sel')?.value||SCH_STATE.roomId||'';
  if(!roomSel){showToast('請先選擇要加入的考場','warn');return;}
  const stu=DB.users.find(u=>u.id===studentId);
  // 這位學生的這個修別，目前已經排在哪些「其他考場」？
  let holders=[];
  try{
    const live=_computeLiveScheduleByRoom();
    holders=Object.entries(live).filter(([rid,v])=>rid!==roomSel&&(v.entries||[]).some(e=>e.studentId===studentId&&e.type===type)).map(([rid])=>rid);
  }catch(e){}
  if(!holders.length){_schAddApply(studentId,type,roomSel,[],'only');return;}
  // 已在其他考場 → 讓管理員決定：兩邊都要考，或改排到這個考場
  _schAddCtx={studentId,type,roomSel,holders};
  const rn=id=>escHtml((DB.rooms.find(r=>r.id===id)||{}).name||id);
  let modal=document.getElementById('sch-add-choice-modal');
  if(!modal){modal=document.createElement('div');modal.className='overlay';modal.id='sch-add-choice-modal';document.body.appendChild(modal);}
  modal.innerHTML=`<div class="modal" style="max-width:460px">
    <div class="modal-h"><span>此學生已在其他考場</span><button class="modal-x" onclick="closeOverlay('sch-add-choice-modal')">✕</button></div>
    <div style="padding:4px 2px 10px;font-size:13px;line-height:1.9">
      <strong>${escHtml(stu?stu.name:studentId)}</strong> 的<strong>${typeName(type)}</strong>目前已排在：<strong>${holders.map(rn).join('、')}</strong>。<br>
      要加入「<strong>${rn(roomSel)}</strong>」，請選擇：
    </div>
    <div style="display:flex;flex-direction:column;gap:8px;padding-bottom:6px">
      <button class="btn btn-p" onclick="schAddChoose('both')">兩個考場都要考（重複出現，例如要考兩次）</button>
      <button class="btn btn-o" onclick="schAddChoose('move')">只排在「${rn(roomSel)}」（從原考場移出）</button>
      <button class="btn btn-s" onclick="closeOverlay('sch-add-choice-modal')">取消</button>
    </div>
  </div>`;
  openOverlay('sch-add-choice-modal');
}
function schAddChoose(mode){
  const c=_schAddCtx;if(!c)return;
  closeOverlay('sch-add-choice-modal');
  _schAddApply(c.studentId,c.type,c.roomSel,c.holders,mode);
  _schAddCtx=null;
}
function _schAddApply(studentId,type,roomSel,holders,mode){
  _addForcedToRoom(roomSel,studentId,type);
  // 「兩邊都要」：原考場也標成手動指派，才不會被自動分配拿掉（重新整理後也不會被清掉）
  if(mode==='both')holders.forEach(rid=>_addForcedToRoom(rid,studentId,type));
  _saveRoomState(SCH_STATE.roomId);
  schAddSearch();renderSchedule();_schAutoPersist();
  const stu=DB.users.find(u=>u.id===studentId);
  const hasInst=stu&&stu[type];
  showToast(`已強制加入：${stu?.name||studentId}（${typeName(type)}）${mode==='both'?'，原考場也保留（重複）':''}${hasInst?'':'⚠️ 無樂器資料，請確認'}`,'ok');
}
window.schAddEntry=schAddEntry;window.schAddChoose=schAddChoose;

function schRestoreEntry(entryKey){
  SCH_STATE.removedEntries.delete(entryKey);
  const _ix=entryKey.lastIndexOf('_');const sid=entryKey.slice(0,_ix),type=entryKey.slice(_ix+1);
  schAddSearch();renderSchedule();
  showToast('已恢復 ✓','ok');
}
window.schRestoreEntry=schRestoreEntry;

function schAddCurrentFilter(){
  // Add all currently shown entries via filter
  let entries=getScheduleEntries();
  if(SCH_STATE.roomId)entries=entries.filter(e=>e.roomId===SCH_STATE.roomId);
  const activeCats=new Set(SCH_STATE.catOrder.filter(c=>c.active).map(c=>c.id));
  if(activeCats.size)entries=entries.filter(e=>{const inst=DB.instruments.items.find(i=>i.id===e.instId);return inst&&activeCats.has(inst.cat);});
  const activeInsts=new Set(SCH_STATE.instOrder.filter(i=>i.active).map(i=>i.id));
  if(activeInsts.size)entries=entries.filter(e=>activeInsts.has(e.instId));
  const activeTypes=new Set(SCH_STATE.typeOrder.filter(t=>t.active).map(t=>t.key));
  entries=entries.filter(e=>activeTypes.has(e.type));
  const activeClasses=new Set(SCH_STATE.classOrder.filter(c=>c.active).map(c=>c.cls));
  if(activeClasses.size)entries=entries.filter(e=>activeClasses.has(e.class));
  let added=0;
  entries.forEach(e=>{
    const key=e.studentId+'_'+e.type;
    SCH_STATE.removedEntries.delete(key);
    if(!SCH_STATE.extraEntries.some(x=>x.studentId===e.studentId&&x.type===e.type)){
      SCH_STATE.extraEntries.push({studentId:e.studentId,type:e.type,roomId:e.roomId});added++;
    }
  });
  closeOverlay('sch-add-modal');renderSchedule();
  showToast(`已加入 ${added} 筆 ✓`,'ok');
}
window.schAddCurrentFilter=schAddCurrentFilter;

// legacy stubs（避免舊呼叫出錯）
function schInitSortBar(){}
function onSchRoomChange(){}
function schRoomCatToggle(){}
function schRoomInstToggle(){}
window.schInitSortBar=schInitSortBar;
window.onSchRoomChange=onSchRoomChange;
window.schRoomCatToggle=schRoomCatToggle;
window.schRoomInstToggle=schRoomInstToggle;

// ════════════════════════════════════════════════
// DISQUALIFIED LIST
// ════════════════════════════════════════════════
// ★ 修正：entryKey 格式是「學生ID_修別」，但 CSV 匯入的學生ID本身含底線（例如 s1765000000_3），
//   原本用 split('_') 會切錯，造成扣考名單顯示「(已刪除)」、沒有姓名／樂器。改用「最後一個底線」切割。
function _dqSplit(k){
  const key=String(k||'');const i=key.lastIndexOf('_');
  return i<0?{sid:key,type:''}:{sid:key.slice(0,i),type:key.slice(i+1)};
}
window._dqSplit=_dqSplit;
function renderDisqList(){
  const el=document.getElementById('disq-list');if(!el)return;
  const keys=Object.keys(DB.disqualified);
  if(!keys.length){el.innerHTML='<p style="font-family:\'DM Mono\',monospace;font-size:11px;color:var(--muted);padding:6px 0">目前無扣考名單</p>';return;}
  const rows=keys.map(k=>{
    const dq=DB.disqualified[k];
    const {sid,type}=_dqSplit(k);
    const stu=DB.users.find(u=>u.id===sid);
    const name=stu?stu.name:'(已刪除)';
    const cls=stu?stu.class:'';
    const inst=stu?iname(stu[type]):'';
    return `<div style="display:grid;grid-template-columns:1fr 1fr 1fr auto auto;gap:8px;align-items:center;padding:8px 0;border-bottom:1px solid var(--cream)">
      <div><strong>${name}</strong> <span style="font-size:11px;color:var(--muted)">${cls}</span></div>
      <div style="font-size:12px">${inst}·${typeName(type)}</div>
      <div style="font-size:12px;color:var(--red)">${dq.reason}${dq.note?' <span style=\"color:var(--muted)\">/ '+dq.note+'</span>':''}</div>
      <button class="btn btn-s btn-xs" onclick="openDisqModal('${sid}','${type}','${name}','${inst}')">修改</button>
      <button class="btn btn-d btn-xs" onclick="removeDisq('${k}')">移除</button>
    </div>`;
  }).join('');
  el.innerHTML=rows;
}
window.renderDisqList=renderDisqList;

function openDisqModal(studentId,type,name,instName){
  const entryKey=studentId+'_'+type;
  const dq=DB.disqualified[entryKey]||{};
  document.getElementById('disq-modal-name').textContent=name+' — '+instName+'·'+typeName(type);
  document.getElementById('disq-reason').value=dq.reason||'';
  document.getElementById('disq-note').value=dq.note||'';
  document.getElementById('disq-err').textContent='';
  document.getElementById('disq-modal').dataset.entryKey=entryKey;
  openOverlay('disq-modal');
  setTimeout(()=>document.getElementById('disq-reason').focus(),200);
}
window.openDisqModal=openDisqModal;

function saveDisq(){
  const entryKey=document.getElementById('disq-modal').dataset.entryKey;
  const reason=document.getElementById('disq-reason').value.trim();
  if(!reason){document.getElementById('disq-err').textContent='請填寫扣考原因';return;}
  const note=document.getElementById('disq-note').value.trim();
  DB.disqualified[entryKey]={reason,note};
  fbSet('disqualified',entryKey,{reason,note});
  closeOverlay('disq-modal');
  renderDisqList();renderSchedule();
  showToast('已設定扣考 ✓','warn');
}
window.saveDisq=saveDisq;

function removeDisq(entryKey){
  delete DB.disqualified[entryKey];
  fbDelete('disqualified',entryKey);
  { // ★ 若此扣考來自老師建議，把狀態改為「已取消」讓老師看得到
    const _id='dq_'+entryKey,_r=DB.pendingApprovals?.[_id];
    if(_r&&_r.kind==='disq'&&_r.status==='approved'){_r.status='cancelled';fbSet('pendingApprovals',_id,_r);}
  }
  renderDisqList();renderSchedule();
  showToast('已取消扣考','ok');
}
window.removeDisq=removeDisq;

function importDisqCSV(){
  const input=document.createElement('input');input.type='file';input.accept='.csv,.txt';
  input.onchange=e=>{
    const f=e.target.files[0];if(!f)return;
    const reader=new FileReader();
    reader.onload=ev=>{
      const lines=ev.target.result.split('\n').slice(1).filter(l=>l.trim());
      let count=0,errors=[];
      lines.forEach((line,li)=>{
        const cols=line.split(',').map(s=>s.trim().replace(/^"|"$/g,''));
        const [account,reason,note]=cols;
        if(!account||!reason){errors.push('第'+(li+2)+'行格式錯誤');return;}
        const stu=DB.users.find(u=>u.account===account&&u.role==='student');
        if(!stu){errors.push('帳號不存在：'+account);return;}
        // 對主修建立扣考（可視需求擴充為多類別）
        const types=[];
        if(stu.major)types.push('major');
        if(stu.minor)types.push('minor');
        if(stu.elective)types.push('elective');
        types.forEach(t=>{const ek=stu.id+'_'+t;DB.disqualified[ek]={reason,note:note||''};fbSet('disqualified',ek,{reason,note:note||''});}); // ★ 原本只改本機、沒寫入資料庫，重新整理就消失
        count++;
      });
      renderDisqList();renderSchedule();
      if(errors.length)showToast('匯入 '+count+' 筆，'+errors.length+' 筆錯誤','warn');
      else showToast('已匯入 '+count+' 筆扣考名單 ✓','ok');
    };
    reader.readAsText(f,'UTF-8');
  };
  input.click();
}
window.importDisqCSV=importDisqCSV;

function exportDisqCSV(){
  const keys=Object.keys(DB.disqualified);
  if(!keys.length){showToast('目前無扣考名單','err');return;}
  const data=keys.map(k=>{
    const dq=DB.disqualified[k];
    const {sid,type}=_dqSplit(k);
    const stu=DB.users.find(u=>u.id===sid);
    return {'帳號':stu?.account||sid,'姓名':stu?.name||'','班級':stu?.class||'','樂器':stu?iname(stu[type]):'','類別':typeName(type),'扣考原因':dq.reason,'備註':dq.note||''};
  });
  exportCSV(data,'扣考名單');
}
window.exportDisqCSV=exportDisqCSV;

function downloadDisqSample(e){
  e.preventDefault();
  const csv='帳號,扣考原因,備註\ns001,曠課超過三分之一,\ns002,違反考試規定,已通知家長';
  const blob=new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8'});
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');a.href=url;a.download='扣考名單範例.csv';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
window.downloadDisqSample=downloadDisqSample;

function exportScheduleCSV(){
  const roomId=document.getElementById('sch-room')?.value||'';
  const entries=getScheduleEntries().filter(e=>!roomId||e.roomId===roomId);
  exportCSV(entries.map(e=>({'序':e.order,'考場':e.roomName,'班級':e.class,'座號':e.seat,'姓名':e.name,'樂器':e.instName,'類別':typeName(e.type),'指定曲作曲家':e.ac||'','指定曲曲目':e.at||'','自選曲作曲家':e.fc||'','自選曲曲目':e.ft||'','加選曲目':_extrasText(_entryExtras(e)).replace(/\n/g,'；')})),'考試排程');
}

// ════════════════════════════════════════════════
// SCHEDULE EXPORT — XLSX / PDF
// ════════════════════════════════════════════════

// ── 核心：取得各考場已去重的出場名單 ──
// ★ 不看已儲存的快照，直接依「考試排程」目前的設定即時算出每個考場名單（含手動加入/移除）
function _computeLiveScheduleByRoom(){
  const allCandidates=_collectAllRoomCandidates();
  const assignment=_computeAssignment(allCandidates);
  const byRoom={};
  DB.rooms.forEach(room=>{
    const entries=(allCandidates[room.id]||[]).filter(e=>_keepInRoom(e,room.id,assignment,allCandidates));
    entries.forEach((e,i)=>e.order=i+1);
    byRoom[room.id]={name:room.name||room.id,location:room.location||'',entries};
  });
  return byRoom;
}
// 名單成員簽章（依順序的 學生_修別），用來比對兩份名單是否相同
function _snapKeySig(arr){return (arr||[]).map(e=>e.studentId+'_'+e.type).join('|');}
// 學生 → 各修別所在考場（id 陣列）
let _lastLiveBy=null;
function _liveStudentRoomIds(){
  const map={};
  let by=null;try{by=_computeLiveScheduleByRoom();}catch(e){console.warn('[liveSchedule]',e);}
  if(!by)return null;
  _lastLiveBy=by;
  Object.entries(by).forEach(([rid,v])=>(v.entries||[]).forEach(e=>{
    const m=map[e.studentId]=map[e.studentId]||{major:[],minor:[],elective:[]};
    if(m[e.type]&&!m[e.type].includes(rid))m[e.type].push(rid);
  }));
  return map;
}

function _getScheduleByRoom(){
  const snap=DB.savedScheduleSnapshot||{};
  const hasSnap=Object.values(snap).some(a=>Array.isArray(a)&&a.length>0);
  if(hasSnap){
    const byRoom={};
    // ★ 修正：收集所有考場的 removedEntries，過濾已被手動移除的學生
    const _getRemovedForRoom=(roomId)=>{
      const st=(SCH_STATE.roomId===roomId)?SCH_STATE:(_SCH_ROOM_STATES[roomId]||{});
      const raw=st.removedEntries;
      return raw instanceof Set?raw:new Set(Array.isArray(raw)?raw:[]);
    };
    DB.rooms.forEach(room=>{
      const removed=_getRemovedForRoom(room.id);
      const es=(snap[room.id]||[]).filter(e=>!removed.has(e.studentId+'_'+e.type));
      byRoom[room.id]={_roomId:room.id,name:room.name||room.id,location:room.location||'',entries:es.map((e,i)=>({...e,order:e.order??i+1}))};
    });
    Object.keys(snap).forEach(roomId=>{
      if(byRoom[roomId])return;
      const es=snap[roomId];if(!Array.isArray(es)||!es.length)return;
      const removed=_getRemovedForRoom(roomId);
      const filtered=es.filter(e=>!removed.has(e.studentId+'_'+e.type));
      byRoom[roomId]={_roomId:roomId,name:roomId,location:'',entries:filtered.map((e,i)=>({...e,order:e.order??i+1}))};
    });
    return byRoom;
  }
  const allCandidates=_collectAllRoomCandidates();
  const assignment={};
  DB.rooms.forEach(room=>{
    (allCandidates[room.id]||[]).forEach(e=>{
      if(!e._forceInclude)return;
      const key=e.studentId+'_'+e.type;
      if(!assignment[key])assignment[key]=room.id;
    });
  });
  DB.rooms.forEach(room=>{
    (allCandidates[room.id]||[]).forEach(e=>{
      const key=e.studentId+'_'+e.type;
      if(!assignment[key])assignment[key]=room.id;
    });
  });
  const byRoom={};
  DB.rooms.forEach(room=>{
    const entries=(allCandidates[room.id]||[]).filter(e=>_keepInRoom(e,room.id,assignment,allCandidates));
    entries.forEach((e,i)=>e.order=i+1);
    byRoom[room.id]={name:room.name||room.id,location:room.location||'',entries};
  });
  return byRoom;
}

// ── 共用：從 entry 取曲目（相容快照及即時 entry，均備從 DB 補回）──
function _getEntryRep(e){
  // ★ 修正：永遠優先從 DB.users 讀最新曲目，再 fallback 到快照值
  // 快照存檔時間點和學生填報時間點不同，快照中的曲目可能是舊值或空值
  let ac=e.ac||'',at=e.at||'',fc=e.fc||'',ft=e.ft||'';
  if(e.studentId){
    const stu=DB.users.find(u=>u.id===e.studentId);
    if(stu){
      let sa='',st='',sf='',sft='';
      if(e.type==='major'){sa=stu.major_ac||'';st=stu.major_at||'';sf=stu.major_fc||'';sft=stu.major_ft||'';}
      else if(e.type==='minor'){sa=stu.minor_ac||'';st=stu.minor_at||'';sf=stu.minor_fc||'';sft=stu.minor_ft||'';}
      else if(e.type==='elective'){sa=stu.elec_ac||'';st=stu.elec_at||'';sf=stu.elec_fc||'';sft=stu.elec_ft||'';}
      // DB.users 有值就用，沒有才保留快照值
      if(sa||st){ac=sa;at=st;}
      if(sf||sft){fc=sf;ft=sft;}
    }
  }
  return {ac,at,fc,ft,ex:_entryExtras(e)};
}

// ── 共用：worksheet 欄寬 ──
function _wsColWidths(ws){
  ws['!cols']=[{wch:6},{wch:8},{wch:6},{wch:10},{wch:10},{wch:6},{wch:55}];
}

// ★ 清除 Excel sheet name 非法字元（: \ / ? * [ ] 及超過31字元）
function _sanitizeSheetName(name){
  return name.replace(/[:\\\/?*\[\]]/g,'_').slice(0,31)||'考場';
}

// ── 匯出目前考場 xlsx（單一工作表）──
function exportScheduleXLSX(){
  if(typeof XLSX==='undefined'){showToast('Excel 套件載入中，請稍後重試','err');return;}
  const roomId=SCH_STATE.roomId||'';
  if(!roomId){showToast('請先點選一個考場（非「全部考場」）','err');return;}
  const byRoom=_getScheduleByRoom();
  const roomData=byRoom[roomId];
  if(!roomData||!roomData.entries.length){showToast('此考場目前無出場名單','err');return;}
  const wb=XLSX.utils.book_new();
  const wsData=[['出場順序名單 — '+roomData.name+(roomData.location?' ('+roomData.location+')':'')]];
  wsData.push(['序號','班級','座號','姓名','樂器','修別','指定曲','自選曲']);
  roomData.entries.forEach(e=>{
    const {ac,at,fc,ft,ex}=_getEntryRep(e);
    wsData.push([String(e.order).padStart(2,'0'),e.class||'',String(e.seat||''),e.name||'',e.instName||'',typeName(e.type),(ac||at)?(ac||'')+(at?' — '+at:''):'',[(fc||ft)?(fc||'')+(ft?' — '+ft:''):'',_extrasText(ex)].filter(Boolean).join('\n')]);
  });
  const ws=XLSX.utils.aoa_to_sheet(wsData);
  ws['!merges']=[{s:{r:0,c:0},e:{r:0,c:7}}];
  ws['!cols']=[{wch:6},{wch:8},{wch:6},{wch:10},{wch:10},{wch:6},{wch:32},{wch:32}];
  XLSX.utils.book_append_sheet(wb,ws,_sanitizeSheetName(roomData.name));
  XLSX.writeFile(wb,'出場順序_'+roomData.name+'.xlsx');
  showToast('已匯出「'+roomData.name+'」出場名單 ✓','ok');
}

// ── 統一匯出全部考場（每考場一個工作表）──
function exportAllRoomsXLSX(){
  if(typeof XLSX==='undefined'){showToast('Excel 套件載入中，請稍後重試','err');return;}
  const byRoom=_getScheduleByRoom();
  const wb=XLSX.utils.book_new();
  let sheetCount=0;
  const usedNames=new Set();
  Object.values(byRoom).forEach(roomData=>{
    if(!roomData.entries.length)return;
    const wsData=[['出場順序名單 — '+roomData.name+(roomData.location?' ('+roomData.location+')':'')]];
    wsData.push(['序號','班級','座號','姓名','樂器','修別','指定曲','自選曲']);
    roomData.entries.forEach(e=>{
      const {ac,at,fc,ft,ex}=_getEntryRep(e);
      wsData.push([String(e.order).padStart(2,'0'),e.class||'',String(e.seat||''),e.name||'',e.instName||'',typeName(e.type),(ac||at)?(ac||'')+(at?' — '+at:''):'',[(fc||ft)?(fc||'')+(ft?' — '+ft:''):'',_extrasText(ex)].filter(Boolean).join('\n')]);
    });
    const ws=XLSX.utils.aoa_to_sheet(wsData);
    ws['!merges']=[{s:{r:0,c:0},e:{r:0,c:7}}];
    ws['!cols']=[{wch:6},{wch:8},{wch:6},{wch:10},{wch:10},{wch:6},{wch:32},{wch:32}];
    let sheetName=_sanitizeSheetName(roomData.name);
    if(usedNames.has(sheetName)){let n=2;while(usedNames.has(sheetName.slice(0,28)+'_'+n))n++;sheetName=sheetName.slice(0,28)+'_'+n;}
    usedNames.add(sheetName);
    XLSX.utils.book_append_sheet(wb,ws,sheetName);
    sheetCount++;
  });
  if(!sheetCount){showToast('目前無任何考場出場名單，請先完成排程並存檔','err');return;}
  const today=new Date().toLocaleDateString('zh-TW',{month:'2-digit',day:'2-digit'}).replace(/\//g,'');
  XLSX.writeFile(wb,'出場順序_全考場_'+today+'.xlsx');
  showToast('已統一匯出 '+sheetCount+' 個考場的出場名單 ✓','ok');
}

// ── 匯出目前考場 PDF ──
function exportSchedulePDF(){
  const roomId=SCH_STATE.roomId||'';
  if(!roomId){showToast('請先點選一個考場（非「全部考場」）','err');return;}
  const byRoom=_getScheduleByRoom();
  const roomData=byRoom[roomId];
  if(!roomData||!roomData.entries.length){showToast('此考場目前無出場名單','err');return;}
  _openSchedulePrintWindow([roomData]);
}

// ── 統一匯出全部考場 PDF ──
function exportAllRoomsPDF(){
  const byRoom=_getScheduleByRoom();
  const rooms=Object.values(byRoom).filter(r=>r.entries.length>0);
  if(!rooms.length){showToast('目前無任何考場出場名單','err');return;}
  _openSchedulePrintWindow(rooms,{maxPagesPerRoom:2});
}

// ── 共用：開啟列印視窗 ──
function _openSchedulePrintWindow(rooms,opts){
  const today=new Date().toLocaleDateString('zh-TW',{year:'numeric',month:'long',day:'numeric'});
  const maxPagesPerRoom=(opts&&opts.maxPagesPerRoom)||0;
  const isMultiRoom=rooms.length>1;

  // ★ 依學生數動態計算 zoom（全考場模式才壓縮）
  // A4 可用高度（邊距 8mm x2 = 16mm，共 297-16=281mm）
  // header ≈ 26mm，table-header ≈ 8mm，footer ≈ 6mm → 可用 ≈ 241mm
  // 每列高度：正常 8.5mm，縮小模式 6mm
  // zoom 最小 0.6
  function _calcZoom(n){
    if(!maxPagesPerRoom||!isMultiRoom)return 1;
    const usableMmPerPage=241;
    const rowMm=8.5;
    const rowsPerPage=Math.floor(usableMmPerPage/rowMm); // ≈28
    const maxRows=rowsPerPage*maxPagesPerRoom;
    if(n<=maxRows)return 1;
    return Math.max(0.6, maxRows/n);
  }

  let html='<!DOCTYPE html><html lang="zh-TW"><head><meta charset="UTF-8">'
    +'<title>出場順序名單</title>'
    +'<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>'
    +'<link href="https://fonts.googleapis.com/css2?family=Noto+Serif+TC:wght@300;400;500;600;700&family=DM+Mono:ital,wght@0,300;0,400;0,500;1,300&display=swap" rel="stylesheet">'
    +'<style>'
    +'*{box-sizing:border-box;margin:0;padding:0}'
    +'body{font-family:"Noto Serif TC","Microsoft JhengHei",serif;font-size:12px;color:#1a1a1a;background:#fff}'
    +'@page{margin:8mm 8mm}'
    +'.room-block{padding:10px 12px;page-break-after:always}'
    +'.room-block:last-child{page-break-after:auto}'
    +'.header{border-bottom:2px solid #8b6914;padding-bottom:6px;margin-bottom:8px}'
    +'.header-top{display:flex;align-items:flex-start;justify-content:space-between}'
    +'.room-title{font-size:15px;font-weight:700;color:#1a1a1a;margin:0 0 2px}'
    +'.room-meta{font-size:10px;color:#666}'
    +'.room-dt{font-size:11px;color:#8b6914;font-weight:600;margin:2px 0 1px;letter-spacing:.3px}'
    +'.school-name{font-size:10px;color:#888;letter-spacing:1px;white-space:nowrap;padding-top:2px}'
    +'table{width:100%;border-collapse:collapse;margin-top:6px}'
    +'thead tr{background:#2c2418;color:#f0e6c8}'
    +'th{padding:4px 6px;text-align:left;font-size:10px;letter-spacing:.5px;font-weight:500;white-space:nowrap}'
    +'tbody tr{border-bottom:1px solid #e8e0d0}'
    +'tbody tr:nth-child(even){background:#faf7f1}'
    +'td{padding:4px 6px;font-size:11px;vertical-align:top;line-height:1.4}'
    +'.seq{font-family:monospace;font-size:12px;font-weight:700;color:#8b6914;text-align:center}'
    +'.sname{font-weight:700;font-size:12px;display:block}'
    +'.sinfo{font-size:10px;color:#666;display:block;margin-top:0}'
    +'.inst{font-weight:600;color:#2c4a1c}'
    +'.tbadge{display:inline-block;padding:0px 5px;border-radius:8px;font-size:9px;font-weight:700;margin-left:4px;vertical-align:middle}'
    +'.major{background:#fff3cd;color:#856404}'
    +'.minor{background:#d1ecf1;color:#0c5460}'
    +'.elective{background:#d4edda;color:#155724}'
    +'.rep-line{display:block;font-size:10.5px;line-height:1.5;color:#333}'
    +'.rep-lbl{font-weight:700;color:#5a4010;margin-right:2px}'
    +'.no-rep{color:#bbb;font-style:italic;font-size:10px}'
    +'.footer{text-align:right;font-size:9px;color:#aaa;margin-top:6px;padding-top:4px;border-top:1px solid #e8e0d0}'
    +'.dq-row{background:#fff0f0!important}'
    +'.dq-badge{display:inline-block;padding:0px 5px;border-radius:8px;font-size:9px;font-weight:700;background:#dc3545;color:#fff;margin-left:4px;vertical-align:middle}'
    +'.dq-reason{display:block;font-size:9px;color:#c00;margin-top:1px;font-style:italic}'
    +'</style></head><body>';

  rooms.forEach(function(roomData){
    // ★ 計算考場日期時間字串（列印用）
    var _roomObj=DB.rooms.find(function(r){return r.id===roomData._roomId;});
    if(!_roomObj&&roomData.entries.length)_roomObj=DB.rooms.find(function(r){return r.name===roomData.name;});
    var _dtStr='';
    if(_roomObj){
      var _wk=['日','一','二','三','四','五','六'];
      var _fmtDt=function(iso){if(!iso)return null;var d=new Date(iso);if(isNaN(d))return null;return d.getFullYear()+'／'+(d.getMonth()+1<10?'0':'')+(d.getMonth()+1)+'／'+(d.getDate()<10?'0':'')+d.getDate()+'（'+_wk[d.getDay()]+'）'+(d.getHours()<10?'0':'')+d.getHours()+':'+(d.getMinutes()<10?'0':'')+d.getMinutes();};
      var _s=_fmtDt(_roomObj.dateStart),_e=_fmtDt(_roomObj.dateEnd);
      if(_s&&_e)_dtStr='📅 '+_s+' ～ '+_e;
      else if(_s)_dtStr='📅 '+_s;
    }
    roomData.datetime=_dtStr;
    var zoom=_calcZoom(roomData.entries.length);
    var zoomStyle=zoom<1?' style="zoom:'+zoom.toFixed(3)+'"':'';
    var scNote=zoom<1?'<span style="font-size:9px;color:#aaa;margin-left:8px">（縮放 '+(zoom*100).toFixed(0)+'%）</span>':'';
    html+='<div class="room-block"'+zoomStyle+'>'
      +'<div class="header"><div class="header-top">'
      +'<div><div class="room-title">\uD83D\uDCCB 出場順序名單\u3000'+roomData.name+scNote+'</div>'
      +(roomData.datetime?'<div class="room-dt">'+roomData.datetime+'</div>':'')
      +'<div class="room-meta">'+(roomData.location?'\uD83D\uDCCD '+roomData.location+'\u3000':'')+'共 '+roomData.entries.length+' 位學生\u3000列印日期：'+today+'</div></div>'
      +'<div class="school-name">音樂術科期末考評量系統</div>'
      +'</div></div>'
      +'<table><thead><tr>'
      +'<th style="width:38px;text-align:center">序</th>'
      +'<th style="width:90px">班級・座號<br><span style="font-weight:400;opacity:.7">姓名</span></th>'
      +'<th style="width:110px">樂器・修別</th>'
      +'<th>指定曲</th>'
      +'<th>自選曲</th>'
      +'</tr></thead><tbody>';
    roomData.entries.forEach(function(e){
      var rep=_getEntryRep(e);
      var ac=rep.ac,at=rep.at,fc=rep.fc,ft=rep.ft;
      var assignedHtml=(ac||at)?('<span class="rep-lbl"></span>'+(ac||'')+(at?' \u2014 '+at:'')):'<span class="no-rep">（未填）</span>';
      var exHtml=(rep.ex||[]).map(function(x){return '<br><span class="rep-lbl"></span>'+escHtml((x.label||'加選曲')+'：')+escHtml(x.composer||'')+(x.title?' \u2014 '+escHtml(x.title):'');}).join('');
      var freeHtml=((fc||ft)?('<span class="rep-lbl"></span>'+escHtml(fc||'')+(ft?' \u2014 '+escHtml(ft):'')):((rep.ex&&rep.ex.length)?'':'<span class="no-rep">（未填）</span>'))+exHtml;
      var typeCls={major:'major',minor:'minor',elective:'elective'}[e.type]||'major';
      // ★ 修正：讀取扣考狀態並標注
      var entryKey=e.studentId+'_'+e.type;
      var dq=DB.disqualified&&DB.disqualified[entryKey];
      var dqBadge=dq?'<span class="dq-badge">⛔ 扣考</span>':'';
      var dqReason=dq?('<span class="dq-reason">原因：'+escHtml(dq.reason||'')+'</span>'):'';
      var trCls=dq?' class="dq-row"':'';
      html+='<tr'+trCls+'>'
        +'<td class="seq">'+String(e.order).padStart(2,'0')+'</td>'
        +'<td><span class="sname">'+escHtml(e.name||'')+dqBadge+'</span>'
        +dqReason
        +'<span class="sinfo">'+escHtml(e.class||'')+'\u30FB\u5EA7 '+escHtml(String(e.seat||''))+'</span></td>'
        +'<td><span class="inst">'+escHtml(e.instName||'')+'</span>'
        +'<span class="tbadge '+typeCls+'">'+typeName(e.type)+'</span></td>'
        +'<td><span class="rep-line">'+(dq?'<span class="no-rep">（扣考）</span>':assignedHtml)+'</span></td>'
        +'<td><span class="rep-line">'+(dq?'<span class="no-rep">（扣考）</span>':freeHtml)+'</span></td>'
        +'</tr>';
    });
    html+='</tbody></table>'
      +'<div class="footer">出場順序名單 \u2014 '+roomData.name+'\u3000共 '+roomData.entries.length+' 筆</div>'
      +'</div>';
  });
  html+='</body></html>';

  var win=window.open('','_blank','width=1050,height=780');
  if(!win){showToast('請允許彈出視窗以列印 PDF（瀏覽器可能封鎖了彈出視窗）','err');return;}
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.addEventListener('load',function(){setTimeout(function(){win.focus();win.print();},600);});
}

async function publishSchedule(){
  if(!requireRole('admin'))return;
  // ★ 自動推送：學生/教師下次登入會自動取得最新排程
  await publishSnapshot('schedule');
  showToast('已公告排程並推送給學生/教師 ✓','ok');
  renderStuSchedule();
}

// ════════════════════════════════════════════════
// ADMIN - USERS
// ════════════════════════════════════════════════
function adminStuFilterClass(cls,btn){
  const acf=document.getElementById('admin-class-filter');
  if(acf)acf.value=cls;
  document.querySelectorAll('#stu-class-btns button').forEach(b=>b.classList.remove('btn-p'));
  if(btn)btn.classList.add('btn-p');
  renderAdminStudents();
}
window.adminStuFilterClass=adminStuFilterClass;
// ★ 後台學生考場調整 Modal
function openStuRoomModal(stuId){
  const s=DB.users.find(u=>u.id===stuId);if(!s)return;
  // 找該生目前在各考場的狀態
  const inRooms={major:new Set(),minor:new Set(),elective:new Set()};

  // ── 來源 1：「考試排程」目前的排程結果（與學生名單顯示一致）──
  const _liveMap=_liveStudentRoomIds();
  if(_liveMap){
    const m=_liveMap[stuId];
    if(m)['major','minor','elective'].forEach(t=>m[t].forEach(rid=>inRooms[t].add(rid)));
  } else {
    // 極端情況（即時排程計算失敗）才退回已儲存的快照
    const snap=DB.savedScheduleSnapshot||{};
    Object.entries(snap).forEach(([roomId,entries])=>{
      (entries||[]).forEach(e=>{if(e.studentId===stuId)inRooms[e.type]?.add(roomId);});
    });
  }

  // ── 來源 2：手動加入（extraEntries）— 永遠加入，覆蓋自動分配 ──
  Object.entries(_SCH_ROOM_STATES).forEach(([roomId,st])=>{
    (st.extraEntries||[]).forEach(ex=>{
      if(ex.studentId===stuId&&inRooms[ex.type])inRooms[ex.type].add(roomId);
    });
    // removedEntries：手動移除的
    const removed=st.removedEntries instanceof Set?st.removedEntries:new Set(st.removedEntries||[]);
    ['major','minor','elective'].forEach(t=>{
      if(removed.has(stuId+'_'+t))inRooms[t].delete(roomId);
    });
  });
  // 當前 SCH_STATE
  (SCH_STATE.extraEntries||[]).forEach(ex=>{
    if(ex.studentId===stuId&&inRooms[ex.type])inRooms[ex.type].add(ex.roomId||SCH_STATE.roomId||'');
  });
  ['major','minor','elective'].forEach(t=>{
    if(SCH_STATE.removedEntries?.has?.(stuId+'_'+t)&&SCH_STATE.roomId){
      inRooms[t].delete(SCH_STATE.roomId);
    }
  });

  // ★ 修正：顯示全部三個修別（含無樂器的）
  const ALL_TYPES=[
    {t:'major', l:'主修', inst:s.major},
    {t:'minor', l:'副修', inst:s.minor},
    {t:'elective',l:'選修',inst:s.elective},
  ];

  let modal=document.getElementById('stu-room-modal');
  if(!modal){
    modal=document.createElement('div');modal.id='stu-room-modal';modal.className='overlay';
    modal.innerHTML=`<div class="modal" style="width:560px;max-width:98vw">
      <h2 class="modal-t" id="srm-title"></h2>
      <div id="srm-body"></div>
      <div class="modal-ft">
        <button class="btn btn-s" onclick="closeOverlay('stu-room-modal')">關閉</button>
        <button class="btn btn-p" id="srm-save-btn">💾 儲存並強制加入排程</button>
      </div>
    </div>`;
    document.body.appendChild(modal);
    modal.addEventListener('click',e=>{if(e.target===modal)modal.classList.remove('on');});
  }
  document.getElementById('srm-save-btn').onclick=()=>saveStuRoomModal(stuId);
  document.getElementById('srm-title').textContent=`調整考場 — ${s.name}（${s.class}·座${s.seat}）`;

  const roomOpts=DB.rooms.map(r=>`<option value="${r.id}">${r.name}</option>`).join('');
  document.getElementById('srm-body').innerHTML=`
    <p style="font-family:DM Mono,monospace;font-size:9px;color:var(--muted);margin-bottom:14px;line-height:1.9;background:var(--cream);padding:8px 12px;border-radius:var(--r);border-left:3px solid var(--gold)">
      勾選後儲存：該修別將<strong style="color:var(--ink)">強制加入</strong>指定考場的出場名單，<br>
      不受考場篩選條件、排除規則或樂器資料限制。<br>
      取消勾選儲存：從該考場名單中移除。
    </p>
    ${ALL_TYPES.map(({t,l,inst})=>{
      const assigned=[...inRooms[t]];
      const instLabel=inst?`<span style="color:var(--steel);font-size:10px;margin-left:4px">${iname(inst)}</span>`
                         :`<span style="color:var(--border);font-size:9px;margin-left:4px">（未填樂器）</span>`;
      const checkboxes=DB.rooms.map(r=>`
        <label style="display:inline-flex;align-items:center;gap:5px;padding:5px 12px;border:1px solid ${assigned.includes(r.id)?'var(--gold)':'var(--border)'};border-radius:var(--r);cursor:pointer;font-size:12px;background:${assigned.includes(r.id)?'var(--gold-bg)':'var(--white)'};margin:3px;transition:all .15s" onmousedown="this.style.background='var(--gold-bg)'">
          <input type="checkbox" data-srm-type="${t}" data-srm-room="${r.id}" ${assigned.includes(r.id)?'checked':''}
            style="accent-color:var(--gold);width:14px;height:14px"
            onchange="this.closest('label').style.borderColor=this.checked?'var(--gold)':'var(--border)';this.closest('label').style.background=this.checked?'var(--gold-bg)':'var(--white)'">
          ${r.name}
        </label>`).join('');
      return `<div style="border:1px solid var(--border);border-radius:var(--r);margin-bottom:10px;overflow:hidden">
        <div style="background:var(--cream);padding:7px 12px;display:flex;align-items:center;gap:6px">
          <span style="font-family:DM Mono,monospace;font-size:9px;letter-spacing:1.5px;font-weight:600">${l}</span>
          ${instLabel}
          ${!inst?`<span style="font-family:DM Mono,monospace;font-size:8px;color:var(--orange);background:#fff3cd;border:1px solid #ffc107;border-radius:10px;padding:1px 7px;margin-left:auto">無樂器仍可強制加入</span>`:''}
        </div>
        <div style="padding:10px 12px;display:flex;flex-wrap:wrap;gap:4px">${checkboxes||'<span style="font-size:11px;color:var(--muted);font-family:DM Mono,monospace">尚未設定任何考場</span>'}</div>
      </div>`;
    }).join('')}`;
  openOverlay('stu-room-modal');
}
window.openStuRoomModal=openStuRoomModal;

// ★ 儲存學生考場調整，強制寫入排程快照 + SCH_STATE extraEntries 雙軌同步
function saveStuRoomModal(stuId){
  const modal=document.getElementById('stu-room-modal');if(!modal)return;
  const s=DB.users.find(u=>u.id===stuId);if(!s)return;

  // 讀取所有勾選的 type → roomId 配對
  const checks=[...modal.querySelectorAll('[data-srm-type]')];
  const assignments={major:[],minor:[],elective:[]};
  checks.filter(cb=>cb.checked).forEach(cb=>{
    const t=cb.dataset.srmType, r=cb.dataset.srmRoom;
    if(assignments[t]&&!assignments[t].includes(r))assignments[t].push(r);
  });
  // 取消勾選的（原本有、現在沒有）
  const removedAssignments={major:[],minor:[],elective:[]};
  checks.filter(cb=>!cb.checked).forEach(cb=>{
    const t=cb.dataset.srmType, r=cb.dataset.srmRoom;
    if(removedAssignments[t]&&!removedAssignments[t].includes(r))removedAssignments[t].push(r);
  });

  // ── 1. 更新 DB.savedScheduleSnapshot ──
  const snap=DB.savedScheduleSnapshot||{};
  // 移除此學生所有舊紀錄
  Object.keys(snap).forEach(roomId=>{
    snap[roomId]=(snap[roomId]||[]).filter(e=>e.studentId!==stuId);
  });
  // 加入新紀錄（強制，不受樂器/篩選限制）
  const getInst=(t)=>s[t]?DB.instruments.items.find(i=>i.id===s[t]):null;
  const getCat=(t)=>{const i=getInst(t);return i?DB.instruments.categories.find(c=>c.id===i.cat):null;};
  ['major','minor','elective'].forEach(t=>{
    (assignments[t]||[]).forEach(roomId=>{
      if(!snap[roomId])snap[roomId]=[];
      const room=DB.rooms.find(r=>r.id===roomId)||{name:'—',location:''};
      const acKey=t==='elective'?'elec_ac':t+'_ac';
      const atKey=t==='elective'?'elec_at':t+'_at';
      const fcKey=t==='elective'?'elec_fc':t+'_fc';
      const ftKey=t==='elective'?'elec_ft':t+'_ft';
      const existingOrders=snap[roomId].map(e=>e.order||0);
      const nextOrder=existingOrders.length?Math.max(...existingOrders)+1:1;
      const instObj=getInst(t);
      snap[roomId].push({
        entryKey:stuId+'_'+t,studentId:stuId,name:s.name,class:s.class,seat:s.seat,
        instId:s[t]||'',instName:instObj?iname(instObj.id):'（無樂器）',
        catId:getCat(t)?.id||'',
        type:t,order:nextOrder,
        ac:s[acKey]||'',at:s[atKey]||'',fc:s[fcKey]||'',ft:s[ftKey]||'',
        roomId,roomName:room.name,roomLocation:room.location||'',
        _forceInclude:true,
      });
    });
  });
  DB.savedScheduleSnapshot=snap;

  // ── 2. 同步更新 SCH_STATE extraEntries / removedEntries（雙軌同步）──
  // 先清除此學生在所有考場的 extraEntries
  DB.rooms.forEach(room=>{
    const st=_SCH_ROOM_STATES[room.id];
    if(st){
      st.extraEntries=(st.extraEntries||[]).filter(ex=>ex.studentId!==stuId);
    }
  });
  SCH_STATE.extraEntries=(SCH_STATE.extraEntries||[]).filter(ex=>ex.studentId!==stuId);

  // 依新 assignments 加入 extraEntries（強制加入，不受排除規則影響）
  ['major','minor','elective'].forEach(t=>{
    (assignments[t]||[]).forEach(roomId=>{
      const entry={studentId:stuId,type:t,roomId,_forceInclude:true};
      // 寫入對應 _SCH_ROOM_STATES
      if(!_SCH_ROOM_STATES[roomId]){
        _SCH_ROOM_STATES[roomId]={
          catOrder:[],instOrder:[],
          typeOrder:[{key:'major',label:'主修',active:true},{key:'minor',label:'副修',active:true},{key:'elective',label:'選修',active:true}],
          classOrder:[],seatDir:1,extraEntries:[],removedEntries:new Set(),excludeRules:[],
        };
      }
      const st=_SCH_ROOM_STATES[roomId];
      // 清除 removedEntries 中的舊記錄
      st.removedEntries.delete(stuId+'_'+t);
      if(!st.extraEntries.some(ex=>ex.studentId===stuId&&ex.type===t)){
        st.extraEntries.push(entry);
      }
      // 若目前考場就是這個 room，也更新 SCH_STATE
      if(SCH_STATE.roomId===roomId||!SCH_STATE.roomId){
        SCH_STATE.removedEntries.delete(stuId+'_'+t);
        if(!SCH_STATE.extraEntries.some(ex=>ex.studentId===stuId&&ex.type===t)){
          SCH_STATE.extraEntries.push(entry);
        }
      }
    });
    // 取消勾選的考場：加入 removedEntries
    (removedAssignments[t]||[]).forEach(roomId=>{
      const st=_SCH_ROOM_STATES[roomId];
      if(st){
        st.extraEntries=(st.extraEntries||[]).filter(ex=>!(ex.studentId===stuId&&ex.type===t));
        st.removedEntries.add(stuId+'_'+t);
      }
      if(SCH_STATE.roomId===roomId){
        SCH_STATE.extraEntries=(SCH_STATE.extraEntries||[]).filter(ex=>!(ex.studentId===stuId&&ex.type===t));
        SCH_STATE.removedEntries.add(stuId+'_'+t);
      }
    });
  });

  // ── 3. 存入 Firebase ──
  if(window._FB){
    // ★ 修正 R9：寫入分拆的 scheduleSnapshots（與 schSaveSchedule 保持一致）
    Object.entries(snap).forEach(([roomId,entries])=>{
      fbSet('scheduleSnapshots',roomId,{entries:entries||[],_savedAt:new Date().toISOString()});
    });
    // 舊版相容（小於 800KB 才寫）
    try{
      const snapStr=JSON.stringify(snap);
      if(snapStr.length<800000)fbSet('scheduleState','snapshot',{data:snapStr});
    }catch(e){}
    // ★ 關鍵修正：同時寫入 scheduleState/main，把 _SCH_ROOM_STATES.extraEntries 持久化
    //    否則重新整理後 _SCH_ROOM_STATES 會被舊資料覆蓋，extraEntries 消失
    try{
      _saveRoomState(SCH_STATE.roomId);
      const stateData={};
      Object.entries(_SCH_ROOM_STATES).forEach(([rid,st])=>{
        stateData[rid]={
          catOrder:st.catOrder||[],instOrder:st.instOrder||[],
          typeOrder:st.typeOrder||[],classOrder:st.classOrder||[],
          seatDir:st.seatDir||1,
          extraEntries:st.extraEntries||[],
          removedEntries:[...(st.removedEntries||[])],
          excludeRules:st.excludeRules||[],
          manualOrder:st.manualOrder||[],
        };
      });
      fbSet('scheduleState','main',{data:JSON.stringify(stateData)});
    }catch(e){console.warn('[saveStuRoom] 寫入 scheduleState/main 失敗',e);}
    showToast(`${s.name} 考場已強制更新並同步 ✓`,'ok');
  } else {
    try{localStorage.setItem('scheduleSnapshot',JSON.stringify(snap));}catch(e){}
    showToast(`${s.name} 考場已更新（本機）✓`,'ok');
  }
  closeOverlay('stu-room-modal');

  // ── 4. 立即重新渲染所有相關頁面 ──
  renderSchedule();
  if(typeof renderAdminStudents==='function')renderAdminStudents();
  renderStuSchedule();
}
window.saveStuRoomModal=saveStuRoomModal;

// ════════════════════════════════════════════════
// ★ 排程結果 vs 已儲存／已發布名單：找出差異
// ════════════════════════════════════════════════
function _scheduleDiff(liveByRoom){
  const snap=DB.savedScheduleSnapshot||{};
  const hasSnapshot=Object.values(snap).some(a=>a&&a.length);
  const liveSet={},savedSet={};
  Object.entries(liveByRoom||{}).forEach(([rid,v])=>(v.entries||[]).forEach(e=>{const k=e.studentId+'_'+e.type;(liveSet[k]=liveSet[k]||[]).push(rid);}));
  Object.entries(snap).forEach(([rid,arr])=>(arr||[]).forEach(e=>{const k=e.studentId+'_'+e.type;(savedSet[k]=savedSet[k]||[]).push(rid);}));
  const items=[],byKey={};
  new Set([...Object.keys(liveSet),...Object.keys(savedSet)]).forEach(k=>{
    const a=(liveSet[k]||[]).slice().sort(),b=(savedSet[k]||[]).slice().sort();
    if(JSON.stringify(a)===JSON.stringify(b))return;
    const i=k.lastIndexOf('_');
    const it={key:k,sid:k.slice(0,i),type:k.slice(i+1),live:a,saved:b,kind:!b.length?'added':(!a.length?'removed':'moved')};
    items.push(it);byKey[k]=it;
  });
  // 名單相同、但出場順序不同的考場
  const orderRooms=[];
  DB.rooms.forEach(r=>{
    const lk=((liveByRoom||{})[r.id]?.entries||[]).map(e=>e.studentId+'_'+e.type);
    const sk=((snap[r.id])||[]).slice().sort((x,y)=>(x.order||0)-(y.order||0)).map(e=>e.studentId+'_'+e.type);
    if(!lk.length||lk.length!==sk.length)return;
    if(JSON.stringify(lk.slice().sort())!==JSON.stringify(sk.slice().sort()))return; // 名單不同的，已列在上面
    if(JSON.stringify(lk)!==JSON.stringify(sk))orderRooms.push({roomId:r.id,live:lk,saved:sk});
  });
  return {items,byKey,orderRooms,hasSnapshot};
}
// ════════════════════════════════════════════════
// ★ 排程健檢：找出「排程」與「已儲存名單」哪一邊不合理，並提供修復
//   判斷依據：各考場在「考場管理」設定的「考試樂器」。名單裡的學生樂器若不在該考場的考試樂器內，就標示為「不符」。
// ════════════════════════════════════════════════
function _schRoomState(roomId){
  if(SCH_STATE.roomId===roomId)return SCH_STATE;
  return _SCH_ROOM_STATES[roomId]||null;
}
function _roomHealth(room,liveEntries){
  const spec=_roomExamSpec(room);
  const st=_schRoomState(room.id);
  const snapArr=(DB.savedScheduleSnapshot||{})[room.id]||[];
  const instOf=e=>e.instId;
  const mism=arr=>spec.empty?0:arr.filter(e=>!spec.insts.has(instOf(e))).length;
  let filterDiff={extraCats:[],missingCats:[],extraInsts:[],missingInsts:[]};
  let hasState=!!st&&Array.isArray(st.catOrder)&&st.catOrder.length>0;
  if(hasState&&!spec.empty){
    const ca=new Set(st.catOrder.filter(c=>c.active).map(c=>c.id));
    const ia=new Set((st.instOrder||[]).filter(i=>i.active).map(i=>i.id));
    filterDiff.extraCats=[...ca].filter(c=>!spec.cats.has(c));
    filterDiff.missingCats=[...spec.cats].filter(c=>!ca.has(c));
    // 細項只看「已勾大項」底下的差異
    const known=new Set((st.instOrder||[]).map(i=>i.id));
    const catOf=id=>(DB.instruments.items.find(x=>x.id===id)||{}).cat;
    filterDiff.extraInsts=[...ia].filter(i=>ca.has(catOf(i))&&!spec.insts.has(i));       // 只看「已勾大項」底下多勾的
    filterDiff.missingInsts=[...spec.insts].filter(i=>known.has(i)&&ca.has(catOf(i))&&!ia.has(i));
  }
  const rmv=st&&st.removedEntries;
  return {
    room,spec,hasState,filterDiff,
    liveN:liveEntries.length,savedN:snapArr.length,
    liveMismatch:mism(liveEntries),savedMismatch:mism(snapArr),
    forcedN:st?(st.extraEntries||[]).length:0,
    forcedMismatch:st&&!spec.empty?(st.extraEntries||[]).filter(x=>{const u=DB.users.find(z=>z.id===x.studentId);return !u||!spec.insts.has(u[x.type]);}).length:0,
    removedN:rmv instanceof Set?rmv.size:(Array.isArray(rmv)?rmv.length:0),
  };
}
function openScheduleHealthModal(){
  let by;try{by=_computeLiveScheduleByRoom();}catch(e){by={};}
  _lastLiveBy=by;
  const rows=DB.rooms.map(r=>_roomHealth(r,(by[r.id]&&by[r.id].entries)||[]));
  const cn=id=>escHtml((DB.instruments.categories.find(c=>c.id===id)||{}).name||id);
  const inm=id=>escHtml((DB.instruments.items.find(i=>i.id===id)||{}).name||id);
  const totLiveBad=rows.reduce((a,r)=>a+r.liveMismatch,0),totSavedBad=rows.reduce((a,r)=>a+r.savedMismatch,0);
  const d=_scheduleDiff(by);
  const filterTxt=r=>{
    if(r.spec.empty)return '<span style="color:var(--muted)">未設定考試樂器</span>';
    if(!r.hasState)return '<span style="color:var(--sage)">✓ 尚無自訂篩選（依考試樂器）</span>';
    const f=r.filterDiff;const parts=[];
    if(f.extraCats.length)parts.push('多勾大項：'+f.extraCats.map(cn).join('、'));
    if(f.missingCats.length)parts.push('少勾大項：'+f.missingCats.map(cn).join('、'));
    if(f.extraInsts.length)parts.push('多勾細項：'+f.extraInsts.slice(0,6).map(inm).join('、')+(f.extraInsts.length>6?'…':''));
    if(f.missingInsts.length)parts.push('少勾細項：'+f.missingInsts.slice(0,6).map(inm).join('、')+(f.missingInsts.length>6?'…':''));
    return parts.length?`<span style="color:var(--rust)">✗ ${parts.join('；')}</span>`:'<span style="color:var(--sage)">✓ 與考試樂器一致</span>';
  };
  const bad=n=>n?`<strong style="color:var(--rust)">${n}</strong>`:'0';
  let modal=document.getElementById('sch-health-modal');
  if(!modal){modal=document.createElement('div');modal.className='overlay';modal.id='sch-health-modal';document.body.appendChild(modal);}
  modal.innerHTML=`<div class="modal" style="max-width:1020px">
    <div class="modal-h"><span>🩺 排程健檢 <span style="font-size:10px;font-weight:400;color:var(--muted)">（程式版本 ${escHtml(window.APP_VERSION||"?")}）</span></span><button class="modal-x" onclick="closeOverlay('sch-health-modal')">✕</button></div>
    <div style="padding:2px 2px 8px;max-height:72vh;overflow:auto">
      <div style="font-size:12px;line-height:1.9;padding:9px 12px;background:var(--cream);border-left:3px solid var(--gold);margin-bottom:10px">
        <strong>怎麼看：</strong>以各考場在「考場管理」設定的<strong>考試樂器</strong>為準，名單裡學生的樂器若不在該考場的考試樂器內就算「不符」。<br>
        目前：<strong>排程</strong>共 <strong>${rows.reduce((a,r)=>a+r.liveN,0)}</strong> 筆、不符 ${bad(totLiveBad)} 筆；<strong>已儲存名單</strong>共 <strong>${rows.reduce((a,r)=>a+r.savedN,0)}</strong> 筆、不符 ${bad(totSavedBad)} 筆；兩邊有 <strong>${d.items.length}</strong> 筆考場不同${d.orderRooms.length?`、${d.orderRooms.length} 個考場順序不同`:''}。<br>
        ${totSavedBad>totLiveBad?'👉 <strong>已儲存名單</strong>的「不符」比較多：多半是舊版演算法存下的結果，確認排程正確後按「儲存排程」即可蓋掉。':''}
        ${totLiveBad>totSavedBad?'👉 <strong>排程</strong>的「不符」比較多：多半是排程裡殘留舊的篩選勾選或手動加入，請用下方「重設篩選」「清除手動」修正。':''}
        ${(totLiveBad===0&&totSavedBad===0)?'👉 兩邊都沒有不符考試樂器的學生；差異可能來自班級篩選、手動調整或排序，請到「查看哪裡不同」看明細。':''}
      </div>
      <table style="width:100%;border-collapse:collapse;font-size:12px">
        <thead><tr style="background:var(--cream);text-align:left">
          <th style="padding:6px 8px">考場</th><th style="padding:6px 8px">考試樂器</th>
          <th style="padding:6px 8px;text-align:center">排程<br>人數／不符</th><th style="padding:6px 8px;text-align:center">已儲存<br>人數／不符</th>
          <th style="padding:6px 8px">排程篩選 vs 考試樂器</th><th style="padding:6px 8px;text-align:center">手動加入<br>（不符）／移除</th><th style="padding:6px 8px">修復</th></tr></thead>
        <tbody>${rows.map(r=>`<tr style="border-bottom:1px solid var(--border);vertical-align:top">
          <td style="padding:6px 8px;white-space:nowrap"><strong>${escHtml(r.room.name||r.room.id)}</strong></td>
          <td style="padding:6px 8px;max-width:200px;font-size:11px">${_roomExamLabel(r.room)}</td>
          <td style="padding:6px 8px;text-align:center">${r.liveN}／${bad(r.liveMismatch)}</td>
          <td style="padding:6px 8px;text-align:center">${r.savedN}／${bad(r.savedMismatch)}</td>
          <td style="padding:6px 8px;font-size:11px;max-width:240px">${filterTxt(r)}</td>
          <td style="padding:6px 8px;text-align:center">${r.forcedN}（${bad(r.forcedMismatch)}）／${r.removedN}</td>
          <td style="padding:6px 8px;white-space:nowrap">
            ${(!r.spec.empty&&r.hasState)?`<button class="btn btn-o btn-xs" onclick="schHealthResetFilter('${r.room.id}')" title="大項／細項勾選改成與考試樂器一致">重設篩選</button> `:''}
            ${(r.forcedN||r.removedN)?`<button class="btn btn-o btn-xs" onclick="schHealthClearManual('${r.room.id}')" title="清除此考場的手動加入／手動移除">清除手動</button>`:''}
          </td></tr>`).join('')}</tbody></table>
    </div>
    <div class="modal-ft" style="flex-wrap:wrap;gap:8px">
      <button class="btn btn-s" onclick="closeOverlay('sch-health-modal')">關閉</button>
      <button class="btn btn-o" onclick="openScheduleDiffModal()">🔍 查看哪裡不同</button>
      <button class="btn btn-o" onclick="schHealthResetAllFilters()">① 全部考場：篩選改成與考試樂器一致</button>
      <button class="btn btn-d" onclick="schHealthClearAllManual()">② 清除全部考場的手動加入／移除</button>
      <button class="btn btn-g" onclick="closeOverlay('sch-health-modal');schSaveSchedule()">③ 儲存排程（發布到評審／監考）</button>
    </div>
  </div>`;
  openOverlay('sch-health-modal');
}
function _schHealthAfter(msg){
  _saveRoomState(SCH_STATE.roomId);
  _schAutoPersist();
  try{renderSchCatUI();renderSchInstUI();}catch(e){}
  try{renderSchedule();}catch(e){}
  try{renderAdminStudents();}catch(e){}
  openScheduleHealthModal();
  if(msg)showToast(msg,'ok');
}
function schHealthResetFilter(roomId){
  const room=DB.rooms.find(r=>r.id===roomId);if(!room)return;
  _syncRoomStateToExam(room);
  _schHealthAfter('已把「'+(room.name||roomId)+'」的篩選改成與考試樂器一致');
}
function schHealthResetAllFilters(){
  if(!confirm('把「所有已設定考試樂器的考場」的大項／細項篩選，改成與考試樂器一致？\n（班級、修別、排序、手動加入／移除不會動）'))return;
  let n=0;
  DB.rooms.forEach(r=>{if(!_roomExamSpec(r).empty){_syncRoomStateToExam(r);n++;}});
  _schHealthAfter('已重設 '+n+' 個考場的篩選');
}
function _clearManualOf(roomId){
  const st=_schRoomState(roomId);if(!st)return 0;
  const n=(st.extraEntries||[]).length;
  st.extraEntries=[];
  st.removedEntries=(st.removedEntries instanceof Set)?new Set():[];
  return n;
}
function schHealthClearManual(roomId){
  const room=DB.rooms.find(r=>r.id===roomId);
  if(!confirm('清除「'+(room?room.name:roomId)+'」所有手動加入與手動移除？\n（手動指派的特例學生會回到依篩選條件自動分配）'))return;
  _clearManualOf(roomId);
  _schHealthAfter('已清除手動設定');
}
function schHealthClearAllManual(){
  if(!confirm('清除「全部考場」的手動加入與手動移除？\n手動指派的特例（例如要考兩次的學生）也會被清掉，之後需要再手動加入。確定嗎？'))return;
  let n=0;DB.rooms.forEach(r=>{n+=_clearManualOf(r.id);});
  _schHealthAfter('已清除 '+n+' 筆手動加入');
}
window.openScheduleHealthModal=openScheduleHealthModal;
window.schHealthResetFilter=schHealthResetFilter;window.schHealthResetAllFilters=schHealthResetAllFilters;
window.schHealthClearManual=schHealthClearManual;window.schHealthClearAllManual=schHealthClearAllManual;

function openScheduleDiffModal(){
  const by=_lastLiveBy||_computeLiveScheduleByRoom();
  const d=_scheduleDiff(by);
  const rn=id=>escHtml((DB.rooms.find(r=>r.id===id)||{}).name||id);
  const rl=a=>a.length?a.map(rn).join('、'):'<span style="color:var(--border)">（無）</span>';
  const nm=sid=>{const u=DB.users.find(x=>x.id===sid);return u?`<strong>${escHtml(u.name)}</strong> <span style="font-size:10px;color:var(--muted)">${escHtml(u.class||'')}·${escHtml(String(u.seat||''))}</span>`:escHtml(sid);};
  const inst=(sid,t)=>{const u=DB.users.find(x=>x.id===sid);return typeName(t)+(u&&u[t]?'·'+escHtml(iname(u[t])):'');};
  const kindTxt={added:'<span style="color:var(--steel)">排程新增</span>',removed:'<span style="color:var(--rust)">排程已移除</span>',moved:'<span style="color:var(--gold)">考場不同</span>'};
  const items=d.items.slice().sort((a,b)=>{
    const ua=DB.users.find(u=>u.id===a.sid)||{},ub=DB.users.find(u=>u.id===b.sid)||{};
    return DB.classes.indexOf(ua.class)-DB.classes.indexOf(ub.class)||(ua.seat||0)-(ub.seat||0);
  });
  const nameOf=k=>{const i=k.lastIndexOf('_');const u=DB.users.find(x=>x.id===k.slice(0,i));return (u?u.name:k.slice(0,i))+'（'+typeName(k.slice(i+1))+'）';};
  let modal=document.getElementById('sch-diff-modal');
  if(!modal){modal=document.createElement('div');modal.className='overlay';modal.id='sch-diff-modal';document.body.appendChild(modal);}
  modal.innerHTML=`<div class="modal" style="max-width:820px">
    <div class="modal-h"><span>🔍 排程結果 vs 已儲存名單：差異明細</span><button class="modal-x" onclick="closeOverlay('sch-diff-modal')">✕</button></div>
    <div style="padding:2px 2px 8px;max-height:68vh;overflow:auto">
      ${!d.hasSnapshot?'<div style="padding:10px 12px;background:var(--cream);border-left:3px solid var(--gold);font-size:12px;margin-bottom:10px">尚未「儲存排程」過，所以排程結果全部都算「新增」。</div>':''}
      <div style="font-size:12px;color:var(--muted);margin-bottom:8px">共 <strong>${items.length}</strong> 筆（學生×修別）的考場不同${d.orderRooms.length?`；另有 <strong>${d.orderRooms.length}</strong> 個考場名單相同、但出場順序不同`:''}。</div>
      ${items.length?`<table style="width:100%;border-collapse:collapse;font-size:12px">
        <thead><tr style="background:var(--cream);text-align:left"><th style="padding:6px 8px">學生</th><th style="padding:6px 8px">修別</th><th style="padding:6px 8px">已儲存／已發布</th><th style="padding:6px 8px">排程結果（目前）</th><th style="padding:6px 8px">差異</th></tr></thead>
        <tbody>${items.map(it=>`<tr style="border-bottom:1px solid var(--border)"><td style="padding:6px 8px;white-space:nowrap">${nm(it.sid)}</td><td style="padding:6px 8px;white-space:nowrap">${inst(it.sid,it.type)}</td><td style="padding:6px 8px">${rl(it.saved)}</td><td style="padding:6px 8px">${rl(it.live)}</td><td style="padding:6px 8px;white-space:nowrap">${kindTxt[it.kind]}</td></tr>`).join('')}</tbody></table>`:'<div style="padding:10px;color:var(--muted);font-size:12px">所有學生的考場都相同。</div>'}
      ${d.orderRooms.length?`<div style="margin-top:14px;font-weight:700;font-size:13px">出場順序不同的考場</div>
        ${d.orderRooms.map(o=>`<div style="margin:6px 0;padding:8px 10px;background:var(--cream);border-radius:var(--r);font-size:12px;line-height:1.8"><strong>${rn(o.roomId)}</strong>（共 ${o.live.length} 筆）<br>已儲存前 3 位：${o.saved.slice(0,3).map(nameOf).map(escHtml).join('、')}<br>排程前 3 位：${o.live.slice(0,3).map(nameOf).map(escHtml).join('、')}</div>`).join('')}`:''}
      <div style="margin-top:12px;font-size:11px;color:var(--muted);line-height:1.7">確認排程結果正確後，到「考試排程」按「儲存排程」，學生、老師、評審與監考才會看到新的結果。</div>
    </div>
    <div class="modal-ft"><button class="btn btn-s" onclick="closeOverlay('sch-diff-modal')">關閉</button>
      <button class="btn btn-o" onclick="closeOverlay('sch-diff-modal');openScheduleHealthModal()">🩺 排程健檢／修復</button>
      <button class="btn btn-p" onclick="closeOverlay('sch-diff-modal');[...document.querySelectorAll('#nav *')].find(e=>e.textContent.trim()==='考試排程')?.click()">前往考試排程 →</button></div>
  </div>`;
  openOverlay('sch-diff-modal');
}
window.openScheduleDiffModal=openScheduleDiffModal;

function renderAdminStudents(){
  const tbody=document.getElementById('admin-stu-tbody');if(!tbody)return;
  // ★ 同步更新班級下拉選單（確保切換有效）
  const acf=document.getElementById('admin-class-filter');
  if(acf){
    const prev=acf.value;
    while(acf.options.length>1)acf.remove(1);
    DB.classes.forEach(c=>acf.appendChild(new Option(c,c)));
    if(DB.classes.includes(prev))acf.value=prev;
  }
  // ★ #4 同步班級快速按鈕
  const btnBar=document.getElementById('stu-class-btns');
  if(btnBar){
    btnBar.innerHTML='<button class="btn btn-sm '+((!acf||!acf.value)?'btn-p':'btn-s')+'" onclick="adminStuFilterClass(\'\',this)">全部班級</button>';
    DB.classes.forEach(c=>{
      const b=document.createElement('button');
      b.className='btn btn-sm '+(acf&&acf.value===c?'btn-p':'btn-s');
      b.textContent=c;
      b.onclick=function(){adminStuFilterClass(c,this);};
      btnBar.appendChild(b);
    });
  }
  const cf=acf?.value||'';
  const instF=document.getElementById('admin-inst-filter')?.value||'';
  let stus=students().filter(s=>!cf||s.class===cf);
  if(instF)stus=stus.filter(s=>s.major===instF||s.minor===instF||s.elective===instF);
  // ★ Fix: sort by class order first, then seat
  stus=stus.sort((a,b)=>{
    const ci=DB.classes.indexOf(a.class)-DB.classes.indexOf(b.class);
    if(ci!==0)return ci;
    return (a.seat||0)-(b.seat||0);
  });
  if(!stus.length){
    tbody.innerHTML='<tr><td colspan="9" style="text-align:center;padding:20px;color:var(--muted);font-family:\'DM Mono\',monospace;font-size:11px">此班級無學生資料</td></tr>';
    return;
  }
  // ★ 建立學生→考場對照表（從快照）
  // 同時支援 snap.roomId 欄位和外層 key 兩種來源，確保對得上
  const stuRoomMap={};
  const snapData=DB.savedScheduleSnapshot||{};
  // ★ 以「考試排程」目前的結果為準（先排程，學生名單再看到考場；有誤再用「調整考場」手動改）
  const _live=_liveStudentRoomIds();
  if(_live){
    Object.entries(_live).forEach(([sid,m])=>{
      stuRoomMap[sid]={};
      ['major','minor','elective'].forEach(t=>{stuRoomMap[sid][t]=m[t].map(rid=>DB.rooms.find(r=>r.id===rid)?.name||rid);});
    });
  }
  (_live?[]:Object.entries(snapData)).forEach(([outerRoomId,snaps])=>{
    if(!snaps||!snaps.length)return;
    (snaps).forEach(snap=>{
      // roomId 優先用 snap.roomId，fallback 外層 key
      const roomId=snap.roomId||outerRoomId;
      const rName=DB.rooms.find(r=>r.id===roomId)?.name
                ||DB.rooms.find(r=>r.id===outerRoomId)?.name
                ||(snap.roomName||roomId);
      if(!stuRoomMap[snap.studentId])stuRoomMap[snap.studentId]={major:[],minor:[],elective:[]};
      const t=snap.type;
      if((t==='major'||t==='minor'||t==='elective')&&!stuRoomMap[snap.studentId][t].includes(rName)){
        stuRoomMap[snap.studentId][t].push(rName);
      }
    });
  });
  const _diffInfo=(_live&&_lastLiveBy)?_scheduleDiff(_lastLiveBy):null;
  const _dm=(sid,t)=>{const it=_diffInfo&&_diffInfo.byKey[sid+'_'+t];if(!it)return '';const rn=a=>a.map(id=>(DB.rooms.find(r=>r.id===id)||{}).name||id).join('、')||'無';return ` <span style="color:var(--rust);cursor:help" title="已儲存／已發布：${escHtml(rn(it.saved))}">⚠</span>`;};
  { // ★ 提示：顯示的是排程即時結果；與已儲存名單不同時提醒要儲存
    const tbl=tbody.closest('table');let note=document.getElementById('stu-room-note');
    if(tbl&&!note){note=document.createElement('div');note.id='stu-room-note';note.style.cssText='margin:0 0 8px;padding:8px 12px;background:var(--cream);border-left:3px solid var(--gold);font-size:12px;line-height:1.8';tbl.parentNode.insertBefore(note,tbl);}
    if(note){
      let diff=0,ordN=0;
      if(_live&&_diffInfo){diff=_diffInfo.items.length;ordN=_diffInfo.orderRooms.length;}
      note.innerHTML='ℹ 「考場」欄顯示的是<strong>「考試排程」目前的排程結果</strong>；若有誤，請到考試排程修正，或在該生按「✎ 調整考場」手動指定。'+((diff||ordN)?`<br><span style="color:var(--rust)">⚠ 與已儲存／已發布的名單有 ${diff} 筆（學生×修別）考場不同${ordN?`、${ordN} 個考場出場順序不同`:''}，請到「考試排程」按「儲存排程」後，學生與老師才會看到新的結果。</span> <button class="btn btn-o btn-xs" onclick="openScheduleDiffModal()">🔍 查看哪裡不同</button> <button class="btn btn-o btn-xs" onclick="openScheduleHealthModal()">🩺 排程健檢</button>`:'');
      if(_lastLiveBy){ // ★ 排程本身有不合理（學生樂器不在考場考試樂器內）時，主動提醒
        let _bad=0;
        DB.rooms.forEach(r=>{const sp=_roomExamSpec(r);if(sp.empty)return;((_lastLiveBy[r.id]||{}).entries||[]).forEach(e=>{if(!sp.insts.has(e.instId))_bad++;});});
        if(_bad)note.insertAdjacentHTML('beforeend',`<br><span style="color:var(--rust)">⚠ 排程中有 ${_bad} 筆學生的樂器不在該考場的「考試樂器」內（常是舊版殘留的篩選或手動加入），建議按「🩺 排程健檢」檢查修復。</span> <button class="btn btn-o btn-xs" onclick="openScheduleHealthModal()">🩺 排程健檢</button>`);
      }
    }
  }
  tbody.innerHTML=stus.map(s=>{
    const rm=stuRoomMap[s.id]||{major:[],minor:[],elective:[]};
    const roomLines=[
      s.major?`<div style="font-size:10px;font-family:DM Mono,monospace;line-height:1.7"><span style="color:var(--muted);letter-spacing:.5px">主</span> ${rm.major.length?rm.major.join('、'):'<span style="color:var(--border)">未分配</span>'}${_dm(s.id,'major')}</div>`:'',
      s.minor?`<div style="font-size:10px;font-family:DM Mono,monospace;line-height:1.7"><span style="color:var(--muted);letter-spacing:.5px">副</span> ${rm.minor.length?rm.minor.join('、'):'<span style="color:var(--border)">未分配</span>'}${_dm(s.id,'minor')}</div>`:'',
      s.elective?`<div style="font-size:10px;font-family:DM Mono,monospace;line-height:1.7"><span style="color:var(--muted);letter-spacing:.5px">選</span> ${rm.elective.length?rm.elective.join('、'):'<span style="color:var(--border)">未分配</span>'}${_dm(s.id,'elective')}</div>`:'',
    ].filter(Boolean);
    const roomCell=`<div style="display:flex;flex-direction:column;gap:1px">${roomLines.join('')}</div><button class="btn btn-s btn-xs" style="margin-top:4px;font-size:8px" onclick="openStuRoomModal('${s.id}')">✎ 調整考場</button>`;
    return `<tr>
    <td style="text-align:center"><input type="checkbox" class="stu-chk" data-id="${s.id}" onchange="updateBulkBar('student')" style="cursor:pointer;width:14px;height:14px"></td>
    <td><strong style="color:var(--ink)">${s.class}</strong></td>
    <td style="font-family:DM Mono,monospace;font-size:12px;color:var(--ink)">${s.seat}</td>
    <td><strong style="color:var(--ink)">${s.name}</strong></td>
    <td style="color:var(--ink)">${iname(s.major)||'—'}</td>
    <td style="color:var(--muted)">${iname(s.minor)||'—'}</td>
    <td style="color:var(--muted)">${iname(s.elective)||'—'}</td>
    <td style="vertical-align:top;padding-top:5px">${roomCell}</td>
    <td style="text-align:center"><span class="dot ${s.repDone?'dg':'dr'}" title="${s.repDone?'已填報':'未填報'}"></span></td>
    <td style="text-align:center"><span class="dot ${_teaStuDone(s)?'dg':'dr'}" title="${_teaStuDone(s)?'已評量':'未評量'}"></span></td>
    <td><div class="bg"><button class="btn btn-s btn-xs" onclick="editUser('${s.id}')">編輯</button><button class="btn btn-s btn-xs" onclick="resetUserPwd('${s.id}')">重置</button><button class="btn btn-d btn-xs" onclick="deleteUser('${s.id}')">刪</button></div></td>
  </tr>`;}).join('');
  // 每次重繪後重設全選狀態
  const allChk=document.getElementById('stu-chk-all');
  if(allChk)allChk.checked=false;
  updateBulkBar('student');
}

// ★ 專長樂器：解析 id → 顯示名稱與所屬大項（相容舊資料的大項 id 與新的細項樂器 id）
function _specInfo(id){
  const cats=DB.instruments.categories||[];
  const items=DB.instruments.items||[];
  const item=items.find(i=>i.id===id);
  if(item){
    const cat=cats.find(c=>c.id===item.cat);
    return {name:item.name, catId:item.cat||'', catName:cat?.name||'', catOrder:cats.findIndex(c=>c.id===item.cat)};
  }
  const cat=cats.find(c=>c.id===id);
  if(cat)return {name:cat.name+'（大項）', catId:cat.id, catName:cat.name, catOrder:cats.findIndex(c=>c.id===cat.id)};
  return {name:id, catId:'', catName:'', catOrder:999};
}

// ★ 專長樂器下拉選項：依大項分組列出細項樂器
function _specSelectOptions(){
  const cats=DB.instruments.categories||[];
  const items=DB.instruments.items||[];
  let html='<option value="">— 選擇樂器 —</option>';
  cats.forEach(c=>{
    const group=items.filter(i=>i.cat===c.id);
    if(!group.length)return;
    html+=`<optgroup label="${c.name}">${group.map(i=>`<option value="${i.id}">${i.name}</option>`).join('')}</optgroup>`;
  });
  const orphan=items.filter(i=>!cats.some(c=>c.id===i.cat));
  if(orphan.length)html+=`<optgroup label="其他">${orphan.map(i=>`<option value="${i.id}">${i.name}</option>`).join('')}</optgroup>`;
  return html;
}
window._specSelectOptions=_specSelectOptions;

// ★ 編輯視窗：渲染專長標籤
function _renderEmSpecChips(){
  const el=document.getElementById('em-spec-chips');if(!el)return;
  const sp=ST._emSpecs||[];
  el.innerHTML=sp.length?sp.map(id=>{
    const info=_specInfo(id);
    return `<span class="badge b-major" style="display:inline-flex;align-items:center;gap:4px;font-size:10px">${info.name}<button type="button" onclick="emRemoveSpec('${id}')" style="background:none;border:none;cursor:pointer;color:inherit;font-size:12px;line-height:1;padding:0">✕</button></span>`;
  }).join(''):'<span style="font-size:11px;color:var(--muted)">尚未設定專長</span>';
}
window._renderEmSpecChips=_renderEmSpecChips;

function emAddSpec(){
  const sel=document.getElementById('em-spec-add');
  const v=sel?.value;
  if(!v){showToast('請先選擇樂器','err');return;}
  if(!ST._emSpecs)ST._emSpecs=[];
  if(ST._emSpecs.includes(v)){showToast('已在專長清單中','warn');return;}
  ST._emSpecs.push(v);
  sel.value='';
  _renderEmSpecChips();
}
window.emAddSpec=emAddSpec;

function emRemoveSpec(id){
  ST._emSpecs=(ST._emSpecs||[]).filter(x=>x!==id);
  _renderEmSpecChips();
}
window.emRemoveSpec=emRemoveSpec;

// ★ 取得某專長 id 的「全域樂器順序」index：先依大項順序，再依大項內細項順序
//   讓「依樂器別」排序符合樂器設定裡的細項排列；回傳大數值代表排最後
function _specGlobalOrder(id){
  const cats=DB.instruments.categories||[];
  const items=DB.instruments.items||[];
  const item=items.find(i=>i.id===id);
  if(item){
    const ci=cats.findIndex(c=>c.id===item.cat);
    const itemsInCat=items.filter(i=>i.cat===item.cat);
    const ii=itemsInCat.findIndex(i=>i.id===id);
    return (ci<0?999:ci)*1000 + (ii<0?999:ii);
  }
  // 舊資料：存的是大項 id
  const ci=cats.findIndex(c=>c.id===id);
  return (ci<0?999:ci)*1000 + 999;
}

// ★ 渲染「篩選專長」下拉（依大項分組列出細項樂器）
function teaSpecFilterChanged(){ renderAdminTeachers(); }
window.teaSpecFilterChanged=teaSpecFilterChanged;

function _renderTeaSpecFilter(keepVal){
  const sel=document.getElementById('tea-spec-filter');if(!sel)return;
  const cur=keepVal!==undefined?keepVal:(sel.value||'');
  const cats=DB.instruments.categories||[];
  const items=DB.instruments.items||[];
  let html='<option value="">全部專長</option><option value="__none__">尚未設定專長</option>';
  cats.forEach(c=>{
    const group=items.filter(i=>i.cat===c.id);
    if(!group.length)return;
    html+=`<optgroup label="${c.name}">${group.map(i=>`<option value="${i.id}">${i.name}</option>`).join('')}</optgroup>`;
  });
  sel.innerHTML=html;
  sel.value=cur; // 保留目前選擇
}
window._renderTeaSpecFilter=_renderTeaSpecFilter;

let _teaSortDir=1; // 1=筆畫正序 -1=倒序
let _teaSortMode='stroke'; // 'stroke' = 依姓名筆畫；'inst' = 依專長樂器別順序
function sortTeaList(dir){
  _teaSortDir=dir;
  _teaSortMode='stroke';
  document.getElementById('tea-sort-asc').className='btn btn-sm '+(dir===1?'btn-p':'btn-s');
  document.getElementById('tea-sort-desc').className='btn btn-sm '+(dir===-1?'btn-p':'btn-s');
  document.getElementById('tea-sort-inst').className='btn btn-sm btn-s';
  renderAdminTeachers();
}
window.sortTeaList=sortTeaList;
// ★ 依「樂器大項」設定順序排序（同樂器別內再依姓名筆畫排序）；無專長設定者排最後
function sortTeaListByInst(){
  _teaSortMode='inst';
  document.getElementById('tea-sort-asc').className='btn btn-sm btn-s';
  document.getElementById('tea-sort-desc').className='btn btn-sm btn-s';
  document.getElementById('tea-sort-inst').className='btn btn-sm btn-p';
  renderAdminTeachers();
}
window.sortTeaListByInst=sortTeaListByInst;
function renderAdminTeachers(){
  const tbody=document.getElementById('admin-tea-tbody');if(!tbody)return;
  // ★ 先讀取目前篩選值，再重建下拉（重建會清掉 value，需先存後復原）
  const filter=document.getElementById('tea-spec-filter')?.value||'';
  _renderTeaSpecFilter(filter);
  let list=teachers().slice();
  // ★ 篩選專長
  if(filter==='__none__'){
    list=list.filter(t=>!(t.specialtyInsts&&t.specialtyInsts.length));
  } else if(filter){
    list=list.filter(t=>(t.specialtyInsts||[]).includes(filter));
  }
  let sorted;
  if(_teaSortMode==='inst'){
    // ★ 依「全域樂器順序」（大項順序 → 大項內細項順序）排序
    sorted=list.sort((a,b)=>{
      const ao=Math.min(...((a.specialtyInsts&&a.specialtyInsts.length)?a.specialtyInsts.map(_specGlobalOrder):[999999]));
      const bo=Math.min(...((b.specialtyInsts&&b.specialtyInsts.length)?b.specialtyInsts.map(_specGlobalOrder):[999999]));
      if(ao!==bo)return ao-bo;
      return a.name.localeCompare(b.name,'zh-TW-u-co-stroke');
    });
  } else {
    sorted=list.sort((a,b)=>_teaSortDir*(a.name.localeCompare(b.name,'zh-TW-u-co-stroke')));
  }
  tbody.innerHTML=sorted.map(t=>{
    const specHtml=(t.specialtyInsts||[]).map(id=>{
      const info=_specInfo(id);
      return `<span class="badge b-major" style="font-size:9px" title="${info.catName}">${info.name}</span>`;
    }).join(' ')||'<span style="color:var(--border);font-size:11px">—</span>';
    const rawStuIds=DB.teacherStudents[t.id]||[];
    // ★ 聯動修正：過濾孤兒 ID（對應學生已被刪除），並自動清理 Firebase
    const validStuIds=rawStuIds.filter(sid=>DB.users.find(u=>u.id===sid));
    const orphanCount=rawStuIds.length-validStuIds.length;
    if(orphanCount>0){
      DB.teacherStudents[t.id]=validStuIds;
      fbSet('teacherStudents',t.id,{list:validStuIds});
    }
    const _selfIds=Object.keys(_selfStudentsOf(t.id)).filter(sid=>!validStuIds.includes(sid)&&DB.users.find(u=>u.id===sid));
    const myStus=(validStuIds.map(sid=>DB.users.find(u=>u.id===sid)?.name||'').filter(Boolean).join('、')||'尚未設定')+(_selfIds.length?`<div style="font-size:10px;color:var(--steel);margin-top:2px">＋老師自行新增 ${_selfIds.length} 位：${_selfIds.map(sid=>escHtml(DB.users.find(u=>u.id===sid).name)).join('、')}</div>`:'');
    return `<tr>
    <td style="text-align:center"><input type="checkbox" class="tea-chk" data-id="${t.id}" onchange="updateBulkBar('teacher')" style="cursor:pointer;width:14px;height:14px"></td>
    <td><strong>${t.name}</strong></td>
    <td style="font-family:\'DM Mono\',monospace;font-size:11px">${t.account}</td>
    <td style="font-size:12px">${specHtml}</td>
    <td style="font-size:12px;color:var(--muted);max-width:220px">${myStus}</td>
    <td style="font-size:12px;max-width:200px">${_teaRoomsCellHtml(t)}</td>
    <td><div class="bg">
      <button class="btn btn-b btn-xs" onclick="openTeaStuModal('${t.id}')">指導的學生</button>
      <button class="btn btn-o btn-xs" onclick="openTeaScopeModal('${t.id}')" title="修改此教師負責的學生修別，以及可勾選的評分考場">修別／考場</button>
      <button class="btn btn-s btn-xs" onclick="editUser('${t.id}')">編輯</button>
      <button class="btn btn-s btn-xs" onclick="resetUserPwd('${t.id}')">重置密碼</button>
      <button class="btn btn-d btn-xs" onclick="deleteUser('${t.id}')">刪</button>
    </div></td>
  </tr>`;}).join('');
  // 每次重繪後重設全選狀態
  const allChk=document.getElementById('tea-chk-all');
  if(allChk)allChk.checked=false;
  updateBulkBar('teacher');
}

// ════════════════════════════════════════════════
// ★ 教師「負責修別」與「可勾選考場」管理（管理員 → 人員管理 → 教師名單）
// ════════════════════════════════════════════════
function _teaRoomsCellHtml(t){
  const r=_jsupRoomsForTeacherObj(t);
  if(r.manual){
    if(!r.rooms.length)return '<span class="badge" style="font-size:9px;background:rgba(122,39,24,.12);color:var(--rust)">手動：不需報名</span>';
    return '<span class="badge b-minor" style="font-size:9px" title="管理員手動指定">手動</span> '+r.rooms.map(x=>escHtml(x.name||x.id)).join('、');
  }
  if(r.none)return '<span style="color:var(--rust)" title="各考場的考試樂器都不含此教師的專長">無對應考場（請檢查考場的考試樂器）</span>';
  if(!r.filtered)return '<span style="color:var(--muted)" title="尚未設定專長，或考場尚未設定考試樂器，預設全部考場">全部考場（未比對）</span>';
  return '<span class="badge b-major" style="font-size:9px" title="依專長／考場大項自動比對">自動</span> '+r.rooms.map(x=>escHtml(x.name||x.id)).join('、');
}
function _teaTypeRows(t){
  const ids=_teaMyStudentIds(t.id).filter(sid=>DB.users.find(u=>u.id===sid));
  const stus=ids.map(sid=>DB.users.find(u=>u.id===sid))
    .sort((a,b)=>DB.classes.indexOf(a.class)-DB.classes.indexOf(b.class)||(a.seat||0)-(b.seat||0));
  const rows=[];
  stus.forEach(s=>['major','minor','elective'].forEach(k=>{
    if(!s[k])return;
    const info=_resolveTeacherForType(s.id,s[k],k);
    rows.push({s,k,instId:s[k],info,mine:info.names.includes(t.name)});
  }));
  return rows;
}
function openTeaScopeModal(tid){
  if(!requireRole('admin'))return;
  const t=DB.users.find(u=>u.id===tid&&u.role==='teacher');if(!t)return;
  let modal=document.getElementById('tea-scope-modal');
  if(!modal){modal=document.createElement('div');modal.className='overlay';modal.id='tea-scope-modal';document.body.appendChild(modal);}
  _renderTeaScopeModal(tid);
  openOverlay('tea-scope-modal');
}
window.openTeaScopeModal=openTeaScopeModal;

function _renderTeaScopeModal(tid){
  const modal=document.getElementById('tea-scope-modal');if(!modal)return;
  const t=DB.users.find(u=>u.id===tid);if(!t)return;
  const tpName={major:'主修',minor:'副修',elective:'選修'};
  const rows=_teaTypeRows(t);
  const confBadge=c=>({
    'override':'<span style="font-size:9px;color:var(--steel)">人工指定</span>',
    'unique':'<span style="font-size:9px;color:var(--sage)">自動比對</span>',
    'self':'<span style="font-size:9px;color:var(--steel)">老師自行新增</span>',
    'multi':'<span style="font-size:9px;color:var(--gold)">⚠ 多人待確認</span>',
    'none':'<span style="font-size:9px;color:var(--rust)">無法判定</span>',
    'override-none':'<span style="font-size:9px;color:var(--rust)">人工：無指導老師</span>'}[c]||'');
  const typeRows=rows.map((r,i)=>{
    const others=r.info.names.filter(n=>n!==t.name);
    return `<tr data-sid="${r.s.id}" data-k="${r.k}" style="border-bottom:1px solid var(--border)">
      <td style="padding:5px 8px;text-align:center"><input type="checkbox" class="ts-type" ${r.mine?'checked':''} data-was="${r.mine?1:0}" style="width:15px;height:15px"></td>
      <td style="padding:5px 8px;white-space:nowrap"><strong>${escHtml(r.s.name)}</strong> <span style="font-size:10px;color:var(--muted)">${escHtml(r.s.class||'')}·${escHtml(String(r.s.seat||''))}</span></td>
      <td style="padding:5px 8px;white-space:nowrap"><span style="font-size:9px;color:var(--gold)">${tpName[r.k]}</span> ${escHtml(iname(r.instId))}</td>
      <td style="padding:5px 8px;font-size:11px">${confBadge(r.info.confidence)}${others.length?`<div style="font-size:10px;color:var(--muted)">另有：${escHtml(others.join('、'))}</div>`:''}</td>
    </tr>`;
  }).join('');
  // 考場
  const auto=_jsupAutoRoomsForTeacher(t);
  const autoIds=new Set(auto.filtered?auto.rooms.map(r=>r.id):[]);
  const man=DB.teacherJuryRooms[t.id];
  const curIds=new Set(Array.isArray(man)?man:(auto.filtered?auto.rooms.map(r=>r.id):DB.rooms.map(r=>r.id)));
  const snap=DB.savedScheduleSnapshot||{};
  const myKeys=new Set(rows.filter(r=>r.mine).map(r=>r.s.id+'_'+r.k));
  const roomRows=DB.rooms.map(r=>{
    const n=(snap[r.id]||[]).filter(e=>myKeys.has(e.studentId+'_'+e.type)).length;
    return `<label style="display:flex;align-items:center;gap:8px;padding:6px 8px;border:1px solid var(--border);border-radius:var(--r);margin:0 6px 6px 0;background:var(--paper);cursor:pointer;font-size:13px">
      <input type="checkbox" class="ts-room" value="${escHtml(r.id)}" ${curIds.has(r.id)?'checked':''} style="width:15px;height:15px">
      <span>${escHtml(r.name||r.id)}</span>
      ${autoIds.has(r.id)?'<span style="font-size:9px;color:var(--sage)">自動比對</span>':''}
      ${n?`<span style="font-size:9px;color:var(--muted)">名下學生 ${n} 人在此考場</span>`:''}
    </label>`;
  }).join('');
  const specs=(t.specialtyInsts||[]).map(id=>_specInfo(id).name).join('、')||'未設定專長';
  modal.innerHTML=`<div class="modal" style="max-width:760px">
    <div class="modal-h"><span>${escHtml(t.name)}｜負責修別與可勾選考場</span><button class="modal-x" onclick="closeOverlay('tea-scope-modal')">✕</button></div>
    <div style="padding:2px 2px 8px;max-height:68vh;overflow:auto">
      <div style="font-size:11px;color:var(--muted);margin-bottom:10px">專長：${escHtml(specs)}｜指導學生 ${new Set(rows.map(r=>r.s.id)).size} 人</div>
      <div style="font-weight:700;font-size:13px;margin:6px 0">① 此教師負責哪些學生修別（會顯示在教師介面、可打平時成績）</div>
      <div style="font-size:11px;color:var(--muted);line-height:1.7;margin-bottom:6px">已依「教師專長 ↔ 學生修別樂器」交叉比對。勾選＝由此教師負責；可複選（同一修別可由多位老師負責）。要增減學生請用「指導的學生」。</div>
      ${rows.length?`<div style="border:1px solid var(--border);border-radius:var(--r);max-height:260px;overflow:auto"><table style="width:100%;border-collapse:collapse"><tbody>${typeRows}</tbody></table></div>`
        :'<div style="padding:14px;color:var(--muted);font-size:12px;background:var(--cream);border-radius:var(--r)">尚未設定指導學生，請先按「指導的學生」。</div>'}
      <div style="font-weight:700;font-size:13px;margin:16px 0 6px">② 此教師可勾選（報名評分）的考場</div>
      <div style="font-size:11px;color:var(--muted);line-height:1.7;margin-bottom:8px">預設依專長與考場大項自動比對；可自行複選。${Array.isArray(man)?'<strong style="color:var(--gold)">目前為手動指定。</strong>':''}全部不勾＝此教師不需報名。</div>
      <div style="display:flex;flex-wrap:wrap">${roomRows||'<span style="color:var(--muted)">尚無考場</span>'}</div>
    </div>
    <div class="modal-ft">
      <button class="btn btn-s" onclick="closeOverlay('tea-scope-modal')">關閉</button>
      <button class="btn btn-o" onclick="resetTeaScopeRooms('${t.id}')" title="清除手動指定，改回依專長自動比對">↺ 考場改回自動</button>
      <button class="btn btn-p" onclick="saveTeaScope('${t.id}')">💾 儲存</button>
    </div>
  </div>`;
}

async function _saveTypeOverrideRec(key,rec){
  if(!rec){delete DB.teacherTypeOverrides[key];try{if(window._FB)await window._FB._delete('teacherTypeOverrides/'+key);}catch(e){}return true;}
  DB.teacherTypeOverrides[key]=rec;
  try{
    if(!window._FB)return true;
    await window._FB._delete('teacherTypeOverrides/'+key).catch(()=>{}); // 先刪再寫，避免殘留欄位
    return !!(await window._FB._set('teacherTypeOverrides/'+key,{...rec,_updatedAt:new Date().toISOString()}));
  }catch(e){console.warn('[saveTypeOverride]',key,e);return false;}
}

async function saveTeaScope(tid){
  if(!requireRole('admin'))return;
  const t=DB.users.find(u=>u.id===tid);if(!t)return;
  showToast('儲存中...','sync');
  let changed=0,fail=0;
  // ① 負責修別：只處理「勾選狀態有改變」的項目
  for(const tr of document.querySelectorAll('#tea-scope-modal tbody tr')){
    const cb=tr.querySelector('.ts-type');if(!cb)continue;
    const was=cb.dataset.was==='1';if(cb.checked===was)continue;
    const sid=tr.dataset.sid,k=tr.dataset.k,s=DB.users.find(u=>u.id===sid);if(!s)continue;
    // 取消勾選時，若是老師自行新增的，先從老師的自行新增名單移除（否則會被自動補回）
    if(!cb.checked&&Array.isArray((t.selfStudents||{})[sid])&&t.selfStudents[sid].includes(k)){
      t.selfStudents[sid]=t.selfStudents[sid].filter(x=>x!==k);
      if(!t.selfStudents[sid].length)delete t.selfStudents[sid];
      fbSet('users',t.id,{selfStudents:t.selfStudents});
    }
    const info=_resolveTeacherForType(sid,s[k],k);
    let names=info.names.slice();
    if(cb.checked){if(!names.includes(t.name))names.push(t.name);}
    else names=names.filter(n=>n!==t.name);
    const rec=names.length===0?{none:true}:(names.length===1?{teacherName:names[0]}:{teacherName:names[0],teacherNames:names});
    const ok=await _saveTypeOverrideRec(sid+'_'+k,rec);
    if(ok)changed++;else fail++;
  }
  // ② 可勾選考場
  const picked=[...document.querySelectorAll('#tea-scope-modal .ts-room:checked')].map(x=>x.value);
  const auto=_jsupAutoRoomsForTeacher(t);
  const autoIds=auto.filtered?auto.rooms.map(r=>r.id):DB.rooms.map(r=>r.id);
  const same=picked.length===autoIds.length&&picked.every(id=>autoIds.includes(id));
  if(same)delete DB.teacherJuryRooms[t.id]; else DB.teacherJuryRooms[t.id]=picked;
  _persistTeacherRooms();
  showToast(`已儲存（修別異動 ${changed} 筆${fail?`，${fail} 筆失敗`:''}；考場${same?'＝自動比對':'已手動指定'}）`,fail?'warn':'ok');
  _renderTeaScopeModal(tid);
  renderAdminTeachers();
  if(document.getElementById('jsup-admin-tbody'))try{renderJsupAdminTable();}catch(e){}
}
window.saveTeaScope=saveTeaScope;

function resetTeaScopeRooms(tid){
  if(!requireRole('admin'))return;
  delete DB.teacherJuryRooms[tid];
  _persistTeacherRooms();
  _renderTeaScopeModal(tid);renderAdminTeachers();
  showToast('考場已改回自動比對 ✓','ok');
}
window.resetTeaScopeRooms=resetTeaScopeRooms;

function _persistTeacherRooms(){
  // 存在既有的 jurySignupConfig 集合（所有角色本來就會讀取），不新增集合以免受資料庫規則限制
  fbSet('jurySignupConfig','teacherRooms',{map:DB.teacherJuryRooms});
}

function renderAdminAdmins(){
  const tbody=document.getElementById('admin-adm-tbody');if(!tbody)return;
  tbody.innerHTML=admins().map(a=>`<tr>
    <td><strong>${a.name}</strong></td>
    <td style="font-family:\'DM Mono\',monospace;font-size:11px">${a.account}</td>
    <td><div class="bg"><button class="btn btn-s btn-xs" onclick="editUser('${a.id}')">編輯</button><button class="btn btn-s btn-xs" onclick="resetUserPwd('${a.id}')">重置密碼</button><button class="btn btn-d btn-xs" onclick="deleteUser('${a.id}')">刪除</button></div></td>
  </tr>`).join('');
}

function showAddUser(role){
  const rLabel={student:'學生',teacher:'教師',admin:'管理員'}[role];
  document.getElementById('edit-modal-title').textContent='新增'+rLabel;
  let extra='';
  if(role==='student')extra=`
    <div class="fr">
      <div class="fg"><label>班級</label><select id="em-class">${DB.classes.map(c=>`<option>${c}</option>`).join('')}</select></div>
      <div class="fg"><label>座號</label><input type="number" id="em-seat" min="1" value="1"></div>
    </div>`;
  if(role==='teacher'){
    const stuOptions=students().sort((a,b)=>{const ci=DB.classes.indexOf(a.class)-DB.classes.indexOf(b.class);return ci!==0?ci:(a.seat-b.seat);}).map(s=>`<option value="${s.id}">${s.class}·${s.seat} ${s.name}</option>`).join('');
    extra=`<div class="fg" style="margin-top:8px"><label>指導的學生（可多選，按 Ctrl/Cmd 複選）</label>
      <select id="em-stu-multi" multiple style="height:140px;padding:4px 6px;font-size:13px;border:1px solid var(--border);border-radius:var(--r);outline:none;background:var(--paper)">${stuOptions}</select>
      <div style="font-family:DM Mono,monospace;font-size:8px;color:var(--muted);margin-top:4px;letter-spacing:.5px">選擇後也可至教師名單列表隨時修改</div>
    </div>`;
  }
  document.getElementById('edit-modal-body').innerHTML=`
    <div class="fr"><div class="fg"><label>姓名</label><input type="text" id="em-name" placeholder="姓名"></div><div class="fg"><label>帳號（登入用）</label><input type="text" id="em-account" placeholder="帳號（英數字）" autocomplete="off"></div></div>
    ${extra}
    <div class="fg" style="max-width:220px"><label>初始密碼</label><input type="text" id="em-pass" value="000" autocomplete="off"></div>`;
  document.getElementById('edit-modal-save').onclick=()=>{
    const name=document.getElementById('em-name').value.trim();
    const account=document.getElementById('em-account').value.trim();
    const pass=document.getElementById('em-pass').value.trim()||'000';
    if(!name||!account){showToast('請填寫姓名及帳號','err');return;}
    // Check duplicate account
    if(DB.users.find(u=>u.account===account)){showToast('此帳號已存在，請換一個','err');return;}
    const nu={id:role[0]+Date.now(),name,account,pass,role};
    if(role==='student'){nu.class=document.getElementById('em-class').value;nu.seat=+document.getElementById('em-seat').value;nu.repDone=false;nu.teaDone=false;}
    if(role==='teacher'){
      const sel=document.getElementById('em-stu-multi');
      if(sel){const ids=[...sel.selectedOptions].map(o=>o.value);if(ids.length){DB.teacherStudents[nu.id]=ids;fbSet('teacherStudents',nu.id,{list:ids});}}
    }
    fbSet('users',nu.id,nu);
    DB.users.push(nu);closeOverlay('edit-modal');showToast('已新增 '+name+'（帳號：'+account+'）✓','ok');renderAll();updateStats();
  };
  openOverlay('edit-modal');setTimeout(()=>document.getElementById('em-name').focus(),200);
}

function editUser(id){
  const u=DB.users.find(x=>x.id===id);if(!u)return;
  document.getElementById('edit-modal-title').textContent='編輯 — '+u.name;
  let extra='';
  if(u.role==='student')extra=`
    <div class="fr">
      <div class="fg"><label>班級</label><select id="em-class">${DB.classes.map(c=>`<option ${c===u.class?'selected':''}>${c}</option>`).join('')}</select></div>
      <div class="fg"><label>座號</label><input type="number" id="em-seat" value="${u.seat}"></div>
    </div>
    <div class="fr">
      <div class="fg"><label>主修</label><select id="em-major"><option value="">—</option>${DB.instruments.items.map(i=>`<option value="${i.id}" ${i.id===u.major?'selected':''}>${i.name}</option>`).join('')}</select></div>
      <div class="fg"><label>副修</label><select id="em-minor"><option value="">—</option>${DB.instruments.items.map(i=>`<option value="${i.id}" ${i.id===u.minor?'selected':''}>${i.name}</option>`).join('')}</select></div>
      <div class="fg"><label>選修</label><select id="em-elective"><option value="">—</option>${DB.instruments.items.map(i=>`<option value="${i.id}" ${i.id===u.elective?'selected':''}>${i.name}</option>`).join('')}</select></div>
    </div>`;
  if(u.role==='teacher'){
    ST._emSpecs=[...(u.specialtyInsts||[])];
    extra=`
    <div class="fg">
      <label>專長樂器（可複選，不限數量）</label>
      <div id="em-spec-chips" style="display:flex;flex-wrap:wrap;gap:5px;margin-bottom:6px;min-height:24px"></div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <select id="em-spec-add" style="flex:1;min-width:180px">${_specSelectOptions()}</select>
        <button type="button" class="btn btn-s btn-sm" onclick="emAddSpec()">＋ 加入專長</button>
      </div>
    </div>`;
  }
  document.getElementById('edit-modal-body').innerHTML=`
    <div class="fr"><div class="fg"><label>姓名</label><input type="text" id="em-name" value="${u.name}"></div><div class="fg"><label>帳號</label><input type="text" id="em-account" value="${u.account}"></div></div>
    ${extra}
    <div class="fg" style="max-width:220px"><label>修改密碼（留空則不變）</label><input type="text" id="em-pass-edit" placeholder="輸入新密碼，留空不改"></div>`;
  if(u.role==='teacher')_renderEmSpecChips();
  document.getElementById('edit-modal-save').onclick=async ()=>{
    u.name=document.getElementById('em-name').value.trim()||u.name;
    u.account=document.getElementById('em-account').value.trim()||u.account;
    const newPass=document.getElementById('em-pass-edit').value.trim();
    if(newPass) u.pass=_passEncode(newPass,u.id); // ★ 修正 R4：混淆密碼
    if(u.role==='student'){u.class=document.getElementById('em-class').value;u.seat=+document.getElementById('em-seat').value;u.major=document.getElementById('em-major').value;u.minor=document.getElementById('em-minor').value;u.elective=document.getElementById('em-elective').value;}
    if(u.role==='teacher'){
      u.specialtyInsts=[...new Set(ST._emSpecs||[])];
    }
    // ★ 修正：改用 await 寫入並確認結果，避免 fire-and-forget 寫入失敗卻仍顯示「已更新」
    let ok=true;
    try{
      const clean=JSON.parse(JSON.stringify({...u, _updatedAt:new Date().toISOString()}));
      if(window._FB&&window._FB._rest){
        ok=await window._FB._set('users/'+u.id, clean);
      }else if(window._FB){
        await window._FB.db.collection('users').doc(u.id).set(clean,{merge:true});
      }
    }catch(e){console.warn('[editUser save]',e);ok=false;}
    closeOverlay('edit-modal');
    showToast(ok?'已更新 ✓':'更新失敗，請檢查網路連線後重試','warn');
    renderAll();
  };
  openOverlay('edit-modal');
}

function resetUserPwd(id){const u=DB.users.find(x=>x.id===id);if(!u)return;const enc=_passEncode('000',id);u.pass=enc;fbSet('users',id,{pass:enc});showToast(u.name+' 密碼已重置為 000','ok');}
// 刪除使用者並清理所有關聯資料
function _deleteUserCascade(id){
  const u=DB.users.find(x=>x.id===id);
  if(!u)return;
  // 1. 刪除 Firebase 使用者文件
  fbDelete('users',id);
  // 2. 若為學生：清理 teacherComments、juryScores extraEntries、savedScheduleSnapshot、SCH_STATE extraEntries
  if(u.role==='student'){
    // teacherComments
    if(DB.teacherComments[id]){delete DB.teacherComments[id];fbDelete('teacherComments',id);}
    // 從所有教師的 teacherStudents 中移除
    Object.keys(DB.teacherStudents).forEach(tid=>{
      const before=DB.teacherStudents[tid]||[];
      const after=before.filter(sid=>sid!==id);
      if(after.length!==before.length){DB.teacherStudents[tid]=after;fbSet('teacherStudents',tid,{list:after});}
    });
    // savedScheduleSnapshot：移除此學生的所有紀錄
    let snapChanged=false;
    const changedRooms=[];
    Object.keys(DB.savedScheduleSnapshot||{}).forEach(roomId=>{
      const before=DB.savedScheduleSnapshot[roomId]||[];
      const after=before.filter(e=>e.studentId!==id);
      if(after.length!==before.length){DB.savedScheduleSnapshot[roomId]=after;snapChanged=true;changedRooms.push(roomId);}
    });
    if(snapChanged){
      // ★ 修正 R9：寫入分拆的 scheduleSnapshots（只更動的考場才寫）
      changedRooms.forEach(roomId=>{
        fbSet('scheduleSnapshots',roomId,{entries:DB.savedScheduleSnapshot[roomId]||[],_savedAt:new Date().toISOString()});
      });
      try{
        const snapStr=JSON.stringify(DB.savedScheduleSnapshot);
        if(snapStr.length<800000)fbSet('scheduleState','snapshot',{data:snapStr});
      }catch(e){}
    }
    // SCH_STATE extraEntries / removedEntries
    SCH_STATE.extraEntries=(SCH_STATE.extraEntries||[]).filter(e=>e.studentId!==id);
    SCH_STATE.removedEntries.forEach(k=>{if(k.startsWith(id+'_'))SCH_STATE.removedEntries.delete(k);});
    Object.values(_SCH_ROOM_STATES).forEach(st=>{
      st.extraEntries=(st.extraEntries||[]).filter(e=>e.studentId!==id);
      if(st.removedEntries)st.removedEntries.forEach(k=>{if(k.startsWith(id+'_'))st.removedEntries.delete(k);});
    });
    // disqualified
    if(DB.disqualified){Object.keys(DB.disqualified).forEach(k=>{if(k.startsWith(id+'_')){delete DB.disqualified[k];fbDelete('disqualified',k);}});}
    Object.keys(DB.pendingApprovals||{}).forEach(k=>{if(k.startsWith('dq_'+id+'_')){delete DB.pendingApprovals[k];fbDelete('pendingApprovals',k);}});
    // blackSign
    Object.keys(DB.blackSign||{}).forEach(roomId=>{if(DB.blackSign[roomId]?.[id+'_major']||DB.blackSign[roomId]?.[id+'_minor']||DB.blackSign[roomId]?.[id+'_elective']){['major','minor','elective'].forEach(t=>{delete (DB.blackSign[roomId]||{})[id+'_'+t];});fbSet('blackSign',roomId,{...DB.blackSign[roomId]});}});
  }
  // 3. 若為教師：清理 teacherStudents
  if(u.role==='teacher'){
    if(DB.teacherStudents[id]){delete DB.teacherStudents[id];fbDelete('teacherStudents',id);}
    if(DB.teacherComments[id]){delete DB.teacherComments[id];fbDelete('teacherComments',id);}
  }
  // 4. 從記憶體移除
  const idx=DB.users.findIndex(x=>x.id===id);
  if(idx>-1)DB.users.splice(idx,1);
}

function deleteUser(id){
  const u=DB.users.find(x=>x.id===id);if(!u)return;
  _deleteUserCascade(id);
  renderAll();updateStats();
  showToast('已刪除 '+u.name+'（關聯資料已同步清理）','err');
}
window.deleteUser=deleteUser;

// ════ 複選刪除 ════
function updateBulkBar(type){
  const cls=type==='student'?'.stu-chk':'.tea-chk';
  const checked=document.querySelectorAll(cls+':checked');
  const n=checked.length;
  if(type==='student'){
    const btn=document.getElementById('stu-bulk-del-btn');
    const cnt=document.getElementById('stu-sel-count');
    if(btn)btn.style.display=n>0?'':'none';
    if(cnt)cnt.textContent=n;
    // 更新全選狀態
    const all=document.querySelectorAll(cls);
    const allChk=document.getElementById('stu-chk-all');
    if(allChk)allChk.indeterminate=(n>0&&n<all.length);
    if(allChk&&n===all.length&&all.length>0)allChk.checked=true;
    if(allChk&&n===0)allChk.checked=false;
  } else {
    const btn=document.getElementById('tea-bulk-del-btn');
    const cnt=document.getElementById('tea-sel-count');
    if(btn)btn.style.display=n>0?'':'none';
    if(cnt)cnt.textContent=n;
    const all=document.querySelectorAll(cls);
    const allChk=document.getElementById('tea-chk-all');
    if(allChk)allChk.indeterminate=(n>0&&n<all.length);
    if(allChk&&n===all.length&&all.length>0)allChk.checked=true;
    if(allChk&&n===0)allChk.checked=false;
  }
}
window.updateBulkBar=updateBulkBar;

function toggleAllCheck(type,masterChk){
  const cls=type==='student'?'.stu-chk':'.tea-chk';
  document.querySelectorAll(cls).forEach(c=>{c.checked=masterChk.checked;});
  updateBulkBar(type);
}
window.toggleAllCheck=toggleAllCheck;

function bulkDeleteUsers(type){
  const cls=type==='student'?'.stu-chk':'.tea-chk';
  const ids=[...document.querySelectorAll(cls+':checked')].map(c=>c.dataset.id);
  if(!ids.length)return;
  const label=type==='student'?'學生':'教師';
  if(!confirm('確定要刪除已勾選的 '+ids.length+' 位'+label+'？\n關聯資料（評分、排程等）也會一併清除，此操作不可復原。'))return;
  ids.forEach(id=>_deleteUserCascade(id));
  renderAll();updateStats();
  showToast('已刪除 '+ids.length+' 位'+label+'（關聯資料已同步清理）','err');
}
window.bulkDeleteUsers=bulkDeleteUsers;

// CSV Import/Export
function importCSV(role){
  // ★ 修正 #F6：防重複匯入（僅在讀檔期間鎖定，選檔對話框本身不鎖）
  if(window._csvImporting){showToast('匯入中，請稍候...','warn');return;}
  const input=document.createElement('input');input.type='file';input.accept='.csv,.txt';

  // ★ 修正：使用者取消選檔時 onchange 不觸發，_csvImporting 會永久卡住。
  //   改在 window 重新取得焦點時（對話框關閉）300ms 後，若仍未選檔則自動解鎖。
  let _fileChosen=false;
  const _onFocusBack=()=>{
    window.removeEventListener('focus',_onFocusBack);
    setTimeout(()=>{if(!_fileChosen)window._csvImporting=false;},300);
  };
  window.addEventListener('focus',_onFocusBack);

  input.onchange=e=>{
    _fileChosen=true;
    window.removeEventListener('focus',_onFocusBack);
    const f=e.target.files[0];
    if(!f){window._csvImporting=false;return;}
    window._csvImporting=true; // ★ 確認有檔案才鎖定
    const reader=new FileReader();
    reader.onload=ev=>{
      try{
        const lines=ev.target.result.split('\n').slice(1).filter(l=>l.trim());
        let count=0,skipped=0;
        lines.forEach((line,idx)=>{
          const cols=line.split(',').map(s=>s.trim().replace(/^"|"$/g,''));
          if(role==='student'){
            const [cls,seat,name,account,...rest]=cols;
            if(!name||!account){skipped++;return;}
            if(DB.users.find(u=>u.account===account)){skipped++;return;} // ★ 重複帳號跳過
            // ★ 用 idx 確保同毫秒匯入時 ID 不衝突
            const nu2={id:'s'+Date.now()+'_'+idx,name,account,pass:_passEncode('000','s'+Date.now()+'_'+idx),role:'student',class:cls||'甲班',seat:+seat||1,repDone:false,teaDone:false};
            DB.users.push(nu2);fbSet('users',nu2.id,nu2);
          }else if(role==='teacher'){
            const [name,account,stuAccounts]=cols;
            if(!name||!account){skipped++;return;}
            if(DB.users.find(u=>u.account===account)){skipped++;return;}
            const nt={id:'t'+Date.now()+'_'+idx,name,account,pass:_passEncode('000','t'+Date.now()+'_'+idx),role:'teacher'};
            DB.users.push(nt);fbSet('users',nt.id,nt);
            if(stuAccounts&&stuAccounts.trim()){
              const ids=stuAccounts.split(/[;|]/).map(s=>s.trim()).filter(Boolean).map(acc=>{const u=DB.users.find(x=>x.account===acc&&x.role==='student');return u?.id;}).filter(Boolean);
              if(ids.length){DB.teacherStudents[nt.id]=ids;fbSet('teacherStudents',nt.id,{list:ids});}
            }
          }
          count++;
        });
        renderAll();updateStats();
        showToast(`已匯入 ${count} 筆${skipped?`（${skipped} 筆重複/錯誤已跳過）`:''} ✓`,'ok');
      }finally{window._csvImporting=false;}
    };
    reader.onerror=()=>{window._csvImporting=false;showToast('檔案讀取失敗','err');};
    reader.readAsText(f,'UTF-8');
  };
  input.click();
}

function downloadSample(e,role){
  e.preventDefault();
  const samples={
    student:'班級,座號,姓名,帳號\n甲班,1,王小明,s999\n甲班,2,李小華,s998\n乙班,1,陳美玲,s997',
    teacher:'姓名,帳號,指導學生帳號（分號分隔，可空白）\n王老師,teacher99,s001;s002;s003\n陳老師,teacher98,s004;s005',
  };
  const blob=new Blob(['\uFEFF'+(samples[role]||'')],{type:'text/csv;charset=utf-8'});
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');a.href=url;a.download=(role==='student'?'學生':'教師')+'名單範例.csv';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);showToast('範例檔下載中 ✓','ok');
}

function importTeaStudentsCSV(){
  const input=document.createElement('input');input.type='file';input.accept='.csv,.txt';
  input.onchange=e=>{
    const f=e.target.files[0];if(!f)return;
    const reader=new FileReader();
    reader.onload=ev=>{
      const lines=ev.target.result.split('\n').slice(1).filter(l=>l.trim());
      let updated=0,notFound=[];
      lines.forEach(line=>{
        const cols=line.split(',').map(s=>s.trim().replace(/^"|"$/g,''));
        const [teaAccount,stuAccountsRaw]=cols;
        if(!teaAccount)return;
        // 比對教師帳號
        const tea=DB.users.find(u=>u.account===teaAccount&&u.role==='teacher');
        if(!tea){notFound.push(teaAccount);return;}
        // 解析學生帳號（允許 ; | 分隔，也允許全空代表清空）
        const stuAccStr=stuAccountsRaw||'';
        const stuIds=stuAccStr.trim()===''?[]:
          stuAccStr.split(/[;|]/).map(s=>s.trim()).filter(Boolean).map(acc=>{
            const u=DB.users.find(x=>x.account===acc&&x.role==='student');
            return u?.id||null;
          }).filter(Boolean);
        DB.teacherStudents[tea.id]=stuIds;
        fbSet('teacherStudents',tea.id,{list:stuIds});
        updated++;
      });
      renderAdminTeachers();renderTeaTable();
      let msg='已更新 '+updated+' 位教師的指導學生 ✓';
      if(notFound.length)msg+='\n找不到帳號：'+notFound.join('、');
      showToast(msg,'ok');
      if(notFound.length)alert('以下教師帳號在系統中找不到，已跳過：\n'+notFound.join('\n'));
    };
    reader.readAsText(f,'UTF-8');
  };
  input.click();
}
window.importTeaStudentsCSV=importTeaStudentsCSV;

function downloadTeaStudentsSample(e){
  e.preventDefault();
  // 自動用現有教師 + 學生帳號生成範例
  const teaRows=teachers().slice(0,3).map(t=>{
    const stus=(DB.teacherStudents[t.id]||[]).map(sid=>DB.users.find(u=>u.id===sid)?.account||sid);
    return t.account+','+(stus.join(';')||'');
  });
  const header='教師帳號,指導學生帳號（分號分隔，清空留白即可移除）';
  const sample=teaRows.length?teaRows.join('\n'):'teacher01,s001;s002;s003\nteacher02,s004;s005';
  const blob=new Blob(['\uFEFF'+header+'\n'+sample],{type:'text/csv;charset=utf-8'});
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');a.href=url;a.download='更新指導學生範例.csv';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);showToast('範例檔下載中 ✓','ok');
}
window.downloadTeaStudentsSample=downloadTeaStudentsSample;

function exportCSV(data,filename){
  if(!data.length){showToast('無資料可匯出','err');return;}
  const headers=Object.keys(data[0]);
  const rows=[headers.join(','),...data.map(r=>headers.map(h=>`"${(r[h]??'').toString().replace(/"/g,'""')}"`).join(','))];
  const blob=new Blob(['\uFEFF'+rows.join('\n')],{type:'text/csv;charset=utf-8'});
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');a.href=url;a.download=filename+'.csv';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);showToast('匯出成功 ✓','ok');
}

// ════════════════════════════════════════════════
// ADMIN - INSTRUMENTS
// ════════════════════════════════════════════════
function renderCatList(){
  const c=document.getElementById('cat-list');if(!c)return;c.innerHTML='';
  DB.instruments.categories.sort((a,b)=>a.order-b.order).forEach((cat,i)=>{
    const div=document.createElement('div');div.className='exam-item';div.draggable=true;
    div.dataset.catId=cat.id;
    div.innerHTML=`<div class="dh">⠿</div><div class="ei-info"><div class="ei-name">${cat.name}</div></div>
      <button class="btn btn-s btn-xs" onclick="renameCategory('${cat.id}')">改名</button>
      <button class="btn btn-d btn-xs" onclick="delCategory('${cat.id}')">刪</button>`;
    div.addEventListener('dragstart',e=>{div.classList.add('dragging');e.dataTransfer.effectAllowed='move';});
    div.addEventListener('dragend',()=>{
      div.classList.remove('dragging');
      // Rebuild order from DOM and save
      [...c.querySelectorAll('.exam-item')].forEach((el,i)=>{
        const cat=DB.instruments.categories.find(x=>x.id===el.dataset.catId);
        if(cat)cat.order=i;
      });
      fbSaveInstruments();
    });
    div.addEventListener('dragover',e=>{e.preventDefault();const after=getDragAfter(c,e.clientY);const dr=c.querySelector('.dragging');if(after)c.insertBefore(dr,after);else c.appendChild(dr);});
    c.appendChild(div);
  });
  const sel=document.getElementById('inst-cat-sel');
  if(sel){sel.innerHTML='<option value="">選擇大項</option>';DB.instruments.categories.forEach(cat=>sel.appendChild(new Option(cat.name,cat.id)));}
}
function renderInstList(){
  const catId=document.getElementById('inst-cat-sel')?.value||'';
  const c=document.getElementById('inst-list');if(!c)return;c.innerHTML='';
  DB.instruments.items.filter(i=>i.cat===catId).sort((a,b)=>a.order-b.order).forEach(inst=>{
    const div=document.createElement('div');div.className='exam-item';div.draggable=true;
    div.dataset.instId=inst.id;
    div.innerHTML=`<div class="dh">⠿</div><div class="ei-info"><div class="ei-name">${inst.name}</div></div>
      <button class="btn btn-s btn-xs" onclick="renameInst('${inst.id}')">改名</button>
      <button class="btn btn-d btn-xs" onclick="delInst('${inst.id}')">刪</button>`;
    div.addEventListener('dragstart',e=>{div.classList.add('dragging');e.dataTransfer.effectAllowed='move';});
    div.addEventListener('dragend',()=>{
      div.classList.remove('dragging');
      [...c.querySelectorAll('.exam-item')].forEach((el,i)=>{
        const inst=DB.instruments.items.find(x=>x.id===el.dataset.instId);
        if(inst)inst.order=i;
      });
      fbSaveInstruments();
    });
    div.addEventListener('dragover',e=>{e.preventDefault();const after=getDragAfter(c,e.clientY);const dr=c.querySelector('.dragging');if(after)c.insertBefore(dr,after);else c.appendChild(dr);});
    c.appendChild(div);
  });
}
function renderInstDropdown(){renderCatList();}
// ★ 修正 #F4：分開儲存樂器和大項，避免單一操作觸發雙寫
function fbSaveInstrumentsItems(){fbSet('instruments','items',{list:DB.instruments.items});}
function fbSaveInstrumentsCats(){fbSet('instruments','categories',{list:DB.instruments.categories});}
function fbSaveInstruments(){fbSaveInstrumentsItems();fbSaveInstrumentsCats();}
window.fbSaveInstruments=fbSaveInstruments;
function addCategory(){
  const n=prompt('新增大項名稱：');if(!n)return;
  DB.instruments.categories.push({id:'cat_'+Date.now(),name:n,order:DB.instruments.categories.length});
  fbSaveInstrumentsCats();renderCatList();initDropdowns();showToast('已新增 '+n,'ok');
}
function renameCategory(id){
  const c=DB.instruments.categories.find(x=>x.id===id);
  const n=prompt('新名稱：',c?.name);
  if(n&&c){c.name=n;fbSaveInstrumentsCats();renderCatList();initDropdowns();showToast('已更新','ok');}
}
function delCategory(id){
  const idx=DB.instruments.categories.findIndex(c=>c.id===id);
  if(idx<0)return;
  const cat=DB.instruments.categories[idx];
  // ★ 聯動檢查：找出使用此大項樂器的學生
  const affectedInsts=DB.instruments.items.filter(i=>i.cat===id).map(i=>i.id);
  const affectedStus=students().filter(s=>['major','minor','elective'].some(t=>affectedInsts.includes(s[t])));
  if(affectedStus.length){
    const names=affectedStus.slice(0,5).map(s=>s.name).join('、')+(affectedStus.length>5?'…等':'');
    if(!confirm(`警告：刪除大項「${cat.name}」會影響 ${affectedStus.length} 名學生的樂器引用（${names}），\n建議先更新學生樂器設定。確定仍要刪除？`))return;
  }
  DB.instruments.categories.splice(idx,1);
  fbSaveInstrumentsCats();renderCatList();
  if(affectedStus.length)showToast(`已刪除大項（${affectedStus.length} 名學生樂器引用失效，請更新）`,'warn');
  else showToast('已刪除','err');
}
function delInst(id){
  const idx=DB.instruments.items.findIndex(i=>i.id===id);
  if(idx<0)return;
  const inst=DB.instruments.items[idx];
  // ★ 聯動檢查：找出使用此樂器的學生
  const affectedStus=students().filter(s=>s.major===id||s.minor===id||s.elective===id);
  if(affectedStus.length){
    const names=affectedStus.slice(0,5).map(s=>s.name).join('、')+(affectedStus.length>5?'…等':'');
    if(!confirm(`警告：刪除樂器「${inst.name}」會影響 ${affectedStus.length} 名學生（${names}），\n建議先更新學生樂器設定。確定仍要刪除？`))return;
  }
  DB.instruments.items.splice(idx,1);
  fbSaveInstrumentsItems();renderInstList();
  if(affectedStus.length)showToast(`已刪除樂器（${affectedStus.length} 名學生樂器引用失效，請更新）`,'warn');
  else showToast('已刪除','err');
}
window.delInst=delInst;
function addInstrument(){
  const catId=document.getElementById('inst-cat-sel')?.value;
  if(!catId){showToast('請先選擇大項','err');return;}
  const n=prompt('新增樂器名稱：');if(!n)return;
  DB.instruments.items.push({id:'inst_'+Date.now(),cat:catId,name:n,order:DB.instruments.items.filter(i=>i.cat===catId).length});
  fbSaveInstrumentsItems();renderInstList();showToast('已新增 '+n,'ok');
}
function renameInst(id){const inst=DB.instruments.items.find(i=>i.id===id);const n=prompt('新名稱：',inst?.name);if(n&&inst){inst.name=n;fbSaveInstrumentsItems();renderInstList();showToast('已更新','ok');}}

// ════════════════════════════════════════════════
// ADMIN - ROOMS & CLASSES
// ════════════════════════════════════════════════
function renderRooms(){
  const tbody=document.getElementById('rooms-tbody');if(!tbody)return;
  tbody.innerHTML='';
  let _dragRoomIdx=null;
  const _WD=['日','一','二','三','四','五','六'];
  DB.rooms.forEach((r,idx)=>{
    // ★ 修正①：日期格式加入星期顯示
    const fmtDt=dt=>{
      if(!dt)return '—';
      const d=new Date(dt);if(isNaN(d))return dt;
      const wd=_WD[d.getDay()];
      const mm=String(d.getMonth()+1).padStart(2,'0');
      const dd2=String(d.getDate()).padStart(2,'0');
      const hh=String(d.getHours()).padStart(2,'0');
      const mi=String(d.getMinutes()).padStart(2,'0');
      return `${mm}/${dd2}（${wd}）${hh}:${mi}`;
    };
    const fmtDtDateOnly=dt=>{
      if(!dt)return '';
      const d=new Date(dt);if(isNaN(d))return dt;
      const wd=_WD[d.getDay()];
      const mm=String(d.getMonth()+1).padStart(2,'0');
      const dd2=String(d.getDate()).padStart(2,'0');
      return `${mm}/${dd2}（${wd}）`;
    };
    // 若開始與結束是同一天，只在開始顯示日期+星期，結束只顯示時間
    let dtStr='—';
    if(r.dateStart||r.dateEnd){
      if(r.dateStart&&r.dateEnd){
        const ds=new Date(r.dateStart),de=new Date(r.dateEnd);
        const sameDay=ds.getFullYear()===de.getFullYear()&&ds.getMonth()===de.getMonth()&&ds.getDate()===de.getDate();
        if(sameDay){
          const dateLabel=fmtDtDateOnly(r.dateStart);
          const hhs=String(ds.getHours()).padStart(2,'0'),mis=String(ds.getMinutes()).padStart(2,'0');
          const hhe=String(de.getHours()).padStart(2,'0'),mie=String(de.getMinutes()).padStart(2,'0');
          dtStr=`${dateLabel} ${hhs}:${mis} ～ ${hhe}:${mie}`;
        } else {
          dtStr=`${fmtDt(r.dateStart)} ～ ${fmtDt(r.dateEnd)}`;
        }
      } else {
        dtStr=fmtDt(r.dateStart||r.dateEnd);
      }
    }
    const tr=document.createElement('tr');
    tr.draggable=true;tr.dataset.idx=idx;
    tr.innerHTML=`
    <td style="cursor:grab;color:var(--border);font-size:15px;text-align:center;padding:4px 8px" class="dh">⠿</td>
    <td><strong>${r.name}</strong><div style="font-size:10px;color:var(--muted);line-height:1.6;margin-top:2px;max-width:280px">考試樂器：${_roomExamLabel(r)}</div></td>
    <td style="font-family:DM Mono,monospace;font-size:11px;color:var(--muted)">${r.location||'—'}</td>
    <td style="font-family:DM Mono,monospace;font-size:10px;color:var(--ink)">${dtStr}</td>
    <td><span style="font-family:DM Mono,monospace;background:var(--ink);color:var(--paper);padding:2px 7px;border-radius:var(--r);letter-spacing:2px">••••••</span>
      <button class="btn btn-s btn-xs" style="margin-left:6px" onclick="revealCode('${r.id}',this)">顯示</button></td>
    <td style="font-family:DM Mono,monospace;font-size:10px;color:#546e7a">${r.invigCode||('I-'+r.code)}</td>
    <td><div class="bg"><button class="btn btn-s btn-xs" onclick="editRoom('${r.id}')">編輯</button><button class="btn btn-d btn-xs" onclick="delRoom('${r.id}')">刪</button></div></td>`;
    tr.addEventListener('dragstart',e=>{_dragRoomIdx=idx;tr.style.opacity='.4';e.dataTransfer.effectAllowed='move';});
    tr.addEventListener('dragend',()=>{tr.style.opacity='1';});
    tr.addEventListener('dragover',e=>{e.preventDefault();});
    tr.addEventListener('drop',e=>{
      e.preventDefault();
      if(_dragRoomIdx===null||_dragRoomIdx===idx)return;
      const moved=DB.rooms.splice(_dragRoomIdx,1)[0];
      DB.rooms.splice(idx,0,moved);
      // 更新 Firebase _order
      DB.rooms.forEach((room,i)=>fbSet('rooms',room.id,{...room,_order:i}));
      renderRooms();schInitRoomTabs();initDropdowns();
      showToast('考場順序已更新 ✓','ok');
    });
    tbody.appendChild(tr);
  });
}

// ════ 考場管理：考試樂器複選 ════
function _roomInstPickerHtml(selected){
  const cats=(DB.instruments.categories||[]).slice().sort((a,b)=>(a.order??99)-(b.order??99));
  const items=DB.instruments.items||[];
  const groups=cats.map(c=>{
    const its=items.filter(i=>i.cat===c.id).sort((a,b)=>(a.order??0)-(b.order??0));
    if(!its.length)return '';
    const all=its.every(i=>selected.has(i.id));
    return `<div style="margin-bottom:8px;border:1px solid var(--border);border-radius:var(--r);overflow:hidden">
      <label style="display:flex;align-items:center;gap:8px;padding:6px 10px;background:var(--cream);cursor:pointer;font-weight:700;font-size:12px">
        <input type="checkbox" class="rm-cat" data-cat="${escHtml(c.id)}" ${all?'checked':''} onchange="rmToggleCat('${escHtml(c.id)}',this.checked)" style="width:15px;height:15px">${escHtml(c.name)}
        <span style="font-weight:400;font-size:10px;color:var(--muted)">（整組全選／取消）</span></label>
      <div style="display:flex;flex-wrap:wrap;gap:4px 14px;padding:8px 10px">
        ${its.map(i=>`<label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;font-size:12px"><input type="checkbox" class="rm-inst" value="${escHtml(i.id)}" data-cat="${escHtml(c.id)}" ${selected.has(i.id)?'checked':''} onchange="rmPickerChanged()" style="width:14px;height:14px">${escHtml(i.name)}</label>`).join('')}
      </div></div>`;
  }).join('');
  return `<div class="fg" style="margin-top:4px"><label>考試樂器（可複選）</label>
    <div style="font-size:11px;color:var(--muted);line-height:1.7;margin-bottom:6px">此考場要考的樂器。會<strong>直接帶入「考試排程」的大項／細項篩選</strong>，也會和教師專長交叉比對，決定老師報名評分時看得到哪些考場。</div>
    <div id="rm-inst-picker" style="max-height:260px;overflow:auto">${groups||'<span style="color:var(--muted)">尚未建立樂器</span>'}</div>
    <div id="rm-inst-preview" style="margin-top:8px;padding:8px 10px;background:var(--cream);border-radius:var(--r);font-size:11px;line-height:1.8"></div></div>`;
}
function _readRoomInstPicker(){
  return [...document.querySelectorAll('#rm-inst-picker .rm-inst:checked')].map(x=>x.value);
}
function _teachersMatchingInsts(instIds){
  const set=new Set(instIds);
  const catSet=new Set(instIds.map(id=>(DB.instruments.items.find(i=>i.id===id)||{}).cat).filter(Boolean));
  return DB.users.filter(u=>u.role==='teacher').filter(t=>(t.specialtyInsts||[]).some(id=>{
    const isCat=(DB.instruments.categories||[]).some(c=>c.id===id)&&!(DB.instruments.items||[]).some(i=>i.id===id);
    return isCat?catSet.has(id):set.has(id);
  }));
}
function rmPickerChanged(){
  // 同步各大項的「整組」勾選狀態
  document.querySelectorAll('#rm-inst-picker .rm-cat').forEach(cb=>{
    const kids=[...document.querySelectorAll('#rm-inst-picker .rm-inst')].filter(x=>x.dataset.cat===cb.dataset.cat);
    cb.checked=kids.length>0&&kids.every(x=>x.checked);
    cb.indeterminate=!cb.checked&&kids.some(x=>x.checked);
  });
  const pv=document.getElementById('rm-inst-preview');if(!pv)return;
  const ids=_readRoomInstPicker();
  if(!ids.length){pv.innerHTML='<span style="color:var(--muted)">尚未勾選考試樂器</span>';return;}
  const ts=_teachersMatchingInsts(ids);
  pv.innerHTML=`<strong>可報名評分的教師（依專長比對）：</strong>${ts.length?ts.map(t=>escHtml(t.name)).join('、'):'<span style="color:var(--rust)">目前沒有專長相符的教師</span>'}`;
}
function rmToggleCat(catId,on){
  document.querySelectorAll('#rm-inst-picker .rm-inst').forEach(x=>{if(x.dataset.cat===catId)x.checked=on;});
  rmPickerChanged();
}
window.rmPickerChanged=rmPickerChanged;window.rmToggleCat=rmToggleCat;
function _applyRoomExamInsts(room,ids){
  const cats=[...new Set(ids.map(id=>(DB.instruments.items.find(i=>i.id===id)||{}).cat).filter(Boolean))];
  room.allowedItems=ids.slice();room.allowedCats=cats;room.cats=cats;
}
function _roomExamLabel(r){
  const sp=_roomExamSpec(r);
  if(sp.empty)return '<span style="color:var(--rust)">尚未設定考試樂器</span>';
  const items=DB.instruments.items||[];
  if(!sp.byItem)return (DB.instruments.categories||[]).filter(c=>sp.cats.has(c.id)).map(c=>escHtml(c.name)).join('、')+'（大項）';
  return [...sp.insts].map(id=>escHtml((items.find(i=>i.id===id)||{}).name||id)).join('、');
}
function revealCode(id,btn){const r=DB.rooms.find(x=>x.id===id);if(!r)return;btn.parentNode.innerHTML=`<code style="font-family:DM Mono,monospace;background:var(--cream);padding:3px 8px;border-radius:var(--r);letter-spacing:3px">${r.code}</code>`;}
function addRoom(){
  document.getElementById('edit-modal-title').textContent='新增考場';
  const catCheckboxes=DB.instruments.categories.map(cat=>`
    <label style="display:flex;align-items:center;gap:8px;margin-bottom:6px;cursor:pointer">
      <input type="checkbox" value="${cat.id}">
      <span style="font-size:13px">${cat.name}</span>
    </label>`).join('');
  document.getElementById('edit-modal-body').innerHTML=`
    <div class="fr">
      <div class="fg"><label>考場名稱</label><input type="text" id="rm-name" placeholder="如：木管考場"></div>
      <div class="fg"><label>評審代碼</label><input type="text" id="rm-code" placeholder="如：WW2025" style="font-family:\'DM Mono\',monospace;letter-spacing:3px"></div>
      <div class="fg"><label>監考代碼（選填）</label><input type="text" id="rm-invig-code" placeholder="預設：I-評審代碼" style="font-family:\'DM Mono\',monospace;letter-spacing:3px"></div>
    </div>
    <div class="fg" style="margin-bottom:12px"><label>考試地點</label><input type="text" id="rm-location" placeholder="如：音樂廳 A 室、二樓演奏廳..."></div>
    <div class="fr" style="margin-bottom:12px">
      <div class="fg"><label>考試日期時間（開始）</label><input type="datetime-local" id="rm-date-start"></div>
      <div class="fg"><label>考試日期時間（結束）</label><input type="datetime-local" id="rm-date-end"></div>
    </div>
    ${_roomInstPickerHtml(new Set())}`;
  rmPickerChanged();
  document.getElementById('edit-modal-save').onclick=()=>{
    const name=document.getElementById('rm-name').value.trim();
    const code=document.getElementById('rm-code').value.trim();
    const location=document.getElementById('rm-location').value.trim();
    const dateStart=document.getElementById('rm-date-start').value||'';
    const dateEnd=document.getElementById('rm-date-end').value||'';
    if(!name||!code){showToast('請填寫名稱及代碼','err');return;}
    const invigCode=document.getElementById('rm-invig-code').value.trim()||('I-'+code);
    const nr={id:'r'+Date.now(),name,code,invigCode,location,dateStart,dateEnd,allowedCats:[],cats:[],allowedItems:[]};
    _applyRoomExamInsts(nr,_readRoomInstPicker());
    DB.rooms.push(nr);fbSet('rooms',nr.id,{...nr,_order:DB.rooms.length-1});
    closeOverlay('edit-modal');showToast('已新增 '+name,'ok');renderRooms();initDropdowns();
  };
  openOverlay('edit-modal');
}
function editRoom(id){
  const r=DB.rooms.find(x=>x.id===id);if(!r)return;
  document.getElementById('edit-modal-title').textContent='編輯考場 — '+r.name;
  const catCheckboxes=DB.instruments.categories.map(cat=>`
    <label style="display:flex;align-items:center;gap:8px;margin-bottom:6px;cursor:pointer">
      <input type="checkbox" value="${cat.id}" ${(r.allowedCats||r.cats||[]).includes(cat.id)?'checked':''}>
      <span style="font-size:13px">${cat.name}</span>
    </label>`).join('');
  document.getElementById('edit-modal-body').innerHTML=`
    <div class="fr">
      <div class="fg"><label>考場名稱</label><input type="text" id="rm-name" value="${r.name}"></div>
      <div class="fg"><label>評審代碼</label><input type="text" id="rm-code" value="${r.code}" style="font-family:\'DM Mono\',monospace;letter-spacing:3px"></div>
      <div class="fg"><label>監考代碼</label><input type="text" id="rm-invig-code" value="${r.invigCode||('I-'+r.code)}" style="font-family:\'DM Mono\',monospace;letter-spacing:3px"></div>
    </div>
    <div class="fg" style="margin-bottom:12px"><label>考試地點</label><input type="text" id="rm-location" value="${r.location||''}" placeholder="如：音樂廳 A 室..."></div>
    <div class="fr" style="margin-bottom:12px">
      <div class="fg"><label>考試日期時間（開始）</label><input type="datetime-local" id="rm-date-start" value="${r.dateStart||''}" ></div>
      <div class="fg"><label>考試日期時間（結束）</label><input type="datetime-local" id="rm-date-end" value="${r.dateEnd||''}" ></div>
    </div>
    ${_roomInstPickerHtml(_roomExamSpec(r).insts)}`;
  rmPickerChanged();
  document.getElementById('edit-modal-save').onclick=()=>{
    r.name=document.getElementById('rm-name').value.trim()||r.name;
    r.code=document.getElementById('rm-code').value.trim()||r.code;
    r.invigCode=document.getElementById('rm-invig-code').value.trim()||('I-'+r.code);
    r.location=document.getElementById('rm-location').value.trim();
    r.dateStart=document.getElementById('rm-date-start').value||'';
    r.dateEnd=document.getElementById('rm-date-end').value||'';
    _applyRoomExamInsts(r,_readRoomInstPicker());
    _syncRoomStateToExam(r);
    fbSet('rooms',r.id,{...r,_order:DB.rooms.indexOf(r)});
    closeOverlay('edit-modal');showToast('已更新；考試排程的大項／細項已同步，請到「考試排程」按「儲存排程」','ok');renderRooms();initDropdowns();try{renderAdminTeachers();}catch(e){}
  };
  openOverlay('edit-modal');
}
function delRoom(id){
  const idx=DB.rooms.findIndex(r=>r.id===id);
  if(idx<0)return;
  const name=DB.rooms[idx].name;
  if(!confirm(`確定刪除考場「${name}」？\n該考場的所有評分、排程快照也會一併清除，不可復原。`))return;
  // ★ 級聯清理
  fbDelete('rooms',id);
  // juryScores（REST：刪 collection 需逐筆刪 entries）
  if(DB.juryScores[id]){
    const entryKeys=Object.keys(DB.juryScores[id]);
    entryKeys.forEach(ek=>fbDelete('juryScores/'+id+'/entries',ek));
    delete DB.juryScores[id];
  }
  // liveExam
  if(DB.liveExam[id]){delete DB.liveExam[id];fbDelete('liveExam',id);}
  // blackSign
  if(DB.blackSign[id]){delete DB.blackSign[id];fbDelete('blackSign',id);}
  // savedScheduleSnapshot
  if(DB.savedScheduleSnapshot[id]){
    delete DB.savedScheduleSnapshot[id];
    // ★ 修正 R9：刪除分拆的 scheduleSnapshots 文件
    fbDelete('scheduleSnapshots',id);
    // 舊版相容
    try{
      const snapStr=JSON.stringify(DB.savedScheduleSnapshot);
      if(snapStr.length<800000)fbSet('scheduleState','snapshot',{data:snapStr});
    }catch(e){}
  }
  // SCH_STATE
  delete _SCH_ROOM_STATES[id];
  if(SCH_STATE.roomId===id){SCH_STATE.roomId='';SCH_STATE.extraEntries=[];SCH_STATE.removedEntries=new Set();}
  // 從陣列移除
  DB.rooms.splice(idx,1);
  renderRooms();renderRoomFields();schInitRoomTabs();initDropdowns();
  showToast('已刪除考場「'+name+'」（關聯評分與排程資料已清除）','err');
}
window.delRoom=delRoom;

function renderClassList(){
  const c=document.getElementById('class-list');if(!c)return;c.innerHTML='';
  DB.classes.forEach((cls,i)=>{
    const div=document.createElement('div');div.className='exam-item';div.draggable=true;
    div.innerHTML=`<div class="dh">⠿</div><div class="ei-info"><div class="ei-name">${cls}</div></div>
      <button class="btn btn-s btn-xs" onclick="renameClass(${i})">改名</button>
      <button class="btn btn-d btn-xs" onclick="delClass(${i})">刪</button>`;
    // drag for classes
    div.addEventListener('dragstart',e=>{div.classList.add('dragging');e.dataTransfer.setData('text/plain',i);});
    div.addEventListener('dragend',()=>div.classList.remove('dragging'));
    div.addEventListener('dragover',e=>{e.preventDefault();const after=getDragAfter(c,e.clientY);const dr=c.querySelector('.dragging');if(after)c.insertBefore(dr,after);else c.appendChild(dr);});
    div.addEventListener('drop',()=>{
      // Rebuild DB.classes from current DOM order
      const items=[...c.querySelectorAll('.exam-item')];
      const newOrder=items.map(el=>el.querySelector('.ei-name').textContent);
      DB.classes.length=0;newOrder.forEach(n=>DB.classes.push(n));
      fbSet('classes','main',{list:[...DB.classes]});initDropdowns();
    });
    c.appendChild(div);
  });
}
function addClass(){const n=prompt('新班級名稱：');if(!n)return;DB.classes.push(n);fbSet('classes','main',{list:[...DB.classes]});renderClassList();initDropdowns();showToast('已新增 '+n,'ok');}
function renameClass(i){
  const old=DB.classes[i];
  const n=prompt('新名稱：',old);
  if(!n||n===old)return;
  // ★ 修正：改名時同步搬移學生（原本只改清單字串，學生身上的班名沒跟著改，導致學生「消失」）
  const affected=DB.users.filter(u=>u.role==='student'&&u.class===old);
  if(affected.length){
    const ok=confirm(`「${old}」改名為「${n}」\n\n有 ${affected.length} 位學生屬於此班，將一併移至新班名。\n確定執行？`);
    if(!ok)return;
  }
  DB.classes[i]=n;
  fbSet('classes','main',{list:[...DB.classes]});
  // 批次更新學生班名並寫回 Firebase
  affected.forEach(u=>{u.class=n;fbSet('users',u.id,u);});
  renderClassList();initDropdowns();
  showToast(affected.length?`已更名並移動 ${affected.length} 位學生`:'已更新','ok');
}
function delClass(i){DB.classes.splice(i,1);fbSet('classes','main',{list:[...DB.classes]});renderClassList();initDropdowns();showToast('已刪除','err');}

// ════════════════════════════════════════════════
// ADMIN - TIMING
// ════════════════════════════════════════════════
const pageLabels={rep:'學生曲目填寫',scores:'成績查閱',jury:'評審評分',teacher:'教師評量',schedule:'考試排程'};
function renderTiming(){
  const tb=document.getElementById('timing-body');const ab=document.getElementById('announce-body');if(!tb||!ab)return;
  tb.innerHTML=Object.entries(DB.config.pages).map(([k,v])=>`
    <div style="margin-bottom:14px;padding-bottom:14px;border-bottom:1px solid var(--cream)">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px">
        <span style="font-family:\'DM Mono\',monospace;font-size:10px">${pageLabels[k]}</span>
        <label class="tgl"><input type="checkbox" ${v.visible?'checked':''} onchange="DB.config.pages['${k}'].visible=this.checked"><span class="tgl-sl"></span></label>
      </div>
      <div class="fr" style="margin-bottom:0">
        <div class="fg"><label>開放</label><input type="datetime-local" value="${v.open}" onchange="DB.config.pages['${k}'].open=this.value"></div>
        <div class="fg"><label>截止</label><input type="datetime-local" value="${v.close}" onchange="DB.config.pages['${k}'].close=this.value"></div>
      </div>
    </div>`).join('');
  ab.innerHTML=Object.entries(DB.config.pages).map(([k,v])=>`
    <div class="fg" style="margin-bottom:10px"><label>${pageLabels[k]} 公告</label><input type="text" value="${v.announce||''}" placeholder="（留空不顯示）" onchange="DB.config.pages['${k}'].announce=this.value"></div>`).join('')+
    '<button class="btn btn-p" onclick="saveAnnounce()">儲存公告</button>';
}
function fbSaveConfig(){
  fbSet('config','main',{
    weights:DB.config.weights,
    scoreCaps:DB.config.scoreCaps,
    hardCap:DB.config.hardCap,
    trimRules:DB.config.trimRules,
    pages:DB.config.pages,
    studentAccess:DB.config.studentAccess,
    teacherAccess:DB.config.teacherAccess,
    repHint:DB.config.repHint,
    tyTitle:DB.config.tyTitle,
    tyText:DB.config.tyText,
    teacherScheduleClosedMsg:DB.config.teacherScheduleClosedMsg||'',
    instRestrict:DB.config.instRestrict||{major:[],minor:[],elective:[]},
    instRestrictMsg:DB.config.instRestrictMsg||{major:{},minor:{},elective:{}},
    repConfirmMsg:DB.config.repConfirmMsg||'',
    pendingMsg:DB.config.pendingMsg||{},
    bulletin:DB.config.bulletin||{student:'',teacher:''},
    examRules:DB.config.examRules||{classical:'',pop:''},
    assignedPieces:DB.config.assignedPieces||'',
    assignedPiecesRules:DB.config.assignedPiecesRules||[],
    resultsPublished:DB.config.resultsPublished||false,           // ★ 需求4
    resultsPublishedAt:DB.config.resultsPublishedAt||null,        // ★ 需求4
    scaleRules:DB.config.scaleRules||{},                          // ★ 修正：音階調性規則先前漏存，重新整理就消失
    roomScaleMode:DB.config.roomScaleMode||{},                    // ★ 修正：各考場音階套用方式
    liveScreenCrossDevice:!!DB.config.liveScreenCrossDevice,      // ★ 修正：跨裝置大螢幕開關
  });
}
function saveTiming(){fbSaveConfig();showToast('時間設定已儲存 ✓','ok');}
function saveAnnounce(){fbSaveConfig();showToast('公告已更新 ✓','ok');}

function saveBulletin(){
  const s=(document.getElementById('bulletin-student')?.value||'').trim();
  const t=(document.getElementById('bulletin-teacher')?.value||'').trim();
  if(!DB.config.bulletin)DB.config.bulletin={};
  DB.config.bulletin.student=s;
  DB.config.bulletin.teacher=t;
  fbSaveConfig();
  showToast('公布欄已儲存 ✓','ok');
  renderBulletin();
}
window.saveBulletin=saveBulletin;

// ════════════════════════════════════════════════
// 考試規則 & 指定曲（富文本系統）
// ════════════════════════════════════════════════

let _erCurrentTab='classical';
let _erDirty=false;

// 前台：切換顯示面板
function switchExamRulesTab(tab,btn){
  document.querySelectorAll('#exam-rules-tabs .btn').forEach(b=>{
    const isActive=b.id===`ertab-${tab}`;
    b.className=isActive?'btn btn-p':'btn btn-s';
    b.style.cssText='font-size:14px;padding:11px 26px;display:flex;align-items:center;gap:7px';
  });
  document.querySelectorAll('.er-panel').forEach(p=>p.style.display='none');
  const panel=document.getElementById(`er-panel-${tab}`);
  const empty=document.getElementById('er-empty');
  const content=document.getElementById(`er-content-${tab}`);
  const html=tab==='assigned'?(DB.config.assignedPieces||''):(DB.config.examRules?.[tab]||'');
  if(html&&html.replace(/<[^>]+>/g,'').trim()){
    if(panel)panel.style.display='block';
    if(empty)empty.style.display='none';
    if(content){
      content.innerHTML=html;
      // ★ 為過寬的表格加上「可左右滑動」提示（手機常見問題）
      setTimeout(()=>{
        try{
          content.querySelectorAll('table').forEach(t=>{
            // 表格實際內容寬 vs 顯示寬
            if(t.scrollWidth>t.clientWidth+2){
              if(!t.dataset.scrollHinted){
                t.dataset.scrollHinted='1';
                // 在表格上方插入提示
                const hint=document.createElement('div');
                hint.style.cssText='font-family:DM Mono,monospace;font-size:10px;color:var(--gold);margin:4px 0 -2px;letter-spacing:1px;display:flex;align-items:center;gap:4px';
                hint.innerHTML='← 表格可左右滑動 →';
                t.parentNode.insertBefore(hint,t);
                // 滑動後淡出提示
                t.addEventListener('scroll',()=>{
                  if(t.scrollLeft>4)hint.style.opacity='0.3';
                },{passive:true});
              }
            }
          });
          // 圖片過寬時自動縮放
          content.querySelectorAll('img').forEach(img=>{
            img.style.maxWidth='100%';
            img.style.height='auto';
          });
        }catch(e){console.warn('[exam-rules] 表格捲動偵測失敗',e);}
      },80);
    }
  } else {
    if(panel)panel.style.display='none';
    if(empty)empty.style.display='block';
  }
}
window.switchExamRulesTab=switchExamRulesTab;

// 後台：切換編輯 tab
function switchErAdminTab(tab){
  if(_erDirty&&!confirm('目前有未儲存的變更，切換分頁將會遺失。確定要切換嗎？'))return;
  _erCurrentTab=tab;_erDirty=false;
  ['classical','pop','assigned'].forEach(t=>{
    const b=document.getElementById(`er-admin-tab-${t}`);
    if(b)b.className=t===tab?'btn btn-p btn-sm':'btn btn-s btn-sm';
  });
  const editor=document.getElementById('er-editor');if(!editor)return;
  const html=tab==='assigned'?(DB.config.assignedPieces||''):(DB.config.examRules?.[tab]||'');
  editor.innerHTML=html||'<p><br></p>';
  const d=document.getElementById('er-dirty-indicator'),s=document.getElementById('er-saved-indicator');
  if(d)d.style.display='none';if(s)s.style.display='none';
}
window.switchErAdminTab=switchErAdminTab;

// 初始化編輯器
function initExamRulesEditor(){
  const editor=document.getElementById('er-editor');if(!editor)return;
  const html=DB.config.examRules?.classical||'';
  editor.innerHTML=html||'<p><br></p>';
  _erCurrentTab='classical';_erDirty=false;
}
window.initExamRulesEditor=initExamRulesEditor;

// execCommand 包裝
function erExec(cmd,val){
  const editor=document.getElementById('er-editor');if(!editor)return;
  editor.focus();document.execCommand(cmd,false,val||null);erMarkDirty();
}
window.erExec=erExec;

function erMarkDirty(){
  if(!_erDirty){
    _erDirty=true;
    const d=document.getElementById('er-dirty-indicator'),s=document.getElementById('er-saved-indicator');
    if(d)d.style.display='block';if(s)s.style.display='none';
  }
}
window.erMarkDirty=erMarkDirty;

function erHandleTab(e){
  if(e.key==='Tab'){e.preventDefault();document.execCommand('insertHTML',false,'&nbsp;&nbsp;&nbsp;&nbsp;');}
}
window.erHandleTab=erHandleTab;

// 插入表格
function erInsertTable(){
  const cols=parseInt(prompt('欄數（1–10）：','3'))||3;
  const rows=parseInt(prompt('列數（1–20）：','4'))||4;
  if(cols<1||cols>10||rows<1||rows>20){showToast('欄列數超出範圍','err');return;}
  const header='<tr>'+Array.from({length:cols},(_,i)=>`<th>標題${i+1}</th>`).join('')+'</tr>';
  const body=Array.from({length:rows},()=>'<tr>'+Array.from({length:cols},()=>'<td><br></td>').join('')+'</tr>').join('');
  const html=`<table><thead>${header}</thead><tbody>${body}</tbody></table><p><br></p>`;
  const editor=document.getElementById('er-editor');if(!editor)return;
  editor.focus();document.execCommand('insertHTML',false,html);erMarkDirty();
}
window.erInsertTable=erInsertTable;

// 插入圖片（base64）
function erInsertImage(){
  const input=document.createElement('input');input.type='file';input.accept='image/*';
  input.onchange=e=>{
    const file=e.target.files[0];if(!file)return;
    if(file.size>3*1024*1024){showToast('圖片請勿超過 3MB','err');return;}
    const reader=new FileReader();
    reader.onload=ev=>{
      const src=ev.target.result;
      const html=`<img src="${src}" alt="插入圖片" style="max-width:100%;height:auto"><p><br></p>`;
      const editor=document.getElementById('er-editor');if(!editor)return;
      editor.focus();document.execCommand('insertHTML',false,html);erMarkDirty();
    };
    reader.readAsDataURL(file);
  };input.click();
}
window.erInsertImage=erInsertImage;

// 儲存
async function saveExamRules(){
  if(!requireRole('admin'))return;
  const editor=document.getElementById('er-editor');if(!editor)return;
  const html=editor.innerHTML;
  if(!DB.config.examRules)DB.config.examRules={classical:'',pop:''};
  if(_erCurrentTab==='assigned'){DB.config.assignedPieces=html;}
  else{DB.config.examRules[_erCurrentTab]=html;}
  fbSet('config','main',{examRules:DB.config.examRules,assignedPieces:DB.config.assignedPieces||''});
  // ★ 自動推送 examRules：學生/教師下次登入會自動看到最新規則
  await publishSnapshot('examRules');
  _erDirty=false;
  const d=document.getElementById('er-dirty-indicator'),s=document.getElementById('er-saved-indicator');
  if(d)d.style.display='none';
  if(s){s.style.display='block';setTimeout(()=>{s.style.display='none';},3000);}
  const label=_erCurrentTab==='classical'?'古典音樂規則':_erCurrentTab==='pop'?'流行音樂規則':'部分項目指定曲';
  showToast(`「${label}」已儲存並推送 ✓`,'ok');
  renderExamRulesPage();
}
window.saveExamRules=saveExamRules;

// 渲染前台
function renderExamRulesPage(){
  // ★ 快取機制：學生/教師只看「公告版」考試規則（避免看到管理員草稿）
  let rules=DB.config.examRules||{};
  let assigned=DB.config.assignedPieces||'';
  if((ST.role==='student'||ST.role==='teacher')){
    const cached=getCachedDataset('examRules');
    if(cached){
      if(cached.examRules)rules=cached.examRules;
      if(cached.assignedPieces!==undefined)assigned=cached.assignedPieces;
    } else {
      // 第一次：用目前資料寫入快取
      try{setCachedDataset('examRules',{examRules:rules,assignedPieces:assigned});}catch(e){}
    }
  }
  ['classical','pop'].forEach(t=>{
    const el=document.getElementById(`er-content-${t}`);
    if(el)el.innerHTML=rules[t]||'';
  });
  const ap=document.getElementById('er-content-assigned');
  if(ap)ap.innerHTML=assigned;
  // 預設顯示第一個有內容的 tab
  const hasClassical=!!(rules.classical||'').replace(/<[^>]+>/g,'').trim();
  if(hasClassical)switchExamRulesTab('classical');
  else{document.querySelectorAll('.er-panel').forEach(p=>p.style.display='none');const e=document.getElementById('er-empty');if(e)e.style.display='block';}
}
window.renderExamRulesPage=renderExamRulesPage;

function renderBulletin(){
  // 學生公布欄
  const sb=document.getElementById('bulletin-display-student');
  if(sb){
    const txt=DB.config.bulletin?.student||'';
    sb.style.display=txt?'block':'none';
    sb.querySelector('.bulletin-text').textContent=txt;
  }
  // 教師公布欄
  const tb=document.getElementById('bulletin-display-teacher');
  if(tb){
    const txt=DB.config.bulletin?.teacher||'';
    tb.style.display=txt?'block':'none';
    tb.querySelector('.bulletin-text').textContent=txt;
  }
  // 後台編輯框
  const bsi=document.getElementById('bulletin-student');
  if(bsi)bsi.value=DB.config.bulletin?.student||'';
  const bti=document.getElementById('bulletin-teacher');
  if(bti)bti.value=DB.config.bulletin?.teacher||'';
}
window.renderBulletin=renderBulletin;

// ════════════════════════════════════════════════
// ADMIN - SCORING
// ════════════════════════════════════════════════

// ── 舊版 er 函式 stub（向下相容，_fnMap 引用） ──
function erShowTab(key,btn){switchExamRulesTab(key,btn);}
window.erShowTab=erShowTab;
function erAdminTab(key,btn){switchErAdminTab(key);}
window.erAdminTab=erAdminTab;
function erCmd(key,cmd,val){erExec(cmd,val);}
window.erCmd=erCmd;
function erSave(key){saveExamRules();}
window.erSave=erSave;
function erInitAdminEditors(){initExamRulesEditor();setTimeout(()=>switchErAdminTab('classical'),30);}
window.erInitAdminEditors=erInitAdminEditors;
function renderTrimRules(){
  const c=document.getElementById('trim-list');if(!c)return;
  c.innerHTML=DB.config.trimRules.map((r,i)=>`
    <div style="display:flex;gap:7px;align-items:center;margin-bottom:7px;flex-wrap:wrap">
      <div class="fg" style="min-width:60px;margin-bottom:0"><label>≥ 人</label><input type="number" value="${r.minJ}" min="0" onchange="DB.config.trimRules[${i}].minJ=+this.value"></div>
      <div class="fg" style="min-width:60px;margin-bottom:0"><label>≤ 人</label><input type="number" value="${r.maxJ}" min="0" onchange="DB.config.trimRules[${i}].maxJ=+this.value"></div>
      <div class="fg" style="min-width:60px;margin-bottom:0"><label>去最高</label><input type="number" value="${r.trimH}" min="0" max="5" onchange="DB.config.trimRules[${i}].trimH=+this.value"></div>
      <div class="fg" style="min-width:60px;margin-bottom:0"><label>去最低</label><input type="number" value="${r.trimT}" min="0" max="5" onchange="DB.config.trimRules[${i}].trimT=+this.value"></div>
      <button class="btn btn-d btn-xs" style="margin-top:16px" onclick="DB.config.trimRules.splice(${i},1);renderTrimRules()">✕</button>
    </div>`).join('');
}
function addTrim(){DB.config.trimRules.push({id:Date.now(),minJ:0,maxJ:0,trimH:0,trimT:0});renderTrimRules();}
function saveTrimRules(){fbSaveConfig();showToast('去頭去尾規則已儲存 ✓','ok');}
window.saveTrimRules=saveTrimRules;
function saveWeights(){
  const s=+document.getElementById('w-scale').value,a=+document.getElementById('w-assigned').value,f=+document.getElementById('w-free').value;
  if(s+a+f!==100){showToast('三項必須合計 100%','err');return;}
  DB.config.weights={scale:s/100,assigned:a/100,free:f/100};fbSaveConfig();showToast('權重已儲存 ✓','ok');
}

// ★ 各年級評分上限：儲存 + 渲染
function saveScoreCaps(){
  const g1=+document.getElementById('cap-g1').value||0;
  const g2=+document.getElementById('cap-g2').value||0;
  const g3=+document.getElementById('cap-g3').value||0;
  const hard=+document.getElementById('cap-hard').value||95;
  DB.config.scoreCaps={1:g1,2:g2,3:g3};
  DB.config.hardCap=hard;
  fbSaveConfig();
  showToast('評分上限已儲存 ✓','ok');
  renderPendingCapSummary();
}
window.saveScoreCaps=saveScoreCaps;

function renderScoreCapsConfig(){
  const caps=DB.config.scoreCaps||{1:85,2:87,3:89};
  const g1=document.getElementById('cap-g1'),g2=document.getElementById('cap-g2'),g3=document.getElementById('cap-g3');
  if(g1)g1.value=caps[1]??85;
  if(g2)g2.value=caps[2]??87;
  if(g3)g3.value=caps[3]??89;
  const gh=document.getElementById('cap-hard');
  if(gh)gh.value=DB.config.hardCap??95;
  renderPendingCapSummary();
}
window.renderScoreCapsConfig=renderScoreCapsConfig;

// ★ 顯示目前待審「超過評分上限」筆數摘要
function renderPendingCapSummary(){
  const el=document.getElementById('cap-pending-summary');if(!el)return;
  const pending=Object.values(DB.pendingApprovals||{}).filter(r=>r.kind==='jury'&&r.status==='pending');
  el.textContent=pending.length?`⚠ 目前有 ${pending.length} 筆現場評分超過上限，待審核（請至「成績總表」分頁的審核區處理）`:'';
}
window.renderPendingCapSummary=renderPendingCapSummary;

// ════════════════════════════════════════════════
// ★ 大螢幕：音階調性規則設定（年級 × 修別）
// ════════════════════════════════════════════════
// 編輯期間的暫存（避免每次輸入都動 DB）
let _sclDraft=null;
function _sclGetDraft(){
  if(_sclDraft)return _sclDraft;
  _sclDraft=JSON.parse(JSON.stringify(DB.config.scaleRules||{}));
  return _sclDraft;
}
function renderScaleRules(preserveDraft){
  const grid=document.getElementById('scl-rule-grid');
  if(!grid)return;
  // 只有在「非保留草稿」時才從 DB 重載（避免內部重繪把編輯中的內容洗掉）
  if(!preserveDraft||!_sclDraft) _sclDraft=JSON.parse(JSON.stringify(DB.config.scaleRules||{}));
  const cats=(DB.instruments.categories||[]).slice().sort((a,b)=>(a.order??99)-(b.order??99));
  const grades=[['1','高一'],['2','高二'],['3','高三']];
  const types=[['major','主修'],['minor','副修'],['elective','選修']];
  // 以「樂器大項」分組，每組可摺疊；組內 9 格（年級×修別）
  let html='';
  cats.forEach((cat,ci)=>{
    // 計算此大項已設定幾格
    let setCount=0;
    grades.forEach(([g])=>types.forEach(([t])=>{ const k=cat.id+'_'+g+'_'+t; if((_sclDraft[k]||[]).length)setCount++; }));
    const open = ci===0; // 預設展開第一個
    html+=`<div class="scl-cat-group" data-cat="${cat.id}">
      <div class="scl-cat-head ${open?'open':''}" onclick="sclToggleCat('${cat.id}')">
        <span class="scl-cat-arrow">▸</span>
        <span class="scl-cat-name">${escHtml(cat.name)}</span>
        <span class="scl-cat-count">${setCount?('已設 '+setCount+' / 9 格'):'尚未設定'}</span>
      </div>
      <div class="scl-cat-body" id="scl-cat-body-${cat.id}" style="${open?'':'display:none'}">
        <div class="scl-rule-grid-inner">`;
    grades.forEach(([g,gl])=>{
      types.forEach(([t,tl])=>{
        const key=cat.id+'_'+g+'_'+t;
        const list=_sclDraft[key]||[];
        const chips=list.map((v,vi)=>`<span class="scl-chip">${escHtml(v)}<button onclick="sclRemove('${key}',${vi})" title="移除">×</button></span>`).join('')
          ||'<span style="font-size:11px;color:var(--muted)">尚未設定</span>';
        html+=`<div class="scl-rule-card">
          <h4>${gl} · ${tl}</h4>
          <div id="scl-chips-${key}" style="margin-bottom:8px;min-height:24px">${chips}</div>
          <div style="display:flex;gap:6px">
            <input type="text" id="scl-inp-${key}" placeholder="輸入調性後按 +" style="flex:1;min-width:0;padding:5px 9px;border:1px solid var(--border);border-radius:var(--r);font-family:Noto Serif TC,serif;font-size:13px;outline:none" onkeydown="if(event.key==='Enter'){event.preventDefault();sclAdd('${key}');}">
            <button class="btn btn-p btn-sm" style="flex:0 0 auto" onclick="sclAdd('${key}')">＋</button>
          </div>
        </div>`;
      });
    });
    html+=`</div>
        <div style="margin-top:10px;padding-top:10px;border-top:1px dashed var(--border)">
          <span style="font-family:'DM Mono',monospace;font-size:9px;color:var(--muted)">快速套用：把某一格的清單複製到此大項全部 9 格</span>
          <div style="display:flex;gap:6px;align-items:center;margin-top:6px;flex-wrap:wrap">
            <input type="text" id="scl-bulk-${cat.id}" placeholder="多個調性用逗號或頓號分隔，如：C 大調、G 大調、F 大調" style="flex:1;min-width:200px;padding:5px 9px;border:1px solid var(--border);border-radius:var(--r);font-family:Noto Serif TC,serif;font-size:12px;outline:none">
            <button class="btn btn-b btn-sm" onclick="sclBulkApply('${cat.id}')" title="覆蓋此大項全部9格">套用到此大項全部</button>
          </div>
        </div>
      </div>
    </div>`;
  });
  grid.innerHTML=html;
  renderScaleRoomMode();
  const cd=document.getElementById('scl-cross-device');
  if(cd)cd.checked=!!DB.config.liveScreenCrossDevice;
}
window.renderScaleRules=renderScaleRules;

// 摺疊/展開某樂器大項
function sclToggleCat(catId){
  const body=document.getElementById('scl-cat-body-'+catId);
  const head=document.querySelector(`.scl-cat-group[data-cat="${catId}"] .scl-cat-head`);
  if(!body)return;
  const show=body.style.display==='none';
  body.style.display=show?'':'none';
  if(head)head.classList.toggle('open',show);
}
window.sclToggleCat=sclToggleCat;

// 快速套用：把一串調性覆蓋到此大項的全部 9 格
function sclBulkApply(catId){
  const inp=document.getElementById('scl-bulk-'+catId);
  if(!inp)return;
  const raw=inp.value.trim();
  if(!raw){showToast('請先輸入調性','warn');return;}
  const list=raw.split(/[,，、;；]+/).map(s=>s.trim()).filter(Boolean);
  if(!list.length)return;
  const d=_sclGetDraft();
  const grades=['1','2','3'],types=['major','minor','elective'];
  grades.forEach(g=>types.forEach(t=>{ d[catId+'_'+g+'_'+t]=list.slice(); }));
  inp.value='';
  renderScaleRules(true);
  // 重新展開此大項
  const body=document.getElementById('scl-cat-body-'+catId);
  if(body){body.style.display='';const h=document.querySelector(`.scl-cat-group[data-cat="${catId}"] .scl-cat-head`);if(h)h.classList.add('open');}
  showToast('已套用到此大項全部 9 格','ok');
}
window.sclBulkApply=sclBulkApply;

function renderScaleRoomMode(){
  const wrap=document.getElementById('scl-room-mode');
  if(!wrap)return;
  const cats=(DB.instruments.categories||[]).slice().sort((a,b)=>(a.order??99)-(b.order??99));
  const grades=[['1','高一'],['2','高二'],['3','高三']];
  const types=[['major','主修'],['minor','副修'],['elective','選修']];
  let opts='<option value="auto">依考生樂器×年級×修別自動</option>';
  cats.forEach(c=>{
    grades.forEach(([g,gl])=>types.forEach(([t,tl])=>{
      opts+=`<option value="${c.id}_${g}_${t}">固定用：${escHtml(c.name)}·${gl}·${tl} 清單</option>`;
    }));
  });
  wrap.innerHTML=DB.rooms.map(r=>{
    return `<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
      <span style="min-width:120px;font-family:'DM Mono',monospace;font-size:11px">${escHtml(r.name)}</span>
      <select id="scl-mode-${r.id}" style="padding:5px 10px;border:1px solid var(--border);border-radius:var(--r);font-family:Noto Serif TC,serif;font-size:13px;max-width:320px">${opts}</select>
    </div>`;
  }).join('');
  DB.rooms.forEach(r=>{
    const sel=document.getElementById('scl-mode-'+r.id);
    if(sel)sel.value=(DB.config.roomScaleMode||{})[r.id]||'auto';
  });
}

function sclAdd(key){
  const inp=document.getElementById('scl-inp-'+key);
  if(!inp)return;
  const v=inp.value.trim();
  if(!v)return;
  const d=_sclGetDraft();
  if(!d[key])d[key]=[];
  if(d[key].includes(v)){showToast('已有此調性','warn');return;}
  d[key].push(v);
  inp.value='';
  _sclRefreshChips(key);
  inp.focus();
}
window.sclAdd=sclAdd;

function sclRemove(key,idx){
  const d=_sclGetDraft();
  if(d[key])d[key].splice(idx,1);
  _sclRefreshChips(key);
}
window.sclRemove=sclRemove;

function _sclRefreshChips(key){
  const el=document.getElementById('scl-chips-'+key);
  if(!el)return;
  const d=_sclGetDraft();
  const list=d[key]||[];
  el.innerHTML=list.map((v,vi)=>`<span class="scl-chip">${escHtml(v)}<button onclick="sclRemove('${key}',${vi})" title="移除">×</button></span>`).join('')
    ||'<span style="font-size:11px;color:var(--muted)">尚未設定</span>';
}

async function saveScaleRules(){
  const d=_sclGetDraft();
  // 清掉空清單
  Object.keys(d).forEach(k=>{ if(!d[k]||!d[k].length)delete d[k]; });
  DB.config.scaleRules=JSON.parse(JSON.stringify(d));
  // 各考場套用方式
  const mode={};
  DB.rooms.forEach(r=>{ const sel=document.getElementById('scl-mode-'+r.id); if(sel&&sel.value!=='auto')mode[r.id]=sel.value; });
  DB.config.roomScaleMode=mode;
  // 跨裝置
  const cd=document.getElementById('scl-cross-device');
  DB.config.liveScreenCrossDevice=!!(cd&&cd.checked);
  // ★ 修正：音階規則改存獨立文件 config/scaleRules（不跟肥大的 config/main 擠，避免文件過大寫入失敗）
  //   並且「真的等待」寫入結果——先前 fbSet 非同步發射就顯示成功，實際失敗也看不到。
  showToast('儲存中...','sync');
  try{
    let ok=false;
    const payload={rules:DB.config.scaleRules,roomScaleMode:mode,liveScreenCrossDevice:DB.config.liveScreenCrossDevice,_updatedAt:new Date().toISOString()};
    if(window._FB?._rest){
      ok=await window._FB._set('config/scaleRules',payload);
    } else if(window._FB?.db){
      await window._FB.db.collection('config').doc('scaleRules').set(payload);
      ok=true;
    }
    if(ok){
      _sclDraft=null;
      showToast('音階規則已儲存 ✓','ok');
      console.log('[音階規則] 已寫入 config/scaleRules，規則數：',Object.keys(DB.config.scaleRules).length);
    } else {
      showToast('⚠ 儲存失敗！請檢查網路後重試（設定僅暫存於此頁面）','err');
    }
  }catch(e){
    console.error('[音階規則儲存失敗]',e);
    showToast('⚠ 儲存失敗：'+(e.message||'未知錯誤'),'err');
  }
}
window.saveScaleRules=saveScaleRules;

// ★ #5 渲染各考場評分欄位設定
function renderRoomFields(){
  const el=document.getElementById('room-fields-body');if(!el)return;
  if(!DB.rooms.length){el.innerHTML='<p style="color:var(--muted);font-size:12px">尚無考場</p>';return;}
  const allCats=DB.instruments.categories||[];
  const allInsts=DB.instruments.items||[];
  const allClasses=DB.classes||[];
  el.innerHTML=DB.rooms.map(r=>{
    const fields=getRoomFields(r.id);
    const fieldRows=fields.map((f,fi)=>{
      const rules=f.skipRules||[];
      // 每條排除規則的 UI
      const rulesHtml=rules.length?rules.map((rule,ri)=>`
        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;padding:5px 8px;background:var(--cream);border-radius:var(--r);margin-bottom:4px" id="rf-rule-${r.id}-${fi}-${ri}">
          <span style="font-family:DM Mono,monospace;font-size:8px;color:var(--muted);white-space:nowrap">規則${ri+1}</span>
          <select data-rule-cat style="padding:3px 6px;border:1px solid var(--border);border-radius:var(--r);font-size:11px;outline:none;background:var(--white);max-width:100px">
            <option value="">全部大項</option>
            ${allCats.map(c=>`<option value="${c.id}" ${rule.catId===c.id?'selected':''}>${c.name}</option>`).join('')}
          </select>
          <select data-rule-inst style="padding:3px 6px;border:1px solid var(--border);border-radius:var(--r);font-size:11px;outline:none;background:var(--white);max-width:110px">
            <option value="">全部樂器（細項）</option>
            ${allInsts.map(i=>`<option value="${i.id}" ${rule.instId===i.id?'selected':''}>${i.name}</option>`).join('')}
          </select>
          <select data-rule-type style="padding:3px 6px;border:1px solid var(--border);border-radius:var(--r);font-size:11px;outline:none;background:var(--white)">
            <option value="">全部修別</option>
            <option value="major" ${rule.type==='major'?'selected':''}>主修</option>
            <option value="minor" ${rule.type==='minor'?'selected':''}>副修</option>
            <option value="elective" ${rule.type==='elective'?'selected':''}>選修</option>
          </select>
          <select data-rule-cls style="padding:3px 6px;border:1px solid var(--border);border-radius:var(--r);font-size:11px;outline:none;background:var(--white);max-width:90px">
            <option value="">全部班級</option>
            ${allClasses.map(c=>`<option value="${c}" ${rule.cls===c?'selected':''}>${c}</option>`).join('')}
          </select>
          <button onclick="rfRemoveRule('${r.id}',${fi},${ri})" style="background:none;border:none;cursor:pointer;color:var(--rust);font-size:13px;padding:0 2px;line-height:1" title="刪除此規則">✕</button>
        </div>`).join('')
        :'<div style="font-family:\'DM Mono\',monospace;font-size:9px;color:var(--border);padding:4px 2px">尚無排除條件，此欄對所有人計分</div>';

      // ★ 個別學生例外（不受上述條件限制，直接指定特定學生×修別此欄不計分）
      const skipEntries=f.skipEntries||[];
      const skipStuHtml=`
        <div style="margin-top:8px;padding:6px 8px;background:var(--cream);border-radius:var(--r)">
          <div style="font-family:DM Mono,monospace;font-size:8px;letter-spacing:1px;color:var(--rust);margin-bottom:5px;text-transform:uppercase">👤 個別學生例外（直接指定，不受上方條件限制）</div>
          <div id="rf-skipstu-${r.id}-${fi}" style="display:flex;flex-wrap:wrap;gap:5px;margin-bottom:6px">
            ${skipEntries.length?skipEntries.map(ek=>{
              const pe=_parseEntryKey(ek);
              const stu=DB.users.find(u=>u.id===pe.studentId);
              const lbl=(stu?stu.name:pe.studentId)+'（'+typeName(pe.type)+'）';
              return `<span style="display:inline-flex;align-items:center;gap:4px;background:var(--white);border:1px solid var(--border);border-radius:var(--r);padding:3px 6px;font-size:11px">${lbl}<button onclick="rfRemoveSkipStudent('${r.id}',${fi},'${ek}')" style="background:none;border:none;cursor:pointer;color:var(--rust);font-size:12px;line-height:1;padding:0">✕</button></span>`;
            }).join(''):'<span style="font-size:10px;color:var(--muted)">尚未指定個別學生</span>'}
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <select id="rf-addstu-${r.id}-${fi}" style="flex:1;min-width:180px;padding:3px 6px;border:1px solid var(--border);border-radius:var(--r);font-size:11px;outline:none;background:var(--white)">
              ${_allStudentTypeOptions().filter(o=>!skipEntries.includes(o.value)).map(o=>`<option value="${o.value}">${o.label}</option>`).join('')}
            </select>
            <button class="btn btn-s btn-xs" onclick="rfAddSkipStudent('${r.id}',${fi})">＋ 新增例外</button>
          </div>
        </div>`;

      // ★ 新增：重分配 UI（只有在有排除規則時才顯示）
      const otherFields=fields.filter((_,oi)=>oi!==fi);
      const redistData=f.redistribution||[];
      const redistHtml=rules.length&&otherFields.length?`
        <div style="margin-top:10px;padding:8px 10px;background:#f0f8ff;border:1px solid #bee3f8;border-radius:var(--r)">
          <div style="font-family:DM Mono,monospace;font-size:8px;letter-spacing:1px;color:var(--steel);margin-bottom:6px;text-transform:uppercase">
            ↩ 被排除時，此欄 <strong style="color:var(--ink)">${f.pct}%</strong> 如何重分配給其他欄（留空 = 自動按比例均攤）
          </div>
          <div id="rf-redist-${r.id}-${fi}" style="display:flex;flex-direction:column;gap:4px">
            ${otherFields.map((of,oi)=>{
              const existing=redistData.find(rd=>rd.fieldId===of.id);
              return `<div style="display:flex;align-items:center;gap:8px">
                <span style="font-family:DM Mono,monospace;font-size:9px;color:var(--muted);min-width:70px;white-space:nowrap">${of.label}</span>
                <input type="number" data-redist-field="${of.id}" value="${existing?existing.pct:''}" min="0" max="100" placeholder="留空=自動"
                  style="width:68px;padding:3px 6px;border:1px solid var(--border);border-radius:var(--r);font-size:11px;font-family:DM Mono,monospace;outline:none;text-align:center"
                  title="此欄被排除時，多少%分給「${of.label}」（留空表示自動按比例均攤）">
                <span style="font-family:DM Mono,monospace;font-size:9px;color:var(--muted)">%</span>
              </div>`;
            }).join('')}
          </div>
          <div style="font-family:DM Mono,monospace;font-size:8px;color:var(--muted);margin-top:5px">
            💡 填寫加總應等於 ${f.pct}%。若總和不足或留空，系統自動按其餘欄位比重補足。
          </div>
        </div>`:
        (rules.length&&!otherFields.length?'':'');

      return `<div style="border:1px solid var(--cream);border-radius:var(--r);margin-bottom:10px;overflow:hidden" id="rf-row-${r.id}-${fi}">
        <div style="background:var(--cream);padding:7px 10px;display:flex;gap:7px;align-items:flex-end;flex-wrap:wrap">
          <div class="fg" style="min-width:110px;margin-bottom:0"><label>欄位名稱</label>
            <input type="text" value="${f.label}" id="rf-lbl-${r.id}-${fi}" style="font-size:12px;padding:5px 8px">
          </div>
          <div class="fg" style="min-width:58px;max-width:68px;margin-bottom:0"><label>% 比重</label>
            <input type="number" value="${f.pct}" id="rf-pct-${r.id}-${fi}" min="0" max="100" style="font-size:12px;padding:5px 8px">
          </div>
          <button class="btn btn-d btn-xs" onclick="removeRoomField('${r.id}',${fi})">✕ 刪除欄位</button>
        </div>
        <div style="padding:8px 10px;background:var(--white)">
          <div style="font-family:DM Mono,monospace;font-size:8px;letter-spacing:1px;color:var(--rust);margin-bottom:6px;text-transform:uppercase">
            ⊘ 此欄自動標 * 不計分的條件（多條件為 OR；同一條件內大項、樂器（細項）、修別、班級為 AND；以「該筆 entry 本身」的修別＋大項＋樂器做比對，例：「木管組+選修」只跳「選修木管」，不影響該生主修木管；亦可指定到單一樂器）
          </div>
          <div id="rf-rules-${r.id}-${fi}">${rulesHtml}</div>
          <button class="btn btn-s btn-xs" style="margin-top:4px" onclick="rfAddRule('${r.id}',${fi})">＋ 新增排除條件</button>
          ${skipStuHtml}
          ${redistHtml}
        </div>
      </div>`;
    }).join('');
    return `<div style="border:1px solid var(--border);border-radius:var(--r);margin-bottom:14px;overflow:hidden">
      <div style="background:var(--ink);color:var(--gold);padding:8px 14px;font-family:DM Mono,monospace;font-size:9px;letter-spacing:2px;display:flex;align-items:center;justify-content:space-between">
        <span>${r.name}</span>
        <span style="font-size:8px;opacity:.6">評語欄固定存在</span>
      </div>
      <div style="padding:12px 14px;background:var(--white)">
        <div id="rf-fields-${r.id}">${fieldRows}</div>
        <div class="bg" style="margin-top:10px">
          <button class="btn btn-s btn-xs" onclick="addRoomField('${r.id}')">＋ 新增評分欄位</button>
          <button class="btn btn-p btn-xs" onclick="saveRoomFields('${r.id}')">💾 儲存此考場設定</button>
        </div>
      </div>
    </div>`;
  }).join('');
}
window.renderRoomFields=renderRoomFields;

// ★ 新增一條排除規則（即時 re-render）
function rfAddRule(roomId,fi){
  const r=DB.rooms.find(x=>x.id===roomId);if(!r)return;
  if(!r.scoreFields)r.scoreFields=getRoomFields(roomId);
  if(!r.scoreFields[fi].skipRules)r.scoreFields[fi].skipRules=[];
  // 先從畫面讀取目前所有規則，避免覆蓋
  rfReadRulesFromDOM(roomId,fi);
  r.scoreFields[fi].skipRules.push({catId:'',instId:'',type:'',cls:''});
  renderRoomFields();
}
window.rfAddRule=rfAddRule;

// ★ 取得「學生×修別」下拉選項（給個別學生例外使用）
function _allStudentTypeOptions(){
  const opts=[];
  students().forEach(u=>{
    ['major','minor','elective'].forEach(t=>{
      if(u[t]){
        opts.push({value:u.id+'_'+t, label:`${u.name}（${u.class||'-'}/${u.seat||'-'}）${typeName(t)}・${iname(u[t])}`});
      }
    });
  });
  opts.sort((a,b)=>a.label.localeCompare(b.label,'zh-TW'));
  return opts;
}
window._allStudentTypeOptions=_allStudentTypeOptions;

// ★ 將 entryKey（studentId_type）拆解回 {studentId,type}
function _parseEntryKey(ek){
  for(const t of ['major','minor','elective']){
    if(ek.endsWith('_'+t))return{studentId:ek.slice(0,-(t.length+1)),type:t};
  }
  return{studentId:ek,type:''};
}
window._parseEntryKey=_parseEntryKey;

// ★ 新增個別學生例外（指定學生×修別此欄不計分）
function rfAddSkipStudent(roomId,fi){
  const r=DB.rooms.find(x=>x.id===roomId);if(!r)return;
  if(!r.scoreFields)r.scoreFields=getRoomFields(roomId);
  rfReadRulesFromDOM(roomId,fi);
  const sel=document.getElementById('rf-addstu-'+roomId+'-'+fi);
  const val=sel?.value;
  if(!val){showToast('請先選擇學生','err');return;}
  if(!r.scoreFields[fi].skipEntries)r.scoreFields[fi].skipEntries=[];
  if(!r.scoreFields[fi].skipEntries.includes(val))r.scoreFields[fi].skipEntries.push(val);
  renderRoomFields();
}
window.rfAddSkipStudent=rfAddSkipStudent;

// ★ 刪除個別學生例外
function rfRemoveSkipStudent(roomId,fi,entryKey){
  const r=DB.rooms.find(x=>x.id===roomId);if(!r||!r.scoreFields)return;
  rfReadRulesFromDOM(roomId,fi);
  r.scoreFields[fi].skipEntries=(r.scoreFields[fi].skipEntries||[]).filter(e=>e!==entryKey);
  renderRoomFields();
}
window.rfRemoveSkipStudent=rfRemoveSkipStudent;

// ★ 刪除一條排除規則
function rfRemoveRule(roomId,fi,ri){
  const r=DB.rooms.find(x=>x.id===roomId);if(!r)return;
  if(!r.scoreFields)r.scoreFields=getRoomFields(roomId);
  rfReadRulesFromDOM(roomId,fi);
  r.scoreFields[fi].skipRules.splice(ri,1);
  renderRoomFields();
}
window.rfRemoveRule=rfRemoveRule;

// ★ 從 DOM 讀取目前某欄的 skipRules（儲存前同步用）
function rfReadRulesFromDOM(roomId,fi){
  const r=DB.rooms.find(x=>x.id===roomId);if(!r||!r.scoreFields)return;
  const rulesEl=document.getElementById('rf-rules-'+roomId+'-'+fi);if(!rulesEl)return;
  const ruleDivs=rulesEl.querySelectorAll('[id^="rf-rule-"]');
  r.scoreFields[fi].skipRules=[];
  ruleDivs.forEach(div=>{
    const catId=div.querySelector('[data-rule-cat]')?.value||'';
    const instId=div.querySelector('[data-rule-inst]')?.value||'';
    const type=div.querySelector('[data-rule-type]')?.value||'';
    const cls=div.querySelector('[data-rule-cls]')?.value||'';
    r.scoreFields[fi].skipRules.push({catId,instId,type,cls});
  });
}
window.rfReadRulesFromDOM=rfReadRulesFromDOM;

function addRoomField(roomId){
  const r=DB.rooms.find(x=>x.id===roomId);if(!r)return;
  if(!r.scoreFields)r.scoreFields=getRoomFields(roomId);
  r.scoreFields.push({id:'field_'+Date.now(),label:'新欄位',pct:0});
  renderRoomFields();
}
window.addRoomField=addRoomField;

function removeRoomField(roomId,fi){
  const r=DB.rooms.find(x=>x.id===roomId);if(!r)return;
  if(!r.scoreFields)r.scoreFields=getRoomFields(roomId);
  if(r.scoreFields.length<=1){showToast('至少須保留一個評分欄位','err');return;}
  r.scoreFields.splice(fi,1);
  renderRoomFields();
}
window.removeRoomField=removeRoomField;

function saveRoomFields(roomId){
  const r=DB.rooms.find(x=>x.id===roomId);if(!r)return;
  const container=document.getElementById('rf-fields-'+roomId);if(!container)return;
  const rows=[...container.querySelectorAll('[id^="rf-row-"]')];
  const prevFields=getRoomFields(roomId);
  r.scoreFields=[];
  rows.forEach((row,fi)=>{
    const lbl=document.getElementById('rf-lbl-'+roomId+'-'+fi)?.value.trim()||'欄位'+(fi+1);
    const pct=parseInt(document.getElementById('rf-pct-'+roomId+'-'+fi)?.value)||0;
    const existingId=(prevFields[fi]?.id)||'field_'+(fi+Date.now());
    // 從 DOM 讀取所有 skipRules
    const rulesEl=document.getElementById('rf-rules-'+roomId+'-'+fi);
    const skipRules=[];
    if(rulesEl){
      rulesEl.querySelectorAll('[id^="rf-rule-"]').forEach(div=>{
        const catId=div.querySelector('[data-rule-cat]')?.value||'';
        const instId=div.querySelector('[data-rule-inst]')?.value||'';
        const type=div.querySelector('[data-rule-type]')?.value||'';
        const cls=div.querySelector('[data-rule-cls]')?.value||'';
        skipRules.push({catId,instId,type,cls});
      });
    }
    // ★ 從 DOM 讀取重分配設定
    const redistEl=document.getElementById('rf-redist-'+roomId+'-'+fi);
    const redistribution=[];
    if(redistEl){
      redistEl.querySelectorAll('[data-redist-field]').forEach(inp=>{
        const fieldId=inp.dataset.redistField;
        const val=inp.value.trim();
        if(val!==''&&!isNaN(parseInt(val))&&parseInt(val)>0){
          redistribution.push({fieldId,pct:parseInt(val)});
        }
      });
    }
    const skipEntries=prevFields[fi]?.skipEntries||[];
    r.scoreFields.push({id:existingId,label:lbl,pct,skipRules,redistribution,skipEntries});
  });
  fbSet('rooms',r.id,{...r,_order:DB.rooms.indexOf(r)});
  renderRoomFields();
  showToast(r.name+' 評分欄位已儲存 ✓','ok');
}
window.saveRoomFields=saveRoomFields;

// ════════════════════════════════════════════════
// ADMIN - ACCESS CONTROL
// ════════════════════════════════════════════════
// access value: true=公開, 'pending'=尚未開放(可見但鎖定), false=關閉(不可見)
function renderAccessControl(){
  const studentPages=[
    {id:'rep',label:'曲目填寫'},
    {id:'scores',label:'評語'},
    {id:'stu-schedule',label:'考試順序查詢'},
    {id:'exam-rules',label:'考試規則與指定曲'},
    {id:'live-results',label:'📊 現場評分成績總表'},
  ];
  const teacherPages=[
    {id:'teacher',label:'平時評量'},
    {id:'tea-schedule',label:'考試順序查看'},
    {id:'jury-signup',label:'📋 期末考評分報名'},
    {id:'exam-rules',label:'考試規則與指定曲'},
    {id:'live-results',label:'📊 現場評分成績總表'},
    {id:'tea-jury-comments',label:'💬 我的學生期末評語'},
  ];
  const stateLabel=(v)=>{
    if(v===true||v===undefined||v===null)return {txt:'公開',cls:'background:#d4edda;color:#155724'};
    if(v==='pending')return {txt:'尚未開放',cls:'background:#fff3cd;color:#856404'};
    return {txt:'關閉',cls:'background:#f8d7da;color:#721c24'};
  };
  const render=(pages,configKey,containerId)=>{
    const el=document.getElementById(containerId);if(!el)return;
    el.innerHTML=pages.map(p=>{
      const s=stateLabel(DB.config[configKey][p.id]);
      return `<div class="access-grid" style="grid-template-columns:1fr auto auto auto auto">
        <div class="access-label">${p.label}</div>
        <button class="btn btn-g btn-sm" onclick="setAccess('${configKey}','${p.id}',true)">公開</button>
        <button class="btn btn-o btn-sm" onclick="setAccess('${configKey}','${p.id}','pending')">尚未開放</button>
        <button class="btn btn-d btn-sm" onclick="setAccess('${configKey}','${p.id}',false)">關閉</button>
        <div style="font-family:\'DM Mono\',monospace;font-size:9px;padding:3px 10px;border-radius:20px;${s.cls}">${s.txt}</div>
      </div>`;
    }).join('');
    // pending 訊息文字輸入（每頁一個）
    const msgDiv=document.getElementById(containerId+'-pending-msgs');
    if(!msgDiv){
      const wrap=document.createElement('div');wrap.id=containerId+'-pending-msgs';wrap.style.cssText='margin-top:14px;padding-top:12px;border-top:1px solid var(--cream)';
      wrap.innerHTML='<div style="font-family:\'DM Mono\',monospace;font-size:9px;letter-spacing:1px;color:var(--muted);margin-bottom:8px">「尚未開放」時顯示的提示文字（各頁可分別設定）</div>'+
        pages.map(p=>`<div class="fg" style="margin-bottom:8px">
          <label>${p.label}</label>
          <input type="text" id="pending-msg-${p.id}" value="${DB.config.pendingMsg?.[p.id]||''}" placeholder="例：成績尚未公布，敬請期待。" style="font-size:12px">
        </div>`).join('')+
        `<button class="btn btn-s btn-sm" onclick="savePendingMsgs('${configKey}','${containerId}')">儲存提示文字</button>`;
      el.appendChild(wrap);
    } else {
      pages.forEach(p=>{const inp=document.getElementById('pending-msg-'+p.id);if(inp)inp.value=DB.config.pendingMsg?.[p.id]||'';});
    }
  };
  render(studentPages,'studentAccess','access-student');
  render(teacherPages,'teacherAccess','access-teacher');
  // Teacher schedule closed message (legacy)
  const tsmEl=document.getElementById('access-teacher-schedule-msg');
  if(!tsmEl){
    const el=document.getElementById('access-teacher');
    if(el){
      const wrap=document.createElement('div');wrap.id='access-teacher-schedule-msg';wrap.style.cssText='margin-top:12px;padding-top:12px;border-top:1px solid var(--cream)';
      wrap.innerHTML=`<div style="font-family:DM Mono,monospace;font-size:9px;letter-spacing:1px;color:var(--muted);margin-bottom:6px">教師考試排程「尚未開放」時顯示的文字</div>
        <input type="text" id="tea-schedule-closed-msg" value="${DB.config.teacherScheduleClosedMsg||'考試排程尚未開放查看，請等候管理員公告。'}" style="width:100%;padding:8px 12px;border:1px solid var(--border);background:var(--paper);border-radius:var(--r);font-size:13px;outline:none" onchange="DB.config.teacherScheduleClosedMsg=this.value">
        <button class="btn btn-s btn-sm" style="margin-top:6px" onclick="saveTeaScheduleMsg()">儲存提示文字</button>`;
      el.appendChild(wrap);
    }
  }
}
function setAccess(configKey,pageId,val){
  if(!requireRole('admin'))return;
  DB.config[configKey][pageId]=val;
  fbSaveConfig();renderAccessControl();
  updateJurySignupTabVisibility();
  // ★ Bug10：重建導覽列，讓學生/教師介面立即看到開放/關閉的頁面
  buildNav();renderAll();
  const label={true:'公開',pending:'尚未開放',false:'關閉'}[val]||'關閉';
  showToast(`已設為「${label}」`,'ok');
}
function savePendingMsgs(configKey,containerId){
  if(!DB.config.pendingMsg)DB.config.pendingMsg={};
  document.querySelectorAll(`#${containerId} [id^="pending-msg-"]`).forEach(inp=>{
    const pageId=inp.id.replace('pending-msg-','');
    DB.config.pendingMsg[pageId]=inp.value;
  });
  fbSaveConfig();showToast('提示文字已儲存 ✓','ok');
}
window.savePendingMsgs=savePendingMsgs;
function saveTeaScheduleMsg(){DB.config.teacherScheduleClosedMsg=document.getElementById('tea-schedule-closed-msg')?.value||'';fbSaveConfig();showToast('提示文字已儲存 ✓','ok');}
window.saveTeaScheduleMsg=saveTeaScheduleMsg;

// ════════════════════════════════════════════════
// ADMIN - CONTENT
// ════════════════════════════════════════════════
function saveRepHint(){DB.config.repHint=document.getElementById('rep-hint-txt').value;fbSaveConfig();renderRepHint();showToast('已儲存 ✓','ok');}
function saveTyText(){DB.config.tyTitle=document.getElementById('ty-title-inp').value;DB.config.tyText=document.getElementById('ty-body-inp').value;fbSaveConfig();showToast('已儲存 ✓','ok');}

// ════════════════════════════════════════════════
// ADMIN - COMMENT MANAGEMENT (補填評語)
// ════════════════════════════════════════════════
function adminCommentInit(){
  const sel=document.getElementById('admin-comment-stu');if(!sel)return;
  const prev=sel.value;sel.innerHTML='<option value="">— 請選學生 —</option>';
  students().sort((a,b)=>DB.classes.indexOf(a.class)-DB.classes.indexOf(b.class)||a.seat-b.seat)
    .forEach(s=>sel.appendChild(new Option(s.class+' '+s.name+' ('+s.account+')',s.id)));
  if(prev)sel.value=prev;
}
function adminCommentLoadStudent(){
  const sid=document.getElementById('admin-comment-stu').value;
  if(!sid)return;
  adminCommentLoadType();
}
function adminCommentLoadType(){
  const sid=document.getElementById('admin-comment-stu').value;
  const type=document.getElementById('admin-comment-type').value;
  if(!sid||!type)return;
  // Load existing jury comments for this student/type
  const stu=DB.users.find(u=>u.id===sid);
  if(!stu)return;
  const _catId=DB.instruments.items.find(i=>i.id===stu[type])?.cat;
  const roomId=_findScoredRoomForEntry(sid, type, _catId);
  const room=DB.rooms.find(r=>r.id===roomId)||null;
  const entryKey=sid+'_'+type;
  const jurorData=roomId&&DB.juryScores[roomId]?.[entryKey]?{}:null;
  const existing=jurorData?_safeJurors(jurorData).filter(j=>!j.absent&&j.comment).map(j=>j.comment).join('\n\n'):'';
  const ta=document.getElementById('admin-comment-text');
  if(ta&&!ta.value)ta.value=existing;
  const status=document.getElementById('admin-comment-status');
  if(status)status.textContent=stu.name+' · '+typeName(type)+' · '+(iname(stu[type])||'未填報');
}
function adminCommentSave(){
  const sid=document.getElementById('admin-comment-stu').value;
  const type=document.getElementById('admin-comment-type').value;
  const text=document.getElementById('admin-comment-text').value.trim();
  if(!sid||!type){showToast('請選擇學生及修別','err');return;}
  // Save as a special admin juror entry
  const stu=DB.users.find(u=>u.id===sid);if(!stu)return;
  const _catId=DB.instruments.items.find(i=>i.id===stu[type])?.cat;
  const roomId=_findScoredRoomForEntry(sid, type, _catId);if(!roomId){showToast('找不到對應考場','err');return;}
  const entryKey=sid+'_'+type;
  if(!DB.juryScores[roomId])DB.juryScores[roomId]={};
  if(!DB.juryScores[roomId][entryKey])DB.juryScores[roomId][entryKey]={};
  const adminJurorId='ADMIN_COMMENT';
  DB.juryScores[roomId][entryKey][adminJurorId]={
    ...(DB.juryScores[roomId][entryKey][adminJurorId]||{}),
    comment:text,absent:false,_adminFilled:true
  };
  // Firebase
  if(window._FB){
    const {db,serverTimestamp}=window._FB;
    const patch={};patch[adminJurorId]={...DB.juryScores[roomId][entryKey][adminJurorId]};
    patch._updatedAt=serverTimestamp();
    db.collection('juryScores').doc(roomId).collection('entries').doc(entryKey).set(patch,{merge:true});
  }
  showToast('評語已儲存 ✓','ok');
  document.getElementById('admin-comment-text').value='';
}
function adminCommentFromImage(input){
  const file=input.files[0];if(!file)return;
  const status=document.getElementById('admin-comment-status');
  if(status)status.textContent='圖片辨識中，請稍候...';
  const reader=new FileReader();
  reader.onload=ev=>{
    const img=new Image();
    img.onload=()=>{
      const canvas=document.createElement('canvas');canvas.width=img.width;canvas.height=img.height;
      canvas.getContext('2d').drawImage(img,0,0);
      // Use Tesseract if available, else prompt user
      if(window.Tesseract){
        window.Tesseract.recognize(canvas,'chi_tra+eng',{logger:m=>{}}).then(({data:{text}})=>{
          const ta=document.getElementById('admin-comment-text');
          if(ta)ta.value=(ta.value?ta.value+'\n\n':'')+text.trim();
          if(status)status.textContent='圖片辨識完成 ✓';
        }).catch(()=>{
          if(status)status.textContent='辨識失敗，請手動輸入文字';
        });
      } else {
        // Fallback: just show image in a modal for manual copy
        if(status)status.textContent='圖片已載入。由於環境限制，請手動輸入圖片中的文字。';
        showToast('請手動輸入圖片評語','warn');
      }
    };
    img.src=ev.target.result;
  };
  reader.readAsDataURL(file);
  input.value='';
}
function adminCommentImportCSV(){
  const input=document.createElement('input');input.type='file';input.accept='.csv,.txt';
  input.onchange=e=>{
    const f=e.target.files[0];if(!f)return;
    const reader=new FileReader();
    reader.onload=ev=>{
      const lines=ev.target.result.split('\n').slice(1).filter(l=>l.trim());
      let count=0,errors=[];
      lines.forEach((line,li)=>{
        // 格式：帳號,修別(major/minor/elective),評語
        const cols=line.split(',').map(s=>s.trim().replace(/^"|"$/g,''));
        const [account,type,comment]=cols;
        if(!account||!type||!comment){errors.push('第'+(li+2)+'行格式錯誤');return;}
        const stu=DB.users.find(u=>u.account===account&&u.role==='student');
        if(!stu){errors.push('帳號不存在：'+account);return;}
        const _catId=DB.instruments.items.find(i=>i.id===stu[type])?.cat;
        const roomId=_findScoredRoomForEntry(stu.id, type, _catId);if(!roomId){errors.push('找不到考場：'+account);return;}
        const entryKey=stu.id+'_'+type;
        if(!DB.juryScores[roomId])DB.juryScores[roomId]={};
        if(!DB.juryScores[roomId][entryKey])DB.juryScores[roomId][entryKey]={};
        DB.juryScores[roomId][entryKey]['ADMIN_COMMENT']={comment,absent:false,_adminFilled:true};
        if(window._FB){
          const {db,serverTimestamp}=window._FB;
          const patch={ADMIN_COMMENT:{comment,absent:false,_adminFilled:true},_updatedAt:serverTimestamp()};
          db.collection('juryScores').doc(roomId).collection('entries').doc(entryKey).set(patch,{merge:true});
        }
        count++;
      });
      if(errors.length)showToast('匯入 '+count+' 筆，'+errors.length+' 筆錯誤','warn');
      else showToast('已匯入 '+count+' 筆評語 ✓','ok');
    };
    reader.readAsText(f,'UTF-8');
  };
  input.click();
}
function adminCommentDownloadSample(e){
  e.preventDefault();
  const csv='帳號,修別,評語\ns001,major,"音色圓潤，音準穩定，技巧成熟"\ns002,major,"節奏感佳，建議加強音色控制"';
  const blob=new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8'});
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');a.href=url;a.download='評語匯入範例.csv';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
window.adminCommentSave=adminCommentSave;
window.adminCommentLoadStudent=adminCommentLoadStudent;
window.adminCommentLoadType=adminCommentLoadType;
window.adminCommentFromImage=adminCommentFromImage;
window.adminCommentImportCSV=adminCommentImportCSV;
window.adminCommentDownloadSample=adminCommentDownloadSample;

function renderInstRestrictUI(){
  const el=document.getElementById('inst-restrict-body');if(!el)return;
  if(!DB.config.instRestrict)DB.config.instRestrict={major:[],minor:[],elective:[]};
  if(!DB.config.instRestrictMsg)DB.config.instRestrictMsg={major:{},minor:{},elective:{}};
  const types=[{key:'major',label:'主修'},{key:'minor',label:'副修'},{key:'elective',label:'選修'}];
  el.innerHTML=types.map(t=>`
    <div style="margin-bottom:14px">
      <div style="font-family:\'DM Mono\',monospace;font-size:9px;letter-spacing:1.5px;color:var(--muted);margin-bottom:8px;text-transform:uppercase">${t.label}</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px">
        ${DB.instruments.items.map(i=>{
          const active=(DB.config.instRestrict[t.key]||[]).includes(i.id);
          return `<label style="display:inline-flex;align-items:center;gap:5px;padding:4px 10px;border:1px solid ${active?'var(--gold)':'var(--border)'};border-radius:20px;cursor:pointer;font-family:DM Mono,monospace;font-size:9px;background:${active?'var(--gold)':'var(--white)'};color:${active?'var(--ink)':'inherit'};transition:all .15s">
            <input type="checkbox" data-type="${t.key}" value="${i.id}" ${active?'checked':''} style="display:none" onchange="this.parentElement.style.background=this.checked?&apos;var(--gold)&apos;:&apos;var(--white)&apos;;this.parentElement.style.borderColor=this.checked?&apos;var(--gold)&apos;:&apos;var(--border)&apos;">
            ${i.name}
          </label>`;
        }).join('')}
      </div>
    </div>`).join('');

  // 各修別附加訊息
  const msgEl=document.getElementById('inst-restrict-msg-body');
  if(msgEl){
    msgEl.innerHTML=types.map(t=>`
      <div style="margin-bottom:12px">
        <div style="font-family:\'DM Mono\',monospace;font-size:8px;color:var(--muted);margin-bottom:4px;text-transform:uppercase">${t.label} 附加訊息</div>
        <textarea id="irm-${t.key}" style="width:100%;padding:8px 12px;border:1px solid var(--border);background:var(--paper);border-radius:var(--r);font-family:Noto Serif TC,serif;font-size:13px;outline:none;resize:vertical;min-height:56px;line-height:1.7" placeholder="例：請點此確認準備資料 [查看說明](https://example.com)">${DB.config.instRestrictMsg?.[t.key]?.text||''}</textarea>
        <div style="font-family:\'DM Mono\',monospace;font-size:9px;color:var(--muted);margin-top:3px">連結格式：[顯示文字](https://網址)　留空表示無附加訊息</div>
      </div>`).join('');
  }
  // 填入確認訊息文字
  const msgInp=document.getElementById('rep-confirm-msg-inp');
  if(msgInp)msgInp.value=DB.config.repConfirmMsg||'';
}

function saveInstRestrict(){
  if(!DB.config.instRestrict)DB.config.instRestrict={major:[],minor:[],elective:[]};
  if(!DB.config.instRestrictMsg)DB.config.instRestrictMsg={major:{},minor:{},elective:{}};
  ['major','minor','elective'].forEach(type=>{
    DB.config.instRestrict[type]=[...document.querySelectorAll(`#inst-restrict-body input[data-type="${type}"]:checked`)].map(cb=>cb.value);
    const msgTa=document.getElementById('irm-'+type);
    if(msgTa)DB.config.instRestrictMsg[type]={text:msgTa.value};
  });
  fbSaveConfig();showToast('樂器附加訊息設定已儲存 ✓','ok');
}
window.saveInstRestrict=saveInstRestrict;

function saveRepConfirmMsg(){
  DB.config.repConfirmMsg=document.getElementById('rep-confirm-msg-inp')?.value||'';
  fbSaveConfig();showToast('確認訊息已儲存 ✓','ok');
}
window.saveRepConfirmMsg=saveRepConfirmMsg;

// ════════════════════════════════════════════════
// ADMIN - DANGER: CLEAR DATA
// ════════════════════════════════════════════════
// ════════════════════════════════════════════════
// ★ 舊版「黑簽全曲」標記（DB.blackSign）清除
//   目前版本的監考端，黑籤只是「正在上台那位考生」的即時狀態（liveExam），不會再寫入 blackSign；
//   評審頁顯示的「黑簽全曲」是舊版留下的資料，新學期重置時也一直沒被清掉。
// ════════════════════════════════════════════════
function _clearBlackSignAll(){
  const ids=Object.keys(DB.blackSign||{});
  ids.forEach(rid=>{fbDelete('blackSign',rid);});
  DB.blackSign={};
  return ids.length;
}
function clearOneBlackSign(roomId,entryKey){
  if(!requireRole('admin'))return;
  const m=DB.blackSign&&DB.blackSign[roomId];if(!m||!m[entryKey])return;
  if(!confirm('移除這位考生的「黑簽全曲」標記？\n（這是舊版留下的標記；目前版本的監考端黑籤只是上台時的即時狀態，不會再寫入這個標記）'))return;
  delete m[entryKey];
  const remain={};Object.keys(m).forEach(k=>{if(!k.startsWith('_')&&m[k])remain[k]=m[k];});
  // 先刪整份再寫回剩下的（欄位合併寫入無法單獨刪除一個欄位）
  if(window._FB){
    (window._fbAuthReady||Promise.resolve()).then(async()=>{
      try{
        await window._FB._delete('blackSign/'+roomId);
        if(Object.keys(remain).length)await window._FB._set('blackSign/'+roomId,{...remain,_updatedAt:new Date().toISOString()});
      }catch(e){console.warn('[clearOneBlackSign]',e&&e.message);}
    });
  }
  if(!Object.keys(remain).length)delete DB.blackSign[roomId];
  try{renderJuryTable();}catch(e){}
  showToast('已移除黑簽標記','ok');
}
window.clearOneBlackSign=clearOneBlackSign;

async function clearData(type){
  if(!requireRole('admin'))return;
  const labels={rep:'學生曲目填報',teacher:'教師平時成績',jury:'考試成績與評語',jurySignup:'教師期末考評分報名',schedule:'考場排程安排',blackSign:'舊版黑簽標記',all:'全部考試資料'};
  if(!confirm(`確定要清除「${labels[type]}」？此操作不可復原。`))return;
  let estimateOps=0;
  if(type==='rep'||type==='all')estimateOps+=students().length;
  if(type==='teacher'||type==='all')estimateOps+=Object.keys(DB.teacherComments).length+students().length;
  if(type==='jury'||type==='all'){
    Object.values(DB.juryScores||{}).forEach(r=>estimateOps+=Object.keys(r||{}).length);
  }
  if(type==='schedule'||type==='all')estimateOps+=Object.keys(DB.savedScheduleSnapshot||{}).length+2;
  if(type==='jurySignup')estimateOps+=Object.keys(DB.jurySignup||{}).length;
  if(estimateOps>50&&!confirm(`此操作將觸發約 ${estimateOps} 次 Firebase 寫入/刪除操作。\n\n再次確認要繼續？`))return;
  if(window._clearingData){showToast('清除中，請稍候...','warn');return;}
  window._clearingData=true;
  showToast(`正在清除「${labels[type]}」...`,'sync');

  // ★ helper：真正可靠的刪除（await + 控制併發）
  const isRest=window._FB?._rest;
  const db=window._FB?.db;
  const reliableDelete=async (path)=>{
    if(!window._FB)return;
    try{
      if(isRest){
        await window._FB._delete(path);
      } else if(db){
        // path: collection/doc 或 collection/doc/sub/doc
        const parts=path.split('/');
        let ref=db;
        for(let i=0;i<parts.length;i++){
          ref=i%2===0?ref.collection(parts[i]):ref.doc(parts[i]);
        }
        await ref.delete();
      }
    }catch(e){console.warn('[clearData delete]',path,e);}
  };
  // 控制併發：每批 10 個 promise 一起送，避免一次發太多失敗
  const batchAwait=async (tasks,batchSize=10)=>{
    for(let i=0;i<tasks.length;i+=batchSize){
      await Promise.all(tasks.slice(i,i+batchSize).map(t=>t()));
    }
  };

  try{
    if(type==='rep'||type==='all'){
      students().forEach(s=>{
        s.major_ac=s.major_at=s.major_fc=s.major_ft='';
        s.minor_ac=s.minor_at=s.minor_fc=s.minor_ft='';
        s.elec_ac=s.elec_at=s.elec_fc=s.elec_ft='';
        s.major_extra=[];s.minor_extra=[];s.elec_extra=[];
        s.repDone=false;
        const fullUser={...s,
          major_ac:'',major_at:'',major_fc:'',major_ft:'',
          minor_ac:'',minor_at:'',minor_fc:'',minor_ft:'',
          elec_ac:'',elec_at:'',elec_fc:'',elec_ft:'',
          major_extra:[],minor_extra:[],elec_extra:[],
          repDone:false,
        };
        if(window._FB?._rest){
          window._FB._set('users/'+s.id,{...fullUser,_updatedAt:new Date().toISOString()})
            .catch(e=>console.warn('[clearRep]',e));
        } else if(window._FB?.db){
          window._FB.db.collection('users').doc(s.id)
            .set({...fullUser,_updatedAt:new Date().toISOString()})
            .catch(e=>console.warn('[clearRep]',e));
        }
      });
      const pieceFields=['ac','at','fc','ft'];
      const snap=DB.savedScheduleSnapshot||{};
      Object.entries(snap).forEach(([roomId,entries])=>{
        if(!entries||!entries.length)return;
        let dirty=false;
        entries.forEach(e=>{
          pieceFields.forEach(f=>{if(e[f]){e[f]='';dirty=true;}});
        });
        if(dirty){
          fbSet('scheduleSnapshots',roomId,{entries,_savedAt:new Date().toISOString()});
        }
      });
      if(DB.repInstChanges){
        Object.keys(DB.repInstChanges).forEach(k=>fbDelete('repInstChanges',k));
        DB.repInstChanges={};
      }
      if(typeof renderAdminInstChangeNotices==='function')renderAdminInstChangeNotices();
    }
    if(type==='teacher'||type==='all'){
      Object.keys(DB.teacherComments).forEach(k=>{fbDelete('teacherComments',k);delete DB.teacherComments[k];});
      students().forEach(s=>{s.teaDone=false;fbSet('users',s.id,{teaDone:false});});
      // ★ 同時清除教師端的審核紀錄
      Object.keys(DB.pendingApprovals||{}).forEach(k=>{
        if(DB.pendingApprovals[k]?.kind==='teacher'){
          fbDelete('pendingApprovals',k);
          delete DB.pendingApprovals[k];
        }
      });
    }
    if(type==='jury'||type==='all'){
      // ★ 改為真正 await：先收集所有要刪的 path，再批次 await
      // ★ 從 Firebase 直接列出所有 entries（不依賴記憶體狀態，避免漏刪）
      const deleteTasks=[];
      const allRoomIds=new Set();
      // 來源1：DB.juryScores 記憶體
      Object.keys(DB.juryScores||{}).forEach(rid=>allRoomIds.add(rid));
      // 來源2：DB.rooms 設定（涵蓋所有可能的考場）
      (DB.rooms||[]).forEach(r=>r.id&&allRoomIds.add(r.id));

      // 對每個考場：直接從 Firebase 列出實際 entries 並刪除
      for(const roomId of allRoomIds){
        try{
          let entryDocs=[];
          if(isRest){
            entryDocs=await window._FB._list('juryScores/'+roomId+'/entries').catch(()=>[]);
          } else if(db){
            const snap=await db.collection('juryScores').doc(roomId).collection('entries').get();
            entryDocs=snap.docs.map(d=>({id:d.id}));
          }
          entryDocs.forEach(ed=>{
            if(ed.id)deleteTasks.push(()=>reliableDelete('juryScores/'+roomId+'/entries/'+ed.id));
          });
        }catch(e){console.warn('[clearData jury] 列出 '+roomId+' 失敗',e);}
      }
      // 加上 deductions
      Object.keys(DB.deductions||{}).forEach(k=>{
        deleteTasks.push(()=>reliableDelete('deductions/'+k));
      });
      console.log('[clearData jury] 從 Firebase 實際列出 '+deleteTasks.length+' 筆要刪除');
      await batchAwait(deleteTasks,10);
      console.log('[clearData jury] 刪除完成');

      // 清空記憶體
      DB.juryScores={};
      DB.deductions={};
      if(DB._jurorOrderCache)DB._jurorOrderCache={};

      // ★ 同時清除現場評分的審核紀錄
      Object.keys(DB.pendingApprovals||{}).forEach(k=>{
        if(DB.pendingApprovals[k]?.kind==='jury'){
          fbDelete('pendingApprovals',k);
          delete DB.pendingApprovals[k];
        }
      });

      // ★ 同時清空管理員自己的快取
      try{
        Object.values(CACHE_DATASETS).forEach(d=>{try{localStorage.removeItem(d.key);}catch(e){}});
      }catch(e){}

      // 推送 snapshot 讓學生/教師更新快取
      try{
        await publishSnapshot('scores');
        await publishSnapshot('comments');
      }catch(e){console.warn('[clearData] snapshot push',e);}

      try{
        const p=JSON.parse(localStorage.getItem(PENDING_KEY)||'[]');
        p.forEach(k=>localStorage.removeItem(k));
        localStorage.removeItem(PENDING_KEY);
      }catch(e){}
    }
    if(type==='blackSign'||type==='jury'||type==='schedule'||type==='all'){
      // ★ 新學期／清成績時，舊版黑簽標記也一併清掉（以前漏掉，才會一直留到下學期）
      _clearBlackSignAll();
      try{renderJuryTable();}catch(e){}
    }
    if(type==='jurySignup'||type==='all'){
      Object.keys(DB.jurySignup||{}).forEach(tid=>{
        fbDelete('jurySignup',tid);
      });
      DB.jurySignup={};
      if(typeof renderJsupAdminTable==='function')renderJsupAdminTable();
      if(typeof renderJurySignupPage==='function')renderJurySignupPage();
    }
    if(type==='schedule'||type==='all'){
      // ★ 新學期：清空所有考場排程安排（快照 + 排程狀態）
      // ★ 修正：以「全部考場」為準刪除（不只記憶體有的），避免 Firebase 殘留
      const _allSnapRooms=new Set([...Object.keys(DB.savedScheduleSnapshot||{}),...(DB.rooms||[]).map(r=>r.id).filter(Boolean)]);
      _allSnapRooms.forEach(roomId=>{
        fbDelete('scheduleSnapshots',roomId);
      });
      DB.savedScheduleSnapshot={};
      fbDelete('scheduleState','main');
      fbDelete('scheduleState','snapshot');
      // ★ 修正：清掉正確的 localStorage keys（先前刪錯 key 導致重新整理後舊排程還原）
      try{
        localStorage.removeItem('scheduleState');
        localStorage.removeItem('scheduleSnapshot');
        localStorage.removeItem('SCH_STATE');
      }catch(e){}
      // ★ 修正：重置記憶體中的排程狀態（含各考場的加入/移除名單）
      try{Object.keys(_SCH_ROOM_STATES).forEach(k=>delete _SCH_ROOM_STATES[k]);}catch(e){}
      // ★ 修正：發佈新排程版本號，打破學生/教師端的排程快取（否則他們仍看到舊排程）
      try{if(typeof publishSnapshot==='function')publishSnapshot('schedule');}catch(e){}
      if(typeof renderSchedule==='function')renderSchedule();
      if(typeof renderStuSchedule==='function')renderStuSchedule();
      // ★ 修正：學生名單的「分配考場」欄是從排程快照即時算的，清除後要重繪
      if(typeof renderAdminStudents==='function')renderAdminStudents();
    }
    renderAll();
    showToast(`已清除「${labels[type]}」✓`,'ok');
    setTimeout(()=>{
      if(confirm(`「${labels[type]}」已清除完成。\n\n是否立即重新整理頁面以確認 Firebase 資料已更新？`)){
        location.reload();
      }
    },500);
  }finally{
    window._clearingData=false;
  }
}
window.clearData=clearData;

// ════════════════════════════════════════════════
// RESULTS (術科成績)
// ════════════════════════════════════════════════
let _showRealJurorNames=false;
function toggleJurorNames(){
  _showRealJurorNames=!_showRealJurorNames;
  const btn=document.getElementById('toggle-real-names-btn');
  const lbl=document.getElementById('jury-name-mode-label');
  if(btn)btn.textContent=_showRealJurorNames?'🙈 隱藏真實姓名':'👁 顯示評審真實姓名';
  if(lbl)lbl.textContent=_showRealJurorNames?'顯示真實姓名':'僅顯示代號';
  renderResults();
}
window.toggleJurorNames=toggleJurorNames;

function toggleRemarkFilter(){
  ST._remarkFilterOn=!ST._remarkFilterOn;
  const btn=document.getElementById('result-remark-filter-btn');
  if(btn){
    btn.textContent=ST._remarkFilterOn?'✕ 取消疑似扣分篩選':'⚠ 疑似扣分篩選';
    btn.style.background=ST._remarkFilterOn?'var(--rust)':'';
    btn.style.color=ST._remarkFilterOn?'#fff':'';
  }
  renderResults();
}
window.toggleRemarkFilter=toggleRemarkFilter;
let _resultViewMode='exam'; // 'exam' | 'class'
function setResultView(mode){
  _resultViewMode=mode;
  const eb=document.getElementById('res-view-exam');
  const cb=document.getElementById('res-view-class');
  const rl=document.getElementById('res-room-label');
  if(eb)eb.className='btn btn-xs '+(mode==='exam'?'btn-p':'btn-s');
  if(cb)cb.className='btn btn-xs '+(mode==='class'?'btn-p':'btn-s');
  // 班級彙整模式下考場選擇變為「可選（可篩選特定考場）」
  if(rl)rl.textContent=mode==='class'?'考場（選填）':'考場';
  const roomSel=document.getElementById('result-room');
  if(roomSel)roomSel.querySelector('option').textContent=mode==='class'?'全部考場':'選擇考場';
  renderResults();
}
window.setResultView=setResultView;

// ★ 取得某考場的排程 entries，排序邏輯與排程頁面一致（依考場 allowedCats 過濾 + 排序）
function _getEntriesForRoom(roomId, allSched){
  if(!roomId) return allSched.slice().sort((a,b)=>a.order-b.order);

  // Step 1: 只取屬於此考場的 entries
  let entries=allSched.filter(e=>e.roomId===roomId);

  // Step 2: 過濾手動移除的項目
  entries=entries.filter(e=>!SCH_STATE.removedEntries.has(e.studentId+'_'+e.type));

  // Step 3: 取得該考場的 SCH_STATE（若有儲存就用，否則用預設）
  const savedState=_SCH_ROOM_STATES[roomId];
  const room=DB.rooms.find(r=>r.id===roomId);
  const allowedCats=room?(room.allowedCats||room.cats||[]):[];

  // Step 4: 若有儲存的篩選狀態，依它過濾；否則只用 allowedCats
  if(savedState){
    const activeCats=new Set(savedState.catOrder.filter(c=>c.active).map(c=>c.id));
    if(activeCats.size) entries=entries.filter(e=>activeCats.has(e.catId));
    const activeInsts=new Set(savedState.instOrder.filter(i=>i.active).map(i=>i.id));
    if(activeInsts.size) entries=entries.filter(e=>activeInsts.has(e.instId));
    const activeTypes=new Set(savedState.typeOrder.filter(t=>t.active).map(t=>t.key));
    if(activeTypes.size) entries=entries.filter(e=>activeTypes.has(e.type));
    const activeClasses=new Set(savedState.classOrder.filter(c=>c.active).map(c=>c.cls));
    if(activeClasses.size) entries=entries.filter(e=>activeClasses.has(e.class));

    // 依儲存的排序順序
    const catIdx=id=>savedState.catOrder.findIndex(c=>c.id===id);
    const instIdx=id=>savedState.instOrder.findIndex(i=>i.id===id);
    const typeIdx=k=>savedState.typeOrder.findIndex(t=>t.key===k);
    const clsIdx=c=>{const i=savedState.classOrder.findIndex(x=>x.cls===c);return i>=0?i:999;};
    entries.sort((a,b)=>{
      const dc=catIdx(a.catId)-catIdx(b.catId);if(dc!==0)return dc;
      const di=instIdx(a.instId)-instIdx(b.instId);if(di!==0)return di;
      const dt=typeIdx(a.type)-typeIdx(b.type);if(dt!==0)return dt;
      const dcl=clsIdx(a.class)-clsIdx(b.class);if(dcl!==0)return dcl;
      return (a.seat-b.seat)*(savedState.seatDir||1);
    });
  } else {
    // 無儲存狀態：用 getScheduleEntries 的自然排序（catOrder → typeOrder → class → seat）
    entries.sort((a,b)=>a.order-b.order);
  }

  // 重新指定本考場的連續序號
  entries.forEach((e,i)=>e._resultOrder=i+1);
  return entries;
}
window._getEntriesForRoom=_getEntriesForRoom;

// ════════════════════════════════════════════════
// 幽靈評審清理工具（管理員用）
// ════════════════════════════════════════════════
async function cleanGhostJurors(){
  if(!requireRole('admin'))return;
  if(!confirm('確定要清理幽靈評審？\n\n系統將：\n① 合併同名評審的重複記錄\n② 移除無姓名且無分數的幽靈\n③ 移除「有姓名但無實際分數或評語」的殘留評審\n④ 整個文件覆寫，徹底清除 null 欄位\n\n此操作不可復原。'))return;

  let mergeCount=0,deleteCount=0;
  const isRest=window._FB?._rest;
  const db=window._FB?.db;
  const st=window._FB?.serverTimestamp;
  showToast('正在清理...','sync');

  for(const roomId of Object.keys(DB.juryScores)){
    const roomScores=DB.juryScores[roomId]||{};
    const fields=getRoomFields(roomId).map(f=>f.id);

    for(const [entryKey,entryData] of Object.entries(roomScores)){
      if(!entryData||typeof entryData!=='object')continue;
      const jurors=Object.entries(entryData).filter(([k])=>!k.startsWith('_'));
      const byName={};
      const toDelete=[];

      // 統一判斷標準
      const SYS_KEYS=new Set(['comment','absent']);
      const hasContent=(data)=>{
        if(!data||typeof data!=='object')return false;
        const hasScore=Object.keys(data).some(fk=>{
          if(fk.startsWith('_')||SYS_KEYS.has(fk))return false;
          const v=data[fk];
          return v!==undefined&&v!==''&&v!==null&&v!=='*';
        });
        const hasComment=data.comment&&String(data.comment).trim();
        return hasScore||hasComment;
      };

      jurors.forEach(([jid,data])=>{
        if(!data||typeof data!=='object'){toDelete.push(jid);return;}
        const n=(data._jurorName||'').trim();
        // ★ 沒實際內容的評審（不管有無姓名）一律刪除
        if(!hasContent(data)){toDelete.push(jid);return;}
        // 有內容才參與合併判斷
        if(n){
          if(!byName[n])byName[n]=[];
          byName[n].push([jid,data]);
        }
        // 有內容但沒姓名：保留（這種情況罕見，可能是評審還沒登錄就直接打分）
      });

      let dirty=false;
      // ① 合併同名重複 key（保留 stableId，刪除其他）
      for(const [name,records] of Object.entries(byName)){
        if(records.length<=1)continue;
        const stableId='JN_'+roomId+'_'+String(name).trim().replace(/\s+/g,'').replace(/[^a-zA-Z0-9_\u4e00-\u9fff]/g,'');
        const merged={_jurorName:name};
        records.sort((a,b)=>(b[1]._localUpdatedAt||0)-(a[1]._localUpdatedAt||0));
        records.forEach(([,d])=>{Object.keys(d).forEach(k=>{if(!merged[k]&&k!=='_jurorName'&&k!=='_localUpdatedAt')merged[k]=d[k];});});
        merged._localUpdatedAt=Date.now();
        DB.juryScores[roomId][entryKey][stableId]=merged;
        records.forEach(([jid])=>{
          if(jid!==stableId){delete DB.juryScores[roomId][entryKey][jid];mergeCount++;dirty=true;}
        });
      }
      // ② 刪除幽靈 key
      toDelete.forEach(jid=>{
        delete DB.juryScores[roomId][entryKey][jid];deleteCount++;dirty=true;
      });

      // ③ 整個文件覆寫到 Firebase（徹底清除舊欄位）
      if(dirty&&window._FB){
        const cleanData={...DB.juryScores[roomId][entryKey]};
        Object.keys(cleanData).forEach(k=>{if(k.startsWith('_'))delete cleanData[k];});
        cleanData._updatedAt=st?.()??new Date().toISOString();
        try{
          if(Object.keys(cleanData).length===1){
            // 只剩 _updatedAt：整個 entry 沒評審了，直接刪除文件
            if(isRest){
              await window._FB._delete('juryScores/'+roomId+'/entries/'+entryKey).catch(()=>{});
            } else if(db){
              await db.collection('juryScores').doc(roomId).collection('entries').doc(entryKey).delete();
            }
            delete DB.juryScores[roomId][entryKey];
          } else {
            if(isRest){
              await window._FB._delete('juryScores/'+roomId+'/entries/'+entryKey).catch(()=>{});
              await window._FB._set('juryScores/'+roomId+'/entries/'+entryKey,cleanData);
            } else if(db){
              await db.collection('juryScores').doc(roomId).collection('entries').doc(entryKey).set(cleanData);
            }
          }
        }catch(e){console.warn('[cleanGhost]',entryKey,e);}
      }
    }
  }

  // 重新整理快取
  if(DB._jurorOrderCache)DB._jurorOrderCache={};
  // 推送 snapshot 讓學生/教師也更新
  await publishSnapshot('scores');
  await publishSnapshot('comments');

  renderResults();
  if(typeof renderAdminResults==='function')renderAdminResults();
  if(typeof renderLiveResults==='function')renderLiveResults();
  if(typeof updateDelJurorList==='function')updateDelJurorList();

  showToast(`清理完成：合併 ${mergeCount} 筆重複、刪除 ${deleteCount} 筆幽靈評審 ✓`,'ok');
}
window.cleanGhostJurors=cleanGhostJurors;

// ════════════════════════════════════════════════
// H6：手動重新載入評分資料（管理員用）
// ════════════════════════════════════════════════
async function reloadJuryScores(){
  if(!requireRole('admin','teacher','student'))return;
  showToast('正在重新載入...','sync');
  try{
    if(typeof _loadJuryScores==='function'){
      await _loadJuryScores();
    } else {
      // fallback：直接讀
      const roomIds=(DB.rooms||[]).map(r=>r.id).filter(Boolean);
      DB.juryScores={};
      await Promise.all(roomIds.map(async roomId=>{
        if(window._FB?._rest){
          const docs=await window._FB._list('juryScores/'+roomId+'/entries').catch(()=>[]);
          if(!docs||!docs.length)return;
          DB.juryScores[roomId]={};
          docs.forEach(d=>{const{id,_updatedAt,...j}=d;if(!id)return;const cj={};Object.entries(j).forEach(([k,v])=>{if(v&&typeof v==='object')cj[k]=v;});DB.juryScores[roomId][id]=cj;});
        } else if(window._FB?.db){
          DB.juryScores[roomId]={};
          const snap=await window._FB.db.collection('juryScores').doc(roomId).collection('entries').get();
          snap.forEach(ed=>{const raw=ed.data();const j={};Object.keys(raw).forEach(k=>{if(k.startsWith('_'))return;if(raw[k]&&typeof raw[k]==='object')j[k]=raw[k];});DB.juryScores[roomId][ed.id]=j;});
        }
      }));
    }
    if(DB._jurorOrderCache)DB._jurorOrderCache={};
    if(typeof renderResults==='function')renderResults();
    if(typeof renderAdminResults==='function')renderAdminResults();
    if(typeof renderLiveResults==='function')renderLiveResults();
    if(typeof renderScoresPage==='function')renderScoresPage();
    showToast('已更新最新成績 ✓','ok');
  }catch(e){
    console.warn('[reloadJuryScores]',e);
    showToast('重新載入失敗','err');
  }
}
window.reloadJuryScores=reloadJuryScores;

// ════════════════════════════════════════════════
// 管理員：刪除某考場某評審的所有成績
// ════════════════════════════════════════════════
function updateDelJurorList(){
  const roomId=document.getElementById('del-juror-room')?.value||'';
  const jurorSel=document.getElementById('del-juror-id');
  if(!jurorSel)return;
  jurorSel.innerHTML='<option value="">— 選擇評審 —</option>';
  if(!roomId)return;

  // 蒐集此考場所有「實際有分數或評語」的評審
  const jurorMap={};// id -> {name, count}
  const fieldList=(typeof getRoomFields==='function'?getRoomFields(roomId):[{id:'scale'},{id:'assigned'},{id:'free'}]).map(f=>f.id);
  Object.entries(DB.juryScores[roomId]||{}).forEach(([entryKey,scores])=>{
    Object.entries(scores||{}).forEach(([jid,data])=>{
      if(jid.startsWith('_'))return;
      if(!data||typeof data!=='object')return;
      // ★ 只列出「有實際分數或評語」的評審（避免顯示已刪除但姓名殘留的舊評審）
      const SYS_KEYS=new Set(['comment','absent']);
      const hasScore=Object.keys(data).some(fk=>{
        if(fk.startsWith('_')||SYS_KEYS.has(fk))return false;
        const v=data[fk];
        return v!==undefined&&v!==''&&v!==null&&v!=='*';
      });
      const hasComment=data.comment&&String(data.comment).trim();
      if(!hasScore&&!hasComment)return;
      if(!jurorMap[jid]){jurorMap[jid]={name:data._jurorName||'',count:0};}
      jurorMap[jid].count++;
    });
  });

  const entries=Object.entries(jurorMap).sort(([a],[b])=>a.localeCompare(b));
  if(!entries.length){
    jurorSel.innerHTML='<option value="">（此考場尚無評分資料）</option>';
    return;
  }
  entries.forEach(([jid,{name,count}],idx)=>{
    const label=name?`評審${idx+1} — ${name}（${count} 筆）`:`評審${idx+1}（${count} 筆成績，無姓名）`;
    jurorSel.appendChild(new Option(label,jid));
  });
}
window.updateDelJurorList=updateDelJurorList;

// ★ 批次編輯：取得指定考場的考試名單（含 studentId/type/catId/instId 等）
function _getRoomEntries(roomId){
  const snap=DB.savedScheduleSnapshot||{};
  if(snap[roomId]&&snap[roomId].length){
    return snap[roomId].map(e=>({...e,roomId})).sort((a,b)=>(a.order||0)-(b.order||0));
  }
  return _liveRoomEntries(roomId);
}
window._getRoomEntries=_getRoomEntries;

// ★ 批次編輯：依考場更新評審下拉（沿用 updateDelJurorList 的邏輯，但用獨立 id）
function updateBulkJuryList(){
  const roomId=document.getElementById('bulk-jury-room')?.value||'';
  const jurorSel=document.getElementById('bulk-jury-id');
  if(!jurorSel)return;
  jurorSel.innerHTML='<option value="">— 選擇評審 —</option>';
  if(!roomId)return;

  const jurorMap={};
  Object.entries(DB.juryScores[roomId]||{}).forEach(([entryKey,scores])=>{
    Object.entries(scores||{}).forEach(([jid,data])=>{
      if(jid.startsWith('_'))return;
      if(!data||typeof data!=='object')return;
      const SYS_KEYS=new Set(['comment','absent']);
      const hasScore=Object.keys(data).some(fk=>{
        if(fk.startsWith('_')||SYS_KEYS.has(fk))return false;
        const v=data[fk];
        return v!==undefined&&v!==''&&v!==null;
      });
      const hasComment=data.comment&&String(data.comment).trim();
      if(!hasScore&&!hasComment)return;
      if(!jurorMap[jid]){jurorMap[jid]={name:data._jurorName||'',count:0};}
      if(data._jurorName)jurorMap[jid].name=data._jurorName;
      jurorMap[jid].count++;
    });
  });

  const entries=Object.entries(jurorMap).sort(([a],[b])=>a.localeCompare(b));
  if(!entries.length){
    jurorSel.innerHTML='<option value="">（此考場尚無評分資料）</option>';
    return;
  }
  entries.forEach(([jid,{name,count}],idx)=>{
    const label=name?`評審${idx+1} — ${name}（${count} 筆）`:`評審${idx+1}（${count} 筆成績，無姓名）`;
    jurorSel.appendChild(new Option(label,jid));
  });
}
window.updateBulkJuryList=updateBulkJuryList;

// ★ 批次編輯：開啟 modal，列出此考場 × 此評審對所有學生的分數/評語
let _bulkJuryCtx={roomId:'',jurorId:'',entryKeys:[]};
function openBulkJuryEdit(){
  if(!requireRole('admin'))return;
  const roomId=document.getElementById('bulk-jury-room')?.value||'';
  const jurorId=document.getElementById('bulk-jury-id')?.value||'';
  if(!roomId){showToast('請先選擇考場','err');return;}
  if(!jurorId){showToast('請選擇評審','err');return;}

  const roomName=DB.rooms.find(r=>r.id===roomId)?.name||roomId;
  const jurorName=Object.values(DB.juryScores[roomId]||{}).map(s=>s?.[jurorId]?._jurorName).find(Boolean)||jurorId;
  document.getElementById('bulk-jury-modal-title').textContent=`批次編輯 — ${roomName} / ${jurorName}`;

  const entries=_getRoomEntries(roomId);
  const fields=getRoomFields(roomId);
  _bulkJuryCtx={roomId,jurorId,jurorName,entryKeys:entries.map(e=>e.studentId+'_'+e.type)};

  const rows=entries.map((e,i)=>{
    const entryKey=e.studentId+'_'+e.type;
    const s=DB.juryScores[roomId]?.[entryKey]?.[jurorId]||{};
    const cells=fields.map(f=>{
      const autoSkip=isFieldSkipped(f,e);
      const isSkipVal=s[f.id]==='*'||autoSkip;
      const val=isSkipVal?'':(s[f.id]||0);
      return `<td style="padding:4px;text-align:center">
        <input type="number" id="bj-${f.id}-${i}" value="${val}" min="0" max="99" step="0.5" ${autoSkip?'disabled title="管理員設定：此欄不適用此學生（不計分）"':''} style="width:56px;padding:4px;text-align:center;border:1px solid var(--border);border-radius:var(--r);${autoSkip?'opacity:.4':''}">
        <label style="display:flex;align-items:center;justify-content:center;gap:3px;font-size:9px;margin-top:2px;font-weight:normal">
          <input type="checkbox" id="bj-${f.id}-skip-${i}" style="width:auto" ${isSkipVal?'checked':''} ${autoSkip?'disabled':''} onchange="document.getElementById('bj-${f.id}-${i}').disabled=this.checked;document.getElementById('bj-${f.id}-${i}').style.opacity=this.checked?'.4':'1'">*
        </label>
      </td>`;
    }).join('');
    return `<tr>
      <td style="padding:4px 8px;font-family:'DM Mono',monospace;font-size:10px;color:var(--muted)">${i+1}</td>
      <td style="padding:4px 8px;font-size:12px;white-space:nowrap">${e.class||''}/${e.seat||''}</td>
      <td style="padding:4px 8px;font-size:13px;white-space:nowrap">${e.name||''}</td>
      <td style="padding:4px 8px;font-size:11px;color:var(--muted);white-space:nowrap">${e.instName||''}（${typeName(e.type)}）</td>
      ${cells}
      <td style="padding:4px 8px"><input type="text" id="bj-comment-${i}" value="${(s.comment||'').replace(/"/g,'&quot;')}" placeholder="評語" style="width:160px;padding:4px 6px;border:1px solid var(--border);border-radius:var(--r);font-size:12px"></td>
    </tr>`;
  }).join('');

  const headCells=fields.map(f=>`<th style="padding:4px 8px;text-align:center;white-space:nowrap">${f.label}<br><span style="font-size:9px;color:var(--muted)">${f.pct}%</span></th>`).join('');

  document.getElementById('bulk-jury-modal-body').innerHTML=entries.length?`
    <table style="width:100%;border-collapse:collapse;font-family:'Noto Serif TC',serif">
      <thead><tr style="border-bottom:2px solid var(--border)">
        <th style="padding:4px 8px">序</th><th style="padding:4px 8px">班/座</th><th style="padding:4px 8px;text-align:left">姓名</th><th style="padding:4px 8px;text-align:left">樂器/別</th>
        ${headCells}
        <th style="padding:4px 8px">評語</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <p style="font-family:'DM Mono',monospace;font-size:9px;color:var(--muted);margin-top:8px">勾選「*」表示此項不計分；變灰且無法勾選的欄位為管理員規則自動排除。</p>
  `:'<p style="color:var(--muted);font-size:13px">此考場目前沒有排程資料</p>';

  openOverlay('bulk-jury-modal');
}
window.openBulkJuryEdit=openBulkJuryEdit;

// ★ 批次編輯：儲存全部修改，逐筆寫回 Firebase
async function saveBulkJuryEdit(){
  const {roomId,jurorId,jurorName,entryKeys}=_bulkJuryCtx;
  if(!roomId||!jurorId){closeOverlay('bulk-jury-modal');return;}
  const fields=getRoomFields(roomId);
  const clamp99=v=>{const n=parseFloat(v)||0;return Math.max(0,Math.min(99,n));};

  showToast('儲存中...','sync');
  let ok=0,fail=0;
  for(let i=0;i<entryKeys.length;i++){
    const entryKey=entryKeys[i];
    if(!DB.juryScores[roomId])DB.juryScores[roomId]={};
    if(!DB.juryScores[roomId][entryKey])DB.juryScores[roomId][entryKey]={};
    const s=DB.juryScores[roomId][entryKey][jurorId]||{};
    fields.forEach(f=>{
      const inp=document.getElementById(`bj-${f.id}-${i}`);
      if(!inp)return; // 此學生此欄被管理員規則排除（沒有輸入框）時不動原值
      const skipChk=document.getElementById(`bj-${f.id}-skip-${i}`);
      if(skipChk?.checked){s[f.id]='*';}
      else{s[f.id]=clamp99(inp.value);}
    });
    const commentInp=document.getElementById(`bj-comment-${i}`);
    if(commentInp)s.comment=commentInp.value||'';
    // ★ 修正：確保 _jurorName 一定存在，否則重新整理時會被「清除無姓名幽靈評審」誤刪
    if(!s._jurorName)s._jurorName=jurorName;
    s._localUpdatedAt=Date.now();
    DB.juryScores[roomId][entryKey][jurorId]=s;

    const patch={};patch[jurorId]={...s};
    try{
      const r=window._FB?await window._FB._set('juryScores/'+roomId+'/entries/'+entryKey,patch):false;
      if(r)ok++;else fail++;
    }catch(e){console.warn('[saveBulkJuryEdit]',entryKey,e);fail++;}
  }
  closeOverlay('bulk-jury-modal');
  renderResults();
  showToast(`已儲存 ${ok} 筆${fail?`，${fail} 筆同步失敗`:''} ✓`, fail?'warn':'ok');
}
window.saveBulkJuryEdit=saveBulkJuryEdit;

async function deleteJurorScores(){
  if(!requireRole('admin'))return;
  const roomId=document.getElementById('del-juror-room')?.value||'';
  const jurorId=document.getElementById('del-juror-id')?.value||'';
  if(!roomId){showToast('請先選擇考場','err');return;}
  if(!jurorId){showToast('請選擇要刪除的評審','err');return;}

  const roomName=DB.rooms.find(r=>r.id===roomId)?.name||roomId;
  const jurorName=DB.juryScores[roomId]
    ? Object.values(DB.juryScores[roomId]).filter(s=>s&&typeof s==='object').map(s=>s[jurorId]?._jurorName).find(Boolean)||jurorId
    : jurorId;

  const affected=Object.keys(DB.juryScores[roomId]||{}).filter(ek=>DB.juryScores[roomId][ek]?.[jurorId]);
  if(!affected.length){showToast('此評審在此考場沒有任何成績資料','warn');return;}

  if(!confirm(`確定要刪除「${roomName}」中「${jurorName}」的所有成績？\n\n共 ${affected.length} 位學生的成績將被刪除，此操作無法復原。`))return;
  if(!confirm(`⚠ 再次確認：永久刪除「${roomName}」—「${jurorName}」共 ${affected.length} 筆成績？`))return;

  if(DB._jurorOrderCache)delete DB._jurorOrderCache[roomId];
  showToast('正在刪除...','sync');

  const isRest=window._FB?._rest;
  const db=window._FB?.db;
  const st=window._FB?.serverTimestamp;
  let done=0;

  // ★ 改為 async：每筆都用「先刪除文件再寫入剩餘評審」確保乾淨
  for(const entryKey of affected){
    if(DB.juryScores[roomId]?.[entryKey]?.[jurorId]){
      delete DB.juryScores[roomId][entryKey][jurorId];
    }
    const remaining={...DB.juryScores[roomId][entryKey]};
    Object.keys(remaining).forEach(k=>{if(k.startsWith('_'))delete remaining[k];});

    try{
      if(Object.keys(remaining).length===0){
        // 如果該 entry 沒有剩餘評審，直接刪除整個文件
        if(isRest){
          await window._FB._delete('juryScores/'+roomId+'/entries/'+entryKey).catch(()=>{});
        } else if(db){
          await db.collection('juryScores').doc(roomId).collection('entries').doc(entryKey).delete();
        }
      } else {
        // 還有其他評審：完整覆寫文件（不用 merge，避免 jurorId 殘留）
        remaining._updatedAt=st?.()??new Date().toISOString();
        if(isRest){
          // REST 先刪除整個文件再 set，徹底清除舊欄位
          await window._FB._delete('juryScores/'+roomId+'/entries/'+entryKey).catch(()=>{});
          await window._FB._set('juryScores/'+roomId+'/entries/'+entryKey,remaining);
        } else if(db){
          await db.collection('juryScores').doc(roomId).collection('entries').doc(entryKey).set(remaining);
        }
      }
      done++;
    }catch(e){console.warn('[deleteJurorScores]',entryKey,e);}
  }

  // 推送 snapshot 版本，學生/教師下次登入會更新快取
  await publishSnapshot('scores');
  await publishSnapshot('comments');

  // 重置選單
  document.getElementById('del-juror-id').innerHTML='<option value="">— 選擇評審 —</option>';
  document.getElementById('del-juror-room').value='';

  // 重新渲染
  if(DB._jurorOrderCache)DB._jurorOrderCache={};
  renderResults();
  if(typeof renderAdminResults==='function')renderAdminResults();
  if(typeof renderLiveResults==='function')renderLiveResults();

  showToast(`已刪除「${roomName}」—「${jurorName}」共 ${done} 筆成績 ✓`,'ok');
}
window.deleteJurorScores=deleteJurorScores;

function renderResults(){
  const el=document.getElementById('results-body');if(!el)return;
  // ★ Bug7：每次渲染成績前清除評審排序快取，確保使用最新資料
  if(DB._jurorOrderCache)DB._jurorOrderCache={};
  const toggleBar=document.getElementById('jury-name-toggle-bar');
  if(toggleBar)toggleBar.style.display=(ST.role==='admin')?'block':'none';
  // ★ 需求4：管理員顯示發佈控制列
  const publishBar=document.getElementById('results-publish-bar');
  if(publishBar){
    publishBar.style.display=(ST.role==='admin')?'block':'none';
    if(ST.role==='admin')_updatePublishBarUI();
  }
  // ★ 管理員顯示刪除評審成績列，並更新考場下拉
  const delBar=document.getElementById('results-delete-juror-bar');
  if(delBar){
    delBar.style.display=(ST.role==='admin')?'block':'none';
    if(ST.role==='admin'){
      const delRoomSel=document.getElementById('del-juror-room');
      if(delRoomSel&&delRoomSel.options.length<=1){
        DB.rooms.forEach(r=>delRoomSel.appendChild(new Option(r.name,r.id)));
      }
    }
  }
  // ★ 批次編輯指定評審成績/評語列
  const bulkBar=document.getElementById('results-bulk-juror-bar');
  if(bulkBar){
    bulkBar.style.display=(ST.role==='admin')?'block':'none';
    if(ST.role==='admin'){
      const bulkRoomSel=document.getElementById('bulk-jury-room');
      if(bulkRoomSel&&bulkRoomSel.options.length<=1){
        DB.rooms.forEach(r=>bulkRoomSel.appendChild(new Option(r.name,r.id)));
      }
    }
  }
  const roomId=document.getElementById('result-room')?.value||'';
  const classF=document.getElementById('result-class')?.value||'';
  // 更新班級下拉
  const rcl=document.getElementById('result-class');
  if(rcl){const prev=rcl.value;while(rcl.options.length>1)rcl.remove(1);DB.classes.forEach(c=>rcl.appendChild(new Option(c,c)));if(DB.classes.includes(prev))rcl.value=prev;}

  // 班級彙整模式不需要先選考場
  if(_resultViewMode==='exam'&&!roomId&&!ST._remarkFilterOn){
    el.innerHTML='<p style="color:var(--muted);font-family:\'DM Mono\',monospace;font-size:11px;padding:14px">請選擇考場</p>';return;
  }

  // Helper: get all remarks
  const getEntryRemarks=(rId,entryKey)=>{
    const jd=DB.juryScores[rId]?.[entryKey]||{};
    const remarks=[];
    Object.values(jd).forEach(j=>{
      if(!j||typeof j!=='object')return;
      if(j._remark)remarks.push({label:j._remark,text:j._remarkText||'',jurorName:j._jurorName||''});
    });
    return remarks;
  };

  // ★ 修正：改從 savedScheduleSnapshot 取得 entries（含正確 roomId/order），
  //    fallback 到 getScheduleEntries（未存檔時）
  // ★ 進一步修正：若選定的考場沒有快照但有評分資料，用即時排程補上
  let allSched=_allPublishedSched(); // ★ 每個考場：有快照用快照、沒有就依排程即時算

  let entries=[];
  if(ST._remarkFilterOn){
    if(roomId)allSched=allSched.filter(e=>e.roomId===roomId);
    if(classF)allSched=allSched.filter(e=>e.class===classF);
    entries=allSched.filter(e=>getEntryRemarks(e.roomId,e.studentId+'_'+e.type).length>0);
    if(!entries.length){el.innerHTML='<div style="padding:24px;text-align:center;font-family:\'DM Mono\',monospace;font-size:12px;color:var(--sage)">✓ 目前無任何備註記錄</div>';return;}
  } else if(_resultViewMode==='class'){
    if(roomId)allSched=allSched.filter(e=>e.roomId===roomId);
    if(classF)allSched=allSched.filter(e=>e.class===classF);
    entries=allSched.slice().sort((a,b)=>{
      const ci=DB.classes.indexOf(a.class)-DB.classes.indexOf(b.class);
      if(ci!==0)return ci;
      if(a.seat!==b.seat)return a.seat-b.seat;
      return {major:0,minor:1,elective:2}[a.type]-{major:0,minor:1,elective:2}[b.type];
    });
    if(!entries.length){el.innerHTML='<p style="color:var(--muted);font-family:\'DM Mono\',monospace;font-size:12px;padding:14px">無符合資料</p>';return;}
    _renderResultsByClass(el,entries,getEntryRemarks);return;
  } else {
    // 考場順序模式：從快照取得此考場的 entries，依 order 排序
    if(!roomId){el.innerHTML='<p style="color:var(--muted);font-family:\'DM Mono\',monospace;font-size:11px;padding:14px">請選擇考場</p>';return;}
    entries=allSched.filter(e=>e.roomId===roomId);
    if(classF)entries=entries.filter(e=>e.class===classF);
    entries=entries.slice().sort((a,b)=>(a.order||0)-(b.order||0));
    entries.forEach((e,i)=>e._resultOrder=i+1);
    console.log('[renderResults] roomId=',roomId,'classF=',classF||'(全部)','entries 數=',entries.length);
    if(!entries.length){el.innerHTML='<p style="color:var(--muted);font-family:\'DM Mono\',monospace;font-size:12px;padding:14px">此考場尚無符合資料</p>';return;}
  }

  el.innerHTML=entries.map((e,ei)=>{
    try{
      return _buildResultCard(e,ei,getEntryRemarks);
    }catch(err){
      console.error('[renderResults] entry 渲染失敗：',e,err);
      return `<div class="card" style="margin-bottom:14px;border-left:3px solid var(--red);padding:12px 16px">
        <div style="font-family:'DM Mono',monospace;font-size:9px;color:var(--red);letter-spacing:1px">⚠ 此筆資料渲染失敗</div>
        <div style="margin-top:6px;font-size:13px">${escHtml(e.name||'?')} ・ ${escHtml(e.class||'?')}・座${escHtml(e.seat||'?')}</div>
        <div style="margin-top:4px;font-family:'DM Mono',monospace;font-size:10px;color:var(--muted)">錯誤：${escHtml(String(err.message||err))}</div>
      </div>`;
    }
  }).join('');
}

// ── 班級彙整模式渲染 ──
function _renderResultsByClass(el,entries,getEntryRemarks){
  // 依班級分組
  const classGroups={};
  entries.forEach(e=>{
    if(!classGroups[e.class])classGroups[e.class]={major:[],minor:[],elective:[]};
    classGroups[e.class][e.type].push(e);
  });
  const targetClasses=DB.classes.filter(c=>classGroups[c]);
  let html='';
  targetClasses.forEach(cls=>{
    const g=classGroups[cls];
    html+=`<div style="margin-bottom:28px">
      <div style="background:var(--ink);color:var(--gold);padding:10px 18px;border-radius:var(--r);display:flex;align-items:center;gap:12px;margin-bottom:12px">
        <span style="font-family:Cormorant Garamond,serif;font-size:22px;font-weight:300">${cls}</span>
        <span style="font-family:DM Mono,monospace;font-size:9px;letter-spacing:2px;opacity:.6">${g.major.length+g.minor.length+g.elective.length} 筆</span>
      </div>`;
    // 主修
    if(g.major.length){
      html+=`<div style="margin-bottom:14px">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;padding:6px 12px;background:#fff3e0;border-left:4px solid var(--gold);border-radius:0 var(--r) var(--r) 0">
          <span class="badge b-major">主修</span>
          <span style="font-family:DM Mono,monospace;font-size:9px;color:var(--muted)">${g.major.length} 人</span>
        </div>`;
      g.major.forEach((e,ei)=>{try{html+=_buildResultCard(e,ei,getEntryRemarks,true);}catch(err){console.error('[byClass major]',e,err);html+='<div class="card" style="border-left:3px solid var(--red);padding:8px 12px;margin-bottom:8px"><span style="font-size:11px;color:var(--red)">⚠ 渲染失敗：'+(e.name||'?')+'</span></div>';}});
      html+='</div>';
    }
    // 副修
    if(g.minor.length){
      html+=`<div style="margin-bottom:14px">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;padding:6px 12px;background:#e3f2fd;border-left:4px solid var(--steel);border-radius:0 var(--r) var(--r) 0">
          <span class="badge b-minor">副修</span>
          <span style="font-family:DM Mono,monospace;font-size:9px;color:var(--muted)">${g.minor.length} 人</span>
        </div>`;
      g.minor.forEach((e,ei)=>{try{html+=_buildResultCard(e,ei,getEntryRemarks,true);}catch(err){console.error('[byClass minor]',e,err);html+='<div class="card" style="border-left:3px solid var(--red);padding:8px 12px;margin-bottom:8px"><span style="font-size:11px;color:var(--red)">⚠ 渲染失敗：'+(e.name||'?')+'</span></div>';}});
      html+='</div>';
    }
    // 選修
    if(g.elective.length){
      html+=`<div style="margin-bottom:14px">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;padding:6px 12px;background:#e8f5e9;border-left:4px solid var(--sage);border-radius:0 var(--r) var(--r) 0">
          <span class="badge b-elective">選修</span>
          <span style="font-family:DM Mono,monospace;font-size:9px;color:var(--muted)">${g.elective.length} 人</span>
        </div>`;
      g.elective.forEach((e,ei)=>{try{html+=_buildResultCard(e,ei,getEntryRemarks,true);}catch(err){console.error('[byClass elective]',e,err);html+='<div class="card" style="border-left:3px solid var(--red);padding:8px 12px;margin-bottom:8px"><span style="font-size:11px;color:var(--red)">⚠ 渲染失敗：'+(e.name||'?')+'</span></div>';}});
      html+='</div>';
    }
    html+='</div>';
  });
  el.innerHTML=html;
}

// ── 單張成績卡（考場順序 & 班級彙整共用）──
function _buildResultCard(e,ei,getEntryRemarks,showRoom){
  const useRoomId=e.roomId;
  const _mrCard=_multiRoomExam(e.studentId,e.type,e); // ★ 同修別多考場：標示成績單採用的平均
  const entryKey=e.studentId+'_'+e.type;
  const jurorData=DB.juryScores[useRoomId]?.[entryKey]||{};
  const scoreArr=_safeJurors(jurorData);
  const result=scoreArr.length?calcFinal(scoreArr,useRoomId,e):{finalScore:null,fS:null,fA:null,fF:null,fieldAvgs:{},detail:{}};
  const ded=DB.deductions[entryKey]||{amount:0,reason:''};
  const finalWithDed=result.finalScore!==null?Math.max(0,result.finalScore-(ded.amount||0)):null;
  const isBlack=!!(DB.blackSign[useRoomId]?.[entryKey]);
  const remarksList=getEntryRemarks(useRoomId,entryKey);
  const hasRemarks=remarksList.length>0;
  // ★ 問題1 修正：評審清單統一使用考場全域清單，並過濾幽靈評審
  const _getConsistentJurorIds=(roomId,_jData)=>{
    if(!DB._jurorOrderCache)DB._jurorOrderCache={};
    if(!DB._jurorOrderCache[roomId]){
      const validIds=new Set();
      const fieldList=(typeof getRoomFields==='function'?getRoomFields(roomId):[{id:'scale'},{id:'assigned'},{id:'free'}]).map(f=>f.id);
      Object.values(DB.juryScores[roomId]||{}).filter(e=>e&&typeof e==='object').forEach(entry=>{
        Object.entries(entry||{}).forEach(([k,data])=>{
          if(k.startsWith('_'))return;
          if(!data||typeof data!=='object')return;
          // ★ 必須「有實際分數或評語」才納入（光有姓名不算，因為刪除分數後姓名可能殘留）
          // ★ 條件：有姓名 OR 有實際分數 OR 有評語 才算有效評審
          //   有姓名但沒分數的：可能是剛登入未打分的評審，仍需顯示在欄位（顯示「未評」）
          //   光是 null 或無姓名無分數的幽靈才會被過濾
          const SYS_KEYS=new Set(['comment','absent']);
          const hasName=data._jurorName&&String(data._jurorName).trim();
          const hasScore=Object.keys(data).some(fk=>{
            if(fk.startsWith('_')||SYS_KEYS.has(fk))return false;
            const v=data[fk];
            return v!==undefined&&v!==''&&v!==null&&v!=='*';
          });
          const hasComment=data.comment&&String(data.comment).trim();
          if(hasName||hasScore||hasComment)validIds.add(k);
        });
      });
      DB._jurorOrderCache[roomId]=[...validIds].sort();
    }
    return DB._jurorOrderCache[roomId];
  };
  const jurorIds=_getConsistentJurorIds(useRoomId,jurorData);
  const buildJurorRows=(field)=>{
    return jurorIds.map((jid,ji)=>{
      const s=jurorData[jid];
      // ★ 該評審未評分此學生：顯示「未評」並淡化（保持可讀）
      if(!s){
        return `<div class="rjs-item" style="opacity:.7">
          <span style="color:var(--ink)">評審 ${ji+1}</span>
          <span style="color:var(--muted);font-size:11px;font-weight:600">— 未評 —</span>
        </div>`;
      }
      const isSkip=s[field]==='*'||s[field+'_skip']===true;
      const val=s.absent?0:(isSkip?null:parseFloat(s[field])||0);
      const isRemoved=!isSkip&&result.detail?.[field]?.removed?.includes(val);
      const jurorLabel=(ST.role==='admin'&&_showRealJurorNames&&s._jurorName)?('評審 '+(ji+1)+' ('+s._jurorName+')'): ('評審 '+(ji+1));
      return `<div class="rjs-item ${isRemoved?'rjs-removed':''}">
        <span style="color:var(--muted)">${jurorLabel}</span>
        <span class="${(!isSkip&&val!==null&&val<60)?'red-score':''}">
          ${s.absent?'缺考':(isSkip?'<span style="color:var(--orange);font-weight:700">＊未評</span>':val.toFixed(1))}
        </span>
      </div>`;
    }).join('');
  };
  return `<div class="card ${hasRemarks?'has-remark-card':''}" style="margin-bottom:10px;${hasRemarks?'border-left:3px solid var(--rust);':''}">
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;flex-wrap:wrap">
      <div style="font-family:\'DM Mono\',monospace;font-size:11px;color:var(--muted);min-width:28px">
        ${_resultViewMode==='exam'?String(e._resultOrder||e.order||ei+1).padStart(2,'0'):(String(ei+1).padStart(2,'0'))}
      </div>
      <div>
        <strong style="font-size:15px">${e.name}</strong>
        <span style="color:var(--muted);font-size:12px;margin-left:6px">${e.class}·座${e.seat}</span>
        ${isBlack?'<span style="display:inline-block;margin-left:8px;background:#8b6914;color:#fff;padding:1px 8px;border-radius:10px;font-family:\'DM Mono\',monospace;font-size:8px;letter-spacing:1px">★ 黑簽全曲</span>':''}
      </div>
      <div style="color:var(--muted);font-size:12px">${e.instName}</div>
      ${typeBadge(e.type)}
      ${showRoom||ST._remarkFilterOn?`<span style="font-family:DM Mono,monospace;font-size:9px;color:var(--muted);margin-left:4px">${e.roomName}</span>`:''}
      <div style="margin-left:auto;text-align:right">
        ${result.finalScore!==null?`<div style="font-family:Cormorant Garamond,serif;font-size:28px;color:var(--gold)" class="${finalWithDed<60?'red-score':''}">${finalWithDed!==null?finalWithDed.toFixed(2):'—'}</div><div style="font-family:DM Mono,monospace;font-size:8px;color:var(--muted)">最終成績</div>`:'<div style="font-family:\'DM Mono\',monospace;font-size:11px;color:var(--muted)">尚無評分</div>'}
      </div>
    </div>
    ${_mrCard?`<div style="margin:6px 0 2px;padding:6px 10px;background:var(--cream);border-left:3px solid var(--steel);font-size:11px;color:var(--steel);line-height:1.7">※ 此修別在多個考場考試（${escHtml(_multiRoomNoteText(_mrCard,DB.deductions[entryKey]))}），成績單與彙整下載採用平均。上方為本考場成績。</div>`:''}
    ${hasRemarks?`<div class="remark-display">
      <div style="font-family:\'DM Mono\',monospace;font-size:8px;letter-spacing:2px;margin-bottom:6px;color:var(--red)">⚠ 評審備註（疑似需扣分）</div>
      ${remarksList.map((r,ri)=>`<div style="margin-bottom:${ri<remarksList.length-1?'6px':'0'}">
        ${r.jurorName?`<span style="font-family:DM Mono,monospace;font-size:8px;color:var(--muted)">${r.jurorName}：</span>`:''}
        <strong>${r.label}</strong>${r.text?`<span style="font-size:12px;color:var(--rust)"> — ${r.text}</span>`:''}
      </div>`).join('')}
    </div>`:''}
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:12px">
      ${getRoomFields(useRoomId).map(f=>{
        const avg=result.fieldAvgs?.[f.id]??null;
        return `<div>
          <div style="font-family:\'DM Mono\',monospace;font-size:8px;letter-spacing:2px;color:var(--gold);margin-bottom:6px">${f.label} <span style="opacity:.5">${f.pct}%</span><span style="color:var(--muted);margin-left:8px">${avg!==null?'平均 '+avg.toFixed(1):''}</span></div>
          ${buildJurorRows(f.id)}
        </div>`;
      }).join('')}
    </div>
    <div style="margin-top:10px">
      <div class="comment-folder">
        <div class="comment-folder-h" onclick="this.nextElementSibling.classList.toggle('open');this.querySelector('.cf-arrow').textContent=this.nextElementSibling.classList.contains('open')?'▲':'▼'">
          <span>評語彙整（共 ${jurorIds.length} 位評審）</span><span class="cf-arrow">▼</span>
        </div>
        <div class="comment-folder-b">
          ${jurorIds.map((jid,ji)=>{
            const s=jurorData[jid];
            if(!s)return '';
            const nameTag=(ST.role==='admin'&&_showRealJurorNames&&s._jurorName)?'評審 '+(ji+1)+' ('+s._jurorName+')':'評審 '+(ji+1);
            return s.comment?`<div style="margin-bottom:8px;padding:8px 10px;background:var(--cream);border-radius:var(--r)"><div style="font-family:DM Mono,monospace;font-size:8px;color:var(--muted);margin-bottom:4px">${escHtml(nameTag)}</div><div style="font-size:13px;line-height:1.8;white-space:pre-wrap">${escHtml(s.comment)}</div></div>`:'';
          }).join('')||'<div style="color:var(--muted);font-size:12px">尚無評語</div>'}
        </div>
      </div>
    </div>
    <div style="display:flex;gap:10px;align-items:center;margin-top:10px;flex-wrap:wrap;padding-top:10px;border-top:1px solid var(--cream)">
      <span style="font-family:\'DM Mono\',monospace;font-size:9px;color:var(--muted)">扣分</span>
      <input type="number" value="${ded.amount||0}" min="0" step="0.5" style="width:70px;padding:5px 8px;border:1px solid var(--border);border-radius:var(--r);font-family:\'DM Mono\',monospace;font-size:13px;outline:none" onchange="DB.deductions['${entryKey}']={...DB.deductions['${entryKey}']||{},amount:+this.value};renderResults();fbSet('deductions','${entryKey}',DB.deductions['${entryKey}']||{})">
      <input type="text" value="${ded.reason||''}" placeholder="扣分原因..." style="flex:1;padding:5px 10px;border:1px solid var(--border);border-radius:var(--r);font-size:13px;outline:none" onchange="DB.deductions['${entryKey}']={...DB.deductions['${entryKey}']||{},reason:this.value};fbSet('deductions','${entryKey}',DB.deductions['${entryKey}']||{})">
      <button class="btn btn-o btn-xs" onclick="editJuryScores('${useRoomId}','${entryKey}','${e.name}')">✏ 修改評分</button>
    </div>
  </div>`;
}

function editJuryScores(roomId,entryKey,studentName){
  const jurorData=DB.juryScores[roomId]?.[entryKey]||{};
  document.getElementById('edit-modal-title').textContent='修改評分 — '+studentName;
  const jurorIds=Object.keys(jurorData);
  const fieldRow=(jid,ji,fid,label,s)=>{
    const isSkip=s[fid]==='*';
    const val=isSkip?'':(s[fid]||0);
    return `<div class="fg" style="min-width:110px;flex:0 0 auto">
      <label>${label}</label>
      <input type="number" id="ej-${fid}-${ji}" value="${val}" min="0" max="99" step="0.5" ${isSkip?'disabled':''} style="${isSkip?'opacity:.4':''}">
      <label style="display:flex;align-items:center;gap:4px;margin-top:3px;font-size:11px;font-weight:normal;font-family:\'Noto Serif TC\',serif;letter-spacing:normal;text-transform:none;color:var(--ink);white-space:nowrap">
        <input type="checkbox" id="ej-${fid}-skip-${ji}" style="width:auto" ${isSkip?'checked':''} onchange="document.getElementById('ej-${fid}-${ji}').disabled=this.checked;document.getElementById('ej-${fid}-${ji}').style.opacity=this.checked?'.4':'1'">
        不計分（*）
      </label>
    </div>`;
  };
  document.getElementById('edit-modal-body').innerHTML=jurorIds.length?
    jurorIds.map((jid,ji)=>{const s=jurorData[jid];return `<div style="padding:10px;background:var(--cream);border-radius:var(--r);margin-bottom:8px">
      <div style="font-family:'DM Mono',monospace;font-size:9px;color:var(--muted);margin-bottom:8px">評審 ${ji+1}${s._jurorName?'：'+s._jurorName:''} ${s.absent?'（缺考）':''}</div>
      <div class="fr">
        ${fieldRow(jid,ji,'scale','音階',s)}
        ${fieldRow(jid,ji,'assigned','指定曲',s)}
        ${fieldRow(jid,ji,'free','自選曲',s)}
      </div>
      <div class="fg" style="margin-top:8px"><label>評語</label><textarea id="ej-comment-${ji}" rows="2" style="width:100%;font-size:12px;padding:6px;border:1px solid var(--border);border-radius:var(--r);font-family:inherit">${s.comment||''}</textarea></div>
    </div>`;}).join('')
    :'<p style="color:var(--muted);font-size:13px">尚無評審資料</p>';
  document.getElementById('edit-modal-save').onclick=async ()=>{
    // ★ 分數上限 99 分 — clamp 防止 paste 或手動輸入超過 99
    const clamp99=v=>{const n=parseFloat(v)||0;return Math.max(0,Math.min(99,n));};
    const patch={};
    jurorIds.forEach((jid,ji)=>{
      const s=DB.juryScores[roomId][entryKey][jid];
      ['scale','assigned','free'].forEach(fid=>{
        const skipped=document.getElementById(`ej-${fid}-skip-${ji}`)?.checked;
        s[fid]=skipped?'*':clamp99(document.getElementById(`ej-${fid}-${ji}`)?.value);
      });
      s.comment=document.getElementById(`ej-comment-${ji}`)?.value||'';
      s._localUpdatedAt=Date.now();
      patch[jid]={...s};
    });
    closeOverlay('edit-modal');renderResults();
    // ★ 寫回 Firebase，否則重新整理後修改會消失
    if(window._FB){
      const ok=await window._FB._set('juryScores/'+roomId+'/entries/'+entryKey, patch);
      showToast(ok?'評分已更新並同步 ✓':'評分已更新，但同步失敗（請檢查連線）','warn');
    }else{
      showToast('評分已更新（本機）','ok');
    }
  };
  openOverlay('edit-modal');
}

function exportResultsCSV(allClasses){
  const roomId=document.getElementById('result-room')?.value||'';
  const classF=allClasses?'':(document.getElementById('result-class')?.value||'');
  // ★ Bug5 修正：優先從已存檔快照取得 entries（與 renderResults 邏輯一致）
  //   避免重新整理後 SCH_STATE 被重設導致 getScheduleEntries 回傳空陣列
  let allSched=_allPublishedSched(); // ★ 每個考場：有快照用快照、沒有就依排程即時算
  let entries=allSched;
  if(roomId)entries=entries.filter(e=>e.roomId===roomId);
  if(classF)entries=entries.filter(e=>e.class===classF);
  if(!entries.length){showToast('無資料可匯出，請確認已選擇考場或排程已存檔','err');return;}
  const data=entries.map((e,i)=>{
    const entryKey=e.studentId+'_'+e.type;
    const rId=e.roomId;
    const jurorData=DB.juryScores[rId]?.[entryKey]||{};
    const scoreArr=_safeJurors(jurorData);
    // ★ 修正：傳入 entry(e)，讓 calcFinal 能正確處理 * 不計分欄位的權重重分配
    const result=scoreArr.length?calcFinal(scoreArr,rId,e):{finalScore:null,fS:null,fA:null,fF:null};
    const ded=DB.deductions[entryKey]||{amount:0,reason:''};
    const finalWithDed=result.finalScore!==null?Math.max(0,result.finalScore-(ded.amount||0)):null;
    const isAbsent=scoreArr.some(s=>s.absent);
    return {'序':i+1,'考場':e.roomName,'班級':e.class,'座號':e.seat,'姓名':e.name,'樂器':e.instName,'別':typeName(e.type),
      '音階平均':isAbsent?0:(result.fS?.toFixed(1)||''),
      '指定曲平均':isAbsent?0:(result.fA?.toFixed(1)||''),
      '自選曲平均':isAbsent?0:(result.fF?.toFixed(1)||''),
      '術科成績':isAbsent?0:(result.finalScore?.toFixed(2)||''),
      '扣分':ded.amount||0,'扣分原因':ded.reason||'',
      '最終成績':isAbsent?0:(finalWithDed?.toFixed(2)||''),
      '多考場平均':(()=>{const m=_multiRoomExam(e.studentId,e.type,e);if(!m||m.avg===null)return '';return Math.max(0,m.avg-(ded.amount||0)).toFixed(2);})(),
    };
  });
  const fname=(classF?classF+'_':'')+(roomId?(DB.rooms.find(r=>r.id===roomId)?.name||'')+'_':'')+'術科成績';
  exportCSV(data,fname);
}

// ════════════════════════════════════════════════
// ★ 彙整成績下載：按班級、按學生（一位學生一筆）
//   欄位：座號 / 姓名 / 主修細項 / 副修細項 / 選修細項 /
//         主修總成績 / 副修總成績 / 選修總成績 /
//         主修平時成績 / 副修平時成績 / 選修平時成績 /
//         主修平時評語 / 副修平時評語 / 選修平時評語
// ════════════════════════════════════════════════
function openExportSummaryModal(){
  // 蒐集現有班級
  const classSet=new Set();
  DB.users.filter(u=>u.role==='student').forEach(s=>{if(s.class)classSet.add(s.class);});
  const classList=[...classSet].sort();
  if(!classList.length){showToast('找不到任何班級資料','err');return;}

  // 動態建一個簡單 modal（不重複用既有 edit-modal 以免衝突）
  let modal=document.getElementById('export-summary-modal');
  if(!modal){
    modal=document.createElement('div');
    modal.id='export-summary-modal';
    modal.className='overlay';
    modal.innerHTML=`<div class="modal" style="max-width:520px">
      <div class="modal-h"><span>📑 彙整成績下載</span><button class="modal-x" onclick="closeOverlay('export-summary-modal')">✕</button></div>
      <div style="padding:8px 0 14px;font-size:13px;color:var(--muted);line-height:1.7">
        每位學生一列，包含座號、姓名、主修／副修／選修的<strong style="color:var(--ink)">樂器細項、總成績（術科最終分）、平時成績、平時評語</strong>。
      </div>
      <div class="lf">
        <label style="font-family:'DM Mono',monospace;font-size:9px;letter-spacing:2px;color:var(--muted);text-transform:uppercase">下載班級</label>
        <select id="export-summary-class" style="padding:7px 12px;border:1px solid var(--border);background:var(--paper);font-family:Noto Serif TC,serif;font-size:14px;outline:none;border-radius:var(--r);width:100%">
          <option value="__all_zip__">全部班級（ZIP，每班一個 CSV 檔）</option>
          <option value="__all_one__">全部班級（合併在一個 CSV）</option>
          <optgroup label="—— 單一班級 ——">
          ${classList.map(c=>`<option value="${c}">${c}</option>`).join('')}
          </optgroup>
        </select>
      </div>
      <div class="modal-ft" style="margin-top:14px">
        <button class="btn btn-s" onclick="closeOverlay('export-summary-modal')">取消</button>
        <button class="btn btn-p" onclick="doExportSummary()">↓ 下載</button>
      </div>
    </div>`;
    document.body.appendChild(modal);
  } else {
    // 重整班級列表（避免快取舊資料）
    const sel=modal.querySelector('#export-summary-class');
    if(sel){
      sel.innerHTML=`<option value="__all_zip__">全部班級（ZIP，每班一個 CSV 檔）</option>
        <option value="__all_one__">全部班級（合併在一個 CSV）</option>
        <optgroup label="—— 單一班級 ——">
        ${classList.map(c=>`<option value="${c}">${c}</option>`).join('')}
        </optgroup>`;
    }
  }
  openOverlay('export-summary-modal');
}
window.openExportSummaryModal=openExportSummaryModal;

// ════════════════════════════════════════════════
// ★ 家長用圖檔式成績單（每位學生一張 A4，列印/存PDF）
// ════════════════════════════════════════════════
// ════════════════════════════════════════════════
// ★ 師生修別對照確認：只列出有疑慮的（多人待確認／無法判定），可手動指定並儲存
// ════════════════════════════════════════════════
function _collectAmbiguousMatches(){
  // 回傳需要人工確認的清單
  const list=[];
  const students=DB.users.filter(u=>u.role==='student');
  students.forEach(u=>{
    ['major','minor','elective'].forEach(tp=>{
      if(!u[tp])return;
      const info=_resolveTeacherForType(u.id, u[tp], tp);
      // override / unique / override-none 視為已確認，不列出
      if(info.confidence==='multi'||info.confidence==='none'){
        list.push({
          studentId:u.id, name:u.name, class:u.class||'', seat:u.seat||'',
          type:tp, typeName:typeName(tp), instId:u[tp], instName:iname(u[tp]),
          confidence:info.confidence, candidates:info.names,
        });
      }
    });
  });
  // 排序：班級 → 座號 → 修別
  const tpOrder={major:0,minor:1,elective:2};
  list.sort((a,b)=>{
    const c=(a.class||'').localeCompare(b.class||'','zh-TW-u-co-stroke'); if(c)return c;
    const s=(parseInt(a.seat)||0)-(parseInt(b.seat)||0); if(s)return s;
    return tpOrder[a.type]-tpOrder[b.type];
  });
  return list;
}

function openTeacherMatchModal(){
  if(!requireRole('admin'))return;
  let modal=document.getElementById('teacher-match-modal');
  if(!modal){
    modal=document.createElement('div');
    modal.className='overlay'; modal.id='teacher-match-modal';
    document.body.appendChild(modal);
  }
  _renderTeacherMatchModal(modal);
  openOverlay('teacher-match-modal');
}
window.openTeacherMatchModal=openTeacherMatchModal;

function _renderTeacherMatchModal(modal){
  modal=modal||document.getElementById('teacher-match-modal');
  if(!modal)return;
  const items=_collectAmbiguousMatches();
  const allTeachers=DB.users.filter(u=>u.role==='teacher').slice()
    .sort((a,b)=>a.name.localeCompare(b.name,'zh-TW-u-co-stroke'));

  const rowHtml=items.map((it,i)=>{
    // 指導這位學生的老師（預設下拉只列這些）
    const myTeacherIds=Object.keys(DB.teacherStudents||{}).filter(tid=>(DB.teacherStudents[tid]||[]).includes(it.studentId));
    const myTeachers=myTeacherIds.map(tid=>DB.users.find(u=>u.id===tid)).filter(Boolean);
    const ov=DB.teacherTypeOverrides?.[it.studentId+'_'+it.type];
    const curVal = ov?(ov.none?'__none__':(ov.teacherName||'')):'';
    const badge = it.confidence==='multi'
      ? `<span style="background:rgba(181,137,42,.18);color:var(--gold);font-size:9px;padding:2px 7px;border-radius:10px;font-family:'DM Mono',monospace">⚠ 多人待確認</span>`
      : `<span style="background:rgba(122,39,24,.12);color:var(--rust);font-size:9px;padding:2px 7px;border-radius:10px;font-family:'DM Mono',monospace">— 無法判定</span>`;
    const candText = it.candidates.length?`候選：${escHtml(it.candidates.join('、'))}`:'（指導老師中無人專長符合）';
    // 下拉：預設只列「有指導該生的老師」+ 已選 override（若不在清單內也補上）
    const optList=[...myTeachers];
    if(ov&&ov.teacherName&&!optList.some(t=>t.name===ov.teacherName)){
      const extra=allTeachers.find(t=>t.name===ov.teacherName); if(extra)optList.push(extra);
    }
    const opts=`<option value="">— 請選擇 —</option>`+
      optList.map(t=>`<option value="${escHtml(t.name)}" ${curVal===t.name?'selected':''}>${escHtml(t.name)}</option>`).join('')+
      `<option value="__none__" ${curVal==='__none__'?'selected':''}>（此修別無指導老師）</option>`;
    const allOpts=`<option value="">— 全部老師 —</option>`+
      allTeachers.map(t=>`<option value="${escHtml(t.name)}" ${curVal===t.name?'selected':''}>${escHtml(t.name)}</option>`).join('');
    return `<tr data-i="${i}" data-sid="${it.studentId}" data-type="${it.type}" style="border-bottom:1px solid var(--border)">
      <td style="padding:7px 8px;white-space:nowrap"><strong>${escHtml(it.name)}</strong><br><span style="font-size:10px;color:var(--muted)">${escHtml(it.class)}·座${escHtml(String(it.seat))}</span></td>
      <td style="padding:7px 8px;white-space:nowrap"><span style="font-family:'DM Mono',monospace;font-size:9px;color:var(--gold)">${escHtml(it.typeName)}</span> ${escHtml(it.instName)}</td>
      <td style="padding:7px 8px">${badge}<div style="font-size:10px;color:var(--muted);margin-top:3px">${candText}</div></td>
      <td style="padding:7px 8px">
        <select class="tm-sel" style="min-width:150px;padding:5px 8px;border:1px solid var(--border);border-radius:var(--r);font-size:12px">${opts}</select>
        <label style="display:flex;align-items:center;gap:4px;font-size:9px;color:var(--muted);margin-top:3px"><input type="checkbox" class="tm-all" style="width:auto" onchange="_tmToggleAll(this,${i})"> 顯示全部老師</label>
        <select class="tm-sel-all" style="display:none;min-width:150px;padding:5px 8px;border:1px solid var(--border);border-radius:var(--r);font-size:12px;margin-top:3px">${allOpts}</select>
      </td>
    </tr>`;
  }).join('');

  modal.innerHTML=`
    <div class="modal" style="max-width:820px">
      <div class="modal-h"><span>🔎 師生對照確認（僅列出有疑慮項目）</span><button class="modal-x" onclick="closeOverlay('teacher-match-modal')">✕</button></div>
      <div style="padding:2px 2px 10px">
        <p style="font-size:12px;color:var(--muted);line-height:1.7;margin-bottom:10px">
          以下是系統<strong>無法自動確定</strong>指導老師的項目（唯一命中的已自動採用、不列於此）。請為每筆指定正確老師，或標記「此修別無指導老師」。儲存後成績單將優先採用您的指定。
        </p>
        ${items.length?`
        <div style="max-height:50vh;overflow:auto;border:1px solid var(--border);border-radius:var(--r)">
          <table style="width:100%;border-collapse:collapse;font-family:'Noto Serif TC',serif">
            <thead><tr style="background:var(--ink);color:var(--paper);position:sticky;top:0">
              <th style="padding:7px 8px;text-align:left;font-size:11px">學生</th>
              <th style="padding:7px 8px;text-align:left;font-size:11px">修別／樂器</th>
              <th style="padding:7px 8px;text-align:left;font-size:11px">狀態</th>
              <th style="padding:7px 8px;text-align:left;font-size:11px">指定指導老師</th>
            </tr></thead>
            <tbody>${rowHtml}</tbody>
          </table>
        </div>`
        :'<div style="text-align:center;padding:30px;color:var(--sage);font-size:14px">✓ 沒有需要確認的項目，所有修別都已自動對應到唯一的指導老師。</div>'}
      </div>
      <div class="modal-ft">
        <button class="btn btn-s" onclick="closeOverlay('teacher-match-modal')">關閉</button>
        ${items.length?'<button class="btn btn-p" onclick="saveTeacherMatches()">💾 儲存指定</button>':''}
      </div>
    </div>`;
}

// 切換「顯示全部老師」下拉
function _tmToggleAll(chk, i){
  const tr=chk.closest('tr');
  const sel=tr.querySelector('.tm-sel');
  const selAll=tr.querySelector('.tm-sel-all');
  if(chk.checked){ sel.style.display='none'; selAll.style.display=''; }
  else { sel.style.display=''; selAll.style.display='none'; }
}
window._tmToggleAll=_tmToggleAll;

async function saveTeacherMatches(){
  if(!requireRole('admin'))return;
  const rows=document.querySelectorAll('#teacher-match-modal tbody tr');
  let saved=0, fail=0;
  showToast('儲存中...','sync');
  for(const tr of rows){
    const sid=tr.dataset.sid, type=tr.dataset.type;
    const useAll=tr.querySelector('.tm-all')?.checked;
    const val=(useAll?tr.querySelector('.tm-sel-all'):tr.querySelector('.tm-sel'))?.value||'';
    const key=sid+'_'+type;
    if(!val){ // 未指定 → 移除既有 override（回到自動判斷）
      if(DB.teacherTypeOverrides[key]){
        delete DB.teacherTypeOverrides[key];
        try{ await (window._FB?window._FB._delete('teacherTypeOverrides/'+key):Promise.resolve()); }catch(e){}
      }
      continue;
    }
    const rec = val==='__none__' ? {none:true} : {teacherName:val};
    DB.teacherTypeOverrides[key]=rec;
    try{
      if(window._FB)await window._FB._delete('teacherTypeOverrides/'+key).catch(()=>{}); // ★ 先刪再寫，避免殘留舊欄位（例如 none）
      const ok=window._FB?await window._FB._set('teacherTypeOverrides/'+key, {...rec, _updatedAt:new Date().toISOString()}):true;
      if(ok)saved++; else fail++;
    }catch(e){console.warn('[saveTeacherMatches]',key,e);fail++;}
  }
  showToast(`已儲存 ${saved} 筆指定${fail?`，${fail} 筆失敗`:' ✓'}`, fail?'warn':'ok');
  // 重新渲染（已確認的會從清單消失）
  _renderTeacherMatchModal();
}
window.saveTeacherMatches=saveTeacherMatches;

function openReportCardModal(){
  if(!requireRole('admin'))return;
  let modal=document.getElementById('report-card-modal');
  if(!modal){
    modal=document.createElement('div');
    modal.className='overlay';
    modal.id='report-card-modal';
    modal.innerHTML=`
      <div class="modal" style="max-width:520px">
        <div class="modal-h"><span>🎓 成績單下載（家長用）</span><button class="modal-x" onclick="closeOverlay('report-card-modal')">✕</button></div>
        <div style="padding:4px 2px 12px">
          <p style="font-size:13px;color:var(--muted);line-height:1.8;margin-bottom:12px">
            產生每位學生一張 A4 的成績單，內容包含：班級・姓名・座號、各修別樂器、<strong>平時評語</strong>（不含平時成績）、<strong>現場評分總成績與評審評語</strong>，若有違規扣分會顯示扣分原因。<br>
            開啟後可用瀏覽器「列印 → 另存為 PDF」整批下載。
          </p>
          <div class="fg" style="margin-bottom:10px">
            <label>選擇班級</label>
            <select id="rc-class-sel" style="width:100%"></select>
          </div>
          <label style="display:flex;align-items:center;gap:6px;font-size:12px;color:var(--muted);margin-bottom:4px">
            <input type="checkbox" id="rc-only-published" style="width:auto"> 僅產生已發佈成績（未發佈者不顯示分數，只顯示評語）
          </label>
        </div>
        <div class="modal-ft">
          <button class="btn btn-s" onclick="closeOverlay('report-card-modal')">取消</button>
          <button class="btn btn-p" onclick="generateReportCards()">🎓 產生成績單</button>
        </div>
      </div>`;
    document.body.appendChild(modal);
  }
  // 填入班級選項
  const sel=modal.querySelector('#rc-class-sel');
  const classes=[...new Set(DB.users.filter(u=>u.role==='student'&&u.class).map(u=>u.class))]
    .sort((a,b)=>a.localeCompare(b,'zh-TW-u-co-stroke'));
  sel.innerHTML='<option value="__all__">全部班級</option>'+classes.map(c=>`<option value="${escHtml(c)}">${escHtml(c)}</option>`).join('');
  openOverlay('report-card-modal');
}
window.openReportCardModal=openReportCardModal;

// 組出單一學生的成績單資料（與學生端「我的成績」走相同資料路徑）
// ★ 交叉比對：判斷某學生某修別的指導老師
//   邏輯：在「指導這位學生的老師」中，找專長樂器符合該修別樂器的老師
//   人工指定（teacherTypeOverrides）優先；回傳 {names:[...], confidence:'override'|'unique'|'multi'|'none'|'override-none'}
function _resolveTeacherForTypeBase(studentId, instId, type){
  // ① 人工指定優先
  // ★ 修正：換學期後管理員重新分配指導老師，舊學期留下的「人工指定」若指到已不再指導此生的老師，視為過期，忽略
  const _stillGuides=nm=>{
    if(!nm)return false;
    return DB.users.some(u=>u.role==='teacher'&&u.name===nm&&(
      (DB.teacherStudents?.[u.id]||[]).includes(studentId)||
      (u.selfStudents&&typeof u.selfStudents==='object'&&Array.isArray(u.selfStudents[studentId]))));
  };
  if(type){
    const ov=DB.teacherTypeOverrides?.[studentId+'_'+type];
    if(ov){
      if(ov.none)return {names:[], confidence:'override-none'};
      if(Array.isArray(ov.teacherNames)&&ov.teacherNames.length){
        const live=ov.teacherNames.filter(_stillGuides);
        if(live.length)return {names:live, confidence:'override'};
      } else if(ov.teacherName&&_stillGuides(ov.teacherName)){
        return {names:[ov.teacherName], confidence:'override'};
      }
    }
  }
  // 哪些老師指導這位學生
  const teacherIds=Object.keys(DB.teacherStudents||{}).filter(tid=>(DB.teacherStudents[tid]||[]).includes(studentId));
  const teacherObjs=teacherIds.map(tid=>DB.users.find(u=>u.id===tid&&u.role==='teacher')).filter(Boolean);

  // ② 專長比對：在「指導這位學生的老師」中，找專長樂器符合該修別樂器（或其大項）的老師
  if(instId){
    const item=(DB.instruments.items||[]).find(i=>i.id===instId);
    const catId=item?.cat||'';
    const matched=teacherObjs.filter(t=>{
      const specs=t.specialtyInsts||[];
      return specs.some(s=>s===instId||(catId&&s===catId));
    }).map(t=>t.name);
    if(matched.length===1)return {names:matched, confidence:'unique'};
    if(matched.length>1)return {names:matched, confidence:'multi'};
  }

  // ③ 評語作者：若該修別的平時評語有記錄填寫老師，採用之（最貼近實際指導者）
  if(type){
    const tc=DB.teacherComments?.[studentId]?.[type];
    const authorName=tc?.teacherName||(tc?.teacherId?(DB.users.find(u=>u.id===tc.teacherId)?.name||''):'');
    // ★ 修正：評語作者若已不是此生目前的指導老師（例如上學期的舊老師），不採用
    if(authorName&&(!teacherObjs.length||teacherObjs.some(t=>t.name===authorName)))return {names:[authorName], confidence:'unique'};
  }

  // ④ fallback：此生只有一位指導老師時，直接採用（即使專長未標記符合）
  if(teacherObjs.length===1)return {names:[teacherObjs[0].name], confidence:'unique'};
  if(teacherObjs.length>1)return {names:teacherObjs.map(t=>t.name), confidence:'multi'};

  return {names:[], confidence:'none'};
}
// ★ 加上「老師自行新增」：只要老師把這位學生的這個修別加進自己的名單，就算他負責（可與其他老師並存）
function _resolveTeacherForType(studentId, instId, type){
  const base=_resolveTeacherForTypeBase(studentId,instId,type);
  if(!type)return base;
  const selfNames=[];
  DB.users.forEach(u=>{
    const m=u.selfStudents;
    if(m&&typeof m==='object'&&Array.isArray(m[studentId])&&m[studentId].includes(type)&&!base.names.includes(u.name))selfNames.push(u.name);
  });
  if(!selfNames.length)return base;
  return {names:[...base.names,...selfNames],confidence:base.names.length?base.confidence:'self',selfNames};
}
window._resolveTeacherForType=_resolveTeacherForType;

function _buildStudentReportData(u){
  const types=[];
  ['major','minor','elective'].forEach(tp=>{
    if(!u[tp])return;
    const instId=u[tp];
    const catId=DB.instruments.items.find(i=>i.id===instId)?.cat;
    const ek=u.id+'_'+tp;
    // ★ 先用 _findScoredRoomForEntry 找考場
    let roomId=_findScoredRoomForEntry(u.id, tp, catId);
    let jurorData=DB.juryScores[roomId]?.[ek]||{};
    // ★ 保險：若解析出的考場該筆為空，掃描所有考場，挑出「資料最完整」(有評語優先，其次評分筆數最多)
    //   的那個考場，徹底避免副修等跨考場情形抓不到成績/評語。
    const _hasComment=jd=>Object.keys(jd||{}).some(k=>!k.startsWith('_')&&jd[k]&&typeof jd[k]==='object'&&jd[k].comment);
    const _scoreCount=jd=>Object.keys(jd||{}).filter(k=>!k.startsWith('_')&&jd[k]&&typeof jd[k]==='object').length;
    if(!_scoreCount(jurorData)){
      let bestRoom='', bestData={}, bestComment=false, bestCount=-1;
      Object.keys(DB.juryScores||{}).forEach(rId=>{
        const cand=DB.juryScores[rId]?.[ek];
        if(!cand)return;
        const cmt=_hasComment(cand), cnt=_scoreCount(cand);
        // 有評語的優先；同樣有/無評語時取評分筆數較多者
        if(cmt&&!bestComment || (cmt===bestComment&&cnt>bestCount)){
          bestRoom=rId; bestData=cand; bestComment=cmt; bestCount=cnt;
        }
      });
      if(_scoreCount(bestData)||_hasComment(bestData)){
        roomId=bestRoom; jurorData=bestData;
      }
    }
    const scoreArr=_safeJurors(jurorData);
    const isAbsent=scoreArr.some(s=>s.absent);
    const isDQ=!!DB.disqualified?.[ek];
    const result=scoreArr.length?calcFinal(scoreArr,roomId,{type:tp,catId,class:u.class}):{finalScore:null};
    const ded=DB.deductions[ek]||{amount:0,reason:''};
    const finalWithDed=result.finalScore!==null?Math.max(0,result.finalScore-(ded.amount||0)):null;
    const tc=DB.teacherComments[u.id]?.[tp]||{};
    // 評審評語（依評審順序，跳過缺考、空白）
    const allIds=new Set();
    Object.values(DB.juryScores[roomId]||{}).forEach(ed=>Object.keys(ed||{}).forEach(k=>{if(!k.startsWith('_'))allIds.add(k);}));
    const order=[...allIds].sort();
    const localIds=Object.keys(jurorData).filter(k=>!k.startsWith('_'));
    const sortedIds=order.filter(id=>localIds.includes(id));
    localIds.forEach(id=>{if(!sortedIds.includes(id))sortedIds.push(id);});
    const juryComments=sortedIds.map((jid,ji)=>({idx:ji+1, name:jurorData[jid]?._jurorName||'', comment:jurorData[jid]?.comment||'', absent:jurorData[jid]?.absent}))
      .filter(j=>!j.absent&&j.comment);
    // ★ 診斷：若此修別最終既無成績也無評語，於 console 輸出，方便定位是哪位學生/修別/考場
    if(!isDQ&&!isAbsent&&finalWithDed===null&&!juryComments.length){
      const _rooms=Object.keys(DB.juryScores||{}).filter(rId=>DB.juryScores[rId]?.[ek]);
      console.warn('[成績單] '+u.class+' '+u.name+' / '+typeName(tp)+'('+iname(instId)+') 無成績與評語。ek='+ek+'，解析考場='+(roomId||'(無)')+'，含此筆的考場='+(_rooms.join(',')||'(無)'));
    }
    const teacherInfo=_resolveTeacherForType(u.id, instId, tp);
    // ★ 同一修別在多個考場：成績單採各考場成績的平均
    let _isAbsent=isAbsent,_fwd=finalWithDed,_jc=juryComments,_multiNote='';
    const _mr=_multiRoomExam(u.id,tp,{catId,instId,class:u.class});
    if(_mr){
      _isAbsent=_mr.allAbsent;
      _fwd=_mr.avg!==null?Math.max(0,_mr.avg-(ded.amount||0)):null;
      _jc=_multiRoomJuryComments(_mr);
      _multiNote=_multiRoomNoteText(_mr,ded);
    }
    types.push({
      type:tp, typeName:typeName(tp), instName:iname(instId),
      multiNote:_multiNote,
      finalScore: isDQ?'扣考':(_isAbsent?'缺考':(_fwd!==null?_fwd.toFixed(2):'—')),
      finalIsNumber: !isDQ&&!_isAbsent&&_fwd!==null,
      teacherComment: tc.comment||'',
      teacherName: (teacherInfo.confidence==='unique'||teacherInfo.confidence==='override')?teacherInfo.names[0]:'',
      teacherConfidence: teacherInfo.confidence,
      teacherCandidates: teacherInfo.names,
      dedAmount: ded.amount||0, dedReason: ded.reason||'',
      isDQ, dqReason: isDQ?(DB.disqualified[ek]?.reason||DB.disqualified[ek]?.note||''):'',
      juryComments:_jc,
    });
  });
  return {name:u.name, class:u.class||'', seat:u.seat||'', types};
}

// 單張學生成績單的 HTML（一張 A4，內容過多時自動縮放塞進一頁）
function _reportCardHtml(stu, resultsPublished){
  const teacherLine=(t)=>{
    if((t.teacherConfidence==='unique'||t.teacherConfidence==='override')&&t.teacherName){
      return `<span style="font-family:'DM Mono',monospace;font-size:8px;letter-spacing:1px;color:var(--sage);margin-left:8px">指導老師：${escHtml(t.teacherName)}</span>`;
    }
    if(t.teacherConfidence==='multi'){
      return `<span style="font-family:'DM Mono',monospace;font-size:8px;letter-spacing:1px;color:var(--muted);margin-left:8px">指導老師：${escHtml(t.teacherCandidates.join('／'))}（待確認）</span>`;
    }
    return '';
  };
  const typeBlocks=stu.types.map(t=>{
    const scoreLine = resultsPublished
      ? `<div style="display:flex;align-items:baseline;gap:6px">
           <span style="font-family:'DM Mono',monospace;font-size:8px;letter-spacing:1px;color:var(--muted)">現場評分總成績</span>
           <span style="font-family:'Cormorant Garamond',serif;font-size:26px;font-weight:600;color:${t.finalIsNumber&&parseFloat(t.finalScore)<60?'var(--red)':'var(--gold)'}">${escHtml(t.finalScore)}</span>
         </div>`
      : `<div style="font-family:'DM Mono',monospace;font-size:9px;color:var(--muted)">成績待發佈</div>`;
    const multiLine = t.multiNote
      ? `<div style="font-size:10px;color:var(--steel);margin-top:2px">※ ${escHtml(t.multiNote)}</div>`
      : '';
    const dedLine = (t.dedAmount>0)
      ? `<div style="font-size:10px;color:var(--rust);margin-top:2px">⚠ 違規扣分 -${t.dedAmount}　原因：${escHtml(t.dedReason||'—')}</div>`
      : '';
    const dqLine = t.isDQ
      ? `<div style="font-size:10px;color:var(--rust);margin-top:2px">⛔ 扣考${t.dqReason?'　原因：'+escHtml(t.dqReason):''}</div>`
      : '';
    const teaBlock = `
      <div style="background:var(--cream);border-left:3px solid var(--steel);border-radius:0 3px 3px 0;padding:6px 10px;margin-top:6px">
        <div style="font-family:'DM Mono',monospace;font-size:8px;letter-spacing:1px;color:var(--steel);margin-bottom:2px">指導老師平時評語</div>
        <div style="font-size:12px;line-height:1.55;color:var(--ink);white-space:pre-wrap">${escHtml(t.teacherComment)||'（老師尚未填寫評語）'}</div>
      </div>`;
    const juryBlock = `
      <div style="background:#f0f4ff;border-left:3px solid var(--blue);border-radius:0 3px 3px 0;padding:6px 10px;margin-top:5px">
        <div style="font-family:'DM Mono',monospace;font-size:8px;letter-spacing:1px;color:var(--blue);margin-bottom:2px">現場評審評語</div>
        ${t.juryComments.length
          ? t.juryComments.map(j=>`<div style="font-size:12px;line-height:1.55;color:var(--ink);margin-bottom:2px;white-space:pre-wrap"><span style="font-family:'DM Mono',monospace;font-size:8px;color:var(--muted);margin-right:5px">${j.room?escHtml(j.room)+'·':''}評審${j.idx}</span>${escHtml(j.comment)}</div>`).join('')
          : '<div style="font-size:11px;color:var(--muted)">（無評審評語）</div>'}
      </div>`;
    return `
      <div style="border:1px solid var(--border);border-radius:4px;padding:8px 12px;margin-bottom:8px;break-inside:avoid">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:3px">
          <div style="display:flex;align-items:baseline;flex-wrap:wrap">
            <span style="font-family:'DM Mono',monospace;font-size:9px;letter-spacing:2px;color:var(--gold)">${escHtml(t.typeName)}</span>
            <span style="font-size:15px;font-weight:700;margin-left:6px">${escHtml(t.instName)}</span>
            ${teacherLine(t)}
          </div>
          ${scoreLine}
        </div>
        ${dqLine}${dedLine}${multiLine}
        ${teaBlock}
        ${juryBlock}
      </div>`;
  }).join('');

  // 內層 .rc-inner 量測高度後，若超過可用高度會被 JS 自動縮放（見列印視窗腳本）
  return `
  <div class="report-card" style="width:210mm;height:297mm;padding:8mm 9mm;box-sizing:border-box;page-break-after:always;break-after:page;background:#fff;color:var(--ink);font-family:'Noto Serif TC',serif;overflow:hidden">
    <div class="rc-inner" style="transform-origin:top center">
      <div style="text-align:center;border-bottom:2px solid var(--gold);padding-bottom:7px;margin-bottom:9px">
        <div style="font-family:'Cormorant Garamond',serif;font-size:22px;font-weight:600;letter-spacing:2px">音樂科術科成績單</div>
        <div class="rc-en-sub" style="font-family:'DM Mono',monospace;font-size:8px;color:var(--muted);letter-spacing:1px;margin-top:1px">Music Practical Exam Report</div>
      </div>
      <div style="display:flex;gap:24px;flex-wrap:wrap;margin-bottom:10px;padding:7px 12px;background:var(--cream);border-radius:4px">
        <div><span style="font-family:'DM Mono',monospace;font-size:8px;color:var(--muted);letter-spacing:1px">班級</span><div style="font-size:14px;font-weight:600">${escHtml(stu.class||'—')}</div></div>
        <div><span style="font-family:'DM Mono',monospace;font-size:8px;color:var(--muted);letter-spacing:1px">座號</span><div style="font-size:14px;font-weight:600">${escHtml(String(stu.seat||'—'))}</div></div>
        <div><span style="font-family:'DM Mono',monospace;font-size:8px;color:var(--muted);letter-spacing:1px">姓名</span><div style="font-size:14px;font-weight:600">${escHtml(stu.name||'—')}</div></div>
      </div>
      ${typeBlocks||'<div style="font-size:13px;color:var(--muted);padding:20px;text-align:center">（此學生尚無樂器別/成績資料）</div>'}
      <div style="padding-top:8px;margin-top:6px;border-top:1px solid var(--border);font-family:'DM Mono',monospace;font-size:8px;color:var(--muted);text-align:center;letter-spacing:1px">
        本成績單由音樂術科評量系統產生　${new Date().toLocaleDateString('zh-TW')}
      </div>
    </div>
  </div>`;
}

function generateReportCards(){
  if(!requireRole('admin'))return;
  const sel=document.getElementById('rc-class-sel');
  const classF=sel?.value||'__all__';
  const onlyPub=document.getElementById('rc-only-published')?.checked;
  const resultsPublished=!!DB.config.resultsPublished;
  if(onlyPub && !resultsPublished){
    showToast('目前成績尚未發佈，無法只產生已發佈成績','warn');
    return;
  }
  let students=DB.users.filter(u=>u.role==='student');
  if(classF!=='__all__')students=students.filter(u=>u.class===classF);
  // 排序：班級 → 座號
  students.sort((a,b)=>{
    const c=(a.class||'').localeCompare(b.class||'','zh-TW-u-co-stroke');
    if(c!==0)return c;
    return (parseInt(a.seat)||0)-(parseInt(b.seat)||0);
  });
  if(!students.length){showToast('此班級沒有學生','warn');return;}

  const cards=students.map(u=>_reportCardHtml(_buildStudentReportData(u), resultsPublished)).join('');
  const title=classF==='__all__'?'全校成績單':(classF+' 成績單');
  closeOverlay('report-card-modal');
  _openReportCardPrintWindow(title, cards, students.length);
}
window.generateReportCards=generateReportCards;

function _openReportCardPrintWindow(title, cardsHtml, count){
  const rootVars=_collectRootVars();
  const win=window.open('','_rcprint','width=900,height=1000');
  if(!win){showToast('瀏覽器封鎖了彈出視窗，請允許後再試','err');return;}
  const doc=`<!DOCTYPE html><html lang="zh-Hant"><head><meta charset="utf-8"><title>${escHtml(title)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Noto+Serif+TC:wght@300;400;500;600;700&family=DM+Mono:ital,wght@0,300;0,400;0,500;1,300&family=Cormorant+Garamond:ital,wght@0,300;0,400;0,600;1,300;1,400&display=swap" rel="stylesheet">
  <style>
    :root{${rootVars}}
    *{box-sizing:border-box}
    body{margin:0;background:#e9e6df;font-family:'Noto Serif TC',serif}
    .report-card{margin:0 auto 6mm;box-shadow:0 1px 6px rgba(0,0,0,.15);overflow:hidden}
    .print-toolbar{position:fixed;top:8px;right:12px;display:flex;gap:8px;z-index:99}
    .print-toolbar button{font-family:'Noto Serif TC',serif;font-size:13px;padding:8px 16px;border:1px solid var(--gold);background:var(--gold);color:#fff;border-radius:4px;cursor:pointer}
    .print-toolbar button.sec{background:#fff;color:var(--ink);border-color:var(--border)}
    .rc-hint{text-align:center;font-family:'DM Mono',monospace;font-size:11px;color:#555;padding:10px}
    @page{size:A4;margin:0}
    @media print{
      body{background:#fff}
      .no-print{display:none !important}
      .report-card{margin:0;box-shadow:none}
      *{-webkit-print-color-adjust:exact;print-color-adjust:exact}
    }
    /* ★ 列印穩定性修正：報表卡片內凡用 DM Mono 顯示中文的小標籤，
       改用中文字體 Noto Serif TC。DM Mono 無中文字符，列印時 Chrome
       會丟字導致「指導老師/主修/評審N」等標籤消失。純英文標題不受影響。 */
    .report-card [style*="DM Mono"]:not(.rc-en-sub){font-family:'Noto Serif TC',serif !important}
  </style></head>
  <body>
    <div class="print-toolbar no-print">
      <button id="rc-print-btn" onclick="doRcPrint()" disabled>⏳ 字體載入中…</button>
      <button class="sec" onclick="window.close()">關閉</button>
    </div>
    <div class="rc-hint no-print">共 ${count} 位學生，每位一張 A4（內容多時會自動縮放塞進一頁）。請按上方按鈕列印或「另存為 PDF」。列印時請選 A4、邊界設為「無」、並勾選「背景圖形」。</div>
    ${cardsHtml}
    <script>
      // ★ 自動縮放：若某張卡片內容超過 A4 可用高度，等比縮小該卡片內層，確保不溢出一頁
      function fitCards(){
        document.querySelectorAll('.report-card').forEach(function(card){
          var inner=card.querySelector('.rc-inner');
          if(!inner)return;
          inner.style.transform='';
          // 可用高度 = 卡片內距後的高度
          var cs=getComputedStyle(card);
          var padTop=parseFloat(cs.paddingTop)||0, padBot=parseFloat(cs.paddingBottom)||0;
          var avail=card.clientHeight-padTop-padBot;
          var need=inner.scrollHeight;
          if(need>avail && need>0){
            var scale=Math.max(0.6, avail/need); // 最多縮到 60%
            inner.style.transform='scale('+scale+')';
            inner.style.transformOrigin='top center';
          }
        });
      }
      window.addEventListener('load', function(){
        // 等字體載入完成再縮放，避免 DM Mono 未載入導致量測錯誤
        if(document.fonts && document.fonts.ready){
          document.fonts.ready.then(function(){ setTimeout(fitCards, 100); _enablePrintBtn(); });
        } else {
          setTimeout(function(){ fitCards(); _enablePrintBtn(); }, 800);
        }
      });
      window.addEventListener('beforeprint', fitCards);
      function _enablePrintBtn(){
        var b=document.getElementById('rc-print-btn');
        if(b){ b.disabled=false; b.textContent='🖨 列印／存成 PDF（共 ${count} 張）'; }
      }
      // 主動強制載入 DM Mono（Chrome 不會等被動字體，需明確觸發）
      if(document.fonts && document.fonts.load){
        try{
          Promise.all([
            document.fonts.load("400 12px 'DM Mono'"),
            document.fonts.load("500 12px 'DM Mono'"),
            document.fonts.load("400 12px 'Noto Serif TC'"),
            document.fonts.load("700 12px 'Noto Serif TC'")
          ]).then(function(){ _enablePrintBtn(); fitCards(); });
        }catch(e){}
      }
      function doRcPrint(){
        // 列印前再次確保字體已就緒（Chrome 保險）
        function go(){ fitCards(); setTimeout(function(){ window.print(); }, 60); }
        if(document.fonts && document.fonts.ready){ document.fonts.ready.then(go); }
        else { go(); }
      }
    <\/script>
  </body></html>`;
  win.document.open();
  win.document.write(doc);
  win.document.close();
  win.focus();
}

// ★ 計算彙整成績資料（給定班級或全部，回傳 row 物件陣列）
function _buildSummaryRows(classFilter){
  let stus=DB.users.filter(u=>u.role==='student');
  if(classFilter)stus=stus.filter(s=>s.class===classFilter);

  // 排序：班級 → 座號
  stus.sort((a,b)=>{
    const cc=String(a.class||'').localeCompare(String(b.class||''),'zh-TW');
    if(cc!==0)return cc;
    return (parseInt(a.seat,10)||0)-(parseInt(b.seat,10)||0);
  });

  // 為了拿術科總成績，需要從 schedule snapshot 找 entryKey
  let allSched=_allPublishedSched();
  const examScoreMap={};
  allSched.forEach(e=>{
    const entryKey=e.studentId+'_'+e.type;
    if(examScoreMap[entryKey]&&examScoreMap[entryKey]._multi)return; // 多考場已算過（取平均）
    { // ★ 同一學生同修別在多個考場 → 各考場成績取平均
      const _mr=_multiRoomExam(e.studentId,e.type,e);
      if(_mr){
        const _ded=DB.deductions[entryKey]||{amount:0,reason:''};
        examScoreMap[entryKey]={final:_mr.allAbsent?0:(_mr.avg!==null?Math.max(0,_mr.avg-(_ded.amount||0)):null),isAbsent:_mr.allAbsent,isDQ:!!DB.disqualified?.[entryKey],_multi:true};
        return;
      }
    }
    const jurorData=DB.juryScores[e.roomId]?.[entryKey]||{};
    const scoreArr=_safeJurors(jurorData);
    if(!scoreArr.length){examScoreMap[entryKey]={final:null,isAbsent:false};return;}
    // ★ 修正：傳入 entry(e)，讓 calcFinal 能正確處理 * 不計分欄位的權重重分配
    const result=calcFinal(scoreArr,e.roomId,e);
    const ded=DB.deductions[entryKey]||{amount:0,reason:''};
    const finalWithDed=result.finalScore!==null?Math.max(0,result.finalScore-(ded.amount||0)):null;
    const isAbsent=scoreArr.some(s=>s.absent);
    const isDQ=!!DB.disqualified?.[entryKey];
    examScoreMap[entryKey]={final:isAbsent?0:finalWithDed,isAbsent,isDQ};
  });

  const instById={};
  (DB.instruments?.items||[]).forEach(it=>{instById[it.id]=it;});
  const nameOfInst=(id)=>id?(instById[id]?.name||id):'';
  const getExamFinal=(stuId,type)=>{
    const k=stuId+'_'+type;
    const r=examScoreMap[k];
    if(!r)return '';
    if(r.isDQ)return '扣考';
    if(r.isAbsent)return '缺考';
    return r.final===null||r.final===undefined?'':r.final.toFixed(2);
  };
  const getTeaScore=(stuId,type)=>{
    const tc=DB.teacherComments[stuId]?.[type];
    if(!tc)return '';
    return tc.score!==undefined&&tc.score!==null?tc.score:'';
  };
  const getTeaComment=(stuId,type)=>{
    const tc=DB.teacherComments[stuId]?.[type];
    return tc?.comment||'';
  };

  return stus.map(s=>({
    '班級':s.class||'',
    '座號':s.seat||'',
    '姓名':s.name||'',
    '主修樂器':nameOfInst(s.major),
    '副修樂器':nameOfInst(s.minor),
    '選修樂器':nameOfInst(s.elective),
    '主修總成績':getExamFinal(s.id,'major'),
    '副修總成績':getExamFinal(s.id,'minor'),
    '選修總成績':getExamFinal(s.id,'elective'),
    '主修平時成績':getTeaScore(s.id,'major'),
    '副修平時成績':getTeaScore(s.id,'minor'),
    '選修平時成績':getTeaScore(s.id,'elective'),
    '主修平時評語':getTeaComment(s.id,'major'),
    '副修平時評語':getTeaComment(s.id,'minor'),
    '選修平時評語':getTeaComment(s.id,'elective'),
  }));
}

// ★ 把 row 物件陣列轉成 CSV 字串（含 BOM）
function _rowsToCsvString(data){
  if(!data.length)return '\uFEFF';
  const headers=Object.keys(data[0]);
  const rows=[headers.join(','),...data.map(r=>headers.map(h=>`"${(r[h]??'').toString().replace(/"/g,'""')}"`).join(','))];
  return '\uFEFF'+rows.join('\n');
}

function doExportSummary(){
  const classF=document.getElementById('export-summary-class')?.value||'__all_zip__';

  // ── 模式 1：全部班級 ZIP ──
  if(classF==='__all_zip__'){
    const classSet=new Set();
    DB.users.filter(u=>u.role==='student').forEach(s=>{if(s.class)classSet.add(s.class);});
    const classList=[...classSet].sort();
    if(!classList.length){showToast('無班級資料','err');return;}

    const files=[];
    let totalStu=0;
    classList.forEach(cls=>{
      const rows=_buildSummaryRows(cls);
      if(!rows.length)return;
      totalStu+=rows.length;
      files.push({name:`${cls}_彙整成績.csv`, content:_rowsToCsvString(rows)});
    });
    if(!files.length){showToast('所有班級皆無資料','err');return;}

    const zipBlob=_buildZip(files);
    const url=URL.createObjectURL(zipBlob);
    const a=document.createElement('a');
    a.href=url;a.download='全部班級_彙整成績.zip';a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1500);
    closeOverlay('export-summary-modal');
    showToast(`已下載 ${files.length} 個班級、共 ${totalStu} 位學生的彙整成績`,'ok');
    return;
  }

  // ── 模式 2：全部班級合併成單一 CSV ──
  if(classF==='__all_one__'){
    const rows=_buildSummaryRows('');
    if(!rows.length){showToast('無學生資料','err');return;}
    exportCSV(rows,'全部班級_彙整成績');
    closeOverlay('export-summary-modal');
    showToast(`已下載 ${rows.length} 位學生的彙整成績`,'ok');
    return;
  }

  // ── 模式 3：單一班級 ──
  const rows=_buildSummaryRows(classF);
  if(!rows.length){showToast('該班級無學生資料','err');return;}
  exportCSV(rows,classF+'_彙整成績');
  closeOverlay('export-summary-modal');
  showToast(`已下載 ${rows.length} 位學生的彙整成績`,'ok');
}
window.doExportSummary=doExportSummary;

// ════════════════════════════════════════════════
// ★ 純 JS ZIP 編碼器（STORE 模式，無壓縮）
//   單檔系統不引入 JSZip；CSV 內容小，無壓縮也只多幾 KB
// ════════════════════════════════════════════════
function _buildZip(files){
  // CRC-32 表（一次建好即可）
  if(!_buildZip._crcTable){
    const t=new Uint32Array(256);
    for(let i=0;i<256;i++){
      let c=i;
      for(let k=0;k<8;k++)c=(c&1)?(0xEDB88320^(c>>>1)):(c>>>1);
      t[i]=c>>>0;
    }
    _buildZip._crcTable=t;
  }
  const crcTable=_buildZip._crcTable;
  function crc32(bytes){
    let c=0xFFFFFFFF;
    for(let i=0;i<bytes.length;i++)c=(crcTable[(c^bytes[i])&0xFF]^(c>>>8))>>>0;
    return (c^0xFFFFFFFF)>>>0;
  }

  // 把字串轉 UTF-8 bytes（檔名與內容皆用）
  const enc=new TextEncoder();
  const localChunks=[];
  const centralChunks=[];
  let offset=0;

  files.forEach(f=>{
    const nameBytes=enc.encode(f.name);
    const contentBytes=enc.encode(f.content);
    const crc=crc32(contentBytes);
    const size=contentBytes.length;

    // ── Local file header ──
    const lh=new Uint8Array(30+nameBytes.length);
    const dv=new DataView(lh.buffer);
    dv.setUint32(0,0x04034b50,true);   // signature
    dv.setUint16(4,20,true);            // version needed
    dv.setUint16(6,0x0800,true);        // general purpose bit flag (UTF-8 filename)
    dv.setUint16(8,0,true);             // compression method (0 = STORE)
    dv.setUint16(10,0,true);            // mod time
    dv.setUint16(12,0,true);            // mod date
    dv.setUint32(14,crc,true);          // crc-32
    dv.setUint32(18,size,true);         // compressed size
    dv.setUint32(22,size,true);         // uncompressed size
    dv.setUint16(26,nameBytes.length,true); // filename length
    dv.setUint16(28,0,true);            // extra field length
    lh.set(nameBytes,30);
    localChunks.push(lh,contentBytes);

    // ── Central directory header ──
    const ch=new Uint8Array(46+nameBytes.length);
    const cv=new DataView(ch.buffer);
    cv.setUint32(0,0x02014b50,true);
    cv.setUint16(4,20,true);            // version made by
    cv.setUint16(6,20,true);            // version needed
    cv.setUint16(8,0x0800,true);        // general purpose flag
    cv.setUint16(10,0,true);            // compression
    cv.setUint16(12,0,true);
    cv.setUint16(14,0,true);
    cv.setUint32(16,crc,true);
    cv.setUint32(20,size,true);
    cv.setUint32(24,size,true);
    cv.setUint16(28,nameBytes.length,true);
    cv.setUint16(30,0,true);            // extra field length
    cv.setUint16(32,0,true);            // file comment length
    cv.setUint16(34,0,true);            // disk number start
    cv.setUint16(36,0,true);            // internal attrs
    cv.setUint32(38,0,true);            // external attrs
    cv.setUint32(42,offset,true);       // relative offset of local header
    ch.set(nameBytes,46);
    centralChunks.push(ch);

    offset+=lh.length+contentBytes.length;
  });

  // ── End of central directory record ──
  const centralSize=centralChunks.reduce((s,c)=>s+c.length,0);
  const eocd=new Uint8Array(22);
  const ev=new DataView(eocd.buffer);
  ev.setUint32(0,0x06054b50,true);
  ev.setUint16(4,0,true);               // disk number
  ev.setUint16(6,0,true);               // disk where central starts
  ev.setUint16(8,files.length,true);    // entries on this disk
  ev.setUint16(10,files.length,true);   // total entries
  ev.setUint32(12,centralSize,true);    // central directory size
  ev.setUint32(16,offset,true);         // central directory offset
  ev.setUint16(20,0,true);              // comment length

  return new Blob([...localChunks,...centralChunks,eocd],{type:'application/zip'});
}

// ════════════════════════════════════════════════
// DISQ - ADD INDIVIDUAL
// ════════════════════════════════════════════════
let _adimSelectedSid=null,_adimSelectedType=null;
function openAddDisqIndividual(){
  _adimSelectedSid=null;_adimSelectedType=null;
  document.getElementById('adim-search').value='';
  document.getElementById('adim-results').innerHTML='';
  document.getElementById('adim-selected').style.display='none';
  document.getElementById('adim-reason-area').style.display='none';
  document.getElementById('adim-note-area').style.display='none';
  document.getElementById('adim-reason').value='';
  document.getElementById('adim-note').value='';
  document.getElementById('adim-err').textContent='';
  openOverlay('add-disq-individual-modal');
  setTimeout(()=>document.getElementById('adim-search').focus(),200);
}
window.openAddDisqIndividual=openAddDisqIndividual;

function adimSearch(){
  const q=(document.getElementById('adim-search').value||'').trim();
  const res=document.getElementById('adim-results');
  if(!q){res.innerHTML='';return;}
  const found=students().filter(s=>s.name.includes(q)||s.account.includes(q));
  if(!found.length){res.innerHTML='<div style="padding:12px;font-family:\'DM Mono\',monospace;font-size:11px;color:var(--muted)">查無學生</div>';return;}
  res.innerHTML=found.slice(0,15).map(s=>{
    const types=[];
    if(s.major)types.push({key:'major',label:'主修·'+iname(s.major)});
    if(s.minor)types.push({key:'minor',label:'副修·'+iname(s.minor)});
    if(s.elective)types.push({key:'elective',label:'選修·'+iname(s.elective)});
    return types.map(t=>`
      <div onclick="adimSelect('${s.id}','${t.key}','${s.name}','${t.label}')"
        style="padding:10px 14px;cursor:pointer;border-bottom:1px solid var(--cream);transition:background .15s"
        onmouseover="this.style.background='var(--gold-bg)'" onmouseout="this.style.background=''">
        <strong>${s.name}</strong>
        <span style="font-family:\'DM Mono\',monospace;font-size:9px;color:var(--muted);margin-left:6px">${s.class}·座${s.seat}·${s.account}</span>
        <span style="font-family:\'DM Mono\',monospace;font-size:9px;margin-left:8px;color:var(--steel)">${t.label}</span>
      </div>`).join('');
  }).join('');
}
window.adimSearch=adimSearch;

function adimSelect(sid,type,name,label){
  _adimSelectedSid=sid;_adimSelectedType=type;
  document.getElementById('adim-selected').style.display='block';
  document.getElementById('adim-selected').innerHTML=`<strong>${name}</strong> <span style="color:var(--muted);font-size:12px">${label}</span> <span style="color:var(--sage);font-size:12px">✓ 已選擇</span>`;
  document.getElementById('adim-results').innerHTML='';
  document.getElementById('adim-reason-area').style.display='block';
  document.getElementById('adim-note-area').style.display='block';
}
window.adimSelect=adimSelect;

function saveDisqIndividual(){
  if(!_adimSelectedSid||!_adimSelectedType){document.getElementById('adim-err').textContent='請先選擇學生';return;}
  const reason=document.getElementById('adim-reason').value.trim();
  if(!reason){document.getElementById('adim-err').textContent='請填寫扣考原因';return;}
  const note=document.getElementById('adim-note').value.trim();
  const entryKey=_adimSelectedSid+'_'+_adimSelectedType;
  DB.disqualified[entryKey]={reason,note};
  fbSet('disqualified',entryKey,{reason,note});
  closeOverlay('add-disq-individual-modal');
  renderDisqList();renderSchedule();
  showToast('已設定扣考 ✓','warn');
}
window.saveDisqIndividual=saveDisqIndividual;

// ════════════════════════════════════════════════
// ★ 需求4：發佈 / 收回成績
// ════════════════════════════════════════════════
function _updatePublishBarUI(){
  const isPublished=!!(DB.config.resultsPublished);
  const statusEl=document.getElementById('results-publish-status');
  const timeEl=document.getElementById('results-publish-time');
  const pubBtn=document.getElementById('publish-results-btn');
  const unpubBtn=document.getElementById('unpublish-results-btn');
  if(statusEl)statusEl.textContent=isPublished?'✅ 已發佈':'⚑ 尚未發佈';
  if(statusEl)statusEl.style.color=isPublished?'var(--sage)':'var(--rust)';
  if(timeEl)timeEl.textContent=isPublished&&DB.config.resultsPublishedAt?('發佈時間：'+new Date(DB.config.resultsPublishedAt).toLocaleString('zh-TW',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})):'';
  if(pubBtn)pubBtn.style.display=isPublished?'none':'inline-flex';
  if(unpubBtn)unpubBtn.style.display=isPublished?'inline-flex':'none';
}
window._updatePublishBarUI=_updatePublishBarUI;

async function publishResults(){
  if(!requireRole('admin'))return;
  if(!confirm('確定要發佈成績？學生及教師將可看到完整術科成績（含扣分及評語）。'))return;
  DB.config.resultsPublished=true;
  DB.config.resultsPublishedAt=new Date().toISOString();
  DB.config.studentAccess['live-results']=true;
  DB.config.teacherAccess['live-results']=true;
  fbSaveConfig();
  fbSet('resultsPublish','main',{published:true,publishedAt:DB.config.resultsPublishedAt});
  // ★ 自動推送 snapshot：學生/教師下次登入會看到最新成績
  await publishSnapshot('scores');
  await publishSnapshot('comments');
  _updatePublishBarUI();
  buildNav();renderAll();
  showToast('成績已發佈並推送給學生/教師 ✓','ok');
}
window.publishResults=publishResults;

// ★ 管理員手動推送 snapshot 更新（讓學生/教師下次登入看到最新資料）
async function adminPublishSnapshot(dataset){
  if(!requireRole('admin'))return;
  const labels={scores:'成績總表',comments:'評語',schedule:'考試順序',examRules:'考試規則'};
  const label=labels[dataset]||dataset;
  if(!confirm(`確定要推送「${label}」最新版給學生/教師？\n\n下次他們登入時會自動看到最新內容。`))return;
  showToast('正在推送...','sync');
  const ok=await publishSnapshot(dataset);
  if(ok){
    showToast(`「${label}」已推送 ✓ 學生/教師下次登入即可看到最新內容`,'ok');
  } else {
    showToast('推送失敗，請檢查網路','err');
  }
}
window.adminPublishSnapshot=adminPublishSnapshot;

function unpublishResults(){
  if(!requireRole('admin'))return;
  if(!confirm('確定要收回成績發佈？學生及教師將無法查看成績總表。'))return;
  DB.config.resultsPublished=false;
  DB.config.resultsPublishedAt=null;
  DB.config.studentAccess['live-results']=false;
  DB.config.teacherAccess['live-results']=false;
  fbSaveConfig();
  fbSet('resultsPublish','main',{published:false,publishedAt:null});
  _updatePublishBarUI();
  buildNav();renderAll(); // ★ Bug10
  showToast('成績已收回，學生及教師無法查看','warn');
}
window.unpublishResults=unpublishResults;

// ════════════════════════════════════════════════
// ★ 需求4 & Bug8：現場評分成績總表（學生 & 教師唯讀）
//   含扣分及原因、各考場前三名、所有評審評語
// ════════════════════════════════════════════════
function renderLiveResults(){
  // ★ 直接呼叫通用渲染函數，與管理員後台「成績總表」介面一致
  //   學生/教師強制隱藏評審真實姓名（showRealNames:false）
  return _renderResultsTable({
    bodyId:'lr-body',
    roomFilterId:'lr-room',
    classFilterId:'lr-class',
    allowRoles:['student','teacher','admin'],
    showRealNames:false,  // 永遠隱藏真實姓名
    showExportBtn:false,  // 學生/教師不能匯出
  });
}
window.renderLiveResults=renderLiveResults;

// ════════════════════════════════════════════════
// 教師查看自己學生的期末評審評語（不顯示分數）
// ════════════════════════════════════════════════
function renderTeaJuryComments(){
  const el=document.getElementById('tjc-body');if(!el)return;
  if(ST.role!=='teacher'&&ST.role!=='admin'){el.innerHTML='';return;}

  // 取得此教師的學生清單
  const myStus=getMyStudents();
  if(!myStus.length){
    el.innerHTML='<div class="card" style="text-align:center;padding:32px"><div style="font-size:32px;margin-bottom:10px">👥</div><div style="font-family:\'DM Mono\',monospace;font-size:12px;color:var(--muted)">尚未有指導學生，請聯絡管理員設定</div></div>';
    return;
  }

  // 取得各評審一致排序（同 renderLiveResults 邏輯）
  if(DB._jurorOrderCache)DB._jurorOrderCache={};
  const _getRoomJurorIds=(rId)=>{
    if(!DB._jurorOrderCache)DB._jurorOrderCache={};
    if(!DB._jurorOrderCache[rId]){
      // ★ 問題1：只列出「實際有評分內容」的評審，過濾幽靈
      const validIds=new Set();
      const fieldList=(typeof getRoomFields==='function'?getRoomFields(rId):[{id:'scale'},{id:'assigned'},{id:'free'}]).map(f=>f.id);
      Object.values(DB.juryScores[rId]||{}).forEach(ed=>{
        Object.entries(ed||{}).forEach(([k,data])=>{
          if(k.startsWith('_'))return;
          if(!data||typeof data!=='object')return;
          // ★ 必須「有實際分數或評語」才納入（光有姓名不算，因為刪除分數後姓名可能殘留）
          // ★ 條件：有姓名 OR 有實際分數 OR 有評語 才算有效評審
          //   有姓名但沒分數的：可能是剛登入未打分的評審，仍需顯示在欄位（顯示「未評」）
          //   光是 null 或無姓名無分數的幽靈才會被過濾
          const SYS_KEYS=new Set(['comment','absent']);
          const hasName=data._jurorName&&String(data._jurorName).trim();
          const hasScore=Object.keys(data).some(fk=>{
            if(fk.startsWith('_')||SYS_KEYS.has(fk))return false;
            const v=data[fk];
            return v!==undefined&&v!==''&&v!==null&&v!=='*';
          });
          const hasComment=data.comment&&String(data.comment).trim();
          if(hasName||hasScore||hasComment)validIds.add(k);
        });
      });
      DB._jurorOrderCache[rId]=[...validIds].sort();
    }
    return DB._jurorOrderCache[rId];
  };

  // 從快照找每位學生的 entry（可能有 major/minor/elective 多筆）
  const snap=DB.savedScheduleSnapshot||{};
  let html='';
  // ★ 全部展開／收合工具列
  html+=`<div style="display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap">
    <button class="btn btn-s btn-sm" onclick="document.querySelectorAll('[id^=tjc_]:not([id$=_arr])').forEach(function(c){c.style.display='block';});document.querySelectorAll('[id$=_arr]').forEach(function(a){a.textContent='▾';})">全部展開</button>
    <button class="btn btn-s btn-sm" onclick="document.querySelectorAll('[id^=tjc_]:not([id$=_arr])').forEach(function(c){c.style.display='none';});document.querySelectorAll('[id$=_arr]').forEach(function(a){a.textContent='▸';})">全部收合</button>
  </div>`;

  myStus.sort((a,b)=>{
    const cc=a.class.localeCompare(b.class);
    return cc!==0?cc:(a.seat||0)-(b.seat||0);
  }).forEach(stu=>{
    // 找出這位學生在所有考場快照中的 entries
    const stuEntries=[];
    Object.entries(snap).forEach(([roomId,entries])=>{
      (entries||[]).forEach(e=>{
        if(e.studentId===stu.id)stuEntries.push({...e,roomId});
      });
    });
    if(!stuEntries.length)return; // 此學生不在排程中

    const entryCards=stuEntries.map(e=>{
      const entryKey=stu.id+'_'+e.type;
      const jurorData=DB.juryScores[e.roomId]?.[entryKey]||{};
      const jurorIds=_getRoomJurorIds(e.roomId);

      // 只取有評語的評審（跳過缺考）
      const comments=jurorIds.map((jid,ji)=>{
        const s=jurorData[jid];
        if(!s||s.absent||!s.comment)return null;
        return {idx:ji+1,text:s.comment};
      }).filter(Boolean);

      if(!comments.length){
        return `<div style="background:var(--cream);border-radius:var(--r);padding:10px 14px;margin-top:6px;display:flex;align-items:center;gap:10px">
          ${typeBadge(e.type)}
          <span style="font-size:13px;color:var(--muted);font-family:'DM Mono',monospace;font-size:11px">${escHtml(iname(stu[e.type]||'')||e.instName||'—')}</span>
          <span style="font-family:'DM Mono',monospace;font-size:9px;color:var(--muted);margin-left:auto">（尚無評語）</span>
        </div>`;
      }

      return `<div style="border:1px solid var(--border);border-left:3px solid var(--gold);border-radius:0 var(--r) var(--r) 0;padding:12px 16px;margin-top:8px">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;flex-wrap:wrap">
          ${typeBadge(e.type)}
          <span style="font-size:13px;color:var(--ink)">${escHtml(iname(stu[e.type]||'')||e.instName||'—')}</span>
          <span style="font-family:'DM Mono',monospace;font-size:9px;color:var(--muted)">${escHtml(e.roomName||'')}</span>
          <span style="font-family:'DM Mono',monospace;font-size:9px;color:var(--muted);margin-left:auto">${comments.length} 位評審評語</span>
        </div>
        ${comments.map(c=>`
          <div style="margin-bottom:${c===comments[comments.length-1]?'0':'10px'};padding-left:10px;border-left:2px solid var(--cream)">
            <div style="font-family:'DM Mono',monospace;font-size:8px;letter-spacing:1px;color:var(--muted);margin-bottom:3px">評審 ${c.idx}</div>
            <div style="font-size:13px;line-height:1.9;color:var(--ink);white-space:pre-wrap">${escHtml(c.text)}</div>
          </div>`).join('')}
      </div>`;
    }).join('');

    if(!entryCards.trim())return;

    // ★ 可收合：點標題列展開/收合該生評語（預設收合，因教師學生多）
    const _tjcId='tjc_'+stu.id;
    // 計算該生總評語數，顯示在收合狀態下供教師快速判斷
    let _totalComments=0;
    stuEntries.forEach(e=>{
      const ek=stu.id+'_'+e.type;
      const jd=DB.juryScores[e.roomId]?.[ek]||{};
      _getRoomJurorIds(e.roomId).forEach(jid=>{
        const s=jd[jid];
        if(s&&!s.absent&&s.comment)_totalComments++;
      });
    });
    html+=`<div class="card" style="margin-bottom:10px;padding:0;overflow:hidden">
      <div onclick="(function(b){var c=document.getElementById('${_tjcId}');var a=document.getElementById('${_tjcId}_arr');if(!c)return;var open=c.style.display!=='none';c.style.display=open?'none':'block';if(a)a.textContent=open?'▸':'▾';})(this)"
           style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:14px 16px;cursor:pointer;user-select:none">
        <span id="${_tjcId}_arr" style="font-size:12px;color:var(--gold);width:14px">▸</span>
        <strong style="font-size:15px">${escHtml(stu.name)}</strong>
        <span style="font-family:'DM Mono',monospace;font-size:9px;color:var(--muted)">${escHtml(stu.class||'')}·座${escHtml(stu.seat||'')}</span>
        <span style="font-family:'DM Mono',monospace;font-size:9px;color:var(--muted)">${escHtml(iname(stu.major)||'')}</span>
        <span style="font-family:'DM Mono',monospace;font-size:9px;color:var(--muted);margin-left:auto">${_totalComments} 則評語</span>
      </div>
      <div id="${_tjcId}" style="display:none;padding:0 16px 14px">
        ${entryCards}
      </div>
    </div>`;
  });

  el.innerHTML=html||`<div class="card" style="text-align:center;padding:32px">
    <div style="font-size:32px;margin-bottom:10px">💬</div>
    <div style="font-family:'DM Mono',monospace;font-size:12px;color:var(--muted)">尚無評語資料（評審尚未填寫，或學生不在任何排程考場中）</div>
  </div>`;
}
window.renderTeaJuryComments=renderTeaJuryComments;
function _buildAdminResultsData(roomIdFilter,classFFilter){
  let allSched=_allPublishedSched(); // ★ 每個考場：有快照用快照、沒有就依排程即時算
  let entries=allSched;
  if(roomIdFilter)entries=entries.filter(e=>e.roomId===roomIdFilter);
  if(classFFilter)entries=entries.filter(e=>e.class===classFFilter);
  return entries;
}
window._buildAdminResultsData=_buildAdminResultsData;

// ════════════════════════════════════════════════
// 管理員：刪除某考場某評審的所有成績
// ════════════════════════════════════════════════
function renderDeleteJurorBar(){
  const bar=document.getElementById('delete-juror-bar');
  if(!bar||ST.role!=='admin')return;
  const roomId=document.getElementById('result-room')?.value||'';
  if(!roomId){bar.style.display='none';return;}

  // 蒐集此考場所有出現過的評審 id 及其名稱
  const jurorMap={};
  Object.entries(DB.juryScores[roomId]||{}).forEach(([entryKey,entryData])=>{
    Object.entries(entryData||{}).forEach(([jid,jData])=>{
      if(jid.startsWith('_'))return;
      if(!jurorMap[jid])jurorMap[jid]={name:jData._jurorName||'',entryCount:0};
      jurorMap[jid].entryCount++;
      if(jData._jurorName&&!jurorMap[jid].name)jurorMap[jid].name=jData._jurorName;
    });
  });

  const jurorIds=Object.keys(jurorMap).sort();
  if(!jurorIds.length){bar.style.display='none';return;}

  const roomName=DB.rooms.find(r=>r.id===roomId)?.name||roomId;
  const jurorBadges=jurorIds.map((jid,ji)=>{
    const info=jurorMap[jid];
    const label=info.name?`評審${ji+1}（${info.name}）`:`評審${ji+1}`;
    const safeLbl=label.replace(/'/g,'').replace(/"/g,'');
    return `<span style="display:inline-flex;align-items:center;gap:6px;background:var(--white);border:1px solid var(--border);border-radius:var(--r);padding:5px 10px;margin:3px">
      <span style="font-family:'DM Mono',monospace;font-size:11px;color:var(--ink)">${label}</span>
      <span style="font-family:'DM Mono',monospace;font-size:9px;color:var(--muted)">${info.entryCount} 筆</span>
      <button class="btn btn-d btn-xs" style="padding:2px 8px;font-size:11px" onclick="deleteJurorFromRoom('${roomId}','${jid}','${safeLbl}')">🗑 刪除此評審所有成績</button>
    </span>`;
  }).join('');

  bar.style.display='block';
  bar.innerHTML=`<div style="background:#fff3f3;border:1px solid #f5c6cb;border-left:4px solid var(--red);border-radius:var(--r);padding:12px 16px">
    <div style="margin-bottom:10px">
      <div style="font-family:'DM Mono',monospace;font-size:10px;font-weight:700;letter-spacing:2px;color:var(--red)">🗑 刪除考場評審成績｜${roomName}</div>
      <div style="font-family:'DM Mono',monospace;font-size:9px;color:var(--muted);margin-top:3px">選擇要刪除的評審 — 將移除該評審對本考場所有學生的評分及評語，刪除後無法還原</div>
    </div>
    <div style="display:flex;flex-wrap:wrap;gap:0">${jurorBadges}</div>
  </div>`;
}
window.renderDeleteJurorBar=renderDeleteJurorBar;

async function deleteJurorFromRoom(roomId,jurorId,jurorLabel){
  if(ST.role!=='admin'){showToast('僅管理員可執行此操作','err');return;}
  const roomName=DB.rooms.find(r=>r.id===roomId)?.name||roomId;
  if(!confirm(`確定要刪除「${roomName}」中「${jurorLabel}」的所有評分資料？\n\n此操作不可還原。`))return;
  if(!confirm(`再次確認：刪除「${jurorLabel}」在「${roomName}」的全部評分及評語？`))return;

  const entries=DB.juryScores[roomId]||{};
  const entryKeys=Object.keys(entries).filter(k=>entries[k]&&entries[k][jurorId]);
  if(!entryKeys.length){showToast('此考場找不到該評審的成績','warn');return;}

  showToast(`正在刪除 ${jurorLabel} 的 ${entryKeys.length} 筆評分...`,'sync');

  for(const entryKey of entryKeys){
    delete DB.juryScores[roomId][entryKey][jurorId];
    const updatedEntry={...DB.juryScores[roomId][entryKey]};
    try{
      // ★ 用 fbSet 整筆更新（移除此評審 key 後重寫），確保 Firebase 同步
      await new Promise((res,rej)=>{
        try{fbSet('juryScores/'+roomId+'/entries',entryKey,updatedEntry);setTimeout(res,60);}
        catch(e){rej(e);}
      });
    }catch(e){console.warn('[deleteJuror] failed:',entryKey,e);}
  }

  // 清除評審排序快取
  if(DB._jurorOrderCache)delete DB._jurorOrderCache[roomId];

  renderResults();
  renderDeleteJurorBar();
  if(typeof renderAdminResults==='function')renderAdminResults();
  showToast(`已刪除 ${jurorLabel} 的 ${entryKeys.length} 筆評分 ✓`,'ok');
}
window.deleteJurorFromRoom=deleteJurorFromRoom;

function renderAdminResults(){
  return _renderResultsTable({
    bodyId:'ar-body',
    roomFilterId:'ar-room',
    classFilterId:'ar-class',
    allowRoles:['admin'],
    showRealNames:_showRealJurorNames,  // 跟管理員的真實姓名 toggle 連動
    showExportBtn:true,
  });
}
window.renderAdminResults=renderAdminResults;

// ★ 通用的成績總表渲染（管理員 + 學生 + 教師共用，差別在 DOM 容器和是否顯示真實姓名）
function _renderResultsTable(opts){
  const {bodyId,roomFilterId,classFilterId,allowRoles,showRealNames,showExportBtn,returnHtml,forceRoomId,forceClassF}=opts;
  const el=returnHtml?null:document.getElementById(bodyId);
  if(!returnHtml&&!el)return;
  if(allowRoles&&!allowRoles.includes(ST.role)){if(el)el.innerHTML='';return returnHtml?'':undefined;}
  const roomId=forceRoomId!==undefined?forceRoomId:(document.getElementById(roomFilterId)?.value||'');
  const classF=forceClassF!==undefined?forceClassF:(document.getElementById(classFilterId)?.value||'');

  const entries=_buildAdminResultsData(roomId,classF);
  if(!entries.length){
    const emptyHtml='<div class="card" style="text-align:center;padding:36px"><div style="font-size:36px;margin-bottom:10px">📭</div><div style="font-family:\'DM Mono\',monospace;font-size:12px;color:var(--muted)">尚無排程資料</div></div>';
    if(returnHtml)return emptyHtml;
    el.innerHTML=emptyHtml;
    return;
  }
  if(DB._jurorOrderCache)DB._jurorOrderCache={};

  // 取得各考場一致評審順序
  const _getRoomJurorIds=(rId)=>{
    if(!DB._jurorOrderCache)DB._jurorOrderCache={};
    if(!DB._jurorOrderCache[rId]){
      // ★ 問題1：只列出「實際有評分內容」的評審，過濾幽靈
      const validIds=new Set();
      const fieldList=(typeof getRoomFields==='function'?getRoomFields(rId):[{id:'scale'},{id:'assigned'},{id:'free'}]).map(f=>f.id);
      Object.values(DB.juryScores[rId]||{}).forEach(ed=>{
        Object.entries(ed||{}).forEach(([k,data])=>{
          if(k.startsWith('_'))return;
          if(!data||typeof data!=='object')return;
          // ★ 必須「有實際分數或評語」才納入（光有姓名不算，因為刪除分數後姓名可能殘留）
          // ★ 條件：有姓名 OR 有實際分數 OR 有評語 才算有效評審
          //   有姓名但沒分數的：可能是剛登入未打分的評審，仍需顯示在欄位（顯示「未評」）
          //   光是 null 或無姓名無分數的幽靈才會被過濾
          const SYS_KEYS=new Set(['comment','absent']);
          const hasName=data._jurorName&&String(data._jurorName).trim();
          const hasScore=Object.keys(data).some(fk=>{
            if(fk.startsWith('_')||SYS_KEYS.has(fk))return false;
            const v=data[fk];
            return v!==undefined&&v!==''&&v!==null&&v!=='*';
          });
          const hasComment=data.comment&&String(data.comment).trim();
          if(hasName||hasScore||hasComment)validIds.add(k);
        });
      });
      DB._jurorOrderCache[rId]=[...validIds].sort();
    }
    return DB._jurorOrderCache[rId];
  };

  // 各考場前三名
  const roomRankMap={};
  const roomGroups={};
  // ★ 各考場「第一名是否從缺」：第一名須達 80 分，未達則第一名從缺
  const FIRST_PLACE_MIN=80;
  const roomFirstVacant={};
  entries.forEach(e=>{
    if(!roomGroups[e.roomId])roomGroups[e.roomId]=[];
    const ek=e.studentId+'_'+e.type;
    const jurorData=DB.juryScores[e.roomId]?.[ek]||{};
    const scoreArr=_safeJurors(jurorData);
    const isAbsent=scoreArr.some(s=>s.absent);
    const result=scoreArr.length&&!isAbsent?calcFinal(scoreArr,e.roomId,e):{finalScore:null};
    const ded=DB.deductions[ek]||{amount:0};
    const final=result.finalScore!==null?Math.max(0,result.finalScore-(ded.amount||0)):null;
    if(final!==null)roomGroups[e.roomId].push({ek,score:final,name:e.name,class:e.class,seat:e.seat,instName:e.instName,type:e.type});
  });
  Object.entries(roomGroups).forEach(([rId,arr])=>{
    arr.sort((a,b)=>b.score-a.score);
    // ★ 第一名須達 80 分；最高分未達標時，第一名從缺，名次往下遞補
    //   （從缺：原第1名→第2名、原第2名→第3名、原第3名落榜無名次）
    roomFirstVacant[rId]=arr.length>0&&arr[0].score<FIRST_PLACE_MIN;
    if(roomFirstVacant[rId]){
      // 遞補：從第 2 名開始發牌，故第 i 名（0-based）對應名次 i+2，只取前兩位
      arr.slice(0,2).forEach((item,i)=>{roomRankMap[rId+'_'+item.ek]=i+2;});
    } else {
      arr.slice(0,3).forEach((item,i)=>{roomRankMap[rId+'_'+item.ek]=i+1;});
    }
  });
  const rankMedal=['🥇','🥈','🥉'];

  const roomsToShow=roomId?DB.rooms.filter(r=>r.id===roomId):DB.rooms;
  let html='';

  roomsToShow.forEach(room=>{
    const roomEntries=entries.filter(e=>e.roomId===room.id)
      .slice().sort((a,b)=>(a.order||0)-(b.order||0));
    if(!roomEntries.length)return;

    const roomFields=getRoomFields(room.id);
    const jurorIds=_getRoomJurorIds(room.id);
    const jurorCount=jurorIds.length;
    const fieldColspan=jurorCount+1;

    const thBase='padding:5px 6px;font-family:\'DM Mono\',monospace;font-size:8px;letter-spacing:1px;font-weight:500;white-space:nowrap;border:1px solid rgba(255,255,255,.15);text-align:center';
    const thLeft='padding:5px 6px;font-family:\'DM Mono\',monospace;font-size:8px;letter-spacing:1px;font-weight:500;white-space:nowrap;border:1px solid rgba(255,255,255,.15);text-align:left';

    let row1='';
    row1+=`<th rowspan="2" class="st-seq" style="${thBase};min-width:32px">序</th>`;
    row1+=`<th rowspan="2" class="st-name" style="${thLeft};min-width:100px">姓名</th>`;
    row1+=`<th rowspan="2" style="${thBase};min-width:50px">班別</th>`;
    row1+=`<th rowspan="2" style="${thBase};min-width:36px">座號</th>`;
    row1+=`<th rowspan="2" style="${thLeft};min-width:80px">專長樂器</th>`;
    roomFields.forEach(f=>{
      row1+=`<th colspan="${fieldColspan}" style="${thBase};background:rgba(181,137,42,.18)">${f.label}</th>`;
    });
    row1+=`<th rowspan="2" style="${thBase}">扣分</th>`;
    row1+=`<th rowspan="2" style="${thBase};background:rgba(181,137,42,.25)">總平均</th>`;
    row1+=`<th rowspan="2" style="${thBase};min-width:100px">違規事宜</th>`;
    row1+=`<th rowspan="2" style="${thBase};min-width:36px">排名</th>`;
    // 管理員額外欄：各評審姓名（真實）
    if(showRealNames&&jurorIds.length){
      row1+=`<th colspan="${jurorIds.length}" style="${thBase};background:rgba(39,174,96,.2)">評審（真實姓名）</th>`;
    }

    let row2='';
    roomFields.forEach(()=>{
      for(let j=0;j<jurorCount;j++){row2+=`<th style="${thBase};opacity:.8">評審${j+1}</th>`;}
      row2+=`<th style="${thBase};background:rgba(181,137,42,.2)">平均</th>`;
    });
    if(showRealNames&&jurorIds.length){
      jurorIds.forEach((_,j)=>{row2+=`<th style="${thBase};background:rgba(39,174,96,.15)">J${j+1}</th>`;});
    }

    let rows='';
    roomEntries.forEach((e,ei)=>{
      const ek=e.studentId+'_'+e.type;
      const jurorData=DB.juryScores[e.roomId]?.[ek]||{};
      const scoreArr=_safeJurors(jurorData);
      const isAbsent=scoreArr.some(s=>s.absent);
      const isDQ=!!DB.disqualified?.[ek];
      const absentLabel=isDQ?'扣考':'缺考';
      const result=scoreArr.length?calcFinal(scoreArr,e.roomId,e):{finalScore:null,fS:null,fA:null,fF:null,fieldAvgs:{}};
      const ded=DB.deductions[ek]||{amount:0,reason:''};
      const finalWithDed=result.finalScore!==null?Math.max(0,result.finalScore-(ded.amount||0)):null;
      const rank=roomRankMap[room.id+'_'+ek];
      const rowBg=(ei%2===0)?'background:var(--white)':'background:var(--cream)';

      const tdBase=`padding:5px 7px;border:1px solid var(--border);font-size:12px;text-align:center;${rowBg}`;
      const tdLeft=`padding:5px 7px;border:1px solid var(--border);font-size:12px;${rowBg}`;
      const tdNum=`${tdBase};font-family:'DM Mono',monospace;font-size:11px`;

      let scoresCells='';
      roomFields.forEach(f=>{
        // ★ 取得此欄被刪頭刪尾的分數列表（用於畫橫線標示）
        const removedScores=result.detail?.[f.id]?.removed||[];
        // 為了正確處理重複分數，用「次數」追蹤已標記過幾個
        const removedCount={};
        removedScores.forEach(v=>{removedCount[v]=(removedCount[v]||0)+1;});

        jurorIds.forEach(jid=>{
          const s=jurorData[jid];
          const v=s?(s.absent?absentLabel:(s[f.id]!==undefined&&s[f.id]!=='*'?parseFloat(s[f.id]).toFixed(1):'—')):'—';
          const color=(v!=='—'&&v!=='缺考'&&v!=='扣考'&&parseFloat(v)<60)?'color:var(--red)':'';
          // ★ 判斷此分數是否被刪頭刪尾
          let trimMark='';
          if(v!=='—'&&v!=='缺考'&&v!=='扣考'){
            const numV=parseFloat(s[f.id]);
            if(removedCount[numV]>0){
              trimMark='text-decoration:line-through;text-decoration-thickness:2px;text-decoration-color:var(--rust);opacity:.55';
              removedCount[numV]--;  // 標記掉這次出現的，避免下一個重複分數又被標
            }
          }
          scoresCells+=`<td style="${tdNum};${color};${trimMark}" title="${trimMark?'此分數已被刪頭/刪尾排除，不計入平均':''}">${v}</td>`;
        });
        const avg=result.fieldAvgs?.[f.id]??null;
        const avgDisp=isAbsent?(isDQ?'扣考':'0'):(avg!==null?avg.toFixed(2):'—');
        const avgColor=avg!==null&&avg<60?'color:var(--red)':'';
        scoresCells+=`<td style="${tdNum};font-weight:700;background:rgba(181,137,42,.08);${avgColor}">${avgDisp}</td>`;
      });

      const dedAmt=ded.amount?('-'+ded.amount):'';
      const finalDisp=isAbsent?(isDQ?'扣考':'0'):(finalWithDed!==null?finalWithDed.toFixed(2):'—');
      const finalColor=finalWithDed!==null&&finalWithDed<60?'color:var(--red);font-weight:700':'font-weight:700;color:var(--gold)';
      const violation=isDQ?('扣考'+(DB.disqualified[ek]?.reason?'：'+DB.disqualified[ek].reason:'')):(ded.reason||(isAbsent?'缺考':''));
      const rankDisp=rank?rankMedal[rank-1]:'';

      // 管理員額外：評審真實姓名欄
      let jurorNameCells='';
      if(showRealNames&&jurorIds.length){
        jurorIds.forEach(jid=>{
          const name=(DB.juryScores[e.roomId]?.[ek]?.[jid]?._jurorName)||'—';
          jurorNameCells+=`<td style="${tdLeft};font-size:10px;background:rgba(39,174,96,.07)">${escHtml(name)}</td>`;
        });
      }

      rows+=`<tr>
        <td class="st-seq" style="${tdNum}">${String(e.order||ei+1).padStart(2,'0')}</td>
        <td class="st-name" style="${tdLeft};font-weight:600">${escHtml(e.name)}</td>
        <td style="${tdBase}">${escHtml(e.class||'—')}</td>
        <td style="${tdBase}">${escHtml(e.seat||'—')}</td>
        <td style="${tdLeft}">${escHtml(typeName(e.type))} ${escHtml(e.instName)}</td>
        ${scoresCells}
        <td style="${tdNum};color:var(--rust)">${dedAmt}</td>
        <td style="${tdNum};${finalColor}">${finalDisp}</td>
        <td style="${tdLeft};font-size:11px;color:var(--rust)">${escHtml(violation)}</td>
        <td style="${tdBase};font-size:16px">${rankDisp}</td>
        ${jurorNameCells}
      </tr>`;
    });

    // 前三名摘要（第一名從缺時遞補：前兩名得 🥈🥉，原第三名落榜）
    const _firstVacant=roomFirstVacant[room.id];
    const _winners=(roomGroups[room.id]||[]).slice(0,_firstVacant?2:3);
    // 從缺時 medalOffset=1（從 🥈 開始），否則 0（從 🥇 開始）
    const _medalOffset=_firstVacant?1:0;
    const top3Html=_winners.map((item,i)=>`
      <span style="display:inline-flex;align-items:center;gap:6px;padding:5px 14px;background:var(--white);border:1px solid var(--border);border-radius:20px;margin:3px 3px 3px 0">
        <span style="font-size:16px">${rankMedal[i+_medalOffset]}</span>
        <strong style="font-size:13px">${escHtml(item.name)}</strong>
        <span style="font-family:'DM Mono',monospace;font-size:9px;color:var(--muted)">${escHtml(item.class)}·座${escHtml(item.seat)}</span>
        <span style="font-family:'DM Mono',monospace;font-size:9px;color:var(--steel)">${escHtml(typeName(item.type))} ${escHtml(item.instName)}</span>
        <span style="font-family:Cormorant Garamond,serif;font-size:16px;color:var(--gold);font-weight:600">${item.score.toFixed(2)}</span>
      </span>`).join('');

    html+=`
    <div style="margin-bottom:32px">
      <div style="background:var(--ink);color:var(--gold);padding:12px 18px;border-radius:var(--r) var(--r) 0 0;display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        <span style="font-family:Cormorant Garamond,serif;font-size:22px;font-weight:300">${room.name}</span>
        ${room.location?`<span style="font-family:'DM Mono',monospace;font-size:9px;opacity:.6">📍 ${room.location}</span>`:''}
        <span style="font-family:'DM Mono',monospace;font-size:9px;opacity:.5;margin-left:auto">${roomEntries.length} 位出場・${jurorCount} 位評審</span>
        ${showExportBtn?`<button class="btn btn-b btn-xs" onclick="exportAdminResultsCSV(false,'${room.id}')">↓ 匯出此考場</button>`:''}
      </div>
      <div class="score-table-wrap">
        <table class="score-tbl">
          <thead>
            <tr>${row1}</tr>
            <tr>${row2}</tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div style="border:1px solid var(--border);border-top:2px solid var(--gold);border-radius:0 0 var(--r) var(--r);padding:10px 14px;background:var(--cream);display:flex;align-items:center;gap:6px;flex-wrap:wrap">
        <span style="font-family:'DM Mono',monospace;font-size:8px;letter-spacing:2px;color:var(--gold);font-weight:700;flex-shrink:0">本考場名次</span>
        ${_winners.length?top3Html:'<span style="font-family:\'DM Mono\',monospace;font-size:10px;color:var(--muted)">尚無評分資料</span>'}
      </div>
      ${_firstVacant?`<div style="border:1px solid var(--border);border-top:none;border-radius:0 0 var(--r) var(--r);padding:8px 14px;background:var(--white);font-family:'DM Mono',monospace;font-size:10px;color:var(--rust);font-weight:700;letter-spacing:1px">⚠ 未達八十分，第一名從缺</div>`:''}
    </div>`;
  });

  const finalHtml=html||'<p style="color:var(--muted);font-family:\'DM Mono\',monospace;font-size:12px;padding:14px">無符合資料</p>';
  if(returnHtml)return finalHtml;
  el.innerHTML=finalHtml;
}
window.renderAdminResults=renderAdminResults;

// ★ 匯出成績總表 PDF：版面與網站「各考場成績總表」相同，可單一考場或全部考場
//   作法：以相同 HTML + CSS 開新視窗，呼叫瀏覽器列印（可選「另存為 PDF」），離線可用、版面一致
function exportAdminResultsPDF(allRooms){
  if(!requireRole('admin'))return;
  const curRoomId=document.getElementById('ar-room')?.value||'';
  const curClassF=document.getElementById('ar-class')?.value||'';
  const targetRoomId=allRooms?'':curRoomId; // 全部=空字串
  const bodyHtml=_renderResultsTable({
    allowRoles:['admin'],
    showRealNames:_showRealJurorNames,
    showExportBtn:false,            // PDF 不放匯出按鈕
    returnHtml:true,
    forceRoomId:targetRoomId,
    forceClassF:allRooms?'':curClassF,
  });
  const title=allRooms?'各考場成績總表（全部）':('成績總表 — '+(DB.rooms.find(r=>r.id===curRoomId)?.name||'目前考場'));
  _openResultsPrintWindow(title, bodyHtml);
}
window.exportAdminResultsPDF=exportAdminResultsPDF;

// 取出目前頁面的 :root CSS 變數，組成列印用樣式（確保 PDF 配色與網站一致）
function _collectRootVars(){
  const names=['--ink','--paper','--cream','--gold','--gold-l','--gold-bg','--rust','--sage','--steel','--muted','--border','--white','--shadow','--r','--red','--green','--blue','--orange'];
  const cs=getComputedStyle(document.documentElement);
  return names.map(n=>`${n}:${cs.getPropertyValue(n).trim()}`).join(';');
}

function _openResultsPrintWindow(title, bodyHtml){
  const rootVars=_collectRootVars();
  const win=window.open('','_print','width=1200,height=800');
  if(!win){showToast('瀏覽器封鎖了彈出視窗，請允許後再試','err');return;}
  // 列印用樣式：移除網站的 sticky/捲動限制，讓表格完整展開分頁列印
  const doc=`<!DOCTYPE html><html lang="zh-Hant"><head><meta charset="utf-8"><title>${title}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Noto+Serif+TC:wght@300;400;500;600;700&family=DM+Mono:ital,wght@0,300;0,400;0,500;1,300&family=Cormorant+Garamond:ital,wght@0,300;0,400;0,600;1,300;1,400&display=swap" rel="stylesheet">
  <style>
    :root{${rootVars}}
    *{box-sizing:border-box}
    body{margin:0;padding:18px 16px;font-family:'Noto Serif TC',serif;color:var(--ink);background:#fff}
    h1.print-title{font-family:'Cormorant Garamond','Noto Serif TC',serif;font-size:22px;font-weight:600;margin:0 0 4px}
    .print-sub{font-family:monospace;font-size:10px;color:var(--muted);margin-bottom:16px}
    .score-table-wrap{overflow:visible !important;max-height:none !important;border:1px solid var(--border);border-top:none}
    .score-tbl{border-collapse:collapse;width:100%;table-layout:auto}
    .score-tbl thead th{position:static !important;background:var(--ink) !important;color:var(--paper) !important;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    .score-tbl .st-seq,.score-tbl .st-name,.score-tbl tbody tr td.st-seq,.score-tbl tbody tr td.st-name{position:static !important;background:inherit}
    .score-tbl thead .st-seq,.score-tbl thead .st-name{background:var(--ink) !important}
    table,tr,td,th{ -webkit-print-color-adjust:exact;print-color-adjust:exact }
    /* 每個考場區塊儘量不要被分頁切斷 */
    .score-table-wrap{page-break-inside:auto}
    tr{page-break-inside:avoid}
    thead{display:table-header-group}
    @page{size:A4 landscape;margin:10mm}
    @media print{ .no-print{display:none} }
    .print-toolbar{position:fixed;top:8px;right:12px;display:flex;gap:8px;z-index:99}
    .print-toolbar button{font-family:'Noto Serif TC',serif;font-size:13px;padding:8px 16px;border:1px solid var(--gold);background:var(--gold);color:#fff;border-radius:4px;cursor:pointer}
    .print-toolbar button.sec{background:#fff;color:var(--ink);border-color:var(--border)}
  </style></head>
  <body>
    <div class="print-toolbar no-print">
      <button onclick="window.print()">🖨 列印／存成 PDF</button>
      <button class="sec" onclick="window.close()">關閉</button>
    </div>
    <h1 class="print-title">${title}</h1>
    <div class="print-sub">${new Date().toLocaleString('zh-TW')}　音樂術科評量系統</div>
    ${bodyHtml}
  </body></html>`;
  win.document.open();
  win.document.write(doc);
  win.document.close();
  // 等內容渲染後自動跳出列印對話框
  win.focus();
  setTimeout(()=>{ try{ win.print(); }catch(e){} }, 600);
}

function exportAdminResultsCSV(allRooms,forceRoomId){
  if(ST.role!=='admin')return;
  const roomId=forceRoomId||(allRooms?'':(document.getElementById('ar-room')?.value||''));
  const classF=allRooms?'':(document.getElementById('ar-class')?.value||'');
  const entries=_buildAdminResultsData(roomId,classF);
  if(!entries.length){showToast('無資料可匯出','err');return;}
  const rows=[]; // ★ 修正：原本漏宣告，匯出成績總表 CSV 會直接出錯

  if(DB._jurorOrderCache)DB._jurorOrderCache={};
  const _getRoomJurorIds=(rId)=>{
    if(!DB._jurorOrderCache)DB._jurorOrderCache={};
    if(!DB._jurorOrderCache[rId]){
      // ★ 問題1：只列出「實際有評分內容」的評審，過濾幽靈
      const validIds=new Set();
      const fieldList=(typeof getRoomFields==='function'?getRoomFields(rId):[{id:'scale'},{id:'assigned'},{id:'free'}]).map(f=>f.id);
      Object.values(DB.juryScores[rId]||{}).forEach(ed=>{
        Object.entries(ed||{}).forEach(([k,data])=>{
          if(k.startsWith('_'))return;
          if(!data||typeof data!=='object')return;
          // ★ 必須「有實際分數或評語」才納入（光有姓名不算，因為刪除分數後姓名可能殘留）
          // ★ 條件：有姓名 OR 有實際分數 OR 有評語 才算有效評審
          //   有姓名但沒分數的：可能是剛登入未打分的評審，仍需顯示在欄位（顯示「未評」）
          //   光是 null 或無姓名無分數的幽靈才會被過濾
          const SYS_KEYS=new Set(['comment','absent']);
          const hasName=data._jurorName&&String(data._jurorName).trim();
          const hasScore=Object.keys(data).some(fk=>{
            if(fk.startsWith('_')||SYS_KEYS.has(fk))return false;
            const v=data[fk];
            return v!==undefined&&v!==''&&v!==null&&v!=='*';
          });
          const hasComment=data.comment&&String(data.comment).trim();
          if(hasName||hasScore||hasComment)validIds.add(k);
        });
      });
      DB._jurorOrderCache[rId]=[...validIds].sort();
    }
    return DB._jurorOrderCache[rId];
  };

  // 前三名
  const roomRankMap={};
  const roomGroups={};
  entries.forEach(e=>{
    if(!roomGroups[e.roomId])roomGroups[e.roomId]=[];
    const ek=e.studentId+'_'+e.type;
    const jd=DB.juryScores[e.roomId]?.[ek]||{};
    const sa=Object.values(jd);
    const isAbsent=sa.some(s=>s.absent);
    const r=sa.length&&!isAbsent?calcFinal(sa,e.roomId,e):{finalScore:null};
    const ded=DB.deductions[ek]||{amount:0};
    const fin=r.finalScore!==null?Math.max(0,r.finalScore-(ded.amount||0)):null;
    if(fin!==null)roomGroups[e.roomId].push({ek,score:fin});
  });
  // ★ 第一名須達 80 分；最高分未達標時，第一名從缺，名次往下遞補
  const FIRST_PLACE_MIN=80;
  const roomFirstVacant={};
  Object.entries(roomGroups).forEach(([rId,arr])=>{
    arr.sort((a,b)=>b.score-a.score);
    roomFirstVacant[rId]=arr.length>0&&arr[0].score<FIRST_PLACE_MIN;
    if(roomFirstVacant[rId]){
      arr.slice(0,2).forEach((item,i)=>{roomRankMap[rId+'_'+item.ek]=i+2;});
    } else {
      arr.slice(0,3).forEach((item,i)=>{roomRankMap[rId+'_'+item.ek]=i+1;});
    }
  });
  entries.slice().sort((a,b)=>(a.order||0)-(b.order||0)).forEach((e,i)=>{
    const ek=e.studentId+'_'+e.type;
    const rId=e.roomId;
    const jd=DB.juryScores[rId]?.[ek]||{};
    const jurorIds=_getRoomJurorIds(rId);
    const sa=Object.values(jd);
    const isAbsent=sa.some(s=>s.absent);
    const result=sa.length?calcFinal(sa,rId,e):{finalScore:null,fS:null,fA:null,fF:null,fieldAvgs:{}};
    const ded=DB.deductions[ek]||{amount:0,reason:''};
    const finalWithDed=result.finalScore!==null?Math.max(0,result.finalScore-(ded.amount||0)):null;
    const rank=roomRankMap[rId+'_'+ek];
    const rankLabel={1:'第一名',2:'第二名',3:'第三名'}[rank]||'';
    const roomFields=getRoomFields(rId);

    const row={'序':String(e.order||i+1).padStart(2,'0'),'考場':e.roomName,'班別':e.class,'座號':e.seat,'姓名':e.name,'修別':typeName(e.type),'樂器':e.instName};
    // 各科目各評審
    roomFields.forEach(f=>{
      // ★ 取得此欄被刪頭刪尾的分數列表（CSV 標示「85.0(削)」）
      const removedScores=result.detail?.[f.id]?.removed||[];
      const removedCount={};
      removedScores.forEach(v=>{removedCount[v]=(removedCount[v]||0)+1;});

      jurorIds.forEach((jid,ji)=>{
        const s=jd[jid];
        let v='';
        if(s){
          if(s.absent){v=0;}
          else if(s[f.id]!==undefined&&s[f.id]!=='*'){
            const numV=parseFloat(s[f.id]);
            // ★ 標示被刪頭刪尾的分數
            if(removedCount[numV]>0){
              v=numV.toFixed(1)+'(削)';
              removedCount[numV]--;
            } else {
              v=numV;
            }
          }
        }
        row[`${f.label}_評審${ji+1}`]=v;
      });
      const avg=result.fieldAvgs?.[f.id]??null;
      row[`${f.label}_平均`]=isAbsent?0:(avg!==null?avg.toFixed(2):'');
    });
    row['扣分']=ded.amount||0;
    row['扣分原因']=ded.reason||'';
    row['總平均']=isAbsent?0:(finalWithDed!==null?finalWithDed.toFixed(2):'');
    row['排名']=rankLabel;
    rows.push(row);
  });

  const fname=(classF?classF+'_':'')+(roomId?(DB.rooms.find(r=>r.id===roomId)?.name||'')+'_':'全考場_')+'成績總表';
  exportCSV(rows,fname);
  showToast('已匯出 CSV ✓','ok');
}
window.exportAdminResultsCSV=exportAdminResultsCSV;
// ★ 共用：格式化考場日期時間顯示
function _fmtRoomDatetime(room){
  const weekdays=['日','一','二','三','四','五','六'];
  const fmt=(iso)=>{
    if(!iso)return null;
    const d=new Date(iso);
    if(isNaN(d))return null;
    const wk=weekdays[d.getDay()];
    const mo=String(d.getMonth()+1).padStart(2,'0');
    const da=String(d.getDate()).padStart(2,'0');
    const hr=String(d.getHours()).padStart(2,'0');
    const mn=String(d.getMinutes()).padStart(2,'0');
    return d.getFullYear()+'／'+mo+'／'+da+'（'+wk+'）'+hr+':'+mn;
  };
  const s=fmt(room.dateStart);
  const e=fmt(room.dateEnd);
  if(s&&e)return '📅 '+s+' ～ '+e;
  if(s)return '📅 '+s;
  return null;
}

function renderTeaSchedulePage(){
  const msgDiv=document.getElementById('tea-schedule-access-msg');
  const contentDiv=document.getElementById('tea-schedule-content');
  if(!msgDiv||!contentDiv)return;
  const hasAccess=DB.config.teacherAccess['tea-schedule']!==false;
  if(!hasAccess){
    msgDiv.style.display='block';contentDiv.style.display='none';
    const txt=document.getElementById('tea-schedule-msg-text');
    const msg=DB.config.teacherScheduleClosedMsg||DB.config.pages['schedule']?.announce||'考試排程尚未開放查看，請等候管理員公告。';
    if(txt)txt.textContent=msg;
    return;
  }
  msgDiv.style.display='none';contentDiv.style.display='block';
  const btnContainer=document.getElementById('tea-schedule-room-btns');
  if(btnContainer){
    btnContainer.innerHTML='<button class="btn btn-p btn-sm" onclick="teaSchSelectRoom(\'\',this)">全部考場</button>'+
      DB.rooms.map(r=>`<button class="btn btn-s btn-sm" onclick="teaSchSelectRoom('${r.id}',this)">${r.name}</button>`).join('');
  }
  teaSchSelectRoom('',null);
}
window.renderTeaSchedulePage=renderTeaSchedulePage;

let _teaSchActiveRoom='';
function teaSchSelectRoom(roomId,btn){
  _teaSchActiveRoom=roomId;
  // highlight button
  const bc=document.getElementById('tea-schedule-room-btns');
  if(bc){bc.querySelectorAll('button').forEach(b=>{b.className='btn btn-s btn-sm';});if(btn){btn.className='btn btn-p btn-sm';} else {const first=bc.querySelector('button');if(first)first.className='btn btn-p btn-sm';}}
  // 顯示考場時間資訊
  const _infoDiv=document.getElementById('tea-schedule-room-info');
  const _infoText=document.getElementById('tea-schedule-room-info-text');
  if(_infoDiv&&_infoText){
    const _snap2=DB.savedScheduleSnapshot||{};
    const _hasSnap2=Object.values(_snap2).some(arr=>arr&&arr.length>0);
    if(roomId){
      const _r=DB.rooms.find(r=>r.id===roomId);
      if(_r){
        const dt=_fmtRoomDatetime(_r);
        const loc=_r.location?'📍 '+_r.location:'';
        const lines=[dt,loc].filter(Boolean);
        if(lines.length){_infoText.innerHTML='<strong>'+escHtml(_r.name)+'</strong>　'+lines.map(l=>escHtml(l)).join('　');_infoDiv.style.display='block';}
        else{_infoDiv.style.display='none';}
      } else {_infoDiv.style.display='none';}
    } else {
      const _activeRooms=DB.rooms.filter(r=>_publishedRoomEntries(r.id).length>0);
      const lines=_activeRooms.map(r=>{const dt=_fmtRoomDatetime(r);return dt?('<strong>'+escHtml(r.name)+'</strong>　'+escHtml(dt)+(r.location?'　📍 '+escHtml(r.location):'')):'';}).filter(Boolean);
      if(lines.length){_infoText.innerHTML=lines.join('<br>');_infoDiv.style.display='block';}
      else{_infoDiv.style.display='none';}
    }
  }

  const tbody=document.getElementById('tea-sched-tbody');if(!tbody)return;

  // ★ Bug2 修正：優先使用已存檔的排程快照，讓各考場篩選正確反映管理員設定的排程
  const snap=DB.savedScheduleSnapshot||{};
  let entries=[];
  // ★ 每個考場：有快照用快照；沒有快照就依「考試排程」即時計算（順序與內容同排程）
  if(roomId){
    const room=DB.rooms.find(r=>r.id===roomId);
    entries=_publishedRoomEntries(roomId).sort((a,b)=>(a.order||0)-(b.order||0));
    entries.forEach((e,i)=>{e._roomName=e.roomName||room?.name||roomId;e._roomLoc=e.roomLocation||room?.location||'';e._displayOrder=e.order||i+1;});
  } else {
    DB.rooms.forEach(r=>{
      _publishedRoomEntries(r.id).sort((a,b)=>(a.order||0)-(b.order||0)).forEach(e=>{
        entries.push({...e,_roomName:e.roomName||r.name,_roomLoc:e.roomLocation||r.location||'',_displayOrder:e.order||0});
      });
    });
    Object.keys(snap).forEach(rid=>{
      if(DB.rooms.find(r=>r.id===rid))return;
      (snap[rid]||[]).forEach(e=>{entries.push({...e,_roomName:e.roomName||rid,_roomLoc:e.roomLocation||'',_displayOrder:e.order||0});});
    });
  }

  tbody.innerHTML=entries.map(e=>{
    const {ac,at,fc,ft}=_getEntryRep(e);
    return `<tr>
    <td style="font-family:'DM Mono',monospace;color:var(--ink);font-weight:600">${e._displayOrder}</td>
    <td style="color:var(--ink)">${escHtml(e._roomName)}</td>
    <td style="color:var(--ink);font-family:'DM Mono',monospace;font-size:11px">${escHtml(e._roomLoc||'—')}</td>
    <td style="color:var(--ink)">${escHtml(e.class)}</td>
    <td style="color:var(--ink);font-weight:600">${escHtml(e.name)}${_dqBadgeHtml(e.studentId,e.type)}</td>
    <td style="color:var(--ink)">${escHtml(e.instName)}</td>
    <td>${typeBadge(e.type)}</td>
    <td style="font-size:12px;color:var(--ink)">${_pieceCellHtml(ac,at)||'—'}</td>
    <td style="font-size:12px;color:var(--ink)">${_freeCellHtml(e,fc,ft)}</td>
  </tr>`;}).join('')||'<tr><td colspan="9" style="text-align:center;color:var(--muted);padding:20px;font-family:\'DM Mono\',monospace;font-size:12px">查無資料（請確認管理員已存檔排程）</td></tr>';
}
window.teaSchSelectRoom=teaSchSelectRoom;

// ════════════════════════════════════════════════
// STATS
// ════════════════════════════════════════════════
function updateStats(){
  const stus=students();const done=stus.filter(s=>s.repDone).length;
  document.getElementById('stat-s').textContent=stus.length;
  document.getElementById('stat-r').textContent=done;
  document.getElementById('stat-t').textContent=teachers().length;
  // ★ 每次更新統計時同步更新連動警告
  if(ST.role==='admin'){_renderAdminLinkageWarnings();renderAdminInstChangeNotices();}
}

// ════════════════════════════════════════════════
// ★ 需求1：學生樂器異動通知渲染
// ════════════════════════════════════════════════
function renderAdminInstChangeNotices(){
  const panel=document.getElementById('admin-inst-change-panel');
  if(!panel)return;
  const noticeEntries=Object.entries(DB.repInstChanges||{}).filter(([k,n])=>!n.read).sort((a,b)=>String(b[1].at).localeCompare(String(a[1].at)));
  const notices=noticeEntries.map(([k,n])=>({...n,_key:k}));
  const _iaN=_iaPendingCount();
  _iaUpdateTabBadge();
  const iaHtml=_iaN?`<div style="background:#e8f4fd;border:1px solid var(--steel);border-left:4px solid var(--steel);border-radius:var(--r);padding:12px 16px;margin-bottom:12px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
    <div style="font-size:13px"><strong>🎻 有 ${_iaN} 筆學生新增修別（樂器）待審核</strong><span style="color:var(--muted);font-size:12px">　同意後才會列入名單與考程</span></div>
    <button class="btn btn-p btn-xs" onclick="swAdminTab('approvals',document.getElementById('admin-tab-approvals'))">前往審核</button></div>`:'';
  if(ST.role==='admin'&&!window._taBackfilled&&DB.users.some(u=>u.role==='teacher')){window._taBackfilled=true;try{_taBackfill();}catch(e){console.warn(e);}}
  const _jcN=_jcPendingCount();
  const jcHtml=_jcN?`<div style="background:#fdecea;border:1px solid var(--rust);border-left:4px solid var(--rust);border-radius:var(--r);padding:12px 16px;margin-bottom:12px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
    <div style="font-size:13px"><strong>✎ 有 ${_jcN} 筆老師修改了期末考評分報名</strong><span style="color:var(--muted);font-size:12px">　請核對並調整考場安排</span></div>
    <button class="btn btn-d btn-xs" onclick="swAdminTab('approvals',document.getElementById('admin-tab-approvals'))">前往查看</button></div>`:'';
  const _taN=_taPendingCount();
  const taHtml=_taN?`<div style="background:#fff8e6;border:1px solid var(--gold);border-left:4px solid var(--gold);border-radius:var(--r);padding:12px 16px;margin-bottom:12px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
    <div style="font-size:13px"><strong>👩‍🏫 有 ${_taN} 筆老師自行新增學生名單</strong><span style="color:var(--muted);font-size:12px">　可能是指導名單漏設，請確認並補進正式名單</span></div>
    <button class="btn btn-p btn-xs" onclick="swAdminTab('approvals',document.getElementById('admin-tab-approvals'))">前往處理</button></div>`:'';
  if(!notices.length){panel.innerHTML=jcHtml+taHtml+iaHtml;return;}
  panel.innerHTML=jcHtml+taHtml+iaHtml+`<div style="background:#fff3cd;border:1px solid #ffc107;border-left:4px solid var(--gold);border-radius:var(--r);padding:14px 16px;margin-bottom:16px">
    <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:10px">
      <div style="font-family:'DM Mono',monospace;font-size:10px;letter-spacing:2px;color:#856404;font-weight:700">⚠ 學生樂器異動通知（填報不符／嘗試修改刪除，共 ${notices.length} 筆）</div>
      <button class="btn btn-s btn-xs" onclick="markAllInstChangesRead()">全部標為已讀</button>
    </div>
    ${notices.map(n=>`
      <div style="background:#fff;border:1px solid #ffc107;border-radius:var(--r);padding:10px 12px;margin-bottom:6px;display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap">
        <div>
          <strong>${n.studentName}</strong>
          <span style="font-family:'DM Mono',monospace;font-size:9px;color:var(--muted);margin-left:6px">${n.class||''}·座${n.seat||''}</span>
          <span style="font-family:'DM Mono',monospace;font-size:8px;color:var(--muted);margin-left:6px">${new Date(n.at).toLocaleString('zh-TW',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})}</span>
          <div style="margin-top:5px">
            ${(n.changes||[]).map(c=>`
              <div style="font-size:12px;margin-bottom:2px">
                <span style="font-family:'DM Mono',monospace;font-size:8px;color:var(--steel);background:var(--cream);padding:1px 6px;border-radius:10px;margin-right:4px">${c.label}</span>
                <span style="color:var(--rust)">原設定：${c.from}</span>
                <span style="margin:0 4px;color:var(--muted)">→</span>
                <span style="color:${c.attempt?'var(--rust)':'var(--sage)'};font-weight:600">${c.attempt?'學生嘗試：':'學生填報：'}${c.to}${c.attempt?'（系統已阻擋，未更動）':''}</span>
              </div>`).join('')}
          </div>
        </div>
        <button class="btn btn-s btn-xs" onclick="markInstChangeRead('${n._key}')">已讀</button>
      </div>`).join('')}
  </div>`;
}
window.renderAdminInstChangeNotices=renderAdminInstChangeNotices;

function markInstChangeRead(studentId){
  // 找對應的 key
  // 參數可以是通知的 key（新）或學生 ID（舊）
  const key=DB.repInstChanges&&DB.repInstChanges[studentId]?studentId:Object.keys(DB.repInstChanges||{}).find(k=>DB.repInstChanges[k].studentId===studentId);
  if(!key)return;
  DB.repInstChanges[key].read=true;
  fbSet('repInstChanges',key,{...DB.repInstChanges[key],read:true});
  renderAdminInstChangeNotices();
}
window.markInstChangeRead=markInstChangeRead;

function markAllInstChangesRead(){
  Object.keys(DB.repInstChanges||{}).forEach(key=>{
    if(!DB.repInstChanges[key].read){
      DB.repInstChanges[key].read=true;
      fbSet('repInstChanges',key,{...DB.repInstChanges[key],read:true});
    }
  });
  renderAdminInstChangeNotices();
  showToast('已全部標為已讀 ✓','ok');
}
window.markAllInstChangesRead=markAllInstChangesRead;

// ════════════════════════════════════════════════
// ★ 管理員連動診斷系統：主動偵測資料異常並警告
// ════════════════════════════════════════════════
function _renderAdminLinkageWarnings(){
  // 找或建立警告面板（掛在管理後台頁面頂部）
  let panel=document.getElementById('admin-linkage-warn-panel');
  if(!panel){
    const adminPg=document.getElementById('pg-admin');
    if(!adminPg)return;
    panel=document.createElement('div');
    panel.id='admin-linkage-warn-panel';
    panel.style.cssText='margin-bottom:16px';
    // 插在 pg-admin 的第一個子元素前
    adminPg.insertBefore(panel,adminPg.firstChild);
  }

  const warnings=[];
  const stus=students();
  const allClasses=DB.classes;
  const allInsts=DB.instruments.items;
  const allCats=DB.instruments.categories;

  // ① 學生班級不在班級列表中
  const badClass=stus.filter(s=>s.class&&!allClasses.includes(s.class));
  if(badClass.length){
    warnings.push({lvl:'err',msg:`⚠️ 有 ${badClass.length} 名學生的班級（${[...new Set(badClass.map(s=>s.class))].join('、')}）不在班級列表中，可能導致排程/篩選異常`,list:badClass.map(s=>s.name).slice(0,5)});
  }

  // ② 學生樂器 ID 不在樂器列表中
  const badInst=[];
  stus.forEach(s=>{
    ['major','minor','elective'].forEach(t=>{
      if(s[t]&&!allInsts.find(i=>i.id===s[t])){
        badInst.push({name:s.name,type:t,instId:s[t]});
      }
    });
  });
  if(badInst.length){
    warnings.push({lvl:'err',msg:`⚠️ 有 ${badInst.length} 筆學生樂器 ID 已失效（樂器可能已被刪除），將影響排程出場`,list:badInst.map(x=>`${x.name}(${x.type})`).slice(0,5)});
  }

  // ③ 樂器沒有對應大項（cat 失效）
  const badCatInst=allInsts.filter(i=>i.cat&&!allCats.find(c=>c.id===i.cat));
  if(badCatInst.length){
    warnings.push({lvl:'warn',msg:`⚠️ 有 ${badCatInst.length} 個樂器的大項類別已失效：${badCatInst.map(i=>i.name).join('、')}`,list:[]});
  }

  // ④ 考場沒有分配到任何學生
  if(DB.rooms.length>1){
    DB.rooms.forEach(room=>{
      const hasStu=stus.some(s=>{
        const rc=room.catMap||room.allowedCats||[];
        if(!rc.length)return true; // 無限制
        return ['major','minor','elective'].some(t=>{
          if(!s[t])return false;
          const inst=allInsts.find(i=>i.id===s[t]);
          return inst&&rc.includes(inst.cat);
        });
      });
      if(!hasStu&&room.allowedCats?.length){
        warnings.push({lvl:'info',msg:`ℹ️ 考場「${room.name}」目前無任何符合條件的學生（請確認樂器大項設定）`,list:[]});
      }
    });
  }

  // ⑤ 有學生已填曲目但樂器失效
  const repDoneNoInst=stus.filter(s=>s.repDone&&['major','minor','elective'].some(t=>s[t]&&!allInsts.find(i=>i.id===s[t])));
  if(repDoneNoInst.length){
    warnings.push({lvl:'err',msg:`⚠️ ${repDoneNoInst.length} 名學生已完成曲目填寫，但其樂器資料失效，成績與排程可能錯誤`,list:repDoneNoInst.map(s=>s.name).slice(0,5)});
  }

  // ⑥ 手動加入名單中有學生已不存在於系統
  const missingExtra=SCH_STATE.extraEntries.filter(ex=>!DB.users.find(u=>u.id===ex.studentId));
  if(missingExtra.length){
    warnings.push({lvl:'err',msg:`⚠️ 排程中有 ${missingExtra.length} 筆手動加入的學生已不存在（帳號可能已刪除），建議重新產生排程`,list:[]});
  }

  // 渲染
  if(!warnings.length){
    panel.innerHTML='';
    return;
  }

  panel.innerHTML=`<div style="margin-bottom:12px">
    <div style="font-family:DM Mono,monospace;font-size:9px;letter-spacing:2px;color:var(--rust);text-transform:uppercase;margin-bottom:8px;display:flex;align-items:center;gap:6px">
      <span>⚑</span> 系統連動警告（${warnings.length} 項）
      <button onclick="this.closest('#admin-linkage-warn-panel').querySelectorAll('.warn-item').forEach(e=>e.style.display=e.style.display==='none'?'':'none')" style="margin-left:auto;font-family:DM Mono,monospace;font-size:8px;padding:2px 8px;border:1px solid var(--rust);background:none;border-radius:3px;cursor:pointer;color:var(--rust)">展開/收合</button>
    </div>
    ${warnings.map(w=>`
      <div class="warn-item" style="display:flex;align-items:flex-start;gap:8px;padding:8px 12px;margin-bottom:6px;border-radius:3px;border-left:3px solid ${w.lvl==='err'?'var(--rust)':w.lvl==='warn'?'var(--orange)':'var(--steel)'};background:${w.lvl==='err'?'#fff5f5':w.lvl==='warn'?'#fffbf0':'#f0f5ff'}">
        <div style="flex:1;font-family:DM Mono,monospace;font-size:10px;color:var(--ink);line-height:1.7">
          ${w.msg}
          ${w.list.length?`<span style="color:var(--muted)">（${w.list.join('、')}${w.list.length>=5?' …等':''}）</span>`:''}
        </div>
      </div>`).join('')}
  </div>`;
}

// ════════════════════════════════════════════════
// DRAG & DROP
// ════════════════════════════════════════════════
function setupDrag(el,container){
  el.addEventListener('dragstart',e=>{el.classList.add('dragging');e.dataTransfer.effectAllowed='move';});
  el.addEventListener('dragend',()=>{
    el.classList.remove('dragging');
    // ★ 修正：拖曳結束後，記錄當前 DOM 順序到 SCH_STATE.manualOrder
    _saveManualOrder(container);
  });
  el.addEventListener('dragover',e=>{e.preventDefault();const after=getDragAfter(container,e.clientY);const dr=container.querySelector('.dragging');if(after)container.insertBefore(dr,after);else container.appendChild(dr);renumberItems(container);});
}
// ★ 新增：把當前畫面上的順序記錄到 SCH_STATE.manualOrder（陣列：[entryKey1, entryKey2, ...]）
function _saveManualOrder(container){
  if(!container)return;
  if(typeof SCH_STATE==='undefined'||!SCH_STATE)return;
  const items=[...container.querySelectorAll('.exam-item')];
  if(!items.length)return;
  const order=[];
  items.forEach(item=>{
    // 從按鈕的 onclick 解析 studentId 和 type
    const removeBtn=item.querySelector('button[onclick^="schRemoveEntry"]');
    if(removeBtn){
      const m=removeBtn.getAttribute('onclick').match(/schRemoveEntry\('([^']+)'\)/);
      if(m)order.push(m[1]); // entryKey = studentId_type
    }
  });
  SCH_STATE.manualOrder=order;
  if(_SCH_ROOM_STATES[SCH_STATE.roomId]){
    _SCH_ROOM_STATES[SCH_STATE.roomId].manualOrder=order;
  }
  _schAutoPersist(); // ★ 手動排序也自動存設定
  console.log('[schedule] 已記錄手動排序',order.length,'筆，記得按「儲存排程」才會生效');
}
function getDragAfter(container,y){
  return [...container.querySelectorAll('.exam-item:not(.dragging)')].reduce((cl,el)=>{
    const box=el.getBoundingClientRect();const offset=y-box.top-box.height/2;
    return offset<0&&offset>cl.offset?{offset,element:el}:cl;
  },{offset:Number.NEGATIVE_INFINITY}).element;
}
function renumberItems(container){container.querySelectorAll('.ei-num').forEach((el,i)=>el.textContent=String(i+1).padStart(2,'0'));}

// ════════════════════════════════════════════════
// NUMPAD
// ════════════════════════════════════════════════
function openNP(targetId,label,callback){
  // ★ 修正 #FE2：防止重複開啟
  const overlay=document.getElementById('np-overlay');
  if(overlay?.classList.contains('on'))return;
  ST.npTarget=targetId;
  ST.npVal=document.getElementById(targetId)?.value||'';
  ST.npCallback=callback;
  document.getElementById('np-lbl').textContent=label;
  document.getElementById('np-disp').textContent=ST.npVal||'—';
  overlay?.classList.add('on');
}
function npBg(e){if(e.target===document.getElementById('np-overlay'))document.getElementById('np-overlay').classList.remove('on');}
function npKey(k){if(k==='.'&&ST.npVal.includes('.'))return;if(ST.npVal.length>=5)return;ST.npVal+=k;document.getElementById('np-disp').textContent=ST.npVal;}
function npDel(){ST.npVal=ST.npVal.slice(0,-1);document.getElementById('np-disp').textContent=ST.npVal||'—';}
function npConfirm(){
  if(ST.npVal==='*'){
    // ★ #6 星號表示此項不評，儲存為字串 '*'
    const inp=document.getElementById(ST.npTarget);if(inp){inp.value='*';inp.style.color='var(--orange)';}
    if(ST.npCallback)ST.npCallback('*');
  } else {
    const val=parseFloat(ST.npVal);
    // ★ 硬上限：所有分數一律不得超過 95 分（直接擋下，不進審核）
    const HARD_CAP=DB.config.hardCap||95;
    if(!isNaN(val)&&val>HARD_CAP){
      showToast('分數不得超過 '+HARD_CAP+' 分，請重新輸入','err');
      ST.npVal='';
      document.getElementById('np-disp').textContent='—';
      return;
    }
    if(!isNaN(val)&&val>=0&&val<=HARD_CAP){
      // ★ 先寫入分數（立刻生效）
      const inp=document.getElementById(ST.npTarget);if(inp){inp.value=val;inp.style.color='';}
      if(ST.npCallback)ST.npCallback(val);
      // ★ 現場評分超過該生年級分數上限：背景送審 + 請評審填理由（暫以上限計分）
      const isJuryCell=typeof ST.npTarget==='string'&&ST.npTarget.startsWith('js-');
      if(isJuryCell && ST.role!=='admin'){
        const m=ST.npTarget.match(/^js-(.+)-(\d+)$/);
        if(m){
          const field=m[1];
          const i=parseInt(m[2]);
          const roomId=ST.juryRoom?.id||(ST._adminJuryRoomId||DB.rooms[0]?.id||'');
          const entries=getJuryEntries();
          const e=entries[i];
          const cap=_scoreCapForEntry(e);
          if(e&&roomId&&val>cap){
            const entryKey=e.studentId+'_'+e.type;
            const jurorId=ST.juryId||ST.user?.id||'admin';
            const pendingId='jury_'+roomId+'_'+entryKey+'_'+jurorId+'_'+field;
            const existing=DB.pendingApprovals?.[pendingId];
            // 已有相同分數的待審紀錄 → 跳過避免重複打擾
            if(!(existing && existing.status==='pending' && existing.score===val)){
              // 關閉 numpad 後再開理由視窗
              document.getElementById('np-overlay').classList.remove('on');ST.npVal='';
              openHighScoreReasonModal({
                kind:'jury',
                score:val,
                cap:cap,
                roomId:roomId,
                entryKey:entryKey,
                jurorId:jurorId,
                field:field,
                entryIndex:i,
                pendingId:pendingId,
                targetId:ST.npTarget,
              });
              return;
            }
          }
        }
      }
    }
  }
  document.getElementById('np-overlay').classList.remove('on');ST.npVal='';
}
// ★ #6 評審可直接在分數格輸入 * 表示此項不評
function npStar(){
  ST.npVal='*';
  document.getElementById('np-disp').textContent='*';
}
window.npStar=npStar;


// ════════════════════════════════════════════════
// HIGH SCORE APPROVAL — 90分以上需審核
// ════════════════════════════════════════════════
// 暫存待送出的審核資料（reason modal 確認後送出）
let _hsReasonCtx=null;
// ★ 理由 modal 關閉後要執行的後續動作（例如：跳下一位、結束 wizard）
let _hsAfterReason=null;

// ★ 在 juryScores 上標記「此欄分數待審，暫以上限計分」並寫回 Firebase
function _markJuryPendingCap(roomId,entryKey,jurorId,field,cap){
  if(!DB.juryScores[roomId])DB.juryScores[roomId]={};
  if(!DB.juryScores[roomId][entryKey])DB.juryScores[roomId][entryKey]={};
  if(!DB.juryScores[roomId][entryKey][jurorId])DB.juryScores[roomId][entryKey][jurorId]={};
  // ★ 確保 _jurorName 存在，避免被自動清理視為無姓名記錄
  if(!DB.juryScores[roomId][entryKey][jurorId]._jurorName){
    const _jn=ST.juryName||ST.user?.name||'';
    if(_jn)DB.juryScores[roomId][entryKey][jurorId]._jurorName=_jn;
  }
  DB.juryScores[roomId][entryKey][jurorId][field+'_pendingCap']=cap;
  const patch={};patch[jurorId]={...DB.juryScores[roomId][entryKey][jurorId]};
  if(window._FB)window._FB._set('juryScores/'+roomId+'/entries/'+entryKey,patch);
}
window._markJuryPendingCap=_markJuryPendingCap;

// 開啟理由輸入彈窗
function openHighScoreReasonModal(ctx){
  _hsReasonCtx=ctx;
  // 顯示分數與情境
  const lblScore=document.getElementById('hs-reason-score');
  const lblTitle=document.getElementById('hs-reason-title');
  const lblTarget=document.getElementById('hs-reason-target');
  if(lblScore)lblScore.textContent=ctx.score;
  if(lblTitle)lblTitle.textContent=ctx.kind==='teacher'?'平時評量分數達 90 分（含）以上':'現場評分超過年級評分上限';
  const capEl=document.getElementById('hs-reason-cap');
  if(capEl)capEl.textContent=(ctx.cap!=null?ctx.cap:'');
  const descEl=document.getElementById('hs-reason-desc');
  if(descEl){
    if(ctx.kind==='teacher'){
      descEl.innerHTML='您給予的分數達 90 分（含）以上（分數已儲存）。<br>依本系統規定，達 90 分（含）以上的分數需向管理員<strong>提供具體理由說明</strong>，請於下方填寫您給予此分數的理由：<br><span style="color:var(--rust);font-size:12px">※ 此理由只給管理員審核，<strong>不是學生的評語</strong>；學生評語請在「評語」欄另外填寫（會自動儲存）。</span>';
    } else {
      descEl.innerHTML='您給予的分數超過該生年級的評分上限（分數已暫存）。<br>依本系統規定，超過上限的分數需向管理員<strong>提供具體理由說明</strong>並經審核通過，否則此項將暫以 <strong>'+(ctx.cap!=null?ctx.cap:'')+'</strong> 分（該年級上限）計分，請於下方填寫您給予此分數的理由：';
    }
  }
  // 描述對象（學生姓名）
  let targetTxt='';
  if(ctx.kind==='teacher'){
    const s=DB.users.find(u=>u.id===ctx.sid);
    if(s)targetTxt=`學生：${s.name}（${s.class}·座${s.seat}）／${typeName(ctx.scoreType)}`;
  } else {
    const entries=getJuryEntries();
    const e=entries[ctx.entryIndex];
    if(e)targetTxt=`學生：${e.name}（${e.class}·座${e.seat}）／${typeName(e.type)} — 欄位：${ctx.field}`;
  }
  if(lblTarget)lblTarget.textContent=targetTxt;
  document.getElementById('hs-reason-text').value='';
  document.getElementById('hs-reason-err').textContent='';
  openOverlay('hs-reason-modal');
  setTimeout(()=>{document.getElementById('hs-reason-text')?.focus();},100);
}
window.openHighScoreReasonModal=openHighScoreReasonModal;

// 取消理由輸入（不填理由，但分數已生效 — 仍登記一筆待審紀錄）
function closeHighScoreReasonModal(){
  // ★ 若有 ctx 但教師選擇不填，仍登記一筆「未填理由」的待審紀錄
  //   讓管理員能看到並做事後審核
  if(_hsReasonCtx){
    const ctx=_hsReasonCtx;
    // 只在尚無此紀錄時才登記（避免覆寫已有理由）
    const exist=DB.pendingApprovals?.[ctx.pendingId];
    if(!(exist && exist.status==='pending' && exist.score===ctx.score)){
      const submittedBy=ST.user?.id||ST.juryId||'unknown';
      const submittedByName=ST.user?.name||ST.juryName||'未知';
      const record={
        kind:ctx.kind,
        score:ctx.score,
        reason:'（未填寫理由）',
        status:'pending',
        submittedBy:submittedBy,
        submittedByName:submittedByName,
        submittedAt:new Date().toISOString(),
        reviewedAt:null,
        reviewedBy:null,
      };
      if(ctx.kind==='teacher'){
        record.sid=ctx.sid;
        record.scoreType=ctx.scoreType;
        record.comment=ctx.comment||'';
      } else {
        record.roomId=ctx.roomId;
        record.entryKey=ctx.entryKey;
        record.jurorId=ctx.jurorId;
        record.field=ctx.field;
        record.cap=ctx.cap;
      }
      DB.pendingApprovals[ctx.pendingId]=record;
      fbSet('pendingApprovals',ctx.pendingId,record);
      if(ctx.kind==='jury')_markJuryPendingCap(ctx.roomId,ctx.entryKey,ctx.jurorId,ctx.field,ctx.cap);
    }
  }
  closeOverlay('hs-reason-modal');
  _hsReasonCtx=null;
  // ★ 執行後續動作（跳下一位 / 結束 wizard）
  if(typeof _hsAfterReason==='function'){
    const fn=_hsAfterReason;
    _hsAfterReason=null;
    setTimeout(fn,50);
  }
}
window.closeHighScoreReasonModal=closeHighScoreReasonModal;

// 確認送出審核
function submitHighScoreReason(){
  if(!_hsReasonCtx){closeOverlay('hs-reason-modal');return;}
  const reason=document.getElementById('hs-reason-text').value.trim();
  if(reason.length<5){
    document.getElementById('hs-reason-err').textContent='請填寫至少 5 個字的具體理由';
    return;
  }
  const ctx=_hsReasonCtx;
  const submittedBy=ST.user?.id||ST.juryId||'unknown';
  const submittedByName=ST.user?.name||ST.juryName||'未知';
  const now=new Date().toISOString();
  const record={
    kind:ctx.kind,
    score:ctx.score,
    reason:reason,
    status:'pending',
    submittedBy:submittedBy,
    submittedByName:submittedByName,
    submittedAt:now,
    reviewedAt:null,
    reviewedBy:null,
  };
  if(ctx.kind==='teacher'){
    record.sid=ctx.sid;
    record.scoreType=ctx.scoreType;
    record.comment=ctx.comment||'';
  } else {
    record.roomId=ctx.roomId;
    record.entryKey=ctx.entryKey;
    record.jurorId=ctx.jurorId;
    record.field=ctx.field;
    record.cap=ctx.cap;
  }
  DB.pendingApprovals[ctx.pendingId]=record;
  fbSet('pendingApprovals',ctx.pendingId,record);
  if(ctx.kind==='jury')_markJuryPendingCap(ctx.roomId,ctx.entryKey,ctx.jurorId,ctx.field,ctx.cap);
  closeOverlay('hs-reason-modal');
  _hsReasonCtx=null;
  // ★ 分數已暫存，平均計算將暫以上限計分，待管理員審核
  showToast('已送出，待管理員審核期間將暫以上限計分 ✓','ok');
  // ★ 執行後續動作（例如跳下一位學生、結束 wizard）
  if(typeof _hsAfterReason==='function'){
    const fn=_hsAfterReason;
    _hsAfterReason=null;
    setTimeout(fn,50); // 讓 modal 先收乾淨再執行後續
  }
}
window.submitHighScoreReason=submitHighScoreReason;

// 管理員：核准（同意此分數 — 分數已生效，僅標記狀態）
function approvePendingScore(pendingId){
  const rec=DB.pendingApprovals?.[pendingId];
  if(!rec){showToast('找不到審核紀錄','err');return;}
  if(rec.status!=='pending'){showToast('此紀錄已處理','warn');return;}
  rec.status='approved';
  rec.reviewedAt=new Date().toISOString();
  rec.reviewedBy=ST.user?.id||'admin';
  rec.reviewedByName=ST.user?.name||'管理員';
  fbSet('pendingApprovals',pendingId,rec);
  // ★ 分數已在打分當下寫入，這裡只標記為已同意
  //   但為安全起見，若實際分數已被改動（例如被本人重打），則同步回原核准分數
  if(rec.kind==='teacher'){
    const cur=DB.teacherComments[rec.sid]?.[rec.scoreType]?.score;
    if(cur!==rec.score){
      if(!DB.teacherComments[rec.sid])DB.teacherComments[rec.sid]={};
      {const old=DB.teacherComments[rec.sid][rec.scoreType]||{};
       DB.teacherComments[rec.sid][rec.scoreType]={...old,score:rec.score,comment:old.comment||rec.comment||''};}
      fbSet('teacherComments',rec.sid,{...DB.teacherComments[rec.sid]});
      const s=DB.users.find(u=>u.id===rec.sid);
      if(s){
        s.teaDone=_teaStuDone(s);
        fbSet('users',s.id,{teaDone:s.teaDone});
      }
    }
  } else if(rec.kind==='jury'){
    if(!DB.juryScores[rec.roomId])DB.juryScores[rec.roomId]={};
    if(!DB.juryScores[rec.roomId][rec.entryKey])DB.juryScores[rec.roomId][rec.entryKey]={};
    if(!DB.juryScores[rec.roomId][rec.entryKey][rec.jurorId])DB.juryScores[rec.roomId][rec.entryKey][rec.jurorId]={};
    const s=DB.juryScores[rec.roomId][rec.entryKey][rec.jurorId];
    s[rec.field]=rec.score;
    delete s[rec.field+'_skip'];
    // ★ 審核通過：解除「暫以上限計分」，恢復評審原始分數
    delete s[rec.field+'_pendingCap'];
    s._localUpdatedAt=Date.now();
    const patch={};patch[rec.jurorId]={...s};
    if(window._FB)window._FB._set('juryScores/'+rec.roomId+'/entries/'+rec.entryKey,patch);
  }
  showToast('已同意，採用評審原始分數 ✓','ok');
  renderPendingApprovalsPage();
}
window.approvePendingScore=approvePendingScore;

// 管理員：拒絕（不同意，給 89 分上限）
function rejectPendingScore(pendingId){
  const rec=DB.pendingApprovals?.[pendingId];
  if(!rec){showToast('找不到審核紀錄','err');return;}
  if(rec.status!=='pending'){showToast('此紀錄已處理','warn');return;}
  // ★ 不同意時必須說明原因（會顯示給老師）
  const _d=_getApprovalDesc(rec);
  const why=prompt('不同意此分數：'+_d.stuName+'（'+rec.score+' 分）\n系統將改以 '+(rec.cap??89)+' 分寫入。\n\n請輸入不同意的原因（會顯示給老師／評審）：','');
  if(why===null)return; // 取消
  if(why.trim().length<2){showToast('請填寫不同意的原因','err');return;}
  rec.reviewReason=why.trim();
  rec.status='rejected';
  rec.reviewedAt=new Date().toISOString();
  rec.reviewedBy=ST.user?.id||'admin';
  rec.reviewedByName=ST.user?.name||'管理員';
  rec.finalScore=rec.cap??89; // 強制改為年級評分上限
  fbSet('pendingApprovals',pendingId,rec);
  // 將 89 分寫入對應集合
  if(rec.kind==='teacher'){
    if(!DB.teacherComments[rec.sid])DB.teacherComments[rec.sid]={};
    // ★ 保留老師「目前」的評語與評量老師（原本會用申請當下的舊評語覆蓋，導致評語被清掉）
    {const old=DB.teacherComments[rec.sid][rec.scoreType]||{};
     DB.teacherComments[rec.sid][rec.scoreType]={...old,score:(rec.cap??89),comment:(old.comment!=null&&old.comment!=='')?old.comment:(rec.comment||'')};}
    fbSet('teacherComments',rec.sid,{...DB.teacherComments[rec.sid]});
    const s=DB.users.find(u=>u.id===rec.sid);
    if(s){
      s.teaDone=_teaStuDone(s);
      fbSet('users',s.id,{teaDone:s.teaDone});
    }
  } else if(rec.kind==='jury'){
    if(!DB.juryScores[rec.roomId])DB.juryScores[rec.roomId]={};
    if(!DB.juryScores[rec.roomId][rec.entryKey])DB.juryScores[rec.roomId][rec.entryKey]={};
    if(!DB.juryScores[rec.roomId][rec.entryKey][rec.jurorId])DB.juryScores[rec.roomId][rec.entryKey][rec.jurorId]={};
    const s=DB.juryScores[rec.roomId][rec.entryKey][rec.jurorId];
    const cap=rec.cap??89;
    s[rec.field]=cap;
    delete s[rec.field+'_skip'];
    delete s[rec.field+'_pendingCap'];
    s._localUpdatedAt=Date.now();
    const patch={};patch[rec.jurorId]={...s};
    if(window._FB)window._FB._set('juryScores/'+rec.roomId+'/entries/'+rec.entryKey,patch);
  }
  showToast('已拒絕，已自動改為 '+(rec.cap??89)+' 分（年級上限）','warn');
  renderPendingApprovalsPage();
}
window.rejectPendingScore=rejectPendingScore;

// 管理員：刪除已處理紀錄
function deletePendingApproval(pendingId){
  if(!confirm('確定刪除此審核紀錄？（僅刪除歷史紀錄，不影響已寫入的分數）'))return;
  delete DB.pendingApprovals[pendingId];
  fbDelete('pendingApprovals',pendingId);
  renderPendingApprovalsPage();
  showToast('已刪除','ok');
}
window.deletePendingApproval=deletePendingApproval;

// 取得單筆審核紀錄的描述（學生資訊、評分者、修別等）
function _getApprovalDesc(rec){
  if(rec.kind==='teacher'){
    const s=DB.users.find(u=>u.id===rec.sid);
    const stuName=s?`${s.name}（${s.class}·座${s.seat}）`:rec.sid;
    return {
      typeLabel:'平時評量',
      stuName:stuName,
      detail:`修別：${typeName(rec.scoreType)}`+(s&&s[rec.scoreType]?`（${iname(s[rec.scoreType])}）`:''),
    };
  } else {
    const sid=rec.entryKey?_dqSplit(rec.entryKey).sid:'';
    const s=DB.users.find(u=>u.id===sid);
    const stuName=s?`${s.name}（${s.class}·座${s.seat}）`:sid;
    const room=DB.rooms.find(r=>r.id===rec.roomId);
    const roomName=room?room.name:rec.roomId;
    return {
      typeLabel:'現場評分',
      stuName:stuName,
      detail:`考場：${roomName} ／ 欄位：${rec.field}`,
    };
  }
}

// ★ 掃描既有資料庫中所有 90+ 分的紀錄，回填為待審
//   解決「設定此功能前已存在的 90+ 分」問題
function scanExistingHighScores(){
  if(!confirm('將掃描所有已存在的分數，把 90 分（含）以上的紀錄回填為待審。\n\n（已有審核紀錄的不會被覆寫；此操作會新增多筆 Firebase 寫入）\n\n確定繼續？'))return;
  let teacherFound=0, juryFound=0, teacherSkipped=0, jurySkipped=0;
  const now=new Date().toISOString();
  const tasks=[];

  // 1) 掃描 teacherComments
  Object.entries(DB.teacherComments||{}).forEach(([sid,types])=>{
    if(!types||typeof types!=='object')return;
    Object.entries(types).forEach(([typeKey,data])=>{
      if(!data||typeof data!=='object')return;
      const score=parseFloat(data.score);
      if(isNaN(score)||score<90)return;
      const pendingId='tea_'+sid+'_'+typeKey;
      // 已有紀錄 → 跳過
      if(DB.pendingApprovals?.[pendingId]){teacherSkipped++;return;}
      // 找教師 — 從學生資料反推
      const stu=DB.users.find(u=>u.id===sid);
      let submittedBy='unknown', submittedByName='（系統回填）';
      if(stu&&stu.class){
        // 試著找該班的指派教師
        const teacher=DB.users.find(u=>u.role==='teacher'&&Array.isArray(u.assignedClasses)&&u.assignedClasses.includes(stu.class));
        if(teacher){submittedBy=teacher.id;submittedByName=teacher.name||'（系統回填）';}
      }
      const rec={
        kind:'teacher',
        score:score,
        reason:'（系統回填 — 此分數於審核機制建立前已存在）',
        status:'pending',
        submittedBy:submittedBy,
        submittedByName:submittedByName,
        submittedAt:now,
        reviewedAt:null,
        reviewedBy:null,
        sid:sid,
        scoreType:typeKey,
        comment:data.comment||'',
        _backfilled:true,
      };
      DB.pendingApprovals[pendingId]=rec;
      tasks.push(()=>fbSet('pendingApprovals',pendingId,rec));
      teacherFound++;
    });
  });

  // 2) 掃描 juryScores
  //    結構：DB.juryScores[roomId][entryKey][jurorId][field]
  const scoreFields=['s1','s2','s3','s4','s5','s6','final','total']; // 可能的分數欄位
  Object.entries(DB.juryScores||{}).forEach(([roomId,entries])=>{
    if(!entries||typeof entries!=='object')return;
    Object.entries(entries).forEach(([entryKey,jurors])=>{
      if(!jurors||typeof jurors!=='object')return;
      Object.entries(jurors).forEach(([jurorId,scores])=>{
        if(!scores||typeof scores!=='object'||jurorId.startsWith('_'))return;
        Object.entries(scores).forEach(([field,val])=>{
          if(field.startsWith('_')||field.endsWith('_skip')||field==='comment')return;
          const score=parseFloat(val);
          if(isNaN(score)||score<90)return;
          const pendingId='jury_'+roomId+'_'+entryKey+'_'+jurorId+'_'+field;
          if(DB.pendingApprovals?.[pendingId]){jurySkipped++;return;}
          // 找評審名稱
          let submittedByName='（系統回填）';
          const juror=DB.users.find(u=>u.id===jurorId);
          if(juror)submittedByName=juror.name||juror.id;
          const rec={
            kind:'jury',
            score:score,
            reason:'（系統回填 — 此分數於審核機制建立前已存在）',
            status:'pending',
            submittedBy:jurorId,
            submittedByName:submittedByName,
            submittedAt:now,
            reviewedAt:null,
            reviewedBy:null,
            roomId:roomId,
            entryKey:entryKey,
            jurorId:jurorId,
            field:field,
            _backfilled:true,
          };
          DB.pendingApprovals[pendingId]=rec;
          tasks.push(()=>fbSet('pendingApprovals',pendingId,rec));
          juryFound++;
        });
      });
    });
  });

  // 批次寫入 Firebase
  Promise.all(tasks.map(t=>t())).then(()=>{
    const msg=`掃描完成 ✓\n\n平時評量 90+ 分：新增 ${teacherFound} 筆（跳過 ${teacherSkipped} 筆已存在）\n現場評分 90+ 分：新增 ${juryFound} 筆（跳過 ${jurySkipped} 筆已存在）`;
    alert(msg);
    renderPendingApprovalsPage();
  }).catch(e=>{
    console.error('[scanExistingHighScores]',e);
    showToast('部分項目寫入失敗，請查看 console','err');
    renderPendingApprovalsPage();
  });
}
window.scanExistingHighScores=scanExistingHighScores;

// ★ 修正既有超過硬上限的分數：現場評分 + 平時成績，一律改為硬上限值
async function fixOverHardCapScores(){
  if(!requireRole('admin'))return;
  const HARD=DB.config.hardCap||95;
  if(!confirm('將掃描所有現場評分與平時成績，把超過 '+HARD+' 分的分數一律改為 '+HARD+' 分。\n\n此操作會直接寫回資料庫且無法復原，確定執行？'))return;

  showToast('掃描中...','sync');
  const isNum=v=>v!==''&&v!=='*'&&v!=null&&!isNaN(parseFloat(v));
  let juryFixed=0, teaFixed=0, writeFail=0;

  // ① 現場評分 juryScores[roomId][entryKey][jurorId][fieldId]
  for(const roomId of Object.keys(DB.juryScores||{})){
    const fieldIds=getRoomFields(roomId).map(f=>f.id);
    const entries=DB.juryScores[roomId]||{};
    for(const entryKey of Object.keys(entries)){
      const jurors=entries[entryKey]||{};
      let changedThisEntry=false;
      const patch={};
      for(const jid of Object.keys(jurors)){
        if(jid.startsWith('_'))continue;
        const s=jurors[jid];
        if(!s||typeof s!=='object')continue;
        let changed=false;
        fieldIds.forEach(fid=>{
          if(isNum(s[fid])&&parseFloat(s[fid])>HARD){s[fid]=HARD;changed=true;juryFixed++;}
        });
        if(changed){
          s._localUpdatedAt=Date.now();
          patch[jid]={...s};
          changedThisEntry=true;
        }
      }
      if(changedThisEntry){
        try{
          const ok=window._FB?await window._FB._set('juryScores/'+roomId+'/entries/'+entryKey,patch):false;
          if(!ok)writeFail++;
        }catch(e){console.warn('[fixOverHardCap jury]',entryKey,e);writeFail++;}
      }
    }
  }

  // ② 平時成績 teacherComments[studentId][type].score
  for(const sid of Object.keys(DB.teacherComments||{})){
    const rec=DB.teacherComments[sid]||{};
    let changed=false;
    ['major','minor','elective'].forEach(t=>{
      const tc=rec[t];
      if(tc&&isNum(tc.score)&&parseFloat(tc.score)>HARD){tc.score=HARD;changed=true;teaFixed++;}
    });
    if(changed){
      try{ fbSet('teacherComments',sid,{...rec}); }
      catch(e){console.warn('[fixOverHardCap tea]',sid,e);writeFail++;}
    }
  }

  // 清掉相關待審紀錄（分數已被硬性下修，審核已無意義）
  Object.keys(DB.pendingApprovals||{}).forEach(pid=>{
    const r=DB.pendingApprovals[pid];
    if(r&&r.status==='pending'&&isNum(r.score)&&parseFloat(r.score)>HARD){
      r.status='rejected';r.finalScore=HARD;r.reviewedAt=new Date().toISOString();r.reviewedBy='system(hardcap)';
      try{fbSet('pendingApprovals',pid,r);}catch(e){}
    }
  });

  if(DB._jurorOrderCache)DB._jurorOrderCache={};
  renderResults();
  if(typeof renderPendingApprovalsPage==='function')renderPendingApprovalsPage();
  const total=juryFixed+teaFixed;
  if(total===0){
    showToast('掃描完成：沒有發現超過 '+HARD+' 分的分數 ✓','ok');
  }else{
    showToast('已修正 '+total+' 筆（現場 '+juryFixed+'、平時 '+teaFixed+'）改為 '+HARD+' 分'+(writeFail?'，'+writeFail+' 筆同步失敗':' ✓'), writeFail?'warn':'ok');
  }
}
window.fixOverHardCapScores=fixOverHardCapScores;

// ════════════════════════════════════════════════
// ★ 管理員：扣考建議審核
// ════════════════════════════════════════════════
let _dqReviewCtx=null;
function openDqReview(id,action){
  const rec=DB.pendingApprovals?.[id];
  if(!rec||rec.kind!=='disq'){showToast('找不到此建議','err');return;}
  if(rec.status!=='pending'){showToast('此建議已處理','warn');return;}
  _dqReviewCtx={id,action};
  const st=DB.users.find(u=>u.id===rec.sid);
  let modal=document.getElementById('dq-review-modal');
  if(!modal){modal=document.createElement('div');modal.className='overlay';modal.id='dq-review-modal';document.body.appendChild(modal);}
  const ok=action==='approve';
  modal.innerHTML=`<div class="modal" style="max-width:480px">
    <div class="modal-h"><span>${ok?'🚫 同意扣考':'✗ 不同意扣考'}</span><button class="modal-x" onclick="closeOverlay('dq-review-modal')">✕</button></div>
    <div style="padding:2px 2px 8px">
      <div style="font-size:13px;margin-bottom:8px"><strong>${_tdqEsc(st?st.name:rec.sid)}</strong>（${_tdqEsc(st?st.class+'·座'+st.seat:'')}）${typeName(rec.scoreType)}${st&&st[rec.scoreType]?'·'+_tdqEsc(iname(st[rec.scoreType])):''}</div>
      <div style="font-size:12px;color:var(--muted);line-height:1.7;margin-bottom:10px;padding:8px 10px;background:var(--cream);border-radius:var(--r)">${_tdqEsc(rec.submittedByName||'老師')} 的建議理由：${_tdqEsc(rec.reason)}</div>
      <label style="font-size:12px;font-weight:700">${ok?'扣考備註原因（必填；會寫入扣考紀錄，並顯示給老師）':'不同意的原因（必填；會顯示給老師）'}</label>
      <textarea id="dq-review-reason" style="width:100%;min-height:80px;margin-top:6px;padding:8px 10px;border:1px solid var(--border);border-radius:var(--r);font-family:Noto Serif TC,serif;font-size:13px;line-height:1.7;resize:vertical;outline:none" placeholder="${ok?'例如：缺席多次且未請假，經確認同意扣考':'例如：已與學生確認，同意給予補交機會'}"></textarea>
      <div id="dq-review-err" style="color:var(--rust);font-size:12px;min-height:16px;margin-top:4px"></div>
    </div>
    <div class="modal-ft"><button class="btn btn-s" onclick="closeOverlay('dq-review-modal')">取消</button>
      <button class="btn ${ok?'btn-d':'btn-g'}" onclick="submitDqReview()">${ok?'確認扣考':'確認不同意'}</button></div>
  </div>`;
  openOverlay('dq-review-modal');
  setTimeout(()=>document.getElementById('dq-review-reason')?.focus(),150);
}
function submitDqReview(){
  const ctx=_dqReviewCtx;if(!ctx)return;
  const rec=DB.pendingApprovals?.[ctx.id];if(!rec||rec.status!=='pending'){closeOverlay('dq-review-modal');return;}
  const reason=(document.getElementById('dq-review-reason')?.value||'').trim();
  if(!reason){document.getElementById('dq-review-err').textContent=ctx.action==='approve'?'請填寫扣考備註原因':'請填寫不同意的原因';return;}
  rec.status=ctx.action==='approve'?'approved':'rejected';
  rec.reviewReason=reason;
  rec.reviewedAt=new Date().toISOString();
  rec.reviewedBy=ST.user?.id||'admin';
  rec.reviewedByName=ST.user?.name||'管理員';
  fbSet('pendingApprovals',ctx.id,rec);
  if(ctx.action==='approve'){
    // ★ 直接連動扣考：寫入既有的扣考名單（原因＝管理員備註；備註欄附上老師的建議理由）
    const entryKey=rec.sid+'_'+rec.scoreType;
    const dq={reason,note:'老師（'+(rec.submittedByName||'')+'）建議：'+(rec.reason||'')};
    DB.disqualified[entryKey]=dq;
    fbSet('disqualified',entryKey,dq);
    try{renderDisqList();}catch(e){}
    try{renderSchedule();}catch(e){}
  }
  closeOverlay('dq-review-modal');_dqReviewCtx=null;
  showToast(ctx.action==='approve'?'已同意，該生已列為扣考 ✓':'已回覆不同意，老師將看到說明','ok');
  renderPendingApprovalsPage();
}
function deleteDqRecord(id){
  if(!confirm('確定刪除此紀錄？（僅刪除審核紀錄，不會取消已設定的扣考）'))return;
  delete DB.pendingApprovals[id];fbDelete('pendingApprovals',id);renderPendingApprovalsPage();
}
window.openDqReview=openDqReview;window.submitDqReview=submitDqReview;window.deleteDqRecord=deleteDqRecord;
function _dqCardsHtml(){
  const fmt=iso=>{if(!iso)return '';try{return new Date(iso).toLocaleString('zh-TW',{hour12:false});}catch(e){return iso;}};
  const all=Object.entries(DB.pendingApprovals||{}).filter(([id,r])=>r&&r.kind==='disq');
  const pending=all.filter(([id,r])=>r.status==='pending').sort((a,b)=>(a[1].submittedAt||'').localeCompare(b[1].submittedAt||''));
  const handled=all.filter(([id,r])=>r.status!=='pending').sort((a,b)=>(b[1].reviewedAt||'').localeCompare(a[1].reviewedAt||''));
  const card=([id,r])=>{
    const st=DB.users.find(u=>u.id===r.sid);
    const stat={pending:'<span class="appr-st appr-pending">⏳ 待審核</span>',approved:'<span class="appr-st appr-no">🚫 已同意扣考</span>',rejected:'<span class="appr-st appr-ok">✗ 不同意</span>',cancelled:'<span class="appr-st">↺ 扣考已取消</span>'}[r.status]||'';
    return `<div class="appr-card ${r.status}">
      <div class="appr-head"><div><span class="appr-type">建議扣考</span><strong class="appr-stu">${_tdqEsc(st?`${st.name}（${st.class}·座${st.seat}）`:r.sid)}</strong></div></div>
      <div class="appr-detail">修別：${typeName(r.scoreType)}${st&&st[r.scoreType]?'（'+_tdqEsc(iname(st[r.scoreType]))+'）':''}</div>
      <div class="appr-reason"><span class="appr-reason-l">老師建議理由：</span>${_tdqEsc(r.reason)}</div>
      <div class="appr-meta">建議老師：${_tdqEsc(r.submittedByName||r.submittedBy||'-')} ／ ${fmt(r.submittedAt)}</div>
      ${r.status!=='pending'?`<div class="appr-review">${stat} <span class="appr-meta">由 ${_tdqEsc(r.reviewedByName||'-')} 於 ${fmt(r.reviewedAt)}</span></div><div class="appr-reason"><span class="appr-reason-l">管理員${r.status==='approved'?'備註':'說明'}：</span>${_tdqEsc(r.reviewReason)}</div>`:`<div class="appr-review">${stat}</div>`}
      <div class="appr-acts">${r.status==='pending'
        ?`<button class="btn btn-d btn-sm" onclick="openDqReview('${id}','approve')">🚫 同意扣考（填備註）</button> <button class="btn btn-g btn-sm" onclick="openDqReview('${id}','reject')">✗ 不同意（填原因）</button>`
        :`<button class="btn btn-s btn-sm" onclick="deleteDqRecord('${id}')">🗑 刪除紀錄</button>`}</div>
    </div>`;
  };
  return {pendingCount:pending.length,html:`
    <div class="card" style="margin-bottom:18px;border-left:3px solid var(--rust)">
      <div class="card-t">🚫 扣考建議審核 — 待審核（${pending.length}）</div>
      <p style="font-size:13px;color:var(--muted);margin-bottom:12px;line-height:1.7">老師在評語時勾選「建議扣考」會列在這裡。<strong>同意</strong>：請填備註原因，系統會直接把該生該修別列為扣考；<strong>不同意</strong>：請說明原因。兩種結果都會顯示在老師的介面。</p>
      <div class="appr-list">${pending.length?pending.map(card).join(''):'<div class="appr-empty">目前沒有待審核的扣考建議</div>'}</div>
      ${handled.length?`<div style="margin-top:14px;font-size:12px;font-weight:700;color:var(--muted)">已處理（${handled.length}）</div><div class="appr-list">${handled.map(card).join('')}</div>`:''}
    </div>`};
}

// ════════════════════════════════════════════════
// ★ 管理員：老師自行新增學生名單的通知（名單漏設時，一鍵補進該老師的正式名單）
// ════════════════════════════════════════════════
// 補建通知：本功能上線前，老師已自行新增的學生（只補「從未有紀錄」的，不覆蓋已處理的）
function _taBackfill(){
  if(!DB.users.some(u=>u.role==='teacher'))return;
  const now=new Date().toISOString();
  DB.users.filter(u=>u.role==='teacher'&&u.selfStudents&&typeof u.selfStudents==='object'&&!Array.isArray(u.selfStudents)).forEach(t=>{
    Object.keys(t.selfStudents).forEach(sid=>{
      const id='ta_'+t.id+'_'+sid;
      if((DB.pendingApprovals||{})[id])return;
      const types=Array.isArray(t.selfStudents[sid])?t.selfStudents[sid]:[];
      const stu=DB.users.find(u=>u.id===sid&&u.role==='student');
      if(!types.length||!stu||(DB.teacherStudents[t.id]||[]).includes(sid))return;
      const rec={kind:'teaAdd',tid:t.id,teacherName:t.name,sid,studentName:stu.name,class:stu.class||'',seat:stu.seat||'',
        types:types.slice(),status:'pending',submittedAt:now,reviewedAt:'',reviewedBy:'',reviewedByName:''};
      DB.pendingApprovals[id]=rec;
      try{fbSet('pendingApprovals',id,rec);}catch(e){}
    });
  });
}
// ════════════════════════════════════════════════
// ★ 管理員：教師評量進度（每位老師的平時成績／評語填寫狀況）
//   判斷方式與老師自己的畫面完全相同（含老師自行新增的學生、分數 0 算已填），並列出沒有分配給任何老師的學生。
// ════════════════════════════════════════════════
let _tpFilter='all';
function _tpCompute(){
  const teachers=DB.users.filter(u=>u.role==='teacher').sort((a,b)=>String(a.name).localeCompare(String(b.name),'zh-Hant'));
  const old={role:ST.role,user:ST.user,all:ST._teaViewAll};
  const out=[];
  try{
    teachers.forEach(t=>{
      // 暫時以該老師身分套用「我的學生／我負責的修別」規則，確保與老師畫面一致
      ST.role='teacher';ST.user=t;ST._teaViewAll=false;
      const ids=_teaMyStudentIds(t.id);
      const stus=ids.map(id=>DB.users.find(u=>u.id===id&&u.role==='student')).filter(Boolean)
        .sort((a,b)=>(DB.classes.indexOf(a.class)-DB.classes.indexOf(b.class))||(a.seat-b.seat));
      const items=[];
      stus.forEach(s=>{
        _teaVisibleTypes(s).forEach(k=>{
          const rec=(DB.teacherComments[s.id]||{})[k]||{};
          const has=_teaHasScore(s.id,k);
          items.push({s,k,has,score:rec.score,comment:String(rec.comment||'').trim(),by:rec.teacherName||''});
        });
      });
      const total=items.length,done=items.filter(i=>i.has).length;
      const stuDone=stus.filter(s=>items.some(i=>i.s.id===s.id&&i.has)).length;
      const noComment=items.filter(i=>i.has&&!i.comment).length;
      const status=!total?'empty':(done===total?'done':(done===0?'none':'part'));
      out.push({t,stus,items,total,done,stuDone,noComment,status});
    });
  }finally{ST.role=old.role;ST.user=old.user;ST._teaViewAll=old.all;}
  return out;
}
function _tpUnassigned(){
  const assigned=new Set();
  DB.users.filter(u=>u.role==='teacher').forEach(t=>{
    const own=[...(DB.teacherStudents[t.id]||[]),...Object.keys(_selfStudentsOf(t.id))];
    own.forEach(id=>assigned.add(id));
  });
  return DB.users.filter(u=>u.role==='student'&&(u.major||u.minor||u.elective)&&!assigned.has(u.id))
    .sort((a,b)=>(DB.classes.indexOf(a.class)-DB.classes.indexOf(b.class))||(a.seat-b.seat));
}
function renderTeaProgressPage(){
  const tab=document.getElementById('at-teaprog');if(!tab)return;
  const data=_tpCompute();
  const un=_tpUnassigned();
  const cnt={done:0,part:0,none:0,empty:0};data.forEach(d=>cnt[d.status]++);
  const SB={
    done:'<span class="badge b-elective">✓ 已完成</span>',
    part:'<span class="badge" style="background:#fff3cd;color:#856404">進行中</span>',
    none:'<span class="badge b-absent">未開始</span>',
    empty:'<span class="badge" style="background:var(--cream);color:var(--muted)">名單為空</span>'
  };
  const shown=data.filter(d=>_tpFilter==='all'||d.status!=='done');
  const tn={major:'主修',minor:'副修',elective:'選修'};
  const card=d=>{
    const pct=d.total?Math.round(d.done*100/d.total):0;
    const spec=(d.t.specialtyInsts||[]).map(id=>iname(id)).filter(Boolean).join('、');
    const rows=d.items.map(i=>{
      const sc=i.has?`<strong style="font-size:14px">${escHtml(String(i.score))}</strong>`:'<span style="color:var(--rust);font-weight:700">未填</span>';
      const _pr=(DB.pendingApprovals||{})['tea_'+i.s.id+'_'+i.k];
      const _prNote=(_pr&&_pr.status==='pending')?`<div style="font-size:10px;color:var(--muted)">高分（≥90）理由審核中${_pr.comment?'；申請當時的評語：'+escHtml(_pr.comment.slice(0,30)):''}</div>`:'';
      const cm=i.comment?`<span title="${escHtml(i.comment)}">${escHtml(i.comment.length>36?i.comment.slice(0,36)+'…':i.comment)}</span>`:(i.has?'<span style="color:#b8860b;font-weight:700">缺評語</span>'+_prNote:'<span style="color:var(--muted)">—</span>');
      const other=(i.by&&i.by!==d.t.name)?`<div style="font-size:10px;color:var(--muted)">評量者：${escHtml(i.by)}</div>`:'';
      return `<tr><td>${escHtml(i.s.class||'')}・${escHtml(String(i.s.seat||''))}</td><td><strong>${escHtml(i.s.name)}</strong></td><td>${tn[i.k]} ${escHtml(iname(i.s[i.k])||'')}</td><td style="text-align:center">${sc}</td><td>${cm}${other}</td></tr>`;
    }).join('');
    return `<details style="border:1px solid var(--border);border-left:4px solid ${d.status==='done'?'var(--sage)':d.status==='none'?'var(--rust)':d.status==='empty'?'var(--border)':'var(--gold)'};border-radius:var(--r);margin-bottom:8px;background:var(--white)">
      <summary style="cursor:pointer;padding:12px 16px;display:flex;align-items:center;gap:14px;flex-wrap:wrap;list-style:none">
        <strong style="font-size:15px;min-width:64px">${escHtml(d.t.name)}</strong>
        <span style="font-size:11px;color:var(--muted);min-width:90px">${escHtml(spec)||'—'}</span>
        <span style="font-size:12px;min-width:92px">學生 <strong>${d.stuDone}</strong> / ${d.stus.length}</span>
        <span style="font-size:12px;min-width:92px">修別 <strong>${d.done}</strong> / ${d.total}</span>
        <span style="flex:1;min-width:110px;max-width:220px;height:8px;background:var(--cream);border-radius:4px;overflow:hidden"><span style="display:block;height:100%;width:${pct}%;background:${d.status==='done'?'var(--sage)':'var(--gold)'}"></span></span>
        <span style="font-size:11px;min-width:34px;color:var(--muted)">${pct}%</span>
        ${SB[d.status]}
        ${d.noComment?`<span class="badge" style="background:#fff3cd;color:#b8860b">缺評語 ${d.noComment}</span>`:''}
        <span style="margin-left:auto;font-size:11px;color:var(--muted)">▾ 明細</span>
      </summary>
      <div style="padding:4px 16px 14px;overflow-x:auto">
        ${d.items.length?`<table class="tbl" style="width:100%"><thead><tr><th>班級・座號</th><th>姓名</th><th>修別・樂器</th><th style="text-align:center">平時成績</th><th>評語</th></tr></thead><tbody>${rows}</tbody></table>`
          :'<div style="padding:12px;color:var(--muted);font-size:13px">這位老師目前沒有任何指導學生（可能是後台漏設，請到「人員管理 → 教師名單 → 指導的學生」確認）。</div>'}
      </div>
    </details>`;
  };
  tab.innerHTML=`
    <div class="card" style="margin-bottom:16px">
      <div class="card-t">📊 教師評量進度</div>
      <p style="font-size:13px;color:var(--muted);margin-bottom:12px;line-height:1.7">每位老師「平時成績與評語」的填寫狀況。判斷方式與老師自己的畫面相同（含老師自行新增的學生；0 分算已填）。點老師那一列可展開每位學生的分數與評語。</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">
        <span class="badge b-elective">✓ 已完成 ${cnt.done}</span>
        <span class="badge" style="background:#fff3cd;color:#856404">進行中 ${cnt.part}</span>
        <span class="badge b-absent">未開始 ${cnt.none}</span>
        ${cnt.empty?`<span class="badge" style="background:var(--cream);color:var(--muted)">名單為空 ${cnt.empty}</span>`:''}
        <span style="font-size:12px;color:var(--muted);align-self:center">共 ${data.length} 位老師</span>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        <select id="tp-filter" onchange="_tpSetFilter(this.value)" style="padding:7px 12px;border:1px solid var(--border);background:var(--paper);border-radius:var(--r);font-size:13px">
          <option value="all" ${_tpFilter==='all'?'selected':''}>顯示全部老師</option>
          <option value="incomplete" ${_tpFilter==='incomplete'?'selected':''}>只顯示尚未完成的老師</option>
        </select>
        <button class="btn btn-s btn-sm" onclick="tpRefresh()">🔄 重新載入最新資料</button>
        <button class="btn btn-s btn-sm" onclick="tpExportCSV()">⬇ 匯出 CSV</button>
        <button class="btn btn-s btn-sm" onclick="tpCopyPending()">📋 複製未完成老師名單</button>
      </div>
    </div>
    ${shown.length?shown.map(card).join(''):'<div class="card" style="text-align:center;color:var(--muted);padding:26px">🎉 所有老師都已完成平時評量</div>'}
    ${un.length?`<div class="card" style="margin-top:16px;border-left:4px solid var(--rust)">
      <div class="card-t">⚠ 沒有分配給任何老師的學生（${un.length} 位）</div>
      <p style="font-size:12px;color:var(--muted);margin-bottom:8px;line-height:1.7">這些學生不在任何老師的指導名單內，<strong>沒有人會幫他們打平時成績</strong>。請到「人員管理 → 教師名單 → 指導的學生」補上。</p>
      <div style="font-size:13px;line-height:2">${un.map(u=>`<span style="display:inline-block;margin:0 10px 0 0">${escHtml(u.class||'')}・${escHtml(String(u.seat||''))} <strong>${escHtml(u.name)}</strong></span>`).join('')}</div>
    </div>`:''}`;
}
function _tpSetFilter(v){_tpFilter=v;renderTeaProgressPage();}
async function tpRefresh(){
  if(!window._FB||!window._FB._list){showToast('無法重新載入','err');return;}
  showToast('重新載入中…','');
  try{
    const [tc,ts,us]=await Promise.all([window._FB._list('teacherComments'),window._FB._list('teacherStudents'),window._FB._list('users')]);
    const c={};tc.forEach(d=>{const {id,_updatedAt,...rest}=d;c[id]=rest;});DB.teacherComments=c;
    ts.forEach(d=>{if(d.id)DB.teacherStudents[d.id]=(d.list||d.students||[]);});
    us.forEach(d=>{const u=DB.users.find(x=>x.id===d.id);if(u&&u.role==='teacher')u.selfStudents=d.selfStudents||{};});
    renderTeaProgressPage();
    showToast('已更新為最新資料 ✓','ok');
  }catch(e){console.warn(e);showToast('重新載入失敗，請檢查網路','err');}
}
function tpExportCSV(){
  const rows=[];
  _tpCompute().forEach(d=>{
    if(!d.items.length){rows.push({'老師':d.t.name,'班級':'','座號':'','姓名':'','修別':'','樂器':'','平時成績':'','評語':'','狀態':'名單為空'});return;}
    d.items.forEach(i=>rows.push({'老師':d.t.name,'班級':i.s.class||'','座號':i.s.seat||'','姓名':i.s.name,'修別':typeName(i.k),'樂器':iname(i.s[i.k])||'',
      '平時成績':i.has?i.score:'','評語':i.comment,'狀態':!i.has?'未評量':(i.comment?'已評量':'缺評語')}));
  });
  _tpUnassigned().forEach(u=>rows.push({'老師':'（未分配）','班級':u.class||'','座號':u.seat||'','姓名':u.name,'修別':'','樂器':'','平時成績':'','評語':'','狀態':'未分配老師'}));
  exportCSV(rows,'教師評量進度');
}
function tpCopyPending(){
  const list=_tpCompute().filter(d=>d.status!=='done'&&d.status!=='empty').map(d=>`${d.t.name}（${d.done}/${d.total}）`);
  const un=_tpUnassigned().length;
  let txt=list.length?'尚未完成平時評量的老師：'+list.join('、'):'所有老師都已完成平時評量';
  if(un)txt+='\n另有 '+un+' 位學生未分配給任何老師。';
  if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(txt).then(()=>showToast('已複製 ✓','ok'),()=>prompt('請複製以下文字：',txt));}
  else prompt('請複製以下文字：',txt);
}
window.renderTeaProgressPage=renderTeaProgressPage;window._tpSetFilter=_tpSetFilter;window.tpRefresh=tpRefresh;window.tpExportCSV=tpExportCSV;window.tpCopyPending=tpCopyPending;

// ════════════════════════════════════════════════
// ★ 管理員：老師修改「期末考評分報名」的通知
// ════════════════════════════════════════════════
function _jcPendingCount(){return Object.values(DB.pendingApprovals||{}).filter(r=>r&&r.kind==='jsupChange'&&r.status==='pending').length;}
function _jcCardsHtml(){
  const fmt=iso=>{if(!iso)return '';try{return new Date(iso).toLocaleString('zh-TW',{hour12:false});}catch(e){return iso;}};
  const all=Object.entries(DB.pendingApprovals||{}).filter(([id,r])=>r&&r.kind==='jsupChange');
  const pending=all.filter(([id,r])=>r.status==='pending').sort((a,b)=>(a[1].submittedAt||'').localeCompare(b[1].submittedAt||''));
  const handled=all.filter(([id,r])=>r.status!=='pending').sort((a,b)=>(b[1].reviewedAt||'').localeCompare(a[1].reviewedAt||''));
  const card=([id,r])=>{
    const rows=(r.changes||[]).map(c=>`<div style="padding:6px 0;border-bottom:1px dashed var(--border);font-size:13px"><strong>${escHtml(c.room)}</strong>：<span style="color:var(--muted)">${escHtml(c.from)}</span> <span style="color:var(--rust)">→</span> <strong>${escHtml(c.to)}</strong></div>`).join('');
    return `<div class="appr-card ${r.status}">
      <div class="appr-head"><div><span class="appr-type">修改報名</span><strong class="appr-stu">${escHtml(r.teacherName||r.tid)} 老師</strong></div></div>
      <div class="appr-meta">${fmt(r.updatedAt||r.submittedAt)}</div>
      <div style="margin:8px 0">${rows||'<span style="color:var(--muted)">（無明細）</span>'}</div>
      ${r.status!=='pending'?`<div class="appr-review"><span class="appr-st appr-ok">✓ 已知悉</span> <span class="appr-meta">由 ${escHtml(r.reviewedByName||'-')} 於 ${fmt(r.reviewedAt)}</span></div>`:''}
      <div class="appr-acts">${r.status==='pending'
        ?`<button class="btn btn-g btn-sm" onclick="jcSeen('${id}')">✓ 知道了</button>`
        :`<button class="btn btn-s btn-sm" onclick="jcDelete('${id}')">🗑 刪除紀錄</button>`}</div>
    </div>`;
  };
  return {pendingCount:pending.length,html:`
    <div class="card" style="margin-bottom:18px;border-left:3px solid var(--rust)">
      <div class="card-t">✎ 老師修改期末考評分報名 — 待確認（${pending.length}）</div>
      <p style="font-size:13px;color:var(--muted);margin-bottom:12px;line-height:1.7">老師在報名送出後又修改（改參加與否、改勾其他考場）時會列在這裡，請核對並據以調整考場安排。接近考試時可到「評分報名設定」按<strong>鎖定報名</strong>，鎖定後老師就無法再修改。</p>
      <div class="appr-list">${pending.length?pending.map(card).join(''):'<div class="appr-empty">目前沒有待確認的修改</div>'}</div>
      ${handled.length?`<div style="margin-top:14px;font-size:12px;font-weight:700;color:var(--muted)">已知悉（${handled.length}）</div><div class="appr-list">${handled.map(card).join('')}</div>`:''}
    </div>`};
}
function jcSeen(id){
  const rec=DB.pendingApprovals?.[id];if(!rec||rec.kind!=='jsupChange'||rec.status!=='pending')return;
  rec.status='seen';rec.reviewedAt=new Date().toISOString();rec.reviewedByName=ST.user?.name||'管理員';
  fbSet('pendingApprovals',id,rec);
  try{renderAdminInstChangeNotices();}catch(e){}
  renderPendingApprovalsPage();
}
function jcDelete(id){
  if(!confirm('確定刪除此紀錄？'))return;
  delete DB.pendingApprovals[id];fbDelete('pendingApprovals',id);renderPendingApprovalsPage();
}
window.jcSeen=jcSeen;window.jcDelete=jcDelete;
function _taPendingCount(){return Object.values(DB.pendingApprovals||{}).filter(r=>r&&r.kind==='teaAdd'&&r.status==='pending').length;}
function _taCardsHtml(){
  const fmt=iso=>{if(!iso)return '';try{return new Date(iso).toLocaleString('zh-TW',{hour12:false});}catch(e){return iso;}};
  const all=Object.entries(DB.pendingApprovals||{}).filter(([id,r])=>r&&r.kind==='teaAdd');
  const pending=all.filter(([id,r])=>r.status==='pending').sort((a,b)=>(a[1].submittedAt||'').localeCompare(b[1].submittedAt||''));
  const handled=all.filter(([id,r])=>r.status!=='pending').sort((a,b)=>(b[1].reviewedAt||'').localeCompare(a[1].reviewedAt||''));
  const card=([id,r])=>{
    const st=DB.users.find(u=>u.id===r.sid);
    const tea=DB.users.find(u=>u.id===r.tid);
    const tn={major:'主修',minor:'副修',elective:'選修'};
    const typesTxt=(r.types||[]).map(k=>tn[k]+(st&&st[k]?'（'+escHtml(iname(st[k]))+'）':'')).join('、');
    const inList=(DB.teacherStudents[r.tid]||[]).includes(r.sid);
    const stat=r.status==='pending'?'<span class="appr-st appr-pending">⏳ 待處理</span>':(r.status==='added'?'<span class="appr-st appr-ok">✓ 已加入正式名單</span>':'<span class="appr-st appr-no">已略過</span>');
    return `<div class="appr-card ${r.status}">
      <div class="appr-head"><div><span class="appr-type">老師自行新增</span><strong class="appr-stu">${escHtml(r.teacherName||(tea?tea.name:r.tid))} 老師 → ${escHtml(st?`${st.name}（${st.class}·座${st.seat}）`:(r.studentName||r.sid))}</strong></div></div>
      <div class="appr-detail">新增的修別：${typesTxt||'—'}</div>
      <div class="appr-meta">${fmt(r.submittedAt)}${inList&&r.status==='pending'?'　（此生已在該老師的指導名單內）':''}</div>
      ${r.status!=='pending'?`<div class="appr-review">${stat} <span class="appr-meta">由 ${escHtml(r.reviewedByName||'-')} 於 ${fmt(r.reviewedAt)}</span></div>`:''}
      <div class="appr-acts">${r.status==='pending'
        ?`<button class="btn btn-g btn-sm" onclick="taAddOfficial('${id}')">✓ 加入該老師的正式名單</button> <button class="btn btn-b btn-sm" onclick="openTeaStuModal('${r.tid}')">調整指導名單…</button> <button class="btn btn-s btn-sm" onclick="taDismiss('${id}')">略過</button>`
        :`<button class="btn btn-s btn-sm" onclick="taDelete('${id}')">🗑 刪除紀錄</button>`}</div>
    </div>`;
  };
  return {pendingCount:pending.length,html:`
    <div class="card" style="margin-bottom:18px;border-left:3px solid var(--gold)">
      <div class="card-t">👩‍🏫 老師自行新增學生名單 — 待處理（${pending.length}）</div>
      <p style="font-size:13px;color:var(--muted);margin-bottom:12px;line-height:1.7">老師在評量頁用「＋ 搜尋並新增學生」加入名單時會列在這裡，通常代表<strong>後台漏設了該老師的指導學生</strong>。按「加入該老師的正式名單」即可補正；若該生其實不屬於此老師，請按「略過」並到該老師的「指導的學生」調整。</p>
      <div class="appr-list">${pending.length?pending.map(card).join(''):'<div class="appr-empty">目前沒有老師自行新增的名單</div>'}</div>
      ${handled.length?`<div style="margin-top:14px;font-size:12px;font-weight:700;color:var(--muted)">已處理（${handled.length}）</div><div class="appr-list">${handled.map(card).join('')}</div>`:''}
    </div>`};
}
function taAddOfficial(id){
  const rec=DB.pendingApprovals?.[id];
  if(!rec||rec.kind!=='teaAdd'||rec.status!=='pending'){showToast('此通知已處理或不存在','warn');return;}
  const tea=DB.users.find(u=>u.id===rec.tid),stu=DB.users.find(u=>u.id===rec.sid);
  if(!tea||!stu){showToast('找不到老師或學生','err');return;}
  const list=(DB.teacherStudents[rec.tid]||[]).slice();
  if(!list.includes(rec.sid))list.push(rec.sid);
  DB.teacherStudents[rec.tid]=list;
  fbSet('teacherStudents',rec.tid,{list});
  rec.status='added';rec.reviewedAt=new Date().toISOString();rec.reviewedBy=ST.user?.id||'admin';rec.reviewedByName=ST.user?.name||'管理員';
  fbSet('pendingApprovals',id,rec);
  try{renderAdminTeachers();}catch(e){}
  try{renderAdminInstChangeNotices();}catch(e){}
  renderPendingApprovalsPage();
  showToast('已將「'+stu.name+'」加入 '+tea.name+' 老師的正式名單 ✓','ok');
}
function taDismiss(id){
  const rec=DB.pendingApprovals?.[id];
  if(!rec||rec.kind!=='teaAdd'||rec.status!=='pending')return;
  rec.status='dismissed';rec.reviewedAt=new Date().toISOString();rec.reviewedBy=ST.user?.id||'admin';rec.reviewedByName=ST.user?.name||'管理員';
  fbSet('pendingApprovals',id,rec);
  try{renderAdminInstChangeNotices();}catch(e){}
  renderPendingApprovalsPage();
}
function taDelete(id){
  if(!confirm('確定刪除此紀錄？（不會影響老師名單）'))return;
  delete DB.pendingApprovals[id];fbDelete('pendingApprovals',id);renderPendingApprovalsPage();
}
window.taAddOfficial=taAddOfficial;window.taDismiss=taDismiss;window.taDelete=taDelete;

// ════════════════════════════════════════════════
// ★ 管理員：學生新增修別（樂器）申請審核
// ════════════════════════════════════════════════
const _IA_CN={major:'主修',minor:'副修',elective:'選修加考'};
function _iaUpdateTabBadge(){
  const tabBtn=document.getElementById('admin-tab-approvals');if(!tabBtn)return;
  const n=Object.values(DB.pendingApprovals||{}).filter(r=>r&&r.status==='pending').length;
  tabBtn.innerHTML='📋 審核（分數／扣考／樂器／名單）'+(n>0?` <span class="approval-badge">${n}</span>`:'');
}
function _iaPendingCount(){return Object.values(DB.pendingApprovals||{}).filter(r=>r&&r.kind==='instAdd'&&r.status==='pending').length;}
function _iaCardsHtml(){
  const fmt=iso=>{if(!iso)return '';try{return new Date(iso).toLocaleString('zh-TW',{hour12:false});}catch(e){return iso;}};
  const all=Object.entries(DB.pendingApprovals||{}).filter(([id,r])=>r&&r.kind==='instAdd');
  const pending=all.filter(([id,r])=>r.status==='pending').sort((a,b)=>(a[1].submittedAt||'').localeCompare(b[1].submittedAt||''));
  const handled=all.filter(([id,r])=>r.status!=='pending').sort((a,b)=>(b[1].reviewedAt||'').localeCompare(a[1].reviewedAt||''));
  const card=([id,r])=>{
    const st=DB.users.find(u=>u.id===r.sid);
    const stat=r.status==='pending'?'<span class="appr-st appr-pending">⏳ 待審核</span>':(r.status==='approved'?'<span class="appr-st appr-ok">✓ 已同意</span>':'<span class="appr-st appr-no">✗ 不同意</span>');
    const pcs=[[r.ac,r.at,'指定曲'],[r.fc,r.ft,'自選曲']].filter(x=>x[0]||x[1]).map(x=>x[2]+'：'+escHtml(x[0]||'—')+' — '+escHtml(x[1]||'—')).join('<br>');
    const cur=st&&st[r.scoreType]?`（目前已設定：${escHtml(iname(st[r.scoreType]))}）`:'';
    return `<div class="appr-card ${r.status}">
      <div class="appr-head"><div><span class="appr-type">新增${_IA_CN[r.scoreType]||r.scoreType}</span><strong class="appr-stu">${escHtml(st?`${st.name}（${st.class}·座${st.seat}）`:(r.studentName||r.sid))}</strong></div></div>
      <div class="appr-detail">申請樂器：<strong>${escHtml(iname(r.inst))}</strong> ${cur}</div>
      ${pcs?`<div class="appr-reason"><span class="appr-reason-l">學生填報曲目：</span><br>${pcs}</div>`:''}
      <div class="appr-meta">${fmt(r.submittedAt)}</div>
      ${r.status!=='pending'?`<div class="appr-review">${stat} <span class="appr-meta">由 ${escHtml(r.reviewedByName||'-')} 於 ${fmt(r.reviewedAt)}</span></div>${r.reviewReason?`<div class="appr-reason"><span class="appr-reason-l">說明：</span>${escHtml(r.reviewReason)}</div>`:''}`:''}
      <div class="appr-acts">${r.status==='pending'
        ?`<button class="btn btn-g btn-sm" onclick="iaApprove('${id}')">✓ 同意加入</button> <button class="btn btn-d btn-sm" onclick="iaReject('${id}')">✗ 不同意</button>`
        :`<button class="btn btn-s btn-sm" onclick="iaDelete('${id}')">🗑 刪除紀錄</button>`}</div>
    </div>`;
  };
  return {pendingCount:pending.length,html:`
    <div class="card" style="margin-bottom:18px;border-left:3px solid var(--steel)">
      <div class="card-t">🎻 學生新增修別審核 — 待審核（${pending.length}）</div>
      <p style="font-size:13px;color:var(--muted);margin-bottom:12px;line-height:1.7">學生在曲目填報時，自行填寫「後台尚未設定」的主修／副修／選修，會列在這裡。<strong>同意</strong>：該樂器與學生填報的曲目才會正式寫入學生資料（之後學生不能自行更改）；<strong>不同意</strong>：不會更動任何設定，學生會看到說明。</p>
      <div class="appr-list">${pending.length?pending.map(card).join(''):'<div class="appr-empty">目前沒有待審核的新增修別申請</div>'}</div>
      ${handled.length?`<div style="margin-top:14px;font-size:12px;font-weight:700;color:var(--muted)">已處理（${handled.length}）</div><div class="appr-list">${handled.map(card).join('')}</div>`:''}
    </div>`};
}
function iaApprove(id){
  const rec=DB.pendingApprovals?.[id];
  if(!rec||rec.kind!=='instAdd'||rec.status!=='pending'){showToast('此申請已處理或不存在','warn');return;}
  const u=DB.users.find(x=>x.id===rec.sid);
  if(!u){showToast('找不到此學生','err');return;}
  const t=rec.scoreType,K=_REP_UKEY[t];
  if(u[t]&&u[t]!==rec.inst&&!confirm('此學生的'+_IA_CN[t]+'目前已設定為「'+iname(u[t])+'」，同意後將改為「'+iname(rec.inst)+'」，確定嗎？'))return;
  if(!confirm('同意 '+u.name+' 新增'+_IA_CN[t]+'「'+iname(rec.inst)+'」？\n同意後會正式列入名單與考試對象。'))return;
  const patch={};
  patch[t]=rec.inst;
  patch[K.ac]=rec.ac||'';patch[K.at]=rec.at||'';patch[K.fc]=rec.fc||'';patch[K.ft]=rec.ft||'';
  patch[K.ex]=Array.isArray(rec.extra)?rec.extra:[];
  Object.assign(u,patch);
  fbSet('users',u.id,patch);
  rec.status='approved';rec.reviewedAt=new Date().toISOString();rec.reviewedBy=ST.user?.id||'admin';rec.reviewedByName=ST.user?.name||'管理員';
  fbSet('pendingApprovals',id,rec);
  try{renderAdminStudents();}catch(e){}try{updateStats();}catch(e){}
  renderPendingApprovalsPage();
  showToast('已同意，'+u.name+' 的'+_IA_CN[t]+'已加入 ✓','ok');
}
function iaReject(id){
  const rec=DB.pendingApprovals?.[id];
  if(!rec||rec.kind!=='instAdd'||rec.status!=='pending'){showToast('此申請已處理或不存在','warn');return;}
  const reason=prompt('不同意的原因（會顯示給學生，可留空）：','');
  if(reason===null)return;
  rec.status='rejected';rec.reviewReason=(reason||'').trim();rec.reviewedAt=new Date().toISOString();rec.reviewedBy=ST.user?.id||'admin';rec.reviewedByName=ST.user?.name||'管理員';
  fbSet('pendingApprovals',id,rec);
  renderPendingApprovalsPage();
  showToast('已回覆不同意（學生資料未更動）','ok');
}
function iaDelete(id){
  if(!confirm('確定刪除此紀錄？（不會影響學生已生效的樂器設定）'))return;
  delete DB.pendingApprovals[id];fbDelete('pendingApprovals',id);renderPendingApprovalsPage();
}
window.iaApprove=iaApprove;window.iaReject=iaReject;window.iaDelete=iaDelete;

// 渲染管理員審核頁
function renderPendingApprovalsPage(){
  const tab=document.getElementById('at-approvals');
  if(!tab)return;
  const all=Object.entries(DB.pendingApprovals||{}).filter(([id,r])=>r&&r.kind!=='disq'&&r.kind!=='instAdd'&&r.kind!=='teaAdd'&&r.kind!=='jsupChange'); // 扣考建議、樂器新增申請、老師自行新增名單另列
  const _dqUi=_dqCardsHtml();
  const pending=all.filter(([id,r])=>r.status==='pending');
  const handled=all.filter(([id,r])=>r.status!=='pending').sort((a,b)=>(b[1].reviewedAt||'').localeCompare(a[1].reviewedAt||''));
  // 更新 tab 標籤上的待審數量
  const _iaUi=_iaCardsHtml();
  const _taUi=_taCardsHtml();
  const _jcUi=_jcCardsHtml();
  _iaUpdateTabBadge();
  const fmtTime=iso=>{if(!iso)return '';try{const d=new Date(iso);return d.toLocaleString('zh-TW',{hour12:false});}catch(e){return iso;}};
  // 建立分頁內容
  const renderRow=([id,r])=>{
    const desc=_getApprovalDesc(r);
    const scoreColor=r.status==='rejected'?'var(--rust)':(r.status==='approved'?'var(--sage)':'var(--gold)');
    const statusBadge=r.status==='pending'
      ?'<span class="appr-st appr-pending">⏳ 待審核</span>'
      :(r.status==='approved'
        ?'<span class="appr-st appr-ok">✓ 已同意</span>'
        :`<span class="appr-st appr-no">✗ 已拒絕（${r.cap??89}分上限）</span>`);
    const reviewInfo=r.status!=='pending'
      ?`<div class="appr-review">${statusBadge} <span class="appr-meta">由 ${r.reviewedByName||r.reviewedBy||'-'} 於 ${fmtTime(r.reviewedAt)}</span></div>${r.status==='rejected'?`<div class="appr-reason"><span class="appr-reason-l">不同意原因：</span>${(r.reviewReason||'（未填寫說明）').replace(/</g,'&lt;')}</div>`:''}`
      :`<div class="appr-review">${statusBadge}</div>`;
    const actions=r.status==='pending'
      ?`<div class="appr-acts">
          <button class="btn btn-g btn-sm" onclick="approvePendingScore('${id}')">✓ 同意（維持原分數）</button>
          <button class="btn btn-d btn-sm" onclick="rejectPendingScore('${id}')">✗ 不同意（改為 ${r.kind==='jury'?(r.cap??89):89} 分）</button>
        </div>`
      :`<div class="appr-acts"><button class="btn btn-s btn-sm" onclick="deletePendingApproval('${id}')">🗑 刪除紀錄</button></div>`;
    return `<div class="appr-card ${r.status}">
      <div class="appr-head">
        <div>
          <span class="appr-type">${desc.typeLabel}</span>
          <strong class="appr-stu">${desc.stuName}</strong>
        </div>
        <div class="appr-score" style="color:${scoreColor}">${r.score}<span class="appr-score-u">分</span></div>
      </div>
      <div class="appr-detail">${desc.detail}</div>
      <div class="appr-reason"><span class="appr-reason-l">提交理由：</span>${(r.reason||'').replace(/</g,'&lt;')}</div>
      <div class="appr-meta">提交者：${r.submittedByName||r.submittedBy||'-'} ／ ${fmtTime(r.submittedAt)}</div>
      ${reviewInfo}
      ${actions}
    </div>`;
  };
  const pendingHTML=pending.length
    ? pending.map(renderRow).join('')
    : '<div class="appr-empty">目前沒有待審核的分數</div>';
  const handledHTML=handled.length
    ? handled.map(renderRow).join('')
    : '<div class="appr-empty">尚無已處理紀錄</div>';
  tab.innerHTML=_jcUi.html+_taUi.html+_iaUi.html+_dqUi.html+`
    <div class="card">
      <div class="card-t">📋 分數審核 — 待審核（${pending.length}）</div>
      <p style="font-size:13px;color:var(--muted);margin-bottom:14px;line-height:1.7">超過軟上限的分數會在此列出由您事後審核：<br>• <strong>現場評分</strong>超過該生年級上限（高一 ${DB.config.scoreCaps?.[1]??85} / 高二 ${DB.config.scoreCaps?.[2]??87} / 高三 ${DB.config.scoreCaps?.[3]??89} 分）→ 暫以年級上限計分，待審核。<br>• <strong>平時成績</strong>達 90 分（含）以上 → 分數已生效，列此事後審核。<br>同意 → 採用原分數；不同意 → 自動改為該項上限。<br>另外，所有分數一律不得超過 <strong>${DB.config.hardCap||95}</strong> 分（硬上限，輸入時直接擋下，不會進入審核）。<br><span style="color:var(--orange);font-size:12px">※ 平時評量（老師）：您按「不同意」時需填寫原因，老師重新整理後會在該生的評量卡片與頁面上方看到「未獲同意」與您的說明；現場評分（評審）不會收到通知，建議在所有評分結束後再統一處理。</span></p>
      <div style="background:var(--cream);border:1px dashed var(--gold);border-radius:var(--r);padding:10px 14px;margin-bottom:14px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
        <div style="font-size:12px;color:var(--muted);line-height:1.6">
          <strong style="color:var(--ink)">🔍 掃描既有 90+ 分紀錄</strong><br>
          若此審核機制建立前已有教師/評審給予 90 分（含）以上的分數，可點此按鈕掃描並回填至待審清單。
        </div>
        <button class="btn btn-p btn-sm" onclick="scanExistingHighScores()" style="white-space:nowrap">🔍 掃描既有 90+ 分</button>
      </div>
      <div style="background:#fff4f4;border:1px dashed var(--red);border-radius:var(--r);padding:10px 14px;margin-bottom:14px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
        <div style="font-size:12px;color:var(--muted);line-height:1.6">
          <strong style="color:var(--red)">⚠ 修正既有超過 ${DB.config.hardCap||95} 分的分數</strong><br>
          硬上限機制建立前若已有分數超過 ${DB.config.hardCap||95} 分（現場評分＋平時成績），可點此一次掃描並全部改為 ${DB.config.hardCap||95} 分。
        </div>
        <button class="btn btn-d btn-sm" onclick="fixOverHardCapScores()" style="white-space:nowrap">⚠ 修正超過 ${DB.config.hardCap||95} 分</button>
      </div>
      <div class="appr-list">${pendingHTML}</div>
    </div>
    <div class="card" style="margin-top:18px">
      <div class="card-t">歷史紀錄 — 已處理（${handled.length}）</div>
      <div class="appr-list">${handledHTML}</div>
    </div>
  `;
}
window.renderPendingApprovalsPage=renderPendingApprovalsPage;


// ════════════════════════════════════════════════
// TEACHER SUB-TAB SWITCHING
// ════════════════════════════════════════════════
function switchTeaSubTab(key,el){
  document.querySelectorAll('#tea-sub-tabs .tab').forEach(t=>t.classList.remove('on'));
  if(el)el.classList.add('on');
  const overviewDiv=document.getElementById('tea-overview');
  const wizardDiv=document.getElementById('tea-wizard');
  const signupDiv=document.getElementById('tea-jury-signup');
  if(overviewDiv)overviewDiv.style.display=(key==='assess'?'block':'none');
  if(wizardDiv)wizardDiv.style.display='none';
  if(signupDiv)signupDiv.style.display=(key==='signup'?'block':'none');
  if(key==='signup')renderJurySignupPage();
}
window.switchTeaSubTab=switchTeaSubTab;

function updateJurySignupTabVisibility(){
  const tab=document.getElementById('tsub-signup');
  if(!tab)return;
  const accVal=DB.config.teacherAccess?.['jury-signup'];
  // admin 永遠看得到；teacher 依設定；false = 隱藏
  if(ST.role==='admin'){tab.style.display='';return;}
  if(accVal===false){
    tab.style.display='none';
    // 若目前正顯示報名區，切回平時評量
    if(document.getElementById('tea-jury-signup')?.style.display==='block'){
      const assessTab=document.getElementById('tsub-assess');
      switchTeaSubTab('assess',assessTab);
    }
  } else {
    tab.style.display='';
  }
}
window.updateJurySignupTabVisibility=updateJurySignupTabVisibility;

// ════════════════════════════════════════════════
// JURY SIGNUP — TEACHER SIDE
// ════════════════════════════════════════════════

function fmtRoomDt(r){
  const _WD=['日','一','二','三','四','五','六'];
  const fmt=dt=>{
    if(!dt)return '';
    const d=new Date(dt);if(isNaN(d))return dt;
    const wd=_WD[d.getDay()];
    const y=d.getFullYear();
    const mm=String(d.getMonth()+1).padStart(2,'0');
    const dd2=String(d.getDate()).padStart(2,'0');
    const hh=String(d.getHours()).padStart(2,'0');
    const mi=String(d.getMinutes()).padStart(2,'0');
    return `${y}/${mm}/${dd2}（${wd}）${hh}:${mi}`;
  };
  const fmtTimeOnly=dt=>{
    if(!dt)return '';
    const d=new Date(dt);if(isNaN(d))return dt;
    return String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0');
  };
  if(r.dateStart&&r.dateEnd){
    const ds=new Date(r.dateStart),de=new Date(r.dateEnd);
    const sameDay=!isNaN(ds)&&!isNaN(de)&&ds.getFullYear()===de.getFullYear()&&ds.getMonth()===de.getMonth()&&ds.getDate()===de.getDate();
    if(sameDay)return fmt(r.dateStart)+' ～ '+fmtTimeOnly(r.dateEnd);
    return fmt(r.dateStart)+' ～ '+fmt(r.dateEnd);
  }
  if(r.dateStart)return fmt(r.dateStart);
  return '日期待定';
}

// ★ 送出後：渲染已報名的考場確認摘要
// ════════════════════════════════════════════════
// ★ 期末考評分報名「鎖定」：接近考試時由管理員鎖定，老師只能檢視自己勾選的考場，無法再修改
// ════════════════════════════════════════════════
// ════════════════════════════════════════════════
// ★ 連動考場群組：需要「一起評分」的考場（例如同一天的鋼琴 A、B 考場）。
//   老師勾選群組內任何一個考場，群組內所有考場會一起套用相同選擇；實際由哪一考場評分，之後由管理員分配（_assigned）。
// ════════════════════════════════════════════════
function _jsupGroups(){return (DB.config.jurySignupGroups||[]).filter(g=>g&&Array.isArray(g.roomIds)&&g.roomIds.filter(id=>DB.rooms.some(r=>r.id===id)).length>=2);}
function _jsupGroupOf(roomId){return _jsupGroups().find(g=>g.roomIds.includes(roomId))||null;}
function _jsupGroupRooms(g){return g.roomIds.map(id=>DB.rooms.find(r=>r.id===id)).filter(Boolean);}
function _jsupCloneRoomData(d){return JSON.parse(JSON.stringify(d||{}));}
// 載入畫面前：把同群組各考場的資料統一（以第一個有填的為準）
function _jsupNormalizeLinks(tid){
  const su=DB.jurySignup[tid];if(!su)return;
  _jsupGroups().forEach(g=>{
    const rooms=_jsupGroupRooms(g);
    const src=rooms.find(r=>su[r.id]&&su[r.id].optId);if(!src)return;
    rooms.forEach(r=>{if(r.id!==src.id)su[r.id]=_jsupCloneRoomData(su[src.id]);});
  });
}
// 填寫中：以「畫面上有這一列的考場（代表）」為準，同步給同群組其他考場
function _jsupApplyLinks(tid){
  const su=DB.jurySignup[tid];if(!su)return;
  _jsupGroups().forEach(g=>{
    const rooms=_jsupGroupRooms(g);
    const src=rooms.find(r=>document.getElementById('jsup-row-'+r.id))||rooms.find(r=>su[r.id]&&su[r.id].optId)||rooms[0];
    if(!src)return;
    rooms.forEach(r=>{if(r.id!==src.id)su[r.id]=_jsupCloneRoomData(su[src.id]);});
  });
}
function _jsupLocked(){return ST.role==='teacher'&&!!DB.config.jurySignupLocked;}
// 送出／修改前向資料庫再確認一次（老師的畫面可能是鎖定前就開著的舊資料）
async function _jsupFreshLock(){
  try{
    const d=window._FB&&window._FB._get?await window._FB._get('jurySignupConfig/main'):null;
    if(d&&d.locked!==undefined){DB.config.jurySignupLocked=!!d.locked;return !!d.locked;}
  }catch(e){}
  return !!DB.config.jurySignupLocked;
}
function _jsupLockNote(){
  const at=DB.config.jurySignupLockedAt?new Date(DB.config.jurySignupLockedAt).toLocaleString('zh-TW',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}):'';
  return `<div style="display:flex;align-items:center;gap:10px;margin-bottom:14px;padding:12px 16px;background:#fdecea;border:1px solid var(--rust);border-left:4px solid var(--rust);border-radius:var(--r);font-size:13px;line-height:1.7">
    <span style="font-size:20px">🔒</span><span><strong>期末考評分報名已鎖定</strong>${at?`（${at}）`:''}：目前僅供檢視，無法再修改。如需更動請直接聯絡音樂科辦。</span></div>`;
}
function _jsupAssignedHtml(tid){
  const as=(DB.jurySignup[tid]||{})._assigned||{};
  const rows=_jsupGroups().map(g=>{
    const rid=as[g.id];if(!rid)return '';
    if(rid==='__all__'){
      const rs=_jsupGroupRooms(g);
      return `<div style="padding:6px 0;font-size:13px">📌 <strong>${escHtml(g.name||'連動考場')}</strong>：<strong style="color:var(--sage)">所有考場皆需評分</strong>${rs.map(r=>`<div style="margin:3px 0 0 22px;font-size:12px">・${escHtml(r.name)}　🗓 ${fmtRoomDt(r)}${r.location?'　📍 '+escHtml(r.location):''}</div>`).join('')}</div>`;
    }
    const r=DB.rooms.find(x=>x.id===rid);if(!r)return '';
    return `<div style="padding:6px 0;font-size:13px">📌 <strong>${escHtml(g.name||'連動考場')}</strong>：您被分配至 <strong style="color:var(--sage)">${escHtml(r.name)}</strong>　🗓 ${fmtRoomDt(r)}${r.location?'　📍 '+escHtml(r.location):''}</div>`;
  }).join('');
  return rows?`<div style="background:#f0faf2;border:2px solid var(--sage);border-radius:var(--r);padding:12px 18px;margin-bottom:14px"><div style="font-weight:700;font-size:13px;margin-bottom:4px">✅ 科辦已分配評分考場</div>${rows}</div>`:'';
}
function _jsupRenderLockedView(tid){
  const summaryEl=document.getElementById('jsup-submitted-summary'),formEl=document.getElementById('jsup-form-area');
  if(!summaryEl||!formEl)return;
  const existing=DB.jurySignup[tid]||{};
  const statusEl=document.getElementById('jsup-submit-status');
  if(statusEl)statusEl.innerHTML='<span style="color:var(--rust)">🔒 已鎖定（僅供檢視）</span>';
  if(existing._submitted){_renderJsupSubmittedSummary(tid);return;}
  formEl.style.display='none';summaryEl.style.display='block';
  summaryEl.innerHTML=_jsupLockNote()+`<div style="padding:16px 18px;background:var(--cream);border:1px solid var(--border);border-radius:var(--r);font-size:13px;line-height:1.9">您目前<strong>尚未送出</strong>期末考評分報名，且報名已鎖定。<br>如您需要參與評分或有任何更動，請直接聯絡音樂科辦。</div>`;
}
// ── 老師修改已送出報名 → 通知後台 ──
function _jsupRoomState(rd){
  if(!rd||!rd.optId)return '';
  const opt=(DB.config.jurySignupOptions||[]).find(o=>o.id===rd.optId);
  let t=opt?opt.label:rd.optId;
  if(opt&&opt.isAttend&&rd.phone)t+='（手機 '+rd.phone+'）';
  if(opt&&opt.isSub){const sr=DB.rooms.find(r=>r.id===rd.subRoomId);t+='（代評：'+(rd.subName||'')+' '+(rd.subPhone||'')+(sr?'，代評考場 '+sr.name:'')+'）';}
  if(rd.optText)t+='（說明：'+rd.optText+'）';
  return t;
}
function _jsupSnapshot(rec){
  const snap={};
  DB.rooms.forEach(r=>{const rd=(rec||{})[r.id];if(rd&&rd.optId)snap[r.id]={optId:rd.optId,phone:rd.phone||'',subName:rd.subName||'',subPhone:rd.subPhone||'',subRoomId:rd.subRoomId||'',optText:rd.optText||''};});
  snap._globalNote=(rec&&rec._globalNote)||'';
  return snap;
}
function _jsupDiff(prev,cur){
  const out=[];
  DB.rooms.forEach(r=>{
    const a=_jsupRoomState(prev&&prev[r.id]),b=_jsupRoomState(cur&&cur[r.id]);
    if(a!==b)out.push({room:r.name,from:a||'（未選）',to:b||'（未選）'});
  });
  if(((prev&&prev._globalNote)||'')!==((cur&&cur._globalNote)||''))out.push({room:'補充說明',from:(prev&&prev._globalNote)||'（空）',to:(cur&&cur._globalNote)||'（空）'});
  return out;
}
function _jsupNotifyChange(tid,changes){
  const me=DB.users.find(u=>u.id===tid)||ST.user||{};
  const id='jc_'+tid+'_'+Date.now();
  const rec={kind:'jsupChange',tid,teacherName:me.name||ST.user?.name||'',changes,status:'pending',submittedAt:new Date().toISOString(),reviewedAt:'',reviewedByName:''};
  if(!DB.pendingApprovals)DB.pendingApprovals={};
  DB.pendingApprovals[id]=rec;
  try{fbSet('pendingApprovals',id,rec);}catch(e){console.warn('[jsupChange] 通知寫入失敗',e);}
}
function _renderJsupSubmittedSummary(tid){
  const summaryEl=document.getElementById('jsup-submitted-summary');
  const formEl=document.getElementById('jsup-form-area');
  if(!summaryEl||!formEl)return;

  const existing=DB.jurySignup[tid]||{};
  if(!existing._submitted){
    summaryEl.style.display='none';
    formEl.style.display='block';
    return;
  }

  formEl.style.display='none';
  summaryEl.style.display='block';

  const opts=DB.config.jurySignupOptions||[];
  const submittedAt=existing._submittedAt
    ?new Date(existing._submittedAt).toLocaleString('zh-TW',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})
    :'';

  // 只取有選擇選項的考場
  const selectedRooms=DB.rooms.filter(r=>existing[r.id]?.optId);
  const skippedRooms=DB.rooms.filter(r=>!existing[r.id]?.optId);

  const roomCards=selectedRooms.map(r=>{
    const rd=existing[r.id]||{};
    const opt=opts.find(o=>o.id===rd.optId);
    const optLabel=opt?.label||rd.optId||'—';
    const isAttend=opt?.isAttend;
    const isSub=opt?.isSub;

    // 狀態顏色
    const statusColor=isAttend?'var(--sage)':isSub?'var(--rust)':'var(--orange)';
    const statusBg=isAttend?'rgba(61,92,56,.08)':isSub?'rgba(139,51,34,.08)':'rgba(202,111,30,.08)';
    const statusIcon=isAttend?'✅':isSub?'🔄':'📌';

    // 考場日期時間
    const dtStr=fmtRoomDt(r);

    // 額外資訊
    let extraHtml='';
    if(isAttend&&rd.phone){
      extraHtml+=`<div style="margin-top:6px;font-size:12px;color:var(--muted)">📱 聯絡電話：<strong style="color:var(--ink)">${rd.phone}</strong></div>`;
    }
    if(isSub){
      if(rd.subName) extraHtml+=`<div style="margin-top:6px;font-size:12px;color:var(--muted)">代評老師：<strong style="color:var(--ink)">${rd.subName}</strong></div>`;
      if(rd.subPhone) extraHtml+=`<div style="margin-top:2px;font-size:12px;color:var(--muted)">代評手機：<strong style="color:var(--ink)">${rd.subPhone}</strong></div>`;
      if(rd.subRoomId){
        const subRoom=DB.rooms.find(rr=>rr.id===rd.subRoomId);
        if(subRoom) extraHtml+=`<div style="margin-top:2px;font-size:12px;color:var(--muted)">代評考場：<strong style="color:var(--ink)">${subRoom.name}</strong></div>`;
      }
    }
    if(rd.optText){
      extraHtml+=`<div style="margin-top:6px;font-size:12px;color:var(--muted)">說明：${rd.optText}</div>`;
    }

    return `<div style="border:1px solid var(--border);border-left:4px solid ${statusColor};border-radius:var(--r);padding:14px 16px;background:${statusBg}">
      <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:6px">
        <div>
          <span style="font-size:14px;font-weight:700;color:var(--ink)">${r.name}</span>
          ${r.location?`<span style="font-family:'DM Mono',monospace;font-size:9px;color:var(--muted);margin-left:8px">📍 ${r.location}</span>`:''}
        </div>
        <span style="font-family:'DM Mono',monospace;font-size:9px;font-weight:700;color:${statusColor};background:${statusBg};border:1px solid ${statusColor};padding:2px 10px;border-radius:20px">${statusIcon} ${optLabel}</span>
      </div>
      <div style="font-family:'DM Mono',monospace;font-size:10px;color:var(--muted)">🗓 ${dtStr}</div>
      ${extraHtml}
    </div>`;
  }).join('');

  // 未填考場列表（若有）
  const skippedHtml=skippedRooms.length
    ?`<div style="margin-top:12px;padding:10px 14px;background:var(--cream);border-radius:var(--r);border:1px solid var(--border)">
        <div style="font-family:'DM Mono',monospace;font-size:9px;color:var(--muted);margin-bottom:6px">以下考場未填寫狀態（略過）</div>
        <div style="display:flex;flex-wrap:wrap;gap:6px">${skippedRooms.map(r=>`<span style="font-family:'DM Mono',monospace;font-size:9px;padding:2px 10px;border:1px solid var(--border);border-radius:20px;background:var(--white);color:var(--muted)">${r.name}</span>`).join('')}</div>
      </div>`
    :'';

  // 全域補充說明
  const globalNoteHtml=existing._globalNote
    ?`<div style="margin-top:12px;padding:10px 14px;background:var(--cream);border-radius:var(--r);border:1px solid var(--border)">
        <div style="font-family:'DM Mono',monospace;font-size:9px;color:var(--muted);margin-bottom:4px">補充說明</div>
        <div style="font-size:13px;line-height:1.8;color:var(--ink)">${existing._globalNote}</div>
      </div>`
    :'';

  summaryEl.innerHTML=(_jsupLocked()?_jsupLockNote():'')+_jsupAssignedHtml(tid)+`
    <div style="background:#f0faf2;border:2px solid var(--sage);border-radius:var(--r);padding:18px 20px;margin-bottom:14px">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:16px;flex-wrap:wrap">
        <span style="font-size:22px">✅</span>
        <div>
          <div style="font-family:'DM Mono',monospace;font-size:11px;font-weight:700;color:var(--sage);letter-spacing:1px">報名已確認送出</div>
          ${submittedAt?`<div style="font-family:'DM Mono',monospace;font-size:9px;color:var(--muted);margin-top:2px">送出時間：${submittedAt}</div>`:''}
        </div>
        ${_jsupLocked()?'<span style="margin-left:auto;font-family:\'DM Mono\',monospace;font-size:10px;color:var(--rust)">🔒 已鎖定，僅供檢視</span>':'<button class="btn btn-s btn-sm" style="margin-left:auto" onclick="_jsupReopenForm()">✏ 修改報名內容</button>'}
      </div>
      <div style="font-family:'DM Mono',monospace;font-size:9px;letter-spacing:2px;color:var(--sage);margin-bottom:10px">
        您已報名的考場：<strong style="font-size:13px;color:var(--gold)">${selectedRooms.length}</strong>${_jsupLocked()?' 個':' / 共 '+DB.rooms.length+' 個考場'}
      </div>
      <div style="display:flex;flex-direction:column;gap:10px">
        ${roomCards||'<div style="font-size:13px;color:var(--muted)">尚無勾選任何考場</div>'}
      </div>
      ${_jsupLocked()?'':skippedHtml}
      ${globalNoteHtml}
    </div>`;
}
window._renderJsupSubmittedSummary=_renderJsupSubmittedSummary;

// 允許教師修改已送出的報名（重新開啟填報區）
// ★ 修正：原本只把空白的填報區「顯示」出來，沒有把考場與選項畫出來，所以看起來什麼都不能改。
//   現在會完整畫出所有考場與目前的選擇（可改參加與否、改勾其他考場），並提供「取消修改」。
function _jsupEditBanner(show){
  const formEl=document.getElementById('jsup-form-area');if(!formEl)return;
  let b=document.getElementById('jsup-edit-banner');
  if(!b){
    b=document.createElement('div');b.id='jsup-edit-banner';
    b.style.cssText='display:none;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:14px;padding:12px 16px;background:#fff8e6;border:1px solid var(--gold);border-left:4px solid var(--gold);border-radius:var(--r);font-size:13px;line-height:1.7';
    b.innerHTML='<span>✎ <strong>您正在修改已送出的報名</strong>：原本的選擇都已帶入，可改參加與否、也可勾選其他考場。<strong>每次選擇後會自動送出更新</strong>，不需要再按確認；改完可按「完成」回到摘要。</span><button type="button" class="btn btn-g btn-sm" onclick="submitJurySignup()">✓ 完成</button>';
    formEl.insertBefore(b,formEl.firstChild);
  }
  b.style.display=show?'flex':'none';
}
function _jsupReopenForm(){
  const tid=ST.user?.id;if(!tid)return;
  if(_jsupLocked()){showToast('報名已由管理員鎖定，無法修改','err');renderJurySignupPage();return;}
  // 備份已送出的內容，取消修改時還原
  try{window._jsupBackup=JSON.parse(JSON.stringify(DB.jurySignup[tid]||{}));}catch(e){window._jsupBackup=null;}
  window._jsupEditing=true;
  renderJurySignupPage(true);
  _jsupEditBanner(true);
  try{window.scrollTo({top:0,behavior:'smooth'});}catch(e){}
  showToast('已帶入原本的選擇，選擇後會自動送出更新','');
}
function cancelJsupEdit(){
  const tid=ST.user?.id;if(!tid)return;
  if(window._jsupBackup)DB.jurySignup[tid]=window._jsupBackup;
  window._jsupBackup=null;window._jsupEditing=false;
  _jsupEditBanner(false);
  _renderJsupSubmittedSummary(tid);
}
window._jsupReopenForm=_jsupReopenForm;window.cancelJsupEdit=cancelJsupEdit;

// ★ 取得某位教師「專長」對應的考場；沒設定專長或比對不到時回傳全部（避免空白）
function _jsupRoomsForTeacherObj(t){
  const man=t&&DB.teacherJuryRooms&&DB.teacherJuryRooms[t.id];
  if(Array.isArray(man)){ // ★ 管理員手動指定（可複選；空陣列＝此教師不需報名任何考場）
    return {rooms:DB.rooms.filter(r=>man.includes(r.id)),filtered:true,manual:true};
  }
  return _jsupAutoRoomsForTeacher(t);
}
function _jsupAutoRoomsForTeacher(t){
  const all=DB.rooms.slice();
  const specs=(t&&t.specialtyInsts)||[];
  if(!specs.length)return {rooms:all,filtered:false};
  const cats=DB.instruments.categories||[],items=DB.instruments.items||[];
  const isCatId=id=>cats.some(c=>c.id===id)&&!items.some(i=>i.id===id);
  const anyConfigured=all.some(r=>!_roomExamSpec(r).empty);
  const snap=DB.savedScheduleSnapshot||{};
  const hit=all.filter(r=>{
    const sp=_roomExamSpec(r);
    if(!sp.empty){ // 考場有設定考試樂器（或舊大項）：專長是細項→看樂器；專長是大項→看大項
      return specs.some(id=>isCatId(id)?sp.cats.has(id):sp.insts.has(id));
    }
    // 完全未設定的考場：才參考已儲存排程名單
    return (snap[r.id]||[]).some(e=>specs.some(id=>isCatId(id)?e.catId===id:e.instId===id));
  });
  if(hit.length)return {rooms:hit,filtered:true};
  // 比不到：若全站都還沒設定任何考場的考試樂器，暫時顯示全部；否則明確告知「沒有對應考場」
  return anyConfigured?{rooms:[],filtered:true,none:true}:{rooms:all,filtered:false};
}
// ★ 這位教師是否「該填」此考場（專長對應，或已經填過就保留紀錄）
function _jsupShouldFill(t,roomId){
  const su=DB.jurySignup[t.id]||{};
  if(su[roomId]?.optId)return true;
  return _jsupRoomsForTeacherObj(t).rooms.some(r=>r.id===roomId);
}
function _jsupRoomsForTeacher(){
  if(ST.role!=='teacher')return {rooms:DB.rooms.slice(),filtered:false};
  const me=DB.users.find(u=>u.id===ST.user?.id)||ST.user||{};
  return _jsupRoomsForTeacherObj(me);
}
function renderJurySignupPage(forceForm){
  // 說明文字
  const noteEl=document.getElementById('jsup-note-text');
  if(noteEl)noteEl.textContent=DB.config.jurySignupNote||'';

  const tid=ST.user?.id;
  const existing=DB.jurySignup[tid]||{};
  const opts=DB.config.jurySignupOptions||[];

  // ★ 後台已鎖定：只顯示老師自己勾選的考場資訊（唯讀）
  if(_jsupLocked()){_jsupRenderLockedView(tid);return;}

  // ★ 已送出時顯示確認摘要，隱藏填報區（forceForm＝老師按「修改報名內容」：要把填報區內容完整畫出來）
  if(forceForm){
    const _s=document.getElementById('jsup-submitted-summary'),_f=document.getElementById('jsup-form-area');
    if(_s)_s.style.display='none';if(_f)_f.style.display='block';
  }else{
    _renderJsupSubmittedSummary(tid);
    if(existing._submitted)return; // 已送出則不渲染填報區內容
  }

  // 已送出狀態
  const statusEl=document.getElementById('jsup-submit-status');
  if(statusEl){
    if(existing._submitted){
      const d=existing._submittedAt?new Date(existing._submittedAt).toLocaleString('zh-TW',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):'';
      statusEl.innerHTML=`<span style="color:var(--sage)">✓ 已送出 ${d}</span>`;
    }else if(existing._draft){
      statusEl.innerHTML=`<span style="color:var(--orange)">草稿已暫存</span>`;
    }else{
      statusEl.innerHTML=`<span style="color:var(--muted)">尚未填寫</span>`;
    }
  }

  // ★ 沒有任何對應專長的考場：明確說明，不要顯示不相干的考場
  {
    const _m=_jsupRoomsForTeacher();
    if(!_m.rooms.length){
      const ig=document.getElementById('jsup-info-grid');if(ig)ig.innerHTML='';
      const rb=document.getElementById('jsup-rows-body');
      if(rb)rb.innerHTML='<div style="padding:16px;background:var(--cream);border-left:3px solid var(--gold);font-size:13px;line-height:1.9">目前沒有與您專長對應的考場可報名。<br>若您應參與評分，請洽管理員：到「考場管理」確認各考場的考試樂器，或在「教師名單 → 修別／考場」手動指定您可報名的考場。</div>';
      return;
    }
  }
  // ── ① 考場資訊卡片 ──
  const infoGrid=document.getElementById('jsup-info-grid');
  if(infoGrid){
    infoGrid.innerHTML=_jsupRoomsForTeacher().rooms.map(r=>{
      const fmtDtStart=dt=>{if(!dt)return '';const d=new Date(dt);return isNaN(d)?dt:d.toLocaleString('zh-TW',{year:'numeric',month:'2-digit',day:'2-digit',weekday:'short'});};
      const fmtTime=dt=>{if(!dt)return '';const d=new Date(dt);return isNaN(d)?dt:d.toLocaleTimeString('zh-TW',{hour:'2-digit',minute:'2-digit'});};
      const dateStr=r.dateStart?fmtDtStart(r.dateStart):'日期待定';
      const timeStr=r.dateStart?(fmtTime(r.dateStart)+(r.dateEnd?' ～ '+fmtTime(r.dateEnd):'')):'';
      return `<div class="jsup-info-card">
        <div class="jsup-info-h">
          <div class="jsup-info-name">${r.name}</div>
          ${r.location?`<div class="jsup-info-loc">📍 ${r.location}</div>`:''}
        </div>
        <div class="jsup-info-b">
          <div class="jsup-info-dt-label">考試日期</div>
          <div class="jsup-info-dt">${dateStr}</div>
          ${timeStr?`<div class="jsup-info-dt-label" style="margin-top:6px">考試時間</div><div class="jsup-info-dt">${timeStr}</div>`:''}
        </div>
      </div>`;
    }).join('');
  }

  // ── ② 選項填報列 ──
  const rowsBody=document.getElementById('jsup-rows-body');
  if(!rowsBody)return;

  _jsupNormalizeLinks(tid);
  _jsupSetHint(forceForm||existing._submitted?'':'<span style="color:var(--muted)">請選擇各考場的出席狀態，選好後<strong>會自動送出</strong>，不需要再按確認。</span>');
  // ★ 連動群組合併成一列（代表考場＝老師看得到的第一個）
  const _vis=_jsupRoomsForTeacher().rooms;
  const _seen=new Set();const _units=[];
  _vis.forEach(r0=>{
    if(_seen.has(r0.id))return;
    const g=_jsupGroupOf(r0.id);
    if(!g){_seen.add(r0.id);_units.push({r:r0,members:[r0],g:null});return;}
    const members=_jsupGroupRooms(g);members.forEach(m=>_seen.add(m.id));
    const primary=members.find(m=>_vis.some(v=>v.id===m.id))||members[0];
    _units.push({r:primary,members,g});
  });
  rowsBody.innerHTML=_units.map(({r,members,g})=>{
    const rd=existing[r.id]||{};
    const chosenOpt=rd.optId||'';

    // 選項按鈕列
    const optBtns=opts.map(opt=>{
      let cls='jsup-opt-btn';
      if(chosenOpt===opt.id){
        cls+=(opt.isAttend?' active-attend':opt.isSub?' active-sub':' active-other');
      }
      return `<button class="${cls}" id="jsup-optbtn-${r.id}-${opt.id}" onclick="jsupPickOpt('${r.id}','${opt.id}')">${opt.label}</button>`;
    }).join('');

    // 展開的額外欄位（依選項類型）
    const chosenOptObj=opts.find(o=>o.id===chosenOpt);
    let expandHtml='';
    if(chosenOpt&&chosenOptObj){
      if(chosenOptObj.isAttend){
        // 確認參加 → 填手機號
        expandHtml=`<div class="jsup-expand" id="jsup-expand-${r.id}">
          <div style="font-family:DM Mono,monospace;font-size:9px;color:var(--sage);letter-spacing:1px;margin-bottom:8px">✓ 確認參加 — 請留下您的手機號碼</div>
          <div class="fr" style="margin:0">
            <div class="fg" style="max-width:240px">
              <label>手機號碼（必填）</label>
              <input type="tel" id="jsup-phone-${r.id}" value="${rd.phone||''}" placeholder="09XX-XXX-XXX" oninput="jsupDraftSave()">
            </div>
          </div>
        </div>`;
      }else if(chosenOptObj.isSub){
        // 代評 → 填代評老師資訊
        const subRoomOpts=DB.rooms.map(rr=>`<option value="${rr.id}" ${rd.subRoomId===rr.id?'selected':''}>${rr.name}　${fmtRoomDt(rr)}</option>`).join('');
        expandHtml=`<div class="jsup-expand" id="jsup-expand-${r.id}">
          <div style="font-family:DM Mono,monospace;font-size:9px;color:var(--rust);letter-spacing:1px;margin-bottom:10px">⚡ 請填寫代評老師資訊</div>
          <div class="fr" style="margin:0;flex-wrap:wrap;gap:10px">
            <div class="fg" style="min-width:150px;flex:1">
              <label>代評老師姓名（必填）</label>
              <input type="text" id="jsup-subname-${r.id}" value="${rd.subName||''}" placeholder="代評老師姓名" oninput="jsupDraftSave()">
            </div>
            <div class="fg" style="min-width:150px;flex:1">
              <label>代評老師手機號（必填）</label>
              <input type="tel" id="jsup-subphone-${r.id}" value="${rd.subPhone||''}" placeholder="09XX-XXX-XXX" oninput="jsupDraftSave()">
            </div>
          </div>
          <div class="fg" style="margin-top:10px">
            <label>代評老師負責的考場（必選）</label>
            <select id="jsup-subroom-${r.id}" onchange="jsupDraftSave()">
              <option value="">— 請選考場 —</option>
              ${subRoomOpts}
            </select>
          </div>
        </div>`;
      }else if(chosenOptObj.hasText){
        // 有附加說明欄
        expandHtml=`<div class="jsup-expand" id="jsup-expand-${r.id}">
          <div class="fg" style="margin:0">
            <label>請填寫說明</label>
            <textarea id="jsup-opttext-${r.id}" style="width:100%;padding:8px;border:1px solid var(--border);border-radius:var(--r);font-size:13px;min-height:56px;outline:none;resize:vertical;background:var(--paper)" oninput="jsupDraftSave()">${rd.optText||''}</textarea>
          </div>
        </div>`;
      }
    }

    // 狀態badge
    const badgeCls=!chosenOpt?'jsup-status-none':(chosenOptObj?.isAttend?'jsup-status-attend':chosenOptObj?.isSub?'jsup-status-sub':'jsup-status-other');
    const badgeLabel=!chosenOpt?'尚未選擇':(chosenOptObj?.label||chosenOpt);

    const linkHead=g?`<div class="jsup-row-head" style="flex-wrap:wrap">
        <span class="jsup-row-name">🔗 ${members.map(m=>escHtml(m.name)).join('、')}</span>
        <span class="jsup-status-badge ${badgeCls}" id="jsup-badge-${r.id}" style="margin-left:auto">${badgeLabel}</span>
      </div>
      <div style="padding:2px 14px 8px;font-size:12px;line-height:1.8;color:var(--muted)">${members.map(m=>'🗓 '+escHtml(m.name)+'　'+fmtRoomDt(m)).join('<br>')}</div>
      <div style="margin:0 14px 10px;padding:8px 12px;background:#e8f4fd;border-left:3px solid var(--steel);font-size:12px;line-height:1.7">🔗 <strong>這些考場需一起評分</strong>：您選擇一次，就會同時套用到以上所有考場；實際由哪一個考場評分，之後由科辦統一分配。</div>`
      :`<div class="jsup-row-head">
        <span class="jsup-row-name">${r.name}</span>
        <span class="jsup-row-dt">🗓 ${fmtRoomDt(r)}</span>
        <span class="jsup-status-badge ${badgeCls}" id="jsup-badge-${r.id}" style="margin-left:auto">${badgeLabel}</span>
      </div>`;
    return `<div class="jsup-row" id="jsup-row-${r.id}">
      ${linkHead}
      <div class="jsup-row-opts">${optBtns}</div>
      ${expandHtml}
    </div>`;
  }).join('');

  // 全域補充說明
  const gnote=document.getElementById('jsup-global-note');
  if(gnote)gnote.value=existing._globalNote||'';
}
window.renderJurySignupPage=renderJurySignupPage;

// 點選選項按鈕
function jsupPickOpt(roomId,optId){
  if(_jsupLocked()){showToast('報名已由管理員鎖定，無法修改','err');return;}
  const opts=DB.config.jurySignupOptions||[];
  const opt=opts.find(o=>o.id===optId);
  if(!opt)return;
  const tid=ST.user?.id;
  if(!DB.jurySignup[tid])DB.jurySignup[tid]={};
  if(!DB.jurySignup[tid][roomId])DB.jurySignup[tid][roomId]={};

  // 若已選同一選項，取消（toggle）
  const wasChosen=DB.jurySignup[tid][roomId].optId===optId;
  DB.jurySignup[tid][roomId].optId=wasChosen?'':optId;

  _jsupApplyLinks(tid); // ★ 連動考場同步
  _jsupAutoSubmitSoon(250); // ★ 選完立即自動送出（有必填欄位未填時會提示，填好後再送）
  // 更新按鈕樣式
  opts.forEach(o=>{
    const btn=document.getElementById(`jsup-optbtn-${roomId}-${o.id}`);
    if(!btn)return;
    btn.className='jsup-opt-btn';
    if(!wasChosen&&o.id===optId){
      btn.className+=(o.isAttend?' active-attend':o.isSub?' active-sub':' active-other');
    }
  });

  // 更新badge
  const badge=document.getElementById(`jsup-badge-${roomId}`);
  if(badge){
    const cur=wasChosen?null:opt;
    badge.textContent=cur?cur.label:'尚未選擇';
    badge.className='jsup-status-badge '+(cur?(cur.isAttend?'jsup-status-attend':cur.isSub?'jsup-status-sub':'jsup-status-other'):'jsup-status-none');
  }

  // 展開/收起額外欄
  const row=document.getElementById(`jsup-row-${roomId}`);
  const oldExpand=document.getElementById(`jsup-expand-${roomId}`);
  if(oldExpand)oldExpand.remove();

  const newOptId=wasChosen?'':optId;
  const newOpt=wasChosen?null:opt;
  if(newOpt){
    let expandHtml='';
    const rd=DB.jurySignup[tid][roomId]||{};
    if(newOpt.isAttend){
      expandHtml=`<div class="jsup-expand" id="jsup-expand-${roomId}">
        <div style="font-family:DM Mono,monospace;font-size:9px;color:var(--sage);letter-spacing:1px;margin-bottom:8px">✓ 確認參加 — 請留下您的手機號碼</div>
        <div class="fr" style="margin:0">
          <div class="fg" style="max-width:240px">
            <label>手機號碼（必填）</label>
            <input type="tel" id="jsup-phone-${roomId}" value="${rd.phone||''}" placeholder="09XX-XXX-XXX" oninput="jsupDraftSave()">
          </div>
        </div>
      </div>`;
    }else if(newOpt.isSub){
      const subRoomOpts=DB.rooms.map(rr=>`<option value="${rr.id}" ${rd.subRoomId===rr.id?'selected':''}>${rr.name}　${fmtRoomDt(rr)}</option>`).join('');
      expandHtml=`<div class="jsup-expand" id="jsup-expand-${roomId}">
        <div style="font-family:DM Mono,monospace;font-size:9px;color:var(--rust);letter-spacing:1px;margin-bottom:10px">⚡ 請填寫代評老師資訊</div>
        <div class="fr" style="margin:0;flex-wrap:wrap;gap:10px">
          <div class="fg" style="min-width:150px;flex:1">
            <label>代評老師姓名（必填）</label>
            <input type="text" id="jsup-subname-${roomId}" value="${rd.subName||''}" placeholder="代評老師姓名" oninput="jsupDraftSave()">
          </div>
          <div class="fg" style="min-width:150px;flex:1">
            <label>代評老師手機號（必填）</label>
            <input type="tel" id="jsup-subphone-${roomId}" value="${rd.subPhone||''}" placeholder="09XX-XXX-XXX" oninput="jsupDraftSave()">
          </div>
        </div>
        <div class="fg" style="margin-top:10px">
          <label>代評老師負責的考場（必選）</label>
          <select id="jsup-subroom-${roomId}" onchange="jsupDraftSave()">
            <option value="">— 請選考場 —</option>
            ${DB.rooms.map(rr=>`<option value="${rr.id}">${rr.name}　${fmtRoomDt(rr)}</option>`).join('')}
          </select>
        </div>
      </div>`;
    }else if(newOpt.hasText){
      expandHtml=`<div class="jsup-expand" id="jsup-expand-${roomId}">
        <div class="fg" style="margin:0">
          <label>請填寫說明</label>
          <textarea id="jsup-opttext-${roomId}" style="width:100%;padding:8px;border:1px solid var(--border);border-radius:var(--r);font-size:13px;min-height:56px;outline:none;resize:vertical;background:var(--paper)" oninput="jsupDraftSave()"></textarea>
        </div>
      </div>`;
    }
    if(expandHtml&&row){
      row.insertAdjacentHTML('beforeend',expandHtml);
    }
  }

  jsupDraftSave();
}
window.jsupPickOpt=jsupPickOpt;

// 收集單一考場資料
function jsupCollectRoom(roomId){
  const opts=DB.config.jurySignupOptions||[];
  const tid=ST.user?.id;
  const cur=(DB.jurySignup[tid]||{})[roomId]||{};
  const optId=cur.optId||'';
  const opt=opts.find(o=>o.id===optId);
  const d={optId};
  const gv=(id,fb)=>{const el=document.getElementById(id);return el?(el.value||''):(fb||'');}; // 畫面上沒有這個欄位（考場未顯示）就保留原值，避免被清空
  if(opt?.isAttend) d.phone=gv(`jsup-phone-${roomId}`,cur.phone);
  if(opt?.isSub){
    d.subName=gv(`jsup-subname-${roomId}`,cur.subName);
    d.subPhone=gv(`jsup-subphone-${roomId}`,cur.subPhone);
    d.subRoomId=gv(`jsup-subroom-${roomId}`,cur.subRoomId);
  }
  if(opt?.hasText) d.optText=gv(`jsup-opttext-${roomId}`,cur.optText);
  return d;
}

// 自動暫存（oninput 觸發）— ★ 修正 #F7：加 debounce 避免每按鍵都跑 forEach
let _jsupDebounce=null;
function jsupDraftSave(){
  if(_jsupDebounce)clearTimeout(_jsupDebounce);
  _jsupDebounce=setTimeout(()=>{
    const tid=ST.user?.id;if(!tid)return;
    if(!DB.jurySignup[tid])DB.jurySignup[tid]={};
    DB.rooms.forEach(r=>{DB.jurySignup[tid][r.id]=jsupCollectRoom(r.id);});
    _jsupApplyLinks(tid);
    DB.jurySignup[tid]._globalNote=document.getElementById('jsup-global-note')?.value||'';
    _jsupAutoSubmitSoon(2200); // ★ 輸入停下來 2 秒後才自動送出（慢慢打字不會被送出半成品）
  },300);
}
window.jsupDraftSave=jsupDraftSave;

// 暫時儲存（手動）
function saveJurySignupDraft(){
  if(_jsupLocked()){showToast('報名已由管理員鎖定，無法修改','err');renderJurySignupPage();return;}
  // ★ 修正 #E2：防重複
  if(window._savingJsupDraft)return;
  window._savingJsupDraft=true;
  setTimeout(()=>{window._savingJsupDraft=false;},1500);
  const tid=ST.user?.id;if(!tid)return;
  jsupDraftSave();
  if(!DB.jurySignup[tid])DB.jurySignup[tid]={};
  DB.jurySignup[tid]._draft=true;
  DB.jurySignup[tid]._submitted=false;
  fbSet('jurySignup',tid,DB.jurySignup[tid]);
  const statusEl=document.getElementById('jsup-submit-status');
  if(statusEl)statusEl.innerHTML=`<span style="color:var(--orange)">草稿已暫存</span>`;
  showToast(window._jsupEditing?'已暫存（尚未送出，請記得按「確認送出報名」）':'草稿已暫存 ✓','ok');
}
window.saveJurySignupDraft=saveJurySignupDraft;

// 送出報名
function submitJurySignup(){
  // ★ 修正 #E2：防重複送出
  if(window._submittingJurySignup)return;
  window._submittingJurySignup=true;
  setTimeout(()=>{window._submittingJurySignup=false;},3000);
  if(!ST.user?.id){window._submittingJurySignup=false;return;}
  // ★ 送出前再向資料庫確認一次是否已被後台鎖定（老師的畫面可能是鎖定前開著的）
  _jsupFreshLock().then(locked=>{
    if(locked){window._submittingJurySignup=false;showToast('報名已由管理員鎖定，無法再送出或修改','err');renderJurySignupPage();return;}
    _submitJurySignupCore();
  });
}
// ── 收集畫面輸入 → 驗證 → 寫入送出（手動「完成」與「選完自動送出」共用）──
function _jsupCollectAll(tid){
  if(typeof _jsupDebounce!=='undefined'&&_jsupDebounce){clearTimeout(_jsupDebounce);_jsupDebounce=null;}
  if(!DB.jurySignup[tid])DB.jurySignup[tid]={};
  DB.rooms.forEach(r=>{DB.jurySignup[tid][r.id]=jsupCollectRoom(r.id);});
  _jsupApplyLinks(tid);
  DB.jurySignup[tid]._globalNote=document.getElementById('jsup-global-note')?.value||'';
}
// 手機號碼：只留數字後需為 09 開頭共 10 碼（避免老師「打到一半」就被當成填完而自動送出）
function _jsupPhoneDigits(v){return String(v||'').replace(/\D/g,'');}
function _jsupPhoneOk(v){return /^09\d{8}$/.test(_jsupPhoneDigits(v));}
function _jsupPhoneErr(label,v){
  const d=_jsupPhoneDigits(v);
  if(!d)return `${label}請填寫手機號碼`;
  return `${label}手機號碼尚未填完整（目前 ${d.length} 碼，需 10 碼，例：0912345678）`;
}
function _jsupValidate(tid){
  const opts=DB.config.jurySignupOptions||[];
  const errors=[];let hasOne=false;
  DB.rooms.forEach(r=>{
    const rd=(DB.jurySignup[tid]||{})[r.id]||{};
    if(!rd.optId)return;
    hasOne=true;
    const opt=opts.find(o=>o.id===rd.optId);
    if(opt?.isAttend&&!_jsupPhoneOk(rd.phone))errors.push(_jsupPhoneErr(`「${r.name}」`,rd.phone));
    if(opt?.isSub){
      if(!rd.subName)errors.push(`「${r.name}」請填寫代評老師姓名`);
      else if(String(rd.subName).trim().length<2)errors.push(`「${r.name}」代評老師姓名尚未填完整`);
      if(!_jsupPhoneOk(rd.subPhone))errors.push(_jsupPhoneErr(`「${r.name}」代評老師`,rd.subPhone));
      if(!rd.subRoomId)errors.push(`「${r.name}」請選擇代評老師負責的考場`);
    }
  });
  return {hasOne,errors};
}
// 老師在「同一份尚未被後台確認的通知」上持續修改時，合併成一筆（顯示「最初版本 → 目前版本」的淨變動），不會每點一下就通知一次
function _jsupSyncChangeNotice(tid,prevSnap,curSnap){
  if(!DB.pendingApprovals)DB.pendingApprovals={};
  const ex=Object.entries(DB.pendingApprovals).find(([id,r])=>r&&r.kind==='jsupChange'&&r.tid===tid&&r.status==='pending');
  const base=(ex&&ex[1].baseSnap)?ex[1].baseSnap:prevSnap;
  const diff=_jsupDiff(base,curSnap);
  if(!diff.length){
    if(ex){delete DB.pendingApprovals[ex[0]];try{fbDelete('pendingApprovals',ex[0]);}catch(e){}}
    return 0;
  }
  const me=DB.users.find(u=>u.id===tid)||ST.user||{};
  const now=new Date().toISOString();
  const id=ex?ex[0]:('jc_'+tid+'_'+Date.now());
  const rec={kind:'jsupChange',tid,teacherName:me.name||ST.user?.name||'',changes:diff,baseSnap:base,status:'pending',
    submittedAt:ex?(ex[1].submittedAt||now):now,updatedAt:now,reviewedAt:'',reviewedByName:''};
  DB.pendingApprovals[id]=rec;
  try{fbSet('pendingApprovals',id,rec);}catch(e){console.warn('[jsupChange] 通知寫入失敗',e);}
  return diff.length;
}
function _jsupCommit(tid){
  // 手機號碼存成純數字（0912-345-678 → 0912345678）
  DB.rooms.forEach(r=>{const d=DB.jurySignup[tid][r.id];if(!d)return;
    if(d.phone&&_jsupPhoneOk(d.phone))d.phone=_jsupPhoneDigits(d.phone);
    if(d.subPhone&&_jsupPhoneOk(d.subPhone))d.subPhone=_jsupPhoneDigits(d.subPhone);});
  const prevSnap=DB.jurySignup[tid]._lastSubmitted||((window._jsupBackup&&window._jsupBackup._submitted)?_jsupSnapshot(window._jsupBackup):null);
  const curSnap=_jsupSnapshot(DB.jurySignup[tid]);
  const changes=prevSnap?_jsupDiff(prevSnap,curSnap):[];
  const unchanged=!!prevSnap&&!changes.length&&!!DB.jurySignup[tid]._submitted;
  if(!unchanged){
    DB.jurySignup[tid]._submitted=true;
    DB.jurySignup[tid]._draft=false;
    DB.jurySignup[tid]._submittedAt=new Date().toISOString();
    DB.jurySignup[tid]._teacherName=ST.user?.name||'';
    DB.jurySignup[tid]._lastSubmitted=curSnap;
    fbSet('jurySignup',tid,DB.jurySignup[tid]);
    if(prevSnap)_jsupSyncChangeNotice(tid,prevSnap,curSnap);
  }
  return {changes,unchanged};
}
function _jsupSetHint(html){
  const formEl=document.getElementById('jsup-form-area');if(!formEl)return;
  let el=document.getElementById('jsup-auto-hint');
  if(!el){
    el=document.createElement('div');el.id='jsup-auto-hint';
    el.style.cssText='position:sticky;top:0;z-index:5;margin-bottom:12px;padding:10px 14px;border-radius:var(--r);font-size:13px;line-height:1.6;display:none';
    const banner=document.getElementById('jsup-edit-banner');
    if(banner&&banner.nextSibling)formEl.insertBefore(el,banner.nextSibling);else formEl.insertBefore(el,formEl.firstChild);
  }
  if(!html){el.style.display='none';return;}
  el.style.display='block';el.innerHTML=html;
}
// ★ 選完就自動送出：選擇出席狀態（及必填欄位）後不需要再按「確認送出」
function _jsupAutoSubmitSoon(ms){
  if(window._jsupAutoTimer)clearTimeout(window._jsupAutoTimer);
  window._jsupAutoTimer=setTimeout(()=>{window._jsupAutoTimer=null;_jsupAutoSubmit();},ms==null?600:ms);
}
async function _jsupAutoSubmit(){
  const tid=ST.user?.id;if(!tid||ST.role!=='teacher')return;
  if(window._jsupAutoBusy){window._jsupAutoAgain=true;return;}
  window._jsupAutoBusy=true;
  try{
    const locked=await _jsupFreshLock();
    if(locked){showToast('報名已由管理員鎖定，無法再修改','err');renderJurySignupPage();return;}
    _jsupCollectAll(tid);
    const v=_jsupValidate(tid);
    if(!v.hasOne){_jsupSetHint('<span style="color:var(--muted)">請在下方選擇各考場的出席狀態，選好後<strong>會自動送出</strong>，不需要再按確認。</span>');return;}
    if(v.errors.length){
      _jsupSetHint(`<div style="background:#fff8e6;border:1px solid var(--gold);padding:8px 12px;border-radius:var(--r)">⏳ <strong>尚未送出</strong>：${escHtml(v.errors[0])}${v.errors.length>1?`（還有 ${v.errors.length-1} 項）`:''}<br><span style="font-size:12px;color:var(--muted)">填好後會自動送出。</span></div>`);
      return;
    }
    const r=_jsupCommit(tid);
    const t=new Date().toLocaleString('zh-TW',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
    _jsupSetHint(`<div style="background:#f0faf2;border:1px solid var(--sage);padding:8px 12px;border-radius:var(--r);color:var(--sage)">✓ <strong>已自動送出</strong>（${t}）<span style="color:var(--muted);font-size:12px">　之後再改選項會自動更新；全部確認好後可按下方「完成」。</span></div>`);
    const st=document.getElementById('jsup-submit-status');
    if(st)st.innerHTML=`<span style="color:var(--sage)">✓ 已送出 ${t}</span>`;
    if(!r.unchanged)showToast('已自動送出 ✓','ok');
  }catch(e){console.warn('[jsupAutoSubmit]',e);}
  finally{
    window._jsupAutoBusy=false;
    if(window._jsupAutoAgain){window._jsupAutoAgain=false;_jsupAutoSubmitSoon(300);}
  }
}
// 手動「完成」：驗證後顯示報名摘要
function _submitJurySignupCore(){
  const tid=ST.user?.id;if(!tid)return;
  _jsupCollectAll(tid);
  const v=_jsupValidate(tid);
  if(!v.hasOne){window._submittingJurySignup=false;showToast('請至少選擇一個考場的出席狀態','err');return;}
  if(v.errors.length){window._submittingJurySignup=false;showToast(v.errors[0],'err');return;}
  const r=_jsupCommit(tid);
  const statusEl=document.getElementById('jsup-submit-status');
  if(statusEl)statusEl.innerHTML=`<span style="color:var(--sage)">✓ 已送出 ${new Date().toLocaleString('zh-TW',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})}</span>`;
  window._jsupEditing=false;window._jsupBackup=null;_jsupEditBanner(false);_jsupSetHint('');
  _renderJsupSubmittedSummary(tid);
  showToast(r.changes.length?'報名已更新並通知科辦 ✓':'報名已送出 ✓','ok');
}
window.submitJurySignup=submitJurySignup;window._submitJurySignupCore=_submitJurySignupCore;window._jsupAutoSubmitSoon=_jsupAutoSubmitSoon;window._jsupAutoSubmit=_jsupAutoSubmit;

// ════════════════════════════════════════════════
// JURY SIGNUP — ADMIN SIDE
// ════════════════════════════════════════════════

// ════════════════════════════════════════════════
// ★ 管理員：連動考場群組設定 ＋ 事後分配評分考場
// ════════════════════════════════════════════════
let _jsupGrpDirty=false;
function _jsupGrpMark(d){_jsupGrpDirty=d;const b=document.getElementById('jsup-grp-save');if(b){b.textContent=d?'💾 儲存連動群組（未存檔）':'💾 儲存連動群組';b.style.background=d?'var(--rust)':'';}}
function renderJsupGroups(){
  const el=document.getElementById('jsup-groups-list');if(!el)return;
  const groups=DB.config.jurySignupGroups||[];
  const used=new Set();groups.forEach(g=>(g.roomIds||[]).forEach(id=>used.add(id)));
  const free=DB.rooms.filter(r=>!used.has(r.id));
  el.innerHTML=groups.length?groups.map((g,gi)=>{
    const rooms=(g.roomIds||[]).map(id=>DB.rooms.find(r=>r.id===id)).filter(Boolean);
    return `<div style="border:1px solid var(--border);border-radius:var(--r);padding:10px 12px;margin-bottom:8px;background:var(--white)">
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px">
        <span style="font-size:14px">🔗</span>
        <input type="text" value="${escHtml(g.name||'')}" placeholder="群組名稱（例：12/20 鋼琴組）" oninput="jsupGrpName(${gi},this.value)" style="flex:1;min-width:160px;padding:5px 9px;border:1px solid var(--border);border-radius:var(--r);font-size:13px;background:var(--paper)">
        <button class="btn btn-d btn-xs" onclick="jsupGrpDel(${gi})">刪除群組</button>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
        ${rooms.map(r=>`<span style="display:inline-flex;align-items:center;gap:6px;padding:4px 10px;background:var(--cream);border:1px solid var(--border);border-radius:14px;font-size:12px">${escHtml(r.name)} <span style="color:var(--muted);font-size:10px">${escHtml(fmtRoomDt(r))}</span> <a href="javascript:void(0)" onclick="jsupGrpRemoveRoom(${gi},'${r.id}')" style="color:var(--rust);text-decoration:none">✕</a></span>`).join('')||'<span style="color:var(--muted);font-size:12px">尚未加入考場</span>'}
        <select onchange="jsupGrpAddRoom(${gi},this.value);this.value=''" style="padding:4px 8px;border:1px solid var(--border);border-radius:var(--r);font-size:12px;background:var(--paper)">
          <option value="">＋ 加入考場…</option>${free.map(r=>`<option value="${r.id}">${escHtml(r.name)}　${escHtml(fmtRoomDt(r))}</option>`).join('')}
        </select>
      </div>
      ${rooms.length<2?'<div style="font-size:11px;color:var(--rust);margin-top:6px">⚠ 群組至少要 2 個考場才會生效</div>':''}
    </div>`;
  }).join(''):'<p style="font-size:12px;color:var(--muted);padding:6px 0">尚未設定連動群組。沒有設定時，每個考場都是獨立勾選。</p>';
}
function jsupGrpAdd(){(DB.config.jurySignupGroups=DB.config.jurySignupGroups||[]).push({id:'grp_'+Date.now(),name:'',roomIds:[]});_jsupGrpMark(true);renderJsupGroups();}
function jsupGrpName(i,v){const g=(DB.config.jurySignupGroups||[])[i];if(g){g.name=v;_jsupGrpMark(true);}}
function jsupGrpDel(i){if(!confirm('刪除這個連動群組？（已送出的報名資料不會被改動）'))return;DB.config.jurySignupGroups.splice(i,1);_jsupGrpMark(true);renderJsupGroups();}
function jsupGrpAddRoom(i,rid){if(!rid)return;const g=DB.config.jurySignupGroups[i];if(!g)return;if(!g.roomIds.includes(rid))g.roomIds.push(rid);_jsupGrpMark(true);renderJsupGroups();}
function jsupGrpRemoveRoom(i,rid){const g=DB.config.jurySignupGroups[i];if(!g)return;g.roomIds=g.roomIds.filter(x=>x!==rid);_jsupGrpMark(true);renderJsupGroups();}
// 自動建議：同一天、且考試組別（樂器類別）相同的考場，合成一組
function jsupGrpSuggest(){
  const groups=DB.config.jurySignupGroups=DB.config.jurySignupGroups||[];
  const used=new Set();groups.forEach(g=>(g.roomIds||[]).forEach(id=>used.add(id)));
  const buckets={};
  DB.rooms.filter(r=>!used.has(r.id)&&r.dateStart).forEach(r=>{
    const d=new Date(r.dateStart);if(isNaN(d))return;
    const day=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
    const sp=_roomExamSpec(r);
    const key=day+'|'+[...sp.cats].sort().join(',')+'|'+[...sp.insts].sort().join(',');
    (buckets[key]=buckets[key]||{day,rooms:[],sp}).rooms.push(r);
  });
  let n=0;
  Object.values(buckets).filter(b=>b.rooms.length>=2).forEach(b=>{
    const catNames=[...b.sp.cats].map(id=>(DB.instruments.categories||[]).find(c=>c.id===id)?.name||'').filter(Boolean).join('／');
    const md=b.day.slice(5).replace('-','/');
    groups.push({id:'grp_'+Date.now()+'_'+(n++),name:md+(catNames?' '+catNames+'組':' 考場'),roomIds:b.rooms.map(r=>r.id)});
  });
  if(!n){showToast('沒有找到可自動合併的考場（需同一天、且考試組別相同）','warn');return;}
  _jsupGrpMark(true);renderJsupGroups();
  showToast('已建議 '+n+' 個群組，請確認後按「儲存連動群組」','ok');
}
function saveJsupGroups(){
  const groups=(DB.config.jurySignupGroups||[]).map(g=>({id:g.id,name:(g.name||'').trim(),roomIds:g.roomIds||[]})).filter(g=>g.roomIds.length);
  DB.config.jurySignupGroups=groups;
  fbSet('jurySignupConfig','main',{note:DB.config.jurySignupNote||'',options:DB.config.jurySignupOptions||[],linkGroups:groups});
  _jsupGrpMark(false);renderJsupGroups();renderJsupAssign();
  showToast('連動群組已儲存 ✓（老師重新整理後生效）','ok');
}
window.jsupGrpAdd=jsupGrpAdd;window.jsupGrpName=jsupGrpName;window.jsupGrpDel=jsupGrpDel;window.jsupGrpAddRoom=jsupGrpAddRoom;window.jsupGrpRemoveRoom=jsupGrpRemoveRoom;window.jsupGrpSuggest=jsupGrpSuggest;window.saveJsupGroups=saveJsupGroups;window.renderJsupGroups=renderJsupGroups;

// ★ 後台檢視用：連動群組設定「之前」就送出的報名（例如老師當時只填了 A 考場），
//   群組內其他考場是空的 → 視同與已填的考場相同（老師之後打開頁面並送出時才會真正寫入資料庫）
function _jsupEffSignup(tid){
  const raw=DB.jurySignup[tid]||{};
  const su=Object.assign({},raw);
  _jsupGroups().forEach(g=>{
    const rooms=_jsupGroupRooms(g);
    const src=rooms.find(r=>raw[r.id]&&raw[r.id].optId);if(!src)return;
    rooms.forEach(r=>{if(!(raw[r.id]&&raw[r.id].optId))su[r.id]=_jsupCloneRoomData(raw[src.id]);});
  });
  return su;
}
// 某群組內需要分配的老師：「確認參加」本人，以及「代評」的原老師（顯示：原老師（代評：○○○），分配記在原老師名下）
function _jsupGroupEntries(g){
  const opts=DB.config.jurySignupOptions||[];const rooms=_jsupGroupRooms(g);const out=[];
  teachers().forEach(t=>{
    const su=_jsupEffSignup(t.id);
    for(const r of rooms){
      const rd=su[r.id];const o=rd&&opts.find(x=>x.id===rd.optId);
      if(o&&o.isAttend){out.push({t,kind:'attend',label:t.name,phone:rd.phone||'',cur:(su._assigned||{})[g.id]||''});return;}
      if(o&&o.isSub){out.push({t,kind:'sub',label:t.name+'（代評：'+(rd.subName||'未填')+'）',phone:rd.subPhone||'',cur:(su._assigned||{})[g.id]||''});return;}
    }
  });
  return out;
}
// 事後分配：同群組內「確認參加」與「代評」的老師，由管理員指定實際評分的考場
function renderJsupAssign(){
  const el=document.getElementById('jsup-assign-body');if(!el)return;
  const groups=_jsupGroups();
  if(!groups.length){el.innerHTML='<p style="font-size:12px;color:var(--muted)">尚未設定連動群組；單一考場的老師報名「確認參加」即是該考場，不需另外分配。</p>';return;}
  el.innerHTML=groups.map(g=>{
    const rooms=_jsupGroupRooms(g);
    const entries=_jsupGroupEntries(g);
    const cnt={};rooms.forEach(r=>cnt[r.id]=0);
    entries.forEach(e=>{if(e.cur==='__all__')rooms.forEach(r=>cnt[r.id]++);else if(e.cur&&cnt[e.cur]!==undefined)cnt[e.cur]++;});
    const unassigned=entries.filter(e=>!e.cur).length;
    return `<div style="border:1px solid var(--border);border-radius:var(--r);margin-bottom:12px;overflow:hidden">
      <div style="background:var(--ink);color:var(--gold);padding:9px 14px;font-size:13px;display:flex;gap:10px;flex-wrap:wrap;align-items:center">
        <strong>🔗 ${escHtml(g.name||'連動考場')}</strong>
        <span style="font-size:11px;color:rgba(255,255,255,.65)">${rooms.map(r=>escHtml(r.name)+'：已分配 '+cnt[r.id]+' 人').join('　')}</span>
        <span style="margin-left:auto;font-size:11px;color:${unassigned?'#ffb3a7':'#9fd8a8'}">${unassigned?'尚未分配 '+unassigned+' 人':'✓ 全部已分配'}</span>
      </div>
      <div class="tw"><table><thead><tr><th>老師</th><th>手機</th><th>實際評分考場</th></tr></thead><tbody>
      ${entries.length?entries.map(e=>{
        const cur=e.cur;
        return `<tr><td><strong>${escHtml(e.label)}</strong></td><td>${escHtml(e.phone)||'—'}${e.kind==='sub'?'<div style="font-size:10px;color:var(--muted)">（代評老師手機）</div>':''}</td>
          <td><select onchange="jsupAssign('${e.t.id}','${g.id}',this.value)" style="padding:5px 9px;border:1px solid ${cur?'var(--sage)':'var(--rust)'};border-radius:var(--r);font-size:13px;background:var(--paper)">
            <option value="">— 尚未分配 —</option><option value="__all__" ${cur==='__all__'?'selected':''}>✦ 全部考場皆評（${rooms.map(r=>escHtml(r.name)).join('、')}）</option>${rooms.map(r=>`<option value="${r.id}" ${cur===r.id?'selected':''}>${escHtml(r.name)}　${escHtml(fmtRoomDt(r))}</option>`).join('')}</select></td></tr>`;
      }).join(''):'<tr><td colspan="3" style="color:var(--muted);text-align:center;padding:14px">目前沒有老師在此群組選擇「確認參加」或「代評」</td></tr>'}
      </tbody></table></div>
    </div>`;
  }).join('');
}
function jsupAssign(tid,gid,rid){
  if(!DB.jurySignup[tid])DB.jurySignup[tid]={};
  const as=Object.assign({},DB.jurySignup[tid]._assigned||{});
  if(rid)as[gid]=rid;else delete as[gid];
  DB.jurySignup[tid]._assigned=as;
  fbSet('jurySignup',tid,{_assigned:as}); // 只寫分配欄位，不覆蓋老師填的內容
  renderJsupAssign();
  showToast(rid?'已分配 ✓':'已取消分配','ok');
}
function exportJsupAssignCSV(){
  const rows=[];
  _jsupGroups().forEach(g=>{
    const rooms=_jsupGroupRooms(g);
    _jsupGroupEntries(g).forEach(e=>{
      const a=e.cur;const ar=a&&a!=='__all__'&&DB.rooms.find(r=>r.id===a);
      rows.push({'群組':g.name||'連動考場','老師':e.label,'手機':e.phone,
        '分配考場':a==='__all__'?'全部考場皆評（'+rooms.map(r=>r.name).join('、')+'）':(ar?ar.name:'（尚未分配）'),
        '日期時間':a==='__all__'?rooms.map(r=>fmtRoomDt(r)).join('；'):(ar?fmtRoomDt(ar):'')});
    });
  });
  if(!rows.length){showToast('沒有可匯出的分配資料','warn');return;}
  exportCSV(rows,'評分考場分配表');
}
window.renderJsupAssign=renderJsupAssign;window.jsupAssign=jsupAssign;window.exportJsupAssignCSV=exportJsupAssignCSV;

function _jsupRenderLockCard(){
  const st=document.getElementById('jsup-lock-status'),btn=document.getElementById('jsup-lock-btn');
  const locked=!!DB.config.jurySignupLocked;
  if(st){
    const at=DB.config.jurySignupLockedAt?new Date(DB.config.jurySignupLockedAt).toLocaleString('zh-TW',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}):'';
    st.innerHTML=locked?`<span style="color:var(--rust);font-weight:700">🔒 已鎖定</span>${at?`<span style="color:var(--muted)">（${at}${DB.config.jurySignupLockedBy?' by '+escHtml(DB.config.jurySignupLockedBy):''}）</span>`:''}`:'<span style="color:var(--sage);font-weight:700">🔓 開放中（老師可修改）</span>';
  }
  if(btn){btn.textContent=locked?'🔓 解除鎖定':'🔒 鎖定報名';btn.className='btn '+(locked?'btn-s':'btn-d');}
}
function toggleJsupLock(){
  const lock=!DB.config.jurySignupLocked;
  const msg=lock?'確定要鎖定「期末考評分報名」嗎？\n\n鎖定後，所有老師只能檢視自己已勾選的考場資訊，無法再修改或送出。\n（您仍可在下方總覽查看與調整）':'確定要解除鎖定嗎？\n\n解除後，老師可以再次修改報名；老師若有更動，後台會收到通知。';
  if(!confirm(msg))return;
  DB.config.jurySignupLocked=lock;
  DB.config.jurySignupLockedAt=lock?new Date().toISOString():'';
  DB.config.jurySignupLockedBy=lock?(ST.user?.name||'管理員'):'';
  fbSet('jurySignupConfig','main',{note:DB.config.jurySignupNote||'',options:DB.config.jurySignupOptions||[],locked:lock,lockedAt:DB.config.jurySignupLockedAt,lockedBy:DB.config.jurySignupLockedBy});
  _jsupRenderLockCard();
  showToast(lock?'已鎖定，老師端變為唯讀 🔒':'已解除鎖定 🔓','ok');
}
window.toggleJsupLock=toggleJsupLock;window._jsupRenderLockCard=_jsupRenderLockCard;
function renderJsupAdminPanel(){
  _jsupRenderLockCard();
  renderJsupGroups();
  renderJsupAssign();
  const inp=document.getElementById('jsup-note-inp');
  if(inp)inp.value=DB.config.jurySignupNote||'';
  renderJsupOptsList();
  const rf=document.getElementById('jsup-admin-room-filter');
  if(rf){
    const prev=rf.value;
    while(rf.options.length>1)rf.remove(1);
    DB.rooms.forEach(r=>rf.appendChild(new Option(r.name,r.id)));
    if(DB.rooms.find(r=>r.id===prev))rf.value=prev;
  }
  renderJsupAdminTable();
}
window.renderJsupAdminPanel=renderJsupAdminPanel;

function renderJsupOptsList(){
  const el=document.getElementById('jsup-opts-list');if(!el)return;
  const opts=DB.config.jurySignupOptions||[];
  el.innerHTML=opts.length?opts.map((opt,i)=>`
    <div style="display:flex;align-items:center;gap:8px;padding:8px 10px;border:1px solid var(--border);border-radius:var(--r);margin-bottom:6px;background:var(--white);flex-wrap:wrap">
      <div style="flex:1;min-width:120px">
        <input id="jsup-label-${i}" type="text" value="${opt.label}" style="width:100%;padding:5px 8px;border:1px solid var(--border);border-radius:var(--r);font-size:13px;outline:none;background:var(--paper)" oninput="jsupUpdateOptLabel(${i},this.value)">
      </div>
      <label style="display:flex;align-items:center;gap:4px;font-family:DM Mono,monospace;font-size:8px;color:var(--sage);cursor:pointer;white-space:nowrap">
        <input type="checkbox" ${opt.isAttend?'checked':''} onchange="jsupUpdateOptFlag(${i},'isAttend',this.checked)" style="accent-color:var(--sage)">確認參加類型
      </label>
      <label style="display:flex;align-items:center;gap:4px;font-family:DM Mono,monospace;font-size:8px;color:var(--rust);cursor:pointer;white-space:nowrap">
        <input type="checkbox" ${opt.isSub?'checked':''} onchange="jsupUpdateOptFlag(${i},'isSub',this.checked)" style="accent-color:var(--rust)">代評類型
      </label>
      <label style="display:flex;align-items:center;gap:4px;font-family:DM Mono,monospace;font-size:8px;color:var(--blue);cursor:pointer;white-space:nowrap">
        <input type="checkbox" ${opt.hasText?'checked':''} onchange="jsupUpdateOptFlag(${i},'hasText',this.checked)" style="accent-color:var(--blue)">附加說明欄
      </label>
      <button class="btn btn-d btn-xs" onclick="jsupDelOption(${i})">刪除</button>
    </div>`).join('')
    :'<p style="font-family:\'DM Mono\',monospace;font-size:10px;color:var(--muted);padding:8px 0">尚無選項，請新增</p>';
}
window.renderJsupOptsList=renderJsupOptsList;

function addJsupOption(){
  if(!DB.config.jurySignupOptions)DB.config.jurySignupOptions=[];
  DB.config.jurySignupOptions.push({id:'opt_'+Date.now(),label:'新選項',isAttend:false,isSub:false,hasText:false});
  renderJsupOptsList();
  // 標記有未儲存變更
  _jsupMarkDirty();
  showToast('已新增選項，請按「💾 儲存選項」存檔','');
}
window.addJsupOption=addJsupOption;

function _jsupMarkDirty(){
  const btn=document.querySelector('[onclick="saveJsupOptions()"]');
  if(btn){btn.style.background='var(--rust)';btn.textContent='💾 儲存選項（未存檔）';}
}
function _jsupClearDirty(){
  const btn=document.querySelector('[onclick="saveJsupOptions()"]');
  if(btn){btn.style.background='';btn.textContent='💾 儲存選項';}
}

function saveJsupOptions(){
  // 從畫面上讀取最新輸入值（防止 onchange 未觸發的情況）
  const opts=DB.config.jurySignupOptions||[];
  opts.forEach((opt,i)=>{
    const inp=document.getElementById('jsup-label-'+i);
    if(inp)opt.label=inp.value;
  });
  fbSet('jurySignupConfig','main',{note:DB.config.jurySignupNote||'',options:opts});
  _jsupClearDirty();
  showToast('選項已儲存 ✓','ok');
}
window.saveJsupOptions=saveJsupOptions;
function jsupUpdateOptLabel(i,v){if(DB.config.jurySignupOptions[i])DB.config.jurySignupOptions[i].label=v;_jsupMarkDirty();}
window.jsupUpdateOptLabel=jsupUpdateOptLabel;
function jsupUpdateOptFlag(i,flag,v){if(DB.config.jurySignupOptions[i])DB.config.jurySignupOptions[i][flag]=v;_jsupMarkDirty();}
window.jsupUpdateOptFlag=jsupUpdateOptFlag;
function jsupDelOption(i){DB.config.jurySignupOptions.splice(i,1);renderJsupOptsList();fbSet('jurySignupConfig','main',{note:DB.config.jurySignupNote||'',options:DB.config.jurySignupOptions});showToast('選項已刪除並儲存 ✓','ok');}
window.jsupDelOption=jsupDelOption;

function saveJurySignupConfig(){
  const note=document.getElementById('jsup-note-inp')?.value||'';
  DB.config.jurySignupNote=note;
  fbSet('jurySignupConfig','main',{note,options:DB.config.jurySignupOptions});
  showToast('設定已儲存 ✓','ok');
  const noteEl=document.getElementById('jsup-note-text');
  if(noteEl)noteEl.textContent=note;
}
window.saveJurySignupConfig=saveJurySignupConfig;

function renderJsupAdminTable(){
  const roomFilter=document.getElementById('jsup-admin-room-filter')?.value||'';
  const opts=DB.config.jurySignupOptions||[];
  const teaList=teachers();

  // ── 考場分組摘要 ──
  const summaryEl=document.getElementById('jsup-admin-summary');
  if(summaryEl){
    const roomStats={};
    DB.rooms.forEach(r=>roomStats[r.id]={name:r.name,dt:fmtRoomDt(r),attend:[],sub:[],other:[],none:[]});
    teaList.forEach(t=>{
      const su=_jsupEffSignup(t.id);
      DB.rooms.forEach(r=>{
        if(!_jsupShouldFill(t,r.id))return; // ★ 不是該考場該填的教師，不列入
        const rd=su[r.id]||{};
        if(!rd.optId){roomStats[r.id].none.push(t.name);return;}
        const opt=opts.find(o=>o.id===rd.optId);
        if(opt?.isAttend) roomStats[r.id].attend.push(t.name);
        else if(opt?.isSub) roomStats[r.id].sub.push(t.name+'（代評：'+(rd.subName||'未填')+'）'); // ★ 原教師後面括弧標註代評老師姓名
        else roomStats[r.id].other.push(t.name);
      });
    });
    const shownRooms=DB.rooms.filter(r=>!roomFilter||r.id===roomFilter);
    summaryEl.innerHTML=`<div style="display:flex;flex-wrap:wrap;gap:10px;margin-bottom:4px">`+
      shownRooms.map(r=>{
        const s=roomStats[r.id];
        return `<div style="border:1px solid var(--border);border-radius:var(--r);overflow:hidden;min-width:240px;flex:1">
          <div style="background:var(--ink);padding:9px 14px">
            <div style="font-family:DM Mono,monospace;font-size:9px;letter-spacing:2px;color:var(--gold)">${r.name}</div>
            <div style="font-family:DM Mono,monospace;font-size:8px;color:rgba(255,255,255,.4);margin-top:2px">🗓 ${s.dt}</div>
          </div>
          <div style="padding:12px 14px;background:var(--white);display:flex;flex-direction:column;gap:8px">
            <div>
              <div style="font-family:DM Mono,monospace;font-size:8px;color:var(--sage);letter-spacing:1px;margin-bottom:3px">✓ 確認參加（${s.attend.length} 人）</div>
              <div style="font-size:12px;color:var(--ink);line-height:1.8">${s.attend.length?s.attend.join('、'):'—'}</div>
            </div>
            <div>
              <div style="font-family:DM Mono,monospace;font-size:8px;color:var(--rust);letter-spacing:1px;margin-bottom:3px">⚡ 代評（${s.sub.length} 人）</div>
              <div style="font-size:12px;color:var(--ink);line-height:1.8">${s.sub.length?s.sub.join('、'):'—'}</div>
            </div>
            ${s.other.length?`<div>
              <div style="font-family:DM Mono,monospace;font-size:8px;color:var(--muted);letter-spacing:1px;margin-bottom:3px">○ 其他（${s.other.length} 人）</div>
              <div style="font-size:12px;color:var(--muted);line-height:1.8">${s.other.join('、')}</div>
            </div>`:''}
            <div>
              <div style="font-family:DM Mono,monospace;font-size:8px;color:var(--border);letter-spacing:1px;margin-bottom:3px">□ 尚未填報（${s.none.length} 人）</div>
              <div style="font-size:12px;color:var(--muted);line-height:1.8">${s.none.length?s.none.join('、'):'—'}</div>
            </div>
          </div>
        </div>`;
      }).join('')+'</div>';
  }

  // ── 明細表格（橫向：教師為列、考場為欄）──
  const tbody=document.getElementById('jsup-admin-tbody');if(!tbody)return;
  const thead=tbody.parentElement?.querySelector('thead');

  // ★ 篩選後要顯示的考場欄位
  const shownRooms=roomFilter?DB.rooms.filter(r=>r.id===roomFilter):DB.rooms;

  // ★ 重建 thead：教師 / 參與狀態 / 各考場 / 備註
  if(thead){
    thead.innerHTML=`<tr>
      <th style="min-width:90px;position:sticky;left:0;background:var(--ink);color:var(--gold);z-index:2">教師</th>
      <th style="min-width:90px">指導學生數</th>
      <th style="min-width:100px">參與狀態</th>
      ${shownRooms.map(r=>`<th style="min-width:200px;font-size:11px">${r.name}</th>`).join('')}
      <th style="min-width:140px">備註</th>
      <th style="min-width:110px">送出時間</th>
    </tr>`;
  }

  // ★ 每位教師一列
  const rows=[];
  teaList.forEach(t=>{
    const su=_jsupEffSignup(t.id);
    const stuCount=(DB.teacherStudents[t.id]||[]).length;
    const submitted=su._submitted;
    // ★ 篩選到某考場時，只列出該填此考場的教師
    if(!shownRooms.some(r=>_jsupShouldFill(t,r.id)))return;

    // ─ 計算「整體參與狀態」摘要 ─
    let attendCount=0,subCount=0,otherCount=0,noneCount=0;
    shownRooms.forEach(r=>{
      const rd=su[r.id]||{};
      if(!_jsupShouldFill(t,r.id))return;
      if(!rd.optId){noneCount++;return;}
      const opt=opts.find(o=>o.id===rd.optId);
      if(opt?.isAttend)attendCount++;
      else if(opt?.isSub)subCount++;
      else otherCount++;
    });
    let overallStatus='';
    if(attendCount){overallStatus=`<span class="jsup-status-badge jsup-status-attend">出席 ${attendCount}</span>`;}
    if(subCount){overallStatus+=`<span class="jsup-status-badge jsup-status-sub" style="margin-left:4px">代評 ${subCount}</span>`;}
    if(otherCount){overallStatus+=`<span class="jsup-status-badge jsup-status-other" style="margin-left:4px">其他 ${otherCount}</span>`;}
    if(!overallStatus){overallStatus=`<span class="jsup-status-badge jsup-status-none">未填報</span>`;}

    // ─ 渲染各考場欄位 ─
    const roomCells=shownRooms.map(r=>{
      const rd=su[r.id]||{};
      if(!_jsupShouldFill(t,r.id)){
        return `<td style="font-size:10px;color:var(--border);text-align:center;background:var(--cream)">不需填報</td>`;
      }
      if(!rd.optId){
        return `<td style="font-size:11px;color:var(--muted);text-align:center">—</td>`;
      }
      const opt=opts.find(o=>o.id===rd.optId);
      // 出席：顯示「本人出席」+ 教師電話
      if(opt?.isAttend){
        const phone=rd.phone||t.phone||'';
        return `<td style="font-size:12px;background:#f0f5ed">
          <div style="color:var(--sage);font-weight:600">✓ 本人出席</div>
          ${phone?`<div style="font-family:DM Mono,monospace;font-size:10px;color:var(--muted);margin-top:2px">📞 ${phone}</div>`:''}
        </td>`;
      }
      // 找代評：顯示代評姓名 + 電話
      if(opt?.isSub){
        const subName=rd.subName||'(未填代評姓名)';
        const subPhone=rd.subPhone||'';
        const subRoomLabel=rd.subRoomId?` → ${DB.rooms.find(rr=>rr.id===rd.subRoomId)?.name||rd.subRoomId}`:'';
        return `<td style="font-size:12px;background:#fef9e7">
          <div style="color:var(--rust);font-weight:600">⚡ 代評：${subName}</div>
          ${subPhone?`<div style="font-family:DM Mono,monospace;font-size:10px;color:var(--muted);margin-top:2px">📞 ${subPhone}</div>`:''}
          ${subRoomLabel?`<div style="font-family:DM Mono,monospace;font-size:9px;color:var(--muted);margin-top:1px">${subRoomLabel}</div>`:''}
        </td>`;
      }
      // 其他選項（如「學生僅一人，免評」）
      return `<td style="font-size:11px;color:var(--muted)">
        <span style="font-weight:600;color:var(--steel)">○ ${opt?.label||rd.optId}</span>
      </td>`;
    }).join('');

    rows.push(`<tr>
      <td style="position:sticky;left:0;background:var(--white);z-index:1;box-shadow:2px 0 4px -2px rgba(0,0,0,.06)">
        <strong>${t.name}</strong>${(()=>{const sn=[...new Set(shownRooms.map(r=>{const d=su[r.id]||{};const o=opts.find(x=>x.id===d.optId);return o&&o.isSub?(d.subName||'未填'):'';}).filter(Boolean))];return sn.length?`<span style="color:var(--rust);font-size:12px">（代評：${sn.join('、')}）</span>`:'';})()}
        ${submitted?'<div style="font-family:\'DM Mono\',monospace;font-size:7px;color:var(--sage);border:1px solid var(--sage);border-radius:10px;padding:1px 5px;display:inline-block;margin-top:2px">✓送出</div>':''}
      </td>
      <td style="text-align:center;font-family:DM Mono,monospace;font-size:12px">${stuCount}</td>
      <td>${overallStatus}</td>
      ${roomCells}
      <td style="font-size:11px;color:var(--muted);max-width:160px">${su._globalNote||'—'}</td>
      <td style="font-family:DM Mono,monospace;font-size:9px;color:var(--muted);white-space:nowrap">${su._submittedAt?new Date(su._submittedAt).toLocaleString('zh-TW',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):'—'}</td>
    </tr>`);
  });

  const totalCols=3+shownRooms.length+2;
  tbody.innerHTML=rows.join('')||`<tr><td colspan="${totalCols}" style="text-align:center;padding:20px;color:var(--muted);font-family:DM Mono,monospace;font-size:11px">尚無教師填報資料</td></tr>`;
}
window.renderJsupAdminTable=renderJsupAdminTable;

function exportJsupCSV(){
  const opts=DB.config.jurySignupOptions||[];
  const rows=[];
  teachers().forEach(t=>{
    const su=_jsupEffSignup(t.id);
    const stuCount=(DB.teacherStudents[t.id]||[]).length;
    DB.rooms.forEach(r=>{
      if(!_jsupShouldFill(t,r.id))return; // ★ 只匯出該填的考場
      const rd=su[r.id]||{};
      const opt=opts.find(o=>o.id===rd.optId);
      rows.push({
        '教師姓名':t.name,'帳號':t.account,'指導學生數':stuCount,
        '考場':r.name,'考場日期時間':fmtRoomDt(r),
        '狀態':!rd.optId?'未填報':(opt?.label||rd.optId),
        '手機號碼':opt?.isAttend?(rd.phone||''):'',
        '代評老師姓名':opt?.isSub?(rd.subName||''):'',
        '代評老師手機':opt?.isSub?(rd.subPhone||''):'',
        '代評負責考場':opt?.isSub&&rd.subRoomId?DB.rooms.find(rr=>rr.id===rd.subRoomId)?.name||'':'',
        '補充說明':su._globalNote||'',
        '已送出':su._submitted?'是':'否',
        '送出時間':su._submittedAt?new Date(su._submittedAt).toLocaleString('zh-TW'):'',
      });
    });
  });
  exportCSV(rows,'期末考評分報名');
}
window.exportJsupCSV=exportJsupCSV;

// ★ 橫向格式 CSV：教師為列，每考場為欄（與後台表格顯示一致）
function exportJsupCSVWide(){
  const opts=DB.config.jurySignupOptions||[];
  const rows=[];
  teachers().forEach(t=>{
    const su=_jsupEffSignup(t.id);
    const stuCount=(DB.teacherStudents[t.id]||[]).length;
    const row={
      '教師姓名':t.name,
      '帳號':t.account||'',
      '指導學生數':stuCount,
    };
    // 各考場欄位
    DB.rooms.forEach(r=>{
      const rd=su[r.id]||{};
      const opt=opts.find(o=>o.id===rd.optId);
      let cell='—';
      if(!_jsupShouldFill(t,r.id)){
        cell='不需填報';
      } else if(rd.optId){
        if(opt?.isAttend){
          const phone=rd.phone||t.phone||'';
          cell=`本人出席${phone?` (${phone})`:''}`;
        } else if(opt?.isSub){
          const subName=rd.subName||'(未填)';
          const subPhone=rd.subPhone||'';
          cell=`代評：${subName}${subPhone?` (${subPhone})`:''}`;
        } else {
          cell=opt?.label||rd.optId;
        }
      } else {
        cell='未填報';
      }
      row[r.name]=cell;
    });
    row['備註']=su._globalNote||'';
    row['已送出']=su._submitted?'是':'否';
    row['送出時間']=su._submittedAt?new Date(su._submittedAt).toLocaleString('zh-TW'):'';
    rows.push(row);
  });
  exportCSV(rows,'期末考評分報名_橫向格式');
}
window.exportJsupCSVWide=exportJsupCSVWide;

// ════════════════════════════════════════════════
// ADMIN TABS
// ════════════════════════════════════════════════
function swAdminTab(key,el){
  document.querySelectorAll('#admin-tabs .tab').forEach(t=>t.classList.remove('on'));
  document.querySelectorAll('#pg-admin .tc').forEach(t=>{if(t.id.startsWith('at-'))t.classList.remove('on');});
  el.classList.add('on');document.getElementById('at-'+key)?.classList.add('on');
  if(key==='jurysignup')renderJsupAdminPanel();
  if(key==='approvals')renderPendingApprovalsPage(); // ★ 90分審核頁
  if(key==='teaprog')renderTeaProgressPage(); // ★ 教師評量進度
  // ★ 切換到內容設定 tab 時初始化富文字編輯器
  if(key==='content'){setTimeout(erInitAdminEditors,50);setTimeout(aprRender,80);}
}
function swUserTab(key,el){
  document.querySelectorAll('#user-sub-tabs .tab').forEach(t=>t.classList.remove('on'));
  document.querySelectorAll('#at-users .tc').forEach(t=>{if(t.id.startsWith('ut-'))t.classList.remove('on');});
  el.classList.add('on');document.getElementById('ut-'+key)?.classList.add('on');
}

// ════════════════════════════════════════════════
// UI HELPERS
// ════════════════════════════════════════════════
function openOverlay(id){document.getElementById(id)?.classList.add('on');}
function closeOverlay(id){document.getElementById(id)?.classList.remove('on');}
// overlay listeners handled in attachListeners above

function showToast(msg,type=''){
  const t=document.getElementById('toast');t.textContent=msg;t.className='toast on '+type;
  clearTimeout(t._t);t._t=setTimeout(()=>t.classList.remove('on'),3000);
}
function showSyncStatus(state,text){
  const el=document.getElementById('sync');const dot=document.getElementById('sy-dot');
  document.getElementById('sy-txt').textContent=text;
  dot.className='sy-dot '+({sync:'sy-sync',ok:'sy-ok',pend:'sy-pend'}[state]||'');
  el.classList.add('on');clearTimeout(el._t);
  if(state==='ok')el._t=setTimeout(()=>el.classList.remove('on'),2500);
}
// online handler 已整合至 Firebase enablePersistence 區塊，避免重複綁定
window.addEventListener('offline',()=>{ST.isOnline=false;document.getElementById('off-bar').classList.add('show');});

// ════════════════════════════════════════════════
// EXPOSE FUNCTIONS TO GLOBAL SCOPE (needed for onclick= in HTML)
// ════════════════════════════════════════════════
const _expose = [
  'doLogin','doJuryDirectLogin','saveFirstPassword','doJuryLogin','doLogout','openChPwd','doChangePassword','fbSet','fbDelete','fbLoad','fbSaveInstruments',
  'closeOverlay','openOverlay','showToast',
  'filterRepInst','toggleElective','previewRep','backToRepForm','submitRep','editRep','renderRepDoneInfo','renderRepPage',
  'doLookup','clearLookup',
  'openTeaModal','swTeaTab','saveTeaComment','teaWizStart','teaWizPickClass','teaWizPickStu','teaWizPickType','teaWizBack','teaWizSaveAndNext','teaWizSubmitAll','teaWizOpenDirect','openTeaStuModal','tsmFilterClass','saveTeaStu','teaWizNameSearch','teaWizS1NameSearch',
  'checkJuryBeforeSubmit','submitJuryAll','confirmSubmitJury','midSaveJury','toggleAbsent','saveJCell',
  'generateSchedule','exportScheduleCSV','exportScheduleXLSX','exportAllRoomsXLSX','exportSchedulePDF','exportAllRoomsPDF','publishSchedule','schResetFilters','schResetToRoomDefaults','schSaveSchedule','schLoadSchedule','schInitSortBar','schAddExcludeRule','schRemoveExcludeRule','renderSchExcludeUI','schToggleSortKey','openDisqModal','saveDisq','removeDisq','importDisqCSV','exportDisqCSV','downloadDisqSample','renderDisqList','onSchRoomChange','schRoomCatToggle','schRoomInstToggle','openSchAddModal','schAddSearch','schAddEntry','schRestoreEntry','schRemoveEntry','schAddCurrentFilter',
  'openAddDisqIndividual','adimSearch','adimSelect','saveDisqIndividual',
  'renderTeaSchedulePage','teaSchSelectRoom','renderLiveResults','renderTeaJuryComments','renderAdminResults','exportAdminResultsCSV','renderDeleteJurorBar','deleteJurorFromRoom',
  'swAdminTab','swUserTab',
  'showAddUser','editUser','resetUserPwd','deleteUser','bulkDeleteUsers','toggleAllCheck','updateBulkBar','importCSV','downloadSample','importTeaStudentsCSV','downloadTeaStudentsSample','sortTeaList','adminStuFilterClass',
  'addCategory','renameCategory','delCategory','addInstrument','renameInst','delInst',
  'renderInstList',
  'openStuRoomModal','saveStuRoomModal','addRoom','editRoom','delRoom','revealCode','addRoomField','removeRoomField','saveRoomFields','renderRoomFields','rfAddRule','rfRemoveRule','rfReadRulesFromDOM',
  'addClass','renameClass','delClass',
  'saveTiming','saveAnnounce','saveBulletin','renderBulletin','saveWeights','addTrim','saveTrimRules','fbSaveConfig',
  'setAccess','saveRepHint','saveTyText','clearData','saveTeaScheduleMsg',
  'publishResults','unpublishResults','renderAdminInstChangeNotices','markInstChangeRead','markAllInstChangesRead','updateDelJurorList','deleteJurorScores','cleanGhostJurors','adminPublishSnapshot',
  'erShowTab','erAdminTab','erCmd','erInsertTable','erInsertImage','erSave','erInitAdminEditors',
  'switchExamRulesTab','switchErAdminTab','saveExamRules','renderExamRulesPage','initExamRulesEditor','erExec','erMarkDirty','erHandleTab','erInsertTable','erInsertImage',
  'npKey','npDel','npConfirm','npBg','npStar',
  'openNP',
  'schSelectRoom','schSeatDir','schApplySort','schInitRoomTabs','schInitSortUI',
  'saveInstRestrict','saveRepConfirmMsg','savePendingMsgs','showPendingPage',
  'renderInstRestrictUI','renderSchCatUI',
  'exportTeaOverviewCSV','renderTeaTable','openTeaSelfAddPanel','tsaSearch','adminCommentInit','adminCommentSave','adminCommentLoadStudent','adminCommentLoadType','adminCommentFromImage','adminCommentImportCSV','adminCommentDownloadSample',
  'doInvigLogin','invigSelectRoom','toggleBlackSign','toggleLivePlay','saveScaleKey','renderInvigPage',
  'saveJRemark','saveJRemarkText',
  'switchTeaSubTab','updateJurySignupTabVisibility','teaCheckAllDone','teaInlineToggle','teaInlineEdit','teaInlineSave','renderJurySignupPage','adminJurySelectRoom','initJuryAdminRoomBar','jsupPickOpt','jsupDraftSave','saveJurySignupDraft','submitJurySignup','_renderJsupSubmittedSummary','_jsupReopenForm',
  'renderJsupAdminPanel','renderJsupOptsList','addJsupOption','jsupUpdateOptLabel','jsupUpdateOptFlag','jsupDelOption','saveJurySignupConfig','saveJsupOptions','renderJsupAdminTable','exportJsupCSV',
];
// ★ 安全暴露到 window（不用 eval，改用函數名對照表）
const _fnMap = {doLogin,doJuryDirectLogin,saveFirstPassword,doJuryLogin,doLogout,openChPwd,doChangePassword,fbSet,fbDelete,fbLoad,fbSaveInstruments,closeOverlay,openOverlay,showToast,filterRepInst,toggleElective,previewRep,backToRepForm,submitRep,editRep,renderRepDoneInfo,renderRepPage,doLookup,clearLookup,openTeaModal,swTeaTab,saveTeaComment,teaWizStart,teaWizPickClass,teaWizPickStu,teaWizPickType,teaWizBack,teaWizSaveAndNext,teaWizSubmitAll,teaWizOpenDirect,openTeaStuModal,tsmFilterClass,saveTeaStu,teaWizNameSearch,teaWizS1NameSearch,checkJuryBeforeSubmit,submitJuryAll,confirmSubmitJury,midSaveJury,toggleAbsent,saveJCell,generateSchedule,exportScheduleCSV,exportScheduleXLSX,exportAllRoomsXLSX,exportSchedulePDF,exportAllRoomsPDF,publishSchedule,schResetFilters,schResetToRoomDefaults,schSaveSchedule,schLoadSchedule,schInitSortBar,schAddExcludeRule,schRemoveExcludeRule,renderSchExcludeUI,openDisqModal,saveDisq,removeDisq,importDisqCSV,exportDisqCSV,downloadDisqSample,renderDisqList,onSchRoomChange,schRoomCatToggle,schRoomInstToggle,openSchAddModal,schAddSearch,schAddEntry,schRestoreEntry,schRemoveEntry,schAddCurrentFilter,openAddDisqIndividual,adimSearch,adimSelect,saveDisqIndividual,renderTeaSchedulePage,teaSchSelectRoom,renderLiveResults,renderTeaJuryComments,renderAdminResults,exportAdminResultsCSV,renderDeleteJurorBar,deleteJurorFromRoom,adminJurySelectRoom,initJuryAdminRoomBar,openExportSummaryModal,doExportSummary,swAdminTab,swUserTab,showAddUser,editUser,resetUserPwd,deleteUser,bulkDeleteUsers,toggleAllCheck,updateBulkBar,importCSV,downloadSample,importTeaStudentsCSV,downloadTeaStudentsSample,sortTeaList,adminStuFilterClass,addCategory,renameCategory,delCategory,addInstrument,renameInst,delInst,renderInstList,openStuRoomModal,saveStuRoomModal,addRoom,editRoom,delRoom,revealCode,addRoomField,removeRoomField,saveRoomFields,renderRoomFields,rfAddRule,rfRemoveRule,rfReadRulesFromDOM,addClass,renameClass,delClass,saveTiming,saveAnnounce,saveBulletin,renderBulletin,saveWeights,addTrim,saveTrimRules,fbSaveConfig,setAccess,saveRepHint,saveTyText,clearData,saveTeaScheduleMsg,publishResults,unpublishResults,renderAdminInstChangeNotices,markInstChangeRead,markAllInstChangesRead,updateDelJurorList,deleteJurorScores,cleanGhostJurors,adminPublishSnapshot,renderResults,editJuryScores,exportResultsCSV,toggleJurorNames,toggleRemarkFilter,setResultView,erShowTab,erAdminTab,erCmd,erInsertTable,erInsertImage,erSave,erInitAdminEditors,npKey,npDel,npConfirm,npBg,npStar,openNP,schSelectRoom,schSeatDir,schApplySort,schInitRoomTabs,schInitSortUI,saveInstRestrict,saveRepConfirmMsg,savePendingMsgs,showPendingPage,renderInstRestrictUI,renderSchCatUI,exportTeaOverviewCSV,renderTeaTable,openTeaSelfAddPanel,tsaSearch,adminCommentInit,adminCommentSave,adminCommentLoadStudent,adminCommentLoadType,adminCommentFromImage,adminCommentImportCSV,adminCommentDownloadSample,doInvigLogin,invigSelectRoom,toggleBlackSign,toggleLivePlay,saveScaleKey,renderInvigPage,saveJRemark,saveJRemarkText,switchTeaSubTab,updateJurySignupTabVisibility,teaCheckAllDone,teaInlineToggle,teaInlineEdit,teaInlineSave,renderJurySignupPage,jsupPickOpt,jsupDraftSave,saveJurySignupDraft,submitJurySignup,_renderJsupSubmittedSummary,_jsupReopenForm,renderJsupAdminPanel,renderJsupOptsList,addJsupOption,jsupUpdateOptLabel,jsupUpdateOptFlag,jsupDelOption,saveJurySignupConfig,saveJsupOptions,renderJsupAdminTable,exportJsupCSV,exportJsupCSVWide};
Object.keys(_fnMap).forEach(function(name){ window[name] = _fnMap[name]; });

// ★ 頁面載入後立即從 Firebase 同步 users，讓登入時帳密是最新狀態
(window._fbAuthReady||Promise.resolve()).then(function(){
  preloadUsersForLogin();
  // ★ 修正 #L4：管理員 session 恢復統一在 launchApp 內處理（line ~2625），此處只觸發 launchApp
  if(window._pendingAdminRestore){
    document.getElementById('login-screen').classList.add('gone');
    document.getElementById('app').classList.add('on');
    const sess=window._pendingAdminRestore;
    // 不在這裡清空，由 launchApp 內的 done callback 統一清空並還原 ST.user
    ST.user={id:sess.id,name:'...',role:'admin'};ST.role='admin';
    document.getElementById('role-pill').textContent='管理員・教師';
    document.getElementById('tb-uname').textContent='載入中...';
    launchApp();
  }
});

// ★ 版本標記：畫面右下角顯示小字，方便確認瀏覽器載入的是不是最新的 app.js（若還是舊版會顯示不同或沒有）
(function(){
  const V='2026-12-21-a';window.APP_VERSION=V;
  try{
    const el=document.createElement('div');
    el.id='app-version-tag';el.textContent='程式版本 '+V;
    el.style.cssText='position:fixed;right:8px;bottom:4px;font:9px DM Mono,monospace;color:#9a8f7a;opacity:.7;z-index:5;pointer-events:none';
    document.body.appendChild(el);
  }catch(e){}
  console.log('[music-exam] app.js 版本',V);
})();
} // end __init__

if(document.readyState === 'loading'){
  document.addEventListener('DOMContentLoaded', __init__);
} else {
  __init__();
}

})();
