"use strict";

// Duelo é uma montagem local. Não passa pelo catálogo de cenas Omni nem por Veo.
const info = Object.freeze({
  available: !["0", "off", "false", "no"].includes(String(process.env.DUELO_VIDEO_ENABLED || "true").trim().toLowerCase()),
  cents: 990,
  duration_seconds: 20
});

function selected(fields) {
  return fields?.video_model === "duelo";
}

function checkChoice(product, fields) {
  if (!info.available) return "O Duelo de Escudos está temporariamente indisponível.";
  if (product !== "proximo_jogo" || fields.delivery_mode !== "image_video" ||
      !selected(fields) || fields.futebol_scene || fields.futebol_price_cents != null ||
      typeof fields.sport !== "string" || fields.sport.trim().toLowerCase() !== "futebol") {
    return "O Duelo de Escudos está disponível em Próximo Jogo de futebol, com imagem e vídeo.";
  }
  return "";
}

function contract() {
  return {
    requested: true, commercial: true, internal_test: false, delivery_mode: "image_video",
    model: "duelo", model_id: "duelo_20", scene_id: "duelo_20", provider: "omascote",
    duration_seconds: info.duration_seconds, resolution: "1080p", aspect_ratio: "9:16",
    generate_audio: true, status: "pending", requested_at: new Date().toISOString()
  };
}

// O formulário combina data e horário em match_datetime. Mesmos formatos do worker agenda_jogo.py.
const months = "janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro".split(" ");
const clock = /(?<![\p{L}\p{N}_/:])(?:(?<prep>[àa]s?|pelas?|ao)\s+)?(?:(?<h>\d{1,2})(?::(?<mins>\d{1,2})\s*h?(?:rs?)?|\s*h(?:oras?|rs?)?\.?(?:\s*(?:e\s+)?(?<m>\d{1,2}))?|(?<plain>))|(?<special>meio[- ]dia|meia[- ]noite))(?:\s+e\s+(?<half>meia))?(?:\s+d[aeo]\s+(?<period>manh[ãa]|tarde|noite|madrugada))?(?![\p{L}\p{N}_/:])/giu;

