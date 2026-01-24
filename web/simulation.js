// Dining Hall Flow Simulation - V2 with Walls and Pathfinding

const canvas = document.getElementById('simulationCanvas');
const ctx = canvas.getContext('2d');

// Load floor plan image
const floorPlanImage = new Image();
floorPlanImage.src = '../assets/floorplan.png';
let imageLoaded = false;
floorPlanImage.onload = () => {
    imageLoaded = true;
    console.log('Floor plan image loaded');
};
floorPlanImage.onerror = () => {
    console.log('Floor plan image failed to load, continuing without it');
};

// Initialize pathfinder with walls from floor plan (smaller grid = more accurate)
const pathfinder = new PathFinder(FloorPlanData.walls, FloorPlanData.width, FloorPlanData.height, 10);

// Dietary preferences
const DietaryPreference = {
    VEGAN: 'VEGAN',
    VEGETARIAN: 'VEGETARIAN',
    ALLERGY_CONSCIOUS: 'ALLERGY_CONSCIOUS',
    OMNIVORE: 'OMNIVORE'
};

// Student states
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

// Load stations from floor plan data
const stations = FloorPlanData.stations.map(stationData => ({
    ...stationData,
    queue: [],
    currentStudent: null,
    serviceTimeRemaining: 0
}));

// Load other data from floor plan
const entrance = FloorPlanData.entrance;
const exit = FloorPlanData.exit;
const tables = FloorPlanData.tables;
const walls = FloorPlanData.walls;
const teleportZones = FloorPlanData.teleportZones;

// Collision detection helper
function checkCollisionWithOthers(student, newX, newY, allStudents) {
    const MIN_DISTANCE = 12; // Minimum distance between students
    for (const other of allStudents) {
        if (other.id === student.id) continue;
        const dx = newX - other.x;
        const dy = newY - other.y;
        const distance = Math.sqrt(dx * dx + dy * dy);
        if (distance < MIN_DISTANCE) {
            return true; // Collision detected
        }
    }
    return false;
}

// Check if student is in teleport zone
function checkTeleportZone(x, y) {
    for (const zone of teleportZones) {
        if (x >= zone.x && x <= zone.x + zone.width &&
            y >= zone.y && y <= zone.y + zone.height) {
            return true;
        }
    }
    return false;
}

// Student class with pathfinding
class Student {
    constructor() {
        this.id = Student.nextId++;
        this.x = entrance.x;
        this.y = entrance.y;
        this.path = [];
        this.pathIndex = 0;
        this.state = State.ENTERING;
        this.speed = 40 + Math.random() * 30; // pixels per second
        this.knowsWhatTheyWant = Math.random() > 0.5; // 50% know what they want, 50% look around first
        this.eatingTimeRemaining = 0;
        this.currentStation = null;
        this.assignedTable = null;

        // Assign dietary preference
        const rand = Math.random();
        if (rand < 0.15) {
            this.dietaryPreference = DietaryPreference.VEGAN;
            this.color = '#228B22';
            this.preferredStations = ['Salad Bar', 'True Balance', 'Stir Fry'];
        } else if (rand < 0.35) {
            this.dietaryPreference = DietaryPreference.VEGETARIAN;
            this.color = '#3CB371';
            this.preferredStations = ['Pasta', 'Salad Bar', 'Stir Fry', 'True Balance'];
        } else if (rand < 0.45) {
            this.dietaryPreference = DietaryPreference.ALLERGY_CONSCIOUS;
            this.color = '#FFA500';
            this.preferredStations = ['True Balance', 'Salad Bar'];
        } else {
            this.dietaryPreference = DietaryPreference.OMNIVORE;
            this.color = '#4682B4';
            this.preferredStations = ['Featured Food', 'Pasta', 'Stir Fry', 'Salad Bar'];
        }

        this.state = State.DECIDING;
    }

    setPathTo(targetX, targetY) {
        const waypoints = pathfinder.findPath(this.x, this.y, targetX, targetY);
        if (waypoints.length > 0) {
            this.path = waypoints;
            this.path.push({ x: targetX, y: targetY }); // Add final destination
            this.pathIndex = 0;
        } else {
            this.path = [{ x: targetX, y: targetY }];
            this.pathIndex = 0;
        }
    }

