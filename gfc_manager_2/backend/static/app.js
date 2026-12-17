const $ = (s, root=document) => root.querySelector(s);
const $$ = (s, root=document) => [...root.querySelectorAll(s)];
const state = { csrf:null, user:null, customerTotalCount:0, customers:[], contracts:[], active:null, candidates:[], pendingCustomer:null, searchTimer:null, joinDate:"2025-01", clubTier:"club_350", horizon:24, flow:"all", cashflow:[], allCashflow:[], selfCashflow:[], cashflowChart:null, safetyChart:null, archivedContracts:[], contractArchived:false, editingContractId:null, creatingContract:false, baseDate:null, pastMonths:0, detailType:"income", detailMonthIndex:0, customerView:"active", customerSortKey:"updated_at", customerSortOrder:"desc", customerHiddenColumns:JSON.parse(localStorage.getItem("gfc2_customer_hidden_columns")||"[]"),
  customerColumnOrder:JSON.parse(localStorage.getItem("gfc2_customer_column_order")||"[]"),
  customerColumnWidths:JSON.parse(localStorage.getItem("gfc2_customer_column_widths")||"{}"), customerPageSize:[10,20,50,100].includes(Number(localStorage.getItem("gfc2_customer_page_size")))?Number(localStorage.getItem("gfc2_customer_page_size")):20, contractPageSize:[10,20,50,100].includes(Number(localStorage.getItem("gfc2_contract_page_size")))?Number(localStorage.getItem("gfc2_contract_page_size")):20, contractHiddenColumns:JSON.parse(localStorage.getItem("gfc2_contract_hidden_columns")||'["product_group","payment_years","tp","surrender_value_16","termination_month","promotions","memo","updated_at","created_at"]'), contractColumnOrder:JSON.parse(localStorage.getItem("gfc2_contract_column_order")||"[]"), contractColumnWidths:JSON.parse(localStorage.getItem("gfc2_contract_column_widths")||"{}"), contractSortKey:"start_date", contractSortOrder:"desc" };

