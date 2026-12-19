
package com.example;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

public class PrimeCheckerTest {

    @Test
    public void testSmallPrime() {
        assertTrue(PrimeChecker.isPrime(2));
    }
}
