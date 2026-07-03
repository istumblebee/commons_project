# Web app

Open `index.html` in any modern browser. If your browser blocks the floorplan
image when opening the file directly, serve the repo instead:

```bash
python3 -m http.server           # from the repo root
# then visit http://localhost:8000/web/
```

Everything is vanilla JS drawn on a single canvas — no build step. Script load
order matters and is defined in `index.html`:

| file | role |
|---|---|
| `js/util.js` | math / geometry / random helpers |
| `js/layout.js` | layout schema, default traced layout, persistence (localStorage + JSON import/export) |
| `js/nav.js` | walkability grid rasterized from the layout, A* with string-pulling |
| `js/sim.js` | the agent engine: arrivals, student state machine, queues, seats, stats, heatmap |
| `js/render.js` | world rendering + overlays |
| `js/editor.js` | edit-mode tools, hit-testing, properties panel |
| `js/app.js` | bootstrap, main loop, UI wiring, charts, arrivals editor, CSV import |

World coordinates are floorplan-image pixels. `world.pxPerMeter` converts to
real units — walk speed, queue spacing, seat spacing, agent radius, and the nav
grid cell size all derive from it.
