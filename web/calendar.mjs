// Apple Calendar on a display: reads iCloud calendars over CalDAV with an
// Apple ID and an app-specific password, and draws the coming days as an
// agenda at the panel's size. Any CalDAV server works the same way; iCloud is
// the default.
//
// Times follow this process's time zone, which the app sets from its settings.
import ICAL from 'ical.js';
import sharp from 'sharp';
import { XMLParser } from 'fast-xml-parser';

import { FONT_FAMILY } from './fonts.mjs';
import { inkFor } from './eink.mjs';

export { inkFor };

export const ICLOUD_CALDAV = 'https://caldav.icloud.com/';

// A problem the person can fix: wrong password, no calendars, a server that won't answer
export class CalendarError extends Error {
  constructor(message, kind = 'server') { super(message); this.kind = kind; }
}

// ─── CalDAV ──────────────────────────────────────────────────────────────────

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  parseTagValue: false,
  isArray: (name) => ['response', 'propstat', 'href', 'comp'].includes(name),
});

const NS = 'xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/"';
const propfind = (props) => `<?xml version="1.0" encoding="utf-8"?><d:propfind ${NS}><d:prop>${props}</d:prop></d:propfind>`;

// iCloud moves an account to its own host (p48-caldav.icloud.com and so on);
// the sign-in may follow it there, but nowhere else
const sameService = (a, b) => a.host === b.host || (/(^|\.)icloud\.com$/.test(a.hostname) && /(^|\.)icloud\.com$/.test(b.hostname));

async function dav(account, url, method, body, depth) {
  let target = new URL(url);
  const start = target;
  for (let hop = 0; hop < 5; hop++) {
    let res;
    try {
      res = await fetch(target, {
        method,
        redirect: 'manual',
        headers: {
          Authorization: `Basic ${Buffer.from(`${account.appleId}:${account.password}`).toString('base64')}`,
          Depth: String(depth),
          'Content-Type': 'application/xml; charset=utf-8',
          'User-Agent': 'node-samsung-emdx',
        },
        body,
        signal: AbortSignal.timeout(20_000),
      });
    } catch (err) {
      throw new CalendarError(`Couldn't reach ${target.host}: ${err.cause?.code ?? err.message}`);
    }
    if ([301, 302, 303, 307, 308].includes(res.status) && res.headers.get('location')) {
      const next = new URL(res.headers.get('location'), target);
      if (next.protocol !== start.protocol || !sameService(start, next)) throw new CalendarError(`The calendar server sent the sign-in on to ${next.host}, which isn't part of it`);
      target = next;
      continue;
    }
    if (res.status === 401) throw new CalendarError("Apple didn't accept that Apple ID and app-specific password. Check them, or make a new app-specific password.", 'auth');
    if (res.status === 403) throw new CalendarError("The calendar server refused access to that calendar", 'auth');
    if (!res.ok) throw new CalendarError(`The calendar server answered ${res.status} ${res.statusText}`.trim());
    return { url: target, data: xml.parse(await res.text()) };
  }
  throw new CalendarError('The calendar server redirected too many times');
}

const text = (v) => (v == null ? '' : typeof v === 'object' ? String(v['#text'] ?? '') : String(v));
const responses = (data) => data?.multistatus?.response ?? [];
// The properties a server found, from the propstat whose status is 200
const found = (response) => response.propstat?.find(p => /\s200\s/.test(` ${text(p.status)} `))?.prop ?? {};
const hrefIn = (prop, base) => {
  const href = text(prop?.href?.[0]);
  return href ? new URL(href, base) : null;
};

