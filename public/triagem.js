/**
 * triagem.js — cérebro DETERMINÍSTICO do agente (roda no navegador e na API).
 * Faz: máscara de PII -> classificação do motivo -> urgência -> autonomia -> ação/política.
 * O LLM (api/agente.js) só escreve a resposta ao cliente; a decisão de risco NUNCA depende dele.
 */
(function (root) {
  // Troca CPF e telefone por marcadores antes de qualquer texto sair do navegador/servidor.
  function mascarar(t) {
    return String(t || "")
      .replace(/\d{3}\.\d{3}\.\d{3}-\d{2}/g, "[CPF]")
      .replace(/\(\d{2}\) \d{5}-\d{4}/g, "[TEL]");
  }

  const FILLER = /^(ok|certo|obrigad|t[aá] bom|e se n[aã]o chegar|mando foto|segue a foto|isso [eé] um desrespeito|preciso de uma resposta|vou abrir|v[aã]o mandar|quero o brinde)/i;

  // Primeiro motivo cujo regex casa (a ordem do regras.json é a prioridade: segurança antes de tudo).
  const CACHE = new WeakMap(); // compila cada regex uma única vez (4.000 conversas = muitas chamadas)
  function classificar(texto, regras) {
    let rx = CACHE.get(regras);
    if (!rx) { rx = regras.map(r => [r.motivo, new RegExp(r.rx, "i")]); CACHE.set(regras, rx); }
    const t = String(texto || "").toLowerCase();
    for (const [m, re] of rx) if (re.test(t)) return m;
    return "outros";
  }
  const ehFiller = t => FILLER.test(String(t).trim());

  // Uma conversa pode ter 2 assuntos ("Ah, e também...") -> devolve todos, em ordem.
  function motivosDoTexto(texto, regras) {
    const achados = [];
    if (FILLER.test(texto.trim())) return ["outros"];
    for (const parte of texto.split(/Ah, e também|Aproveitando,|E outra coisa:/)) {
      const m = classificar(parte, regras);
      if (m !== "outros" && !achados.includes(m)) achados.push(m);
    }
    return achados.length ? achados : ["outros"];
  }

  /** ctx: {canal, status_entrega, valor, recontato} */
  function triar(texto, ctx, regras, acoes) {
    ctx = ctx || {};
    const motivos = motivosDoTexto(texto, regras);
    const motivo = motivos[0];
    const base = acoes[motivo];
    let urgencia = base.urgencia;
    const alertas = [];

    // Modificadores de urgência (cada um explicável ao time)
    if (ctx.recontato) { urgencia++; alertas.push("Cliente já entrou em contato antes sobre isso"); }
    if (ctx.canal === "reclame_aqui") { urgencia++; alertas.push("Reclame Aqui: resposta pública e custo de R$ 42"); }
    if (ctx.valor >= 250) urgencia++;
    if (ctx.status_entrega === "atrasado") urgencia++;
    urgencia = Math.min(5, urgencia);

    // Coerência com a logística: detecta pedido que não bate com o relato
    const st = ctx.status_entrega;
    if (["avaria", "item_faltante", "erro_personalizacao", "brinde_faltando"].includes(motivo) && st && st !== "entregue")
      alertas.push("Relato de produto recebido, mas a logística diz '" + st + "' — conferir antes de reenviar");
    if (motivo === "alterar_endereco" && st && st !== "em_separacao" && st !== "aguardando_pagamento")
      alertas.push("Pedido já saiu da separação: provavelmente tarde para alterar o endereço");
    if (motivo === "alterar_endereco" && st === "em_separacao")
      alertas.push("Janela crítica: pedido em separação — interceptar hoje");
    if (motivo === "reacao_adversa") alertas.unshift("SEGURANÇA: registro de cosmetovigilância em até 24h");
    if (motivos.length > 1) alertas.push("Mais de um assunto na mesma mensagem: " + motivos.join(" + "));

    return { motivos, motivo, urgencia, autonomia: base.autonomia, acao: base.acao,
             politica: base.politica, evitavel: base.evitavel, alertas };
  }

  const api = { mascarar, classificar, ehFiller, motivosDoTexto, triar };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.Triagem = api;
})(typeof window !== "undefined" ? window : globalThis);
