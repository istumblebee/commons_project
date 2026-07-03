// layout.js - layout data model, defaults, persistence
// World coordinate system == floorplan image pixels (one source of truth).
'use strict';

const Layout = {
    STORAGE_KEY: 'diningSim.layout.v2',
    SETTINGS_KEY: 'diningSim.settings.v2',

    data: null,     // current layout (see schema below)
    settings: null, // simulation settings
    onChange: [],   // listeners (nav rebuild, autosave, ...)

    /* Schema:
    layout = {
      world: { width, height, pxPerMeter },
      image: { src, opacity, visible },
      walls: [ {id, kind:'rect', x,y,w,h} | {id, kind:'line', pts:[{x,y}..], thick} ],
      stations: [ {id, name, color, x,y,w,h, servers, serviceMean, serviceSd,
                   isDishReturn, isDessert, queue:[{x,y}..],  // queue[0] = serve point
                   menu: [{name, veg:'vegan'|'vegetarian'|'meat', gf, halal, pop}] } ],
      tables: [ {id, x,y,w,h, seats} ],   // seats=0 -> auto from perimeter
      entrances: [ {id, x,y, name, weight} ],
      exits: [ {id, x,y, name} ]
    } */

    init() {
        this.data = this.loadLocal(this.STORAGE_KEY) || this.defaultLayout();
        this.settings = Object.assign(this.defaultSettings(), this.loadLocal(this.SETTINGS_KEY) || {});
        this.migrate();
    },

    migrate() {
        // Fill any missing fields so older saved layouts keep working.
        const d = this.data;
        d.world = Object.assign({ width: 3125, height: 2600, pxPerMeter: 50 }, d.world);
        d.image = Object.assign({ src: '../assets/floorplan.png', opacity: 0.85, visible: true }, d.image);
        for (const k of ['walls', 'stations', 'tables', 'entrances', 'exits']) if (!d[k]) d[k] = [];
        for (const s of d.stations) {
            if (!s.menu) s.menu = [];
            if (!s.queue || s.queue.length < 2) s.queue = this.defaultQueueFor(s);
            if (!s.servers) s.servers = 1;
        }
    },

    defaultSettings() {
        return {
            openTime: '11:00',
            durationMin: 180,
            binMin: 15,
            // students per minute per 15-min bin (editable / CSV-importable)
            arrivalRates: [2, 3, 5, 8, 10, 9, 7, 5, 4, 3, 2, 1],
            dietMix: { omnivore: 62, vegetarian: 14, vegan: 8, halal: 9, glutenfree: 7 }, // percent
            pDecisive: 0.55,    // go straight to a preferred station vs. browse first
            pDessert: 0.25,     // chance of dessert after dish return
            pSeconds: 0.08,     // chance of going back for another plate
            eatMinMin: 10, eatMaxMin: 20,
            walkSpeed: 1.3,     // m/s
            patienceMin: 10,    // avg minutes willing to queue before bailing
        };
    },

    metersToPx(m) { return m * ((this.data && this.data.world.pxPerMeter) || 50); },

    // ---- geometry helpers ----
    seatSpacing() { return this.metersToPx(0.62); },
    queueSpacing() { return this.metersToPx(0.55); },
    agentRadius() { return this.metersToPx(0.22); },

    // Generate seat positions around a table rect perimeter.
    seatsForTable(t) {
        const gap = this.seatSpacing(), off = this.metersToPx(0.38);
        const pts = [];
        const sides = [
            { x0: t.x, y0: t.y - off, x1: t.x + t.w, y1: t.y - off },                 // top
            { x0: t.x, y0: t.y + t.h + off, x1: t.x + t.w, y1: t.y + t.h + off },     // bottom
            { x0: t.x - off, y0: t.y, x1: t.x - off, y1: t.y + t.h },                 // left
            { x0: t.x + t.w + off, y0: t.y, x1: t.x + t.w + off, y1: t.y + t.h }      // right
        ];
        for (const s of sides) {
            const len = U.dist(s.x0, s.y0, s.x1, s.y1);
            const n = Math.floor(len / gap);
            for (let i = 0; i < n; i++) {
                const tt = (i + 0.5) / n;
                pts.push({ x: U.lerp(s.x0, s.x1, tt), y: U.lerp(s.y0, s.y1, tt) });
            }
        }
        if (t.seats > 0 && pts.length > t.seats) {
            // sample evenly down to the requested count
            const out = [];
            for (let i = 0; i < t.seats; i++) out.push(pts[Math.floor(i * pts.length / t.seats)]);
            return out;
        }
        return pts;
    },

    // Default queue path: extends from the bottom-center of the station, downward.
    defaultQueueFor(s) {
        const cx = s.x + s.w / 2, gap = this.metersToPx(0.5);
        return [
            { x: cx, y: s.y + s.h + gap },
            { x: cx, y: s.y + s.h + gap + this.metersToPx(4) }
        ];
    },

    // ---- factories ----
    makeStation(x, y, w, h, props) {
        const s = Object.assign({
            id: U.uid(), name: 'Station', color: '#4fc3f7',
            x, y, w, h, servers: 1, serviceMean: 45, serviceSd: 15,
            isDishReturn: false, isDessert: false, menu: [], queue: null
        }, props || {});
        if (!s.queue) s.queue = this.defaultQueueFor(s);
        return s;
    },
    makeTable(x, y, w, h, seats) { return { id: U.uid(), x, y, w, h, seats: seats || 0 }; },
    makeWallRect(x, y, w, h) { return { id: U.uid(), kind: 'rect', x, y, w, h }; },
    makeWallLine(pts, thick) { return { id: U.uid(), kind: 'line', pts, thick: thick || 30 }; },

    // ---- persistence ----
    loadLocal(key) {
        try { const s = localStorage.getItem(key); return s ? JSON.parse(s) : null; }
        catch (e) { return null; }
    },
    save() {
        try {
            localStorage.setItem(this.STORAGE_KEY, JSON.stringify(this.data));
            localStorage.setItem(this.SETTINGS_KEY, JSON.stringify(this.settings));
        } catch (e) { /* quota - ignore */ }
    },
    changed() {
        this.save();
        for (const fn of this.onChange) fn();
    },
    exportJSON() {
        return JSON.stringify({ layout: this.data, settings: this.settings }, null, 2);
    },
    importJSON(text) {
        const obj = JSON.parse(text);
        if (obj.layout) {
            this.data = obj.layout;
            if (obj.settings) this.settings = Object.assign(this.defaultSettings(), obj.settings);
        } else if (obj.world) {
            this.data = obj; // bare layout
        } else throw new Error('Unrecognized layout file');
        this.migrate();
        this.changed();
    },
    resetToDefault() {
        this.data = this.defaultLayout();
        this.settings = this.defaultSettings();
        this.changed();
    },

    // ================= DEFAULT LAYOUT =================
    // Traced from assets/floorplan.png (3125 x 2600 px). Rough pass - refine in the editor.
    defaultLayout() {
        const M = [
            { name: 'Grill (Featured)', color: '#3ddc55', x: 1495, y: 1583, w: 333, h: 47, servers: 2, serviceMean: 55, serviceSd: 18,
              queueDir: 'down-left',
              menu: [
                { name: 'Cheeseburger', veg: 'meat', gf: false, halal: false, pop: 3 },
                { name: 'Grilled Chicken Sandwich', veg: 'meat', gf: false, halal: true, pop: 2 },
                { name: 'Veggie Burger', veg: 'vegan', gf: false, halal: true, pop: 1 },
                { name: 'Fries', veg: 'vegan', gf: true, halal: true, pop: 2 }
              ] },
            { name: 'Stir Fry', color: '#ff5ad5', x: 1164, y: 1583, w: 195, h: 47, servers: 1, serviceMean: 80, serviceSd: 25,
              queueDir: 'down',
              menu: [
                { name: 'Chicken Stir Fry', veg: 'meat', gf: true, halal: true, pop: 3 },
                { name: 'Tofu Stir Fry', veg: 'vegan', gf: true, halal: true, pop: 2 }
              ] },
            { name: 'Pasta', color: '#3b6cf0', x: 1978, y: 1583, w: 225, h: 47, servers: 1, serviceMean: 70, serviceSd: 20,
              queueDir: 'down-right',
              menu: [
                { name: 'Chicken Alfredo', veg: 'meat', gf: false, halal: false, pop: 3 },
                { name: 'Marinara Penne', veg: 'vegan', gf: false, halal: true, pop: 2 },
                { name: 'GF Pasta Marinara', veg: 'vegan', gf: true, halal: true, pop: 1 }
              ] },
            { name: 'Salad Bar', color: '#39d5e8', x: 1427, y: 1966, w: 520, h: 90, servers: 4, serviceMean: 60, serviceSd: 25,
              queueDir: 'down-left',
              menu: [
                { name: 'Build-Your-Own Salad', veg: 'vegan', gf: true, halal: true, pop: 3 },
                { name: 'Grilled Chicken Topper', veg: 'meat', gf: true, halal: true, pop: 1 }
              ] },
            { name: 'True Balance', color: '#9b59f0', x: 1340, y: 1916, w: 55, h: 50, servers: 1, serviceMean: 50, serviceSd: 15,
              queueDir: 'down',
              menu: [
                { name: 'Allergen-Free Plate', veg: 'vegan', gf: true, halal: true, pop: 2 }
              ] },
        ];
        const walls = [];
        const W = (x, y, w, h) => walls.push(this.makeWallRect(x, y, w, h));

        // --- back-of-house / kitchen blocks (black on plan) ---
        W(1500, 1625, 328, 250);  // central kitchen behind grill (aisle left above salad bar)
        W(1156, 1625, 164, 290);  // left kitchen block (behind stir fry)
        W(2023, 1625, 164, 422);  // right kitchen block (behind pasta)
        W(1313, 1630, 47, 183);   // stir fry counter leg
        W(1978, 1630, 47, 183);   // pasta counter leg
        W(805, 1640, 336, 437);   // restrooms / service rooms (bottom-left of stations)
        W(2250, 1688, 190, 360);  // room below dish return
        W(750, 2078, 1690, 480);  // entire back-of-house band along the bottom

        // --- upper-floor structures ---
        W(320, 219, 250, 281);    // top-left booth room 1
        W(586, 242, 273, 156);    // top-left booth room 2
        W(633, 414, 242, 297);    // top-left booth room 3
        W(352, 531, 258, 148);    // top-left booth room 4
        W(1164, 164, 492, 148);   // private dining rooms (top center)
        W(1672, 375, 890, 340);   // big black region (top right)
        W(789, 773, 172, 430);    // central stairwells
        W(1050, 700, 90, 90);     // round column
        W(2375, 719, 219, 484);   // right stairwell
        W(2560, 266, 550, 930);   // right-side rooms (off-limits)
        W(2530, 1690, 580, 750);  // bottom-right rooms (off-limits)

        // --- building boundary (slanted outline) ---
        walls.push(this.makeWallLine([{ x: 70, y: 86 }, { x: 938, y: 86 }, { x: 3109, y: 156 }], 40));   // top
        walls.push(this.makeWallLine([{ x: 70, y: 86 }, { x: 219, y: 1219 }, { x: 516, y: 2141 }, { x: 750, y: 2531 }], 40)); // left
        walls.push(this.makeWallLine([{ x: 750, y: 2531 }, { x: 3109, y: 2500 }], 40)); // bottom
        walls.push(this.makeWallLine([{ x: 3109, y: 156 }, { x: 3109, y: 2500 }], 40)); // right

        // --- stations ---
        const stations = [];
        for (const m of M) {
            const st = this.makeStation(m.x, m.y, m.w, m.h, {
                name: m.name, color: m.color, servers: m.servers,
                serviceMean: m.serviceMean, serviceSd: m.serviceSd, menu: m.menu, queue: [{ x: 0, y: 0 }]
            });
            st.queue = this.queueForDir(st, m.queueDir);
            stations.push(st);
        }
        // Drinks + ice cream + dish return
        const drinksMenu = [{ name: 'Fountain Drink', veg: 'vegan', gf: true, halal: true, pop: 2 }];
        const iceMenu = [
            { name: 'Soft Serve Cone', veg: 'vegetarian', gf: true, halal: true, pop: 3 },
            { name: 'Vegan Sorbet', veg: 'vegan', gf: true, halal: true, pop: 1 }
        ];
        const dS = this.makeStation(838, 1583, 266, 47, {
            name: 'Drinks South', color: '#f4e93c', servers: 3, serviceMean: 18, serviceSd: 6, menu: drinksMenu
        });
        dS.queue = this.queueForDir(dS, 'down');
        const dN = this.makeStation(930, 320, 70, 300, {
            name: 'Drinks North', color: '#f4e93c', servers: 2, serviceMean: 18, serviceSd: 6, menu: drinksMenu
        });
        dN.queue = [{ x: 1035, y: 470 }, { x: 1035, y: 640 }];
        const iN = this.makeStation(930, 630, 70, 65, {
            name: 'Ice Cream North', color: '#f05050', servers: 1, serviceMean: 35, serviceSd: 10, isDessert: true, menu: iceMenu
        });
        iN.queue = [{ x: 1035, y: 662 }, { x: 1120, y: 662 }, { x: 1120, y: 560 }]; // wraps a corner
        const iS = this.makeStation(764, 1554, 55, 58, {
            name: 'Ice Cream South', color: '#f05050', servers: 1, serviceMean: 35, serviceSd: 10, isDessert: true, menu: iceMenu
        });
        iS.queue = [{ x: 792, y: 1500 }, { x: 700, y: 1500 }, { x: 700, y: 1380 }]; // wraps a corner
        const dish = this.makeStation(2261, 1583, 177, 50, {
            name: 'Dish Return', color: '#ff9d2e', servers: 3, serviceMean: 8, serviceSd: 3, isDishReturn: true, menu: []
        });
        dish.queue = [{ x: 2349, y: 1540 }, { x: 2349, y: 1470 }, { x: 2200, y: 1470 }];
        stations.push(dS, dN, iN, iS, dish);

        // --- tables ---
        const tables = [];
        const T = (x, y, w, h, seats) => tables.push(this.makeTable(x, y, w, h, seats || 0));
        // round-table grid, center of dining room (4 x 3)
        for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++)
            T(1203 + c * 161, 937 + r * 182, 78, 78, 8);
        // long community tables, left side (6)
        const longYs = [758, 867, 1016, 1125, 1273, 1383];
        for (const y of longYs) T(360, y, 390, 44, 16);
        // diagonal row of tables (top center)
        T(1188, 617, 172, 40, 8); T(1391, 648, 172, 40, 8); T(1594, 672, 172, 40, 8);
        T(1797, 695, 172, 40, 8); T(2000, 722, 172, 40, 8);
        // slanted tables, right of round tables
        for (let i = 0; i < 4; i++) T(1789 + i * 102, 867, 60, 200, 10);
        // small square tables (2 rows of 3)
        for (const y of [1094, 1240]) for (const x of [1797, 1938, 2078]) T(x, y, 48, 48, 4);
        // booth strips along the south edge of dining room
        T(1078, 1344, 266, 100, 10); T(1430, 1344, 461, 100, 16); T(1961, 1344, 289, 100, 10);
        // vertical booth strip
        T(1078, 836, 75, 470, 14);
        // bottom-left small tables
        T(555, 1656, 42, 42, 4); T(617, 1766, 42, 42, 4); T(563, 1875, 42, 42, 4); T(625, 1984, 42, 42, 4);

        return {
            world: { width: 3125, height: 2600, pxPerMeter: 50 },
            image: { src: '../assets/floorplan.png', opacity: 0.85, visible: true },
            walls, stations, tables,
            entrances: [{ id: U.uid(), x: 2990, y: 1520, name: 'Main Entrance', weight: 1 }],
            exits: [{ id: U.uid(), x: 2990, y: 1520, name: 'Main Exit' }]
        };
    },

    // Build a queue polyline for a station given a rough direction hint.
    queueForDir(s, dir) {
        const g = 25, L = 220; // gap from counter, initial run length (px)
        const cx = s.x + s.w / 2, cy = s.y + s.h / 2;
        switch (dir) {
            case 'down':       return [{ x: cx, y: s.y - g }, { x: cx, y: s.y - g - L }];
            case 'down-left':  return [{ x: cx, y: s.y - g }, { x: cx - L, y: s.y - g }];
            case 'down-right': return [{ x: cx, y: s.y - g }, { x: cx + L, y: s.y - g }];
            case 'left':       return [{ x: s.x - g, y: cy }, { x: s.x - g - L, y: cy }];
            case 'right':      return [{ x: s.x + s.w + g, y: cy }, { x: s.x + s.w + g + L, y: cy }];
            case 'up':         return [{ x: cx, y: s.y + s.h + g }, { x: cx, y: s.y + s.h + g + L }];
            default:           return this.defaultQueueFor(s);
        }
    }
};
