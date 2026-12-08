import { Product } from '../types';

export type PriceSource = 'spoken_unit' | 'spoken_total' | 'inventory' | 'missing';

export interface ParsedVoiceItem {
  id: string;
  name: string;
  quantity: number;
  unit: string;
  unitPrice: number | null;
  subtotal: number | null;
  category: string;
  matchedProductId: string | null;
  priceSource: PriceSource;
}

export interface ParsedVoiceCommand {
  type: 'venta' | 'compra' | 'gasto';
  items: ParsedVoiceItem[];
  title: string;
  category: string;
  amount: number;
  qty: number;
  unit: string;
  matchedProductId?: string | null;
  metodoPago: 'efectivo' | 'qr';
  esFiado: boolean;
  clienteFiado?: string | null;
  hasMissingPrices: boolean;
  confidence: 'high' | 'medium' | 'low';
}

const TENS_WORDS: Record<string, number> = {
  veinte: 20,
  treinta: 30,
  cuarenta: 40,
  cincuenta: 50,
  sesenta: 60,
  setenta: 70,
  ochenta: 80,
  noventa: 90,
};

const SIMPLE_NUMBER_WORDS: Record<string, number> = {
  un: 1,
  uno: 1,
  una: 1,
  dos: 2,
  tres: 3,
  cuatro: 4,
  cinco: 5,
  seis: 6,
  siete: 7,
  ocho: 8,
  nueve: 9,
  diez: 10,
  once: 11,
  doce: 12,
  trece: 13,
  catorce: 14,
  quince: 15,
  dieciseis: 16,
  'dieciséis': 16,
  diecisiete: 17,
  dieciocho: 18,
  diecinueve: 19,
  veinte: 20,
  veintiuno: 21,
  veintiun: 21,
  veintidos: 22,
  'veintidós': 22,
  veintitres: 23,
  'veintitrés': 23,
  veinticuatro: 24,
  veinticinco: 25,
  veintiseis: 26,
  'veintiséis': 26,
  veintisiete: 27,
  veintiocho: 28,
  veintinueve: 29,
  treinta: 30,
  cuarenta: 40,
  cincuenta: 50,
  sesenta: 60,
  setenta: 70,
  ochenta: 80,
  noventa: 90,
  cien: 100,
  ciento: 100,
};

const STOPWORDS = new Set([
  'de', 'del', 'la', 'el', 'los', 'las', 'un', 'una', 'unos', 'unas',
  'por', 'para', 'con', 'en', 'al', 'a', 'y', 'e', 'o',
  'venta', 'vendi', 'vendido', 'vender', 'cobre', 'cobro', 'llevo',
  'compra', 'compre', 'comprado', 'comprar', 'pedido', 'mercaderia',
  'gasto', 'gaste', 'pago', 'pague', 'pagar',
  'anotar', 'anota', 'anotame', 'registrar', 'registra', 'poner', 'pon', 'hacer', 'dame', 'me', 'se',
  'bolivianos', 'boliviano', 'pesos', 'peso', 'bs', 'lucas', 'luca',
  'cada', 'uno', 'una', 'cu', 'total', 'todo',
  'unidad', 'unidades', 'ud', 'uds', 'u',
]);

