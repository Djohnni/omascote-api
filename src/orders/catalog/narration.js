"use strict";

// Only the spoken line goes to the PC. Never read an account name, notes or a
// customer-supplied voice prompt. Blank text selects a pre-recorded line.
const months = ["janeiro","fevereiro","março","abril","maio","junho","julho","agosto","setembro","outubro","novembro","dezembro"];
const small = ["zero","um","dois","três","quatro","cinco","seis","sete","oito","nove","dez","onze","doze","treze","quatorze","quinze","dezesseis","dezessete","dezoito","dezenove"];
function number(n) {
  if (n < 20) return small[n];
  return ["","","vinte","trinta","quarenta","cinquenta"][Math.floor(n/10)] + (n%10 ? " e "+small[n%10] : "");
}
function schedule(value) {
  if (typeof value !== "string") return "";
  const m = value.trim().match(/^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2}|\d{4}))?(?:\s+(?:(?:às|as)\s+)?(\d{1,2})(?:[:h](\d{2})|h)?(?:\s*hs?)?)?$/iu);
  if (!m) return "";
  const d=+m[1], month=+m[2], year=m[3] ? (+m[3]<100 ? 2000+Number(m[3]) : +m[3]) : 2000;
  if (!d || !months[month-1] || d>new Date(Date.UTC(year,month,0)).getUTCDate()) return "";
  let line="Dia "+(d===1?"primeiro":number(d))+" de "+months[month-1];
  if (m[4]) {
    const h=Number(m[4]), min=Number(m[5]||0);
    if (h>23 || min>59) return "";
    if (h===0) line+=", à meia-noite";
    else if (h===12) line+=", ao meio-dia";
    else {
      const hour=h%12;
      line+=", "+(hour===1?"à uma":"às "+(hour===2?"duas":number(hour)));
    }
    if (min) line+=" e "+number(min)+(min===1?" minuto":" minutos");
    if(h!==0 && h!==12) line+=h<6?" da madrugada":h<12?" da manhã":h<18?" da tarde":" da noite";
  }
  return line+"!";
}
function name(value, max=36) {
  if (typeof value!=="string" || value.length>96) return "";
  const s=value.normalize("NFC").trim().replace(/\s+/g," ");
  if (s.length>max || !/\p{L}/u.test(s) || !/^[\p{L}\p{M}\d .'’&-]+$/u.test(s) ||
      /\d.*\d.*\d.*\d.*\d|www\.|\.(?:com|br|net|org)\b|\.{2}/iu.test(s)) return "";
  return s.replace(/\s+F\.?C\.?$/iu," Futebol Clube");
}
const positions = new Map([
  ["atacante","o atacante"], ["goleiro","o goleiro"], ["zagueiro","o zagueiro"], ["meia","o meia"],
  ["defensor","o defensor"], ["volante","o volante"], ["lateral","o lateral"], ["centroavante","o centroavante"],
  ["goleira","a goleira"], ["zagueira","a zagueira"], ["ponta","o ponta"], ["fixo","o fixo"], ["pivô","o pivô"],
  ["ala","o ala"], ["fixa","a fixa"]
]);
function club(f) {
  return name(f.team_name || f.club_name || f.nome_time);
}
function narration(order, readBadge=false) {
  const f=order.fields||{}, team=club(f);
  switch(order.categoria) {
    case "jogador_escudo": {
      const raw=f.player_name||f.players?.[0]?.nome||order.data;
      const player=name(typeof raw==="string" ? raw.replace(/[\p{N}#]+/gu," ") : "",48);
      if (!player) return {kind:"J",text:""};
      const position=positions.get(String(f.player_position||f.players?.[0]?.posicao||"").trim().toLowerCase());
      const intro=team && (team.length+player.length<=45) ? "Torcida do "+team+", faz barulho! Com vocês" : "Faz barulho, torcida! Vem aí";
      const call=(position?" "+position:"")+"... "+player+"!";
      return {kind:"J",text:intro+call,...(readBadge && !team ? {withClub:"Faz barulho, {clube}! Com vocês"+call} : {})};
    }
    case "mascote_uniforme": {
      const wolf=/\b(lobo|loba|lobos|lobas)\b/i.test(String(f.mascot_animal||"").slice(0,160));
      const line=wolf?"A lua subiu. A alcateia tá pronta. ":"A torcida tá de pé! Chegou o mascote do ";
      const end=wolf ? (/^lobos\b/i.test(team)?"São os ":"É a força do ") : "";
      return {kind:"M",text:team ? line+end+team+"!" : wolf ? "A lua subiu. A alcateia tá pronta. É hora de mostrar a nossa força!" : ""};
    }
    case "escudo3d":
      return {kind:"E",text:team?"No peito de quem joga, no coração de quem torce... "+team+"!":""};
    case "proximo_jogo": {
      const home=name(f.matchup?.home_team),away=name(f.matchup?.away_team);
      if (!home || !away) return {kind:"P",text:""};
      const title=name(f.competition,26);
      const intro=title && /^(?:copa|campeonato|liga|torneio|taça|supercopa)\b/iu.test(title) ? "É "+title+"! " : "";
      const game=home+" contra "+away+"!";
      const when=schedule(f.match_datetime);
      const line=game+(when?" "+when:"");
      if ((intro+line).length<=99) return {kind:"P",text:intro+line};
      return {kind:"P",text:line.length<=99 ? line : (game.length<=100?game:"")};
    }
    default:return null;
  }
}
// The PC reads only the crest, never the player's shirt. The server supplies
// both scripts so a missing or ambiguous name keeps the original spoken line.
function voiceJob(order) {
  const script=narration(order,true);
  if (!script || club(order.fields||{}) || script.kind==="P" || script.kind==="J") return script;
  if (script.kind==="M") {
    return {...script,withClub:script.text ? "A lua subiu. A alcateia tá pronta. Faz barulho, {clube}!" :
      "A torcida tá de pé! É a força de quem veste essa camisa... {clube}!"};
  }
  return {...script,withClub:"No peito de quem joga, no coração de quem torce... {clube}!"};
}
module.exports={narration,schedule,voiceJob};
