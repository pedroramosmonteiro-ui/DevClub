# DevClub

Comunidade em português para compartilhar projetos e discutir desenvolvimento. Leia as publicações sem conta ou faça um cadastro local para publicar, comentar e curtir.

![DevClub com o feed de projetos, as discussões e os assuntos em alta](./preview.png)

## Rodar no computador

Use **Node.js 24 ou mais recente**. O servidor e o SQLite usam módulos do próprio Node.js. Não é necessário instalar pacotes.

```sh
git clone https://github.com/pedroramosmonteiro-ui/DevClub.git
cd DevClub
npm start
```

Se baixou o ZIP, extraia a pasta, abra o terminal nela e execute `node server.js`. Acesse **[http://127.0.0.1:3000](http://127.0.0.1:3000)**. Para encerrar, pressione Ctrl+C.

## Experimente

1. Abra **Entrar → Criar conta**. O cadastro é próprio do DevClub, sem vínculo com o GitHub.
2. Clique em **Publicar**, escolha **Projeto** ou **Discussão** e adicione até cinco tags. Projetos aceitam um link HTTP ou HTTPS.
3. Abra outra janela em modo privado e crie uma segunda conta. Comente na publicação e curta o projeto. Recarregue a primeira janela para ver as novidades.
4. Use `/` para buscar pelo título, texto ou autor. Clique em uma tag ou em um autor para filtrar. **Salvos** guarda favoritos no navegador, separados por conta.
5. Em **Conta → Minhas publicações**, abra seus próprios posts. O ícone da lixeira permite excluir o post e os comentários após confirmação.

## Dados e configuração

O banco é criado na primeira execução com sete posts fictícios. Os perfis de exemplo não permitem login. O arquivo do banco inclui contas e sessões e deve ficar fora do repositório.

| Variável de ambiente | Padrão | Efeito |
| --- | --- | --- |
| `PORT` | `3000` | Porta do servidor |
| `DEVCLUB_HOST` | `127.0.0.1` | Endereço local de escuta |
| `DEVCLUB_DB` | `data/devclub.sqlite` | Caminho para um banco persistente ou `:memory:` para testes |
| `DEVCLUB_SEED` | `1` | Use `0` na criação de um banco para começar sem exemplos |
| `DEVCLUB_SECURE_COOKIE` | `0` | Use `1` quando o acesso for por HTTPS |

Para experimentar uma comunidade vazia no PowerShell, sem alterar o banco original, use um nome de arquivo novo.

```powershell
$env:DEVCLUB_DB = "comunidade.sqlite"
$env:DEVCLUB_SEED = "0"
node server.js
```

## Desenvolvimento

- `server.js` serve os arquivos estáticos, implementa a API e gerencia o SQLite. As senhas são derivadas com scrypt e as sessões usam cookies HttpOnly.
- `index.html`, `styles.css` e `app.js` formam a interface, sem compilação nem serviços externos.
- `npm test` executa os testes de autenticação, permissões, interações, validação e persistência com bancos isolados.

### Limites

A configuração padrão atende apenas o computador local. O GitHub armazena o código. Para compartilhar a comunidade entre máquinas, hospede uma instância do servidor com armazenamento persistente. Links de publicações só funcionam para quem tem acesso à mesma instância. Antes de abrir a comunidade ao público, configure HTTPS, backups, moderação e limites de uso. O feed atual carrega todas as publicações de uma vez e foi pensado para grupos pequenos.