function normalizeText(str: string): string {
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function singularizeWord(w: string): string {
  if (w.length <= 3) return w;
  if (w.endsWith('ces')) return w.slice(0, -3) + 'z'; // arroces -> arroz
  if (w.endsWith('es') && !w.endsWith('tes') && !w.endsWith('les') && !w.endsWith('nes')) {
    return w.slice(0, -2);
  }
  if (w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Replaces Spanish number words with digits BEFORE splitting on "y"
 * so "treinta y cinco" becomes "35" and is never split into two items.
 */
function replaceSpanishNumbers(input: string): string {
  let text = input;

  // Special fractions & groups
  text = text.replace(/\bmedia\s+docena(?:\s+de)?\b/gi, '6 ud');
  text = text.replace(/\b(?:una|un|1)\s+docena(?:\s+de)?\b/gi, '12 ud');
  text = text.replace(/\bun\s+par(?:\s+de)?\b/gi, '2 ud');
  text = text.replace(/\bmedio\s+(kilo|kilogramo|kg|litro|lt|l)\b/gi, '0.5 $1');
  text = text.replace(/\bmedia\s+(libra|botella|caja|bolsa)\b/gi, '0.5 $1');
  text = text.replace(/\b(?:un\s+)?cuarto(?:\s+de)?\s+(kilo|kilogramo|kg|litro|lt|l)\b/gi, '0.25 $1');
  text = text.replace(/\bkilo\s+y\s+medio\b/gi, '1.5 kg');
  text = text.replace(/\blitro\s+y\s+medio\b/gi, '1.5 L');

  // Compound tens: "treinta y cinco" -> "35"
  text = text.replace(
    /\b(treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa)\s+y\s+(uno|un|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve)\b/gi,
    (_m, ten, unit) => {
      const tVal = TENS_WORDS[normalizeText(ten)] || 0;
      const uVal = SIMPLE_NUMBER_WORDS[normalizeText(unit)] || 0;
      return String(tVal + uVal);
    }
  );

  // Simple standalone number words (avoid replacing "un/una" when not acting as quantity before a noun?
  // In shopping speech "una coca cola", "un kilo", "dos panes", replacing un/una -> 1 is ideal)
  const wordPattern = new RegExp(
    `\\b(${Object.keys(SIMPLE_NUMBER_WORDS).join('|')})\\b`,
    'gi'
  );
  text = text.replace(wordPattern, (match) => {
    const val = SIMPLE_NUMBER_WORDS[normalizeText(match)];
    return val !== undefined ? String(val) : match;
  });

  return text;
}

function normalizeUnit(rawUnit?: string): string {
  if (!rawUnit) return 'ud';
  const u = normalizeText(rawUnit);
  if (u === 'kg' || u.startsWith('kilo')) return 'kg';
  if (u === 'l' || u === 'lt' || u === 'lts' || u.startsWith('litro')) return 'L';
  return 'ud';
}

function matchProductInInventory(cleanName: string, inventory: Product[]): Product | undefined {
  if (!cleanName || inventory.length === 0) return undefined;

  const normQuery = normalizeText(cleanName);
  const queryTokens = normQuery
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w))
    .map(singularizeWord);

  if (queryTokens.length === 0) return undefined;

  let bestProduct: Product | undefined;
  let bestScore = 0;

  for (const prod of inventory) {
    const normProd = normalizeText(prod.name);
    const prodTokens = normProd
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 2 && !STOPWORDS.has(w))
      .map(singularizeWord);

    if (prodTokens.length === 0) continue;

    // Exact match
    if (normQuery === normProd) {
      return prod;
    }

    // Full phrase containment
    if (normQuery.includes(normProd) || (normQuery.length >= 4 && normProd.includes(normQuery))) {
      const score = 0.92;
      if (score > bestScore) {
        bestScore = score;
        bestProduct = prod;
      }
      continue;
    }

    // Token-by-token overlap
    let matchedQueryTokens = 0;
    for (const qt of queryTokens) {
      const hit = prodTokens.some(
        (pt) =>
          pt === qt ||
          (qt.length >= 4 && pt.startsWith(qt)) ||
          (pt.length >= 4 && qt.startsWith(pt))
      );
      if (hit) matchedQueryTokens++;
    }

    if (matchedQueryTokens === 0) continue;

    const queryCoverage = matchedQueryTokens / queryTokens.length;
    const prodCoverage = matchedQueryTokens / prodTokens.length;
    const score = queryCoverage * 0.65 + prodCoverage * 0.35;

    // Require strong token match so unrelated items never match randomly
    // e.g., "coca" matches "Coca-Cola 2L Retornable" (queryCoverage=1.0, score>=0.70)
    // "ramo flores" against "Tomate perita" -> matchedQueryTokens=0 -> never matches
    if (score >= 0.55 && queryCoverage >= 0.5 && score > bestScore) {
      bestScore = score;
      bestProduct = prod;
    }
  }

  return bestProduct;
}

