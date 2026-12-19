"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const sharp = require("sharp");
const jwt = require("jsonwebtoken");
const { injectRequest } = require("./test-support/inject-request");

function verifyClipAudio(folder) {
  const run = require('node:child_process').execFileSync;
  const info = ['clip.mp4','previa.mp4'].map((file,index)=>{
    const filename=path.join(folder,file);
    const {streams,format}=JSON.parse(run('ffprobe',['-v','error','-show_streams','-show_format','-of','json',filename],{windowsHide:true}));
    assert.equal(streams.filter(s=>s.codec_type==='video').length,1);
    assert.equal(streams.find(s=>s.codec_type==='video').width,index?324:720);
    assert.equal(streams.filter(s=>s.codec_name==='aac').length,1);
    assert.match(format.tags.comment,/https:\/\//);
    return run('ffmpeg',['-v','error','-i',filename,'-map','0:a:0','-c','copy','-f','hash','-'],{windowsHide:true,encoding:'utf8'});
  });
  assert.equal(info[0],info[1]);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "preview-checkout-"));
Object.assign(process.env, { NODE_ENV: "test", OMASCOTE_DATA_DIR: dir, JWT_SECRET: "local-preview-test-secret-only",
  BOT_ADMIN_WHATSAPP: "11990000011", MP_ACCESS_TOKEN: "TEST-LOCAL-PREVIEW",
  MP_WEBHOOK_SECRET: "test-preview-only", RADAR_ENABLED: "false", WEEKLY_PLANS_ENABLED: "false",
  IMAGE_PREVIEW_CHECKOUT: "true", PLAYER_CREST_CLOUD_ENABLED: "false" });
delete process.env.DATABASE_URL;
delete process.env.POSTGRES_URL;
delete process.env.RADAR_DATABASE_EMBEDDED_PATH;

