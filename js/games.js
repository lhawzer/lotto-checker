// Game definitions, draw schedule and the logic that compares a ticket line
// with the winning combination.

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const DAILY_TIMES = ['2PM', '5PM', '9PM'];

// kind:
//   pick   – choose N different numbers, order does not matter (6/42 … 6/58)
//   digits – N digits, exact order (6D, 4D)
//   order  – N numbers, straight (exact order) or rambolito (any order) (3D, 2D)
// days: weekdays the game is drawn (0 = Sunday), Manila time.
export const GAMES = {
  '6/58': { id: '6/58', name: 'Ultra Lotto 6/58', short: '6/58', kind: 'pick', count: 6, min: 1, max: 58, days: [0, 2, 5] },
  '6/55': { id: '6/55', name: 'Grand Lotto 6/55', short: '6/55', kind: 'pick', count: 6, min: 1, max: 55, days: [1, 3, 6] },
  '6/49': { id: '6/49', name: 'Superlotto 6/49', short: '6/49', kind: 'pick', count: 6, min: 1, max: 49, days: [0, 2, 4] },
  '6/45': { id: '6/45', name: 'Megalotto 6/45', short: '6/45', kind: 'pick', count: 6, min: 1, max: 45, days: [1, 3, 5] },
  '6/42': { id: '6/42', name: 'Lotto 6/42', short: '6/42', kind: 'pick', count: 6, min: 1, max: 42, days: [2, 4, 6] },
  '6D':   { id: '6D', name: '6D Lotto', short: '6D', kind: 'digits', count: 6, min: 0, max: 9, days: [2, 4, 6] },
  '4D':   { id: '4D', name: '4D Lotto', short: '4D', kind: 'digits', count: 4, min: 0, max: 9, days: [1, 3, 5] },
  '3D':   { id: '3D', name: '3D Lotto (Swertres)', short: '3D', kind: 'order', count: 3, min: 0, max: 9, days: ALL_DAYS, times: DAILY_TIMES },
  '2D':   { id: '2D', name: '2D Lotto (EZ2)', short: '2D', kind: 'order', count: 2, min: 1, max: 31, days: ALL_DAYS, times: DAILY_TIMES },
};

export const GAME_ORDER = ['6/58', '6/55', '6/49', '6/45', '6/42', '6D', '4D', '3D', '2D'];

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const pad2 = (n) => String(n).padStart(2, '0');

