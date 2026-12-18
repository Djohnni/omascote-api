"use strict";

// A separate delivery contract leaves completed artwork and commercial video orders intact.
const version = "arena_10_v1";
const supports = category => ["mascote_uniforme","proximo_jogo","escudo3d"].includes(category);
const owns = p => p?.entrega === version && supports(p.categoria);
function variant(category,fields={}) {
  if (category === "mascote_uniforme") return "M";
  if (category === "escudo3d") return "E";
  if (category !== "proximo_jogo") throw new Error("categoria_invalida");
  const role = fields.match_photo_type || fields.match_photo_roles?.[0] || fields.photo_mode;
  if (["mascot_photo","mascot_description","Mascote","Não tenho mascote"].includes(role) || (!role && fields.mascot_description)) return "P1";
  if (["player_photo","Jogador","Atleta"].includes(role)) return "P2";
  if (["team_photo","Time","Equipe"].includes(role)) return "P3";
  return "P4";
}
function job(p) {
  return {arena:variant(p.categoria,p.fields),track:p.arena_track};
}
const direction = {
  M:"Mascote em pé com rosto e uniforme no centro superior. Preserve o escudo natural na camisa. Sem escudo grande no chão ou nas mãos. Deixe os 44% inferiores com pernas e cenário, livres para o escudo que vai subir.",
  P1:"Mascote centralizado, rosto acima de 21% da altura. Mãos abertas para os lados. Reserve os dois lados de 21% a 43% de altura. Título nos 9% superiores. Informações da partida na base, nos 15% finais.",
  P2:"Jogador em destaque no centro superior. Reserve uma faixa livre de 52% a 75% de altura sobre o gramado para a montagem. Todas as informações da partida na parte inferior, entre 76% e 97%.",
  P3:"Equipe inteira centralizada entre 34% e 78% da altura. Reserve faixa livre de céu e arquibancada acima do time, entre 7% e 32%. Título no topo, dados nos 20% inferiores.",
  P4:"Apenas cenário da modalidade, sem pessoas e sem mascote. Título entre 12% e 24%, faixa central livre entre 29% e 62%. Dados da partida entre 63% e 90%.",
  E:"Renderize o escudo 3D completo de frente, com relevo e iluminação, centralizado e destacado sobre fundo simples escuro uniforme. Margens livres de pelo menos 8% de cada lado. Sem pedestal, reflexo, letras soltas, efeitos externos ou outros objetos. Preserve os detalhes e letras do próprio escudo."
};
function prompt(p,base) {
  if (!owns(p)) return base;
  const id = variant(p.categoria,p.fields);
  const layer = id.startsWith("P") ? "Os dois escudos grandes e o X central serão adicionados em pós-produção. Não desenhar escudos grandes, molduras, X solto ou caixas vazias. Use as referências para definir as cores e o uniforme. Manter os nomes e dados da partida fora da área reservada." : "";
  return [base,"DIREÇÃO FINAL PARA COMPOSIÇÃO VERTICAL EM CAMADAS. Estas regras de composição substituem posições anteriores. Preencha as áreas reservadas com a continuação natural do cenário, sem guias. Não escrever instruções ou porcentagens na arte.",layer,direction[id]].join("\n");
}
module.exports={version,supports,owns,variant,job,prompt};
