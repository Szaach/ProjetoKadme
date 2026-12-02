# Projeto Kadme v2.1

Aplicação de RPG online com contas, salas, chat, voz, histórico persistente de dados, buffs e integração Spotify.

## Requisitos e execução

- Node.js 18+
- npm

```bash
cp .env.example .env
# Edite SESSION_SECRET e, se desejar Spotify, as variáveis Spotify.
npm install
npm start
```

Abra `http://localhost:3000`.

## Contas

Cadastro com nome de usuário de 3 a 20 caracteres e senha de pelo menos 8 caracteres. As senhas são armazenadas como hash bcrypt. Sessões são mantidas em SQLite.

## Dados

Dados D4, D6, D8, D10, D12, D20, D100 e personalizados de D2 a D100000. Até 20 dados por rolagem. Buffs:
- Normal
- Vantagem: rola duas vezes cada dado e mantém o maior
- Desvantagem: rola duas vezes cada dado e mantém o menor
- Modificador numérico positivo ou negativo

O histórico pessoal é persistente por conta. O histórico da sala é carregado quando alguém entra na sala.

## Spotify (opcional)

1. Acesse https://developer.spotify.com/dashboard e crie um app.
2. Em Redirect URIs, cadastre exatamente `http://localhost:3000/` para desenvolvimento local (e a URL HTTPS final quando hospedar).
3. Copie o Client ID para `.env`:
   - `SPOTIFY_CLIENT_ID=...`
   - `SPOTIFY_REDIRECT_URI=http://localhost:3000/`
4. Reinicie o servidor e use **Conectar Spotify**.

A integração usa Authorization Code com PKCE; o Client Secret não é necessário nem deve ser colocado no frontend. Permissões solicitadas: leitura do player e controle de reprodução. O controle remoto depende de um dispositivo Spotify ativo e pode exigir Premium, conforme as regras da API/conta. A incorporação de playlists, álbuns, faixas e episódios públicos funciona separadamente pelo player embed.

## Voz

A voz usa WebRTC mesh e STUN público, portanto é mais indicada para salas pequenas. Em produção, HTTPS é obrigatório para microfone. Algumas redes exigem TURN; para salas maiores, use SFU (LiveKit/mediasoup).

## Implantação e segurança

- Use HTTPS em produção.
- Defina um `SESSION_SECRET` aleatório e privado.
- Configure `NODE_ENV=production`.
- Restrinja origem, configure proxy seguro e limite tentativas de login antes de uso público.
- Tokens Spotify ficam no banco local do servidor; proteja o arquivo `data.sqlite` e os backups. Em implantação pública, recomenda-se criptografia em repouso, rate limiting, proteção CSRF e política de retenção.
- O projeto mantém usuários e histórico em `data.sqlite`; sessões em `sessions.sqlite`.
- Salas e mensagens de chat continuam em memória e são apagadas quando a sala fica vazia ou o servidor reinicia. O histórico de rolagens permanece salvo.

## Limitações conhecidas

- Códigos de sala têm quatro dígitos e salas são temporárias.
- O servidor atual não tem painel de administração nem recuperação de senha.
- Spotify não transmite o áudio da sessão para os demais jogadores. Cada pessoa ouve pelo próprio Spotify; sincronizar a mesma música para todos exigiria uma solução separada e respeitaria as limitações/licenças do serviço.


## Biblioteca Kadme

A Biblioteca Kadme é um catálogo comunitário de sistemas de RPG. **Qualquer pessoa que tenha criado uma conta e esteja conectada pode publicar um sistema**, sem precisar ser anfitriã ou administradora. O formulário solicita nome, resumo, descrição, lista de atributos e texto de regras. Após a publicação, o sistema aparece no catálogo para os demais usuários, que podem pesquisar e abrir sua página de detalhes. Os registros ficam salvos no banco SQLite local.

### Como publicar um sistema

1. Crie uma conta ou entre no Projeto Kadme.
2. Na página inicial, localize **Biblioteca Kadme**.
3. Toque em **Adicionar sistema**.
4. Preencha nome, descrição e regras; resumo e atributos são opcionais.
5. Selecione **Publicar na Biblioteca**.
6. O sistema passa a aparecer no catálogo e pode ser aberto pelos outros usuários.

### Limites atuais da publicação de sistemas

- Nome: 3 a 60 caracteres.
- Resumo: até 100 caracteres.
- Descrição: 20 a 1.200 caracteres.
- Regras: 20 a 12.000 caracteres.
- Atributos: até 30, separados por vírgula no formulário.
- O catálogo e os detalhes exigem login.
- Nesta versão, sistemas publicados não possuem edição, exclusão, comentários, avaliação ou denúncia pela interface. A publicação é aberta a todas as contas autenticadas; a moderação comunitária ainda precisará ser adicionada antes de uma abertura pública ampla.
- O texto é armazenado como conteúdo simples; não há importação automática de PDFs ou fichas preenchíveis ainda.

**Atenção:** a versão atual ainda usa SQLite local e armazenamento em memória para as salas. Antes de publicar na Vercel, será necessário adaptar o banco para um serviço persistente e rever o estado das salas.
