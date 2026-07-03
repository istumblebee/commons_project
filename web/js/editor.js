// editor.js - layout editing: draw stations/tables/walls, drag queue paths,
// place entrances/exits, and edit properties (menus, service times, ...).
'use strict';

const Editor = {
    tool: 'select',
    selection: null,      // {type, obj}
    drag: null,           // active drag descriptor
    pendingLine: null,    // wall-line under construction
    HANDLE: 14,           // world px handle radius (scaled by zoom in checks)

    setTool(t) {
        this.tool = t;
        if (t !== 'wallline') this.pendingLine = null;
        App.updateToolButtons();
        App.setHint(this.toolHint());
    },
    toolHint() {
        switch (this.tool) {
            case 'select': return 'Click to select. Drag to move. Drag corner squares to resize. Del to delete.';
            case 'station': return 'Drag a rectangle over a serving counter. A queue path is auto-added - reshape it with the Queue tool.';
            case 'table': return 'Drag a rectangle over a table. Seats generate automatically around it.';
            case 'wall': return 'Drag a rectangle over anything students must walk around.';
            case 'wallline': return 'Click to add points along a wall. Double-click (or Enter) to finish, Esc to cancel.';
            case 'entrance': return 'Click where students enter the venue.';
            case 'exit': return 'Click where students leave the venue.';
            case 'queue': return 'Select a station first, then drag its queue points. Click to add a point at the end. Right-click a point to remove it. The arrow marks the serving end - lines can turn corners.';
            default: return '';
        }
    },

    // ---------- hit testing ----------
    hitHandleR() { return Math.max(10, this.HANDLE / Render.view.scale); },

    hitQueuePoint(w, station) {
        if (!station) return -1;
        const r = this.hitHandleR() * 1.4;
        for (let i = 0; i < station.queue.length; i++) {
            if (U.dist(w.x, w.y, station.queue[i].x, station.queue[i].y) < r) return i;
        }
        return -1;
    },
    hitCorner(w, o) {
        const r = this.hitHandleR() * 1.4;
        const corners = [
            { cx: o.x, cy: o.y, k: 'tl' }, { cx: o.x + o.w, cy: o.y, k: 'tr' },
            { cx: o.x, cy: o.y + o.h, k: 'bl' }, { cx: o.x + o.w, cy: o.y + o.h, k: 'br' }
        ];
        for (const c of corners) if (U.dist(w.x, w.y, c.cx, c.cy) < r) return c.k;
        return null;
    },
    hitTest(w) {
        const d = Layout.data, r = this.hitHandleR() * 1.6;
        for (const e of d.entrances) if (U.dist(w.x, w.y, e.x, e.y) < r) return { type: 'entrance', obj: e };
        for (const e of d.exits) if (U.dist(w.x, w.y, e.x, e.y) < r) return { type: 'exit', obj: e };
        for (const s of d.stations) if (U.pointInRect(w.x, w.y, s)) return { type: 'station', obj: s };
        for (const t of d.tables) if (U.pointInRect(w.x, w.y, t)) return { type: 'table', obj: t };
        for (const wl of d.walls) {
            if (wl.kind === 'rect') { if (U.pointInRect(w.x, w.y, wl)) return { type: 'wall', obj: wl }; }
            else {
                for (let i = 1; i < wl.pts.length; i++) {
                    if (this.distToSeg(w, wl.pts[i - 1], wl.pts[i]) < (wl.thick || 30) / 2 + 8)
                        return { type: 'wall', obj: wl };
                }
            }
        }
        return null;
    },
    distToSeg(p, a, b) {
        const dx = b.x - a.x, dy = b.y - a.y;
        const len2 = dx * dx + dy * dy;
        const t = len2 ? U.clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / len2, 0, 1) : 0;
        return U.dist(p.x, p.y, a.x + dx * t, a.y + dy * t);
    },

    // ---------- mouse events (world coords) ----------
    onDown(w, ev) {
        if (this.tool === 'select') {
            // corner resize on current selection
            const sel = this.selection;
            if (sel && (sel.type === 'station' || sel.type === 'table' || (sel.type === 'wall' && sel.obj.kind === 'rect'))) {
                const k = this.hitCorner(w, sel.obj);
                if (k) { this.drag = { mode: 'resize', corner: k, obj: sel.obj }; return; }
            }
            // queue point drag on selected station
            if (sel && sel.type === 'station') {
                const qi = this.hitQueuePoint(w, sel.obj);
                if (qi >= 0) { this.drag = { mode: 'qpt', obj: sel.obj, idx: qi }; return; }
            }
            // wall line point drag
            if (sel && sel.type === 'wall' && sel.obj.kind === 'line') {
                for (let i = 0; i < sel.obj.pts.length; i++) {
                    if (U.dist(w.x, w.y, sel.obj.pts[i].x, sel.obj.pts[i].y) < this.hitHandleR() * 1.4) {
                        this.drag = { mode: 'linept', obj: sel.obj, idx: i };
                        return;
                    }
                }
            }
            const hit = this.hitTest(w);
            this.select(hit);
            if (hit) {
                if (hit.type === 'entrance' || hit.type === 'exit')
                    this.drag = { mode: 'movept', obj: hit.obj, ox: hit.obj.x - w.x, oy: hit.obj.y - w.y };
                else if (hit.obj.kind === 'line')
                    this.drag = { mode: 'moveline', obj: hit.obj, sx: w.x, sy: w.y, orig: hit.obj.pts.map(p => ({ ...p })) };
                else {
                    const extra = hit.type === 'station' ? { qorig: hit.obj.queue.map(p => ({ ...p })) } : {};
                    this.drag = { mode: 'move', obj: hit.obj, ox: hit.obj.x - w.x, oy: hit.obj.y - w.y, sx: w.x, sy: w.y, ...extra };
                }
            }
            return;
        }
        if (this.tool === 'station' || this.tool === 'table' || this.tool === 'wall') {
            this.drag = { mode: 'create', kind: this.tool, x0: w.x, y0: w.y, x1: w.x, y1: w.y };
            return;
        }
        if (this.tool === 'wallline') {
            if (!this.pendingLine) this.pendingLine = { pts: [{ x: w.x, y: w.y }], thick: 30 };
            else this.pendingLine.pts.push({ x: w.x, y: w.y });
            return;
        }
        if (this.tool === 'entrance') {
            Layout.data.entrances.push({ id: U.uid(), x: w.x, y: w.y, name: 'Entrance', weight: 1 });
            Layout.changed(); this.setTool('select');
            return;
        }
        if (this.tool === 'exit') {
            Layout.data.exits.push({ id: U.uid(), x: w.x, y: w.y, name: 'Exit' });
            Layout.changed(); this.setTool('select');
            return;
        }
        if (this.tool === 'queue') {
            const sel = this.selection;
            if (!sel || sel.type !== 'station') {
                const hit = this.hitTest(w);
                if (hit && hit.type === 'station') this.select(hit);
                else App.setHint('Queue tool: select a station first (click one).');
                return;
            }
            const qi = this.hitQueuePoint(w, sel.obj);
            if (qi >= 0) {
                if (ev.button === 2) { // right-click delete (keep >= 2 points)
                    if (sel.obj.queue.length > 2) { sel.obj.queue.splice(qi, 1); Layout.changed(); }
                } else this.drag = { mode: 'qpt', obj: sel.obj, idx: qi };
            } else if (ev.button === 0) {
                sel.obj.queue.push({ x: w.x, y: w.y });
                Layout.changed();
            }
        }
    },

    onMove(w) {
        const d = this.drag;
        if (!d) return;
        switch (d.mode) {
            case 'create': d.x1 = w.x; d.y1 = w.y; break;
            case 'move': {
                const nx = w.x + d.ox, ny = w.y + d.oy;
                if (d.qorig) { // stations carry their queue along
                    const dx = nx - (d.sx + d.ox), dy = ny - (d.sy + d.oy);
                    d.obj.queue = d.qorig.map(p => ({ x: p.x + dx, y: p.y + dy }));
                }
                d.obj.x = nx; d.obj.y = ny;
                break;
            }
            case 'movept': d.obj.x = w.x + d.ox; d.obj.y = w.y + d.oy; break;
            case 'moveline': {
                const dx = w.x - d.sx, dy = w.y - d.sy;
                d.obj.pts = d.orig.map(p => ({ x: p.x + dx, y: p.y + dy }));
                break;
            }
            case 'linept': d.obj.pts[d.idx].x = w.x; d.obj.pts[d.idx].y = w.y; break;
            case 'qpt': d.obj.queue[d.idx].x = w.x; d.obj.queue[d.idx].y = w.y; break;
            case 'resize': {
                const o = d.obj;
                const x2 = o.x + o.w, y2 = o.y + o.h;
                if (d.corner.includes('l')) { o.w = x2 - w.x; o.x = w.x; } else o.w = w.x - o.x;
                if (d.corner.includes('t')) { o.h = y2 - w.y; o.y = w.y; } else o.h = w.y - o.y;
                if (o.w < 10) o.w = 10;
                if (o.h < 10) o.h = 10;
                break;
            }
        }
    },

    onUp(w) {
        const d = this.drag;
        this.drag = null;
        if (!d) return;
        if (d.mode === 'create') {
            const x = Math.min(d.x0, d.x1), y = Math.min(d.y0, d.y1);
            const wd = Math.abs(d.x1 - d.x0), h = Math.abs(d.y1 - d.y0);
            if (wd < 15 || h < 15) return; // too small, ignore
            if (d.kind === 'station') {
                const s = Layout.makeStation(x, y, wd, h, {
                    name: 'New Station', color: U.choice(['#4fc3f7', '#ff5ad5', '#3ddc55', '#ffd166', '#9b59f0']),
                    menu: [{ name: 'Menu Item', veg: 'meat', gf: false, halal: false, pop: 1 }]
                });
                Layout.data.stations.push(s);
                this.select({ type: 'station', obj: s });
                this.setTool('select');
            } else if (d.kind === 'table') {
                const t = Layout.makeTable(x, y, wd, h, 0);
                Layout.data.tables.push(t);
                this.select({ type: 'table', obj: t });
                this.setTool('select');
            } else {
                const wl = Layout.makeWallRect(x, y, wd, h);
                Layout.data.walls.push(wl);
                this.select({ type: 'wall', obj: wl });
            }
        }
        Layout.changed();
    },

    onDblClick() {
        if (this.tool === 'wallline' && this.pendingLine) this.finishLine();
    },
    finishLine() {
        if (this.pendingLine && this.pendingLine.pts.length >= 2) {
            Layout.data.walls.push(Layout.makeWallLine(this.pendingLine.pts, this.pendingLine.thick));
            Layout.changed();
        }
        this.pendingLine = null;
    },

    onKey(ev) {
        if (ev.key === 'Escape') { this.pendingLine = null; this.select(null); }
        if (ev.key === 'Enter' && this.tool === 'wallline') this.finishLine();
        if ((ev.key === 'Delete' || ev.key === 'Backspace') && this.selection) {
            const { type, obj } = this.selection;
            const d = Layout.data;
            if (type === 'station') d.stations = d.stations.filter(s => s !== obj);
            if (type === 'table') d.tables = d.tables.filter(t => t !== obj);
            if (type === 'wall') d.walls = d.walls.filter(x => x !== obj);
            if (type === 'entrance') d.entrances = d.entrances.filter(x => x !== obj);
            if (type === 'exit') d.exits = d.exits.filter(x => x !== obj);
            this.select(null);
            Layout.changed();
            ev.preventDefault();
        }
    },

    select(hit) {
        this.selection = hit;
        this.renderProps();
    },

    // ---------- selection overlay ----------
    drawOverlay(ctx, v) {
        const lw = 2 / v.scale, hr = this.hitHandleR();
        if (this.pendingLine) {
            ctx.strokeStyle = '#ffe14d';
            ctx.lineWidth = this.pendingLine.thick;
            ctx.lineCap = 'round';
            ctx.globalAlpha = 0.6;
            ctx.beginPath();
            const pts = this.pendingLine.pts;
            ctx.moveTo(pts[0].x, pts[0].y);
            for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
            ctx.stroke();
            ctx.globalAlpha = 1;
        }
        if (this.drag && this.drag.mode === 'create') {
            const d = this.drag;
            ctx.strokeStyle = '#ffe14d';
            ctx.lineWidth = lw * 2;
            ctx.setLineDash([10, 8]);
            ctx.strokeRect(Math.min(d.x0, d.x1), Math.min(d.y0, d.y1), Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0));
            ctx.setLineDash([]);
        }
        const sel = this.selection;
        if (!sel) return;
        ctx.strokeStyle = '#ffe14d';
        ctx.lineWidth = lw * 2;
        const o = sel.obj;
        if (sel.type === 'entrance' || sel.type === 'exit') {
            ctx.beginPath(); ctx.arc(o.x, o.y, 26, 0, Math.PI * 2); ctx.stroke();
        } else if (o.kind === 'line') {
            for (const p of o.pts) {
                ctx.fillStyle = '#ffe14d';
                ctx.beginPath(); ctx.arc(p.x, p.y, hr * 0.7, 0, Math.PI * 2); ctx.fill();
            }
        } else {
            ctx.setLineDash([12, 8]);
            ctx.strokeRect(o.x, o.y, o.w, o.h);
            ctx.setLineDash([]);
            ctx.fillStyle = '#ffe14d';
            for (const [cx, cy] of [[o.x, o.y], [o.x + o.w, o.y], [o.x, o.y + o.h], [o.x + o.w, o.y + o.h]])
                ctx.fillRect(cx - hr / 2, cy - hr / 2, hr, hr);
            if (sel.type === 'station') {
                // queue point handles
                for (let i = 0; i < o.queue.length; i++) {
                    const p = o.queue[i];
                    ctx.fillStyle = i === 0 ? '#ff5050' : '#ffe14d';
                    ctx.beginPath(); ctx.arc(p.x, p.y, hr * 0.7, 0, Math.PI * 2); ctx.fill();
                }
            }
        }
    },

    // ---------- properties panel ----------
    renderProps() {
        const el = document.getElementById('props');
        const sel = this.selection;
        if (!sel) { el.innerHTML = '<div class="hint">Nothing selected.</div>'; return; }
        const o = sel.obj;
        let html = `<div class="props-title">${U.escapeHtml(this.typeLabel(sel))}</div>`;
        const num = (label, key, step) =>
            `<label>${label}<input type="number" step="${step || 1}" data-k="${key}" value="${o[key] ?? 0}"></label>`;
        if (sel.type === 'station') {
            html += `<label>Name<input type="text" data-k="name" value="${U.escapeHtml(o.name)}"></label>`;
            html += `<label>Color<input type="color" data-k="color" value="${o.color}"></label>`;
            html += num('Servers', 'servers');
            html += num('Service time avg (sec/person)', 'serviceMean');
            html += num('Service time spread (sd)', 'serviceSd');
            html += `<label class="row"><input type="checkbox" data-k="isDishReturn" ${o.isDishReturn ? 'checked' : ''}> Dish return</label>`;
            html += `<label class="row"><input type="checkbox" data-k="isDessert" ${o.isDessert ? 'checked' : ''}> Dessert station</label>`;
            html += `<label>Menu <span class="hint">(one item per line:<br>Name | vegan/vegetarian/meat, gf, halal, pop=2)</span>
                     <textarea data-k="__menu" rows="6">${U.escapeHtml(this.menuToText(o.menu))}</textarea></label>`;
            html += `<div class="hint">Queue path: ${o.queue.length} points. Use the <b>Queue</b> tool to reshape it - the red dot is the serving end.</div>`;
        } else if (sel.type === 'table') {
            html += num('Seats (0 = auto)', 'seats');
            html += `<div class="hint">${Layout.seatsForTable(o).length} seats generated.</div>`;
        } else if (sel.type === 'wall' && o.kind === 'line') {
            html += num('Thickness (px)', 'thick');
        } else if (sel.type === 'entrance') {
            html += `<label>Name<input type="text" data-k="name" value="${U.escapeHtml(o.name || '')}"></label>`;
            html += num('Arrival share (weight)', 'weight');
        } else if (sel.type === 'exit') {
            html += `<label>Name<input type="text" data-k="name" value="${U.escapeHtml(o.name || '')}"></label>`;
        }
        html += `<button class="btn danger" id="btn-del-sel">Delete (Del)</button>`;
        el.innerHTML = html;

        el.querySelectorAll('[data-k]').forEach(inp => {
            inp.addEventListener('input', () => {
                const k = inp.dataset.k;
                if (k === '__menu') o.menu = this.textToMenu(inp.value);
                else if (inp.type === 'checkbox') o[k] = inp.checked;
                else if (inp.type === 'number') o[k] = +inp.value;
                else o[k] = inp.value;
                Layout.changed();
            });
        });
        document.getElementById('btn-del-sel').addEventListener('click', () => {
            this.onKey({ key: 'Delete', preventDefault() {} });
        });
    },
    typeLabel(sel) {
        if (sel.type === 'station') return sel.obj.isDishReturn ? 'Dish Return' : 'Station: ' + sel.obj.name;
        if (sel.type === 'wall') return sel.obj.kind === 'line' ? 'Wall (line)' : 'Wall (rect)';
        return sel.type[0].toUpperCase() + sel.type.slice(1);
    },

    menuToText(menu) {
        return (menu || []).map(it => {
            const parts = [it.veg || 'meat'];
            if (it.gf) parts.push('gf');
            if (it.halal) parts.push('halal');
            if (it.pop && it.pop !== 1) parts.push('pop=' + it.pop);
            return `${it.name} | ${parts.join(', ')}`;
        }).join('\n');
    },
    textToMenu(text) {
        const out = [];
        for (const line of text.split('\n')) {
            if (!line.trim()) continue;
            const [name, rest] = line.split('|');
            const it = { name: (name || '').trim() || 'Item', veg: 'meat', gf: false, halal: false, pop: 1 };
            for (const tok of (rest || '').split(',').map(s => s.trim().toLowerCase())) {
                if (tok === 'vegan' || tok === 'vegetarian' || tok === 'meat') it.veg = tok;
                else if (tok === 'gf' || tok === 'gluten-free' || tok === 'glutenfree') it.gf = true;
                else if (tok === 'halal') it.halal = true;
                else if (tok.startsWith('pop=')) it.pop = +tok.slice(4) || 1;
            }
            out.push(it);
        }
        return out;
    }
};
