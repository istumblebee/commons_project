#!/bin/bash
# Quick test with faster arrival rate to see bottlenecks

echo "Running quick simulation test (15 seconds)..."
echo "This will show bottlenecks forming at stations"
echo ""

java -cp bin main.DiningHallSimulationTerminal 15
