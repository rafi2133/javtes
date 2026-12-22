package com.example;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

public class GradeCalculatorTest {

    @Test
    public void testCalculateGrade() {
        // Test case 1: score is below 0
        assertEquals("Invalid", GradeCalculator.calculateGrade(-5));

        // Test case 2: score is above 100
        assertEquals("Invalid", GradeCalculator.calculateGrade(101));

        // Test case 3: score is between 90 and 89 (inclusive)
        assertEquals("A", GradeCalculator.calculateGrade(95));

        // Test case 4: score is between 80 and 79 (inclusive)
        assertEquals("B", GradeCalculator.calculateGrade(86));

        // Test case 5: score is between 70 and 69 (inclusive)
        assertEquals("C", GradeCalculator.calculateGrade(73));

        // Test case 6: score is between 60 and 59 (inclusive)
        assertEquals("D", GradeCalculator.calculateGrade(62));

        // Test case 7: score is exactly 100
        assertEquals("A", GradeCalculator.calculateGrade(100));

        // Test case 8: score is exactly 0
        assertEquals("F", GradeCalculator.calculateGrade(0));
    }
}