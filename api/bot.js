export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(200).send('Cloudex Bot is running 24/7');

  const token = process.env.BOT_TOKEN;
  const supaUrl = process.env.SUPABASE_URL;
  const supaKey = process.env.SUPABASE_KEY;
  const adminId = String(process.env.ADMIN_CHAT_ID || '').trim();

  if (!token) return res.status(500).json({ error: 'BOT_TOKEN not set' });

  const tgApi = ['https://', 'api.telegram.org', '/bot', token].join('');

  const callTg = async (method, body) => {
    const r = await fetch(`${tgApi}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    return r.json();
  };

  const sendMsg = (chatId, text, keyboard = null) => {
    const payload = { chat_id: chatId, text, parse_mode: 'HTML' };
    if (keyboard) payload.reply_markup = keyboard;
    return callTg('sendMessage', payload);
  };

  // Тарифы в Telegram Stars (можешь поменять цены и названия здесь)
  const PLANS = {
    buy_7: { title: 'Cloudex Paid — 7 дней', desc: 'Подписка на 7 дней для Cloudex Client', stars: 50 },
    buy_30: { title: 'Cloudex Paid — 30 дней', desc: 'Подписка на 30 дней для Cloudex Client', stars: 150 },
    buy_forever: { title: 'Cloudex Paid — Навсегда', desc: 'Вечная подписка на Cloudex Client', stars: 350 }
  };

  try {
    const update = req.body || {};
    const msg = update.message;
    const cb = update.callback_query;
    const preCheckout = update.pre_checkout_query;

    const mainMenu = {
      inline_keyboard: [
        [{ text: '⭐ Купить 7 дней — 50 Stars', callback_data: 'buy_7' }],
        [{ text: '⭐ Купить 30 дней — 150 Stars', callback_data: 'buy_30' }],
        [{ text: '👑 Купить Навсегда — 350 Stars', callback_data: 'buy_forever' }],
        [{ text: '👤 Проверить подписку по нику', callback_data: 'check_profile' }],
        [{ text: '🌐 Открыть сайт cloudex.fun', url: 'https://cloudex.fun' }]
      ]
    };

    // 1. Обязательное подтверждение счёта перед списанием звёзд
    if (preCheckout) {
      await callTg('answerPreCheckoutQuery', { pre_checkout_query_id: preCheckout.id, ok: true });
      return res.status(200).json({ ok: true });
    }

    // 2. Успешная оплата Telegram Stars!
    if (msg && msg.successful_payment) {
      const chatId = msg.chat.id;
      const pay = msg.successful_payment;
      const user = msg.from || {};
      const uTag = user.username ? `@${user.username}` : `${user.first_name || 'Игрок'} (ID: ${user.id})`;
      const plan = PLANS[pay.invoice_payload] || { title: pay.invoice_payload, stars: pay.total_amount };

      // Сообщение покупателю
      await sendMsg(
        chatId,
        `✅ <b>Оплата прошла успешно!</b>\n\n📦 <b>Тариф:</b> ${plan.title}\n⭐ <b>Оплачено:</b> ${pay.total_amount} Stars\n\n⏳ <b>Ожидайте ключ!</b> Администратор уже получил уведомление и скоро отправит его вам прямо в этот чат.`
      );

      // Уведомление тебе (админу) с удобной командой для ответа
      if (adminId) {
        await sendMsg(
          adminId,
          `💰 <b>НОВАЯ ПОКУПКА В БОТЕ!</b>\n\n👤 <b>Покупатель:</b> ${uTag}\n🆔 <b>Chat ID:</b> <code>${chatId}</code>\n📦 <b>Тариф:</b> ${plan.title}\n⭐ <b>Сумма:</b> ${pay.total_amount} Stars\n\nЧтобы отправить ему ключ от имени бота, напиши сюда команду:\n<code>/send ${chatId} ТВОЙ_КЛЮЧ</code>`
        );
      }
      return res.status(200).json({ ok: true });
    }

    // 3. Обработка нажатий на кнопки
    if (cb) {
      const chatId = cb.message.chat.id;
      await callTg('answerCallbackQuery', { callback_query_id: cb.id });

      if (PLANS[cb.data]) {
        const p = PLANS[cb.data];
        await callTg('sendInvoice', {
          chat_id: chatId,
          title: p.title,
          description: p.desc,
          payload: cb.data,
          provider_token: '', // Для Telegram Stars обязательно пустая строка!
          currency: 'XTR',
          prices: [{ label: p.title, amount: p.stars }]
        });
      } else if (cb.data === 'check_profile') {
        await sendMsg(chatId, '✏️ Отправь свой логин с сайта <b>cloudex.fun</b>, чтобы проверить статус подписки:');
      }
      return res.status(200).json({ ok: true });
    }

    // 4. Текстовые сообщения и команды
    if (msg && msg.text) {
      const chatId = msg.chat.id;
      const text = msg.text.trim();

      // Команда админа: /send <chatId> <ключ> — отправляет ключ покупателю от имени бота!
      if (adminId && String(chatId) === adminId && text.startsWith('/send ')) {
        const parts = text.split(' ');
        const targetId = parts[1];
        const keyText = parts.slice(2).join(' ').trim();
        if (targetId && keyText) {
          await sendMsg(
            targetId,
            `🎉 <b>Ваш ключ активации готов!</b>\n\n🔑 <code>${keyText}</code>\n\nАктивируйте его в Личном кабинете на сайте <b>cloudex.fun</b>. Спасибо за покупку!`
          );
          await sendMsg(chatId, `✅ Ключ <code>${keyText}</code> успешно отправлен покупателю (<code>${targetId}</code>)!`);
        } else {
          await sendMsg(chatId, '⚠️ Формат: <code>/send ID_ПОКУПАТЕЛЯ КЛЮЧ</code>');
        }
        return res.status(200).json({ ok: true });
      }

      if (text === '/start') {
        await sendMsg(
          chatId,
          '👋 <b>Добро пожаловать в официального бота Cloudex Client!</b>\n\nВыбери тариф для оплаты звёздами Telegram или напиши свой логин с сайта, чтобы проверить подписку:',
          mainMenu
        );
      } else if (supaUrl && supaKey) {
        const login = text.replace(/^@/, '');
        const r = await fetch(
          `${supaUrl}/rest/v1/users?username=ilike.${encodeURIComponent(login)}&select=username,expires_at,hwid,total_play_seconds`,
          { headers: { apikey: supaKey, Authorization: `Bearer ${supaKey}` } }
        );
        const rows = await r.json();
        const u = Array.isArray(rows) ? rows[0] : null;

        if (!u) {
          await sendMsg(chatId, `❌ Игрок <b>${login}</b> не найден на сайте cloudex.fun.`);
        } else {
          const now = Date.now();
          const exp = u.expires_at ? new Date(u.expires_at).getTime() : 0;
          const isPaid = exp > now;
          const subText = !isPaid
            ? 'Бесплатная (Free)'
            : exp - now > 3650 * 86400000
              ? 'Навсегда (Paid)'
              : `Активна до ${new Date(exp).toLocaleString('ru-RU')}`;
          const hours = Math.floor((Number(u.total_play_seconds) || 0) / 3600);
          const mins = Math.floor(((Number(u.total_play_seconds) || 0) % 3600) / 60);

          await sendMsg(
            chatId,
            `👤 <b>Профиль:</b> ${u.username}\n💎 <b>Подписка:</b> ${subText}\n🖥 <b>HWID:</b> ${u.hwid ? 'Привязан' : 'Не привязан'}\n⏱ <b>Время в игре:</b> ${hours} ч ${mins} мин`,
            mainMenu
          );
        }
      }
    }
  } catch (_) {}

  return res.status(200).json({ ok: true });
}
