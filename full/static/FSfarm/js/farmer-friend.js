/** FS农场网页 · 农民之友目录与章节弹窗（内容由后端统一生成）。 */
import { toast } from './feedback.js';
import { api } from './http.js';
import { $ } from './ui-base.js';

let bookPromise = null;
let currentChapter = null;

function button(label, className, disabled, onClick) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = className;
  el.textContent = label;
  el.disabled = !!disabled;
  if (onClick) el.addEventListener('click', onClick);
  return el;
}

function showDirectory(book) {
  currentChapter = null;
  $('#farmerFriendTitle').textContent = `${book.title}目录`;
  const body = $('#farmerFriendBody');
  body.replaceChildren();
  const list = document.createElement('div');
  list.className = 'farmer-friend-directory';
  book.chapters.forEach((chapter, index) => {
    list.appendChild(button(
      `${chapter.ordinal} · ${chapter.title}`,
      'farmer-friend-chapter-link',
      false,
      () => showChapter(book, index),
    ));
  });
  body.appendChild(list);
  $('#farmerFriendActions').replaceChildren();
}

function showChapter(book, index) {
  const chapter = book.chapters[index];
  if (!chapter) return;
  currentChapter = index;
  $('#farmerFriendTitle').textContent = `${book.title}${chapter.ordinal}`;
  const body = $('#farmerFriendBody');
  body.replaceChildren();
  const content = document.createElement('div');
  content.className = 'farmer-friend-content';
  content.textContent = chapter.content;
  body.appendChild(content);
  body.scrollTop = 0;
  const actions = $('#farmerFriendActions');
  actions.replaceChildren(
    button('上一章', 'btn btn-ghost', index <= 0, () => showChapter(book, index - 1)),
    button('下一章', 'btn btn-primary', index >= book.chapters.length - 1, () => showChapter(book, index + 1)),
  );
}

async function openBook() {
  const modal = $('#farmerFriendModal');
  modal.hidden = false;
  $('#farmerFriendTitle').textContent = '《农民之友 · 种地从入门到入土》目录';
  const body = $('#farmerFriendBody');
  body.textContent = '正在加载……';
  $('#farmerFriendActions').replaceChildren();
  try {
    bookPromise ||= api('/FSfarm/api/farmer-friend');
    const book = await bookPromise.catch((error) => { bookPromise = null; throw error; });
    if (currentChapter !== null) showChapter(book, currentChapter);
    else showDirectory(book);
  } catch (error) {
    body.textContent = error.message || '农民之友加载失败，请稍后重试';
    toast(body.textContent, true);
  }
}

function closeBook() {
  $('#farmerFriendModal').hidden = true;
}

export function bindFarmerFriend() {
  const trigger = $('#farmerFriendBtn');
  if (!trigger) return;
  trigger.addEventListener('click', openBook);
  $('#farmerFriendClose')?.addEventListener('click', closeBook);
  $('#farmerFriendModal')?.addEventListener('click', (event) => {
    if (event.target?.id === 'farmerFriendModal') closeBook();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !$('#farmerFriendModal').hidden) closeBook();
  });
}
