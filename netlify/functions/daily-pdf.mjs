
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ASSETS = path.resolve(HERE, '../../assets');
const TEMPLATE_PATH = path.join(ASSETS, 'daily-template.pdf');
const FONT_PATH = path.join(ASSETS, 'DejaVuSans.ttf');
const FONT_BOLD_PATH = path.join(ASSETS, 'DejaVuSans-Bold.ttf');
const SERIF_BOLD_PATH = path.join(ASSETS, 'DejaVuSerif-Bold.ttf');
const SERIF_ITALIC_PATH = path.join(ASSETS, 'DejaVuSerif-Italic.ttf');

const PAGE_W = 595.276;
const PAGE_H = 841.89;

const BG = rgb(243 / 255, 239 / 255, 250 / 255);
const GOLD = rgb(185 / 255, 149 / 255, 80 / 255);
const INK = rgb(35 / 255, 30 / 255, 43 / 255);
const PURPLE = rgb(105 / 255, 83 / 255, 133 / 255);
const MUTED = rgb(120 / 255, 108 / 255, 135 / 255);

// Области старого текста, который заменяется новым.
const MASKS = [
  [49, 100, 270, 160],
  [49, 164, 250, 185],
  [49, 187, 240, 205],
  [49, 260, 260, 290],
  [68, 289, 530, 337],
  [49, 344, 545, 488],
  [49, 494, 545, 566],
  [49, 572, 390, 596],
  [49, 598, 545, 670],
  [68, 690, 530, 738],
  [155, 782, 440, 804]
];

function topRect(page, x1, top1, x2, top2) {
  page.drawRectangle({
    x: x1,
    y: PAGE_H - top2,
    width: x2 - x1,
    height: top2 - top1,
    color: BG,
    borderWidth: 0
  });
}

function wrapText(text, font, size, maxWidth) {
  const words = String(text).trim().split(/\s+/);
  const lines = [];
  let line = '';

  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;

    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      line = candidate;
    } else {
      if (line) lines.push(line);

      if (font.widthOfTextAtSize(word, size) > maxWidth) {
        throw new Error('A single word is wider than the text column.');
      }

      line = word;
    }
  }

  if (line) lines.push(line);

  return lines;
}

function drawTopText(page, text, x, topBaseline, font, size, color) {
  page.drawText(String(text), {
    x,
    y: PAGE_H - topBaseline,
    font,
    size,
    color
  });
}

function drawWrapped(
  page,
  text,
  x,
  topBaseline,
  maxWidth,
  font,
  size,
  color,
  leading,
  maxLines
) {
  const lines = wrapText(text, font, size, maxWidth);

  if (maxLines && lines.length > maxLines) {
    throw new Error(
      `Text exceeds its allocated area (${lines.length} lines; maximum ${maxLines}).`
    );
  }

  lines.forEach((line, i) => {
    drawTopText(
      page,
      line,
      x,
      topBaseline + i * leading,
      font,
      size,
      color
    );
  });

  return topBaseline + lines.length * leading;
}

// Автоматическая подгонка центрального текста.
// Весь авторский текст сохраняется без сокращений.
function drawCentered(page, text, topBaseline, font, size, color, maxWidth) {
  const originalSize = size;
  const minSize = 8;
  const maxLines = 3;

  let fittedSize = originalSize;
  let lines = wrapText(text, font, fittedSize, maxWidth);

  // Сначала стараемся сохранить исходный двухстрочный формат.
  while (lines.length > 2 && fittedSize > minSize) {
    fittedSize = Math.max(minSize, fittedSize - 0.5);
    lines = wrapText(text, font, fittedSize, maxWidth);
  }

  // Если текст всё ещё длинный, допускаем третью строку.
  if (lines.length > maxLines) {
    throw new Error(
      `Centered text cannot fit into the approved layout: ${lines.length} lines at minimum font size ${minSize}.`
    );
  }

  const leading = fittedSize * 1.3;

  lines.forEach((line, i) => {
    const width = font.widthOfTextAtSize(line, fittedSize);

    page.drawText(line, {
      x: (PAGE_W - width) / 2,
      y: PAGE_H - topBaseline - i * leading,
      font,
      size: fittedSize,
      color
    });
  });
}

function requiredString(value, field, max = 500) {
  const result = String(value ?? '').trim();

  if (!result || result.length > max) {
    throw new Error(`Invalid ${field}.`);
  }

  return result;
}

