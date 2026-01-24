#!/bin/bash
# Compile the Dining Hall Simulation

echo "Compiling Dining Hall Simulation..."

# Create output directory
mkdir -p bin

# Compile all Java files
javac -d bin $(find src -name "*.java")

if [ $? -eq 0 ]; then
    echo "✓ Compilation successful!"
    echo "Run with: ./run.sh"
else
    echo "✗ Compilation failed!"
    exit 1
fi
