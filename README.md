# Dining Hall Flow Simulation

An agent-based simulation modeling student flow through a college dining hall. Think "RollerCoaster Tycoon" but for a dining venue - identify bottlenecks, optimize layout, and understand traffic patterns.

## 🌐 **Run it in Your Browser!**

**Easiest way to see students walking around:**

1. Open `web/index.html` in any browser
2. Watch students (colored dots) flow through your dining hall in real-time!
3. Adjust arrival rates and simulation speed with sliders

See [web/README.md](web/README.md) for deployment options.

---

## Overview

This simulation models individual students (agents) as colored dots moving through a dining hall, making decisions based on:
- **Dietary preferences** (Vegan, Vegetarian, Allergy-Conscious, Omnivore)
- **Queue lengths** at stations
- **Decision-making** (some students know exactly what they want, others browse first)

## Student Flow

1. **Enter venue** through main entrance
2. **Choose station** based on dietary preference and queue length
3. **Wait in line** to be served
4. **Get food** from chosen station
5. **Sit and eat** (10-20 simulated minutes)
6. **Return dishes** to dish return area
7. **Decide**: Get another item (dessert) or exit?
8. **Exit venue**

## Food Stations

Based on the provided floor plan:
- **Pink**: Stir Fry Station
- **Purple**: True Balance (allergen-free)
- **Light Blue**: Salad Bar
- **Blue**: Pasta Station
- **Green**: Featured Food Station
- **Yellow**: Drink Stations
- **Red**: Ice Cream (dessert)
- **Orange**: Dish Return

## Student Types (Color-Coded)

- **Green**: Vegan (prefers Salad, True Balance, Stir Fry)
- **Light Green**: Vegetarian (prefers Pasta, Salad, Stir Fry)
- **Orange**: Allergy-Conscious (prefers True Balance, Salad)
- **Blue**: Omnivore (prefers Featured Food, Pasta, Stir Fry)

## Usage

### 🌐 Web Version (Recommended!)

**Just open in browser - no installation needed:**

```bash
# Open web/index.html directly, or run a local server:
cd web
python3 -m http.server 8000
# Then visit: http://localhost:8000
```

### 💻 Java Desktop Version

### Compile
```bash
./compile.sh
```

### Run (GUI Mode)
```bash
./run.sh
```

### Run (Terminal Mode - for headless environments)
```bash
./run_terminal.sh [duration_in_seconds]
```

Example: Run a 60-second simulation in terminal mode
```bash
./run_terminal.sh 60
```

Or manually:
```bash
javac -d bin $(find src -name "*.java")

# GUI version
java -cp bin main.DiningHallSimulation

# Terminal version
java -cp bin main.DiningHallSimulationTerminal 60
```

## Visualization Modes

### Web Version (HTML5 Canvas)
- **No installation required** - runs in any browser
- **Interactive controls**: Arrival rate, simulation speed sliders
- **Live dashboard**: Student count, queue lengths, simulation time
- **Smooth animations**: 60 FPS canvas rendering
- **Colored dots** representing students flowing through stations

### Java GUI Mode
- **Arrival Rate Slider**: Adjust how frequently students enter (1-10 seconds between arrivals)
- Watch students move in real-time as colored dots
- See queue lengths at each station
- Real-time statistics panel

### Java Terminal Mode
- Live text-based dashboard with updates every 0.5 seconds
- Bar charts showing:
  - Queue lengths at each station (████████████)
  - Student states (moving, eating, waiting, etc.)
  - Dietary preference distribution
- Perfect for headless/server environments
- Shows simulation summary at completion

## Project Structure

```
dining-hall-sim/
├── src/
│   └── main/
│       ├── DiningHallSimulation.java  # Main entry point
│       ├── model/
│       │   ├── Position.java          # 2D coordinates
│       │   ├── Student.java           # Student agent with state machine
│       │   ├── Station.java           # Food station with queue
│       │   └── DiningHall.java        # Overall venue layout
│       ├── simulation/
│       │   └── SimulationEngine.java  # Core simulation loop
│       └── ui/
│           └── SimulationPanel.java   # Swing visualization
├── bin/                               # Compiled classes
├── compile.sh                         # Compilation script
└── run.sh                             # Execution script
```

## Features

✓ Agent-based student behavior
✓ Dietary preference modeling
✓ Queue management at stations
✓ Real-time visualization
✓ Time-based eating simulation
✓ Configurable arrival rates

## Future Enhancements

- [ ] A* pathfinding around walls
- [ ] Heat maps for bottleneck analysis
- [ ] Export statistics (avg wait time, throughput)
- [ ] Dynamic station service times
- [ ] Peak hour simulation modes
- [ ] Table occupancy tracking
- [ ] Load floor plan from image file

## Requirements

- Java 8 or higher
- Swing support (included in standard JDK)

## Author

Created for analyzing flow patterns and bottlenecks in college dining halls.
