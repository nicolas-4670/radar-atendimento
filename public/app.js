/**
 * app.js — interface: rotas (#/radar, #/agente), animações, renderização e ligação com motor.js/triagem.js.
 * Toda a regra de negócio vive em motor.js (números) e triagem.js (decisão do agente); aqui só se desenha.
 */
let ORIGEM = "originais", tmr, D, RAW, REGRAS, ACOES, ordem = "score", filtro = "todos", sel = null, ctxAtual = {}, FQ = [], pagina = 1;
const R$ = v => "R$ " + Math.round(v).toLocaleString("pt-BR");
const N = v => Math.round(v).toLocaleString("pt-BR");
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const $ = id => document.getElementById(id);
const ROT = {}, REDUZ = matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ================= Motion: revelação ao rolar e contagem animada ================= */
const IO = new IntersectionObserver(es => es.forEach(e => {
  if (!e.isIntersecting) return;
  e.target.classList.add("in"); if (e.target.dataset.n !== undefined) contar(e.target); IO.unobserve(e.target);
}), { threshold: 0.12 });
function obs() { document.querySelectorAll(".page.on .rv:not(.in), .page.on [data-n]:not(.done)").forEach(el => IO.observe(el)); }
function contar(el) {   // anima de 0 até data-n (com prefixo/sufixo/decimais)
  if (el.classList.contains("done")) return; el.classList.add("done");
  const n = +el.dataset.n, pre = el.dataset.pre || "", suf = el.dataset.suf || "", dec = +(el.dataset.dec || 0), t0 = performance.now();
  const fmt = v => pre + v.toLocaleString("pt-BR", { minimumFractionDigits: dec, maximumFractionDigits: dec }) + suf;
  if (REDUZ) return void (el.textContent = fmt(n));
  const f = t => { const p = Math.min(1, (t - t0) / 1000); el.textContent = fmt(n * (1 - Math.pow(1 - p, 3))); if (p < 1) requestAnimationFrame(f); };
  requestAnimationFrame(f);
}
const num = (v, o = {}) => `<b data-n="${v}" ${o.pre ? `data-pre="${o.pre}"` : ""} ${o.suf ? `data-suf="${o.suf}"` : ""} ${o.dec ? `data-dec="${o.dec}"` : ""}>0</b>`;

/* ================= Rotas e menu ================= */
function ir() {
  const r = location.hash.replace("#/", ""), rota = ["radar", "agente", "simulador"].includes(r) ? r : "radar";
  document.querySelectorAll(".page").forEach(p => p.classList.toggle("on", p.id === "p-" + rota));
  document.querySelectorAll("#menu a").forEach(a => a.classList.toggle("on", a.dataset.r === rota));
  const a = document.querySelector("#menu a.on"); $("ind").style.left = a.offsetLeft + "px"; $("ind").style.width = a.offsetWidth + "px";
  window.scrollTo({ top: 0 }); obs();
}
addEventListener("hashchange", ir); addEventListener("resize", ir);
$("cfg").onclick = () => document.body.classList.toggle("cfg"); $("veil").onclick = () => document.body.classList.remove("cfg");

/* ================= Dados, parâmetros e recálculo ================= */
const CAMPOS = [["custo.whatsapp", "Custo WhatsApp (R$)"], ["custo.email", "Custo e-mail (R$)"], ["custo.reclame_aqui", "Custo Reclame Aqui (R$)"],
  ["sla.email", "SLA e-mail (h)"], ["sla.reclame_aqui", "SLA Reclame Aqui (h)"], ["fator", "Fator da amostra (×)"],
  ["faturados.Gocase", "Faturados Gocase"], ["faturados.GoBeauté", "Faturados GoBeauté"], ["pesoRA", "Peso Reclame Aqui"], ["pesoRisco", "Peso de risco"]];
const get = (o, p) => p.split(".").reduce((a, k) => a[k], o);

