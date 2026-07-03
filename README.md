# Dining Hall Flow Simulator

An agent-based "RollerCoaster Tycoon for a dining hall" — students are dots that
enter, pick a food station based on who they are, wait in real queues, eat at
real seats, return their dishes, maybe grab dessert, and leave. Watch where the
lines and crowds build up to find your bottlenecks.

**Run it:** open `web/index.html` in a browser (or serve the repo:
`python3 -m http.server` then visit `http://localhost:8000/web/`).
No build step, no dependencies.

## What each student (dot) does

1. **Enters** the venue (arrival rate follows a time-of-day curve you control).
2. **Chooses a station** — filtered by their dietary profile (vegan / vegetarian /
   halal / gluten-free / omnivore vs. each station's menu). *Decisive* students
   beeline for a preferred station; *browsers* wander past a few stations first.
3. **Waits in line** along the queue path you drew — lines advance slot by slot,
   wrap around corners, and overflow past the drawn path if they get long.
   Students with low patience bail and re-choose (tracked as "bailed").
4. **Gets served** (per-station service time and number of servers), maybe grabs
   a drink, then **finds a free seat** and eats for 10–20 minutes.
5. **Returns dishes** to the dish return (its own queue), then either goes back
   for dessert / seconds or **exits**.

Dots never phase through walls, counters, or tables: movement uses A*
pathfinding on a walkability grid built from your layout, plus local
separation so students don't overlap each other.

## Layout editor

Switch to **Edit Layout** to define your own hall on top of the floorplan image:

- **Station** — drag a rectangle over a counter. Then set its name, color,
  number of servers, service time, and menu in the properties panel.
- **Queue path** — every station has a draggable polyline that dictates exactly
  where and *in which direction* its line forms (the red dot is the serving
  end). Add points to route lines around corners, exactly like real life.
- **Table** — drag a rectangle; seats generate automatically around the edges.
- **Wall (rect / line)** — anything students must walk around, including the
  slanted building boundary.
- **Entrance / Exit / Dish return** — place as many as you need (dish return is
  a station with the "Dish return" checkbox).
- **Replace floorplan image** — drop in any image; the world resizes to it.
  Set **pixels per meter** so walking speed, queue spacing, and seat spacing
  are physically sensible.

Layouts autosave to the browser and can be exported / imported as JSON.

## Using real data

- **Arrivals**: drag the bar chart (students/min per 15-minute bin), or import a
  CSV of real swipe counts — one `HH:MM, count` line per interval, e.g.
  `11:15, 42`. The interval length is auto-detected.
- **Menus**: each station's menu is a text list with dietary tags:
  `Tofu Stir Fry | vegan, gf, halal, pop=2`. Tags drive who can eat there;
  `pop` weights how appealing the item is.
- **Diet mix, decisive/dessert/seconds rates, eat times, patience** are all
  inputs in the Simulate panel.

## Finding bottlenecks

- **Live stats**: per-station queue length, peak queue, average wait, served
  count, and how many people gave up on the line.
- **Crowding over time** chart: people inside, seated, and per-station queues.
- **Bottleneck heatmap** overlay: red = where students spend their time. Choke
  points and slow stations literally glow.
- Seat utilization and "seat-search fails" show when seating (not serving)
  is your constraint.

## Repo layout

```
web/            the app (vanilla JS, canvas)
  js/layout.js  layout data model + the default traced floorplan
  js/nav.js     walkability grid + A* pathfinding
  js/sim.js     agents: state machine, queues, steering
  js/editor.js  layout editing tools
  js/render.js  canvas rendering
  js/app.js     UI wiring, charts, arrivals editor, CSV import
assets/         floorplan image
src/            (older Java terminal prototype)
```
