package main.simulation;

import main.model.*;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.Random;

/**
 * Main simulation engine that manages students and stations
 */
public class SimulationEngine {
    private DiningHall diningHall;
    private List<Student> students;
    private double simulationTime; // seconds since start
    private double timeSinceLastArrival;
    private double arrivalRate; // seconds between arrivals
    private Random random;
    private int totalStudentsSpawned;
    private int maxStudents;

    public SimulationEngine(DiningHall diningHall) {
        this.diningHall = diningHall;
        this.students = new ArrayList<>();
        this.simulationTime = 0;
        this.timeSinceLastArrival = 0;
        this.arrivalRate = 3.0; // New student every 3 seconds
        this.random = new Random();
        this.totalStudentsSpawned = 0;
        this.maxStudents = 200; // Limit for demo
    }

    public void update(double deltaTime) {
        simulationTime += deltaTime;
        timeSinceLastArrival += deltaTime;

        // Spawn new students
        if (timeSinceLastArrival >= arrivalRate && totalStudentsSpawned < maxStudents) {
            spawnStudent();
            timeSinceLastArrival = 0;
        }

        // Update all students
        Iterator<Student> iter = students.iterator();
        while (iter.hasNext()) {
            Student student = iter.next();
            updateStudent(student, deltaTime);

            // Remove students who have exited
            if (student.getState() == Student.State.EXITING &&
                student.getPosition().distanceTo(diningHall.getExit()) < 5) {
                iter.remove();
            }
        }

        // Update all stations
        for (Station station : diningHall.getAllStations()) {
            station.update(deltaTime);
        }
    }

    private void spawnStudent() {
        Student student = new Student(diningHall.getEntrance());
        students.add(student);
        totalStudentsSpawned++;

        // Initially moving into the hall
        student.setState(Student.State.DECIDING);
    }

    private void updateStudent(Student student, double deltaTime) {
        switch (student.getState()) {
            case DECIDING:
                // Choose which station to go to
                Station.StationType chosenType = student.chooseStation(diningHall.getAllStations());
                Station chosenStation = diningHall.getStation(chosenType);

                if (chosenStation != null) {
                    Position queuePos = chosenStation.getQueuePosition(chosenStation.getQueueSize());
                    student.setTargetPosition(queuePos);
                    student.setState(Student.State.MOVING_TO_STATION);
                }
                break;

            case WAITING_IN_QUEUE:
                // Student is waiting, check if they're at front
                Station currentStation = findStudentStation(student);
                if (currentStation != null) {
                    currentStation.addToQueue(student);
                    student.setState(Student.State.GETTING_SERVED);
                }
                break;

            case GETTING_SERVED:
                // Station handles this, student will call finishAtStation when done
                if (student.getState() == Student.State.MOVING_TO_TABLE) {
                    Position table = diningHall.getAvailableTable();
                    student.setTargetPosition(table);
                }
                break;

            case MOVING_TO_DISH_RETURN:
                if (student.getTargetPosition() == null) {
                    student.setTargetPosition(diningHall.getDishReturnPosition());
                }
                break;

            case WAITING_AT_DISH_RETURN:
                // Quick dish return
                student.setState(Student.State.DECIDING_SECOND_MEAL);
                break;

            case DECIDING_SECOND_MEAL:
                if (student.wantsSecondMeal()) {
                    // Go get dessert or another item
                    student.setState(Student.State.DECIDING);
                } else {
                    // Exit
                    student.setTargetPosition(diningHall.getExit());
                    student.setState(Student.State.EXITING);
                }
                break;
        }

        student.update(deltaTime);
    }

    private Station findStudentStation(Student student) {
        // Find which station the student is at based on proximity
        Position studentPos = student.getPosition();
        for (Station station : diningHall.getAllStations()) {
            if (studentPos.distanceTo(station.getPosition()) < 50) {
                return station;
            }
        }
        return null;
    }

    public List<Student> getStudents() {
        return students;
    }

    public DiningHall getDiningHall() {
        return diningHall;
    }

    public double getSimulationTime() {
        return simulationTime;
    }

    public void setArrivalRate(double rate) {
        this.arrivalRate = rate;
    }
}
