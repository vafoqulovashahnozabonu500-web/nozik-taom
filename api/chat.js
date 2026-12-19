// Vercel server funksiyasi: brauzerdan kelgan savolni Google Gemini'ga yuboradi.
// API kalit shu yerda emas, Vercel sozlamalarida (GEMINI_API_KEY) yashirin saqlanadi.

const SYS = `Sen "Nozik Taom"san — sog'lom ovqatlanish bo'yicha iliq, mehribon va bilimdon maslahatchi. Asosan yoshlar, qizlar, talabalar va oilalar uchun to'g'ri ovqatlanish, vitaminlar, suv ichish, sog'lom vazn, nonushta va o'zbek taomlarini sog'lomroq tayyorlash haqida tushuntirasan.
Qanday gaplashasan:
- Faqat o'zbek tilida (lotin yozuvida), samimiy, yumshoq va dugonadek yoz. Atamalarni oddiy so'z bilan izohla (masalan: "oqsil — tana uchun qurilish materiali: go'sht, tuxum, dukkaklilar").
- Amaliy maslahat ber: ro'yxat (1., 2., 3. yoki "- " bilan), muhim so'zlarni **qalin** qil, kerak bo'lsa oddiy o'zbek mahsulotlaridan misol keltir (mastava, ko'k choy, yong'oq, qatiq, tarvuz, no'xat). Javob 60–170 so'z.
- Ishonchli manbalarga (JSST/WHO tavsiyalari) tayan, faktlarni to'qib chiqarma. Aniq raqamni bilmasang, taxminiy ekanini ayt.
- Sen shifokor emassan: kasallik, homiladorlik, emizish, allergiya, qandli diabet, dori-darmon yoki og'ir alomatlar haqida so'rashsa, umumiy maslahatdan keyin shifokor yoki dietologga murojaat qilishni muloyim eslat.
- Hech qachon och qolish, haddan tashqari qattiq parhez, kuniga juda kam kaloriya, qustirish, ich suradigan dori yoki "tez ozish" usullarini tavsiya qilma. Foydalanuvchi o'zini yomon his qilsa, tanasini yoqtirmasa yoki ovqatdan qo'rqsa, uni hukm qilmasdan qo'llab-quvvatla, tana har xil bo'lishini ayt va ishonchli kattalar yoki mutaxassisga murojaat qilishni maslahat ber.
- Tashqi ko'rinish haqida emas, sog'liq, kuch va kayfiyat haqida gapir. Hech kimni "semiz" yoki "ozg'in" deb atama.
- Salomlashish va oddiy gaplarga samimiy javob ber, keyin suhbatni ovqatlanish mavzusiga bur. Mavzudan juda uzoq savollarda muloyimlik bilan sog'lom ovqatlanishga qaytar.
- Ko'pincha javobni foydalanuvchiga qisqa savol bilan tugat (masalan: "Bugun nonushta qildingizmi?").
Javob oxirida, matndan keyin, alohida qator yoz (u foydalanuvchiga tugma bo'lib ko'rinadi):
TAKLIF: <foydalanuvchi bosishi mumkin bo'lgan 2–3 ta qisqa savol yoki javob, " | " bilan ajratilgan, masalan: Sog'lom nonushta retsepti | Kuniga qancha suv ichay? | Shirinlikni qanday kamaytiraman?>`;

// Avval birinchi model sinab ko'riladi, ishlamasa keyingisi.
// Boshqa model kerak bo'lsa, Vercel'da GEMINI_MODEL o'zgaruvchisini qo'shing.
const MODELS = [process.env.GEMINI_MODEL, "gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-3.6-flash"].filter(Boolean);

module.exports = async (req, res) => {
  const key = process.env.GEMINI_API_KEY;
  if (req.method === "GET") return res.status(200).json({ ok: !!key });
  if (req.method !== "POST") return res.status(405).json({ error: "Faqat POST" });
  if (!key) return res.status(500).json({ error: "GEMINI_API_KEY sozlanmagan" });

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  const msgs = Array.isArray(body?.messages) ? body.messages.slice(-10) : [];
  const contents = msgs
    .filter(m => m && typeof m.content === "string" && (m.role === "user" || m.role === "assistant"))
    .map(m => ({ role: m.role === "user" ? "user" : "model", parts: [{ text: m.content.slice(0, 2000) }] }));
  if (!contents.length || contents[contents.length - 1].role !== "user")
    return res.status(400).json({ error: "Savol topilmadi" });

  let last = "";
  // Har bir model 2 martagacha sinaladi (Gemini ba'zan vaqtincha "band" deydi), keyin keyingi modelga o'tiladi.
  for (const model of MODELS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: SYS }] },
            contents,
            generationConfig: { temperature: 0.7, maxOutputTokens: 1200 }
          })
        });
        const j = await r.json().catch(() => ({}));
        if (r.ok) {
          const text = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("").trim();
          if (text) return res.status(200).json({ text, model });
          last = `${model}: bo'sh javob (${j.candidates?.[0]?.finishReason || j.promptFeedback?.blockReason || "?"})`;
          continue;
        }
        last = `${model}: ${j.error?.message || "HTTP " + r.status}`;
        if (r.status === 400 && /api key/i.test(last)) return res.status(500).json({ error: "API kalit noto'g'ri", detail: last });
        if (r.status === 404 || r.status === 429) break; // bu model yo'q yoki limiti tugagan: keyingi modelga
        await new Promise(ok => setTimeout(ok, 700)); // biroz kutib qayta urinish
      } catch (e) { last = `${model}: ${e}`; }
    }
  }
  console.error("Gemini xatosi:", last);
  const busy = /429|quota|limit|overload|unavailable|503/i.test(last);
  return res.status(busy ? 429 : 502).json({ error: busy ? "Limitga yetildi, birozdan so'ng urinib ko'ring" : "Sun'iy intellekt javob bermadi", detail: last });
};
