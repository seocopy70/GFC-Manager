const $ = (s, root=document) => root.querySelector(s);
const $$ = (s, root=document) => [...root.querySelectorAll(s)];
const state = { csrf:null, user:null, customers:[], contracts:[], active:null, candidates:[], pendingCustomer:null, searchTimer:null, joinDate:"2025-01", clubTier:"club_350", horizon:24, flow:"all", cashflow:[] };

function esc(v="") { return String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
function date(v) { if(!v) return "—"; const d=new Date(v); return Number.isNaN(d.getTime()) ? "—" : new Intl.DateTimeFormat("ko-KR",{year:"numeric",month:"2-digit",day:"2-digit"}).format(d); }
function notice(message, kind="error") { const el=$("#notice"); el.textContent=message; el.className="notice "+kind; el.classList.remove("hidden"); window.scrollTo({top:0,behavior:"smooth"}); }
function clearNotice(){ $("#notice").classList.add("hidden"); document.querySelectorAll(".modal-error").forEach(x=>{x.classList.add("hidden");x.textContent="";}); }
function open(id){ const d=$("#"+id); if(!d.open)d.showModal(); }
function close(id){ const d=$("#"+id); if(d.open)d.close(); }
function formObject(form){ return Object.fromEntries(new FormData(form).entries()); }
function showError(err){
  const message=err.message || "요청을 처리하지 못했습니다.";
  const active=$("dialog[open]");
  const inline=active?.querySelector(".modal-error");
  if(inline){inline.textContent=message;inline.classList.remove("hidden");}
  else notice(message);
}
async function api(path, options={}) {
  const method=(options.method||"GET").toUpperCase();
  const headers={"Accept":"application/json",...(options.headers||{})};
  if(options.body && typeof options.body!=="string"){ headers["Content-Type"]="application/json"; options.body=JSON.stringify(options.body); }
  if(!["GET","HEAD"].includes(method) && state.csrf) headers["X-CSRF-Token"]=state.csrf;
  const response=await fetch(path,{...options,method,headers,credentials:"same-origin"});
  const type=response.headers.get("content-type")||"";
  const payload=type.includes("application/json")?await response.json():{};
  if(response.status===401){ state.user=null; state.csrf=null; throw new Error("로그인 세션이 없거나 만료되었습니다. 기존 GFC 앱에서 다시 로그인한 뒤 접속하세요."); }
  if(!response.ok) throw new Error(payload.error || "서버 요청에 실패했습니다. ("+response.status+")");
  return payload;
}
async function init(){
  try {
    const session=await api("api/auth/session");
    if(!session.user){ notice("로그인 세션을 확인할 수 없습니다. 기존 GFC 앱과 동일한 도메인에서 로그인한 뒤 이용하세요."); $("#user-name").textContent="로그인 필요"; return; }
    state.user=session.user; state.csrf=session.csrfToken;
    $("#user-name").textContent=session.user.username || session.user.email || "로그인 사용자";
    $("#user-avatar").textContent=(session.user.username||"G").slice(0,1).toUpperCase();
    await loadCustomers();
    await loadContracts();
    await loadDashboardSettings();
    await loadDashboard();
    await loadCustomFieldSettings();
  } catch(e){ showError(e); }
}
async function loadContracts(){
  const status=$("#contract-connection-status");
  try {
    const result=await api("api/contracts");
    state.contracts=result.contracts||[];
    status.textContent="연결됨 · "+state.contracts.length+"건";
    $("#contract-rows").innerHTML=state.contracts.length?state.contracts.map(x=>`<tr><td><strong>${esc(x.client||"고객 미기재")}</strong></td><td>${esc(x.title||"상품명 미기재")}</td><td>${esc(x.contract_type||"—")}</td><td>${esc(x.company||"—")}</td><td>${Number(x.premium||0).toLocaleString("ko-KR")}원</td><td>${esc(x.status||"—")}</td><td>${date(x.start_date)}</td></tr>`).join(""):'<tr><td colspan="7" class="empty">조회된 계약이 없습니다.</td></tr>';
    $("#contract-mobile-rows").innerHTML=state.contracts.length?state.contracts.map(x=>`<article class="history-row"><div><strong>${esc(x.client||"고객 미기재")} · ${esc(x.title||"상품명 미기재")}</strong><small>${esc(x.contract_type||"—")} · ${Number(x.premium||0).toLocaleString("ko-KR")}원 · ${esc(x.status||"—")}</small></div></article>`).join(""):'<div class="empty">조회된 계약이 없습니다.</div>';
  } catch(e) {
    status.textContent="연결 설정 필요";
    $("#contract-rows").innerHTML='<tr><td colspan="7" class="empty">기존 GFC DB 읽기 전용 연결을 설정한 뒤 조회할 수 있습니다.</td></tr>';
    $("#contract-mobile-rows").innerHTML='<div class="empty">기존 GFC DB 연결 설정이 필요합니다.</div>';
  }
}
async function loadCustomers(){
  clearNotice();
  const q=$("#search").value.trim();
  try {
    const [result,custom]=await Promise.all([api("api/customers"+(q?"?q="+encodeURIComponent(q):"")),api("api/custom-field-list-values")]);
    state.customers=result.customers||[];state.customFields=custom.fields||[];state.customFieldValues={};
    (custom.values||[]).forEach(v=>{state.customFieldValues[v.customer_id] ||= {};state.customFieldValues[v.customer_id][v.field_id]=v.field_value;});
    renderCustomers();
  } catch(e){ showError(e); $("#customer-rows").innerHTML='<tr><td colspan="6" class="empty">고객 목록을 불러오지 못했습니다.</td></tr>'; }
}
function renderCustomers(){
  $("#customer-count").textContent=state.customers.length.toLocaleString("ko-KR");
  if(!state.customers.length){
    $("#custom-field-heads").outerHTML=(state.customFields||[]).map((f,i)=>"<th "+(i===(state.customFields.length-1)?'id="custom-field-heads"':"")+">"+esc(f.field_name)+"</th>").join("")||'<th id="custom-field-heads"></th>';
    $("#customer-rows").innerHTML='<tr><td colspan="'+(6+(state.customFields||[]).length)+'" class="empty">검색 결과가 없습니다. 새 고객을 등록해 보세요.</td></tr>';
    $("#mobile-rows").innerHTML='<div class="empty">검색 결과가 없습니다.</div>'; return;
  }
  $("#custom-field-heads").outerHTML=(state.customFields||[]).map((f,i)=>"<th "+(i===(state.customFields.length-1)?'id="custom-field-heads"':"")+">"+esc(f.field_name)+"</th>").join("")||'<th id="custom-field-heads"></th>';
  $("#customer-rows").innerHTML=state.customers.map(c=>{const values=state.customFieldValues[c.id]||{};const extra=(state.customFields||[]).map(f=>"<td>"+esc(values[f.id]||"—")+"</td>").join("");return `<tr data-open-customer="${esc(c.id)}"><td><strong>${esc(c.name)}</strong><small class="subline">${esc(c.email||"이메일 미등록")}</small></td><td>${esc(c.primary_phone||"미등록")}</td><td>${esc(c.email||"—")}</td><td><span class="tag">${esc(c.category||"미분류")}</span></td><td>${date(c.updated_at)}</td>${extra}<td><button class="text-button" data-open-customer="${esc(c.id)}">상세 보기 →</button></td></tr>`;}).join("");
  $("#mobile-rows").innerHTML=state.customers.map(c=>`<button class="mobile-customer" data-open-customer="${esc(c.id)}"><span><strong>${esc(c.name)}</strong><small>${esc(c.primary_phone||"전화번호 미등록")}</small></span><span class="tag">${esc(c.category||"미분류")}</span></button>`).join("");
}
function resetCustomerForm(){
  $("#customer-form").reset(); $("#duplicate-panel").classList.add("hidden");
  $("#customer-form-title").textContent="새 고객 등록"; $("#save-customer").textContent="고객 등록";
  state.candidates=[]; state.pendingCustomer=null;
}
function createPayload(){
  const d=formObject($("#customer-form"));
  return {name:d.name.trim(),phone:(d.phone||"").trim(),email:(d.email||"").trim()||null,
    address:(d.address||"").trim()||null,category:(d.category||"").trim()||null,source:(d.source||"").trim()||null};
}
async function submitCustomer(force=false){
  const payload=state.pendingCustomer||createPayload();
  $("#save-customer").disabled=true;
  try {
    if(!force){
      const params=new URLSearchParams({name:payload.name,phone:payload.phone||""});
      const result=await api("api/customers/duplicate-candidates?"+params.toString());
      state.candidates=result.candidates||[];
      if(state.candidates.length){
        state.pendingCustomer=payload;
        $("#confirm-candidates").innerHTML=state.candidates.map(c=>`<div class="candidate"><div><strong>${esc(c.name)}</strong><small>${esc((c.phones||[]).join(" · ")||"전화번호 미등록")}</small></div><span class="tag">${({name_and_current_phone:"이름+현재 번호",name_and_historical_phone:"이름+과거 번호",name_only:"이름 일치",current_phone_only:"현재 번호 일치",historical_phone:"과거 번호 일치"}[c.match_reason]||"일치 후보")}</span></div>`).join("");
        close("customer-dialog"); open("confirm-dialog"); return;
      }
    }
    await api("api/customers",{method:"POST",body:payload});
    close("confirm-dialog"); close("customer-dialog"); resetCustomerForm();
    // 등록 직후에는 검색 조건을 초기화해 방금 등록한 고객이 전체 목록에 보이게 한다.
    clearTimeout(state.searchTimer);
    $("#search").value="";
    await loadCustomers();
    notice("고객을 등록했습니다.","success");
  } catch(e){ showError(e); }
  finally { $("#save-customer").disabled=false; }
}
async function openCustomer(id){
  clearNotice();
  try {
    const result=await api("api/customers/"+encodeURIComponent(id));
    state.active=result.customer;
    $("#detail-name").textContent=state.active.name;
    $("#detail-subtitle").textContent="고객 ID · "+state.active.id;
    const form=$("#edit-customer-form");
    for(const k of ["name","email","address","category","source"]) form.elements[k].value=state.active[k]||"";
    await Promise.all([loadPhones(),loadConsultations(),loadCustomFields()]);
    switchTab("profile"); open("detail-dialog");
  } catch(e){ showError(e); }
}
function switchTab(name){
  $$(".tab").forEach(b=>b.classList.toggle("active",b.dataset.tab===name));
  $$(".tab-panel").forEach(p=>p.classList.toggle("active",p.id==="panel-"+name));
}
async function loadPhones(){
  const result=await api("api/customers/"+state.active.id);
  const phones=result.phones||[];
  $("#phone-list").innerHTML=phones.length?phones.map(p=>`<div class="history-row"><div><strong>${esc(p.phone_number)}</strong><small>${p.is_primary?"대표번호 · ":""}사용 시작 ${date(p.valid_from)} · ${p.valid_to?"사용 종료 "+date(p.valid_to):"현재 사용 중"}</small></div>${!p.valid_to?'<button class="button ghost small" data-end-phone="'+esc(p.id)+'">사용 종료</button>':'<span class="tag muted">과거 번호</span>'}</div>`).join(""):'<div class="empty">등록된 전화번호가 없습니다.</div>';
}
async function loadCustomFields(){
  const result=await api("api/customers/"+state.active.id+"/custom-field-values");
  const fields=(result.fields||[]).filter(f=>f.is_visible&&f.show_in_form);
  $("#custom-field-list").innerHTML=fields.length?fields.map(f=>{
    const options=String(f.options||"").split("\n").filter(Boolean);
    let control="";
    if(f.field_type==="multiselect"){const selected=String(f.field_value||"").split(",");control='<select name="'+esc(f.id)+'" multiple>'+options.map(o=>'<option value="'+esc(o)+'" '+(selected.includes(o)?'selected':'')+'>'+esc(o)+'</option>').join("")+'</select>';}
    else if(f.field_type==="select")control='<select name="'+esc(f.id)+'"><option value="">선택</option>'+options.map(o=>'<option value="'+esc(o)+'" '+(f.field_value===o?'selected':'')+'>'+esc(o)+'</option>').join("")+'</select>';
    else if(f.field_type==="textarea")control='<textarea name="'+esc(f.id)+'" rows="2">'+esc(f.field_value||"")+'</textarea>';
    else if(f.field_type==="checkbox")control='<input type="checkbox" name="'+esc(f.id)+'" '+(f.field_value==="true"?'checked':'')+'>';
    else control='<input name="'+esc(f.id)+'" type="'+(f.field_type==="date"?"date":f.field_type==="number"?"number":"text")+'" value="'+esc(f.field_value||"")+'">';
    return '<label class="custom-field-edit"><span>'+esc(f.field_name)+'</span>'+control+'</label>';
  }).join(""):'<div class="empty">입력창에 표시할 사용자 정의 항목이 없습니다.</div>';
}
async function saveCustomFieldValues(e){
 e.preventDefault();const values={};$("#custom-field-list").querySelectorAll("input,select,textarea").forEach(el=>{values[el.name]=el.type==="checkbox"?String(el.checked):el.multiple?[...el.selectedOptions].map(o=>o.value).join(","):el.value;});
 try{await api("api/customers/"+state.active.id+"/custom-field-values",{method:"PUT",body:{values}});await loadCustomFields();await loadCustomers();notice("추가 정보를 저장했습니다.","success");}catch(err){showError(err);}
}
async function loadConsultations(){
  const result=await api("api/customers/"+state.active.id+"/consultations");
  const rows=result.consultations||[];
  $("#consultation-list").innerHTML=rows.length?rows.map(c=>`<article class="consultation"><time>${date(c.consulted_at||c.created_at)}</time><p>${esc(c.content).replace(/\n/g,"<br>")}</p></article>`).join(""):'<div class="empty">아직 상담 기록이 없습니다.</div>';
}
async function saveProfile(event){
  event.preventDefault();
  const d=formObject(event.currentTarget);
  try {
    const result=await api("api/customers/"+state.active.id,{method:"PATCH",body:{
      name:d.name.trim(),email:d.email.trim()||null,address:d.address.trim()||null,
      category:d.category.trim()||null,source:d.source.trim()||null
    }});
    state.active=result.customer; $("#detail-name").textContent=state.active.name;
    notice("고객 정보를 저장했습니다.","success"); await loadCustomers();
  } catch(e){ showError(e); }
}
async function addPhone(event){
  event.preventDefault(); const d=formObject(event.currentTarget);
  try {
    await api("api/customers/"+state.active.id+"/phones",{method:"POST",body:{phone:d.phone,isPrimary:!!event.currentTarget.elements.isPrimary.checked}});
    event.currentTarget.reset(); event.currentTarget.elements.isPrimary.checked=true;
    await loadPhones(); notice("전화번호를 추가했습니다.","success");
  } catch(e){ showError(e); }
}
async function endPhone(id){
  if(!confirm("이 전화번호의 사용을 종료할까요? 과거 이력은 보존됩니다.")) return;
  try { await api("api/customers/"+state.active.id+"/phones/"+id+"/end",{method:"POST",body:{}});
    await loadPhones(); notice("전화번호 사용을 종료했습니다.","success");
  } catch(e){ showError(e); }
}
async function addConsultation(event){
  event.preventDefault(); const content=event.currentTarget.elements.content.value.trim();
  if(!content)return;
  try { await api("api/customers/"+state.active.id+"/consultations",{method:"POST",body:{content}});
    event.currentTarget.reset(); await loadConsultations(); notice("상담 기록을 저장했습니다.","success");
  } catch(e){ showError(e); }
}
document.addEventListener("click",async e=>{
  const openButton=e.target.closest("[data-open-customer]");
  if(openButton){ openCustomer(openButton.dataset.openCustomer); return; }
  const closeButton=e.target.closest("[data-close]");
  if(closeButton){ close(closeButton.dataset.close); return; }
  const tab=e.target.closest("[data-tab]");
  if(tab){ switchTab(tab.dataset.tab); return; }
  const end=e.target.closest("[data-end-phone]");
  if(end){ endPhone(end.dataset.endPhone); }
});
$("#new-customer").addEventListener("click",()=>{resetCustomerForm();open("customer-dialog");});
$("#refresh").addEventListener("click",loadCustomers);
$("#contract-refresh").addEventListener("click",loadContracts);
$("#search").addEventListener("input",()=>{clearTimeout(state.searchTimer);state.searchTimer=setTimeout(loadCustomers,250);});
$("#customer-form").addEventListener("submit",e=>{e.preventDefault();submitCustomer(false);});
$("#force-create").addEventListener("click",()=>submitCustomer(true));
$("#back-to-edit").addEventListener("click",()=>{close("confirm-dialog");open("customer-dialog");});
$("#edit-customer-form").addEventListener("submit",saveProfile);
$("#phone-form").addEventListener("submit",addPhone);
$("#consultation-form").addEventListener("submit",addConsultation);
$("#customer-custom-fields-form").addEventListener("submit",saveCustomFieldValues);
init();

function money(v){return Math.round(Number(v)||0).toLocaleString("ko-KR")+"원";}
function mapContract(row){return {id:row.id,contractType:row.contract_type,status:row.status||"정상유지",terminationMonth:row.termination_month,productGroup:row.product_group,client:row.client,company:row.company,title:row.title,startDate:row.start_date,premium:Number(row.premium)||0,paymentYears:Number(row.payment_years)||20,tp:Number(row.tp)||0,surrenderValue16:Number(row.surrender_value_16)||0,promotions:row.promotions||[],memo:row.memo};}
async function loadDashboardSettings(){
 try{const r=await api("api/settings/financial-dashboard");state.joinDate=r.settings?.join_date||"2025-01";state.clubTier=r.settings?.club_tier||"club_350";$("#join-date").value=state.joinDate;$("#club-tier").value=state.clubTier;}catch(e){console.warn("dashboard settings",e);}
}
async function saveDashboardSettings(){
 try{const r=await api("api/settings/financial-dashboard",{method:"PUT",body:{join_date:$("#join-date").value,club_tier:$("#club-tier").value}});state.joinDate=r.settings.join_date;state.clubTier=r.settings.club_tier;await loadDashboard();notice("수지관리 설정을 저장했습니다.","success");}catch(e){showError(e);}
}
async function loadDashboard(){
 const contracts=(state.contracts||[]).map(mapContract);state.joinDate=$("#join-date")?.value||state.joinDate;state.clubTier=$("#club-tier")?.value||state.clubTier;
 const self=contracts.filter(c=>c.contractType==="자기계약"), genuine=contracts.filter(c=>c.contractType==="진성계약");
 $("#dash-contract-count").textContent=contracts.length+"건";$("#dash-contract-split").textContent="진성 "+genuine.length+"건 · 자기 "+self.length+"건";
 if(!window.GfcAdvancedEngine){$("#dash-integrity").textContent="계산 엔진을 불러오지 못했습니다.";return;}
 try{
  const start=new Date();const base=new Date(start.getFullYear(),start.getMonth(),1);
  const all=GfcAdvancedEngine.calculateAggregatedCashflow(contracts,state.horizon,state.joinDate,state.clubTier,false,base);
  const onlySelf=GfcAdvancedEngine.calculateAggregatedCashflow(contracts,state.horizon,state.joinDate,state.clubTier,true,base);
  state.cashflow=state.flow==="self"?onlySelf:all;
  const current=all[0]||{realIncome:0,selfIncome:0,selfExpense:0,netProfit:0};
  $("#dash-income").textContent=money(current.totalIncome);$("#dash-expense").textContent=money(current.selfExpense);$("#dash-net").textContent=money(current.netProfit);
  const safety=GfcAdvancedEngine.calculateTrailingSafetySnapshot(contracts,state.joinDate,state.clubTier);
  $("#dash-safety").textContent=(safety.ratio*100).toFixed(1)+"%";
  const status=safety.ratio<=safety.safeThreshold?"안전":safety.ratio<=safety.cautionThreshold?"주의":"위험";
  $("#dash-safety-note").textContent=status+" · 기준 "+(safety.safeThreshold*100)+"% / "+(safety.cautionThreshold*100)+"% · 평균 수입 "+money(safety.avgIncome)+" · 평균 지출 "+money(safety.avgExpense);
  $("#dash-integrity").textContent="계약 "+contracts.length+"건 계산 완료. 기존 GFC 계산 엔진을 이식했으며, 원본 앱과의 수치 대조는 아직 미완료입니다.";
  renderCashflow();renderSurrenderAnalysis(contracts);
 }catch(e){console.error(e);$("#dash-integrity").textContent="계산 오류: "+(e.message||e);$("#cashflow-bars").innerHTML='<div class="empty">계산 결과를 만들지 못했습니다.</div>';}
}
function renderSurrenderAnalysis(contracts){
 const self=contracts.filter(c=>c.contractType==="자기계약");
 if(!self.length){$("#surrender-analysis-rows").innerHTML='<tr><td colspan="5" class="empty">분석할 자기계약이 없습니다.</td></tr>';return;}
 const rows=self.map(c=>({c,a:GfcAdvancedEngine.evaluateSelfContractDecision(c,contracts,state.joinDate,state.clubTier)})).filter(x=>x.a);
 $("#surrender-analysis-rows").innerHTML=rows.length?rows.map(({c,a})=>'<tr><td>'+esc(c.client||c.title||"계약")+'</td><td>'+money(a.totalIncomeNet)+'</td><td>'+money(a.totalExpense15)+'</td><td>'+money(a.surrender16)+'</td><td><strong class="'+(a.netProfitAt16>=0?"profit-positive":"profit-negative")+'">'+money(a.netProfitAt16)+'</strong></td></tr>').join(""):'<tr><td colspan="5" class="empty">분석 가능한 계약이 없습니다. 계약 시작일·보험료·TP를 확인하세요.</td></tr>';
}
function renderCashflow(){
 const rows=state.cashflow||[];if(!rows.length){$("#cashflow-bars").innerHTML='<div class="empty">예측할 계약이 없습니다.</div>';return;}
 const max=Math.max(1,...rows.map(x=>Math.max(Math.abs(x.totalIncome||0),Math.abs(x.selfExpense||0),Math.abs(x.netProfit||0))));
 $("#cashflow-bars").innerHTML=rows.map(x=>{const income=state.flow==="self"?(x.selfIncome||0):(x.totalIncome||0);const expense=x.selfExpense||0;const net=x.netProfit||0;return '<div class="cashflow-month" title="'+esc(x.monthLabel)+' · 수입 '+money(income)+' · 지출 '+money(expense)+' · 순손익 '+money(net)+'"><div class="bar-pair"><i class="bar" style="height:'+Math.max(1,Math.abs(income)/max*100)+'%"></i><i class="bar expense" style="height:'+Math.max(1,Math.abs(expense)/max*100)+'%"></i><i class="bar net" style="height:'+Math.max(1,Math.abs(net)/max*100)+'%"></i></div><small>'+esc(x.monthLabel.slice(5))+'</small></div>';}).join("");
}
async function loadCustomFieldSettings(){
 try{const r=await api("api/custom-fields");const rows=r.custom_fields||[];$("#field-settings-list").innerHTML=rows.length?rows.map((f,i)=>'<div class="field-setting-row" data-field="'+esc(f.id)+'"><input class="field-name-edit" data-prop="field_name" value="'+esc(f.field_name)+'" aria-label="항목 이름"><label><input type="checkbox" data-prop="show_in_form" '+(f.show_in_form?'checked':'')+'> 입력창</label><label><input type="checkbox" data-prop="show_in_list" '+(f.show_in_list?'checked':'')+'> 목록</label><label><input type="checkbox" data-prop="is_visible" '+(f.is_visible?'checked':'')+'> 사용</label><span><button data-move="-1">↑</button> <button data-move="1">↓</button> <button data-delete-field>삭제</button></span></div>').join(""):'<div class="empty">사용자 정의 항목이 없습니다.</div>';}catch(e){$("#field-settings-list").innerHTML='<div class="empty">항목 설정을 불러오지 못했습니다. DB 마이그레이션 003 적용 여부를 확인하세요.</div>';}
}
async function createCustomField(e){e.preventDefault();const d=formObject(e.currentTarget);try{await api("api/custom-fields",{method:"POST",body:{field_name:d.field_name,field_type:d.field_type,options:(d.options||"").split(",").map(x=>x.trim()).filter(Boolean)}});e.currentTarget.reset();await loadCustomFieldSettings();notice("사용자 정의 항목을 추가했습니다.","success");}catch(err){showError(err);}}
async function changeCustomField(el){
 const row=el.closest("[data-field]"),id=row.dataset.field;
 if(el.hasAttribute("data-delete-field")){if(!confirm("이 항목과 고객별 저장값을 삭제할까요? 삭제 후 복구할 수 없습니다."))return;try{await api("api/custom-fields/"+id,{method:"DELETE"});await loadCustomFieldSettings();}catch(e){showError(e);}return;}
 const move=el.getAttribute("data-move");if(move){const rows=[...$("#field-settings-list").querySelectorAll("[data-field]")],idx=rows.indexOf(row),other=rows[idx+Number(move)];if(!other)return;const a=Number(idx),b=Number(idx+Number(move));try{await api("api/custom-fields/"+id,{method:"PATCH",body:{sort_order:b}});await api("api/custom-fields/"+other.dataset.field,{method:"PATCH",body:{sort_order:a}});await loadCustomFieldSettings();}catch(e){showError(e);}return;}
 if(el.dataset.prop){try{const value=el.dataset.prop==="field_name"?el.value:el.checked;if(el.dataset.prop==="field_name"&&!value.trim())throw new Error("항목 이름을 입력해주세요.");await api("api/custom-fields/"+id,{method:"PATCH",body:{[el.dataset.prop]:value}});if(el.dataset.prop==="field_name")notice("항목 이름을 변경했습니다.","success");}catch(e){showError(e);}}
}
function switchView(view){
 const map={dashboard:["dashboard-view"],customers:["customers-toolbar","customers-stats","customers-card"],contracts:["contracts-view"],fields:["fields-view"]};
 for(const key of Object.keys(map))for(const id of map[key])$("#"+id).hidden=key!==view;
 $$(".nav-item[data-view]").forEach(b=>b.classList.toggle("active",b.dataset.view===view));
 $("#page-title").textContent=({dashboard:"수지관리 대시보드",customers:"고객 관리",contracts:"계약 관리",fields:"고객 항목 설정"})[view]||"GFC Manager 2.0";
 if(view==="dashboard")loadDashboard();if(view==="contracts")loadContracts();if(view==="fields")loadCustomFieldSettings();
}
document.addEventListener("click",e=>{
 const nav=e.target.closest("[data-view]");if(nav){switchView(nav.dataset.view);return;}
 const move=e.target.closest("[data-move], [data-delete-field]");if(move){changeCustomField(move);return;}
 const range=e.target.closest("[data-range]");if(range){state.horizon=Number(range.dataset.range);$$("[data-range]").forEach(x=>x.classList.toggle("active",x===range));loadDashboard();return;}
 const flow=e.target.closest("[data-flow]");if(flow){state.flow=flow.dataset.flow;$$("[data-flow]").forEach(x=>x.classList.toggle("active",x===flow));loadDashboard();return;}
});
$("#save-dashboard-settings").addEventListener("click",saveDashboardSettings);
$("#new-field-form").addEventListener("submit",createCustomField);
$("#field-settings-list").addEventListener("change",e=>{if(e.target.dataset.prop)changeCustomField(e.target);});