async function init() {
  [REGRAS, ACOES] = await Promise.all(["regras.json", "acoes.json"].map(f => fetch(f).then(r => r.json())));
  Object.entries(ACOES).forEach(([k, a]) => ROT[k] = a.rotulo);
  $("params").innerHTML = CAMPOS.map(([p, l]) => `<label>${l}<input data-p="${p}" type="number" step="any" value="${get(Motor.PARAMS, p)}"></label>`).join("");
  $("up").onchange = enviarCSV; $("busca").oninput = () => { pagina = 1; fila(); }; $("msg").oninput = () => { clearTimeout(tmr); tmr = setTimeout(rodar, 700); }; $("sl").oninput = () => D && atualizaEvit();
  await usarPadrao(); ir();
}
const prep = (a, b, c) => ({ conv: Motor.parseCSV(a), msgs: Motor.parseCSV(b).map(m => ({ ...m, texto: Triagem.mascarar(m.texto) })), peds: Motor.parseCSV(c) });
function aviso(msg) { const t = $("toast"); t.textContent = msg; t.classList.add("on"); clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove("on"), 2600); }
async function usarPadrao(manual) {   // volta aos CSVs do desafio; se pedido pelo botão, também aos parâmetros padrão
  if (manual) document.querySelectorAll("[data-p]").forEach(i => i.value = get(Motor.PARAMS, i.dataset.p));
  const t = await Promise.all(["conversas", "mensagens", "pedidos"].map(f => fetch("dados/" + f + ".csv").then(r => r.text())));
  RAW = prep(...t); ORIGEM = "originais"; recalcular();
  if (manual) aviso("Dados e parâmetros originais restaurados ✔");
}
async function enviarCSV(ev) {   // aceita os 3 arquivos de uma vez; identifica pelo nome
  const f = [...ev.target.files], pega = n => f.find(x => x.name.toLowerCase().includes(n));
  const [a, b, c] = ["conversas", "mensagens", "pedidos"].map(pega);
  if (!a || !b || !c) return alert("Selecione os 3 arquivos juntos: conversas.csv, mensagens.csv e pedidos.csv");
  const novo = prep(...await Promise.all([a, b, c].map(x => x.text())));
  const falta = [[novo.conv, "conversation_id,canal,data_abertura,status"], [novo.msgs, "conversation_id,autor,timestamp,texto"], [novo.peds, "order_id,transportadora,uf"]]
    .find(([r, cols]) => !r.length || cols.split(",").some(k => !(k in r[0])));
  if (falta) return alert("Colunas esperadas: " + falta[1]);
  RAW = novo; ORIGEM = "enviados"; recalcular(); aviso("Arquivos carregados e radar recalculado ✔");
}
function lerParams() {   // monta o objeto de parâmetros a partir da gaveta
  const P = JSON.parse(JSON.stringify(Motor.PARAMS));
  document.querySelectorAll("[data-p]").forEach(i => { const k = i.dataset.p.split("."), v = parseFloat(i.value); if (!isNaN(v)) { let o = P; k.slice(0, -1).forEach(x => o = o[x]); o[k.at(-1)] = v; } });
  return P;
}
function recalcular(manual) {
  const t0 = performance.now();
  D = Motor.calcular(RAW.conv, RAW.msgs, RAW.peds, lerParams(), REGRAS, ACOES);
  $("tempo").textContent = `Recalculado em ${Math.round(performance.now() - t0)} ms · ${N(D.meta.conversas)} conversas · ${N(RAW.msgs.length)} mensagens · ${N(RAW.peds.length)} pedidos`;
  $("periodo").textContent = D.meta.periodo;
  const h = $("heroN"); h.dataset.n = Math.round(D.meta.custo_mes); h.classList.remove("done"); h.textContent = "R$ 0";
  kpis(); top3(); insights(); montaSim(); ordenacao(); rank(); cortes(); evitaveis(); montaFila(); obs();
  const tot = `${N(D.meta.conversas)} conversas · ${N(RAW.msgs.length)} mensagens · ${N(RAW.peds.length)} pedidos`;
  $("usoN").textContent = "Em uso agora: " + tot;
  $("fonte").textContent = ORIGEM === "originais" ? "Fonte: arquivos originais do desafio (amostra de 1 em cada 3 clientes, escalada ×" + D.meta.amostra + ")." : "Fonte: arquivos enviados por você.";
  $("base").textContent = "Base: " + tot + " — lidas por inteiro, nenhuma linha descartada.";
  if (manual) aviso("Radar recalculado ✔");
}

