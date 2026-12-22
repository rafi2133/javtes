package com.example;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

public class LoopCalculatorTest {

    @Test
    public void testSumEvenNumbers() {
        // Test case 1: Sum of even numbers from 1 to 5
        int limit = 5;
        int expectedSum = 6; // 2 + 4 = 6
        assertEquals(expectedSum, LoopCalculator.sumEvenNumbers(limit));

        // Test case 2: Sum of even numbers from 0 to 10
        limit = 10;
        expectedSum = 30; // 2 + 4 + 6 + 8 + 10 = 30
        assertEquals(expectedSum, LoopCalculator.sumEvenNumbers(limit));

        // Test case 3: Sum of even numbers from -5 to 5
        limit = -5;
        expectedSum = 0; // No even numbers in this range
        assertEquals(expectedSum, LoopCalculator.sumEvenNumbers(limit));
    }
}