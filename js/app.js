import {
  GAMES, GAME_ORDER, latestDraw, isDrawDay, drawDaysText, resultKey, validateLine,
  ticketOutcome, formatDate, pad2, nextDraw, TAX_THRESHOLD,
} from './games.js?v=5';
import { parseTicketText, parseResultsText } from './parse.js?v=5';
import { recognize, loadImage, thumbnail } from './ocr.js?v=5';

const $ = (sel, el = document) => el.querySelector(sel);
const LABELS = 'ABCDEFGHIJ';
const STORE_KEY = 'lotto-checker-ph.v1';

// ---------- storage ----------
function loadState() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY));
    if (s && s.results && Array.isArray(s.tickets)) return s;
  } catch (_) { /* private mode / corrupt */ }
  return { results: {}, tickets: [], lastGame: '6/58' };
}
let state = loadState();
function save() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
  } catch (_) {
    toast('Could not save on this device (storage full or private mode).');
  }
}

// ---------- helpers ----------
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
}

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null) e.append(c);
  return e;
}

const fmtNum = (gameId, n) => (GAMES[gameId].kind === 'pick' || gameId === '2D' ? pad2(n) : String(n));

function balls(gameId, nums, hits, cls = '') {
  return el('div', { class: 'balls' }, nums.map((n, i) =>
    el('span', { class: `ball ${cls} ${hits && hits[i] ? 'hit' : ''}`.trim(), text: fmtNum(gameId, n) })));
}

function drawLabel(gameId, date, time) {
  return `${GAMES[gameId].name} · ${formatDate(date)}${time ? ' · ' + time : ''}`;
}

const peso = (n) => '₱' + Number(n).toLocaleString('en-PH', { maximumFractionDigits: 2 });

// Text for one line's prize. result.jackpot is the real jackpot for that draw, when known.
function prizeText(p, result) {
  if (!p) return '';
  if (p.kind === 'fixed') return peso(p.amount);
  if (p.kind === 'pool') return `a share of ${peso(p.amount)}`;
  return result && result.jackpot ? `${peso(result.jackpot)} jackpot` : `jackpot (at least ${peso(p.amount)})`;
}

function fillGameSelect(sel, value) {
  sel.replaceChildren(...GAME_ORDER.map((id) => el('option', { value: id, text: GAMES[id].name })));
  sel.value = value;
}

// A row of inputs for one combination.
function numberInputs(gameId, values = []) {
  const g = GAMES[gameId];
  const maxLen = String(g.max).length;
  const wrap = el('div', { class: 'nums' });
  for (let i = 0; i < g.count; i++) {
    const v = values[i];
    const input = el('input', {
      inputmode: 'numeric', autocomplete: 'off', maxlength: String(maxLen),
      'aria-label': `Number ${i + 1}`, value: v == null ? '' : fmtNum(gameId, v),
    });
    input.addEventListener('input', () => {
      input.value = input.value.replace(/\D/g, '').slice(0, maxLen);
      input.classList.remove('bad');
      const full = input.value.length === maxLen || (maxLen === 2 && Number(input.value) > Math.floor(g.max / 10));
      if (full && input.nextElementSibling) input.nextElementSibling.focus();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Backspace' && !input.value && input.previousElementSibling) input.previousElementSibling.focus();
    });
    wrap.append(input);
  }
  return wrap;
}

function readInputs(wrap) {
  return [...wrap.querySelectorAll('input')].map((i) => (i.value.trim() === '' ? null : Number(i.value)));
}

function markBad(wrap, gameId) {
  const g = GAMES[gameId];
  const vals = readInputs(wrap);
  [...wrap.querySelectorAll('input')].forEach((inp, i) => {
    const v = vals[i];
    const dup = g.kind === 'pick' && v != null && vals.indexOf(v) !== i;
    inp.classList.toggle('bad', v == null || v < g.min || v > g.max || dup);
  });
}

function setProgress(bar, p) {
  const box = bar.parentElement;
  if (p == null) {
    box.classList.add('indeterminate');
    bar.style.width = '';
  } else {
    box.classList.remove('indeterminate');
    bar.style.width = `${Math.round(p * 100)}%`;
  }
}

