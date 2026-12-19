package com.example;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

public class GradeCalculatorTest {

    @Test
    public void testCalculateGrade() {
        // Test cases for valid scores
        assertEquals("A", GradeCalculator.calculateGrade(95));
        assertEquals("B", GradeCalculator.calculateGrade(82));
        assertEquals("C", GradeCalculator.calculateGrade(76));
        assertEquals("D", GradeCalculator.calculateGrade(63));
        assertEquals("F", GradeCalculator.calculateGrade(40));

        // Test cases for invalid scores
        assertEquals("Invalid", GradeCalculator.calculateGrade(-1));
        assertEquals("Invalid", GradeCalculator.calculateGrade(101));
    }
}