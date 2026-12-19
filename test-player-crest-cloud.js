const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const sharp = require("sharp");
const storage = require("./src/orders/order.storage");
const { executor, createQueue } = require("./src/orders/player-crest/queue");
const renderer = require("./src/orders/player-crest/image");
const crest = require("./src/orders/player-crest/crest");
const clip = require("./src/orders/player-crest/clip");

const player = { categoria: "jogador_escudo", image_executor: executor,
  fields: { sport: "Futebol", player_name: "D'Ávila" }, assets: { team_crest: { files: ["escudo.png"] } } };

const png = shape => sharp(Buffer.from('<svg width="96" height="96">' + shape + '</svg>')).png().toBuffer();
const shield = () => png('<path d="M7 8H89V46Q88 78 48 91Q8 78 7 46Z" fill="white"/>');

test("recusa foto opaca, placa com margem transparente e PNG vazio", async () => {
  for (const bad of [await png('<rect width="96" height="96"/>'),
    await png('<rect x="8" y="8" width="80" height="80"/>'), await png('')]) {
    await assert.rejects(crest.forVideo(bad), /escudo_sem_transparencia/);
  }
  const ready = await crest.prepare(await shield(), "recorte");
  assert(!ready.form);
  const result = await crest.forVideo(ready.source);
  assert(await crest.usable(result));
  const d = await sharp(result).raw().toBuffer();
  assert.equal(d[3], 0);
  assert.deepEqual([...d.subarray((50 * 100 + 50) * 4, (50 * 100 + 51) * 4)], [255,255,255,255]);
});

async function layeredOrder(t, generate, initial) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "clip-crest-"));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const base = path.join(root, "test"), dir = path.join(root, "queue");
  const order = { ...player, entrega: clip.version };
  fs.mkdirSync(base);
  storage.writeOrder(base, order);
  storage.writeStatus(base, "novo");
  const photo = await sharp({ create: { width: 300, height: 540, channels: 3, background: "#539" } }).jpeg().toBuffer();
  fs.writeFileSync(path.join(base, "mascote.png"), photo);
  fs.writeFileSync(path.join(base, "escudo1.png"), initial || await png('<rect width="96" height="96" fill="red"/>'));
  const jobs = [], failures = [], calls = { escudo: 0, jogador: 0 };
  const options = { ...storage, dir, authorize: () => ({ ok:true }),
    enqueueClip: (_, p) => jobs.push(p), onFailure: (_, p, reason) => failures.push(reason),
    renderer: { ...renderer, generate: async form => {
      const logo = form.get("background") === "transparent";
      assert.equal(form.getAll("image[]").length, 1);
      if (logo) {
        assert.equal(form.get("model"), crest.model);
        assert.equal(form.get("image[]").name, "escudo.png");
        assert.equal(form.get("quality"), "low");
        assert.equal(form.get("size"), "1024x1024");
        assert.equal(form.get("output_format"), "png");
        assert.equal(form.get("n"), "1");
      } else {
        assert.equal(form.get("model"), renderer.model);
        assert.equal(form.get("quality"), "medium");
        assert.equal(form.get("image[]").name, "mascote.jpeg");
      }
      const part = logo ? "escudo" : "jogador";
      return generate(part, ++calls[part], photo);
    } } };
  const q = createQueue(options);
  q.enqueue(base, order);
  return { q, options, calls, base, jobs, failures, dir };
}

test("O ajuste de um pedido da versão com recorte usa a foto na geração da cena e não sobrepõe o jogador", async t => {
  const { q, base, jobs, failures, calls } = await layeredOrder(t, (part, n, photo) => part==="escudo" ? shield() : photo);
  storage.writeOrder(base, {...storage.readOrder(base), clip_source:"photo_v1"});
  await q.tick();
  assert.deepEqual(failures, []);
  assert.deepEqual(calls, {escudo:1,jogador:1});
  assert.equal(jobs.length,1);
  assert.equal(jobs[0].clip_source,undefined);
  assert.equal(storage.readOrder(base).clip_source,undefined);
});

