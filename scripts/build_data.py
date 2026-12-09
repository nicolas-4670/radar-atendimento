"""
Pipeline de análise -> public/data.json (consumido pelo painel).
Uso: python scripts/build_data.py   (lê ./data/*.csv)

Etapas: 1) classifica o motivo real  2) cruza com pedidos  3) calcula custo e
reincidência  4) mede qualidade das tags  5) pontua prioridade  6) exporta
exemplos já mascarados (sem CPF/telefone) para a demo do agente.
"""
import json, re, sys, pandas as pd, numpy as np
sys.path.insert(0, "scripts")
from classificador import motivos_da_conversa, META

AMOSTRA = 3                      # 1 em cada 3 clientes -> multiplica por 3 p/ escala real
CUSTO = {"whatsapp": 4.80, "email": 7.20, "reclame_aqui": 42.00}   # parametros.md
SLA_H = {"email": 24, "reclame_aqui": 48}

c = pd.read_csv("data/conversas.csv", parse_dates=["data_abertura"])
m = pd.read_csv("data/mensagens.csv", parse_dates=["timestamp"])
p = pd.read_csv("data/pedidos.csv")

# ---------- 1) motivo real ----------
textos = m[m.autor == "cliente"].sort_values("timestamp").groupby("conversation_id").texto.apply(list)
c["motivos"] = c.conversation_id.map(lambda i: motivos_da_conversa(textos.get(i, [])))
c["motivo"] = c.motivos.str[0]
c["sem_texto_cliente"] = ~c.conversation_id.isin(textos.index)

# ---------- 2) pedidos ----------
c = c.merge(p[["order_id","status_entrega","transportadora","uf","valor","descricao_produto"]], on="order_id", how="left")
c["custo"] = c.canal.map(CUSTO)

# ---------- 3) reincidência: mesmo cliente, mesmo motivo, conversa posterior ----------
c = c.sort_values(["customer_id","data_abertura"])
c["recontato"] = c.groupby(["customer_id","motivo"]).cumcount() > 0
c["repete_msg"] = c.conversation_id.map(lambda i: any(re.search(r"De novo aqui|vez que entro em contato|Ninguém me respondeu", t) for t in textos.get(i, [])))

# ---------- SLA 1ª resposta humana ----------
ag = m[m.autor == "agente"].groupby("conversation_id").timestamp.min()
c["h_resp"] = (c.conversation_id.map(ag) - c.data_abertura).dt.total_seconds() / 3600
def estourou(r):
    if pd.isna(r.h_resp): return r.status != "sem_resposta_cliente"
    if r.canal == "whatsapp":      # conta só horário comercial (8-20h): fora dele, o relógio começa às 8h
        h = r.data_abertura.hour + r.data_abertura.minute/60
        espera = r.h_resp - (0 if 8 <= h < 20 else (8 - h) % 24)
        return espera > 0.5
    return r.h_resp > SLA_H[r.canal]
c["sla_estourado"] = c.apply(estourou, axis=1)

# ---------- 4) qualidade da tag ----------
TAG2MOT = {"Rastreio":{"rastreio"},"Atraso":{"atraso"},"Produto faltando":{"item_faltante","brinde_faltando"},
 "Avaria":{"avaria","erro_personalizacao"},"Troca":{"troca_devolucao"},"Cancelamento":{"cancelamento"},
 "Reclamação produto":{"troca_devolucao","erro_personalizacao","reacao_adversa"},
 "Financeiro":{"cobranca_duplicada","pagamento_pendente"},"Dúvida":{"duvida_produto","prazo_personalizacao"},
 "Promoção":{"cupom_promocao","brinde_faltando"},"Endereço":{"alterar_endereco"},"Elogio":{"elogio"}}
av = c[(c.motivo != "outros") & c.tag_agente.notna() & (c.tag_agente != "Outros")].copy()
av["ok"] = av.apply(lambda r: r.motivo in TAG2MOT[r.tag_agente], axis=1)
tag_ok = float(av.ok.mean())
c["tag_confere"] = c.index.map(av.ok.to_dict())
reacoes = c[c.motivo == "reacao_adversa"]
elogio_errado = av[(av.tag_agente == "Elogio") & (av.motivo != "elogio")]

