"""Build the production desktop image prompt for one player and one crest."""
import json
from pathlib import Path
import sys

from prompt import (
    build_adjustment_block, build_customer_notes_block, build_final_image_prompt,
    build_multisport_order_block, build_visual_style_block, is_nonfootball_order,
    normalize_text, get_order_sport,
)

ROOT = Path(__file__).parent


COMPOSITION_RULES = "\n\nREGRAS OBRIGATÓRIAS DE COMPOSIÇÃO — JOGADOR + ESCUDO:\n- MOSTRE O JOGADOR UMA ÚNICA VEZ. Use apenas o recorte principal da foto original, mantendo rosto, pose e uniforme. Não repita o jogador nem o rosto no fundo: sem retrato ampliado, sombra com a silhueta do jogador, montagem ou dupla exposição. O fundo deve mostrar apenas o ambiente escolhido, sem cópia do atleta.\n- MANTENHA O ESCUDO ORIGINAL INTEIRO E VISÍVEL. Posicione o escudo separado do jogador, ao lado dele, com espaço livre entre os dois. Nenhuma parte do corpo, mão, uniforme, texto, borda da imagem ou efeito pode cobrir qualquer parte do escudo. O contorno e todas as letras, números e detalhes devem estar visíveis e legíveis desde o primeiro quadro. Se faltar espaço, reposicione ou redimensione o escudo proporcionalmente. Nunca recorte, distorça, redesenhe ou complete o escudo.\n- FIDELIDADE DO ESCUDO É PRIORIDADE MÁXIMA. Use o arquivo original do escudo inteiro como elemento gráfico importado, nunca uma versão desenhada pela IA. Compare a arte com o arquivo antes de finalizar: mantenha exatamente a quantidade de estrelas, inclusive zero, e preserve a posição, o tamanho relativo, o formato e a cor de cada uma, mesmo quando estiver acima ou fora do contorno. Preserve também letras pequenas, datas, monogramas, linhas finas, bordas, símbolos, espaços vazados e cores. Não acrescente, remova, mova, substitua, simplifique ou reconstrua nenhum detalhe. Não aplique iluminação, textura ou efeito por cima do escudo. Para integrá-lo, só reposicione ou redimensione o arquivo inteiro proporcionalmente e aplique sombra ou brilho por fora, sem sobrepor ou apagar nenhum detalhe. Se a referência for pouco nítida, use o arquivo como está; não invente o que não dá para ler."

