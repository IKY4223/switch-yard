import type { PiiMatch } from './types';

export interface PiiMaskResult {
  masked: string;
  redactedCount: number;
  matches: PiiMatch[];
}

const API_KEY_PATTERN = /\b(?:sk|gsk|or|pk|rk)[-_][A-Za-z0-9_-]{12,}\b/g;
const EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const CARD_PATTERN = /\b(?:\d[ -]?){15,16}\b/g;
const PHONE_PATTERN = /(?:\+?\d{1,3}[\s-]?)?(?:\(?\d{2,4}\)?[\s-]?)\d{3}[\s-]?\d{2}[\s-]?\d{2}\b/g;
const TAX_ID_PATTERN = /(?<![A-Za-zА-Яа-яЁё0-9])(?:INN|ИНН|TIN|PINFL|ПИНФЛ)(?:\s+[A-Za-zА-Яа-яЁё]{2,20})?[:\s#-]*(\d{9,14})(?![A-Za-zА-Яа-яЁё0-9])/gi;

function isLikelyCardNumber(raw: string): boolean {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 15 || digits.length > 16) return false;
  // Luhn check reduces false positives on tracking numbers.
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = Number(digits[i]);
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

/**
 * Deterministic, side-effect-free PII redaction before text reaches any external LLM.
 * Masks API keys, card numbers, emails, phone numbers, and tax/national IDs.
 */
export function maskPii(input: string, enabled = true): PiiMaskResult {
  if (!enabled || !input) {
    return { masked: input, redactedCount: 0, matches: [] };
  }

  const matches: PiiMatch[] = [];
  const counters: Record<PiiMatch['type'], number> = {
    api_key: 0,
    card: 0,
    email: 0,
    phone: 0,
    tax_id: 0,
  };

  const nextToken = (type: PiiMatch['type'], original: string): string => {
    counters[type] += 1;
    const label = type.toUpperCase();
    const token = `[${label}_${counters[type]}]`;
    matches.push({ type, original, token });
    return token;
  };

  let output = input;

  output = output.replace(API_KEY_PATTERN, (match) => nextToken('api_key', match));

  output = output.replace(TAX_ID_PATTERN, (full, digits: string) => {
    const token = nextToken('tax_id', digits);
    return full.replace(digits, token);
  });

  output = output.replace(CARD_PATTERN, (match) => {
    if (!isLikelyCardNumber(match)) return match;
    return nextToken('card', match.trim());
  });

  output = output.replace(EMAIL_PATTERN, (match) => nextToken('email', match));

  output = output.replace(PHONE_PATTERN, (match) => {
    const digits = match.replace(/\D/g, '');
    if (digits.length < 9 || digits.length > 15) return match;
    // Skip strings already transformed into placeholders
    if (match.includes('[')) return match;
    return nextToken('phone', match.trim());
  });

  return {
    masked: output,
    redactedCount: matches.length,
    matches,
  };
}
