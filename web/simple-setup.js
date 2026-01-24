// SIMPLIFIED - Items stored as top-left corner + width/height (no centers!)

const canvas = document.getElementById('simulationCanvas');
const ctx = canvas.getContext('2d');

// Setup state
let mode = 'setup';
let drawMode = null;
let dragStart = null;
let items = [];
let floorPlanImage = null;
let imageOpacity = 0.6;
let selectedItem = null;
let dragOffset = { x: 0, y: 0 };

// Simulation state
let pathfinder = null;
let students = [];
let stations = [];
let walls = [];
let tables = [];
let teleportZones = [];
let entrance = null;
let exit = null;
let simulationTime = 0;
let timeSinceLastArrival = 0;
let arrivalRate = 3.0;
let simulationSpeed = 1.0;
let animationId = null;

// Student states and preferences
const State = {
    ENTERING: 'ENTERING',
    DECIDING: 'DECIDING',
    MOVING_TO_STATION: 'MOVING_TO_STATION',
    WAITING_IN_QUEUE: 'WAITING_IN_QUEUE',
    GETTING_SERVED: 'GETTING_SERVED',
    MOVING_TO_TABLE: 'MOVING_TO_TABLE',
    EATING: 'EATING',
    MOVING_TO_DISH_RETURN: 'MOVING_TO_DISH_RETURN',
    WAITING_AT_DISH_RETURN: 'WAITING_AT_DISH_RETURN',
    DECIDING_SECOND_MEAL: 'DECIDING_SECOND_MEAL',
    EXITING: 'EXITING'
};

const DietaryPreference = {
    VEGAN: 'VEGAN',
    VEGETARIAN: 'VEGETARIAN',
    ALLERGY_CONSCIOUS: 'ALLERGY_CONSCIOUS',
    OMNIVORE: 'OMNIVORE'
};

// Image upload
document.getElementById('imageUpload').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) {
        const reader = new FileReader();
        reader.onload = (event) => {
            floorPlanImage = new Image();
            floorPlanImage.onload = () => render();
            floorPlanImage.src = event.target.result;
        };
        reader.readAsDataURL(file);
    }
});

document.getElementById('imageOpacity').addEventListener('input', (e) => {
    imageOpacity = parseFloat(e.target.value);
    document.getElementById('opacityValue').textContent = imageOpacity.toFixed(1);
    render();
});

function setDrawMode(type) {
    drawMode = type;
    selectedItem = null;
    document.querySelectorAll('button[id^="btn"]').forEach(btn => btn.classList.remove('active'));
    if (type === null) return; // Move mode
    const btnId = 'btn' + type.charAt(0).toUpperCase() + type.slice(1).replace(/([A-Z])/g, m => m);
    const btn = document.getElementById(btnId);
    if (btn) btn.classList.add('active');
}

// Mouse events
canvas.addEventListener('mousedown', (e) => {
    if (mode !== 'setup') return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    if (!drawMode) {
        // Move mode - check if clicking on item (items stored with CENTER)
        selectedItem = null;
        for (let item of items) {
            // Calculate bounds from center
            const left = item.x - item.width / 2;
            const top = item.y - item.height / 2;
            const right = item.x + item.width / 2;
            const bottom = item.y + item.height / 2;

            if (mx >= left && mx <= right && my >= top && my <= bottom) {
                selectedItem = item;
                dragOffset.x = mx - item.x;  // Offset from center
                dragOffset.y = my - item.y;
                break;
            }
        }
    } else {
        // Draw mode
        dragStart = { x: mx, y: my };
    }
});

