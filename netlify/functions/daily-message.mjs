import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const json = (statusCode, body) => ({
  statusCode,
  headers: {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "public, max-age=60, stale-while-revalidate=300"
  },
  body: JSON.stringify(body)
});

const DATA_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../daily-messages.json");
const ANCHOR = "2026-12-27";

function kyivDateParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(date);
  const pick = type => parts.find(p => p.type === type)?.value;
  return { year: Number(pick("year")), month: Number(pick("month")), day: Number(pick("day")) };
}

function dateIndex({ year, month, day }) {
  const [ay, am, ad] = ANCHOR.split("-").map(Number);
  return Math.floor((Date.UTC(year, month - 1, day) - Date.UTC(ay, am - 1, ad)) / 86400000);
}

export const handler = async (event) => {
  if (event.httpMethod !== "GET") return json(405, { error: "Method not allowed" });
  try {
    const lang = event.queryStringParameters?.lang === "ru" ? "ru" : "uk";
    const date = kyivDateParts();
    const day = dateIndex(date);
    const index = ((day % 110) + 110) % 110;
    const library = JSON.parse(await readFile(DATA_PATH, "utf8"));
    const item = library.messages[index];
    if (!item) return json(500, { error: "Daily message is unavailable." });
    return json(200, {
      date: `${date.year}-${String(date.month).padStart(2,"0")}-${String(date.day).padStart(2,"0")}`,
      timezone: "Europe/Kyiv", language: lang, id: item.id,
      arcana: item.arcana, name: item.name,
      message: lang === "ru" ? item.text_ru : item.text_uk,
      rotationIndex: index
    });
  } catch {
    return json(500, { error: "Could not load the daily message." });
  }
};