function esc(v="") { return String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
function date(v) { if(!v) return "—"; const d=new Date(v); return Number.isNaN(d.getTime()) ? "—" : new Intl.DateTimeFormat("ko-KR",{year:"numeric",month:"2-digit",day:"2-digit"}).format(d); }
function notice(message, kind="error") { const el=$("#notice"); el.textContent=message; el.className="notice "+kind; el.classList.remove("hidden"); window.scrollTo({top:0,behavior:"smooth"}); }
function clearNotice(){ $("#notice").classList.add("hidden"); document.querySelectorAll(".modal-error").forEach(x=>{x.classList.add("hidden");x.textContent="";}); }
function open(id){ const d=$("#"+id); if(!d||d.open)return; d.showModal(); }
function close(id){ const d=$("#"+id); if(d?.open)d.close(); }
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
  if(response.status===401){ state.user=null; state.csrf=null; throw new Error("로그인 세션이 없거나 만료되었습니다. 다시 로그인해주세요."); }
  if(!response.ok) throw new Error(payload.error || "서버 요청에 실패했습니다. ("+response.status+")");
  return payload;
}
async function init(){
  try {
    const session=await api("api/auth/session");
    if(!session.user){
      $("#user-name").textContent="로그인 필요";
      open("login-dialog");
      return;
    }
    await startApp(session);
  } catch(e){ showError(e); }
}
async function startApp(session){
  state.user=session.user;state.csrf=session.csrfToken;
  $("#user-name").textContent=session.user.username||session.user.email||"로그인 사용자";
  $("#logout-button").hidden=false;
  close("login-dialog");
  // Browsers may restore stale form values on reload; never let an old search/filter
  // silently turn the initial customer list into an empty result.
  $("#search").value="";
  $("#customer-category-filter").selectedIndex=0;
  $("#customer-source-filter").selectedIndex=0;
  state.customerView="active";
  await loadCustomers();
  await loadContracts();
  await loadDashboardSettings();
  await loadDashboard();
  await loadCustomFieldSettings();
  const initialView=({dashboard:"dashboard",customers:"customers",contracts:"contracts",settings:"settings"})[location.hash.slice(1)]||"dashboard";
  if(initialView!=="dashboard")switchView(initialView,{history:false});
}
async function submitLogin(e){
  e.preventDefault();
  const form=$("#login-form"),button=$("#login-submit");
  button.disabled=true;button.textContent="로그인 중…";
  try{
    const credentials=formObject(form);
    const session=await api("api/auth/login",{method:"POST",body:credentials});
    form.reset();
    await startApp(session);
    clearNotice();
  }catch(err){showError(err);}
  finally{button.disabled=false;button.textContent="로그인";}
}
async function submitSignup(e){
  e.preventDefault();
  const form=$("#signup-form"),button=$("#signup-submit"),d=formObject(form);
  if(d.password!==d.password_confirm){showError(new Error("비밀번호 확인이 일치하지 않습니다."));return;}
  button.disabled=true;button.textContent="가입 처리 중…";
  try{
    const session=await api("api/auth/register",{method:"POST",body:{email:d.email,password:d.password}});
    form.reset();close("signup-dialog");await startApp(session);
    notice("계정이 생성되었습니다. 이메일 주소로 로그인할 수 있습니다.","success");
  }catch(err){showError(err);}
  finally{button.disabled=false;button.textContent="가입하고 시작하기";}
}
async function logout(){
  try{await api("api/auth/logout",{method:"POST",body:{}});}catch(e){console.warn("logout",e);}
  state.user=null;state.csrf=null;location.reload();
}
async function loadContracts(archived=state.contractArchived){
  state.contractArchived=!!archived;
  try {
    const result=await api("api/contracts"+(archived?"?archived=true":""));
    if(archived) state.archivedContracts=result.contracts||[];
    else state.contracts=result.contracts||[];
    $("#toggle-contract-archive").setAttribute("aria-pressed",String(archived));
    $("#toggle-contract-archive").setAttribute("aria-label",archived?"현재 계약 목록":"보관함");
    $("#toggle-contract-archive").title=archived?"현재 계약 목록":"보관함";
    renderContracts();
  } catch(e) {
    $("#contract-rows").innerHTML='<tr><td colspan="8" class="empty">계약 목록을 불러오지 못했습니다: '+esc(e.message)+'</td></tr>';
    $("#contract-mobile-rows").innerHTML='<div class="empty">계약 목록을 불러오지 못했습니다.</div>';
  }
}
function contractSortValue(c,key){if(["premium","tp","surrender_value_16","payment_years","termination_month"].includes(key))return Number(c[key])||0;if(["start_date","updated_at","created_at"].includes(key))return c[key]?new Date(c[key]).getTime():0;return String(c[key]??"");}
function contractPromotionSummary(value){
 const items=parsePromotionRecords(value);
 return items.map(p=>String(p?.name||p?.promotion_name||p?.title||"프로모션")).filter(Boolean).join(", ");
}
function contractColumnDefs(){
 return [
  {key:"title",label:"상품명",get:c=>c.title||""},
  {key:"client",label:"고객명",get:c=>c.client||""},
  {key:"start_date",label:"계약일",get:c=>c.start_date||""},
  {key:"premium",label:"월 보험료",get:c=>Number(c.premium)||0},
  {key:"company",label:"보험회사",get:c=>c.company||""},
  {key:"contract_type",label:"계약",get:c=>c.contract_type||""},
  {key:"product_group",label:"상품군",get:c=>c.product_group||""},
  {key:"status",label:"상태",get:c=>c.status||""},
  {key:"payment_years",label:"납입기간",get:c=>Number(c.payment_years)||0},
  {key:"tp",label:"TP",get:c=>Number(c.tp)||0},
  {key:"surrender_value_16",label:"16회차 환급금",get:c=>Number(c.surrender_value_16)||0},
  {key:"termination_month",label:"해지·실효 회차",get:c=>Number(c.termination_month)||0},
  {key:"promotions",label:"프로모션",get:c=>contractPromotionSummary(c.promotions)},
  {key:"memo",label:"메모",get:c=>c.memo||""},
  {key:"updated_at",label:"최근 수정",get:c=>c.updated_at||""},
  {key:"created_at",label:"등록일",get:c=>c.created_at||""},
  {key:"delete",label:"",fixed:true,sortable:false}
 ];
}
function orderedContractColumns(defs){const order=state.contractColumnOrder||[];return [...defs].sort((a,b)=>{const ai=order.indexOf(a.key),bi=order.indexOf(b.key);return (ai<0?999:ai)-(bi<0?999:bi);});}
function saveContractColumnLayout(){localStorage.setItem("gfc2_contract_hidden_columns",JSON.stringify(state.contractHiddenColumns));localStorage.setItem("gfc2_contract_column_order",JSON.stringify(state.contractColumnOrder));localStorage.setItem("gfc2_contract_column_widths",JSON.stringify(state.contractColumnWidths));}
function renderContractColumnSettings(defs){
 const host=$("#contract-column-options");if(!host)return;
 host.innerHTML='<strong>목록 항목 표시와 순서</strong>'+defs.map((c,i)=>{const visible=!state.contractHiddenColumns.includes(c.key)||c.fixed;return '<div class="column-option-row" draggable="'+(i===0?'false':'true')+'" data-drag-column="'+esc(c.key)+'" data-order-index="'+i+'"><label><input type="checkbox" data-contract-column="'+esc(c.key)+'" '+(visible?'checked':'')+(c.fixed?' disabled':'')+'> '+esc(c.label||"삭제")+(c.fixed?' (고정)':'')+'</label><span><button type="button" data-contract-column-move="-1" data-column-key="'+esc(c.key)+'" '+(i===0?'disabled':'')+' aria-label="'+esc(c.label||"삭제")+' 위로">↑</button><button type="button" data-contract-column-move="1" data-column-key="'+esc(c.key)+'" aria-label="'+esc(c.label||"삭제")+' 아래로">↓</button></span></div>';}).join("")+'<small>삭제 아이콘은 항상 표시됩니다. 표시 항목과 순서는 이 브라우저에 저장됩니다.</small>';
}
// JavaScript sets the viewport to the selected number of rows; CSS owns scrolling.
function resetRowLimit(container){
 if(!container)return;
 container.style.removeProperty("height");
 container.style.removeProperty("max-height");
 container.classList.remove("row-limit-scroll");
}
function applyRowLimit(container,selector,limit){
 if(!container)return;
 resetRowLimit(container);
 // Do not measure a list while its parent view is hidden.
 if(!container.getClientRects().length)return;
 const items=[...container.querySelectorAll(selector)].filter(el=>!el.querySelector(".empty"));
 const rowLimit=Math.max(1,Number(limit)||1);
 // Short lists keep their natural height and never show an unnecessary scrollbar.
 if(items.length<=rowLimit)return;
 // The measured bottom of the Nth row includes the table header on desktop,
 // and exactly N cards on mobile. Fixing height (not merely max-height) makes
 // the viewport deterministic; overflow-y:auto then scrolls the remaining rows.
 const targetBottom=items[rowLimit-1].getBoundingClientRect().bottom;
 const containerTop=container.getBoundingClientRect().top;
 const height=Math.ceil(targetBottom-containerTop);
 // Guard against incomplete layout measurements that could collapse the list.
 if(height>=120){container.style.height=height+"px";container.classList.add("row-limit-scroll");}
}
function renderContracts(){
 const contractWrap=$("#contract-list-wrap"),contractMobile=$("#contract-mobile-rows");resetRowLimit(contractWrap);resetRowLimit(contractMobile);
 const allRows=state.contractArchived?state.archivedContracts:state.contracts,query=($("#contract-list-search")?.value||"").trim().toLocaleLowerCase("ko"),type=$("#contract-type-filter")?.value||"",status=$("#contract-status-filter")?.value||"";
 const defs=orderedContractColumns(contractColumnDefs()),visible=defs.filter(c=>!state.contractHiddenColumns.includes(c.key)||c.fixed);renderContractColumnSettings(defs);
 const rows=allRows.filter(c=>(!query||[c.client,c.title,c.company].some(v=>String(v||"").toLocaleLowerCase("ko").includes(query)))&&(!type||c.contract_type===type)&&(!status||(status==="정상유지"?(c.status==="정상유지"||c.status==="정상"):c.status===status)));
 $("#contract-count").textContent=rows.length.toLocaleString("ko-KR")+"건";
 rows.sort((x,y)=>{const av=contractSortValue(x,state.contractSortKey),bv=contractSortValue(y,state.contractSortKey),cmp=typeof av==="number"&&typeof bv==="number"?av-bv:String(av).localeCompare(String(bv),"ko",{numeric:true,sensitivity:"base"});return (state.contractSortOrder==="asc"?1:-1)*cmp;});
 const pageRows=rows; $("#contract-row-limit").querySelector("summary").textContent=String(state.contractPageSize); $("#customer-row-limit").querySelector("summary").textContent=String(state.customerPageSize);
 $("#contract-head").innerHTML=visible.map(c=>{const sortable=c.sortable!==false&&c.key!=="delete",active=state.contractSortKey===c.key,arrow=active?(state.contractSortOrder==="asc"?" ▲":" ▼"):"",width=state.contractColumnWidths[c.key];return '<th class="'+(c.fixed?"row-delete-heading":"sortable-th")+'" scope="col" '+(sortable?'data-contract-sort="'+esc(c.key)+'" aria-sort="'+(active?(state.contractSortOrder==="asc"?"ascending":"descending"):"none")+'"':'')+' style="'+(width?'width:'+Number(width)+'px;min-width:'+Number(width)+'px':'')+'">'+esc(c.label)+arrow+(c.fixed?'':'<span class="column-resizer" data-contract-resize-column="'+esc(c.key)+'" title="끌어서 열 너비 조정"></span>')+'</th>';}).join("");
 const action=c=>state.contractArchived?'<button class="icon-button restore-contract icon-only-action" type="button" data-restore-contract="'+esc(c.id)+'" aria-label="계약 복원" title="복원">↩</button>':'<button class="icon-button trash-button" type="button" data-archive-contract="'+esc(c.id)+'" aria-label="계약 보관" title="보관">🗑</button>';
 const statusTag=c=>'<span class="contract-status status-'+(c.status==="해지"?"ended":c.status==="실효"?"lapsed":"active")+'">'+esc(c.status||"—")+'</span>';
 const cell=(c,col)=>{
  if(col.key==="title")return '<td class="contract-product"><strong>'+esc(c.title||"상품명 미기재")+'</strong><small>'+esc(c.product_group||"")+'</small></td>';
  if(col.key==="client")return '<td><strong>'+esc(c.client||"고객 미기재")+'</strong></td>';
  if(col.key==="start_date"||col.key==="updated_at"||col.key==="created_at")return '<td>'+date(c[col.key])+'</td>';
  if(col.key==="premium"||col.key==="tp"||col.key==="surrender_value_16")return '<td class="contract-premium">'+Number(c[col.key]||0).toLocaleString("ko-KR")+'원</td>';
  if(col.key==="payment_years")return '<td>'+(c.payment_years?esc(c.payment_years)+"년":"—")+'</td>';
  if(col.key==="termination_month")return '<td>'+(c.termination_month?esc(c.termination_month)+"회차":"—")+'</td>';
  if(col.key==="company"||col.key==="contract_type"||col.key==="product_group")return '<td>'+esc(c[col.key]||"—")+'</td>';
  if(col.key==="status")return '<td>'+statusTag(c)+'</td>';
  if(col.key==="promotions")return '<td>'+esc(contractPromotionSummary(c.promotions)||"—")+'</td>';
  if(col.key==="memo")return '<td class="contract-memo-cell" title="'+esc(c.memo||"")+'">'+esc(String(c.memo||"").replace(/\\s+/g," ").slice(0,65))+(String(c.memo||"").length>65?"…":"")+'</td>';
  return '<td class="contract-actions row-delete-cell">'+action(c)+'</td>';
 };
 $("#contract-rows").innerHTML=pageRows.length?pageRows.map(c=>'<tr class="clickable-row" data-open-contract="'+esc(c.id)+'">'+visible.map(col=>cell(c,col)).join("")+'</tr>').join(""):'<tr><td colspan="'+visible.length+'" class="empty">'+(state.contractArchived?"보관된 계약이 없습니다.":"등록된 계약이 없습니다.")+'</td></tr>';
 $("#contract-mobile-rows").innerHTML=pageRows.length?pageRows.map(c=>'<article class="history-row contract-mobile-row" data-open-contract="'+esc(c.id)+'"><div><strong class="contract-product-name">'+esc(c.title||"상품명 미기재")+'</strong><small>'+esc(c.client||"고객 미기재")+' · '+date(c.start_date)+'</small><strong class="contract-premium">'+Number(c.premium||0).toLocaleString("ko-KR")+'원</strong><small>'+esc(c.company||"—")+' · '+esc(c.contract_type||"—")+' · '+esc(c.status||"—")+'</small></div><div class="contract-actions">'+action(c)+'</div></article>').join(""):'<div class="empty">'+(state.contractArchived?"보관된 계약이 없습니다.":"등록된 계약이 없습니다.")+'</div>';
 applyRowLimit($("#contract-list-wrap"),"#contract-rows > tr",state.contractPageSize);
 applyRowLimit($("#contract-mobile-rows"),".contract-mobile-row",state.contractPageSize);

}
function updateTerminationField(){const field=$("#termination-month-field");const status=$("#contract-edit-form").elements.status.value;field.hidden=status!=="해지"&&status!=="실효";}
function parsePromotionRecords(promotions){if(typeof promotions==="string"){try{promotions=JSON.parse(promotions);}catch(_){return [{name:"기존 프로모션 원본",legacyText:promotions}];}}if(!Array.isArray(promotions))return promotions&&typeof promotions==="object"?[promotions]:[];return promotions;}
function promotionPayouts(promo){for(const key of ["payouts","payments","installments","details","payment_details","paymentDetails"])if(Array.isArray(promo?.[key]))return promo[key];const month=promo?.afterPaymentMonth??promo?.after_payment_month??promo?.payment_month??promo?.paymentMonth??promo?.month??promo?.round,value=promo?.value??promo?.amount??promo?.rate??promo?.percent??promo?.percentage;if(month!==undefined||value!==undefined)return [{type:promo.type??promo.payment_type??promo.paymentType??(promo.amount!==undefined?"amount":"percent"),afterPaymentMonth:month??1,value:value??0}];return [];}
function renderPromotionEditor(promotions=[]){const host=$("#promotion-groups");host.innerHTML="";parsePromotionRecords(promotions).forEach(p=>addPromotionGroup(p,false));}
function addPromotionGroup(promo={},isNew=true){
 const host=$("#promotion-groups"),group=document.createElement("section");group.className="promotion-group";
 const standard=["건강상해보너스","상품프로모션","지점지원금"],name=String(promo.name||promo.promotion_name||promo.title||"상품프로모션"),custom=!standard.includes(name),raw=JSON.stringify(promo,null,2);group.dataset.originalPromo=raw;
 group.innerHTML=`<div class="promotion-group-head"><label>프로모션 종류<select class="promo-name"><option>건강상해보너스</option><option>상품프로모션</option><option>지점지원금</option><option value="__custom__">기타 직접 입력</option></select></label><input class="promo-custom-name" placeholder="프로모션 이름 입력" maxlength="120"><button type="button" class="text-button danger-text promo-remove">삭제</button></div><div class="promotion-payout-head"><span>지급 방식</span><span>지급 회차</span><span>비율 / 금액</span><span></span></div><div class="promo-payouts"></div><button type="button" class="button ghost small promo-add-payout">＋ 지급 회차 추가</button>`;
 const select=group.querySelector(".promo-name"),customInput=group.querySelector(".promo-custom-name");select.value=custom?"__custom__":name;customInput.value=custom?name:"";customInput.hidden=!custom;select.addEventListener("change",()=>{customInput.hidden=select.value!=="__custom__";});
 group.querySelector(".promo-remove").addEventListener("click",()=>group.remove());const payouts=group.querySelector(".promo-payouts");
 const addPayout=(v={})=>{const row=document.createElement("div");row.className="promo-payout-row";row._originalPayout=v;row.innerHTML=`<select class="promo-type"><option value="percent">월초 대비 (%)</option><option value="amount">고정 금액 (원)</option></select><input class="promo-month" type="number" min="1" max="600" placeholder="지급 회차"><input class="promo-value" type="number" min="0" step="0.01" placeholder="비율 또는 금액"><button type="button" class="text-button danger-text" aria-label="지급 회차 삭제">×</button>`;
 const type=v.type??v.payment_type??v.paymentType??(v.amount!==undefined?"amount":"percent");row.querySelector(".promo-type").value=["amount","fixed","fixed_amount","원"].includes(String(type).toLowerCase())?"amount":"percent";row.querySelector(".promo-month").value=v.afterPaymentMonth??v.after_payment_month??v.payment_month??v.paymentMonth??v.month??v.round??1;row.querySelector(".promo-value").value=v.value??v.amount??v.rate??v.percent??v.percentage??"";row.querySelector("button").addEventListener("click",()=>row.remove());payouts.appendChild(row);};
 const existing=promotionPayouts(promo);existing.forEach(addPayout);if(isNew&&!existing.length)addPayout({type:"percent",value:300,afterPaymentMonth:1});
 group.querySelector(".promo-add-payout").addEventListener("click",()=>addPayout());host.appendChild(group);
}
function collectPromotions(){return $$(".promotion-group").map(group=>{const select=group.querySelector(".promo-name"),name=select.value==="__custom__"?group.querySelector(".promo-custom-name").value.trim():select.value;if(!name)throw new Error("프로모션 이름을 입력해주세요.");const original=(()=>{try{return JSON.parse(group.dataset.originalPromo||"{}");}catch(_){return {};}})();const payouts=$$(".promo-payout-row",group).map(row=>{const month=Number(row.querySelector(".promo-month").value),value=Number(row.querySelector(".promo-value").value);if(!Number.isInteger(month)||month<1||!Number.isFinite(value)||value<0)throw new Error("프로모션 지급 회차와 금액을 확인해주세요.");return {...(row._originalPayout||{}),type:row.querySelector(".promo-type").value,value,afterPaymentMonth:month};});if(!payouts.length)throw new Error("프로모션마다 지급 회차를 하나 이상 입력해주세요.");return {...original,name,payouts};});}
function openContractEdit(id){
  const c=state.contracts.find(x=>x.id===id);if(!c)return;
  state.editingContractId=id;state.creatingContract=false;
  const f=$("#contract-edit-form");
  for(const key of ["client","title","contract_type","company","product_group","status","premium","payment_years","tp","surrender_value_16","termination_month","memo"])f.elements[key].value=c[key]??"";updateTerminationField();
  f.elements.start_date.value=(c.start_date||"").slice(0,10);
  renderPromotionEditor(c.promotions??[]);
  $("#contract-edit-title").textContent="계약 정보 수정";
  $("#save-contract").textContent="변경 저장";
  open("contract-edit-dialog");
}
function openNewContract(){
  state.editingContractId=null;state.creatingContract=true;
  const f=$("#contract-edit-form");f.reset();
  f.elements.contract_type.value="진성계약";f.elements.status.value="정상유지";
  f.elements.payment_years.value=20;f.elements.company.value="삼성생명";f.elements.start_date.value=new Date().toISOString().slice(0,10);updateTerminationField();
  renderPromotionEditor([]);
  $("#contract-edit-title").textContent="새 계약 등록";
  $("#save-contract").textContent="계약 등록";
  open("contract-edit-dialog");
}
async function submitContractEdit(e){
  e.preventDefault();
  if(!state.editingContractId&&!state.creatingContract)return;
  const f=$("#contract-edit-form"),d=formObject(f);
  let promotions;
  try{promotions=collectPromotions();}catch(err){showError(err);return;}
  const payload={...d,premium:Number(d.premium||0),payment_years:Number(d.payment_years||20),tp:Number(d.tp||0),surrender_value_16:Number(d.surrender_value_16||0),promotions};
  try{
    if(state.creatingContract) await api("api/contracts",{method:"POST",body:payload});
    else await api("api/contracts/"+state.editingContractId,{method:"PATCH",body:payload});
    const wasCreating=state.creatingContract;close("contract-edit-dialog");state.editingContractId=null;state.creatingContract=false;
    await loadContracts(false);await loadDashboard();
    notice(wasCreating?"계약을 등록했습니다.":"계약 정보를 저장했습니다.","success");
  }catch(err){showError(err);}
}
async function deleteCustomerRecord(id){
 if(!confirm("이 고객을 삭제할까요? 삭제된 고객은 보관함으로 이동합니다."))return;
 try{await api("api/customers/"+encodeURIComponent(id),{method:"DELETE"});await loadCustomers();notice("고객을 삭제했습니다.","success");}
 catch(e){showError(e);}
}
async function restoreCustomerRecord(id){
 if(!confirm("이 고객을 일반 고객 목록으로 복원할까요?"))return;
 try{await api("api/customers/"+encodeURIComponent(id)+"/restore",{method:"POST",body:{}});await loadCustomers();notice("고객을 복원했습니다.","success");}
 catch(e){showError(e);}
}
async function archiveContract(id){
  const c=state.contracts.find(x=>x.id===id);
  if(!window.confirm("이 계약을 삭제하고 보관함으로 이동할까요? 보관함에서 언제든 되살릴 수 있습니다."))return;
  try{await api("api/contracts/"+id+"/archive",{method:"POST",body:{}});await loadContracts(false);await loadDashboard();notice("계약을 보관함으로 이동했습니다.","success");}
  catch(e){showError(e);}
}
async function restoreContract(id){
  if(!window.confirm("이 계약을 현재 계약 목록으로 되살릴까요?"))return;
  try{
    await api("api/contracts/"+id+"/restore",{method:"POST",body:{}});
    await loadContracts(false);
    await loadContracts(true);
    await loadDashboard();
    notice("계약을 복원했습니다.","success");
  }catch(e){showError(e);}
}
async function loadCustomers(){
  clearNotice();
  const q=$("#search").value.trim();
  const params=new URLSearchParams();if(q)params.set("q",q);if(state.customerView!=="active")params.set("view",state.customerView);
  try {
    const [result,activeAll,custom,fieldDefs]=await Promise.all([api("api/customers"+(params.toString()?"?"+params.toString():"")),api("api/customers?view=active"),api("api/custom-field-list-values"),api("api/custom-fields")]);
    // The explicit active endpoint is authoritative for the default list.
    // Reuse it when there is no search query instead of depending on an
    // implicit default view parameter.
    state.customers=(state.customerView==="active"&&!q?(activeAll.customers||[]):(result.customers||[]));
    state.customerTotalCount=(activeAll.customers||[]).length;
    $("#dash-customer-count").textContent=state.customerTotalCount.toLocaleString("ko-KR")+"명";state.customFields=fieldDefs.custom_fields||[];state.customFieldValues={};
    (custom.values||[]).forEach(v=>{state.customFieldValues[v.customer_id] ||= {};state.customFieldValues[v.customer_id][v.field_id]=v.field_value;});
    renderCustomers();
  } catch(e){ showError(e); $("#customer-rows").innerHTML='<tr><td colspan="6" class="empty">고객 목록을 불러오지 못했습니다.</td></tr>'; }
}
function customerColumnDefs(){
  return [
    {key:"name",label:"고객",fixed:true,get:c=>c.name||""},
    {key:"primary_phone",label:"전화번호",get:c=>c.primary_phone||""},
    {key:"email",label:"이메일",get:c=>c.email||""},
    {key:"category",label:"분류",get:c=>c.category||""},
    {key:"consent_essential",label:"필동",get:c=>c.consent_essential?1:0},
    {key:"consent_marketing",label:"마케팅",get:c=>c.consent_marketing?1:0},
    {key:"consultation_summary",label:"메모",get:c=>c.latest_consulted_at||""},
    {key:"updated_at",label:"최근 수정",get:c=>c.updated_at||""},
    ...(state.customFields||[]).filter(f=>f.is_visible&&f.show_in_list).sort((a,b)=>(a.sort_order||0)-(b.sort_order||0)).map(f=>({key:"cf_"+f.id,label:f.field_name,get:c=>(state.customFieldValues[c.id]||{})[f.id]||"",fieldId:f.id})),
    {key:"delete",label:"",fixed:true,sortable:false}
  ];
}
function orderedCustomerColumns(defs){
  const order=state.customerColumnOrder||[];
  return [...defs].sort((a,b)=>{
    const ai=order.indexOf(a.key),bi=order.indexOf(b.key);
    return (ai<0?999:ai)-(bi<0?999:bi);
  });
}
function saveCustomerColumnLayout(){
  localStorage.setItem("gfc2_customer_hidden_columns",JSON.stringify(state.customerHiddenColumns));
  localStorage.setItem("gfc2_customer_column_order",JSON.stringify(state.customerColumnOrder));
  localStorage.setItem("gfc2_customer_column_widths",JSON.stringify(state.customerColumnWidths));
}
function renderCustomerColumnSettings(defs){
  const host=$("#customer-column-options");if(!host)return;
  host.innerHTML='<strong>목록 항목 표시와 순서</strong>'+defs.map((c,i)=>{
    const visible=!state.customerHiddenColumns.includes(c.key)||c.fixed;
    return '<div class="column-option-row" draggable="'+(i===0?'false':'true')+'" data-drag-column="'+esc(c.key)+'" data-order-index="'+i+'"><label><input type="checkbox" data-customer-column="'+esc(c.key)+'" '+(visible?'checked':'')+(c.fixed?' disabled':'')+'> '+esc(c.label)+(c.fixed?' (고정)':'')+'</label><span><button type="button" data-column-move="-1" data-column-key="'+esc(c.key)+'" '+(i===0?'disabled':'')+' aria-label="'+esc(c.label)+' 위로">↑</button><button type="button" data-column-move="1" data-column-key="'+esc(c.key)+'" aria-label="'+esc(c.label)+' 아래로">↓</button></span></div>';
  }).join("")+'<small>고객 이름과 삭제 아이콘은 항상 표시됩니다. 순서와 너비는 이 브라우저에 저장됩니다.</small>';
}
function renderCustomers(){
 const customerWrap=$("#customer-list-wrap"),customerMobile=$("#mobile-rows");resetRowLimit(customerWrap);resetRowLimit(customerMobile);
  $("#customer-row-limit").querySelector("summary").textContent=String(state.customerPageSize);
  const categoryFilter=$("#customer-category-filter")?.value||"",sourceFilter=$("#customer-source-filter")?.value||"";
  const deletedView=state.customerView==="deleted";
  const filtered=state.customers.filter(c=>deletedView||((!categoryFilter||c.category===categoryFilter)&&(!sourceFilter||c.source===sourceFilter)));
  $("#customer-count").textContent=filtered.length.toLocaleString("ko-KR")+"명";
  $("#customer-category-filter").classList.toggle("hidden",deletedView);
  $("#customer-source-filter").classList.toggle("hidden",deletedView);
  $("#toggle-held-customers").setAttribute("aria-pressed",deletedView?"true":"false");
  $("#toggle-held-customers").setAttribute("aria-label",deletedView?"일반 고객 목록":"삭제된 고객 보관함");
  $("#toggle-held-customers").title=deletedView?"일반 고객 목록":"삭제된 고객 보관함";
  const defs=orderedCustomerColumns(customerColumnDefs()),visible=defs.filter(c=>!state.customerHiddenColumns.includes(c.key)||c.fixed);
  renderCustomerColumnSettings(defs);
  $("#customer-head").innerHTML=visible.map(c=>{
    const sortable=c.sortable!==false&&c.key!=="actions";
    const active=state.customerSortKey===c.key;
    const arrow=active?(state.customerSortOrder==="asc"?" ▲":" ▼"):"";
    const width=state.customerColumnWidths[c.key];
    return '<th '+(sortable?'class="sortable-th" data-customer-sort="'+esc(c.key)+'" aria-sort="'+(active?(state.customerSortOrder==="asc"?"ascending":"descending"):"none")+'"':'')+' style="'+(width?'width:'+Number(width)+'px;min-width:'+Number(width)+'px':'')+'">'+esc(c.label)+arrow+(c.fixed?'':'<span class="column-resizer" data-resize-column="'+esc(c.key)+'" title="끌어서 열 너비 조정"></span>')+'</th>';
  }).join("");
  const sorted=[...filtered].sort((a,b)=>{
    const col=defs.find(x=>x.key===state.customerSortKey);
    const av=col?col.get(a):"",bv=col?col.get(b):"";
    const an=Number(av),bn=Number(bv);
    const cmp=av!==""&&bv!==""&&Number.isFinite(an)&&Number.isFinite(bn)?an-bn:String(av).localeCompare(String(bv),"ko");
    return cmp*(state.customerSortOrder==="asc"?1:-1);
  });
  if(!sorted.length){
    const empty=deletedView?"삭제된 고객이 없습니다.": "검색 결과가 없습니다. 새 고객을 등록해 보세요.";
    $("#customer-rows").innerHTML='<tr><td colspan="'+visible.length+'" class="empty">'+empty+'</td></tr>';
    $("#mobile-rows").innerHTML='<div class="empty">'+empty+'</div>';return;
  }
  const pageRows=sorted; $("#customer-rows").innerHTML=pageRows.map(c=>{
    const values=state.customFieldValues[c.id]||{};
    const cells=visible.map(col=>{
      if(col.key==="name")return '<td class="customer-name-cell"><strong>'+esc(c.name)+'</strong><small class="subline">'+esc(c.email||"이메일 미등록")+'</small></td>';
      if(col.key==="primary_phone")return '<td>'+esc(c.primary_phone||"미등록")+'</td>';
      if(col.key==="email")return '<td>'+esc(c.email||"—")+'</td>';
      if(col.key==="category"){const category=c.category==="거절"?"거절":c.category==="보류"?"보류":c.category||"미분류",tone=({잠재:"prospect",보유:"owned",보류:"held",거절:"rejected"})[category]||"unclassified";return '<td><span class="tag customer-category-tag category-'+tone+'">'+esc(category)+'</span></td>';}
      if(col.key==="consent_essential"||col.key==="consent_marketing"){const label=col.key==="consent_essential"?"필수 동의":"마케팅 동의";return '<td class="customer-consent-cell"><input type="checkbox" class="customer-consent-toggle" data-customer-consent="'+col.key+'" data-customer-id="'+esc(c.id)+'" aria-label="'+esc(c.name+" "+label)+'" title="'+label+'" '+(c[col.key]?"checked":"")+'></td>';}
      if(col.key==="consultation_summary")return '<td class="customer-consultation-cell" data-open-customer-consultations="'+esc(c.id)+'">'+(c.latest_consultation_content?'<span title="'+esc(c.latest_consultation_content)+'">'+esc(String(c.latest_consultation_content).replace(/\\s+/g," ").slice(0,55))+(String(c.latest_consultation_content).length>55?"…":"")+'</span><small>'+date(c.latest_consulted_at)+'</small>':'<span class="muted">메모 없음</span>')+'</td>';
       if(col.key==="updated_at")return '<td>'+date(c.updated_at)+'</td>';
      if(col.key==="delete")return '<td class="row-delete-cell">'+(deletedView?'<button type="button" class="icon-button restore-customer" data-restore-customer="'+esc(c.id)+'" aria-label="고객 복원" title="복원">↩</button>':'<button type="button" class="icon-button trash-button" data-delete-customer="'+esc(c.id)+'" aria-label="고객 삭제" title="삭제">🗑</button>')+'</td>';
      return '<td>'+esc(values[col.fieldId]||"—")+'</td>';
    }).join("");
    return '<tr class="'+(deletedView?"archived-customer-row":"clickable-row")+(deletedView?"":"\" data-open-customer=\""+esc(c.id))+'">'+cells+'</tr>';
  }).join("");
  $("#mobile-rows").innerHTML=pageRows.map(c=>{const category=c.category||"미분류",tone=({잠재:"prospect",보유:"owned",보류:"held",거절:"rejected"})[category]||"unclassified",memo=String(c.latest_consultation_content||"").replace(/\\s+/g," ").slice(0,42);return '<article class="mobile-customer-row"><button type="button" class="mobile-customer" '+(deletedView?'':'data-open-customer="'+esc(c.id)+'"')+'><span class="mobile-customer-main"><strong class="customer-list-name">'+esc(c.name)+'</strong><small>'+esc(c.primary_phone||"전화번호 미등록")+' · '+(c.updated_at?date(c.updated_at):"")+'</small>'+(memo?'<small class="mobile-customer-memo">메모 · '+esc(memo)+'</small>':'')+'</span><span class="tag customer-category-tag category-'+tone+'">'+esc(category)+'</span></button>'+(deletedView?'<button type="button" class="icon-button restore-customer" data-restore-customer="'+esc(c.id)+'" aria-label="고객 복원" title="복원">↩</button>':'<button type="button" class="icon-button trash-button" data-delete-customer="'+esc(c.id)+'" aria-label="고객 삭제" title="삭제">🗑</button>')+'</article>'}).join("");
 applyRowLimit($("#customer-list-wrap"),"#customer-rows > tr",state.customerPageSize);
 applyRowLimit($("#mobile-rows"),".mobile-customer-row",state.customerPageSize);

}
function resetCustomerForm(){
 $("#customer-form").reset(); $("#duplicate-panel").classList.add("hidden");
 $("#customer-form-title").textContent="새 고객 등록"; $("#save-customer").textContent="고객 등록";
 state.candidates=[]; state.pendingCustomer=null;
 renderCustomerCustomFieldInputs("#new-customer-custom-fields",state.customFields||[],{});
}
function collectCustomerCustomFieldValues(hostSelector){
 const values={};$(hostSelector)?.querySelectorAll("input,select,textarea").forEach(el=>{values[el.name]=el.type==="checkbox"?String(el.checked):el.multiple?[...el.selectedOptions].map(o=>o.value).join(","):el.value;});return values;
}
function renderCustomerCustomFieldInputs(hostSelector,fields,values={}){
 const host=$(hostSelector);if(!host)return;
 const visible=(fields||[]).filter(f=>f.is_visible&&f.show_in_form).sort((a,b)=>(a.sort_order||0)-(b.sort_order||0));
 if(host.parentElement)host.parentElement.hidden=!visible.length;
 host.innerHTML=visible.length?visible.map(f=>{
  const value=values[f.id]??f.field_value??"",options=String(f.options||"").split(String.fromCharCode(10)).filter(Boolean);let control="";
  if(f.field_type==="multiselect"){const selected=String(value||"").split(",");control='<select name="'+esc(f.id)+'" multiple>'+options.map(o=>'<option value="'+esc(o)+'" '+(selected.includes(o)?'selected':'')+'>'+esc(o)+'</option>').join("")+'</select>';}
  else if(f.field_type==="select")control='<select name="'+esc(f.id)+'"><option value="">선택</option>'+options.map(o=>'<option value="'+esc(o)+'" '+(String(value)===o?'selected':'')+'>'+esc(o)+'</option>').join("")+'</select>';
  else if(f.field_type==="textarea")control='<textarea name="'+esc(f.id)+'" rows="2">'+esc(value)+'</textarea>';
  else if(f.field_type==="checkbox")control='<input type="checkbox" name="'+esc(f.id)+'" '+(String(value)==="true"?'checked':'')+'>';
  else control='<input name="'+esc(f.id)+'" type="'+(f.field_type==="date"?"date":f.field_type==="number"?"number":"text")+'" value="'+esc(value)+'">';
  return '<label class="custom-field-edit"><span>'+esc(f.field_name)+'</span>'+control+'</label>';
 }).join(""):'';
}
function createPayload(){
  const d=formObject($("#customer-form"));
  return {name:d.name.trim(),phone:(d.phone||"").trim(),email:(d.email||"").trim()||null,
    address:(d.address||"").trim()||null,category:(d.category||"").trim()||null,source:(d.source||"").trim()||null,
    consent_essential:$("#customer-form").elements.consent_essential.checked,
    consent_marketing:$("#customer-form").elements.consent_marketing.checked,
    initial_memo:(d.initial_memo||"").trim()};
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
    const {initial_memo,...customerPayload}=payload;
    const created=await api("api/customers",{method:"POST",body:customerPayload});
    if(initial_memo)await api("api/customers/"+encodeURIComponent(created.customer.id)+"/consultations",{method:"POST",body:{content:initial_memo}});
    const customValues=collectCustomerCustomFieldValues("#new-customer-custom-fields");
    if(Object.keys(customValues).length)await api("api/customers/"+encodeURIComponent(created.customer.id)+"/custom-field-values",{method:"PUT",body:{values:customValues}});
    close("confirm-dialog"); close("customer-dialog"); resetCustomerForm();
    // 등록 직후에는 검색 조건을 초기화해 방금 등록한 고객이 전체 목록에 보이게 한다.
    clearTimeout(state.searchTimer);
    $("#search").value="";
    await loadCustomers();
    notice("고객을 등록했습니다.","success");
  } catch(e){ showError(e); }
  finally { $("#save-customer").disabled=false; }
}
async function openCustomer(id,initialTab="profile"){
  clearNotice();
  try {
    const result=await api("api/customers/"+encodeURIComponent(id));
    state.active=result.customer;
    $("#detail-name").textContent=state.active.name;
    $("#detail-subtitle").textContent="고객 정보 수정";
    const form=$("#edit-customer-form");
    for(const k of ["name","email","address","category","source"]) form.elements[k].value=state.active[k]||"";
    form.elements.consent_essential.checked=!!state.active.consent_essential;
    form.elements.consent_marketing.checked=!!state.active.consent_marketing;
    form.elements.phone.value=(result.phones||[]).find(p=>p.is_primary&&!p.valid_to)?.phone_number||"";
    await Promise.all([loadPhones(),loadConsultations(),loadCustomFields()]);
    switchTab(initialTab); open("detail-dialog");
  } catch(e){ showError(e); }
}
function switchTab(name){
  $$(".tab").forEach(b=>b.classList.toggle("active",b.dataset.tab===name));
  $$(".tab-panel").forEach(p=>p.classList.toggle("active",p.id==="panel-"+name));
  if(name==="consultations")requestAnimationFrame(()=>$("#consultation-form textarea")?.focus({preventScroll:true}));
}
async function loadPhones(){
  const result=await api("api/customers/"+state.active.id);
  const phones=result.phones||[];
  $("#phone-list").innerHTML=phones.length?phones.map(p=>`<div class="history-row"><div><strong>${esc(p.phone_number)}</strong><small>${p.is_primary?"대표번호 · ":""}사용 시작 ${date(p.valid_from)} · ${p.valid_to?"사용 종료 "+date(p.valid_to):"현재 사용 중"}</small></div>${!p.valid_to?'<button class="button ghost small" data-end-phone="'+esc(p.id)+'">사용 종료</button>':'<span class="tag muted">과거 번호</span>'}</div>`).join(""):'<div class="empty">등록된 전화번호가 없습니다.</div>';
}
async function loadCustomFields(){
  const result=await api("api/customers/"+state.active.id+"/custom-field-values");
  renderCustomerCustomFieldInputs("#edit-customer-custom-fields",result.fields||[],Object.fromEntries((result.fields||[]).map(f=>[f.id,f.field_value])));
}
async function loadConsultations(){
  const result=await api("api/customers/"+state.active.id+"/consultations");
  const rows=result.consultations||[];
  $("#consultation-list").innerHTML=rows.length?rows.map(c=>`<article class="consultation"><time>${date(c.consulted_at||c.created_at)}</time><p>${esc(c.content).replace(/\n/g,"<br>")}</p><button type="button" class="icon-button trash-button memo-delete" data-delete-memo="${esc(c.id)}" aria-label="메모 삭제" title="메모 삭제">🗑</button></article>`).join(""):'<div class="empty">아직 메모가 없습니다.</div>';
}
async function saveProfile(event){
   event.preventDefault();
   const d=formObject(event.currentTarget),customValues=collectCustomerCustomFieldValues("#edit-customer-custom-fields");
   try {
     const before=await api("api/customers/"+state.active.id);
     const currentPhone=(before.phones||[]).find(p=>p.is_primary&&!p.valid_to)?.phone_number||"";
     const nextPhone=(d.phone||"").trim();
     const result=await api("api/customers/"+state.active.id,{method:"PATCH",body:{
       name:d.name.trim(),email:d.email.trim()||null,address:d.address.trim()||null,
       category:d.category.trim()||null,source:d.source.trim()||null,
       consent_essential:event.currentTarget.elements.consent_essential.checked,
       consent_marketing:event.currentTarget.elements.consent_marketing.checked
     }});
     if(nextPhone!==currentPhone){
       const active=(before.phones||[]).find(p=>p.is_primary&&!p.valid_to);
       if(active)await api("api/customers/"+state.active.id+"/phones/"+active.id+"/end",{method:"POST",body:{}});
       if(nextPhone)await api("api/customers/"+state.active.id+"/phones",{method:"POST",body:{phone:nextPhone,isPrimary:true}});
       await loadPhones();
     }
     if(Object.keys(customValues).length)await api("api/customers/"+state.active.id+"/custom-field-values",{method:"PUT",body:{values:customValues}});
     state.active=result.customer; $("#detail-name").textContent=state.active.name;
     await loadCustomers(); close("detail-dialog"); notice("고객 정보를 저장했습니다.","success");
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
async function deleteMemo(id){
  if(!confirm("이 메모를 삭제할까요?"))return;
  try{await api("api/customers/"+state.active.id+"/consultations/"+id,{method:"DELETE"});await loadConsultations();await loadCustomers();notice("메모를 삭제했습니다.","success");}
  catch(e){showError(e);}
}
async function addConsultation(event){
  event.preventDefault(); const content=event.currentTarget.elements.content.value.trim();
  if(!content)return;
  try { await api("api/customers/"+state.active.id+"/consultations",{method:"POST",body:{content}});
    event.currentTarget.reset(); await loadConsultations(); notice("메모를 저장했습니다.","success");
  } catch(e){ showError(e); }
}

$("#new-customer").addEventListener("click",()=>{resetCustomerForm();open("customer-dialog");});
$("#toggle-held-customers").addEventListener("click",()=>{state.customerView=state.customerView==="deleted"?"active":"deleted";loadCustomers();});
$("#customer-category-filter").addEventListener("change",renderCustomers);
$("#customer-source-filter").addEventListener("change",renderCustomers);
$("#toggle-contract-archive").addEventListener("click",()=>loadContracts(!state.contractArchived));
$("#customer-head").addEventListener("click",e=>{
 if(e.target.closest("[data-resize-column]"))return;const th=e.target.closest("[data-customer-sort]");if(!th)return;
 const key=th.dataset.customerSort;
 if(state.customerSortKey===key)state.customerSortOrder=state.customerSortOrder==="asc"?"desc":"asc";
 else{state.customerSortKey=key;state.customerSortOrder=key==="updated_at"?"desc":"asc";}
 renderCustomers();
});
$("#customer-column-options").addEventListener("change",e=>{
 const key=e.target.dataset.customerColumn;if(!key)return;
 state.customerHiddenColumns=e.target.checked?state.customerHiddenColumns.filter(x=>x!==key):[...state.customerHiddenColumns,key];
 saveCustomerColumnLayout();renderCustomers();
});
const bindColumnDrag=(host,kind)=>{let dragged=null;host.addEventListener("dragstart",e=>{const row=e.target.closest("[data-drag-column]");if(!row||row.dataset.orderIndex==="0"){e.preventDefault();return;}dragged=row.dataset.dragColumn;e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain",dragged);row.classList.add("dragging");});host.addEventListener("dragend",()=>{host.querySelectorAll(".dragging,.drag-over").forEach(x=>x.classList.remove("dragging","drag-over"));dragged=null;});host.addEventListener("dragover",e=>{if(!dragged)return;const row=e.target.closest("[data-drag-column]");if(!row||row.dataset.orderIndex==="0"||row.dataset.dragColumn===dragged)return;e.preventDefault();host.querySelectorAll(".drag-over").forEach(x=>x.classList.remove("drag-over"));row.classList.add("drag-over");});host.addEventListener("drop",e=>{if(!dragged)return;const row=e.target.closest("[data-drag-column]");if(!row||row.dataset.orderIndex==="0"||row.dataset.dragColumn===dragged)return;e.preventDefault();const defs=kind==="customer"?orderedCustomerColumns(customerColumnDefs()):orderedContractColumns(contractColumnDefs()),from=defs.findIndex(x=>x.key===dragged),to=defs.findIndex(x=>x.key===row.dataset.dragColumn);if(from<=0||to<=0)return;const [item]=defs.splice(from,1);defs.splice(to,0,item);if(kind==="customer"){state.customerColumnOrder=defs.map(x=>x.key);saveCustomerColumnLayout();renderCustomers();}else{state.contractColumnOrder=defs.map(x=>x.key);saveContractColumnLayout();renderContracts();}dragged=null;});};bindColumnDrag($("#customer-column-options"),"customer");bindColumnDrag($("#contract-column-options"),"contract");$("#customer-column-options").addEventListener("click",e=>{
 const button=e.target.closest("[data-column-move]");if(!button)return;
 const defs=orderedCustomerColumns(customerColumnDefs()),i=defs.findIndex(c=>c.key===button.dataset.columnKey),j=i+Number(button.dataset.columnMove);
 if(i<=0||j<=0||j>=defs.length)return;
 [defs[i],defs[j]]=[defs[j],defs[i]];
 state.customerColumnOrder=defs.map(c=>c.key);saveCustomerColumnLayout();renderCustomers();
});
$("#customer-head").addEventListener("pointerdown",e=>{
 const handle=e.target.closest("[data-resize-column]");if(!handle)return;
 e.preventDefault();const key=handle.dataset.resizeColumn,th=handle.closest("th"),startX=e.clientX,startW=th.getBoundingClientRect().width;e.stopPropagation();
 const move=ev=>{const w=Math.max(90,Math.min(560,Math.round(startW+ev.clientX-startX)));th.style.width=w+"px";th.style.minWidth=w+"px";};
 const up=ev=>{document.removeEventListener("pointermove",move);document.removeEventListener("pointerup",up);const w=Math.max(90,Math.min(560,Math.round(startW+ev.clientX-startX)));state.customerColumnWidths[key]=w;saveCustomerColumnLayout();};
 document.addEventListener("pointermove",move);document.addEventListener("pointerup",up,{once:true});
});


$("#customer-rows").addEventListener("click",e=>{if(e.target.closest("[data-customer-consent]"))e.stopPropagation();});
$("#customer-rows").addEventListener("change",async e=>{
 const input=e.target.closest("[data-customer-consent]");if(!input)return;
 const id=input.dataset.customerId,key=input.dataset.customerConsent,value=input.checked;
 try{await api("api/customers/"+encodeURIComponent(id),{method:"PATCH",body:{[key]:value}});const customer=state.customers.find(c=>c.id===id);if(customer)customer[key]=value;}
 catch(err){input.checked=!value;showError(err);}
});
$("#contract-list-search").addEventListener("input",renderContracts);
$("#contract-type-filter").addEventListener("change",renderContracts);
$("#contract-status-filter").addEventListener("change",renderContracts);
 $("#contract-column-options").addEventListener("change",e=>{const key=e.target.dataset.contractColumn;if(!key)return;state.contractHiddenColumns=e.target.checked?state.contractHiddenColumns.filter(x=>x!==key):[...state.contractHiddenColumns,key];saveContractColumnLayout();renderContracts();});
 $("#contract-column-options").addEventListener("click",e=>{const button=e.target.closest("[data-contract-column-move]");if(!button)return;const defs=orderedContractColumns(contractColumnDefs()),i=defs.findIndex(c=>c.key===button.dataset.columnKey),j=i+Number(button.dataset.contractColumnMove);if(i<=0||j<=0||j>=defs.length)return;[defs[i],defs[j]]=[defs[j],defs[i]];state.contractColumnOrder=defs.map(c=>c.key);saveContractColumnLayout();renderContracts();});
$("#contract-head").addEventListener("click",e=>{if(e.target.closest("[data-contract-resize-column]"))return;const th=e.target.closest("[data-contract-sort]");if(!th)return;const key=th.dataset.contractSort;if(state.contractSortKey===key)state.contractSortOrder=state.contractSortOrder==="asc"?"desc":"asc";else{state.contractSortKey=key;state.contractSortOrder=key==="start_date"?"desc":"asc";}renderContracts();});
 $("#contract-head").addEventListener("pointerdown",e=>{const handle=e.target.closest("[data-contract-resize-column]");if(!handle)return;e.preventDefault();const key=handle.dataset.contractResizeColumn,th=handle.closest("th"),startX=e.clientX,startW=th.getBoundingClientRect().width;e.stopPropagation();const move=ev=>{const w=Math.max(90,Math.min(560,Math.round(startW+ev.clientX-startX)));th.style.width=w+"px";th.style.minWidth=w+"px";};const up=ev=>{document.removeEventListener("pointermove",move);document.removeEventListener("pointerup",up);const w=Math.max(90,Math.min(560,Math.round(startW+ev.clientX-startX)));state.contractColumnWidths[key]=w;saveContractColumnLayout();};document.addEventListener("pointermove",move);document.addEventListener("pointerup",up,{once:true});});
$("#contract-type-filter").addEventListener("change",renderContracts);
$("#contract-status-filter").addEventListener("change",renderContracts);
$("#contract-edit-form").addEventListener("submit",submitContractEdit);
$("#contract-edit-form").elements.status.addEventListener("change",updateTerminationField);
$("#new-contract-button").addEventListener("click",openNewContract);
$("#add-promotion").addEventListener("click",()=>addPromotionGroup());
$("#search").addEventListener("input",()=>{clearTimeout(state.searchTimer);state.searchTimer=setTimeout(loadCustomers,250);});
$("#customer-form").addEventListener("submit",e=>{e.preventDefault();submitCustomer(false);});
$("#force-create").addEventListener("click",()=>submitCustomer(true));
$("#back-to-edit").addEventListener("click",()=>{close("confirm-dialog");requestAnimationFrame(()=>open("customer-dialog"));});
$("#edit-customer-form").addEventListener("submit",saveProfile);
$("#phone-form").addEventListener("submit",addPhone);
$("#consultation-form").addEventListener("submit",addConsultation);
$("#consultation-list").addEventListener("click",e=>{const btn=e.target.closest("[data-delete-memo]");if(btn){e.preventDefault();e.stopPropagation();deleteMemo(btn.dataset.deleteMemo);}});
init();

function money(v){return Math.round(Number(v)||0).toLocaleString("ko-KR")+"원";}
function mapContract(row){return {id:row.id,contractType:row.contract_type,status:row.status==="정상"?"정상유지":(row.status||"정상유지"),terminationMonth:row.termination_month,productGroup:row.product_group,client:row.client,company:row.company,title:row.title,startDate:row.start_date,premium:Number(row.premium)||0,paymentYears:Number(row.payment_years)||20,tp:Number(row.tp)||0,surrenderValue16:Number(row.surrender_value_16)||0,promotions:row.promotions||[],memo:row.memo};}
async function loadDashboardSettings(){
 try{const r=await api("api/settings/financial-dashboard");state.joinDate=r.settings?.join_date||"2025-01";state.clubTier=r.settings?.club_tier||"club_350";$("#join-date").value=state.joinDate;$("#club-tier").value=state.clubTier;}catch(e){console.warn("dashboard settings",e);}
}
async function saveDashboardSettings(){
 try{const r=await api("api/settings/financial-dashboard",{method:"PUT",body:{join_date:$("#join-date").value,club_tier:$("#club-tier").value}});state.joinDate=r.settings.join_date;state.clubTier=r.settings.club_tier;await loadDashboard();notice("수지관리 설정을 저장했습니다.","success");}catch(e){showError(e);}
}
async function loadDashboard(){
 const contracts=(state.contracts||[]).map(mapContract);
 state.joinDate=$("#join-date")?.value||state.joinDate;
 state.clubTier=$("#club-tier")?.value||state.clubTier;
 state.horizon=Number($("#chart-range")?.value||state.horizon||24);
 const self=contracts.filter(c=>c.contractType==="자기계약");
 const genuine=contracts.filter(c=>c.contractType==="진성계약");
 $("#dash-contract-count").textContent=contracts.length+"건";
 
 if(!window.GfcAdvancedEngine){$("#dash-integrity").textContent="계산 엔진을 불러오지 못했습니다.";return;}
 try{
  const now=new Date(),currentMonth=new Date(now.getFullYear(),now.getMonth(),1);
  const baseDate=GfcAdvancedEngine.getEarliestRelevantMonth(contracts,state.joinDate);
  const pastMonths=Math.max(0,GfcAdvancedEngine.monthDiff(currentMonth,baseDate));
  const totalHorizon=pastMonths+state.horizon+1;
  state.baseDate=baseDate;state.pastMonths=pastMonths;state.detailMonthIndex=pastMonths;
  state.allCashflow=GfcAdvancedEngine.calculateAggregatedCashflow(contracts,totalHorizon,state.joinDate,state.clubTier,false,baseDate);
  state.selfCashflow=GfcAdvancedEngine.calculateAggregatedCashflow(contracts,totalHorizon,state.joinDate,state.clubTier,true,baseDate);
  const current=state.allCashflow[pastMonths]||{totalIncome:0,selfExpense:0,netProfit:0};
  $("#dash-income").textContent=money(current.totalIncome);
  $("#dash-expense").textContent=money(current.selfExpense);
  $("#dash-net").textContent=money(current.netProfit);
  const safety=GfcAdvancedEngine.calculateTrailingSafetySnapshot(contracts,state.joinDate,state.clubTier);
  renderSafety(safety,contracts);
  renderCashflow();
  renderSurrenderAnalysis(contracts);
  $("#dash-integrity").textContent="계약 "+contracts.length+"건 · 과거 "+pastMonths+"개월 및 향후 "+state.horizon+"개월 계산 완료. GFC2 독립 계약 데이터로 계산 중입니다. 원본 실데이터 대조는 별도 검증 중입니다.";
 }catch(e){
  console.error(e);
  $("#dash-integrity").textContent="계산 오류: "+(e.message||e);
  if(state.cashflowChart){state.cashflowChart.destroy();state.cashflowChart=null;}
 }
}
function buildPlannerBonusRows(targetDate,contracts,calculatedTotal){
 const [joinYear,joinMonth]=(state.joinDate||"2025-01").split("-").map(Number);
 const productionDate=new Date(targetDate.getFullYear(),targetDate.getMonth()-1,1);
 const beforeJoin=productionDate.getFullYear()<joinYear||(productionDate.getFullYear()===joinYear&&productionDate.getMonth()<joinMonth-1);
 if(beforeJoin)return calculatedTotal?[{label:"위촉 이전/기타 계산 잔액",amount:calculatedTotal}]:[];
 const tenure=GfcAdvancedEngine.calculateTenureMonth(state.joinDate,productionDate);
 let newTp=0;
 contracts.forEach(c=>{
  if(c.status!=="정상유지")return;
  const start=new Date(c.startDate);
  if(start.getFullYear()===productionDate.getFullYear()&&start.getMonth()===productionDate.getMonth())newTp+=Number(c.tp)||0;
 });
 const rows=[];
 if(tenure<=24){
  const settlement=GfcAdvancedEngine.getSettlementFee(tenure,newTp);
  const totalSupport=GfcAdvancedEngine.getNewPlannerSupport(tenure,newTp);
  rows.push({label:"신인 기본 정착수수료",amount:settlement});
  rows.push({label:"신인 업적 성과보너스",amount:totalSupport-settlement});
 }else{
  const params=GfcAdvancedEngine.getClubBonusParams(state.clubTier);
  const senior=GfcAdvancedEngine.calculateSeniorPerformanceBonus(newTp,state.clubTier);
  const achievement=newTp>=300000?newTp*2:newTp*.7;
  const club=Math.min(5000000,newTp*params.rate);
  const master=Math.max(0,senior-Math.round(achievement)-Math.round(club));
  rows.push({label:"시니어 업적분",amount:Math.round(achievement)});
  rows.push({label:"시니어 "+params.name+" 클럽분",amount:Math.round(club)});
  if(master>0)rows.push({label:"초과 명인보너스",amount:master});
 }
 const retention=GfcAdvancedEngine.calculateRetentionBonus(contracts,state.joinDate,productionDate);
 const education=(targetDate.getFullYear()===joinYear&&targetDate.getMonth()===joinMonth-1)?800000:0;
 const clawback=GfcAdvancedEngine.calculateNewPlannerBonusClawback(contracts,state.joinDate,targetDate);
 if(retention)rows.push({label:"신인 유지보너스",amount:retention});
 if(education)rows.push({label:"GFC 교육비 (등록월 1회)",amount:education});
 if(clawback)rows.push({label:"신인성과보너스 환수",amount:-clawback});
 const sum=rows.reduce((total,row)=>total+row.amount,0);
 const difference=Math.round(calculatedTotal-sum);
 if(difference!==0)rows.push({label:"엔진 집계 보정분",amount:difference});
 return rows;
}
function openDashboardDetail(type){
 state.detailType=type;
 state.detailMonthIndex=state.pastMonths||0;
 renderDashboardDetail(type,state.detailMonthIndex);
 open("dashboard-detail-dialog");
}
function renderDashboardDetail(type,monthIndex){
 const contracts=(state.contracts||[]).map(mapContract);
 if(!state.baseDate||!window.GfcAdvancedEngine)return;
 const rows=state.allCashflow||[];
 const idx=Math.max(0,Math.min(monthIndex,rows.length-1));
 state.detailMonthIndex=idx;
 const month=rows[idx]||{monthLabel:"—",totalIncome:0,selfExpense:0,netProfit:0};
 const targetDate=new Date(state.baseDate.getFullYear(),state.baseDate.getMonth()+idx,1);
 const schedules=contracts.map(c=>({contract:c,item:(GfcAdvancedEngine.calculateMonthlySchedule(c,idx+1,state.joinDate,state.baseDate)[idx]||{})}));
 let commission=0,promotion=0,clawback=0,deduction=0,contractNet=0;
 schedules.forEach(({item})=>{commission+=Number(item.commissionIncome)||0;promotion+=Number(item.promoIncome)||0;clawback+=Number(item.clawbackAmount)||0;deduction+=Number(item.employmentInsDeduction)||0;contractNet+=Number(item.netIncome)||0;});
 const plannerBonus=Math.round((Number(month.totalIncome)||0)-contractNet);
 const plannerRows=buildPlannerBonusRows(targetDate,contracts,plannerBonus);
 const title=({income:"수수료·프로모션·보너스 상세",expense:"자기계약 보험료 지출 상세",net:"월별 순손익 상세"})[type]||"월별 상세";
 $("#dashboard-detail-title").textContent=title;
 $("#dashboard-detail-subtitle").textContent=month.monthLabel+" · GFC2 계약 데이터 기준";
 const monthOptions=rows.map((r,i)=>'<option value="'+i+'" '+(i===idx?"selected":"")+'>'+esc(r.monthLabel)+(i===state.pastMonths?" (이번 달)":i<state.pastMonths?" (과거)":" (예상)")+'</option>').join("");
 const selector='<div class="detail-month-control"><label for="detail-month-selector">조회 월</label><select id="detail-month-selector">'+monthOptions+'</select></div>';
 const summary='<div class="detail-summary-grid"><div><span>총 수입</span><strong class="positive">'+money(month.totalIncome)+'</strong></div><div><span>자기계약 지출</span><strong class="negative">-'+money(month.selfExpense)+'</strong></div><div><span>순손익</span><strong class="'+(month.netProfit>=0?"positive":"negative")+'">'+money(month.netProfit)+'</strong></div></div>';
 const incomeRows=schedules.filter(({item})=>(item.commissionIncome||0)!==0||(item.promoIncome||0)!==0||(item.clawbackAmount||0)!==0).map(({contract:c,item})=>{
  const net=Number(item.netIncome)||0;
  return '<article class="detail-contract-row"><div class="detail-contract-heading"><div><span class="contract-type-pill '+(c.contractType==="자기계약"?"self":"genuine")+'">'+esc(c.contractType)+'</span><strong>'+esc(c.title||"상품명 미기재")+'</strong><small>'+esc(c.client||"")+' · '+esc(c.company||"")+'</small></div><strong class="'+(net>=0?"positive":"negative")+'">'+money(net)+'</strong></div><div class="detail-breakdown"><span>수수료 <b>'+money(item.commissionIncome||0)+'</b></span><span>프로모션 <b>'+money(item.promoIncome||0)+'</b></span><span>환수 <b class="negative">-'+money(item.clawbackAmount||0)+'</b></span><span>고용보험 공제 <b class="negative">-'+money(item.employmentInsDeduction||0)+'</b></span></div></article>';
 }).join("");
 const expenseRows=schedules.filter(({contract:c,item})=>c.contractType==="자기계약"&&(item.premiumExpense||0)>0).map(({contract:c,item})=>{
  const start=new Date(c.startDate),elapsed=(targetDate.getFullYear()-start.getFullYear())*12+(targetDate.getMonth()-start.getMonth());
  return '<article class="detail-contract-row"><div class="detail-contract-heading"><div><span class="contract-type-pill self">자기계약</span><strong>'+esc(c.title||"상품명 미기재")+'</strong><small>'+esc(c.client||"")+' · '+esc(c.company||"")+' · '+(elapsed+1)+'회차 납입</small></div><strong class="negative">-'+money(item.premiumExpense)+'</strong></div><div class="detail-breakdown"><span>월 보험료 <b>'+money(c.premium)+'</b></span><span>납입기간 <b>'+c.paymentYears+'년</b></span><span>상태 <b>'+esc(c.status)+'</b></span></div></article>';
 }).join("");
 const plannerHtml=plannerRows.map(r=>'<div class="detail-total-line"><span>'+esc(r.label)+'</span><strong class="'+(r.amount<0?"negative":"")+'">'+(r.amount<0?"−":"+")+money(Math.abs(r.amount))+'</strong></div>').join("");
 const incomeSection='<section class="detail-section"><h3>수입 구성</h3><div class="detail-total-line"><span>계약별 수수료</span><strong>'+money(commission)+'</strong></div><div class="detail-total-line"><span>프로모션</span><strong>'+money(promotion)+'</strong></div>'+plannerHtml+'<div class="detail-total-line"><span>계약별 환수</span><strong class="negative">-'+money(clawback)+'</strong></div><div class="detail-total-line"><span>고용보험 공제</span><strong class="negative">-'+money(deduction)+'</strong></div><div class="detail-total-line grand"><span>공제 후 총수입</span><strong>'+money(month.totalIncome)+'</strong></div><div class="detail-contract-list">'+(incomeRows||'<p class="empty">해당 월에 수수료·프로모션이 발생한 계약이 없습니다.</p>')+'</div></section>';
 const expenseSection='<section class="detail-section"><h3>자기계약 보험료</h3><div class="detail-contract-list">'+(expenseRows||'<p class="empty">해당 월에 납입 중인 자기계약이 없습니다.</p>')+'</div><div class="detail-total-line grand"><span>월 보험료 지출 합계</span><strong class="negative">-'+money(month.selfExpense)+'</strong></div></section>';
 let cumulativeIncome=0,cumulativeExpense=0,cumulativeNet=0;
 for(let i=0;i<=idx;i++){cumulativeIncome+=Number(rows[i].totalIncome)||0;cumulativeExpense+=Number(rows[i].selfExpense)||0;cumulativeNet+=Number(rows[i].netProfit)||0;}
 const cumulative=type==="net"?'<section class="detail-section"><h3>위촉월부터 누적 손익</h3><div class="detail-summary-grid"><div><span>누적 수입</span><strong class="positive">'+money(cumulativeIncome)+'</strong></div><div><span>누적 지출</span><strong class="negative">-'+money(cumulativeExpense)+'</strong></div><div><span>누적 순손익</span><strong class="'+(cumulativeNet>=0?"positive":"negative")+'">'+money(cumulativeNet)+'</strong></div></div></section>':"";
 const body=type==="income"?incomeSection:type==="expense"?expenseSection:incomeSection+expenseSection+cumulative;
 $("#dashboard-detail-body").innerHTML=selector+summary+body;
}
function renderSafety(safety,contracts){
 const ratioPct=safety.ratio*100;
 const status=safety.ratio<=safety.safeThreshold?"안전":safety.ratio<=safety.cautionThreshold?"주의":"위험";
 $("#safety-ratio-label").textContent="자기계약 안전선 ("+(safety.isSenior?"경력":"신인")+" 기준 · 위촉 "+safety.tenureMonths+"개월차)";
 $("#safety-ratio-value").textContent=ratioPct.toFixed(1)+"%";
 $("#safety-ratio-badge").textContent=status;
 $("#safety-ratio-badge").className="tag safety-"+status;
 $("#safety-ratio-bar").style.width=Math.min(100,ratioPct)+"%";
 $("#safety-threshold-note").textContent="안전 "+(safety.safeThreshold*100)+"% 이하 · 주의 "+(safety.safeThreshold*100)+"~"+(safety.cautionThreshold*100)+"% · 위험 "+(safety.cautionThreshold*100)+"% 초과. 평균 수입 "+money(safety.avgIncome)+" / 평균 자기계약 지출 "+money(safety.avgExpense);
 updateSafetyRecommendation(safety);
 renderSafetyChart(contracts,safety.safeThreshold,safety.cautionThreshold);
}
function updateSafetyRecommendation(safety){
 const premium=Number(String($("#safety-new-premium").value||"").replace(/[^0-9]/g,""))||0;
 const headroom=Math.max(0,safety.avgIncome*safety.cautionThreshold-safety.avgExpense);
 if(!premium){$("#safety-recommendation").textContent="현재 위험선까지의 월 보험료 여유: "+money(headroom)+". 신규 월 보험료를 입력하면 추가 가능 건수를 계산합니다.";return;}
 const count=Math.floor(headroom/premium);
 $("#safety-recommendation").textContent=count>0?"현재 추정 기준 월 "+money(premium)+" 계약은 위험선까지 최대 "+count+"건 범위입니다. 여유액 "+money(headroom)+" (참고용 추정치).":"현재 추정 기준으로는 위험선까지 추가 여유가 없습니다. 현재 여유액 "+money(headroom)+" (참고용 추정치).";
}
function renderSafetyChart(contracts,safeThreshold,cautionThreshold){
 const canvas=$("#safetyRatioChart");if(!canvas||typeof Chart==="undefined")return;
 const horizon=Number($("#safety-chart-range").value)||24;
 const aggregated=GfcAdvancedEngine.calculateAggregatedCashflow(contracts,horizon,state.joinDate,state.clubTier,false,new Date(new Date().getFullYear(),new Date().getMonth(),1));
 const labels=aggregated.map(x=>x.monthLabel);
 const ratios=aggregated.map(x=>{const income=Math.max(0,x.totalIncome||0),expense=Math.max(0,x.selfExpense||0);return Math.round((income>0?expense/income:expense>0?1:0)*1000)/10;});
 if(state.safetyChart)state.safetyChart.destroy();
 state.safetyChart=new Chart(canvas.getContext("2d"),{type:"line",data:{labels,datasets:[
  {label:"자기계약 지출 비율 (%)",data:ratios,borderColor:"#4f46e5",backgroundColor:"rgba(79,70,229,.08)",borderWidth:2,pointRadius:2,fill:true,tension:.3},
  {label:"안전 기준 ("+(safeThreshold*100)+"%)",data:labels.map(()=>safeThreshold*100),borderColor:"#f59e0b",borderWidth:1,borderDash:[4,4],pointRadius:0},
  {label:"위험 기준 ("+(cautionThreshold*100)+"%)",data:labels.map(()=>cautionThreshold*100),borderColor:"#e11d48",borderWidth:1,borderDash:[4,4],pointRadius:0}
 ]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{position:"top",labels:{boxWidth:10,font:{size:10}}},tooltip:{callbacks:{label:item=>item.dataset.label+": "+item.formattedValue+"%"}}},scales:{x:{ticks:{font:{size:9},maxRotation:0,autoSkip:true}},y:{beginAtZero:true,ticks:{font:{size:9},callback:v=>v+"%"}}}}});
}
function renderSurrenderAnalysis(contracts){
 const self=contracts.filter(c=>c.contractType==="자기계약");
 if(!self.length){$("#self-contract-analysis").innerHTML='<div class="empty">등록된 자기계약이 없습니다.</div>';return;}
 const rows=self.map(c=>({c,a:GfcAdvancedEngine.evaluateSelfContractDecision(c,contracts,state.joinDate,state.clubTier)})).filter(x=>x.a);
 $("#self-contract-analysis").innerHTML=rows.length?rows.map(({c,a})=>'<details class="self-analysis-item"><summary><span>'+esc(c.title||c.client||"자기계약")+'</span><strong class="'+(a.netProfitAt16>=0?"profit-positive":"profit-negative")+'">'+(a.netProfitAt16>=0?"+":"")+money(a.netProfitAt16)+'</strong></summary><div class="self-analysis-detail"><div><span>15회차까지 순수입</span><b>'+money(a.totalIncomeNet)+'</b></div><div><span>15회차 보험료 지출</span><b>'+money(a.totalExpense15)+'</b></div><div><span>16회차 해지환급금</span><b>'+money(a.surrender16)+'</b></div><div><span>TP 보너스 귀속분</span><b>'+money(a.tpBonusDiff)+'</b></div><div><span>보너스·프로모션 환수</span><b>'+money((a.healthBonusClawback||0)+(a.generalPromoClawback||0))+'</b></div></div></details>').join(""):'<div class="empty">계약 시작일·보험료·TP 정보가 있는 자기계약이 없습니다.</div>';
}
function renderCashflow(){
 const rows=state.flow==="self"?state.selfCashflow:state.allCashflow;
 state.cashflow=rows||[];
 const canvas=$("#cashflowChart");
 if(!canvas)return;
 if(typeof Chart==="undefined"){canvas.parentElement.innerHTML='<div class="empty">차트 라이브러리를 불러오지 못했습니다. 금액 계산 엔진은 준비되어 있습니다.</div>';return;}
 if(!rows?.length){if(state.cashflowChart){state.cashflowChart.destroy();state.cashflowChart=null;}return;}
 const labels=rows.map(x=>x.monthLabel);
 const datasets=state.flow==="self"?[
  {label:"자기계약 수입 (공제후)",data:rows.map(x=>x.selfIncome||0),backgroundColor:"#3b82f6",borderRadius:4,stack:"income"},
  {label:"자기계약 보험료 지출",data:rows.map(x=>x.selfExpense||0),backgroundColor:"#f43f5e",borderRadius:4,stack:"expense"},
  {label:"자기계약 월 순손익",data:rows.map(x=>x.netProfit||0),type:"line",borderColor:"#0f172a",borderWidth:2,pointRadius:1,fill:false,tension:.3}
 ]:[
  {label:"진성 + 성과보너스 + 프로모션 수입 (공제후)",data:rows.map(x=>x.realIncome||0),backgroundColor:"#059669",borderRadius:4,stack:"income"},
  {label:"자기계약 수입 (공제후)",data:rows.map(x=>x.selfIncome||0),backgroundColor:"#3b82f6",borderRadius:4,stack:"income"},
  {label:"자기계약 보험료 지출",data:rows.map(x=>x.selfExpense||0),backgroundColor:"#f43f5e",borderRadius:4,stack:"expense"},
  {label:"월 최종 순손익",data:rows.map(x=>x.netProfit||0),type:"line",borderColor:"#0f172a",borderWidth:2,pointRadius:1,fill:false,tension:.3}
 ];
 if(state.cashflowChart)state.cashflowChart.destroy();
 state.cashflowChart=new Chart(canvas.getContext("2d"),{type:"bar",data:{labels,datasets},options:{responsive:true,maintainAspectRatio:false,interaction:{mode:"index",intersect:false},plugins:{legend:{position:"top",labels:{boxWidth:12,font:{size:11}}},tooltip:{callbacks:{label:item=>(item.dataset.label||"")+": "+Number(item.raw||0).toLocaleString("ko-KR")+"원"}}},scales:{x:{grid:{display:false},ticks:{font:{size:10},maxRotation:0,autoSkip:true}},y:{ticks:{font:{size:10},callback:v=>(v/10000).toLocaleString("ko-KR")+"만"}}}}});
}
async function loadCustomFieldSettings(){
 try{const r=await api("api/custom-fields");const rows=r.custom_fields||[];$("#field-settings-list").innerHTML=rows.length?rows.map((f,i)=>'<div class="field-setting-row" data-field="'+esc(f.id)+'"><input class="field-name-edit" data-prop="field_name" value="'+esc(f.field_name)+'" aria-label="항목 이름"><label><input type="checkbox" data-prop="show_in_form" '+(f.show_in_form?'checked':'')+'> 입력창</label><label><input type="checkbox" data-prop="show_in_list" '+(f.show_in_list?'checked':'')+'> 목록</label><label><input type="checkbox" data-prop="is_visible" '+(f.is_visible?'checked':'')+'> 사용</label><span><button data-move="-1">↑</button> <button data-move="1">↓</button> <button data-delete-field>삭제</button></span></div>').join(""):'<div class="empty">사용자 정의 항목이 없습니다.</div>';}catch(e){$("#field-settings-list").innerHTML='<div class="empty">항목 설정을 불러오지 못했습니다. DB 마이그레이션 003 적용 여부를 확인하세요.</div>';}
}
async function createCustomField(e){e.preventDefault();const d=formObject(e.currentTarget);try{await api("api/custom-fields",{method:"POST",body:{field_name:d.field_name,field_type:d.field_type,options:(d.options||"").split(",").map(x=>x.trim()).filter(Boolean)}});e.currentTarget.reset();await loadCustomFieldSettings();notice("사용자 정의 항목을 추가했습니다.","success");}catch(err){showError(err);}}
async function changeCustomField(el){
 const row=el.closest("[data-field]"),id=row.dataset.field;
 if(el.hasAttribute("data-delete-field")){if(!confirm("이 항목과 고객별 저장값을 삭제할까요? 삭제 후 복구할 수 없습니다."))return;try{await api("api/custom-fields/"+id,{method:"DELETE"});await loadCustomFieldSettings();}catch(e){showError(e);}return;}
 const move=el.getAttribute("data-move");if(move){const rows=[...$("#field-settings-list").querySelectorAll("[data-field]")],idx=rows.indexOf(row),other=rows[idx+Number(move)];if(!other)return;const a=Number(idx),b=Number(idx+Number(move));try{await api("api/custom-fields/"+id,{method:"PATCH",body:{sort_order:b}});await api("api/custom-fields/"+other.dataset.field,{method:"PATCH",body:{sort_order:a}});await loadCustomFieldSettings();}catch(e){showError(e);}return;}
 if(el.dataset.prop){try{const value=el.dataset.prop==="field_name"?el.value:el.dataset.prop==="options"?el.value.split(",").map(x=>x.trim()).filter(Boolean):el.checked;if(el.dataset.prop==="field_name"&&!value.trim())throw new Error("항목 이름을 입력해주세요.");await api("api/custom-fields/"+id,{method:"PATCH",body:{[el.dataset.prop]:value}});await loadCustomers();if(el.dataset.prop==="field_name")notice("항목 이름을 변경했습니다.","success");if(el.dataset.prop==="options")notice("선택값을 변경했습니다.","success");}catch(e){showError(e);}}
}
function switchView(view,{history:recordHistory=true}={}){
 const validViews=["dashboard","customers","contracts","settings"];
 if(!validViews.includes(view))view="dashboard";
 if(recordHistory&&location.hash!=="#"+view)history.pushState({gfc2View:view},"","#"+view);
 const map={dashboard:["dashboard-view"],customers:["customers-card"],contracts:["contracts-view"],settings:["settings-view"]};
 for(const key of Object.keys(map))for(const id of map[key])$("#"+id).hidden=key!==view;
 $$(".top-tab[data-view]").forEach(b=>{const active=b.dataset.view===view;b.classList.toggle("active",active);if(active)b.setAttribute("aria-current","page");else b.removeAttribute("aria-current");});
 $(".settings-tab").classList.toggle("active",view==="settings");
 if(view==="settings")$(".settings-tab").setAttribute("aria-current","page");else $(".settings-tab").removeAttribute("aria-current");
 $("#page-title").textContent=({dashboard:"수지관리",customers:"고객 관리",contracts:"계약 관리",settings:"설정"})[view]||"수지관리";
 if(view==="dashboard")loadDashboard();if(view==="contracts")loadContracts();if(view==="settings")loadCustomFieldSettings();
 // Recalculate row limits only after the selected view has become measurable.
 requestAnimationFrame(()=>{
  if(view==="customers"){
   applyRowLimit($("#customer-list-wrap"),"#customer-rows > tr",state.customerPageSize);
   applyRowLimit($("#mobile-rows"),".mobile-customer-row",state.customerPageSize);
  }else if(view==="contracts"){
   applyRowLimit($("#contract-list-wrap"),"#contract-rows > tr",state.contractPageSize);
   applyRowLimit($("#contract-mobile-rows"),".contract-mobile-row",state.contractPageSize);
  }
 });
}
document.addEventListener("click",e=>{
 const nav=e.target.closest("[data-view]");if(nav){switchView(nav.dataset.view);return;}
 const memoCell=e.target.closest("[data-open-customer-consultations]");if(memoCell){openCustomer(memoCell.dataset.openCustomerConsultations,"consultations");return;}
 const deleteCustomer=e.target.closest("[data-delete-customer]");if(deleteCustomer){deleteCustomerRecord(deleteCustomer.dataset.deleteCustomer);return;}
 const openContract=e.target.closest("[data-open-contract]");if(openContract&&!e.target.closest("[data-archive-contract],[data-restore-contract]")){openContractEdit(openContract.dataset.openContract);return;}
 const openButton=e.target.closest("[data-open-customer]");if(openButton){openCustomer(openButton.dataset.openCustomer);return;}
 const closeButton=e.target.closest("[data-close]");if(closeButton){close(closeButton.dataset.close);return;}
 const tab=e.target.closest("[data-tab]");if(tab){switchTab(tab.dataset.tab);return;}
 const end=e.target.closest("[data-end-phone]");if(end){endPhone(end.dataset.endPhone);return;}
 const move=e.target.closest("[data-move], [data-delete-field]");if(move){changeCustomField(move);return;}
 const editContract=e.target.closest("[data-edit-contract]");if(editContract){openContractEdit(editContract.dataset.editContract);return;}
 const archive=e.target.closest("[data-archive-contract]");if(archive){archiveContract(archive.dataset.archiveContract);return;}
 const restore=e.target.closest("[data-restore-contract]");if(restore){restoreContract(restore.dataset.restoreContract);return;}
 const restoreCustomer=e.target.closest("[data-restore-customer]");if(restoreCustomer){restoreCustomerRecord(restoreCustomer.dataset.restoreCustomer);return;}
 const rowLimit=e.target.closest("[data-row-limit]");if(rowLimit){const kind=rowLimit.dataset.rowLimit,limit=Number(rowLimit.dataset.limit);if([10,20,50,100].includes(limit)){if(kind==="customer"){state.customerPageSize=limit;localStorage.setItem("gfc2_customer_page_size",String(limit));renderCustomers();}else{state.contractPageSize=limit;localStorage.setItem("gfc2_contract_page_size",String(limit));renderContracts();}const details=$("#"+kind+"-row-limit");if(details)details.open=false;}return;}
 const contractView=e.target.closest("[data-contract-view]");if(contractView){loadContracts(contractView.dataset.contractView==="archived");return;}
 const detail=e.target.closest("[data-detail]");if(detail){openDashboardDetail(detail.dataset.detail);return;}
 const flow=e.target.closest("[data-flow]");if(flow){state.flow=flow.dataset.flow;$$("[data-flow]").forEach(x=>{const active=x===flow;x.classList.toggle("active",active);x.setAttribute("aria-pressed",String(active));});renderCashflow();return;}
});
window.addEventListener("popstate",()=>{const view=location.hash.slice(1)||"dashboard";switchView(view,{history:false});});
$("#save-dashboard-settings").addEventListener("click",saveDashboardSettings);
$("#login-form").addEventListener("submit",submitLogin);
$("#signup-form").addEventListener("submit",submitSignup);
$("#open-signup").addEventListener("click",()=>{close("login-dialog");open("signup-dialog");});
$("#back-to-login").addEventListener("click",()=>{close("signup-dialog");open("login-dialog");});
$("#logout-button").addEventListener("click",logout);
$("#dashboard-detail-body").addEventListener("change",e=>{if(e.target.id==="detail-month-selector")renderDashboardDetail(state.detailType,Number(e.target.value));});
$("#chart-range").addEventListener("change",loadDashboard);
$("#safety-chart-range").addEventListener("change",()=>{const contracts=(state.contracts||[]).map(mapContract);const t=GfcAdvancedEngine.getSafetyThresholds(state.joinDate);renderSafetyChart(contracts,t.safeThreshold,t.cautionThreshold);});
$("#safety-new-premium").addEventListener("input",()=>{const contracts=(state.contracts||[]).map(mapContract);const safety=GfcAdvancedEngine.calculateTrailingSafetySnapshot(contracts,state.joinDate,state.clubTier);updateSafetyRecommendation(safety);});
$("#new-field-form").addEventListener("submit",createCustomField);
$("#field-settings-list").addEventListener("change",e=>{if(e.target.dataset.prop)changeCustomField(e.target);});