// The account's calendars that hold events: [{ id, name, color }]. id is the
// calendar's URL.
export async function listCalendars(account) {
  const root = await dav(account, account.server || ICLOUD_CALDAV, 'PROPFIND', propfind('<d:current-user-principal/>'), 0);
  const principal = hrefIn(found(responses(root.data)[0] ?? {})['current-user-principal'], root.url);
  if (!principal) throw new CalendarError("The calendar server didn't say which account this is");

  const who = await dav(account, principal, 'PROPFIND', propfind('<c:calendar-home-set/>'), 0);
  const home = hrefIn(found(responses(who.data)[0] ?? {})['calendar-home-set'], who.url);
  if (!home) throw new CalendarError("The calendar server didn't say where this account's calendars are");

  const list = await dav(account, home, 'PROPFIND',
    propfind('<d:resourcetype/><d:displayname/><a:calendar-color/><c:supported-calendar-component-set/>'), 1);
  const calendars = [];
  for (const r of responses(list.data)) {
    const prop = found(r);
    if (!prop.resourcetype || !('calendar' in prop.resourcetype)) continue;
    const comps = prop['supported-calendar-component-set']?.comp;
    if (comps && !comps.some(c => c['@_name'] === 'VEVENT')) continue;
    const id = new URL(text(r.href?.[0]), list.url).href;
    const color = /^#[0-9a-f]{6}/i.exec(text(prop['calendar-color']))?.[0]?.toLowerCase() ?? null;
    calendars.push({ id, name: text(prop.displayname).trim() || decodeURIComponent(id.split('/').filter(Boolean).pop()), color });
  }
  if (!calendars.length) throw new CalendarError('Signed in, but this account has no calendars with events', 'empty');
  return calendars.sort((a, b) => a.name.localeCompare(b.name));
}

const icalStamp = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

// Every occurrence between from and to in these calendars, repeats included:
// [{ title, location, allDay, start, end, calendarId }]. All-day events start
// and end at local midnight, the end exclusive.
export async function fetchEvents(account, calendars, from, to) {
  const body = `<?xml version="1.0" encoding="utf-8"?><c:calendar-query ${NS}>`
    + '<d:prop><d:getetag/><c:calendar-data/></d:prop>'
    + `<c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${icalStamp(from)}" end="${icalStamp(to)}"/></c:comp-filter></c:comp-filter></c:filter>`
    + '</c:calendar-query>';
  const all = await Promise.all(calendars.map(async (cal) => {
    const { data } = await dav(account, cal.id, 'REPORT', body, 1);
    const events = [];
    for (const r of responses(data)) {
      const ics = text(found(r)['calendar-data']);
      if (!ics) continue;
      try { events.push(...occurrences(ics, from, to).map(e => ({ ...e, calendarId: cal.id }))); }
      catch { /* one unreadable event doesn't hide the rest */ }
    }
    return events;
  }));
  return all.flat();
}

const MAX_REPEATS = 20_000;

function occurrences(ics, from, to) {
  const root = new ICAL.Component(ICAL.parse(ics));
  for (const tz of root.getAllSubcomponents('vtimezone')) {
    try { ICAL.TimezoneService.register(tz); } catch { /* already known */ }
  }
  const vevents = root.getAllSubcomponents('vevent');
  const moved = vevents.filter(v => v.hasProperty('recurrence-id'));
  const out = [];
  const add = (item, startTime, endTime) => {
    if (String(item.component.getFirstPropertyValue('status') ?? '').toUpperCase() === 'CANCELLED') return;
    const allDay = startTime.isDate;
    const start = allDay ? new Date(startTime.year, startTime.month - 1, startTime.day) : startTime.toJSDate();
    let end = endTime ? (allDay ? new Date(endTime.year, endTime.month - 1, endTime.day) : endTime.toJSDate()) : null;
    if (!end || end <= start) end = allDay ? new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1) : start;
    // A timed event with no length still belongs to the moment it starts
    if (start < to && (end > from || (+end === +start && start >= from))) {
      out.push({ title: item.summary || 'Untitled', location: item.location || '', allDay, start, end });
    }
  };
  for (const master of vevents.filter(v => !v.hasProperty('recurrence-id'))) {
    const event = new ICAL.Event(master);
    for (const m of moved) if (m.getFirstPropertyValue('uid') === event.uid) event.relateException(m);
    if (!event.isRecurring()) { add(event, event.startDate, event.endDate); continue; }
    const it = event.iterator();
    for (let n = 0, next; (next = it.next()) && n < MAX_REPEATS; n++) {
      const d = event.getOccurrenceDetails(next);
      if (d.startDate.toJSDate() >= to) break;
      add(d.item, d.startDate, d.endDate);
    }
  }
  // A moved occurrence whose series isn't in this response
  if (!vevents.some(v => !v.hasProperty('recurrence-id'))) {
    for (const m of moved) { const e = new ICAL.Event(m); add(e, e.startDate, e.endDate); }
  }
  return out;
}

