// Turns OCR text from a ticket photo or a results screenshot into structured data.
// OCR is never perfect, so everything parsed here is shown to the user to confirm.

import { GAMES, pad2 } from './games.js?v=6';

const SLASH = '\\s*[\\/|lI1\\\\]\\s*';
const GAME_PATTERNS = [
  ['6/58', new RegExp(`6${SLASH}58|ULTRA`, 'i')],
  ['6/55', new RegExp(`6${SLASH}55|GRAND\\s*LOTTO`, 'i')],
  ['6/49', new RegExp(`6${SLASH}49|SUPER\\s*LOTTO`, 'i')],
  ['6/45', new RegExp(`6${SLASH}45|MEGA\\s*LOTTO`, 'i')],
  ['6/42', new RegExp(`6${SLASH}42`, 'i')],
  ['6D', /\b6\s?D\b|6D\s*LOTTO/i],
  ['4D', /\b4\s?D\b|4D\s*LOTTO/i],
  ['3D', /\b3\s?D\b|SWERTRES|SUERTRES/i],
  ['2D', /\b2\s?D\b|EZ\s?2/i],
];

export function detectGame(text) {
  let best = null;
  for (const [id, re] of GAME_PATTERNS) {
    const m = re.exec(text);
    if (m && (best === null || m.index < best.index)) best = { id, index: m.index, end: m.index + m[0].length };
  }
  return best;
}

const MONTHS = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };
const MON = '(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*\\.?';

function mkDate(y, m, d) {
  y = Number(y);
  if (y < 100) y += 2000;
  m = Number(m);
  d = Number(d);
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(y, m - 1, d);
  if (dt.getMonth() !== m - 1) return null;
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

// All dates found in a piece of text, as YYYY-MM-DD.
export function findDates(text) {
  const out = [];
  const t = text.toUpperCase();
  let m;
  const reMonFirst = new RegExp(`\\b${MON}[\\s\\-\\/]*(\\d{1,2})(?:ST|ND|RD|TH)?,?[\\s\\-\\/,]*(\\d{4}|\\d{2})\\b`, 'g');
  while ((m = reMonFirst.exec(t))) out.push(mkDate(m[3], MONTHS[m[1]], m[2]));
  const reDayFirst = new RegExp(`\\b(\\d{1,2})[\\s\\-\\/]*${MON}[\\s\\-\\/,]*(\\d{4}|\\d{2})\\b`, 'g');
  while ((m = reDayFirst.exec(t))) out.push(mkDate(m[3], MONTHS[m[2]], m[1]));
  const reIso = /\b(20\d{2})[\/\-.](\d{1,2})[\/\-.](\d{1,2})\b/g;
  while ((m = reIso.exec(t))) out.push(mkDate(m[1], m[2], m[3]));
  // Numeric dates in the Philippines are written MM/DD/YYYY; fall back to DD/MM if the first part is > 12.
  const reNum = /\b(\d{1,2})([\/\-.])(\d{1,2})\2(20\d{2}|\d{2})\b/g;
  while ((m = reNum.exec(t))) {
    // Skip pieces of a lotto combination like "02-09-17-30-38-46".
    const before = t.slice(Math.max(0, m.index - 3), m.index);
    const after = t.slice(m.index + m[0].length, m.index + m[0].length + 3);
    if (m[2] !== '/' && (/\d\s*[-.]\s*$/.test(before) || /^\s*[-.]\s*\d/.test(after))) continue;
    if (m[2] === '-' && m[4].length === 2) continue;
    const a = Number(m[1]);
    out.push(a > 12 ? mkDate(m[4], m[3], m[1]) : mkDate(m[4], m[1], m[3]));
  }
  return out.filter(Boolean);
}

// The draw date on a ticket: prefer a date on a line mentioning DRAW, else the latest date
// (a ticket's print date is never after its draw date).
export function findDrawDate(text) {
  for (const line of text.split('\n')) {
    if (/DRAW/i.test(line)) {
      const d = findDates(line);
      if (d.length) return d.sort().pop();
    }
  }
  const all = findDates(text);
  return all.length ? all.sort().pop() : null;
}

export function findTime(text) {
  const m = /\b([259])\s*[:.]?\s*(?:00)?\s*P\.?\s*M\b/i.exec(text);
  return m ? `${m[1]}PM` : null;
}

// Fix common OCR confusions inside tokens that are clearly meant to be numbers.
function fixToken(tok) {
  if (!/\d/.test(tok) || !/^[0-9OoQDIl|SB]+$/.test(tok)) return tok;
  return tok.replace(/[OoQD]/g, '0').replace(/[Il|]/g, '1').replace(/S/g, '5').replace(/B/g, '8');
}

const SKIP_LINE = /₱|PHP|\bP\s?\d|PESO|TOTAL|AMOUNT|PRICE|DATE|TIME|TRANS|SERIAL|TICKET\s*NO|\bNO\.|#|:|\d{1,2}[\/.]\d{1,2}[\/.]\d{2,4}|\d+\.\d{2}\b/i;

function stripLabel(line) {
  // Ticket lines usually start with a bet label: "A.", "B)", "C -"
  return line.replace(/^\s*[A-J](?:\s*[.):\-]|\s+(?=\d))\s*/i, ' ');
}

function lineTokens(line) {
  return line.split(/[\s\-–—,;*]+/).map(fixToken).filter(Boolean);
}

