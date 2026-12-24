const { Redis } = require("@upstash/redis");

const redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL,
  token: process.env.UPSTASH_REDIS_REST_TOKEN,
});

const KEY = "leaderboard:concert-bus";
const LEVELS = 30;

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: "Method Not Allowed" };
  }

  try {
    const { name, stars, cleared, time } = JSON.parse(event.body);
    const s = Number(stars), c = Number(cleared), t = Math.round(Number(time));

    if (!name || !Number.isInteger(s) || !Number.isInteger(c) || !Number.isFinite(t)) {
      return { statusCode: 400, body: JSON.stringify({ error: "缺少必要欄位" }) };
    }
    // 基本檢查：每關 1～3 顆星
    if (c < 1 || c > LEVELS || s < c || s > c * 3 || t < 0) {
      return { statusCode: 400, body: JSON.stringify({ error: "成績格式不正確" }) };
    }

    const entry = {
      name: String(name).replace(/[<>&"']/g, "").slice(0, 20),
      stars: s,
      cleared: c,
      time: Math.min(t, 999999),
    };
    // 星星多的在前；同星數比過關數；再比總時間短
    const score = s * 1e8 + c * 1e6 - entry.time;

    // 同一個暱稱只留一筆（保留較好的成績）
    const all = await redis.zrange(KEY, 0, -1, { withScores: true });
    for (let i = 0; i < all.length; i += 2) {
      const raw = all[i];
      const data = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (data && data.name === entry.name) {
        if (Number(all[i + 1]) >= score) {
          return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ success: true, kept: true }) };
        }
        await redis.zrem(KEY, typeof raw === "string" ? raw : JSON.stringify(raw));
      }
    }

    await redis.zadd(KEY, { score, member: JSON.stringify(entry) });

    const count = await redis.zcard(KEY);
    if (count > 100) {
      await redis.zremrangebyrank(KEY, 0, count - 101);
    }

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ success: true }),
    };
  } catch (err) {
    return { statusCode: 500, body: JSON.stringify({ error: err.message }) };
  }
};
