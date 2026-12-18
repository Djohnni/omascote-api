"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const arena = require("./arena");
const clip = require("../player-crest/clip");

test("all match roles select a dedicated layout and the same track for retries",()=>{
  for(const [role,id] of [["mascot_photo","P1"],["mascot_description","P1"],["player_photo","P2"],["team_photo","P3"],["","P4"]]){
    const p={categoria:"proximo_jogo",entrega:arena.version,fields:{match_photo_type:role},arena_track:4};
    assert.deepEqual(arena.job(p),{arena:id,track:4});
    assert.equal(clip.isClip(p),true);
    assert.equal(clip.layered(p),false);
    assert.match(arena.prompt(p,"base"),/pós-produção/);
    assert(!clip.delivered(p));
    p.clip_revision="original";
    assert(clip.delivered(p));
    p.ajuste_solicitado_em="new";
    assert(!clip.delivered(p));
  }
  assert.equal(arena.variant('proximo_jogo',{match_photo_roles:['player_photo']}),'P2');
  assert.equal(arena.variant('proximo_jogo',{photo_mode:'mascot_description'}),'P1');
  assert.equal(arena.variant('escudo3d'),'E');
  assert.equal(arena.variant('mascote_uniforme'),'M');
});
test("orders with no arena delivery retain their prompt and fulfillment",()=>{
  for(const categoria of ["proximo_jogo","escudo3d","mascote_uniforme","resultado","jogador_escudo"]){
    const p={categoria,video_generation:{requested:true}};
    assert.equal(arena.prompt(p,"legacy"),"legacy");
    assert(!arena.owns(p));
    assert(!clip.isClip(p));
  }
});