/* ================= PÁGINA 1: Radar ================= */
function kpis() {
  const M = D.meta, it = [[num(M.conversas_reais / M.meses), "conversas por mês"], [num(M.recontato_pct, { suf: "%", dec: 1 }), "são recontato do mesmo assunto"],
    [num(M.sla_estourado, { suf: "%", dec: 1 }), "estouram o SLA de 1ª resposta"], [num(M.tag_confere, { suf: "%", dec: 1 }), "das tags batem com o texto"]];
  $("kpis").innerHTML = it.map(([a, b], i) => `<div class="card kpi h rv" style="--d:${i * 80}ms">${a}<span>${b}</span></div>`).join("");
}
function insights() {
  const M = D.meta, c = [
    ["👻 " + N(M.sem_cliente * M.amostra) + " conversas só com o bot", `${(M.sem_cliente / M.conversas * 100).toFixed(1)}% das conversas o cliente nunca escreveu, e em ${M.sem_cliente_com_tag} o agente ainda colocou uma tag. Isso contamina qualquer relatório manual.`],
    ["🏷️ A tag manual não é confiável", `Só ${M.tag_confere}% das tags batem com o que o cliente escreveu. ${M.elogio_errado} contatos marcados como "Elogio" eram reclamações, e nenhuma tag cobre reação adversa.`]];
  $("ins").innerHTML = c.map(([h, p], i) => `<div class="card ins h rv" style="--d:${i * 100}ms"><h4>${h}</h4><p>${p}</p></div>`).join("");
}
/* Três pontos do período: reação adversa (risco, sempre) + os dois de maior custo evitável. Tudo calculado de D. */
function top3() {
  const M = D.meta, me = M.meses, P = D.pares, mk = ks => ks.reduce((s, k) => s + (D.motivos.find(m => m.motivo === k)?.custo_mes || 0), 0);
  const ar = D.motivos.filter(m => ["atraso", "rastreio"].includes(m.motivo)), arC = ar.reduce((s, m) => s + m.volume_real / me, 0), arK = ar.reduce((s, m) => s + m.custo_mes, 0);
  const exC = P.contatos ? Math.min(P.excesso_real / me, arC) : 0, exK = arC ? exC * arK / arC : 0;
  const ev = [];
  ev.push({ k: arK - exK, t: "Cadê meu pedido", tit: "Atraso e rastreio sem aviso proativo", n: R$(arK - exK) + "/mês", l: "em contatos que o aviso evitaria",
    e: `Atraso e rastreio juntos são ${N(arC)} contatos por mês. A maioria vem de pedidos em trânsito: o cliente pergunta porque ninguém avisou.` +
      (exC > 0 ? ` Cerca de ${N(exC)} por mês de excesso se concentram em ${P.transportadoras.join(", ")} (${P.ufs.join(", ")}): ${P.taxa} contatos por 100 pedidos, contra a mediana de ${P.mediana}.` : ""),
    a: [...(exC > 0 ? ["Atacar primeiro o corredor " + P.transportadoras.join(", ") + " em " + P.ufs.join(", ") + ": plano com a transportadora ou rota alternativa."] : []), "Notificar status e atraso automaticamente por WhatsApp e e-mail.", "Mostrar rastreio e nova previsão na página do pedido."] });
  ev.push({ k: mk(["avaria", "item_faltante", "erro_personalizacao", "brinde_faltando"]), t: "Qualidade de expedição", tit: "Avaria, item faltante, personalização e brinde", n: R$(mk(["avaria", "item_faltante", "erro_personalizacao", "brinde_faltando"])) + "/mês", l: "em falhas que chegam ao cliente",
    e: "São falhas físicas do pedido: cada uma gera contato, reenvio e risco de reclamação pública.",
    a: ["Revisar embalagem dos itens com mais vazamento e avaria.", "Conferir kits e brindes antes de despachar.", "Aprovar o reenvio mediante foto para encurtar a resolução."] });
  ev.push({ k: mk(["cobranca_duplicada", "cupom_promocao", "pagamento_pendente"]), t: "Dinheiro e cupom", tit: "Cobrança duplicada, cupom e pagamento", n: R$(mk(["cobranca_duplicada", "cupom_promocao", "pagamento_pendente"])) + "/mês", l: "em contatos financeiros",
    e: "Contatos sobre dinheiro têm alto recontato e peso no Reclame Aqui.",
    a: ["Achar no gateway a causa das cobranças duplicadas.", "Estornar automaticamente quando a duplicidade for confirmada.", "Testar cada cupom no checkout antes de publicar a campanha."] });
  ev.sort((a, b) => b.k - a.k);
  const lista = [];
  if (M.reacoes > 0) lista.push({ risco: 1, t: "Segurança do cliente", tit: "Reações adversas sem tag e sem prazo", n: N(M.reacoes), l: `casos (≈${N(M.reacoes * M.amostra)} reais), ${M.reacoes_pend} ainda em aberto`,
    e: "Nenhuma tag cobre reação adversa: os casos se espalham por Troca, Dúvida e Avaria. A política exige registro de cosmetovigilância em até 24h.",
    a: ["Registrar hoje os casos em aberto: produto, lote, descrição e fotos.", "Criar a tag e o alerta; o agente já detecta pelo texto.", "Encaminhar à responsável técnica e fechar o ciclo em 24h."] });
  lista.push(...ev.slice(0, 3 - lista.length));
  $("top3").innerHTML = lista.map((p, i) => `<div class="card p3 h rv ${p.risco ? "risco" : ""}" style="--d:${i * 120}ms">
    <div><div class="n">${i + 1} · ${esc(p.t.toUpperCase())}</div><div class="k">${esc(p.n)}</div><div class="mut">${esc(p.l)}</div></div>
    <div><h3>${esc(p.tit)}</h3><p>${esc(p.e)}</p><ul>${p.a.map(x => `<li>${esc(x)}</li>`).join("")}</ul><a class="btn" href="#/simulador">Simular o impacto →</a></div></div>`).join("");
}

