# Dining Hall Simulation - Web Version

## 🚀 Quick Start

### Option 1: Open Directly in Browser (Easiest!)

1. Simply open `index.html` in any modern web browser
2. That's it! The simulation will start immediately

### Option 2: Run with Python Server

```bash
# Navigate to the web directory
cd web

# Python 3
python3 -m http.server 8000

# Then open: http://localhost:8000
```

### Option 3: Use VS Code Live Server

1. Install "Live Server" extension in VS Code
2. Right-click `index.html`
3. Select "Open with Live Server"

## 🎮 Controls

- **Arrival Rate Slider**: Adjust how often students enter (0.5 - 10 seconds)
- **Simulation Speed**: Speed up the simulation (0.5x - 3x)
- Watch in real-time as colored dots (students) flow through the dining hall!

## 📊 What You'll See

### Left Side (Canvas)
- **Colored dots** = Students moving around
  - 🟢 Green = Vegan
  - 🟢 Light Green = Vegetarian
  - 🟠 Orange = Allergy-Conscious
  - 🔵 Blue = Omnivore
- **Colored rectangles** = Food stations
- **"X" marks on dots** = Students eating at tables
- **Numbers** = Queue lengths at stations

### Right Side (Dashboard)
- Active student count
- Simulation time
- Real-time queue lengths at each station
- Interactive controls

## 🌐 GitHub Pages Deployment

To host this on GitHub Pages:

1. Push the `web` folder to your repo
2. Go to Settings → Pages
3. Select the branch and `/web` folder
4. Your simulation will be live at: `https://yourusername.github.io/commons_project/`

## 💡 Tips

- **See bottlenecks**: Lower arrival rate to 0.5s and watch queues build up
- **Fast forward**: Increase simulation speed to 3x
- **Peak hours**: Set arrival rate low (0.5-1s) to simulate lunch rush

## 🔧 Technical Details

- Pure HTML5 Canvas + Vanilla JavaScript
- No dependencies or build process needed
- 60 FPS animation
- Responsive agent-based simulation

Enjoy watching your dining hall come to life! 🍽️
