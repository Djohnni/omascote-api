"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const jwt = require("jsonwebtoken");
const sharp = require("sharp");
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "omascote-duelo-test-"));
Object.assign(process.env, {
  OMASCOTE_DATA_DIR:dataDir, NODE_ENV:"test", JWT_SECRET:"offline-duelo-fixture-only",
  BOT_ADMIN_WHATSAPP:"admin-fixture", FUTEBOL_OMNI360_MODE:"off", WEEKLY_PLANS_ENABLED:"false",
  RADAR_ENABLED:"false", RADAR_AMISTOSOS_ENABLED:"false", VEO_VIDEO_ENABLED:"false", DUELO_VIDEO_ENABLED:"true"
});
delete process.env.DATABASE_URL;
delete process.env.POSTGRES_URL;
delete process.env.PLAYER_CREST_OPENAI_API_KEY;
const {app} = require("./server");
const {injectRequest} = require("./test-support/inject-request");
const storage = require("./src/orders/order.storage");
const duelo = require("./src/orders/duelo");

const user = "duelo-customer-fixture";
const clientsFile = path.join(dataDir,"clientes.json");
const clients = () => JSON.parse(fs.readFileSync(clientsFile,"utf8"));
const balance = () => clients()[user].saldo_extra;
const saved = id => storage.findPedidoByClientRequestId(path.join(dataDir,"pedidos"),user,id);
const headers = {authorization:"Bearer "+jwt.sign({whatsapp:user},process.env.JWT_SECRET)};
const fields = {
  sport:"Futebol", delivery_mode:"image_video", video_model:"duelo",
  matchup:{home_team:"Time Azul",away_team:"Time Verde"}, match_datetime:"14/12/26 às 11:00",
  venue:"Estádio da Cidade", titulo_secao_proximo_jogo:"Próximo jogo"
};
const crests = ["escudo1","escudo2"];
const withPhoto = [...crests,"mascote"];
const png = (width=80,background="#b41427") =>
  sharp({create:{width,height:80,channels:4,background}}).png().toBuffer();

function request(route,json) {
  return injectRequest(app,{method:json?"POST":"GET",path:route,headers,...(json?{json}:{})});
}
function quote(options={},product="proximo_jogo") {
  return request("/cupons/preco",{product_id:product,fields_json:{...fields,...options}});
}
async function create(id,options={},files=crests,extra={},image) {
  const data = image || await png();
  return injectRequest(app,{method:"POST",path:"/pedidos",headers,multipart:{
    fields:{
      flyer_tipo:"zz1ft",product_id:"proximo_jogo",schema_version:"2",rodada:"Time Azul x Time Verde",
      data:fields.match_datetime,hora:"Futebol",arena:fields.venue,client_request_id:id,
      fields_json:JSON.stringify({...fields,...options}),...extra
    },
    files:files.map((field,i)=>({field,filename:field+i+".png",contentType:"image/png",data}))
  }});
}

test("Duelo accepts the site schedule formats and rejects invalid or ambiguous dates",()=>{
  for (const date of ["14/12 11h","14/12/26 às 11:00","2026-12-14T11:00","domingo às 8h30",
      "sábado, 14/12/2026 - 16:00","amanhã às 9h","Dia 7 de abril de 2027 às 18h30",
      "29/02 16 hrs","1º de março ao meio-dia","1/2/24 à meia-noite","hoje 7 horas e meia da manhã",
      "sexta-feira pelas 9 horas e 15 da noite","domingo às 6 da noite"]) {
    assert.equal(duelo.validSchedule(date),true,date);
  }
  for (const date of ["","às 11h","dia 10","14/12","14/12 às 27:00","14/12 às 11:65","29/02/2025 às 9h",
      "31/04 às 7h","30 de fevereiro às 8h","00/00 10h","14/12 às 9h ou 10h","18/11 11h30 e meia",
      "domingo às 18h da manhã","sábado, 13/12 e 14/12 às 16:00","segunda às 19:00 ou 19:30"]) {
    assert.equal(duelo.validSchedule(date),false,date);
  }
});