/* ================= PÁGINA 3: Simulador de impacto ================= */
let ALAV = [], SIM = {};
function montaSim() {   // alavancas e suas bases (contatos/mês, custo/mês, reclamações públicas/mês) saem de D; sem dupla contagem
  const me = D.meta.meses, P = D.pares, M0 = { volume_real: 0, custo_mes: 0, ra: 0 };
  const mk = ks => ks.reduce((s, k) => { const m = D.motivos.find(x => x.motivo === k) || M0; return { contatos: s.contatos + m.volume_real / me, custo: s.custo + m.custo_mes, ra: s.ra + m.volume_real / me * m.ra }; }, { contatos: 0, custo: 0, ra: 0 });
  const ar = mk(["atraso", "rastreio"]), exC = P.contatos ? Math.min(P.excesso_real / me, ar.contatos) : 0;
  const cm = ar.contatos ? ar.custo / ar.contatos : 0, rr = ar.contatos ? ar.ra / ar.contatos : 0, pro = mk(["atraso", "rastreio", "pagamento_pendente"]);
  pro.contatos -= exC; pro.custo -= exC * cm; pro.ra -= exC * rr;   // o excesso do corredor pertence à alavanca logística
  const L = [{ id: "proativo", nome: "Aviso proativo de status e atraso", desc: "Notificar antes de o cliente perguntar: rastreio, atraso e pagamento em análise.", tipo: "proativo", ...pro, def: 30 }];
  if (exC > 0) L.push({ id: "foco", nome: `Corrigir o corredor ${P.transportadoras.join(", ")} → ${P.ufs.join(", ")}`, desc: "Leva o excesso de contatos do corredor para a mediana dos demais.", tipo: "processo", contatos: exC, custo: exC * cm, ra: exC * rr, def: 60 });
  L.push({ id: "auto", nome: "Autoatendimento de troca, cancelamento e endereço", desc: "O cliente resolve sozinho, dentro da política, sem abrir conversa.", tipo: "autoatendimento", ...mk(["troca_devolucao", "cancelamento", "alterar_endereco", "prazo_personalizacao"]), def: 20 });
  L.push({ id: "faq", nome: "Respostas automáticas para dúvidas de produto", desc: "Ficha do produto respondida na hora, com encaminhamento para dúvidas de saúde.", tipo: "autoatendimento", ...mk(["duvida_produto"]), def: 40 });
  L.push({ id: "exp", nome: "Qualidade de embalagem e expedição", desc: "Menos avaria, item faltante, erro de personalização e brinde esquecido.", tipo: "processo", ...mk(["avaria", "item_faltante", "erro_personalizacao", "brinde_faltando"]), def: 15 });
  L.push({ id: "fin", nome: "Cobrança e cupom sem falha", desc: "Corrigir a causa de duplicidades e de cupons que não aplicam.", tipo: "processo", ...mk(["cobranca_duplicada", "cupom_promocao"]), def: 20 });
  ALAV = L; L.forEach(l => { if (!(l.id in SIM)) SIM[l.id] = l.def; });
  $("alav").innerHTML = L.map((l, i) => `<div class="card lev h rv" style="--d:${i * 70}ms"><div class="top"><div><h4>${esc(l.nome)}<span class="chip t-${l.tipo}">${l.tipo}</span></h4></div><div class="pc" id="pc-${l.id}"></div></div>
    <p>${esc(l.desc)}</p><input type="range" min="0" max="100" value="${SIM[l.id]}" oninput="SIM['${l.id}']=+this.value;atualizaSim()" id="sl-${l.id}">
    <div class="res"><span class="mut">Base: ${N(l.contatos)} contatos/mês · ${R$(l.custo)}/mês</span><span id="rs-${l.id}"></span></div></div>`).join("");
  atualizaSim();
}
function anima(el, para, fmt) {   // número que desliza até o novo valor
  const de = el._v ?? 0, t0 = performance.now(); el._v = para;
  if (REDUZ) return void (el.textContent = fmt(para));
  const f = t => { const p = Math.min(1, (t - t0) / 450); el.textContent = fmt(de + (para - de) * (1 - Math.pow(1 - p, 3))); if (p < 1) requestAnimationFrame(f); }; requestAnimationFrame(f);
}
function atualizaSim() {
  let eco = 0, cont = 0, ra = 0;
  ALAV.forEach(l => {
    const p = SIM[l.id] / 100; eco += l.custo * p; cont += l.contatos * p; ra += l.ra * p;
    $("pc-" + l.id).textContent = SIM[l.id] + "%"; $("sl-" + l.id).value = SIM[l.id];
    $("rs-" + l.id).innerHTML = `economiza <b>${R$(l.custo * p)}</b>/mês · ${N(l.contatos * p)} contatos`;
  });
  const base = D.meta.custo_mes;
  anima($("simEco"), eco, R$); $("simAno").textContent = R$(eco * 12);
  anima($("simCont"), cont, N); anima($("simRA"), ra, v => N(v)); anima($("simPct"), eco / base * 100, v => v.toFixed(1) + "%");
  $("bDep").style.setProperty("--w", (100 - eco / base * 100) + "%"); $("bEco").style.setProperty("--w", eco / base * 100 + "%");
}
function preset(f) { ALAV.forEach(l => SIM[l.id] = f === 0 ? 0 : Math.min(100, Math.round(l.def * f))); ALAV.forEach(l => $("sl-" + l.id).value = SIM[l.id]); atualizaSim(); }

