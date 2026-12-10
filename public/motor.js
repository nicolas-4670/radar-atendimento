/**
 * motor.js — recalcula TODO o radar a partir dos 3 CSVs + parâmetros (navegador e Node).
 * Espelha scripts/build_data.py (a versão de referência em Python); tests/paridade.js garante que batem.
 * Entrada: linhas de conversas, mensagens e pedidos (objetos) + parâmetros editáveis.
 */
(function (root) {
  const T = root.Triagem || (typeof require !== "undefined" ? require("./triagem.js") : null);
  const CONN = /Ah, e também|Aproveitando,|E outra coisa:/;
  const REPETE = /De novo aqui|vez que entro em contato|Ninguém me respondeu/;
  const GENERICA = /^Obrigada pelo contato!/;       // encerramento padrão do agente (1.762 ocorrências nos dados)

  // Parâmetros padrão = parametros.md. A UI permite editar todos.
  const PARAMS = { custo: { whatsapp: 4.8, email: 7.2, reclame_aqui: 42 }, sla: { email: 24, reclame_aqui: 48 },
    fator: 3, faturados: { Gocase: 70000, GoBeauté: 96000 }, pesoRA: 20000, pesoRisco: 50000 };

  // Quais tags "aceitamos" como correta para cada motivo real (mede a qualidade da categorização manual).
  const TAG2MOT = { "Rastreio": ["rastreio"], "Atraso": ["atraso"], "Produto faltando": ["item_faltante", "brinde_faltando"],
    "Avaria": ["avaria", "erro_personalizacao"], "Troca": ["troca_devolucao"], "Cancelamento": ["cancelamento"],
    "Reclamação produto": ["troca_devolucao", "erro_personalizacao", "reacao_adversa"],
    "Financeiro": ["cobranca_duplicada", "pagamento_pendente"], "Dúvida": ["duvida_produto", "prazo_personalizacao"],
    "Promoção": ["cupom_promocao", "brinde_faltando"], "Endereço": ["alterar_endereco"], "Elogio": ["elogio"] };

  /** Leitor de CSV (aspas, vírgulas e quebras de linha dentro de campo). Devolve array de objetos. */
  function parseCSV(txt) {
    const rows = []; let row = [], f = "", q = false;
    for (let i = 0; i < txt.length; i++) {
      const ch = txt[i];
      if (q) { if (ch === '"') { if (txt[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; }
      else if (ch === '"') q = true;
      else if (ch === ",") { row.push(f); f = ""; }
      else if (ch === "\n" || ch === "\r") { if (ch === "\r" && txt[i + 1] === "\n") i++; row.push(f); f = ""; if (row.length > 1 || row[0] !== "") rows.push(row); row = []; }
      else f += ch;
    }
    if (f !== "" || row.length) { row.push(f); rows.push(row); }
    const h = rows.shift();
    return rows.map(r => Object.fromEntries(h.map((k, i) => [k.trim(), r[i] ?? ""])));
  }

  const ts = s => Date.parse(String(s).replace(" ", "T") + "Z");        // relógio sem fuso: só diferenças importam
  const soma = (a, f) => a.reduce((s, x) => s + f(x), 0);
  const agrupa = (a, f) => { const m = new Map(); a.forEach(x => { const k = f(x); (m.get(k) || m.set(k, []).get(k)).push(x); }); return m; };
  const fmtData = ms => new Date(ms).toISOString().slice(0, 10).split("-").reverse().join("/");

  function calcular(conv, msgs, peds, P, regras, acoes) {
    P = { ...PARAMS, ...P };
    const rx = regras.map(r => [r.motivo, new RegExp(r.rx, "i")]);
    const pedBy = Object.fromEntries(peds.map(p => [p.order_id, p]));
    const porConv = agrupa(msgs.map(m => ({ ...m, t: ts(m.timestamp) })), m => m.conversation_id);

    // ---------- 1+2: motivo real, pedido, custo, SLA ----------
    const C = conv.map(r => {
      const ms = (porConv.get(r.conversation_id) || []).sort((a, b) => a.t - b.t);
      const cli = ms.filter(m => m.autor === "cliente").map(m => m.texto);
      const ag = ms.filter(m => m.autor === "agente");
      const achados = [];
      for (const tx of cli) {
        if (T.ehFiller(tx)) continue;
        for (const parte of tx.split(CONN)) {
          const low = parte.toLowerCase(), hit = rx.find(([, re]) => re.test(low));
          if (hit && !achados.includes(hit[0])) achados.push(hit[0]);
        }
      }
      const ped = pedBy[r.order_id] || {};
      const ab = ts(r.data_abertura);
      const c = { id: r.conversation_id, cid: r.customer_id, marca: r.marca, canal: r.canal, status: r.status, n: +r.n_interacoes,
        tag: r.tag_agente || "", ab, abStr: r.data_abertura, textos: cli, motivos: achados.length ? achados : ["outros"],
        semTexto: !cli.length, ped, custo: P.custo[r.canal] ?? 0, repeteMsg: cli.some(t => REPETE.test(t)),
        hResp: ag.length ? (ag[0].t - ab) / 36e5 : NaN,
        soAgenteGenerico: ag.length > 0 && ag.every(m => GENERICA.test(m.texto)) };
      c.motivo = c.motivos[0];
      return c;
    });

    // ---------- 3: recontato = mesmo cliente, mesmo motivo, conversa posterior ----------
    const vistos = new Map();
    [...C].sort((a, b) => a.cid < b.cid ? -1 : a.cid > b.cid ? 1 : a.ab - b.ab).forEach(c => {
      const k = c.cid + "|" + c.motivo; c.recontato = vistos.has(k); vistos.set(k, 1);
    });

    // ---------- SLA da 1ª resposta (WhatsApp conta só 8h–20h; fora disso o relógio começa às 8h) ----------
    C.forEach(c => {
      if (isNaN(c.hResp)) { c.sla = c.status !== "sem_resposta_cliente"; return; }
      if (c.canal === "whatsapp") {
        const h = +c.abStr.slice(11, 13) + +c.abStr.slice(14, 16) / 60;
        const fora = (h >= 8 && h < 20) ? 0 : (((8 - h) % 24) + 24) % 24;
        c.sla = c.hResp - fora > 0.5;
      } else c.sla = c.hResp > (P.sla[c.canal] ?? 24);
    });

    // ---------- 4: qualidade da tag ----------
    const av = C.filter(c => c.motivo !== "outros" && c.tag && c.tag !== "Outros");
    av.forEach(c => c.tagOk = (TAG2MOT[c.tag] || []).includes(c.motivo));
    const reac = C.filter(c => c.motivo === "reacao_adversa");

    // ---------- 5: peso por motivo ----------
    const dias = (Math.max(...C.map(c => c.ab)) - Math.min(...C.map(c => c.ab))) / 864e5 + 1;
    const meses = Math.round(dias / 30);
    const motivos = [...agrupa(C, c => c.motivo)].map(([k, d]) => {
      const A = acoes[k], rec = d.filter(c => c.recontato);
      const o = { motivo: k, rotulo: A.rotulo, tipo: A.tipo, volume: d.length, custo: soma(d, c => c.custo),
        ra: d.filter(c => c.canal === "reclame_aqui").length / d.length, recontato: rec.length / d.length,
        sla: d.filter(c => c.sla).length / d.length };
      o.volume_real = o.volume * P.fator; o.custo_real_90d = o.custo * P.fator; o.custo_mes = o.custo_real_90d / meses;
      o.score = o.custo_real_90d * (1 + o.recontato) + o.ra * P.pesoRA + (k === "reacao_adversa" ? P.pesoRisco : 0);
      return o;
    }).sort((a, b) => b.score - a.score);

    // ---------- cortes: canal, marca, transportadora, UF ----------
    const canais = [...agrupa(C, c => c.canal)].map(([canal, d]) => ({ canal, conv: d.length, custo: soma(d, c => c.custo), sla: d.filter(c => c.sla).length / d.length }));
    const contaPed = (key) => { const m = {}; peds.forEach(p => m[p[key]] = (m[p[key]] || 0) + 1); return m; };
    const taxa = (key, motivosAlvo) => {
      const pe = contaPed(key), ct = {};
      C.filter(c => motivosAlvo.includes(c.motivo) && c.ped[key]).forEach(c => ct[c.ped[key]] = (ct[c.ped[key]] || 0) + 1);
      return Object.keys(pe).map(k => ({ nome: k, pedidos: pe[k], contatos: ct[k] || 0, por_100: +((ct[k] || 0) / pe[k] * 100).toFixed(1) }));
    };
    const transportadoras = taxa("transportadora", ["atraso", "rastreio"]).map(t => ({ transportadora: t.nome, ...t }));
    const ufs = taxa("uf", ["atraso", "rastreio"]).filter(u => u.pedidos >= 30).sort((a, b) => b.por_100 - a.por_100);
    // Foco logístico: pares transportadora×UF com taxa > 3x a mediana (mín. 40 pedidos) (detecta o efeito combinado, não só o médio)
    const pares = (() => {
      const pe = {}, ct = {}, alvo = ["atraso", "rastreio"];
      peds.forEach(p => { const k = p.transportadora + "|" + p.uf; pe[k] = (pe[k] || 0) + 1; });
      C.filter(c => alvo.includes(c.motivo) && c.ped.uf).forEach(c => { const k = c.ped.transportadora + "|" + c.ped.uf; ct[k] = (ct[k] || 0) + 1; });
      const L = Object.keys(pe).filter(k => pe[k] >= 40).map(k => ({ k, t: k.split("|")[0], uf: k.split("|")[1], pedidos: pe[k], contatos: ct[k] || 0, taxa: (ct[k] || 0) / pe[k] * 100 }));
      const med = L.map(x => x.taxa).sort((a, b) => a - b)[Math.floor(L.length / 2)] || 0;
      const foco = L.filter(x => x.taxa > 3 * med);
      const ped = soma(foco, x => x.pedidos), cont = soma(foco, x => x.contatos);
      return { mediana: +med.toFixed(1), transportadoras: [...new Set(foco.map(x => x.t))], ufs: foco.map(x => x.uf), pedidos: ped, contatos: cont,
        taxa: ped ? +(cont / ped * 100).toFixed(1) : 0, excesso_real: (cont - ped * med / 100) * P.fator };
    })();
    const marcas = [...agrupa(C, c => c.marca)].map(([marca, d]) => {
      const top = [...agrupa(d.filter(c => c.motivo !== "outros"), c => c.motivo)].sort((a, b) => b[1].length - a[1].length)[0];
      return { marca, conv: d.length, custo: soma(d, c => c.custo), top: top ? acoes[top[0]].rotulo : "-", topPct: top ? top[1].length / d.length : 0 };
    }).sort((a, b) => b.custo - a.custo);

    // taxa de contato por pedido faturado (usa os volumes de parametros.md)
    const grupo = c => c.marca === "Gocase" ? "Gocase" : "GoBeauté";
    const grupos = ["Gocase", "GoBeauté"].map(g => {
      const n = C.filter(c => grupo(c) === g).length * P.fator;
      return { grupo: g, contatos: n, faturados: P.faturados[g], por_100: +(n / P.faturados[g] * 100).toFixed(1) };
    });

    // qualidade do atendimento humano: respostas só com o encerramento padrão
    const gen = C.filter(c => c.soAgenteGenerico);
    const agenteGen = { n: gen.length, pct: gen.length / C.filter(c => !isNaN(c.hResp)).length,
      naoResolvido: gen.filter(c => c.status !== "resolvido").length / (gen.length || 1) };

    const ra = [...agrupa(C.filter(c => c.canal === "reclame_aqui"), c => c.motivo)].map(([k, d]) => ({ motivo: acoes[k].rotulo, n: d.length })).sort((a, b) => b.n - a.n).slice(0, 6);
    const meta = { amostra: P.fator, meses, conversas: C.length, conversas_reais: C.length * P.fator,
      periodo: fmtData(Math.min(...C.map(c => c.ab))) + " a " + fmtData(Math.max(...C.map(c => c.ab))),
      custo_90d: soma(C, c => c.custo) * P.fator, custo_mes: soma(C, c => c.custo) * P.fator / meses,
      sem_cliente: C.filter(c => c.semTexto).length, sem_cliente_com_tag: C.filter(c => c.semTexto && c.tag).length,
      tag_confere: +(av.filter(c => c.tagOk).length / av.length * 100).toFixed(1), reacoes: reac.length,
      reacoes_pend: reac.filter(c => ["pendente", "reaberto"].includes(c.status)).length,
      reacoes_tag_troca: reac.filter(c => ["Troca", "Outros", "Dúvida", "Avaria", "Reclamação produto"].includes(c.tag)).length,
      elogio_errado: av.filter(c => c.tag === "Elogio" && c.motivo !== "elogio").length,
      sla_estourado: +(C.filter(c => c.sla).length / C.length * 100).toFixed(1),
      recontato_pct: +(C.filter(c => c.recontato).length / C.length * 100).toFixed(1),
      recontato_custo: soma(C.filter(c => c.recontato), c => c.custo) * P.fator };
    return { meta, motivos, canais, marcas, transportadoras, ufs, pares, grupos, agenteGen, ra, contatos: C };
  }

  const api = { PARAMS, parseCSV, calcular };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.Motor = api;
})(typeof window !== "undefined" ? window : globalThis);