def motion_plate(order, model, fields, other_sport):
    """One photograph of the player in the venue. The PC animates the badge and title."""
    sport = get_order_sport(model) or "futebol"
    if other_sport:
        setting = f"Ambiente realista de {sport}, respeitando a modalidade e a cena do cliente."
        setting += " " + normalize_text(fields.get("sport_context"))[:480]
    else:
        scenarios = json.loads((ROOT / "backgrounds.json").read_text(encoding="utf-8"))
        scenario = fields.get("scenario_id") or order.get("scenario_id") or "jogador_escudo_atual_v1"
        setting = scenarios[scenario] or (
            "Estádio lotado à noite, atmosfera cinematográfica, refletores no alto, arquibancada "
            "suavemente desfocada, luz recortando o ombro e gramado visível embaixo."
        )
        setting = setting.replace("jogador e escudo", "jogador")
    return f"""Produza uma fotografia esportiva vertical 9:16 de alto nível editorial para a base de um vídeo.
Use apenas a pessoa real da foto de referência, UMA única vez. Preserve rigorosamente rosto, idade,
expressão, pele, cabelo, pose, mãos, uniforme e patrocinadores. Preserve a identidade e o ângulo da câmera.
Crie o jogador e o ambiente juntos na mesma fotografia, como se a pessoa tivesse sido fotografada ali.
Faça a luz do local incidir naturalmente no rosto, no corpo e nas dobras do tecido. Harmonize direção da
luz, sombras, perspectiva, nitidez e reflexos. Se os pés estiverem visíveis, apoie-os no piso com sombras
de contato coerentes. Evite aparência de recorte colado, halo, contorno artificial ou pessoa flutuando.
Se houver corpo inteiro, mantenha-o inteiro, dos pés à cabeça. Se a foto for um retrato, mantenha o retrato,
sem inventar pernas ou completar partes ausentes, sem close, sem zoom e sem cortar o rosto.
Mantenha a pessoa à esquerda, centro do rosto próximo de 27% da largura, cabeça na área superior.
A pessoa é o foco, com luz fotográfica e detalhes nítidos, sem duplicações ou silhuetas de fundo.
Deixe a parte superior direita livre, com fundo contínuo de estádio ou do ambiente escolhido.
A área inferior a partir de 76% da altura deve ter fundo escuro e pouco detalhe. Não corte a pessoa.
Cenário: {setting}
{build_visual_style_block(model)}
{build_adjustment_block(order.get("motivo_ajuste") or "")}
{build_customer_notes_block(model)}
FIDELIDADE DO UNIFORME: use a foto enviada como referência exata da estampa da camiseta. Preserve cores,
faixas, padrões, gola, mangas, escudo do peito, fabricante e todos os patrocinadores visíveis.
Mantenha a grafia, tipografia, símbolos, proporções, tamanho e posição de cada marca no tecido.
Não simplifique, remova, substitua ou invente logotipos ou letras. Se algum detalhe estiver pouco legível,
preserve a aparência da referência sem tentar adivinhar o texto. Deixe a estampa visível e nítida.
Não exiba número de jogador na camisa ou no calção. Preserve os números que fazem parte das marcas.
REGRA FINAL DE MONTAGEM: entregue a fotografia completa com o atleta integrado ao ambiente.
Não acrescente título, nome avulso, moldura, logotipo avulso, escudo no cenário, marca d'água ou placa.
Essa restrição não se aplica aos textos e marcas já impressos no uniforme.
Não crie um espaço em branco ou bloco vazio. O fundo deve continuar naturalmente atrás da pessoa.
"""


def render(order):
    fields = order.get("fields") or {}
    model = dict(product_id="jogador_escudo", fields=fields, assets=order.get("assets") or {},
                 raw=order, legacy={**order, **(order.get("legacy") or {})})
    players = fields.get("players") or order.get("jogadores") or [{}]
    name = normalize_text(fields.get("player_name") or players[0].get("nome") or order.get("data"))
    if not name:
        raise ValueError("Nome do jogador ausente")
    position = normalize_text(fields.get("player_position"))
    number = None if order.get("entrega") == "player_crest_clip_v1" else fields.get("player_number")
    number = normalize_text(str(number)) if number is not None else ""
    text_lines = [value for value in (name, position, number) if value]
    other_sport = is_nonfootball_order(model)
    if order.get("entrega") == "player_crest_clip_v2":
        return motion_plate(order, model, fields, other_sport)
    filename = "prompt_multiesportes.txt" if other_sport else "prompt_jogador_escudo.txt"
    base = (ROOT / filename).read_bytes().decode("utf-8").strip()
    if not other_sport:
        scenarios = json.loads((ROOT / "backgrounds.json").read_text(encoding="utf-8"))
        scenario = fields.get("scenario_id") or order.get("scenario_id") or "jogador_escudo_atual_v1"
        background = scenarios[scenario]
        if background:
            original, = (line for line in base.splitlines() if line.startswith("Visual desejado:"))
            base = base.replace(original, background)
    prompt = build_final_image_prompt(
        base, "", build_adjustment_block(order.get("motivo_ajuste") or ""),
        build_visual_style_block(model), "\n".join(text_lines), build_customer_notes_block(model), "", model,
    )
    prompt += build_multisport_order_block(model)
    references = "reference-other.txt" if other_sport else "reference-football.txt"
    suffix = (ROOT / references).read_text(encoding="utf-8")
    return prompt + suffix.replace('["__PLAYER_LITERAL__"]', json.dumps(text_lines, ensure_ascii=False)) + COMPOSITION_RULES


if __name__ == "__main__":
    sys.stdout.buffer.write(render(json.load(sys.stdin.buffer)).encode("utf-8"))
