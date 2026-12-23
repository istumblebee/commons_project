# Dining hall flow simulator

Watch simulated students move through your dining hall, see where the lines build
up, and test changes before you make them for real.

**Run it:** open `web/index.html` in a browser, or visit the GitHub Pages site.
There is nothing to install.

## Using it

1. Press **Play**, or **Skip to rush**. Signs over each station show the wait and the
   number of people in line.
2. **Findings** runs whole days in the background and tells you what is holding things
   up. **Find the best fix** tries changes (one more server, faster service, a flatter
   rush) on the same simulated students and shows the minutes saved per student.
3. **Click a student** to see what they are doing and thinking, or follow them around.
   **Click a station** to add a server or close it while the hall is running.
4. **Setup** holds the arrival chart, diets and behaviour. **Menus** holds what each
   station serves. **Import your data** loads both from your own files.
5. **Edit layout** changes the hall itself.

Both floors are on screen together. Pick one floor at the top left to look closer.

Work is remembered in your browser. **File > Save file** makes a copy you can share.

## Your own hall

- **Stations**: draw the counter, then set servers, seconds per person and the menu.
- **Lines**: select a station and use *Redraw line*. Click from the front of the line
  backwards, round as many corners as you like. If the line gets longer than you drew,
  it finds sensible floor to continue on.
- **Salad bars**: a station can be *walk-along*. Students join at one end, move along it
  picking what they want, and leave at the other end.
- **Restrooms**: draw one, set its door and how many fit. Some students go during a visit,
  and wait outside when it is full.
- **More floors**: *Add floor* makes a second (or third) floor. Join floors with stairs or
  an elevator, or use the stairs already drawn on the plan. Students choose seats and
  stations on every floor by how far the walk is and how busy the stairs are.
- **Scale**: use *Measure* on something of known length so walking times come out right.

## Real data

*Import your data* (in Setup and in Menus) reads Excel (`.xlsx`) and CSV files, several at
once, with many days in a file. It shows what it understood before anything changes.

| What | Works with |
|---|---|
| Attendance | one row per card swipe, one row per time slot, or a grid of times and days. A door or register column can be matched to each entrance |
| Menus | date, meal, station, item, and optionally diet labels and portions served |

Then pick a date and meal, a typical day or the busiest day, and simulate it. Files are read
in your browser and never uploaded. Names and card numbers are thrown away while reading.
Only counts per five minutes and menus are kept, in that browser.

## The two floors

The **second floor** is traced from `assets/floorplan.png` at an estimated scale.

The **first floor is a reconstruction**, because we do not have its full plan. Counters,
kitchens, the dish return and the drinks wall are placed from the
[kitchen drawing published in Foodservice Equipment Reports](https://www.fermag.com/articles/9574-kitchen-design-the-commons-at-tulane-university/).
The entrance, the big staircase and the kinds of tables follow the
[architects' photos](https://www.weissmanfredi.com/projects/811-tulane-university-commons).
Guesses: which counters are Hearth, Crafted and Carved, the restrooms, the way to the
elevator, exact table positions, and how many people use each entrance. Station names on
that floor date from 2019. The comments in `web/js/default-layout.js` list this in detail.

## What the numbers do and do not mean

The walking, lines and seating follow simple rules about how people behave. Service times, menus, diets and arrivals
start as **guesses**. Until you replace them with real figures, use the results to compare
one option with another, not to predict actual waits. Timing 20 or so people at each
counter with a phone makes the biggest difference.

## For developers

Plain JavaScript and a canvas: no build step, no dependencies.
`docs/ARCHITECTURE.md` describes the data format and how the files fit together.
Run the tests with `node --test tests/` (Node 22).

`src/` and the shell scripts are an older Java prototype and are not used by the web app.
