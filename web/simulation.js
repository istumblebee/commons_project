// Dining Hall Flow Simulation - Web Version

const canvas = document.getElementById('simulationCanvas');
const ctx = canvas.getContext('2d');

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

// Station types
const StationType = {
    STIR_FRY: 'Stir Fry',
    TRUE_BALANCE: 'True Balance',
    SALAD_BAR: 'Salad Bar',
    PASTA: 'Pasta',
    FEATURED_FOOD: 'Featured Food',
    DRINKS: 'Drinks',
    ICE_CREAM: 'Ice Cream',
    DISH_RETURN: 'Dish Return'
};

// Stations based on floor plan
const stations = [
    { type: StationType.DRINKS, x: 350, y: 600, color: '#FFFF00', serviceTime: 5 },
    { type: StationType.STIR_FRY, x: 475, y: 625, color: '#FFC0CB', serviceTime: 30 },
    { type: StationType.TRUE_BALANCE, x: 520, y: 725, color: '#9370DB', serviceTime: 20 },
    { type: StationType.SALAD_BAR, x: 650, y: 775, color: '#ADD8E6', serviceTime: 15 },
    { type: StationType.PASTA, x: 805, y: 625, color: '#4169E1', serviceTime: 25 },
    { type: StationType.FEATURED_FOOD, x: 640, y: 610, color: '#90EE90', serviceTime: 20 },
    { type: StationType.ICE_CREAM, x: 340, y: 590, color: '#FFB6C1', serviceTime: 10 },
    { type: StationType.DISH_RETURN, x: 910, y: 635, color: '#FFA500', serviceTime: 5 }
];

// Initialize station queues
stations.forEach(station => {
    station.queue = [];
    station.currentStudent = null;
    station.serviceTimeRemaining = 0;
});

// Entrance and table positions
const entrance = { x: 300, y: 850 };
const exit = { x: 300, y: 850 };

// Table positions
const tables = [];
for (let x = 400; x < 850; x += 60) {
    for (let y = 350; y < 550; y += 60) {
        tables.push({ x, y, occupied: false });
    }
}
for (let x = 150; x < 300; x += 60) {
    for (let y = 80; y < 250; y += 60) {
        tables.push({ x, y, occupied: false });
    }
}

// Student class
class Student {
    constructor() {
        this.id = Student.nextId++;
        this.x = entrance.x;
        this.y = entrance.y;
        this.targetX = null;
        this.targetY = null;
        this.state = State.ENTERING;
        this.speed = 30 + Math.random() * 20; // pixels per second
        this.knowsWhatTheyWant = Math.random() > 0.5;
        this.eatingTimeRemaining = 0;
        this.currentStation = null;
        this.assignedTable = null;

        // Assign dietary preference
        const rand = Math.random();
        if (rand < 0.15) {
            this.dietaryPreference = DietaryPreference.VEGAN;
            this.color = '#228B22';
            this.preferredStations = [StationType.SALAD_BAR, StationType.TRUE_BALANCE, StationType.STIR_FRY];
        } else if (rand < 0.35) {
            this.dietaryPreference = DietaryPreference.VEGETARIAN;
            this.color = '#3CB371';
            this.preferredStations = [StationType.PASTA, StationType.SALAD_BAR, StationType.STIR_FRY, StationType.TRUE_BALANCE];
        } else if (rand < 0.45) {
            this.dietaryPreference = DietaryPreference.ALLERGY_CONSCIOUS;
            this.color = '#FFA500';
            this.preferredStations = [StationType.TRUE_BALANCE, StationType.SALAD_BAR];
        } else {
            this.dietaryPreference = DietaryPreference.OMNIVORE;
            this.color = '#4682B4';
            this.preferredStations = [StationType.FEATURED_FOOD, StationType.PASTA, StationType.STIR_FRY, StationType.SALAD_BAR];
        }

        this.state = State.DECIDING;
    }

