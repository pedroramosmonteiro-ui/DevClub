import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import test from 'node:test';
import { createDevClub } from './server.js';

async function start(t, options = {}) {
  const server = createDevClub({ seed: false, ...options }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const stop = () => new Promise(resolve => server.close(resolve));
  t.after(async () => { if (server.listening) await stop(); });
  const url = 'http://127.0.0.1:' + server.address().port;

  function client() {
    let cookie = '';
    return async (method, path, data, status = 200, headers = {}) => {
      const response = await fetch(url + path, {
        method,
        headers: { 'Content-Type': 'application/json', cookie, ...headers },
        body: typeof data === 'string' ? data : JSON.stringify(data)
      });
      const result = await response.json();
      assert.equal(response.status, status, method + ' ' + path + ' ' + (result.error ?? ''));
      if (status >= 400) assert.equal(typeof result.error, 'string');
      const setCookie = response.headers.get('set-cookie');
      if (setCookie) {
        assert.match(setCookie, /HttpOnly; SameSite=Lax/);
        cookie = setCookie.split(';')[0];
      }
      return result;
    };
  }
  return { client, stop };
}

const alice = { name: 'Alice Silva', username: 'Alice_Silva', password: 'senha de teste 01' };
const bob = { name: 'Beto Dias', username: 'beto', password: 'senha de teste 02' };
const project = {
  type: 'project',
  title: 'Calculadora de tempo',
  body: 'Uma pequena CLI para organizar a agenda.',
  tags: '#Node.js, JavaScript, javascript',
  url: 'https://example.com/demo'
};

test('contas, sessão, logout e respostas sem dados privados', async t => {
  const request = (await start(t)).client();
  const initial = await request('GET', '/api/feed');
  assert.deepEqual(initial, { user: null, posts: [], members: 0 });
  await request('POST', '/api/posts', project, 401);
  await request('POST', '/api/register', { ...alice, password: 'curta' }, 400);
  const result = await request('POST', '/api/register', alice);
  assert.deepEqual(result.user, { id: 1, name: 'Alice Silva', username: 'alice_silva' });
  assert.equal(result.members, 1);
  await request('POST', '/api/register', { ...alice, username: 'alice_silva' }, 409);
  assert.equal((await request('GET', '/api/feed')).user.id, result.user.id);
  await request('POST', '/api/logout', {});
  assert.equal((await request('GET', '/api/feed')).user, null);
  await request('POST', '/api/login', { ...alice, password: 'senha incorreta' }, 401);
  const again = await request('POST', '/api/login', alice);
  assert.deepEqual(again.user, result.user);
});

test('duas contas compartilham projetos, discussões, curtidas e comentários', async t => {
  const { client } = await start(t);
  const a = client();
  const b = client();
  await a('POST', '/api/register', alice);
  await b('POST', '/api/register', bob);
  const { posts: [post] } = await a('POST', '/api/posts', project);
  const path = '/api/posts/' + post.id;
  assert.deepEqual(post.tags, ['Node.js', 'JavaScript']);
  assert.equal(post.url, project.url);
  assert.deepEqual(Object.keys(post.author).sort(), ['example', 'id', 'name', 'username']);
  const liked = await b('POST', path + '/like', {});
  assert.equal(liked.posts[0].likes, 1);
  assert.equal(liked.posts[0].liked, true);
  const comment = { body: 'Como faço para instalar?' };
  await b('POST', path + '/comments', comment);
  const own = (await a('GET', '/api/feed')).posts[0];
  assert.equal(own.liked, false);
  assert.equal(own.likes, 1);
  assert.equal(own.comments[0].author.username, bob.username);
  assert.equal(own.comments[0].body, comment.body);
  assert.equal((await b('POST', path + '/like', {})).posts[0].likes, 0);
  const discussion = { type: 'discussion', title: 'Qual editor vocês usam?', body: 'E por quê?' };
  const feed = await b('POST', '/api/posts', discussion);
  assert.equal(feed.posts[0].title, discussion.title);
  assert.equal(feed.posts[1].id, post.id);
  await b('DELETE', path, undefined, 403);
  await a('DELETE', path);
  await b('POST', path + '/comments', comment, 404);
  assert.equal((await b('GET', '/api/feed')).posts.length, 1);
});

test('entradas inválidas, origens alheias e arquivos fora da lista pública', async t => {
  const request = (await start(t)).client();
  await request('POST', '/api/register', alice, 403, { origin: 'https://example.com' });
  await request('POST', '/api/register', alice, 415, { 'Content-Type': 'text/plain' });
  await request('POST', '/api/register', 'json inválido', 400);
  await request('POST', '/api/register', alice);
  for (const patch of [
    { type: 'invalid' }, { title: ' ' }, { url: 'javascript:alert(1)' },
    { url: 'https://nome:senha@example.com' }, { tags: '1,2,3,4,5,6' },
    { type: 'discussion', url: 'https://example.com' }, { body: 'a'.repeat(5001) }
  ]) await request('POST', '/api/posts', { ...project, ...patch }, 400);
  await request('POST', '/api/posts', { ...project, body: 'a'.repeat(40000) }, 413);
  assert.equal((await request('GET', '/api/feed')).posts.length, 0);
  await request('GET', '/data/devclub.sqlite', undefined, 404);
  await request('GET', '/server.js', undefined, 404);
});

test('o banco persiste entre reinícios e recebe exemplos uma única vez', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'devclub-test-'));
  const options = { filename: join(dir, 'test.sqlite'), seed: true };
  try {
    const first = await start(t, options);
    const a = first.client();
    const feed = await a('GET', '/api/feed');
    assert.equal(feed.members, 0);
    assert.ok(feed.posts.length > 0 && feed.posts.every(post => post.author.example));
    await a('POST', '/api/login', { username: feed.posts[0].author.username, password: 'abcdefgh' }, 401);
    await a('POST', '/api/register', alice);
    await a('POST', '/api/posts', project);
    await first.stop();
    const second = await start(t, options);
    const after = await second.client()('POST', '/api/login', alice);
    assert.equal(after.members, 1);
    assert.equal(after.posts.length, feed.posts.length + 1);
    assert.equal(after.posts[0].body, project.body);
    await second.stop();
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});
