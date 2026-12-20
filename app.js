'use strict';

const $ = selector => document.querySelector(selector);
const paths = {
  search: '<circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 5 5"/>',
  plus: 'M12 4v16M4 12h16',
  down: 'm6 9 6 6 6-6',
  layers: 'm12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5',
  folder: 'M2 7V6q0-2 2-2h5l3 3h8q2 0 2 2v9q0 2-2 2H4q-2 0-2-2z',
  chat: 'M21.5 11.5a9.5 9 0 0 1-13.6 8.1L2 21l1.8-5a9.5 9 0 1 1 17.7-4.5z',
  bookmark: 'M5 21V5q0-2 2-2h10q2 0 2 2v16l-7-5z',
  trend: 'M2 18 10 10l4 4 8-9M15 5h7v7',
  people: '<circle cx="9" cy="7" r="4"/><path d="M2 21v-2q0-5 5-5h4q5 0 5 5v2M16 3a4 4 0 0 1 0 8m2 3q4 1 4 5v2"/>',
  heart: 'M12 21 3.6 12.6A5.8 5.8 0 0 1 12 4.7a5.8 5.8 0 0 1 8.4 7.9z',
  share: 'M4 13v6q0 2 2 2h12q2 0 2-2v-6M12 15V2m-5 5 5-5 5 5',
  out: 'M5 19 19 5M6 5h13v13',
  trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  x: 'M5 5l14 14M5 19 19 5'
};
function icon(key) {
  const shape = paths[key];
  return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
    ${shape.startsWith('<') ? shape : `<path class="filled" d="${shape}"/>`}</svg>`;
}
document.querySelectorAll('[data-icon]').forEach(el => { el.innerHTML = icon(el.dataset.icon); });

// Escape every user-provided string before inserting it into a template.
const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = value => String(value).replace(/[&<>"']/g, c => entities[c]);
const normalized = text => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
const q = $('#query'), sort = $('#sort'), modal = $('#modal'), form = $('#form');
let state = { user: null, posts: [] };
let tab = 'all', noticeTimer, pending = false;
const opened = new Set();
const drafts = new Map();

function notify(message) {
  clearTimeout(noticeTimer);
  $('#notice').textContent = message;
  $('#notice').hidden = false;
  noticeTimer = setTimeout(() => { $('#notice').hidden = true; }, 3200);
}

function savedIds() {
  try {
    const ids = JSON.parse(localStorage.getItem('devclub:saved:' + (state.user?.username ?? 'guest')));
    return new Set(Array.isArray(ids) ? ids : []);
  } catch { return new Set(); }
}

function bookmark(id) {
  const ids = savedIds();
  if (ids.has(id)) ids.delete(id); else ids.add(id);
  try {
    localStorage.setItem('devclub:saved:' + (state.user?.username ?? 'guest'), JSON.stringify([...ids]));
    notify(ids.has(id) ? 'Salvo neste navegador.' : 'Removido dos salvos.');
    renderFeed();
  } catch { notify('O navegador bloqueou o armazenamento local.'); }
}

function when(iso) {
  const minutes = Math.floor((Date.now() - Date.parse(iso)) / 60000);
  if (minutes < 1) return 'agora';
  if (minutes < 60) return 'há ' + minutes + ' min';
  if (minutes < 1440) return 'há ' + Math.floor(minutes / 60) + ' h';
  return new Date(iso).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' });
}

function avatar(author) {
  const initials = author.name.trim().split(/\s+/u).slice(0, 2).map(word => Array.from(word)[0]).join('');
  return `<span class="avatar a${(author.id + 4) % 5}" aria-hidden="true">${esc(initials.toUpperCase())}</span>`;
}
function authorLink(author, content) {
  return `<button class="person" data-query="@${esc(author.username)}" title="@${esc(author.username)}${author.example ? ' · Perfil de exemplo' : ''}">${content}</button>`;
}
function meta({ author, createdAt }) {
  return `<div class="meta">${avatar(author)}<div>${authorLink(author, '<b>' + esc(author.name) + '</b>')}<time datetime="${esc(createdAt)}" title="${new Date(createdAt).toLocaleString('pt-BR')}">${when(createdAt)}</time></div></div>`;
}
function renderAside() {
  const counts = new Map(), authors = new Map();
  for (const {tags, author} of state.posts) {
    for (const tag of new Set(tags.map(t => t.toLowerCase()))) counts.set(tag, (counts.get(tag) || 0) + 1);
    authors.set(author.id, author);
  }
  $('#topics').innerHTML = [...counts].sort((a,b) => b[1] - a[1]).slice(0,5).map(([tag,n]) =>
    `<button class="spread" data-query="#${esc(tag)}"><b>#${esc(tag)}</b><small>${n} ${n === 1 ? 'post' : 'posts'}</small></button>`
  ).join('') || '<p class="muted">Os assuntos aparecem aqui quando os posts têm tags.</p>';
  $('#people').innerHTML = [...authors.values()].slice(0,3).map(user =>
    authorLink(user, `${avatar(user)}<span><b>${esc(user.name)}</b><small>@${esc(user.username)}</small></span>`)
  ).join('') || '<p class="muted">Quem publicar aparece aqui.</p>';
  if ([...authors.values()].some(user => user.example)) {
    $('#people').insertAdjacentHTML('beforeend', '<p class="muted sample-note">Esta comunidade inclui perfis e publicações de exemplo.</p>');
  }
}
function replies(post) {
  const list = post.comments.map(comment =>
    `<div>${meta(comment)}<p class="body">${esc(comment.body)}</p></div>`
  ).join('');
  const reply = state.user ? `<form data-reply="${post.id}">
    <textarea class="field" name="body" aria-label="Comentário" placeholder="Escreva um comentário…" rows="2" maxlength="1500" required>${esc(drafts.get(post.id) || '')}</textarea>
    <button class="button accent">Comentar</button></form>` :
    '<button class="button" data-action="enter">Entrar para comentar</button>';
  return `<div class="replies">${list || '<p class="muted">Seja a primeira pessoa a comentar.</p>'}${reply}</div>`;
}
function postCard(post, saved) {
  const {id, author, type, url, title, body, tags, liked, likes, comments} = post;
  const project = type === 'project';
  const link = project && /^https?:\/\//i.test(url);
  const isOpen = opened.has(id);
  return `<article class="panel" id="post-${id}" data-id="${id}">
    <div class="spread">
      ${meta(post)}
      <div class="tools">
        ${author.id === state.user?.id ? `<button class="danger" data-action="delete" aria-label="Excluir publicação">${icon('trash')}</button>` : ''}
        <button data-action="save" aria-label="${saved ? 'Remover dos salvos' : 'Salvar publicação'}" aria-pressed="${saved}">${icon('bookmark')}</button>
      </div>
    </div>
    <div class="kind ${type}">${project ? icon('folder') + ' Projeto' : icon('chat') + ' Discussão'}</div>
    <h3>${link ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer ugc">${esc(title)} ${icon('out')}</a>` : esc(title)}</h3>
    <p class="body">${esc(body)}</p>
    ${tags.length ? `<div class="tags">${tags.map(tag => `<button data-query="#${esc(tag)}">#${esc(tag)}</button>`).join('')}</div>` : ''}
    <div class="bar">
      <button data-action="like" aria-label="Curtir, ${likes} curtidas" aria-pressed="${liked}">${icon('heart')}${likes}</button>
      <button data-action="comments" aria-label="Comentários, ${comments.length}" aria-expanded="${isOpen}">${icon('chat')}${comments.length}</button>
      <button data-action="share" aria-label="Compartilhar">${icon('share')}<span>Compartilhar</span></button>
    </div>
    ${isOpen ? replies(post) : ''}
  </article>`;
}
function renderFeed() {
  document.querySelectorAll('[data-tab]').forEach(el => el.setAttribute('aria-pressed', el.dataset.tab === tab));
  const saved = savedIds();
  const term = normalized(q.value.trim());
  const posts = state.posts.filter(p => {
    if (tab === 'saved' ? !saved.has(p.id) : tab !== 'all' && p.type !== tab) return false;
    if (term.startsWith('@')) return normalized(p.author.username) === term.slice(1);
    if (term.startsWith('#')) return p.tags.some(t => normalized(t) === term.slice(1));
    return normalized([p.title, p.body, p.author.name, p.author.username, ...p.tags].join(' ')).includes(term);
  });
  if (sort.value === 'comments') posts.sort((a,b) => b.comments.length - a.comments.length);
  if (sort.value === 'likes') posts.sort((a,b) => b.likes - a.likes);
  const empty = tab === 'saved' && !term ? 'Nenhum post salvo neste navegador para este perfil.' : 'Nenhuma publicação encontrada.';
  $('#feed').innerHTML = posts.map(p => postCard(p, saved.has(p.id))).join('') ||
    `<div class="panel empty">${empty}<button data-action="reset" class="button">${state.posts.length ? 'Ver tudo' : 'Publicar agora'}</button></div>`;
}
function render() {
  $('#account').textContent = state.user ? 'Conta' : 'Entrar';
  renderAside();
  renderFeed();
}
function filter(value = '', section = 'all') {
  tab = section;
  q.value = value;
  if (location.hash) history.replaceState(null, '', location.pathname);
  renderFeed();
  window.scrollTo(0, 0);
}
function locatePost() {
  if (!/^#post-\d+$/.test(location.hash)) return;
  const id = Number(location.hash.slice(6));
  tab = 'all';
  q.value = '';
  opened.add(id);
  renderFeed();
  const card = document.getElementById('post-' + id);
  if (card) card.scrollIntoView({block:'start'});
  else notify('Publicação indisponível.');
}

// Every successful mutation returns the current feed and session together.
async function sync(path = '/feed', data, method = 'POST') {
  if (pending) throw new Error('Aguarde a operação em andamento.');
  pending = true;
  try {
    const response = await fetch('/api' + path, data === undefined ? {} : {
      method, headers: {'Content-Type':'application/json'}, body:JSON.stringify(data)
    });
    const result = await response.json();
    if (!response.ok) {
      if (response.status === 401 && state.user) {
        modal.close();
        state.user = null;
        drafts.clear();
        state.posts.forEach(post => { post.liked = false; });
        render();
      }
      throw new Error(result.error || 'Não foi possível carregar os dados.');
    }
    if (state.user?.id !== result.user?.id) drafts.clear();
    state = result;
    render();
  } finally { pending = false; }
}

let afterLogin = null;
function needAccount(callback) {
  if (state.user) return callback();
  afterLogin = callback;
  show('login');
}

function show(mode, id) {
  const register = mode === 'register';
  const labels = {
    login: ['Entrar', 'Entrar'], register: ['Criar conta','Criar conta'],
    publish: ['Nova publicação','Publicar'], account: ['Minha conta','Sair da conta'],
    delete: ['Excluir publicação?', 'Excluir publicação']
  };
  const [heading, action] = labels[mode];
  let fields = '', footer = '';
  if (mode === 'login' || register) {
    fields = `${register ? '<label>Nome de exibição<input class="field" autocomplete="name" name="name" required minlength="2" maxlength="48"></label>' : ''}
      <label>Usuário<input class="field" name="username" autocomplete="username" required minlength="3" maxlength="24" placeholder="seu_usuario" autocapitalize="none"></label>
      <label>Senha<input class="field" name="password" type="password" autocomplete="${register ? 'new-password' : 'current-password'}" required minlength="8" maxlength="128" placeholder="Mínimo de 8 caracteres"></label>`;
    footer = `<button type="button" class="textlink" data-switch="${register ? 'login' : 'register'}">${register ? 'Já tenho conta' : 'Criar conta'}</button>`;
  } else if (mode === 'publish') {
    fields = `<label>Tipo<select name="type" class="field">
      <option value="project">Projeto</option><option value="discussion" ${tab === 'discussion' ? 'selected' : ''}>Discussão</option>
      </select></label>
      <label>Título<input class="field" name="title" minlength="3" maxlength="130" required></label>
      <label>Texto<textarea class="field" name="body" rows="5" maxlength="5000" required></textarea></label>
      <label id="link">Link do projeto (opcional)<input class="field" type="url" name="url" maxlength="512" placeholder="https://github.com/…"></label>
      <label>Tags (até 5, separadas por vírgula)<input class="field" name="tags" maxlength="130" placeholder="JavaScript, CSS"></label>`;
  } else if (mode === 'account') {
    fields = `<div class="person">${avatar(state.user)}<div><b>${esc(state.user.name)}</b><p>@${esc(state.user.username)}</p></div></div>
      <button type="button" class="textlink" data-switch="mine">Minhas publicações</button>`;
  } else {
    fields = `<p>“${esc(state.posts.find(post => post.id === id).title)}” e seus comentários serão removidos para todos. Esta ação não pode ser desfeita.</p>`;
    footer = '<button type="button" data-switch="close">Cancelar</button>';
  }
  form.dataset.mode = mode;
  form.dataset.id = id || '';
  $('#heading').textContent = heading;
  form.innerHTML = fields + `<p class="error" role="alert"></p><button class="button accent" type="submit">${action}</button>` + footer;
  if (mode === 'publish') updateLink();
  if (!modal.open) modal.showModal();
  form.querySelector('input,select,button')?.focus();
}
function updateLink() {
  $('#link').hidden = form.elements.type.value !== 'project';
  form.elements.url.disabled = $('#link').hidden;
}
form.addEventListener('change', event => { if (event.target.name === 'type') updateLink(); });
form.addEventListener('click', event => {
  const choice = event.target.closest('[data-switch]')?.dataset.switch;
  if (!choice || pending) return;
  if (choice === 'close') modal.close();
  else if (choice === 'mine') { modal.close(); filter('@' + state.user.username); }
  else show(choice);
});
$('#close').onclick = () => { if (!pending) modal.close(); };
modal.oncancel = event => { if (pending) event.preventDefault(); };
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (pending) return;
  const {mode,id} = form.dataset;
  const button = form.querySelector('[type=submit]');
  const data = Object.fromEntries(new FormData(form));
  button.disabled = true;
  try {
    if (mode === 'publish') {
      await sync('/posts', data);
      sort.value = 'new';
      filter();
      notify('Publicação no ar!');
    } else if (mode === 'delete') {
      await sync('/posts/' + id, {}, 'DELETE');
      drafts.delete(Number(id));
      opened.delete(Number(id));
      if (location.hash === '#post-' + id) history.replaceState(null, '', location.pathname);
      notify('Publicação excluída.');
    } else if (mode === 'account') {
      await sync('/logout', {});
      filter();
      notify('Você saiu da conta.');
    } else {
      await sync('/' + mode, data);
      modal.close();
      const next = afterLogin;
      afterLogin = null;
      if (next) await next();
      else notify('Olá, ' + state.user.name + '!');
      return;
    }
    modal.close();
  } catch (error) {
    if (modal.open) form.querySelector('.error').textContent = error.message;
    else notify(error.message);
  } finally { button.disabled = false; }
});

$('#account').onclick = () => { afterLogin = null; show(state.user ? 'account' : 'login'); };
$('#publish').onclick = () => needAccount(() => show('publish'));
sort.onchange = renderFeed;
q.oninput = renderFeed;
window.addEventListener('hashchange', locatePost);
document.addEventListener('keydown', event => {
  if (event.key === '/' && !modal.open && !event.ctrlKey && !event.metaKey && !event.altKey &&
    !event.target.matches('input, textarea, select')) {
    event.preventDefault();
    q.focus();
  }
});

document.addEventListener('click', async event => {
  const button = event.target.closest('button');
  if (!button || modal.open) return;
  const {query, tab:section, action} = button.dataset;
  if (query !== undefined) return filter(query);
  if (section) return filter(q.value, section);
  const id = Number(button.closest('article')?.dataset.id);
  try {
    switch (action) {
      case 'retry': await load(); break;
      case 'reset': state.posts.length ? filter() : $('#publish').click(); break;
      case 'save': bookmark(id); break;
      case 'delete': show('delete',id); break;
      case 'like':
        await needAccount(() => sync('/posts/' + id + '/like', {}));
        break;
      case 'comments':
        if (opened.has(id)) opened.delete(id); else opened.add(id);
        renderFeed();
        document.querySelector(`#post-${id} [data-action="comments"]`)?.focus({preventScroll:true});
        break;
      case 'enter': needAccount(() => $(`#post-${id} textarea`)?.focus()); break;
      case 'share': {
        const url = location.origin + '/#post-' + id;
        try { await navigator.clipboard.writeText(url); notify('Link copiado!'); }
        catch { window.prompt('Copie o link da publicação',url); }
        break;
      }
    }
  } catch (error) { notify(error.message); }
});

$('#feed').addEventListener('input', event => {
  if (event.target.name === 'body') drafts.set(Number(event.target.form.dataset.reply), event.target.value);
});
$('#feed').addEventListener('submit', async event => {
  event.preventDefault();
  if (pending) return;
  const reply = event.target;
  const id = Number(reply.dataset.reply);
  const body = reply.elements.body.value;
  reply.querySelector('button').disabled = true;
  reply.elements.body.readOnly = true;
  try {
    await sync('/posts/' + id + '/comments', { body });
    drafts.delete(id);
    renderFeed();
    notify('Comentário publicado.');
  } catch (error) {
    reply.querySelector('button').disabled = false;
    reply.elements.body.readOnly = false;
    notify(error.message);
  }
});

async function load() {
  try { await sync(); locatePost(); }
  catch {
    $('#feed').innerHTML = '<div class="panel empty">Não foi possível carregar a comunidade.<button class="button" data-action="retry">Tentar novamente</button></div>';
  }
}
load();