// ---------- navigation ----------
function showView(name) {
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${name}`));
  document.querySelectorAll('.tabbar button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.view === name)));
  if (name === 'results') renderResults();
  if (name === 'tickets') renderTickets();
  window.scrollTo(0, 0);
}
document.querySelectorAll('.tabbar button').forEach((b) => b.addEventListener('click', () => showView(b.dataset.view)));

// ---------- ticket flow ----------
let draft = null; // { id, game, date, time, lines, thumb, raw }
let shownTicketId = null; // ticket whose outcome is on screen

function resetCheck() {
  draft = null;
  shownTicketId = null;
  $('#pickCard').classList.remove('hidden');
  $('#scanCard').classList.add('hidden');
  $('#ticketForm').classList.add('hidden');
  $('#outcome').replaceChildren();
}

async function onTicketFile(file) {
  if (!file) return;
  resetCheck();
  let img;
  try {
    ({ img } = await loadImage(file));
  } catch (e) {
    toast(e.message);
    return;
  }
  $('#pickCard').classList.add('hidden');
  $('#scanCard').classList.remove('hidden');
  $('#ticketPreview').src = img.src;
  const thumb = thumbnail(img);
  let text = '';
  let failed = null;
  try {
    text = await recognize(img, ({ stage, progress }) => {
      $('#scanMsg').textContent = stage;
      setProgress($('#scanBar'), progress);
    });
  } catch (e) {
    failed = e.message || 'The scanner failed.';
  }
  const parsed = parseTicketText(text);
  const game = parsed.game || state.lastGame || '6/58';
  const latest = latestDraw(game);
  draft = {
    id: null, game, thumb, raw: text,
    date: parsed.date || latest.date,
    time: GAMES[game].times ? parsed.time || latest.time : '',
    lines: parsed.lines.length ? parsed.lines : [[]],
  };
  let note;
  if (failed) note = `${failed} You can type the numbers below.`;
  else if (parsed.lines.length) {
    note = `Found ${parsed.lines.length} line${parsed.lines.length > 1 ? 's' : ''}${parsed.game ? ` for ${GAMES[game].name}` : ''}. Check each number against your ticket and fix any mistakes.`;
    if (!parsed.game) note += ' Pick the game too — it wasn’t clear on the photo.';
    if (!parsed.date) note += ' Set the draw date — it wasn’t found.';
  } else {
    note = 'Couldn’t read the numbers clearly. Type them in below, or retake the photo in good light, flat and close up.';
  }
  $('#scanCard').classList.add('hidden');
  openTicketForm(note);
}

function openTicketForm(note = '') {
  shownTicketId = null;
  $('#pickCard').classList.add('hidden');
  $('#ticketForm').classList.remove('hidden');
  $('#scanNote').textContent = note;
  fillGameSelect($('#tGame'), draft.game);
  $('#tDate').value = draft.date;
  $('#tTime').value = draft.time || '9PM';
  $('#rawWrap').classList.toggle('hidden', !draft.raw);
  $('#rawText').textContent = draft.raw || '';
  $('#ticketError').classList.add('hidden');
  syncTicketFormGame();
  renderLines();
  $('#outcome').replaceChildren();
}

function syncTicketFormGame() {
  const g = draft.game;
  $('#tTimeWrap').classList.toggle('hidden', !GAMES[g].times);
  const date = $('#tDate').value;
  const warn = $('#dayWarn');
  if (date && !isDrawDay(g, date)) {
    warn.textContent = `${GAMES[g].name} is drawn ${drawDaysText(g)}. Double-check the date on your ticket.`;
    warn.classList.remove('hidden');
  } else warn.classList.add('hidden');
}

function collectLines() {
  return [...$('#tLines').querySelectorAll('.nums')].map(readInputs);
}

function renderLines() {
  const box = $('#tLines');
  box.replaceChildren(...draft.lines.map((vals, idx) => el('div', { class: 'line' },
    el('span', { class: 'line-label', text: LABELS[idx] }),
    numberInputs(draft.game, vals),
    draft.lines.length > 1
      ? el('button', {
        type: 'button', class: 'icon-btn', 'aria-label': `Remove line ${LABELS[idx]}`, text: '×',
        onclick: () => { draft.lines = collectLines(); draft.lines.splice(idx, 1); renderLines(); },
      })
      : null)));
  $('#addLine').classList.toggle('hidden', draft.lines.length >= 10);
}

$('#ticketCamera').addEventListener('change', (e) => { onTicketFile(e.target.files[0]); e.target.value = ''; });
$('#ticketGallery').addEventListener('change', (e) => { onTicketFile(e.target.files[0]); e.target.value = ''; });
$('#manualTicket').addEventListener('click', () => {
  const game = state.lastGame || '6/58';
  const l = latestDraw(game);
  draft = { id: null, game, date: l.date, time: l.time, lines: [[]], thumb: null, raw: '' };
  openTicketForm();
  $('#tLines input').focus();
});
$('#cancelTicket').addEventListener('click', resetCheck);
$('#addLine').addEventListener('click', () => {
  draft.lines = collectLines();
  draft.lines.push([]);
  renderLines();
  const rows = $('#tLines').querySelectorAll('.nums');
  rows[rows.length - 1].querySelector('input').focus();
});
$('#tGame').addEventListener('change', (e) => {
  const prev = GAMES[draft.game];
  draft.game = e.target.value;
  const g = GAMES[draft.game];
  const lines = collectLines();
  draft.lines = prev.count === g.count && prev.kind === g.kind ? lines : lines.map(() => []);
  if (g.times && !draft.time) $('#tTime').value = latestDraw(draft.game).time;
  syncTicketFormGame();
  renderLines();
});
$('#tDate').addEventListener('change', syncTicketFormGame);

$('#ticketForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const err = $('#ticketError');
  const game = $('#tGame').value;
  const date = $('#tDate').value;
  const time = GAMES[game].times ? $('#tTime').value : '';
  const rows = [...$('#tLines').querySelectorAll('.nums')];
  const lines = rows.map(readInputs);
  if (!date) {
    err.textContent = 'Set the draw date.';
    err.classList.remove('hidden');
    return;
  }
  for (let i = 0; i < lines.length; i++) {
    const problem = validateLine(game, lines[i]);
    if (problem) {
      markBad(rows[i], game);
      err.textContent = `Line ${LABELS[i]}: ${problem}`;
      err.classList.remove('hidden');
      return;
    }
  }
  err.classList.add('hidden');
  const ticket = {
    id: draft.id || `t${Date.now().toString(36)}`,
    game, date, time, lines,
    thumb: draft.thumb, createdAt: draft.createdAt || Date.now(),
  };
  const i = state.tickets.findIndex((t) => t.id === ticket.id);
  if (i >= 0) state.tickets[i] = ticket;
  else state.tickets.unshift(ticket);
  state.lastGame = game;
  save();
  updateBadge();
  showOutcome(ticket);
  // A new ticket for a draw we don't have yet: look for fresh results right away.
  if (ticketOutcome(ticket, state.results).status === 'pending' && isDrawn(ticket)) refreshAutoResults();
});

function showOutcome(ticket) {
  draft = { ...ticket, raw: '' };
  shownTicketId = ticket.id;
  showView('check');
  $('#pickCard').classList.add('hidden');
  $('#scanCard').classList.add('hidden');
  $('#ticketForm').classList.add('hidden');
  const out = $('#outcome');
  out.replaceChildren(outcomeCard(ticket));
  out.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function outcomeCard(ticket) {
  const o = ticketOutcome(ticket, state.results);
  const card = el('div', { class: 'card' });
  const label = el('p', { class: 'meta', text: drawLabel(ticket.game, ticket.date, ticket.time) });

  if (o.status === 'pending') {
    const drawn = isDrawn(ticket);
    const autoOn = auto.status === 'ok' || auto.status === 'loading';
    let sub;
    if (!drawn) sub = 'This draw hasn’t happened yet. Your ticket is saved and will be checked automatically once the results are out.';
    else if (autoOn) sub = 'Results for this draw aren’t in yet. They’re added automatically, usually within an hour of the draw. Your ticket is saved and will be checked then.';
    else sub = 'Your ticket is saved. Automatic results couldn’t be loaded, so add the winning numbers below to check it.';
    const entry = resultEntry(ticket.game, ticket.date, ticket.time, () => showOutcome(ticket));
    card.append(
      el('div', { class: 'verdict pending' },
        el('strong', { text: drawn ? 'Waiting for results' : 'Draw not held yet' }),
        el('span', { text: sub })),
      label,
      ticketLinesPlain(ticket),
      drawn ? el('button', {
        type: 'button', class: 'btn', text: auto.status === 'loading' ? 'Checking…' : 'Check for results now',
        disabled: auto.status === 'loading', onclick: () => refreshAutoResults({ quiet: false }),
      }) : null,
      drawn && !autoOn ? entry
        : el('details', { class: 'manual' }, el('summary', { text: 'Enter the winning numbers yourself' }), entry),
    );
  } else {
    const wins = o.lines.filter((l) => l.status === 'win');
    const maybes = o.lines.filter((l) => l.status === 'maybe');
    let title;
    let sub;
    if (o.status === 'win') {
      title = '🎉 Winning ticket!';
      const fixedTotal = wins.filter((l) => l.prize.kind === 'fixed').reduce((t, l) => t + l.prize.amount, 0);
      const parts = fixedTotal ? [peso(fixedTotal)] : [];
      parts.push(...wins.filter((l) => l.prize.kind !== 'fixed').map((l) => prizeText(l.prize, o.result)));
      sub = `You won ${parts.join(' plus ')}${wins.length > 1 ? ` (${wins.length} winning lines)` : ''}.`;
    } else if (o.status === 'maybe') {
      title = 'Possible prize';
      sub = `${peso(maybes[0].prize.amount)} if you played Rambolito on ${maybes.length > 1 ? 'those lines' : 'that line'}. Check your ticket for an "R".`;
    } else {
      title = 'No win this time';
      sub = 'None of your lines matched enough numbers.';
    }
    card.append(
      el('div', { class: `verdict ${o.status}` }, el('strong', { text: title }), el('span', { text: sub })),
      label,
      el('div', {}, el('p', { class: 'meta', text: 'Winning numbers' }), balls(ticket.game, o.result.numbers, null, 'winning')),
      el('div', {}, ticket.lines.map((nums, i) => {
        const r = o.lines[i];
        return el('div', { class: `result-line ${r.status}` },
          el('div', { class: 'line-head' }, el('b', { text: `Line ${LABELS[i]}` }),
            el('span', { class: 'tag', text: r.prize ? `${r.label} — ${prizeText(r.prize, o.result)}` : r.label })),
          balls(ticket.game, nums, r.hits));
      })),
    );
    if (o.status !== 'lose') {
      const prizes = o.lines.filter((l) => l.prize && l.status !== 'lose').map((l) => l.prize);
      const big = prizes.some((p) => p.kind !== 'fixed' || p.amount > TAX_THRESHOLD);
      const shared = prizes.some((p) => p.kind !== 'fixed');
      const notes = [];
      if (shared) notes.push('The jackpot and the 4- and 5-number prizes are a total for the draw, split equally among everyone who won that prize. Your share is announced by PCSO.');
      if (big) notes.push('Prizes over ₱10,000 are taxed 20% and are claimed at a PCSO branch; smaller prizes can be claimed at any authorized lotto outlet.');
      notes.push('Keep your ticket safe — it’s your only proof — and confirm the win with the official PCSO results.');
      card.append(el('p', { class: 'note', text: notes.join(' ') }));
    }
  }
  card.append(el('div', { class: 'row2' },
    el('button', { type: 'button', class: 'btn', text: 'Edit ticket', onclick: () => { draft = { ...ticket, raw: '' }; openTicketForm(); } }),
    el('button', { type: 'button', class: 'btn primary', text: 'Check another', onclick: resetCheck })));
  return card;
}

function ticketLinesPlain(ticket) {
  return el('div', {}, ticket.lines.map((nums, i) => el('div', { class: 'result-line' },
    el('div', { class: 'line-head' }, el('b', { text: `Line ${LABELS[i]}` })),
    balls(ticket.game, nums))));
}

// Inline "enter winning numbers" box for a specific draw.
function resultEntry(gameId, date, time, onSaved) {
  const inputs = numberInputs(gameId);
  const err = el('p', { class: 'error hidden', role: 'alert' });
  const box = el('form', { class: 'card', novalidate: true, style: 'padding:14px;box-shadow:none;background:var(--surface-2)' },
    el('h3', { text: 'Enter winning numbers' }),
    el('p', { class: 'meta', text: drawLabel(gameId, date, time) }),
    inputs, err,
    el('button', { type: 'submit', class: 'btn primary', text: 'Save & check' }),
    el('div', { class: 'row2' },
      el('a', { class: 'btn', href: 'https://www.pcso.gov.ph/SearchLottoResult.aspx', target: '_blank', rel: 'noopener', text: 'PCSO results ↗' }),
      el('button', { type: 'button', class: 'btn', text: 'Scan screenshot', onclick: () => { showView('results'); $('#resultsScan').click(); } })));
  box.addEventListener('submit', (e) => {
    e.preventDefault();
    const nums = readInputs(inputs);
    const problem = validateLine(gameId, nums);
    if (problem) {
      markBad(inputs, gameId);
      err.textContent = problem;
      err.classList.remove('hidden');
      return;
    }
    saveResult({ game: gameId, date, time, numbers: nums });
    onSaved();
  });
  return box;
}

// ---------- results ----------
function saveResult(r) {
  const key = resultKey(r.game, r.date, r.time);
  state.results[key] = { game: r.game, date: r.date, time: r.time || '', numbers: r.numbers, source: 'you', savedAt: Date.now() };
  save();
  const affected = state.tickets.filter((t) => resultKey(t.game, t.date, t.time) === key);
  const winners = affected.filter((t) => ['win', 'maybe'].includes(ticketOutcome(t, state.results).status));
  updateBadge();
  if (winners.length) toast(`🎉 ${winners.length} of your saved tickets may have won! See My tickets.`);
  else if (affected.length) toast(`Checked ${affected.length} saved ticket${affected.length > 1 ? 's' : ''}.`);
  else toast('Result saved.');
}

function syncResultForm() {
  const g = $('#rGame').value;
  $('#rTimeWrap').classList.toggle('hidden', !GAMES[g].times);
  const box = $('#rNumbers');
  box.replaceChildren(numberInputs(g));
}

function initResultForm() {
  fillGameSelect($('#rGame'), state.lastGame || '6/58');
  const l = latestDraw($('#rGame').value);
  $('#rDate').value = l.date;
  if (l.time) $('#rTime').value = l.time;
  syncResultForm();
}

$('#rGame').addEventListener('change', () => {
  const l = latestDraw($('#rGame').value);
  $('#rDate').value = l.date;
  if (l.time) $('#rTime').value = l.time;
  syncResultForm();
});

$('#resultForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const game = $('#rGame').value;
  const date = $('#rDate').value;
  const time = GAMES[game].times ? $('#rTime').value : '';
  const inputs = $('#rNumbers .nums');
  const nums = readInputs(inputs);
  const err = $('#resultError');
  const problem = !date ? 'Set the draw date.' : validateLine(game, nums);
  if (problem) {
    markBad(inputs, game);
    err.textContent = problem;
    err.classList.remove('hidden');
    return;
  }
  err.classList.add('hidden');
  saveResult({ game, date, time, numbers: nums });
  syncResultForm();
  renderResults();
});

$('#resultsScan').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const status = $('#resultsScanStatus');
  status.classList.remove('hidden');
  $('#resultsReview').replaceChildren();
  try {
    const { img } = await loadImage(file);
    const text = await recognize(img, ({ stage, progress }) => {
      $('#resultsScanMsg').textContent = stage;
      setProgress($('#resultsScanBar'), progress);
    });
    status.classList.add('hidden');
    renderResultsReview(parseResultsText(text), text);
  } catch (err) {
    status.classList.add('hidden');
    toast(err.message || 'Scan failed.');
  }
});

function renderResultsReview(found, raw) {
  const box = $('#resultsReview');
  if (!found.length) {
    box.replaceChildren(el('div', { class: 'card' },
      el('p', { text: 'No results could be read from that image. Try a sharper screenshot, or add the numbers manually below.' }),
      el('details', { class: 'raw' }, el('summary', { text: 'What the scanner read' }), el('pre', { text: raw }))));
    return;
  }
  const today = latestDraw('3D').date;
  const rows = found.map((r) => {
    const g = GAMES[r.game];
    const cb = el('input', { type: 'checkbox', checked: true });
    const date = el('input', { type: 'date', value: r.date || today });
    const time = el('select', {}, ['2PM', '5PM', '9PM'].map((t) => el('option', { text: t })));
    time.value = r.time || '9PM';
    const nums = numberInputs(r.game, r.numbers);
    const row = el('div', { class: 'review-row' },
      el('label', { class: 'check' }, cb, g.name),
      el('div', { class: 'fields' },
        el('label', { class: 'field' }, 'Draw date', date),
        g.times ? el('label', { class: 'field' }, 'Draw time', time) : null),
      nums);
    return { row, read: () => ({ use: cb.checked, game: r.game, date: date.value, time: g.times ? time.value : '', numbers: readInputs(nums), nums }) };
  });
  const err = el('p', { class: 'error hidden', role: 'alert' });
  box.replaceChildren(el('div', { class: 'card' },
    el('h3', { text: `Found ${found.length} result${found.length > 1 ? 's' : ''}` }),
    el('p', { class: 'muted', text: 'Compare with the screenshot, fix anything misread, then save.' }),
    el('div', {}, rows.map((r) => r.row)),
    err,
    el('button', {
      type: 'button', class: 'btn primary', text: 'Save selected',
      onclick: () => {
        const picked = rows.map((r) => r.read()).filter((r) => r.use);
        for (const r of picked) {
          const problem = !r.date ? 'Set the draw date.' : validateLine(r.game, r.numbers);
          if (problem) {
            markBad(r.nums, r.game);
            err.textContent = `${GAMES[r.game].name}: ${problem}`;
            err.classList.remove('hidden');
            return;
          }
        }
        picked.forEach(saveResult);
        if (picked.length > 1) toast(`Saved ${picked.length} results.`);
        box.replaceChildren();
        renderResults();
      },
    })));
}

let resultDaysShown = 3;

function renderResults() {
  const list = $('#resultsList');
  const items = Object.entries(state.results).sort(([, a], [, b]) =>
    (b.date + timeRank(b.time) + b.game).localeCompare(a.date + timeRank(a.time) + a.game));
  if (!items.length) {
    list.replaceChildren(el('div', { class: 'card empty' }, el('p', { text: 'No results yet.' })));
    return;
  }
  const byDate = new Map();
  for (const it of items) {
    if (!byDate.has(it[1].date)) byDate.set(it[1].date, []);
    byDate.get(it[1].date).push(it);
  }
  const dates = [...byDate.keys()];
  const groups = dates.slice(0, resultDaysShown).map((date) => el('div', { class: 'day-group' },
    el('h4', { text: formatDate(date) }),
    el('div', { class: 'list' }, byDate.get(date).map(([key, r]) => el('div', { class: 'item' },
      el('div', { class: 'grow' },
        el('span', { class: 'title' },
          GAMES[r.game].name + (r.time ? ` · ${r.time}` : ''),
          r.source === 'auto' ? null : el('span', { class: 'src', text: 'added by you' })),
        balls(r.game, r.numbers, null, 'winning'),
        r.jackpot ? el('span', { class: 'meta', text: `Jackpot ${peso(r.jackpot)}` }) : null),
      r.source === 'auto' ? null : el('button', {
        type: 'button', class: 'icon-btn', 'aria-label': 'Delete result', text: '×',
        onclick: () => {
          if (!confirm('Delete this result?')) return;
          delete state.results[key];
          save();
          updateBadge();
          renderResults();
        },
      }))))));
  list.replaceChildren(el('div', { class: 'card' },
    el('h3', { text: 'Latest results' }),
    groups,
    dates.length > resultDaysShown ? el('button', {
      type: 'button', class: 'btn small', text: 'Show older results',
      onclick: () => { resultDaysShown += 7; renderResults(); },
    }) : null));
}
const timeRank = (t) => ({ '2PM': '1', '5PM': '2', '9PM': '3' }[t] || '3');

// ---------- automatic results ----------
// results.json is produced after every draw by scripts/fetch_results.py (run by GitHub Actions)
// and published next to the app, so the phone just downloads one small file.
const AUTO_URL = 'results.json';
const auto = { status: 'idle', lastTry: 0 }; // status: idle | loading | ok | unavailable

// Has the draw for this ticket already taken place?
function isDrawn(ticket) {
  const latest = latestDraw(ticket.game);
  if (ticket.date !== latest.date) return ticket.date < latest.date;
  return timeRank(ticket.time) <= timeRank(latest.time);
}

const winningIds = () => state.tickets
  .filter((t) => ['win', 'maybe'].includes(ticketOutcome(t, state.results).status)).map((t) => t.id);

async function refreshAutoResults({ quiet = true } = {}) {
  if (auto.status === 'loading') return;
  auto.status = 'loading';
  auto.lastTry = Date.now();
  refreshViews();
  let changed = 0;
  const before = new Set(winningIds());
  try {
    const res = await fetch(AUTO_URL, { cache: 'no-cache' });
    if (!res.ok) throw new Error(String(res.status));
    const data = await res.json();
    if (!Array.isArray(data.results)) throw new Error('bad file');
    for (const r of data.results) {
      if (!GAMES[r.game] || !Array.isArray(r.numbers) || validateLine(r.game, r.numbers)) continue;
      const key = resultKey(r.game, r.date, r.time);
      const cur = state.results[key];
      const jp = typeof r.jackpot === 'number' && r.jackpot > 0 ? r.jackpot : null;
      if (cur && cur.source === 'auto' && cur.numbers.join() === r.numbers.join() && (cur.jackpot || null) === jp) continue;
      state.results[key] = { game: r.game, date: r.date, time: r.time || '', numbers: r.numbers, jackpot: jp, source: 'auto', savedAt: Date.now() };
      changed++;
    }
    state.auto = { updated: data.updated || null, source: data.source || '' };
    save();
    auto.status = 'ok';
  } catch (_) {
    auto.status = 'unavailable';
  }
  updateBadge();
  refreshViews();
  const newWins = winningIds().filter((id) => !before.has(id)).length;
  if (newWins) toast(`🎉 ${newWins} of your tickets ${newWins > 1 ? 'have' : 'has'} a winning line! See My tickets.`);
  else if (!quiet && auto.status === 'unavailable') toast('Couldn’t load results. Check your internet connection.');
  else if (!quiet) toast(changed ? 'Results updated.' : 'Already up to date.');
}

function renderAutoStatus() {
  const box = $('#autoStatus');
  const text = $('#autoStatusText');
  const btn = $('#autoRefresh');
  box.classList.toggle('ok', auto.status === 'ok');
  btn.disabled = auto.status === 'loading';
  btn.textContent = auto.status === 'loading' ? 'Checking…' : 'Check now';
  const info = state.auto;
  const when = info && info.updated
    ? new Date(info.updated).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
    : null;
  if (auto.status === 'loading') text.textContent = 'Checking for the latest results…';
  else if (auto.status === 'ok') {
    text.textContent = `Updated automatically after every draw.${when ? ` Last update ${when}` : ''}${info.source ? ` · Source: ${info.source}` : ''}`;
  } else if (auto.status === 'unavailable') {
    text.textContent = when
      ? `Offline — showing results from ${when}. You can still add a result yourself.`
      : 'Automatic results aren’t available right now (offline or not set up). You can add results yourself below.';
  } else text.textContent = '';
}

// Re-draw whatever is on screen after results change.
function refreshViews() {
  renderAutoStatus();
  renderUpcoming();
  const active = document.querySelector('.view.active').id;
  if (active === 'view-results') renderResults();
  if (active === 'view-tickets') renderTickets();
  if (shownTicketId) {
    const t = state.tickets.find((x) => x.id === shownTicketId);
    if (t) $('#outcome').replaceChildren(outcomeCard(t));
  }
}

$('#autoRefresh').addEventListener('click', () => refreshAutoResults({ quiet: false }));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && Date.now() - auto.lastTry > 5 * 60 * 1000) refreshAutoResults();
});

// ---------- upcoming draws & reminders ----------
const compactPeso = (n) => '₱' + new Intl.NumberFormat('en-PH', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
const reminderFile = (gameId, time) => `reminders/${gameId.replace('/', '-').toLowerCase()}${GAMES[gameId].times ? '-' + time.toLowerCase() : ''}.ics`;

function dayLabel(date) {
  const now = new Date();
  const m = new Date(now.getTime() + (now.getTimezoneOffset() + 480) * 60000); // Manila wall clock
  const iso = (x) => `${x.getFullYear()}-${pad2(x.getMonth() + 1)}-${pad2(x.getDate())}`;
  const tmr = new Date(m);
  tmr.setDate(tmr.getDate() + 1);
  if (date === iso(m)) return 'Today';
  if (date === iso(tmr)) return 'Tomorrow';
  return formatDate(date).replace(/, \d{4}$/, '');
}

function lastJackpot(gameId) {
  let best = null;
  for (const r of Object.values(state.results)) {
    if (r.game === gameId && r.jackpot && (!best || r.date > best.date)) best = r;
  }
  return best ? best.jackpot : null;
}

function renderUpcoming() {
  const rows = GAME_ORDER.map((id) => {
    const g = GAMES[id];
    const nd = nextDraw(id);
    const day = nd ? dayLabel(nd.date) : '';
    const jp = lastJackpot(id);
    const meta = [
      el('span', { class: `meta when ${day === 'Today' ? 'soon' : ''}`, text: nd ? `Next draw: ${day} · ${nd.time}` : '' }),
      jp ? el('span', { class: 'meta', text: `Last jackpot ${compactPeso(jp)}` }) : null,
    ];
    const remind = g.times
      ? el('div', { class: 'remind', 'aria-label': `Remind me about ${g.name} draws` },
        g.times.map((t) => el('a', { class: 'btn small', href: reminderFile(id, t), 'aria-label': `Remind me: ${g.name} ${t}`, text: t })))
      : el('div', { class: 'remind' }, el('a', { class: 'btn small', href: reminderFile(id), 'aria-label': `Remind me: ${g.name}`, text: '🔔 Remind me' }));
    return el('div', { class: 'draw-row' },
      el('div', { class: 'grow' }, el('span', { class: 'title', text: g.name }), meta),
      remind);
  });
  $('#upcomingList').replaceChildren(...rows);
}

// ---------- tickets ----------
const STATUS_TEXT = { win: 'Winner', maybe: 'Possible prize', lose: 'No win', pending: 'Waiting for results' };

function renderTickets() {
  const box = $('#ticketsList');
  if (!state.tickets.length) {
    box.replaceChildren(el('div', { class: 'card empty' },
      el('p', { text: 'No saved tickets yet.' }),
      el('button', { type: 'button', class: 'btn primary', text: 'Check a ticket', onclick: () => showView('check') })));
    return;
  }
  box.replaceChildren(el('div', { class: 'card' },
    el('h2', { text: 'My tickets' }),
    el('div', { class: 'list' }, state.tickets.map((t) => {
      const o = ticketOutcome(t, state.results);
      return el('div', { class: 'item clickable', role: 'button', tabindex: '0', onclick: () => showOutcome(t), onkeydown: (e) => { if (e.key === 'Enter') showOutcome(t); } },
        t.thumb ? el('img', { src: t.thumb, alt: '' }) : null,
        el('div', { class: 'grow' },
          el('span', { class: 'title', text: GAMES[t.game].name }),
          el('span', { class: 'meta', text: `${formatDate(t.date)}${t.time ? ' · ' + t.time : ''} · ${t.lines.length} line${t.lines.length > 1 ? 's' : ''}` }),
          el('span', {}, el('span', { class: `status ${o.status}`, text: STATUS_TEXT[o.status] }))),
        el('button', {
          type: 'button', class: 'icon-btn', 'aria-label': 'Delete ticket', text: '×',
          onclick: (e) => {
            e.stopPropagation();
            if (!confirm('Delete this ticket?')) return;
            state.tickets = state.tickets.filter((x) => x.id !== t.id);
            save();
            updateBadge();
            renderTickets();
          },
        }));
    }))));
}

function updateBadge() {
  const n = state.tickets.filter((t) => ['win', 'maybe'].includes(ticketOutcome(t, state.results).status)).length;
  const b = $('#pendingBadge');
  b.textContent = String(n);
  b.classList.toggle('hidden', n === 0);
}

$('#clearAll').addEventListener('click', () => {
  if (!confirm('Delete all saved tickets and results on this phone?')) return;
  state = { results: {}, tickets: [], lastGame: state.lastGame };
  save();
  updateBadge();
  renderResults();
  toast('All data cleared.');
  refreshAutoResults();
});

// ---------- install / offline ----------
let installEvent = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installEvent = e;
  $('#installBtn').classList.remove('hidden');
});
$('#installBtn').addEventListener('click', async () => {
  if (!installEvent) return;
  installEvent.prompt();
  await installEvent.userChoice;
  installEvent = null;
  $('#installBtn').classList.add('hidden');
});
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// ---------- start ----------
initResultForm();
updateBadge();
renderUpcoming();
setInterval(renderUpcoming, 60 * 1000);
refreshAutoResults();