canvas.addEventListener('mousemove', (e) => {
    if (mode !== 'setup') return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    if (selectedItem) {
        // Moving item - item.x and item.y are CENTER coordinates
        selectedItem.x = mx - dragOffset.x;
        selectedItem.y = my - dragOffset.y;
        render();
        ctx.fillStyle = '#0ff';
        ctx.font = 'bold 16px Arial';
        ctx.fillText(`Center: (${Math.round(selectedItem.x)}, ${Math.round(selectedItem.y)})`, 10, 25);
    } else if (dragStart && drawMode) {
        // Drawing preview
        render();

        // Calculate rectangle bounds
        const left = Math.min(dragStart.x, mx);
        const top = Math.min(dragStart.y, my);
        const right = Math.max(dragStart.x, mx);
        const bottom = Math.max(dragStart.y, my);
        const w = right - left;
        const h = bottom - top;

        // Calculate center
        const centerX = left + w / 2;
        const centerY = top + h / 2;

        // Draw preview from bounds (should match final)
        ctx.fillStyle = getColor(drawMode);
        ctx.globalAlpha = 0.7;
        if (drawMode === 'table') {
            ctx.beginPath();
            ctx.arc(centerX, centerY, Math.min(w, h)/2, 0, Math.PI * 2);
            ctx.fill();
        } else {
            // Draw at EXACT bounds
            ctx.fillRect(left, top, w, h);
        }
        ctx.globalAlpha = 1.0;

        // Green outline at EXACT bounds
        ctx.strokeStyle = '#0f0';
        ctx.lineWidth = 3;
        ctx.strokeRect(left, top, w, h);

        // Show size and center
        ctx.fillStyle = '#0f0';
        ctx.font = 'bold 18px Arial';
        ctx.fillText(`${w}x${h} center:(${Math.round(centerX)},${Math.round(centerY)})`, left + 5, top - 5);
    }
});

canvas.addEventListener('mouseup', (e) => {
    if (mode !== 'setup') return;

    if (selectedItem) {
        selectedItem = null;
        updateItemsList();
        render();
        return;
    }

    if (!dragStart || !drawMode) return;

    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    // Calculate rectangle bounds
    const left = Math.min(dragStart.x, mx);
    const top = Math.min(dragStart.y, my);
    const right = Math.max(dragStart.x, mx);
    const bottom = Math.max(dragStart.y, my);
    const w = right - left;
    const h = bottom - top;

    if (w > 5 && h > 5) {
        // Calculate CENTER of the drawn rectangle
        const centerX = left + w / 2;
        const centerY = top + h / 2;

        // Store with CENTER as reference point
        items.push({
            type: drawMode,
            x: centerX,  // CENTER X
            y: centerY,  // CENTER Y
            width: w,
            height: h
        });
        updateItemsList();
    }

    dragStart = null;
    render();
});

function getColor(type) {
    const colors = {
        entrance: 'rgba(255, 100, 100, 0.7)',
        drinks: '#FFFF00',
        icecream: '#FF6B6B',
        stirfry: '#FFB6D9',
        truebalance: '#B19CD9',
        saladbar: '#87CEEB',
        pasta: '#4169E1',
        featured: '#90EE90',
        dishreturn: '#FFA500',
        teleport: 'rgba(0, 128, 64, 0.7)',
        wall: '#2c2c2c',
        table: 'rgba(180, 180, 180, 0.6)'
    };
    return colors[type] || '#fff';
}

function getName(type) {
    const names = {
        entrance: 'Entrance', drinks: 'Drinks', icecream: 'Ice Cream',
        stirfry: 'Stir Fry', truebalance: 'True Balance', saladbar: 'Salad Bar',
        pasta: 'Pasta', featured: 'Featured Food', dishreturn: 'Dish Return',
        teleport: 'Teleport', wall: 'Wall', table: 'Table'
    };
    return names[type] || type;
}

function updateItemsList() {
    document.getElementById('itemsList').innerHTML = items.map((item, i) => `
        <div class="item">
            <span>${getName(item.type)} (${Math.round(item.x)}, ${Math.round(item.y)}) ${item.width}x${item.height}</span>
            <button class="delete-btn" onclick="deleteItem(${i})">×</button>
        </div>
    `).join('');
}

function deleteItem(i) {
    items.splice(i, 1);
    updateItemsList();
    render();
}

function clearAll() {
    if (confirm('Clear all?')) {
        items = [];
        updateItemsList();
        render();
    }
}