    update(deltaTime, allStudents) {
        // Check if in teleport zone - instantly exit
        if (checkTeleportZone(this.x, this.y)) {
            this.state = State.EXITING;
            this.exitedViaTeleport = true;
            return;
        }

        // Follow path if in moving states
        if (this.path.length > 0 && this.pathIndex < this.path.length &&
            (this.state === State.MOVING_TO_STATION || this.state === State.MOVING_TO_TABLE ||
             this.state === State.MOVING_TO_DISH_RETURN || this.state === State.EXITING)) {

            const target = this.path[this.pathIndex];
            const dx = target.x - this.x;
            const dy = target.y - this.y;
            const distance = Math.sqrt(dx * dx + dy * dy);

            if (distance < this.speed * deltaTime) {
                // Check collision before moving to waypoint
                if (!checkCollisionWithOthers(this, target.x, target.y, allStudents)) {
                    this.x = target.x;
                    this.y = target.y;
                }
                this.pathIndex++;

                // Reached final destination
                if (this.pathIndex >= this.path.length) {
                    this.path = [];
                    this.pathIndex = 0;
                    this.onReachedDestination();
                }
            } else {
                // Move towards waypoint with collision detection
                const newX = this.x + (dx / distance) * this.speed * deltaTime;
                const newY = this.y + (dy / distance) * this.speed * deltaTime;

                if (!checkCollisionWithOthers(this, newX, newY, allStudents)) {
                    this.x = newX;
                    this.y = newY;
                } else {
                    // Slow down when blocked
                    this.speed = Math.max(10, this.speed * 0.8);
                }
            }
        }

        // Handle eating
        if (this.state === State.EATING) {
            this.eatingTimeRemaining -= deltaTime;
            if (this.eatingTimeRemaining <= 0) {
                if (this.assignedTable) {
                    this.assignedTable.occupied = false;
                }
                this.state = State.MOVING_TO_DISH_RETURN;
                const dishStation = stations.find(s => s.type === 'Dish Return');
                if (dishStation) {
                    this.setPathTo(dishStation.x, dishStation.y);
                }
            }
        }
    }

    onReachedDestination() {
        switch (this.state) {
            case State.MOVING_TO_STATION:
                this.state = State.WAITING_IN_QUEUE;
                if (this.currentStation) {
                    this.currentStation.queue.push(this);
                }
                break;
            case State.MOVING_TO_TABLE:
                this.state = State.EATING;
                this.eatingTimeRemaining = 600 + Math.random() * 600; // 10-20 sim minutes
                break;
            case State.MOVING_TO_DISH_RETURN:
                this.state = State.DECIDING_SECOND_MEAL;
                setTimeout(() => {
                    if (Math.random() < 0.3) {
                        this.state = State.DECIDING; // Get dessert/second meal
                    } else {
                        this.setPathTo(exit.x, exit.y);
                        this.state = State.EXITING;
                    }
                }, 100);
                break;
        }
    }

    chooseStation() {
        let bestStation = null;
        let bestScore = Infinity;

        for (const stationType of this.preferredStations) {
            const station = stations.find(s => s.type === stationType);
            if (station) {
                const queueSize = station.queue.length + (station.currentStudent ? 1 : 0);
                const score = queueSize * 10 + this.preferredStations.indexOf(stationType);
                if (score < bestScore) {
                    bestScore = score;
                    bestStation = station;
                }
            }
        }

        return bestStation;
    }

    draw() {
        // Draw path (debug - optional)
        // ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
        // ctx.beginPath();
        // for (let i = this.pathIndex; i < this.path.length; i++) {
        //     if (i === this.pathIndex) ctx.moveTo(this.path[i].x, this.path[i].y);
        //     else ctx.lineTo(this.path[i].x, this.path[i].y);
        // }
        // ctx.stroke();

        // Draw student as circle
        ctx.fillStyle = this.color;
        ctx.beginPath();
        ctx.arc(this.x, this.y, 6, 0, Math.PI * 2);
        ctx.fill();

        // Draw X if eating
        if (this.state === State.EATING) {
            ctx.strokeStyle = '#fff';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(this.x - 4, this.y - 4);
            ctx.lineTo(this.x + 4, this.y + 4);
            ctx.moveTo(this.x + 4, this.y - 4);
            ctx.lineTo(this.x - 4, this.y + 4);
            ctx.stroke();
        }

        // Draw outline
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(this.x, this.y, 6, 0, Math.PI * 2);
        ctx.stroke();
    }
}

Student.nextId = 0;

// Simulation state
let students = [];
let simulationTime = 0;
let timeSinceLastArrival = 0;
let arrivalRate = 3.0;
let simulationSpeed = 1.0;

