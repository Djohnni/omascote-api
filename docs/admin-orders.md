# Painel administrativo de pedidos dos clientes

No site, entrar com a conta administrativa existente, abrir **Minha conta** e selecionar **Painel administrativo**. Também é possível [abrir o painel diretamente](https://omascote.com.br/app2.html?painel=pedidos) depois do login.

O painel consulta os pedidos persistidos na API, incluindo os gerados na nuvem. Mostra cliente/time, e-mail ou login, produto, data, status, miniatura e forma de liberação. Um clique na miniatura abre a imagem completa. Os filtros permitem pesquisar por cliente, time ou pedido e selecionar período, produto, status e pagamento. O período inicial é de sete dias, no horário de São Paulo. Cada consulta aceita até 366 dias e até 50 pedidos por página. O site usa páginas de 25 e atualiza a cada 30 segundos enquanto o painel está aberto e visível.

O botão **Ver vídeo** abre o MP4 original mesmo antes do pagamento. A miniatura continua abrindo a imagem base. Selecione **Mídia → Com vídeo pronto** e **Pagamento → Pagamento pendente** para encontrar os vídeos que aguardam pagamento. O filtro `video=pronto` é aplicado antes da paginação. Em caso de ajuste, o vídeo do PC só reaparece quando corresponde à versão atual do pedido.

## Acesso e privacidade

- `GET /admin/pedidos`, `GET /admin/pedidos/:id/imagem` e `GET /admin/pedidos/:id/video` exigem JWT válido e o administrador configurado em `BOT_ADMIN_WHATSAPP`, com conta existente e ativa.
- A API verifica a permissão em cada consulta, inclusive ao abrir uma imagem ou vídeo.
- As mídias usam o cabeçalho Authorization e URLs Blob temporárias. Os vídeos carregam apenas ao clicar. Tokens ficam fora dos endereços. Respostas usam `private, no-store`.
- Fechar o painel ou sair da conta cancela consultas, remove os registros da tela e libera as URLs temporárias. A página não usa armazenamento local para dados do painel.
- As consultas são somente leitura e não concedem bônus, cobram, liberam, reprocessam ou alteram pedidos.

## Pagamentos

O painel usa os registros do pedido: bônus/brinde/cupom gratuito, Pix ou saldo confirmado, plano, pendência e devolução/estorno. Valor zero sem evidência de gratuidade aparece como **Pagamento não informado**. Pedidos antigos sem informação confiável não são classificados como pagos ou grátis. A quantidade de pedidos pagos não é um relatório de receita.

## Validação

`node --test test-admin-orders.js` valida autorização da lista, imagens e vídeos, bloqueio de download antes do Pix, conta inativa, ausência de credenciais no retorno, filtros, paginação, limites de período, datas de São Paulo, miniaturas e preservação dos arquivos originais. Os testes usam dados isolados em diretório temporário.