function render() {
    ctx.fillStyle = '#1a1a2e';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (floorPlanImage) {
        ctx.globalAlpha = imageOpacity;
        ctx.drawImage(floorPlanImage, 0, 0, canvas.width, canvas.height);
        ctx.globalAlpha = 1.0;
    }

    if (mode === 'setup') {
        items.forEach(item => {
            ctx.fillStyle = getColor(item.type);

            // item.x, item.y are CENTER coordinates
            // Calculate bounds
            const left = item.x - item.width / 2;
            const top = item.y - item.height / 2;

            if (item.type === 'table') {
                ctx.beginPath();
                ctx.arc(item.x, item.y, Math.min(item.width, item.height)/2, 0, Math.PI * 2);
                ctx.fill();
                ctx.strokeStyle = '#fff';
                ctx.lineWidth = 2;
                ctx.stroke();
            } else {
                // Draw from calculated bounds
                ctx.fillRect(left, top, item.width, item.height);
                ctx.strokeStyle = '#fff';
                ctx.lineWidth = 2;
                ctx.strokeRect(left, top, item.width, item.height);

                ctx.fillStyle = '#fff';
                ctx.font = '11px Arial';
                ctx.textAlign = 'center';
                ctx.fillText(getName(item.type), item.x, item.y + 4);
            }
        });
    } else if (mode === 'simulation') {
        renderSimulation();
    }
}

// Start simulation
function startSimulation() {
    if (items.length === 0) {
        alert('Please draw some items first!');
        return;
    }

    // Check for entrance
    const entranceItem = items.find(i => i.type === 'entrance');
    if (!entranceItem) {
        alert('Please draw an Entrance/Exit (red box)!');
        return;
    }

    mode = 'simulation';
    document.getElementById('modeIndicator').textContent = 'SIMULATION RUNNING';
    document.getElementById('modeIndicator').classList.add('simulation');
    document.getElementById('setupControls').style.display = 'none';
    document.getElementById('simControls').style.display = 'block';

    // Convert items to simulation data (items stored with CENTER coordinates)
    entrance = {
        x: entranceItem.x,  // Center
        y: entranceItem.y   // Center
    };
    exit = {
        x: entranceItem.x,  // Center
        y: entranceItem.y   // Center
    };

    // Walls - convert center to top-left for pathfinding
    walls = items.filter(i => i.type === 'wall').map(i => ({
        x: i.x - i.width / 2,
        y: i.y - i.height / 2,
        width: i.width,
        height: i.height
    }));

    // Teleport zones - convert center to top-left
    teleportZones = items.filter(i => i.type === 'teleport').map(i => ({
        x: i.x - i.width / 2,
        y: i.y - i.height / 2,
        width: i.width,
        height: i.height
    }));

    // Tables - use center
    tables = items.filter(i => i.type === 'table').map(i => ({
        x: i.x,
        y: i.y,
        occupied: false
    }));

    // Stations - use center
    stations = items.filter(i => !['entrance', 'wall', 'teleport', 'table'].includes(i.type)).map(i => ({
        type: getName(i.type),
        x: i.x,
        y: i.y,
        width: i.width,
        height: i.height,
        color: getColor(i.type),
        serviceTime: 20,
        queue: [],
        currentStudent: null,
        serviceTimeRemaining: 0
    }));

    // Initialize pathfinder
    pathfinder = new PathFinder(walls, canvas.width, canvas.height, 10);

    // Reset simulation state
    students = [];
    simulationTime = 0;
    timeSinceLastArrival = 0;

    // Setup controls
    document.getElementById('arrivalRate').addEventListener('input', (e) => {
        arrivalRate = parseFloat(e.target.value);
        document.getElementById('arrivalRateValue').textContent = arrivalRate.toFixed(1);
    });

    document.getElementById('speedControl').addEventListener('input', (e) => {
        simulationSpeed = parseFloat(e.target.value);
        document.getElementById('speedValue').textContent = simulationSpeed.toFixed(1);
    });

    // Start animation loop
    let lastTime = Date.now();
    function animate() {
        const currentTime = Date.now();
        const deltaTime = ((currentTime - lastTime) / 1000) * simulationSpeed;
        lastTime = currentTime;

        updateSimulation(deltaTime);
        render();
        updateUI();

        animationId = requestAnimationFrame(animate);
    }
    animate();
}

