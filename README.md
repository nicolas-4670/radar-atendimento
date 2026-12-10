# Radar de Atendimento — Gocase & GoBeauté
Solução para o **Problema 1 (Atendimento)** do Desafio AI-First do Gogroup: um painel que mostra *por que* os clientes
procuram o atendimento e *quanto custa de verdade*, mais um **agente de IA** que triagem cada contato, decide o que o
sistema faz sozinho e o que precisa de uma pessoa, e redige a resposta.

## O que foi descoberto (amostra de 4.000 conversas, escalada ×3)
| Achado | Número |
|---|---|
| Custo de atendimento | ≈ R$ 36 mil/mês (≈ R$ 108 mil em 90 dias) |
| Maior motivo em custo | Atraso (R$ 9,0 mil/mês) + Rastreio (R$ 4,5 mil/mês): **38% do custo é "cadê meu pedido"** |
| Foco logístico | **Rota Express no Nordeste (PB, PE, RN, CE, BA): 107 contatos de atraso/rastreio por 100 pedidos** vs mediana de ~21. A mesma Rota Express fora do Nordeste (23) e as outras transportadoras no Nordeste (24 a 30) estão normais: o problema é o cruzamento, não a transportadora nem a região isoladamente. Excesso ≈ 1.840 contatos/90 dias |
| Taxa de contato | ≈ 5,1 contatos por 100 pedidos faturados na Gocase e 8,8 na GoBeauté |
| Segurança | 34 reações adversas (≈102 reais), **nenhuma com tag própria**, 12 pendentes/reabertas; política exige registro em 24h |
| Conversas fantasma | 11,5% (459) só têm o bot; em 151 o agente ainda colocou tag |
| Qualidade da tag | só 69,1% batem com o texto; 76 "Elogio" eram reclamações |
| Recontato | 20,1% das conversas repetem assunto = ≈ R$ 28 mil em 90 dias |
| Reclame Aqui | 10% das conversas, ~47% do custo (R$ 42 cada); líder: atraso (127) |

## Três páginas (menu minimalista)
- **Radar** (`#/radar`): números, **os três pontos do período com o que fazer** (reação adversa sempre entra; os outros dois são os de maior custo evitável, calculados dos dados), alertas de qualidade, ranking de motivos, cortes e contatos evitáveis.
- **Agente** (`#/agente`): fila das 4.000 conversas; a triagem roda ao selecionar um contato e reanalisa enquanto você digita ("Testar outra mensagem" limpa o contexto do pedido; "Gerar outra resposta" pede nova redação).
- **Simulador** (`#/simulador`): seis alavancas (aviso proativo, corredor logístico, autoatendimento, FAQ, expedição, cobrança/cupom) sem dupla contagem; metas editáveis ou cenários Conservador/Base/Ambicioso. Mostra economia por mês e ano, contatos e reclamações públicas evitados. As bases vêm dos dados; **as metas são hipóteses** e o custo de implementar não está incluído.

## Recalcular tudo (motor.js)
O painel **não depende de números pré-calculados**: `public/motor.js` lê os CSVs completos (`public/dados/`, 4.000 conversas,
14.559 mensagens, 3.237 pedidos, com CPF/telefone mascarados) e refaz classificação, custos, SLA, recontato, qualidade
da tag e cortes em ~0,1 s no navegador. Em "⚙️ Dados e parâmetros" dá para editar custos, SLAs, fator da amostra,
volumes faturados e pesos do score, ou **enviar novos CSVs** ("Restaurar originais" volta aos arquivos e aos parâmetros do desafio; com uma exportação completa, use fator da amostra = 1) (processados localmente, nada sai do computador).
`node tests/paridade.js` confere que o motor JS reproduz a análise de referência em Python (`scripts/build_data.py`).
A fila do agente cobre as 4.000 conversas, com busca e filtro por autonomia.

## Como o motivo "real" é calculado
`scripts/classificador.py` lê **o texto do cliente** (não a tag) com ~16 regras ordenadas por prioridade
(segurança → avaria → … → elogio). Trata sarcasmo ("Que maravilha, chegou vazando"), dois assuntos na mesma
mensagem ("Ah, e também…") e respostas-filler ("ok, aguardo"). Regras foram escolhidas ao LLM porque os padrões
são estáveis, grátis, instantâneos e auditáveis. As mesmas regras rodam no navegador e na API (`regras.json`).