function ordenacao() {
  $("ord").innerHTML = [["score", "Prioridade"], ["custo_mes", "Custo"], ["volume_real", "Volume"], ["recontato", "Recontato"]]
    .map(([k, l]) => `<button class="${ordem === k ? "on" : ""}" onclick="ordem='${k}';ordenacao();rank();obs()">${l}</button>`).join("");
}
function rank() {
  const ms = D.motivos.filter(m => m.motivo !== "outros").sort((a, b) => b[ordem] - a[ordem]), me = D.meta.meses;
  const max = Math.max(...ms.map(m => m.custo_mes)), out = D.motivos.find(m => m.motivo === "outros");
  $("rank").innerHTML = ms.map((m, i) => `
    <div class="row rv" style="--d:${i * 45}ms"><div><b>${i + 1}. ${esc(m.rotulo)}</b><span class="chip t-${m.tipo}">${m.tipo}</span></div>
      <div class="bar"><i style="--w:${m.custo_mes / max * 100}%"></i></div>
      <div><b>${R$(m.custo_mes)}</b>/mês<br><span class="mut">${N(m.volume_real / me)} contatos/mês · ${(m.recontato * 100).toFixed(0)}% recontato · ${(m.ra * 100).toFixed(0)}% RA</span></div></div>`).join("") +
    (out ? `<p class="mut rv">Ficam de fora ${N(out.volume_real)} conversas sem texto útil do cliente (só bot ou "ok, aguardo"), que somam ${R$(out.custo_mes)}/mês.</p>` : "");
}
function cortes() {
  const tb = (t, cab, L, i) => `<div class="card rv" style="--d:${i * 100}ms"><h4 style="margin-bottom:10px">${t}</h4><table><tr>${cab.map(c => `<th>${c}</th>`).join("")}</tr>${L.map(l => `<tr>${l.map(c => `<td>${c}</td>`).join("")}</tr>`).join("")}</table></div>`;
  $("cortes").innerHTML =
    tb("Por marca", ["Marca", "Custo/mês", "Motivo líder"], D.marcas.map(m => [esc(m.marca), R$(m.custo * D.meta.amostra / D.meta.meses), esc(m.top) + " (" + (m.topPct * 100).toFixed(0) + "%)"]), 0) +
    tb("Contato por 100 pedidos faturados", ["Grupo", "Contatos", "Faturados", "Taxa"], D.grupos.map(g => [g.grupo, N(g.contatos), N(g.faturados), g.por_100 + "%"]), 1) +
    tb("Atraso/rastreio por 100 pedidos, por UF", ["UF", "Pedidos", "Taxa"], D.ufs.slice(0, 8).map(u => [u.nome, u.pedidos, u.por_100]), 2);
}
const TIPOS = { proativo: "Avisar antes (rastreio, atraso, pagamento)", autoatendimento: "Resolver sozinho (troca, cancelamento, endereço, FAQ)", processo: "Corrigir a causa (avaria, falta, cobrança, cupom)" };
const porTipo = t => D.motivos.filter(m => m.tipo === t).reduce((s, m) => s + m.custo_mes, 0);
function evitaveis() {   // monta uma vez; o controle só atualiza larguras e textos (sem piscar)
  $("evit").innerHTML = `<div>Economia potencial: <span class="big" id="eco"></span><span class="mut"> /mês · teto teórico (100% eliminado): <span id="teto"></span>/mês</span></div>` +
    Object.entries(TIPOS).map(([t, d]) => `<div class="row" style="grid-template-columns:280px 1fr 110px"><div><span class="chip t-${t}" style="margin:0 8px 0 0">${t}</span>${d}</div><div class="bar in"><i class="v" data-t="${t}"></i><i class="c" data-t="${t}"></i></div><b data-v="${t}"></b></div>`).join("") +
    `<p class="mut">Premissa ajustável, não previsão. Reação adversa e elogio nunca entram (não são evitáveis).</p>`;
  atualizaEvit();
}
function atualizaEvit() {
  const pct = +$("sl").value / 100, total = Object.keys(TIPOS).reduce((s, t) => s + porTipo(t), 0);
  $("slv").textContent = Math.round(pct * 100) + "%"; $("eco").textContent = R$(total * pct); $("teto").textContent = R$(total);
  Object.keys(TIPOS).forEach(t => {
    const p = porTipo(t) / total * 100;
    document.querySelector(`i.v[data-t="${t}"]`).style.setProperty("--w", p * pct + "%"); document.querySelector(`i.c[data-t="${t}"]`).style.setProperty("--w", p * (1 - pct) + "%");
    document.querySelector(`[data-v="${t}"]`).textContent = R$(porTipo(t) * pct);
  });
}