function stopSimulation() {
    mode = 'setup';
    document.getElementById('modeIndicator').textContent = 'SETUP MODE';
    document.getElementById('modeIndicator').classList.remove('simulation');
    document.getElementById('setupControls').style.display = 'block';
    document.getElementById('simControls').style.display = 'none';

    if (animationId) {
        cancelAnimationFrame(animationId);
        animationId = null;
    }

    students = [];
    render();
}

// Simulation logic
class Student {
    constructor() {
        this.id = Student.nextId++;
        this.x = entrance.x;
        this.y = entrance.y;
        this.path = [];
        this.pathIndex = 0;
        this.state = State.DECIDING;
        this.speed = 40 + Math.random() * 30;
        this.eatingTimeRemaining = 0;
        this.currentStation = null;
        this.assignedTable = null;

        const rand = Math.random();
        if (rand < 0.15) {
            this.color = '#228B22';
            this.preferredStations = ['Salad Bar', 'True Balance', 'Stir Fry'];
        } else if (rand < 0.35) {
            this.color = '#3CB371';
            this.preferredStations = ['Pasta', 'Salad Bar', 'Stir Fry'];
        } else if (rand < 0.45) {
            this.color = '#FFA500';
            this.preferredStations = ['True Balance', 'Salad Bar'];
        } else {
            this.color = '#4682B4';
            this.preferredStations = ['Featured Food', 'Pasta', 'Stir Fry'];
        }
    }

    setPathTo(x, y) {
        const waypoints = pathfinder.findPath(this.x, this.y, x, y);
        this.path = waypoints.length > 0 ? waypoints : [];
        this.path.push({ x, y });
        this.pathIndex = 0;
    }

    update(dt) {
        // Check teleport
        for (const zone of teleportZones) {
            if (this.x >= zone.x && this.x <= zone.x + zone.width &&
                this.y >= zone.y && this.y <= zone.y + zone.height) {
                this.exitedViaTeleport = true;
                this.state = State.EXITING;
                return;
            }
        }

        // Move along path
        if (this.path.length > 0 && this.pathIndex < this.path.length) {
            const target = this.path[this.pathIndex];
            const dx = target.x - this.x;
            const dy = target.y - this.y;
            const dist = Math.sqrt(dx * dx + dy * dy);

            if (dist < this.speed * dt) {
                this.x = target.x;
                this.y = target.y;
                this.pathIndex++;
                if (this.pathIndex >= this.path.length) {
                    this.onReachedDestination();
                }
            } else {
                this.x += (dx / dist) * this.speed * dt;
                this.y += (dy / dist) * this.speed * dt;
            }
        }

        // Eating
        if (this.state === State.EATING) {
            this.eatingTimeRemaining -= dt;
            if (this.eatingTimeRemaining <= 0) {
                if (this.assignedTable) this.assignedTable.occupied = false;
                const dishStation = stations.find(s => s.type === 'Dish Return');
                if (dishStation) {
                    this.setPathTo(dishStation.x, dishStation.y);
                    this.state = State.MOVING_TO_DISH_RETURN;
                } else {
                    this.setPathTo(exit.x, exit.y);
                    this.state = State.EXITING;
                }
            }
        }
    }

    onReachedDestination() {
        if (this.state === State.MOVING_TO_STATION) {
            this.state = State.WAITING_IN_QUEUE;
            if (this.currentStation) this.currentStation.queue.push(this);
        } else if (this.state === State.MOVING_TO_TABLE) {
            this.state = State.EATING;
            this.eatingTimeRemaining = 600 + Math.random() * 600;
        } else if (this.state === State.MOVING_TO_DISH_RETURN) {
            this.setPathTo(exit.x, exit.y);
            this.state = State.EXITING;
        }
    }

    chooseStation() {
        let bestStation = null;
        let bestScore = Infinity;
        for (const type of this.preferredStations) {
            const station = stations.find(s => s.type === type);
            if (station) {
                const score = station.queue.length * 10 + this.preferredStations.indexOf(type);
                if (score < bestScore) {
                    bestScore = score;
                    bestStation = station;
                }
            }
        }
        return bestStation;
    }
}
Student.nextId = 0;

