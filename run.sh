#!/bin/bash
# Run the Dining Hall Simulation

if [ ! -d "bin" ]; then
    echo "No compiled classes found. Running compile.sh first..."
    ./compile.sh
fi

echo "Starting Dining Hall Simulation..."
java -cp bin main.DiningHallSimulation