for (const rejected of ["escudo", "jogador"]) {
  test("429 no " + rejected + " repete só a parte rejeitada após reiniciar", async t => {
    const { q, options, calls, base, jobs, failures } = await layeredOrder(t, (part, n, photo) => {
      if (part === rejected && n === 1) throw Object.assign(new Error("openai_http_429"),
        { rateLimited: true, retryAfterMs: 60000 });
      return part === "escudo" ? shield() : photo;
    });
    const now = Date.now();
    const clock = t.mock.method(Date, "now", () => now);
    await q.tick();
    assert.equal(jobs.length, 0);
    clock.mock.mockImplementation(() => now + 61000);
    await createQueue(options).tick();
    assert.deepEqual(failures, []);
    assert.equal(jobs.length, 1);
    assert.equal(calls.escudo, rejected === "escudo" ? 2 : 1);
    assert.equal(calls.jogador, rejected === "jogador" ? 2 : 1);
    const file = crest.assetPath(base, jobs[0].clip_crest_key);
    assert(await crest.usable(fs.readFileSync(file)));
    const edited = { ...jobs[0], ajuste_solicitado_em: "outra_luz" };
    storage.writeOrder(base, edited);
    storage.writeStatus(base, "ajuste_pendente");
    const next = createQueue(options);
    next.enqueue(base, edited);
    await next.tick();
    assert.equal(jobs.length, 2);
    assert.equal(jobs[0].clip_crest_key, jobs[1].clip_crest_key);
    assert.equal(calls.escudo, rejected === "escudo" ? 2 : 1);
  });
}

test("escudo pronto dispensa a segunda edição paga e não sobrescreve o anexo", async t => {
  const source = await shield();
  const { q, jobs, base, calls } = await layeredOrder(t, (_, n, photo) => photo, source);
  await q.tick();
  assert.equal(jobs.length, 1);
  assert.deepEqual(calls, { escudo: 0, jogador: 1 });
  assert(fs.readFileSync(path.join(base, "escudo1.png")).equals(source));
});

test("resposta sem recorte nunca é enviada ao PC como placa", async t => {
  const { q, jobs, failures } = await layeredOrder(t, (_, n, photo) => photo);
  await q.tick();
  assert.equal(jobs.length, 0);
  assert.deepEqual(failures, ["escudo_sem_transparencia"]);
});

test("interrupção durante a edição do escudo não repete cobrança", async t => {
  const { q, jobs, dir, calls, failures } = await layeredOrder(t, () => assert.fail());
  const file = path.join(dir, fs.readdirSync(dir)[0]);
  const job = JSON.parse(fs.readFileSync(file, "utf8"));
  fs.writeFileSync(file, JSON.stringify({ ...job, crestPhase: "submitted" }));
  await q.tick();
  assert.deepEqual(calls, { escudo: 0, jogador: 0 });
  assert.equal(jobs.length, 0);
  assert.deepEqual(failures, ["openai_resposta_interrompida"]);
});

