# Architecture

Vanilla JS, no build step, no dependencies. Must work from `file://` as well as
from a web server (so: classic `<script>` tags, no `fetch` of local files, no ES
module imports).

| file | role | runs in |
|---|---|---|
| `web/js/engine.js` | Pure simulation: geometry, navigation, floors, agents, stats. No DOM. | browser, Web Worker, Node |
| `web/js/default-layout.js` | `DefaultLayouts`: the traced hall, and a two-floor sample | browser, Node |
| `web/js/layout.js` | `Layout`: the current layout + settings, migration, undo, persistence | browser, Node |
| `web/js/lab.js` | Batch runs, what-if comparisons, plain-language findings | browser |
| `web/js/render.js` | Canvas drawing | browser |
| `web/js/editor.js` | Edit mode | browser |
| `web/js/app.js` | Bootstrap, main loop, panels | browser |

## Layout schema (version 3)

All layout coordinates are **pixels of that floor's image**. Each floor has its
own `pxPerMeter`, so two plans drawn at different scales can be stacked.

```js
layout = {
  version: 3,
  floors: [{                       // index 0 = lowest
    id, name, width, height,       // px
    pxPerMeter,
    image: { src, opacity, visible },   // src '' = no image
    walls:    [ {id, kind:'rect', x,y,w,h, rot} | {id, kind:'line', pts:[{x,y}..], thick} ],
    stations: [ {id, name, color, kind, x,y,w,h, rot,
                 servers,               // people served at the same time
                 serviceMean, serviceSd, // seconds per person
                 closed,                // true = not serving
                 queue: [{x,y}..],      // queue[0] = FRONT of the line, then back along it
                 menu: [{name, veg:'vegan'|'vegetarian'|'meat', gf, halal, pop}] } ],
    tables:   [ {id, x,y,w,h, rot, shape:'rect'|'round', seats, sides} ],
    entrances:[ {id, name, x,y, weight} ],
    exits:    [ {id, name, x,y} ]
  }],
  connectors: [ {id, kind:'stairs'|'elevator', name, dir:'both'|'up'|'down',
                 travelSec,             // 0 = automatic
                 capacity,              // elevator car size
                 ends: [ {floor:<floor id>, x,y,w,h, side}, {…} ] } ]   // [lower, upper]
}
```

- `station.kind`: `'food' | 'drinks' | 'dessert' | 'dish'`.
- `rot` is degrees clockwise about the rectangle's centre (`x,y` = top-left of the
  *unrotated* rectangle). Missing = 0.
- `table.seats` 0 = as many as fit. `table.sides` = which sides get chairs, any
  subset of `'nesw'` in the table's own unrotated frame. Missing = all.
- A connector end is a rectangle people cannot walk across. They get on and off
  at the edge named by `side` (`'n' | 'e' | 's' | 'w'`). Floor must be clear for
  about 1 m outside that edge.
- The first person in line stands at `queue[0]`. When a serving spot frees up they
  step to the counter. Serving spots are spread along the counter edge nearest
  `queue[0]` (a lone server stands
  right at the front of the line), so keep `queue[0]` about 1.0-1.5 m back from the counter.

## Units

Inside the engine everything is **metres and seconds**. To draw an agent:
`px = agent.x * floor.pxPerMeter`.

## Page modules

All are plain globals loaded with classic script tags in this order:
`engine, default-layout, layout, lab, render, editor, app`.

**Layout** (see the file): mutate `Layout.data` / `Layout.settings` freely, then call
`Layout.changed('layout'|'settings')` once per finished edit. That records undo, saves and
notifies `Layout.on(fn)` listeners with `'layout' | 'settings' | 'undo'`.
Undo/redo/import/preset replace `Layout.data`, so never hold on to objects across them;
re-find by id.

**Render** draws one floor at a time.
`Render.floor` (index), `Render.view {x,y,scale}` (layout px → CSS px), `Render.toWorld(sx,sy)`
and `Render.toScreen(x,y)` in the current floor's layout px, `Render.fit()`.
In edit mode it draws the layout without agents and calls
`Editor.draw(ctx, view.scale, floorIndex)` last, with the context already in layout px.

**App** owns the canvas's pointer input (pan, zoom, pinch, tap), the floor tabs, the panels,
the main loop, and `App.sim`. `App.mode` is `'run' | 'edit'`. `App.setMode(m)`,
`App.setFloor(i)`, `App.toast(text)`, `App.issues` (from `DiningEngine.validate`, refreshed
shortly after each layout change; listeners via `App.onIssues(fn)`).
A layout change rebuilds the simulation from opening time when returning to run mode.

**Editor** owns everything inside the element passed to `Editor.mount(el)`.
App calls `Editor.enter()`, `Editor.exit()`, `Editor.pointerDown(p, ev)`,
`Editor.pointerMove(p, ev)`, `Editor.pointerUp(p, ev)`, `Editor.doubleClick(p, ev)` with
`p = {x,y}` in layout px, `Editor.key(ev)`, `Editor.floorChanged()`.
`pointerDown` returns `true` if the editor uses the drag; `false` lets App pan instead.
`Editor.cancel()` abandons a drag (used when a second finger lands).
`Editor.cursor(p)` returns a CSS cursor. `Editor.addFloor()` runs the add-a-floor flow.