const gateway = new Map();
const nativeFetch = global.fetch;
global.fetch = async (input, options = {}) => {
  const url = String(input);
  if (url === "https://api.mercadopago.com/v1/orders" && options.method === "POST") {
    const data = JSON.parse(options.body);
    const n = gateway.size + 1001;
    const order = { ...data, id: "ORD-" + n, status: "action_required", country_code: "BRA",
      transactions: { payments: [{ id: "PAY-" + n, amount: data.total_amount, status: "action_required",
        payment_method: { id: "pix", type: "bank_transfer", qr_code: "TEST-COPY", qr_code_base64: "UVI=" } }] } };
    gateway.set(order.id, order);
    return Response.json(order, { status: 201 });
  }
  if (url.startsWith("https://api.mercadopago.com/v1/orders/")) return Response.json(gateway.get(url.split("/").at(-1)));
  throw Error("unexpected network");
};
const { app, __mpOrdersV2Test } = require("./server");
let local;
test.after(async () => {
  if (local) await new Promise(resolve=>local.close(resolve));
  global.fetch = nativeFetch;
  fs.rmSync(dir, {recursive:true, force:true, maxRetries:5});
});
const bot = jwt.sign({ whatsapp:process.env.BOT_ADMIN_WHATSAPP }, process.env.JWT_SECRET);
const request = (token, method, endpoint, extra={}) => injectRequest(app, {
  method, path:endpoint, remoteAddress:"198.18.0.2", ...extra,
  headers: { ...(token ? {Authorization:"Bearer " + token} : {}), ...extra.headers }
});
const post = (token, endpoint, json={}) => request(token, "POST", endpoint, {json});
async function get(token, endpoint) {
  const res = await nativeFetch("http://127.0.0.1:" + local.address().port + endpoint, {
    headers:token ? { Authorization:"Bearer " + token } : {}
  });
  const body=Buffer.from(await res.arrayBuffer());
  const text=body.toString();
  return {status:res.status,body,text,json:res.headers.get('content-type')?.includes("json") ? JSON.parse(text) : null};
}
async function guest(appMode=false) {
  const {json} = await request(null,"POST","/auth/visitor-art-bonus",{
    headers:appMode ? {"X-Omascote-App-Mode":"app"} : {}, json:{browser_key:crypto.randomBytes(32).toString("hex")}
  });
  assert.equal(json.tester_image_bonus.remaining,0);
  return json.token;
}
let original;
test.before(async () => {
  await new Promise(resolve=>{local=app.listen(0,"127.0.0.1",resolve);});
  original = await sharp({create:{width:800,height:1200,channels:3,background:"#799cac"}}).png().toBuffer();
});
const submit = (token, id, mode="image", extra={}) => request(token,"POST","/pedidos",{
  headers:jwt.decode(token).app_visitor_session ? {"X-Omascote-App-Mode":"app"} : {},
  multipart:{fields:{flyer_tipo:"escudo3d",rodada:"Escudo 3D", data:"Escudo 3D",client_request_id:id,
    art_credit_checkout:"1",image_price_version:"gmail2",delivery_mode:mode,
    fields_json:JSON.stringify({delivery_mode:mode,sport:"Futebol"}), ...extra},
    files:[{field:"escudo1",filename:"escudo.png",contentType:"image/png",data:original}]}
});
async function upload(id) {
  const response = await request(bot,"POST","/bot/pedidos/"+id+"/upload-resultado",{
    multipart:{fields:{},files:[{field:"resultado",filename:"resultado.png",contentType:"image/png",data:original}]}
  });
  assert.equal(response.status,200,response.text);
}
test("guest can inspect a protected image before Pix, receive the exact original once paid, and retry safely",async () => {
  const token = await guest();
  const expired = await submit(token,"legacy_request_0001","image",{image_bonus_required:"1"});
  assert.equal(expired.status,409);
  const created = await submit(token,"preview_request_001");
  assert.equal(created.status,200,created.text);
  const id=created.json.pedido_id;
  const url="/pedidos/"+id;
  assert.equal(created.json.pagamento_pendente,true);
  assert.equal(created.json.requer_pix_antes_criacao,false);
  assert.equal(created.json.valor_pendente,5.9);
  assert.equal((await submit(token,"preview_request_001")).json.pedido_id,id);
  assert.equal((await post(token,url+"/gerar-pix")).status,409);
  assert.equal(gateway.size,0);
  assert.ok((await get(bot,"/bot/pedidos/novos")).text.includes(id));
  await upload(id);
  const order=(await get(token,"/meus-pedidos")).json.pedidos[0];
  assert.ok(order.imagem_url);
  assert.equal(order.pode_baixar,false);
  assert.equal(order.pode_pedir_ajuste,false);
  assert.equal((await get(null,url+"/preview")).status,403);
  const preview=await get(null,new URL(order.imagem_url).pathname+new URL(order.imagem_url).search);
  assert.equal(preview.status,200,preview.text.slice(0,100));
  const meta=await sharp(preview.body).metadata();
  assert.equal(meta.format,"jpeg");
  assert.ok(meta.width<=480);
  assert.ok((await sharp(preview.body).stats()).channels[0].min<60);
  for(const action of ["aprovar","solicitar-ajuste","download-ticket"]) {
    assert.equal((await post(token,url+"/"+action,{motivo:"outra cor"})).status,403,action);
  }
  for(const action of ["download-resultado","zip"]) assert.equal((await get(token,url+"/"+action)).status,403);
  const pix=await post(token,url+"/gerar-pix");
  assert.equal(pix.status,200,pix.text);
  assert.equal((await post(token,url+"/pagar-com-saldo")).status,409);
  const orderPix=gateway.get(pix.json.order_id);
  orderPix.status="processed";
  orderPix.total_paid_amount=orderPix.total_amount;
  Object.assign(orderPix.transactions.payments[0],{status:"processed",status_detail:"accredited",paid_amount:orderPix.total_amount});
  await __mpOrdersV2Test.processarOrderV2(orderPix.id,{source:"test"});
  await __mpOrdersV2Test.processarOrderV2(orderPix.id,{source:"test"});
  const paid=(await get(token,"/meus-pedidos")).json.pedidos[0];
  assert.equal(paid.pagamento_pendente,false);
  assert.equal(paid.status,"pronto");
  assert.equal((await get(token,"/me")).json.saldo_extra,0);
  assert.equal((await post(token,url+"/aprovar")).status,200);
  const result=await get(token,url+"/download-resultado");
  assert.equal(result.status,200,result.text.slice(0,100));
  assert.ok(result.body.equals(original));
  assert.ok(!(await get(bot,"/bot/pedidos/novos")).text.includes(id));
});

