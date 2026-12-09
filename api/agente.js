/**
 * POST /api/agente  — função serverless (Vercel).
 * Entrada : { texto, ctx:{canal, marca, status_entrega, transportadora, valor, produto, recontato} }
 * Saída   : triagem determinística + resposta ao cliente redigida por LLM (Groq).
 *
 * Camadas:  (1) máscara de PII  (2) regras decidem motivo/risco/autonomia  (3) LLM escreve a resposta
 *           (4) guarda-corpos em código corrigem a saída  (5) sem chave/erro => resposta-modelo (fallback)
 */
const T = require("../public/triagem.js");
const REGRAS = require("../public/regras.json");
const ACOES = require("../public/acoes.json");

const MODELO = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";

// Respostas-modelo: usadas quando não há chave de API ou o LLM falha.
const MODELOS = {
  reacao_adversa: "Sentimos muito pelo ocorrido. Por precaução, suspenda o uso do produto agora. Para registrarmos o caso com nossa responsável técnica, pode nos enviar o nome do produto, o lote (na embalagem), uma descrição do que aconteceu e fotos? Se os sintomas piorarem, procure atendimento médico.",
  avaria: "Que chato isso! Vamos resolver: pode nos enviar uma foto da embalagem e do produto? Com a foto, providenciamos o reenvio sem custo.",
  item_faltante: "Sentimos muito pela falha no pedido! Pode nos enviar uma foto do que chegou? Assim que recebermos, reenviamos o item faltante sem custo.",
  rastreio: "Olá! Consultei seu pedido e ele está em trânsito. Assim que houver atualização, avisaremos você por aqui.",
  atraso: "Entendemos a sua frustração. Já estamos acionando a transportadora e voltamos com uma nova previsão. Se o prazo se estender, vamos oferecer uma solução para você.",
  cobranca_duplicada: "Vamos verificar a cobrança agora com nosso Financeiro. Se confirmada a duplicidade, o estorno sai em até 2 faturas (cartão) ou 5 dias úteis (pix).",
  pagamento_pendente: "Consultamos o pagamento e estamos validando a compensação. Assim que confirmar, o pedido é liberado e avisamos você.",
  cancelamento: "Sem problemas! Vamos verificar o status do pedido para cancelar e providenciar o reembolso.",
  troca_devolucao: "Claro! Vou te enviar o passo a passo da troca por e-mail. Lembrando: 1 troca por pedido em até 30 dias, com até 20% do produto utilizado.",
  alterar_endereco: "Vamos tentar ajustar agora, pois só é possível antes da separação do pedido. Já verifico e te confirmo em instantes.",
  duvida_produto: "Ótima pergunta! Vou te mandar as informações do produto. Se for sobre uso em condições de saúde, o ideal é consultar um profissional.",
  elogio: "Que alegria ler isso! Obrigada por escolher a gente 💜",
};
const modelo = (m) => MODELOS[m] || "Obrigada pelo contato! Já estamos verificando e retornamos em breve.";

async function chamarLLM(msg, tri, ctx) {
  const sistema = `Você é o agente de atendimento das marcas Gocase e GoBeauté. Escreva em português do Brasil, tom caloroso, direto, no máximo 4 frases.
Regras: use APENAS a política informada; não invente prazos, valores nem códigos; não prometa nada que a política não cubra; nunca peça CPF, senha ou dados de cartão.
Responda SOMENTE um JSON: {"resposta": string, "resumo": string (1 frase para o analista)}`;
  const usuario = JSON.stringify({ mensagem_cliente: msg, motivo: tri.motivo, politica: tri.politica, acao_interna: tri.acao,
    contexto_pedido: ctx, alertas: tri.alertas });
  const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + process.env.GROQ_API_KEY },
    body: JSON.stringify({ model: MODELO, temperature: 0.3, response_format: { type: "json_object" },
      messages: [{ role: "system", content: sistema }, { role: "user", content: usuario }] }),
  });
  if (!r.ok) throw new Error("Groq " + r.status);
  const j = await r.json();
  return JSON.parse(j.choices[0].message.content);
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ erro: "use POST" });
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const msg = T.mascarar(body.texto).slice(0, 1500);           // (1) PII fora, tamanho limitado
    const ctx = body.ctx || {};
    const tri = T.triar(msg, ctx, REGRAS, ACOES);                // (2) decisão determinística

    let resposta = modelo(tri.motivo), resumo = "", fonte = "modelo";
    if (process.env.GROQ_API_KEY && msg.trim()) {
      try { const o = await chamarLLM(msg, tri, ctx); resposta = o.resposta || resposta; resumo = o.resumo || ""; fonte = "llm"; }
      catch (e) { fonte = "modelo (LLM indisponível)"; }
    }

    // (4) guarda-corpos: segurança não pode ser contornada pelo LLM
    if (tri.motivo === "reacao_adversa" && /troc(a|ar)|reenvi/i.test(resposta)) { resposta = modelo("reacao_adversa"); fonte += " + guarda-corpo"; }
    if (/cpf|senha|cart[aã]o n[uú]mero/i.test(resposta) && !/\[CPF\]/.test(resposta)) resposta = modelo(tri.motivo);

    // Protocolo pré-preenchido para o time técnico (nunca enviado automaticamente)
    const protocolo = tri.motivo === "reacao_adversa" ? {
      produto: ctx.produto || "(confirmar)", lote: "(solicitar ao cliente)", descricao: msg,
      fotos: "(solicitar)", prazo: "24h", destino: "Responsável técnica" } : null;

    res.status(200).json({ ...tri, resposta, resumo, protocolo, fonte, mensagem_mascarada: msg });
  } catch (e) { res.status(500).json({ erro: String(e.message || e) }); }
};