test("arquivo original e mapa das duas referências", async () => {
  const folder = path.join(__dirname, "src/orders/player-crest");
  assert.equal(crypto.createHash("sha256").update(fs.readFileSync(path.join(folder, "prompt_jogador_escudo.txt"))).digest("hex"),
    "7212235c7b0b2f7723a8fd4dc65c0ec5ce92a18c673f3d8b7488de6104bf79f3");
  const prompt = renderer.buildPrompt(player);
  assert.ok(prompt.startsWith(fs.readFileSync(path.join(folder, "prompt_jogador_escudo.txt"), "utf8").trim()));
  assert.match(prompt, /IMAGEM 1: FOTO DO JOGADOR/);
  assert.match(prompt, /IMAGEM 2: ESCUDO DO TIME/);
  assert.match(prompt, /D'Ávila/);
  const multi = renderer.buildPrompt({ ...player, motivo_ajuste: "Luz mais suave", fields: { ...player.fields, sport: "Vôlei" } });
  assert.match(multi, /VÔLEI/);
  assert.match(multi, /Luz mais suave/);
});

test("pagamento, exclusão do PC, ajuste e retomada sem uma nova geração", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "jogador-cloud-"));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const base = path.join(root, "order"), dir = path.join(root, "queue");
  fs.mkdirSync(base);
  let paid = false, generated = 0, failures = 0;
  const photo = await sharp({ create: { width: 540, height: 960, channels: 3, background: "#486568" } }).jpeg().toBuffer();
  const crest = await sharp({ create: { width: 80, height: 80, channels: 3, background: "#e9a96f" } }).png().toBuffer();
  fs.writeFileSync(path.join(base, "mascote.png"), photo);
  fs.writeFileSync(path.join(base, "escudo1.png"), crest);
  const options = { dir, readOrder: storage.readOrder, writeOrder: storage.writeOrder,
    readStatus: storage.readStatus, writeStatus: storage.writeStatus,
    authorize: async () => ({ ok: paid, waiting: !paid }),
    onFailure: async () => { failures++; storage.writeStatus(base, "erro"); },
    renderer: { ...renderer, generate: async form => {
      const refs = form.getAll("image[]");
      assert.deepEqual(refs.map(ref => ref.type), ["image/jpeg", "image/png"]);
      assert.deepEqual(Buffer.from(await refs[0].arrayBuffer()), photo);
      assert.deepEqual(Buffer.from(await refs[1].arrayBuffer()), crest);
      generated++; return photo;
    } } };
  const queue = createQueue(options);
  queue.enqueue(base, { categoria: "jogador_escudo" });
  assert.equal(fs.existsSync(dir), false);
  storage.writeOrder(base, player);
  storage.writeStatus(base, "novo");
  queue.enqueue(base, player);
  await queue.tick();
  assert.equal(generated, 0);
  paid = true;
  await Promise.all([queue.tick(), queue.tick()]);
  assert.equal(storage.readStatus(base), "pronto");
  const preview = await sharp(path.join(base, "preview_ia4tube.jpg")).metadata();
  assert.equal(preview.width, 439);
  assert.equal(preview.height, 780);
  assert.equal(preview.format, "jpeg");
  const protectedPixels = await sharp(path.join(base, "preview_ia4tube.jpg")).stats();
  assert.ok(protectedPixels.channels[0].min < 45, "visible dark lettering on a solid background");
  assert.equal((await sharp(path.join(base, "resultado_final.png")).metadata()).format, "png");
  queue.enqueue(base, storage.readOrder(base));
  assert.equal(fs.readdirSync(dir).length, 0);
  const edited = { ...storage.readOrder(base), ajuste_solicitado_em: "2026-11-24T23:10:59Z", motivo_ajuste: "Rever a luz" };
  storage.writeOrder(base, edited);
  storage.writeStatus(base, "ajuste_pendente");
  queue.enqueue(base, edited);
  const file = path.join(dir, fs.readdirSync(dir)[0]);
  const job = JSON.parse(fs.readFileSync(file, "utf8"));
  fs.writeFileSync(file, JSON.stringify({ ...job, phase: "submitted" }));
  fs.writeFileSync(file + ".image", photo);
  await createQueue(options).tick();
  assert.equal(storage.readOrder(base).image_delivered_revision, edited.ajuste_solicitado_em);
  assert.equal(generated, 1);
  const interrupted = { ...player, ajuste_solicitado_em: "later" };
  storage.writeOrder(base, interrupted);
  storage.writeStatus(base, "em_producao");
  queue.enqueue(base, interrupted);
  const pending = path.join(dir, fs.readdirSync(dir)[0]);
  fs.writeFileSync(pending, JSON.stringify({ ...JSON.parse(fs.readFileSync(pending)), phase: "submitted" }));
  await createQueue(options).tick();
  assert.equal(failures, 1);
  assert.equal(generated, 1);
});
