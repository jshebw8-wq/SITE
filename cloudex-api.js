window.addEventListener('DOMContentLoaded', () => {
  const apiPost = async (path, body) => {
    const r = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Ошибка сервера');
    return j;
  };

  // 1. Вход и регистрация через Supabase
  const subBtn = document.getElementById('submitBtn');
  if (subBtn) {
    const origClick = subBtn.onclick;
    subBtn.onclick = async () => {
      const name = document.getElementById('fUser').value.trim();
      const pass = document.getElementById('fPass').value;
      const mail = document.getElementById('fMail').value.trim();
      const isReg = !document.getElementById('emailBox').hidden;
      if (name.toLowerCase() === 'admin') return origClick && origClick();
      try {
        const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('cloudex:' + pass));
        const hPass = [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
        if (isReg) await apiPost('/api/auth/register', { name, email: mail.toLowerCase(), hash: hPass });
        else await apiPost('/api/auth/login', { name, hash: hPass });
        origClick && origClick();
      } catch (e) { document.getElementById('err').textContent = e.message; }
    };
  }

  // 2. Одноразовая активация ключа в профиле
  const actBtn = document.getElementById('actBtn');
  if (actBtn) {
    actBtn.onclick = async () => {
      const v = document.getElementById('actKey').value.trim().toUpperCase();
      const m = document.getElementById('actMsg');
      const login = document.getElementById('hiName').textContent.trim();
      if (!v) return;
      actBtn.disabled = true;
      try {
        const res = await apiPost('/api/keys/activate', { key: v, login });
        m.textContent = '✓ Ключ активирован!'; m.className = 'chk ok';
        document.getElementById('pSub').textContent = 'Активна';
        document.getElementById('pSub').className = 'st ok';
        document.getElementById('pUntil').textContent = res.until ? 'До: ' + new Date(res.until).toLocaleDateString('ru') : 'Навсегда';
        document.getElementById('actKey').value = '';
      } catch (e) { m.textContent = '✗ ' + e.message; m.className = 'chk bad'; }
      finally { actBtn.disabled = false; }
    };
  }

  // 3. Общий чат между всеми игроками
  const chatSend = document.getElementById('chatSend'), msgsBox = document.getElementById('msgs');
  if (chatSend && msgsBox) {
    const loadMsgs = async () => {
      try {
        const { messages } = await (await fetch('/api/chat/get')).json();
        msgsBox.innerHTML = messages.map(x => `<div class="msg"><b>${x.login}</b><small>${new Date(x.t).toLocaleTimeString('ru',{hour:'2-digit',minute:'2-digit'})}</small><p>${x.text}</p></div>`).join('');
        msgsBox.scrollTop = msgsBox.scrollHeight;
      } catch {}
    };
    setInterval(() => { if (document.getElementById('chatOverlay').classList.contains('open')) loadMsgs(); }, 3000);
    document.getElementById('chatBtn').addEventListener('click', loadMsgs);
    chatSend.onclick = async () => {
      const inp = document.getElementById('chatText'), text = inp.value.trim();
      const login = document.getElementById('userBox').textContent.replace(/OWNER|MEDIA/g, '').trim();
      if (!text || !login) return;
      inp.value = '';
      await apiPost('/api/chat/send', { login, text });
      loadMsgs();
    };
  }
});
