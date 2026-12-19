import {isConfigured} from "./config.js";
import * as auth from "./firebase-service.js?v=1.0.2";
import * as db from "./records.js";
import * as m from "./model.js";
import {icon} from "./icons.js";
import * as contracts from "./contracts.js";
import * as finance from "./finance.js";
import * as late from "./late.js";
import * as pending from "./pending.js";
import * as reports from "./reports.js";
import * as backup from "./backup.js";
import {groupChargeFiles,uniqueFileCount,receiptIds,MAX_RECEIPTS} from "./documents.js";
import {createPdfPreview} from "./pdf-preview.js";

const app=document.querySelector("#app"), dialog=document.querySelector("#dialog"), dialogContent=document.querySelector("#dialog-content"), toast=document.querySelector("#toast");
const nav=[{id:"inicio",label:"Início",icon:"dashboard"},{id:"imoveis",label:"Imóveis",icon:"house"},{id:"inquilinos",label:"Inquilinos",icon:"users"},{id:"financeiro",label:"Financeiro",icon:"wallet"},{id:"configuracoes",label:"Configurações",icon:"settings"}];
const blank=()=>({imoveis:[],inquilinos:[],locacoes:[],contratos:[]});
const state={latePolicy:{...late.ZERO_POLICY},user:null,route:"inicio",detail:null,compact:window.matchMedia("(min-width:901px) and (max-width:1260px)").matches,connecting:isConfigured,authError:false,authNotice:"",loading:false,error:"",ready:false,data:blank(),filter:{imoveis:{query:"",status:"todos"},inquilinos:{query:"",status:"todos"}},generation:0};
let toastTimer,previewUrl=null,pdfPreview=null,modalVersion=0,fileBack=null,sharePayload=null;
let lastAccessCheck=0,accessJob=null;
const ACCESS_INTERVAL=5*60*1000;
const isAccessDenied=e=>["permission-denied","locafacil/access-denied","unauthenticated"].includes(e?.code);
const sessionMatches=(uid,generation)=>state.user?.uid===uid&&state.generation===generation;
function releasePreview(){sharePayload=null;pdfPreview?.destroy();pdfPreview=null;if(previewUrl){URL.revokeObjectURL(previewUrl);previewUrl=null}}
const esc=v=>String(v??"").replace(/[&<>"']/g,s=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[s]));
const fmt=v=>new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"}).format(Number(v||0)/100);
const displayName=()=>state.user?.displayName?.trim()||state.user?.email?.split("@")[0]||"Locador";
// Friendly greeting: use only the registered display name and the device's local time.
function greeting(user=state.user,at=new Date()){
 const hour=at.getHours(),salutation=hour>=5&&hour<12?"Bom dia":hour>=12&&hour<18?"Boa tarde":"Boa noite";
 const firstName=String(user?.displayName||"").trim().split(/\s+/)[0];
 return firstName?salutation+", "+firstName+"!":salutation+"!";
}
let greetingTimer;
function syncGreeting(){
 clearTimeout(greetingTimer);greetingTimer=undefined;
 if(!state.user||state.route!=="inicio"||document.visibilityState==="hidden")return;
 const heading=app.querySelector("#dashboard-greeting");if(!heading)return;
 const text=greeting();if(heading.textContent!==text)heading.textContent=text;
 // Update the heading only; do not reload records or rerender the dashboard.
 greetingTimer=setTimeout(syncGreeting,60000-Date.now()%60000+25);
}

const brand=()=>'<span class="brand-mark"><img src="./logo.svg" alt=""></span><span class="brand-text">LocaFácil</span>';
const find=(kind,id)=>state.data[kind].find(r=>r.id===id);
const statusLabels={disponivel:"Disponível",manutencao:"Em manutenção",alugado:"Alugado",ativa:"Ativa",encerrada:"Encerrada",ativo:"Com locação",inativo:"Sem locação"};
const status=(code)=>`<span class="status ${["alugado","ativa","ativo"].includes(code)?"success":code==="manutencao"?"warning":"neutral"}"><i></i>${statusLabels[code]||"—"}</span>`;
const act=(label,action,ic="",cls="secondary",id="",extra="")=>`<button type="button" class="btn ${cls}" data-action="${action}" ${id?`data-id="${esc(id)}"`:""} ${extra}>${ic?icon(ic,18):""}<span>${label}</span></button>`;
const iconAct=(label,action,ic,id="",cls="")=>`<button type="button" class="icon-btn ${cls}" data-action="${action}" ${id?`data-id="${esc(id)}"`:""} aria-label="${esc(label)}" title="${esc(label)}">${icon(ic,19)}</button>`;
function notify(message,tone="success"){
 clearTimeout(toastTimer);toast.hidden=false;toast.className="toast "+tone;toast.innerHTML=icon(tone==="success"?"check":"info",20)+"<span>"+esc(message)+"</span>";toastTimer=setTimeout(()=>{toast.hidden=true},4500);
}
let pageScrollLock=null;
function lockPageScroll(){
 if(pageScrollLock||!document.documentElement||!document.body)return;
 const root=document.documentElement,body=document.body;
 const y=window.scrollY||0,x=window.scrollX||0;
 pageScrollLock={x,y};
 root.classList.add("modal-open");body.classList.add("modal-open");
}
function unlockPageScroll(){
 if(!pageScrollLock)return;
 const {x,y}=pageScrollLock;pageScrollLock=null;
 document.documentElement.classList.remove("modal-open");document.body.classList.remove("modal-open");
 window.scrollTo(x,y);
}
function closeModal(){if(dialog.open)dialog.close();unlockPageScroll()}
function modal(title,content,wide=false){
 releasePreview();modalVersion++;dialog.classList.toggle("wide-dialog",wide);dialogContent.innerHTML=`<div class="modal-head"><h2 id="dialog-title">${esc(title)}</h2>${iconAct("Fechar","close-modal","close")}</div><div class="modal-body">${content}</div>`;if(!dialog.open){lockPageScroll();try{dialog.showModal()}catch(e){unlockPageScroll();throw e}}else{dialogContent.querySelector("[data-action=close-modal]")?.focus?.({preventScroll:true})}dialog.scrollTop=0;
}
function message(title,body){modal(title,`<p class="muted">${esc(body)}</p><div class="modal-actions">${act("Entendi","close-modal","","primary")}</div>`)}
function field(label,id,type="text",extra="",value="",placeholder="",prefix=""){
 return `<label class="field" for="${id}"><span>${label}</span><div class="input-wrap ${prefix?"prefixed":""}">${prefix?`<span class="input-icon">${icon(prefix,18)}</span>`:""}<input id="${id}" name="${id}" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" ${extra} ${type==="password"?'class="has-eye"':""}>${type==="password"?`<button type="button" class="eye" data-action="toggle-password" data-target="${id}" aria-label="Mostrar senha">${icon("eye",19)}</button>`:""}</div></label>`;
}
function select(label,id,opts,value="",extra=""){
 return `<label class="field" for="${id}"><span>${label}</span><select id="${id}" name="${id}" ${extra}>${opts.map(o=>`<option value="${esc(o.value)}" ${String(value)===String(o.value)?"selected":""}>${esc(o.label)}</option>`).join("")}</select></label>`;
}
function textarea(label,id,value="",max=2000){return `<label class="field" for="${id}"><span>${label}</span><textarea id="${id}" name="${id}" rows="3" maxlength="${max}" placeholder="Opcional">${esc(value)}</textarea></label>`}
const formError=(id)=>`<p class="form-error" id="${id}" role="alert" hidden></p>`;
const formActions=(label="Salvar")=>`<div class="modal-actions">${act("Cancelar","close-modal")}<button type="submit" class="btn primary">${label}</button></div>`;
const hiddenId=id=>`<input type="hidden" name="recordId" value="${esc(id||"")}">`;
function renderLogin(){
 app.innerHTML=`<main class="login-shell"><section class="login-center"><div class="login-symbol"><span class="brand-mark"><img src="./logo.svg" alt=""></span></div><h1>Acesse sua conta</h1>
 <div class="login-card">${!isConfigured?'<p class="setup-note">O acesso está indisponível no momento.</p>':state.authError?'<p class="setup-note danger">Não foi possível conectar. Tente novamente.</p>':state.authNotice?'<p class="setup-note" role="status">'+esc(state.authNotice)+'</p>':""}
 <form id="login-form" class="stack">
 ${field("E-mail","email","email",'required autocomplete="username"',"","Digite seu e-mail","mail")}
 ${field("Senha","password","password",'required autocomplete="current-password"',"","Digite sua senha","lock")}
 
 ${formError("login-error")}
 <button class="btn primary login-submit" type="submit">Entrar</button>
 <button type="button" class="link-btn login-recovery" data-action="reset">Esqueci minha senha</button>
 </form></div></section></main>`;
}
function navButton(n,mobile=false){
 return `<button type="button" class="${mobile?"mobile-nav-btn":"nav-btn"} ${state.route===n.id?"active":""}" data-route="${n.id}" aria-label="${n.label}" title="${n.label}" ${state.route===n.id?'aria-current="page"':""}>${icon(n.icon,21)}<span>${n.label}</span>${!mobile&&state.route===n.id?'<b class="nav-indicator"></b>':""}</button>`;
}
function renderShell(){
 const page=nav.find(n=>n.id===state.route)||nav[0];
 const content=state.route==="configuracoes"?settings():state.loading&&!state.ready?loadingView():state.error&&!state.ready?errorView():state.detail?detailView():state.route==="inicio"?dashboard():state.route==="financeiro"?financePage():recordsPage(state.route);
 app.innerHTML=`<div class="app-shell ${state.compact?"compact":""}">
 <aside class="sidebar"><div class="sidebar-brand">${brand()}</div><nav class="side-nav" aria-label="Menu principal">${nav.slice(0,4).map(n=>navButton(n)).join("")}</nav><div class="sidebar-divider"></div><nav class="side-nav" aria-label="Preferências">${navButton(nav[4])}</nav>
 <div class="sidebar-bottom"><button class="nav-btn logout-btn" type="button" data-action="logout" aria-label="Sair" title="Sair">${icon("logout",21)}<span>Sair</span></button></div></aside>
 <main class="main"><header class="topbar"><div class="topbar-left"><button type="button" class="icon-btn menu-toggle" data-action="collapse" title="${state.compact?"Expandir":"Recolher"} menu" aria-label="${state.compact?"Expandir":"Recolher"} menu" aria-expanded="${!state.compact}">${icon(state.compact?"panelOpen":"panelClose",21)}</button><div class="topbar-brand">${brand()}</div><div class="breadcrumb"><strong>${page.label}</strong></div></div><div class="topbar-actions">${notificationButton()}</div></header>
 <div class="content">${state.error&&state.ready?`<div class="sync-error">${icon("alert",18)}${esc(state.error)} ${act("Tentar novamente","refresh","refresh","secondary small")}</div>`:""}${content}</div></main><nav class="bottom-nav" aria-label="Menu mobile">${nav.map(n=>navButton(n,true)).join("")}</nav></div>`;
}
function pageHead(title,subtitle,actions="",headingId=""){return `<section class="page-head"><div><h1${headingId?' id="'+esc(headingId)+'"':""}>${esc(title)}</h1>${subtitle?`<p>${esc(subtitle)}</p>`:""}</div>${actions?`<div class="page-actions">${actions}</div>`:""}</section>`}
function emptyBlock(ic,title,desc="",actions=""){return `<div class="empty-block">${icon(ic,29)}<strong>${esc(title)}</strong>${desc?`<p>${esc(desc)}</p>`:""}${actions}</div>`}
function loadingView(){return `<div class="panel loading-state"><span class="spinner"></span><div>Carregando registros…</div></div>`}
function errorView(){return `<article class="panel">${emptyBlock("alert","Não foi possível carregar os registros.",state.error,act("Tentar novamente","refresh","refresh","primary"))}</article>`}

const currentLeases=()=>state.data.locacoes.filter(l=>l.status==="ativa");
const tenantLeases=id=>state.data.locacoes.filter(l=>l.tenantId===id).sort((a,b)=>b.startDate.localeCompare(a.startDate));
const propertyLeases=id=>state.data.locacoes.filter(l=>l.propertyId===id).sort((a,b)=>b.startDate.localeCompare(a.startDate));
const currentTenant=l=>find("inquilinos",l.tenantId)?.name||l.tenantName;
const currentProperty=l=>find("imoveis",l.propertyId)?.name||l.propertyName;
function dashboard(){
 const props=state.data.imoveis,active=currentLeases(),entry=monthCache.get(finance.currentMonth()),rows=entry?.rows||[],t=finance.totals(rows,feeOpen),occupied=props.filter(x=>x.activeLeaseId).length;
 return pageHead(greeting(),"",act("Nova locação","new-lease","plus","primary"),"dashboard-greeting")+
 `<div class="home-month"><h2>${esc(finance.monthLabel(finance.currentMonth()))}</h2><button class="link-btn" data-action="home-finance">Ver financeiro ${icon("right",16)}</button></div>${entry?.ready?`<div class="finance-overview"><article><span>A receber</span><strong>${fmt(t.open)}</strong><small>${fmt(t.overdue)} em atraso</small></article><article><span>Recebido</span><strong>${fmt(t.received)}</strong></article><article><span>Imóveis alugados</span><strong>${occupied} <small>de ${props.length}</small></strong></article></div>`:entry?.error?`<div class="sync-error">${esc(entry.error)} ${act("Tentar novamente","refresh","refresh","secondary small")}</div>`:'<div class="loading-state"><span class="spinner"></span>Carregando mês…</div>'}
 <div class="dashboard-grid"><section class="panel"><header class="panel-head"><div><h2>Pendências do mês</h2></div></header>${entry?.ready?'<div class="home-pending-counts">'+homePendingCounts(rows)+'</div>':'<p class="muted">Consulte as pendências na central.</p>'}${act("Ver pendências","open-pending","right","secondary")}</section><section class="panel"><header class="panel-head"><h2>Cadastros</h2></header><div class="quick-list">${act("Imóveis","go-properties","house","secondary")}${act("Inquilinos","go-tenants","users","secondary")}</div><div class="home-counts"><span>${props.length} imóveis · ${state.data.inquilinos.length} inquilinos</span><span>${active.length} locações ativas</span></div></section>${homeNotifications()}</div>`;
}
function filtered(kind){
 const q=m.normalize(state.filter[kind].query),f=state.filter[kind].status;
 return state.data[kind].slice().sort(m.compareName).filter(r=>{
  const code=kind==="imoveis"?m.propertyStatus(r):tenantLeases(r.id).some(l=>l.status==="ativa")?"ativo":"inativo";
  const blob=kind==="imoveis"?[r.name,r.address,r.number,r.district,r.city,r.cep]:[r.name,r.cpf,r.phone,r.altPhone];
  return (f==="todos"||f===code)&&(!q||m.normalize(blob.join(" ")).includes(q)|| (m.digits(q).length>2&&blob.some(v=>m.digits(v).includes(m.digits(q)))));
 });
}
function resultCards(kind){
 const rows=filtered(kind);
 if(!rows.length)return emptyBlock(kind==="imoveis"?"house":"users",state.data[kind].length?"Nenhum resultado encontrado":kind==="imoveis"?"Nenhum imóvel cadastrado":"Nenhum inquilino cadastrado",state.data[kind].length?"Tente outros filtros.":"Comece criando seu primeiro cadastro.",state.data[kind].length?"":act(kind==="imoveis"?"Cadastrar imóvel":"Cadastrar inquilino",kind==="imoveis"?"new-property":"new-tenant","plus","primary"));
 return `<div class="record-grid">${rows.map(r=>kind==="imoveis"?propertyCard(r):tenantCard(r)).join("")}</div>`;
}
function propertyCard(p){
 const l=p.activeLeaseId?find("locacoes",p.activeLeaseId):null;
 return `<button type="button" class="simple-record" data-action="view-property" data-id="${esc(p.id)}"><span class="record-symbol">${icon("house",22)}</span><span class="simple-record-main"><strong>${esc(p.name)}</strong><small>${esc(l?currentTenant(l):m.addressLabel(p))}</small></span><span class="simple-record-side"><strong>${fmt(l?l.rentCents:p.rentCents)}</strong>${status(m.propertyStatus(p))}</span>${icon("right",18)}</button>`;
}
function tenantCard(t){
 const active=tenantLeases(t.id).filter(x=>x.status==="ativa");
 return `<button type="button" class="simple-record" data-action="view-tenant" data-id="${esc(t.id)}"><span class="record-symbol">${icon("user",22)}</span><span class="simple-record-main"><strong>${esc(t.name)}</strong><small>${esc(t.phone?m.phoneMask(t.phone):"")}</small></span><span class="simple-record-side"><strong>${active.length} ${active.length===1?"imóvel":"imóveis"}</strong>${status(active.length?"ativo":"inativo")}</span>${icon("right",18)}</button>`;
}
function recordsPage(kind){
 const property=kind==="imoveis",title=property?"Imóveis":"Inquilinos",f=state.filter[kind],filters=property?[["todos","Todas as situações"],["disponivel","Disponível"],["alugado","Alugado"],["manutencao","Em manutenção"]]:[["todos","Todos"],["ativo","Com locação"],["inativo","Sem locação"]];
 return pageHead(title,"",act(property?"Novo imóvel":"Novo inquilino",property?"new-property":"new-tenant","plus","primary"))+
 `<div class="record-toolbar"><div class="search-wrap">${icon("search",20)}<input id="record-search" aria-label="Pesquisar ${title.toLowerCase()}" type="search" placeholder="Pesquisar..." value="${esc(f.query)}" autocomplete="off"></div><select id="record-filter" aria-label="Filtrar situação">${filters.map(([v,label])=>`<option value="${v}" ${f.status===v?"selected":""}>${label}</option>`).join("")}</select><span id="record-count" class="record-count">${filtered(kind).length} de ${state.data[kind].length}</span></div><div id="record-results">${resultCards(kind)}</div>`;
}
const info=(label,value)=>`<div class="info-item"><span>${label}</span><strong>${esc(value||"—")}</strong></div>`;
function leaseList(leases,preview=false){
 if(!leases.length)return emptyBlock("history","Nenhuma locação registrada.");
 return `<div class="lease-list">${leases.map(l=>`<button type="button" class="lease-row" data-action="view-lease" data-id="${esc(l.id)}"><div class="lease-icon">${icon(l.status==="ativa"?"key":"history",19)}</div><div class="lease-desc"><strong>${esc(l.status==="ativa"?currentProperty(l):l.propertyName)}</strong><small>${esc(l.status==="ativa"?currentTenant(l):l.tenantName)} · ${m.dateLabel(l.startDate)}${l.endDate?" — "+m.dateLabel(l.endDate):""}</small></div><div class="lease-money"><strong>${fmt(l.rentCents)}</strong><small>Dia ${l.dueDay}</small></div>${status(l.status)}${icon("right",18)}</button>`).join("")}</div>`;
}
let detailTab="financeiro";
function detailView(){
 const {kind,id}=state.detail,p=kind==="imoveis",r=find(kind,id);
 if(!r)return emptyBlock("info","Registro não encontrado.","",act("Voltar","back-list","left","primary"));
 const leases=p?propertyLeases(id):tenantLeases(id),active=leases.filter(l=>l.status==="ativa"),closed=leases.filter(l=>l.status==="encerrada"),canLease=!p||m.propertyStatus(r)==="disponivel";
 const financeTab=detailTab==="financeiro";
 const tabs=[["financeiro","Financeiro"],["locacoes","Locações"],["dados","Cadastro"]];
 return `<div class="detail-back">${act("Voltar","back-list","left","text-button")}</div>${pageHead(r.name,p?m.addressLabel(r):r.phone?m.phoneMask(r.phone):"",canLease?act("Nova locação",p?"new-lease-property":"new-lease-tenant","plus","primary",id):"")}
 <div class="profile-tabs" role="group" aria-label="Seções">${tabs.map(([v,label])=>`<button class="${detailTab===v?"active":""}" type="button" data-action="profile-tab" data-id="${v}" aria-pressed="${detailTab===v}">${label}</button>`).join("")}</div>
 ${financeTab?financeSection(p?"":id,p?id:""):detailTab==="locacoes"?`<section class="panel"><header class="panel-head"><h2>Locações ativas</h2></header>${leaseList(active)}</section>${closed.length?`<section class="panel history-panel"><header class="panel-head"><h2>Locações anteriores</h2></header>${leaseList(closed)}</section>`:""}`:`<section class="panel"><header class="panel-head"><h2>${p?"Dados do imóvel":"Dados pessoais"}</h2>${act("Editar",p?"edit-property":"edit-tenant","edit","secondary small",id)}</header><div class="info-grid">${p?info("Endereço",m.addressLabel(r))+info("Complemento",r.complement)+info("Cidade / UF",[r.city,r.uf].filter(Boolean).join(" / "))+info("CEP",m.cepMask(r.cep))+info("Aluguel padrão",fmt(r.rentCents)):info("CPF",m.cpfMask(r.cpf))+info("Telefone / WhatsApp",m.phoneMask(r.phone))+info("Telefone alternativo",m.phoneMask(r.altPhone))}</div>${r.notes?`<div class="notes"><span>Observações</span><p>${esc(r.notes)}</p></div>`:""}</section>`}
 ${financeTab&&!p?`<div class="profile-docs">${act("Documentos do inquilino","tenant-files","paperclip","secondary small",id)}</div>`:""}`;
}
function showProperty(id=""){
 const p=id?find("imoveis",id):null;if(id&&!p)return;
 modal(p?"Editar imóvel":"Novo imóvel",`<form id="property-form" class="stack">${hiddenId(id)}
 ${field("Nome do imóvel *","name","text",'required maxlength="100"',p?.name,"Ex.: Casa dos Fundos")}
 <div class="form-grid">${field("CEP","cep","text",'inputmode="numeric" maxlength="9" data-mask="cep"',m.cepMask(p?.cep),"00000-000")}<div class="cep-action">${act("Buscar CEP","lookup-cep","search","secondary")}</div></div><small id="cep-status" class="cep-status" role="status" aria-live="polite"></small>
 ${field("Logradouro *","address","text",'required maxlength="300"',p?.address,"Rua ou avenida")}
 <div class="form-grid">${field("Número","number","text",'inputmode="numeric" maxlength="10" data-mask="numeric"',p?.number,"Ex.: 120")}${field("Complemento","complement","text",'maxlength="100"',p?.complement)}</div>
 ${field("Bairro","district","text",'maxlength="100"',p?.district)}
 <div class="form-grid">${field("Cidade","city","text",'maxlength="100" data-mask="letters"',p?.city)}${select("UF","uf",[{value:"",label:"Selecione"},...["AC","AL","AP","AM","BA","CE","DF","ES","GO","MA","MT","MS","MG","PA","PB","PR","PE","PI","RJ","RN","RS","RO","RR","SC","SP","SE","TO"].map(x=>({value:x,label:x}))],p?.uf||"")}</div>
 ${field("Aluguel padrão (R$)","rentCents","text",'inputmode="numeric" maxlength="20" data-mask="money"',m.moneyInput(p?.rentCents))}
 ${p?.activeLeaseId?`<input type="hidden" name="status" value="disponivel"><div class="field"><span>Situação</span>${status("alugado")}</div>`:select("Situação","status",[{value:"disponivel",label:"Disponível"},{value:"manutencao",label:"Em manutenção"}],p?.status||"disponivel")}
 ${textarea("Observações","notes",p?.notes)}${formError("record-error")}${formActions(p?"Salvar alterações":"Cadastrar imóvel")}</form>`);
}
let pendingDraft=null;
function availableProperties(){return state.data.imoveis.filter(p=>m.propertyStatus(p)==="disponivel").sort(m.compareName)}
function leaseFields(propertyId="",data={}){
 const p=find("imoveis",propertyId);
 return select("Imóvel *","propertyId",[{value:"",label:"Selecione um imóvel"},...availableProperties().map(x=>({value:x.id,label:x.name}))],propertyId,'required')+
 `<div class="form-grid">${field("Data de entrada *","startDate","date",`required max="${m.today()}"`,data.startDate||m.today())}${numField("Vencimento (dia) *","dueDay",data.dueDay||10,1,31)}</div>`+
 cashField("Aluguel mensal (R$) *","rentCents",data.rentCents??p?.rentCents??0);
}
function showTenant(id="",propertyId="",draft=null){
 const t=id?find("inquilinos",id):draft?.tenant;if(id&&!t)return;
 if(!id&&!state.ready){message("Registros indisponíveis","Aguarde o carregamento dos registros.");return}
 if(!id&&!availableProperties().length){modal("Novo inquilino",`<p class="muted">Cadastre um imóvel disponível para iniciar a locação e o contrato.</p><div class="modal-actions">${act("Cadastrar imóvel","new-property","house","primary")}</div>`);return}

 modal(id?"Editar inquilino":"Novo inquilino · 1 de 2",`<form id="tenant-form" class="stack">${hiddenId(id)}
 ${field("Nome completo *","name","text",'required maxlength="100" data-mask="letters"',t?.name)}
 ${field("CPF","cpf","text",'inputmode="numeric" maxlength="14" data-mask="cpf"',m.cpfMask(t?.cpf),"000.000.000-00")}
 ${field("Telefone / WhatsApp","phone","tel",'maxlength="15" data-mask="phone"',m.phoneMask(t?.phone),"(00) 00000-0000")}
 ${field("Telefone alternativo","altPhone","tel",'maxlength="15" data-mask="phone"',m.phoneMask(t?.altPhone))}
 ${textarea("Observações","notes",t?.notes)}${!id?`<h3 class="form-subtitle">Dados da locação</h3>${leaseFields(propertyId,draft?.lease)}`:""}${formError("record-error")}${formActions(id?"Salvar alterações":"Continuar para contrato")}</form>`);
}
function showLease({id="",propertyId="",tenantId="",draft=null}={}){
 if(!state.ready){message("Registros indisponíveis","Aguarde o carregamento dos registros.");return}
 const l=id?find("locacoes",id):null;
 if(id&&(!l||l.status!=="ativa"))return;
 if(l&&contractOf(l.id)){showContract(l.id);return}
 const properties=state.data.imoveis.filter(p=>m.propertyStatus(p)==="disponivel").sort(m.compareName),tenants=state.data.inquilinos.slice().sort(m.compareName);
 if(!l&&properties.length&&!tenants.length){showTenant("",propertyId);return}
 if(!l&&!properties.length){modal("Nova locação",`<p class="muted">Para vincular uma locação, é necessário ter pelo menos um imóvel disponível e um inquilino cadastrado.</p><div class="modal-actions">${!properties.length?act("Cadastrar imóvel","new-property","house","primary"):""}${!tenants.length?act("Cadastrar inquilino","new-tenant","users","primary"):""}</div>`);return}
 const p=propertyId?find("imoveis",propertyId):null;
 modal(l?"Editar locação":"Nova locação",`<form id="lease-form" class="stack">${hiddenId(id)}
 ${l?`<div class="info-grid">${info("Imóvel",currentProperty(l))}${info("Inquilino",currentTenant(l))}</div>`:select("Imóvel *","propertyId",[{value:"",label:"Selecione um imóvel"},...properties.map(x=>({value:x.id,label:x.name}))],propertyId,'required')+select("Inquilino *","tenantId",[{value:"",label:"Selecione um inquilino"},...tenants.map(x=>({value:x.id,label:x.name}))],tenantId,'required')}
 <div class="form-grid">${field("Data de entrada *","startDate","date",`required max="${m.today()}"`,l?.startDate||draft?.startDate||m.today())}${field("Vencimento (dia) *","dueDay","text",'required inputmode="numeric" maxlength="2" data-mask="numeric"',l?.dueDay||draft?.dueDay||10)}</div>
 ${field("Aluguel mensal (R$) *","rentCents","text",'required inputmode="numeric" maxlength="20" data-mask="money"',m.moneyInput(l?.rentCents??draft?.rentCents??p?.rentCents??0))}
 ${textarea("Observações","notes",l?.notes??draft?.notes)}${formError("record-error")}${formActions(l?"Salvar alterações":"Continuar para contrato")}</form>`);
}
function showLeaseDetail(id){
 const l=find("locacoes",id);if(!l)return;const c=contractOf(id);
 modal("Detalhes da locação",`<div class="lease-detail-header">${status(l.status)}<strong>${fmt(l.rentCents)}<small> / mês</small></strong></div><div class="info-grid">${info("Imóvel",l.status==="ativa"?currentProperty(l):l.propertyName)}${info("Inquilino",l.status==="ativa"?currentTenant(l):l.tenantName)}${info("Data de entrada",m.dateLabel(l.startDate))}${info("Vencimento","Dia "+l.dueDay)}${l.endDate?info("Data de saída",m.dateLabel(l.endDate)):""}</div>
 ${l.notes?`<div class="notes"><span>Observações</span><p>${esc(l.notes)}</p></div>`:""}${l.endReason?`<div class="notes"><span>Motivo do encerramento</span><p>${esc(l.endReason)}</p></div>`:""}
 ${c?`<div class="contract-link">${icon("key",20)}<div><strong>Contrato</strong><small>Término: ${m.dateLabel(c.endDate)}</small></div>${act("Consultar","view-contract","right","secondary",id)}</div>`:l.status==="ativa"?act("Configurar contrato","new-contract","plus","primary",id):""}
 <div class="modal-actions">${l.status==="ativa"?act("Encerrar","end-lease","logout","danger-button",id)+(!c?act("Editar locação","edit-lease","edit","secondary",id):""):act("Fechar","close-modal","","primary")}</div>`);
}
function showEndLease(id){
 const l=find("locacoes",id);if(!l||l.status!=="ativa")return;
 modal("Encerrar locação",`<p class="muted">O imóvel <strong>${esc(currentProperty(l))}</strong> ficará disponível. O histórico de ${esc(currentTenant(l))} será preservado.</p><form id="end-lease-form" class="stack">${hiddenId(id)}${field("Data de saída *","endDate","date",`required min="${esc(l.startDate)}" max="${m.today()}"`,m.today())}${textarea("Motivo / observações","endReason","",1000)}${formError("record-error")}<div class="modal-actions">${act("Cancelar","close-modal")}<button class="btn danger-button" type="submit">Encerrar locação</button></div></form>`);
}
function lateSettingsPanel(){
 const p=state.latePolicy||late.ZERO_POLICY;
 return `<article class="panel settings-panel late-settings-panel"><header class="panel-head"><div><h2>Encargos por atraso</h2><p>Regra geral para aluguéis com atraso. O contrato pode ter condições próprias.</p></div><span class="panel-icon">${icon("calendar")}</span></header>
 <form id="late-settings-form" class="stack">
 ${select("Tipo de encargo","lateDefaultType",optionList({sem:"Desativado",fixo:"Valor fixo por dia",percentual:"Percentual por dia",percentual_mensal:"Percentual mensal"}),p.type)}
 <div id="late-default-fixed" ${p.type==="fixo"?"":"hidden"}>${cashField("Valor por dia (R$)","lateDefaultDaily",p.dailyCents)}</div>
 <div id="late-default-percent" ${["percentual","percentual_mensal"].includes(p.type)?"":"hidden"}>${field(p.type==="percentual_mensal"?"Percentual mensal (%)":"Percentual diário (%)","lateDefaultPercent","text",'inputmode="numeric" maxlength="7" data-mask="percent"',m.moneyInput(p.percentBp))}<small id="late-default-month-hint" class="muted" ${p.type==="percentual_mensal"?"":"hidden"}>Proporcional aos dias de atraso (mês de 30 dias).</small></div>
 <div id="late-default-options" class="form-grid" ${p.type==="sem"?"hidden":""}>${cashField("Multa única (R$)","lateDefaultFine",p.fineCents)}${numField("Dias de tolerância","lateDefaultTolerance",p.toleranceDays,0,365)}</div>
 ${formError("late-settings-error")}<div class="modal-actions"><button type="submit" class="btn primary" ${state.ready?"":"disabled"}>Salvar configurações</button></div></form></article>`;
}
function toggleLateDefaults(){
 const type=document.getElementById("lateDefaultType")?.value;
 for(const [id,visible] of [["late-default-fixed",type==="fixo"],["late-default-percent",["percentual","percentual_mensal"].includes(type)],["late-default-month-hint",type==="percentual_mensal"],["late-default-options",type!=="sem"]]){const el=document.getElementById(id);if(el)el.hidden=!visible}
 const label=document.querySelector('label[for="lateDefaultPercent"] > span');if(label)label.textContent=type==="percentual_mensal"?"Percentual mensal (%)":"Percentual diário (%)";
}

function settings(){
 return `${pageHead("Configurações","",act("Atualizar dados","refresh","refresh","secondary small"))}<div class="settings-grid"><article class="panel settings-panel"><header class="panel-head"><div><h2>Minha conta</h2><p>Dados de acesso ao sistema.</p></div><span class="panel-icon">${icon("user")}</span></header><form id="profile-form" class="stack">${field("Nome de exibição","displayName","text",'required maxlength="80" data-mask="letters"',displayName())}${field("E-mail","profileEmail","email","readonly",state.user?.email||"")}${formError("profile-error")}<div class="modal-actions"><button class="btn primary" type="submit">Salvar alterações</button></div></form></article><article class="panel settings-panel"><header class="panel-head"><div><h2>Segurança</h2></div><span class="panel-icon">${icon("shield")}</span></header><div class="setting-line"><div><strong>Alterar senha</strong><p></p></div>${act("Alterar","change-password","lock")}</div><div class="setting-line"><div><strong>Sessão</strong><p>Encerrada após 7 dias sem uso neste navegador.</p></div></div><div class="setting-line mobile-logout"><div><strong>Encerrar sessão</strong></div>${act("Sair","logout","logout")}</div></article>${lateSettingsPanel()}${backupSettingsPanel()}</div>`;
}
function render(){
 if(state.connecting)return;
 const focused=document.activeElement,id=focused?.id,keep=!!id&&!dialog.open&&app.contains?.(focused);
 app.inert=false;app.setAttribute("aria-busy","false");if(state.user)renderShell();else renderLogin();
 syncGreeting();
 if(keep){const next=document.getElementById(id);if(next&&!next.disabled)next.focus?.({preventScroll:true})}
}
function route(id,mode="movimentos"){if(!state.user||!nav.some(n=>n.id===id))return;financeMode=mode;state.route=id;state.detail=null;financeTenant="";financeProperty="";financeStatus="todos";selectedCharges.clear();if(dialog.open)closeModal();render();window.scrollTo(0,0);loadVisibleFinance()}
function detail(kind,id){if(!find(kind,id))return;financeMode="movimentos";state.route=kind;state.detail={kind,id};detailTab="financeiro";financeStatus="todos";financeProperty=kind==="imoveis"?id:"";selectedCharges.clear();if(dialog.open)closeModal();render();window.scrollTo(0,0);loadVisibleFinance()}
async function refresh(){
 if(!state.user||state.loading)return;
 const uid=state.user.uid,token=state.generation;state.loading=true;state.error="";render();
 try{const [data,policy]=await Promise.all([db.loadRecords(uid),db.loadLateSettings(uid)]);if(state.generation!==token||state.user?.uid!==uid)return;state.data=data;state.latePolicy=policy;state.ready=true;lastAccessCheck=Date.now();invalidateFinance();ensureCurrentFinance();}
 catch(e){if(!sessionMatches(uid,token))return;if(isAccessDenied(e)){blockAccount(e);return}state.error=db.dataError(e)}
 finally{if(sessionMatches(uid,token)){state.loading=false;render()}}
}
function patchData(patch){
 for(const [kind,r] of Object.entries(patch)){const index=state.data[kind].findIndex(x=>x.id===r.id);if(index<0)state.data[kind].push(r);else state.data[kind][index]={...state.data[kind][index],...r}}
}
function showReset(){modal("Recuperar senha",`<form id="reset-form" class="stack">${field("E-mail","resetEmail","email",'required autocomplete="email"',document.querySelector("#email")?.value||"","","mail")}${formError("reset-error")}${formActions("Enviar link")}</form>`)}
function showPassword(){modal("Alterar senha",`<p class="muted">Após alterar, entre novamente com a nova senha.</p><form id="password-form" class="stack">${field("Senha atual","currentPassword","password",'required autocomplete="current-password"')}${field("Nova senha","newPassword","password",'required minlength="12" autocomplete="new-password"',"","No mínimo 12 caracteres")}${field("Confirme a nova senha","confirmPassword","password",'required minlength="12" autocomplete="new-password"')}${formError("password-error")}${formActions("Alterar senha")}</form>`)}
function contractOf(id){return find("contratos",id)}
function contractNoticeCount(){return contracts.alerts(state.data).length+currentLeases().filter(l=>!contractOf(l.id)).length}
function notificationButton(){
 const n=notificationItems().length;
 return `<button type="button" class="icon-btn top-icon notification-control" data-action="notifications" title="Notificações" aria-label="Notificações${n?' ('+n+')':''}">${icon("bell",21)}${n?'<span class="notification-count" aria-hidden="true">'+(n>99?"99+":n)+'</span>':""}</button>`;
}
function notificationItems(){
 const rows=monthCache.get(finance.currentMonth())?.rows||[];
 const financial=pending.pendingItems(rows,state.data.locacoes,{},m.today()).filter(x=>x.status.code!=="futuras").map(({row,lease,status})=>({
  action:"pending-open",id:lease.id,month:row.competencia,charge:row.id,label:row.label+" · "+(status.code==="semvalor"?"Informar valor":status.label),
  context:currentTenant(lease)+" · "+currentProperty(lease),date:row.dueDate,tone:status.tone,icon:status.code==="semvalor"?"edit":"wallet",
  priority:status.code==="atraso"?0:status.code==="proximas"?1:3
 }));
 const notices=contracts.alerts(state.data).map(a=>{const l=find("locacoes",a.leaseId);return {
  action:"view-contract",id:a.leaseId,label:a.label,context:l?currentTenant(l)+" · "+currentProperty(l):a.tenant+" · "+a.property,date:a.date,
  tone:a.days<0?"danger":"warning",icon:"calendar",priority:a.days<0?0:2
 }});
 const setup=currentLeases().filter(l=>!contractOf(l.id)).map(l=>({action:"new-contract",id:l.id,label:"Configure o contrato",context:currentTenant(l)+" · "+currentProperty(l),tone:"warning",icon:"calendar",priority:2}));
 return [...financial,...notices,...setup].sort((a,b)=>a.priority-b.priority||String(a.date||"").localeCompare(String(b.date||"")));
}
function notificationList(items){
 return items.length?`<div class="alert-list notification-list">${items.map(a=>`<button type="button" class="alert-row" data-action="${a.action}" data-id="${esc(a.id)}" ${a.month?`data-month="${esc(a.month)}" data-charge="${esc(a.charge)}"`:""}><span class="alert-icon ${a.tone}">${icon(a.icon,19)}</span><span class="alert-main"><strong>${esc(a.label)}</strong><small>${esc(a.context)}${a.date?" · "+m.dateLabel(a.date):""}</small></span>${icon("right",18)}</button>`).join("")}</div>`:"";
}
function notificationContent(limit=Infinity){
 const items=notificationItems(),entry=monthCache.get(finance.currentMonth());
 return notificationList(items.slice(0,limit))+(entry?.error?`<p class="muted">Não foi possível atualizar os avisos financeiros.</p>`:!state.ready&&state.error?'<p class="muted">Não foi possível carregar os registros.</p>':!entry?.ready||entry?.loading?'<p class="muted">Carregando os avisos do mês…</p>':items.length?"":emptyBlock("bell","Nenhuma notificação no momento."));
}
function homeNotifications(){
 const n=notificationItems().length;
 return `<section class="panel home-notifications"><header class="panel-head"><h2>Notificações${n?' <span class="home-notification-count">'+n+'</span>':''}</h2>${act("Ver todas","notifications","bell","secondary small")}</header>${notificationContent(3)}</section>`;
}
async function showNotifications(){
 modal("Notificações",`<div class="stack"><p class="muted">Avisos do mês atual e dos contratos.</p>${notificationContent()}<div class="modal-actions">${act("Ver todas as pendências","open-pending","right","secondary")}</div></div>`);
 const month=finance.currentMonth(),entry=monthCache.get(month),v=modalVersion;
 if(state.ready&&(!entry?.ready||entry?.loading)){
  await loadMonth(month,true);
  if(dialog.open&&v===modalVersion)modal("Notificações",`<div class="stack"><p class="muted">Avisos do mês atual e dos contratos.</p>${notificationContent()}<div class="modal-actions">${act("Ver todas as pendências","open-pending","right","secondary")}</div></div>`);
 }
}
function alertList(limit=Infinity){
 const alerts=contracts.alerts(state.data).map(a=>{const l=find("locacoes",a.leaseId);return l?{...a,tenant:currentTenant(l),property:currentProperty(l)}:a});
 const pending=currentLeases().filter(l=>!contractOf(l.id)).map(l=>({leaseId:l.id,label:"Configure o contrato",property:currentProperty(l),tenant:currentTenant(l),kind:"configurar",days:0}));
 const items=[...alerts,...pending].slice(0,limit);
 return items.length?`<div class="alert-list">${items.map(a=>`<button type="button" class="alert-row" data-action="${a.kind==="configurar"?"new-contract":"view-contract"}" data-id="${esc(a.leaseId)}"><span class="alert-icon ${a.days<0?"danger":"warning"}">${icon(a.kind==="reajuste"?"wallet":"calendar",20)}</span><span class="alert-main"><strong>${esc(a.label)}</strong><small>${esc(a.tenant)} · ${esc(a.property)}</small>${a.date?`<small>${m.dateLabel(a.date)}</small>`:""}</span>${icon("right",18)}</button>`).join("")}</div>`:emptyBlock("check","Nenhum aviso de contrato.");
}
const optionList=obj=>Object.entries(obj).map(([value,label])=>({value,label}));
const cashField=(label,id,value=0)=>field(label,id,"text",'required inputmode="numeric" maxlength="20" data-mask="money"',m.moneyInput(value));
const numField=(label,id,value,min=0,max=365)=>field(label,id,"text",`required inputmode="numeric" maxlength="${String(max).length}" data-mask="numeric" pattern="[0-9]+"`,value);
const pctLabel=v=>(Number(v||0)/100).toFixed(2).replace(".",",")+"%";
const durationLabel=v=>[Math.floor(v/12)?Math.floor(v/12)+" "+(Math.floor(v/12)===1?"ano":"anos"):"",v%12?v%12+" "+(v%12===1?"mês":"meses"):""].filter(Boolean).join(" e ");
function contractSummary(c,history=false){
 const st=contracts.contractState(c);
 return `<div class="contract-summary"><div class="lease-detail-header"><span class="status ${st.tone}"><i></i>${st.label}</span><strong>${fmt(c.rentCents)}<small> / mês</small></strong></div>
 <div class="info-grid">${info("Assinatura",m.dateLabel(c.signedDate))}${info("Início do contrato",m.dateLabel(c.termStart))}${info("Prazo",durationLabel(c.durationMonths))}${info("Término previsto",m.dateLabel(c.endDate))}${info("Aluguel inicial",fmt(c.initialRentCents))}${info("Vencimento","Dia "+c.dueDay)}${info("Reajuste",contracts.adjustmentLabels[c.adjustmentKind])}${info("Próximo reajuste",m.dateLabel(c.nextAdjustmentDate))}${info("Caução",c.depositCents?fmt(c.depositCents)+" · "+contracts.depositLabels[c.depositStatus]:"Não há")}</div>
 ${c.adjustmentTerms?`<div class="notes"><span>Condições de reajuste</span><p>${esc(c.adjustmentTerms)}</p></div>`:""}
 ${c.depositNotes?`<div class="notes"><span>Observações da caução</span><p>${esc(c.depositNotes)}</p></div>`:""}
 <div class="contract-subsection"><h3>Responsabilidade pelas despesas</h3><div class="info-grid">${info("Água",contracts.responsibilityLabels[c.water])}${info("Energia",contracts.responsibilityLabels[c.energy])}${info("IPTU",contracts.responsibilityLabels[c.iptu])}${info("Internet",contracts.internetLabels[c.internet]+(c.internet==="compartilhada"?" · "+fmt(c.internetCents):""))}</div>
 ${c.otherExpenses.length?`<div class="expense-list">${c.otherExpenses.map(x=>`<div><span>${esc(x.name)} · ${contracts.responsibilityLabels[x.payer]}</span><strong>${x.kind==="recorrente"?fmt(x.cents)+"/mês":"Valor variável por mês"}</strong></div>`).join("")}</div>`:""}</div>
 <div class="contract-subsection"><h3>Condições de atraso</h3><div class="info-grid">${info("Encargos",({padrao:"Regra geral",sem:"Sem encargos",fixo:fmt(c.lateDailyCents)+" por dia",percentual:pctLabel(c.latePercentBp)+" ao dia",percentual_mensal:pctLabel(c.latePercentBp)+" ao mês"})[c.lateType])}${["fixo","percentual","percentual_mensal"].includes(c.lateType)?info("Multa única",fmt(c.lateFineCents))+info("Tolerância",c.lateToleranceDays+" dias"):""}</div>${c.lateNotes?`<p class="muted contract-note">${esc(c.lateNotes)}</p>`:""}</div></div>`;
}
function showContract(id){
 const l=find("locacoes",id),c=contractOf(id);if(!l)return;
 if(!c){if(l.status==="ativa")showContractEditor(id,"cadastro");else message("Contrato","O contrato desta locação não foi configurado.");return}
 modal("Contrato",`<div class="lease-context"><strong>${esc(currentProperty(l))}</strong><small>${esc(currentTenant(l))}</small></div>${contractSummary(c)}<div class="contract-actions">
 ${l.status==="ativa"?act("Editar contrato","edit-contract","edit","primary",id):""}
 ${act("Arquivos","contract-files","paperclip","secondary",id)}${act("Ver locação","view-lease","left","secondary",id)}</div><details class="optional-fields"><summary>Mais opções ${icon("down",15)}</summary><div class="detail-options">${l.status==="ativa"?act("Renovar","renew-contract","calendar","secondary",id)+act("Reajustar","adjust-contract","wallet","secondary",id)+act("Registrar aditivo","addendum-contract","plus","secondary",id):""}${act("Histórico","contract-history","history","secondary",id)}</div></details>`,true);
}
function extraRow(i,x){
 const active=!!x;
 return `<div class="extra-row" data-extra-row="${i}" ${active?"":"hidden"}><div class="extra-head"><strong>Despesa ${i+1}</strong>${iconAct("Remover despesa","remove-extra","close",String(i))}</div>
 ${field("Nome","extraName"+i,"text",'maxlength="100"',x?.name,"Ex.: Condomínio")}
 <div class="form-grid">${select("Tipo","extraKind"+i,[{value:"manual",label:"Valor variável por mês"},{value:"recorrente",label:"Valor fixo (mensal)"}],x?.kind||"manual")}
 ${select("Responsável","extraPayer"+i,[{value:"locatario",label:"Inquilino"},{value:"locador",label:"Locador"}],x?.payer||"locatario")}</div>
 <div data-extra-value>${cashField("Valor mensal (R$)","extraCents"+i,x?.cents)}</div></div>`;
}
function showContractEditor(id,mode="edicao"){
 const lease=id==="draft"?pendingDraft?.lease:find("locacoes",id),old=contractOf(id);if(!lease||lease.status!=="ativa"){message("Locação encerrada","Não é possível alterar um contrato encerrado.");return}
 if(!old)mode="cadastro";else if(mode==="cadastro")mode="edicao";
 const c=old||contracts.defaults(lease);
 const hd=`<input type="hidden" name="recordId" value="${esc(id)}"><input type="hidden" name="contractMode" value="${mode}"><input type="hidden" name="expectedVersion" value="${c.version||0}">`;
 const context=`<div class="lease-context"><strong>${esc(currentProperty(lease))}</strong><small>${esc(currentTenant(lease))}</small></div>`;
 const wrap=(body,label)=>`${context}<form id="contract-form" class="stack">${hd}${body}${formError("record-error")}${id==="draft"?`<div class="modal-actions">${act("Voltar","draft-back","left")}<button type="submit" class="btn primary">${label}</button></div>`:formActions(label)}</form>`;
 if(mode==="reajuste"){
  modal("Registrar reajuste",wrap(`<div class="info-grid">${info("Aluguel atual",fmt(c.rentCents))}</div>${cashField("Novo aluguel (R$) *","newRent",c.rentCents)}
 ${field("Vigência *","effectiveDate","date",`required min="${esc(lease.startDate)}" max="${m.today()}"`,m.today())}
 ${field("Próximo reajuste previsto","nextAdjustmentDate","date","",c.nextAdjustmentDate)}${textarea("Observações","eventNote","",1000)}`, "Confirmar reajuste"));return;
 }
 if(mode==="aditivo"){modal("Registrar aditivo",wrap(`${field("Data do aditivo *","eventDate","date",`required max="${m.today()}"`,m.today())}${textarea("Descrição do aditivo *","eventNote","",1000)}`,"Registrar aditivo"));return}
 const start=mode==="renovacao"?c.endDate:c.termStart;
 const signed=mode==="renovacao"?m.today():c.signedDate;
 const body=`<details class="contract-section" open><summary>Dados do contrato</summary><div class="section-fields">
 <div class="form-grid">${field("Assinatura *","signedDate","date",`required max="${m.today()}"`,signed)}
 ${field("Início *","termStart","date",`required min="${esc(mode==="renovacao"?c.endDate:lease.startDate)}"`,start)}</div>
 <div class="form-grid">${numField("Prazo (anos)","years",Math.floor(c.durationMonths/12),0,50)}${numField("Prazo (meses)","months",c.durationMonths%12,0,11)}</div>
 <div class="calculated-term"><span>Término previsto</span><strong id="term-end">${m.dateLabel(m.dateAddMonths(start,c.durationMonths))}</strong></div>
 <div class="form-grid">${field("Aluguel atual (R$)","rent-preview","text","readonly",m.moneyInput(c.rentCents))}${numField("Vencimento (dia) *","dueDay",c.dueDay,1,31)}</div>
 </div></details>
 <details class="contract-section"><summary>Reajuste e caução</summary><div class="section-fields">
 ${select("Índice ou condição de reajuste","adjustmentKind",optionList(contracts.adjustmentLabels),c.adjustmentKind)}
 ${field("Próximo reajuste previsto","nextAdjustmentDate","date","",c.nextAdjustmentDate)}
 ${textarea("Condições de reajuste","adjustmentTerms",c.adjustmentTerms,1000)}
 ${select("Caução","depositStatus",optionList(contracts.depositLabels),c.depositStatus)}
 <div id="deposit-fields" class="section-fields">${cashField("Valor da caução (R$)","depositCents",c.depositCents)}${textarea("Observações da caução","depositNotes",c.depositNotes,1000)}</div></div></details>
 <details class="contract-section"><summary>Despesas e internet</summary><div class="section-fields">
 <div class="form-grid">${select("Água","water",optionList(contracts.responsibilityLabels),c.water)}${select("Energia","energy",optionList(contracts.responsibilityLabels),c.energy)}</div>
 ${select("IPTU","iptu",optionList(contracts.responsibilityLabels),c.iptu)}
 ${select("Internet","internet",optionList(contracts.internetLabels),c.internet)}
 <div id="internet-fields">${cashField("Internet mensal (R$)","internetCents",c.internetCents)}</div>
 <div class="extras-heading"><strong>Outras despesas</strong>${act("Adicionar","add-extra","plus","secondary small")}</div><div id="extras-list">${Array.from({length:6},(_,i)=>extraRow(i,c.otherExpenses[i])).join("")}</div></div></details>
 <details class="contract-section"><summary>Condições de atraso</summary><div class="section-fields">
 ${select("Encargos","lateType",[{value:"padrao",label:"Regra geral do locador"},{value:"sem",label:"Sem encargos"},{value:"fixo",label:"Valor diário fixo"},{value:"percentual",label:"Percentual diário"},{value:"percentual_mensal",label:"Percentual mensal"}],c.lateType)}
 <div id="late-fixed">${cashField("Valor por dia de atraso (R$)","lateDailyCents",c.lateDailyCents)}</div>
 <div id="late-percent">${field(c.lateType==="percentual_mensal"?"Percentual mensal (%)":"Percentual diário (%)","latePercentBp","text",'inputmode="numeric" maxlength="7" data-mask="percent"',(c.latePercentBp/100).toFixed(2).replace(".",","))}<small id="late-month-hint" class="muted" ${c.lateType==="percentual_mensal"?"":"hidden"}>Proporcional aos dias de atraso (mês de 30 dias).</small></div>
 <div id="late-options" class="section-fields">${cashField("Multa única (R$)","lateFineCents",c.lateFineCents)}${numField("Dias de tolerância","lateToleranceDays",c.lateToleranceDays,0,365)}</div>
 ${textarea("Observações sobre encargos","lateNotes",c.lateNotes,1000)}</div></details>
 ${textarea(mode==="renovacao"?"Observações da renovação":"Observações desta alteração","eventNote","",1000)}`;
 modal(id==="draft"?"Contrato · 2 de 2":mode==="cadastro"?"Configurar contrato":mode==="renovacao"?"Renovar contrato":"Editar contrato",wrap(body,id==="draft"?(pendingDraft.tenant?"Cadastrar inquilino e contrato":"Salvar locação e contrato"):mode==="cadastro"?"Salvar contrato":mode==="renovacao"?"Confirmar renovação":"Salvar alterações"),true);
 toggleContractFields();document.querySelectorAll("[data-extra-row]").forEach(toggleExtra);updateTermEnd();
}
function updateTermEnd(){
 const form=document.querySelector("#contract-form"),out=document.querySelector("#term-end");if(!form||!out)return;
 const date=form.elements.termStart?.value,years=Number(form.elements.years?.value),months=Number(form.elements.months?.value);
 try{out.textContent=years>=0&&years<=50&&months>=0&&months<=11?m.dateLabel(m.dateAddMonths(date,years*12+months)):"—"}catch{out.textContent="—"}
}
function toggleContractFields(){
 const f=document.querySelector("#contract-form");if(!f||!f.elements.internet)return;
 const toggle=(id,show)=>{const el=document.getElementById(id);if(el)el.hidden=!show};
 toggle("internet-fields",f.elements.internet.value==="compartilhada");
 toggle("deposit-fields",f.elements.depositStatus.value!=="nao_se_aplica");
 const type=f.elements.lateType.value;toggle("late-fixed",type==="fixo");toggle("late-percent",["percentual","percentual_mensal"].includes(type));toggle("late-options",["fixo","percentual","percentual_mensal"].includes(type));toggle("late-month-hint",type==="percentual_mensal");
 const label=document.querySelector('label[for="latePercentBp"] > span');if(label)label.textContent=type==="percentual_mensal"?"Percentual mensal (%)":"Percentual diário (%)";
}
function toggleExtra(row){
 if(!row)return;const select=row.querySelector("select[name^=extraKind]"),value=row.querySelector("[data-extra-value]");if(value)value.hidden=select?.value!=="recorrente";
 for(const el of row.querySelectorAll("input,select"))el.disabled=row.hidden;
}
function addExtra(){const row=document.querySelector("[data-extra-row][hidden]");if(!row){notify("Limite de seis despesas adicionais.","danger");return}row.hidden=false;toggleExtra(row);row.querySelector("input")?.focus()}
function removeExtra(btn){const row=btn.closest("[data-extra-row]");if(!row)return;row.querySelector("input[name^=extraName]").value="";row.querySelector("input[name^=extraCents]").value="0,00";row.hidden=true;toggleExtra(row)}
async function submitContract(form,f){
 const uid=state.user?.uid,token=state.generation,id=String(f.get("recordId")),lease=id==="draft"?pendingDraft?.lease:find("locacoes",id),previous=contractOf(id),mode=String(f.get("contractMode")),expected=Number(f.get("expectedVersion"));
 if(!uid||!state.ready||!lease||lease.status!=="ativa")return;
 setError("record-error","");busy(form,true);
 try{
  if(expected!==(previous?.version||0))throw new Error("O contrato foi atualizado. Abra novamente.");
  const values=contracts.readForm(f,lease,previous,mode);
  const patch=id==="draft"?await db.createFullLease(uid,pendingDraft,values):await db.saveContract(uid,id,expected,values);
  if(state.generation!==token||state.user?.uid!==uid)return;
  patchData(patch);pendingDraft=null;invalidateFinance();
  if(id==="draft"){detail("inquilinos",patch.locacoes.tenantId);notify("Locação e contrato cadastrados.");}else{render();showContract(id);notify("Contrato atualizado.");}ensureCurrentFinance();
 }catch(e){console.warn("LocaFácil: contrato não salvo",e?.code||"validacao",e?.message||"");if(state.user?.uid===uid&&state.generation===token)setError("record-error",db.dataError(e))}
 finally{busy(form,false)}
}
async function showContractHistory(id){
 const uid=state.user?.uid,token=state.generation;if(!uid)return;
 modal("Histórico do contrato",`<div id="contract-history-result" class="loading-state"><span class="spinner"></span><div>Carregando histórico…</div></div>`,true);
 const view=document.getElementById("contract-history-result");
 try{
  const h=await db.loadContractHistory(uid,id);if(state.generation!==token||state.user?.uid!==uid||!dialog.open||!view?.isConnected)return;
  view.className="history-versions";view.innerHTML=h.length?h.map((c,i)=>`<details class="contract-section" ${i===0?"open":""}><summary>${esc(contracts.eventLabels[c.eventType])} · ${m.dateLabel(c.eventDate)}</summary><div class="section-fields">${c.eventNote?`<p class="muted">${esc(c.eventNote)}</p>`:""}${contractSummary(c,true)}</div></details>`).join(""):emptyBlock("history","Nenhum registro.");
  view.insertAdjacentHTML("afterend",`<div class="modal-actions">${act("Voltar ao contrato","view-contract","left","secondary",id)}</div>`);
 }catch(e){if(view?.isConnected){view.className="";view.textContent=db.dataError(e)}}
}
let cepRequest=null;
const cepCache=new Map();
async function lookupCEP(force=false){
 const f=document.querySelector("#property-form"),input=f?.elements.cep,feedback=document.getElementById("cep-status");if(!input||!feedback)return;
 const cep=m.digits(input.value);
 if(cepRequest?.cep!==cep){cepRequest?.controller.abort();cepRequest=null;}
 if(cep.length!==8){delete input.dataset.lastCep;feedback.textContent=force?"Informe os oito números do CEP.":"";return}
 if(cepRequest?.cep===cep||(!force&&input.dataset.lastCep===cep))return;
 const controller=new AbortController();cepRequest={cep,controller};input.dataset.lastCep=cep;
 const timer=setTimeout(()=>controller.abort(),6000),before=Object.fromEntries(["address","district","city","uf"].map(k=>[k,f.elements[k].value]));
 feedback.textContent="Buscando endereço…";
 try{
  let data=cepCache.get(cep);
  if(!data){const res=await fetch(`https://viacep.com.br/ws/${cep}/json/`,{signal:controller.signal,credentials:"omit",referrerPolicy:"no-referrer"});if(!res.ok)throw new Error("Não foi possível consultar o CEP.");data=await res.json();if(data.erro===true||data.erro==="true")throw new Error("CEP não encontrado. Preencha o endereço.");if(cepCache.size>=100)cepCache.delete(cepCache.keys().next().value);cepCache.set(cep,data)}
  if(!f.isConnected||m.digits(input.value)!==cep||controller.signal.aborted)return;
  for(const [fieldName,apiName] of Object.entries({address:"logradouro",district:"bairro",city:"localidade",uf:"uf"})){
   const el=f.elements[fieldName],value=typeof data[apiName]==="string"?m.clean(data[apiName],fieldName==="address"?300:100):"";
   if(value&&el.value===before[fieldName])el.value=fieldName==="city"?m.letters(value):value;
  }
  feedback.textContent="Endereço localizado. Confira os dados e informe o número.";
 }catch(err){if(f.isConnected&&m.digits(input.value)===cep){feedback.textContent=err?.name==="AbortError"?"Consulta indisponível. Preencha o endereço.":(err?.message==="CEP não encontrado. Preencha o endereço."?err.message:"Consulta indisponível. Preencha o endereço.")}}
 finally{clearTimeout(timer);if(cepRequest?.controller===controller)cepRequest=null}
}

let financeMode="movimentos", financeTenant="", financeProperty="", financeMonth=finance.currentMonth(), monthCache=new Map(), financeJobs=new Map(), historyCache=new Map(), selectedCharges=new Set(), financeEpoch=0;
let monthRevision=0;
const monthVersions=new Map(),docMonthCache=new Map(),docMonthJobs=new Map();
function touchMonth(month){monthVersions.set(month,++monthRevision);docMonthCache.delete(month);docMonthJobs.delete(month)}
function clearFinancialQueries(){paymentCache.clear();paymentJobs.clear();tenantFileCache.clear();tenantFileJobs.clear();yearCache.clear();yearJobs.clear();docMonthCache.clear();docMonthJobs.clear();monthVersions.clear();monthCache.clear();historyCache.clear();financeJobs.clear();selectedCharges.clear();financeEpoch++}
function resetFinance(){financeMode="movimentos";resetPending();resetReport();clearFinancialQueries();financeStatus="todos";releasePreview();fileBack=null;currentDocContext=null;removalContext=null;correctionContext=null;financeTenant="";financeProperty="";financeMonth=finance.currentMonth()}
function invalidateFinance(){clearFinancialQueries();pendingErrors.clear();reportErrors.clear()}
const visibleFinance=()=>state.route==="inicio"||state.route==="financeiro"||(state.detail&&detailTab==="financeiro");
function repaintFinance(){if(visibleFinance())render();else{const top=app.querySelector?.(".topbar-actions");if(top)top.innerHTML=notificationButton()}}
function ensureCurrentFinance(){if(state.ready)loadMonth(finance.currentMonth(),true);loadVisibleFinance()}
function loadVisibleFinance(){if(state.ready&&visibleFinance()){if(state.route==="financeiro"&&!state.detail&&financeMode==="pendencias"){loadPendingYear();return}if(state.route==="financeiro"&&!state.detail&&financeMode==="relatorios"){loadReportYear();return}const month=state.route==="inicio"?finance.currentMonth():financeMonth;loadMonth(month,month===finance.currentMonth())}}
async function loadMonth(month,generate=false,force=false){
 if(!state.user||!state.ready||!finance.validMonth(month))return;
 const uid=state.user.uid,epoch=financeEpoch;
 const live=()=>state.user?.uid===uid&&financeEpoch===epoch;
 const existing=monthCache.get(month);
 if(financeJobs.has(month))return financeJobs.get(month);
 if(!force&&existing?.ready&&!existing.needsHistory&&(!generate||existing.generated))return;
 const job=(async()=>{
  monthCache.set(month,{...existing,loading:true,error:""});repaintFinance();
  try{
   let rows=await db.loadCharges(uid,month),missing=[];if(!live())return;
   if(generate){
    const have=new Set(rows.map(x=>x.id));
    for(const l of state.data.locacoes.filter(x=>finance.inMonth(x,month))){
     const c=contractOf(l.id);if(!c)continue;
     let versions=[c];
     if(c.version>1){
      if(!historyCache.has(c.eventId)){const h=await db.loadContractHistory(uid,l.id);if(!live())return;historyCache.set(c.eventId,h);}
      versions=historyCache.get(c.eventId);
     }
     const snapshot=finance.snapshotFor(l,versions,month);
     missing.push(...finance.recurring(l,snapshot,month).filter(x=>!have.has(x.id)));
    }
    if(epoch!==financeEpoch||state.user?.uid!==uid)return;
    if(missing.length){const added=await db.ensureCharges(uid,missing);if(!live())return;rows.push(...added)}
   }
   for(const x of rows.filter(r=>r.key==="aluguel"&&r.flow==="receber"&&!r.lateState&&finance.balance(r)>0)){const c=contractOf(x.leaseId);if(c&&c.eventId!==x.snapshotEventId&&!historyCache.has(c.eventId)){const h=await db.loadContractHistory(uid,x.leaseId);if(!live())return;historyCache.set(c.eventId,h)}}
   if(epoch!==financeEpoch||state.user?.uid!==uid)return;
   monthCache.set(month,{rows,ready:true,generated:generate||existing?.generated||false,loading:false,error:""});touchMonth(month);syncYearMonth(month,rows);
  }catch(e){if(epoch===financeEpoch&&state.user?.uid===uid)monthCache.set(month,{...existing,loading:false,error:db.dataError(e)})}
  finally{if(epoch===financeEpoch){financeJobs.delete(month);repaintFinance()}}
 })();
 financeJobs.set(month,job);return job;
}
const rowById=id=>(monthCache.get(financeMonth)?.rows||[]).find(x=>x.id===id);
function matchesFinance(lease,tenantId,propertyId=financeProperty){return !!lease&&(!tenantId||lease.tenantId===tenantId)&&(!propertyId||lease.propertyId===propertyId)}
function financeRows(tenantId=""){
 return (monthCache.get(financeMonth)?.rows||[]).filter(x=>matchesFinance(find("locacoes",x.leaseId),tenantId)).sort((a,b)=>a.dueDate.localeCompare(b.dueDate)||a.label.localeCompare(b.label,"pt-BR"));
}
function propertyOptions(tenantId){
 const props=new Map();
 for(const l of state.data.locacoes)if(!tenantId||l.tenantId===tenantId)props.set(l.propertyId,currentProperty(l));
 return [{value:"",label:"Todos os imóveis"},...[...props].sort((a,b)=>a[1].localeCompare(b[1],"pt-BR")).map(([value,label])=>({value,label}))];
}
let financeStatus="todos";
const categoryOrder=x=>({aluguel:0,water:1,energy:2,internet:3,iptu:4}[x.key]??5);
function statusMatches(x){const st=finance.status(x);return financeStatus==="todos"||financeStatus==="atraso"&&st.tone==="danger"||financeStatus==="semvalor"&&x.baseCents===null||financeStatus==="pago"&&st.label==="Pago"||financeStatus==="pendente"&&finance.balance(x)>0}
function groupedRows(rows,tenantId){
 const groups=new Map();
 for(const x of rows){const l=find("locacoes",x.leaseId),id=x.leaseId;if(!groups.has(id))groups.set(id,{lease:l,label:l?currentProperty(l):"Imóvel",rows:[]});groups.get(id).rows.push(x)}
 return [...groups.values()].sort((a,b)=>String(currentTenant(a.lease||{})).localeCompare(String(currentTenant(b.lease||{})),"pt-BR")||a.label.localeCompare(b.label,"pt-BR")).map(g=>{
 const all=g.rows,visible=all.filter(statusMatches).sort((a,b)=>categoryOrder(a)-categoryOrder(b)||a.label.localeCompare(b.label,"pt-BR")),tot=finance.totals(all,feeOpen),eligible=visible.filter(x=>finance.balance(x)>0);
 if(!visible.length)return "";
 return `<section class="property-statement"><header class="statement-head"><div class="statement-name"><span class="statement-icon">${icon("house",21)}</span><div><h3>${esc(g.label)}</h3>${!tenantId?`<small>${esc(g.lease?currentTenant(g.lease):"Locação")}</small>`:""}</div></div><div class="statement-summary"><span class="statement-progress">${all.filter(x=>finance.status(x).label==="Pago").length} de ${all.length} pagas <strong>${fmt(tot.open)} a receber</strong></span>${eligible.length>1?act("Marcar em conjunto","finance-group","check","secondary small",g.lease?.id||""):""}</div></header>
 <div class="statement-columns"><span>Despesa</span><span>Vencimento</span><span>Valor</span><span>Situação</span><span>Comprovantes</span></div>${visible.map(financeRow).join("")}</section>`;
 }).join("");
}
function changeMonth(v){if(!finance.validMonth(v))return;financeMonth=v;selectedCharges.clear();render();loadVisibleFinance()}
function stepMonth(n){const [y,mo]=financeMonth.split("-").map(Number),d=new Date(Date.UTC(y,mo-1+n,1));changeMonth(d.toISOString().slice(0,7))}
function financePage(){return pageHead("Financeiro","")+ `<div class="finance-switch" role="group" aria-label="Financeiro">${[["movimentos","Movimentações"],["pendencias","Pendências"],["relatorios","Relatórios"]].map(([v,label])=>`<button type="button" data-action="finance-mode" data-id="${v}" class="${financeMode===v?"active":""}" aria-pressed="${financeMode===v}">${label}</button>`).join("")}</div>`+(financeMode==="pendencias"?pendingPage():financeMode==="relatorios"?reportPage():financeSection())}
function homePendingCounts(rows){
 const items=pending.pendingItems(rows,state.data.locacoes,{},m.today()),counts=pending.summarize(items);
 return `<div><strong class="pending-danger">${counts.atraso}</strong><span>Em atraso</span></div><div><strong>${counts.proximas}</strong><span>Até 7 dias</span></div><div><strong>${counts.semvalor}</strong><span>Sem valor</span></div>`;
}
// Read one year on demand, share the same cache with the annual history.
let pendingFilter={year:finance.currentMonth().slice(0,4),month:"",tenantId:"",propertyId:"",status:"todos"},pendingContracts=false;
const pendingErrors=new Map(),yearJobs=new Map();
function resetPending(){pendingFilter={year:finance.currentMonth().slice(0,4),month:"",tenantId:"",propertyId:"",status:"todos"};pendingContracts=false;pendingErrors.clear()}
const pendingVisible=()=>state.route==="financeiro"&&!state.detail&&financeMode==="pendencias";
function syncYearMonth(month,rows){const year=month.slice(0,4),cached=yearCache.get(year);if(cached)yearCache.set(year,[...cached.filter(r=>r.competencia!==month),...rows])}
async function getYearCharges(year){
 if(yearCache.has(year))return yearCache.get(year);
 if(yearJobs.has(year))return yearJobs.get(year);
 const uid=state.user?.uid,epoch=financeEpoch;if(!uid)throw new Error("Entre na sua conta.");
 const versions=new Map(monthVersions);
 const promise=(async()=>{
  let rows=await db.loadYearCharges(uid,year);
  if(state.user?.uid!==uid||financeEpoch!==epoch)throw new Error("Atualize os registros.");
  // Use fresh server data except for month snapshots changed during this query.
  const byMonth=new Map();
  for(const row of rows){if(!byMonth.has(row.competencia))byMonth.set(row.competencia,[]);byMonth.get(row.competencia).push(row)}
  for(const [month,e] of monthCache)if(month.startsWith(year+"-")&&e.ready&&!e.loading){
   if(monthVersions.get(month)!==versions.get(month)){byMonth.set(month,e.rows);continue}
   const fresh=byMonth.get(month)||[];
   const oldById=new Map(e.rows.map(r=>[r.id,r]));
   for(const row of fresh){const old=oldById.get(row.id);if(old?.lastPaymentId!==row.lastPaymentId||old?.paidCents!==row.paidCents)forgetPayments(row.id)}
   // Keep the current month prepared by the regular flow, but refresh its rows.
   const needsHistory=fresh.some(r=>{const c=contractOf(r.leaseId);return r.key==="aluguel"&&r.flow==="receber"&&!r.lateState&&finance.balance(r)>0&&c&&c.eventId!==r.snapshotEventId&&!historyCache.has(c.eventId)});
   monthCache.set(month,{...e,rows:fresh,needsHistory});
   docMonthCache.delete(month);
  }
  rows=[...byMonth.values()].flat();
  for(const month of docMonthCache.keys())if(month.startsWith(year+"-"))docMonthCache.delete(month);
  yearCache.set(year,rows);pendingErrors.delete(year);reportErrors.delete(year);return rows;
 })();
 yearJobs.set(year,promise);
 try{return await promise}finally{if(yearJobs.get(year)===promise)yearJobs.delete(year)}
}
async function loadPendingYear(force=false){
 if(!state.ready||!state.user)return;
 const year=pendingFilter.year,uid=state.user.uid,epoch=financeEpoch;
 if(force){if(yearJobs.has(year))return;yearCache.delete(year);pendingErrors.delete(year);paymentCache.clear();paymentJobs.clear();tenantFileCache.clear();tenantFileJobs.clear();for(const month of monthCache.keys())if(month.startsWith(year+"-")&&!financeJobs.has(month)){monthCache.delete(month);docMonthCache.delete(month);docMonthJobs.delete(month)}}
 if(yearCache.has(year))return;
 pendingErrors.delete(year);
 if(pendingVisible())render();
 try{
  // Current month already has its normal generation job; reuse it.
  if(year===finance.currentMonth().slice(0,4)){const current=finance.currentMonth();await loadMonth(current,true)}
  if(state.user?.uid!==uid||financeEpoch!==epoch)return;
  const job=getYearCharges(year);if(pendingVisible())render();
  await job;
 }catch(e){if(state.user?.uid===uid&&financeEpoch===epoch)pendingErrors.set(year,db.dataError(e))}
 finally{if(state.user?.uid===uid&&financeEpoch===epoch&&pendingVisible())render()}
}
function openPending(contractsOnly=false){
 pendingContracts=contractsOnly;
 if(state.route!=="financeiro"||state.detail)route("financeiro","pendencias");
 else {financeMode="pendencias";if(dialog.open)closeModal();render();loadPendingYear()}
}
function pendingYearOptions(selectedYear=pendingFilter.year){
 const y=Number(finance.currentMonth().slice(0,4)),first=Math.min(y,...state.data.locacoes.map(l=>Number(l.startDate.slice(0,4))).filter(n=>Number.isInteger(n)&&n>=1900));
 const last=Math.max(y+1,Number(selectedYear));return Array.from({length:last-first+1},(_,i)=>({value:String(last-i),label:String(last-i)}));
}
let reportFilter={year:finance.currentMonth().slice(0,4),month:"",tenantId:"",propertyId:""};
const reportErrors=new Map();
function resetReport(){reportFilter={year:finance.currentMonth().slice(0,4),month:"",tenantId:"",propertyId:""};reportErrors.clear()}
const reportVisible=()=>state.route==="financeiro"&&!state.detail&&financeMode==="relatorios";
async function loadReportYear(force=false){
 if(!state.ready||!state.user)return;
 const year=reportFilter.year,uid=state.user.uid,epoch=financeEpoch;
 if(force){if(yearJobs.has(year))return;yearCache.delete(year);paymentCache.clear();paymentJobs.clear();tenantFileCache.clear();tenantFileJobs.clear();for(const month of monthCache.keys())if(month.startsWith(year+"-")&&!financeJobs.has(month)){monthCache.delete(month);docMonthCache.delete(month);docMonthJobs.delete(month)}}
 if(yearCache.has(year))return;
 reportErrors.delete(year);if(reportVisible())render();
 try{
  const current=finance.currentMonth();
  if(year===current.slice(0,4)&&financeJobs.has(current))await financeJobs.get(current);
  if(uid!==state.user?.uid||epoch!==financeEpoch)return;
  await getYearCharges(year);
 }catch(e){if(uid===state.user?.uid&&epoch===financeEpoch)reportErrors.set(year,db.dataError(e))}
 finally{if(uid===state.user?.uid&&epoch===financeEpoch&&reportVisible())render()}
}
function selectedReportRows(){return reports.reportRows(yearCache.get(reportFilter.year)||[],state.data.locacoes,reportFilter)}
function reportScope(){
 const f=reportFilter;
 return [f.month?finance.monthLabel(f.month):f.year,f.tenantId?find("inquilinos",f.tenantId)?.name||"Inquilino":"Todos os inquilinos",f.propertyId?propertyOptions(f.tenantId).find(p=>p.value===f.propertyId)?.label||"Imóvel":"Todos os imóveis"].join(" · ");
}
function reportPage(){
 const f=reportFilter,ready=yearCache.has(f.year),error=reportErrors.get(f.year),rows=selectedReportRows(),t=reports.reportTotals(rows);
 const months=[{value:"",label:"Todos os meses"},...Array.from({length:12},(_,i)=>{const v=f.year+"-"+String(i+1).padStart(2,"0");return {value:v,label:finance.monthLabel(v).split(" de ")[0]}})];
 const actions=ready&&!error&&rows.length?`<div class="report-actions">${act("Exportar CSV","report-csv","download","secondary small")}${act("Imprimir / PDF","report-print","print","secondary small")}</div>`:"";
 const current=finance.currentMonth(),currentError=f.year===current.slice(0,4)?monthCache.get(current)?.error:"";
 const kpis=[["Recebido",t.received,"Inclui encargos pagos"],["A receber",t.open,"Sem encargos futuros"],["Despesas pagas",t.ownerPaid,"Do locador"],["Saldo líquido",t.net,"Recebido − despesas pagas"]];
 return `<section class="report-page"><div class="pending-toolbar report-toolbar"><div class="pending-filters">${select("Ano","report-year",pendingYearOptions(f.year),f.year)}${select("Mês","report-month",months,f.month)}${select("Inquilino","report-tenant",[{value:"",label:"Todos os inquilinos"},...state.data.inquilinos.slice().sort(m.compareName).map(x=>({value:x.id,label:x.name}))],f.tenantId)}${select("Imóvel","report-property",propertyOptions(f.tenantId),f.propertyId)}</div>${iconAct("Atualizar relatório","report-refresh","refresh","","pending-refresh")}</div>
 ${error?`<div class="sync-error">${esc(error)} ${act("Tentar novamente","report-refresh","refresh","secondary small")}</div>`:!ready?'<div class="loading-state"><span class="spinner"></span>Carregando relatório…</div>':`
 ${currentError?'<p class="sync-error">O mês atual não pôde ser preparado. O relatório considera somente os registros existentes.</p>':""}
 <div class="report-heading"><div><h2>Relatório financeiro</h2><p>${esc(reportScope())}</p></div>${actions}</div>
 <div class="report-kpis">${kpis.map(([label,value,hint])=>`<article><span>${label}</span><strong>${fmt(value)}</strong><small>${hint}</small></article>`).join("")}</div>
 <div class="report-notes"><span>Contas pagas diretamente pelo inquilino: <strong>${fmt(t.directPaid)}</strong></span><span>Contas diretas em aberto: <strong>${fmt(t.directOpen)}</strong></span><span>Despesas do locador em aberto: <strong>${fmt(t.ownerOpen)}</strong></span>${t.unknown?`<span>${t.unknown} despesa(s) sem valor informado</span>`:""}</div>
 <p class="muted report-caption">Valores por mês de referência, não pela data do pagamento. Somente lançamentos registrados.</p>
 ${rows.length?reports.reportGroups(rows,state.data.locacoes).map(reportPeriod).join(""):emptyBlock("chart","Nenhum lançamento registrado neste período.")}`}</section>`;
}
function reportPeriod(period){
 const columns=["Imóvel / Inquilino","Recebido","A receber","Despesas pagas","Saldo líquido","Direto pago"];
 return `<article class="report-period"><header><h3>${esc(finance.monthLabel(period.month))}</h3><span>${period.groups.length} locação(ões)</span></header><div class="report-table-wrap"><table class="report-table"><thead><tr>${columns.map(c=>`<th scope="col">${c}</th>`).join("")}</tr></thead><tbody>${period.groups.map(g=>{
 const t=g.totals,l=g.lease,house=l?currentProperty(l):"Imóvel não localizado",tenant=l?currentTenant(l):"Inquilino não localizado";
 return `<tr><td><strong>${esc(house)}</strong><small>${esc(tenant)}${l?.status==="encerrada"?" · Encerrada":""}</small>${t.unknown?`<small>${t.unknown} sem valor</small>`:""}</td>${[t.received,t.open,t.ownerPaid,t.net,t.directPaid].map((v,i)=>`<td data-label="${columns[i+1]}">${fmt(v)}</td>`).join("")}</tr>`;
 }).join("")}</tbody></table></div></article>`;
}
function downloadBlob(blob,filename){const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000)}
function exportReportCsv(){
 if(!reportVisible()||!yearCache.has(reportFilter.year)||reportErrors.has(reportFilter.year))return;
 const rows=selectedReportRows();if(!rows.length)return;
 const csv=reports.reportCsv(rows,state.data.locacoes,currentTenant,currentProperty,m.today());
 downloadBlob(new Blob([csv],{type:"text/csv;charset=utf-8"}),"LocaFacil_Relatorio_"+(reportFilter.month||reportFilter.year)+".csv");
}
function printReport(){if(reportVisible()&&yearCache.has(reportFilter.year)&&!reportErrors.has(reportFilter.year)&&selectedReportRows().length)window.print()}

let backupJob=null;
function backupSettingsPanel(){return `<article class="panel settings-panel"><header class="panel-head"><div><h2>Backup dos dados</h2><p>Guarde uma cópia dos registros e comprovantes.</p></div><span class="panel-icon">${icon("download")}</span></header><div class="setting-line"><div><strong>Exportar cópia</strong><p>Não altera os dados do sistema.</p></div>${act("Gerar backup","backup-open","download","secondary","",""+(state.ready?"":"disabled"))}</div></article>`}
function showBackup(){
 if(!state.ready||!state.user||backupJob)return;
 modal("Gerar backup",`<form id="backup-form" class="stack">${select("O que incluir","backupMode",[{value:"zip",label:"Dados e arquivos (ZIP)"},{value:"json",label:"Somente dados (JSON)"}],"zip")}
 <p class="muted backup-hint">A cópia completa inclui os comprovantes originais. Não altere registros em outros dispositivos durante a cópia.</p><p class="muted backup-hint">O arquivo não é protegido por senha. Guarde-o em local seguro.</p><p id="backup-progress" class="muted" role="status" aria-live="polite"></p>${formError("backup-error")}<div class="modal-actions">${act("Cancelar","backup-cancel")}<button type="submit" class="btn primary">Gerar e baixar</button></div></form>`);
}
function cancelBackup(){
 if(backupJob){backupJob.cancelled=true;const p=document.getElementById("backup-progress");if(p)p.textContent="Cancelando…";return}
 closeModal();
}
async function submitBackup(form,f){
 if(backupJob||!state.ready||!state.user)return;
 const job={uid:state.user.uid,generation:state.generation,version:modalVersion,cancelled:false};backupJob=job;
 const active=()=>state.user?.uid===job.uid&&state.generation===job.generation&&modalVersion===job.version&&dialog.open;
 const check=()=>{if(job.cancelled||!active())throw new Error("Backup cancelado.")};
 const progress=text=>{if(active()){const el=document.getElementById("backup-progress");if(el)el.textContent=text}};
 const includeFiles=f.get("backupMode")==="zip";
 busy(form,true);const cancel=form.querySelector('[data-action="backup-cancel"]');if(cancel){cancel.disabled=false;cancel.removeAttribute("aria-busy")}setError("backup-error","");
 try{
  const source=await db.exportBackupData(job.uid,{check,progress});check();
  progress(includeFiles?"Preparando arquivos originais…":"Preparando dados…");
  const result=await backup.assembleBackup(source,{includeFiles,openFile:file=>db.openFile(job.uid,file.id),check,progress:(i,n)=>progress("Arquivos: "+i+" de "+n)});check();
  downloadBlob(result.blob,"LocaFacil_Backup_"+m.today()+(includeFiles?".zip":".json"));
  if(result.warnings.length)message("Download iniciado","A cópia contém "+result.warnings.length+" aviso(s) de anexos indisponíveis. Confira os avisos nos dados exportados.");
  else {closeModal();notify("Download do backup iniciado.")}
 }catch(e){if(active()){if(job.cancelled)progress("Backup cancelado.");else{progress("");setError("backup-error",db.dataError(e))}}}
 finally{if(backupJob===job)backupJob=null;if(active())busy(form,false)}
}
function pendingRows(){return pending.pendingItems(yearCache.get(pendingFilter.year)||[],state.data.locacoes,pendingFilter,m.today())}
function pendingPage(){
 const f=pendingFilter,ready=yearCache.has(f.year),error=pendingErrors.get(f.year),items=pendingRows(),counts=pending.summarize(items);
 const visible=items.filter(x=>f.status==="todos"||x.status.code===f.status);
 const months=[{value:"",label:"Todos os meses"},...Array.from({length:12},(_,i)=>{const v=f.year+"-"+String(i+1).padStart(2,"0");return {value:v,label:finance.monthLabel(v).split(" de ")[0]}})];
 const contractCount=contractNoticeCount(),current=finance.currentMonth(),currentError=f.year===current.slice(0,4)?monthCache.get(current)?.error:"";
 return `<section class="pending-section">
 <div class="pending-toolbar"><div class="pending-filters">${select("Ano","pending-year",pendingYearOptions(),f.year)}${select("Mês","pending-month",months,f.month)}${select("Inquilino","pending-tenant",[{value:"",label:"Todos os inquilinos"},...state.data.inquilinos.slice().sort(m.compareName).map(t=>({value:t.id,label:t.name}))],f.tenantId)}${select("Imóvel","pending-property",propertyOptions(f.tenantId),f.propertyId)}</div>${iconAct("Atualizar pendências","pending-refresh","refresh","","pending-refresh")}</div>
 ${contractCount? `<details class="pending-contracts" ${pendingContracts?"open":""}><summary>${icon("calendar",19)}<strong>Avisos de contrato</strong><span>${contractCount}</span>${icon("down",16)}</summary>${alertList()}</details>`:""}
 ${error?`<div class="sync-error">${esc(error)} ${act("Tentar novamente","pending-refresh","refresh","secondary small")}</div>`:!ready?'<div class="loading-state"><span class="spinner"></span>Carregando pendências…</div>':`
 ${currentError?`<div class="sync-error">O mês atual não pôde ser preparado. ${act("Tentar novamente","pending-refresh","refresh","secondary small")}</div>`:""}
 <div class="pending-status-filter" role="group" aria-label="Filtrar situação">${Object.entries(pending.filters).map(([v,label])=>`<button type="button" data-action="pending-status" data-id="${v}" class="${f.status===v?"active":""} ${v==="atraso"?"is-overdue":""}" aria-pressed="${f.status===v}"><span>${label}</span><strong>${counts[v]}</strong></button>`).join("")}</div>
 <div class="pending-scope"><span>${visible.length} ${visible.length===1?"despesa registrada em aberto":"despesas registradas em aberto"} · ${f.year}</span><span>Saldo a receber <strong>${fmt(pending.summarize(visible).openCents)}</strong> <small>(sem encargos)</small></span></div>
 ${visible.length?`<div class="pending-list">${pending.groupPending(visible).map(pendingGroup).join("")}</div>`:emptyBlock("check",items.length?"Nenhuma despesa nesta situação":(yearCache.get(f.year)?.length?"Nenhuma pendência nos registros deste período.":"Nenhuma despesa registrada neste ano."))}`
 }</section>`;
}
function pendingGroup(g){
 const l=g.lease,tenant=currentTenant(l)||"Inquilino",house=currentProperty(l)||"Imóvel";
 return `<article class="pending-house"><header><span class="statement-icon">${icon("house",21)}</span><div><h3>${esc(house)}</h3><small>${esc(tenant)}${l.status==="encerrada"?" · Locação encerrada":""}</small></div></header>
 ${g.months.map(([month,items])=>`<section class="pending-month-group"><div class="pending-month-head"><button type="button" class="pending-period" data-action="pending-open" data-id="${esc(l.id)}" data-month="${month}">${icon("calendar",17)}<strong>${esc(finance.monthLabel(month))}</strong>${icon("right",15)}</button>${items.some(x=>pending.canRemind(x.row))?act("Lembrar","pending-remind","message","secondary small",l.id,`data-month="${month}" aria-label="Preparar lembrete no WhatsApp" title="Preparar lembrete no WhatsApp"`):""}</div>
 <div class="pending-rows">${items.map(({row,status})=>`<button type="button" class="pending-row" data-action="pending-open" data-id="${esc(l.id)}" data-month="${month}" data-charge="${esc(row.id)}"><span class="pending-expense"><strong>${esc(row.label)}</strong><small>${row.flow==="direto"?"Inquilino paga diretamente":row.flow==="pagar"?"Despesa do locador":"Receber do inquilino"}</small></span><span class="pending-date">${m.dateLabel(row.dueDate)}</span><strong class="pending-value">${finance.balance(row)===null?"—":fmt(finance.balance(row))}</strong><span class="status ${status.tone}"><i></i>${esc(status.label)}</span>${icon("right",16)}</button>`).join("")}</div></section>`).join("")}</article>`;
}
async function openPendingMonth(leaseId,month,chargeId){
 const l=find("locacoes",leaseId);if(!l||!finance.validMonth(month))return;
 const token=state.generation;financeMonth=month;route("financeiro","movimentos");financeTenant=l.tenantId;financeProperty=l.propertyId;financeStatus="todos";render();
 await loadMonth(month,month===finance.currentMonth());
 if(state.generation!==token||state.route!=="financeiro"||financeMode!=="movimentos"||financeMonth!==month||financeProperty!==l.propertyId||financeTenant!==l.tenantId)return;
 if(chargeId){if(rowById(chargeId))showExpense(chargeId);else notify("Não foi possível localizar esta despesa.","danger")}
}
function showReminder(leaseId,month){
 const l=find("locacoes",leaseId);if(!l)return;
 const items=pendingRows().filter(x=>x.lease.id===leaseId&&x.row.competencia===month&&(pendingFilter.status==="todos"||x.status.code===pendingFilter.status)&&pending.canRemind(x.row));
 if(!items.length)return;
 const tenant=find("inquilinos",l.tenantId),phones=pending.phoneChoices(tenant),text=pending.reminderText({tenantName:currentTenant(l),propertyName:currentProperty(l),month,items});
 modal("Lembrete pelo WhatsApp",`<form id="reminder-form" class="stack"><div class="lease-context"><strong>${esc(currentTenant(l))}</strong><small>${esc(currentProperty(l))} · ${esc(finance.monthLabel(month))}</small></div>
 ${phones.length?select("Telefone","reminderPhone",phones,phones[0].value):'<p class="muted">Não há telefone cadastrado. Copie a mensagem ou atualize o contato do inquilino.</p>'}
 <label class="field"><span>Mensagem</span><textarea id="reminder-message" name="reminderMessage" rows="9" maxlength="3000" required>${esc(text)}</textarea></label><p class="muted reminder-hint">Confira antes de enviar. Nenhum lembrete é enviado automaticamente.</p>${formError("reminder-error")}
 <div class="modal-actions">${act("Copiar mensagem","reminder-copy","copy","secondary")}${phones.length?'<button class="btn primary" type="submit">'+icon("message",18)+' Abrir WhatsApp</button>':""}</div></form>`);
}
function reminderMessage(){return document.getElementById("reminder-message")?.value.trim()||""}
async function copyReminder(){
 const text=reminderMessage();if(!text){setError("reminder-error","Digite uma mensagem.");return}
 try{await navigator.clipboard.writeText(text);notify("Mensagem copiada.")}catch{const area=document.getElementById("reminder-message");area?.focus();area?.select();setError("reminder-error","Selecione e copie a mensagem manualmente.")}
}

function financeSection(tenantId="",propertyId=""){
 const global=!tenantId&&!propertyId;tenantId=tenantId||(!propertyId?financeTenant:"");
 const entry=monthCache.get(financeMonth),rows=financeRows(tenantId),tot=finance.totals(rows,feeOpen),available=state.data.locacoes.filter(l=>finance.inMonth(l,financeMonth)&&matchesFinance(l,tenantId));
 const missing=available.filter(l=>!contractOf(l.id)),visible=rows.filter(statusMatches);
 const kpi=(label,value,sub="")=>`<article><span>${label}</span><strong>${fmt(value)}</strong>${sub?`<small>${sub}</small>`:""}</article>`;
 return `<section class="finance-section"><div class="finance-toolbar"><div class="month-select">${iconAct("Mês anterior","month-prev","left")}<input type="month" id="finance-month" aria-label="Mês e ano" min="1900-01" max="9999-12" value="${esc(financeMonth)}">${iconAct("Próximo mês","month-next","right")}</div><div class="finance-actions">${act("Ver ano","finance-year","calendar","secondary small")}${available.length&&entry?.ready&&!entry.loading?act("Nova despesa","finance-new","plus","primary small"):""}</div></div>
 <div class="finance-filter compact-filters">${global?select("Inquilino","finance-tenant",[{value:"",label:"Todos os inquilinos"},...state.data.inquilinos.slice().sort(m.compareName).map(t=>({value:t.id,label:t.name}))],financeTenant):""}${!propertyId?select("Imóvel","finance-property",propertyOptions(tenantId),financeProperty):""}${select("Situação","finance-status",[{value:"todos",label:"Todas"},{value:"pendente",label:"Não pagas"},{value:"atraso",label:"Em atraso"},{value:"pago",label:"Pagas"},{value:"semvalor",label:"Sem valor"}],financeStatus)}</div>
 ${entry?.loading||!entry?'<div class="loading-state"><span class="spinner"></span>Carregando mês…</div>':""}
 ${entry?.error?`<div class="sync-error">${esc(entry.error)} ${act("Tentar novamente","finance-reload","refresh","secondary small")}</div>`:""}
 ${entry?.ready&&!entry.loading?`<div class="finance-overview">${kpi("A receber",tot.open,fmt(tot.overdue)+" em atraso")}${kpi("Recebido",tot.received)}${kpi("Despesas do locador",tot.expenses,fmt(tot.expensesPaid)+" pagas")}</div>
 ${tot.unknown?`<button class="finance-notice" data-action="filter-unknown">${icon("info",17)}${tot.unknown} conta(s) sem valor ${icon("right",16)}</button>`:""}
 ${missing.length?`<div class="sync-error">${missing.length} locação(ões) sem contrato. ${act("Ver locação","view-lease","right","secondary small",missing[0].id)}</div>`:""}
 ${available.length&&!entry.generated&&financeMonth!==finance.currentMonth()?`<div class="finance-generate"><div><strong>Preparar este mês</strong><p>Inclui cobranças que faltam, sem alterar as existentes.</p></div>${act("Preparar mês","finance-generate","calendar","secondary small")}</div>`:""}
 ${visible.length?`<div class="statement-list">${groupedRows(rows,tenantId)}</div>`:emptyBlock("wallet",rows.length?"Nenhuma despesa nesta situação":"Nenhum lançamento neste mês",available.length?"":"Não há locação para este período.")}`:""}</section>`;
}
function financeRow(x){
 const st=finance.status(x),b=finance.balance(x),t=finance.total(x),fee=feeOpen(x);
 const label=b===null?"Informar valor":st.label;
 return `<div class="statement-row"><button type="button" class="statement-expense" data-action="finance-detail" data-id="${esc(x.id)}"><strong>${esc(x.label)}</strong>${x.flow!=="receber"?`<small>${x.flow==="direto"?"Inquilino paga diretamente":"Despesa do locador"}</small>`:""}</button><span class="statement-date">${m.dateLabel(x.dueDate)}</span><div class="statement-value"><strong>${t===null?"—":fmt(t)}</strong>${x.paidCents>0&&b>0?`<small>${fmt(b)} restante</small>`:""}${fee?`<small class="late-indicator">+ ${fmt(fee)} juros</small>`:""}</div><button class="statement-status status ${st.tone}" data-action="finance-status" data-id="${esc(x.id)}" title="Alterar situação de ${esc(x.label)}"><i></i>${label}${icon("down",13)}</button>${receiptButton(x)}</div>`;
}
// A receipt shortcut is always available. Counts are only shown when history
// is already known; no per-charge read is needed to render a monthly page.
function receiptButton(row){
 const records=paymentCache.get(row.id),ids=records?new Set(records.filter(p=>p.kind==="pagamento"&&!p.reversedBy).flatMap(receiptIds)):null;
 const count=ids?.size;
 const label=count?count+" arquivo"+(count===1?"":"s"):"Comprovantes";
 return `<button type="button" class="statement-proof ${count?"has-proof":""}" data-action="finance-bill" data-id="${esc(row.id)}" aria-label="Comprovantes de ${esc(row.label)}" title="${count?count+" comprovante(s)":"Ver ou anexar comprovantes"}">${icon("paperclip",18)}<span>${label}</span></button>`;
}
function contextLabel(row){const l=find("locacoes",row.leaseId);return `<div class="expense-context"><strong>${esc(row.label)}</strong><small>${esc(l?currentProperty(l):"Imóvel")} · ${esc(finance.monthLabel(row.competencia))}</small></div>`}
function showExpense(id){
 const x=rowById(id);if(!x)return;const t=finance.total(x),b=finance.balance(x),st=finance.status(x);
 modal("Detalhes da despesa",`${contextLabel(x)}<div class="expense-detail-summary"><div><span>Valor</span><strong>${t===null?"—":fmt(t)}</strong></div><div><span>Situação</span><span class="status ${st.tone}"><i></i>${st.label}</span></div><div><span>Vencimento</span><strong>${m.dateLabel(x.dueDate)}</strong></div></div>
 <div class="detail-options">${act(b===null?"Informar valor":b>0?"Marcar como pago":"Alterar situação","finance-status","check","secondary",id)}${act("Editar despesa","finance-edit","edit","secondary",id)}${act("Comprovantes","finance-bill","paperclip","secondary",id)}${x.lastPaymentId||x.paidCents?act("Registros de pagamento","finance-history","history","secondary",id):""}</div>`);
}
function showStatus(id){
 const x=rowById(id);if(!x)return;const b=finance.balance(x);
 if(b===null){showCharge(id);return}
 if(b>0&&!x.paidCents){showPayment([id]);return}
 modal("Alterar situação",`${contextLabel(x)}<div class="status-options">${b>0?act("Marcar como pago","finance-pay","check","primary",id):""}${x.paidCents?act("Corrigir pagamento","finance-correction","edit","secondary",id):""}${x.paidCents?act("Marcar como não pago","finance-unpaid","history","secondary",id):""}${act("Comprovantes","finance-bill","paperclip","secondary",id)}</div>`);
}
function showGroup(id){
 const rows=financeRows(state.detail?.kind==="inquilinos"?state.detail.id:state.detail?.kind==="imoveis"?"":financeTenant).filter(x=>x.leaseId===id&&statusMatches(x)&&finance.balance(x)>0);
 if(rows.length<2)return;
 modal("Marcar em conjunto",`<form id="group-form" class="stack"><p class="muted">Selecione até três despesas do mesmo imóvel.</p>${rows.map(x=>`<label class="group-choice"><input type="checkbox" name="chargeId" value="${esc(x.id)}"><span>${esc(x.label)}</span><strong>${fmt(finance.balance(x)+feeOpen(x))}</strong></label>`).join("")}${formError("record-error")}${formActions("Continuar")}</form>`);
}
function showCharge(id=""){
 const x=id?rowById(id):null,tenantId=state.detail?.kind==="inquilinos"?state.detail.id:state.detail?.kind==="imoveis"?"":financeTenant;
 if(id&&!x)return;
 const leases=state.data.locacoes.filter(l=>finance.inMonth(l,financeMonth)&&matchesFinance(l,tenantId));
 if(!x&&!leases.length){message("Sem locação","Não há locação para este mês.");return}
 const fixed=!!x?.fixed,unknown=x?.baseCents===null;
 modal(unknown?"Informar valor":x?"Editar lançamento":"Novo lançamento",`<form id="charge-form" class="stack">${hiddenId(id)}
 ${x?`<div class="lease-context"><strong>${esc(x.label)}</strong><small>${esc(currentProperty(find("locacoes",x.leaseId)))}</small></div>`:""}${x?"":select("Locação *","leaseId",leases.map(l=>({value:l.id,label:currentTenant(l)+" · "+currentProperty(l)})),leases[0].id,"required")}
 ${field("Descrição *","label","text",`required maxlength="100" ${x?.source==="contrato"?"readonly":""}`,x?.label||"","Ex.: Água")}
 ${!fixed&&!x?.paidCents?select("Quem paga","flow",optionList(finance.flowLabels),x?.flow||"receber"):""}
 ${field("Vencimento *","dueDate","date","required",x?.dueDate||finance.dueDate(financeMonth,10))}
 ${field("Valor (R$) *","baseCents","text",`inputmode="numeric" data-mask="money" ${unknown||fixed?"required":""}`,unknown?"":m.moneyInput(x?.baseCents||0),"0,00")}
 ${!fixed&&!x?.paidCents&&!unknown?`<label class="check-line"><input type="checkbox" name="unknown" ${x?.baseCents===null?"checked":""}> Valor ainda não informado</label>`:""}
 <details class="optional-fields"><summary>Desconto, acréscimo e observações ${icon("down",15)}</summary><div class="stack"><div class="form-grid">${cashField("Desconto (R$)","discountCents",x?.discountCents||0)}${cashField("Acréscimo (R$)","extraCents",x?.extraCents||0)}</div>${textarea("Observações","notes",x?.notes,1000)}</div></details>${formError("record-error")}${unknown?`<div class="modal-actions">${act("Cancelar","close-modal")}<button type="submit" class="btn secondary" name="afterSave" value="save">Salvar valor</button><button type="submit" class="btn primary" name="afterSave" value="pay">Salvar e marcar como pago</button></div>`:formActions("Salvar lançamento")}</form>`);
}
const methods={outro:"Não informado / outro",pix:"Pix",dinheiro:"Dinheiro",transferencia:"Transferência",boleto:"Boleto",cartao:"Cartão"};
function feePolicy(x){
 const c=contractOf(x.leaseId),version=c?.eventId===x.snapshotEventId?c:historyCache.get(c?.eventId)?.find(v=>v.eventId===x.snapshotEventId);
 return late.policyFor(x,version,state.latePolicy);
}
function feeEstimate(x,date=m.today()){return late.estimate(x,feePolicy(x),date)}
function feeOpen(x){return finance.balance(x)>0?feeEstimate(x).feeCents:0}
function showPayment(ids){
 const rows=ids.map(rowById).filter(x=>x&&finance.balance(x)>0);if(!rows.length)return;
 if(rows.length>3){notify("Selecione até três despesas.","danger");return}
 const cards=rows.map((x,i)=>{const e=feeEstimate(x),isRent=x.key==="aluguel"&&x.flow==="receber";
 return `<section class="payment-item compact-payment"><div class="payment-label"><strong>${esc(x.label)}</strong><span>${fmt(finance.balance(x))} em aberto</span></div><input type="hidden" name="chargeId" value="${esc(x.id)}">
 ${cashField("Valor pago (R$)","payment"+i,finance.balance(x))}
 ${isRent?`<details class="optional-fields" ${e.feeCents?"open":""}><summary>Juros e encargos <span id="fee-estimate-${i}">${fmt(e.feeCents)}</span></summary><div class="stack">${select("Cobrar juros","feeMode"+i,optionList(late.modes),"integral")}<div id="negotiated-wrap-${i}" hidden>${cashField("Valor negociado (R$)","feeNegotiated"+i,0)}</div><small id="fee-days-${i}" class="muted"></small><small id="fee-waived-${i}" class="muted"></small></div></details>`:`<input type="hidden" name="feeMode${i}" id="feeMode${i}" value="sem">`}
 <div class="payment-total ${isRent?"":"payment-total-optional"}"><span>Total registrado</span><strong id="payment-total-${i}">${fmt(finance.balance(x)+e.feeCents)}</strong></div></section>`});
 modal(rows.length===1?"Marcar como pago":"Marcar despesas como pagas",`<form id="payment-form" class="stack">${rows.length===1?contextLabel(rows[0]):""}${field("Data em que foi pago","paymentDate","date",`required max="${m.today()}"`,m.today())}${cards.join("")}${rows.length>1?`<div class="payment-total grand-total"><span>Total</span><strong id="payment-grand-total">${fmt(rows.reduce((s,x)=>s+finance.balance(x)+feeOpen(x),0))}</strong></div>`:""}${fileField("Comprovante recebido (opcional)","Anexe o arquivo que o inquilino enviou.",false,rows.length===1)}<details class="optional-fields"><summary>Forma de pagamento e observações ${icon("down",15)}</summary><div class="stack">${select("Forma de pagamento (opcional)","method",optionList(methods),"outro")}${textarea("Observações","notes","",1000)}</div></details>${formError("record-error")}${formActions("Salvar registro")}</form>`,rows.length>1);
}
function updatePaymentQuote(){
 const form=document.querySelector("#payment-form");if(!form)return;
 const f=new FormData(form),date=String(f.get("paymentDate")||"");
 if(!m.validDate(date))return;
 let total=0;
 for(const [i,id] of f.getAll("chargeId").entries()){
  const row=rowById(id);if(!row)continue;
  const mode=String(f.get("feeMode"+i)||"sem"),e=feeEstimate(row,date),wrap=document.getElementById("negotiated-wrap-"+i);
  if(wrap)wrap.hidden=mode!=="negociado";
  let amount=0,neg=0;try{amount=m.parseMoney(f.get("payment"+i)||"0");neg=m.parseMoney(f.get("feeNegotiated"+i)||"0")}catch{}
  const fee=mode==="integral"?e.feeCents:mode==="sem"?0:neg;
  const set=(id,value)=>{const el=document.getElementById(id);if(el)el.textContent=value};
  set("fee-estimate-"+i,fmt(e.feeCents));set("fee-days-"+i,e.delay?e.delay+" dia(s) de atraso · "+e.days+" com encargo":"No prazo");
  set("payment-total-"+i,fmt(amount+fee));set("fee-waived-"+i,fee<=e.feeCents&&e.feeCents>fee?fmt(e.feeCents-fee)+" dispensados":fee>e.feeCents?"O valor negociado supera o encargo calculado.":"");
  total+=amount+fee;
 }
 const out=document.getElementById("payment-grand-total");if(out)out.textContent=fmt(total);
}
function fileField(label,hint="",required=false,multiple=false){
 return `<div class="file-field"><label class="field"><span>${label}</span><input type="file" name="attachment" accept="application/pdf,image/png,image/jpeg,.pdf,.png,.jpg,.jpeg" ${required?"required":""} ${multiple?"multiple":""}></label><small>${esc(hint)} PDF, PNG ou JPG · até 4 MB por arquivo${multiple?" · até 4 arquivos":""}.</small><small class="file-progress" aria-live="polite"></small></div>`;
}
const fileKinds={conta:"Conta / documento",contrato:"Contrato",documento:"Documento",comprovante:"Comprovante de pagamento"};
function fileContextForCharge(id){const row=rowById(id),lease=row&&find("locacoes",row.leaseId);return lease?{tenantId:lease.tenantId,leaseId:lease.id,chargeId:id,kind:"conta"}:null}
function docContext(kind,id){
 if(kind==="conta")return fileContextForCharge(id);
 if(kind==="contrato"){const l=find("locacoes",id);return l?{kind,tenantId:l.tenantId,leaseId:l.id}:null}
 return {kind:"documento",tenantId:id,month:financeMonth,propertyId:financeProperty};
}
function fileRow(file,label,detail="",fallbackId=""){
 const id=file?.id||fallbackId;if(!id)return "";
 return `<button type="button" class="file-row" data-action="file-view-doc" data-id="${esc(id)}"><div class="file-icon">${icon("file")}</div><div><strong>${esc(file?.name||"Comprovante de pagamento")}</strong><small>${esc(label)}${detail?" · "+esc(detail):""}${file?.size?" · "+Math.max(1,Math.round(file.size/1024))+" KB":""}</small></div>${icon("right",19)}</button>`;
}
function paymentFileRow(r,chargeId=""){
 const p=r.payment,id=r.fileId;
 return `<div class="receipt-file-line">${fileRow(r.file,p.reversedBy?"Registro anterior":"Comprovante original",m.dateLabel(p.date)+" · "+fmt(p.amountCents),id)}
 <div class="receipt-file-actions">${act("Baixar","file-download-doc","download","secondary small",id)}${chargeId&&!p.reversedBy?act("Remover","file-remove-receipt","close","secondary small receipt-remove",id,`data-charge="${esc(chargeId)}" data-payment="${esc(p.id)}"`):""}</div></div>`;
}
function dedupeReceipts(receipts){
 const files=new Map();
 for(const r of receipts)if(!files.has(r.fileId))files.set(r.fileId,r);
 return [...files.values()];
}
function chargeDocumentsMarkup(g,context){
 const row=g.charge,st=finance.status(row),active=g.payments.filter(p=>!p.reversedBy),receipts=dedupeReceipts(g.receipts.filter(r=>!r.payment.reversedBy));
 const previous=dedupeReceipts(g.receipts.filter(r=>r.payment.reversedBy&&!receipts.some(a=>a.fileId===r.fileId)));
 return `<div class="proof-heading">${contextLabel(row)}<div class="proof-summary"><strong>${finance.total(row)===null?"Valor não informado":fmt(finance.total(row))}</strong><span class="status ${st.tone}"><i></i>${st.label}</span></div></div>
 <section class="attachment-group proof-primary"><div class="document-toolbar"><h3>Comprovantes recebidos</h3>${active.length===1&&receiptIds(active[0]).length<MAX_RECEIPTS?act("Anexar","file-payment-upload","plus","primary small",row.id,`data-payment="${esc(active[0].id)}"`):""}</div>
 ${active.length?active.map(p=>{
  const items=g.receipts.filter(r=>r.payment.id===p.id);
  return `<div class="receipt-record"><div class="receipt-record-head"><div><strong>${fmt(p.amountCents)}</strong><small>Pago em ${m.dateLabel(p.date)}</small></div>${active.length>1&&receiptIds(p).length<MAX_RECEIPTS?act("Anexar","file-payment-upload","plus","secondary small",row.id,`data-payment="${esc(p.id)}"`):""}</div>${items.length?`<div class="file-list">${items.map(r=>paymentFileRow(r,row.id)).join("")}</div>`:'<p class="muted attachment-empty">Nenhum comprovante anexado.</p>'}</div>`;
 }).join(""):`<p class="muted attachment-empty">Não há pagamento registrado neste mês.</p>${finance.balance(row)!==0?act(finance.balance(row)===null?"Informar valor":"Marcar como pago","finance-status","check","secondary",row.id):""}`}
 ${previous.length?`<details class="optional-fields"><summary>Comprovantes de registros anteriores</summary><p class="muted">Os registros foram corrigidos. Estes arquivos não comprovam a situação atual.</p><div class="file-list">${previous.map(r=>paymentFileRow(r)).join("")}</div></details>`:""}</section>
 <details class="attachment-group"><summary>Contas e documentos ${g.accounts.length?"("+g.accounts.length+")":""}</summary><div class="document-toolbar">${act("Anexar conta","file-upload","plus","secondary small",row.id,'data-kind="conta"')}</div>${g.accounts.length?`<div class="file-list">${g.accounts.map(f=>fileRow(f,"Conta / documento")).join("")}</div>`:'<p class="muted attachment-empty">Nenhuma conta anexada.</p>'}</details>
 ${active.length?`<div class="modal-actions">${act("Ver registro","finance-history","history","secondary small",row.id)}</div>`:""}`;
}
function tenantDocumentsMarkup(context,groups,files){
 const prop=context.propertyId||"";
 const general=files.filter(f=>f.kind==="documento"||(f.kind==="contrato"&&(!prop||find("locacoes",f.leaseId)?.propertyId===prop)));
 const visible=groups.filter(g=>g.accounts.length||g.receipts.length);
 const houses=new Map();
 for(const g of visible){const l=find("locacoes",g.charge.leaseId),id=l?.propertyId||"";
  if(!houses.has(id))houses.set(id,{name:l?currentProperty(l):"Imóvel",groups:[]});houses.get(id).groups.push(g)}
 return `<div class="doc-filters">${select("Imóvel","docs-property",propertyOptions(context.tenantId),prop)}${field("Mês de referência","docs-month","month",'min="1900-01" max="9999-12"',context.month)}</div>
 <div class="document-toolbar"><span class="muted">${uniqueFileCount(visible,general)} arquivo(s)</span>${act("Anexar documento","file-upload","plus","secondary small",context.tenantId,'data-kind="documento"')}</div>
 <section class="attachment-group"><h3>Financeiro · ${esc(finance.monthLabel(context.month))}</h3>
 ${houses.size?[...houses.values()].sort((a,b)=>a.name.localeCompare(b.name,"pt-BR")).map(h=>`<div class="attachment-house"><h4>${icon("house",17)} ${esc(h.name)}</h4>${h.groups.sort((a,b)=>a.charge.label.localeCompare(b.charge.label,"pt-BR")).map(g=>`<div class="attachment-category"><h5>${esc(g.charge.label)}</h5><div class="file-list">${g.accounts.map(f=>fileRow(f,"Conta / documento")).join("")}${g.receipts.filter(r=>!r.payment.reversedBy).map(r=>paymentFileRow(r,g.charge.id)).join("")}${dedupeReceipts(g.receipts.filter(r=>r.payment.reversedBy&&!g.receipts.some(a=>!a.payment.reversedBy&&a.fileId===r.fileId))).map(r=>paymentFileRow(r)).join("")}</div></div>`).join("")}</div>`).join(""):'<p class="muted attachment-empty">Nenhum anexo financeiro neste período.</p>'}</section>
 <section class="attachment-group"><h3>Contratos e documentos pessoais</h3>${general.length?`<div class="file-list">${general.map(f=>fileRow(f,fileKinds[f.kind],f.leaseId?currentProperty(find("locacoes",f.leaseId)||{propertyName:"Imóvel"}):"")).join("")}</div>`:'<p class="muted attachment-empty">Nenhum documento cadastrado.</p>'}</section>`;
}
function forgetTenantFiles(tenantId){tenantFileCache.delete(tenantId);tenantFileJobs.delete(tenantId)}
async function tenantFiles(uid,tenantId){
 if(tenantFileCache.has(tenantId))return tenantFileCache.get(tenantId);
 if(tenantFileJobs.has(tenantId))return tenantFileJobs.get(tenantId);
 const epoch=financeEpoch,job=db.listFiles(uid,tenantId);
 tenantFileJobs.set(tenantId,job);
 try{const files=await job;if(state.user?.uid===uid&&financeEpoch===epoch&&tenantFileJobs.get(tenantId)===job)tenantFileCache.set(tenantId,files);return files}
 finally{if(tenantFileJobs.get(tenantId)===job)tenantFileJobs.delete(tenantId)}
}
async function documentMonth(uid,month){
 if(monthCache.get(month)?.ready)return monthCache.get(month).rows;
 if(financeJobs.has(month)){await financeJobs.get(month);if(state.user?.uid!==uid)throw new Error("Sessão encerrada.");if(monthCache.get(month)?.ready)return monthCache.get(month).rows}
 const annual=yearCache.get(month.slice(0,4));if(annual)return annual.filter(r=>r.competencia===month);
 if(docMonthCache.has(month))return docMonthCache.get(month);
 if(docMonthJobs.has(month))return docMonthJobs.get(month);
 const epoch=financeEpoch,job=db.loadCharges(uid,month);docMonthJobs.set(month,job);
 try{const rows=await job;if(state.user?.uid===uid&&financeEpoch===epoch&&docMonthJobs.get(month)===job)docMonthCache.set(month,rows);return rows}
 finally{if(docMonthJobs.get(month)===job)docMonthJobs.delete(month)}
}
async function showDocuments(context){
 if(!context||!state.user)return;
 const uid=state.user.uid,token=state.generation;
 if(context.kind==="documento")context={...context,month:context.month||financeMonth,propertyId:context.propertyId??financeProperty};
 const title=context.kind==="conta"?"Comprovantes e contas":context.kind==="contrato"?"Arquivos do contrato":"Documentos do inquilino";
 currentDocContext=context;
 modal(title,'<div class="loading-state"><span class="spinner"></span>Carregando arquivos…</div>',context.kind==="documento");
 const version=modalVersion;
 const active=()=>state.generation===token&&state.user?.uid===uid&&modalVersion===version&&dialog.open;
 try{
  let all,markup;
  if(context.kind==="conta"){
   const row=rowById(context.chargeId);if(!row)throw new Error("Lançamento indisponível.");
   const [direct,payments]=await Promise.all([tenantFileCache.has(context.tenantId)?Promise.resolve(tenantFileCache.get(context.tenantId).filter(f=>f.chargeId===context.chargeId)):db.listFiles(uid,context.tenantId,context.chargeId),row.lastPaymentId||row.paidCents||row.lateState?paymentHistory(context.chargeId):Promise.resolve([])]);
   if(!active())return;
   const cachedFiles=tenantFileCache.get(context.tenantId)||[],known=[...direct,...cachedFiles.filter(f=>!direct.some(d=>d.id===f.id))],have=new Set(known.map(f=>f.id)),ids=[...new Set(payments.filter(p=>p.kind==="pagamento").flatMap(receiptIds).filter(id=>!have.has(id)))];
   const linked=await Promise.allSettled(ids.map(id=>db.getFileMetadata(uid,id,context.tenantId)));
   all=[...known,...linked.filter(x=>x.status==="fulfilled"&&x.value).map(x=>x.value)];
   const [group]=groupChargeFiles([row],all,new Map([[row.id,payments]]));
   markup=chargeDocumentsMarkup(group,context);if(visibleFinance())render();
  }else if(context.kind==="contrato"){
   all=await tenantFiles(uid,context.tenantId);
   const files=all.filter(f=>f.kind==="contrato"&&f.leaseId===context.leaseId);
   markup=`<div class="document-toolbar"><span class="muted">${files.length} arquivo(s)</span>${act("Anexar contrato","file-upload","plus","primary small",context.leaseId,'data-kind="contrato"')}</div>${files.length?`<div class="file-list">${files.map(f=>fileRow(f,"Contrato")).join("")}</div>`:emptyBlock("paperclip","Nenhum contrato anexado.")}`;
  }else{
   const [files,charges]=await Promise.all([tenantFiles(uid,context.tenantId),documentMonth(uid,context.month)]);
   if(!active())return;
   const rows=charges.filter(r=>matchesFinance(find("locacoes",r.leaseId),context.tenantId,context.propertyId));
   // Only query payment subcollections when a charge actually has history;
   // binary file chunks are fetched solely when the user opens a file.
   const paid=rows.filter(r=>r.lastPaymentId||r.paidCents>0||r.lateState);
   const entries=await Promise.all(paid.map(async r=>[r.id,await paymentHistory(r.id)]));
   markup=tenantDocumentsMarkup(context,groupChargeFiles(rows,files,new Map(entries)),files);
  }
  if(!active())return;
  currentDocContext=context;
  modal(title,`<div class="stack">${markup}</div>`,context.kind==="documento");
 }catch(e){if(active())message("Arquivos indisponíveis",db.dataError(e))}
}
let currentDocContext=null;
function openUpload(context,paymentId=""){
 if(!context)return;const previous=currentDocContext;currentDocContext=context.kind==="documento"&&previous?.kind==="documento"&&previous.tenantId===context.tenantId?{...context,month:previous.month,propertyId:previous.propertyId}:context;
 modal(paymentId?"Anexar comprovante":context.kind==="conta"?"Anexar conta":context.kind==="contrato"?"Anexar contrato":"Anexar documento",`<form id="attachment-form" class="stack"><input type="hidden" name="kind" value="${esc(context.kind)}"><input type="hidden" name="tenantId" value="${esc(context.tenantId)}"><input type="hidden" name="leaseId" value="${esc(context.leaseId||"")}"><input type="hidden" name="chargeId" value="${esc(context.chargeId||"")}"><input type="hidden" name="paymentId" value="${esc(paymentId)}">${fileField(paymentId?"Comprovante recebido":"Arquivo","",true)}${formError("record-error")}${formActions("Anexar arquivo")}</form>`);
}
function openPaymentUpload(id,paymentId){const c=fileContextForCharge(id);if(c)openUpload({...c,kind:"comprovante"},paymentId)}
async function uploadFromForm(form,uid,context){
 const file=form.querySelector('input[type="file"]')?.files?.[0];
 if(!file)return null;
 if(form._file===file&&form._savedFile)return form._savedFile;
 const progress=form.querySelector(".file-progress");
 if(progress)progress.textContent="Enviando arquivo…";
 const out=await db.uploadFile(uid,file,context,(i,n)=>{if(progress)progress.textContent="Enviando arquivo… "+Math.round(i/n*100)+"%"});
 if(state.user?.uid===uid)forgetTenantFiles(context.tenantId);form._file=file;form._savedFile=out;if(progress)progress.textContent="Arquivo enviado.";
 return out;
}
async function uploadReceiptsFromForm(form,uid,context,multiple=false){
 const generation=state.generation,files=Array.from(form.querySelector('input[type="file"]')?.files||[]);
 if(!files.length)return [];
 if(files.length>(multiple?MAX_RECEIPTS:1))throw new Error(multiple?"Selecione até quatro comprovantes.":"Selecione um comprovante para o grupo.");
 if(files.some(f=>!f.size||f.size>4*1024*1024))throw new Error("Cada arquivo precisa ter até 4 MB.");
 const progress=form.querySelector(".file-progress");
 form._receipts ||= new Map();
 const result=[];
 for(const [i,file] of files.entries()){
  if(!sessionMatches(uid,generation))throw new Error("Sessão encerrada.");
  let out=form._receipts.get(file);
  if(!out){
   out=await db.uploadFile(uid,file,context,(j,n)=>{if(progress)progress.textContent=`Arquivo ${i+1} de ${files.length} · ${Math.round(j/n*100)}%`});
   if(!sessionMatches(uid,generation))throw new Error("Sessão encerrada.");
   form._receipts.set(file,out);forgetTenantFiles(context.tenantId);
  }
  result.push(out);
 }
 if(progress)progress.textContent="Comprovantes enviados.";
 return result;
}
async function submitAttachment(form,f){
 const uid=state.user?.uid,token=state.generation;if(!uid)return;
 const context={kind:String(f.get("kind")),tenantId:String(f.get("tenantId")),leaseId:String(f.get("leaseId")||"")||null,chargeId:String(f.get("chargeId")||"")||null},paymentId=String(f.get("paymentId")||"");
 busy(form,true);setError("record-error","");
 try{
  const file=await uploadFromForm(form,uid,context);if(!file)throw new Error("Selecione um arquivo.");
  if(!sessionMatches(uid,token))return;
  if(paymentId){await db.attachPaymentFile(uid,context.chargeId,paymentId,file.id);if(sessionMatches(uid,token))forgetPayments(context.chargeId)}
  if(state.generation!==token||state.user?.uid!==uid)return;
  notify("Arquivo anexado.");if(paymentId)showDocuments(fileContextForCharge(context.chargeId));else showDocuments({...context,month:currentDocContext?.month,propertyId:currentDocContext?.propertyId});
 }catch(e){if(state.generation===token)setError("record-error",db.dataError(e))}
 finally{busy(form,false)}
}
async function downloadReceipt(id,button){
 const uid=state.user?.uid,token=state.generation,version=modalVersion;if(!uid)return;
 button.disabled=true;
 try{const file=await db.openFile(uid,id);if(sessionMatches(uid,token)&&dialog.open&&version===modalVersion)downloadBlob(file.blob,file.name)}
 catch(e){if(sessionMatches(uid,token)&&version===modalVersion)notify(db.dataError(e),"danger")}
 finally{button.disabled=false}
}
let removalContext=null;
function showReceiptRemoval(chargeId,paymentId,fileId){
 const context=currentDocContext;
 if(!context||!chargeId||!paymentId||!fileId)return;
 removalContext={...context};
 modal("Remover comprovante",`<form id="receipt-removal-form" class="stack"><p>Retirar este comprovante deste pagamento?</p><p class="muted">O pagamento e o valor registrado não serão alterados. O original ficará preservado na cópia de segurança. Se estiver vinculado a outra despesa, continuará disponível nela.</p><input type="hidden" name="chargeId" value="${esc(chargeId)}"><input type="hidden" name="paymentId" value="${esc(paymentId)}"><input type="hidden" name="fileId" value="${esc(fileId)}">${formError("record-error")}<div class="modal-actions">${act("Cancelar","file-remove-cancel")}<button type="submit" class="btn danger-button">Remover comprovante</button></div></form>`);
}
async function submitReceiptRemoval(form,f){
 const uid=state.user?.uid,token=state.generation,version=modalVersion,context=removalContext;if(!uid||!context)return;
 const chargeId=String(f.get("chargeId")),paymentId=String(f.get("paymentId")),fileId=String(f.get("fileId"));
 busy(form,true);setError("record-error","");
 try{
  await db.detachPaymentFile(uid,chargeId,paymentId,fileId);
  if(!sessionMatches(uid,token))return;
  forgetPayments(chargeId);
  if(version===modalVersion&&dialog.open){notify("Comprovante removido deste pagamento.");await showDocuments(context)}
 }catch(e){if(sessionMatches(uid,token)&&version===modalVersion)setError("record-error",db.dataError(e))}
 finally{busy(form,false)}
}
async function showFile(id,back){
 if(!state.user)return;const uid=state.user.uid,token=state.generation;fileBack=back;
 modal("Visualizar arquivo",'<div class="loading-state"><span class="spinner"></span>Carregando arquivo…</div>',true);
 const version=modalVersion;
 try{
  const file=await db.openFile(uid,id);
  if(state.generation!==token||modalVersion!==version||!dialog.open)return;
  const url=URL.createObjectURL(file.blob);
  let share=null;
  try{const original=new File([file.blob],file.name,{type:file.contentType});if(typeof navigator.share==="function"&&navigator.canShare?.({files:[original]}))share={files:[original]}}catch{}
  modal("Visualizar arquivo",`<div class="file-view"><strong>${esc(file.name)}</strong>${file.contentType==="application/pdf"?`<div class="pdf-preview" id="pdf-preview"><div class="pdf-toolbar"><button type="button" class="icon-btn" data-pdf-prev aria-label="Página anterior" disabled>${icon("left",18)}</button><span data-pdf-count>PDF</span><button type="button" class="icon-btn" data-pdf-next aria-label="Próxima página" disabled>${icon("right",18)}</button></div><div class="pdf-page"><p class="muted" role="status" data-pdf-status>Carregando PDF…</p><canvas hidden aria-label="Página do PDF"></canvas></div></div>`:`<img src="${esc(url)}" alt="Arquivo anexado">`}</div><div class="modal-actions">${act("Voltar","file-back","left","secondary")}${share?act("Compartilhar","file-share","share","secondary"):""}<a class="btn primary" href="${esc(url)}" download="${esc(file.name)}">${icon("download",18)} Baixar arquivo</a></div>`,true);
  previewUrl=url;sharePayload=share;
  if(file.contentType==="application/pdf"){const root=document.getElementById("pdf-preview");if(root)pdfPreview=createPdfPreview(file.blob,root)}
 }catch(e){if(state.generation===token&&modalVersion===version&&dialog.open)message("Arquivo indisponível",db.dataError(e))}
}
async function shareOriginal(){
 if(!sharePayload)return;
 try{await navigator.share(sharePayload)}catch(e){if(e?.name!=="AbortError")notify("Não foi possível compartilhar. Baixe o arquivo e envie pelo WhatsApp.","danger")}
}
const paymentCache=new Map(),tenantFileCache=new Map(),yearCache=new Map(),paymentJobs=new Map(),tenantFileJobs=new Map();
function forgetPayments(id){paymentCache.delete(id);paymentJobs.delete(id)}
async function paymentHistory(id,force=false){
 if(!force&&paymentCache.has(id))return paymentCache.get(id);
 if(!force&&paymentJobs.has(id))return paymentJobs.get(id);
 const uid=state.user.uid,epoch=financeEpoch,job=db.loadPayments(uid,id);paymentJobs.set(id,job);
 try{const rows=await job;if(state.user?.uid===uid&&financeEpoch===epoch&&paymentJobs.get(id)===job)paymentCache.set(id,rows);return rows}
 finally{if(paymentJobs.get(id)===job)paymentJobs.delete(id)}
}
async function showPayments(id){
 const row=rowById(id);if(!row)return;
 modal("Registros de pagamento",'<div class="loading-state"><span class="spinner"></span>Carregando…</div>');
 const version=modalVersion;
 try{
  const rows=await paymentHistory(id);
  if(!dialog.open||modalVersion!==version)return;
  const active=rows.filter(p=>p.kind==="pagamento"&&!p.reversedBy);
  modal("Registros de pagamento",`${contextLabel(row)}${active.length?`<div class="payment-history">${active.map(p=>`<div><div><strong>${fmt(p.amountCents)}</strong><small>${m.dateLabel(p.date)}${p.method!=="outro"?" · "+esc(methods[p.method]||p.method):""}</small>${p.note?`<small>${esc(p.note)}</small>`:""}</div><div class="history-actions">${receiptIds(p).length?act("Comprovantes ("+receiptIds(p).length+")","finance-bill","paperclip","secondary small",id):act("Anexar","file-payment-upload","paperclip","secondary small",id,`data-payment="${esc(p.id)}"`)}${row.lateState?.lastActivePaymentId===p.id?iconAct("Corrigir pagamento","finance-correction","edit",id):""}</div></div>`).join("")}</div>`:emptyBlock("history","Nenhum pagamento registrado.")}${row.paidCents?`<div class="modal-actions">${act("Marcar como não pago","finance-unpaid","history","secondary",id)}</div>`:""}`);
 }catch(e){if(dialog.open&&modalVersion===version)message("Pagamentos indisponíveis",db.dataError(e))}
}
let correctionContext=null;
function showUnpaid(id){
 const row=rowById(id);if(!row?.paidCents)return;
 modal("Marcar como não pago",`${contextLabel(row)}<p>Esta despesa voltará a constar como não paga. Os comprovantes anteriores serão preservados no histórico. </p><form id="unpaid-form" class="stack">${hiddenId(id)}${formError("record-error")}${formActions("Marcar não pago")}</form>`);
}
async function showCorrection(id){
 const row=rowById(id);if(!row?.paidCents)return;
 modal("Corrigir pagamento",'<div class="loading-state"><span class="spinner"></span>Carregando…</div>');
 const version=modalVersion;
 try{
  const rows=await paymentHistory(id);
  if(!dialog.open||modalVersion!==version)return;
  const p=rows.find(r=>r.id===row.lateState?.lastActivePaymentId&&r.kind==="pagamento"&&!r.reversedBy);
  if(!p){modal("Corrigir pagamento",`${contextLabel(row)}<p>Para corrigir este registro antigo, marque como não pago e registre novamente.</p><div class="modal-actions">${act("Marcar não pago","finance-unpaid","history","primary",id)}</div>`);return}
  const prior={...row,paidCents:row.paidCents-p.principalCents,lateState:p.lateBefore||null};
  correctionContext={row,original:p,prior,policy:p.lateAfter.policy};
  modal("Corrigir pagamento",`<form id="correction-form" class="stack">${hiddenId(id)}${contextLabel(row)}${field("Data em que foi pago","paymentDate","date",`required max="${m.today()}"`,p.date)}${cashField("Valor pago (R$)","paymentAmount",p.principalCents)}
  ${row.key==="aluguel"&&row.flow==="receber"?`<details class="optional-fields" ${p.calculatedFeeCents?"open":""}><summary>Juros e encargos <span id="correction-fee">${fmt(p.feeCents)}</span></summary><div class="stack">${select("Cobrar juros","correctionMode",optionList(late.modes),p.lateMode)}<div id="correction-negotiated" ${p.lateMode==="negociado"?"":"hidden"}>${cashField("Valor negociado (R$)","correctionNegotiated",p.feeCents)}</div></div></details>`:'<input type="hidden" name="correctionMode" value="sem">'}
  <div class="payment-total grand-total"><span>Total</span><strong id="correction-total">${fmt(p.amountCents)}</strong></div>
  ${receiptIds(p).length?`<div class="receipt-choice">${icon("paperclip",17)} <span>${receiptIds(p).length} comprovante(s) atual(is)</span></div><label class="check-line"><input type="checkbox" name="removeReceipt"> Retirar comprovantes do registro atual</label>`:""}
  ${fileField(receiptIds(p).length?"Substituir comprovantes (opcional)":"Anexar comprovantes (opcional)","Os anteriores ficam no histórico.",false,true)}
  <details class="optional-fields"><summary>Forma de pagamento e observações ${icon("down",15)}</summary><div class="stack">${select("Forma de pagamento (opcional)","method",optionList(methods),p.method||"outro")}${textarea("Observações","notes",p.note,1000)}</div></details>${formError("record-error")}${formActions("Salvar correção")}</form>`);
 }catch(e){if(dialog.open&&modalVersion===version)message("Pagamento indisponível",db.dataError(e))}
}
function correctionValues(form){
 const f=new FormData(form),c=correctionContext;
 if(!c||c.row.id!==f.get("recordId"))throw new Error("Abra novamente este pagamento.");
 const date=String(f.get("paymentDate")),amount=m.parseMoney(f.get("paymentAmount")||"0"),mode=String(f.get("correctionMode")||"sem"),negotiated=m.parseMoney(f.get("correctionNegotiated")||"0");
 const plan=late.paymentPlan(c.prior,c.policy,date,amount,mode,negotiated,"preview");
 return {date,amount,mode,negotiated,expectedBalance:late.principal(c.prior),expectedFee:plan.calculatedFeeCents,method:String(f.get("method")||"outro"),note:m.clean(f.get("notes"),1000),plan,attachmentId:f.get("removeReceipt")==="on"?null:undefined};
}
function updateCorrection(){
 const form=document.querySelector("#correction-form");if(!form)return;
 const wrap=document.getElementById("correction-negotiated");if(wrap)wrap.hidden=form.querySelector('[name="correctionMode"]').value!=="negociado";
 try{const v=correctionValues(form);document.getElementById("correction-total").textContent=fmt(v.plan.amountCents);const el=document.getElementById("correction-fee");if(el)el.textContent=fmt(v.plan.feeCents)}catch{document.getElementById("correction-total").textContent="—"}
}
function patchFinance(rows,month){touchMonth(month);const c=monthCache.get(month);if(c?.rows){for(const row of rows){const i=c.rows.findIndex(x=>x.id===row.id);if(i<0)c.rows.push(row);else c.rows[i]=row;selectedCharges.delete(row.id);forgetPayments(row.id)}syncYearMonth(month,c.rows)}else{yearCache.delete(month.slice(0,4))}}
async function submitFinance(form,f){
 const uid=state.user?.uid,token=state.generation,month=financeMonth,id=String(f.get("recordId")||"");if(!uid||!state.ready)return;
 busy(form,true);setError("record-error","");
 try{
  let patch,msg,afterPay=false,historyPatch=[];
  if(form.id==="charge-form"){
   const old=id?rowById(id):null;if(old?.fixed||old?.paidCents)f.set("flow",old.flow);
   const vals=finance.manualValues(f,old);patch=[await db.saveCharge(uid,id,old?.leaseId||String(f.get("leaseId")),month,vals)];msg="Despesa salva.";afterPay=f.get("afterSave")==="pay";
  }else if(form.id==="payment-form"){
   const date=String(f.get("paymentDate")),ids=f.getAll("chargeId");const items=ids.map((id,i)=>{const row=rowById(id),amount=m.parseMoney(f.get("payment"+i)||"0"),mode=String(f.get("feeMode"+i)||"sem"),negotiated=m.parseMoney(f.get("feeNegotiated"+i)||"0");if(!row)throw new Error("Atualize os registros.");const plan=late.paymentPlan(row,feePolicy(row),date,amount,mode,negotiated,"preview");return {id,amount,mode,negotiated,expectedBalance:late.principal(row),expectedFee:plan.calculatedFeeCents}});
   const tenantIds=new Set(ids.map(id=>find("locacoes",rowById(id)?.leaseId)?.tenantId));
   const hasFile=!!form.querySelector('input[type="file"]')?.files?.length;
   if(hasFile&&tenantIds.size!==1)throw new Error("Para compartilhar um comprovante, selecione pagamentos do mesmo inquilino.");
   const originals=hasFile?await uploadReceiptsFromForm(form,uid,{kind:"comprovante",tenantId:[...tenantIds][0]},ids.length===1):[];
   if(!sessionMatches(uid,token))return;
   const completeHistory=new Map(ids.map(id=>[id,paymentCache.has(id)?paymentCache.get(id):(rowById(id)?.lastPaymentId||rowById(id)?.paidCents)?null:[]]));
   const result=await db.registerPayments(uid,items,date,String(f.get("method")||"outro"),m.clean(f.get("notes"),1000),originals[0]?.id||null,originals.slice(1).map(x=>x.id));patch=result.patch;
   msg=patch.some(x=>finance.balance(x)>0)?"Pagamento parcial registrado.":"Marcado como pago.";
   if(originals.length)msg+=" "+originals.length+" comprovante(s) salvo(s).";
   historyPatch=result.payments.map(p=>({id:p.chargeId,rows:completeHistory.get(p.chargeId)?[p,...completeHistory.get(p.chargeId)]:null}));
  }else if(form.id==="correction-form"){
   const values=correctionValues(form),ctx=correctionContext,hasFile=!!form.querySelector('input[type="file"]')?.files?.length;
   if(hasFile){const l=find("locacoes",ctx.row.leaseId),files=await uploadReceiptsFromForm(form,uid,{kind:"comprovante",tenantId:l.tenantId},true);values.attachmentId=files[0].id;values.extraReceiptIds=files.slice(1).map(f=>f.id)}
   if(!sessionMatches(uid,token))return;
   patch=[await db.correctPayment(uid,id,ctx.original.id,values)];msg="Pagamento corrigido.";
  }else if(form.id==="unpaid-form"){
   const row=rowById(id);if(!row)throw new Error("Atualize os registros.");
   const history=await paymentHistory(id,true);if(!sessionMatches(uid,token))return;
   const changed=[];
   try{patch=[await db.markUnpaid(uid,row,history,next=>{changed.push(next);if(!sessionMatches(uid,token))throw new Error("Sessão encerrada.");patchFinance([next],month)})]}catch(e){if(changed.length&&sessionMatches(uid,token)){render();throw new Error("Alguns pagamentos foram corrigidos. Tente novamente para concluir os restantes.")}throw e}
   msg="Despesa marcada como não paga.";
  }else{throw new Error("Operação indisponível.")}
  if(state.generation!==token||state.user?.uid!==uid)return;
  patchFinance(patch,month);for(const h of historyPatch)if(h.rows)paymentCache.set(h.id,h.rows);if(dialog.open)closeModal();render();notify(msg);if(afterPay&&finance.balance(patch[0])>0)showPayment([patch[0].id]);
 }catch(e){if(e?.code)console.warn("[LocaFácil] Financeiro:",form.id,e.code);if(state.generation===token)setError("record-error",db.dataError(e))}
 finally{busy(form,false)}
}

async function showYear(){
 const uid=state.user?.uid,token=state.generation,year=financeMonth.slice(0,4),tenantId=state.detail?.kind==="inquilinos"?state.detail.id:state.detail?.kind==="imoveis"?"":financeTenant;
 if(!uid)return;
 modal("Histórico de "+year,`<div class="loading-state"><span class="spinner"></span>Carregando…</div>`,true);
 const version=modalVersion,epoch=financeEpoch,live=()=>sessionMatches(uid,token)&&epoch===financeEpoch&&dialog.open&&modalVersion===version;
 try{
  const all=await getYearCharges(year);if(!live())return;
  const rows=all.filter(x=>matchesFinance(find("locacoes",x.leaseId),tenantId));
  for(const x of rows.filter(r=>r.key==="aluguel"&&r.flow==="receber"&&!r.lateState&&finance.balance(r)>0)){const c=contractOf(x.leaseId);if(c&&c.eventId!==x.snapshotEventId&&!historyCache.has(c.eventId)){const h=await db.loadContractHistory(uid,x.leaseId);if(!live())return;historyCache.set(c.eventId,h)}}
  if(!live())return;
  const summary=finance.totals(rows,feeOpen);
  modal("Histórico de "+year,`<div class="form-grid"><div class="lease-context"><small>Recebido no ano de referência</small><strong>${fmt(summary.received)}</strong></div><div class="lease-context"><small>A receber</small><strong>${fmt(summary.open)}</strong></div></div><div class="year-grid">${Array.from({length:12},(_,i)=>{
   const month=year+"-"+String(i+1).padStart(2,"0"),items=rows.filter(x=>x.competencia===month),sum=finance.totals(items,feeOpen);
   const label=!items.length?"Sem lançamentos":items.some(x=>finance.status(x).tone==="danger")?"Em atraso":items.some(x=>finance.balance(x)>0)?"Pendente":sum.unknown?"A informar":"Quitado";
   return `<button type="button" class="year-cell" data-action="finance-year-month" data-id="${month}"><strong>${esc(finance.monthLabel(month).split(" de ")[0])}</strong><small>${label}</small><span>${fmt(sum.received)} recebido(s)</span>${icon("right",15)}</button>`;
  }).join("")}</div>`,true);
 }catch(e){if(live())message("Histórico indisponível",db.dataError(e))}
}
const handlers={
 "finance-mode":b=>{financeMode=["pendencias","relatorios"].includes(b.dataset.id)?b.dataset.id:"movimentos";if(financeMode==="pendencias")pendingContracts=false;render();loadVisibleFinance()},
 "report-refresh":()=>loadReportYear(true),"report-csv":exportReportCsv,"report-print":printReport,
 "backup-open":showBackup,"backup-cancel":cancelBackup,
 "open-pending":()=>openPending(false),"open-contract-notices":()=>openPending(true),
 "pending-status":b=>{if(Object.hasOwn(pending.filters,b.dataset.id)){pendingFilter.status=b.dataset.id;render()}},
 "pending-refresh":()=>{if(state.user&&!state.loading&&!yearJobs.has(pendingFilter.year)){loadPendingYear(true)}},
 "pending-open":b=>openPendingMonth(b.dataset.id,b.dataset.month,b.dataset.charge),
 "pending-remind":b=>showReminder(b.dataset.id,b.dataset.month),"reminder-copy":copyReminder,

 "profile-tab":b=>{detailTab=b.dataset.id;render();loadVisibleFinance()}, "go-properties":()=>route("imoveis"),"go-tenants":()=>route("inquilinos"), "home-finance":()=>{financeMonth=finance.currentMonth();route("financeiro")}, "home-overdue":()=>{financeMonth=finance.currentMonth();route("financeiro");financeStatus="atraso";render()}, "home-unknown":()=>{financeMonth=finance.currentMonth();route("financeiro");financeStatus="semvalor";render()}, "filter-unknown":()=>{financeStatus=financeStatus==="semvalor"?"todos":"semvalor";render()}, "finance-detail":b=>showExpense(b.dataset.id),"finance-status":b=>showStatus(b.dataset.id),"finance-group":b=>showGroup(b.dataset.id),
 "finance-bill":b=>showDocuments(docContext("conta",b.dataset.id)),
 "tenant-files":b=>showDocuments(docContext("documento",b.dataset.id)),
 "contract-files":b=>showDocuments(docContext("contrato",b.dataset.id)),
 "file-upload":b=>openUpload(docContext(b.dataset.kind,b.dataset.id)),
 "file-payment-upload":b=>openPaymentUpload(b.dataset.id,b.dataset.payment),
 "file-view-payment":b=>showFile(b.dataset.file,()=>showPayments(b.dataset.id)),
 "file-view-doc":b=>{const context=currentDocContext;showFile(b.dataset.id,()=>showDocuments(context))},
 "file-back":()=>fileBack?.(),"file-share":shareOriginal,
 "file-download-doc":b=>downloadReceipt(b.dataset.id,b),
 "file-remove-receipt":b=>showReceiptRemoval(b.dataset.charge,b.dataset.payment,b.dataset.id),
 "file-remove-cancel":()=>{if(removalContext)showDocuments(removalContext)},
 "finance-year":showYear,"finance-year-month":b=>{closeModal();changeMonth(b.dataset.id)},
 "month-prev":()=>stepMonth(-1),"month-next":()=>stepMonth(1),"finance-reload":()=>refresh(),"finance-generate":()=>loadMonth(financeMonth,true,true),"finance-new":()=>showCharge(),"finance-edit":b=>showCharge(b.dataset.id),"finance-pay":b=>showPayment([b.dataset.id]),"finance-history":b=>showPayments(b.dataset.id),"finance-unpaid":b=>showUnpaid(b.dataset.id),"finance-correction":b=>showCorrection(b.dataset.id),
 reset:showReset,"change-password":showPassword,"close-modal":()=>{pendingDraft=null;dialog.close()},
 "draft-back":()=>{const d=pendingDraft;if(!d)return;if(d.tenant)showTenant("",d.propertyId,d);else showLease({propertyId:d.propertyId,tenantId:d.tenantId,draft:d.lease});},
 collapse:()=>{state.compact=!state.compact;render()},refresh,
 notifications:showNotifications,
 logout:()=>modal("Sair da conta",`<p class="muted">Deseja encerrar esta sessão?</p><div class="modal-actions">${act("Cancelar","close-modal")}${act("Sair","confirm-logout","logout","primary")}</div>`),
 "confirm-logout":async()=>{try{await auth.logout();if(dialog.open)dialog.close()}catch(e){notify(auth.errorMessage(e),"danger")}},
 "toggle-password":b=>{const input=document.getElementById(b.dataset.target);if(!input)return;const show=input.type==="password";input.type=show?"text":"password";b.innerHTML=icon(show?"eyeoff":"eye",19);b.setAttribute("aria-label",show?"Ocultar senha":"Mostrar senha")},
 "new-property":()=>showProperty(),"edit-property":b=>showProperty(b.dataset.id),
 "new-tenant":()=>{pendingDraft=null;showTenant()},"edit-tenant":b=>showTenant(b.dataset.id),
 "view-property":b=>detail("imoveis",b.dataset.id),"view-tenant":b=>detail("inquilinos",b.dataset.id),
 "new-lease":()=>showLease(),"new-lease-property":b=>showLease({propertyId:b.dataset.id}),"new-lease-tenant":b=>showLease({tenantId:b.dataset.id}),
 "view-lease":b=>showLeaseDetail(b.dataset.id),"edit-lease":b=>showLease({id:b.dataset.id}),"end-lease":b=>showEndLease(b.dataset.id),
 "view-contract":b=>showContract(b.dataset.id),"new-contract":b=>showContractEditor(b.dataset.id,"cadastro"),"edit-contract":b=>showContractEditor(b.dataset.id,"edicao"),"renew-contract":b=>showContractEditor(b.dataset.id,"renovacao"),"adjust-contract":b=>showContractEditor(b.dataset.id,"reajuste"),"addendum-contract":b=>showContractEditor(b.dataset.id,"aditivo"),"contract-history":b=>showContractHistory(b.dataset.id), "add-extra":addExtra,"remove-extra":removeExtra,"lookup-cep":()=>lookupCEP(true),
 "back-list":()=>route(state.route)
};
document.addEventListener("click",e=>{const b=e.target.closest("[data-action],[data-route]");if(!b)return;if(dialog.open&&dialogContent.querySelector('form[data-busy="true"]')&&b.dataset.action!=="backup-cancel")return;if(b.dataset.route){route(b.dataset.route);return}handlers[b.dataset.action]?.(b)});
function updateFilter(){const kind=state.route;if(!["imoveis","inquilinos"].includes(kind)||state.detail)return;const results=document.querySelector("#record-results"),counter=document.querySelector("#record-count");if(results)results.innerHTML=resultCards(kind);if(counter)counter.textContent=filtered(kind).length+" de "+state.data[kind].length}
document.addEventListener("input",e=>{const target=e.target;if(target.id==="record-search"){state.filter[state.route].query=target.value;updateFilter();return}if(target.dataset.mask){const fn={cpf:m.cpfMask,phone:m.phoneMask,cep:m.cepMask,money:m.moneyMask,percent:m.percentMask,letters:m.letters,numeric:m.numeric}[target.dataset.mask];if(fn)target.value=fn(target.value)}if(target.id==="baseCents"&&target.closest("#charge-form")&&m.parseMoney(target.value||"0")>0){const unknown=target.closest("#charge-form").querySelector('input[name="unknown"]');if(unknown)unknown.checked=false}if(target.id==="cep"&&target.closest("#property-form"))lookupCEP(false);if(["termStart","years","months"].includes(target.id))updateTermEnd();if(target.closest?.("#payment-form"))updatePaymentQuote();if(target.closest?.("#correction-form"))updateCorrection()});
document.addEventListener("toggle",e=>{if(e.target.isConnected&&e.target.matches?.(".pending-contracts"))pendingContracts=e.target.open},true);
document.addEventListener("change",e=>{const pid=e.target.id;if(pid==="report-year"){reportFilter.year=e.target.value;reportFilter.month="";render();loadReportYear();return}if(pid==="report-month"){reportFilter.month=e.target.value;render();return}if(pid==="report-tenant"){reportFilter.tenantId=e.target.value;reportFilter.propertyId="";render();return}if(pid==="report-property"){reportFilter.propertyId=e.target.value;render();return}if(pid==="pending-year"){pendingFilter.year=e.target.value;pendingFilter.month="";render();loadPendingYear();return}if(pid==="pending-month"){pendingFilter.month=e.target.value;render();return}if(pid==="pending-tenant"){pendingFilter.tenantId=e.target.value;pendingFilter.propertyId="";render();return}if(pid==="pending-property"){pendingFilter.propertyId=e.target.value;render();return}if(e.target.id==="docs-property"&&currentDocContext?.kind==="documento"){showDocuments({...currentDocContext,propertyId:e.target.value});return}if(e.target.id==="docs-month"&&currentDocContext?.kind==="documento"){if(finance.validMonth(e.target.value))showDocuments({...currentDocContext,month:e.target.value});return}if(e.target.id==="finance-status"){financeStatus=e.target.value;render();return}if(e.target.id==="finance-tenant"){financeTenant=e.target.value;financeProperty="";selectedCharges.clear();render();return}if(e.target.id==="finance-property"){financeProperty=e.target.value;selectedCharges.clear();render();return}if(e.target.id==="lateDefaultType")toggleLateDefaults();if(e.target.closest?.("#payment-form"))updatePaymentQuote();if(e.target.closest?.("#correction-form"))updateCorrection();if(e.target.id==="finance-month"){changeMonth(e.target.value);return}if(e.target.id==="record-filter"){state.filter[state.route].status=e.target.value;updateFilter()}if(["termStart","years","months"].includes(e.target.id))updateTermEnd();if(["internet","depositStatus","lateType"].includes(e.target.id))toggleContractFields();if(e.target.id.startsWith("extraKind"))toggleExtra(e.target.closest("[data-extra-row]"));if(e.target.id==="propertyId"){const p=find("imoveis",e.target.value),input=document.querySelector("#lease-form #rentCents,#tenant-form #rentCents");if(p&&input)input.value=m.moneyInput(p.rentCents)}});
function setError(id,text){const el=document.getElementById(id);if(el){el.textContent=text;el.hidden=!text}}
function busy(form,on){form.dataset.busy=on?"true":"false";const buttons=form.querySelectorAll?.("button")||[form.querySelector('[type="submit"]')];for(const b of buttons)if(b){b.disabled=on;b.setAttribute("aria-busy",String(on))}const close=form.isConnected!==false?dialogContent.querySelector('[data-action="close-modal"]'):null;if(close)close.disabled=on}
function prepareDraft(f,tenant){
 const propertyId=String(f.get("propertyId")||""),tenantId=String(f.get("tenantId")||""),p=find("imoveis",propertyId),t=tenant||find("inquilinos",tenantId);
 if(!p||m.propertyStatus(p)!=="disponivel"||!t)throw new Error("Selecione um imóvel disponível e o inquilino.");
 const data=m.leaseInput(f);if(tenant)data.notes="";
 pendingDraft={tenant,tenantId,propertyId,lease:{...data,id:"draft",propertyId,tenantId,propertyName:p.name,tenantName:t.name,status:"ativa"}};
 showContractEditor("draft","cadastro");
}
async function saveRecord(form,f){
 const uid=state.user?.uid,token=state.generation,id=String(f.get("recordId")||"");if(!uid||!state.ready||state.loading){setError("record-error","Aguarde o carregamento dos registros.");return}
 setError("record-error","");busy(form,true);
 try{
  let patch,notice;
  if(form.id==="property-form"){patch=await db.saveProperty(uid,id,m.propertyInput(f));notice=id?"Imóvel atualizado.":"Imóvel cadastrado."}
  else if(form.id==="tenant-form"){
   const tenant=m.tenantInput(f);
   if(!id){prepareDraft(f,tenant);return}
   patch=await db.saveTenant(uid,id,tenant);notice="Inquilino atualizado."}
  else if(form.id==="lease-form"){const data=m.leaseInput(f);if(!id){prepareDraft(f,null);return}patch=await db.editLease(uid,id,data);notice="Locação atualizada."}
  else if(form.id==="end-lease-form"){patch=await db.endLease(uid,id,String(f.get("endDate")||""),m.clean(f.get("endReason"),1000));notice="Locação encerrada. Histórico preservado."}
  if(state.user?.uid!==uid||state.generation!==token||!patch)return;
  patchData(patch);if(dialog.open)closeModal();render();notify(notice);
  if(patch.locacoes){invalidateFinance();ensureCurrentFinance()}
 }catch(e){if(state.user?.uid===uid&&state.generation===token)setError("record-error",db.dataError(e))}
 finally{busy(form,false)}
}
document.addEventListener("submit",async e=>{
 e.preventDefault();const form=e.target;if(!(form instanceof HTMLFormElement)||form.dataset.busy==="true")return;const f=new FormData(form);if(e.submitter?.name)f.set(e.submitter.name,e.submitter.value);
 if(form.id==="backup-form"){await submitBackup(form,f);return}
 if(form.id==="reminder-form"){try{const phone=String(f.get("reminderPhone")||""),text=String(f.get("reminderMessage")||"").trim(),url=pending.whatsappUrl(phone,text);setError("reminder-error","");window.open(url,"_blank","noopener,noreferrer")}catch(err){setError("reminder-error",err.message)}return}
 if(form.id==="group-form"){const ids=f.getAll("chargeId");if(ids.length<2||ids.length>3){setError("record-error","Selecione de duas a três despesas.");return}showPayment(ids);return}
 if(form.id==="attachment-form"){await submitAttachment(form,f);return}
 if(form.id==="receipt-removal-form"){await submitReceiptRemoval(form,f);return}
 if(form.id==="late-settings-form"){const uid=state.user?.uid,token=state.generation;if(!uid||!state.ready)return;busy(form,true);setError("late-settings-error","");try{const policy=await db.saveLateSettings(uid,late.policyInput(f));if(state.generation===token){state.latePolicy=policy;render();notify("Configurações salvas.")}}catch(err){if(state.generation===token)setError("late-settings-error",db.dataError(err))}finally{busy(form,false)}return}
 if(["charge-form","payment-form","unpaid-form","correction-form"].includes(form.id)){await submitFinance(form,f);return}
 if(form.id==="contract-form"){await submitContract(form,f);return}
 if(["property-form","tenant-form","lease-form","end-lease-form"].includes(form.id)){await saveRecord(form,f);return}
 const authUid=state.user?.uid,authGeneration=state.generation;
 const errorId={"login-form":"login-error","reset-form":"reset-error","profile-form":"profile-error","password-form":"password-error"}[form.id];if(!errorId)return;
 setError(errorId,"");busy(form,true);
 try{
  if(form.id==="login-form"){if(!isConfigured||state.authError)throw new Error("Acesso indisponível. Tente novamente.");await auth.login(String(f.get("email")).trim(),String(f.get("password")))}
  else if(form.id==="reset-form"){
   if(!isConfigured||state.authError)throw new Error("Acesso indisponível no momento.");
   try{await auth.resetPassword(String(f.get("resetEmail")).trim())}catch(err){if(err?.code!=="auth/user-not-found")throw err}
   closeModal();notify("Se houver uma conta associada, você receberá as instruções por e-mail.");
  }else if(form.id==="profile-form"){const name=m.clean(m.letters(f.get("displayName")),80);if(!name)throw new Error("Informe seu nome.");const user=await auth.updateName(name);if(sessionMatches(authUid,authGeneration)){state.user=user;render();notify("Nome atualizado.")}}
  else if(form.id==="password-form"){
   const current=String(f.get("currentPassword")),next=String(f.get("newPassword")),confirm=String(f.get("confirmPassword"));
   if(next.length<12)throw new Error("A nova senha deve ter pelo menos 12 caracteres.");if(next!==confirm)throw new Error("As novas senhas não coincidem.");if(next===current)throw new Error("Escolha uma senha diferente da atual.");
   await auth.changePassword(current,next);if(dialog.open)closeModal();notify("Senha alterada. Entre novamente com a nova senha.");
  }
 }catch(err){if(form.isConnected!==false&&(authGeneration===state.generation||form.id==="login-form"))setError(errorId,err?.code?auth.errorMessage(err):err.message||"Não foi possível concluir.")}
 finally{busy(form,false);if(form.id==="password-form")form.reset()}
});
dialog.addEventListener("close",()=>{if(!dialog.open){unlockPageScroll();releasePreview();modalVersion++}});
 // Do not pass wheel/touch movement from the backdrop to the document.
 for(const type of ["wheel","touchmove"])dialog.addEventListener(type,e=>{if(e.target===dialog)e.preventDefault()},{passive:false});
dialog.addEventListener("cancel",e=>{if(dialogContent.querySelector('form[data-busy="true"]'))e.preventDefault()});
function clearAccountData(){
 state.generation++;pendingDraft=null;cepRequest?.controller.abort();cepRequest=null;cepCache.clear();if(backupJob)backupJob.cancelled=true;backupJob=null;
 resetFinance();lastAccessCheck=0;accessJob=null;state.data=blank();state.latePolicy={...late.ZERO_POLICY};state.ready=false;state.loading=false;state.error="";state.route="inicio";state.detail=null;detailTab="financeiro";
 state.filter={imoveis:{query:"",status:"todos"},inquilinos:{query:"",status:"todos"}};
 if(dialog.open)closeModal();dialogContent.innerHTML="";toast.hidden=true;toast.innerHTML="";clearTimeout(toastTimer);
}
function blockAccount(error){
 clearAccountData();state.error=db.dataError(error);render();
}
async function checkAccountAccess(){
 if(!state.user||!state.ready||state.loading||accessJob||Date.now()-lastAccessCheck<ACCESS_INTERVAL)return;
 const uid=state.user.uid,token=state.generation,job={uid,token};accessJob=job;lastAccessCheck=Date.now();
 try{await db.verifyAccess(uid)}
 catch(e){if(sessionMatches(uid,token)&&isAccessDenied(e))blockAccount(e)}
 finally{if(accessJob===job)accessJob=null}
}
function updateUser(user,notice){
 if(user)state.authNotice="";else if(notice)state.authNotice=notice;
 const prev=state.user?.uid;state.user=user;state.connecting=false;state.authError=false;
 if(prev!==user?.uid||!user){clearAccountData();render();if(user)refresh()}
 else if(!app.querySelector(".app-shell"))render();
 else checkAccountAccess();
}
function authFailure(){clearAccountData();state.connecting=false;state.authError=true;state.user=null;render()}
document.addEventListener("visibilitychange",()=>{syncGreeting();if(document.visibilityState==="visible")checkAccountAccess()});
if(!isConfigured){state.connecting=false;render()}else auth.initAuth(updateUser,authFailure).catch(authFailure);
