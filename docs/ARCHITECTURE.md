# Architecture

Vanilla JS, no build step, no dependencies. Must work from `file://` as well as
from a web server (so: classic `<script>` tags, no `fetch` of local files, no ES
module imports).

| file | role | runs in |
|---|---|---|
| `web/js/engine.js` | Pure simulation: geometry, navigation, floors, agents, stats. No DOM. | browser, Web Worker, Node |
| `web/js/default-layout.js` | `DefaultLayouts`: `commons()` (both floors) and `secondFloorOnly()` (the traced plan) | browser, Node |
| `web/js/layout.js` | `Layout`: the current layout + settings, migration, undo, persistence | browser, Node |
| `web/js/lab.js` | Batch runs, what-if comparisons, plain-language findings | browser |
| `web/js/render.js` | Canvas drawing | browser |
| `web/js/editor.js` | Edit mode | browser |
| `web/js/data.js` | `HallData`: reads attendance and menu files. `DataUI`: the "Your data" window | pure part: browser, Node; window: browser |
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
                 appeal,                // default 1; above 1 = more noticeable, so more people choose it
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
- Between floors, students compare whole routes. Each one sees every connector's route as 0.8 to
  1.25 times its real length (fixed for the visit), divided by `appeal`, so near-ties split. Nobody
  goes more than about 40% out of their way, and nobody changes stairs half way there without need.
- `settings.arrivalRates` is a head count, not an average: each bin brings `rate * minutes` students
  (groups can shift a few to the next bin, never the day's total). The seed decides the moments and
  the groups, so days still differ.
- People avoid changing floors for food, more so once a full line has turned them away, and after that
  they stay put. A group eats on the floor its first member chose, unless a diet, a closed station or
  full lines leave no choice there. Dishes go back on the same floor, before any restroom visit; while
  that line is full people stay seated for up to 8 minutes.
- `Line.next(s, gap)` is where the next person stands: at least 0.5 m away for real, however the line bends.
- The first person in line stands at `queue[0]`. When a serving spot frees up they
  step to the counter. Serving spots are spread along the counter edge nearest
  `queue[0]` (a lone server stands
  right at the front of the line), so keep `queue[0]` about 1.0-1.5 m back from the counter.

## Units

Inside the engine everything is **metres and seconds**. To draw an agent:
`px = agent.x * floor.pxPerMeter`.

## Page modules

All are plain globals loaded with classic script tags in this order:
`engine, default-layout, layout, lab, render, editor, data, app`.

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

## Additions: walk-along counters, restrooms, boxed-in chairs, all floors at once

**Walk-along counters** (salad bars). `station.style: 'counter' | 'walkalong'` (default
`'counter'`) and `station.startEnd: 'auto' | 'left' | 'right'` (default `'auto'`): the end where
people start, as seen by a customer facing the counter. `'auto'` is the end nearest `queue[0]`.
Customers step up at the start end, shuffle along the counter edge that faces the line, pause at
a few places, never overtake, and leave at the far end. `serviceMean`/`serviceSd` are the
seconds one person takes end to end with nobody in the way. `servers` is ignored; as many
people fit as the counter is long. `queue[0]` belongs about 0.7-1.2 m before the start end.
`station.other` holds `{servers, serviceMean, serviceSd}` for the serving style not in use, so
switching back in the editor restores the earlier numbers. The engine ignores it.

**Restrooms.** `floor.restrooms: [{id, name, kind:'men'|'women'|'all', x, y, w, h, rot, side,
doorAt, stalls, meanSec}]`. The rectangle is solid. The door is on the edge named by `side`
(same meaning as for connectors, before rotation), at fraction `doorAt` (0-1, default 0.5)
along that edge from its left/top corner. `stalls` people fit inside; others line up outside.
`settings.pRestroom` (default 0.15) is the chance that a student goes once during a visit.
Someone inside has `mode:'inside'`, `state:'restroom'` and is not drawn; the count is
`sim.restrooms[i].inside.length`, the line `sim.restrooms[i].line.members`.
`report().restrooms: [{id,name,kind,floor,used,wait,waitMax,maxLine}]`.

**Boxed-in chairs.** A chair that cannot be reached on foot but has reachable floor nearby, with
only other chairs in between, is reached by sliding in from there (as in a booth). A slide
never crosses a table, counter or wall. Only chairs with no such way in are reported lost.

**All floors at once.** `Render.showAll` (default true when there is more than one floor) draws
every floor at the same metre scale, side by side or stacked, whichever fits the window better.
`Render.toWorld(sx, sy)` returns `{x, y, floor}` in that floor's layout px.
`Render.toScreen(x, y, floor)` takes an optional floor index. Editing works on one floor at a
time: entering the editor focuses `Render.floor`.

## Imported data (`web/js/data.js`)

**HallData** has no DOM and is tested in Node (`tests/import.test.js`). The steps:

1. `open(name, bytes)` or `paste(text)` gives tables of text cells (CSV, TSV, XLSX).
2. `prepare(table)` finds the headings, decides attendance or menu, and empties every column about a
   person. Nothing after this step ever sees a name or a card number.
3. `read(table, pick)` (or the generator `analyse`, run with `gently` so the page stays responsive)
   gives counts per 5 minutes per door per day, or menu items. `pick` holds the answers from the
   dropdowns. The result lists what was used, `unused` columns and skipped rows, so the page can say so.
4. `Library` keeps days, menus and the person's answers in `localStorage` under `diningSim.data`.
5. `view`, `arrivals`, `entranceWeights`, `menusFor` and `resting` turn a day and meal into a plan;
   `apply(layout, settings, plan)` writes it. The caller then calls `Layout.changed('layout')` once,
   which makes it one undo step.

Rules to keep: days run 4 AM to 4 AM. A diet is only what the file says; a guessed type is marked,
and gluten-free and halal are never guessed. Allergens and ingredients can rule a diet out, never in.
`askStation` fills in a station only when the names agree, and otherwise returns the ones to offer.
A station with no menu in the file keeps its own unless the person chooses to close it.

**DataUI** is the window. It redraws whole screens from its state, and puts text from files on the
page only through `h()`, which never reads it as HTML.
