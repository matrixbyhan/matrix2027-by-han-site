
import { readFile } from "node:fs/promises";
import path from "node:path";

const json = (statusCode, body) => ({
  statusCode,
  headers: {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store"
  },
  body: JSON.stringify(body)
});

const ANCHOR = "2026-12-27";

function kyivDateParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Kyiv",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);

  const pick = type => parts.find(p => p.type === type)?.value;

  return {
    year: Number(pick("year")),
    month: Number(pick("month")),
    day: Number(pick("day"))
  };
}

function dateIndex({ year, month, day }) {
  const [ay, am, ad] = ANCHOR.split("-").map(Number);

  return Math.floor(
    (
      Date.UTC(year, month - 1, day) -
      Date.UTC(ay, am - 1, ad)
    ) / 86400000
  );
}

async function loadLibrary() {
  const root =
    process.env.LAMBDA_TASK_ROOT || process.cwd();

  const filePath = path.join(root, "daily-messages.json");

  const content = await readFile(filePath, "utf8");

  return JSON.parse(content);
}

export const handler = async (event) => {
  if (event.httpMethod !== "GET") {
    return json(405, { error: "Method not allowed." });
  }

  try {
    const lang =
      event.queryStringParameters?.lang === "ru"
        ? "ru"
        : "uk";

    const date = kyivDateParts();
    const day = dateIndex(date);

    const library = await loadLibrary();

    if (!Array.isArray(library.messages) ||
        library.messages.length === 0) {
      return json(500, {
        error: "Daily message library is empty."
      });
    }

    const index =
      ((day % library.messages.length) +
        library.messages.length) %
      library.messages.length;

    const item = library.messages[index];

    if (!item) {
      return json(500, {
        error: "Daily message is unavailable."
      });
    }

    const message =
      lang === "ru" ? item.text_ru : item.text_uk;

    if (!message) {
      return json(500, {
        error: "Message translation is unavailable."
      });
    }

    return json(200, {
      date: `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`,
      timezone: "Europe/Kyiv",
      language: lang,
      id: item.id,
      arcana: item.arcana,
      name: item.name,
      message,
      rotationIndex: index
    });

  } catch (error) {
    console.error("Daily message error:", error);

    return json(500, {
      error: "Could not load the daily message."
    });
  }
};
