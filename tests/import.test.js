// Real files are messy. Every fixture here is made up, and kept small enough to read.
const test = require('node:test'), assert = require('node:assert'), zlib = require('node:zlib');
process.env.TZ = 'America/Chicago';
const H = require('../web/js/data.js');

const ENTRANCES = [{ id: 'court', name: 'Courtyard Entrance', weight: 3 }, { id: 'center', name: 'Student Center Entrance', weight: 2 }];
const STATIONS = [['st-grill', 'Grill (Featured)'], ['st-pasta', 'Pasta'], ['st-salad', 'Salad Bar'], ['st-stir', 'Stir Fry'], ['st-soup', 'Simmered (soup)'], ['st-ice-n', 'Ice Cream North'], ['st-ice-s', 'Ice Cream South']].map(([id, name]) => ({ id, name, kind: 'food', menu: [] }));
const ENV = { today: H.dayNum(2025, 11, 20), entrances: ENTRANCES, stations: STATIONS };
const table = (text, file = 'data.csv') => ({ file, sheet: '', rows: H.paste(text) });
const read = (text, pick, file) => H.read(table(text, file), pick, ENV);
const total = (r, day, door) => { const d = r.days.get(day); return d ? door == null ? H.dayTotal(d) : H.sum(d.doors[door] || []) : 0; };
const at = (r, day, h, m, door = '') => r.days.get(day).doors[door][H.slot((h < 4 ? h + 24 : h) * 60 + m)];
class Store { constructor(room = Infinity) { this.m = new Map(); this.room = room; } getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { if (v.length > this.room) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); this.m.set(k, v); } removeItem(k) { this.m.delete(k); } }
const saved = (...texts) => { const lib = new H.Library(new Store()); for (const t of texts) { const r = typeof t === 'string' ? read(t) : t; if (r.kind === 'menu') lib.addMenus(r.items, r.sample); else lib.addDays(r.days); } return lib; };

