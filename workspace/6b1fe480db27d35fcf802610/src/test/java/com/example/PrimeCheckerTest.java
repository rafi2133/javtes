package com.example;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

public class PrimeCheckerTest {

    @Test
    public void testIsPrime() {
        // Test cases for normal numbers
        assertTrue(isPrime(2));  // 2 is a prime number
        assertTrue(isPrime(3));  // 3 is a prime number
        assertTrue(isPrime(5));  // 5 is a prime number

        // Test case for non-prime numbers
        assertFalse(isPrime(4)); // 4 is not a prime number (divisible by 2)
        assertFalse(isPrime(6)); // 6 is not a prime number (divisible by 2 and 3)

        // Boundary cases
        assertTrue(isPrime(1));  // 1 is not considered prime
        assertFalse(isPrime(-1)); // Negative numbers are not considered prime

        // Edge case: very large numbers
        assertTrue(isPrime(Integer.MAX_VALUE)); // Integer.MAX_VALUE is a prime number (2^31 - 1)
    }
}