test("Android keeps video prepayment and allows a separate image preview",async () => {
  const token=await guest(true);
  const video=await submit(token,"preview_video_app_001","image_video");
  assert.equal(video.status,200,video.text);
  assert.equal(video.json.requer_pix_antes_criacao,true);
  assert.equal(video.json.valor_pendente,18.9);
  const image=await submit(token,"preview_image_app_001");
  assert.equal(image.status,200,image.text);
  assert.equal(image.json.requer_pix_antes_criacao,false);
  const jobs=await get(bot,"/bot/pedidos/novos");
  assert.ok(jobs.text.includes(image.json.pedido_id));
  assert.ok(!jobs.text.includes(video.json.pedido_id));
});

test("a paid image credit is spent only on explicit unlock, including a repeated click", async () => {
  const token=await guest(true);
  const profile=(await get(token,"/me")).json.perfil_id;
  const {createArtCreditsStore}=require("./src/billing/art-credits");
  const credits=createArtCreditsStore({dataDir:dir, writeJsonAtomic:(name,data)=>fs.writeFileSync(name,JSON.stringify(data))});
  const owner="profile:"+profile;
  credits.grantImages({owner,requestId:crypto.randomUUID(),quantity:2,actor:"fixture"});
  const created=await submit(token,"preview_credit_app_001");
  assert.equal(created.status,200,created.text);
  const id=created.json.pedido_id;
  const url="/pedidos/"+id;
  assert.equal(credits.balance(owner).image,2);
  assert.equal((await post(token,url+"/pagar-com-saldo",{metodo:"credito"})).status,409);
  await upload(id);
  assert.equal(credits.balance(owner).image,2);
  const orders=(await get(token,"/meus-pedidos")).json.pedidos;
  assert.equal(orders[0].pode_usar_credito,true);
  const unlock=()=>post(token,url+"/pagar-com-saldo",{metodo:"credito"});
  const payments=await Promise.all([unlock(),unlock()]);
  for(const result of payments)assert.equal(result.status,200,result.text);
  assert.equal(credits.balance(owner).image,1);
  assert.equal((await post(token,url+"/gerar-pix")).status,400);
  assert.equal((await post(token,url+"/aprovar")).status,200);
  assert.ok((await get(token,url+"/download-resultado")).body.equals(original));
});

test("balance stays untouched until unlock, no second charge, no cross-account access",async () => {
  const signed=await post(null,"/auth/entrar",{whatsapp:"teste-preview@example.com",senha:"senha-simulada",nome_time:"Teste"});
  assert.equal(signed.status,200,signed.text);
  const token=signed.json.token;
  const owner=jwt.decode(token).whatsapp;
  const filename=path.join(dir,"clientes.json");
  const customers=JSON.parse(fs.readFileSync(filename));
  customers[owner].saldo_extra=12;
  fs.writeFileSync(filename,JSON.stringify(customers));
  const created=await submit(token,"preview_saldo_001");
  assert.equal(created.status,200,created.text);
  const id=created.json.pedido_id;
  const url="/pedidos/"+id;
  await upload(id);
  assert.equal((await get(token,"/me")).json.saldo_extra,12);
  assert.equal((await post(await guest(),url+"/pagar-com-saldo")).status,404);
  const pay=()=>post(token,url+"/pagar-com-saldo",{metodo:"saldo"});
  for(const res of await Promise.all([pay(),pay()]))assert.equal(res.status,200,res.text);
  assert.equal((await get(token,"/me")).json.saldo_extra,6.10);
  assert.equal((await get(token,url+"/info")).json.pagamento_pendente,false);
});

