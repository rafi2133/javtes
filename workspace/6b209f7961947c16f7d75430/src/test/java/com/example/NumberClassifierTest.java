package com.example;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

public class NumberClassifierTest {

    @BeforeEach
    public void setUp() {
        // Initialize any necessary resources or setup here
    }

    @Test
    public void testNegativeNumber() {
        assertEquals("negative", NumberClassifier.classify(-1));
    }

    @Test
    public void testZero() {
        assertEquals("zero", NumberClassifier.classify(0));
    }

    @Test
    public void testPositiveEvenNumber() {
        assertEquals("positive even", NumberClassifier.classify(2));
    }

    @Test
    public void testPositiveOddNumber() {
        assertEquals("positive odd", NumberClassifier.classify(3));
    }
}