## Prioridade (o que atacar primeiro)
`score = custo_90d × (1 + taxa_recontato) + %Reclame_Aqui × 20.000 + bônus de risco (reação adversa: 50.000)`.
O custo usa a tabela de `parametros.md`. Pesos de RA e risco são **julgamentos**, ajustáveis em `build_data.py`.

## Contatos que "poderiam não existir"
Cada motivo recebe um tipo: **proativo** (avisar antes: rastreio, atraso, pagamento), **autoatendimento**
(troca, cancelamento, endereço, FAQ) ou **processo** (corrigir a causa: avaria, falta, cobrança, cupom).
O painel tem um controle de % de eliminação: é uma **premissa**, não uma previsão.

## O agente de IA (`api/agente.js`)
Camadas, da mais segura à mais flexível:
1. **Máscara de PII** (CPF e telefone viram `[CPF]`/`[TEL]`) antes de qualquer envio ao modelo.
2. **Regras decidem** motivo, urgência, autonomia e política aplicável (`public/acoes.json`, `public/triagem.js`).
3. **LLM (Groq, llama-3.3-70b)** só redige a resposta e um resumo, restrito à política informada.
4. **Guarda-corpos em código**: em reação adversa, qualquer menção a troca/reenvio é substituída; respostas que
   peçam CPF/senha são descartadas.
5. **Fallback**: sem chave ou se o LLM falhar, usa resposta-modelo. O sistema nunca fica indisponível.

### O que o sistema faz sozinho × o que precisa de pessoa
| Autonomia | Motivos | Por quê |
|---|---|---|
| 🤖 Sozinho | rastreio, dúvida de produto, troca, cancelamento, pagamento pendente, prazo de personalização, elogio | política clara, baixo risco, reversível |
| ✅ Prepara + aprovação | avaria, item faltante, erro de personalização, brinde, cobrança duplicada, atraso, cupom, endereço | envolve dinheiro, estoque ou risco de fraude |
| 👤 Pessoa | **reação adversa** | segurança do cliente e exigência regulatória (protocolo em 24h, responsável técnica) |

Modificadores de urgência: recontato (+1), Reclame Aqui (+1), pedido ≥ R$ 250 (+1), entrega atrasada (+1).
Alertas de coerência: relato de avaria com pedido ainda "em trânsito", janela de alteração de endereço fechada etc.

## Limitações e suposições (transparência)
- Dados sintéticos; a amostra é 1/3 dos clientes, por isso os valores são multiplicados por 3 (parâmetro editável).
- Alteração de endereço: tratei `em_separacao` como "janela crítica" (a política diz *antes* da separação); validar com a operação.
- Não há data de recebimento nos dados: as janelas de 7 e 30 dias das políticas não são verificadas automaticamente.
- Conversas sem texto útil (1.446) ficam fora do ranking; a tag manual não foi usada para "adivinhar" o motivo.
- Verifiquei se agentes encerravam só com a frase padrão "Obrigada pelo contato!": são apenas 15 conversas (0,4%), então não virou achado.
- O foco logístico (transportadora×UF) usa pares com ≥ 40 pedidos e taxa > 3x a mediana; é um critério ajustável no código.
- Pesos do score e % de eliminação são hipóteses ajustáveis. Ações são **simuladas** (sem integração real com ERP/gateway).
- Custo do Reclame Aqui já inclui impacto reputacional estimado (parametros.md): não somei de novo.

## Estrutura
```
api/agente.js          agente (serverless, Groq)
public/index.html      shell das 2 páginas (#/radar e #/agente)  public/app.js interface  public/estilo.css tema azul-marinho
public/triagem.js      máscara de PII, classificação, urgência, autonomia (browser + Node)
public/regras.json     regras de motivo (geradas do Python)   public/acoes.json  ações/políticas por motivo
public/motor.js        recalcula o radar inteiro (browser + Node)   public/dados/  CSVs completos, PII mascarada
public/data.json       saída da análise de referência (Python)       scripts/classificador.py, build_data.py  referência
tests/paridade.js      motor JS == Python
```

## Rodar e publicar
```bash
python scripts/build_data.py        # regenera data.json/regras.json (precisa da pasta data/ com os CSV)
npm i -g vercel && vercel dev       # roda local com a API (crie .env com GROQ_API_KEY)
```
Deploy: ver passo a passo no chat / `vercel --prod`. Variável obrigatória para IA real: `GROQ_API_KEY`.