test("Jogador + Escudo only releases a paid video after a protected preview, not the poster",async t=>{
  const cloud=require('./src/orders/player-crest/queue');
  const renderer=require('./src/orders/player-crest/image');
  const {__imageQueue}=require('./server');
  const old={...process.env}, originalGenerate=renderer.generate;
  const fixture=process.env.CLIP_E2E;
  const playerName=fixture && process.env.CLIP_E2E_NAME || "JOA";
  process.env.PLAYER_CREST_CLOUD_ENABLED='true';
  process.env.PLAYER_CREST_OPENAI_API_KEY='offline-key';
  fs.writeFileSync(cloud.activationFile(dir),'verified');
  const silhouette=await sharp(Buffer.from('<svg width="256" height="256"><circle cx="128" cy="128" r="119" fill="blue"/></svg>')).png().toBuffer();
  let calls=0,crestCalls=0;
  renderer.generate=async form=>{
    if(form.get("background")==="transparent"){
      crestCalls++;
      assert.equal(form.get("output_format"),"png");
      assert.equal(form.getAll("image[]").length,1);
      return fixture && fs.existsSync(path.join(fixture,'modelo.png')) ? fs.readFileSync(path.join(fixture,'modelo.png')) : silhouette;
    }
    calls++;
    const prompt=form.get("prompt");
    assert.match(prompt,/jogador e o ambiente juntos/);
    assert.match(prompt,/estampa da camiseta/);
    assert.match(prompt,/todos os patrocinadores visíveis/);
    assert.match(prompt,/sombras\s+de contato/);
    assert.match(prompt,/sem close, sem zoom/);
    assert.doesNotMatch(prompt,/cenário vazio|SEM pessoas|inseridos em pós-produção/);
    assert.equal(form.getAll("image[]").length,1);
    const reference=form.get("image[]");
    assert.equal(reference.name,"mascote.png");
    assert(Buffer.from(await reference.arrayBuffer()).equals(fixture?fs.readFileSync(path.join(fixture,'mascote.png')):original));
    return fixture?fs.readFileSync(path.join(fixture,'arte.png')):original;
  };
  t.after(()=>{
    renderer.generate=originalGenerate;
    process.env.PLAYER_CREST_CLOUD_ENABLED=old.PLAYER_CREST_CLOUD_ENABLED;
    delete process.env.PLAYER_CREST_OPENAI_API_KEY;
  });
  const token=await guest(), authBot={Authorization:'Bearer '+bot};
  const create=()=>request(token,"POST","/pedidos",{multipart:{
    fields:{flyer_tipo:'jog_escudo',product_id:'jogador_escudo',schema_version:'2',client_request_id:'preview_jogador_clip_test',
      data:playerName,rodada:'Jogador + Escudo',art_credit_checkout:"1",delivery_mode:"image",
      fields_json:JSON.stringify({player_name:playerName,player_position:'Atacante',sport:'Futebol',delivery_mode:'image'})},
    files:['mascote','escudo1'].map(field=>({field,filename:field+'.png',contentType:'image/png',
      data:fixture?fs.readFileSync(path.join(fixture,field+'.png')):original}))}});
  assert.equal((await post(token,'/bot/clipes/proximo')).status,403);
  assert.equal((await create()).status,503);
  const capable={renderer:"player_crest_clip_v2",originalPlayer:true};
  assert.equal((await post(bot,'/bot/clipes/proximo')).status,200);
  assert.equal((await create()).status,503);
  assert.equal((await post(bot,'/bot/clipes/proximo',capable)).status,200);
  const response=await create();
  assert.equal(response.status,200,response.text);
  const url='/pedidos/'+response.json.pedido_id;
  assert.equal(response.json.pagamento_pendente,true);
  assert.equal(response.json.requer_pix_antes_criacao,false);
  assert.equal((await post(token,url+'/gerar-pix')).status,409);
  await __imageQueue.tick();
  assert.equal(calls,1);
  if(!fixture)assert.equal(crestCalls,1);
  const history=async()=>(await get(token,'/meus-pedidos')).json.pedidos[0];
  const before=await history();
  assert.equal(before.somente_video,true);
  assert.equal(before.imagem_pronta,false);
  assert.equal(before.imagem_url,null);
  assert.equal((await post(token,url+'/gerar-pix')).status,409);
  let video,preview;
  if(fixture){
    await require('node:util').promisify(require('node:child_process').execFile)(process.execPath,['pc-jogador/worker.cjs'],{
      env:{...process.env,CLIP_TEST_URL:'http://127.0.0.1:'+local.address().port,CLIP_TEST_BOT:bot,CLIP_TEST_HOME:fixture,CLIP_ONCE:'1',CLIP_COPY_TEST:'1'},timeout:100000,windowsHide:true});
    video=fs.readFileSync(path.join(fixture,"clip.mp4"));
    preview=fs.readFileSync(path.join(fixture,"previa.mp4"));
  }else{
    assert.equal((await post(bot,'/bot/clipes/proximo')).json.job,null);
    const next=await post(bot,'/bot/clipes/proximo',capable);
    assert.equal(next.json.job.layered,true);
    const job=next.json.job;
    assert.equal(job.name,'JOA');
    assert.equal(job.originalPlayer,undefined);
    assert.equal(job.narration.kind,'J');
    assert.equal(job.narration.text,'Faz barulho, torcida! Vem aí o atacante... JOA!');
    assert.match(job.narration.withClub,/\{clube\}.*JOA/);
    assert.equal(job.orderId,response.json.pedido_id);
    assert.equal((await post(bot,'/bot/clipes/proximo')).json.job,null);
    const headers={'X-Clip-Lease':job.lease,'X-Clip-Audio':'voice'};
    const prefix='/bot/clipes/'+job.key;
    assert.equal((await get(bot,prefix+'/arte')).status,409);
    assert.equal((await request(token,'GET',prefix+'/escudo',{headers})).status,403);
    assert.equal((await request(bot,'GET',prefix+'/jogador',{headers})).status,404);
    assert.equal((await request(token,'GET',prefix+'/escudo-original',{headers})).status,403);
    assert.equal((await get(bot,prefix+'/escudo-original')).status,409);
    const asset=await request(bot,'GET',prefix+'/escudo-original',{headers});
    assert.equal(asset.status,200);
    const expected=sharp(original).resize(1024,1024,{fit:'inside',withoutEnlargement:true});
    assert((await sharp(asset.body).raw().toBuffer()).equals(await expected.raw().toBuffer()));
    const crest=await request(bot,'GET',prefix+'/escudo',{headers});
    assert.equal(crest.status,200);
    assert(await require('./src/orders/player-crest/crest').usable(crest.body));
    assert((await request(bot,'GET',prefix+'/escudo',{headers})).body.equals(crest.body));
    const mp4=n=>Buffer.concat([Buffer.from('\0\0\0 ftypisommoovmdat'),Buffer.alloc(n,n%251)]);
    video=mp4(8192);preview=mp4(5000);
    const cover=await sharp(original).resize(720,1280).jpeg().toBuffer();
    const done=(jpg=cover)=>request(bot,'POST',prefix+'/pronto',{headers,multipart:{fields:{},files:[
      ...[['final',video],['previa',preview]].map(([field,data])=>({field,filename:field+'.mp4',contentType:'video/mp4',data})),
      {field:'capa',filename:'cover.jpg',contentType:'image/jpeg',data:jpg}]}});
    assert.equal((await done(original)).status,422);
    const result=await done();
    assert.equal(result.status,200,result.text);
    assert.equal((await done()).status,409);
  }
  const order=await history();
  if(fixture)verifyClipAudio(fixture);
  assert.equal(order.narracao_ia,true);
  assert.equal(order.video_pronto,true);
  assert.equal(order.pagamento_pendente,true);
  const link=new URL(order.imagem_url);
  const poster=(await get(null,link.pathname+link.search)).body;
  const thumb=await sharp(poster).metadata();
  assert(thumb.width<=480 && thumb.format==='jpeg');
  assert((await sharp(poster).stats()).channels[0].min<60);
  assert((await get(null,link.pathname+link.search+'&clipe=1')).body.equals(preview));
  assert.equal((await get(null,link.pathname+'?clipe=1')).status,403);
  const ticket=(formato)=>post(token,url+'/download-ticket',{formato,transporte:'https'});
  assert.equal((await ticket('video')).status,403);
  const pix=await post(token,url+'/gerar-pix');
  assert.equal(pix.status,200,pix.text);
  const paid=gateway.get(pix.json.order_id);
  paid.status='processed';paid.total_paid_amount=paid.total_amount;
  Object.assign(paid.transactions.payments[0],{status:'processed',status_detail:'accredited',paid_amount:paid.total_amount});
  await __mpOrdersV2Test.processarOrderV2(paid.id,{source:'test'});
  assert.equal((await post(token,url+'/aprovar')).status,200);
  for(const f of ['zip','resultado']) assert.equal((await ticket(f)).status,403);
  assert.equal((await get(token,url+'/download-resultado?visualizacao=1')).status,403);
  assert.equal((await get(token,url+'/zip')).status,403);
  const approved=await ticket('video');
  assert.equal(approved.status,200,approved.text);
  assert((await get(null,approved.json.download_path)).body.equals(video));
  assert.equal(calls,1);
  if(!fixture)assert.equal(crestCalls,1);
});
test("Catálogo 10 s: prévia protegida, fila independente e MP4 só depois do Pix",async t=>{
  const catalog=require('./src/orders/catalog/catalog');
  const cloud=require('./src/orders/player-crest/queue');
  const renderer=require('./src/orders/player-crest/image');
  const {__imageQueue}=require('./server');
  const fixture=process.env.ARENA_E2E;
  const old={...process.env}, ready=catalog.ready, prepare=catalog.prepare, generate=renderer.generate;
  t.after(()=>{
    Object.assign(catalog,{ready,prepare});renderer.generate=generate;
    process.env.PLAYER_CREST_CLOUD_ENABLED=old.PLAYER_CREST_CLOUD_ENABLED;
    delete process.env.PLAYER_CREST_OPENAI_API_KEY;
  });
  process.env.PLAYER_CREST_CLOUD_ENABLED='true';
  process.env.PLAYER_CREST_OPENAI_API_KEY='offline-key';
  fs.writeFileSync(cloud.activationFile(dir),'verified');
  fs.writeFileSync(catalog.activationFile(dir),'verified');
  let calls=0;
  catalog.ready=()=>true;
  catalog.prepare=async()=>new FormData();
  renderer.generate=async()=>{calls++;return fixture?fs.readFileSync(path.join(fixture,'arte.png')):original};
  const token=await guest();
  const create=()=>submit(token,'preview_arena_10s_test','image',{schema_version:'2',product_id:'escudo3d',arena_clip:'10'});
  const pathNext='/bot/clipes/arena/proximo', capability={renderer:"arena_10_v1"};
  assert.equal((await create()).status,503);
  assert.equal((await post(token,pathNext,capability)).status,403);
  assert.equal((await post(bot,pathNext,capability)).status,200);
  const response=await create();
  assert.equal(response.status,200,response.text);
  const url='/pedidos/'+response.json.pedido_id;
  await __imageQueue.tick();
  assert.equal(calls,1);
  assert.equal((await post(bot,'/bot/clipes/proximo',{renderer:'player_crest_clip_v2'})).json.job,null);
  const history=async()=>(await get(token,'/meus-pedidos')).json.pedidos[0];
  assert.equal((await history()).imagem_pronta,false);
  assert.equal((await post(token,url+'/gerar-pix')).status,409);
  let video,preview;
  if(fixture){
    await require('node:util').promisify(require('node:child_process').execFile)(process.execPath,['pc-jogador/arena/worker.cjs'],{
      env:{...process.env,CLIP_TEST_URL:'http://127.0.0.1:'+local.address().port,CLIP_TEST_BOT:bot,CLIP_TEST_HOME:fixture,CLIP_ONCE:'1',CLIP_COPY_TEST:'1'},timeout:140000,windowsHide:true});
    video=fs.readFileSync(path.join(fixture,'clip.mp4'));
    preview=fs.readFileSync(path.join(fixture,'previa.mp4'));
  }else{
    const {job}=(await post(bot,pathNext,capability)).json;
    assert.equal(job.arena,'E');assert(job.track>=0&&job.track<6);
    assert.equal(job.narration.kind,'E');
    assert.equal(job.narration.text,'');
    assert.match(job.narration.withClub,/\{clube\}/);
    const prefix='/bot/clipes/'+job.key,headers={'X-Clip-Lease':job.lease,'X-Clip-Audio':'voice'};
    const mp4=n=>Buffer.concat([Buffer.from('\0\0\0 ftypisommoovmdat'),Buffer.alloc(n,n%251)]);
    video=mp4(8192);preview=mp4(5000);
    const cover=await sharp(original).resize(720,1280).jpeg().toBuffer();
    const done=(jpg=cover)=>request(bot,'POST',prefix+'/pronto',{headers,multipart:{fields:{},files:[
      ...[['final',video],['previa',preview]].map(([field,data])=>({field,filename:field+'.mp4',contentType:'video/mp4',data})),
      {field:'capa',filename:'cover.jpg',contentType:'image/jpeg',data:jpg}]}});
    assert.equal((await done(original)).status,422);
    const result=await done();assert.equal(result.status,200,result.text);
    assert.equal((await done()).status,409);
  }
  assert.equal((await history()).video_duration_seconds,10);
  const order=await history();
  if(fixture)verifyClipAudio(fixture);
  assert.equal(order.narracao_ia,true);
  assert.equal(order.video_pronto,true);
  assert.equal(order.pagamento_pendente,true);
  const link=new URL(order.imagem_url);
  const poster=(await get(null,link.pathname+link.search)).body;
  const thumb=await sharp(poster).metadata();
  assert(thumb.width<=480 && thumb.format==='jpeg');
  assert((await sharp(poster).stats()).channels[0].min<60);
  assert((await get(null,link.pathname+link.search+'&clipe=1')).body.equals(preview));
  assert.equal((await get(null,link.pathname+'?clipe=1')).status,403);
  const ticket=(formato)=>post(token,url+'/download-ticket',{formato,transporte:'https'});
  assert.equal((await ticket('video')).status,403);
  const pix=await post(token,url+'/gerar-pix');
  assert.equal(pix.status,200,pix.text);
  const paid=gateway.get(pix.json.order_id);
  paid.status='processed';paid.total_paid_amount=paid.total_amount;
  Object.assign(paid.transactions.payments[0],{status:'processed',status_detail:'accredited',paid_amount:paid.total_amount});
  await __mpOrdersV2Test.processarOrderV2(paid.id,{source:'test'});
  assert.equal((await post(token,url+'/aprovar')).status,200);
  for(const f of ['zip','resultado']) assert.equal((await ticket(f)).status,403);
  assert.equal((await get(token,url+'/download-resultado?visualizacao=1')).status,403);
  assert.equal((await get(token,url+'/zip')).status,403);
  const approved=await ticket('video');
  assert.equal(approved.status,200,approved.text);
  assert((await get(null,approved.json.download_path)).body.equals(video));
  assert.equal(calls,1);
  assert.equal(approved.json.video_duration_seconds,10);
});