function inferCategory(text: string, type: 'venta' | 'compra' | 'gasto'): string {
  const norm = normalizeText(text);
  if (type === 'gasto') {
    if (norm.includes('luz') || norm.includes('agua') || norm.includes('gas') || norm.includes('internet') || norm.includes('telefono')) {
      return 'Servicios';
    }
    if (norm.includes('alquiler') || norm.includes('renta')) return 'Alquiler';
    if (norm.includes('flete') || norm.includes('transporte') || norm.includes('pasaje') || norm.includes('taxi')) {
      return 'Fletes / Transporte';
    }
    return 'Gastos Operativos';
  }
  if (norm.includes('coca') || norm.includes('refresco') || norm.includes('soda') || norm.includes('jugo') || norm.includes('agua') || norm.includes('cerveza')) {
    return 'Bebidas';
  }
  if (norm.includes('leche') || norm.includes('queso') || norm.includes('yogur') || norm.includes('mantequilla') || norm.includes('pil')) {
    return 'Lácteos';
  }
  if (norm.includes('carne') || norm.includes('pollo') || norm.includes('chuleta') || norm.includes('salchicha')) {
    return 'Carnes';
  }
  if (norm.includes('tomate') || norm.includes('papa') || norm.includes('cebolla') || norm.includes('platano') || norm.includes('manzana') || norm.includes('naranja') || norm.includes('verdura') || norm.includes('fruta')) {
    return 'Verduras / Frutas';
  }
  if (norm.includes('pan') || norm.includes('galleta') || norm.includes('queque') || norm.includes('torta')) {
    return 'Panadería / Snacks';
  }
  if (type === 'compra') return 'Mercadería';
  return 'Abarrotes';
}

