import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const SESSION_SECONDS = 7 * 24 * 60 * 60;
const MAX_JSON_BYTES = 32 * 1024;
const assets = new Map([
  ['/', 'text/html'],
  ['/index.html', 'text/html'],
  ['/app.js', 'text/javascript'],
  ['/styles.css', 'text/css'],
  ['/logo.svg', 'image/svg+xml']
]);

function initialize(db, seed) {
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
  if (db.prepare('PRAGMA user_version').get().user_version > 0) return;

  db.exec(`
    BEGIN IMMEDIATE;
    CREATE TABLE users (
      id INTEGER PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      salt TEXT,
      password_hash BLOB
    ) STRICT;
    CREATE TABLE sessions (
      digest TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      type TEXT NOT NULL CHECK (type IN ('project', 'discussion')),
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      url TEXT NOT NULL,
      tags TEXT NOT NULL,
      created_at TEXT NOT NULL
    ) STRICT;
    CREATE TABLE comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id),
      body TEXT NOT NULL,
      created_at TEXT NOT NULL
    ) STRICT;
    CREATE INDEX comments_by_post ON comments(post_id);
    CREATE TABLE likes (
      post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id),
      PRIMARY KEY (post_id, user_id)
    ) STRICT;
    PRAGMA user_version = 1;
  `);
  if (seed) seedExamples(db);
  db.exec('COMMIT');
}

// Perfis de demonstração não têm senha, sessão ou permissão de login.
function seedExamples(db) {
  const author = db.prepare('INSERT INTO users (name, username) VALUES (?, ?)');
  const user = (name, handle) => author.run(name, handle).lastInsertRowid;
  const lucas = user('Lucas Ferreira', 'lucasferreira');
  const mariana = user('Mariana Costa', 'marianacosta');
  const nina = user('Nina Alves', 'nina_alves');
  const leo = user('Leo Ribeiro', 'leoribeiro');
  const rafael = user('Rafael Souza', 'rafaelsouza');
  const when = minutes => new Date(Date.now() - minutes * 60000).toISOString();
  const insert = db.prepare(`INSERT INTO posts
    (user_id,type,title,body,url,tags,created_at) VALUES (?,?,?,?,?,?,?)`);
  function publish(minutes, id, title, body, tags, project = false, url = '') {
    return insert.run(id, project ? 'project' : 'discussion', title, body, url,
      JSON.stringify(tags), when(minutes)).lastInsertRowid;
  }
  const reply = db.prepare('INSERT INTO comments (post_id,user_id,body,created_at) VALUES (?,?,?,?)');
  const github = 'https://github.com/pedroramosmonteiro-ui/';

  const offline = publish(2880, mariana, 'O que seu app mostra quando a internet cai?',
    'Testei meu site no metrô e o formulário ficou preso em “Enviando…”. Como vocês guardam um rascunho sem correr o risco de enviar a mesma mensagem duas vezes?',
    ['JavaScript', 'Web', 'UX']);
  reply.run(offline, nina, 'Eu crio um identificador por mensagem e reutilizo nas tentativas. O servidor só aceita uma cópia de cada identificador.', when(2755));
  publish(1530, rafael, 'Rastro • Um mapa dos meus estudos',
    'Montei uma página que transforma arquivos Markdown em uma linha do tempo. Cada anotação liga o que estudei ao projeto em que usei a ideia. Agora estou testando a navegação só pelo teclado.',
    ['HTML', 'CSS', 'JavaScript'], true);
  const git = publish(980, leo, 'Quando vale a pena criar uma branch nova?',
    'No meio de uma funcionalidade, encontrei um erro pequeno em outra tela. Vocês abrem uma correção separada ou resolvem no mesmo pull request?',
    ['Git', 'GitHub']);
  reply.run(git, lucas, 'Se consigo testar e publicar a correção sem a funcionalidade, separo. Também fica mais fácil reverter só uma das mudanças.', when(900));
  publish(415, nina, 'Paleta • Cores de uma foto direto no terminal',
    'Fiz um script em Python que reduz a foto a cinco cores e salva o resultado em variáveis CSS. Para não perder os detalhes, agora quero dar mais peso às cores de destaque.',
    ['Python', 'CSS'], true);
  publish(175, mariana, 'DevClub • Uma comunidade com Node.js e SQLite',
    'O próprio DevClub é um projeto aberto. Dá para rodar a comunidade com um comando e acompanhar como cada publicação, comentário e curtida chegam ao SQLite.',
    ['Node.js', 'SQLite', 'JavaScript'], true, github + 'DevClub');
  const dark = publish(70, rafael, 'Como vocês escolhem as cores de um tema escuro?',
    'Estou ajustando o contraste dos textos secundários. No monitor eles ficaram ótimos, mas no celular quase somem. Que testes vocês fazem antes de fechar a paleta?',
    ['CSS', 'Acessibilidade']);
  reply.run(dark, leo, 'Começo pelos estados de foco, erro e seleção. Depois testo a tela com o brilho baixo e com luz natural.', when(46));
  reply.run(dark, nina, 'Criei uma página com todos os componentes lado a lado. Foi assim que percebi que os placeholders estavam claros demais no tema diurno.', when(28));
  publish(12, lucas, 'NightTask — um gerenciador de tarefas offline',
    'Um gerenciador de tarefas que funciona no navegador, mesmo sem internet. Dá para organizar o dia por prioridade e prazo, com os dados salvos no próprio dispositivo.',
    ['JavaScript', 'CSS', 'LocalStorage'], true, github + 'NightTask');
}

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
function requireInput(ok, message) {
  if (!ok) throw new RequestError(400, message);
}