// ─── Drawing ─────────────────────────────────────────────────────────────────
// Black text on white, with each calendar marked in the panel ink nearest its
// own color, so it stays sharp instead of being dithered.

const escapeMarkup = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// One line of text as an image, cut short with an ellipsis to fit maxWidth
async function line(str, { size, weight = 400, color = '#000000', maxWidth = Infinity }) {
  const render = async (s) => {
    const { data, info } = await sharp({
      text: { text: `<span foreground="${color}" font_weight="${weight}">${escapeMarkup(s)}</span>`, font: `${FONT_FAMILY} ${size}`, rgba: true, dpi: 72 },
    }).png().toBuffer({ resolveWithObject: true });
    return { input: data, width: info.width, height: info.height };
  };
  const clean = String(str).replace(/\s+/g, ' ').trim() || ' ';
  let out = await render(clean);
  if (out.width <= maxWidth) return out;
  let lo = 0, hi = clean.length;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    const tryOut = await render(`${clean.slice(0, mid).trimEnd()}…`);
    if (tryOut.width <= maxWidth) { lo = mid; out = tryOut; } else hi = mid;
  }
  return lo ? out : render('…');
}

const dayKey = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

// The days to show, each with its events in order: [{ date, events }]
export function agendaDays(events, today, days) {
  const out = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(today, i), next = addDays(today, i + 1);
    const on = events.filter(e => e.start < next && (e.end > date || (+e.end === +e.start && e.start >= date)))
      .map(e => ({ ...e, continues: !e.allDay && e.start < date }))
      .sort((a, b) => (b.allDay - a.allDay) || (a.continues === b.continues ? 0 : a.continues ? -1 : 1) || (a.start - b.start) || a.title.localeCompare(b.title));
    out.push({ date, events: on });
  }
  return out;
}

/**
 * The agenda as a JPEG of exactly width × height. calendars: [{ id, color }]
 * to color events by. Portrait shows one column, landscape two.
 */
