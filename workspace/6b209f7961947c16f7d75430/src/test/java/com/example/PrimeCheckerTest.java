package com.example;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

public class PrimeCheckerTest {

    @BeforeEach
    public void setUp() {
        // Initialize any necessary resources or configurations here
    }

    @Test
    public void testSmallPrime() {
        assertTrue(PrimeChecker.isPrime(2));
    }

    @Test
    public void testLargePrime() {
        assertTrue(PrimeChecker.isPrime(17));
    }

    @Test
    public void testCompositeNumber() {
        assertFalse(PrimeChecker.isPrime(4));
    }

    // Additional tests to cover uncovered branches and boundary conditions

    @Test
    public void testZeroInput() {
        assertFalse(PrimeChecker.isPrime(0)); // Uncovered branch
    }

    @Test
    public void testNegativeNumber() {
        assertFalse(PrimeChecker.isPrime(-1)); // Uncovered branch
    }
}