async function readJSON(req) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new RequestError(415, 'Envie os dados em JSON.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_JSON_BYTES) throw new RequestError(413, 'O conteúdo é grande demais.');
    chunks.push(chunk);
  }
  let data;
  try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new RequestError(400, 'JSON inválido.'); }
  requireInput(data && typeof data === 'object' && !Array.isArray(data), 'Dados inválidos.');
  return data;
}

function field(value, label, min, max) {
  const text = typeof value === 'string' ? value.trim() : '';
  requireInput(text.length >= min && text.length <= max && !text.includes('\0'),
    `${label} deve ter de ${min} a ${max} caracteres.`);
  return text;
}

function validatePost({ type, title, body, url = '', tags = [] }) {
  requireInput(type === 'project' || type === 'discussion', 'Escolha projeto ou discussão.');
  title = field(title, 'O título', 3, 130);
  body = field(body, 'O texto', 1, 5000);
  url = field(url, 'O link', 0, 512);
  if (url) {
    const link = URL.parse(url);
    requireInput(type === 'project' && link && ['https:', 'http:'].includes(link.protocol)
      && !link.username && !link.password, 'Informe um link de projeto HTTP ou HTTPS válido.');
    url = link.href;
  }
  if (typeof tags === 'string') tags = tags.split(',');
  requireInput(Array.isArray(tags) && tags.every(tag => typeof tag === 'string'), 'Tags inválidas.');
  const unique = new Map();
  for (const raw of tags) {
    const tag = raw.trim().replace(/^#+/, '').trim();
    if (!tag) continue;
    requireInput(tag.length <= 24 && !/[,\n\r\0]/.test(tag), 'Cada tag pode ter até 24 caracteres.');
    if (!unique.has(tag.toLowerCase())) unique.set(tag.toLowerCase(), tag);
  }
  requireInput(unique.size <= 5, 'Use até cinco tags por publicação.');
  return [type, title, body, url, JSON.stringify([...unique.values()])];
}

const derive = promisify(scrypt);
const hashPassword = (value, salt) => derive(value, salt, 64,
  { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
const digest = token => createHash('sha256').update(token).digest('hex');
const now = () => Math.floor(Date.now() / 1000);

function sessionId(req) {
  const token = req.headers.cookie?.match(/(?:^|;\s*)devclub=([a-f0-9]{64})(?:;|$)/)?.[1];
  return token ? digest(token) : null;
}

function setCookie(res, token, secure) {
  res.setHeader('Set-Cookie', `devclub=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? SESSION_SECONDS : 0}${secure ? '; Secure' : ''}`);
}

function authGuard() {
  const attempts = new Map();
  return ip => {
    const time = now();
    for (const [key, record] of attempts) if (record.until <= time) attempts.delete(key);
    const entry = attempts.get(ip) || { count: 0, until: time + 60 };
    if (++entry.count > 15) throw new RequestError(429, 'Muitas tentativas. Aguarde um minuto.');
    attempts.set(ip, entry);
  };
}

async function authenticate(db, action, { name, username, password }) {
  username = field(username, 'O usuário', 3, 24).toLowerCase();
  requireInput(/^[a-z0-9_-]+$/.test(username), 'Use letras sem acento, números, hífen ou sublinhado.');
  requireInput(typeof password === 'string' && password.length >= 8 && password.length <= 128
    && password.trim(), 'A senha deve ter de 8 a 128 caracteres.');
  if (action === 'register') {
    name = field(name, 'O nome', 2, 48);
    const salt = randomBytes(16).toString('hex');
    const hash = await hashPassword(password, salt);
    const inserted = db.prepare(`INSERT INTO users (name,username,salt,password_hash)
      VALUES (?,?,?,?) ON CONFLICT(username) DO NOTHING RETURNING id,name,username`)
      .get(name, username, salt, hash);
    if (!inserted) throw new RequestError(409, 'Esse nome de usuário já está em uso.');
    return inserted;
  }
  const row = db.prepare('SELECT id,name,salt,password_hash FROM users WHERE username=?').get(username);
  const hash = await hashPassword(password, row?.salt || randomBytes(16).toString('hex'));
  if (!row?.password_hash || !timingSafeEqual(hash, row.password_hash)) {
    throw new RequestError(401, 'Usuário ou senha incorretos.');
  }
  return { id: row.id, name: row.name, username };
}

function feed(db, user) {
  // Consultas em lote evitam uma ida ao banco para cada item do feed.
  const authors = db.prepare('SELECT id,name,username,password_hash IS NULL AS example FROM users').all();
  const byId = new Map(authors.map(row => [row.id, { ...row, example: Boolean(row.example) }]));
  const posts = db.prepare(`SELECT p.id,p.user_id,p.type,p.title,p.body,p.url,p.tags,p.created_at AS createdAt,
    count(l.user_id) AS likes,coalesce(max(l.user_id=?),0) AS liked
    FROM posts p LEFT JOIN likes l ON l.post_id=p.id GROUP BY p.id ORDER BY p.id DESC`)
    .all(user?.id ?? null)
    .map(({ user_id, tags, liked, ...post }) => ({
      ...post, tags: JSON.parse(tags), author: byId.get(user_id), liked: Boolean(liked), comments: []
    }));
  const byPost = new Map(posts.map(post => [post.id, post]));
  const comments = db.prepare('SELECT id,post_id,user_id,body,created_at AS createdAt FROM comments ORDER BY id');
  for (const { post_id, user_id, ...comment } of comments.iterate()) {
    byPost.get(post_id).comments.push({ ...comment, author: byId.get(user_id) });
  }
  return { user, posts, members: authors.filter(row => !row.example).length };
}

function mutatePost(db, method, pathname, user, data) {
  if (method === 'POST' && pathname === '/api/posts') {
    db.prepare(`INSERT INTO posts (user_id,type,title,body,url,tags,created_at)
      VALUES (?,?,?,?,?,?,?)`).run(user.id, ...validatePost(data), new Date().toISOString());
    return;
  }
  const route = pathname.match(/^\/api\/posts\/(\d+)(?:\/(like|comments))?$/);
  const expectedMethod = route?.[2] ? 'POST' : 'DELETE';
  if (!route || method !== expectedMethod) {
    throw new RequestError(404, 'Ação não encontrada.');
  }
  const id = Number(route[1]);
  const post = db.prepare('SELECT user_id FROM posts WHERE id=?').get(id);
  if (!post) throw new RequestError(404, 'Publicação não encontrada.');
  if (method === 'DELETE') {
    if (post.user_id !== user.id) throw new RequestError(403, 'Você só pode excluir suas publicações.');
    db.prepare('DELETE FROM posts WHERE id=?').run(id);
  } else if (route[2] === 'comments') {
    const body = field(data.body, 'O comentário', 1, 1500);
    db.prepare('INSERT INTO comments (post_id,user_id,body,created_at) VALUES (?,?,?,?)')
      .run(id, user.id, body, new Date().toISOString());
  } else {
    const removed = db.prepare('DELETE FROM likes WHERE post_id=? AND user_id=?').run(id, user.id);
    if (!removed.changes) db.prepare('INSERT INTO likes (post_id,user_id) VALUES (?,?)').run(id, user.id);
  }
}

export function createDevClub({ filename = ':memory:', seed = true, secureCookies = false } = {}) {
  const db = new DatabaseSync(filename);
  initialize(db, seed);
  const limitAuth = authGuard();
  const currentUser = db.prepare(`SELECT u.id,u.name,u.username
    FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.digest=? AND s.expires>?`);

  async function api(req, res, path) {
    const sid = sessionId(req);
    if (req.method === 'GET' && path === '/api/feed') {
      return feed(db, currentUser.get(sid, now()) ?? null);
    }
    if (!['POST', 'DELETE'].includes(req.method)) throw new RequestError(405, 'Método não permitido.');
    const { origin, host } = req.headers;
    if ((origin && origin !== 'http://' + host && origin !== 'https://' + host)
      || req.headers['sec-fetch-site'] === 'cross-site') {
      throw new RequestError(403, 'Origem não permitida.');
    }
    const data = req.method === 'POST' ? await readJSON(req) : {};
    const auth = path.match(/^\/api\/(login|register|logout)$/);
    if (req.method === 'POST' && auth) {
      let user = null;
      let token = '';
      if (auth[1] !== 'logout') {
        limitAuth(req.socket.remoteAddress);
        user = await authenticate(db, auth[1], data);
        token = randomBytes(32).toString('hex');
        db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(digest(token), user.id, now() + SESSION_SECONDS);
      }
      db.prepare('DELETE FROM sessions WHERE digest=? OR expires<=?').run(sid, now());
      setCookie(res, token, secureCookies);
      return feed(db, user);
    }
    const user = currentUser.get(sid, now());
    if (!user) throw new RequestError(401, 'Entre na sua conta para continuar.');
    mutatePost(db, req.method, path, user, data);
    return feed(db, user);
  }

  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    try {
      const path = req.url.split('?')[0];
      if (path.startsWith('/api/')) {
        const result = await api(req, res, path);
        res.end(JSON.stringify(result));
      } else if (['GET', 'HEAD'].includes(req.method) && assets.has(path)) {
        const file = readFileSync(join(ROOT, path === '/' ? 'index.html' : path.slice(1)));
        res.setHeader('Content-Type', assets.get(path) + '; charset=utf-8');
        res.end(file);
      } else throw new RequestError(404, 'Página não encontrada.');
    } catch (error) {
      const known = error instanceof RequestError;
      res.statusCode = known ? error.status : 500;
      res.end(JSON.stringify({ error: known ? error.message : 'Erro interno. Tente novamente.' }));
      if (!known) console.error('Falha na requisição', error.code || error.name);
    }
  });
  server.on('close', () => db.close());
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.DEVCLUB_HOST || '127.0.0.1';
  if (!process.env.DEVCLUB_DB) mkdirSync(join(ROOT, 'data'), { recursive: true });
  const server = createDevClub({
    filename: process.env.DEVCLUB_DB || join(ROOT, 'data', 'devclub.sqlite'),
    seed: process.env.DEVCLUB_SEED !== '0',
    secureCookies: process.env.DEVCLUB_SECURE_COOKIE === '1'
  });
  server.listen(port, host, () => console.log(`DevClub em http://${host}:${server.address().port}`));
}