export async function renderAgenda({ width, height, events, calendars, days = 7, now = new Date(), locale }) {
  const u = Math.min(width, height) / 1440;
  const px = (v) => Math.round(v * u);
  const M = px(96);
  const columns = width > height ? 2 : 1;
  const gutter = px(96);
  const colW = Math.floor((width - M * 2 - gutter * (columns - 1)) / columns);
  const inkOf = new Map(calendars.map(c => [c.id, inkFor(c.color)]));
  const fmt = (o) => new Intl.DateTimeFormat(locale, o);
  const timeFmt = fmt({ hour: 'numeric', minute: '2-digit' });
  const shortTime = (d) => timeFmt.format(d).replace(/:00(?=\s?[AaPp]\.?[Mm])/, '');

  const shapes = [];
  const layers = [];
  const put = (l, left, top) => layers.push({ input: l.input, left: Math.round(left), top: Math.round(top) });

  // Today, large, across the top
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const weekday = await line(fmt({ weekday: 'long' }).format(now), { size: px(136), weight: 700 });
  const date = await line(fmt({ month: 'long', day: 'numeric', year: 'numeric' }).format(now), { size: px(60), weight: 400 });
  put(weekday, M, M - px(16));
  put(date, M + px(4), M - px(16) + weekday.height + px(4));
  let headerBottom = M - px(16) + weekday.height + px(4) + date.height + px(40);
  shapes.push(`<rect x="${M}" y="${headerBottom}" width="${width - 2 * M}" height="${px(6)}" fill="#000"/>`);
  headerBottom += px(6) + px(56);

  const ROW = px(92), BAR = px(14), TIME_W = px(250);
  const DAY_H = px(76), DAY_GAP = px(48), EMPTY = px(64);
  const bottom = height - M;
  const agenda = agendaDays(events, today, days);

  // Where each day goes. A busy day is cut short ("+ 3 more") so the days
  // after it still fit: each day gets up to two rows first, then what room is
  // left goes to the nearest days, today first. rows[i] counts the "+ more" row.
  const colRoom = bottom - headerBottom;
  const plan = (rows) => {
    const out = [];
    let col = 0, y = headerBottom;
    for (const [i, day] of agenda.entries()) {
      const n = day.events.length;
      const need = DAY_H + (n ? rows[i] * ROW : EMPTY);
      if (y + need > bottom) {
        if (++col >= columns || need > colRoom) return { out, dropped: agenda.length - out.length };
        y = headerBottom;
      }
      out.push({ day, col, y, shown: rows[i] < n ? rows[i] - 1 : n, more: rows[i] < n ? n - rows[i] + 1 : 0 });
      y += need + DAY_GAP;
    }
    return { out, dropped: 0 };
  };
  const rows = agenda.map(d => Math.max(1, Math.min(d.events.length, 2)));
  let layout = plan(rows);
  if (!layout.dropped) {
    for (const [i, day] of agenda.entries()) {
      while (rows[i] < day.events.length) {
        rows[i]++;
        const tryPlan = plan(rows);
        if (tryPlan.dropped) { rows[i]--; break; }
        layout = tryPlan;
      }
    }
  }

  let hidden = 0;
  for (const { day, col, y: top, shown, more } of layout.out) {
    const i = agenda.indexOf(day);
    const x = M + col * (colW + gutter);
    let y = top;
    const label = i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : fmt({ weekday: 'long' }).format(day.date);
    const head = await line(label, { size: px(54), weight: 700, color: i === 0 ? '#ff0000' : '#000000', maxWidth: colW * 0.7 });
    const sub = await line(fmt({ month: 'short', day: 'numeric' }).format(day.date), { size: px(42), weight: 400 });
    put(head, x, y);
    put(sub, x + head.width + px(22), y + head.height - sub.height - px(4));
    y += DAY_H;
    shapes.push(`<rect x="${x}" y="${y - px(14)}" width="${colW}" height="${px(3)}" fill="#000"/>`);
    const textX = x + BAR + px(28);

    if (!day.events.length) {
      const none = await line('Nothing planned', { size: px(38), weight: 400 });
      put(none, textX, y + (EMPTY - none.height) / 2);
      continue;
    }
    for (const ev of day.events.slice(0, shown)) {
      const ink = inkOf.get(ev.calendarId) ?? '#000000';
      shapes.push(`<rect x="${x}" y="${y + px(14)}" width="${BAR}" height="${ROW - px(28)}" rx="${px(4)}" fill="${ink}"/>`);
      const when = ev.allDay ? 'All day' : ev.continues ? (ev.end < addDays(day.date, 1) ? `to ${shortTime(ev.end)}` : 'All day') : shortTime(ev.start);
      const t = await line(when, { size: px(42), weight: 400, maxWidth: TIME_W - px(20) });
      const title = await line(ev.title, { size: px(48), weight: 600, maxWidth: colW - BAR - px(28) - TIME_W });
      put(t, textX, y + (ROW - t.height) / 2);
      put(title, textX + TIME_W, y + (ROW - title.height) / 2);
      y += ROW;
    }
    if (more) {
      hidden += more;
      const m = await line(`+ ${more} more`, { size: px(40), weight: 600 });
      put(m, textX, y + (ROW - m.height) / 2);
    }
  }
  // Days that didn't fit at all
  if (layout.dropped) {
    const rest = agenda.slice(agenda.length - layout.dropped);
    hidden += rest.reduce((n, d) => n + d.events.length, 0);
    const first = fmt({ weekday: 'long' }).format(rest[0].date);
    const note = await line(layout.dropped === 1 ? `${first} didn't fit` : `${first} and ${layout.dropped - 1} more day${layout.dropped === 2 ? '' : 's'} didn't fit`, { size: px(38), weight: 400 });
    const last = layout.out.at(-1);
    const lastBottom = last ? last.y + DAY_H + (last.day.events.length ? (last.shown + (last.more ? 1 : 0)) * ROW : EMPTY) : headerBottom;
    if (lastBottom + note.height <= bottom || !last) put(note, M + (last?.col ?? 0) * (colW + gutter), Math.min(lastBottom + px(16), bottom - note.height));
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="#fff"/>${shapes.join('')}</svg>`;
  const image = await sharp(Buffer.from(svg)).composite(layers).flatten({ background: '#ffffff' }).jpeg({ quality: 92 }).toBuffer();
  const count = events.length;
  return { image, title: `Calendar · ${count} event${count === 1 ? '' : 's'}${hidden ? ` (${hidden} didn't fit)` : ''}` };
}
