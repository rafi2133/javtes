# JavTes Demo Java Project

A small Maven project for testing the JavTes ZIP import, Java source browsing,
AI test generation, Maven test execution, and coverage-report workflow.

## Included classes

- `GradeCalculator`: grade boundaries and invalid-score handling.
- `DiscountCalculator`: member/non-member discount rules.
- `NumberClassifier`: positive, negative, zero, even, and odd cases.

## Requirements

- JDK 21 or newer
- Maven 3.9+

The project uses JUnit 5 and JaCoCo. It intentionally contains production
classes but no test classes, so JavTes can generate tests for them.