function parseSingleSegment(
  rawSegment: string,
  index: number,
  type: 'venta' | 'compra' | 'gasto',
  inventory: Product[]
): ParsedVoiceItem | null {
  let seg = rawSegment.trim();
  if (!seg) return null;

  // Strip leading verbs & filler words from this segment
  seg = seg.replace(
    /^(?:registrar|anotar|anota|anotame|poner|pon|hacer|una?\s+venta\s+de|venta\s+de|vend[ií]|vendido|cobr[eé]|una?\s+compra\s+de|compra\s+de|compr[eé]|un\s+gasto\s+de|gasto\s+de|pagu[eé]|pago\s+de|llev[oó]|dame|tambien|también|ademas|además|mas|más)\s+/i,
    ''
  ).trim();

  if (!seg) return null;

  // 1. Extract EXPLICIT PRICE first so price digits are NEVER confused with quantity!
  let spokenUnitPrice: number | null = null;
  let spokenTotalPrice: number | null = null;

  // 1a. Unit price patterns:
  // "a 14 bs", "a 6.50 bolivianos", "de a 5 bs", "a 10 cada uno", "10 bs c/u", "a 8 el kilo", "a 14" (at end of segment)
  const unitPricePatterns: RegExp[] = [
    /(?:de\s+)?a\s+(\d+(?:[.,]\d+)?)\s*(?:bs\.?|bolivianos?|pesos?|lucas?)?\s*(?:cada\s+(?:uno|una|u\.?)|c\/u|el\s+(?:kilo|kg|litro|paquete|unidad)|la\s+unidad|por\s+unidad)/i,
    /(\d+(?:[.,]\d+)?)\s*(?:bs\.?|bolivianos?|pesos?|lucas?)\s*(?:cada\s+(?:uno|una|u\.?)|c\/u|el\s+(?:kilo|kg|litro)|la\s+unidad)/i,
    /(?:de\s+)?a\s+(\d+(?:[.,]\d+)?)\s*(?:bs\.?|bolivianos?|pesos?|lucas?)\b/i,
    /(?:de\s+)?a\s+(\d+(?:[.,]\d+)?)\s*$/i,
  ];

  for (const regex of unitPricePatterns) {
    const m = seg.match(regex);
    if (m) {
      spokenUnitPrice = parseFloat(m[1].replace(',', '.'));
      seg = seg.replace(m[0], ' ').replace(/\s+/g, ' ').trim();
      break;
    }
  }

  // 1b. Total price patterns (if no unit price was found):
  // "por 70 bs", "en 25 bolivianos", "de 45 bolivianos", "70 bs", "25 pesos"
  if (spokenUnitPrice === null) {
    const totalPricePatterns: RegExp[] = [
      /(?:por|en|de)\s+(\d+(?:[.,]\d+)?)\s*(?:bs\.?|bolivianos?|pesos?|lucas?)\b/i,
      /(\d+(?:[.,]\d+)?)\s*(?:bs\.?|bolivianos?|pesos?|lucas?)\b/i,
      /\b(?:por|en)\s+(\d+(?:[.,]\d+)?)\s*$/i,
    ];

    for (const regex of totalPricePatterns) {
      const m = seg.match(regex);
      if (m) {
        spokenTotalPrice = parseFloat(m[1].replace(',', '.'));
        seg = seg.replace(m[0], ' ').replace(/\s+/g, ' ').trim();
        break;
      }
    }
  }

  // 2. Extract QUANTITY & UNIT (prioritize at the start of segment so "2 Coca-Cola 2L" -> qty=2, name="Coca-Cola 2L")
  let quantity = 1;
  let unit = 'ud';

  const leadingQtyRegex = /^(\d+(?:[.,]\d+)?)\s*(kg|kilos?|kilogramos?|g|gr|gramos?|l|lt|lts|litros?|uds?|unidades?|paquetes?|paq\.?|bolsas?|cajas?|botellas?|latas?|frascos?|sobres?|tarros?|libras?)?\b(?:\s+de\b)?/i;
  const leadingMatch = seg.match(leadingQtyRegex);

  if (leadingMatch) {
    const parsedQty = parseFloat(leadingMatch[1].replace(',', '.'));
    if (!isNaN(parsedQty) && parsedQty > 0) {
      quantity = parsedQty;
      if (leadingMatch[2]) {
        unit = normalizeUnit(leadingMatch[2]);
      }
      seg = seg.slice(leadingMatch[0].length).trim();
    }
  } else {
    // Check if there is an embedded quantity with explicit unit NOT attached to product size like "de 3 kilos"
    const embeddedQtyRegex = /\b(\d+(?:[.,]\d+)?)\s*(kg|kilos?|kilogramos?|litros?|uds?|unidades?|paquetes?|bolsas?|cajas?|botellas?|latas?)\b/i;
    const embMatch = seg.match(embeddedQtyRegex);
    if (embMatch) {
      // Only treat as quantity if it's NOT a size like "2 litros" after "coca-cola" when we already have text before it
      const before = seg.slice(0, embMatch.index || 0).trim();
      const isLikelySize = before.length > 0 && /^(litros?|l|ml|gr|g)$/i.test(embMatch[2]);
      if (!isLikelySize) {
        const parsedQty = parseFloat(embMatch[1].replace(',', '.'));
        if (!isNaN(parsedQty) && parsedQty > 0) {
          quantity = parsedQty;
          unit = normalizeUnit(embMatch[2]);
          seg = (seg.slice(0, embMatch.index || 0) + ' ' + seg.slice((embMatch.index || 0) + embMatch[0].length))
            .replace(/\s+/g, ' ')
            .trim();
        }
      }
    }
  }

  // 3. Clean product name
  let cleanName = seg
    .replace(/^(?:de|del|la|el|los|las|por|para|en)\s+/i, '')
    .replace(/\s+(?:de|del|por|para|en|a)$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleanName && spokenTotalPrice === null && spokenUnitPrice === null) {
    return null;
  }

  // 4. Try strict inventory match (only for venta / compra)
  const matchedProduct = type !== 'gasto' ? matchProductInInventory(cleanName, inventory) : undefined;

  let finalName = cleanName;
  let finalCategory = inferCategory(cleanName || rawSegment, type);
  let finalUnit = unit;
  let matchedProductId: string | null = null;
  let unitPrice: number | null = null;
  let subtotal: number | null = null;
  let priceSource: PriceSource = 'missing';

  if (matchedProduct) {
    finalName = matchedProduct.name;
    finalCategory = matchedProduct.category;
    finalUnit = unit !== 'ud' ? unit : matchedProduct.unit;
    matchedProductId = matchedProduct.id;
  } else if (finalName) {
    if (type === 'gasto' && !normalizeText(finalName).startsWith('pago') && !normalizeText(finalName).startsWith('gasto')) {
      finalName = `Pago de ${finalName}`;
    } else {
      finalName = finalName.charAt(0).toUpperCase() + finalName.slice(1);
    }
  } else {
    finalName = type === 'venta' ? 'Venta de mostrador' : type === 'compra' ? 'Compra de mercadería' : 'Gasto general';
  }

  // 5. Compute exact price — NEVER invent random prices!
  if (spokenUnitPrice !== null && spokenUnitPrice > 0) {
    unitPrice = roundMoney(spokenUnitPrice);
    subtotal = roundMoney(unitPrice * quantity);
    priceSource = 'spoken_unit';
  } else if (spokenTotalPrice !== null && spokenTotalPrice > 0) {
    subtotal = roundMoney(spokenTotalPrice);
    unitPrice = quantity > 0 ? roundMoney(spokenTotalPrice / quantity) : subtotal;
    priceSource = 'spoken_total';
  } else if (matchedProduct && matchedProduct.price > 0) {
    // For compras, use cost if available, else price
    const refPrice = type === 'compra' && matchedProduct.cost > 0 ? matchedProduct.cost : matchedProduct.price;
    unitPrice = roundMoney(refPrice);
    subtotal = roundMoney(unitPrice * quantity);
    priceSource = 'inventory';
  } else {
    // Unknown price -> keep null so UI asks the user instead of putting random numbers!
    unitPrice = null;
    subtotal = null;
    priceSource = 'missing';
  }

  return {
    id: `voice-item-${Date.now()}-${index}`,
    name: finalName,
    quantity,
    unit: finalUnit,
    unitPrice,
    subtotal,
    category: finalCategory,
    matchedProductId,
    priceSource,
  };
}

