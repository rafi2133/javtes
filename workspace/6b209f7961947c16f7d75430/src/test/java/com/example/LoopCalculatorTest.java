package com.example;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

public class LoopCalculatorTest {

    @Test
    public void testSumEvenNumbers() {
        assertEquals(30, LoopCalculator.sumEvenNumbers(10));
    }

    @Test
    public void testSumEvenNumbersWithZeroLimit() {
        assertEquals(0, LoopCalculator.sumEvenNumbers(0));
    }

    @Test
    public void testSumEvenNumbersWithNegativeLimit() {
        assertEquals(0, LoopCalculator.sumEvenNumbers(-5));
    }

    @Test
    public void testSumEvenNumbersWithSingleEvenNumber() {
        assertEquals(2, LoopCalculator.sumEvenNumbers(2));
    }
}