# ---------- 5) peso por motivo ----------
g = c.groupby("motivo")
t = pd.DataFrame({
  "volume": g.size(), "custo": g.custo.sum(),
  "ra": g.apply(lambda d: (d.canal == "reclame_aqui").mean()),
  "recontato": g.recontato.mean(), "sla": g.sla_estourado.mean(),
  "reaberto": g.apply(lambda d: (d.status == "reaberto").mean()),
  "pendente": g.apply(lambda d: (d.status == "pendente").mean()),
}).reset_index()
t["recontato_custo"] = t.motivo.map(c[c.recontato].groupby("motivo").custo.sum()).fillna(0)
t["volume_real"] = t.volume * AMOSTRA
t["custo_real_90d"] = t.custo * AMOSTRA
t["custo_mes"] = t.custo_real_90d / 3
t["rotulo"] = t.motivo.map(lambda k: META[k][0]); t["tipo"] = t.motivo.map(lambda k: META[k][1])
# Prioridade = custo direto + custo do recontato + peso de risco (RA / reação adversa)
t["score"] = (t.custo_real_90d * (1 + t.recontato) + t.ra * 20000 + np.where(t.motivo == "reacao_adversa", 50000, 0))
t = t.sort_values("score", ascending=False)

# ---------- cortes ----------
por_canal = c.groupby("canal").agg(conv=("custo","size"), custo=("custo","sum"), sla=("sla_estourado","mean")).reset_index()
por_marca = c.groupby("marca").agg(conv=("custo","size"), custo=("custo","sum")).reset_index()
# taxa de contato por transportadora = conversas de atraso/rastreio / pedidos dessa transportadora
ped_t = p.groupby("transportadora").size()
tr = c[c.motivo.isin(["atraso","rastreio"])].groupby("transportadora").size()
transp = pd.DataFrame({"pedidos": ped_t, "contatos": tr}).fillna(0).reset_index()
transp["por_100"] = (transp.contatos / transp.pedidos * 100).round(1)
transp = transp.rename(columns={"index": "transportadora"})
ra_motivo = c[c.canal == "reclame_aqui"].groupby("motivo").size().sort_values(ascending=False).head(6)
marca_motivo = pd.crosstab(c.marca, c.motivo)

# ---------- 6) exemplos mascarados p/ demo ----------
def mascarar(s):
    s = re.sub(r"\d{3}\.\d{3}\.\d{3}-\d{2}", "[CPF]", s)
    return re.sub(r"\(\d{2}\) \d{5}-\d{4}", "[TEL]", s)
ex = []
rng = np.random.default_rng(7)
for mot, d in c[~c.sem_texto_cliente & (c.motivo != "outros")].groupby("motivo"):
    for _, r in d.sample(min(4, len(d)), random_state=3).iterrows():
        tx = [mascarar(x) for x in textos[r.conversation_id]]
        ex.append(dict(id=r.conversation_id, canal=r.canal, marca=r.marca, tag=None if pd.isna(r.tag_agente) else r.tag_agente,
            texto=tx[0], status_entrega=r.status_entrega, transportadora=r.transportadora, uf=r.uf,
            valor=round(float(r.valor), 2), produto=r.descricao_produto, recontato=bool(r.repete_msg),
            motivo_regra=r.motivo))
rng.shuffle(ex)

K = lambda df: json.loads(df.to_json(orient="records"))
out = dict(
  meta=dict(amostra=AMOSTRA, conversas=len(c), conversas_reais=len(c)*AMOSTRA, periodo="02/07/2026 a 29/09/2026",
    custo_90d=float(c.custo.sum()*AMOSTRA), custo_mes=float(c.custo.sum()*AMOSTRA/3),
    sem_cliente=int(c.sem_texto_cliente.sum()), sem_cliente_com_tag=int((c.sem_texto_cliente & c.tag_agente.notna()).sum()),
    tag_confere=round(tag_ok*100,1), reacoes=int(len(reacoes)), reacoes_pend=int((reacoes.status.isin(["pendente","reaberto"])).sum()),
    reacoes_tag_troca=int(reacoes.tag_agente.isin(["Troca","Outros","Dúvida","Avaria","Reclamação produto"]).sum()),
    elogio_errado=int(len(elogio_errado)), sla_estourado=round(float(c.sla_estourado.mean())*100,1),
    recontato_pct=round(float(c.recontato.mean())*100,1), recontato_custo=float(c[c.recontato].custo.sum()*AMOSTRA)),
  motivos=K(t), canais=K(por_canal), marcas=K(por_marca), transportadoras=K(transp),
  ra=[dict(motivo=META[k][0], n=int(v)) for k, v in ra_motivo.items()],
  exemplos=ex)
json.dump(out, open("public/data.json", "w"), ensure_ascii=False, indent=1, default=float)

pd.set_option("display.width", 220)
print(json.dumps(out["meta"], ensure_ascii=False, indent=1))
print(t[["rotulo","volume_real","custo_mes","ra","recontato","sla","score","tipo"]].round(2).to_string())
print(por_canal); print(transp)
print("RA:", out["ra"])
print("n exemplos", len(ex))

# ---------- fonte única de regras/ações p/ navegador e API (JSON) ----------
from classificador import REGRAS
json.dump([{"motivo": k, "rx": rx} for k, rx in REGRAS], open("public/regras.json", "w"), ensure_ascii=False, indent=1)