export function parseVoiceCommandLocally(
  rawTranscript: string,
  inventory: Product[] = []
): ParsedVoiceCommand {
  const original = rawTranscript.trim();
  const normOriginal = normalizeText(original);

  // 1. Determine transaction type
  let type: 'venta' | 'compra' | 'gasto' = 'venta';
  if (
    /\b(gasto|gaste|pague|pago|luz|agua|alquiler|flete|pasaje|internet)\b/.test(normOriginal) &&
    !/\b(venta|vendi|cobre)\b/.test(normOriginal)
  ) {
    type = 'gasto';
  } else if (
    /\b(compra|compre|adquisicion|mercaderia|pedido|abasteci)\b/.test(normOriginal) &&
    !/\b(venta|vendi|cobre)\b/.test(normOriginal)
  ) {
    type = 'compra';
  }

  // 2. Payment method & fiado detection
  const metodoPago: 'efectivo' | 'qr' =
    normOriginal.includes('qr') || normOriginal.includes('transferencia') ? 'qr' : 'efectivo';

  const esFiado =
    /\b(fiad[oa]s?|fia|credito|me debe|anotale|anota a)\b/.test(normOriginal);

  let clienteFiado: string | null = null;
  let workingText = original;

  // Strip payment method phrases FIRST so they don't become part of client or product names
  workingText = workingText
    .replace(/\b(?:con|por|en|via|vía)\s+(?:qr|transferencia|efectivo|contado)\b/gi, ' ')
    .replace(/\b(?:qr|transferencia)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (esFiado) {
    const matchCliente = workingText.match(
      /\b(?:fiad[oa]\s+)?(?:a|para)\s+((?:don|doña|dona|sr\.?|sra\.?)\s+[a-záéíóúñ]+(?:\s+[a-záéíóúñ]+)?|[a-záéíóúñ]+)/i
    );
    if (matchCliente) {
      clienteFiado = matchCliente[1].trim();
      workingText = workingText.replace(matchCliente[0], ' ');
    }
    workingText = workingText.replace(/\b(?:al\s+fiado|fiada|fiado|a\s+cr[eé]dito)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  }

  // 3. Extract optional global total at end ("en total 50 bs", "todo por 45 bs")
  let globalTotal: number | null = null;
  const globalTotalMatch = workingText.match(
    /(?:en\s+total|todo\s+por|total(?:\s+de)?)\s+(\d+(?:[.,]\d+)?)\s*(?:bs\.?|bolivianos?|pesos?)?\s*$/i
  );
  if (globalTotalMatch) {
    globalTotal = parseFloat(globalTotalMatch[1].replace(',', '.'));
    workingText = workingText.replace(globalTotalMatch[0], ' ').trim();
  }

  // 4. Convert Spanish number words BEFORE splitting on "y"
  const numberedText = replaceSpanishNumbers(workingText);

  // 5. Split into multiple product segments
  // Avoid splitting "pan y mantequilla" only? Actually those ARE 2 items.
  // Split on commas, semicolons, " más ", " también ", " además ", " y ", " e "
  const rawSegments = numberedText
    .split(/(?:\s*[,;]\s*|\s+(?:y|e|más|mas|también|tambien|además|ademas)\s+)/i)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const items: ParsedVoiceItem[] = [];
  rawSegments.forEach((seg, idx) => {
    const parsed = parseSingleSegment(seg, idx, type, inventory);
    if (parsed) {
      items.push(parsed);
    }
  });

  // Fallback if everything was stripped
  if (items.length === 0) {
    items.push({
      id: `voice-item-${Date.now()}-0`,
      name: type === 'venta' ? 'Venta de mostrador' : type === 'compra' ? 'Compra de mercadería' : 'Gasto general',
      quantity: 1,
      unit: 'ud',
      unitPrice: globalTotal,
      subtotal: globalTotal,
      category: inferCategory(original, type),
      matchedProductId: null,
      priceSource: globalTotal ? 'spoken_total' : 'missing',
    });
  } else if (globalTotal !== null && globalTotal > 0) {
    // If user said a global total and there is 1 item without price, apply it cleanly
    if (items.length === 1 && items[0].subtotal === null) {
      items[0].subtotal = roundMoney(globalTotal);
      items[0].unitPrice = items[0].quantity > 0 ? roundMoney(globalTotal / items[0].quantity) : globalTotal;
      items[0].priceSource = 'spoken_total';
    } else {
      // If exactly one item is missing a price and the rest have known prices, compute the exact remainder
      const missingItems = items.filter((it) => it.subtotal === null);
      const knownSum = items.reduce((acc, it) => acc + (it.subtotal || 0), 0);
      if (missingItems.length === 1 && globalTotal > knownSum) {
        const rem = roundMoney(globalTotal - knownSum);
        missingItems[0].subtotal = rem;
        missingItems[0].unitPrice = missingItems[0].quantity > 0 ? roundMoney(rem / missingItems[0].quantity) : rem;
        missingItems[0].priceSource = 'spoken_total';
      }
    }
  }

  const totalAmount = roundMoney(items.reduce((acc, it) => acc + (it.subtotal || 0), 0));
  const totalQty = items.reduce((acc, it) => acc + it.quantity, 0);
  const hasMissingPrices = items.some((it) => it.unitPrice === null || it.unitPrice <= 0);

  const title =
    items.length === 1
      ? `${items[0].quantity} ${items[0].unit}. ${items[0].name}`
      : items.map((it) => `${it.quantity} ${it.name}`).join(' + ');

  const primaryCategory = items[0]?.category || 'Abarrotes';

  const allHigh = items.every((it) => it.priceSource !== 'missing');
  const confidence: 'high' | 'medium' | 'low' = allHigh
    ? 'high'
    : items.some((it) => it.priceSource !== 'missing')
    ? 'medium'
    : 'low';

  return {
    type,
    items,
    title,
    category: primaryCategory,
    amount: totalAmount,
    qty: totalQty,
    unit: items.length === 1 ? items[0].unit : 'ud',
    matchedProductId: items.length === 1 ? items[0].matchedProductId : null,
    metodoPago,
    esFiado,
    clienteFiado,
    hasMissingPrices,
    confidence,
  };
}
