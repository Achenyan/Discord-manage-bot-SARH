/** 测试版 FSfarm 用户名账户：首次创建、再次进入与 Cookie 会话刷新。 */
import { toast } from './feedback.js';
import { api } from './http.js';
import { $ } from './ui-base.js';

export function bindTestLogin() {
  const form = $('#testLoginForm');
  if (!form) return;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = $('#testUsernameInput');
    const button = $('#testLoginBtn');
    const username = String(input?.value || '').trim();
    if (Array.from(username).length < 2) {
      toast('请输入 2-20 个字符的用户名', true);
      return;
    }
    if (button) button.disabled = true;
    try {
      const result = await api('/FSfarm/api/player/test-login', { method: 'POST', body: { username } });
      toast(result.granted ? '测试账户已创建，赠送 100000 资历' : '已进入原测试账户');
      setTimeout(() => window.location.reload(), 250);
    } catch (error) {
      toast(error.message || '创建测试账户失败', true);
      if (button) button.disabled = false;
    }
  });
}