test("Duelo uses real routes with isolated orders, no network and no video provider enabled",async t=>{
  const originalFetch=global.fetch;
  global.fetch=async()=>{throw new Error("Network forbidden in fixture");};
  t.after(()=>{global.fetch=originalFetch;});
  const all=clients();
  all[user]={ativo:true,nome_time:"Fixture",saldo_extra:69.30,saldo_mensal:0,usados_no_ciclo:8,
    ciclo_mes:new Date().toISOString().slice(0,7).replace("-","")};
  fs.writeFileSync(clientsFile,JSON.stringify(all));

  await t.test("catalog and quote are public, separate from the Omni gallery and other prices",async()=>{
    const catalog=await request("/catalogo/futebol-videos");
    assert.equal(catalog.json.available,false);
    assert.deepEqual(catalog.json.duelo,{available:true,cents:990,duration_seconds:20});
    const price=await quote();
    assert.equal(price.status,200,price.text);
    assert.equal(price.json.valor_original,9.9);
    assert.equal(price.json.valor_final,9.9);
    assert.equal((await quote({video_model:"fast"})).json.valor_original,14.9);
    assert.equal((await quote({},"resultado")).status,400);
    assert.equal((await quote({sport:"Vôlei"})).status,400);
    assert.equal((await quote({futebol_price_cents:1})).status,400);
  });

  await t.test("invalid fields, files and incompatible payment choices fail before a debit",async()=>{
    const before=balance();
    let counter=0;
    for(const [overrides,files,extra,image,status=400] of [
      [{sport:"Futsal"}],[{delivery_mode:"image"}],[{futebol_scene:"P1-A"}],[{futebol_price_cents:1}],
      [{matchup:{home_team:"A",away_team:"a"}}],[{matchup:{home_team:"A"}}],[{match_datetime:"30/02 11h"}],
      [{venue:"x".repeat(121)}],[{competition:"x".repeat(101)}],[{titulo_secao_proximo_jogo:"x".repeat(81)}],
      [{},["escudo1"]],[{},withPhoto],[{},[...crests,"camiseta"]],[{match_photo_type:"player_photo"}],
      [{photo_mode:"mascot_description",mascot_description:"x".repeat(161)}],[{match_photo_type:"mascot_photo"}],
      [{match_photo_type:"team_photo"},[...withPhoto,"mascote"]],[{match_photo_type:"team_photo",match_photo_roles:["player_photo"]},withPhoto],
      [{},crests,{},Buffer.from("bad png")],[{},crests,{},await png(63)],[{},crests,{},await png(64,"#00000000")],
      [{},crests,{art_credit_checkout:"1",art_credit_required:"1"},undefined,409]
    ]) {
      const id="invalid-duelo-"+(++counter);
      const response=await create(id,overrides,files,extra,image);
      assert.equal(response.status,status,id+" "+response.text);
      assert.ok(!saved(id));
    }
    assert.equal(balance(),before);
  });

  await t.test("crests, player, team, mascot and description each use one 990 cent payment on replay",async()=>{
    for(const role of ["crests","player_photo","team_photo","mascot_photo","description"]) {
      const description=role==="description";
      const photo=!description && role!=="crests";
      const options=description ? {match_photo_type:"mascot_photo",photo_mode:"mascot_description",mascot_description:"Lobo azul"} :
        photo ? {match_photo_type:role,match_photo_roles:[role],competition:"Taça"} : {};
      const id="valid-duelo-"+role;
      const send=()=>create(id,options,photo?withPhoto:crests,{art_credit_checkout:"1"});
      const before=balance();
      const response=await send();
      assert.equal(response.status,200,response.text);
      assert.equal(response.json.valor_final,9.9);
      assert.equal(response.json.pagamento_pendente,false);
      const {pedido,base}=saved(id);
      assert.equal(pedido.product_id,"proximo_jogo");
      assert.equal(pedido.categoria,"proximo_jogo");
      assert.equal(pedido.fields.competition,photo?"Taça":"Futebol");
      assert.deepEqual(pedido.fields.matchup,fields.matchup);
      assert.equal(pedido.fields.video_model,"duelo");
      assert.equal(pedido.fields.delivery_mode,"image_video");
      assert.equal(pedido.pagamento_metodo,"saldo_ia4tube");
      assert.equal(pedido.pagamento_info.valor_pago,9.9);
      assert.equal(pedido.image_executor,undefined);
      assert.equal(pedido.video_generation.model,"duelo");
      assert.equal(pedido.video_generation.scene_id,"duelo_20");
      assert.equal(pedido.video_generation.requested,true);
      assert.equal(pedido.video_generation.commercial,true);
      assert.equal(pedido.video_generation.duration_seconds,20);
      for(const name of crests) assert.ok(fs.existsSync(path.join(base,name+".png")));
      assert.equal(fs.existsSync(path.join(base,"mascote.png")),photo);
      assert.equal((await send()).status,200);
      assert.equal(Math.round(100*(before-balance())),990);
    }
  });

  await t.test("concurrent orders do not overwrite the balance while checking images",async()=>{
    const before=balance();
    const orders=await Promise.all(["A","B"].map(name=>create("duelo-concurrent-"+name,{competition:"Copa "+name})));
    for(const response of orders) assert.equal(response.status,200,response.text);
    assert.equal(Math.round(100*(before-balance())),1980);
    assert.equal(balance(),0);
  });

  await t.test("insufficient funds use normal 9.90 prepayment",async()=>{
    const response=await create("duelo-pix",{competition:"Liga"});
    assert.equal(response.status,200,response.text);
    assert.equal(response.json.pagamento_pendente,true);
    assert.equal(response.json.valor_pendente,9.90);
    const {base,pedido}=saved("duelo-pix");
    assert.equal(pedido.valor_final,9.90);
    assert.equal(fs.readFileSync(path.join(base,"status.txt"),"utf8").trim(),"aguardando_pagamento");
  });

  await t.test("a finished video is listed with the correct duration and downloaded as video_20s.mp4",async()=>{
    const {base,id}=saved("valid-duelo-crests");
    const admin=jwt.sign({whatsapp:process.env.BOT_ADMIN_WHATSAPP},process.env.JWT_SECRET);
    const upload=files=>injectRequest(app,{method:"POST",path:"/bot/pedidos/"+id+"/upload-resultado",
      headers:{authorization:"Bearer "+admin},multipart:{fields:{video_status:"ready"},files}});
    const cover={field:"resultado",filename:"resultado_final.png",contentType:"image/png",data:await png()};
    const partial=await upload([cover]);
    assert.equal(partial.status,400,partial.text);
    assert.equal(partial.json.code,"DUELO_VIDEO_AUSENTE");
    assert.equal(fs.existsSync(path.join(base,"resultado_final.png")),false);
    const video={field:"video",filename:"resultado_video.mp4",contentType:"video/mp4",
      data:Buffer.from([0,0,0,24,0x66,0x74,0x79,0x70,0x69,0x73,0x6f,0x6d,0,0,0,0,0x69,0x73,0x6f,0x6d,0x6d,0x70,0x34,0x32])};
    const complete=await upload([cover,video]);
    assert.equal(complete.status,200,complete.text);
    const {pedido}=saved("valid-duelo-crests");
    assert.equal(pedido.video_generation.ready,true);
    fs.writeFileSync(path.join(base,"pedido.json"),JSON.stringify({...pedido,aprovado_cliente:true}));
    const listed=(await request("/meus-pedidos")).json.pedidos.find(order=>order.id===id);
    assert.equal(listed.video_pronto,true);
    assert.equal(listed.video_generation.duration_seconds,20);
    const ticket=await request("/pedidos/"+id+"/download-ticket",{formato:"video",transporte:"https"});
    assert.equal(ticket.status,200,ticket.text);
    assert.equal(ticket.json.video_duration_seconds,20);
    const download=await request(ticket.json.download_path);
    assert.equal(download.status,200);
    assert.match(download.headers["content-type"],/video\/mp4/);
    assert.match(download.headers["content-disposition"],/_video_20s\.mp4/);
  });
});
