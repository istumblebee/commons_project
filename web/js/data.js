// data.js - bringing in real attendance and menus from spreadsheets.
// Sections: HallData (pure, also runs in Node): words and dates / files / tables /
// attendance / menus / the saved library / using a day. Then DataUI: the window on the page.
//
// Privacy: columns that name a person (names, ids, cards, emails) are emptied right after a
// file is split into cells, before anything else looks at it. Only counts per 5 minutes per
// door per day, and menus, are ever saved.
'use strict';

const HallData = (() => {
    const csv = () => typeof Csv !== 'undefined' ? Csv : require('./app.js').Csv;
    const SLOT = 5, SLOTS = 288, DAWN = 240;       // a day runs from 4:00 AM to 4:00 AM, in 5-minute slots
    class Trouble extends Error {}                 // a message meant for the person reading it

    // =================================================================
    // Words and dates
    // =================================================================
    const squash = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    const norm = s => squash(s).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}%#$]+/gu, ' ').trim();
    const pad = n => String(n).padStart(2, '0');
    const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    // calendar days are plain day numbers, so clock changes cannot move anything
    const dayNum = (y, m, d) => { if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 1990 && y <= 2100)) return null; const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCDate() === d ? t.getTime() / 864e5 : null; };
    const isoDay = n => new Date(n * 864e5).toISOString().slice(0, 10);
    const dayOf = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? dayNum(+m[1], +m[2], +m[3]) : null; };
    const dow = n => ((n + 4) % 7 + 7) % 7;
    const dayText = (key, short) => { // '2025-11-04' -> 'Tue, Nov 4, 2025'; 'dow:2' -> 'A usual Tuesday'
        if (key === 'any') return 'Day without a date'; if (key.startsWith('dow:')) return 'A usual ' + DAYS[+key.slice(4)];
        const n = dayOf(key), t = new Date(n * 864e5); const mo = MONTHS[t.getUTCMonth()]; return `${DAYS[dow(n)].slice(0, 3)}, ${mo[0].toUpperCase() + mo.slice(1)} ${t.getUTCDate()}${short ? '' : ', ' + t.getUTCFullYear()}`;
    };
    const clock = min => { const t = ((Math.round(min) % 1440) + 1440) % 1440; return `${(Math.floor(t / 60) + 11) % 12 + 1}:${pad(t % 60)} ${t < 720 ? 'AM' : 'PM'}`; };

    const MEALS = [['Breakfast', /\b(breakfasts?|b fast|bfast|brkfst|bkfst|brkfast)\b/], ['Brunch', /\bbrunch\b/], ['Lunch', /\b(lunch(es)?|lun)\b/], ['Dinner', /\b(dinners?|suppers?|din)\b/], ['Late night', /\b(late ?night|after hours|night owl)\b/]];
    const mealOf = s => { const n = norm(s), hits = MEALS.filter(m => m[1].test(n)); return hits.length === 1 ? hits[0][0] : null; };
    const TOTAL = /^(grand |sub ?|daily |day |weekly |week |overall |column |row )?(total|totals|sum|average|avg)\b/;

    const TAIL = String.raw`(?:,?[T ]+(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,]\d+)?)?\s*(?:([ap])\.?\s?m?\.?)?\s*(z|utc|gmt|[+-]\d{2}:?\d{2}|[a-z]{3,4})?)?$`;
    const RX_ISO = new RegExp(String.raw`^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})` + TAIL, 'i'), RX_NUM = new RegExp(String.raw`^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})` + TAIL, 'i');
    const RX_TIME = /^(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,]\d+)?)?\s*(?:([ap])\.?\s?m?\.?)?$/i;
    const mon = w => MONTHS.indexOf(w.slice(0, 3).toLowerCase()) + 1, year = y => y == null ? null : +y < 100 ? 2000 + +y : +y;
    // hours, minutes, seconds, a/p -> minutes after midnight, or null
    function mins(h, m, s, ap) {
        h = +h; m = +(m || 0); s = +(s || 0); if (m > 59 || s > 59 || h > 24 || (h === 24 && m) || (ap && (h < 1 || h > 12))) return null;
        if (ap) h = h % 12 + (/p/i.test(ap) ? 12 : 0); return h * 60 + m + s / 60;
    }
    // a, b are the two numbers of 11/4/2025. A date that is impossible one way round is read the other way.
    function numDay(a, b, y, order) { a = +a; b = +b; return order === 'dmy' ? dayNum(y, b, a) || dayNum(y, a, b) : dayNum(y, a, b) || dayNum(y, b, a); }

    // Read whatever date, weekday and time a cell holds. ctx: {order:'mdy'|'dmy', today:<day number>, year}
    // -> {d: day number|null, w: weekday|-1, t: minutes|null, te: end minutes|null, ap, z, loose: no year given, rest: what was not understood}
    function when(text, ctx) {
        const s = squash(text), o = { d: null, w: -1, t: null, te: null, ap: false, z: false, stamp: false, loose: false, rest: '' }; if (!s) return o;
        let m = RX_ISO.exec(s) || null, us = false; if (!m) { m = RX_NUM.exec(s); us = !!m; }
        if (m) {
            const d = us ? numDay(m[1], m[2], year(m[3]), ctx.order) : dayNum(+m[1], +m[2], +m[3]);
            if (d != null) { o.d = d; if (m[4] != null) { o.t = mins(m[4], m[5], m[6], m[7]); o.ap = !!m[7]; o.z = !!m[8] && /^(z|utc|gmt|[+-]00:?00)$/i.test(m[8]); o.stamp = o.t != null; o.full = !us && !o.ap; } return o; }
        }
        if ((m = RX_TIME.exec(s))) { o.t = mins(m[1], m[2], m[3], m[4]); o.ap = !!m[4]; if (o.t == null) o.rest = s; return o; }
        return dig(s, ctx, o);
    }
    function dig(s, ctx, o) { // the slow way: find the pieces one by one and keep what is left over
        let r = ' ' + s.toLowerCase().replace(/[\u2013\u2014]/g, '-') + ' ', m; const cut = x => { r = r.replace(x, ' '); };
        const noYear = (mo, d) => { o.loose = true; return { mo, d }; }; let part = null;
        if ((m = /\b(\d{4})-(\d{1,2})-(\d{1,2})(?=[t\s]|\b)/.exec(r))) { o.d = dayNum(+m[1], +m[2], +m[3]); cut(m[0]); r = r.replace(/^(\s*)t(?=\d)/, ' '); }
        else if ((m = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/.exec(r)) && numDay(m[1], m[2], year(m[3]), ctx.order) != null) { o.d = numDay(m[1], m[2], year(m[3]), ctx.order); cut(m[0]); }
        else if ((m = /\b(\d{1,2})(?:st|nd|rd|th)?[ -]*(?:of )?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:[ ,-]+(\d{4}|'?\d{2})\b(?!:))?/.exec(r)) && +m[1] > 0 && +m[1] < 32) { const y = m[3] && year(m[3].replace("'", '')); if (y) o.d = dayNum(y, mon(m[2]), +m[1]); else part = noYear(mon(m[2]), +m[1]); cut(m[0]); }
        else if ((m = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?[ -]*(\d{1,2})(?:st|nd|rd|th)?\b(?!:)(?:[ ,-]+(\d{4}|'\d{2})\b(?!:))?/.exec(r))) { const y = m[3] && year(m[3].replace("'", '')); if (y) o.d = dayNum(y, mon(m[1]), +m[2]); else part = noYear(mon(m[1]), +m[2]); cut(m[0]); }
        else if ((m = /^\s*(20\d{2})(\d{2})(\d{2})(?!\d)/.exec(r)) && dayNum(+m[1], +m[2], +m[3]) != null) { o.d = dayNum(+m[1], +m[2], +m[3]); cut(m[0]); }
        else if ((m = /(?:^|[^\d:/])(\d{1,2})\/(\d{1,2})(?![\d/])/.exec(r))) { const a = +m[1], b = +m[2], f = ctx.order === 'dmy' ? [b, a] : [a, b]; if (f[0] > 12) f.reverse(); if (f[0] >= 1 && f[0] <= 12 && f[1] >= 1 && f[1] <= 31) { part = noYear(f[0], f[1]); cut(m[0]); } }
        if ((m = /\b(sun|mon|tues?|wed|thu(?:rs?)?|fri|sat)(day|nesday|sday|rsday|urday)?s?\b\.?/.exec(r)) && (!m[2] || DAYS.some(d => d.toLowerCase() === m[1] + m[2]))) { o.w = DAYS.findIndex(d => d.toLowerCase().startsWith(m[1].slice(0, 3))); cut(m[0]); }
        if (part) { const y = guessYear(part, o.w, ctx); o.d = dayNum(y, part.mo, part.d); }
        const T = String.raw`(\d{1,2})(?:[:.h](\d{2}))?(?::(\d{2})(?:\.\d+)?)?\s*(?:([ap])\.?\s?m?\b\.?)?`;
        if ((m = new RegExp(String.raw`(?<![\d:.,/])` + T + String.raw`\s*(?:-|to|until|through|thru)\s*` + T + String.raw`(?![\d:/])`).exec(r)) && (m[2] || m[4] || m[6] || m[8])) {
            const e = mins(m[5], m[6], m[7], m[8]); let a = mins(m[1], m[2], m[3], m[4]);
            if (a != null && e != null) { if (!m[4] && m[8] && +m[1] <= 12) { a = mins(m[1], m[2], m[3], m[8]); if (a != null && a >= e && !(e < 60)) a = (a + 720) % 1440; } o.t = a; o.te = Math.ceil(e) % 5 === 4 ? Math.ceil(e) + 1 : Math.ceil(e); if (Math.ceil(e) % 5 === 0) o.te = Math.ceil(e); if (o.te <= o.t) o.te += 1440; o.ap = !!(m[4] || m[8]); cut(m[0]); }
        } else if ((m = /(?<![\d:.,/])(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,]\d+)?)?\s*(?:([ap])\.?\s?m?\b\.?)?/.exec(r)) || (m = /(?<![\d:.,/])(\d{1,2})()()\s*([ap])\.?\s?m?\b\.?/.exec(r))) { const t = mins(m[1], m[2], m[3], m[4]); if (t != null) { o.t = t; o.ap = !!m[4]; cut(m[0]); const z = /^\s*(z|utc|gmt|[+-]\d{2}:?\d{2}|[ecmp][sd]t|a[k]?[sd]t)\b/.exec(r.trim() + ' '); if (z) { o.z = /^(z|utc|gmt|[+-]00:?00)$/.test(z[1]); r = r.replace(z[1], ' '); } } }
        else if ((m = /\b(noon|midday|midnight)\b/.exec(r))) { o.t = m[1] === 'midnight' ? 1440 : 720; o.ap = true; cut(m[0]); }
        o.stamp = o.d != null && o.t != null; o.rest = r.replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); return o;
    }
    function guessYear(p, w, ctx) { // no year written: the one that fits the weekday, or else the closest to today
        if (ctx.year && w < 0) return ctx.year; const Y = new Date(ctx.today * 864e5).getUTCFullYear(); let best = Y, cost = Infinity;
        for (let y = Y - 6; y <= Y + 1; y++) { const d = dayNum(y, p.mo, p.d); if (d == null) continue; const c = (w >= 0 && dow(d) !== w ? 5000 : 0) + (ctx.year ? Math.abs(y - ctx.year) * 400 : 0) + (d > ctx.today + 60 ? (d - ctx.today) * 2 : Math.abs(d - ctx.today)); if (c < cost) { cost = c; best = y; } }
        return best;
    }
    // Is 3/4/2025 March 4 or April 3? -> {order, sure, seen: an example that could be read both ways}
    function dateOrder(list, today) {
        let month = 0, day = 0, seen = '', dots = 0; const pairs = new Map(), votes = [0, 0], ctx = { order: 'mdy', today };
        for (const s of list) {
            const m = /^\s*(?:([a-z]{3,9})\.?,? +)?(\d{1,2})([/.-])(\d{1,2})(?:[/.-](\d{4}|\d{2}))?(?![\d/.-])/i.exec(s || ''); if (!m) continue; const a = +m[2], b = +m[4]; if (!m[5] && m[3] !== '/') continue;
            if (a > 12 && a < 32 && b <= 12) day++; else if (b > 12 && b < 32 && a <= 12) month++; else if (a <= 12 && b <= 12 && a !== b) {
                if (m[3] === '.') dots++; const y = m[5] ? year(m[5]) : null; if (!seen) seen = m[2] + m[3] + m[4] + (m[5] ? m[3] + m[5] : ''); if (pairs.size < 400) pairs.set(a + '/' + b + '/' + (y || ''), [a, b, y || 2024]);
                if (m[1] && y) { const w = dig(m[1], ctx, { w: -1 }).w; if (w >= 0) { if (dow(dayNum(y, a, b)) === w) votes[0]++; if (dow(dayNum(y, b, a)) === w) votes[1]++; } }
            }
        }
        if (day && !month) return { order: 'dmy', sure: true, seen: '' }; if (month && !day) return { order: 'mdy', sure: true, seen: '' };
        if (votes[0] !== votes[1]) return { order: votes[0] > votes[1] ? 'mdy' : 'dmy', sure: true, seen: '' };
        const P = [...pairs.values()], gap = f => { const n = [...new Set(P.map(f))].sort((x, y) => x - y); return n.length > 1 ? (n[n.length - 1] - n[0]) / (n.length - 1) : 0; };
        const us = gap(p => dayNum(p[2], p[0], p[1])), eu = gap(p => dayNum(p[2], p[1], p[0])); // real files cover days in a row
        return { order: (P.length > 2 && eu < 4 && us > 20) || (dots && dots >= pairs.size) ? 'dmy' : 'mdy', sure: !P.length || (P.length > 2 && us < 4 && eu > 20), seen };
    }
    const number = s => { s = squash(s); if (/^\(\d[\d,]*\)$/.test(s)) return -csv().number(s.slice(1, -1)); if (/^\p{L}/u.test(s) && !/^USD\b/i.test(s)) return null; return csv().number(s.replace(/ ?(students?|people|swipes?|guests?|portions?|servings?|ea)$/i, '')); };

    // =================================================================
    // Files: bytes -> tables of text cells
    // =================================================================
    // Long jobs are generators that pause now and then, so the page stays alive.
    const finish = gen => { for (;;) { const r = gen.next(); if (r.done) return r.value; } };
    async function gently(gen, tell) {
        const now = () => performance.now(); let t = now();
        for (;;) { const r = gen.next(); if (r.done) return r.value; if (now() - t > 28) { if (tell && tell(r.value || 0) === false) throw new Trouble('Stopped.'); await new Promise(f => setTimeout(f)); t = now(); } }
    }
    const SAVE_AS = 'In Excel, choose File, Save As, and pick "Excel Workbook (.xlsx)" or "CSV". Then add that file here.';
    const has = (b, sig, at) => sig.every((v, i) => b[(at || 0) + i] === v);
    const wide = w => [...w].flatMap(c => [c.charCodeAt(0), 0]);
    function find(b, sig, from) { outer: for (let i = b.indexOf(sig[0], from || 0); i >= 0 && i <= b.length - sig.length; i = b.indexOf(sig[0], i + 1)) { for (let j = 1; j < sig.length; j++) if (b[i + j] !== sig[j]) continue outer; return i; } return -1; }

    // -> [{file, sheet, rows}] (sheet is '' unless a workbook). Throws Trouble with something the person can act on.
    async function open(name, bytes, tell) {
        const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), ext = (/\.([a-z0-9]+)$/i.exec(name) || [])[1] || '', no = t => { throw new Trouble(t); };
        if (!b.length) no('This file is empty.');
        if (has(b, [0x25, 0x50, 0x44, 0x46])) no('This is a PDF, which cannot be read as a table. Open the original spreadsheet, or export the report again as Excel or CSV. You can also copy the table and paste it here.');
        if (has(b, [0xD0, 0xCF, 0x11, 0xE0])) no(find(b, wide('EncryptedPackage')) >= 0 ? 'This file has a password. Open it in Excel, choose File, Info, Protect Workbook, Encrypt with Password, and clear the password. Save it and add it again.' : 'This is the old Excel format (.xls). ' + SAVE_AS);
        if (has(b, [0x50, 0x4B, 3, 4]) || has(b, [0x50, 0x4B, 5, 6])) return workbook(name, b, tell);
        if (has(b, [0x89, 0x50, 0x4E, 0x47]) || has(b, [0xFF, 0xD8, 0xFF]) || has(b, [0x47, 0x49, 0x46])) no('This is a picture. A spreadsheet is needed: .xlsx or .csv.');
        const text = decode(b); if (/\u0000/.test(text.slice(0, 4000))) no('This file could not be read. ' + SAVE_AS);
        const start = text.slice(0, 3000); if (/^\s*\{/.test(start) && /"(layout|floors)"/.test(start)) no('This looks like a saved layout. Open it from the File menu instead.');
        if (/^\s*<|<(table|html)\b/i.test(start) && /<(table|html|(\w+:)?Workbook)\b/i.test(start)) return markup(text).map((t, i, L) => ({ file: name, sheet: L.length > 1 ? t.name || 'Table ' + (i + 1) : '', rows: t.rows }));
        if (/^(xls|ods|numbers)$/i.test(ext) && !/[,;\t]/.test(start)) no('This file could not be read. ' + SAVE_AS);
        return [{ file: name, sheet: '', rows: await gently(cells(text), tell) }];
    }
    function decode(b) {
        if (has(b, [0xFF, 0xFE])) return new TextDecoder('utf-16le').decode(b); if (has(b, [0xFE, 0xFF])) return new TextDecoder('utf-16be').decode(b);
        if (b.length > 8 && !b[1] && !b[3] && !b[5] && b[0]) return new TextDecoder('utf-16le').decode(b);
        try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch (e) { return new TextDecoder('windows-1252').decode(b); }
    }
    const paste = text => finish(cells(text));
    // text -> rows of trimmed cells. Blank lines are dropped; row.line is the line a spreadsheet would show.
    function* cells(text) {
        text = text.replace(/^\uFEFF/, ''); if (/\r/.test(text)) text = text.replace(/\r\n?/g, '\n'); let forced = /^"?sep=(.)"?\n/i.exec(text); if (forced) { text = text.slice(forced[0].length); forced = forced[1]; }
        const head = text.slice(0, 20000).split('\n').filter(l => l.trim()).slice(0, 40), bare = head.map(l => l.replace(/"[^"]*"/g, '')); let sep = forced || ',', best = 0;
        if (!forced) for (const s of ['\t', ';', ',', '|']) { const n = bare.filter(l => l.includes(s)).length; if (n > best) { best = n; sep = s; } }
        const out = [], push = (row, line) => { if (row.some(c => c !== '')) { row.line = line; out.push(row); } };
        if (!best && !forced && bare.some(l => /\S(\t| {2,})\S/.test(l))) { let n = 0; for (const l of text.split('\n')) push(l.trim().split(/ {2,}/).map(c => c.trim()), ++n + 0); return out; } // columns lined up with spaces
        const S = sep.charCodeAt(0), N = text.length; let i = 0, line = 1, row = [], from = 1;
        while (i <= N) {
            let j = i; while (text.charCodeAt(j) === 32) j++;
            if (text.charCodeAt(j) === 34) { // quoted: look for the closing quote
                let v = '', k = j + 1; for (;;) { let q = text.indexOf('"', k); if (q < 0) { q = text.indexOf('\n', k); if (q < 0) q = N; v += text.slice(k, q); k = q; break; } if (text.charCodeAt(q + 1) === 34) { v += text.slice(k, q + 1); k = q + 2; } else { v += text.slice(k, q); k = q + 1; break; } }
                for (let q = v.indexOf('\n'); q >= 0; q = v.indexOf('\n', q + 1)) line++;
                let e = k; while (e < N) { const c = text.charCodeAt(e); if (c === S || c === 10) break; e++; }
                row.push((v + text.slice(k, e)).trim()); i = e;
            } else { let e = i; while (e < N) { const c = text.charCodeAt(e); if (c === S || c === 10) break; e++; } row.push(e > i ? text.slice(i, e).trim() : ''); i = e; }
            if (i >= N || text.charCodeAt(i) === 10) { push(row, from); row = []; line++; from = line; if (line % 2000 === 0) yield i / N; if (i >= N) break; }
            i++;
        }
        for (const r of out) for (let c = 0; c < r.length; c++) { const v = r[c]; if (v.charCodeAt(0) === 39 && /^'[=+@-]/.test(v)) r[c] = v.slice(1); else if (v.charCodeAt(0) === 61 && /^="[^"]*"$/.test(v)) r[c] = v.slice(2, -1); } // ="0042" and '=text are how other programs protect cells
        return out;
    }
    const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
    const unxml = s => s.indexOf('&') < 0 ? s : s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => { if (e[0] !== '#') return ENT[e.toLowerCase()] || m; const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : +e.slice(1); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; });
    // Many card systems save a web page or XML and call it .xls. Read as plain text, never put on the page.
    function markup(text) {
        const out = [], xml = /<(\w+:)?Workbook\b/.test(text), T = xml ? /<(?:\w+:)?Worksheet\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?Worksheet>/gi : /<table\b([^>]*)>([\s\S]*?)(?:<\/table>|$)/gi; let m;
        while ((m = T.exec(text))) {
            const rows = []; let line = 0; for (const r of m[2].split(/<(?:\w+:)?(?:tr|Row)\b/i).slice(1)) {
                line++; const row = []; for (const c of r.matchAll(/<(?:\w+:)?(td|th|Cell)\b([^>]*?)(?:\/>|>([\s\S]*?)(?=<(?:\w+:)?(?:td|th|Cell)\b|<\/(?:\w+:)?(?:tr|Row)\b|<\/(?:\w+:)?(?:td|th|Cell)\b|$))/gi)) {
                    const at = /ss:Index="(\d+)"/i.exec(c[2]); if (at) while (row.length < +at[1] - 1 && row.length < 500) row.push('');
                    let v = squash(unxml((c[3] || '').replace(/<(style|script)[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, ' ')).split('\n').map(squash).join('\u0001')).replace(/ ?\u0001 ?/g, '\n'); const iso = /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d:\d\d)/.exec(v); if (iso) v = iso[1] === '1899-12-31' || iso[1] === '1899-12-30' ? iso[2] : iso[2] === '00:00:00' ? iso[1] : iso[1] + ' ' + iso[2]; row.push(v);
                    const span = Math.min(50, +(/colspan\s*=\s*"?(\d+)/i.exec(c[2]) || [])[1] || 1); for (let i = 1; i < span; i++) row.push(number(v) == null ? v : '');
                } if (row.some(Boolean)) { row.line = line; rows.push(row); }
            } if (rows.length) out.push({ name: unxml((/Name="([^"]*)"/.exec(m[1]) || [])[1] || ''), rows });
        } if (!out.length) throw new Trouble('No table was found in this file. ' + SAVE_AS); return out;
    }

    // ---------- .xlsx ----------
    async function inflate(raw, max) {
        if (typeof DecompressionStream === 'undefined') throw new Trouble('This browser is too old to open Excel files. Save the sheet as CSV and add that, or update the browser.');
        const rd = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(), parts = []; let n = 0;
        for (;;) { const { done, value } = await rd.read(); if (done) break; n += value.length; if (n > max) { rd.cancel().catch(() => {}); throw new Trouble('This workbook is too big to open here. Split it into smaller files, or save the sheet as CSV.'); } parts.push(value); }
        const out = new Uint8Array(n); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out;
    }
    function unzip(b) {
        const v = new DataView(b.buffer, b.byteOffset, b.byteLength), broken = () => new Trouble('This file is damaged or was not fully copied. Save it again and add the new copy.'); let e = b.length - 22; while (e >= 0 && e > b.length - 66000 && v.getUint32(e, true) !== 0x06054b50) e--; if (e < 0 || v.getUint32(e, true) !== 0x06054b50) throw broken();
        const big = p => v.getUint32(p, true) + v.getUint32(p + 4, true) * 4294967296; let count = v.getUint16(e + 10, true), at = v.getUint32(e + 16, true); if ((at === 0xffffffff || count === 0xffff) && e >= 20 && v.getUint32(e - 20, true) === 0x07064b50) { const z = big(e - 12); count = big(z + 32); at = big(z + 48); }
        const files = new Map(); try {
            for (let i = 0; i < count; i++) {
                if (v.getUint32(at, true) !== 0x02014b50) throw broken(); const nl = v.getUint16(at + 28, true), xl = v.getUint16(at + 30, true), cl = v.getUint16(at + 32, true), f = { flags: v.getUint16(at + 8, true), how: v.getUint16(at + 10, true), size: v.getUint32(at + 20, true), full: v.getUint32(at + 24, true), at: v.getUint32(at + 42, true) };
                for (let x = at + 46 + nl; x < at + 46 + nl + xl;) { const id = v.getUint16(x, true), len = v.getUint16(x + 2, true); if (id === 1) { let q = x + 4; if (f.full === 0xffffffff) { f.full = big(q); q += 8; } if (f.size === 0xffffffff) { f.size = big(q); q += 8; } if (f.at === 0xffffffff) f.at = big(q); } x += 4 + len; }
                files.set(new TextDecoder().decode(b.subarray(at + 46, at + 46 + nl)).replace(/^\//, ''), f); at += 46 + nl + xl + cl;
            }
        } catch (err) { throw err instanceof Trouble ? err : broken(); }
        return { names: [...files.keys()], async text(name) {
            const f = files.get(name) || files.get([...files.keys()].find(k => k.toLowerCase() === name.toLowerCase())); if (!f) return ''; if (f.flags & 1) throw new Trouble('This file has a password. Remove the password in Excel, save it and add it again.');
            const s = f.at + 30 + v.getUint16(f.at + 26, true) + v.getUint16(f.at + 28, true), raw = b.subarray(s, s + f.size); if (f.how && f.how !== 8) throw broken(); let out = raw; if (f.how === 8) try { out = await inflate(raw, 4e8); } catch (err) { throw err instanceof Trouble ? err : broken(); }
            let t = new TextDecoder().decode(out); const px = /<(\w+):(worksheet|workbook|sst|styleSheet)\b/.exec(t.slice(0, 2000)); if (px) t = t.replace(new RegExp(`(</?)${px[1]}:`, 'g'), '$1'); return t;
        } };
    }
    const attr = (s, k) => { const m = new RegExp(`(?:^|\\s)${k}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(s); return m ? unxml(m[1] != null ? m[1] : m[2]) : ''; };
    // Which cell styles show a date or a time?
    function dateStyles(xml) {
        const custom = new Map(); for (const m of xml.matchAll(/<numFmt\b([^>]*)/g)) custom.set(+attr(m[1], 'numFmtId'), attr(m[1], 'formatCode'));
        const isDate = id => { if ((id >= 14 && id <= 22) || (id >= 27 && id <= 36) || (id >= 45 && id <= 47) || (id >= 50 && id <= 58)) return true; const c = custom.get(id); if (!c) return false; const p = c.split(';')[0].replace(/"[^"]*"|\\.|_.|\*.|\[(?!h+\]|m+\]|s+\])[^\]]*\]/gi, ''); return /[dyhs]|m/i.test(p) && !/[#0?](?![.\d]*s)/.test(p.replace(/s\.0+/gi, 's')); };
        const xfs = (/<cellXfs\b[\s\S]*?<\/cellXfs>/.exec(xml) || [''])[0]; return [...xfs.matchAll(/<xf\b([^>]*)/g)].map(m => isDate(+attr(m[1], 'numFmtId') || 0));
    }
    // Excel counts days from 1900 (or 1904 on old Macs); the fraction is the time of day.
    function serial(v, old) {
        let day = Math.floor(v + 1e-9), sec = Math.round((v - day) * 86400); if (sec >= 86400) { day++; sec = 0; } if (sec < 0) sec = 0; const t = `${pad(Math.floor(sec / 3600))}:${pad(Math.floor(sec / 60) % 60)}:${pad(sec % 60)}`; if (v < 0) return String(v);
        if (day < 2) return t; const d = isoDay(day + (old ? 1462 : 0) - 25569 + (!old && day < 60 ? 1 : 0)); return sec ? `${d} ${t}` : d;
    }
    async function workbook(name, b, tell) {
        const zip = unzip(b), any = re => zip.names.find(n => re.test(n)), no = t => { throw new Trouble(t); }, main = any(/(^|\/)workbook\.xml$/i);
        if (!main) no(any(/workbook\.bin$/i) ? 'This is the .xlsb kind of Excel file. ' + SAVE_AS : any(/^word\//) ? 'This is a Word document. Copy the table and paste it here, or save it as a spreadsheet.' : any(/^ppt\//) ? 'This is a PowerPoint file. A spreadsheet is needed: .xlsx or .csv.' : any(/\.iwa$|^Index\.zip$/) ? 'This is a Numbers file. In Numbers, choose File, Export To, Excel. Then add that file here.' : any(/^content\.xml$/) ? 'This is an OpenDocument file (.ods). Choose File, Save As, and pick Excel (.xlsx) or CSV.' : 'This is a zip file. Open it and add the spreadsheets that are inside.');
        const dir = main.replace(/[^/]*$/, ''), book = await zip.text(main), rels = new Map(); for (const m of (await zip.text(dir + '_rels/' + main.slice(dir.length) + '.rels')).matchAll(/<(?:\w+:)?Relationship\b([^>]*)/g)) { const t = attr(m[1], 'Target'); rels.set(attr(m[1], 'Id'), t[0] === '/' ? t.slice(1) : (dir + t).replace(/[^/]+\/\.\.\//g, '')); }
        const old = /<workbookPr\b[^>]*date1904\s*=\s*["'](1|true)/i.test(book), styles = dateStyles(await zip.text(any(/(^|\/)styles\.xml$/i) || '')), strings = [];
        await gently(sharedText(await zip.text(any(/(^|\/)sharedStrings\.xml$/i) || ''), strings), tell);
        let list = [...book.matchAll(/<sheet\b([^>]*)/g)].map(m => ({ name: attr(m[1], 'name'), hidden: /hidden/i.test(attr(m[1], 'state')), path: rels.get(attr(m[1], '\\w+:id')) || '' })).filter(s => /sheet/i.test(s.path) && !/chartsheet/i.test(s.path)); if (list.some(s => !s.hidden)) list = list.filter(s => !s.hidden);
        const out = []; for (let i = 0; i < list.length; i++) { const x = await zip.text(list[i].path), rows = await gently(sheet(x, strings, styles, old), tell && (p => tell((i + p) / list.length))); if (rows.length) out.push({ file: name, sheet: list.length > 1 ? squash(list[i].name) : '', rows }); }
        if (!out.length) no('This workbook has no cells with anything in them.'); return out;
    }
    function* sharedText(x, strings) { for (const m of x.matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)) { strings.push(rich(m[1] || '')); if (strings.length % 5000 === 0) yield 0.05; } }
    const rich = x => { x = x.replace(/<rPh\b[\s\S]*?<\/rPh>/g, ''); let s = ''; for (const m of x.matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)) s += m[1] || ''; return unxml(s).replace(/_x000D_/g, '').replace(/\r\n?/g, '\n').trim(); };
    const column = r => { let n = 0; for (let i = 0; i < r.length; i++) { const c = r.charCodeAt(i) | 32; if (c < 97 || c > 122) break; n = n * 26 + c - 96; } return n - 1; };
    function* sheet(x, strings, styles, old) {
        const out = [], R = /<row\b([^>]*?)(\/>|>)/g, C = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g; let m, line = 0;
        while ((m = R.exec(x))) {
            line = +attr(m[1], 'r') || line + 1; if (m[2] === '/>') continue; let end = x.indexOf('</row>', R.lastIndex); if (end < 0) end = x.length; const row = [], part = x.slice(R.lastIndex, end); R.lastIndex = end; C.lastIndex = 0; let c, at = -1;
            while ((c = C.exec(part))) {
                const a = c[1], ref = /(?:^|\s)r="([A-Z]+)/.exec(a); at = ref ? column(ref[1]) : at + 1; if (at > 2000 || c[2] == null) continue; const type = (/(?:^|\s)t="(\w+)"/.exec(a) || [])[1] || 'n'; let v;
                if (type === 'inlineStr') v = rich(c[2]); else { const q = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(c[2]); if (!q) continue; v = unxml(q[1]).trim(); if (type === 's') v = strings[+v] || ''; else if (type === 'e') v = ''; else if (type === 'b') v = v === '1' ? 'TRUE' : 'FALSE'; else if (type === 'd') v = v.replace('T', ' ').replace(/ 00:00:00(\.0+)?$/, ''); else if (type === 'n' && v !== '') { const n = +v; if (isFinite(n)) { const st = /(?:^|\s)s="(\d+)"/.exec(a); v = st && styles[+st[1]] ? serial(n, old) : String(Math.abs(n - Math.round(n)) < 1e-9 ? Math.round(n) : n); } } else v = v.replace(/\r\n?/g, '\n').trim(); }
                while (row.length < at) row.push(''); row[at] = v;
            }
            if (row.some(c => c)) { row.line = line; out.push(row); } if (out.length % 1000 === 0) yield end / x.length;
        }
        // a merged heading belongs to every column or row under it (numbers are not repeated, they would count twice)
        const by = new Map(out.map(r => [r.line, r])), blank = r => { for (let i = 0; i < r.length; i++) if (r[i] == null) r[i] = ''; }; out.forEach(blank);
        for (const g of x.matchAll(/<mergeCell\b[^>]*ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/g)) { const c0 = column(g[1]), c1 = Math.min(column(g[3]), c0 + 200), r0 = +g[2], r1 = Math.min(+g[4], r0 + 500), v = (by.get(r0) || [])[c0]; if (!v || number(v) != null) continue; for (let r = r0; r <= r1; r++) { const row = by.get(r); if (!row) continue; for (let c = c0; c <= c1; c++) { while (row.length <= c) row.push(''); if (!row[c]) row[c] = v; } } }
        return out;
    }

    // =================================================================
    // Tables: find the header, work out what each column is, drop anything personal
    // =================================================================
    const COUNT = /\b(count|counts|total|totals|number of|no of|# of|qty|quantity|swipes|students|guests|patrons|customers|entries|entrances|visits|visitors|covers|headcount|head count|people|attendance|participation|transactions|scans|taps|volume|meals|in|entered|arrivals)\b/;
    const PLACE = /\b(location|loc|door|entrance|entry|terminal|register|reader|venue|gate|kiosk|turnstile|device|station|site|building|hall|unit|outlet|lane|pos|checkpoint|access point|concept|counter|scanner)\b/;
    const PERSON = /\b(names?|first|last|middle|surname|fname|lname|id|ids|card|cards|iso|badge|banner|uin|emplid|netid|net id|username|user|users|email|e mail|mail|phone|address|birth|birthday|dob|patron|cardholder|customer|holder|person|account|acct|student|guest|member|employee|cashier|operator|attendant|supervisor|pin|ssn|gender|sex|race|ethnicity|major|residence|dorm|room|receipt|trans?|txn|trx|xact|ticket|invoice|sequence|seq|serial|transaction number|transaction no|trans no|trans num|check number|note|notes|comment|comments|remarks)\b/;
    const FREE_FROM = /^(free (from|of)|avoids|avoiding|without|made without)$/; // "Gluten" under one of these means there is none
    // The plain meaning of a column heading, or null.
    function roleOf(text) {
        const n = norm(text).replace(/\bstudent (center|centre|union|life|commons)\b/g, 'campus $1'); if (!n || n.length > 48) return null; const is = re => re.test(n);
        if (is(/^(count|sum) of /)) return is(/amount|price|cost/) ? 'money' : 'count';
        if (is(/^(menu )?(items?|dish|food|recipe|entree|product|offering)( name| description| desc)?( \d+)?$/)) return 'item';
        if (is(/amount|price|cost|balance|tender|revenue|\btax\b|\bfee\b|dollar|\$|remaining|\bsales\b/)) return 'money';
        if (is(/^(is )?vegan( y n)?$/)) return 'vegan'; if (is(/^(is )?(vegetarian|veggie|veg)( y n)?$/)) return 'vegetarian'; if (is(/^(is |avoiding |made without |no |contains )?(gluten( free| friendly)?|gf)( y n)?$/)) return /contains/.test(n) || n === 'gluten' ? 'hasgluten' : 'gf'; if (is(/^(is )?halal( y n)?$/)) return 'halal';
        if (is(/ingredient|^(made (with|from)|composition|contents)$/)) return 'ingredients'; if (is(/allerg|intoleranc|^(may )?contains$|^(top|big|major) (8|9|eight|nine)$|^food warnings?$/)) return 'allergens'; if (is(/\b(diets?|dietary|tags?|labels?|icons?|lifestyles?|traits?|attributes?|claims?|badges|callouts?)\b|^(food )?(symbols?|flags?|markers?|properties|characteristics|preferences?|certifications?|designations?|suitable for|good for|legend|key)$/) || FREE_FROM.test(n)) return PERSON.test(n.replace(/\b(names?|guest|customer|student|notes?)\b/g, ' ')) ? 'private' : 'tags';
        if (is(/date ?time|time ?stamp|date and time/)) return 'when'; if (is(/^(end|stop|to|until|finish|thru|through)( time)?$|\b(interval|slot|period) end\b/)) return 'end';
        if (is(/\bdate\b|^dt$|^(week ?)?days?$|^day (of|name)|^dow$/)) return 'date'; if (is(/^meal( period| name| type| time)?$|meal period|day ?part|^period( name)?$|^service( period)?$|^session$/)) return 'meal';
        if (is(/\btime\b|\bhours?\b|interval|^start$|^from$|slot/)) return 'time';
        if (is(/portions?|servings?|\bserved\b|\bsold\b|consumed|\bproduced\b|\bprepared\b|\bplanned\b|\bforecast\b/)) return 'served'; if (is(/popularity|^pop$|rating|\brank\b|\bscore\b|\bshare\b|\bweight\b|\bdemand\b/)) return 'pop';
        if (is(/\b(exits?|exited|out|occupancy|cumulative|running|capacity|percent|percentage|rate)\b|%/)) return 'other';
        if (is(/status|result|\bvoid(ed)?\b|denied|declined?|\bvalid\b|approved|accepted|response|outcome|disposition|revers|refund|direction|^in out$|^(transaction |trans |swipe |entry )?type$|reason/)) return 'status';
        if (COUNT.test(n) && !is(/\b(id|card|number|name|time)s?$/)) return 'count'; if (is(/^stations?( name)?$/)) return 'station';
        if (PLACE.test(n) && !is(/\b(student|card|cardholder|patron|customer|guest|person|member|employee)\b/)) return 'door'; if (is(/^(category|section|area|line|platform|menu ?zone)$/)) return 'section'; if (PERSON.test(n)) return 'private'; return null;
    }
    // "Terminal" holds door numbers; "North Entrance" or "Register 2" over numbers holds counts.
    const holdsDoors = c => /^((location|loc|door|entrance|entry|terminal|register|reader|venue|gate|kiosk|turnstile|device|station|unit|outlet|lane|pos|checkpoint|access point|scanner|concept|counter|site|building|hall|id|no|number|name|code|num|#) ?)+$/.test(norm(c.name));
    // What a heading above a column of a grid says: a day, a weekday, a time, a meal or a total. Null if it is just words.
    function headOf(text, ctx) {
        const s = squash(text); if (!s || s.length > 60 || (/^\d+([.,]\d+)?$/.test(s) && !/^20\d{6}$/.test(s))) return null; const w = when(s, ctx), meal = mealOf(s); let rest = norm(w.rest); for (const m of MEALS) if (m[0] === meal) rest = rest.replace(m[1], ' ');
        rest = rest.replace(/\b(meals?|periods?|menu|day|week of|week|count|counts|students?|swipes|date)\b/g, ' ').trim(); if (w.d == null && w.w < 0 && w.t == null && !meal) return TOTAL.test(norm(s)) || /\btotals?$/.test(norm(s)) ? { total: true } : null;
        if (/[\p{L}]/u.test(rest.replace(/\btotals?\b/, ''))) return null; if (/\b(total|average|avg)\b/.test(rest) && w.t == null && !(meal && w.d == null && w.w < 0)) return { total: true }; const o = {}; if (w.d != null) o.d = w.d; if (w.w >= 0) o.w = w.w; if (w.t != null) { o.t = w.t; o.te = w.te; o.ap = w.ap; } if (meal) o.meal = meal; if (w.loose) o.loose = true; return o;
    }
    const kindOf = a => !a ? '' : a.total ? 'total' : a.t != null ? 'time' : a.d != null ? 'date' : a.w >= 0 ? 'day' : a.meal ? 'meal' : '';
    const distinct = r => new Set(r.filter(Boolean)).size;

    function findHeader(rows, ctx) {
        const N = Math.min(rows.length, 40); let hi = -1, best = 1; const kinds = rows.slice(0, N + 2).map(r => r.map(c => c && c.length < 40 ? kindOf(headOf(c, ctx)) : ''));
        for (let i = 0; i < N; i++) {
            const r = rows[i], full = r.filter(Boolean); if (distinct(r) < 2) continue; const next = kinds[i + 1] || [], later = kinds[i + 2] || []; let score = 0, bad = false; const by = {};
            r.forEach((c, k) => { if (!c) return; const kind = kinds[i][k]; if (kind === 'time' || kind === 'date' || kind === 'day' || kind === 'meal') (by[kind] = by[kind] || []).push(k); else if (kind !== 'total' && c.length <= 48 && roleOf(c)) score++; });
            for (const k in by) { const same = by[k].filter(c => next[c] === k || (!next[c] && later[c] === k)).length; if (by[k].length >= 2 && same < by[k].length / 2) score += by[k].length; else if (k === 'time' || k === 'date') bad = true; }
            const nums = r.filter(c => c && number(c) != null).length; if (bad || nums > full.length / 3) continue; if (score > best) { best = score; hi = i; }
        }
        if (hi < 0) hi = rows.slice(0, N).findIndex((r, i) => r.filter(Boolean).length === 1 && rows[i + 1] && roleOf(r.find(Boolean)) && rows[i + 1].filter(Boolean).length === 1 && kindOf(headOf(rows[i + 1].find(Boolean), ctx)) === 'time'); // a single column of times
        if (hi < 0) { // no known words: the first row of plain words with numbers or times under it
            const words = r => r.filter(Boolean).length > 1 && r.every((c, k) => !c || (number(c) == null && !kindOf(headOf(c, ctx)))); const i = rows.slice(0, N).findIndex(r => distinct(r) > 1);
            if (i >= 0 && words(rows[i]) && rows.slice(i + 1, i + 4).some(r => r.some(c => c && (number(c) != null || ['time', 'date', 'day', 'meal'].includes(kindOf(headOf(c, ctx))))))) hi = i;
        }
        return hi;
    }
    // One look at a table, done once per file or sheet. The personal columns are emptied here.
    function prepare(T, env) {
        env = env || {}; const rows = T.rows, today = env.today != null ? env.today : Math.floor((Date.now() - new Date().getTimezoneOffset() * 6e4) / 864e5), ctx = { order: 'mdy', today }; T.today = today;
        const W = T.width = Math.min(2000, rows.reduce((m, r) => Math.max(m, r.length), 0)); const hi = findHeader(rows, ctx); let h0 = hi, h1 = hi;
        const kindsOf = r => r.map(c => kindOf(headOf(c, ctx))), heady = r => { const f = r.map((c, i) => [c, i]).filter(q => q[0]), k = kindsOf(r); return f.length && f.every(([c, i]) => (k[i] && k[i] !== 'total') || (i < 3 && (roleOf(c) || number(c) == null))) && f.some(([, i]) => k[i] && k[i] !== 'total'); };
        if (hi >= 0) {
            if (hi > 0 && distinct(rows[hi - 1]) > 1 && heady(rows[hi - 1]) && !rows[hi - 1].some(c => kindOf(headOf(c, ctx)) === 'time')) h0--;
            else if (hi > 0 && distinct(rows[hi - 1]) > 1 && kindsOf(rows[hi]).filter(k => k === 'date' || k === 'day').length > 1 && rows[hi - 1].every(c => !c || number(c) == null)) h0--;
            const below = rows[hi + 1], K = kindsOf(rows[hi]).filter(k => k === 'date' || k === 'day' || k === 'meal').length;
            if (below && K > 1 && !below.some(c => number(c) != null && !/^20\d{6}$/.test(c))) { const k = kindsOf(below); if (!k.includes('time') && ((heady(below) && k.filter(q => q === 'date' || q === 'day' || q === 'meal').length > 1) || (below.filter(Boolean).length > 2 && roleOf(below.find(Boolean)) && new Set(below.filter(Boolean)).size < below.filter(Boolean).length))) h1++; }
        }
        T.h0 = h0; T.h1 = h1; T.body = hi >= 0 ? h1 + 1 : 0;
        // what the lines above the header, the sheet name and the file name say about the date and the meal
        const above = rows.slice(0, Math.max(0, h0)).flatMap(r => [...new Set(r.filter(Boolean))]), hint = T.hint = { d: null, meal: null, year: null, sample: above.some(t => /made[ -]up/i.test(t)) };
        for (const t of [T.sheet, ...above, String(T.file || '').replace(/\.[a-z0-9]+$/i, '').replace(/_/g, ' ')]) {
            if (!t || t.length > 200 || /print|generated|created|exported|run (on|date)|as of|updated/i.test(t)) continue; const w = when(t.replace(/\b(\d{1,2})[-.](\d{1,2})[-.](\d{4})\b/, '$1/$2/$3'), ctx); if (hint.d == null && w.d != null && !w.loose) hint.d = w.d; if (!hint.meal) hint.meal = mealOf(t); const y = /\b(20[0-3]\d)\b/.exec(t); if (!hint.year && y) hint.year = +y[1];
        }
        const B = rows.length - T.body, step = Math.max(1, Math.floor(B / 300)), sample = []; for (let i = T.body; i < rows.length; i += step) sample.push(rows[i]); const main = rows[hi] || [];
        T.cols = Array.from({ length: W }, (_, i) => {
            const heads = []; for (let r = h0; r >= 0 && r <= h1; r++) { let v = rows[r][i] || ''; if (!v && r < h1) for (let k = i; k >= 0 && !v; k--) v = rows[r][k] || ''; if (v && !heads.includes(v) && !/^column labels$/i.test(v)) heads.push(v); } if (heads.some(t => /^row labels$/i.test(t))) heads.splice(0, heads.length, 'Labels down the side'); heads.reverse();
            const name = squash(heads.includes(main[i]) && main[i] || heads[0] || ''), role = name === 'Labels down the side' ? null : heads.map(roleOf).find(Boolean) || null; return { i, heads, name: name || 'Column ' + (i + 1), named: !!name, role, p: profile(sample, i, ctx) };
        });
        // is this a menu, a list of people coming in, or a table of numbers?
        const C = T.cols, role = r => C.find(c => c.role === r), timed = C.some(c => c.p.time > 0.5) || C.filter(c => c.heads.some(t => kindOf(headOf(t, ctx)) === 'time')).length > 1, across = C.filter(c => c.heads.some(t => ['date', 'day', 'meal'].includes(kindOf(headOf(t, ctx)))));
        const wordy = c => c.p.fill > 0 && !c.p.pct && c.p.num < 0.3 && c.p.time < 0.3 && c.p.date < 0.3, mostly = L => L.filter(c => c.p.fill).filter(wordy).length > L.filter(c => c.p.fill).length / 2, itemName = !timed && !role('item') && role('station') && C.find(c => /^(name|description|entree)$/.test(norm(c.name)));
        if (itemName) itemName.role = 'item'; T.kind = role('item') && (!timed || role('station')) && !C.some(c => c.p.time > 0.5 && c.p.odd) ? 'menu' : timed ? 'attendance' : across.length > 1 && mostly(across) ? 'menu' : across.length ? 'attendance' : role('station') && C.filter(wordy).length > 1 && !role('count') ? 'menu' : (role('date') || role('meal')) && C.some(c => c.p.num > 0.5 && !c.role?.match(/private|money/)) ? 'attendance' : C.filter(wordy).length > 1 ? 'menu' : 'attendance'; if (T.kind === 'menu' && hi < 0 && W < 2) T.kind = 'attendance';
        // privacy: empty every column that is about a person
        for (const c of C) {
            const p = c.p; if (T.kind === 'menu') { if (!p.email && (c.role !== 'private' || /^(notes?|comments?|remarks)$/.test(norm(c.name))) && !(c.role === 'private' && /name|description/.test(norm(c.name)) && !/first|last|student|customer|patron/.test(norm(c.name)))) { if (c.role === 'private') c.role = null; continue; } if (c.role === 'private' && !p.email && c.name && /^(name|menu name|dish name)$/.test(norm(c.name))) { c.role = 'item'; continue; } }
            else if (c.role === 'private' && p.num > 0.8 && /\b(student|guest|patron|customer|member|employee)$/.test(norm(c.name)) && p.max < 5000 && !p.long) { c.role = 'count'; continue; }
            const known = c.role && !['private', 'other', 'tags', 'allergens', 'ingredients'].includes(c.role), attrs = c.heads.some(t => headOf(t, ctx)); if (c.role === 'private' || p.email || (known ? false : p.person || p.long || (!attrs && p.many && p.num < 0.5 && p.time < 0.5 && p.date < 0.5))) c.priv = true; else if (known && c.role === 'door' && (p.person || p.many)) c.priv = !p.placey; // a "location" column full of names
        }
        const drop = C.filter(c => c.priv).map(c => c.i); if (drop.length) for (let r = T.body; r < rows.length; r++) for (const i of drop) if (rows[r][i]) { if (/tot/i.test(rows[r][i]) && /^((grand|sub|report|overall|daily) ?)?totals?( (count|rows|records|swipes|transactions))?( \d+)?$/.test(norm(rows[r][i]))) rows[r].total = true; rows[r][i] = ''; }
        for (const c of C) if (c.priv) { c.p = { fill: 0, num: 0, time: 0, date: 0, day: 0, words: [] }; if (!c.named) c.name = 'Column ' + (c.i + 1); } rows.splice(0, Math.max(0, h0)).length; T.h1 -= Math.max(0, h0); T.body -= Math.max(0, h0); T.h0 = hi >= 0 ? 0 : -1; T.main = hi >= 0 ? hi - Math.max(0, h0) : -1; T.private = C.filter(c => c.priv && c.named).map(c => c.name); T.hidden = drop.length; T.ready = true; return T;
    }
    const PLACEY = /\b(door|entrance|entry|register|terminal|reader|gate|kiosk|main|north|south|east|west|commons|hall|cafe|dining|lobby|side|front|back|court|center|floor)\b/i;
    function profile(sample, i, ctx) {
        let fill = 0, num = 0, prev = null, gap = null, even = 0, time = 0, date = 0, day = 0, money = 0, pct = 0, max = 0, email = 0, person = 0, long = 0, frac = 0, odd = 0, int = 0, meal = 0, placey = 0; const seen = new Map();
        for (const r of sample) {
            const c = r[i]; if (!c) continue; fill++; if (seen.size < 400) seen.set(c, (seen.get(c) || 0) + 1); const n = number(c);
            if (/^[-(]?\s*(?:[$\u20ac\u00a3]|USD)/i.test(c)) money++; if (/%$/.test(c)) pct++; else if (n != null) { if (prev != null) { if (gap == null) gap = n - prev; if (gap && n - prev === gap) even++; } prev = n; num++; max = Math.max(max, Math.abs(n)); if (n % 1 === 0) int++; if (n > 0 && n < 1) frac++; if (/^[\d*xX-]*\d{5,}$/.test(c)) long++; }
            else if (/\S@\S+\.\w/.test(c)) email++; else { const w = c.length < 60 ? when(c, ctx) : null; if (w && w.t != null && !/\p{L}{3,}/u.test(w.rest)) { time++; if (w.t % 5) odd++; } if (w && w.d != null && !/\p{L}{3,}/u.test(w.rest)) date++; else if (w && w.w >= 0 && !w.rest) day++; if (mealOf(c)) meal++; if (!w || (w.t == null && w.d == null && w.w < 0)) { if (PLACEY.test(c)) placey++; else if (/^[\p{Lu}][\p{L}'.-]+,? [\p{Lu}][\p{L}'.-]*( [\p{Lu}][\p{L}'.-]*)?$/u.test(c)) person++; if (/^[xX*]{2,}[-\d*]*\d{2,}$/.test(c)) long++; } }
        }
        const f = Math.max(1, fill), D = seen.size; return { fill: fill / Math.max(1, sample.length), num: num / f, time: time / f, date: date / f, day: day / f, meal: meal / f, money: money / f > 0.5, pct: pct / f > 0.5, max, int: int === num, serial: num >= 5 && even === num - 1, frac: num && frac === num, odd: odd / f > 0.4, email: email / f > 0.3, person: person / f > 0.6 && D > 2 && D > f * 0.3, long: long / f > 0.6 && D > Math.min(20, f * 0.3), many: D > 20 && D > f * 0.4, placey: placey / f > 0.5, D, words: D <= 40 ? [...seen.keys()] : [] };
    }
    // Columns that look the same can share one set of answers.
    const shapeKey = T => T.kind + '|' + (T.h0 < 0 ? T.width : T.cols.map(c => c.role || (c.heads.some(t => headOf(t, { order: 'mdy', today: T.today })) ? '#' : norm(c.name))).join().replace(/(#,?)+/g, '#'));

    // Cell -> date and time, for one column. Remembers what it has seen, since cells repeat a lot.
    function reader(col, ctx) {
        const p = col.p, memo = new Map(), timey = /time|hour|start|from|slot|interval/.test(norm(col.name)) || col.role === 'time' || col.role === 'end'; let f = s => when(s, ctx);
        if (p.num > 0.6) {
            const none = { d: null, w: -1, t: null, te: null, rest: '' };
            if (p.max > 30000 && p.max < 80000) f = s => { const n = number(s); return n == null ? when(s, ctx) : when(serial(n), ctx); }; else if (p.max > 19000000 && p.max < 21000000) f = s => when(s, ctx);
            else if (timey && p.frac) f = s => { const n = number(s); return n == null ? when(s, ctx) : { ...none, t: Math.round(n * 1440) }; }; else if (timey && p.int && p.max <= 24) f = s => { const n = number(s); return n == null ? when(s, ctx) : { ...none, t: n * 60 }; };
            else if (timey && p.int && p.max < 2400) f = s => { const n = number(s); return n == null ? when(s, ctx) : { ...none, t: mins(Math.floor(n / 100), n % 100) }; };
        }
        return s => { let v = memo.get(s); if (!v) { v = f(s); if (memo.size < 30000) memo.set(s, v); } return v; };
    }
    const timeable = c => c.p.time > 0.5 || (c.p.num > 0.6 && (c.role === 'time' || c.role === 'when' || c.role === 'end') && (c.p.frac || (c.p.int && c.p.max < 2400) || (c.p.max > 30000 && c.p.max < 80000)));
    const dateable = c => c.p.date > 0.5 || c.p.day > 0.5 || c.p.date + c.p.day > 0.6 || (c.p.num > 0.6 && (c.role === 'date' || c.role === 'when') && ((c.p.max > 30000 && c.p.max < 80000) || (c.p.max > 19000000 && c.p.max < 21000000)));
    // Shared by attendance and menus: how dates are written, and what each heading means.
    function dates(T, pick, dateCol) {
        const words = T.cols.flatMap(c => c.heads); if (dateCol >= 0) { let last = ''; for (let r = T.body; r < T.rows.length; r++) { const v = T.rows[r][dateCol]; if (v && v !== last) { words.push(v); last = v; } } }
        const o = dateOrder(words, T.today), ctx = { order: pick.order || o.order, today: T.today, year: T.hint.year }; return { ctx, unsure: !o.sure && !!o.seen, seen: o.seen, heads: T.cols.map(c => { const a = {}; for (const t of c.heads) Object.assign(a, headOf(t, ctx)); return kindOf(a) ? a : null; }) };
    }
    const BAD = /\b(void(ed)?|denied|deny|declined?|refused|revers(ed|al)|reject(ed)?|invalid|fail(ed|ure)?|refund(ed)?|cancel(l?ed)?|error|expired|no meals|not (valid|allowed|approved|accepted)|insufficient|inactive|exit(ed)?|out|deleted)\b/;
    const isYes = v => /^(y|yes|true|t|1|x|\u2713|\u2714|checked)$/i.test(squash(v)), isNo = v => /^(n|no|false|f|0|none|-|)$/i.test(squash(v));
    const badRow = c => { const n = norm(c.name), good = /\b(valid|approved|accepted)\b/.test(n), flag = /void|denied|declin|revers|refund|cancel/.test(n); return v => { if (!v) return false; if (good && isNo(v)) return true; if (flag && !/status|type/.test(n)) return isYes(v) || (!isNo(v) && BAD.test(norm(v))); return BAD.test(norm(v)); }; };
    const label = (c, v) => { v = squash(v).slice(0, 60); return /^\d+$/.test(v) ? `${c.role === 'door' && c.named && norm(c.name).length < 20 ? c.name.replace(/\s*(id|no\.?|number|#)$/i, '') : 'Door'} ${v}` : v; };

    // =================================================================
    // Attendance -> counts per 5 minutes per door per day
    // =================================================================
    // pick: {date, time, count, door, meal} are column numbers (-1 = none). count can also be 'rows' (each row is
    // one student), 'doors' (one column per door) or 'grid'. Also order, day (undated files), clock ('asis'|'pm'), zone ('asis'|'local').
    function* attendance(T, pick, env) {
        pick = pick || {}; env = env || {}; const C = T.cols, open = C.filter(c => !c.priv), fail = error => ({ kind: 'attendance', error, cols: options(), used: {}, days: new Map(), total: 0, private: T.private, hidden: T.hidden });
        const options = () => ({ time: open.filter(timeable).map(brief), date: open.filter(dateable).map(brief), num: open.filter(c => c.p.num > 0.5 && !c.p.money).map(brief), door: open.filter(c => c.p.D && c.p.D <= 60 && !timeable(c) && !dateable(c) && (c.p.num < 0.5 || (c.role === 'door' && holdsDoors(c)))).map(brief), meal: open.filter(c => c.p.D && c.p.D <= 20 && (c.role === 'meal' || c.p.meal > 0.5)).map(brief) });
        const brief = c => ({ i: c.i, name: c.name }), choose = (k, auto) => pick[k] != null ? pick[k] : auto ? auto.i : -1, byRole = (L, ...rs) => { for (const r of rs) { const c = L.find(q => q.role === r); if (c) return c; } return L[0]; };
        if (T.rows.length <= T.body) return fail('There are no rows under the headings.');
        const times = open.filter(timeable), days = open.filter(dateable), tc = choose('time', byRole(times.filter(c => c.role !== 'end'), 'when', 'time', 'date') || times[0]), dated = days.filter(c => c.p.date > 0.5 || c.p.num > 0.6), dc = choose('date', dated.find(c => c.i === tc) || byRole(dated.length ? dated : days, 'date', 'when'));
        const D = dates(T, pick, dc), end = times.find(c => c.role === 'end' && c.i !== tc), H = D.heads.map((a, i) => C[i].priv || i === tc || i === dc ? null : a), numeric = c => (c.p.num > 0.5 || !c.p.fill) && !(c.p.serial && !c.role && !D.heads[c.i]) && !c.p.money && !c.p.pct;
        const grid = open.filter(c => H[c.i] && !H[c.i].total && kindOf(H[c.i]) && numeric(c) && c.i !== tc && c.i !== dc && c.role !== 'count' ), looksId = c => c.role === 'private' || c.role === 'money' || c.role === 'other' || c.role === 'status' || c.role === 'served' || (c.role === 'door' && holdsDoors(c)) || c.p.max > 20000 || c.p.long;
        const nums = open.filter(c => c.p.num > 0.5 && numeric(c) && c.i !== tc && c.i !== dc && !(end && c === end) && !looksId(c) && !grid.includes(c)), isTotal = c => TOTAL.test(norm(c.name)) || /\btotals?$/.test(norm(c.name)), counts = nums.filter(c => c.role === 'count'), odd = tc >= 0 && C[tc].p.odd;
        const entr = (env.entrances || []).map(e => norm(e.name)), doorish = nums.filter(c => (c.role === 'door' && !holdsDoors(c)) || (c.named && (PLACEY.test(c.name) || entr.includes(norm(c.name))))), plain = nums.filter(c => c.named && !isTotal(c) && c.role !== 'count');
        let mode = pick.count; if (mode == null) mode = grid.length > 1 || (grid.length && !counts.length) ? 'grid' : doorish.length > 1 && !counts.some(c => !isTotal(c)) ? 'doors' : counts.length ? (nums.length > 2 && counts.find(isTotal) || counts.find(c => !isTotal(c)) || counts[0]).i : plain.length > 1 && !odd ? 'doors' : nums.length && !odd ? nums[0].i : tc >= 0 ? 'rows' : null;
        if (mode === null) return fail(open.some(c => c.p.pct) ? 'This file has percentages but no number of students. Add a column with counts.' : 'No times or numbers of students were found. A simple file has two columns, a time and a number, like this: 11:15 AM, 42');
        if (mode === 'rows' && tc < 0) return fail('One row per student only works when there is a column with times.');
        const used = new Set([tc, dc, end ? end.i : -1]), doorCols = open.filter(c => !used.has(c.i) && c.i !== mode && c.p.D && c.p.D <= 60 && (c.p.num < 0.5 || (c.role === 'door' && holdsDoors(c)))), auto = doorCols.filter(c => c.role === 'door' || c.role === 'station' || (c.p.placey && !c.role)).sort((a, b) => (b.p.D > 1) - (a.p.D > 1) || (a.role === 'door' ? 0 : 1) - (b.role === 'door' ? 0 : 1))[0];
        const oc = choose('door', auto && !(mode === 'doors' && nums.includes(auto)) ? auto : null), mc = choose('meal', open.find(c => c.i !== oc && c.role === 'meal' && !used.has(c.i) && (c.p.meal > 0.3 || /period|part/.test(norm(c.name))) && c.p.D <= 20) || open.find(c => !c.role && c.p.meal > 0.7)), bads = open.filter(c => c.role === 'status' || (!c.role && c.p.num < 0.5 && c.p.D <= 15 && c.p.words.some(w => /^(void(ed)?|denied|declined|approved|refund(ed)?)$/i.test(w)) && c.i !== oc && c.i !== mc)).map(c => ({ i: c.i, bad: badRow(c) }));
        const V = mode === 'grid' ? grid.map(c => ({ i: c.i, a: H[c.i], door: c.heads.filter(t => !headOf(t, D.ctx) && !roleOf(t)?.match(/count|date|time/)).map(squash)[0] || '' })) : mode === 'doors' ? nums.filter(c => !isTotal(c)).map(c => ({ i: c.i, a: null, door: squash(c.name) })) : mode === 'rows' ? [{ i: -1, a: null, door: '' }] : [{ i: +mode, a: H[mode] && !H[mode].total ? H[mode] : null, door: '' }];
        if (!V.length) return fail('No columns with numbers of students were found.');

        // ---- one pass over the rows ----
        const rows = T.rows, n0 = rows.length * V.length, cap = Math.min(n0, 5e6), aD = new Float64Array(cap), aT = new Float64Array(cap), aE = new Float64Array(cap), aN = new Float64Array(cap), aO = new Int32Array(cap), aM = new Int32Array(cap), aL = new Int32Array(cap); let k = 0;
        const doors = [], doorAt = new Map(), door = v => { let i = doorAt.get(v); if (i == null) { doorAt.set(v, i = doors.length); doors.push(v); } return i; }, meals = [], mealAt = new Map(), meal = v => { if (!v) return -1; let i = mealAt.get(v); if (i == null) { mealAt.set(v, i = meals.length); meals.push(v); } return i; };
        const readT = tc >= 0 ? reader(C[tc], D.ctx) : null, readD = dc >= 0 ? dc === tc ? readT : reader(C[dc], D.ctx) : null, readE = end ? reader(end, D.ctx) : null, skip = { totals: 0, voided: 0, zero: 0, unread: 0, lines: [], why: '' }, ctxDoor = oc >= 0 ? null : '';
        const headRow = T.main >= 0 ? rows[T.main].join('\u0001') : null; let sd = NaN, sw = -1, sMeal = '', sDoor = '', ap = false, z = 0, stamps = 0, full = 0, loose = false, lastDoor = ''; const miss = (r, why) => { skip.unread++; if (skip.lines.length < 3) { skip.lines.push(r.line); skip.why = skip.why || why; } };
        const mealName = v => { const m = mealOf(v); if (m) return m; v = squash(v); return v && number(v) == null && v.length <= 30 ? v[0].toUpperCase() + v.slice(1).toLowerCase() : ''; }, mealMemo = new Map();
        for (let r = T.body; r < rows.length; r++) {
            if ((r & 1023) === 0) yield r / rows.length; const row = rows[r]; let filled = 0, first = '', total = !!row.total; for (let i = 0; i < row.length; i++) { const c = row[i]; if (!c) continue; if (!filled) first = c; else if (first !== c && filled === 1) filled = 2; if (!filled) filled = 1; if (!total && c.length < 40 && /tot|sum|av/i.test(c) && TOTAL.test(norm(c))) total = true; }
            if (!filled && !total) continue; if (total) { skip.totals++; continue; }
            if (filled === 1 && T.width > 1) { // a line by itself: a day, a meal or a door for the rows below
                const a = headOf(first, D.ctx); if (a && a.t == null && !a.total) { if (a.d != null) sd = a.d; if (a.w >= 0) sw = a.w; if (a.meal) sMeal = a.meal; continue; } const m = /^(?:location|door|entrance|terminal|register|reader|venue|gate)\s*(?::|#|-)\s*(.+)$/i.exec(first); if (m || (PLACEY.test(first) && number(first) == null && first.length < 50 && !when(first, D.ctx).t)) { sDoor = squash(m ? m[1] : first).slice(0, 60); continue; } if (mode === 'rows' && readT && readT(first).t == null) { skip.unread++; continue; }
            }
            if (headRow && row[T.cols[0].i] === rows[T.main][0] && row.join('\u0001') === headRow) continue; let off = false; for (const b of bads) if (b.bad(row[b.i])) off = true;
            let d = sd, w = sw, t = null, te = null; if (readD) { const c = row[dc]; if (c) { const q = readD(c); if (q.d != null || q.w >= 0) { d = q.d == null ? NaN : q.d; w = q.w; sd = d; sw = w; if (q.loose) loose = true; } } }
            if (readT) { const q = readT(row[tc] || ''); t = q.t; te = q.te; if (q.ap) ap = true; if (q.z) z++; if (q.stamp) stamps++; if (q.full) full++; if (q.d != null && dc < 0) d = q.d; if (t == null) { if (off) { skip.voided++; continue; } miss(row, 'the time was missing or unclear'); continue; } } if (readE && t != null) { const q = readE(row[end.i] || ''); if (q.t != null) { te = q.t <= t ? q.t + 1440 : q.t; if (te % 5 === 4) te++; if (te - t > 240) te = null; } }
            const o = oc >= 0 ? label(C[oc], row[oc] || '') || sDoor : sDoor; let me = -1; if (mc >= 0) { const v = row[mc] || ''; let m = mealMemo.get(v); if (m == null) mealMemo.set(v, m = mealName(v)); me = meal(m || sMeal); } else if (sMeal) me = meal(sMeal);
            let got = mode === 'rows'; for (const q of V) {
                let n = 1; if (q.i >= 0) { const c = row[q.i]; if (!c || /^[-\u2013\u2014.*]+$|^(n\/?a|closed)$/i.test(c)) { if (V.length > 1 || c) { got = true; } continue; } n = number(c); if (n == null) continue; got = true; if (n === 0) { skip.zero++; continue; } if (n < 0 && !(odd || stamps)) { continue; } }
                if (off) { skip.voided++; if (n < 0 && k < cap) { /* the reversal takes back an earlier swipe */ } else continue; }
                if (k >= cap) break; const a = q.a; aD[k] = a && a.d != null ? a.d : d; let ww = a && a.w >= 0 && a.d == null ? a.w : w; if (a && a.d == null && a.w >= 0) aD[k] = NaN; if (isNaN(aD[k])) aD[k] = ww >= 0 ? -1 - ww : NaN; const tt = a && a.t != null ? a.t : t; if (a && a.ap) ap = true;
                aT[k] = tt == null ? -1 : tt; const ee = a && a.t != null ? a.te : te; aE[k] = ee == null ? -1 : ee; aN[k] = n; aO[k] = door(q.door && o ? `${o}, ${q.door}` : q.door || o); aM[k] = a && a.meal ? meal(a.meal) : me; aL[k] = row.line || r + 1; k++;
            } if (!got) miss(row, mode === 'rows' ? 'it was unclear' : 'the number was missing');
        }
        if (!k) return fail('No rows with a number of students were found. Check the columns below.');

        // ---- clock questions, answered for the whole file at once ----
        const hasT = aT[0] >= 0, notes = []; let zone = null, clockHow = null;
        if (hasT && z > k / 2) { // written in universal time: convert if that gives sensible opening hours
            const night = f => { let c = 0; for (let i = 0; i < k; i += Math.ceil(k / 3000)) { const m = f(i); if (m >= 60 && m < 330) c++; } return c; }, local = i => { const e = new Date((aD[i] * 1440 + aT[i]) * 6e4); return e.getHours() * 60 + e.getMinutes(); }; zone = pick.zone || (night(local) <= night(i => aT[i]) ? 'local' : 'asis');
            if (zone === 'local') for (let i = 0; i < k; i++) if (aD[i] >= 0) { const e = new Date((aD[i] * 1440 + aT[i]) * 6e4); aD[i] = Math.round(Date.UTC(e.getFullYear(), e.getMonth(), e.getDate()) / 864e5); aT[i] = e.getHours() * 60 + e.getMinutes() + e.getSeconds() / 60; }
        }
        if (hasT && !ap && !full) { // 11:15, 12:00, 1:15 with no AM or PM
            let top = 0, small = 0, noon = 0; for (let i = 0; i < k; i++) { const t = aT[i]; if (t > top) top = t; if (t >= 60 && t < 420) small++; if (t >= 600 && t < 780) noon++; }
            if (top < 780 && small && noon) { clockHow = pick.clock || 'pm'; if (clockHow === 'pm') { let pm = false, last = -1e9; for (let i = 0; i < k; i++) { if (!Object.is(aD[i], last)) { pm = false; last = aD[i]; } const t = aT[i]; if (t >= 60 && t < 420) { aT[i] += 720; if (aE[i] >= 0) aE[i] += 720; pm = true; } else if (t >= 720) { pm = pm || false; if (aE[i] >= 0 && aE[i] < t) aE[i] += 720; } else if (t >= 600) pm = false; else if (pm && t >= 420) { aT[i] += 720; if (aE[i] >= 0) aE[i] += 720; } } } }
        }
        // counts after midnight belong to the evening before. Files write that evening's date or the next one: see which
        let carry = 0; if (hasT) {
            let asc = 0, desc = 0, business = 0, calendar = 0; const axis = []; if (mode === 'grid' && V[0].a.t != null) for (const q of V) axis.push([0, q.a.t]); else { let last = -1; for (let i = 0; i < k; i++) if (V.length === 1 || aL[i] !== last) { axis.push([aD[i], aT[i]]); last = aL[i]; if (axis.length > 3e5) break; } }
            for (let i = 1; i < axis.length; i++) if (axis[i][0] === axis[i - 1][0] && axis[i][1] >= DAWN && axis[i - 1][1] >= DAWN) { if (axis[i][1] > axis[i - 1][1]) asc++; else if (axis[i][1] < axis[i - 1][1]) desc++; }
            for (let i = 0; i < axis.length; i++) if (axis[i][1] < DAWN) { const p = axis[i - 1], q = axis[i + 1], late = e => e && Object.is(e[0], axis[i][0]) && e[1] >= 1080, day = e => e && Object.is(e[0], axis[i][0]) && e[1] >= DAWN && e[1] < 1080; if (asc >= desc) { if (late(p)) business++; else if (day(q)) calendar++; } else { if (late(q)) business++; else if (day(p)) calendar++; } }
            const cal = stamps > k / 2 || business <= calendar; for (let i = 0; i < k; i++) if (aT[i] < DAWN) { carry++; aT[i] += 1440; if (aE[i] >= 0) aE[i] += 1440; if (cal) { if (aD[i] >= 0) aD[i]--; else if (!isNaN(aD[i])) { const w = -1 - aD[i]; aD[i] = -1 - (w + 6) % 7; } } }
        }
        // how far apart the times are
        let step = 0; if (hasT && mode !== 'rows') { const u = new Set(); for (let i = 0; i < k && u.size < 1441; i++) u.add(Math.round(aT[i])); const s = [...u].sort((a, b) => a - b); if (s.length > 1) { let g = 0; const gaps = new Map(); for (let i = 1; i < s.length; i++) { const q = s[i] - s[i - 1]; let a = g, b = q; while (b) [a, b] = [b, a % b]; g = a; gaps.set(q, (gaps.get(q) || 0) + 1); } step = g >= 5 ? g : [...gaps].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0]; if (step < 5 || (odd && g < 5)) step = 0; if (step > 120) step = 60; } if (tc >= 0 && /\bend(ing)?\b/.test(norm(C[tc].name)) && step) for (let i = 0; i < k; i++) if (aE[i] < 0) aT[i] -= step; }
        // files without dates
        let undated = '', fixed = pick.day ? dayOf(pick.day) : null; const monday = fixed != null ? fixed : pick.day === '' ? null : T.hint.d; let asked = null;
        for (let i = 0; i < k; i++) { if (isNaN(aD[i])) { undated = undated || 'day'; if (monday != null) { aD[i] = monday; asked = monday; } } else if (aD[i] < 0) { undated = 'week'; if (monday != null) { const w = -1 - aD[i]; aD[i] = monday + ((w - dow(monday)) % 7 + 7) % 7; asked = monday; } } }

        // ---- into 5-minute slots ----
        const out = new Map(), cuts = new Map(); let total = 0, first = Infinity, last = 0, wide = 0; const key = v => isNaN(v) ? 'any' : v < 0 ? 'dow:' + (-1 - v) : isoDay(v);
        const names = new Map(); for (let i = 0; i < k; i++) {
            if ((i & 8191) === 0) yield 1; const dk = names.get(aD[i]) || (names.set(aD[i], key(aD[i])), key(aD[i])); let day = out.get(dk); if (!day) out.set(dk, day = { step, doors: {}, meals: {}, totals: {} }); const n = aN[i], nm = doors[aO[i]]; total += n;
            if (aT[i] < 0) { const m = aM[i] >= 0 ? meals[aM[i]] : 'All day', q = day.totals[m] = day.totals[m] || {}; q[nm] = (q[nm] || 0) + n; continue; }
            let b = Object.prototype.hasOwnProperty.call(day.doors, nm) ? day.doors[nm] : null; if (!b) Object.defineProperty(day.doors, nm, { value: b = new Float64Array(SLOTS), enumerable: true, configurable: true, writable: true }); const t = aT[i], e = aE[i] > t ? Math.min(aE[i], t + 240) : t + step; if (t < first) first = t; if (e > last) last = e; if (e - t > wide) wide = e - t; spread(b, t, e, n);
            if (aM[i] >= 0) { let c = cuts.get(dk); if (!c) cuts.set(dk, c = {}); const m = meals[aM[i]]; const h = c[m] || (c[m] = new Float64Array(SLOTS)); spread(h, t, e, Math.max(0, n)); }
        }
        if (wide > step) step = wide; for (const [dk, day] of out) { day.step = hasT ? Math.min(120, step) : 0; for (const o of Object.keys(day.doors)) { const b = day.doors[o]; let neg = 0; for (let i = 0; i < SLOTS; i++) { b[i] += neg; neg = 0; if (b[i] < 0) { neg = b[i]; b[i] = 0; } } if (!b.some(v => v > 0)) delete day.doors[o]; } if (cuts.has(dk)) day.meals = windows(cuts.get(dk)); if (T.hint.sample) day.sample = true; }
        for (const [dk, day] of out) if (!Object.keys(day.doors).length && !Object.keys(day.totals).length) out.delete(dk); if (carry) notes.push('Counts after midnight go with the evening before.');
        const eg = []; for (let i = 0; i < k && eg.length < 4; i += Math.max(1, i && i < 3 ? 1 : 1)) eg.push({ day: key(aD[i]), t: aT[i], door: doors[aO[i]], meal: aM[i] >= 0 ? meals[aM[i]] : '', n: aN[i] });
        const spent = new Set([tc, dc, oc, mc, end ? end.i : -1, ...bads.map(b => b.i), ...V.map(v => v.i)]);
        return { kind: 'attendance', unused: open.filter(c => c.p.fill && !spent.has(c.i)).map(c => c.name.slice(0, 40)), shape: !hasT ? 'totals' : mode === 'rows' ? 'swipes' : mode === 'grid' || mode === 'doors' ? 'grid' : step ? 'slots' : 'swipes', days: out, total: Math.round(total), first, last, step, rows: rows.length - T.body, skip, notes, doors: doors.filter(Boolean), hasDoor: doors.some(Boolean), private: T.private, hidden: T.hidden,
            order: D.ctx.order, unsure: D.unsure, seen: D.seen, loose, undated, asked: asked == null ? '' : isoDay(asked), clock: clockHow, zone, sample: T.hint.sample, eg, cols: { ...options(), across: grid.length > 0, wide: nums.length > 1 }, used: { time: tc, date: dc, count: mode, door: oc, meal: mc } };
    }
    const slot = m => Math.max(0, Math.min(SLOTS - 1, Math.floor((m - DAWN) / SLOT)));
    // Share n over the slots between two times in whole students, keeping the total exact.
    function spread(b, from, to, n) {
        const a = (from - DAWN) / SLOT, z = Math.min(SLOTS, (to - DAWN) / SLOT); if (z - a <= 1.001) { b[slot(from)] += n; return; }
        let put = 0; for (let i = Math.floor(a); i < z; i++) { const upTo = i + 1 >= z ? n : Math.round(n * (Math.min(z, i + 1) - a) / (z - a)); b[Math.max(0, i)] += upTo - put; put = upTo; }
    }
    // Where each meal starts and ends, so that every student falls in exactly one meal.
    function windows(hist) {
        const q = (h, p) => { let s = 0; for (const v of h) s += v; let a = 0; for (let i = 0; i < SLOTS; i++) { a += h[i]; if (a >= s * p && a > 0) return i; } return SLOTS - 1; }, L = Object.entries(hist).map(([m, h]) => ({ m, a: q(h, 0.02), mid: q(h, 0.5), z: q(h, 0.98), lo: h.findIndex(v => v > 0), hi: SLOTS - 1 - [...h].reverse().findIndex(v => v > 0) })).sort((x, y) => x.mid - y.mid), o = {};
        L.forEach((e, i) => { const p = L[i - 1], n = L[i + 1], cut = (x, y) => x.z < y.a ? Math.max(x.z + 1, Math.min(y.a, y.lo > x.z ? y.lo : y.a)) : Math.round((x.z + y.a) / 2); o[e.m] = [p ? cut(p, e) : Math.min(e.lo, e.a), n ? cut(e, n) : Math.max(e.hi, e.z) + 1]; if (o[e.m][1] <= o[e.m][0]) o[e.m][1] = o[e.m][0] + 1; }); return o;
    }

    // =================================================================
    // Menus
    // =================================================================
    const SKIP_ITEM = /^(closed|n\/?a|none|tbd|no service|not available|menu varies|see above|same|-+|\.+|x|\d+)$/i;
    const MEATY = /\b(beef|steak|brisket|burgers?|hamburgers?|cheeseburgers?|pork|bacon|ham|sausages?|pepperoni|salami|prosciutto|chorizo|andouille|chicken|turkey|duck|lamb|gyro|veal|meats?|meatballs?|meatloaf|wings?|ribs?|hot ?dogs?|bratwurst|carnitas|barbacoa|pastrami|fish|salmon|tuna|cod|tilapia|catfish|trout|shrimp|crab|crawfish|lobster|oysters?|clams?|mussels?|seafood|anchov(y|ies)|gumbo|jambalaya|bolognese|carbonara|gelatin|lard|bone broth|(chicken|beef) (stock|broth)|blt|reuben)\b/, FAKE = /\b(plant[- ]based|meatless|meat free|beyond|impossible|veggie|vegan|vegetarian|black bean|garden|tofu|mock|faux|soy)\b/;
    const DAIRY = /\b(milk|dairy|cheese|cheddar|mozzarella|parmesan|feta|butter|cream|creamy|yogurt|whey|casein|eggs?|honey|mayo|mayonnaise|custard|alfredo|ranch|caprese|quesadillas?|omelets?|frittata)\b/;
    const PLAIN = /\b(fruit|salad bar|garden salad|side salad|rice|quinoa|broccoli|carrots?|green beans|beans|lentils?|hummus|falafel|tofu|tempeh|edamame|potato(es)?|fries|tots|onion rings|corn|peas|asparagus|spinach|kale|zucchini|squash|cauliflower|mushrooms?|vegetables?|veggies|veggie|roasted veg|avocado|oatmeal|granola|bagels?|toast|cereal|pancakes?|waffles?|muffins?|cookies?|brownies?|cake|pie|sorbet|ice cream|soft serve|yogurt|cheese pizza|mac and cheese|macaroni and cheese|grilled cheese|marinara|pesto|caprese|margherita|omelets?|eggs?|juice|soda|coffee|tea|lemonade|water|fountain drinks?|bread|rolls?|biscuits?|tortilla chips|guacamole|salsa)\b/;
    // Recognising a column by what is in it, whatever its heading is.
    const DIET_WORD = /^(vegan|vegetarian|veg|veggie|meatless|v|vg|vgn|vgt|ve|gf|ag|df|nf|h|halal|kosher|pescatarian|plant (based|forward)|(gluten|dairy|nut|egg|soy|wheat|lactose) (free|friendly|sensitive|conscious)|(avoiding|avoids|no|without|made without) (gluten|dairy|nuts?|eggs?|soy|wheat)|meat|keto|paleo|(low|high|good source of) \w+|organic|local|sustainable|balanced|whole grains?|spicy|heart healthy|climate friendly|farm to table)$/, DIET_SURE = /^(vegan|vegetarian|v|vg|vgn|gf|halal|gluten (free|friendly)|avoiding gluten|made without gluten|no gluten|plant based|meatless)$/;
    const ALLERGY_WORD = /^((contains?|may contain) .+|milk|dairy|lactose|eggs?|wheat|gluten|soy|soya|soybeans?|peanuts?|tree ?nuts?|nuts?|fish|shellfish|crustaceans?( shellfish)?|mollus[ck]s?|sesame( seeds?)?|mustard|celery|lupin|sulph?ites|sulfites|no (known )?allergens?)$/;
    const partsOf = v => squash(v).split(/[,;|/\u2022]| & | and /i).map(norm).filter(Boolean), EMPTY = /^(none|n a|na|no|not stated|unknown)$/;
    function wordsIn(values) { // -> 'tags', 'allergens', 'ingredients' or null
        let cells = 0, diet = 0, sure = 0, allergy = 0, long = 0; for (const v of values) { const P = partsOf(v).filter(w => !EMPTY.test(w)); if (!P.length) continue; cells++; const d = P.filter(w => DIET_WORD.test(w)).length, a = P.filter(w => ALLERGY_WORD.test(w)).length; if (P.some(w => DIET_SURE.test(w))) sure++; if (d + a >= P.length * 0.6) { if (d) diet++; else allergy++; } if (P.length >= 3 && /\b(flour|salt|water|oil|sugar|spices?|garlic|onions?|vinegar|starch|yeast|pepper|milk|butter|stock|seasoning)\b/.test(norm(v))) long++; }
        if (!cells) return null; if (sure && (diet + allergy) / cells >= 0.6) return 'tags'; if (allergy / cells >= 0.7) return 'allergens'; return long / cells >= 0.5 ? 'ingredients' : null;
    }
    // Only what the file says. veg/gf/halal stay null when it does not say.
    function dietOf(o, codes) {
        // "Milk" on its own among the labels is a warning, and "gluten free" among the allergens is a label
        const T0 = squash(o.tags).split(/[,;|/]/), A0 = squash(o.allergens).split(/[,;|/]/), isFree = t => /\b(free|friendly|safe)$|^(no|not|without|avoiding|avoids|free of|free from|does not contain) /.test(norm(t)) && !/allergen/.test(norm(t)), loose = t => ALLERGY_WORD.test(norm(t)) && !/^(may )?contain|allergen|^fish$/.test(norm(t)); let after = false; const warn = T0.filter(t => { if (/\bcontains?\b/i.test(t)) after = true; return !after && loose(t); }); o = { ...o, tags: [...A0.filter(isFree), ...T0.filter(t => !warn.includes(t))].join(', '), allergens: [...A0.filter(t => !isFree(t)), ...warn].join(', ') };
        const name = norm(o.name), tags = squash(o.tags).replace(/\b(can be made|available|ask for|option for)( as| to be)? (vegan|vegetarian|veg|halal|gluten[- ]free|gf)\b|\b(vegan|vegetarian|veg|halal|gluten[- ]free|gf) (options?|optional|available|adaptable|(up)?on request|by request)\b/gi, ' '), low = ' ' + norm(tags).replace(/\b(?:non|not) (vegan|vegetarian|veg|halal|gf|gluten)\b/g, 'not$1') + ' ', caps = new Set((tags.match(/\b[A-Za-z]{1,3}\b/g) || []).map(s => s.toUpperCase())), al = norm(o.allergens), ing = norm(o.ingredients); let veg = null, gf = null, halal = null, clash = false;
        const contains = (/\bcontains?\b(.*)$/.exec(low) || [])[1] || '', labels = low.replace(/\bcontains?\b.*$/, ' ');
        if (/\bvegan\b/.test(labels) || caps.has('VGN') || caps.has('VN') || caps.has('VE') || (caps.has('VG') && codes.VG !== 'vegetarian') || (caps.has('V') && codes.V === 'vegan')) veg = 'vegan';
        else if (/\b(vegetarian|veggie|veg|meatless|plant based)\b/.test(labels) || caps.has('VGT') || caps.has('VEG') || (caps.has('VG') && codes.VG === 'vegetarian') || caps.has('V')) veg = 'vegetarian'; else if (/\b(meat|beef|pork|chicken|poultry|fish|seafood|pescatarian|notvegetarian|notveg)\b/.test(labels)) veg = 'meat';
        if (/\b(gluten free|free of gluten|no gluten|without gluten|avoiding gluten|gluten friendly|gluten sensitive|gluten conscious|glutenfree|wheat free)\b/.test(labels) || caps.has('GF') || caps.has('AG')) gf = true; else if (/\bnot(gf|gluten)\b/.test(low) || /\b(gluten|wheat|barley|rye)\b/.test(contains)) gf = false; if (/\bhalal\b/.test(labels)) halal = true; else if (/\bnothalal\b/.test(low)) halal = false;
        const not = w => new RegExp(`\\b(not|non|no)[ -]*${w}\\b`).test(name); if (!veg && !not('vegan') && /\bvegan\b/.test(name)) veg = 'vegan'; else if (!veg && !not('vegetarian') && /\bvegetarian\b/.test(name)) veg = 'vegetarian'; if (gf == null && !not('(gf|gluten free)') && /\b(gf|gluten free|avoiding gluten)\b/.test(name)) gf = true; if (halal == null && /\bhalal\b/.test(name) && !/\bhalal style\b/.test(name)) halal = !not('halal');
        const f = o.flags || {}; if (f.vegan != null && isYes(f.vegan)) veg = 'vegan'; else if (veg !== 'vegan' && f.vegetarian != null && isYes(f.vegetarian)) veg = 'vegetarian'; else if (!veg && f.vegetarian != null && /^(n|no|false|0)$/i.test(f.vegetarian)) veg = 'meat'; if (f.gf) gf = isYes(f.gf) ? true : isNo(f.gf) ? false : gf; if (f.hasgluten) gf = isYes(f.hasgluten) ? false : gf; if (f.halal) halal = isYes(f.halal) ? true : isNo(f.halal) ? false : halal;
        const all = `${al} ${contains} ${ing}`.trim(); if (all) { // allergens and ingredients can rule things out, never in
            const inside = all.replace(/\b(coconut|almond|oat|soy|rice|cashew) (milk|cream|yogurt|butter)\b|\b(peanut|cocoa|almond|cashew|shea) butter\b|\beggplant\b|\b(vegan|vegetable|plant based) \w+\b|\bmay contain\b.*$|\bcream of tartar\b/g, ' '); if (/\b(gluten|wheat|barley|rye|malt|semolina)\b/.test(inside) || (/\bflour\b/.test(inside) && !/\b(rice|corn|almond|chickpea|tapioca) flour\b/.test(inside))) { if (gf) clash = true; gf = false; }
            if (MEATY.test(inside) || /\b(fish|shellfish|crustacean|mollus[ck]s?)\b/.test(inside)) { if (veg && veg !== 'meat') clash = true; veg = 'meat'; } else if (DAIRY.test(inside) && veg === 'vegan') { clash = true; veg = 'vegetarian'; }
        } return { veg, gf, halal, clash };
    }
    // A careful guess for the items the file says nothing about. When in doubt, it is not offered to vegetarians.
    const guessVeg = name => { const n = norm(name); if (/\b(veggie|meatless|plant based|vegetarian)\b/.test(n) && !/\b(with|and) (chicken|beef|turkey|bacon|ham|sausage|shrimp)\b/.test(n)) return 'vegetarian'; if (MEATY.test(n) && !FAKE.test(n)) return 'meat'; return PLAIN.test(n) && !MEATY.test(n) && !/\b(soup|stew|stuffing|dirty rice|gravy|casserole|special|red beans?|baked beans?|refried|fried rice)\b/.test(n) && !(/\brolls?\b/.test(n) && !/\b(dinner|bread|yeast|cinnamon|wheat|sweet|crescent|kaiser|hawaiian|butter) rolls?\b/.test(n)) ? 'vegetarian' : 'meat'; };

    // pick: {date, meal, station, item, served, tags, allergens, ingredients} column numbers (-1 = none, the last three also 'auto'), order, day, V, VG, split
    function* menu(T, pick, env) {
        pick = pick || {}; env = env || {}; const C = T.cols, open = C.filter(c => !c.priv), brief = c => ({ i: c.i, name: c.name }), any = c => c.any != null ? c.any : (c.any = c.p.fill > 0 || T.rows.some((q, i) => i >= T.body && q[c.i])), wordy = c => any(c) && c.p.num < 0.5 && c.p.time < 0.5, fail = error => ({ kind: 'menu', error, items: [], cols: { ...opts(), ...boxes }, used: {}, unused: [], private: T.private, hidden: T.hidden }), role = r => open.find(c => c.role === r), choose = (k, auto) => pick[k] != null ? pick[k] : auto ? auto.i : -1; let D0 = null; const boxes = {};
        const opts = () => ({ date: open.filter(dateable).map(brief), text: open.filter(c => wordy(c) && !(D0 && D0.heads[c.i])).map(brief), num: open.filter(c => c.p.num > 0.5).map(brief), meal: open.filter(c => (c.p.meal > 0.4 && c.role !== 'item') || c.role === 'meal').map(brief) }); if (T.rows.length <= T.body) return fail('There are no rows under the headings.');
        const dated = open.filter(dateable), dc = choose('date', dated.find(c => c.p.date > 0.5 && c.role === 'date') || dated.find(c => c.p.date > 0.5 || c.p.num > 0.5) || dated[0]), D = D0 = dates(T, pick, dc), mc = choose('meal', open.find(c => c.role === 'meal') || open.find(c => !D.heads[c.i] && c.p.meal > 0.6 && !['item', 'station'].includes(c.role)));
        const across = open.filter(c => c.i !== dc && c.i !== mc && D.heads[c.i] && !D.heads[c.i].total && !c.role && (wordy(c) || !c.p.fill)), items = open.filter(c => c.role === 'item' && c.i !== dc && c.i !== mc), bare = T.h0 < 0, X = {}, F = {};
        // labels, allergens and ingredients: by heading, else by what is in the column. Each can be changed or switched off.
        const taken = c => [dc, mc, pick.station, pick.item, pick.served].includes(c.i), values = c => { const L = []; for (let r = T.body; r < T.rows.length && L.length < 300; r++) if (T.rows[r][c.i]) L.push(T.rows[r][c.i]); return L; }, ticks = c => { const L = values(c); return L.length > 0 && L.every(v => isYes(v) || isNo(v) || /^(contains?|present)$/i.test(v)); }, says = new Map(open.map(c => [c, ['tags', 'allergens', 'ingredients'].includes(c.role) ? c.role : null]));
        const blank = open.filter(c => !taken(c) && wordy(c) && !D.heads[c.i] && [null, 'section', 'status', 'other'].includes(c.role)), spoke = blank.filter(c => { const k = wordsIn(values(c)); if (k) says.set(c, k); return k; }); if (!items.length && pick.item == null && !across.length && spoke.length && spoke.length === blank.length) says.set(spoke[0], null); // one of them must be the food itself
        const FLAGS = { tags: ['vegan', 'vegetarian', 'gf', 'halal'], allergens: ['hasgluten', 'warns'], ingredients: [] }, warns = c => ALLERGY_WORD.test(norm(c.name).replace(/^contains /, '')) && !/^(may )?contain|no /.test(norm(c.name)) && ticks(c), flagOf = c => c.role && c.role !== 'status' && FLAGS.tags.concat('hasgluten').includes(c.role) ? c.role : !c.role && any(c) && !taken(c) && warns(c) ? 'warns' : null, flags0 = open.map(c => [c, flagOf(c)]).filter(q => q[1]);
        for (const k of ['tags', 'allergens', 'ingredients']) { const auto = open.filter(c => says.get(c) === k && !taken(c)), marks = flags0.filter(q => FLAGS[k].includes(q[1])), want = pick[k] == null ? 'auto' : pick[k], use = want === -1 || want === 'marks' ? [] : want === 'auto' ? auto : open.filter(c => c.i === want); if (use.length) X[k] = use.map(c => c.i); if (want !== -1) for (const [c, f] of marks) (F[f] = F[f] || []).push(c.i);
            boxes[k] = { auto, marks: marks.map(q => q[0]), now: want === 'auto' ? auto.length === 1 && !marks.length ? auto[0].i : auto.length || marks.length ? 'auto' : -1 : want }; }
        const busy = new Set([...Object.values(X).flat(), ...Object.values(F).flat(), ...open.filter(c => says.get(c) || flagOf(c)).map(c => c.i)]);
        const now = {}; let grid = pick.item == null && across.length > 1 && !items.length ? 'days' : null; const free = open.filter(c => wordy(c) && c.i !== dc && c.i !== mc && !busy.has(c.i) && !across.includes(c) && c.role !== 'status');
        let sc = choose('station', role('station') || open.find(c => c.role === 'door' && /concept|counter|station|venue/.test(norm(c.name))) || open.find(c => c.role === 'section' && !busy.has(c.i)) || role('door') || (grid ? free.find(c => c.i < across[0].i) : bare ? free[0] : null)); if (!grid && pick.item == null && !items.length && !bare) { const f = free.filter(c => c.i !== sc); if (sc < 0 && f.length > 1 && (dc >= 0 || mc >= 0)) grid = 'stations'; }
        let ic = grid ? [] : pick.item != null ? [pick.item] : items.length ? items.map(c => c.i) : free.filter(c => c.i !== sc).slice(0, 1).map(c => c.i); if (items.length > 1 && pick.item == null) { const exact = items.filter(c => !/\d$/.test(norm(c.name))); if (exact.length) ic = [(exact.find(c => /item|dish|recipe|food/.test(norm(c.name))) || exact[0]).i]; }
        const servedCols = open.filter(c => c.role === 'served' || (c.role === 'count' && c.p.num > 0.5)), rank = c => ['served', 'sold', 'consumed', 'actual', 'portion', 'count', 'qty', 'quantity', 'produced', 'prepared'].findIndex(w => norm(c.name).includes(w)), vc = grid ? -1 : choose('served', servedCols.filter(c => c.p.num > 0.5 && !/planned|forecast/.test(norm(c.name))).sort((a, b) => (rank(a) + 100) % 100 - (rank(b) + 100) % 100)[0]), pc = grid ? -1 : (role('pop') || (bare && open.find(c => c.p.num > 0.5 && c.i !== dc)) || { i: -1 }).i, given = [dc, mc, sc, vc, ...ic];
        for (const k of ['tags', 'allergens', 'ingredients']) { const b = boxes[k], both = [...b.auto, ...b.marks].map(c => c.name); boxes[k] = [[-1, 'None'], ...(both.length > 1 || b.marks.length ? [['auto', both.length > 3 ? both.slice(0, 3).join(', ') + ` and ${both.length - 3} more` : both.join(', ')]] : []), ...open.filter(c => wordy(c) && !given.includes(c.i) && !across.includes(c) && !b.marks.includes(c)).map(c => [c.i, c.name])]; b.list = boxes[k]; now[k] = b.now; }
        const V = grid === 'days' ? across.map(c => ({ i: c.i, a: D.heads[c.i], st: squash(c.heads.find(t => !headOf(t, D.ctx)) || '') })) : grid ? free.map(c => ({ i: c.i, a: null, st: squash(c.name) })) : ic.map(i => ({ i, a: null, st: '' })); if (!V.length) return fail('No column with menu items was found. Pick it below, or use columns for the station and the item.');

        // several items in one cell?
        const inside = []; for (let r = T.body; r < T.rows.length && inside.length < 400; r++) for (const v of V) { const c = T.rows[r][v.i]; if (c) inside.push(c.replace(/\([^)]*\)/g, '')); } const share = re => inside.filter(c => re.test(c)).length / Math.max(1, inside.length);
        const split = pick.split || (share(/\n/) > 0.02 ? 'lines' : share(/[;\u2022|]/) > 0.1 ? 'marks' : grid && share(/,/) > 0.4 ? 'commas' : 'none'), cut = c => (split === 'lines' ? c.split(/\n|\u2022|;/) : split === 'marks' ? c.split(/[;\u2022|\n]/) : split === 'commas' ? c.split(/[,\n;](?![^(]*\))/) : [c.replace(/\n/g, ' ')]);
        const mealName = v => { v = squash(v); const m = mealOf(v); return m || (v && v.length <= 30 && number(v) == null ? v[0].toUpperCase() + v.slice(1) : ''); }, readD = dc >= 0 ? reader(C[dc], D.ctx) : null, codes = { V: pick.V || 'vegetarian', VG: pick.VG || 'vegan' }, seen = { V: false, VG: false }, skip = { totals: 0, unread: 0, lines: [] }, out = []; let sd = null, sw = -1, sMeal = '', sSt = '', heading = ''; const headRow = T.main >= 0 ? T.rows[T.main].join('\u0001') : null, GENERIC = /^(entrees?|sides?|starch|vegetables?|veg|soups?|desserts?|options?|choices?|items?|mains?|protein|special|feature)( \d+)?$/i;
        for (let r = T.body; r < T.rows.length; r++) {
            if ((r & 511) === 0) yield r / T.rows.length; const row = T.rows[r], uniq = [...new Set(row.filter(Boolean))]; if (!uniq.length || (headRow && row.join('\u0001') === headRow)) continue; if (row.total || uniq.some(c => TOTAL.test(norm(c)) && c.length < 30)) { skip.totals++; continue; }
            if (uniq.length === 1 && T.width > 1) { const a = headOf(uniq[0], D.ctx); if (a && a.t == null && !a.total) { if (a.d != null) sd = a.d; if (a.w >= 0) sw = a.w; if (a.meal) { sMeal = a.meal; sSt = heading = ''; } continue; } const at = row.findIndex(Boolean); if (!V.some(v => v.i === at) || row.filter(Boolean).length > 1 || (!grid && sc < 0)) { if (uniq[0].length < 60 && (sc < 0 || at === sc || at === 0)) { heading = sSt = squash(uniq[0]); } continue; } }
            if (readD) { const q = readD(row[dc] || ''); if (q.d != null || q.w >= 0) { if (q.d !== sd || q.w !== sw) sSt = heading; sd = q.d; sw = q.w; } } const mv = mc >= 0 ? mealName(row[mc] || '') : ''; if (mv) { if (mv !== sMeal) sSt = heading; sMeal = mv; } if (sc >= 0 && row[sc]) sSt = heading && GENERIC.test(row[sc]) ? heading : squash(row[sc]).slice(0, 80); let any = false;
            for (const v of V) {
                const c = row[v.i]; if (!c) continue; any = true; for (let name of cut(c)) {
                    name = squash(name).replace(/^[\u2022*\u00b7-]+\s*|^\d+[.)]\s+/g, '').replace(/\(?\b\d+ ?(k?cals?|calories)\b\.?\)?/i, '').trim(); if (!name || SKIP_ITEM.test(name)) continue; const own = []; name = name.replace(/\s*[([{]([^)\]}]*)[)\]}]/g, (m, t) => { if (/^\s*((v|vg|vgn|ve|gf|ag|h|n|df|vegan|vegetarian|halal|gluten[- ]free|avoiding gluten|dairy[- ]free|contains [^)]*)[\s,;/&+|]*)+$/i.test(t)) { own.push(t); return ''; } return m; }).replace(/(?:[\s,;/-]+(V|VG|VGN|GF|VE))+$/, m => { own.push(m); return ''; }).trim(); if (!name) continue;
                    const get = k => (X[k] || []).map(i => row[i] && FREE_FROM.test(norm(C[i].name)) ? partsOf(row[i]).filter(w => !EMPTY.test(w)).map(w => /\bfree$/.test(w) ? w : w + ' free').join(', ') : row[i]).filter(Boolean).join(', '), tags = [get('tags'), ...own].filter(Boolean).join(', '); for (const w of ['V', 'VG']) if (new RegExp(`(^|[^A-Za-z])${w}([^A-Za-z]|$)`).test(tags)) seen[w] = true;
                    const flags = {}; for (const k of ['vegan', 'vegetarian', 'gf', 'hasgluten', 'halal']) if (F[k]) flags[k] = F[k].map(i => row[i]).find(Boolean) || null; const warned = (F.warns || []).filter(i => row[i] && !isNo(row[i])).map(i => norm(C[i].name).replace(/^contains /, '')); const a = v.a, d = a && a.d != null ? a.d : a && a.w >= 0 ? null : sd, w = a && a.w >= 0 ? a.w : sw, st = (v.st && sSt && v.st !== sSt ? (grid === 'days' ? sSt : v.st) : v.st || sSt);
                    out.push({ d, w, meal: (a && a.meal) || sMeal || T.hint.meal || '', station: st, name: name.slice(0, 80), ...dietOf({ name, tags: tags.replace(/(^|[^A-Za-z])H([^A-Za-z]|$)/, '$1halal$2'), allergens: [get('allergens'), ...warned].filter(Boolean).join(', '), ingredients: get('ingredients'), flags }, codes), served: vc >= 0 ? number(row[vc] || '') : null, pop: pc >= 0 ? popWord(row[pc]) : null });
                }
            } if (!any) { skip.unread++; if (skip.lines.length < 3) skip.lines.push(row.line); }
        } if (!out.length) return fail('No menu items were found. Check the columns below.');
        let undated = '', asked = null; const base = pick.day ? dayOf(pick.day) : pick.day === '' ? null : T.hint.d; for (const o of out) { if (o.d != null) o.day = isoDay(o.d); else if (o.w >= 0) { undated = 'week'; o.day = base != null ? isoDay(base + ((o.w - dow(base)) % 7 + 7) % 7) : 'dow:' + o.w; if (base != null) asked = base; } else { undated = undated || 'day'; o.day = base != null ? isoDay(base) : 'any'; if (base != null) asked = base; } delete o.d; delete o.w; }
        const top = Math.max(0, ...out.map(o => o.pop || 0)); if (top > 5) for (const o of out) if (o.pop != null) o.pop = Math.max(1, Math.round(o.pop / top * 5)); // a 0-100 or 1-10 scale
        return { kind: 'menu', shape: grid ? 'grid' : 'list', items: out, days: new Set(out.map(o => o.day)), meals: [...new Set(out.map(o => o.meal))], stations: [...new Set(out.map(o => o.station))], skip, order: D.ctx.order, unsure: D.unsure, seen: D.seen, undated, asked: asked == null ? '' : isoDay(asked), codes: seen, V: codes.V, VG: codes.VG, split, private: T.private, hidden: T.hidden, sample: T.hint.sample, unused: open.filter(c => any(c) && ![...given, pc, ...V.map(v => v.i), ...Object.values(X).flat(), ...Object.values(F).flat()].includes(c.i)).map(c => c.name.slice(0, 40)), cols: { ...opts(), ...boxes, across: across.length > 1 }, used: { date: dc, meal: mc, station: sc, item: grid ? 'grid' : ic[0], served: vc, ...now } };
    }
    const popWord = v => { v = squash(v); if (!v) return null; if (/^(very )?(high|popular)/i.test(v)) return 5; if (/^(med|average|normal)/i.test(v)) return 3; if (/^low|^unpopular/i.test(v)) return 1; const n = number(v.replace(/%$/, '')); return n == null || n < 0 ? null : n; };
    const analyse = (T, pick, env) => { if (!T.ready) prepare(T, env); return (pick && pick.kind || T.kind) === 'menu' ? menu(T, pick, env) : attendance(T, pick, env); };
    const read = (T, pick, env) => finish(analyse(T, pick, env));

    // Which counter is this station? -> {ids, ask, like}. ids is only filled when the names really agree. A station that
    // is only similar is never chosen: ask is true and like holds the ones to offer. names: every station in the file,
    // so that "Grill" is not confused with a "Grilled" that is in the file too.
    function askStation(name, stations, names) {
        const stem = w => w.replace(/(ed|ing|es|s)$/, ''), words = t => norm(t).replace(/\b(station|counter|the|bar|line|and|section|concept|area)\b/g, ' ').split(/\s+/).filter(Boolean).map(stem), bare = t => t.replace(/\(.*?\)/g, ' '), inner = t => (t.match(/\((.*?)\)/) || [])[1] || '', full = t => norm(t).replace(/^the /, ''), root = t => norm(t).replace(/\b(north|south|east|west|left|right|\d+|(first|second|third|main|lower|upper) floor)\b/g, ' ').replace(/\s+/g, ' ').trim(), none = { ids: [], ask: true, like: [] };
        const a = words(name || ''), key = a.join(' ') || stem(full(name || '')); if (!key) return none; const said = new Set((names || []).filter(n => full(n) !== full(name)).map(full)), open = stations.filter(s => !said.has(full(s.name))), keyOf = t => words(t).join(' ') || stem(full(t));
        const syn = { beverag: 'drink', bev: 'drink', wok: 'stirfry', stir: 'stirfry', fry: 'stirfry', deli: 'craft', sandwich: 'craft', soup: 'simmer', pizza: 'hearth', oven: 'hearth', allergen: 'truebalance', simpl: 'truebalance', true: 'truebalance', balance: 'truebalance', italian: 'pasta', rotisserie: 'carv' }, map = L => new Set(L.map(w => syn[w] || w)), A = map(a);
        const near = open.map(s => { const B = map(words(bare(s.name))), E = map(words(s.name)); let hit = 0; for (const w of A) if (B.has(w)) hit += 1; else if (E.has(w)) hit += 0.6; return { s, v: hit / Math.max(A.size, 1) }; }).filter(e => e.v >= 0.5).sort((x, y) => y.v - x.v).map(e => e.s), typo = csv().match(name, open); if (typo && !near.includes(typo)) near.push(typo);
        const same = L => new Set(L.map(s => root(s.name))).size === 1, sure = L => ({ ids: L.map(s => s.id), ask: false, like: near.filter(s => !L.includes(s)) }), ask = L => ({ ids: [], ask: true, like: [...new Set([...L, ...near])] });
        for (const L of [stations.filter(s => full(s.name) === full(name)), open.filter(s => keyOf(bare(s.name)) === key), open.filter(s => keyOf(root(bare(s.name))) === key), open.filter(s => inner(s.name) && keyOf(inner(s.name)) === key)]) if (L.length) return same(L) ? sure(L) : ask(L);
        return ask([]);
    }
    const matchStation = (name, stations, names) => askStation(name, stations, names).ids;

    // =================================================================
    // The library: what has been imported, kept in the browser
    // =================================================================
    const pack = b => { let a = 0, z = SLOTS; while (a < z && !b[a]) a++; while (z > a && !b[z - 1]) z--; return a.toString(36) + ':' + Array.from(b.subarray ? b.subarray(a, z) : b.slice(a, z), v => { v = Math.round(v); return v ? v.toString(36) : ''; }).join(); };
    const unpack = s => { const b = new Float64Array(SLOTS), [a, l] = String(s).split(':'), at = parseInt(a, 36) || 0; if (l) l.split(',').forEach((v, i) => { if (v && at + i < SLOTS) { const n = parseInt(v, 36); if (n > 0) b[at + i] = Math.min(n, 1e5); } }); return b; };
    const plain = () => Object.create(null), sum = b => { let s = 0; for (let i = 0; i < b.length; i++) s += b[i]; return s; }, goodDay = k => k === 'any' || /^dow:[0-6]$/.test(k) || dayOf(k) != null;
    const SLASH = '\u001f', itemKey = o => [o.name, o.veg || '', o.gf == null ? '' : +o.gf, o.halal == null ? '' : +o.halal, o.clash ? 1 : ''].join(SLASH), itemOf = k => { const p = k.split(SLASH); return { name: p[0], veg: p[1] || null, gf: p[2] === '' ? null : p[2] === '1', halal: p[3] === '' ? null : p[3] === '1', clash: p[4] === '1' }; };
    const doorTotals = d => Object.fromEntries(Object.entries(d.doors).map(([k, b]) => [k, sum(b)])), dayTotal = d => Object.values(d.doors).reduce((a, b) => a + sum(b), 0) || Object.values(d.totals).reduce((a, t) => a + Object.values(t).reduce((x, y) => x + y, 0), 0);
    const all = d => { const b = new Float64Array(SLOTS); for (const o of Object.values(d.doors)) for (let i = 0; i < SLOTS; i++) b[i] += o[i]; return b; }, range = b => { let a = 0, z = SLOTS; while (a < z && !b[a]) a++; while (z > a && !b[z - 1]) z--; return [a, z]; };
    const copyDay = d => ({ step: d.step, doors: Object.assign(plain(), Object.fromEntries(Object.entries(d.doors).map(([k, b]) => [k, b.slice()]))), meals: { ...d.meals }, totals: JSON.parse(JSON.stringify(d.totals)), ...(d.sample ? { sample: true } : {}) });
    // How a newly read day relates to one that is already there: 'apart', 'same' or 'differ'.
    function compare(e, n) {
        const t = JSON.stringify(e.totals) === JSON.stringify(n.totals); if (!Object.keys(e.doors).length || !Object.keys(n.doors).length) return Object.keys(e.totals).length && Object.keys(n.totals).length ? (t ? 'same' : Object.keys(n.totals).some(m => e.totals[m]) ? 'differ' : 'apart') : 'apart';
        const wide = Math.max(1, Math.round(Math.max(e.step, n.step) / SLOT)), group = b => { if (e.step === n.step || wide < 2) return b; const o = new Float64Array(SLOTS); for (let i = 0; i < SLOTS; i++) o[i - i % wide] += b[i]; return o; }; // swipes and a report of the same swipes every 15 minutes are the same numbers
        const rel = (x, y) => { x = group(x); y = group(y); const [a, b] = range(x), [c, d] = range(y), lo = Math.max(a, c), hi = Math.min(b, d); if (lo >= hi) return 'apart'; let both = 0, off = 0; for (let i = lo; i < hi; i++) { if (x[i] || y[i]) both++; if (Math.abs(x[i] - y[i]) > 0.5) off++; } if (off <= 1 && both - off >= Math.min(6, both) - (off ? 1 : 0) && (both > 2 || (b - a <= hi - lo || d - c <= hi - lo)) && (!off || both > 12)) return 'same'; return hi - lo <= 1 && b - a > 6 && d - c > 6 ? 'apart' : 'differ'; };
        const E = Object.keys(e.doors), N = Object.keys(n.doors), shared = N.filter(k => e.doors[k]); if (shared.length) { const r = shared.map(k => rel(e.doors[k], n.doors[k])); return r.includes('differ') ? 'differ' : r.includes('same') ? 'same' : 'apart'; }
        const r = rel(all(e), all(n)); return r === 'differ' && !E.includes('') && !N.includes('') ? 'doors' : r; // other doors of the same day: they add up
    }
    function mergeDay(e, n, how) { // how: 'add', 'same' or 'replace'
        const o = copyDay(e); o.step = Math.max(e.step || 0, n.step || 0); if (n.sample && !e.sample) delete o.sample;
        if (how === 'same') { if (!Object.keys(n.doors).some(k => o.doors[k])) return Object.keys(n.doors).length > Object.keys(o.doors).length ? copyDay(n) : o; for (const k in n.doors) { const b = o.doors[k]; if (!b) o.doors[k] = n.doors[k].slice(); else if (e.step !== n.step) { const fine = e.step < n.step ? b : n.doors[k], rough = fine === b ? n.doors[k] : b, [p, q] = range(fine), g = Math.max(e.step, n.step) / SLOT; o.doors[k] = Float64Array.from(rough, (v, i) => i >= p - p % g && i < Math.max(q, Math.ceil(q / g) * g) ? fine[i] : v); } else for (let i = 0; i < SLOTS; i++) b[i] = Math.max(b[i], n.doors[k][i]); } Object.assign(o.totals, JSON.parse(JSON.stringify(n.totals))); }
        else { if (how === 'replace') { const [a, z] = range(all(n)); for (const k in o.doors) { o.doors[k].fill(0, a, z); if (!sum(o.doors[k])) delete o.doors[k]; } }
            for (const k in n.doors) { const b = o.doors[k]; if (!b) o.doors[k] = n.doors[k].slice(); else for (let i = 0; i < SLOTS; i++) b[i] += n.doors[k][i]; } for (const m in n.totals) { if (how === 'replace' || !o.totals[m]) o.totals[m] = { ...n.totals[m] }; else for (const k in n.totals[m]) o.totals[m][k] = (o.totals[m][k] || 0) + n.totals[m][k]; } }
        for (const m in n.meals) o.meals[m] = o.meals[m] && how !== 'replace' ? [Math.min(o.meals[m][0], n.meals[m][0]), Math.max(o.meals[m][1], n.meals[m][1])] : n.meals[m].slice(); return o;
    }
    // Several files picked together. -> {days, notes, clash: days where two files give different numbers}
    function together(list, how) {
        const days = new Map(), notes = []; let clash = 0; const same = new Set(), withDay = L => { const m = new Map(); for (const q of L) for (const k of q.res.days.keys()) m.set(k, [...(m.get(k) || []), q]); return m; };
        const rename = new Set(); for (const [k, L] of withDay(list)) for (let i = 1; i < L.length; i++) for (let j = 0; j < i; j++) if (!L[i].res.hasDoor && !L[j].res.hasDoor && compare(L[j].res.days.get(k), L[i].res.days.get(k)) === 'differ') { rename.add(L[i]); rename.add(L[j]); } // one file per door, most likely
        for (const q of list) for (const [k, d0] of q.res.days) { let d = d0; if (rename.has(q) && how !== 'replace') { d = copyDay(d0); if (d.doors['']) { d.doors[q.name] = d.doors['']; delete d.doors['']; } } const e = days.get(k); if (!e) { days.set(k, copyDay(d)); continue; } const c = compare(e, d); if (c === 'same') same.add(q.name); if (c === 'differ' || rename.has(q)) clash++; days.set(k, mergeDay(e, d, c === 'same' ? 'same' : c === 'differ' && how === 'replace' ? 'replace' : 'add')); }
        return { days, same: [...same], renamed: [...rename].map(q => q.name), clash, notes };
    }

    class Library {
        constructor(store) { this.store = store; this.clear(); this.trouble = ''; }
        clear() { this.days = new Map(); this.menus = new Map(); this.doors = plain(); this.stations = plain(); this.fixes = plain(); }
        get empty() { return !this.days.size && !this.menus.size; }
        toJSON() { // short keys: a year of days has to fit in the browser's small store
            const items = [], at = new Map(), days = {}, menus = {}; for (const [k, d] of this.days) days[k] = { s: d.step, d: Object.fromEntries(Object.entries(d.doors).map(([o, b]) => [o, pack(b)])), ...(Object.keys(d.meals).length ? { m: d.meals } : {}), ...(Object.keys(d.totals).length ? { t: d.totals } : {}), ...(d.sample ? { x: 1 } : {}) };
            for (const [k, M] of this.menus) { const o = menus[k] = { x: M.sample ? 1 : 0, m: {} }; for (const m in M.meals) { o.m[m] = {}; for (const s in M.meals[m]) o.m[m][s] = M.meals[m][s].map(i => { const key = itemKey(i); let n = at.get(key); if (n == null) { at.set(key, n = items.length); items.push(key); } return i.served != null ? [n, i.served] : i.pop != null ? [n, null, i.pop] : [n]; }); } }
            return { v: 1, days, items, menus, doors: this.doors, stations: this.stations, fixes: this.fixes };
        }
        fromJSON(o) { // anything odd in the store is left out rather than trusted
            this.clear(); if (!o || typeof o !== 'object' || o.v !== 1) return this; const O = v => v && typeof v === 'object' && !Array.isArray(v) ? v : {}, num = v => typeof v === 'number' && isFinite(v) && v >= 0;
            for (const [k, d] of Object.entries(O(o.days))) if (goodDay(k)) { const day = { step: num(d.s) ? d.s : 0, doors: plain(), meals: {}, totals: {} }; for (const [n, s] of Object.entries(O(d.d))) if (typeof s === 'string') day.doors[n] = unpack(s); for (const [m, w] of Object.entries(O(d.m))) if (Array.isArray(w) && num(w[0]) && num(w[1])) day.meals[m] = [w[0], w[1]]; for (const [m, t] of Object.entries(O(d.t))) { const q = {}; for (const n in O(t)) if (num(t[n])) q[n] = t[n]; day.totals[m] = q; } if (d.x) day.sample = true; this.days.set(k, day); }
            const items = Array.isArray(o.items) ? o.items.map(s => itemOf(String(s))) : []; for (const [k, M] of Object.entries(O(o.menus))) if (goodDay(k)) { const e = { meals: plain() }; if (M.x) e.sample = true; for (const [m, S] of Object.entries(O(M.m))) { e.meals[m] = plain(); for (const [s, L] of Object.entries(O(S))) if (Array.isArray(L)) e.meals[m][s] = L.filter(q => Array.isArray(q) && items[q[0]]).map(q => ({ ...items[q[0]], served: num(q[1]) ? q[1] : null, pop: num(q[2]) ? q[2] : null })); } this.menus.set(k, e); }
            for (const [k, v] of Object.entries(O(o.doors))) if (v === 0 || typeof v === 'string') this.doors[k] = v; for (const [k, v] of Object.entries(O(o.stations))) if (Array.isArray(v)) this.stations[k] = v.filter(x => typeof x === 'string'); for (const [k, v] of Object.entries(O(o.fixes))) if (v && ['vegan', 'vegetarian', 'meat'].includes(v.veg)) this.fixes[k] = { veg: v.veg, gf: !!v.gf, halal: !!v.halal }; return this;
        }
        load() { try { this.fromJSON(JSON.parse(this.store.getItem(Library.KEY) || 'null')); } catch (e) { this.clear(); } return this; }
        save() { // -> true, or false with this.trouble set. What was read stays usable for this visit either way.
            this.trouble = ''; try { if (this.empty && !Object.keys(this.doors).length && !Object.keys(this.stations).length && !Object.keys(this.fixes).length) { this.store.removeItem(Library.KEY); return true; } const t = JSON.stringify(this.toJSON()); if (t.length > 2.2e6) throw Object.assign(new Error('big'), { name: 'QuotaExceededError' }); this.store.setItem(Library.KEY, t); return true; }
            catch (e) { this.trouble = /quota/i.test(e && e.name || '') ? 'The browser has no room to keep all of this. You can use it now, but it will be gone when you close the page. Remove some days, or download the data to keep it.' : 'This browser does not let the page keep your data. You can use it now, but it will be gone when you close the page.'; return false; }
        }
        // days: Map from together(). how: 'replace' | 'add' for days that are already saved with other numbers
        plan(days) { const o = { fresh: 0, same: 0, differ: 0, more: 0, old: 0, now: 0, sum: 0, usual: 'replace' }; for (const [k, d] of days) { const e = this.days.get(k); if (!e || (e.sample && !d.sample)) { o.fresh++; continue; } const c = compare(e, d); if (c === 'same') o.same++; else if (c === 'apart') o.more++; else { o.differ++; if (c === 'doors') o.usual = 'add'; o.old += dayTotal(e); o.now += dayTotal(mergeDay(e, d, 'replace')); o.sum += dayTotal(mergeDay(e, d, 'add')); } } return o; }
        dropSamples() { let n = 0; for (const M of [this.days, this.menus]) for (const [k, d] of M) if (d.sample) { M.delete(k); n++; } return n; }
        addDays(days, how) { let gone = 0; if ([...days.values()].some(d => !d.sample)) gone = this.dropSamples(); for (const [k, d] of days) { const e = this.days.get(k); if (!e) { this.days.set(k, copyDay(d)); continue; } const c = compare(e, d); this.days.set(k, mergeDay(e, d, c === 'same' ? 'same' : c === 'apart' ? 'add' : how || 'replace')); } return gone; }
        addMenus(items, sample) { // a station's menu for a day and meal is replaced, so the same file twice changes nothing
            let gone = 0; if (!sample) gone = this.dropSamples(); const groups = new Map(); for (const i of items) { const g = [i.day, i.meal, i.station].join(SLASH); let L = groups.get(g); if (!L) groups.set(g, L = new Map()); const e = L.get(norm(i.name)); if (e) { if (i.served) e.served = (e.served || 0) + (e.served === i.served && e.dup !== false ? 0 : i.served); } else L.set(norm(i.name), { name: i.name, veg: i.veg, gf: i.gf, halal: i.halal, clash: i.clash, served: i.served, pop: i.pop }); }
            for (const [g, L] of groups) { const [day, meal, st] = g.split(SLASH); let e = this.menus.get(day); if (!e) this.menus.set(day, e = { meals: plain() }); if (sample) e.sample = true; (e.meals[meal] = e.meals[meal] || plain())[st] = [...L.values()]; } return gone;
        }
        remove(k) { this.days.delete(k); this.menus.delete(k); }
        // ---------- questions about what is saved ----------
        dates() { return [...this.days.keys()].filter(k => !this.tail(k)).sort((a, b) => (a < b ? 1 : a > b ? -1 : 0)); }
        tail(k) { const d = this.days.get(k); return Object.keys(d.doors).length > 0 && !Object.keys(d.totals).length && range(all(d))[0] >= 240; } // only the hours after midnight, spilled over from the first day of a file
        doorNames() { return [...new Set([...this.days.values()].flatMap(d => [...Object.keys(d.doors), ...Object.values(d.totals).flatMap(t => Object.keys(t))]))].filter(Boolean).sort(); }
        stationNames() { return [...new Set([...this.menus.values()].flatMap(m => Object.values(m.meals).flatMap(s => Object.keys(s))))]; }
        // door -> entrance id, 0 = leave these students out, '' = count them but not at a known door
        doorTo(name, entrances) { const v = this.doors[norm(name)]; if (v === 0) return 0; if (v && entrances.some(e => e.id === v)) return v; if (v === '') return ''; const m = name && csv().match(name, entrances); if (m) return m.id; if (entrances.length === 1) return entrances[0].id;
            const words = t => norm(t).split(' ').filter(w => !/^(\d+|the|door|doors|entrance|entry|reader|register|reg|terminal|gate|kiosk|side|main)$/.test(w)), a = new Set(words(name || '')), hit = entrances.filter(e => { const b = words(e.name); return b.length && b.every(w => a.has(w)); }); return hit.length === 1 ? hit[0].id : ''; }
        stationAsk(name, stations, more) { const v = this.stations[norm(name)]; if (v) { const ids = v.filter(id => stations.some(s => s.id === id)); if (ids.length || !v.length) return { ids, ask: false, like: [], told: true }; } return askStation(name, stations, [...this.stationNames(), ...(more || [])]); }
        stationTo(name, stations, more) { return this.stationAsk(name, stations, more).ids; }
        diet(i) { // -> {name, veg, gf, halal, guess: true when the file did not say}
            const f = this.fixes[norm(i.name)]; if (f) return { name: i.name, ...f, guess: false, fixed: true, unsaid: false }; return { name: i.name, veg: i.veg || guessVeg(i.name), gf: i.gf === true, halal: i.halal === true, guess: !i.veg || !!i.clash, clash: !!i.clash, unsaid: i.gf == null || i.halal == null };
        }
    }
    Library.KEY = 'diningSim.data';

    // =================================================================
    // Using a day
    // =================================================================
    const USUAL = [['Breakfast', 240, 630], ['Lunch', 630, 960], ['Dinner', 960, 1260], ['Late night', 1260, 1680]], ORDER = ['Breakfast', 'Brunch', 'Lunch', 'Dinner', 'Late night'], byMeal = (a, b) => (ORDER.indexOf(a) + 99) % 99 - (ORDER.indexOf(b) + 99) % 99;
    // Meals are not in the file: cut the day at its quietest moments near the usual times.
    function usualMeals(days) {
        const b = new Float64Array(SLOTS); for (const d of days) { const a = all(d); for (let i = 0; i < SLOTS; i++) b[i] += a[i]; } const total = sum(b), cut = (lo, hi, at) => { let best = slot(at), low = Infinity; for (let i = slot(lo); i <= slot(hi); i += 1) { let v = 0; for (let j = i - 3; j < i + 3; j++) v += b[j] || 0; const c = v + Math.abs(i - slot(at)) * total * 1e-5; if (c < low) { low = c; best = i; } } return best; };
        const c1 = cut(570, 675, 630), c2 = cut(870, 1020, 960), c3 = cut(1215, 1320, 1260), o = {}; [['Breakfast', 0, c1], ['Lunch', c1, c2], ['Dinner', c2, c3], ['Late night', c3, SLOTS]].forEach(([m, a, z]) => { let n = 0; for (let i = a; i < z; i++) n += b[i]; if (n > total * 0.01) o[m] = [a, z]; }); return o;
    }
    const inSet = (k, set) => { if (set === 'all') return true; const w = k.startsWith('dow:') ? +k.slice(4) : k === 'any' ? -1 : dow(dayOf(k)); return set === 'week' ? w > 0 && w < 6 : set === 'weekend' ? w === 0 || w === 6 : w === +set; };
    // when: a day key, 'avg:all' | 'avg:week' | 'avg:weekend' | 'avg:0'..'avg:6', or 'busy'
    const daysFor = (lib, when) => { const L = lib.dates(); return when.startsWith('avg:') ? L.filter(k => inSet(k, when.slice(4))) : when === 'busy' ? L : lib.days.has(when) ? [when] : []; };
    function mealsFor(lib, when) { // what can be picked for those days
        const keys = daysFor(lib, when), own = new Set(keys.flatMap(k => [...Object.keys(lib.days.get(k).meals), ...Object.keys(lib.days.get(k).totals)])); if (!own.size || keys.some(k => { const d = lib.days.get(k); return !Object.keys(d.meals).length && !Object.keys(d.totals).length; })) for (const m of Object.keys(usualMeals(keys.map(k => lib.days.get(k))))) own.add(m); if (!when.startsWith('avg:') && when !== 'busy') for (const m of Object.keys((lib.menus.get(when) || { meals: {} }).meals)) if (m && !keys.length) own.add(m);
        own.delete('All day'); return [...[...own].sort(byMeal), ...(keys.length ? ['All day'] : [])];
    }
    // The numbers for a day (or an average) and a meal. from/to (minutes) override the meal's hours.
    function view(lib, q, entrances) {
        let keys = daysFor(lib, q.when); const days = keys.map(k => lib.days.get(k)), fall = usualMeals(days), one = k => {
            const d = lib.days.get(k), out = { doors: plain(), total: 0, flat: false, k }, w = q.from != null ? [slot(q.from), Math.ceil((q.to - DAWN) / SLOT)] : q.meal === 'All day' ? [0, SLOTS] : d.meals[q.meal] || (Object.keys(d.meals).length ? null : fall[q.meal]);
            for (const [n, b] of Object.entries(d.doors)) { const to = lib.doorTo(n, entrances); if (to === 0 || !w) continue; const c = new Float64Array(SLOTS); for (let i = Math.max(0, w[0]); i < w[1] && i < SLOTS; i++) { c[i] = b[i]; out.total += b[i]; } out.doors[n] = c; }
            if (!Object.keys(d.doors).length) { const T = q.meal === 'All day' ? Object.values(d.totals) : d.totals[q.meal] ? [d.totals[q.meal]] : []; out.flat = T.length > 0; out.sums = plain(); for (const t of T) for (const n in t) if (lib.doorTo(n, entrances) !== 0) { out.sums[n] = (out.sums[n] || 0) + t[n]; out.total += t[n]; } } return out;
        }; let L = keys.map(one).filter(d => d.total > 0); if (q.when === 'busy' && L.length) L = [L.reduce((a, b) => b.total > a.total ? b : a)]; if (L.some(d => !d.flat)) L = L.filter(d => !d.flat); // days with only a total say nothing about when
        const n = Math.max(1, L.length), bins = new Float64Array(SLOTS), doors = plain(); let total = 0; for (const d of L) { total += d.total / n; for (const o in d.doors) { let s = 0; for (let i = 0; i < SLOTS; i++) { bins[i] += d.doors[o][i] / n; s += d.doors[o][i]; } if (s) doors[o] = (doors[o] || 0) + s / n; } for (const o in d.sums || {}) doors[o] = (doors[o] || 0) + d.sums[o] / n; }
        const step = Math.max(0, ...L.map(d => lib.days.get(d.k).step || 0)); return { days: L.map(d => d.k), bins, doors, total, flat: L.length > 0 && L[0].flat, step, low: Math.min(...L.map(d => d.total)), high: Math.max(...L.map(d => d.total)) };
    }
    // The current settings as 5-minute numbers, on the same 4 AM to 4 AM day.
    function current(S) { const b = new Float64Array(SLOTS), [h, m] = String(S.openTime).split(':').map(Number); let o = h * 60 + m; if (o < DAWN) o += 1440; for (let i = 0; i < Math.ceil(S.durationMin / S.binMin); i++) { const w = Math.min(S.durationMin, (i + 1) * S.binMin) - i * S.binMin, n = (S.arrivalRates[i] || 0) * w, a = o + i * S.binMin; for (let t = 0; t < w; t++) { const k = Math.floor((a + t - DAWN) / SLOT); if (k >= 0 && k < SLOTS) b[k] += n / w; } } return b; }
    // -> settings to use. Total-only days keep the shape of the current day.
    function arrivals(v, S) {
        if (!(v.total > 0)) return null; if (v.flat) { const t = sum(current(S)); if (!(t > 0)) return { openTime: S.openTime, durationMin: S.durationMin, binMin: S.binMin, arrivalRates: Array.from({ length: Math.ceil(S.durationMin / S.binMin) }, () => Math.min(200, v.total / S.durationMin)), out: 0, capped: false }; return { openTime: S.openTime, durationMin: S.durationMin, binMin: S.binMin, arrivalRates: S.arrivalRates.map(r => Math.min(200, r * v.total / t)), out: 0, capped: false }; }
        const size = v.step > 30 ? 60 : v.step > 20 ? 30 : v.step > 15 ? 20 : 15, b = v.bins.slice(); let [a, z] = range(b), out = 0; // a lone swipe hours before opening would stretch the day: leave it out and say so
        for (;;) { let moved = false; const trim = dir => { let s = 0, gap = 0, i = dir > 0 ? a : z - 1; for (; dir > 0 ? i < z : i >= a; i += dir) { if (b[i]) { if (gap >= 9) { if (s > 0 && s + out <= v.total * 0.01) { out += s; if (dir > 0) a = i; else z = i + 1; moved = true; } return; } s += b[i]; gap = 0; } else gap++; if (s + out > v.total * 0.01) return; } }; trim(1); trim(-1); if (!moved) break; }
        const lo = Math.floor((DAWN + a * SLOT) / size) * size, hi = Math.max(lo + size, Math.ceil((DAWN + z * SLOT) / size) * size), dur = Math.min(1440, hi - lo), n = Math.ceil(dur / size), rates = new Array(n).fill(0); for (let i = a; i < z; i++) { const k = Math.floor((DAWN + i * SLOT - lo) / size); if (k < n) rates[k] += b[i]; }
        rates.forEach((r, i) => { rates[i] = r / size; }); const capped = rates.some(r => r > 200), t = lo % 1440; return { openTime: `${pad(Math.floor(t / 60))}:${pad(t % 60)}`, durationMin: dur, binMin: size, arrivalRates: rates.map(r => Math.min(200, r)), out, capped };
    }
    // Shares per entrance. Only changed when the data covers at least two of them; the rest keep their share.
    function entranceWeights(lib, v, entrances) {
        const by = plain(); let unknown = 0; for (const o in v.doors) { const to = lib.doorTo(o, entrances); if (to) by[to] = (by[to] || 0) + v.doors[o]; else if (to === '') unknown += v.doors[o]; } const ids = Object.keys(by), known = ids.reduce((a, k) => a + by[k], 0); if (ids.length < 2 || !known) return { weights: null, by, unknown, kept: [] };
        const old = entrances.reduce((a, e) => a + (e.weight || 0), 0) || 1, rest = entrances.filter(e => !by[e.id]), kept = rest.reduce((a, e) => a + (e.weight || 0), 0) / old, W = {}; for (const e of entrances) W[e.id] = by[e.id] ? Math.max(0.1, Math.round(by[e.id] / known * (1 - kept) * 1000) / 10) : Math.round((e.weight || 0) / old * 1000) / 10; return { weights: W, by, unknown, kept: rest.filter(e => e.weight > 0).map(e => e.name) };
    }
    // The menu that goes with a day and meal. -> {day, meal, stations: {name in file: items}} or null
    function menuDays(lib, meal) { const out = []; for (const [k, M] of lib.menus) for (const m of Object.keys(M.meals)) if (!meal || meal === 'All day' || !m || m === meal || (meal === 'Lunch' && m === 'Brunch') || (meal === 'Brunch' && m === 'Lunch')) out.push({ day: k, meal: m }); return out.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : byMeal(a.meal, b.meal))); }
    function menuFor(lib, when, meal, days) { const L = menuDays(lib, meal), k = (days || [])[0] || when, exact = L.filter(e => e.day === (when.startsWith('avg:') ? '' : k)), pickMeal = E => E.find(e => e.meal === meal) || E.find(e => e.meal === 'Lunch') || E[0]; if (exact.length) return pickMeal(exact); const w = when.startsWith('avg:') ? +when.slice(4) : dayOf(k) != null ? dow(dayOf(k)) : k.startsWith('dow:') ? +k.slice(4) : NaN; const same = L.filter(e => e.day === 'dow:' + w); if (same.length) return pickMeal(same); const loose = L.filter(e => e.day === 'any'); if (loose.length) return pickMeal(loose); if (!when.startsWith('avg:')) return null; const like = isNaN(w) ? L : L.filter(e => dayOf(e.day) != null && dow(dayOf(e.day)) === w); return like.length ? pickMeal(like.filter(e => e.day === like[0].day)) : null; }
    // Real portions become 1 to 5: the best seller at a station is 5 and the rest follow in proportion.
    function popularity(items) { const top = Math.max(0, ...items.map(i => i.served || 0)), known = items.filter(i => i.served != null), mid = known.length ? known.reduce((a, i) => a + i.served, 0) / known.length : 0; return items.map(i => top > 0 ? Math.max(1, Math.min(5, Math.round((i.served != null ? i.served : mid) / top * 5))) : i.pop != null ? Math.max(1, Math.min(5, Math.round(i.pop))) : 3); }
    function menusFor(lib, at, stations) { // -> menus: Map station id -> items ready for the layout. left: stations in the file nobody has placed yet
        const out = new Map(), left = [], hold = [], M = at && lib.menus.get(at.day), S = M && M.meals[at.meal]; if (!S) return { menus: out, left, hold, guesses: [] }; const group = new Map(), guesses = new Map(); for (const [name, items] of Object.entries(S)) { const { ids, ask, like } = lib.stationAsk(name, stations); if (!ids.length) { if (ask) { left.push(name); for (const s of like) hold.push(s.id); } continue; } for (const id of ids) group.set(id, [...(group.get(id) || []), ...items]); for (const i of items) { const d = lib.diet(i); if (d.guess) guesses.set(norm(i.name), d); } }
        for (const [id, items] of group) { const uniq = [...new Map(items.map(i => [norm(i.name), i])).values()], pops = popularity(uniq); if (uniq.length) out.set(id, uniq.map((i, k) => { const d = lib.diet(i); return { name: d.name, veg: d.veg, gf: d.gf, halal: d.halal, pop: pops[k] }; })); } return { menus: out, left, hold, guesses: [...guesses.values()] };
    }
    // Stations and a new set of menus. A station with a menu is open. The others keep their menu, or close if asked;
    // drinks and desserts are often missing from menus, so they never close by themselves.
    function resting(menus, stations, how, hold) { // hold: ids that may still get a menu once the person answers, so they do not close
        const rest = stations.filter(s => !menus.has(s.id)), shut = rest.filter(s => s.closed), closes = how === 'close' ? rest.filter(s => !s.closed && s.kind === 'food' && !(hold || []).includes(s.id)) : [], opens = stations.filter(s => menus.has(s.id) && s.closed); return { gets: stations.filter(s => menus.has(s.id)), keeps: rest.filter(s => !s.closed && !closes.includes(s)), closes, opens, shut, closed: new Map([...closes.map(s => [s.id, true]), ...opens.map(s => [s.id, false])]) };
    }
    // Everything at once onto a layout. plan: {settings, weights, menus, closed}. The caller records one undo step.
    function apply(layout, settings, plan) {
        if (plan.settings) for (const k of ['openTime', 'durationMin', 'binMin', 'arrivalRates']) settings[k] = Array.isArray(plan.settings[k]) ? plan.settings[k].slice() : plan.settings[k];
        for (const f of layout.floors) { if (plan.weights) for (const e of f.entrances) if (plan.weights[e.id] != null) e.weight = plan.weights[e.id]; if (plan.menus) for (const s of f.stations) if (plan.menus.has(s.id)) s.menu = plan.menus.get(s.id).map(m => ({ ...m })); if (plan.closed) for (const s of f.stations) if (plan.closed.has(s.id)) s.closed = plan.closed.get(s.id); }
    }

    // ---------- downloads: both read back in cleanly ----------
    const cell = v => { v = String(v == null ? '' : v); if (/^[=+@]|^-\D/.test(v)) v = "'" + v; return /[",\n;\t]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }, lines = L => L.map(r => r.map(cell).join()).join('\r\n') + '\r\n';
    const dayCell = k => k === 'any' ? '' : k.startsWith('dow:') ? DAYS[+k.slice(4)] : k;
    function exportCounts(lib) { const L = [['Date', 'Start time', 'Door', 'Students']], T = []; for (const k of [...lib.days.keys()].sort()) { const d = lib.days.get(k); for (const [o, b] of Object.entries(d.doors)) b.forEach((n, i) => { if (!n) return; const t = DAWN + i * SLOT, late = t >= 1440; L.push([late && dayOf(k) != null ? isoDay(dayOf(k) + 1) : late && k.startsWith('dow:') ? DAYS[(+k.slice(4) + 1) % 7] : dayCell(k), `${pad(Math.floor(t / 60) % 24)}:${pad(t % 60)}`, o, Math.round(n)]); }); for (const [m, t] of Object.entries(d.totals)) for (const o in t) T.push([dayCell(k), m, o, t[o]]); } return { counts: L.length > 1 ? lines(L) : '', totals: T.length ? lines([['Date', 'Meal', 'Door', 'Students'], ...T]) : '' }; }
    function exportMenus(lib) { const L = [['Date', 'Meal', 'Station', 'Item', 'Vegan', 'Vegetarian', 'Gluten free', 'Halal', 'Portions served', 'Popularity']], yn = v => v == null ? '' : v ? 'Yes' : 'No'; for (const k of [...lib.menus.keys()].sort()) for (const [m, S] of Object.entries(lib.menus.get(k).meals)) for (const [s, I] of Object.entries(S)) for (const i of I) { const f = lib.fixes[norm(i.name)] || i; L.push([dayCell(k), m, s, i.name, f.veg ? yn(f.veg === 'vegan') : '', f.veg ? yn(f.veg !== 'meat') : '', yn(f.gf), yn(f.halal), i.served, i.pop]); } return lines(L); }

    // ---------- samples, with made-up numbers ----------
    const MADE_UP = 'SAMPLE FILE. Every number here is made up.';
    function rng(seed) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }; }
    const curve = (t, w) => { const g = (c, s, h) => h * Math.exp(-(((t - c) / s) ** 2) / 2), wk = w === 0 || w === 6; return wk ? g(690, 60, 24) + g(1100, 55, 26) : g(500, 40, 13) + g(730, 38, 44) + g(815, 30, 20) + g(1095, 50, 36); };
    const names = E => (E && E.length ? E.map(e => e.name || e) : ['Main Entrance', 'Side Entrance']).slice(0, 4);
    function sampleCounts(entrances) { const R = rng(7), E = names(entrances), L = [[MADE_UP], ['Date', 'Time', ...E, 'Total']], d0 = dayNum(2025, 11, 3); for (let d = 0; d < 14; d++) { const w = dow(d0 + d), S = E.map(() => 0); for (let t = 420; t < 1260; t += 15) { const n = E.map((_, i) => Math.round(curve(t, w) * (0.85 + R() * 0.3) * (i ? 0.45 : 1))); n.forEach((v, i) => { S[i] += v; }); L.push([`${new Date((d0 + d) * 864e5).getUTCMonth() + 1}/${new Date((d0 + d) * 864e5).getUTCDate()}/2025`, clock(t), ...n, n.reduce((a, b) => a + b, 0)]); } L.push(['Total', '', ...S, S.reduce((a, b) => a + b, 0)]); } return lines(L); }
    function sampleSwipes(entrances) { const R = rng(11), E = names(entrances), L = [[MADE_UP], ['Swipe Time', 'Location', 'Meal Period', 'Status']], d0 = dayNum(2025, 11, 18), rows = []; for (let d = 0; d < 2; d++) for (let t = 420; t < 1260; t++) { const n = curve(t, dow(d0 + d)) / 15; for (let i = 0; i < Math.floor(n) + (R() < n % 1 ? 1 : 0); i++) rows.push([d, t, Math.floor(R() * 60)]); } rows.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]); for (const [d, t, s] of rows) L.push([`11/${18 + d}/2025 ${clock(t).replace(' ', `:${pad(s)} `)}`, E[R() < 0.65 ? 0 : 1 % E.length], t < 630 ? 'Breakfast' : t < 960 ? 'Lunch' : 'Dinner', R() < 0.015 ? 'Denied' : 'Approved']); return lines(L); }
    function sampleMenu(stations) { // the stations of the layout, with what they serve now
        const S = (stations && stations.length ? stations.filter(s => s.kind !== 'dish' && (s.menu || []).length) : []), use = S.length ? S : [{ name: 'Grill', menu: [{ name: 'Hamburger', veg: 'meat', pop: 3 }, { name: 'Black Bean Burger', veg: 'vegan', pop: 1 }] }, { name: 'Salad Bar', menu: [{ name: 'Garden Salad', veg: 'vegan', gf: true, pop: 3 }] }], R = rng(5), L = [[MADE_UP], ['Date', 'Meal', 'Station', 'Item', 'Diet tags', 'Portions served']];
        for (let d = 3; d < 8; d++) for (const m of ['Lunch', 'Dinner']) for (const s of use) for (const i of s.menu) L.push([`11/${d}/2025`, m, s.name, i.name, [i.veg === 'vegan' ? 'VG' : i.veg === 'vegetarian' ? 'V' : '', i.gf ? 'GF' : '', i.halal ? 'Halal' : ''].filter(Boolean).join(', '), Math.round((i.pop || 1) * (45 + R() * 30))]); return lines(L);
    }

    return { Trouble, Library, open, paste, cells, prepare, analyse, read, finish, gently, shapeKey, together, compare, mergeDay, dayTotal, when, dateOrder, dayNum, isoDay, dayOf, dayText, clock, norm, squash, mealOf, dietOf, guessVeg, askStation, matchStation, resting, popularity, view, mealsFor, daysFor, current, arrivals, entranceWeights, menuDays, menuFor, menusFor, apply, exportCounts, exportMenus, sampleCounts, sampleSwipes, sampleMenu, sum, all, slot, pack, unpack, serial, SLOT, SLOTS, DAWN, DAYS };
})();

// =====================================================================
// DataUI: the "Your data" window. Uses the small helpers of app.js (h, s, $, icon, plural, download).
// Everything from a file goes onto the page through h(), which only ever inserts text as text.
// =====================================================================
const DataUI = typeof document === 'undefined' ? null : {
    lib: null, batch: null, busy: null, message: '', blocks: [], open: new Set(), pick: { when: '', meal: '', from: null, to: null, menu: null, arrivals: true },
    PRIVACY: 'Files are read on this computer and never uploaded. Names and card numbers are thrown away.',

    start() {
        if (this.lib) return this.lib; let store = null; try { store = window.localStorage; } catch (e) { /* not allowed here */ } this.lib = new HallData.Library(store).load();
        addEventListener('storage', e => { if (e.key === HallData.Library.KEY && !this.batch) { this.lib.load(); this.refresh(); } });
        const files = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files'); // a file dropped on the page must not replace the page
        addEventListener('dragover', e => { if (!files(e)) return; e.preventDefault(); if (this.box) this.box.classList.add('over'); }); addEventListener('dragleave', e => { if (!e.relatedTarget && this.box) this.box.classList.remove('over'); });
        addEventListener('drop', e => { if (!files(e) || e.defaultPrevented) return; e.preventDefault(); if (this.box) this.box.classList.remove('over'); const L = [...e.dataTransfer.files]; if (!L.length || (App.mode !== 'run' && !this.shown())) return; if (L.every(f => /\.json$/i.test(f.name))) { App.toast('To open a saved layout, use the File menu.'); return; } this.show(); this.add(L); });
        return this.lib;
    },
    entrances() { return Layout.data.floors.flatMap(f => f.entrances.map(e => ({ id: e.id, name: e.name, weight: e.weight, floor: f.name }))); },
    stations() { return Layout.data.floors.flatMap(f => f.stations.filter(q => q.kind !== 'dish').map(q => ({ id: q.id, name: q.name, kind: q.kind, floor: f.name, menu: q.menu, closed: !!q.closed }))); },
    place(q) { return Layout.data.floors.length > 1 ? `${q.name} (${q.floor.replace(/ \(.*\)$/, '')})` : q.name; },
    env() { return { entrances: this.entrances(), stations: this.stations() }; },

    // ---------- the buttons in the side panel ----------
    block(kind) { const el = h('div.block'); this.blocks = this.blocks.filter(b => b.el.isConnected || b.fresh); const b = { el, kind, fresh: true }; setTimeout(() => { b.fresh = false; }); this.blocks.push(b); this.fill(b); return el; },
    fill({ el, kind }) {
        const lib = this.start(), n = kind === 'menus' ? lib.menus.size : lib.dates().length, go = h('button.btn' + (n ? '' : '.primary'), { onclick: () => this.show() }, 'Import your data');
        el.replaceChildren(h('div.row', {}, n ? h('button.btn.primary', { onclick: () => this.show() }, 'Use a saved day') : null, n ? h('button.btn', { onclick: () => { this.show(); this.choose(); } }, 'Import more') : go), h('p.serves', {}, n ? `${plural(n, 'day')} of ${kind === 'menus' ? 'menus' : 'attendance'} saved in this browser.` : kind === 'menus' ? 'Bring in your weekly menus from Excel or CSV.' : 'Bring in your swipe or door counts from Excel or CSV.'));
    },
    refresh() { this.blocks = this.blocks.filter(b => b.el.isConnected || b.fresh); for (const b of this.blocks) this.fill(b); if (this.shown()) this.draw(); },

    // ---------- the window ----------
    shown() { return !!this.box && this.box.open; },
    show() {
        this.start(); if (!this.box) {
            this.box = h('dialog', { id: 'dataBox', 'aria-labelledby': 'dataTitle' }); document.body.append(this.box); this.file = h('input', { type: 'file', multiple: true, hidden: true, id: 'dataFile', accept: '.csv,.tsv,.txt,.xlsx,.xlsm,.xls,text/csv,text/plain' }); document.body.append(this.file);
            this.file.addEventListener('change', () => { const L = [...this.file.files]; this.file.value = ''; if (L.length) this.add(L); }); this.box.addEventListener('close', () => { if (this.busy) this.busy.stop = true; this.batch = null; this.message = ''; this.confirm = false; });
            this.box.addEventListener('paste', e => { if (this.busy) return; const c = e.clipboardData; if (!c) return; if (c.files.length) { e.preventDefault(); this.add([...c.files]); return; } const t = c.getData('text/plain'); if (e.target.id === 'dataPaste' || /\n/.test(t.trim())) { e.preventDefault(); if (t.trim()) this.add([{ name: 'Pasted cells', text: t }]); } });
        }
        this.settle(); this.draw(); if (!this.box.open) this.box.showModal();
    },
    choose() { this.file.click(); },
    draw() {
        if (!this.box) return; const act = document.activeElement, id = this.box.contains(act) ? act.id : '', old = this.box.querySelector('.body'), y = old ? old.scrollTop : 0, page = this.busy ? 'busy' : this.batch ? 'check' : 'home', V = page === 'busy' ? this.waiting() : page === 'check' ? this.check() : this.home();
        this.box.replaceChildren(h('header', {}, h('h2', { id: 'dataTitle' }, V.title)), h('div.body', {}, V.body), h('footer', {}, V.foot)); this.box.querySelector('.body').scrollTop = this.page === page ? y : 0; this.page = page; const back = id && document.getElementById(id); if (back) back.focus({ preventScroll: true });
    },
    fold(key, title, ...kids) { return h('details', { id: 'fold-' + key, open: this.open.has(key), ontoggle: e => { if (e.target.open) this.open.add(key); else this.open.delete(key); } }, h('summary', {}, title), h('div.block', {}, kids)); },
    choice(id, label, list, cur, set) { return h('label.pick', {}, label, h('select', { id, onchange: e => set(e.target.value) }, list.map(([v, t]) => h('option', { value: v, selected: String(v) === String(cur) }, t)))); },

    // ---------- reading files ----------
    async add(files) {
        if (this.busy) return; const job = this.busy = { text: '', part: 0, stop: false }, H = HallData, B = this.batch || { groups: [], bad: [], how: '' }; this.message = ''; this.draw(); const tell = p => { job.part = p; if (this.bar) { this.bar.value = p; } return !job.stop; }, got = [];
        for (const f of files) {
            if (job.stop) break; job.text = `Reading ${f.name}`; job.part = 0; this.draw(); await new Promise(r => setTimeout(r)); try {
                if (f.size > 150e6) throw new H.Trouble('This file is too big to open here. Export fewer days at a time.'); const tables = f.text && typeof f.text === 'string' ? [{ file: f.name, sheet: '', rows: H.paste(f.text) }] : await H.open(f.name, new Uint8Array(await f.arrayBuffer()), tell), L = []; if (!tables.length || !tables.some(t => t.rows.length)) throw new H.Trouble('There is nothing in this file.');
                for (const T of tables) { H.prepare(T, this.env()); T.pick = {}; T.res = await H.gently(H.analyse(T, T.pick, this.env()), tell); L.push(T); }
                const size = T => T.res.error ? -1 : T.kind === 'menu' ? T.res.items.length : T.res.total; for (const kind of ['attendance', 'menu']) { const M = L.filter(T => T.kind === kind), best = M.reduce((a, T) => !a || size(T) > size(a) ? T : a, null); for (const T of M) T.on = L.length === 1 || (size(T) >= 0 && H.shapeKey(T) === H.shapeKey(best)); } if (!L.some(T => T.on)) L[0].on = true; got.push(...L); // other sheets are often summaries of the same numbers
            } catch (e) { if (job.stop) break; if (!(e instanceof H.Trouble)) console.warn(e); B.bad.push({ file: f.name, text: e instanceof H.Trouble ? e.message : 'This file could not be read. Save it as Excel (.xlsx) or CSV and add it again.' }); }
        }
        this.busy = null; if (job.stop) { this.draw(); return; }
        for (const T of got) { const key = T.sheet && !T.on ? '' : H.shapeKey(T); let g = B.groups.find(q => q.key === key || (T.sheet && q.tables.some(o => o.file === T.file && o.kind === T.kind))); if (!g) B.groups.push(g = { key: H.shapeKey(T), tables: [], pick: T.pick, kind: T.kind, id: 'g' + (this.gid = (this.gid || 0) + 1) }); T.pick = g.pick; g.tables.push(T); }
        this.batch = B.groups.length || B.bad.length ? B : null; this.draw();
    },
    async again(g, set) { // an answer changed: read those tables once more
        Object.assign(g.pick, set); if ('kind' in set) { const k = set.kind; for (const c of Object.keys(g.pick)) delete g.pick[c]; g.kind = k; if (k !== 'skip') g.pick.kind = k; } if (g.kind === 'skip') { this.draw(); return; }
        const job = { text: 'Reading it again', part: 0, stop: false }; const slow = setTimeout(() => { this.busy = job; this.draw(); }, 250); try { for (const T of g.tables) T.res = await HallData.gently(HallData.analyse(T, g.pick, this.env()), p => { job.part = p; if (this.bar) this.bar.value = p; }); } finally { clearTimeout(slow); this.busy = null; } this.draw();
    },
    waiting() { this.bar = h('progress', { max: 1, 'aria-label': this.busy.text }); this.bar.value = this.busy.part; return { title: 'Your data', body: h('div.note', { role: 'status' }, h('p', { style: 'font-weight:600;margin-bottom:6px' }, this.busy.text), h('div.working', {}, this.bar)), foot: h('button.btn', { onclick: () => { this.busy.stop = true; } }, 'Cancel') }; },

    // ---------- checking what was understood ----------
    live() { return this.batch.groups.filter(g => g.kind !== 'skip').flatMap(g => g.tables.filter(T => T.on && !T.res.error).map(T => ({ g, T, res: T.res, kind: T.res.kind, name: HallData.squash(T.sheet || T.file.replace(/\.[a-z0-9]+$/i, '')).slice(0, 60) }))); },
    check() {
        const B = this.batch, L = this.live(), A = L.filter(q => q.kind === 'attendance'), M = L.filter(q => q.kind === 'menu'), all = A.length ? HallData.together(A, B.batch) : null, plan = all && this.lib.plan(all.days), kids = B.bad.map(b => h('div.note.gold', {}, h('b', {}, b.file), h('p', {}, b.text)));
        for (const g of B.groups) kids.push(this.group(g));
        if (all && all.same.length) kids.push(h('p.note', {}, `${all.same.join(', ')}: the same numbers were in another file too, so they are counted once.`)); if (all && all.renamed.length) kids.push(h('p.note', {}, `${all.renamed.join(' and ')} cover the same times with different numbers. They are treated as separate doors and added up.`)); if (all && all.clash && !all.renamed.length) kids.push(h('div.note.gold', {}, this.choice('dBatch', 'Two files have different numbers for the same doors and times', [['add', 'Add them together (each file is a part)'], ['replace', 'Use only the last file (a corrected copy)']], B.batch || 'add', v => { B.batch = v; this.draw(); })));
        if (plan && plan.differ) { const how = B.how || plan.usual, say = n => plural(Math.round(n), 'student'); kids.push(h('div.note.gold', {}, h('b', {}, `You already have other numbers for ${plan.differ === 1 ? 'one of these days' : plan.differ + ' of these days'}.`), h('div.choices', { role: 'radiogroup', 'aria-label': 'What to do with days you already have' }, [['replace', `Replace the saved numbers (${say(plan.old)} becomes ${say(plan.now)})`], ['add', `Add to them (makes ${say(plan.sum)})`]].map(([v, t]) => h('label', {}, h('input', { type: 'radio', name: 'dHow', id: 'dHow-' + v, checked: how === v, onchange: () => { B.how = v; this.draw(); } }), t))))); }
        if (plan && plan.same) kids.push(h('p.note', {}, `${plan.same === 1 ? 'One day is' : plan.same + ' days are'} already saved with the same numbers. Nothing is counted twice.`));
        const doors = [...new Set(A.flatMap(q => [...q.res.days.values()].flatMap(d => [...Object.keys(d.doors), ...Object.values(d.totals).flatMap(t => Object.keys(t))])))].concat(all ? all.renamed : []).filter(Boolean); if (doors.length) kids.push(this.doorMap([...new Set(doors)])); const items = M.flatMap(q => q.res.items), st = [...new Set(items.map(i => i.station))]; if (items.length) kids.push(this.stationMap(st, items), this.guesses(items.map(i => this.lib.diet(i)).filter(d => d.guess)));
        const days = all ? all.days.size : 0, menus = new Set(items.map(i => i.day + i.meal)).size, words = [days && plural(days, 'day'), menus && plural(menus, 'menu')].filter(Boolean).join(' and ');
        return { title: 'Check what was read', body: kids, foot: [h('button.btn', { onclick: () => { this.batch = null; this.draw(); } }, 'Cancel'), h('button.btn', { onclick: () => this.choose() }, 'Add a file'), h('button.btn.primary', { id: 'dSave', disabled: !words, onclick: () => this.commit(all, plan, items, M) }, words ? 'Save ' + words : 'Nothing to save')] };
    },
    group(g) {
        const T = g.tables.find(q => q.on) || g.tables[0], r = T.res, files = [...new Set(g.tables.map(q => q.file))], sheets = g.tables.filter(q => q.sheet), kids = [h('div.row.between', { style: 'align-items:end' }, h('div', { style: 'flex:1 1 200px' }, h('h3', {}, files.length === 1 ? files[0] : `${files.length} files with the same columns`), files.length > 1 && h('p.serves', {}, files.join(', '))), this.choice(g.id + 'k', 'What it is', [['attendance', 'Attendance'], ['menu', 'Menus'], ['skip', 'Leave it out']], g.kind, v => this.again(g, { kind: v })))];
        if (g.kind === 'skip') return h('section.src', {}, kids); const use = g.tables.filter(q => q.on && !q.res.error), P = g.pick;
        if (sheets.length > 1) kids.push(h('div', { role: 'group', 'aria-label': 'Sheets to use' }, h('p.serves', {}, 'Sheets to use'), h('div.choices.sheets', {}, sheets.map((q, i) => h('label', {}, h('input', { type: 'checkbox', id: g.id + 's' + i, checked: q.on, onchange: e => { q.on = e.target.checked; this.draw(); } }), h('span', {}, q.sheet, ' ', h('small', {}, q.res.error ? 'nothing usable found' : q.res.kind === 'menu' ? plural(q.res.items.length, 'item') : plural(q.res.total, 'student'))))))));
        if (r.error) kids.push(h('div.note.gold', {}, r.error)); if (T.hint.sample) kids.push(h('div.note.gold', {}, 'This is a sample file. Its numbers are made up, and it goes away when you import real data.')); kids.push(...(r.kind === 'menu' ? this.menuPart(g, T, r, use) : this.countPart(g, T, r, use)));
        const idle = [...new Set(use.flatMap(q => q.res.unused || []))]; if (idle.length) kids.push(h('p.serves', {}, `Not used: ${idle.join(', ')}.`));
        if (r.hidden) kids.push(h('p.serves', {}, `Thrown away for privacy: ${r.private.length ? r.private.join(', ') : plural(r.hidden, 'column')}.`)); if (r.unsure || P.order) kids.push(h('div.note.gold', {}, r.unsure ? h('p', {}, `The date ${r.seen} could be read two ways.`) : null, this.choice(g.id + 'o', 'Dates are written', [['mdy', 'Month first (11/4 is November 4)'], ['dmy', 'Day first (11/4 is April 11)']], r.order, v => this.again(g, { order: v }))));
        if (r.undated && use.length > 1 && use.every(q => q.res.asked) && !P.day) kids.push(h('p.serves', {}, 'The days were taken from the names of the sheets or files.')); else if (r.undated && !r.error) kids.push(h('div.note' + (r.undated === 'week' && !r.asked ? '' : '.gold'), {}, h('label.pick', {}, r.undated === 'week' ? (r.asked ? 'The weekdays were matched to the week that starts' : 'This file has weekdays but no dates. Which week does it start?') : r.asked && !P.day ? 'There are no dates in the rows. The day was taken from the title or the name' : 'This file has no dates. Which day is it?', h('input', { type: 'date', id: g.id + 'd', value: r.asked, onchange: e => this.again(g, { day: e.target.value }) })), h('p.serves', {}, r.undated === 'week' ? 'Clear the date to use it for any week.' : 'Leave it empty if it stands for any day.')));
        return h('section.src', {}, kids);
    },
    columns(id, label, list, cur, none, set) { return list.length + (none ? 1 : 0) > 1 || (list.length === 1 && list[0].i !== cur) ? this.choice(id, label, [...(none ? [[-1, none]] : []), ...list.map(c => [c.i, c.name])], cur, v => set(+v)) : null; },
    countPart(g, T, r, use) {
        const c = r.cols, u = r.used, id = g.id, set = k => v => this.again(g, { [k]: v }), kids = [], H = HallData, days = new Map(); for (const q of use) for (const [k, d] of q.res.days) days.set(k, (days.get(k) || 0) + H.dayTotal(d)); const keys = [...days.keys()].sort(), n = use.reduce((a, q) => a + q.res.total, 0);
        if (!r.error && use.length) { const real = keys.filter(k => H.dayOf(k) != null); kids.push(h('p', {}, h('b', {}, `${plural(n, 'student')} on ${plural(days.size, 'day')}`), real.length ? `, ${H.dayText(real[0], true)}${real.length > 1 ? ' to ' + H.dayText(real[real.length - 1]) : ', ' + real[0].slice(0, 4)}` : '', r.first < Infinity ? `, between ${H.clock(r.first)} and ${H.clock(r.last)}. ` : '. ', { swipes: 'Each row is one student.', slots: `There is a count every ${r.step} minutes.`, grid: r.step ? `The numbers are in a grid, every ${r.step} minutes.` : 'The numbers are in a grid.', totals: 'There are totals but no times, so the shape of your current day is kept.' }[r.shape])); }
        const count = [...(c.across ? [['grid', 'The whole grid']] : []), ...(c.wide ? [['doors', 'Every column is a door']] : []), ...c.num.map(q => [q.i, q.name]), ...(c.time && c.time.length ? [['rows', 'Each row is one student']] : [])], sel = [c.time && this.columns(id + 't', 'Time', c.time, u.time, null, set('time')), c.date && !(c.date.length === 1 && u.date === u.time) && this.columns(id + 'a', 'Date', c.date, u.date, 'No date column', set('date')), count.length > 1 && this.choice(id + 'c', 'Number of students', count, u.count, v => this.again(g, { count: isNaN(v) ? v : +v })), c.door && this.columns(id + 'r', 'Door or register', c.door, u.door, 'None', set('door')), c.meal && this.columns(id + 'm', 'Meal', c.meal, u.meal, 'None', set('meal'))].filter(Boolean); if (sel.length) kids.push(h('div.picks', {}, sel));
        if (r.error) return kids; const w = (a, f) => use.reduce((s, q) => s + f(q.res), 0), sk = k => w(0, q => q.skip[k]), D = r.eg.some(e => e.door), Me = r.eg.some(e => e.meal);
        kids.push(h('div.scroll', {}, h('table.wide.eg', {}, h('caption', {}, 'How the first rows were read'), h('thead', {}, h('tr', {}, ['Day', 'Time', D && 'Door', Me && 'Meal', 'Students'].filter(Boolean).map(t => h('th', { scope: 'col' }, t)))), h('tbody', {}, r.eg.map(e => h('tr', {}, h('td', {}, H.dayText(e.day, true)), h('td', {}, e.t < 0 ? 'All' : H.clock(e.t)), D && h('td', {}, e.door), Me && h('td', {}, e.meal), h('td', {}, String(e.n))))))));
        if (r.clock) kids.push(h('div.note.gold', {}, this.choice(id + 'p', 'The times have no AM or PM', [['pm', 'Read 1:00 to 6:59 as the afternoon'], ['asis', 'Read them as they are']], r.clock, set('clock')))); if (r.zone) kids.push(h('div.note.gold', {}, this.choice(id + 'z', 'The times are marked as universal time', [['local', 'Change them to the time here'], ['asis', 'Read them as they are']], r.zone, set('zone')))); if (r.loose) kids.push(h('p.serves', {}, 'The dates have no year, so the closest one was used.'));
        const said = [sk('totals') && `${plural(sk('totals'), 'total row')} left out, so nobody is counted twice.`, sk('voided') && `${plural(sk('voided'), 'voided or denied swipe')} left out.`, sk('unread') && `${plural(sk('unread'), 'row')} could not be read${r.skip.lines.length ? ` (row ${r.skip.lines.join(', ')}${r.skip.unread > 3 ? ' and more' : ''}: ${r.skip.why})` : ''}.`, ...r.notes].filter(Boolean); if (said.length) kids.push(h('p.serves', {}, said.join(' ')));
        if (days.size > 1) { const top = Math.max(...days.values()); kids.push(this.fold(id + 'days', 'Students per day', h('div.peek', {}, h('table', {}, h('tbody', {}, keys.map(k => h('tr', {}, h('td', {}, H.dayText(k)), h('td', { style: 'width:45%' }, h('i.meter', { style: `width:${Math.max(1, days.get(k) / top * 100)}%` })), h('td', {}, Math.round(days.get(k)).toLocaleString('en-US'))))))))); } return kids;
    },
    menuPart(g, T, r, use) {
        const c = r.cols, u = r.used, id = g.id, set = k => v => this.again(g, { [k]: v }), kids = [], items = use.flatMap(q => q.res.items), days = new Set(items.map(i => i.day)), meals = new Set(items.map(i => i.meal).filter(Boolean)), text = (c.text || []).filter(q => q.i !== u.date && q.i !== u.meal);
        if (items.length) { const K = [...days].sort(), real = K.filter(k => HallData.dayOf(k) != null); kids.push(h('p', {}, h('b', {}, `${plural(items.length, 'menu item')} for ${plural(days.size, 'day')}`), real.length ? `, ${HallData.dayText(real[0], true)}${real.length > 1 ? ' to ' + HallData.dayText(real[real.length - 1]) : ''}` : '', meals.size ? `. Meals: ${[...meals].join(', ')}.` : '. No meal was named.', items.some(i => i.served != null) ? ' Portions served set how popular each item is.' : '')); }
        const sel = [c.date && this.columns(id + 'a', 'Date', c.date, u.date, 'No date column', set('date')), c.meal && this.columns(id + 'm', 'Meal', c.meal, u.meal, 'None', set('meal')), this.columns(id + 's', 'Station', text, u.station == null ? -1 : u.station, 'None', set('station')), u.item === 'grid' ? null : this.columns(id + 'i', 'Item', text, u.item == null ? -1 : u.item, u.item == null ? 'Pick one' : null, set('item')), c.num && c.num.length ? this.columns(id + 'n', 'Portions served', c.num, u.served == null ? -1 : u.served, 'None', set('served')) : null, ...[['tags', 'Diet or labels'], ['allergens', 'Allergens'], ['ingredients', 'Ingredients']].map(([k, t]) => c[k] && this.choice(id + k, t, c[k], u[k] == null ? -1 : u[k], v => this.again(g, { [k]: isNaN(v) ? v : +v }))), r.split && (r.split !== 'none' || r.shape === 'grid') ? this.choice(id + 'x', 'Several items in one cell', [['none', 'No, one item per cell'], ['lines', 'One per line'], ['commas', 'Separated by commas'], ['marks', 'Separated by ; or |']], r.split, set('split')) : null, r.codes && r.codes.V ? this.choice(id + 'v', 'V means', [['vegetarian', 'Vegetarian'], ['vegan', 'Vegan']], r.V, set('V')) : null, r.codes && r.codes.VG ? this.choice(id + 'g', 'VG means', [['vegan', 'Vegan'], ['vegetarian', 'Vegetarian']], r.VG, set('VG')) : null].filter(Boolean); if (sel.length) kids.push(h('div.picks', {}, sel)); if (r.error) return kids;
        const names = { vegan: 'Vegan', vegetarian: 'Vegetarian', meat: 'Meat or fish' }; kids.push(h('div.scroll', {}, h('table.wide.eg', {}, h('caption', {}, 'How the first rows were read'), h('thead', {}, h('tr', {}, ['Day', 'Meal', 'Station', 'Item', 'Diet'].map(t => h('th', { scope: 'col' }, t)))), h('tbody', {}, r.items.slice(0, 5).map(i => h('tr', {}, h('td', {}, HallData.dayText(i.day, true)), h('td', {}, i.meal || '-'), h('td', {}, i.station || '-'), h('td', {}, i.name), h('td', {}, [i.veg ? names[i.veg] : 'Not stated', i.gf && 'gluten-free', i.gf === false && 'has gluten', i.halal && 'halal'].filter(Boolean).join(', '))))))));
        const said = [r.skip.totals && `${plural(r.skip.totals, 'total row')} left out.`, r.skip.unread && `${plural(r.skip.unread, 'row')} had no item.`].filter(Boolean); if (said.length) kids.push(h('p.serves', {}, said.join(' '))); return kids;
    },
    reveal(key) { if (this.batch && !this.batch[key]) { this.batch[key] = true; this.open.add(key); } }, // open it once, then leave it to the person
    keep() { this.save(); this.draw(); },
    doorMap(names) {
        const E = this.entrances(), unknown = names.filter(n => this.lib.doorTo(n, E) === ''), rows = names.map((n, i) => h('div.map', {}, h('b', {}, n), h('select', { id: 'dDoor' + i, 'aria-label': `Entrance for ${n}`, onchange: e => { const v = e.target.value; this.lib.doors[HallData.norm(n)] = v === '0' ? 0 : v; this.keepLater(); } }, [...E.map(e => [e.id, this.place(e)]), ['', 'Count them, door not known'], ['0', 'Not part of this hall, leave out']].map(([v, t]) => h('option', { value: v, selected: String(this.lib.doorTo(n, E)) === v }, t)))));
        const intro = unknown.length ? 'Pick the entrance each one belongs to. Leave out the ones that are not part of this hall.' : 'Each one goes to this entrance.'; if (unknown.length) this.reveal('doors'); return this.fold('doors', `Doors in your data (${names.length})`, h('p.serves', {}, intro), rows);
    },
    keepLater() { if (this.batch) this.draw(); else this.keep(); },
    stationMap(names, items) { // a sure match is filled in, a likely one is offered, and one station can feed several counters
        const S = this.stations(), rows = [], miss = [], put = (n, ids) => { this.lib.stations[HallData.norm(n)] = [...new Set(ids)]; this.adding = null; this.keepLater(); };
        names.forEach((n, i) => {
            const q = this.lib.stationAsk(n, S, names), say = n || 'items without a station', eg = [...new Set(items.filter(o => o.station === n).map(o => o.name))]; if (q.ask) miss.push(say); const slots = q.ids.length ? q.ids.slice() : [q.ask ? '?' : '']; if (this.adding === n && q.ids.length) slots.push('?');
            const pick = (cur, k) => h('select', { id: `dSt${i}${k ? '-' + k : ''}`, 'aria-label': k ? `Counter ${k + 1} for ${say}` : `Station for ${say}`, onchange: e => { const v = e.target.value, L = slots.filter((x, j) => j !== k && x !== '?' && x !== ''); if (v) L.splice(k, 0, v); put(n, L); } }, [...(cur === '?' ? [['?', 'Pick a station']] : []), ['', k ? 'No second counter' : 'Leave out'], ...S.filter(o => o.id === cur || !q.ids.includes(o.id)).map(o => [o.id, this.place(o)])].map(([v, t]) => h('option', { value: v, selected: v === cur, disabled: v === '?' }, t)));
            const chip = (t, ids, k) => h('button.btn.small', { id: `dLike${i}-${k}`, onclick: () => put(n, ids) }, t), like = q.like.slice(0, 4), help = q.ask && like.length ? [h('p.serves', {}, like.length > 1 ? 'More than one looks right. Which is it?' : 'Is it this one?'), h('div.row', {}, like.map((o, k) => chip(this.place(o), [o.id], k)), like.length > 1 && chip(like.length === 2 ? 'Both' : `All ${like.length}`, like.map(o => o.id), 'all'))] : like.length ? [h('div.row', {}, h('span.serves', {}, 'Same food here too?'), like.map((o, k) => chip('Add ' + this.place(o), [...q.ids, o.id], k)))] : [];
            rows.push(h('div.map' + (q.ask ? '.ask' : ''), {}, h('div', {}, h('b', {}, n || 'No station given'), h('p.serves', {}, eg.slice(0, 3).join(', ') + (eg.length > 3 ? ` and ${eg.length - 3} more` : ''))), h('div.block', { style: 'gap:6px' }, slots.map(pick), help, q.ids.length && this.adding !== n ? h('div', {}, h('button.btn.link', { id: 'dAdd' + i, 'aria-label': `Add another counter for ${say}`, onclick: () => { this.adding = n; this.draw(); const el = document.getElementById(`dSt${i}-${q.ids.length}`); if (el) el.focus(); } }, 'Add another counter')) : null)));
        });
        if (miss.length) this.reveal('stations'); return this.fold('stations', `Stations in your menus (${names.length})` + (miss.length ? `, ${miss.length} to answer` : ''), miss.length ? h('p.note.gold', {}, `Not sure where these belong: ${miss.join(', ')}. Pick a station, or leave them out.`) : h('p.serves', {}, 'Your choices are remembered for next time.'), rows);
    },
    guesses(list) {
        const L = [...new Map(list.map(d => [HallData.norm(d.name), d])).values()]; if (!L.length) return null; const max = this.moreGuesses ? L.length : 30, name = { vegan: 'Vegan', vegetarian: 'Vegetarian', meat: 'Meat or fish' };
        return this.fold('guess', `Check ${plural(L.length, 'guessed item')}`, h('p.serves', {}, 'The file does not say, or says two things, so the type is a guess from the name. Gluten-free and halal are only on when the file says so. Tick them only if you know.'), L.slice(0, max).map((d, i) => { const row = h('div.map.diet3', {}, h('b', {}, d.name), h('select', { id: 'dG' + i, 'aria-label': `Type of ${d.name}` }, Object.entries(name).map(([v, t]) => h('option', { value: v, selected: d.veg === v }, t + (d.veg === v ? ' (guess)' : '')))), h('label.tick', {}, h('input', { type: 'checkbox', id: 'dGg' + i, checked: d.gf, 'aria-label': `${d.name} is gluten-free` }), 'GF'), h('label.tick', {}, h('input', { type: 'checkbox', id: 'dGh' + i, checked: d.halal, 'aria-label': `${d.name} is halal` }), 'Halal')); row.addEventListener('change', () => { /* no redraw: the rows must not move under the next tap */ const [a, b] = row.querySelectorAll('input'); this.lib.fixes[HallData.norm(d.name)] = { veg: row.querySelector('select').value, gf: a.checked, halal: b.checked }; if (!this.batch) this.save(); }); return row; }), L.length > max && h('button.btn.small', { id: 'dMore', onclick: () => { this.moreGuesses = true; this.draw(); } }, `Show ${L.length - max} more`), h('div', {}, h('button.btn.small', { id: 'dFine', onclick: () => { for (const d of L) { const k = HallData.norm(d.name); if (!this.lib.fixes[k]) this.lib.fixes[k] = { veg: d.veg, gf: d.gf, halal: d.halal }; } this.keepLater(); } }, 'These all look right')));
    },
    save() { // the layout matters more than old counts: if both do not fit, the counts are only kept for this visit
        const had = Layout.saveError; let ok = this.lib.save(); if (ok && !had && !this.lib.empty) { Layout.save(); if (Layout.saveError) { try { this.lib.store.removeItem(HallData.Library.KEY); } catch (e) { /* nothing to remove */ } Layout.save(); ok = false; this.lib.trouble = 'The browser has no room to keep all of this. You can use it now, but it will be gone when you close the page. Download it to keep it.'; } } return ok;
    },
    commit(all, plan, items, M) {
        const real = (all && [...all.days.values()].some(d => !d.sample)) || M.some(q => !q.res.sample); let gone = 0; if (real) gone = this.lib.dropSamples(); if (all) this.lib.addDays(all.days, this.batch.how || plan.usual); for (const q of M) this.lib.addMenus(q.res.items, q.res.sample); this.save();
        const dates = all ? [...all.days.keys()].filter(k => this.lib.days.has(k) && !this.lib.tail(k)).sort() : [...new Set(items.map(i => i.day))].sort(); this.batch = null; this.message = [all && `Saved ${plural(all.days.size, 'day')} of attendance.`, items.length && `Saved ${plural(items.length, 'menu item')}.`, gone && 'The sample data was removed.'].filter(Boolean).join(' '); if (dates.length && (all || !this.lib.days.size)) this.pick = { ...this.pick, when: dates[dates.length - 1], meal: '', from: null, to: null, menu: null }; this.open.clear(); this.settle(); this.refresh();
    },

    // ---------- using a day ----------
    settle() { // keep the choices valid as data comes and goes
        const P = this.pick, L = this.lib, W = this.whens().flatMap(g => g[1].map(o => o[0])); if (!W.includes(P.when)) { P.when = L.dates()[0] || [...L.menus.keys()].sort().pop() || ''; P.from = P.to = P.menu = null; } if (!P.when) return; const M = HallData.mealsFor(L, P.when); if (!M.includes(P.meal)) { P.meal = M.includes('Lunch') ? 'Lunch' : M.includes('Brunch') ? 'Brunch' : M[0] || ''; P.from = P.to = P.menu = null; }
    },
    whens() {
        const H = HallData, L = this.lib, D = L.dates(), out = [], typical = [['avg:all', `Average of all ${D.length} days`]], W = D.filter(k => H.dayOf(k) != null); if (D.length > 1) { const has = s => H.daysFor(L, 'avg:' + s).length; if (has('week') && has('weekend')) typical.push(['avg:week', `Average weekday (${has('week')})`], ['avg:weekend', `Average weekend day (${has('weekend')})`]); for (const w of [1, 2, 3, 4, 5, 6, 0]) if (has(w) && W.length > 1) typical.push(['avg:' + w, `Average ${H.DAYS[w]} (${has(w)})`]); out.push(['Typical day', typical], ['Busiest', [['busy', 'The busiest day']]]); }
        const days = [...new Set([...D, ...[...L.menus.keys()].filter(k => !L.days.has(k))])].sort((a, b) => (a < b ? 1 : -1)); if (days.length) out.push(['One day', days.map(k => [k, H.dayText(k) + (L.days.has(k) ? '' : ' (menu only)')])]); return out;
    },
    home() {
        const L = this.lib, foot = [h('button.btn', { onclick: () => this.box.close() }, 'Close')], kids = []; if (this.message) kids.push(h('p.note', { role: 'status' }, this.message)); if (L.trouble) kids.push(h('p.note.gold', {}, L.trouble));
        if (!L.empty) { const use = this.using(); kids.push(...use.kids); foot.push(h('button.btn.primary', { id: 'dUse', disabled: !use.plan, onclick: () => this.apply(this.using()) }, 'Use this day')); }
        const zone = h('div.drop', {}, h('p', {}, L.empty ? h('b', {}, 'Drop your files here') : h('b', {}, 'Import more')), h('p.serves', {}, 'Swipes, door counts or menus, as Excel (.xlsx) or CSV. You can add several at once.'), h('div.row', { style: 'justify-content:center' }, h('button.btn' + (L.empty ? '.primary' : ''), { id: 'dChoose', onclick: () => this.choose() }, icon('open'), 'Choose files')), h('textarea', { id: 'dataPaste', rows: 1, 'aria-label': 'Paste cells from a spreadsheet', placeholder: 'Or paste spreadsheet cells here' })), E = this.entrances(), S = this.stations(), get = (n, f) => () => download(n, f(), 'text/csv');
        kids.push(zone, h('p.serves', {}, this.PRIVACY)); kids.push(this.fold('samples', 'Sample files', h('p.serves', {}, 'See what a file can look like. The numbers are made up.'), h('div.row', {}, h('button.btn.small', { onclick: get('sample-counts-by-time.csv', () => HallData.sampleCounts(E)) }, 'Counts by time'), h('button.btn.small', { onclick: get('sample-swipes.csv', () => HallData.sampleSwipes(E)) }, 'One row per swipe'), h('button.btn.small', { onclick: get('sample-menus.csv', () => HallData.sampleMenu(S)) }, 'Menus')))); if (!L.empty) kids.push(this.stored()); return { title: 'Your data', body: kids, foot };
    },
    using() {
        const H = HallData, L = this.lib, P = this.pick, E = this.entrances(), S = this.stations(), kids = [], meals = H.mealsFor(L, P.when), v = H.view(L, P, E), A = P.arrivals ? H.arrivals(v, Layout.settings) : null, set = o => { Object.assign(P, o); this.message = ''; this.settle(); this.draw(); };
        kids.push(h('div.picks', {}, h('label.pick', {}, 'Day', h('select', { id: 'dWhen', onchange: e => set({ when: e.target.value, from: null, to: null, menu: null }) }, this.whens().map(([t, list]) => h('optgroup', { label: t }, list.map(([k, n]) => h('option', { value: k, selected: k === P.when }, n)))))), meals.length ? this.choice('dMeal', 'Meal', meals.map(m => [m, m === 'All day' ? 'The whole day' : m]), P.meal, m => set({ meal: m, from: null, to: null, menu: null })) : null));
        const plan = {}, now = H.current(Layout.settings), nowN = Math.round(H.sum(now)), n = Math.round(v.total);
        if (v.total > 0) {
            const from = v.flat ? null : v.bins.findIndex(x => x > 0), to = v.flat ? null : H.SLOTS - [...v.bins].reverse().findIndex(x => x > 0), t = m => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`, read = x => { const m = /^(\d\d):(\d\d)$/.exec(x); if (!m) return null; const q = +m[1] * 60 + +m[2]; return q < H.DAWN ? q + 1440 : q; };
            kids.push(h('div', {}, h('div.big', {}, h('div', {}, h('b', {}, n.toLocaleString('en-US')), P.when.startsWith('avg:') ? `students, average of ${plural(v.days.length, 'day')} (${Math.round(v.low).toLocaleString('en-US')} to ${Math.round(v.high).toLocaleString('en-US')})` : `students${P.when === 'busy' ? ' on ' + H.dayText(v.days[0]) : ''}`), h('div', {}, h('b', {}, nowN.toLocaleString('en-US')), 'students in your current day'))));
            if (v.flat) kids.push(h('p.note', {}, 'Your file has totals without times. The shape of your current day is kept, and only the number of students changes.')); else kids.push(this.chart(v, now), this.fold('hours', `Hours: ${H.clock(H.DAWN + from * 5)} to ${H.clock(H.DAWN + to * 5)}`, h('div.picks', {}, ['from', 'to'].map(k => h('label.pick', {}, k === 'from' ? 'Count from' : 'Until', h('input', { type: 'time', id: 'd' + k, value: t(P[k] != null ? P[k] : H.DAWN + (k === 'from' ? from : to) * 5), onchange: e => { const q = read(e.target.value), a = P.from != null ? P.from : H.DAWN + from * 5, b = P.to != null ? P.to : H.DAWN + to * 5; if (q == null || (k === 'from' ? q >= b : q <= a)) { this.draw(); return; } set({ from: k === 'from' ? q : a, to: k === 'to' ? q : b }); } }))))));
            const W = H.entranceWeights(L, v, E), sh = Object.values(W.by).reduce((a, b) => a + b, 0), name = id => (E.find(e => e.id === id) || {}).name; if (W.weights) kids.push(h('p', {}, h('b', {}, 'Entrances: '), E.filter(e => W.by[e.id]).map(e => `${e.name} ${Math.round(W.by[e.id] / sh * 100)}%`).join(', ') + '.', W.kept.length ? ` ${W.kept.join(' and ')} ${W.kept.length > 1 ? 'have' : 'has'} no counts in your data and keeps the same share.` : '')); else if (E.length > 1) kids.push(h('p.serves', {}, sh ? `Only ${name(Object.keys(W.by)[0])} has counts, so the split between entrances stays as it is.` : 'Your data does not say which entrance people used, so the split stays as it is.'));
            kids.push(h('label.switch', { style: 'padding:0' }, h('input', { type: 'checkbox', id: 'dArr', checked: P.arrivals, onchange: e => set({ arrivals: e.target.checked }) }), 'Use these arrivals')); if (A) { plan.settings = A; plan.weights = W.weights; if (A.out >= 1) kids.push(h('p.serves', {}, `${plural(Math.round(A.out), 'student')} came long before or after everyone else and ${Math.round(A.out) === 1 ? 'is' : 'are'} left out.`)); if (A.capped) kids.push(h('p.note.gold', {}, 'More than 200 students a minute is too many to show, so the peak is cut off there.')); }
        } else if (L.days.size && L.days.has(P.when)) kids.push(h('p.note', {}, 'Nobody came at that time.'));
        if (L.menus.size) { const best = H.menuFor(L, P.when, P.meal, v.days), list = H.menuDays(L, P.meal), key = e => e ? e.day + '|' + e.meal : '', cur = P.menu != null ? P.menu : key(best), at = list.find(e => key(e) === cur), M = at ? H.menusFor(L, at, S) : null; kids.push(this.choice('dMenu', 'Menus', [['', 'Keep the current menus'], ...list.map(e => [key(e), `${H.dayText(e.day)}${e.meal ? ', ' + e.meal : ''}`])], cur, x => set({ menu: x }))); if (M) { if (M.menus.size) { plan.menus = M.menus; kids.push(...this.restPart(plan, S, set, M.hold)); } else kids.push(h('p.serves', {}, 'None of these stations is matched to one of yours yet.')); if (M.left.length) kids.push(h('div.note.gold', {}, h('p', {}, `Not used until you say where they belong: ${M.left.map(x => x || 'items without a station').join(', ')}.`), h('button.btn.small', { id: 'dGoSt', style: 'margin-top:8px', onclick: () => { this.open.add('stations'); this.draw(); const el = document.getElementById('fold-stations'); if (el) el.scrollIntoView({ block: 'start' }); } }, 'Match them'))); const g = this.guesses(M.guesses); if (g) kids.push(g); } else if (!best) kids.push(h('p.serves', {}, 'There is no saved menu for this day.')); }
        const D = L.doorNames(), N = L.stationNames(); if (D.length) kids.push(this.doorMap(D)); if (N.length) kids.push(this.stationMap(N, [...L.menus.values()].flatMap(m => Object.values(m.meals).flatMap(q => Object.entries(q).flatMap(([st, I]) => I.map(i => ({ station: st, name: i.name }))))))); return { kids, plan: plan.settings || plan.menus ? plan : null, label: `${P.when === 'busy' ? H.dayText(v.days[0] || '') : P.when.startsWith('avg:') ? (this.whens()[0][1].find(o => o[0] === P.when) || ['', ''])[1].replace(/ \(\d+\)$/, '') : H.dayText(P.when)}${P.meal && P.meal !== 'All day' ? ', ' + P.meal : ''}` };
    },
    restPart(plan, S, set, hold) { // what happens to every station, by name
        const how = this.pick.rest || 'keep', R = HallData.resting(plan.menus, S, how, hold), names = L => L.map(q => this.place(q)).join(', '), line = (t, L) => L.length ? h('p.serves', {}, h('b', {}, `${t} (${L.length}): `), names(L) + '.') : null; plan.closed = R.closed; plan.rest = R;
        return [line('New menu', R.gets), line('Closed now, and will open', R.opens), R.keeps.length + R.closes.length ? this.choice('dRest', 'Stations with no menu in your file', [['keep', 'Stay open, same menu as now'], ['close', 'Close, except drinks and desserts']], how, v => set({ rest: v })) : null, line('Will close', R.closes), line(how === 'close' ? 'Stay open with the menu they have now' : 'Keep the menu they have now', R.keeps), line('Closed now, and stay closed', R.shut)].filter(Boolean);
    },
    chart(v, now) { // bars: the picked day. Line: what the hall runs now.
        const H = HallData, size = v.step > 15 ? 6 : 3, sumUp = b => { const o = []; for (let i = 0; i < H.SLOTS; i += size) { let n = 0; for (let j = i; j < i + size; j++) n += b[j]; o.push(n); } return o; }, a = sumUp(v.bins), b = sumUp(now), any = a.map((x, i) => x > 0 || b[i] > 0), lo = any.indexOf(true), hi = any.lastIndexOf(true) + 1, W = Math.max(240, Math.min(604, innerWidth - 60)), T = 14, B = 118, Lft = 30, n = hi - lo, X = i => Lft + (i - lo) / n * (W - Lft - 4), top = Math.max(4, ...a, ...b), step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].find(q => top / q <= 3) || 1e4, max = Math.ceil(top / step) * step, Y = q => B - q / max * (B - T), g = [];
        for (let q = 0; q <= max; q += step) g.push(s('line', { x1: Lft, x2: W, y1: Y(q), y2: Y(q), stroke: q ? '#e6e2d3' : '#a9b3a6' }), s('text', { x: Lft - 6, y: Y(q) + 4, 'text-anchor': 'end' }, String(q))); const hours = n * size / 12, gap = hours > 9 ? 3 : hours > 5 ? 2 : 1; for (let m = 4; m < 28; m++) if (m % gap === 0) { const x = X((m - 4) * 12 / size); if (x >= Lft + 6 && x < W - 16) g.push(s('text', { x, y: B + 15, 'text-anchor': 'middle' }, H.clock(m * 60).replace(':00', ''))); }
        const w = (W - Lft - 4) / n; for (let i = lo; i < hi; i++) if (a[i]) g.push(s('rect', { x: X(i) + Math.min(1, w * .1), width: Math.max(1, w - Math.min(2, w * .2)), y: Y(a[i]), height: B - Y(a[i]), rx: Math.min(2, w / 4), fill: '#23604e' }, s('title', {}, `${H.clock(H.DAWN + i * size * 5)}: ${Math.round(a[i])} students, ${Math.round(b[i])} now`))); let d = ''; for (let i = lo; i < hi; i++) d += `${i === lo ? 'M' : 'L'}${X(i).toFixed(1)} ${Y(b[i]).toFixed(1)}L${X(i + 1).toFixed(1)} ${Y(b[i]).toFixed(1)}`; g.push(s('path', { d, fill: 'none', stroke: '#e8841a', 'stroke-width': 2, 'stroke-linejoin': 'round', 'pointer-events': 'none' }));
        return h('div', {}, h('div.legendrow', {}, h('span.key', {}, h('span.sw', { style: 'background:#23604e' }), 'This day'), h('span.key', {}, h('span.sw', { style: 'background:#e8841a;height:3px' }), 'Your current day'), h('span.serves', {}, `Students every ${size * 5} minutes`)), h('div.chart', {}, s('svg', { viewBox: `0 0 ${W} ${B + 20}`, role: 'img', 'aria-label': `Arrivals on the picked day, ${Math.round(v.total)} students, next to your current day` }, ...g)));
    },
    apply(use) {
        const H = HallData; H.apply(Layout.data, Layout.settings, use.plan); this.message = ''; const began = App.sim && App.sim.time > 0; Layout.changed(use.plan.menus || use.plan.weights ? 'layout' : 'settings'); if (began) App.restart(false); this.box.close(); this.refresh(); const R = use.plan.rest; App.undoToast(`Now set to ${use.label}.` + (R ? ` ${plural(R.gets.length, 'station')} got a new menu.` + (R.closes.length ? ` ${R.closes.length} closed.` : '') + (R.keeps.length ? ` ${R.keeps.length} kept ${R.keeps.length === 1 ? 'its' : 'their'} old menu.` : '') : ''));
    },
    stored() {
        const H = HallData, L = this.lib, keys = [...new Set([...L.days.keys(), ...L.menus.keys()])].sort((a, b) => (a < b ? 1 : -1)), get = (n, t) => h('button.btn.small', { onclick: () => download(n, t, 'text/csv') }, icon('save'), n === 'menus.csv' ? 'Menus' : n === 'meal-totals.csv' ? 'Meal totals' : 'Attendance'), out = this.open.has('stored') ? H.exportCounts(L) : {}, body = this.open.has('stored') ? [h('p.serves', {}, 'Kept in this browser only: student counts per 5 minutes and door, and menus.'), h('div.row', {}, h('span', {}, 'Download'), out.counts && get('attendance.csv', out.counts), out.totals && get('meal-totals.csv', out.totals), L.menus.size && get('menus.csv', H.exportMenus(L))), h('div.peek', {}, keys.map((k, i) => { const d = L.days.get(k), m = L.menus.get(k); return h('div.map', {}, h('span', {}, H.dayText(k), h('small', {}, ' ' + [d && plural(Math.round(H.dayTotal(d)), 'student'), m && 'menus', ((d && d.sample) || (m && m.sample)) && 'sample'].filter(Boolean).join(', '))), h('button.btn.link', { id: 'dRm' + i, 'aria-label': `Remove ${H.dayText(k)}`, onclick: () => { L.remove(k); this.save(); this.settle(); this.refresh(); } }, 'Remove')); })),
            this.confirm ? h('div.note.gold', {}, h('p', {}, 'Delete all saved attendance, menus and matches from this browser? This cannot be undone.'), h('div.row', { style: 'margin-top:8px' }, h('button.btn.small', { id: 'dYes', onclick: () => { this.confirm = false; L.clear(); this.save(); this.message = 'Everything was deleted.'; this.settle(); this.refresh(); } }, 'Delete everything'), h('button.btn.small', { onclick: () => { this.confirm = false; this.draw(); } }, 'Keep it'))) : h('div', {}, h('button.btn.small', { id: 'dDel', onclick: () => { this.confirm = true; this.draw(); } }, 'Delete all saved data'))] : [];
        const el = this.fold('stored', `Saved data (${plural(keys.length, 'day')})`, body); el.addEventListener('toggle', () => { if (el.open && !body.length) this.draw(); }); return el;
    }
};
if (typeof module !== 'undefined') module.exports = HallData;