export function ymd(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function parseYmd(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function formatDate(s) {
  if (!s) return '';
  return parseYmd(s).toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

// A Date whose local fields (getHours, getDay, …) read as Manila wall-clock time.
function manilaNow(now = new Date()) {
  const utc = now.getTime() + now.getTimezoneOffset() * 60000;
  return new Date(utc + 8 * 3600000);
}

// Most recent draw whose results should be out (15 minutes after draw time).
export function latestDraw(gameId, now = new Date()) {
  const g = GAMES[gameId];
  const m = manilaNow(now);
  const mins = m.getHours() * 60 + m.getMinutes();
  if (g.times) {
    const slots = [[14, '2PM'], [17, '5PM'], [21, '9PM']];
    for (let i = slots.length - 1; i >= 0; i--) {
      if (mins >= slots[i][0] * 60 + 15) return { date: ymd(m), time: slots[i][1] };
    }
    const y = new Date(m);
    y.setDate(y.getDate() - 1);
    return { date: ymd(y), time: '9PM' };
  }
  const d = new Date(m);
  if (mins < 21 * 60 + 15) d.setDate(d.getDate() - 1);
  for (let i = 0; i < 8; i++) {
    if (g.days.includes(d.getDay())) return { date: ymd(d), time: '' };
    d.setDate(d.getDate() - 1);
  }
  return { date: ymd(m), time: '' };
}

export function isDrawDay(gameId, dateStr) {
  return GAMES[gameId].days.includes(parseYmd(dateStr).getDay());
}

export function drawDaysText(gameId) {
  const g = GAMES[gameId];
  if (g.days.length === 7) return 'daily at 2PM, 5PM and 9PM';
  return g.days.map((d) => DAY_NAMES[d]).join(', ') + ' at 9PM';
}

export function resultKey(gameId, date, time) {
  return `${gameId}|${date}|${time || ''}`;
}

export function needsTime(gameId) {
  return Boolean(GAMES[gameId].times);
}

// Validate one line of numbers. Returns an error string or null.
export function validateLine(gameId, nums) {
  const g = GAMES[gameId];
  if (nums.length !== g.count || nums.some((n) => n === null || Number.isNaN(n))) {
    return `Enter all ${g.count} ${g.kind === 'digits' || gameId === '3D' ? 'digits' : 'numbers'}.`;
  }
  if (nums.some((n) => n < g.min || n > g.max)) {
    return `Each number must be from ${g.min} to ${g.max}.`;
  }
  if (g.kind === 'pick' && new Set(nums).size !== nums.length) {
    return 'The same number appears twice.';
  }
  return null;
}

const PICK_TIERS = { 6: 'Jackpot', 5: '2nd prize (5 numbers)', 4: '3rd prize (4 numbers)', 3: '4th prize (3 numbers)' };

// Compare one ticket line with the winning numbers.
// Returns { status: 'win' | 'maybe' | 'lose', label, hits: boolean[] }
export function checkLine(gameId, picks, winning) {
  const g = GAMES[gameId];

  if (g.kind === 'pick') {
    const hits = picks.map((n) => winning.includes(n));
    const count = hits.filter(Boolean).length;
    if (count >= 3) return { status: 'win', label: PICK_TIERS[count], hits, count };
    return { status: 'lose', label: count === 1 ? '1 number matched' : `${count} numbers matched`, hits, count };
  }

  if (g.kind === 'digits') {
    const n = g.count;
    if (picks.every((d, i) => d === winning[i])) {
      return { status: 'win', label: 'Jackpot — all digits in exact order', hits: picks.map(() => true), count: n };
    }
    let fromRight = 0;
    while (fromRight < n && picks[n - 1 - fromRight] === winning[n - 1 - fromRight]) fromRight++;
    let fromLeft = 0;
    while (fromLeft < n && picks[fromLeft] === winning[fromLeft]) fromLeft++;
    const best = Math.max(fromLeft, fromRight);
    const hits = picks.map((_, i) => (fromRight >= fromLeft ? i >= n - fromRight : i < fromLeft));
    if (best >= 2) {
      const side = fromRight >= fromLeft ? 'last' : 'first';
      return {
        status: 'maybe',
        label: `${side === 'last' ? 'Last' : 'First'} ${best} digits match in exact order — may qualify for a lower prize`,
        hits,
        count: best,
      };
    }
    return { status: 'lose', label: 'No digits matched in order', hits, count: best };
  }

  // order: 3D / 2D
  const straight = picks.every((d, i) => d === winning[i]);
  if (straight) return { status: 'win', label: 'Straight — exact order', hits: picks.map(() => true), count: picks.length };
  const a = [...picks].sort((x, y) => x - y).join(',');
  const b = [...winning].sort((x, y) => x - y).join(',');
  if (a === b) {
    return { status: 'win', label: 'Rambolito — any order (wins only if you played rambolito)', hits: picks.map(() => true), count: picks.length };
  }
  const hits = picks.map((d, i) => d === winning[i]);
  return { status: 'lose', label: 'Not a winning combination', hits, count: hits.filter(Boolean).length };
}

// Overall status for a ticket given the stored results map.
export function ticketOutcome(ticket, results) {
  const res = results[resultKey(ticket.game, ticket.date, ticket.time)];
  if (!res) return { status: 'pending', result: null, lines: [] };
  const lines = ticket.lines.map((l) => checkLine(ticket.game, l, res.numbers));
  const status = lines.some((l) => l.status === 'win') ? 'win' : lines.some((l) => l.status === 'maybe') ? 'maybe' : 'lose';
  return { status, result: res, lines };
}
