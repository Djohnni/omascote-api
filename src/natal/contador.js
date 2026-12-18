"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { randomBytes, createHmac } = require("node:crypto");
const calendario = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" });
const vazio = () => ({ entrada: 0, video: 0, fim: 0, logos: 0, whatsapp: 0 });
const campos = Object.keys(vazio());
const siteIa4tube = req => req.get("Origin") === "https://ia4tube.com";

// A instância única do Natal usa o disco persistente. Um arquivo pequeno por dia,
// sem identificadores, endereços, URLs, códigos, arquivos de clientes ou históricos individuais.
function criarContador(dataDir, agora = Date.now) {
  const pasta = path.resolve(dataDir, "natal-contagem-ia4tube");
  let fila = Promise.resolve(), pendentes = 0;
  let janela, chave, total;
  const limites = new Map();
  function admitir(rede) {
    const minuto = Math.floor(agora() / 60000);
    if (janela !== minuto) {
      limites.clear();
      chave = randomBytes(16);
      janela = minuto;
      total = 0;
    }
    // Controle transitório contra abuso, fora das estatísticas. Expira a cada minuto.
    if (total >= 6000 || pendentes >= 200) return false;
    const k = createHmac("sha256", chave).update(String(rede)).digest("hex");
    const n = limites.get(k) || 0;
    if (n >= 240) return false;
    limites.set(k, n + 1);
    total++;
    return true;
  }

  async function abrir(arquivo) {
    const registro = JSON.parse(await fs.readFile(arquivo, "utf8"));
    const dia = vazio();
    for (const campo of campos) {
      if (!Number.isSafeInteger(registro[campo]) || registro[campo] < 0) throw new Error("Contagem inválida");
      dia[campo] = registro[campo];
    }
    return dia;
  }

  function somar(campo) {
    if (!campos.includes(campo)) return Promise.reject(new Error("Etapa inválida"));
    const data = calendario.format(agora());
    pendentes++;
    const tarefa = fila.then(async () => {
      await fs.mkdir(pasta, { recursive: true, mode: 0o700 });
      const arquivo = path.join(pasta, data + ".json");
      const dia = await abrir(arquivo).catch(e => {
        if (e.code === "ENOENT") return vazio();
        throw e;
      });
      dia[campo]++;
      await fs.writeFile(arquivo + ".part", JSON.stringify(dia), { mode: 0o600 });
      await fs.rename(arquivo + ".part", arquivo);
    });
    fila = tarefa.catch(() => {}).finally(() => { pendentes--; });
    return tarefa;
  }

  async function ler() {
    await fila;
    const dias = [];
    const arquivos = await fs.readdir(pasta).catch(e => {
      if (e.code === "ENOENT") return [];
      throw e;
    });
    for (const nome of arquivos.sort().reverse()) {
      if (!/^\d{4}-\d{2}-\d{2}\.json$/.test(nome)) continue;
      dias.push({ data: nome.slice(0, 10), ...await abrir(path.join(pasta, nome)) });
    }
    return { hoje: calendario.format(agora()), dias };
  }

  return { somar, ler, admitir };
}

module.exports = { criarContador, siteIa4tube };