// ---------- a tiny .xlsx writer ----------
function zip(files, how = 8) {
    const parts = [], dir = []; let pos = 0;
    for (const [name, text] of Object.entries(files)) {
        const raw = Buffer.from(text), body = how ? zlib.deflateRawSync(raw) : raw, n = Buffer.from(name), h = Buffer.alloc(30), c = Buffer.alloc(46);
        h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(how, 8); h.writeUInt32LE(body.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(n.length, 26);
        c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(how, 10); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(pos, 42);
        parts.push(h, n, body); dir.push(c, n); pos += 30 + n.length + body.length;
    }
    const d = Buffer.concat(dir), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(Object.keys(files).length, 8); e.writeUInt16LE(Object.keys(files).length, 10); e.writeUInt32LE(d.length, 12); e.writeUInt32LE(pos, 16);
    return new Uint8Array(Buffer.concat([...parts, d, e]));
}
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;'), col = i => (i > 25 ? String.fromCharCode(64 + Math.floor(i / 26)) : '') + String.fromCharCode(65 + i % 26);
// cell: 'text' (shared), {i:'inline'}, 12, {v:45965.5, s:1}; styles: 1 date, 2 time, 3 date and time, 4 custom date, 5 elapsed hours
function xlsx(sheets, o = {}) {
    const shared = [], P = o.prefix ? o.prefix + ':' : '', tag = x => o.prefix ? x.replace(/<(\/?)(?=[a-z])/gi, `<$1${P}`) : x;
    const sheet = S => `<worksheet xmlns="x"><sheetData>${S.rows.map((r, y) => r.length ? `<row r="${y + 1}">${r.map((c, x) => { const ref = o.noRefs ? '' : ` r="${col(x)}${y + 1}"`; if (c == null || c === '') return o.noRefs ? '<c/>' : ''; if (typeof c === 'string') { let i = shared.indexOf(c); if (i < 0) i = shared.push(c) - 1; return `<c${ref} t="s"><v>${i}</v></c>`; } if (c.i) return `<c${ref} t="inlineStr"><is><t>${esc(c.i)}</t></is></c>`; if (typeof c === 'number') return `<c${ref}><v>${c}</v></c>`; return `<c${ref} s="${c.s}"><v>${c.v}</v></c>`; }).join('')}</row>` : '').join('')}</sheetData>${S.merge ? `<mergeCells>${S.merge.map(m => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''}</worksheet>`;
    const files = {}; sheets.forEach((S, i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = tag(sheet(S)); });
    files['xl/workbook.xml'] = tag(`<workbook xmlns:r="r"><workbookPr${o.old ? ' date1904="1"' : ''}/><sheets>${sheets.map((S, i) => `<sheet name="${esc(S.name)}" sheetId="${i + 1}"${S.hidden ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`);
    files['xl/_rels/workbook.xml.rels'] = `<Relationships>${sheets.map((S, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`;
    files['xl/styles.xml'] = tag('<styleSheet><numFmts><numFmt numFmtId="164" formatCode="[$-409]ddd\\,\\ mmm\\ d;@"/><numFmt numFmtId="165" formatCode="[h]:mm"/><numFmt numFmtId="166" formatCode="#,##0 &quot;days&quot;"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="18"/><xf numFmtId="22"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="166"/></cellXfs></styleSheet>');
    files['xl/sharedStrings.xml'] = tag(`<sst>${shared.map((s, i) => i % 2 ? `<si><r><t>${esc(s.slice(0, 2))}</t></r><r><t xml:space="preserve">${esc(s.slice(2))}</t></r></si>` : `<si><t>${esc(s)}</t></si>`).join('')}</sst>`);
    return zip(files, o.how);
}
const NOV3 = 45964; // Excel's number for Nov 3, 2025
const openAll = async (bytes, name = 'book.xlsx') => (await H.open(name, bytes)).map(t => ({ ...t, get r() { return H.read(this, {}, ENV); } }));

// ---------- dates and times ----------
test('dates and times in the ways people write them', () => {
    const w = (s, order = 'mdy') => { const q = H.when(s, { order, today: ENV.today }); return [q.d == null ? null : H.isoDay(q.d), q.t, q.te]; };
    for (const s of ['11/4/2025', '11/04/25', '2025-11-04', 'Nov 4, 2025', 'November 4th, 2025', '4 Nov 2025', '04-Nov-25', 'Tuesday, November 4, 2025', 'Tue 11/4/2025', '20251104', 'Tue 11/4', '11-4-2025', '2025/11/04']) assert.equal(w(s)[0], '2025-11-04', s);
    for (const [s, t] of [['11:15', 675], ['11:15 PM', 1395], ['11:15:30 pm', 1395.5], ['12:00 AM', 0], ['12:05 p.m.', 725], ['7am', 420], ['7 PM', 1140], ['noon', 720], ['24:00', 1440]]) assert.equal(w(s)[1], t, s);
    assert.deepEqual(w('11/4/2025 5:02:10 PM'), ['2025-11-04', 1022 + 1 / 6, null]);
    assert.deepEqual(w('2025-11-04T17:02:00-06:00'), ['2025-11-04', 1022, null]); assert.deepEqual(w('2025-11-04 17:02:00.123'), ['2025-11-04', 1022, null]);
    assert.deepEqual(w('11:00 AM - 11:15 AM').slice(1), [660, 675]); assert.deepEqual(w('11:45-12:00 PM').slice(1), [705, 720]); assert.deepEqual(w('11:00 to 11:29').slice(1), [660, 690]); assert.deepEqual(w('11-12 PM').slice(1), [660, 720]); assert.deepEqual(w('11 PM - 12 AM').slice(1), [1380, 1440]);
    assert.deepEqual(w('2/30/2025'), [null, null, null]); assert.equal(w('25/12/2025')[0], '2025-12-25', 'an impossible month is read the other way round'); assert.equal(w('4/11/2025', 'dmy')[0], '2025-11-04');
    assert.equal(w('Grilled Cheese')[0], null); assert.equal(w('Room 12')[1], null);
});
test('month first or day first is worked out from the whole file, and flagged when it cannot be', () => {
    const o = L => { const q = H.dateOrder(L, ENV.today); return [q.order, q.sure]; };
    assert.deepEqual(o(['11/4/2025', '11/13/2025']), ['mdy', true]); assert.deepEqual(o(['4/11/2025', '13/11/2025']), ['dmy', true]); assert.deepEqual(o(['3/4/2025']), ['mdy', false]);
    assert.deepEqual(o(['1/11/2025', '2/11/2025', '3/11/2025', '4/11/2025'])[0], 'dmy', 'four days in a row, not four months'); assert.deepEqual(o(['11/3/2025', '11/4/2025', '11/5/2025']), ['mdy', true]); assert.deepEqual(o(['Tue 4/11/2025']), ['dmy', true]);
    const r = read('Date,Time,Count\n3/4/2025,11:00,5\n3/4/2025,11:15,5'); assert.ok(r.unsure); assert.equal(r.seen, '3/4/2025'); assert.ok(r.days.has('2025-03-04')); assert.ok(read('Date,Time,Count\n3/4/2025,11:00,5\n3/4/2025,11:15,5', { order: 'dmy' }).days.has('2025-04-03'));
});

// ---------- attendance ----------
test('one row per time slot: titles, thousands, blank rows, totals, a money column', () => {
    const r = read('Malkin Sacks Commons\nPrinted 12/1/2025 by Pat Example\n\nDate,Time,Students,Sales\n11/3/2025,11:00 AM,"1,204",$45.00\n,11:15 AM,30,$1.00\n\n11/4/2025,11:00 AM,7,$1.00\nGrand Total,,"1,241",$47.00\n');
    assert.equal(r.shape, 'slots'); assert.equal(r.total, 1241); assert.equal(total(r, '2025-11-03'), 1234); assert.equal(r.skip.totals, 1); assert.equal(r.skip.unread, 0); assert.equal(r.step, 15);
    assert.equal([0, 5, 10].reduce((a, m) => a + at(r, '2025-11-03', 11, m), 0), 1204, 'a 15 minute count is spread without losing anyone');
    assert.ok(!JSON.stringify([...r.days]).includes('Pat'));
});
test('one row per swipe: voids, denials, reversals and zero counts do not count', () => {
    const r = read('Swipe Time,Terminal,Status,Qty\n11/4/2025 11:01:12 AM,4,Approved,1\n11/4/2025 11:02:40 AM,4,DENIED - no meals,1\n11/4/2025 11:03:07 AM,5,Approved,0\n11/4/2025 11:04:55 AM,5,Approved,1\n11/4/2025 11:06:03 AM,5,Approved,1\n11/4/2025 11:07:41 AM,5,Void,-1\n11/4/2025 11:08:00 AM,5,Void,1');
    assert.equal(r.total, 2); assert.equal(r.skip.voided, 3); assert.equal(r.skip.zero, 1); assert.deepEqual(r.doors, ['Terminal 4', 'Terminal 5']); assert.equal(total(r, '2025-11-04', 'Terminal 5'), 1);
    assert.equal(read('When,Voided\n2025-11-04 11:01:12,N\n2025-11-04 11:02:12,Y\n2025-11-04 11:04:12,').total, 2);
});
test('grids: dates, weekdays or doors across, and turned on their side', () => {
    const a = read('Week of November 3 2025\nTime,Mon 11/3,Tue 11/4,Total\n11:00 AM,10,12,22\n11:15 AM,20,22,42\nTotal,30,34,64'); assert.equal(a.shape, 'grid'); assert.deepEqual([total(a, '2025-11-03'), total(a, '2025-11-04')], [30, 34]); assert.equal(a.skip.totals, 1);
    const b = read('Date,11:00,11:15,11:30,Total\n11/3/2025,5,6,7,18\n11/4/2025,1,2,3,6'); assert.deepEqual([total(b, '2025-11-03'), total(b, '2025-11-04'), b.step], [18, 6, 15]);
    const c = read('Time,Monday,Tuesday\n11:00,5,6\n11:30,1,2'); assert.equal(c.undated, 'week'); assert.equal(total(c, 'dow:1'), 6); assert.equal(total(read('Time,Monday,Tuesday\n11:00,5,6\n11:30,1,2', { day: '2025-11-02' }), '2025-11-04'), 8);
    const d = read('Date,Time,Courtyard Entrance,Student Center Entrance,Total\n11/3/2025,11:00 AM,5,6,11\n11/3/2025,11:15 AM,1,2,3'); assert.deepEqual([total(d, '2025-11-03', 'Courtyard Entrance'), total(d, '2025-11-03', 'Student Center Entrance'), d.total], [6, 8, 14]);
    const e = read(',Mon 11/3/2025,,Tue 11/4/2025,\nTime,North,South,North,South\n11:00 AM,1,2,3,4\n11:30 AM,1,2,3,4'); assert.deepEqual([total(e, '2025-11-03', 'South'), total(e, '2025-11-04', 'North')], [4, 6]);
    const f = read('Door,11:00,11:15,11:30\nNorth Door,5,6,7\nSouth Door,1,2,3'); assert.equal(total(f, 'any', 'North Door'), 18);
    const g = read('Time,North,South\nMonday 11/3/2025,,\n11:00 AM,1,2\n11:15 AM,1,2\nTuesday 11/4/2025,,\n11:00 AM,5,5'); assert.deepEqual([total(g, '2025-11-03'), total(g, '2025-11-04')], [6, 10], 'a line with only a date starts a new day');
});
test('only the right column is taken as the number of students', () => {
    assert.equal(read('Date,Time,Register,Transactions,Avg Check\n11/3/2025,11:00 AM,3,40,9.5\n11/3/2025,11:15 AM,3,50,9.1').total, 90); assert.equal(read('Time,Entries,Exits,Occupancy\n11:00,5,1,4\n11:15,6,2,8').total, 11);
    assert.equal(read('Date,Time,Meal Plan,Guest,Total\n11/3/2025,11:00 AM,5,1,6\n11/3/2025,11:15 AM,5,3,8').total, 14); assert.equal(read('Date,Hour,Swipes\n2025-11-03,11,50\n2025-11-03,12,60').step, 60); assert.equal(at(read('Date,Time,Swipes\n20251103,1115,50\n20251103,1130,60'), '2025-11-03', 11, 30), 20);
    assert.equal(read('Time;Students\n11:00;4\n11:15;5').total, 9); assert.equal(read('Time\tStudents\n11:00\t4\n11:15\t5').total, 9); assert.equal(read('11:00,4\n11:15,5').total, 9);
    assert.match(read('Meal,Participation\nLunch,45%\nDinner,50%').error, /percentages/); assert.match(read('a,b\nfoo,bar', { kind: 'attendance' }).error, /No times/); assert.ok(read('Time,Students\n').error);
});
test('totals per meal without times keep working', () => {
    const r = read('Date,Breakfast,Lunch,Dinner,Total\n11/3/2025,100,400,350,850\n11/4/2025,110,410,360,880'); assert.equal(r.shape, 'totals'); const lib = saved(r), v = H.view(lib, { when: '2025-11-04', meal: 'Lunch' }, ENTRANCES); assert.equal(v.total, 410); assert.ok(v.flat);
    const S = { openTime: '11:00', durationMin: 60, binMin: 15, arrivalRates: [1, 3, 3, 1] }, p = H.arrivals(v, S); assert.equal(Math.round(p.arrivalRates.reduce((a, b) => a + b * 15, 0)), 410); assert.equal(p.arrivalRates[1] / p.arrivalRates[0], 3);
    assert.equal(total(read('Date,Meal Period,Count\n11/3/2025,Lunch,400\n11/3/2025,Dinner,300'), '2025-11-03'), 700);
});
test('after midnight belongs to the evening before, whichever way the file writes it', () => {
    const own = read('Date,Time,Count\n11/3/2025,11:30 PM,10\n11/3/2025,12:00 AM,5\n11/3/2025,12:30 AM,4\n11/4/2025,11:30 PM,10\n11/4/2025,12:00 AM,3'); assert.deepEqual([total(own, '2025-11-03'), total(own, '2025-11-04')], [19, 13]);
    const next = read('Date,Time,Count\n11/3/2025,11:30 PM,10\n11/4/2025,12:00 AM,5\n11/4/2025,11:00 AM,4\n11/4/2025,11:30 AM,4\n11/4/2025,11:30 PM,10\n11/5/2025,12:00 AM,3'); assert.deepEqual([total(next, '2025-11-03'), total(next, '2025-11-04')], [15, 21]);
    const newest = read('Swiped At\n11/4/2025 12:10 AM\n11/3/2025 11:31 PM\n11/3/2025 11:02 AM'); assert.equal(total(newest, '2025-11-03'), 3);
    const grid = read('Time,11/3/2025,11/4/2025\n10:00 PM,5,6\n11:00 PM,5,6\n12:00 AM,2,3\n1:00 AM,1,1'); assert.deepEqual([total(grid, '2025-11-03'), total(grid, '2025-11-04')], [13, 16]);
    const lib = saved(own), p = H.arrivals(H.view(lib, { when: '2025-11-03', meal: 'All day' }, ENTRANCES), {}); assert.equal(p.openTime, '23:30'); assert.equal(p.durationMin, 90);
    const spill = saved('Swiped At\n11/4/2025 12:10 AM\n11/4/2025 11:15 AM\n11/4/2025 11:17 AM'); assert.deepEqual(spill.dates(), ['2025-11-04'], 'a night that spilled over from before the file is not offered as a day');
});
test('times without AM or PM are read as a lunch, and that can be changed', () => {
    const t = 'Time,Count\n11:00,5\n11:30,6\n12:00,7\n12:30,8\n1:00,9\n1:30,4', r = read(t); assert.equal(r.clock, 'pm'); assert.ok(at(r, 'any', 13, 0) > 0); assert.equal(r.total, 39); assert.equal(read(t, { clock: 'asis' }).clock, 'asis');
    const day = read('Time,Count\n7:00,5\n8:00,5\n11:00,5\n12:00,7\n1:00,9\n5:00,8\n7:00,6'); assert.equal(at(day, 'any', 19, 0) > 0, true); assert.equal(day.total, 45); assert.equal(read('Time,Count\n07:00,5\n10:00,5\n12:30,7').clock, null);
});
test('clock changes and universal time', () => {
    const fall = read('Time\n2025-11-02 01:30:00-05:00\n2025-11-02 01:30:00-06:00\n2025-11-02 11:00:00-06:00'); assert.equal(fall.total, 3); assert.equal(total(fall, '2025-11-01'), 2);
    const spring = read('Date,Time,Count\n3/9/2025,1:45 AM,4\n3/9/2025,3:00 AM,5\n3/9/2025,11:00 AM,6'); assert.equal(spring.total, 15); assert.equal(total(spring, '2025-03-09'), 6);
    const z = read('Time\n2025-11-04T17:32:00Z\n2025-11-04T18:02:09Z\n2025-11-05T00:10:00Z'); assert.equal(z.zone, 'local'); assert.equal(total(z, '2025-11-04'), 3); assert.equal(at(z, '2025-11-04', 11, 30), 1); assert.equal(at(z, '2025-11-04', 18, 10), 1); assert.equal(at(read('Time\n2025-11-04T17:32:00Z', { zone: 'asis' }), '2025-11-04', 17, 30), 1);
    const july = read('Time\n2025-07-01T17:32:00Z\n2025-07-01T17:33:00Z'); assert.equal(at(july, '2025-07-01', 12, 30), 2, 'summer time');
});
test('meals: a column in the file, or the quiet moments of the day', () => {
    const r = read('Date,Time,Meal Period,Count\n11/3/2025,10:00 AM,Breakfast,5\n11/3/2025,10:30 AM,Breakfast,5\n11/3/2025,11:00 AM,Lunch,50\n11/3/2025,1:00 PM,Lunch,40\n11/3/2025,5:00 PM,Supper,60'), lib = saved(r); assert.deepEqual(H.mealsFor(lib, '2025-11-03'), ['Breakfast', 'Lunch', 'Dinner', 'All day']);
    const n = m => H.view(lib, { when: '2025-11-03', meal: m }, ENTRANCES).total; assert.equal(n('Breakfast') + n('Lunch') + n('Dinner'), n('All day')); assert.equal(n('Dinner'), 60);
    const s = saved(H.sampleCounts(ENTRANCES)), M = H.mealsFor(s, 'avg:all'); assert.deepEqual(M.slice(0, 3), ['Breakfast', 'Lunch', 'Dinner']); const v = m => H.view(s, { when: '2025-11-04', meal: m }, ENTRANCES).total; assert.ok(Math.abs(M.slice(0, -1).reduce((a, m) => a + v(m), 0) - v('All day')) < 1e-6);
});

// ---------- privacy ----------
test('names, ids and cards are emptied while reading and never kept', () => {
    const secret = /Smith|Lee|Jo\b|6001|jsmith|4111|Pat|Clerk/, text = 'Report run by Pat Clerk\nLast Name,First Name,Student ID,Card Number,Email,Swipe Date,Swipe Time,Location,Cashier\nSmith,Jo,60012341,4111222233,jsmith@x.edu,11/4/2025,11:02:13 AM,Courtyard Entrance,Pat Clerk\nLee,Al,60012342,4111222234,alee@x.edu,11/4/2025,11:03:13 AM,Courtyard Entrance,Pat Clerk\n', T = table(text), r = H.read(T, {}, ENV);
    assert.equal(r.total, 2); assert.deepEqual(r.private, ['Last Name', 'First Name', 'Student ID', 'Card Number', 'Email', 'Cashier']); assert.doesNotMatch(JSON.stringify([T.rows, r, [...r.days]]), secret); const lib = saved(r); lib.save(); assert.doesNotMatch(lib.store.getItem(H.Library.KEY), secret);
    const bare = table('Jo Smith,60012341,11/4/2025 11:02,Main Entrance\nAl Lee,60012342,11/4/2025 11:07,Main Entrance\nBo Kim,60012343,11/4/2025 11:09,Side Door\nCy Day,60012344,11/4/2025 11:12,Side Door'), b = H.read(bare, {}, ENV); assert.equal(b.total, 4); assert.equal(b.hidden, 2); assert.doesNotMatch(JSON.stringify(bare.rows), secret); assert.deepEqual(b.doors, ['Main Entrance', 'Side Door']);
    const odd = 'Time,Location\n' + Array.from({ length: 30 }, (_, i) => `11/4/2025 11:${String(i).padStart(2, '0')},Person${String.fromCharCode(65 + i % 26)}${i} Smith`).join('\n'), o = H.read(table(odd), {}, ENV); assert.deepEqual(o.doors, [], 'a location column full of different people is not a door');
    assert.equal(read('Time,Student\n11:00,40\n11:15,50').total, 90, 'a column called Student that holds counts');
});

// ---------- workbooks ----------
test('xlsx: shared, rich and inline text, dates, times, custom formats, gaps between cells', async () => {
    const rows = [['Door counts'], [], ['Date', 'Time', 'Location', 'Students'], [{ v: NOV3, s: 1 }, { v: 11 / 24, s: 2 }, 'Courtyard Entrance', 40], [{ v: NOV3, s: 4 }, { v: 11.25 / 24, s: 2 }, { i: 'Student Center Entrance' }, 1204], [{ v: NOV3 + 1, s: 1 }, { v: 0.5, s: 5 }, 'Courtyard Entrance', 7], ['Total', '', '', 1251]];
    for (const o of [{}, { how: 0 }, { prefix: 'x' }, { noRefs: true }]) { const [t] = await openAll(xlsx([{ name: 'Sheet1', rows }], o)), r = t.r; assert.equal(r.total, 1251, JSON.stringify(o)); assert.equal(total(r, '2025-11-03'), 1244); assert.equal(at(r, '2025-11-04', 12, 0, 'Courtyard Entrance') > 0, true); assert.equal(r.skip.totals, 1); assert.deepEqual(r.doors, ['Courtyard Entrance', 'Student Center Entrance']); }
    const swipes = await openAll(xlsx([{ name: 'A', rows: [['Swiped'], [{ v: NOV3 + 0.4596412037, s: 3 }], [{ v: NOV3 + 0.7083333333, s: 3 }]] }])); assert.equal(at(swipes[0].r, '2025-11-03', 17, 0), 1, 'a rounding error does not turn 5:00 into 4:59');
    const raw = await openAll(xlsx([{ name: 'A', rows: [['Date', 'Time', 'Count'], [NOV3, 0.4583333, 5], [NOV3, 0.46875, 6]] }])); assert.equal(total(raw[0].r, '2025-11-03'), 11, 'dates left as plain numbers');
});
test('xlsx: the 1904 calendar, several sheets, hidden sheets, merged headings', async () => {
    const mac = await openAll(xlsx([{ name: 'A', rows: [['Date', 'Time', 'Count'], [{ v: NOV3 - 1462, s: 1 }, { v: 0.5, s: 2 }, 5], [{ v: NOV3 - 1462, s: 1 }, { v: 0.51041666, s: 2 }, 5]] }], { old: true })); assert.equal(total(mac[0].r, '2025-11-03'), 10);
    const many = await openAll(xlsx([{ name: 'Nov 3 2025', rows: [['Time', 'Count'], [{ v: 0.5, s: 2 }, 5]] }, { name: 'Nov 4 2025', rows: [['Time', 'Count'], [{ v: 0.5, s: 2 }, 6]] }, { name: 'secret', hidden: true, rows: [['Time', 'Count'], [{ v: 0.5, s: 2 }, 99]] }])); assert.deepEqual(many.map(t => t.sheet), ['Nov 3 2025', 'Nov 4 2025']); assert.equal(total(many[1].r, '2025-11-04'), 6, 'the sheet name gives the day');
    const [m] = await openAll(xlsx([{ name: 'Menu', merge: ['A3:A4', 'A1:C1'], rows: [['Weekly menu', '', ''], ['Station', 'Monday', 'Tuesday'], ['Grill', 'Burger', 'Hot Dog'], ['', 'Fries', 'Tots']] }])); assert.deepEqual(m.r.items.map(i => i.station), ['Grill', 'Grill', 'Grill', 'Grill']);
});
test('files that cannot be read say what to do instead', async () => {
    const bad = (b, re, name = 'x') => assert.rejects(H.open(name, new Uint8Array(b)), e => e instanceof H.Trouble && re.test(e.message)); const ole = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
    await bad(Buffer.from('%PDF-1.7'), /PDF/); await bad([...ole, ...Buffer.alloc(100)], /old Excel format.*\.xlsx/); await bad([...ole, ...Buffer.from('EncryptedPackage', 'utf16le')], /password/); await bad([0x89, 0x50, 0x4E, 0x47], /picture/); await bad([], /empty/);
    await bad(zip({ 'xl/workbook.bin': 'x' }), /xlsb/); await bad(zip({ 'word/document.xml': 'x' }), /Word/); await bad(zip({ 'content.xml': 'x' }), /OpenDocument/); await bad(zip({ 'Index/Tables.iwa': 'x' }), /Numbers/); await bad(zip({ 'a.csv': 'x' }), /zip/); await bad([0x50, 0x4B, 3, 4, 1, 2, 3], /damaged/); await bad(xlsx([{ name: 'A', rows: [['Time', 'Count'], [1, 2]] }]).slice(0, 400), /damaged/); await bad(Buffer.from('{"layout":{}}'), /saved layout/); await bad([1, 0, 0, 0, 2, 0, 0, 0, 9, 9], /could not be read/);
});
test('text files in other encodings, and web pages saved as .xls', async () => {
    const one = async (b, name = 'x.csv') => H.read((await H.open(name, new Uint8Array(b)))[0], {}, ENV); assert.equal((await one(Buffer.from('\uFEFFTime\tStudents\r\n11:00\t4\r\n', 'utf16le'))).total, 4); assert.equal((await one(Buffer.from('\uFEFFTime,Students\r11:00,4\r11:15,5\r'))).total, 9); assert.equal((await one(Buffer.from('sep=;\nTime;Students\n11:00;4\n11:15;"1,005"'))).total, 1009);
    const cafe = await one(Buffer.from('Time,Location,Count\n11:00,Caf\xe9 Door,4\n11:15,Caf\xe9 Door,4', 'latin1')); assert.deepEqual(cafe.doors, ['Caf\u00e9 Door']);
    assert.equal((await one(Buffer.from('<html><body><table><tr><th>Date<th>Time<th>Count</tr><tr><td>11/3/2025</td><td>11:00 AM</td><td><b>1,010</b></td></tr><tr><td>11/3/2025<td>11:15 AM<td>5</table>'), 'x.xls')).total, 1015);
    assert.equal((await one(Buffer.from('<?xml version="1.0"?><Workbook><Worksheet ss:Name="A"><Table><Row><Cell><Data>Time</Data></Cell><Cell><Data>Count</Data></Cell></Row><Row><Cell><Data ss:Type="DateTime">1899-12-31T11:00:00.000</Data></Cell><Cell><Data>7</Data></Cell></Row></Table></Worksheet></Workbook>'), 'x.xls')).total, 7);
    assert.deepEqual(H.paste('Time,Note\n11:00,"a ""b"", c\nd"\n12:00,e')[1], Object.assign(['11:00', 'a "b", c\nd'], { line: 2 })); assert.equal(H.paste('a,b\n1,"x\ny"\n3,4')[2].line, 4);
});

// ---------- menus ----------
test('a menu as a list: diet tags, yes and no columns, allergens, portions', () => {
    const r = read('Service Date,Meal,Station,Recipe Name,Diet,Allergens,Portions Served\n11/4/2025,Lunch,Grill,Hamburger,,"Wheat, Milk",200\n11/4/2025,Lunch,Grill,Black Bean Burger,VG,Wheat,40\n,,,Fries,"V, avoiding gluten",,120\n11/4/2025,Lunch,Salad Bar,Greek Salad,Vegetarian; Gluten Free,Milk,80\nTotal,,,,,,440'); assert.equal(r.kind, 'menu'); assert.equal(r.items.length, 4); assert.equal(r.skip.totals, 1);
    const g = n => r.items.find(i => i.name === n); assert.deepEqual([g('Hamburger').veg, g('Hamburger').gf, g('Hamburger').halal], [null, false, null]); assert.deepEqual([g('Black Bean Burger').veg, g('Black Bean Burger').gf], ['vegan', false]); assert.deepEqual([g('Fries').veg, g('Fries').gf, g('Fries').station, g('Fries').day], ['vegetarian', true, 'Grill', '2025-11-04']); assert.equal(g('Greek Salad').gf, true); assert.equal(g('Fries').served, 120);
    const y = read('Station,Item,Vegan,Vegetarian,Gluten Free,Halal\nGrill,Burger,N,N,N,Y\nGrill,Tofu,Y,Y,Y,').items; assert.deepEqual([y[0].veg, y[0].gf, y[0].halal, y[1].veg, y[1].gf, y[1].halal], ['meat', false, true, 'vegan', true, null]);
    const codes = 'Station,Item,Tags\nGrill,A,V\nGrill,B,VG'; assert.deepEqual(read(codes).items.map(i => i.veg), ['vegetarian', 'vegan']); assert.deepEqual(read(codes, { V: 'vegan', VG: 'vegetarian' }).items.map(i => i.veg), ['vegan', 'vegetarian']);
});
test('what the file does not say is unknown, and a guess never says gluten-free or halal', () => {
    const lib = new H.Library(new Store()), d = name => lib.diet({ name, ...H.dietOf({ name }, {}) }); for (const n of ['Roast Chicken', 'Chef Special', 'Rice', 'Gumbo', 'Vegetable Beef Soup']) { const q = d(n); assert.ok(q.guess && !q.gf && !q.halal && q.unsaid, n); }
    assert.equal(d('Vegetable Beef Soup').veg, 'meat'); assert.equal(d('Chef Special').veg, 'meat', 'unknown food is not offered to vegetarians'); assert.equal(d('Steamed Broccoli').veg, 'vegetarian'); assert.equal(d('Dirty Rice').veg, 'meat');
    assert.equal(d('Halal Chicken').halal, true); assert.equal(d('Non-Halal Beef').halal, false); assert.equal(d('Halal-style Chicken').halal, false); assert.equal(d('GF Pasta').gf, true); assert.equal(d('Vegan Chili').guess, false); assert.notEqual(d('Non-vegan brownie').veg, 'vegan');
    const c = H.dietOf({ name: 'Cookie', tags: 'vegan, GF', allergens: 'Milk, Wheat' }, {}); assert.deepEqual([c.veg, c.gf, c.clash], ['vegetarian', false, true], 'the careful answer wins when a file contradicts itself'); assert.equal(H.dietOf({ name: 'X', tags: 'Contains gluten' }, {}).gf, false); assert.equal(H.dietOf({ name: 'Curry', tags: 'VG', ingredients: 'coconut milk, chickpeas' }, {}).veg, 'vegan'); assert.equal(H.dietOf({ name: 'Dip', tags: 'Contains milk and fish' }, {}).halal, null);
});
test('weekly menus: days across with stations or items down, meals as headings, stations across', () => {
    const r = read('Week of 11/3/2025,,,\nStation,Monday,Tuesday,Wednesday\nLUNCH,,,\nGrill,Burger (GF),Hot Dog,Veggie Burger (VG)\n,Fries (V),Tots,Fries\nPasta,Alfredo,Penne,Closed\nDINNER,,,\nGrill,Steak,Ribs,Wings'), f = (d, m, s) => r.items.filter(i => i.day === d && i.meal === m && i.station === s).map(i => i.name); assert.deepEqual(f('2025-11-03', 'Lunch', 'Grill'), ['Burger', 'Fries']); assert.deepEqual(f('2025-11-05', 'Dinner', 'Grill'), ['Wings']); assert.deepEqual(f('2025-11-05', 'Lunch', 'Pasta'), []); assert.equal(r.items.find(i => i.name === 'Burger').gf, true);
    const s = read('Meal,Station,11/3/2025,11/4/2025\nLunch,Grill,"Burger\nFries, curly","Hot Dog\n* Tots"\n,Pasta,Alfredo,Penne\nDinner,Grill,Steak,Ribs'); assert.deepEqual(s.items.filter(i => i.day === '2025-11-04').map(i => [i.meal, i.station, i.name].join('/')), ['Lunch/Grill/Hot Dog', 'Lunch/Grill/Tots', 'Lunch/Pasta/Penne', 'Dinner/Grill/Ribs']);
    const x = read('Date,Meal,Grill,Pasta\n11/3/2025,Lunch,"Burger, Fries","Penne (V, GF), Alfredo"\n11/3/2025,Dinner,"Steak, Fries","Ziti, Pesto"'); assert.equal(x.split, 'commas'); assert.deepEqual(x.items.filter(i => i.meal === 'Lunch').map(i => i.station + ':' + i.name), ['Grill:Burger', 'Grill:Fries', 'Pasta:Penne', 'Pasta:Alfredo']);
    const h = read('Item,Monday,Tuesday\nGrill,,\nEntree,Burger,Hot Dog\nSide,Fries,Tots\nPasta,,\nEntree,Penne,Ziti', { kind: 'menu' }); assert.ok(!h.error);
    const two = read(',Monday,,Tuesday,\nStation,Lunch,Dinner,Lunch,Dinner\nGrill,Burger,Steak,Hot Dog,Ribs'); assert.deepEqual(two.items.map(i => [i.day, i.meal, i.name].join('/')), ['dow:1/Lunch/Burger', 'dow:1/Dinner/Steak', 'dow:2/Lunch/Hot Dog', 'dow:2/Dinner/Ribs']);
});
test('stations are matched by name, remembered, and may go to several counters', () => {
    const m = n => H.matchStation(n, STATIONS); assert.deepEqual(m('GRILL'), ['st-grill']); assert.deepEqual(m('The Grill Station'), ['st-grill']); assert.deepEqual(m('Stir-Fry'), ['st-stir']); assert.deepEqual(m('Soups'), ['st-soup']); assert.deepEqual(m('Ice Cream'), ['st-ice-n', 'st-ice-s']); assert.deepEqual(m('Sushi'), []); assert.deepEqual(m('Salads'), ['st-salad']);
    const store = new Store(), lib = new H.Library(store); lib.stations[H.norm('Sushi')] = ['st-stir']; lib.stations[H.norm('Grill')] = []; lib.doors[H.norm('Reader 9')] = 'center'; lib.save(); const again = new H.Library(store).load(); assert.deepEqual(again.stationTo('SUSHI', STATIONS), ['st-stir']); assert.deepEqual(again.stationTo('Grill', STATIONS), [], 'left out stays left out'); assert.equal(again.doorTo('Reader 9', ENTRANCES), 'center');
});
test('portions become a popularity from 1 to 5 within a station', () => {
    assert.deepEqual(H.popularity([{ served: 200 }, { served: 100 }, { served: 3 }, { served: 0 }]), [5, 3, 1, 1]); assert.deepEqual(H.popularity([{ served: null, pop: 2 }, { served: null }]), [2, 3]); assert.deepEqual(H.popularity([{ served: 100 }, { served: null }]), [5, 5]); assert.deepEqual(read('Station,Item,Popularity\nGrill,A,100\nGrill,B,20').items.map(i => i.pop), [5, 1]);
});

// ---------- the library ----------
const DAY = (d, n) => `Date,Time,Count\n${d},11:00 AM,${n}\n${d},11:15 AM,${n + 5}\n${d},11:30 AM,${n + 9}`;
test('the same file twice is not counted twice; a corrected one replaces; other doors add up', () => {
    const lib = saved(DAY('11/3/2025', 10), DAY('11/3/2025', 10)); assert.equal(H.dayTotal(lib.days.get('2025-11-03')), 44); const fix = read(DAY('11/3/2025', 20)); assert.deepEqual((({ differ, old, now, sum }) => ({ differ, old, now, sum }))(lib.plan(fix.days)), { differ: 1, old: 44, now: 74, sum: 118 }); lib.addDays(fix.days); assert.equal(H.dayTotal(lib.days.get('2025-11-03')), 74); lib.addDays(read(DAY('11/3/2025', 1)).days, 'add'); assert.equal(H.dayTotal(lib.days.get('2025-11-03')), 91);
    const doors = saved('Date,Time,North\n11/3/2025,11:00,5\n11/3/2025,11:15,5\n11/3/2025,11:30,9', 'Date,Time,Count\n11/3/2025,5:00 PM,50\n11/3/2025,5:15 PM,50'); assert.equal(H.dayTotal(doors.days.get('2025-11-03')), 119, 'dinner is added to lunch');
    const A = n => ({ name: n, res: read(DAY('11/3/2025', 10)) }), two = H.together([A('a'), A('a (1)')]); assert.equal(H.dayTotal(two.days.get('2025-11-03')), 44); assert.deepEqual(two.same, ['a (1)']);
    const reg = H.together([{ name: 'Register 1', res: read(DAY('11/3/2025', 10)) }, { name: 'Register 2', res: read(DAY('11/3/2025', 50)) }]); assert.deepEqual(Object.keys(reg.days.get('2025-11-03').doors).sort(), ['Register 1', 'Register 2']); assert.equal(H.dayTotal(reg.days.get('2025-11-03')), 208);
    const list = [1, 4, 7, 16, 19, 22, 24, 31, 38].map(m => `11/3/2025 11:${String(m).padStart(2, '0')}:09 AM`), detail = 'Swiped At\n' + list.join('\n'), report = 'Date,Time,Count\n11/3/2025,11:00 AM,3\n11/3/2025,11:15 AM,4\n11/3/2025,11:30 AM,2'; for (const L of [[detail, report], [report, detail]]) { const d = saved(...L).days.get('2025-11-03'); assert.equal(H.dayTotal(d), 9, 'swipes and a report of the same swipes'); assert.equal(d.doors[''][H.slot(661)], 2); }
    const menu = 'Date,Meal,Station,Item\n11/3/2025,Lunch,Grill,Burger', m = saved(menu, menu); assert.equal(m.menus.get('2025-11-03').meals.Lunch.Grill.length, 1);
});
test('saving, loading, damaged data, a full browser, and downloads that read back in', () => {
    const lib = saved(H.sampleSwipes(ENTRANCES), H.sampleMenu(STATIONS)); lib.fixes.hamburger = { veg: 'meat', gf: false, halal: true }; assert.ok(lib.save()); const again = new H.Library(lib.store).load(); assert.deepEqual(again.toJSON(), lib.toJSON());
    for (const t of ['{', '[]', '{"v":1,"days":{"__proto__":{},"2025-11-03":{"d":{"a":5,"b":"zz:!!","c":"0:-5,zzzzzzzz"}}, "x":1},"menus":{"2025-11-03":{"m":{"L":{"G":[[9],[0]]}}}},"items":[1]}']) { const s = new Store(); s.setItem(H.Library.KEY, t); const q = new H.Library(s).load(); assert.ok(q.days.size <= 1); H.view(q, { when: 'busy', meal: 'All day' }, ENTRANCES); }
    const full = saved(DAY('11/3/2025', 10)); full.store.room = 10; assert.equal(full.save(), false); assert.match(full.trouble, /no room/); assert.equal(full.days.size, 1, 'still usable for this visit');
    const csv = H.exportCounts(lib), back = read(csv.counts), v = (l, m) => H.view(l, { when: '2025-11-18', meal: m }, ENTRANCES); assert.equal(back.total, 1506); for (const [k, d] of lib.days) assert.deepEqual(H.sum(H.all(back.days.get(k))), H.sum(H.all(d))); assert.ok(v(lib, 'Lunch').total > 0);
    const mb = read(H.exportMenus(lib)); assert.equal(mb.items.length, [...lib.menus.values()].flatMap(M => Object.values(M.meals).flatMap(S => Object.values(S).flat())).length); assert.match(H.exportMenus(saved('Station,Item\nGrill,"=cmd()"\nGrill,Fries')), /'=cmd/); assert.equal(read(H.exportMenus(saved('Station,Item\nGrill,"=cmd()"\nGrill,Fries'))).items[0].name, '=cmd()');
    const year = new H.Library(new Store()); const one = read(H.sampleCounts(ENTRANCES)).days.get('2025-11-04'); for (let i = 0; i < 365; i++) year.days.set(H.isoDay(H.dayNum(2025, 1, 1) + i), one); assert.ok(JSON.stringify(year.toJSON()).length < 700000, 'a year of days fits');
});
test('samples read cleanly, say they are made up, and leave when real data arrives', () => {
    for (const s of [H.sampleCounts(ENTRANCES), H.sampleSwipes(ENTRANCES), H.sampleMenu(STATIONS)]) { assert.match(s, /made up/); const r = read(s); assert.ok(!r.error && r.sample, r.error); assert.equal(r.skip.unread, 0); } const lib = saved(H.sampleCounts(ENTRANCES)); assert.equal(lib.days.size, 14); lib.addDays(read(DAY('11/3/2025', 10)).days); assert.deepEqual([...lib.days.keys()], ['2025-11-03']); assert.equal(H.dayTotal(lib.days.get('2025-11-03')), 44);
});

// ---------- using a day ----------
test('a day, an average and the busiest day', () => {
    const lib = saved(...[['11/3/2025', 10], ['11/4/2025', 30], ['11/10/2025', 20]].map(a => DAY(...a))), v = when => H.view(lib, { when, meal: 'Lunch' }, ENTRANCES); assert.equal(v('2025-11-03').total, 44); assert.equal(v('avg:1').total, 59); assert.deepEqual(v('avg:1').days, ['2025-11-10', '2025-11-03']); assert.equal(v('avg:all').total, 74); assert.deepEqual(v('busy').days, ['2025-11-04']); assert.equal(v('avg:0').total, 0);
    const S = H.arrivals(v('2025-11-03'), {}); assert.deepEqual([S.openTime, S.durationMin, S.binMin, S.arrivalRates.map(r => Math.round(r * 15))], ['11:00', 45, 15, [10, 15, 19]]);
    const stray = saved('Swiped At\n11/3/2025 5:03 AM\n' + Array.from({ length: 200 }, (_, i) => `11/3/2025 11:${String(i % 60).padStart(2, '0')} AM`).join('\n')), a = H.arrivals(H.view(stray, { when: '2025-11-03', meal: 'All day' }, ENTRANCES), {}); assert.equal(a.openTime, '11:00'); assert.equal(a.out, 1);
    const cut = H.view(lib, { when: '2025-11-03', meal: 'Lunch', from: 675, to: 690 }, ENTRANCES); assert.equal(cut.total, 15);
});
test('doors: several registers to one entrance, some left out, others keep their share', () => {
    const lib = saved('Date,Time,Location,Count\n11/3/2025,11:00,Reg 1,30\n11/3/2025,11:00,Reg 2,30\n11/3/2025,11:00,Reg 3,40\n11/3/2025,11:00,Bruff Cafe,500\n11/3/2025,11:15,Reg 1,1'); Object.assign(lib.doors, { 'reg 1': 'court', 'reg 2': 'court', 'reg 3': 'center', 'bruff cafe': 0 }); const v = H.view(lib, { when: '2025-11-03', meal: 'Lunch' }, ENTRANCES); assert.equal(v.total, 101); const w = H.entranceWeights(lib, v, ENTRANCES).weights; assert.deepEqual([w.court, w.center], [60.4, 39.6]);
    const three = [...ENTRANCES, { id: 'east', name: 'East', weight: 5 }], w3 = H.entranceWeights(lib, v, three); assert.equal(w3.weights.east, 50); assert.deepEqual(w3.kept, ['East']); lib.doors['reg 3'] = ''; assert.equal(H.entranceWeights(lib, H.view(lib, { when: '2025-11-03', meal: 'Lunch' }, ENTRANCES), ENTRANCES).weights, null, 'one known door says nothing about the split');
});
test('everything lands on the layout, and only there', () => {
    const lib = saved('Date,Time,Courtyard Entrance,Student Center Entrance\n11/4/2025,11:00,30,10\n11/4/2025,11:15,30,10', 'Date,Meal,Station,Item,Tags,Portions Served\n11/4/2025,Lunch,Grill,Burger,,200\n11/4/2025,Lunch,Grill,Tofu <b>x</b>,VG,40\n11/4/2025,Lunch,Sushi,Roll,,9\n11/4/2025,Dinner,Grill,Steak,,9'), v = H.view(lib, { when: '2025-11-04', meal: 'Lunch' }, ENTRANCES), m = H.menusFor(lib, H.menuFor(lib, '2025-11-04', 'Lunch', v.days), STATIONS); assert.deepEqual(m.left, ['Sushi']); assert.deepEqual(m.guesses.map(g => g.name), ['Burger']);
    const layout = { floors: [{ entrances: ENTRANCES.map(e => ({ ...e })), stations: STATIONS.map(s => ({ ...s, menu: [{ name: 'Old' }] })) }] }, S = { openTime: '7:00', durationMin: 10, binMin: 5, arrivalRates: [1, 1], walkSpeed: 1.3 }; H.apply(layout, S, { settings: H.arrivals(v, S), weights: H.entranceWeights(lib, v, ENTRANCES).weights, menus: m.menus });
    assert.deepEqual(S, { openTime: '11:00', durationMin: 30, binMin: 15, arrivalRates: [40 / 15, 40 / 15], walkSpeed: 1.3 }); assert.deepEqual(layout.floors[0].entrances.map(e => e.weight), [75, 25]); assert.deepEqual(layout.floors[0].stations[0].menu, [{ name: 'Burger', veg: 'meat', gf: false, halal: false, pop: 5 }, { name: 'Tofu <b>x</b>', veg: 'vegan', gf: false, halal: false, pop: 1 }]); assert.equal(layout.floors[0].stations[1].menu[0].name, 'Old', 'stations without a menu in the file keep theirs');
});
test('the menu for a date: that date, or that weekday, but never another date', () => {
    const lib = saved('Station,Monday,Tuesday\nGrill,Burger,Hot Dog\nPasta,Ziti,Penne', 'Date,Meal,Station,Item\n11/4/2025,Lunch,Grill,Special'); const f = w => { const q = H.menuFor(lib, w, 'Lunch', w.startsWith('avg') ? [] : [w]); return q && q.day; }; assert.equal(f('2025-11-04'), '2025-11-04'); assert.equal(f('2025-11-11'), 'dow:2'); assert.equal(f('2025-11-12'), null); assert.equal(f('avg:1'), 'dow:1');
});

// ---------- size ----------
test('200,000 swipes are read in a few seconds, in small steps', async () => {
    const L = ['Name,Card,Swiped At,Location,Status']; for (let i = 0; i < 200000; i++) { const s = 25200 + i * 7 % 50400, d = 1 + i % 28; L.push(`"Smith, P${i}",${60000000 + i},11/${d}/2025 ${Math.floor(s / 3600) % 12 || 12}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')} ${s < 43200 ? 'AM' : 'PM'},Door ${i % 3},Approved`); }
    const bytes = new TextEncoder().encode(L.join('\n')), t0 = performance.now(); const [T] = await H.open('big.csv', bytes, () => true); let last = performance.now(), worst = 0; H.prepare(T, ENV); const prep = performance.now() - last; last = performance.now(); const r = await (async () => { const g = H.analyse(T, {}, ENV); for (;;) { const q = g.next(), n = performance.now(); worst = Math.max(worst, n - last); last = n; if (q.done) return q.value; } })(); const ms = performance.now() - t0;
    assert.equal(r.total, 200000); assert.equal(r.days.size, 28); assert.equal(r.hidden, 2); assert.ok(ms < 8000, `${Math.round(ms)} ms`); assert.ok(worst < 1500 && prep < 1500, `longest step ${Math.round(worst)} ms, getting ready ${Math.round(prep)} ms`);
});

test('a guess from the name leans to meat when a dish often has meat or fish in it', () => {
    for (const n of ['Roll', 'California Roll', 'Egg Rolls', 'Red Beans and Rice', 'Refried Beans', 'Fried Rice', 'Gumbo', 'Miso Soup', 'Chef Special']) assert.equal(H.guessVeg(n), 'meat', n);
    for (const n of ['Dinner Roll', 'Cinnamon Rolls', 'Fries', 'Cheese Pizza', 'Meatless Lasagna']) assert.equal(H.guessVeg(n), 'vegetarian', n);
});

// ---------- columns found by what is in them, look-alike stations, stations without a menu ----------
const HALL = [['g-salad', 'Garden (salad)'], ['g-fruit', 'Garden (fruit & yogurt)'], ['grilled', 'Grilled'], ['simmered', 'Simmered (soup)'], ['hearth', 'Hearth'], ['drinks1', 'Drinks', 'drinks'], ['grill', 'Grill (Featured)'], ['stir', 'Stir Fry'], ['pasta', 'Pasta'], ['salad', 'Salad Bar'], ['drinks-s', 'Drinks South', 'drinks'], ['ice-n', 'Ice Cream North', 'dessert'], ['ice-s', 'Ice Cream South', 'dessert']].map(([id, name, kind]) => ({ id, name, kind: kind || 'food' }));
const diets = (r, n) => { const i = r.items.find(q => q.name === n); return [i.veg, i.gf, i.halal]; };
test('a diet column is found by its heading or by what is in it, and can be changed or switched off', () => {
    for (const head of ['Traits', 'Attributes', 'Claims', 'Special Diets', 'Dietary Preferences', 'Suitable For', 'Zed']) {
        const r = read(`Station,Item,${head}\nGrill,Burger,\nGrill,Tofu Stir Fry,Vegan\nGrill,Wings,Halal\nGrill,Penne,"Vegan, Avoiding Gluten"`); assert.equal(r.used.tags, 2, head); assert.deepEqual([diets(r, 'Burger'), diets(r, 'Tofu Stir Fry'), diets(r, 'Wings'), diets(r, 'Penne')], [[null, null, null], ['vegan', null, null], [null, null, true], ['vegan', true, null]], head); assert.deepEqual(r.unused, []);
    }
    const t = 'Station,Item,Traits,Allergens\nGrill,Bowl,Vegan,Milk', off = read(t, { tags: -1 }), no = read(t, { allergens: -1 }), swap = read('Station,Item,Notes\nGrill,Bowl,Vegan as served', { tags: 2 }); assert.equal(diets(read(t), 'Bowl')[0], 'vegetarian', 'milk rules out vegan'); assert.equal(diets(off, 'Bowl')[0], null); assert.deepEqual(off.unused, ['Traits']); assert.equal(diets(no, 'Bowl')[0], 'vegan'); assert.deepEqual(no.unused, ['Allergens']); assert.equal(diets(swap, 'Bowl')[0], 'vegan');
    for (const k of ['tags', 'allergens', 'ingredients']) for (const q of [read('Station,Item\nGrill,Burger'), read('Station,Monday,Tuesday\nGrill,Burger,Ribs\nPasta,Ziti,Penne')]) { assert.deepEqual(q.cols[k][0], [-1, 'None']); assert.equal(q.used[k], -1); }
    const k = read('Category,Item\nVegan,Tofu\nMeat,Burger\nVegetarian,Mac'); assert.deepEqual(k.items.map(i => [i.station, i.veg]), [['', 'vegan'], ['', 'meat'], ['', 'vegetarian']]);
});
test('allergens and ingredients are found too, and only ever rule things out', () => {
    const a = read('Station,Item,Info\nGrill,Burger,"Milk, Wheat"\nGrill,Wrap,"Wheat; Soy"\nGrill,Rice,None'); assert.equal(a.used.allergens, 2); assert.deepEqual([diets(a, 'Burger')[1], diets(a, 'Rice')[1]], [false, null]);
    const i = read('Station,Item,Blurb\nGrill,Cookie,"wheat flour, sugar, butter, salt"\nGrill,Chili,"beans, tomato, onion, salt"'); assert.equal(i.used.ingredients, 2); assert.deepEqual([diets(i, 'Cookie')[1], diets(i, 'Chili')[1]], [false, null]);
    const x = read('Station,Item,Milk,Wheat,Fish,Vegan\nGrill,Cookie,X,X,,\nGrill,Tofu,,,,Y\nGrill,Taco,,,X,'); assert.equal(x.used.allergens, 'auto'); assert.deepEqual([diets(x, 'Cookie')[1], diets(x, 'Tofu')[0], diets(x, 'Taco')[0]], [false, 'vegan', 'meat']);
    const f = read('Station,Item,Free From\nGrill,Rice,"Gluten, Dairy"\nGrill,Bun,Dairy'); assert.deepEqual([diets(f, 'Rice')[1], diets(f, 'Bun')[1]], [true, null]); const g = read('Station,Item,Allergens\nGrill,Rice,Gluten Free\nGrill,Bun,Wheat'); assert.deepEqual([diets(g, 'Rice')[1], diets(g, 'Bun')[1]], [true, false]);
    const d = t => H.dietOf({ name: 'Dish', tags: t }, {}); assert.equal(d('Not Vegan').veg, null); assert.equal(d('Vegan option available').veg, null); assert.equal(d('Can be made gluten-free').gf, null); assert.equal(d('Vegetarian, Wheat').gf, false);
});
test('columns that are not used are named, for menus and for attendance', () => {
    assert.deepEqual(read('Date,Meal,Station,Item,Calories,Chef\n11/3/2025,Lunch,Grill,Burger,400,red team').unused, ['Calories', 'Chef']); assert.deepEqual(read('Swipe Time,Location,Tender,Amount\n11/3/2025 11:01 AM,North,Meal Swipe,$0.00\n11/3/2025 11:02 AM,North,Meal Swipe,$0.00').unused, ['Tender', 'Amount']);
    const p = read('Date,Time,Count,Traits\n11/3/2025,11:00 AM,4,Ann Smith\n11/3/2025,11:15 AM,5,Bob Jones\n11/3/2025,11:30 AM,5,Cat Doe'); assert.deepEqual([p.unused, p.private], [[], ['Traits']], 'names are thrown away whatever the heading says');
    const n = read('Line,Time\n' + Array.from({ length: 8 }, (_, i) => `${i + 1},11/3/2025 11:0${i}:10 AM`).join('\n')); assert.equal(n.total, 8, 'a row number is not a count');
});
test('a total row is called a total row, even when its label sits in a column that is thrown away', () => {
    const body = Array.from({ length: 30 }, (_, i) => `${109000 + i},"Zyx, Student${i}",9000${100 + i},North,11/3/2025 11:${10 + i}:00 AM,$0.00`).join('\n'), head = 'Tran #,Patron Name,Patron ID,Location,Time,Amount\n';
    for (const last of ['Total,,,,,$0.00', ',Grand Total,,,,$0.00', 'Total: 30,,,,,']) { const r = read(head + body + '\n' + last); assert.equal(r.total, 30); assert.deepEqual([r.skip.totals, r.skip.unread], [1, 0], last); } const r = read(head + body + '\n99,"Total, Ann",900,North,11/3/2025 11:50 AM,$0.00'); assert.equal(r.total, 31, 'a person whose name is Total still counts');
});
test('a look-alike station asks, a sure one says what else is similar, and one menu can feed two counters', () => {
    const q = (n, names) => { const a = H.askStation(n, HALL, names); return [a.ids, a.ask, a.like.map(s => s.id)]; };
    assert.deepEqual(q('Grill'), [[], true, ['grilled', 'grill']]); assert.deepEqual(q('Grill', ['Grill', 'Grilled']), [['grill'], false, []], 'the other one is in the file by name'); assert.deepEqual(q('The Salad Bar'), [['salad'], false, ['g-salad']]); assert.deepEqual(q('Soup'), [['simmered'], false, []]); assert.deepEqual(q('Pizza Oven'), [[], true, ['hearth']]); assert.deepEqual(q('Garden'), [[], true, ['g-salad', 'g-fruit']]); assert.deepEqual(q('Ice Cream'), [['ice-n', 'ice-s'], false, []]); assert.deepEqual(q('Beverages')[2], ['drinks1', 'drinks-s']); assert.deepEqual(q('Sushi'), [[], true, []]);
    for (const s of HALL) assert.deepEqual(q(s.name, HALL.map(o => o.name)), [[s.id], false, []], 'names copied from the layout always match'); const twin = [...HALL, { id: 'salad-2', name: 'Salad Bar', kind: 'food' }]; assert.deepEqual(H.askStation('Salad Bar', twin).ids, ['salad', 'salad-2']);
    const lib = saved('Date,Meal,Station,Item\n11/3/2025,Lunch,The Salad Bar,Greens\n11/3/2025,Lunch,Pizza Oven,Pepperoni Pizza\n11/3/2025,Lunch,Grill,Burger\n11/3/2025,Lunch,Bakery,Pie'), at = { day: '2025-11-03', meal: 'Lunch' }; let m = H.menusFor(lib, at, HALL); assert.deepEqual([[...m.menus.keys()], m.left, m.hold], [['salad'], ['Pizza Oven', 'Grill', 'Bakery'], ['hearth', 'grilled', 'grill']], 'nothing unsure is used without an answer');
    lib.stations[H.norm('The Salad Bar')] = ['salad', 'g-salad']; lib.stations[H.norm('Grill')] = ['grill', 'grilled']; lib.stations[H.norm('Bakery')] = []; m = H.menusFor(lib, at, HALL); assert.deepEqual([...m.menus.keys()].sort(), ['g-salad', 'grill', 'grilled', 'salad']); assert.deepEqual(m.menus.get('salad'), m.menus.get('g-salad')); assert.deepEqual(m.left, ['Pizza Oven'], 'left out on purpose is not asked again');
});
test('stations with no menu in the file keep theirs, or close when asked; drinks and desserts never close', () => {
    const menus = new Map([['grill', [{ name: 'Burger', veg: 'meat' }]], ['pasta', [{ name: 'Penne', veg: 'vegan' }]]]), S = HALL.map(s => ({ ...s, closed: s.id === 'pasta' || s.id === 'stir', menu: [{ name: 'Old' }] })), ids = L => L.map(s => s.id), keep = H.resting(menus, S, 'keep'), close = H.resting(menus, S, 'close');
    assert.deepEqual([ids(keep.gets), ids(keep.opens), ids(keep.closes), ids(keep.shut)], [['grill', 'pasta'], ['pasta'], [], ['stir']]); assert.deepEqual([...keep.closed], [['pasta', false]]); assert.ok(ids(keep.keeps).includes('salad')); assert.deepEqual(ids(close.closes), ['g-salad', 'g-fruit', 'grilled', 'simmered', 'hearth', 'salad']); assert.deepEqual(ids(close.keeps), ['drinks1', 'drinks-s', 'ice-n', 'ice-s']);
    assert.ok(!ids(H.resting(menus, S, 'close', ['hearth']).closes).includes('hearth'), 'a station that may still get a menu does not close');
    const layout = { floors: [{ entrances: [], stations: S }] }; H.apply(layout, {}, { menus, closed: close.closed }); const s = id => S.find(q => q.id === id); assert.deepEqual([s('grill').menu[0].name, !!s('grill').closed, s('pasta').closed, s('salad').closed, s('salad').menu[0].name, s('drinks1').closed], ['Burger', false, false, true, 'Old', false]);
});
