export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,x-admin-secret');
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
        // Защита всех админских маршрутов от вызова через консоль (F12)
    const adminRoutes = [
      '/promo/create', '/promo/delete',
      '/media/add', '/media/pay',
      '/keys/generate', '/keys/delete',
      '/admin/', '/loader/update'
    ];
    if (adminRoutes.some(p => route.startsWith(p))) {
      const secret = process.env.ADMIN_SECRET;
      const clientSecret = req.headers['x-admin-secret'] || body.admin_secret || '';
      if (!isAuth && (!secret || clientSecret !== secret)) {
        return res.status(403).json({ error: 'Доступ запрещён: войдите в панель разработчика' });
      }
    }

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
      const [r, ur] = await Promise.all([
        fetch(`${url}/rest/v1/chat?order=created_at.desc&limit=60`, { headers }),
        fetch(`${url}/rest/v1/users?select=username,avatar,role,expires_at`, { headers })
      ]);
      const rows = await r.json();
      const usrs = await ur.json();
      if (!Array.isArray(rows)) return res.json({ messages: [] });

      const map = {};
      if (Array.isArray(usrs)) {
        usrs.forEach(u => {
          const paid = u.expires_at && new Date(u.expires_at) > new Date();
          let tag = u.role && u.role !== 'USER' ? u.role : (paid ? 'PAID' : 'FREE');
          if (String(u.username || '').toLowerCase() === 'admin') tag = 'OWNER';
          map[String(u.username || '').toLowerCase()] = { avatar: u.avatar || '', role: tag };
        });
      }

      return res.json({
        messages: rows.reverse().map(m => {
          const info = map[String(m.username || '').toLowerCase()] || { avatar: '', role: 'FREE' };
          return {
            login: m.username,
            text: m.message,
            t: new Date(m.created_at).getTime(),
            avatar: info.avatar,
            role: info.role
          };
        })
      });
    }

      if (route === '/chat/send' && req.method === 'POST') {
      await fetch(`${url}/rest/v1/chat`, { method: 'POST', headers, body: JSON.stringify({ username: body.login, message: String(body.text || '').slice(0, 500) }) });
      return res.json({ ok: true });
    }

       if (route === '/chat/clear' && req.method === 'POST') {
      const del = await fetch(`${url}/rest/v1/chat?id=not.is.null`, {
        method: 'DELETE',
        headers: {
          ...headers,
          'Authorization': `Bearer ${key}`
        }
      });
      if (!del.ok) {
        const errText = await del.text();
        return res.status(500).json({ error: `Ошибка базы: ${errText}` });
      }
      return res.json({ ok: true });
    }
     
      if (route === '/chat/get') {
      const r = await fetch(`${url}/rest/v1/chat?order=created_at.desc&limit=60`, { headers });
      const rows = await r.json();
      if (!Array.isArray(rows)) return res.json({ messages: [] });

      const map = {};
      try {
        const ur = await fetch(`${url}/rest/v1/users?select=username,avatar,role`, { headers });
        const usrs = await ur.json();
        if (Array.isArray(usrs)) {
          usrs.forEach(u => {
            const rRaw = String(u.role || '').toUpperCase();
            let tag = 'ИГРОК';
            if (String(u.username || '').toLowerCase() === 'admin' || rRaw === 'OWNER') tag = 'OWNER';
            else if (rRaw === 'ADMIN') tag = 'ADMIN';
            else if (rRaw === 'MEDIA') tag = 'MEDIA';
            map[String(u.username || '').toLowerCase()] = { avatar: u.avatar || '', role: tag };
          });
        }
      } catch (_) {}

      return res.json({
        messages: rows.reverse().map(m => {
          const info = map[String(m.username || '').toLowerCase()] || { avatar: '', role: 'ИГРОК' };
          return {
            login: m.username,
            text: m.message,
            t: new Date(m.created_at).getTime(),
            avatar: info.avatar,
            role: info.role
          };
        })
      });
    }
        if (route === '/promo/list') {
      const r = await fetch(`${url}/rest/v1/promocodes?order=created_at.desc`, { headers });
      const rows = await r.json();
      return res.json({ promos: Array.isArray(rows) ? rows : [] });
    }

    if (route === '/promo/create' && req.method === 'POST') {
      const code = String(body.code || '').trim().toUpperCase();
      const type = body.type === 'sub' ? 'sub' : 'discount';
      if (!code) return res.status(400).json({ error: 'Введи промокод' });
      const payload = {
        code,
        type,
        youtuber: type === 'discount' ? String(body.youtuber || '').trim() : '',
        discount_percent: type === 'discount' ? Math.min(99, Math.max(1, Number(body.discount_percent) || 10)) : 0,
        sub_days: type === 'sub' ? (body.sub_days === null ? 36500 : Math.max(1, Number(body.sub_days) || 1)) : 0,
        max_uses: type === 'sub' ? Math.max(1, Number(body.max_uses) || 1) : 0
      };
      const ins = await fetch(`${url}/rest/v1/promocodes`, { method: 'POST', headers: { ...headers, Prefer: 'return=representation' }, body: JSON.stringify(payload) });
     if (!ins.ok) {
  const errTxt = await ins.text();
  return res.status(400).json({ error: errTxt.includes('duplicate') ? 'Такой промокод уже существует' : 'Ошибка базы: ' + errTxt });
}
      return res.json({ ok: true });
    }

    if (route === '/promo/delete' && req.method === 'POST') {
      await fetch(`${url}/rest/v1/promocodes?id=eq.${Number(body.id)}`, { method: 'DELETE', headers });
      return res.json({ ok: true });
    }

    if (route === '/promo/apply' && req.method === 'POST') {
      const code = String(body.code || '').trim().toUpperCase();
      const login = String(body.login || '').trim();
      if (!code) return res.status(400).json({ error: 'Введи промокод' });

      const r = await fetch(`${url}/rest/v1/promocodes?code=eq.${encodeURIComponent(code)}`, { headers });
      const rows = await r.json();
      const p = Array.isArray(rows) ? rows[0] : null;
      if (!p) return res.status(404).json({ error: 'Промокод не найден' });

      if (p.type === 'discount') {
        await fetch(`${url}/rest/v1/promocodes?id=eq.${p.id}`, { method: 'PATCH', headers, body: JSON.stringify({ used_count: (p.used_count || 0) + 1 }) });
        return res.json({ ok: true, type: 'discount', discount_percent: p.discount_percent, youtuber: p.youtuber, code: p.code });
      }

      if (!login) return res.status(401).json({ error: 'Войди в аккаунт для активации подписки' });
      const usedBy = Array.isArray(p.used_by) ? p.used_by : [];
      if (usedBy.some(u => u.toLowerCase() === login.toLowerCase())) return res.status(400).json({ error: 'Ты уже активировал этот промокод' });
      if (p.max_uses > 0 && usedBy.length >= p.max_uses) return res.status(400).json({ error: 'Лимит активаций исчерпан' });

      const ur = await fetch(`${url}/rest/v1/users?username=ilike.${encodeURIComponent(login)}`, { headers });
      const uRows = await ur.json();
      const user = Array.isArray(uRows) ? uRows[0] : null;
      if (!user) return res.status(404).json({ error: 'Пользователь не найден' });

      const now = Date.now();
      const curExp = user.expires_at ? new Date(user.expires_at).getTime() : 0;
      const base = curExp > now ? curExp : now;
      const newExp = new Date(base + p.sub_days * 86400000).toISOString();

      await Promise.all([
        fetch(`${url}/rest/v1/users?username=ilike.${encodeURIComponent(login)}`, { method: 'PATCH', headers, body: JSON.stringify({ expires_at: newExp }) }),
        fetch(`${url}/rest/v1/promocodes?id=eq.${p.id}`, { method: 'PATCH', headers, body: JSON.stringify({ used_count: usedBy.length + 1, used_by: [...usedBy, login] }) })
      ]);
      return res.json({ ok: true, type: 'sub', sub_days: p.sub_days, expires_at: newExp });
    }
    if (route === '/user/stats/update' && req.method === 'POST') {
      const login = String(body.login || '').trim();
      const sessionSec = Math.max(0, Math.floor(Number(body.session_seconds) || 0));
      if (!login) return res.status(400).json({ error: 'Нет логина' });

      const r = await fetch(`${url}/rest/v1/users?username=ilike.${encodeURIComponent(login)}&select=total_play_seconds`, { headers });
      const rows = await r.json();
      const u = Array.isArray(rows) ? rows[0] : null;
      if (!u) return res.status(404).json({ error: 'Игрок не найден' });

      const newTotal = (Number(u.total_play_seconds) || 0) + sessionSec;
      const patch = { last_login: new Date().toISOString() };
      if (sessionSec > 0) {
        patch.total_play_seconds = newTotal;
        patch.last_session_seconds = sessionSec;
      }
      await fetch(`${url}/rest/v1/users?username=ilike.${encodeURIComponent(login)}`, { method: 'PATCH', headers, body: JSON.stringify(patch) });
      return res.json({ ok: true, total_play_seconds: newTotal, last_session_seconds: sessionSec });
    }

    if (route === '/user/stats') {
      const uObj = new URL(req.url, 'http://localhost');
      const login = (uObj.searchParams.get('login') || '').trim();
      if (!login) return res.json({ total_play_seconds: 0, last_session_seconds: 0, last_login: null });
      const r = await fetch(`${url}/rest/v1/users?username=ilike.${encodeURIComponent(login)}&select=total_play_seconds,last_session_seconds,last_login`, { headers });
      const rows = await r.json();
      const u = Array.isArray(rows) ? rows[0] : {};
      return res.json({
        total_play_seconds: Number(u.total_play_seconds) || 0,
        last_session_seconds: Number(u.last_session_seconds) || 0,
        last_login: u.last_login || null
      });
    }
    if (route === '/media/list') {
      const r = await fetch(`${url}/rest/v1/users?role=eq.MEDIA&select=username,expires_at,total_play_seconds&order=username.asc`, { headers });
      const rows = await r.json();
      return res.json({ media: Array.isArray(rows) ? rows : [] });
    }

    if (route === '/media/add' && req.method === 'POST') {
      const login = String(body.login || '').replace(/^@/, '').trim();
      const days = Math.max(1, Number(body.days) || 7);
      if (!login) return res.status(400).json({ error: 'Введи ник игрока' });

      const r = await fetch(`${url}/rest/v1/users?username=ilike.${encodeURIComponent(login)}&select=username,expires_at`, { headers });
      const rows = await r.json();
      const u = Array.isArray(rows) ? rows[0] : null;
      if (!u) return res.status(404).json({ error: 'Игрок не найден' });

      const now = Date.now();
      const curExp = u.expires_at ? new Date(u.expires_at).getTime() : 0;
      const base = curExp > now ? curExp : now;
      const newExp = new Date(base + days * 86400000).toISOString();

      await fetch(`${url}/rest/v1/users?username=ilike.${encodeURIComponent(u.username)}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ role: 'MEDIA', expires_at: newExp })
      });
      return res.json({ ok: true, username: u.username, expires_at: newExp });
    }

    if (route === '/media/pay' && req.method === 'POST') {
      const login = String(body.login || '').trim();
      const days = Number(body.days) || 7;
      if (!login) return res.status(400).json({ error: 'Нет ника' });

      const r = await fetch(`${url}/rest/v1/users?username=ilike.${encodeURIComponent(login)}&select=username,expires_at`, { headers });
      const rows = await r.json();
      const u = Array.isArray(rows) ? rows[0] : null;
      if (!u) return res.status(404).json({ error: 'Игрок не найден' });

      if (days === 0) {
        // Снять медиа и обнулить подписку
        await fetch(`${url}/rest/v1/users?username=ilike.${encodeURIComponent(u.username)}`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ role: 'USER', expires_at: null })
        });
        return res.json({ ok: true });
      }

      const now = Date.now();
      const curExp = u.expires_at ? new Date(u.expires_at).getTime() : 0;
      const base = curExp > now ? curExp : now;
      const addMs = days >= 30000 ? 36500 * 86400000 : days * 86400000;
      const newExp = new Date(base + addMs).toISOString();

      await fetch(`${url}/rest/v1/users?username=ilike.${encodeURIComponent(u.username)}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ role: 'MEDIA', expires_at: newExp })
      });
      return res.json({ ok: true, expires_at: newExp });
    }

      return res.json({ ok: true });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
}