/* ================= PÁGINA 2: Agente ================= */
const AUT = { auto: "🤖 Sistema sozinho", aprovacao: "✅ Aprovação humana", humano: "👤 Pessoa" };
const ctxDe = c => ({ canal: c.canal, marca: c.marca, status_entrega: c.ped.status_entrega, transportadora: c.ped.transportadora, uf: c.ped.uf,
  valor: parseFloat(c.ped.valor) || 0, produto: c.ped.descricao_produto, recontato: c.recontato || c.repeteMsg });
const textoUtil = c => c.textos.filter(t => !Triagem.ehFiller(t)).join(" Ah, e também ");

function montaFila() {   // triagem de TODAS as conversas, ordenada por urgência e custo
  FQ = D.contatos.map(c => ({ c, t: Triagem.triar(textoUtil(c), ctxDe(c), REGRAS, ACOES) })).sort((a, b) => b.t.urgencia - a.t.urgencia || b.c.custo - a.c.custo);
  pagina = 1; fila();
}
function fila() {
  const cont = k => FQ.filter(i => i.t.autonomia === k).length, q = $("busca").value.toLowerCase();
  $("tiles").innerHTML = [["todos", "Todas as conversas", FQ.length], ["auto", AUT.auto, cont("auto")], ["aprovacao", AUT.aprovacao, cont("aprovacao")], ["humano", AUT.humano, cont("humano")]]
    .map(([k, l, n], i) => `<button class="card tile h ${filtro === k ? "on" : ""}" style="animation:up .6s var(--ease) both;animation-delay:${i * 90}ms" onclick="filtro='${k}';pagina=1;fila()"><b>${N(n)}</b><span class="mut">${l}</span></button>`).join("");
  const L = FQ.filter(i => (filtro === "todos" || i.t.autonomia === filtro) && (!q || (i.c.id + " " + i.c.marca + " " + ROT[i.t.motivo] + " " + i.c.textos.join(" ")).toLowerCase().includes(q)));
  $("fila").innerHTML = `<div class="mut" style="margin-bottom:10px">${N(L.length)} conversas · ordenadas por urgência</div>` + L.slice(0, pagina * 50).map(({ c, t }, i) => `
    <div class="it ${sel === c.id ? "on" : ""}" style="--i:${Math.min(i, 14)}" onclick='abrir(${JSON.stringify(c.id)})'>
      <span class="badge a-${t.autonomia}">${AUT[t.autonomia].split(" ")[0]}</span><b>${esc(ROT[t.motivo])}</b>
      <div class="dots">${[1, 2, 3, 4, 5].map(n => `<span class="${n <= t.urgencia ? "f" : ""}"></span>`).join("")}</div>
      <small>${esc(c.canal)} · ${esc(c.marca)} · ${esc(Triagem.mascarar(c.textos[0] || "(cliente não escreveu)").slice(0, 70))}</small></div>`).join("") +
    (L.length > pagina * 50 ? `<button class="btn" onclick="pagina++;fila()">Mostrar mais</button>` : "");
}
function novaMsg() {   // limpa seleção e contexto do pedido para testar um texto novo
  sel = null; ctxAtual = {}; $("msg").value = ""; $("msg").focus(); $("ctxlbl").textContent = "Mensagem avulsa (sem dados de pedido).";
  $("out").innerHTML = `<div class="dica">Escreva ou cole uma mensagem acima ✨</div>`; fila();
}
function abrir(id) {
  const c = D.contatos.find(x => x.id === id); sel = id; ctxAtual = ctxDe(c);
  $("msg").value = textoUtil(c) || c.textos.join("\n");
  $("ctxlbl").textContent = `${c.id} · ${c.canal} · ${c.marca} · pedido ${c.ped.status_entrega} (${c.ped.transportadora}/${c.ped.uf}) · ${R$(ctxAtual.valor)}`;
  fila(); rodar();
}
async function rodar() {
  const texto = $("msg").value.trim(); if (texto.length < 4) return;
  $("out").innerHTML = `<p class="mut" style="padding:16px 0">Agente analisando…</p>`;
  let r;
  try {
    const resp = await fetch("/api/agente", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ texto, ctx: ctxAtual }) });
    if (!resp.ok) throw 0; r = await resp.json();
  } catch (_) {   // sem API (ex.: arquivo local): decisão local, sem resposta redigida
    r = { ...Triagem.triar(texto, ctxAtual, REGRAS, ACOES), resposta: "(a resposta redigida pelo agente precisa da API publicada)", fonte: "local", mensagem_mascarada: Triagem.mascarar(texto) };
  }
  mostrar(r);
}
function mostrar(r) {   // cada bloco entra em sequência (--i) para não sobrecarregar a visão
  $("out").innerHTML = `
    <div class="lbl">Diagnóstico</div>
    <div class="box" style="--i:0"><b>${esc(ROT[r.motivo])}</b> <span class="badge a-${r.autonomia}">${AUT[r.autonomia]}</span>
      <span class="dots" style="margin-left:8px">${[1, 2, 3, 4, 5].map(n => `<span class="${n <= r.urgencia ? "f" : ""}"></span>`).join("")}</span> <span class="mut">urgência ${r.urgencia}/5</span>
      ${r.alertas.map(a => `<div class="al">${esc(a)}</div>`).join("")}</div>
    <div class="lbl">Ação interna</div><div class="box" style="--i:1">${esc(r.acao)}<div class="mut" style="margin-top:6px">📜 ${esc(r.politica)}</div></div>
    ${r.protocolo ? `<div class="lbl">Protocolo de cosmetovigilância (pré-preenchido)</div><div class="box" style="--i:2">${Object.entries(r.protocolo).map(([k, v]) => `<b>${k}:</b> ${esc(v)}`).join("<br>")}</div>` : ""}
    <div class="lbl">Resposta sugerida <span class="mut">(fonte: ${esc(r.fonte)})</span></div>
    <div class="box" style="--i:3"><textarea id="resp">${esc(r.resposta)}</textarea>
      <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn g" onclick="acaoSim('${r.autonomia}')">${r.autonomia === "auto" ? "Enviar automaticamente (simulado)" : r.autonomia === "aprovacao" ? "Aprovar e enviar (simulado)" : "Assumir e enviar (simulado)"}</button>
        <button class="btn" onclick="navigator.clipboard.writeText($('resp').value)">Copiar</button>
        <button class="btn" onclick="rodar()">↻ Gerar outra resposta</button></div></div>
    <p class="mut">🔒 Texto enviado ao modelo já mascarado: ${esc(r.mensagem_mascarada)}</p><div id="ok"></div>`;
}
function acaoSim(a) { $("ok").innerHTML = `<div class="box" style="border-color:var(--ok)">✔ Ação registrada (simulação). ${a === "humano" ? "Caso encaminhado à responsável técnica com prazo de 24h." : "Cliente notificado."}</div>`; }

init();
