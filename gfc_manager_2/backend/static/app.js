const $ = (s, root=document) => root.querySelector(s);
const $$ = (s, root=document) => [...root.querySelectorAll(s)];
const state = { csrf:null, user:null, customers:[], contracts:[], active:null, candidates:[], pendingCustomer:null, searchTimer:null };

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
    const result=await api("api/customers"+(q?"?q="+encodeURIComponent(q):""));
    state.customers=result.customers||[];
    renderCustomers();
  } catch(e){ showError(e); $("#customer-rows").innerHTML='<tr><td colspan="6" class="empty">고객 목록을 불러오지 못했습니다.</td></tr>'; }
}
function renderCustomers(){
  $("#customer-count").textContent=state.customers.length.toLocaleString("ko-KR");
  if(!state.customers.length){
    $("#customer-rows").innerHTML='<tr><td colspan="6" class="empty">검색 결과가 없습니다. 새 고객을 등록해 보세요.</td></tr>';
    $("#mobile-rows").innerHTML='<div class="empty">검색 결과가 없습니다.</div>'; return;
  }
  $("#customer-rows").innerHTML=state.customers.map(c=>`<tr data-open-customer="${esc(c.id)}"><td><strong>${esc(c.name)}</strong><small class="subline">${esc(c.email||"이메일 미등록")}</small></td><td>${esc(c.primary_phone||"미등록")}</td><td>${esc(c.email||"—")}</td><td><span class="tag">${esc(c.category||"미분류")}</span></td><td>${date(c.updated_at)}</td><td><button class="text-button" data-open-customer="${esc(c.id)}">상세 보기 →</button></td></tr>`).join("");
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
  const result=await api("api/customers/"+state.active.id+"/custom-fields");
  const fields=result.custom_fields||[];
  $("#custom-field-list").innerHTML=fields.length?fields.map(f=>`<div class="custom-field-row"><span>${esc(f.field_name)}</span><strong>${esc(f.field_value||"—")}</strong></div>`).join(""):'<div class="empty">등록된 사용자 정의 항목이 없습니다.</div>';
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
init();