function pickLinesFrom(text, game) {
  const lines = [];
  for (const raw of text.split('\n')) {
    if (SKIP_LINE.test(raw)) continue;
    const toks = lineTokens(stripLabel(raw));
    const nums = [];
    let junk = 0;
    for (const tok of toks) {
      const t = tok.replace(/[.)]$/, '');
      if (/^\d{1,2}$/.test(t)) nums.push(Number(t));
      else if (/^\d+$/.test(t) && t.length % 2 === 0 && t.length <= 12) {
        // "0512" → 05 12 (OCR dropped the space)
        for (let i = 0; i < t.length; i += 2) nums.push(Number(t.slice(i, i + 2)));
      } else if (/\d/.test(t)) junk++;
    }
    if (junk > 1) continue;
    let pick = nums.filter((n) => n >= game.min && n <= game.max);
    if (pick.length !== nums.length && nums.length - pick.length > 1) continue;
    if (pick.length === game.count + 1) pick = pick.slice(1);
    if (pick.length !== game.count) continue;
    if (new Set(pick).size !== pick.length) continue;
    lines.push(pick);
  }
  return lines;
}

function digitLinesFrom(text, game) {
  const lines = [];
  for (const raw of text.split('\n')) {
    if (SKIP_LINE.test(raw)) continue;
    let line = stripLabel(raw).toUpperCase();
    // Drop a trailing bet-type marker (S = straight, R = rambolito, etc.)
    line = line.replace(/\b(STRAIGHT|STR|S|RAMB\w*|RAMBOLITO|R\d*|LP|LUCKY\s*PICK)\b.*$/, ' ');
    const toks = lineTokens(line);
    if (!toks.length || toks.some((t) => !/^\d+$/.test(t))) continue;
    if (game.id === '2D') {
      const nums = toks.flatMap((t) => (t.length === 4 ? [t.slice(0, 2), t.slice(2)] : [t])).map(Number);
      if (nums.length === 2 && nums.every((n) => n >= 1 && n <= 31)) lines.push(nums);
      continue;
    }
    const digits = toks.join('');
    if (digits.length === game.count && (toks.length === 1 || toks.every((t) => t.length === 1))) {
      lines.push(digits.split('').map(Number));
    }
  }
  return lines;
}

export function parseTicketText(text, forcedGame) {
  const det = detectGame(text);
  const gameId = forcedGame || (det && det.id) || null;
  const game = gameId ? GAMES[gameId] : null;
  let lines = [];
  if (game) {
    // Don't let the game name itself (e.g. "6/58") be read as numbers.
    const body = det ? text.slice(0, det.index) + ' \n' + text.slice(det.end) : text;
    lines = game.kind === 'pick' ? pickLinesFrom(body, game) : digitLinesFrom(body, game);
  }
  return {
    game: gameId,
    date: findDrawDate(text),
    time: findTime(text),
    lines: lines.slice(0, 10),
  };
}

// Results screenshot (PCSO results table, news post, TV infographic …).
// Returns [{ game, numbers, date, time }]
export function parseResultsText(text) {
  const rows = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const fallbackDate = findDrawDate(text);
  const found = [];
  const seen = new Set();
  for (let i = 0; i < rows.length; i++) {
    const det = detectGame(rows[i]);
    if (!det) continue;
    const game = GAMES[det.id];
    let numbers = null;
    let date = findDates(rows[i])[0] || null;
    let time = findTime(rows[i]);
    // Look at the rest of this line, then the next two lines, for the combination.
    const candidates = [rows[i].slice(det.end), rows[i + 1] || '', rows[i + 2] || ''];
    for (let c = 0; c < candidates.length && !numbers; c++) {
      if (c > 0 && detectGame(candidates[c])) break;
      numbers = comboFrom(candidates[c], game);
      if (numbers && c > 0) {
        date = date || findDates(candidates[c])[0] || null;
        time = time || findTime(candidates[c]);
      }
    }
    if (!numbers) continue;
    const r = { game: det.id, numbers, date: date || fallbackDate, time: game.times ? time : '' };
    const key = `${r.game}|${r.date}|${r.time}|${r.numbers.join('-')}`;
    if (!seen.has(key)) {
      seen.add(key);
      found.push(r);
    }
  }
  return found;
}

function comboFrom(s, game) {
  const clean = s
    .toUpperCase()
    .replace(/\b\d{1,2}[\/.]\d{1,2}[\/.]\d{2,4}\b/g, ' ') // dates
    .replace(/[\d,]+\.\d{2}\b/g, ' ') // money
    .replace(/\b[259]\s*[:.]?\s*(?:00)?\s*P\.?\s*M\b/g, ' '); // draw time
  const width = game.kind === 'pick' || game.id === '2D' ? '\\d{1,2}' : '\\d';
  const dashed = new RegExp(`(?:^|[^\\d])(${width}(?:\\s*[-–]\\s*${width}){${game.count - 1}})(?!\\d)`).exec(clean);
  let nums = null;
  if (dashed) nums = dashed[1].split(/\s*[-–]\s*/).map(Number);
  else {
    const toks = clean.split(/[^0-9OoQIl|]+/).map(fixToken).filter((t) => /^\d+$/.test(t));
    if (game.kind === 'pick' || game.id === '2D') {
      const n = toks.filter((t) => t.length <= 2).map(Number);
      if (n.length >= game.count) nums = n.slice(0, game.count);
    } else {
      const joined = toks.length === 1 ? toks[0] : toks.every((t) => t.length === 1) ? toks.join('') : '';
      if (joined.length === game.count) nums = joined.split('').map(Number);
    }
  }
  if (!nums || nums.length !== game.count) return null;
  if (nums.some((n) => n < game.min || n > game.max)) return null;
  if (game.kind === 'pick' && new Set(nums).size !== nums.length) return null;
  return nums;
}
