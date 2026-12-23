# Web app

Open `index.html` in a browser. It works straight from disk or from any web server.

| File | Role |
|---|---|
| `js/engine.js` | the simulation: floors, walking, lines, seats, stairs, statistics. No page code, so it also runs in Node and in background workers |
| `js/default-layout.js` | the building: `commons()` (both floors) and `secondFloorOnly()` |
| `js/layout.js` | the current layout and settings: saving, undo, importing older files |
| `js/lab.js` | whole-day runs in the background, comparing fixes, plain-language findings |
| `js/render.js` | drawing |
| `js/editor.js` | layout editing |
| `js/data.js` | reading attendance and menu files, and the saved days |
| `js/app.js` | playback, panels, charts |

See `../docs/ARCHITECTURE.md` for details.
