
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
// Exact fill color of the original affirmation panel in daily-template.pdf.
const PANEL_BG = rgb(233 / 255, 225 / 255, 244 / 255);

// Области замены текста в оригинальном шаблоне.
const MASKS = [
  [49, 100, 270, 160],
  // These two text masks must stop before the portrait on the right.
  [49, 164, 365, 185],
  [49, 187, 365, 205],
  [49, 260, 545, 290],
  [68, 289, 530, 337],
  [49, 344, 545, 488],
  [49, 494, 545, 566],
  [49, 572, 545, 596],
  [49, 598, 545, 670],
  // Remove the original footer lettering only.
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
        throw new Error(
          'A single word is wider than the text column.'
        );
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

// Автоматически подбирает размер шрифта,
// чтобы текст целиком помещался в заданную область.
function fitWrapped(
  text,
  font,
  maxWidth,
  maxHeight,
  startSize = 12,
  minSize = 9,
  leadingFactor = 1.42
) {
  for (
    let size = startSize;
    size >= minSize;
    size -= 0.2
  ) {
    const lines = wrapText(text, font, size, maxWidth);
    const leading = size * leadingFactor;
    const height = lines.length * leading;

    if (height <= maxHeight) {
      return {
        lines,
        size,
        leading,
        height
      };
    }
  }

  throw new Error(
    'Text cannot fit into the approved PDF area. ' +
    'Check the template or text length.'
  );
}

function drawFittedBlock(
  page,
  text,
  x,
  topBaseline,
  maxWidth,
  maxHeight,
  font,
  color,
  options = {}
) {
  const fitted = fitWrapped(
    text,
    font,
    maxWidth,
    maxHeight,
    options.startSize ?? 12,
    options.minSize ?? 9,
    options.leadingFactor ?? 1.42
  );

  fitted.lines.forEach((line, index) => {
    drawTopText(
      page,
      line,
      x,
      topBaseline + index * fitted.leading,
      font,
      fitted.size,
      color
    );
  });

  return topBaseline + fitted.height;
}

// Центрированный текст с автоматическим уменьшением шрифта.
function drawCenteredFitted(
  page,
  text,
  topBaseline,
  font,
  startSize,
  minSize,
  color,
  maxWidth,
  maxHeight,
  leadingFactor = 1.35
) {
  const fitted = fitWrapped(
    text,
    font,
    maxWidth,
    maxHeight,
    startSize,
    minSize,
    leadingFactor
  );

  fitted.lines.forEach((line, index) => {
    const width = font.widthOfTextAtSize(
      line,
      fitted.size
    );

    page.drawText(line, {
      x: (PAGE_W - width) / 2,
      y: PAGE_H - topBaseline - index * fitted.leading,
      font,
      size: fitted.size,
      color
    });
  });

  return topBaseline + fitted.height;
}

function requiredString(value, field, max = 1000) {
  const result = String(value ?? '').trim();

  if (!result || result.length > max) {
    throw new Error(`Invalid ${field}.`);
  }

  return result;
}

function validateParagraphs(paragraphs) {
  if (!Array.isArray(paragraphs) || paragraphs.length !== 2) {
    throw new Error(
      'Exactly two interpretation paragraphs are required.'
    );
  }

  return paragraphs.map((paragraph, index) =>
    requiredString(
      paragraph,
      `interpretation paragraph ${index + 1}`,
      700
    )
  );
}

// Подбирает единый размер шрифта для обоих абзацев,
// сохраняя визуальную последовательность текста.
function fitInterpretation(paragraphs, font) {
  const maxWidth = 492;
  const maxHeight = 207;
  const startSize = 12.4;
  const minSize = 9.4;

  for (
    let size = startSize;
    size >= minSize;
    size -= 0.2
  ) {
    const leading = size * 1.42;
    const gap = size * 0.8;

    const blocks = paragraphs.map(text => ({
      lines: wrapText(text, font, size, maxWidth)
    }));

    const totalHeight =
      blocks.reduce(
        (sum, block) =>
          sum + block.lines.length * leading,
        0
      ) + gap;

    if (totalHeight <= maxHeight) {
      return {
        blocks,
        size,
        leading,
        gap,
        totalHeight
      };
    }
  }

  throw new Error(
    'Interpretation cannot fit into the approved PDF area.'
  );
}

export async function generateDailyPdf(order, message) {
  // Проверка заказа.
  if (!order || order.productId !== 'daily_personal') {
    throw new Error('Only package №05 is supported.');
  }

  const language = order.language === 'uk' ? 'uk' : 'ru';

  const name = requiredString(
    order.name,
    'customer name',
    80
  );

  const birth = requiredString(
    order.birth,
    'date of birth',
    10
  );

  const displayDate = requiredString(
    message.displayDate,
    'message date',
    60
  );

  const energy = requiredString(
    message.energyTitle,
    'energy title',
    80
  );

  const quote = requiredString(
    message.quote,
    'author quote',
    220
  );

  const paragraphs = validateParagraphs(
    message.paragraphs
  );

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

  // Загружаем оригинальный авторский шаблон.
  const pdf = await PDFDocument.load(
    await fs.readFile(TEMPLATE_PATH)
  );

  pdf.registerFontkit(fontkit);

  // Загружаем оригинальные шрифты.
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

  const [
    regular,
    bold,
    serifBold,
    serifItalic
  ] = await Promise.all([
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
    throw new Error(
      'The approved template page size has changed.'
    );
  }

  // Удаляем старые надписи.
  // Декоративные элементы и фотография сохраняются.
  for (const rect of MASKS) {
    topRect(page, ...rect);
  }

  // Clear the complete original affirmation text inside the panel,
  // using the panel's own fill color so no pale strip is visible.
  page.drawRectangle({
    x: 52,
    y: PAGE_H - 740,
    width: 490,
    height: 54,
    color: PANEL_BG,
    borderWidth: 0
  });

  // Заголовок.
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

  // Имя и дата рождения.
  drawFittedBlock(
    page,
    `${name} · ${birth}`,
    51.4,
    181.9,
    492,
    19,
    regular,
    PURPLE,
    {
      startSize: 13,
      minSize: 10,
      leadingFactor: 1.2
    }
  );

  // Дата послания.
  drawFittedBlock(
    page,
    displayDate,
    51.4,
    202,
    492,
    17,
    regular,
    MUTED,
    {
      startSize: 11.5,
      minSize: 9,
      leadingFactor: 1.2
    }
  );

  // Название энергии.
  drawFittedBlock(
    page,
    energy,
    51.4,
    286.4,
    492,
    26,
    serifBold,
    INK,
    {
      startSize: 21,
      minSize: 14,
      leadingFactor: 1.15
    }
  );

  // Авторская цитата.
  drawCenteredFitted(
    page,
    quote,
    310,
    serifItalic,
    14.5,
    10,
    GOLD,
    470,
    43,
    1.3
  );

  // Основное толкование.
  // Оба абзаца подгоняются одновременно.
  const interpretation = fitInterpretation(
    paragraphs,
    regular
  );

  let bodyTop = 360;

  for (const block of interpretation.blocks) {
    block.lines.forEach((line, index) => {
      drawTopText(
        page,
        line,
        51.4,
        bodyTop + index * interpretation.leading,
        regular,
        interpretation.size,
        INK
      );
    });

    bodyTop +=
      block.lines.length * interpretation.leading +
      interpretation.gap;
  }

  if (bodyTop > 570) {
    throw new Error(
      'Interpretation exceeds its allocated area.'
    );
  }

  // Заголовок рекомендации.
  drawTopText(
    page,
    guideTitle,
    51.4,
    592,
    bold,
    14,
    PURPLE
  );

  // Рекомендация.
  // Размер шрифта уменьшается при необходимости.
  const guideEnd = drawFittedBlock(
    page,
    guide,
    51.4,
    618,
    492,
    60,
    regular,
    INK,
    {
      startSize: 12,
      minSize: 9,
      leadingFactor: 1.35
    }
  );

  if (guideEnd > 680) {
    throw new Error(
      'Recommendation exceeds its allocated area.'
    );
  }

  // Аффирмация.
  drawCenteredFitted(
    page,
    affirmation,
    708,
    serifItalic,
    14.5,
    10,
    INK,
    470,
    42,
    1.25
  );

  // Нижняя авторская подпись.
  const deckSignature = language === 'uk'
    ? 'MATRIX 2027 by HAN · BY HAN · КОЛОДА НОВОЇ ЕРИ'
    : 'MATRIX 2027 by HAN · BY HAN · КОЛОДА НОВОЙ ЭРЫ';

  drawCenteredFitted(
    page,
    deckSignature,
    798,
    regular,
    8.2,
    7,
    MUTED,
    470,
    15,
    1.2
  );

  // Сохраняем совместимость с Preview на Mac.
  return Buffer.from(
    await pdf.save({
      useObjectStreams: false
    })
  );
}
