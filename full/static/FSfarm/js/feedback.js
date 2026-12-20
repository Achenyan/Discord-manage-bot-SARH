/** FS农场网页 · 提示条、确认弹窗与输入弹窗。 */
import { t } from './display.js';
import { $, esc } from './ui-base.js';
export let toastTimer = null;
export let modalResolver = null;

export function toast(message, isError = false) {
  const el = $('#toast');
  el.textContent = String(message || '');
  el.hidden = false;
  el.classList.toggle('is-error', !!isError);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 4200);
}

export function openModal({ title, text, input = false, placeholder = '', confirmText = t('common.confirm'), cancelText = t('common.cancel'), titleClass = '', maxChars = 0, choices = null, hideCancel = false }) {
  return new Promise((resolve) => {
    modalResolver = resolve;
    const titleEl = $('#modalTitle');
    titleEl.textContent = title;
    titleEl.className = titleClass || '';
    $('#modalText').textContent = text;
    const inputWrap = $('#modalInputWrap');
    const inputEl = $('#modalInput');
    const selectEl = $('#modalSelect');
    const hasChoices = Array.isArray(choices) && choices.length > 0;
    inputWrap.hidden = !(input || hasChoices);
    inputEl.hidden = hasChoices;
    inputEl.value = '';
    inputEl.placeholder = placeholder;
    inputEl.removeAttribute('maxlength');
    inputEl.classList.toggle('message-input', maxChars > 0 && !hasChoices);
    inputEl.oninput = maxChars > 0 && !hasChoices ? () => {
      const chars = Array.from(inputEl.value);
      if (chars.length > maxChars) inputEl.value = chars.slice(0, maxChars).join('');
    } : null;
    if (selectEl) {
      selectEl.hidden = !hasChoices;
      selectEl.disabled = !hasChoices;
      if (hasChoices) {
        selectEl.innerHTML = choices.map((c) => `<option value="${esc(c.value)}">${esc(c.label)}</option>`).join('');
        selectEl.value = String(choices[0].value);
      } else {
        selectEl.innerHTML = '';
      }
    }
    $('#modalConfirmBtn').textContent = confirmText;
    $('#modalCancelBtn').textContent = cancelText;
    $('#modalCancelBtn').hidden = !!hideCancel;
    $('#modalBackdrop').hidden = false;
    if (input || hasChoices) {
      setTimeout(() => {
        if (hasChoices && selectEl) selectEl.focus();
        else inputEl.focus();
      }, 20);
    }
  });
}
export function closeModal(value) {
  $('#modalBackdrop').hidden = true;
  if (modalResolver) { const r = modalResolver; modalResolver = null; r(value); }
}
export function askConfirm(title, text, confirmText = t('common.confirm')) {
  return openModal({ title, text, confirmText }).then((v) => v === true);
}

export function inputWrapVisible() { return !$('#modalInputWrap').hidden; }
export function modalCurrentValue() {
  const selectEl = $('#modalSelect');
  if (selectEl && !selectEl.hidden) return selectEl.value;
  return $('#modalInput').value;
}
