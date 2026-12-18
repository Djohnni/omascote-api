# Clipes de 10 segundos

O processo local usa as dependências de pc-jogador, o Python do worker com OpenCV, Pillow, numpy e onnxruntime, o modelo IS-Net já instalado em ~/.u2net e o FFmpeg no PATH. Mantenha a pasta arena logo abaixo de jogador-clipe. O worker busca somente pedidos arena_10_v1 em /bot/clipes/arena/proximo e escuta 127.0.0.1 na porta 41741 para impedir duplicação.

Cada pedido recebe uma das seis trilhas instrumentais originais de 10 s, gravada como índice no pedido. Não há geração musical em tempo de execução. A textura lunar lroc_color_2k.jpg é do [CGI Moon Kit da NASA/GSFC](https://science.nasa.gov/svs/cgi-moon-kit/).

Para testar em ambiente local, execute node --test test-image-preview.js src/orders/catalog/arena.test.js na raiz da API. ARENA_E2E pode apontar para uma pasta de teste com arte.png de um escudo 3D. A opção example do renderizador usa as máscaras das artes da vitrine que já incluem escudos. A fila de clientes usa recorte local e camadas independentes. Para mascote e confrontos, locate.py compara os escudos com a imagem gerada antes da montagem. Havendo correspondência, aproveita a arte existente e ancora os efeitos nos contornos. Quando o escudo não é detectado, adiciona a camada recortada.
