#!/bin/bash
# Run the Dining Hall Simulation in terminal mode (headless)

if [ ! -d "bin" ]; then
    echo "No compiled classes found. Running compile.sh first..."
    ./compile.sh
fi

# Default duration: 60 seconds (can be overridden with argument)
DURATION=${1:-60}

echo "Starting Dining Hall Simulation (Terminal Mode)..."
echo "Duration: ${DURATION} seconds"
echo ""

java -cp bin main.DiningHallSimulationTerminal $DURATION
