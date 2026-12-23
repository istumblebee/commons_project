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
   station serves. Both can be imported from a spreadsheet saved as CSV.
5. **Edit layout** changes the hall itself.

Work is remembered in your browser. **File > Save file** makes a copy you can share.

## Your own hall

- **Stations**: draw the counter, then set servers, seconds per person and the menu.
- **Lines**: select a station and use *Redraw line*. Click from the front of the line
  backwards, round as many corners as you like. If the line gets longer than you drew,
  it finds sensible floor to continue on.
- **More floors**: *Add floor* makes a second (or third) floor. Join floors with stairs or
  an elevator, or use the stairs already drawn on the plan. Students choose seats and
  stations on every floor by how far the walk is and how busy the stairs are.
- **Scale**: use *Measure* on something of known length so walking times come out right.

## Real data

| What | File |
|---|---|
| Arrivals | time and count per row (`11:15, 42`), or one row per card swipe |
| Menus | station, item, diet tags, popularity (download the current menus for a template) |

## What the numbers do and do not mean

The walking, lines and seating follow simple rules about how people behave. The hall was
traced from the plan image at an estimated scale. Service times, menus, diets and arrivals
start as **guesses**. Until you replace them with real figures, use the results to compare
one option with another, not to predict actual waits. Timing 20 or so people at each
counter with a phone makes the biggest difference.

The *two-floor sample* has a made-up upstairs. It shows how floors work and is not a plan
of the building.

## For developers

Plain JavaScript and a canvas: no build step, no dependencies.
`docs/ARCHITECTURE.md` describes the data format and how the files fit together.
Run the tests with `node --test tests/` (Node 22).

`src/` and the shell scripts are an older Java prototype and are not used by the web app.