export async function generateDailyPdf(order, message) {
  if (!order || order.productId !== 'daily_personal') {
    throw new Error('Only package №05 is supported.');
  }

  const language = order.language === 'uk' ? 'uk' : 'ru';

  const name = requiredString(order.name, 'customer name', 80);
  const birth = requiredString(order.birth, 'date of birth', 10);
  const displayDate = requiredString(
    message.displayDate,
    'message date',
    60
  );
  const energy = requiredString(message.energyTitle, 'energy title', 80);
  const quote = requiredString(message.quote, 'author quote', 220);

  const paragraphs = Array.isArray(message.paragraphs)
    ? message.paragraphs
    : [];

  if (paragraphs.length !== 2) {
    throw new Error('Exactly two interpretation paragraphs are required.');
  }

  const guideTitle = requiredString(
    message.guideTitle,
    'recommendation heading',
    80
  );

  const guide = requiredString(
    message.recommendation,
    'recommendation',
    500
  );

  const affirmation = requiredString(
    message.affirmation,
    'affirmation',
    220
  );

  const pdf = await PDFDocument.load(
    await fs.readFile(TEMPLATE_PATH)
  );

  pdf.registerFontkit(fontkit);

  const [
    regularBytes,
    boldBytes,
    serifBoldBytes,
    serifItalicBytes
  ] = await Promise.all([
    fs.readFile(FONT_PATH),
    fs.readFile(FONT_BOLD_PATH),
    fs.readFile(SERIF_BOLD_PATH),
    fs.readFile(SERIF_ITALIC_PATH)
  ]);

  const [regular, bold, serifBold, serifItalic] =
    await Promise.all([
      pdf.embedFont(regularBytes, { subset: true }),
      pdf.embedFont(boldBytes, { subset: true }),
      pdf.embedFont(serifBoldBytes, { subset: true }),
      pdf.embedFont(serifItalicBytes, { subset: true })
    ]);

  const page = pdf.getPages()[0];
  const { width, height } = page.getSize();

  if (
    Math.abs(width - PAGE_W) > 1 ||
    Math.abs(height - PAGE_H) > 1
  ) {
    throw new Error('The approved template page size has changed.');
  }

  // Закрываем старые надписи, не затрагивая фотографию и декор.
  for (const rect of MASKS) {
    topRect(page, ...rect);
  }

  // Заголовок на языке заказа.
  const heading = language === 'uk'
    ? ['ПОСЛАННЯ', 'ДНЯ']
    : ['ПОСЛАНИЕ', 'ДНЯ'];

  drawTopText(
    page,
    heading[0],
    51.4,
    127,
    serifBold,
    27,
    INK
  );

  drawTopText(
    page,
    heading[1],
    51.4,
    155,
    serifBold,
    27,
    INK
  );

  // Данные клиента.
  drawTopText(
    page,
    `${name} · ${birth}`,
    51.4,
    181.9,
    regular,
    13,
    PURPLE
  );

  drawTopText(
    page,
    displayDate,
    51.4,
    202,
    regular,
    11.5,
    MUTED
  );

  // Энергия и авторская цитата.
  drawTopText(
    page,
    energy,
    51.4,
    286.4,
    serifBold,
    21,
    INK
  );

  drawCentered(
    page,
    quote,
    310,
    serifItalic,
    14.5,
    GOLD,
    470
  );

  // Два абзаца толкования.
  let bodyTop = 364;

  for (const paragraph of paragraphs) {
    bodyTop = drawWrapped(
      page,
      requiredString(
        paragraph,
        'interpretation paragraph',
        700
      ),
      51.4,
      bodyTop,
      492,
      regular,
      14.2,
      INK,
      20,
      5
    );

    bodyTop += 12;
  }

  if (bodyTop > 570) {
    throw new Error(
      'Interpretation overlaps the recommendation section.'
    );
  }

  drawTopText(
    page,
    guideTitle,
    51.4,
    592,
    bold,
    14,
    PURPLE
  );

  const guideEnd = drawWrapped(
    page,
    guide,
    51.4,
    618,
    492,
    regular,
    14,
    INK,
    20,
    3
  );

  if (guideEnd > 678) {
    throw new Error(
      'Recommendation overlaps the affirmation area.'
    );
  }

  // Аффирмация.
  drawCentered(
    page,
    affirmation,
    710,
    serifItalic,
    14.5,
    INK,
    470
  );

  // Нижняя подпись BY HAN на языке заказа.
  const deckSignature = language === 'uk'
    ? 'MATRIX 2027 by HAN · BY HAN · КОЛОДА НОВОЇ ЕРИ'
    : 'MATRIX 2027 by HAN · BY HAN · КОЛОДА НОВОЙ ЭРЫ';

  drawCentered(
    page,
    deckSignature,
    798,
    regular,
    8.2,
    MUTED,
    470
  );

  // Без object streams для лучшей совместимости с Preview на Mac.
  return Buffer.from(
    await pdf.save({
      useObjectStreams: false
    })
  );
}
