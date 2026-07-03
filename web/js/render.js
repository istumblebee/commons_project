// render.js - canvas drawing: floorplan underlay, layout shapes, agents, overlays
'use strict';

const Render = {
    canvas: null, ctx: null,
    view: { x: 0, y: 0, scale: 0.35 },  // world -> screen: (wx - x) * scale
    img: null, imgLoaded: false,
    showHeat: false, showGrid: false, showSeats: true, showLabels: true,

    init(canvas) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.loadImage();
        this.fit();
    },

    loadImage() {
        const src = Layout.data.image.src;
        this.img = new Image();
        this.imgLoaded = false;
        this.img.onload = () => { this.imgLoaded = true; };
        this.img.onerror = () => { this.imgLoaded = false; };
        this.img.src = src;
    },

    fit() {
        const d = Layout.data;
        const sw = this.canvas.width, sh = this.canvas.height;
        this.view.scale = Math.min(sw / d.world.width, sh / d.world.height) * 0.97;
        this.view.x = (d.world.width - sw / this.view.scale) / 2;
        this.view.y = (d.world.height - sh / this.view.scale) / 2;
    },

    toScreen(wx, wy) { return { x: (wx - this.view.x) * this.view.scale, y: (wy - this.view.y) * this.view.scale }; },
    toWorld(sx, sy) { return { x: sx / this.view.scale + this.view.x, y: sy / this.view.scale + this.view.y }; },

    draw() {
        const ctx = this.ctx, v = this.view, d = Layout.data;
        const W = this.canvas.width, H = this.canvas.height;
        ctx.fillStyle = '#14141d';
        ctx.fillRect(0, 0, W, H);

        ctx.save();
        ctx.scale(v.scale, v.scale);
        ctx.translate(-v.x, -v.y);

        // floorplan image
        if (this.imgLoaded && d.image.visible) {
            ctx.globalAlpha = d.image.opacity;
            ctx.drawImage(this.img, 0, 0, d.world.width, d.world.height);
            ctx.globalAlpha = 1;
        } else {
            ctx.fillStyle = '#23232f';
            ctx.fillRect(0, 0, d.world.width, d.world.height);
        }

        if (this.showGrid) this.drawNavGrid(ctx);

        // walls
        ctx.fillStyle = 'rgba(95, 115, 160, 0.28)';
        ctx.strokeStyle = 'rgba(130, 150, 195, 0.7)';
        ctx.lineWidth = 2 / v.scale;
        for (const w of d.walls) {
            if (w.kind === 'line') {
                ctx.save();
                ctx.strokeStyle = 'rgba(95, 115, 160, 0.45)';
                ctx.lineWidth = w.thick || 30;
                ctx.lineCap = 'round';
                ctx.beginPath();
                ctx.moveTo(w.pts[0].x, w.pts[0].y);
                for (let i = 1; i < w.pts.length; i++) ctx.lineTo(w.pts[i].x, w.pts[i].y);
                ctx.stroke();
                ctx.restore();
            } else {
                ctx.fillRect(w.x, w.y, w.w, w.h);
                ctx.strokeRect(w.x, w.y, w.w, w.h);
            }
        }

        // tables + seats
        for (const t of d.tables) {
            ctx.fillStyle = 'rgba(140, 110, 70, 0.45)';
            ctx.strokeStyle = 'rgba(200, 170, 120, 0.8)';
            ctx.lineWidth = 2 / v.scale;
            ctx.fillRect(t.x, t.y, t.w, t.h);
            ctx.strokeRect(t.x, t.y, t.w, t.h);
        }
        if (this.showSeats && Sim.seats.length) {
            for (const s of Sim.seats) {
                ctx.fillStyle = s.taken ? 'rgba(255,120,120,0.85)' : 'rgba(120,200,140,0.5)';
                ctx.beginPath();
                ctx.arc(s.x, s.y, 6, 0, Math.PI * 2);
                ctx.fill();
            }
        }

        // stations + queue paths
        for (const s of d.stations) {
            ctx.fillStyle = this.hexA(s.color, 0.45);
            ctx.strokeStyle = s.color;
            ctx.lineWidth = 3 / v.scale;
            ctx.fillRect(s.x, s.y, s.w, s.h);
            ctx.strokeRect(s.x, s.y, s.w, s.h);
            this.drawQueuePath(ctx, s);
            if (this.showLabels) {
                ctx.fillStyle = '#fff';
                ctx.font = `bold ${Math.max(20, 15 / v.scale)}px system-ui, sans-serif`;
                ctx.textAlign = 'center';
                ctx.shadowColor = '#000'; ctx.shadowBlur = 6;
                const rt = Sim.rt.get(s.id);
                const q = rt ? rt.queue.length : 0;
                ctx.fillText(`${s.name}${q ? ' (' + q + ')' : ''}`, s.x + s.w / 2, s.y - 10);
                ctx.shadowBlur = 0;
            }
        }

        if (this.showHeat) this.drawHeatmap(ctx);

        // entrances / exits
        for (const e of d.entrances) this.drawMarker(ctx, e.x, e.y, '#3ddc55', 'IN');
        for (const e of d.exits) this.drawMarker(ctx, e.x, e.y, '#ff7043', 'OUT');

        // agents
        const R = Layout.agentRadius();
        for (const a of Sim.students) {
            ctx.beginPath();
            ctx.arc(a.x, a.y, R, 0, Math.PI * 2);
            ctx.fillStyle = a.color();
            ctx.fill();
            if (a.state === 'IN_QUEUE' || a.state === 'TO_QUEUE') {
                ctx.strokeStyle = '#ffcc00';
                ctx.lineWidth = 3 / v.scale;
                ctx.stroke();
            } else if (a.state === 'EATING') {
                ctx.strokeStyle = 'rgba(255,255,255,0.5)';
                ctx.lineWidth = 2 / v.scale;
                ctx.stroke();
            }
        }

        // editor decorations (selection, handles) drawn on top
        if (typeof Editor !== 'undefined' && App.mode === 'edit') Editor.drawOverlay(ctx, v);

        ctx.restore();
    },

    drawQueuePath(ctx, s) {
        const pts = s.queue;
        if (!pts || pts.length < 1) return;
        ctx.save();
        ctx.strokeStyle = this.hexA(s.color, 0.9);
        ctx.setLineDash([14, 10]);
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
        ctx.stroke();
        ctx.setLineDash([]);
        // arrowhead at serve point (people walk toward pts[0])
        if (pts.length >= 2) {
            const a = pts[1], b = pts[0];
            const ang = Math.atan2(b.y - a.y, b.x - a.x);
            ctx.fillStyle = s.color;
            ctx.beginPath();
            ctx.moveTo(b.x, b.y);
            ctx.lineTo(b.x - 18 * Math.cos(ang - 0.45), b.y - 18 * Math.sin(ang - 0.45));
            ctx.lineTo(b.x - 18 * Math.cos(ang + 0.45), b.y - 18 * Math.sin(ang + 0.45));
            ctx.fill();
        }
        ctx.restore();
    },

    drawMarker(ctx, x, y, color, label) {
        ctx.save();
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(x, y, 18, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#000';
        ctx.font = 'bold 15px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, x, y);
        ctx.restore();
    },

    drawHeatmap(ctx) {
        if (!Sim.heat) return;
        let max = 0;
        for (let i = 0; i < Sim.heat.length; i++) if (Sim.heat[i] > max) max = Sim.heat[i];
        if (max <= 0) return;
        const c = Sim.heatCell;
        for (let r = 0; r < Sim.heatRows; r++) {
            for (let col = 0; col < Sim.heatCols; col++) {
                const v = Sim.heat[r * Sim.heatCols + col];
                if (v <= 0) continue;
                const t = Math.pow(v / max, 0.5);
                ctx.fillStyle = `rgba(${Math.round(255 * t)}, ${Math.round(60 * (1 - t))}, 0, ${0.55 * t})`;
                ctx.fillRect(col * c, r * c, c, c);
            }
        }
    },

    drawNavGrid(ctx) {
        if (!Nav.ready) return;
        ctx.fillStyle = 'rgba(255, 0, 80, 0.25)';
        for (let r = 0; r < Nav.rows; r++) {
            for (let c = 0; c < Nav.cols; c++) {
                if (Nav.blocked[r * Nav.cols + c])
                    ctx.fillRect(c * Nav.cell, r * Nav.cell, Nav.cell, Nav.cell);
            }
        }
    },

    hexA(hex, a) {
        const m = /^#?([0-9a-f]{6})$/i.exec(hex);
        if (!m) return hex;
        const n = parseInt(m[1], 16);
        return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
    }
};
