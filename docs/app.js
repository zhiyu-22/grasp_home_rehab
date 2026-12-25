/* GRASP Home Rehab cloud app. Browser contains publishable key only; RLS protects the database. */
(() => {
  'use strict';
  const root = document.getElementById('app');
  const cfg = window.GRASP_CONFIG || {};
  const esc = (v='') => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const today = () => new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const statusMeta = {unreported:['尚未回報','unreported'],done:['已完成','done'],partial:['部分完成','partial'],not_done:['今日未執行','not_done']};
  const state = {client:null,user:null,profile:null,role:null,patient:null,patients:[],selectedPatientId:null,view:'patients',patientView:'today',loginMode:'patient',message:'',error:'',catalog:[],extraCatalog:[],planItems:[],templates:[],dailyTasks:[],recordDate:today(),channel:null,selectedTemplateId:null,credentials:null};

  function notice(){
    return `<div class="notice"><strong>雲端測試版重要提醒</strong>本版本可連接 Supabase 雲端資料庫，但在院方完成個資、資安、權限與備份審查前，請先使用虛構資料。GitHub Pages 網站程式碼公開可見；病人資料只應儲存在設有 RLS 的 Supabase 資料庫。不要將 service role key 或資料庫密碼放入 GitHub。</div>`;
  }
  function header(){return `<header class="topbar"><div class="brand"><div class="brandmark">✋</div><div><h1>GRASP 居家上肢復健</h1><p>練習手冊與每日完成追蹤・雲端版</p></div></div><span class="badge">Supabase 雲端資料庫</span></header>`;}
  function flash(){const credential=state.credentials?`<div class="notice-success" role="status"><strong>請立即抄錄登入資料</strong><div>個案編號：<b>${esc(state.credentials.serial)}</b></div><div>登入密碼：<b>${esc(state.credentials.password)}</b></div><p class="tiny">密碼只在建立／重設後暫時顯示；請抄錄後關閉。</p><button class="btn btn-secondary btn-sm" data-action="clear-credentials" style="margin-top:8px">已完成抄錄／關閉</button></div>`:'';return credential+(state.message?`<div class="notice-success" role="status">${esc(state.message)}</div>`:state.error?`<div class="notice-error" role="alert">${esc(state.error)}</div>`:'');}
  function setMessage(m){state.message=m;state.error='';render();setTimeout(()=>{if(state.message===m){state.message='';render();}},3500);}
  function setError(e){state.error=String(e?.message||e||'發生未知錯誤');state.message='';render();}
  function busy(text='正在讀取雲端資料…'){root.innerHTML=`${header()}<main class="card loading-panel">${esc(text)}</main>`;}
  function configReady(){return cfg.SUPABASE_URL && cfg.SUPABASE_URL.startsWith('https://') && !cfg.SUPABASE_URL.includes('YOUR_PROJECT') && cfg.SUPABASE_PUBLISHABLE_KEY && !cfg.SUPABASE_PUBLISHABLE_KEY.includes('YOUR_SUPABASE');}

  async function init(){
    if(!configReady()){root.innerHTML=`<div class="wrap">${header()}<div class="notice"><strong>尚未設定 Supabase 連線資訊</strong>請開啟專案中的 <code>config.js</code>，填入 Supabase Project URL 及 Publishable key，再重新整理網頁。請勿填入 service role key 或 Secret key。</div><section class="card"><h2>設定步驟</h2><ol><li>登入 Supabase Dashboard，建立專案。</li><li>到 Project Settings → API，複製 Project URL 及 Publishable key。</li><li>填入 config.js 對應欄位並提交至 GitHub。</li><li>先完成 README 中的 SQL、治療師帳號及 Edge Function 設定。</li></ol></section></div>`;return;}
    const {createClient}=window.supabase || {};
    if(!createClient){root.innerHTML='無法載入 Supabase JavaScript SDK，請確認網路連線後重新整理。';return;}
    state.client=createClient(cfg.SUPABASE_URL,cfg.SUPABASE_PUBLISHABLE_KEY,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
    const {data:{session}}=await state.client.auth.getSession();
    if(session?.user){state.user=session.user;await enterApp();}else render();
  }

  function loginView(){
    return `<div class="wrap">${header()}${notice()}<div class="login-layout"><section class="welcome"><div class="eyebrow">HOME REHABILITATION · CLOUD VERSION</div><h2>每天一小步，<br>陪伴復健更有方向。</h2><p>治療師設定個別化方案，病人與家屬在家中查看任務並簡單回報。不同裝置登入同一帳號後，讀取同一份雲端資料。</p><div class="feature"><span class="tick">✓</span><div><b>個人化復健活動</b><span class="small muted">GRASP 活動與額外居家活動分開管理</span></div></div><div class="feature"><span class="tick">✓</span><div><b>每日任務自動延續</b><span class="small muted">不必每天重新由治療師設定</span></div></div><div class="feature"><span class="tick">✓</span><div><b>跨裝置雲端同步</b><span class="small muted">病人回報後，治療師可在其他裝置查看</span></div></div></section><section class="card"><h2>登入系統</h2><p class="small muted">治療師可自行設定個案編號與登入密碼，抄寫交給病人；治療師使用工作電子郵件登入。</p><div class="role-switch"><button data-action="login-mode" data-mode="patient" class="${state.loginMode==='patient'?'active':''}">病人／家屬</button><button data-action="login-mode" data-mode="therapist" class="${state.loginMode==='therapist'?'active':''}">治療師</button></div><form id="login-form">${state.loginMode==='patient'?`<div class="field"><label for="serial">個案編號／帳號</label><input id="serial" name="serial" maxlength="24" autocomplete="username" placeholder="例如：GR001 或 PT_001" required></div><div class="field"><label for="patient-password">登入密碼</label><input id="patient-password" name="password" type="password" autocomplete="current-password" minlength="6" maxlength="64" placeholder="輸入治療師提供的密碼" required><div class="hint">為方便抄寫，試辦版允許治療師設定至少 6 個字元的密碼；避免使用生日等容易猜到的內容。</div></div>`:`<div class="field"><label for="therapist-email">治療師電子郵件</label><input id="therapist-email" name="email" type="email" autocomplete="username" required></div><div class="field"><label for="therapist-password">密碼</label><input id="therapist-password" name="password" type="password" autocomplete="current-password" required></div>`}<button class="btn btn-primary btn-full" type="submit">登入</button></form>${flash()}<p class="tiny muted">此網站不提供公開註冊。治療師帳號由系統管理者預先建立；病人帳號由治療師在管理端自行設定編號與密碼。</p></section></div><div class="footer">此系統提供居家復健活動指引與執行紀錄，不取代臨床評估或治療師指示。</div></div>`;
  }

  async function enterApp(){
    busy('正在驗證登入權限…');
    const {data:prof,error}=await state.client.from('profiles').select('id,clinic_id,role,display_name,is_active').eq('id',state.user.id).single();
    if(error){await state.client.auth.signOut();state.user=null;state.profile=null;state.role=null;state.error='帳號資料不存在或尚未完成開通，請聯絡系統管理者。';render();return;}
    if(!prof.is_active){await state.client.auth.signOut();state.user=null;state.error='此帳號目前已停用，請聯絡治療師或系統管理者。';render();return;}
    state.profile=prof;state.role=prof.role;
    if(prof.role==='patient'){
      await loadPatient();
      subscribeRealtime();
    }else if(prof.role==='therapist'){
      await loadTherapist();
      subscribeRealtime();
    }else{await state.client.auth.signOut();state.user=null;state.error='帳號角色設定不正確。';render();}
  }

  async function loadTherapist(){
    busy('正在同步個案與活動資料…');
    const [patients,catalog,extras,templates]=await Promise.all([
      state.client.from('patients').select('*').eq('is_active',true).order('created_at',{ascending:false}),
      state.client.from('grasp_activities').select('*').eq('is_active',true).order('section').order('sort_order'),
      state.client.from('extra_activity_library').select('*').eq('is_active',true).order('category').order('name'),
      state.client.from('plan_templates').select('*').order('name')
    ]);
    const err=[patients,catalog,extras,templates].find(x=>x.error)?.error;if(err){setError(err);return;}
    state.patients=patients.data||[];state.catalog=catalog.data||[];state.extraCatalog=extras.data||[];state.templates=templates.data||[];
    if(!state.selectedPatientId && state.patients.length)state.selectedPatientId=state.patients[0].id;
    await loadSelectedPatient(false);render();
  }

  async function loadSelectedPatient(doRender=true){
    if(!state.selectedPatientId){state.patient=null;state.planItems=[];if(doRender)render();return;}
    const p=state.patients.find(x=>x.id===state.selectedPatientId);
    if(!p){state.patient=null;state.planItems=[];if(doRender)render();return;}
    state.patient=p;
    const {data,error}=await state.client.from('patient_plan_items').select('*').eq('patient_id',p.id).eq('is_active',true).order('sort_order');
    if(error){state.error=error.message;return;}
    state.planItems=data||[];
    if(doRender)render();
  }

  async function loadPatient(){
    busy('正在載入您的復健任務…');
    const {data:p,error}=await state.client.from('patients').select('*').eq('auth_user_id',state.user.id).single();
    if(error){setError('找不到與此登入帳號連結的個案資料，請聯絡治療師。');return;}
    state.patient=p;
    const {error:ensureError}=await state.client.rpc('ensure_my_daily_tasks');
    if(ensureError){setError(ensureError);return;}
    await refreshPatientTasks(false);render();
  }

  async function refreshPatientTasks(doRender=true){
    if(!state.patient)return;
    const {data,error}=await state.client.from('daily_tasks').select('*').eq('patient_id',state.patient.id).eq('task_date',today()).order('sort_order');
    if(error){state.error=error.message;return;}
    state.dailyTasks=data||[];
    if(doRender)render();
  }

  function subscribeRealtime(){
    if(state.channel)state.client.removeChannel(state.channel);
    const ch=state.client.channel('grasp-cloud-updates');
    ch.on('postgres_changes',{event:'*',schema:'public',table:'daily_tasks'},async payload=>{
      if(state.role==='patient' && payload.new?.patient_id===state.patient?.id)await refreshPatientTasks();
      if(state.role==='therapist' && payload.new?.patient_id===state.selectedPatientId)await loadTherapistRecords(false);
    });
    ch.on('postgres_changes',{event:'*',schema:'public',table:'patients'},async payload=>{
      if(state.role==='therapist')await loadTherapist();
      else if(state.role==='patient' && payload.new?.id===state.patient?.id){const {data}=await state.client.from('patients').select('*').eq('id',state.patient.id).single();if(data){state.patient=data;render();}}
    });
    ch.on('postgres_changes',{event:'*',schema:'public',table:'patient_plan_items'},async payload=>{
      if(state.role==='therapist' && payload.new?.patient_id===state.selectedPatientId)await loadSelectedPatient();
    });
    state.channel=ch.subscribe();
  }

  function sidebar(){
    const nav=state.role==='therapist'?[['patients','👥 個案與方案'],['templates','📋 方案範本'],['grasp','✋ GRASP 活動資料庫'],['extras','🏡 額外活動資料庫'],['records','📈 每日完成紀錄']]:[['today','🏠 今日復健'],['assessment','📝 評估及分級'],['grasp','✋ GRASP 活動'],['extras','🏡 額外居家活動'],['report','☑️ 完成回報']];
    return `<aside class="sidebar"><div class="side-user"><div class="avatar">${state.role==='therapist'?'治':'安'}</div><div><b>${esc(state.profile?.display_name|| (state.role==='therapist'?'治療師':'復健使用者'))}</b><span>${state.role==='therapist'?'治療師管理端':'病人／家屬端'}</span></div></div><nav class="nav-list">${nav.map(([k,n])=>`<button class="nav-item ${(state.role==='therapist'?state.view:state.patientView)===k?'active':''}" data-action="nav" data-view="${k}">${n}</button>`).join('')}</nav><div class="sidebar-foot"><button class="btn btn-plain btn-full btn-sm" data-action="logout">登出</button><div class="tiny muted" style="margin-top:8px">雲端資料・Asia/Taipei</div></div></aside>`;
  }
  function shell(content){return `<div class="wrap">${header()}${notice()}<div class="app-shell">${sidebar()}<main class="main">${flash()}${content}</main></div><div class="footer">請依治療師設定及個別安全注意事項執行；此系統不取代臨床評估。</div></div>`;}
  function pagehead(title,sub,extra=''){return `<div class="pagehead"><div><h2>${esc(title)}</h2><p>${esc(sub)}</p></div>${extra}</div>`;}
  function patientSelect(){return `<select id="patient-select" class="select" aria-label="選擇個案">${state.patients.map(p=>`<option value="${p.id}" ${p.id===state.selectedPatientId?'selected':''}>${esc(p.display_name)}（${esc(p.account_code)}）</option>`).join('')}</select>`;}
  function statusPill(status){const [label,cl]=statusMeta[status]||statusMeta.unreported;return `<span class="status ${cl}">${label}</span>`;}
  function taskMarkup(t,controls=false){return `<article class="task"><div class="task-top"><div><h3>${esc(t.name)}</h3><div class="task-meta">${t.kind==='grasp'?'GRASP 活動':'額外居家活動'}${t.section?`・第 ${t.section} 部分`:''}　${t.repetitions&&t.sets?`・${t.repetitions} 次 × ${t.sets} 組`:''}</div></div>${statusPill(t.status)}</div>${t.note?`<p class="small"><b>治療師備註：</b>${esc(t.note)}</p>`:''}${t.instruction?`<p class="small muted">${esc(t.instruction)}</p>`:''}${t.video_url?`<p><a href="${esc(t.video_url)}" target="_blank" rel="noopener noreferrer">▶ 觀看示範影片</a></p>`:''}${t.reported_at?`<div class="tiny muted">回報時間：${new Date(t.reported_at).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'})}${t.reporter_role==='caregiver'?'・家屬協助':''}</div>`:''}${controls?`<div class="task-actions"><button class="btn btn-primary btn-sm" data-action="report" data-task="${t.id}" data-status="done">✓ 已完成</button><button class="btn btn-secondary btn-sm" data-action="report" data-task="${t.id}" data-status="partial">部分完成</button><button class="btn btn-plain btn-sm" data-action="report" data-task="${t.id}" data-status="not_done">今日未執行</button></div>`:''}</article>`;}

  function patientPage(){
    const v=state.patientView,p=state.patient,tasks=state.dailyTasks;
    if(v==='assessment')return shell(`${pagehead('評估內容及分級','本頁僅供查看；評估內容由治療師管理。')}<section class="card"><div class="grid2"><div class="readonly"><div class="label">GRASP Level</div><div class="value"><b>${p.grasp_level?`Level ${p.grasp_level}`:'尚未設定'}</b></div></div><div class="readonly"><div class="label">Brunnstrom stage</div><div class="value">${esc(p.brunnstrom_stage||'尚未填寫')}</div></div></div><div class="readonly"><div class="label">方案名稱</div><div class="value">${esc(p.plan_name||'個別化居家方案')}</div></div><div class="readonly"><div class="label">其他評估（含 ADL 觀察）</div><div class="value">${esc(p.other_assessment||'治療師尚未填寫')}</div></div><div class="readonly"><div class="label">個別安全注意事項</div><div class="value">${esc(p.safety_notes||'請遵從治療師指示')}</div></div></section>`);
    if(v==='grasp'||v==='extras'){
      const filtered=tasks.filter(t=>t.kind===(v==='grasp'?'grasp':'extra'));
      return shell(`${pagehead(v==='grasp'?'GRASP 活動':'額外居家活動','以下內容由治療師依您的評估結果安排。')}${filtered.length?`<div class="task-list">${filtered.map(t=>taskMarkup(t,false)).join('')}</div>`:`<div class="card empty">目前沒有指派此類活動。</div>`}`);
    }
    if(v==='report')return shell(`${pagehead('今日完成回報','請逐項選擇實際執行情況；可依實際狀況修正回報。')}${tasks.length?`<div class="task-list">${tasks.map(t=>taskMarkup(t,true)).join('')}</div>`:`<div class="card empty">今日尚無復健任務，請聯絡治療師。</div>`}`);
    const done=tasks.filter(t=>t.status==='done').length,partial=tasks.filter(t=>t.status==='partial').length,notDone=tasks.filter(t=>t.status==='not_done').length,unreported=tasks.filter(t=>t.status==='unreported').length;
    return shell(`${pagehead('今日復健',`您好，${p.display_name}。今天的活動已由治療師安排。`)}<div class="grid3"><div class="stat"><div class="label">已完成</div><div class="num">${done}/${tasks.length}</div></div><div class="stat"><div class="label">部分完成</div><div class="num">${partial}</div></div><div class="stat"><div class="label">今日未執行</div><div class="num">${notDone}</div></div></div><div class="stat" style="margin-top:12px"><div class="label">尚未回報（不代表未執行）</div><div class="num">${unreported}</div><button class="btn btn-primary" data-action="nav" data-view="report">前往完成回報</button></div><section class="card" style="margin-top:14px"><h3>今日活動</h3>${tasks.length?`<div class="task-list">${tasks.slice(0,5).map(t=>taskMarkup(t,false)).join('')}</div>`:'<div class="empty">治療師尚未指派今日活動。</div>'}</section><div class="notice" style="margin-top:14px"><strong>安全提醒</strong>請依治療師指定方式練習；若出現新發生的神經學症狀、胸痛、嚴重喘促或明顯不適，請停止活動並立即尋求適當醫療協助。</div>`);
  }

  async function therapistRecords(){
    const date=state.recordDate||today();
    const {data,error}=await state.client.from('daily_tasks').select('*').eq('patient_id',state.selectedPatientId).eq('task_date',date).order('sort_order');
    if(error)throw error;return data||[];
  }
  async function loadTherapistRecords(doRender=true){try{state.dailyTasks=await therapistRecords();if(doRender)render();}catch(e){state.error=e.message;}}

  function patientManagement(){
    const p=state.patient;
    if(!p)return `${pagehead('個案與方案','請先建立個案。')}<section class="card"><h3>新增病人帳號</h3><form id="create-patient-form"><div class="field"><label>個案編號／登入帳號</label><input name="account_code" required minlength="3" maxlength="24" pattern="[A-Za-z0-9][A-Za-z0-9_-]{2,23}" placeholder="例如：GR001 或 PT_001"></div><div class="field"><label>自行設定登入密碼</label><input name="password" type="password" required minlength="6" maxlength="64" autocomplete="new-password" placeholder="至少 6 個字元"></div><div class="field"><label>再次輸入登入密碼</label><input name="password_confirm" type="password" required minlength="6" maxlength="64" autocomplete="new-password" placeholder="再次確認密碼"></div><button class="btn btn-primary" type="submit">建立病人帳號</button><p class="tiny muted">編號限英文字母、數字、底線及連字號；密碼不會儲存在病人資料表。</p></form></section><section class="card" style="margin-top:14px"><h3>目前個案</h3><div class="empty">尚無個案。</div></section>`;
    const items=new Map(state.planItems.map(x=>[`${x.kind}:${x.activity_id}`,x]));
    const renderItems=(arr,kind)=>arr.map(a=>{const key=`${kind}:${a.id}`,x=items.get(key);return `<div class="activity-item"><input type="checkbox" name="plan_item" value="${esc(key)}" id="item_${esc(kind)}_${esc(a.id)}" ${x?'checked':''}><div><label for="item_${esc(kind)}_${esc(a.id)}"><b>${esc(a.name)}</b></label>${kind==='grasp'?`<div class="tiny muted">GRASP 第 ${a.section} 部分</div>`:`<div class="tiny muted">${esc(a.category||'額外居家活動')}</div>`}<div class="dose-row"><label>次數<input type="number" min="1" step="1" name="reps_${esc(key)}" value="${x?.repetitions??''}" placeholder="次數"></label><label>組數<input type="number" min="1" step="1" name="sets_${esc(key)}" value="${x?.sets??''}" placeholder="組數"></label></div><div class="note-row"><label>備註<input name="note_${esc(key)}" value="${esc(x?.note||'')}" placeholder="例如：注意姿勢、不適即停止"></label></div></div></div>`;}).join('');
    const groups=[1,2,3,4,5].map(n=>`<details class="activity-group" ${n===1?'open':''}><summary>GRASP 第 ${n} 部分（${state.catalog.filter(a=>a.section===n).length} 項）</summary>${renderItems(state.catalog.filter(a=>a.section===n),'grasp')||'<p class="small muted" style="padding:0 14px">尚無活動。</p>'}</details>`).join('');
    const extraGroups=[...new Set(state.extraCatalog.map(x=>x.category||'額外居家活動'))].map(cat=>`<details class="activity-group"><summary>${esc(cat)}</summary>${renderItems(state.extraCatalog.filter(x=>(x.category||'額外居家活動')===cat),'extra')}</details>`).join('');
    return `${pagehead('個案與方案設定','選取個案、設定評估與活動。已建立的每日任務會保留快照；新方案從下一個尚未建立任務的日期起套用。',patientSelect())}<section class="card" style="margin-bottom:14px"><h3>新增病人帳號</h3><form id="create-patient-form"><div class="form-grid"><div class="field"><label>個案編號／登入帳號</label><input name="account_code" required minlength="3" maxlength="24" pattern="[A-Za-z0-9][A-Za-z0-9_-]{2,23}" placeholder="例如：GR001 或 PT_001"></div><div class="field"><label>自行設定登入密碼</label><input name="password" type="password" required minlength="6" maxlength="64" autocomplete="new-password" placeholder="至少 6 個字元"></div><div class="field"><label>再次輸入登入密碼</label><input name="password_confirm" type="password" required minlength="6" maxlength="64" autocomplete="new-password" placeholder="再次確認密碼"></div><div class="field" style="align-self:end"><button class="btn btn-primary" type="submit">建立病人帳號</button></div></div><p class="tiny muted">同一編號不能重複使用。密碼由 Supabase Auth 保管，網站資料表不儲存明文密碼。</p></form></section><div class="grid2"><section class="card"><h3>個案評估及分級</h3><form id="assessment-form"><div class="field"><label>GRASP Level</label><select name="grasp_level"><option value="">尚未設定</option>${[1,2,3].map(n=>`<option value="${n}" ${String(p.grasp_level||'')===String(n)?'selected':''}>Level ${n}</option>`).join('')}</select></div><div class="field"><label>Brunnstrom stage</label><input name="brunnstrom_stage" value="${esc(p.brunnstrom_stage||'')}" placeholder="由治療師填寫"></div><div class="field"><label>其他評估（參考個案 ADL）</label><textarea name="other_assessment" placeholder="進食、穿衣、個人清潔、如廁、移位、家務參與等">${esc(p.other_assessment||'')}</textarea></div><div class="field"><label>個別安全注意事項</label><textarea name="safety_notes">${esc(p.safety_notes||'')}</textarea></div><div class="field"><label>方案名稱</label><input name="plan_name" value="${esc(p.plan_name||'個別化居家方案')}"></div><button class="btn btn-primary" type="submit">儲存評估資料</button></form></section><section class="card"><h3>個案登入資訊</h3><div class="readonly"><div class="label">個案編號／登入帳號</div><div class="value"><b>${esc(p.account_code)}</b></div></div><p class="small muted">密碼不會在此讀回；若病人忘記，請在下方設定新密碼並重新抄寫給病人。</p><form id="reset-password-form"><input type="hidden" name="patient_id" value="${p.id}"><div class="field"><label>設定新登入密碼</label><input name="password" type="password" required minlength="6" maxlength="64" autocomplete="new-password" placeholder="至少 6 個字元"></div><div class="field"><label>再次輸入新密碼</label><input name="password_confirm" type="password" required minlength="6" maxlength="64" autocomplete="new-password" placeholder="再次確認密碼"></div><button class="btn btn-secondary" type="submit">儲存新密碼</button></form><div class="subsection"><div class="label">個案識別</div><b>${esc(p.display_name)}</b></div></section></div><section class="card" style="margin-top:14px"><div class="pagehead"><div><h3>設定個案活動</h3><p>勾選需執行的活動，填入次數、組數及備註；兩欄次數與組數請同時填寫或同時留白。</p></div></div><form id="plan-form"><div class="subsection"><h3>GRASP 34 項活動資料庫</h3>${groups}</div><div class="subsection"><h3>額外居家活動資料庫</h3>${extraGroups||'<div class="empty">尚未建立額外活動，請先到「額外活動資料庫」新增。</div>'}</div><div class="toolbar" style="margin-top:16px"><button class="btn btn-primary" type="submit">儲存目前方案</button><button class="btn btn-secondary" type="button" data-action="save-template-current">一鍵將目前方案加入範本</button></div></form></section>`;
  }

  function templatesPage(){
    const p=state.patient,t=state.templates.find(x=>x.id===state.selectedTemplateId)||state.templates[0];
    const tplList=state.templates.map(x=>`<button class="patient-choice ${t?.id===x.id?'active':''}" data-action="select-template" data-id="${x.id}"><b>${esc(x.name)}</b><span>${esc(x.description||'無說明')} · ${Array.isArray(x.content)?x.content.length:0} 項活動</span></button>`).join('');
    return `${pagehead('方案範本','可以從目前個案方案一鍵建立範本，之後套用到其他個案。') }<div class="grid2"><section class="card"><h3>已儲存範本</h3>${tplList||'<div class="empty">尚未建立範本。</div>'}<div class="subsection"><h3>建立範本</h3><p class="small muted">從右側目前選取個案的方案建立。請勿在範本名稱或說明填入病人個資。</p><form id="template-create-form"><div class="field"><label>範本名稱</label><input name="name" required placeholder="例如：上肢居家方案 A"></div><div class="field"><label>範本說明</label><textarea name="description" placeholder="適用情境、方案版次或注意事項"></textarea></div><button class="btn btn-primary" type="submit" ${p?'':'disabled'}>從目前個案方案建立範本</button></form></div></section><section class="card">${t?`<h3>修改範本</h3><form id="template-edit-form"><input type="hidden" name="id" value="${t.id}"><div class="field"><label>範本名稱</label><input name="name" value="${esc(t.name)}" required></div><div class="field"><label>範本說明</label><textarea name="description">${esc(t.description||'')}</textarea></div><button class="btn btn-secondary" type="submit">儲存範本名稱與說明</button></form><div class="subsection"><h3>範本內容</h3>${(t.content||[]).map(x=>`<div class="readonly"><b>${esc(x.name_snapshot||x.activity_id)}</b><div class="tiny muted">${x.kind==='grasp'?'GRASP':'額外居家活動'}・${x.repetitions&&x.sets?`${x.repetitions} 次 × ${x.sets} 組`:''}</div>${x.note?`<div class="small">${esc(x.note)}</div>`:''}</div>`).join('')||'<div class="empty">沒有活動項目</div>'}<button class="btn btn-primary btn-full" data-action="apply-template" data-id="${t.id}" ${p?'':'disabled'}>套用到目前選取個案：${esc(p?.display_name||'請先選取個案')}</button></div>`:'<div class="empty">請先建立或選擇範本。</div>'}</section></div>`;
  }

  function libraryPage(kind){
    const grasp=kind==='grasp',arr=grasp?state.catalog:state.extraCatalog;
    return `${pagehead(grasp?'GRASP 34 項活動資料庫':'額外居家活動資料庫','由治療師維護活動名稱、分類、操作說明與影片網址。請依院方採用的正式手冊核對內容。')}<section class="card"><div class="notice"><strong>臨床內容提醒</strong>${grasp?'目前 34 項活動是建置用佔位項目，不是官方 GRASP 活動清單。請依院方合法取得的手冊填寫。':'額外居家活動應由治療師依個案 ADL、環境及安全風險評估後建立。'}</div>${arr.map(x=>`<form class="library-form" data-id="${x.id}" data-kind="${kind}" style="border-top:1px solid var(--line);padding:12px 0"><div class="grid2"><div class="field"><label>活動名稱</label><input name="name" value="${esc(x.name)}" required></div><div class="field"><label>${grasp?'GRASP 分類':'活動類別'}</label>${grasp?`<select name="section">${[1,2,3,4,5].map(n=>`<option value="${n}" ${x.section===n?'selected':''}>第 ${n} 部分</option>`).join('')}</select>`:`<input name="category" value="${esc(x.category||'額外居家活動')}">`}</div></div><div class="field"><label>示範影片網址</label><input name="video_url" type="url" value="${esc(x.video_url||'')}" placeholder="https://..."></div><div class="field"><label>活動步驟／安全注意事項</label><textarea name="instruction">${esc(x.instruction||'')}</textarea></div><button class="btn btn-secondary btn-sm" type="submit">儲存此活動</button></form>`).join('')}</section>${!grasp?`<section class="card" style="margin-top:14px"><h3>新增額外居家活動</h3><form id="extra-add-form"><div class="grid2"><div class="field"><label>活動名稱</label><input name="name" required placeholder="例如：擦桌子"></div><div class="field"><label>類別</label><input name="category" placeholder="例如：家務活動"></div></div><div class="field"><label>示範影片網址</label><input name="video_url" type="url"></div><div class="field"><label>活動步驟／注意事項</label><textarea name="instruction"></textarea></div><button class="btn btn-primary" type="submit">新增額外活動</button></form></section>`:''}`;
  }

  async function recordsPage(){
    return `${pagehead('每日完成紀錄','選取個案與日期，查看各項活動回報及時間戳記。')}<section class="card"><div class="toolbar"><div style="min-width:220px;flex:1">${patientSelect()}</div><label class="small">日期 <input id="record-date" type="date" value="${esc(state.recordDate)}"></label><button class="btn btn-secondary" data-action="refresh-records">重新整理</button></div><div id="record-content" class="loading-panel">正在讀取當日紀錄…</div></section>`;
  }

  async function render(){
    if(!state.user){root.innerHTML=loginView();return;}
    if(state.role==='patient'){root.innerHTML=patientPage();return;}
    let content='';
    if(state.view==='patients')content=patientManagement();
    else if(state.view==='templates')content=templatesPage();
    else if(state.view==='grasp')content=libraryPage('grasp');
    else if(state.view==='extras')content=libraryPage('extras');
    else if(state.view==='records')content=await recordsPage();
    root.innerHTML=shell(content);
    if(state.view==='records')await loadTherapistRecordsIntoDOM();
  }
  async function loadTherapistRecordsIntoDOM(){
    const el=document.getElementById('record-content');if(!el)return;
    try{const rows=await therapistRecords();el.innerHTML=rows.length?`<div class="table-wrap"><table><thead><tr><th>活動</th><th>執行要求</th><th>狀態</th><th>回報時間</th></tr></thead><tbody>${rows.map(x=>`<tr><td>${esc(x.name)}</td><td>${x.repetitions&&x.sets?`${x.repetitions} 次 × ${x.sets} 組`:esc(x.note||'依指示')}</td><td>${statusPill(x.status)}</td><td>${x.reported_at?new Date(x.reported_at).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'}):'—'}</td></tr>`).join('')}</tbody></table></div>`:'<div class="empty">此日期尚無任務或紀錄。未產生任務不等於病人未執行。</div>';}
    catch(e){el.innerHTML=`<div class="notice-error">${esc(e.message)}</div>`;}
  }

  async function handleLogin(form){
    const data=new FormData(form);state.error='';state.message='';busy('正在登入…');
    let res;
    if(state.loginMode==='patient'){
      const serial=String(data.get('serial')||'').trim().toUpperCase();const password=String(data.get('password')||'');
      if(!/^[A-Z0-9][A-Z0-9_-]{2,23}$/.test(serial)){state.error='個案編號需為 3–24 個英文字母、數字、底線或連字號，且第一個字元須為英文字母或數字。';render();return;}
      if(password.length<6){state.error='登入密碼至少需要 6 個字元。';render();return;}
      const email=`${serial.toLowerCase()}@patient.grasp.invalid`;
      res=await state.client.auth.signInWithPassword({email,password});
    }else res=await state.client.auth.signInWithPassword({email:String(data.get('email')||'').trim(),password:String(data.get('password')||'')});
    if(res.error){state.error='登入失敗，請確認個案編號與密碼，或聯絡治療師。';render();return;}
    state.user=res.data.user;await enterApp();
  }

  async function createPatient(form){
    const d=new FormData(form),account_code=String(d.get('account_code')||'').trim().toUpperCase(),password=String(d.get('password')||''),passwordConfirm=String(d.get('password_confirm')||'');
    if(!/^[A-Z0-9][A-Z0-9_-]{2,23}$/.test(account_code))throw new Error('個案編號需為 3–24 個英文字母、數字、底線或連字號，且第一個字元須為英文字母或數字。');
    if(password.length<6||password.length>64)throw new Error('登入密碼長度需為 6–64 個字元。');
    if(password!==passwordConfirm)throw new Error('兩次輸入的登入密碼不一致。');
    const {data,error}=await state.client.functions.invoke('patient-admin',{body:{action:'create_patient',account_code,password}});
    if(error){let msg='建立病人帳號失敗，請確認編號是否已使用及密碼設定。';try{const context=error.context;if(context&&typeof context.json==='function'){const body=await context.json();if(body?.error)msg=body.error;}}catch{}throw new Error(msg);}
    state.selectedPatientId=data.patient_id;
    await loadTherapist();
    state.credentials={serial:data.account_code,password};
    state.message='病人帳號已建立。請將編號與密碼抄寫交給病人。';
    state.error='';render();
  }

  async function setPatientPassword(form){
    const d=new FormData(form),patient_id=String(d.get('patient_id')||''),password=String(d.get('password')||''),passwordConfirm=String(d.get('password_confirm')||'');
    if(!patient_id)throw new Error('找不到個案編號。');
    if(password.length<6||password.length>64)throw new Error('登入密碼長度需為 6–64 個字元。');
    if(password!==passwordConfirm)throw new Error('兩次輸入的新密碼不一致。');
    if(!confirm('確定設定此個案的新登入密碼？舊密碼會立即失效。'))return;
    const {data,error}=await state.client.functions.invoke('patient-admin',{body:{action:'set_password',patient_id,password}});
    if(error){let msg='設定密碼失敗，請稍後再試。';try{const context=error.context;if(context&&typeof context.json==='function'){const body=await context.json();if(body?.error)msg=body.error;}}catch{}throw new Error(msg);}
    state.credentials={serial:data.account_code,password};state.message='新密碼已設定，請立即抄寫並交給病人。';state.error='';render();
  }

  async function saveAssessment(form){
    const d=new FormData(form);const payload={grasp_level:d.get('grasp_level')?Number(d.get('grasp_level')):null,brunnstrom_stage:String(d.get('brunnstrom_stage')||'').trim(),other_assessment:String(d.get('other_assessment')||'').trim(),safety_notes:String(d.get('safety_notes')||'').trim(),plan_name:String(d.get('plan_name')||'').trim()};
    const {error}=await state.client.from('patients').update(payload).eq('id',state.patient.id);if(error)throw error;
    state.patient={...state.patient,...payload};state.patients=state.patients.map(p=>p.id===state.patient.id?state.patient:p);setMessage('評估與分級已儲存，病人端將同步更新。');
  }

  async function savePlan(form){
    const d=new FormData(form),selected=[...new Set(d.getAll('plan_item').map(String))],items=[];
    for(let i=0;i<selected.length;i++){
      const key=selected[i],parts=key.split(':'),kind=parts[0],activity_id=parts.slice(1).join(':');
      const repsRaw=String(d.get(`reps_${key}`)||'').trim(),setsRaw=String(d.get(`sets_${key}`)||'').trim();
      if((repsRaw&&!setsRaw)||(!repsRaw&&setsRaw))throw new Error('每項活動的次數與組數請同時填寫，或同時留白。');
      const repetitions=repsRaw?Number(repsRaw):null,sets=setsRaw?Number(setsRaw):null;
      if((repetitions!==null&&(!Number.isInteger(repetitions)||repetitions<1))||(sets!==null&&(!Number.isInteger(sets)||sets<1)))throw new Error('次數與組數必須是大於 0 的整數。');
      items.push({kind,activity_id,repetitions,sets,note:String(d.get(`note_${key}`)||'').trim(),sort_order:i});
    }
    const {error}=await state.client.rpc('save_patient_plan',{p_patient_id:state.patient.id,p_items:items});if(error)throw error;
    await loadSelectedPatient(false);setMessage('個案方案已儲存。每日任務會保留已建立的歷史快照，新設定會套用到之後新建立的每日任務。');
  }

  async function createTemplate(form){
    if(!state.patient)throw new Error('請先選取個案。');
    const d=new FormData(form),name=String(d.get('name')||'').trim(),description=String(d.get('description')||'').trim();if(!name)throw new Error('請輸入範本名稱。');
    const content=state.planItems.map((x,i)=>{const a=x.kind==='grasp'?state.catalog.find(y=>y.id===x.activity_id):state.extraCatalog.find(y=>y.id===x.activity_id);return {kind:x.kind,activity_id:x.activity_id,repetitions:x.repetitions??null,sets:x.sets??null,note:x.note||'',sort_order:i,name_snapshot:a?.name||x.activity_id};});
    const {data,error}=await state.client.from('plan_templates').insert({clinic_id:state.profile.clinic_id,name,description,content,created_by:state.user.id}).select().single();if(error)throw error;
    state.templates.push(data);state.selectedTemplateId=data.id;setMessage('已將目前個案方案儲存為範本。');
  }
  async function editTemplate(form){
    const d=new FormData(form),id=d.get('id'),name=String(d.get('name')||'').trim(),description=String(d.get('description')||'').trim();if(!name)throw new Error('範本名稱不可空白。');
    const {error}=await state.client.from('plan_templates').update({name,description}).eq('id',id);if(error)throw error;
    state.templates=state.templates.map(t=>t.id===id?{...t,name,description}:t);setMessage('範本名稱與說明已更新。');
  }
  async function applyTemplate(id){
    const t=state.templates.find(x=>x.id===id);if(!t||!state.patient)throw new Error('請選取範本及個案。');
    if(!confirm(`確定將「${t.name}」套用至「${state.patient.display_name}」？目前尚未回報的每日任務快照不會被改寫，新方案套用到後續新建立的每日任務。`))return;
    const {error}=await state.client.rpc('save_patient_plan',{p_patient_id:state.patient.id,p_items:t.content||[]});if(error)throw error;
    await loadSelectedPatient(false);setMessage(`已將「${t.name}」套用到個案。`);
  }

  async function saveLibraryForm(form){
    const id=form.dataset.id,kind=form.dataset.kind,d=new FormData(form),payload={name:String(d.get('name')||'').trim(),instruction:String(d.get('instruction')||'').trim(),video_url:String(d.get('video_url')||'').trim()||null};
    if(payload.video_url&&!/^https?:\/\//i.test(payload.video_url))throw new Error('影片網址請使用 http 或 https。');
    const table=kind==='grasp'?'grasp_activities':'extra_activity_library';
    if(kind==='grasp')payload.section=Number(d.get('section'));else payload.category=String(d.get('category')||'額外居家活動').trim();
    const {error}=await state.client.from(table).update(payload).eq('id',id);if(error)throw error;
    if(kind==='grasp')state.catalog=state.catalog.map(x=>x.id===id?{...x,...payload}:x);else state.extraCatalog=state.extraCatalog.map(x=>x.id===id?{...x,...payload}:x);
    setMessage('活動資料已儲存。');
  }
  async function addExtra(form){
    const d=new FormData(form),payload={clinic_id:state.profile.clinic_id,name:String(d.get('name')||'').trim(),category:String(d.get('category')||'額外居家活動').trim(),video_url:String(d.get('video_url')||'').trim()||null,instruction:String(d.get('instruction')||'').trim(),is_active:true};
    if(payload.video_url&&!/^https?:\/\//i.test(payload.video_url))throw new Error('影片網址請使用 http 或 https。');
    const {data,error}=await state.client.from('extra_activity_library').insert(payload).select().single();if(error)throw error;
    state.extraCatalog.push(data);setMessage('已新增額外居家活動。');
  }

  async function reportTask(id,status){
    const {error}=await state.client.from('daily_tasks').update({status}).eq('id',id);if(error)throw error;
    await refreshPatientTasks();setMessage('完成回報已同步儲存。');
  }

  async function savePlanAsTemplateFromForm(){
    const form=document.getElementById('plan-form');if(!form||!state.patient)throw new Error('請先開啟個案方案設定。');
    const name=String(prompt('請輸入範本名稱（不要輸入病人姓名或個資）')||'').trim();if(!name)return;
    const d=new FormData(form),selected=[...new Set(d.getAll('plan_item').map(String))],items=[];
    for(let i=0;i<selected.length;i++){
      const key=selected[i],parts=key.split(':'),kind=parts[0],activity_id=parts.slice(1).join(':');
      const rr=String(d.get(`reps_${key}`)||'').trim(),ss=String(d.get(`sets_${key}`)||'').trim();
      if((rr&&!ss)||(!rr&&ss))throw new Error('每項活動的次數與組數請同時填寫，或同時留白。');
      const repetitions=rr?Number(rr):null,sets=ss?Number(ss):null;
      if((repetitions!==null&&(!Number.isInteger(repetitions)||repetitions<1))||(sets!==null&&(!Number.isInteger(sets)||sets<1)))throw new Error('次數與組數必須是大於 0 的整數。');
      const a=kind==='grasp'?state.catalog.find(x=>x.id===activity_id):state.extraCatalog.find(x=>x.id===activity_id);
      items.push({kind,activity_id,repetitions,sets,note:String(d.get(`note_${key}`)||'').trim(),sort_order:i,name_snapshot:a?.name||activity_id});
    }
    const {error:saveError}=await state.client.rpc('save_patient_plan',{p_patient_id:state.patient.id,p_items:items});if(saveError)throw saveError;
    const {data,error}=await state.client.from('plan_templates').insert({clinic_id:state.profile.clinic_id,name,description:'由目前個案方案建立；套用前請依個案評估確認。',content:items,created_by:state.user.id}).select().single();if(error)throw error;
    state.templates.push(data);state.selectedTemplateId=data.id;state.planItems=items;state.view='templates';setMessage(`已將目前表單設定儲存並加入範本「${name}」。`);
  }

  root.addEventListener('submit',async e=>{
    const f=e.target;if(!(f instanceof HTMLFormElement))return;e.preventDefault();
    try{
      if(f.id==='login-form'){await handleLogin(f);return;}
      if(f.id==='create-patient-form'){await createPatient(f);return;}
      if(f.id==='reset-password-form'){await setPatientPassword(f);return;}
      if(f.id==='assessment-form'){await saveAssessment(f);return;}
      if(f.id==='plan-form'){await savePlan(f);return;}
      if(f.id==='template-create-form'){await createTemplate(f);return;}
      if(f.id==='template-edit-form'){await editTemplate(f);return;}
      if(f.classList.contains('library-form')){await saveLibraryForm(f);return;}
      if(f.id==='extra-add-form'){await addExtra(f);return;}
    }catch(err){setError(err);}
  });

  root.addEventListener('click',async e=>{
    const b=e.target.closest('[data-action]');if(!b)return;
    try{
      const action=b.dataset.action;
      if(action==='login-mode'){state.loginMode=b.dataset.mode;state.error='';state.message='';render();}
      else if(action==='clear-credentials'){state.credentials=null;state.message='登入資料已關閉；如遺失，請由治療師設定新密碼。';render();}
      else if(action==='logout'){state.credentials=null;if(state.channel)await state.client.removeChannel(state.channel);state.channel=null;await state.client.auth.signOut();Object.assign(state,{user:null,profile:null,role:null,patient:null,patients:[],selectedPatientId:null,planItems:[],dailyTasks:[],error:'',message:''});render();}
      else if(action==='nav'){if(state.role==='therapist'){state.view=b.dataset.view;if(state.view==='records')await loadTherapistRecords(false);}else state.patientView=b.dataset.view;render();}
      
      else if(action==='save-template-current'){await savePlanAsTemplateFromForm();}
      else if(action==='select-template'){state.selectedTemplateId=b.dataset.id;render();}
      else if(action==='apply-template'){await applyTemplate(b.dataset.id);}
      else if(action==='report'){await reportTask(b.dataset.task,b.dataset.status);}
      else if(action==='refresh-records'){await loadTherapistRecords();await loadTherapistRecordsIntoDOM();}
    }catch(err){setError(err);}
  });

  root.addEventListener('change',async e=>{
    const el=e.target;
    try{
      if(el.id==='patient-select'){state.selectedPatientId=el.value;await loadSelectedPatient();if(state.view==='records'){await loadTherapistRecords(false);await loadTherapistRecordsIntoDOM();}}
      if(el.id==='record-date'){state.recordDate=el.value||today();await loadTherapistRecords(false);await loadTherapistRecordsIntoDOM();}
    }catch(err){setError(err);}
  });

  document.addEventListener('visibilitychange',async()=>{
    if(document.visibilityState==='visible'&&state.user){if(state.role==='patient'){await state.client.rpc('ensure_my_daily_tasks');await refreshPatientTasks(false);}else if(state.view==='records')await loadTherapistRecords(false);render();}
  });
  window.addEventListener('online',()=>{if(state.user){if(state.role==='patient')state.client.rpc('ensure_my_daily_tasks').then(()=>refreshPatientTasks());else loadTherapist();}});
  init().catch(setError);
})();