    update(deltaTime) {
        // Move towards target if applicable
        if (this.targetX !== null && this.targetY !== null &&
            (this.state === State.MOVING_TO_STATION || this.state === State.MOVING_TO_TABLE ||
             this.state === State.MOVING_TO_DISH_RETURN || this.state === State.EXITING)) {

            const dx = this.targetX - this.x;
            const dy = this.targetY - this.y;
            const distance = Math.sqrt(dx * dx + dy * dy);

            if (distance < this.speed * deltaTime) {
                this.x = this.targetX;
                this.y = this.targetY;
                this.onReachedTarget();
            } else {
                this.x += (dx / distance) * this.speed * deltaTime;
                this.y += (dy / distance) * this.speed * deltaTime;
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
                const dishStation = stations.find(s => s.type === StationType.DISH_RETURN);
                this.targetX = dishStation.x;
                this.targetY = dishStation.y;
            }
        }
    }

    onReachedTarget() {
        switch (this.state) {
            case State.MOVING_TO_STATION:
                this.state = State.WAITING_IN_QUEUE;
                if (this.currentStation) {
                    this.currentStation.queue.push(this);
                }
                break;
            case State.MOVING_TO_TABLE:
                this.state = State.EATING;
                this.eatingTimeRemaining = 600 + Math.random() * 600; // 10-20 "minutes" in sim time
                break;
            case State.MOVING_TO_DISH_RETURN:
                this.state = State.DECIDING_SECOND_MEAL;
                setTimeout(() => {
                    if (Math.random() < 0.3) {
                        this.state = State.DECIDING; // Get dessert
                    } else {
                        this.targetX = exit.x;
                        this.targetY = exit.y;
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
                const score = station.queue.length * 10 + this.preferredStations.indexOf(stationType);
                if (score < bestScore) {
                    bestScore = score;
                    bestStation = station;
                }
            }
        }

        return bestStation;
    }

    draw() {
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
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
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
let totalStudentsSpawned = 0;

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
                    student.targetX = table.x;
                    student.targetY = table.y;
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
        totalStudentsSpawned++;
        timeSinceLastArrival = 0;
    }

    // Update students
    students.forEach(student => {
        if (student.state === State.DECIDING) {
            const chosenStation = student.chooseStation();
            if (chosenStation) {
                student.currentStation = chosenStation;
                student.targetX = chosenStation.x + (chosenStation.queue.length * 15);
                student.targetY = chosenStation.y + 20;
                student.state = State.MOVING_TO_STATION;
            }
        }

        student.update(deltaTime);
    });

    // Update stations
    updateStations(deltaTime);

    // Remove exited students
    students = students.filter(s => {
        if (s.state === State.EXITING) {
            const dx = s.x - exit.x;
            const dy = s.y - exit.y;
            return Math.sqrt(dx * dx + dy * dy) > 5;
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
    ctx.fillStyle = '#0f1923';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Draw entrance/exit
    ctx.fillStyle = 'rgba(255, 100, 100, 0.3)';
    ctx.fillRect(entrance.x - 40, entrance.y - 20, 80, 40);
    ctx.fillStyle = '#fff';
    ctx.font = '12px Arial';
    ctx.textAlign = 'center';
    ctx.fillText('ENTRANCE/EXIT', entrance.x, entrance.y);

    // Draw stations
    stations.forEach(station => {
        ctx.fillStyle = station.color;
        ctx.fillRect(station.x - 30, station.y - 15, 60, 30);
        ctx.strokeStyle = '#000';
        ctx.lineWidth = 2;
        ctx.strokeRect(station.x - 30, station.y - 15, 60, 30);

        ctx.fillStyle = '#000';
        ctx.font = '10px Arial';
        ctx.textAlign = 'center';
        ctx.fillText(station.type, station.x, station.y + 3);

        // Draw queue count
        ctx.fillStyle = '#fff';
        ctx.font = '12px Arial';
        ctx.fillText(`Q: ${station.queue.length + (station.currentStudent ? 1 : 0)}`, station.x, station.y + 40);
    });

    // Draw tables
    tables.forEach(table => {
        ctx.fillStyle = table.occupied ? 'rgba(100, 255, 100, 0.2)' : 'rgba(200, 200, 200, 0.1)';
        ctx.fillRect(table.x - 8, table.y - 8, 16, 16);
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
        const barWidth = Math.min(queueSize * 10, 100);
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
