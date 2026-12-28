export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_KEY;
  if (!url || !key) return res.status(500).json({ error: 'В Vercel не подтянулись ключи SUPABASE' });

  const headers = { apikey: key, 'Content-Type': 'application/json' };
  const DEV_TOKEN = 'cx_dev_token_2026';
  const ADMIN_HASH = '076e45e26a3333f66eac044ed7e38b2b2a566e8ca67367223f568600d487741e';

  const route = req.url.split('?')[0].replace(/^\/api/, '');
  const body = req.body || {};
  const isAuth = req.headers.authorization === `Bearer ${DEV_TOKEN}`;

  try {
    if (route === '/dev/login' && req.method === 'POST') {
      const crypto = await import('crypto');
      const h = crypto.createHash('sha256').update('cloudex:' + (body.password || '')).digest('hex');
      if (String(body.login).toLowerCase() !== 'admin' || h !== ADMIN_HASH) {
        return res.status(401).json({ error: 'Неверный пароль разработчика' });
      }
      return res.json({ token: DEV_TOKEN });
    }

    if (route === '/auth/register' && req.method === 'POST') {
      const { name, email, hash } = body;
      const r = await fetch(`${url}/rest/v1/users`, {
        method: 'POST',
        headers: { ...headers, Prefer: 'return=representation' },
        body: JSON.stringify({ username: name, password: hash, email })
      });
      const data = await r.json();
      if (!r.ok) return res.status(400).json({ error: data.message || 'Этот логин уже занят' });
      return res.json({ ok: true, user: data[0] });
    }

    if (route === '/auth/login' && req.method === 'POST') {
      const { name, hash } = body;
      const r = await fetch(`${url}/rest/v1/users?username=ilike.${encodeURIComponent(name)}`, { headers });
      const data = await r.json();
      const user = Array.isArray(data) ? data[0] : null;
      if (!user || user.password !== hash) return res.status(401).json({ error: 'Неверный логин или пароль' });
      return res.json({ ok: true, user });
    }

    if (route === '/keys/activate' && req.method === 'POST') {
      const code = String(body.key || '').trim().toUpperCase();
      const login = String(body.login || '').trim();
      const kRes = await fetch(`${url}/rest/v1/keys?code=eq.${encodeURIComponent(code)}`, { headers });
      const kData = await kRes.json();
      const keyObj = Array.isArray(kData) ? kData[0] : null;
      if (!keyObj) return res.status(400).json({ error: 'Ключ не найден' });
      if (keyObj.used_by) return res.status(400).json({ error: 'Этот ключ уже был использован!' });

      const uRes = await fetch(`${url}/rest/v1/users?username=ilike.${encodeURIComponent(login)}`, { headers });
      const uData = await uRes.json();
      let user = Array.isArray(uData) ? uData[0] : null;
      if (!user) {
        const passHash = login.toLowerCase() === 'admin' ? ADMIN_HASH : '';
        const cr = await fetch(`${url}/rest/v1/users`, {
          method: 'POST',
          headers: { ...headers, Prefer: 'return=representation' },
          body: JSON.stringify({ username: login, password: passHash })
        });
        user = (await cr.json())[0];
      }

      const baseDate = user.expires_at && new Date(user.expires_at) > new Date() ? new Date(user.expires_at) : new Date();
      baseDate.setDate(baseDate.getDate() + keyObj.days);

      await fetch(`${url}/rest/v1/keys?id=eq.${keyObj.id}`, {
        method: 'PATCH', headers, body: JSON.stringify({ used_by: user.username })
      });
      await fetch(`${url}/rest/v1/users?id=eq.${user.id}`, {
        method: 'PATCH', headers, body: JSON.stringify({ expires_at: baseDate.toISOString() })
      });

      const isLifetime = keyObj.days >= 30000;
      return res.json({ ok: true, until: isLifetime ? null : baseDate.getTime() });
    }

    if (route === '/keys/create' && req.method === 'POST') {
      if (!isAuth) return res.status(401).json({ error: 'Требуется авторизация' });
      const daysVal = body.days == null ? 36500 : Number(body.days);
      const count = Math.min(Math.max(Number(body.count) || 1, 1), 20);
      const created = [];
      for (let i = 0; i < count; i++) {
        const part = () => Math.random().toString(36).substring(2, 6).toUpperCase();
        const code = `CLDX-${part()}-${part()}-${part()}-${part()}`;
        const r = await fetch(`${url}/rest/v1/keys`, {
          method: 'POST', headers, body: JSON.stringify({ code, days: daysVal })
        });
        if (!r.ok) {
          const errData = await r.json().catch(() => ({}));
          return res.status(500).json({ error: errData.message || 'Ошибка записи ключа в базу' });
        }
        created.push({ key: code, plan: body.plan, days: body.days, created: Date.now(), used: false });
      }
      return res.json({ keys: created });
    }
    if (route === '/keys/list') {
      if (!isAuth) return res.status(401).json({ error: 'Требуется авторизация' });
      const r = await fetch(`${url}/rest/v1/keys?order=created_at.desc`, { headers });
      const rows = await r.json();
      if (!Array.isArray(rows)) return res.status(500).json({ error: rows.message || JSON.stringify(rows) });
      const keys = rows.map(k => ({
        key: k.code,
        days: k.days >= 30000 ? null : k.days,
        plan: k.days >= 30000 ? 'Навсегда' : `${k.days} дней`,
        created: new Date(k.created_at).getTime(),
        used: !!k.used_by,
        usedBy: k.used_by || null,
        usedAt: k.used_by ? new Date(k.created_at).getTime() : null
      }));
      return res.json({ keys });
    }

    if (route === '/keys/delete' && req.method === 'POST') {
      if (!isAuth) return res.status(401).json({ error: 'Требуется авторизация' });
      await fetch(`${url}/rest/v1/keys?code=eq.${encodeURIComponent(body.key)}`, { method: 'DELETE', headers });
      return res.json({ ok: true });
    }

       if (route === '/loader/status') {
      const r = await fetch(`${url}/rest/v1/settings?id=eq.1`, { headers });
      const data = await r.json();
      const s = Array.isArray(data) ? (data[0] || {}) : {};
      return res.json({
        maintenance: !!s.maintenance,
        message: s.maintenance_message || 'Ой, тех. работы',
        free_status: s.free_status || 'active',
        paid_status: s.paid_status || 'active',
        loader_version: s.loader_version || '1.0',
        loader_url: s.loader_url || ''
      });
    }

    if (route === '/loader/config' && req.method === 'POST') {
      if (!isAuth) return res.status(401).json({ error: 'Требуется авторизация' });
      const r = await fetch(`${url}/rest/v1/settings?on_conflict=id`, {
        method: 'POST',
        headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=representation' },
        body: JSON.stringify({
          id: 1,
          maintenance: !!body.maintenance,
          maintenance_message: body.maintenance_message || 'Ой, тех. работы',
          free_status: body.free_status || 'active',
          paid_status: body.paid_status || 'active',
          loader_version: body.loader_version || '1.0',
          loader_url: body.loader_url || ''
        })
      });
      if (!r.ok) {
        const err = await r.json().catch(() => ({}));
        return res.status(500).json({ error: err.message || 'Ошибка сохранения настроек' });
      }
      return res.json({ ok: true });
    }

    if (route === '/loader/users') {
      const r = await fetch(`${url}/rest/v1/users?order=created_at.desc`, { headers });
      const rows = await r.json();
      if (!Array.isArray(rows)) return res.json([]);
      return res.json(rows.map(u => {
        const exp = u.expires_at ? new Date(u.expires_at).getTime() : 0;
        const paid = exp > Date.now();
        return { login: u.username, hwid: u.hwid || null, paid, paid_until: paid && exp - Date.now() < 864e5 * 10000 ? exp : null };
      }));
    }

    if (route === '/loader/reset-hwid' && req.method === 'POST') {
      if (!isAuth) return res.status(401).json({ error: 'Требуется авторизация' });
      await fetch(`${url}/rest/v1/users?username=ilike.${encodeURIComponent(body.login || '')}`, {
        method: 'PATCH', headers, body: JSON.stringify({ hwid: null })
      });
      return res.json({ ok: true });
    }

    if (route === '/loader/auth' && req.method === 'POST') {
      const { username, password, hwid, type } = body;
      const setRes = await fetch(`${url}/rest/v1/settings?id=eq.1`, { headers });
      const setData = await setRes.json();
      const s = Array.isArray(setData) ? (setData[0] || {}) : {};

      if (s.maintenance) return res.status(403).send('LOADER_DISABLED');
      const isFree = type === 'free';
      const clientStatus = isFree ? (s.free_status || 'active') : (s.paid_status || 'active');
      if (clientStatus === 'delete') return res.status(403).send('CLIENT_DELETE');
      if (clientStatus === 'disabled') return res.status(403).send('CLIENT_DISABLED');

      const uRes = await fetch(`${url}/rest/v1/users?username=ilike.${encodeURIComponent(username || '')}`, { headers });
      const uData = await uRes.json();
      const user = Array.isArray(uData) ? uData[0] : null;
      const crypto = await import('crypto');
      const h = crypto.createHash('sha256').update('cloudex:' + (password || '')).digest('hex');

      if (!user || user.password !== h) return res.status(401).send('INVALID_LOGIN');
      if (!isFree && (!user.expires_at || new Date(user.expires_at) <= new Date())) return res.status(403).send('NO_SUBSCRIPTION');

      if (!user.hwid && hwid) {
        await fetch(`${url}/rest/v1/users?id=eq.${user.id}`, { method: 'PATCH', headers, body: JSON.stringify({ hwid }) });
      } else if (user.hwid && hwid && user.hwid !== hwid) {
        return res.status(403).send('HWID_MISMATCH');
      }

      if (isFree) return res.status(200).send('SUCCESS|FREE');
      const secLeft = Math.max(0, Math.floor((new Date(user.expires_at) - new Date()) / 1000));
      return res.status(200).send(`SUCCESS|${secLeft > 864000000 ? 'LIFETIME' : secLeft}`);
    }

    if (route === '/chat/get') {
      const r = await fetch(`${url}/rest/v1/chat?order=created_at.desc&limit=60`, { headers });
      const rows = await r.json();
      if (!Array.isArray(rows)) return res.json({ messages: [] });
      return res.json({ messages: rows.reverse().map(m => ({ login: m.username, text: m.message, t: new Date(m.created_at).getTime() })) });
    }

    if (route === '/chat/send' && req.method === 'POST') {
      await fetch(`${url}/rest/v1/chat`, { method: 'POST', headers, body: JSON.stringify({ username: body.login, message: String(body.text || '').slice(0, 500) }) });
      return res.json({ ok: true });
    }

    if (route === '/chat/clear' && req.method === 'POST') {
      await fetch(`${url}/rest/v1/chat?id=not.is.null`, { method: 'DELETE', headers });
      return res.json({ ok: true });
    }
    if (route === '/friends/search') {
      const q = String(req.query?.username || req.url.split('username=')[1] || '').replace(/^@/, '').trim();
      if (!q) return res.json({ user: null });
      const r = await fetch(`${url}/rest/v1/users?username=ilike.${encodeURIComponent(decodeURIComponent(q))}&select=username,expires_at`, { headers });
      const data = await r.json();
      const u = Array.isArray(data) ? data[0] : null;
      if (!u) return res.json({ user: null });
      const paid = u.expires_at && new Date(u.expires_at) > new Date();
      return res.json({ user: { login: u.username, paid: !!paid } });
    }

      if (route === '/friends/list') {
      const uObj = new URL(req.url, 'http://localhost');
      const login = (uObj.searchParams.get('login') || '').trim();
      if (!login) return res.json({ friends: [], incoming: [], outgoing: [] });
      const r = await fetch(`${url}/rest/v1/friends?or=(sender.ilike.${encodeURIComponent(login)},receiver.ilike.${encodeURIComponent(login)})&order=created_at.desc`, { headers });
      const rows = await r.json();
      if (!Array.isArray(rows)) return res.json({ friends: [], incoming: [], outgoing: [] });
      const low = login.toLowerCase();
      const friends = [], incoming = [], outgoing = [];
      rows.forEach(f => {
        const isSender = f.sender.toLowerCase() === low;
        const other = isSender ? f.receiver : f.sender;
        if (f.status === 'accepted') friends.push({ id: f.id, login: other });
        else if (isSender) outgoing.push({ id: f.id, login: other });
        else incoming.push({ id: f.id, login: other });
      });
      return res.json({ friends, incoming, outgoing });
    }

   if (route === '/friends/request' && req.method === 'POST') {
  const sender = String(body.sender || '').trim();
  const receiver = String(body.receiver || '').replace(/^@/, '').trim();
  
  if (!sender || !receiver || sender.toLowerCase() === receiver.toLowerCase()) {
    return res.status(400).json({ error: 'Некорректный ник' });
  }

  const orFilter = encodeURIComponent(
    `and(sender.ilike.${sender},receiver.ilike.${receiver}),and(sender.ilike.${receiver},receiver.ilike.${sender})`
  );
  const chk = await fetch(`${url}/rest/v1/friends?or=(${orFilter})`, { headers });
  const ex = await chk.json();

  if (Array.isArray(ex) && ex.length) {
    return res.status(400).json({ error: 'Заявка уже существует или вы уже друзья' });
  }

  const ins = await fetch(`${url}/rest/v1/friends`, {
    method: 'POST',
    headers: {
      ...headers,
      'Content-Type': 'application/json',
      'Prefer': 'return=representation'
    },
    body: JSON.stringify({
      sender: sender,
      receiver: receiver,
      status: 'pending'
    })
  });

  if (!ins.ok) {
    const errText = await ins.text();
    console.error('Supabase insert error:', errText);
    return res.status(500).json({ error: `Ошибка базы: ${errText}` });
  }

  return res.json({ ok: true });
}

  if (route === '/friends/action' && req.method === 'POST') {
      const id = Number(body.id);
      if (body.action === 'accept') {
        await fetch(`${url}/rest/v1/friends?id=eq.${id}`, { method: 'PATCH', headers, body: JSON.stringify({ status: 'accepted' }) });
      } else {
        await fetch(`${url}/rest/v1/friends?id=eq.${id}`, { method: 'DELETE', headers });
      }
      return res.json({ ok: true });
    }

    return res.json({ ok: true });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
}