function validDay(value) {
  const day = value.replace(/^(?:(?:(?:segunda|terça|terca|quarta|quinta|sexta)(?:[- ]feira)?|s[áa]bado|domingo)[,\s-]+)?(?:dia\s+)?/u,"");
  const numeric = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?$/.exec(day);
  const named = /^(\d{1,2})[º°]?\s+de\s+([a-zç]+)(?:\s+(?:de\s+)?(\d{4}|\d{2}))?$/.exec(day);
  if (!numeric && !named) {
    // Mantém datas relativas, como "amanhã" e "próximo domingo", sem inventar o ano.
    return /^\p{L}[\p{L}\p{N}_ ,.'’º-]{0,47}$/u.test(value) && !/\d\s*[-.]\s*\d/.test(value);
  }
  const [, dd, month, year = "00"] = numeric || named;
  const mm = numeric ? Number(month) : months.indexOf(month.replace("marco", "março")) + 1;
  const yyyy = Number(year.length === 2 ? "20" + year : year);
  const leap = yyyy % 4 === 0 && (yyyy % 100 !== 0 || yyyy % 400 === 0);
  return yyyy > 0 && Number(dd) >= 1 && Number(dd) <= [0,31,leap ? 29 : 28,31,30,31,30,31,31,30,31,30,31][mm];
}

function validSchedule(value) {
  if (typeof value !== "string" || value.length > 160) return false;
  const text = value.trim().replace(/\s+/gu, " ")
    .replace(/^(\d{4})-(\d\d)-(\d\d)T(\d\d:\d\d)(?::00)?$/, "$3/$2/$1 às $4").toLowerCase();
  const times = [...text.matchAll(clock)].filter(({groups: g}) => g.plain === undefined || g.prep || g.period);
  if (times.length !== 1) return false;
  const [time] = times;
  const before = text.slice(0, time.index).replace(/^[ ,–—-]+|[ ,–—-]+$/g, "");
  const after = text.slice(time.index + time[0].length).replace(/^[ ,–—.-]+|[ ,–—.-]+$/g, "");
  if (!!before === !!after || !validDay(before || after)) return false;
  const {h, mins, m, half, special, period} = time.groups;
  let hour = Number(h || 0);
  if (hour > 23 || Number(mins || m || 0) > 59 || (half && (mins || m))) return false;
  if (!period) return true;
  if (special) return false;
  if (["tarde", "noite"].includes(period) && hour > 0 && hour < 12) hour += 12;
  if (period === "noite") return hour >= 18 || hour === 0 || hour === 12;
  if (period === "tarde") return hour >= 12 && hour <= 18;
  if (period === "madrugada") return hour <= 6;
  return hour >= 1 && hour <= 12;
}

function plain(value, max) {
  return value == null || (typeof value === "string" && value.trim().length <= max && !/[\p{C}«»]/u.test(value));
}

function validate(product, fields, files, order = {}) {
  const choiceError = checkChoice(product, fields);
  if (choiceError) return choiceError;
  if (order.new_model?.product_id && order.new_model.product_id !== product) return "Confira o tipo de pedido.";
  const {home_team: home, away_team: away} = fields.matchup || {};
  if (!plain(home,70) || !plain(away,70) || !home?.trim() || !away?.trim() ||
      home.trim().replace(/\s+/g," ").toLowerCase() === away.trim().replace(/\s+/g," ").toLowerCase()) {
    return "Informe dois times diferentes com até 70 caracteres cada.";
  }
  if (!validSchedule(fields.match_datetime)) return "Confira a data e o horário do jogo. Exemplo: 14/12 às 11:00.";
  if (!plain(fields.venue,120) || !plain(fields.competition,100) ||
      !plain(fields.titulo_secao_proximo_jogo,80) || !plain(fields.section_title,80) ||
      !plain(order.titulo_secao_proximo_jogo,80)) {
    return "Confira o título (até 80 caracteres), o campeonato (100) e o local (120).";
  }
  if (files.escudo1?.length !== 1 || files.escudo2?.length !== 1) return "Envie os escudos dos dois times.";
  if (Object.keys(files).some(key => !["escudo1","escudo2","mascote"].includes(key)) ||
      files.mascote?.length > 1) return "Envie no máximo uma foto do jogador, do time ou do mascote.";
  const roles = fields.match_photo_roles?.length ? fields.match_photo_roles :
    order.new_model?.assets?.match_photo?.roles ?? fields.match_photo_roles;
  const role = fields.match_photo_type || roles?.[0];
  const description = fields.mascot_description;
  const photo = !!files.mascote?.length;
  if (!plain(description,160)) return "Descreva o mascote em até 160 caracteres.";
  if ((roles != null && (!Array.isArray(roles) || roles.length > 1 || (roles.length && roles[0] !== role))) ||
      (role && !["player_photo","team_photo","mascot_photo"].includes(role)) ||
      (fields.photo_mode && fields.photo_mode !== "mascot_description")) {
    return "Confira o tipo de foto do Duelo.";
  }
  const mascot = role === "mascot_photo" || fields.photo_mode === "mascot_description";
  if (mascot) {
    if ((role && role !== "mascot_photo") || (!photo && !description?.trim())) {
      return "Envie a imagem ou a descrição do mascote.";
    }
  } else if (!!role !== photo || description?.trim()) {
    return "Confira a foto escolhida para o Duelo.";
  }
  return "";
}

async function validateImages(files) {
  const uploads = Object.values(files).flat();
  if (uploads.some(f => f.size > 10 * 1024 * 1024) ||
      uploads.reduce((total,f) => total + f.size,0) > 30 * 1024 * 1024) {
    return "Envie imagens de até 10 MB cada e 30 MB no total.";
  }
  // Decodificar uma por vez, antes do débito. O MIME fornecido pelo navegador não comprova o conteúdo.
  const sharp = require("sharp");
  try {
    for (const file of uploads) {
      const image = sharp(file.path, {limitInputPixels:20_000_000});
      const {format, width, height, pages, hasAlpha} = await image.metadata();
      if (!["png","jpeg","webp"].includes(format) || pages > 1 || Math.min(width,height) < 64) {
        return "Envie JPG, PNG ou WebP estático com pelo menos 64 pixels em cada lado.";
      }
      if (hasAlpha) {
        if ((await image.stats()).channels.at(-1).max < 150) {
          return "Envie uma imagem visível, sem transparência total.";
        }
      } else {
        await image.resize(64,64).raw().toBuffer();
      }
    }
    return "";
  } catch {
    return "Confira as imagens do Duelo. Use JPG, PNG ou WebP de até 20 megapixels.";
  }
}

module.exports = {info, selected, checkChoice, validate, validateImages, validSchedule, contract};
