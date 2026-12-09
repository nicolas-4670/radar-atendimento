"""
Classificador de MOTIVO REAL do contato (regras determinísticas, auditáveis).

Por que regras e não só LLM? As ~600 variações de texto dos dados seguem padrões
claros; regras são grátis, instantâneas e explicáveis. O LLM entra no agente
(api/agente.js) para casos novos, redação da resposta e decisão de ação.
Este mesmo módulo é espelhado em public/regras.js (usado no navegador).
"""
import re

# (motivo, regex). A ORDEM IMPORTA: segurança primeiro, elogio por último.
REGRAS = [
    ("reacao_adversa", r"enjoo|manchas vermelhas|inchad|queima[cç]|ardendo|coceira|bolinhas no rosto|pele ficou vermelha|continua ardendo"),
    ("avaria", r"vazando|vazou|quebrad|trincad|amassad|arranhad|riscad|lacre violado|veio aberto|caixa veio aberta|rachada|tampa quebrada|descascando"),
    ("erro_personalizacao", r"personaliza[cç][aã]o manchada|impress[aã]o .*(borrada|torta)|saiu (borrada|torta)|escrito errado|foto .*(veio errada|saiu borrada)|tinta escorreu"),
    ("prazo_personalizacao", r"quanto tempo (demora pra refazer|leva pra personalizar)|mudar as iniciais"),
    ("brinde_faltando", r"brinde|mimo"),
    ("item_faltante", r"faltou|faltando|incompleto|chegou s[oó] o|veio pela metade"),
    ("cobranca_duplicada", r"duas vezes (no cart|na minha conta|da minha conta)|cobrado de novo|saiu duas vezes|n[aã]o reconhe[cç]o|ressarcir"),
    ("pagamento_pendente", r"boleto foi pago|pix foi pago|aguardando pagamento|n[aã]o confirmou"),
    ("cancelamento", r"cancel|desisti|arrependi|sem querer duas vezes|n[aã]o chega a tempo"),
    ("troca_devolucao", r"trocar|devolver|n[aã]o era o que|tamanho errado|cor errada|modelo de celular errado|n[aã]o gostei do cheiro|cheiro some|n[aã]o fixa|fragr[aâ]ncia .*diferente|esperava mais|cheiro muito doce"),
    ("alterar_endereco", r"endere[cç]o|n[uú]mero da casa|vou viajar"),
    ("cupom_promocao", r"cupom|promo[cç][aã]o do site|frete gr[aá]tis|cashback"),
    ("atraso", r"prazo|atrasad|prometeram|estourado|parado em|n[aã]o chegou|at[eé] agora nada|presente"),
    ("rastreio", r"rastreio|status do pedido|cad[eê] meu pedido|onde est[aá]|em tr[aâ]nsito|consegue ver"),
    ("duvida_produto", r"validade|vegano|gravidez|pele oleosa|qu[ií]mica|diferen[cç]a entre|quantas vezes|f[oó]rmula|queda|indu[cç][aã]o|espa[cç]o para|durabilidade|material do"),
    ("elogio", r"agradecer|amei|perfeito|maravilha, chegou"),  # sarcasmo já capturado acima
]
FILLER = re.compile(r"^(ok|certo|obrigad|t[aá] bom|e se n[aã]o chegar|mando foto|segue a foto|isso [eé] um desrespeito|preciso de uma resposta|vou abrir|v[aã]o mandar|quero o brinde)", re.I)

# Rótulo legível + custo evitável (o contato "poderia não existir"?)
META = {
 "reacao_adversa":      ("Reação adversa (cosmetovigilância)", "risco"),
 "avaria":              ("Avaria / vazamento", "processo"),
 "erro_personalizacao": ("Erro de personalização", "processo"),
 "prazo_personalizacao":("Prazo/alteração de personalização", "autoatendimento"),
 "brinde_faltando":     ("Brinde da promoção não veio", "processo"),
 "item_faltante":       ("Item faltando no pedido", "processo"),
 "cobranca_duplicada":  ("Cobrança duplicada / não reconhecida", "processo"),
 "pagamento_pendente":  ("Pagamento não confirmado", "proativo"),
 "cancelamento":        ("Cancelamento / arrependimento", "autoatendimento"),
 "troca_devolucao":     ("Troca / devolução", "autoatendimento"),
 "alterar_endereco":    ("Alterar endereço", "autoatendimento"),
 "cupom_promocao":      ("Cupom / promoção / cashback", "processo"),
 "atraso":              ("Atraso na entrega", "proativo"),
 "rastreio":            ("Rastreio / status", "proativo"),
 "duvida_produto":      ("Dúvida de produto", "autoatendimento"),
 "elogio":              ("Elogio", "nenhum"),
 "outros":              ("Sem texto / não classificado", "nenhum"),
}

def classificar(texto: str) -> str:
    """Devolve o motivo do primeiro texto que casa, na ordem de prioridade."""
    t = (texto or "").lower()
    for motivo, rx in REGRAS:
        if re.search(rx, t):
            return motivo
    return "outros"

def motivos_da_conversa(textos_cliente):
    """Conversa pode ter mais de um assunto ("Ah, e também..."): devolve lista ordenada."""
    achados = []
    for tx in textos_cliente:
        if FILLER.match(tx.strip()):
            continue
        # quebra a frase nos conectores de segundo assunto
        for parte in re.split(r"Ah, e também|Aproveitando,|E outra coisa:", tx):
            mot = classificar(parte)
            if mot != "outros" and mot not in achados:
                achados.append(mot)
    return achados or ["outros"]
