export default async function handler(req, res) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_KEY;
  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  const ADMIN_PASS = "cloudex2026"; // Твой админ-пароль для создания ключей и управления

  const { action, username, password, email, code, plan, message, enabled, adminPass } = req.body || {};

  // Регистрация
  if (action === 'register') {
    const r = await fetch(`${url}/rest/v1/users`, {
      method: 'POST',
      headers: { ...headers, Prefer: 'return=representation' },
      body: JSON.stringify({ username, password, email })
    });
    if (!r.ok) return res.status(400).json({ error: 'Логин уже занят' });
    return res.json({ ok: true, user: (await r.json())[0] });
  }

  // Вход
  if (action === 'login') {
    const r = await fetch(`${url}/rest/v1/users?username=eq.${encodeURIComponent(username)}`, { headers });
    const user = (await r.json())[0];
    if (!user || user.password !== password) return res.status(401).json({ error: 'Неверный логин или пароль' });
    return res.json({ ok: true, user });
  }

  // Одноразовая активация ключа (1 ввод)
  if (action === 'activate_key') {
    const kRes = await fetch(`${url}/rest/v1/keys?code=eq.${encodeURIComponent(code.trim())}`, { headers });
    const keyObj = (await kRes.json())[0];
    if (!keyObj) return res.status(400).json({ error: 'Ключ не найден' });
    if (keyObj.used_by) return res.status(400).json({ error: 'Этот ключ уже был использован!' });

    const uRes = await fetch(`${url}/rest/v1/users?username=eq.${encodeURIComponent(username)}`, { headers });
    const user = (await uRes.json())[0];
    if (!user) return res.status(404).json({ error: 'Пользователь не найден' });

    const baseDate = user.expires_at && new Date(user.expires_at) > new Date() ? new Date(user.expires_at) : new Date();
    baseDate.setDate(baseDate.getDate() + keyObj.days);

    await fetch(`${url}/rest/v1/keys?id=eq.${keyObj.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ used_by: username })
    });

    await fetch(`${url}/rest/v1/users?id=eq.${user.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ expires_at: baseDate.toISOString() })
    });

    const isLifetime = keyObj.days >= 30000;
    return res.json({ ok: true, expires_at: baseDate.toISOString(), lifetime: isLifetime, days: keyObj.days });
  }

  // Чат
  if (action === 'chat_send') {
    await fetch(`${url}/rest/v1/chat`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ username, message: message.slice(0, 500) })
    });
    return res.json({ ok: true });
  }
  if (action === 'chat_get') {
    const cRes = await fetch(`${url}/rest/v1/chat?order=created_at.desc&limit=50`, { headers });
    return res.json({ messages: (await cRes.json()).reverse() });
  }

  // Админка: генерация ключа строго на 7, 30, 50 дней или Навсегда
  if (action === 'admin_create_key') {
    if (adminPass !== ADMIN_PASS) return res.status(403).json({ error: 'Неверный админ-пароль' });
    const plans = { '7': 7, '30': 30, '50': 50, 'lifetime': 36500 };
    const selectedDays = plans[String(plan)];
    if (!selectedDays) return res.status(400).json({ error: 'Выбери тариф: 7, 30, 50 или lifetime' });

    const prefix = plan === 'lifetime' ? 'CLOUDEX-LT-' : `CLOUDEX-${plan}D-`;
    const newCode = prefix + Math.random().toString(36).substring(2, 10).toUpperCase();

    await fetch(`${url}/rest/v1/keys`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ code: newCode, days: selectedDays })
    });
    return res.json({ ok: true, code: newCode, plan });
  }

  // Админка: вкл/выкл лоудер
  if (action === 'admin_toggle_loader') {
    if (adminPass !== ADMIN_PASS) return res.status(403).json({ error: 'Неверный админ-пароль' });
    await fetch(`${url}/rest/v1/settings?id=eq.1`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ loader_enabled: Boolean(enabled) })
    });
    return res.json({ ok: true });
  }

  return res.status(400).json({ error: 'Unknown action' });
}
