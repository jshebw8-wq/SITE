export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).send('METHOD_NOT_ALLOWED');

  const { username, password, hwid } = req.body || {};
  if (!username || !password || !hwid) return res.status(400).send('EMPTY_FIELDS');

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_KEY;
  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };

  // 1. Проверка рубильника "Лоудер Вкл/Выкл"
  const setRes = await fetch(`${url}/rest/v1/settings?id=eq.1`, { headers });
  const settings = await setRes.json();
  if (!settings[0]?.loader_enabled) return res.status(403).send('LOADER_DISABLED');

  // 2. Поиск аккаунта
  const userRes = await fetch(`${url}/rest/v1/users?username=eq.${encodeURIComponent(username)}`, { headers });
  const users = await userRes.json();
  const user = users[0];

  if (!user || user.password !== password) return res.status(401).send('INVALID_LOGIN');

  // 3. Проверка срока подписки
  if (!user.expires_at || new Date(user.expires_at) <= new Date()) {
    return res.status(403).send('NO_SUBSCRIPTION');
  }

  // 4. Проверка и привязка HWID
  if (!user.hwid) {
    await fetch(`${url}/rest/v1/users?id=eq.${user.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ hwid })
    });
  } else if (user.hwid !== hwid) {
    return res.status(403).send('HWID_MISMATCH');
  }

  const daysLeft = Math.ceil((new Date(user.expires_at) - new Date()) / (1000 * 60 * 60 * 24));
  return res.status(200).send(`SUCCESS|${daysLeft}`);
}
