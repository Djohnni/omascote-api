"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {narration,schedule,voiceJob}=require("./narration");
const script=(categoria,fields)=>narration({categoria,fields,nome:"Comprador",cliente:"Dono",notes:"Nome da conta"});

test("A player without a club still gets a personal introduction",()=>{
  assert.deepEqual(script("jogador_escudo",{player_name:"Johnny",player_position:"Atacante",shirt_number:8}),
    {kind:"J",text:"Faz barulho, torcida! Vem aí o atacante... Johnny!"});
  assert.equal(script("jogador_escudo",{players:[{nome:"Bia"}]}).text,"Faz barulho, torcida! Vem aí... Bia!");
  assert.equal(narration({categoria:"jogador_escudo",data:"Johnny #8",nome_time:"Nome da conta"}).text,"Faz barulho, torcida! Vem aí... Johnny!");
  assert.equal(script("jogador_escudo",{player_name:"Johnny",team_name:"Los Hermanos"}).text,
    "Torcida do Los Hermanos, faz barulho! Com vocês... Johnny!");
});

test("Scripts avoid contact data, unknown roles and unrelated input",()=>{
  for(const player_name of ["", "11999999999","foo@example.com","https://example.com","[som]","X".repeat(60)]){
    assert.equal(script("jogador_escudo",{player_name}).text,"");
  }
  assert.equal(script("jogador_escudo",{player_name:"Rômulo",player_position:"zap 111111111"}).text,"Faz barulho, torcida! Vem aí... Rômulo!");
  assert.equal(script("resultado",{}),null);
});

test("The badge script is optional, with no guessing from the account or number",()=>{
  const order={categoria:"jogador_escudo",nome_time:"Comprador",fields:{player_name:"Marcelinho",player_position:"Fixo"}};
  assert.equal(voiceJob(order).withClub.replace("{clube}","Los Hermanos"),
    "Faz barulho, Los Hermanos! Com vocês o fixo... Marcelinho!");
  assert.equal(voiceJob(order).text,"Faz barulho, torcida! Vem aí o fixo... Marcelinho!");
  order.fields.club_name="Time Azul";
  assert.equal(voiceJob(order).withClub,undefined);
  assert.match(voiceJob(order).text,/Time Azul/);
  assert.match(voiceJob({categoria:"mascote_uniforme",fields:{mascot_animal:"Lobo"}}).withClub,/alcateia.*\{clube\}/);
  assert.equal(voiceJob({categoria:"proximo_jogo"}).withClub,undefined);
});

test("Mascot and crest do not invent team names",()=>{
  assert.deepEqual(script("escudo3d",{}),{kind:"E",text:""});
  assert.deepEqual(script("mascote_uniforme",{mascot_animal:"Urubu"}),{kind:"M",text:""});
  assert.match(script("mascote_uniforme",{mascot_animal:"Lobo",team_name:"Lobos da Serra"}).text,/São os Lobos da Serra!/);
  assert.match(script("mascote_uniforme",{mascot_animal:"lobo"}).text,/alcateia/);
  assert.match(script("escudo3d",{team_name:"Aurora FC"}).text,/Aurora Futebol Clube/);
});

test("Every Próximo Jogo layout uses the same match data",()=>{
  for(const match_photo_type of ["Mascote","Jogador","Time","Sem foto"]){
    assert.deepEqual(script("proximo_jogo",{match_photo_type,matchup:{home_team:"Morro Alto",away_team:"Porto Bravio"},
      competition:"Copa do Vale",match_datetime:"15/12/2026 às 16:00"}),
      {kind:"P",text:"É Copa do Vale! Morro Alto contra Porto Bravio! Dia quinze de dezembro, às quatro da tarde!"});
  }
  assert.equal(script("proximo_jogo",{matchup:{home_team:"Time A"}}).text,"");
});

test("Schedules with an invalid date or time are left out",()=>{
  assert.equal(schedule("31/02 às 15:30"),"");
  assert.equal(schedule("01/01 às 25:00"),"");
  assert.equal(schedule("01/03/27 às 20:30"),"Dia primeiro de março, às oito e trinta minutos da noite!");
  assert.equal(schedule("14/09 às 12:00"),"Dia quatorze de setembro, ao meio-dia!");
});