function updateSimulation(dt) {
    simulationTime += dt;
    timeSinceLastArrival += dt;

    if (timeSinceLastArrival >= arrivalRate) {
        students.push(new Student());
        timeSinceLastArrival = 0;
    }

    students.forEach(s => {
        if (s.state === State.DECIDING) {
            const chosen = s.chooseStation();
            if (chosen) {
                s.currentStation = chosen;
                s.setPathTo(chosen.x, chosen.y + 20);
                s.state = State.MOVING_TO_STATION;
            }
        }
        s.update(dt);
    });

    stations.forEach(station => {
        if (!station.currentStudent && station.queue.length > 0) {
            station.currentStudent = station.queue.shift();
            station.currentStudent.state = State.GETTING_SERVED;
            station.serviceTimeRemaining = station.serviceTime;
        }
        if (station.currentStudent) {
            station.serviceTimeRemaining -= dt;
            if (station.serviceTimeRemaining <= 0) {
                const student = station.currentStudent;
                const table = tables.find(t => !t.occupied);
                if (table) {
                    table.occupied = true;
                    student.assignedTable = table;
                    student.setPathTo(table.x, table.y);
                    student.state = State.MOVING_TO_TABLE;
                }
                station.currentStudent = null;
            }
        }
    });

    students = students.filter(s => {
        if (s.state === State.EXITING) {
            if (s.exitedViaTeleport) return false;
            const dx = s.x - exit.x;
            const dy = s.y - exit.y;
            return Math.sqrt(dx * dx + dy * dy) > 10;
        }
        return true;
    });
}

function renderSimulation() {
    // Draw walls (already in top-left format)
    ctx.fillStyle = '#2c2c2c';
    walls.forEach(w => ctx.fillRect(w.x, w.y, w.width, w.height));

    // Draw teleports (already in top-left format)
    ctx.fillStyle = 'rgba(0, 128, 64, 0.4)';
    teleportZones.forEach(z => ctx.fillRect(z.x, z.y, z.width, z.height));

    // Draw entrance (stored with center coordinates in items)
    const entranceItem = items.find(i => i.type === 'entrance');
    if (entranceItem) {
        ctx.fillStyle = 'rgba(255, 100, 100, 0.4)';
        const left = entranceItem.x - entranceItem.width / 2;
        const top = entranceItem.y - entranceItem.height / 2;
        ctx.fillRect(left, top, entranceItem.width, entranceItem.height);
    }

    // Draw stations (stored with center coordinates)
    stations.forEach(s => {
        ctx.fillStyle = s.color;
        const left = s.x - s.width / 2;
        const top = s.y - s.height / 2;
        ctx.fillRect(left, top, s.width, s.height);
        ctx.strokeStyle = '#000';
        ctx.lineWidth = 2;
        ctx.strokeRect(left, top, s.width, s.height);

        const q = s.queue.length + (s.currentStudent ? 1 : 0);
        ctx.fillStyle = '#fff';
        ctx.font = '11px Arial';
        ctx.textAlign = 'center';
        ctx.fillText(`Q: ${q}`, s.x, s.y + s.height/2 + 15);
    });

    // Draw tables (center coordinates)
    tables.forEach(t => {
        ctx.fillStyle = t.occupied ? 'rgba(100, 200, 100, 0.4)' : 'rgba(180, 180, 180, 0.3)';
        ctx.beginPath();
        ctx.arc(t.x, t.y, 8, 0, Math.PI * 2);
        ctx.fill();
    });

    // Draw students
    students.forEach(s => {
        ctx.fillStyle = s.color;
        ctx.beginPath();
        ctx.arc(s.x, s.y, 6, 0, Math.PI * 2);
        ctx.fill();
    });
}

function updateUI() {
    document.getElementById('studentCount').textContent = students.length;
    const min = Math.floor(simulationTime / 60);
    const sec = Math.floor(simulationTime % 60);
    document.getElementById('simTime').textContent = `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;

    document.getElementById('queueDisplay').innerHTML = stations.map(s => `
        <div style="font-size: 11px; margin: 3px 0; display: flex; justify-content: space-between;">
            <span>${s.type}</span>
            <span style="color: #e94560;">${s.queue.length + (s.currentStudent ? 1 : 0)}</span>
        </div>
    `).join('');
}

render();