// Update stations
function updateStations(deltaTime) {
    stations.forEach(station => {
        if (station.currentStudent === null && station.queue.length > 0) {
            station.currentStudent = station.queue.shift();
            station.currentStudent.state = State.GETTING_SERVED;
            station.serviceTimeRemaining = station.serviceTime;
        }

        if (station.currentStudent) {
            station.serviceTimeRemaining -= deltaTime;
            if (station.serviceTimeRemaining <= 0) {
                // Student finished being served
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
}

// Main simulation loop
let lastTime = Date.now();
function simulate() {
    const currentTime = Date.now();
    const deltaTime = ((currentTime - lastTime) / 1000) * simulationSpeed;
    lastTime = currentTime;

    simulationTime += deltaTime;
    timeSinceLastArrival += deltaTime;

    // Spawn new students
    if (timeSinceLastArrival >= arrivalRate) {
        students.push(new Student());
        timeSinceLastArrival = 0;
    }

    // Update students
    students.forEach(student => {
        if (student.state === State.DECIDING) {
            const chosenStation = student.chooseStation();
            if (chosenStation) {
                student.currentStation = chosenStation;
                const queuePos = chosenStation.queue.length;
                const targetX = chosenStation.x + (queuePos * 12);
                const targetY = chosenStation.y + 30;
                student.setPathTo(targetX, targetY);
                student.state = State.MOVING_TO_STATION;
            }
        }

        student.update(deltaTime, students);
    });

    // Update stations
    updateStations(deltaTime);

    // Remove exited students
    students = students.filter(s => {
        if (s.state === State.EXITING) {
            // Remove if exited via teleport
            if (s.exitedViaTeleport) {
                return false;
            }
            // Remove if close enough to exit
            const dx = s.x - exit.x;
            const dy = s.y - exit.y;
            return Math.sqrt(dx * dx + dy * dy) > 10;
        }
        return true;
    });

    // Render
    render();

    // Update UI
    updateUI();

    requestAnimationFrame(simulate);
}

// Render function
function render() {
    // Clear canvas
    ctx.fillStyle = '#f5f5f0';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Draw floor plan image as background if loaded
    if (imageLoaded && floorPlanImage.complete) {
        ctx.globalAlpha = 0.6; // Make it semi-transparent
        ctx.drawImage(floorPlanImage, 0, 0, canvas.width, canvas.height);
        ctx.globalAlpha = 1.0; // Reset alpha
    } else {
        // Fallback: Draw walkable areas (light gray) if image not loaded
        ctx.fillStyle = '#e8e8e0';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        // Draw walls
        ctx.fillStyle = '#2c2c2c';
        walls.forEach(wall => {
            ctx.fillRect(wall.x, wall.y, wall.width, wall.height);
        });
    }

    // Draw teleport zones (dark green)
    ctx.fillStyle = 'rgba(0, 128, 64, 0.4)';
    teleportZones.forEach(zone => {
        ctx.fillRect(zone.x, zone.y, zone.width, zone.height);
    });

    // Draw entrance/exit
    ctx.fillStyle = 'rgba(255, 100, 100, 0.4)';
    ctx.fillRect(entrance.x - 40, entrance.y - 20, 80, 40);
    ctx.fillStyle = '#fff';
    ctx.font = '12px Arial';
    ctx.textAlign = 'center';
    ctx.fillText('ENTRANCE/EXIT', entrance.x, entrance.y + 4);

    // Draw stations
    stations.forEach(station => {
        ctx.fillStyle = station.color;
        ctx.fillRect(station.x - station.width / 2, station.y - station.height / 2, station.width, station.height);
        ctx.strokeStyle = '#000';
        ctx.lineWidth = 2;
        ctx.strokeRect(station.x - station.width / 2, station.y - station.height / 2, station.width, station.height);

        ctx.fillStyle = '#000';
        ctx.font = '9px Arial';
        ctx.textAlign = 'center';
        ctx.fillText(station.type, station.x, station.y + 3);

        // Draw queue count
        const queueSize = station.queue.length + (station.currentStudent ? 1 : 0);
        ctx.fillStyle = '#fff';
        ctx.font = '11px Arial';
        ctx.fillText(`Q: ${queueSize}`, station.x, station.y + station.height / 2 + 15);
    });

    // Draw tables
    tables.forEach(table => {
        ctx.fillStyle = table.occupied ? 'rgba(100, 200, 100, 0.4)' : 'rgba(180, 180, 180, 0.3)';
        ctx.beginPath();
        ctx.arc(table.x, table.y, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#666';
        ctx.lineWidth = 1;
        ctx.stroke();
    });

    // Draw students
    students.forEach(student => student.draw());
}

// Update UI
function updateUI() {
    document.getElementById('studentCount').textContent = students.length;

    const minutes = Math.floor(simulationTime / 60);
    const seconds = Math.floor(simulationTime % 60);
    document.getElementById('simTime').textContent =
        `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;

    // Update queue display
    const queueDisplay = document.getElementById('queueDisplay');
    queueDisplay.innerHTML = stations.map(station => {
        const queueSize = station.queue.length + (station.currentStudent ? 1 : 0);
        return `
            <div class="queue-item">
                <span style="flex: 1;">${station.type}</span>
                <span style="color: #e94560; font-weight: bold;">${queueSize}</span>
            </div>
        `;
    }).join('');
}

// Controls
document.getElementById('arrivalRate').addEventListener('input', (e) => {
    arrivalRate = parseFloat(e.target.value);
    document.getElementById('arrivalRateValue').textContent = arrivalRate.toFixed(1);
});

document.getElementById('speedControl').addEventListener('input', (e) => {
    simulationSpeed = parseFloat(e.target.value);
    document.getElementById('speedValue').textContent = simulationSpeed.toFixed(1);
});

// Start simulation
simulate();
