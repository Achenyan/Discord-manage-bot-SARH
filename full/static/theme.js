/* 主题切换（后台与游客页共用）
 *
 * - 默认跟随系统：系统深色 → 深色，系统浅色 → 浅色
 * - 手动点按钮后记住选择（localStorage），之后不再跟随系统
 * - 在 <head> 里同步执行，赶在首次绘制前写好 data-theme，避免闪烁
 *
 * 页面 CSS 用 :root[data-theme="dark"] 切换调色板；:root 上声明了
 * color-scheme，浏览器因此不会再用「自动深色」把整页强制反色。
 */
(function () {
  'use strict';

  var KEY = 'discord-manage-theme';
  var root = document.documentElement;
  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function stored() {
    try {
      var v = localStorage.getItem(KEY);
      return v === 'light' || v === 'dark' ? v : null;
    } catch (e) {
      return null; // 隐私模式等场景下 localStorage 不可用
    }
  }

  function system() {
    return mq && mq.matches ? 'dark' : 'light';
  }

  function current() {
    return stored() || system();
  }

  function apply(theme) {
    root.setAttribute('data-theme', theme);
  }

  function syncButtons() {
    var theme = current();
    var buttons = document.querySelectorAll('[data-theme-toggle]');
    for (var i = 0; i < buttons.length; i++) {
      var btn = buttons[i];
      var isDark = theme === 'dark';
      btn.setAttribute('aria-pressed', isDark ? 'true' : 'false');
      btn.textContent = isDark ? '浅色模式' : '深色模式';
      btn.title = isDark ? '当前深色，点击切换到浅色' : '当前浅色，点击切换到深色';
    }
  }

  function toggle() {
    var next = current() === 'dark' ? 'light' : 'dark';
    try {
      localStorage.setItem(KEY, next);
    } catch (e) { /* 存不了就只在本次会话内生效 */ }
    apply(next);
    syncButtons();
  }

  // 首次绘制前先定好主题
  apply(current());

  // 事件委托：按钮可能被页面脚本重绘，绑在 document 上最稳
  document.addEventListener('click', function (e) {
    var target = e.target && e.target.closest ? e.target.closest('[data-theme-toggle]') : null;
    if (!target) return;
    e.preventDefault();
    toggle();
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', syncButtons);
  } else {
    syncButtons();
  }

  // 没手动选过时，跟随系统实时切换
  if (mq) {
    var onChange = function () {
      if (stored()) return;
      apply(system());
      syncButtons();
    };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }

  window.__theme = { current: current, toggle: toggle };
})();
