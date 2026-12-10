// Garante que o motor JS reproduz a análise de referência em Python (public/data.json).
const fs = require("fs"), M = require("../public/motor.js");
const rd = f => M.parseCSV(fs.readFileSync(__dirname + "/../public/dados/" + f, "utf8"));
const regras = require("../public/regras.json"), acoes = require("../public/acoes.json"), ref = require("../public/data.json");
const t0 = Date.now(), D = M.calcular(rd("conversas.csv"), rd("mensagens.csv"), rd("pedidos.csv"), {}, regras, acoes);
let falhas = 0;
const ck = (nome, a, b) => { const ok = typeof a === "number" ? Math.abs(a - b) < 0.06 : a === b; if (!ok) { falhas++; console.log("DIFERE", nome, a, b); } };
for (const k of Object.keys(ref.meta)) if (k !== "periodo") ck("meta." + k, D.meta[k], ref.meta[k]);
for (const r of ref.motivos) { const m = D.motivos.find(x => x.motivo === r.motivo); ["volume", "custo", "recontato", "sla", "ra", "score"].forEach(f => ck(r.motivo + "." + f, m[f], r[f])); }
console.log(falhas ? falhas + " divergências" : "OK: motor JS == referência Python", "(" + D.contatos.length + " conversas em " + (Date.now() - t0) + " ms)");
console.log(D.grupos, D.agenteGen, D.ufs.slice(0, 3), D.marcas.slice(0, 2));
process.exit(falhas ? 1 : 0);
