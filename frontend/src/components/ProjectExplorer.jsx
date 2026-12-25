
import { useEffect, useState } from "react";

import {
    getProjectFiles,
    getProjectFileContent,
    generateTests,
    saveGeneratedTests,
    runTests,
    refineTests
} from "../services/projectService";

import "./ProjectExplorer.css";

function ProjectExplorer({ project, onClose }) {
    const [files, setFiles] = useState([]);
    const [selectedFile, setSelectedFile] = useState(null);
    const [fileContent, setFileContent] = useState("");

    const [loading, setLoading] = useState(true);
    const [readingFile, setReadingFile] = useState(false);
    const [error, setError] = useState("");

    // Initial test generation
    const [generatingTests, setGeneratingTests] = useState(false);
    const [generatedTest, setGeneratedTest] = useState(null);

    // Saving initial generated tests
    const [savingTests, setSavingTests] = useState(false);
    const [saveConflict, setSaveConflict] = useState(false);
    const [saveMessage, setSaveMessage] = useState("");

    // Maven execution and coverage
    const [runningTests, setRunningTests] = useState(false);
    const [runResult, setRunResult] = useState(null);

    // Coverage-guided refinement
    const [refiningTests, setRefiningTests] = useState(false);
    const [refinementResult, setRefinementResult] = useState(null);

    // Saving refined tests
    const [savingRefinedTests, setSavingRefinedTests] = useState(false);
    const [refinedSaveConflict, setRefinedSaveConflict] = useState(false);
    const [refinedSaveMessage, setRefinedSaveMessage] = useState("");

    const isMainJavaFile =
        selectedFile?.type === "java" &&
        selectedFile?.sourceSet === "main";

    const isBusy =
        readingFile ||
        generatingTests ||
        runningTests ||
        refiningTests ||
        savingTests ||
        savingRefinedTests;

    // Refresh the project file list
    const refreshProjectFiles = async () => {
        const data = await getProjectFiles(project._id);
        setFiles(data.files);
    };

    // Save initial generated JUnit tests
    const handleSaveGeneratedTests = async (overwrite = false) => {
        if (!generatedTest || !selectedFile) {
            return;
        }

        try {
            setSavingTests(true);
            setError("");
            setSaveMessage("");

            const data = await saveGeneratedTests(
                project._id,
                generatedTest.sourceFile || selectedFile.path,
                generatedTest.generatedTestCode,
                overwrite
            );

            if (!data.success) {
                throw new Error(
                    data.message || "Unable to save tests."
                );
            }

            setSaveConflict(false);
            setSaveMessage(
                `Tests saved successfully: ${data.testFilePath}`
            );

            await refreshProjectFiles();
            // Remove the outdated initial generated-test preview
setGeneratedTest(null);

            // Select the newly saved test file
            const refreshedData = await getProjectFiles(project._id);

            const savedFile = refreshedData.files.find(
                file => file.path === data.testFilePath
            );

            if (savedFile) {
                setSelectedFile(savedFile);

                const contentData = await getProjectFileContent(
                    project._id,
                    savedFile.path
                );

                setFileContent(contentData.file.content);
            }

        } catch (err) {
            if (err.response?.status === 409) {
                setSaveConflict(true);
                setSaveMessage(
                    "A test file already exists. Confirm before replacing it."
                );
            } else {
                setError(
                    err.response?.data?.message ||
                    err.message ||
                    "Unable to save generated tests."
                );
            }
        } finally {
            setSavingTests(false);
        }
    };

    // Execute Maven tests and retrieve JaCoCo coverage
    const handleRunTests = async () => {
        if (!isMainJavaFile) {
            return;
        }

        try {
            setRunningTests(true);
            setError("");
            setRunResult(null);
            setRefinementResult(null);
            setRefinedSaveMessage("");

            const data = await runTests(
                project._id,
                selectedFile.path
            );

            if (!data.success) {
                throw new Error(
                    data.message || "Maven execution failed."
                );
            }

            setRunResult(data);

        } catch (err) {
            setError(
                err.response?.data?.message ||
                err.message ||
                "Unable to execute Maven tests."
            );
        } finally {
            setRunningTests(false);
        }
    };

    // Request coverage-guided test refinement
    const handleRefineTests = async () => {
        if (!isMainJavaFile) {
            return;
        }

        try {
            setRefiningTests(true);
            setError("");
            setRefinementResult(null);
            setRefinedSaveMessage("");
            setRefinedSaveConflict(false);

            const data = await refineTests(
                project._id,
                selectedFile.path
            );

            if (!data.success) {
                throw new Error(
                    data.message || "Test refinement failed."
                );
            }

            setRefinementResult(data);

        } catch (err) {
            setError(
                err.response?.data?.message ||
                err.message ||
                "Unable to refine tests."
            );
        } finally {
            setRefiningTests(false);
        }
    };

    // Save refined tests separately from the initial generated tests
    const handleSaveRefinedTests = async (overwrite = false) => {
        if (
            !refinementResult?.refinedTestCode ||
            !selectedFile
        ) {
            return;
        }

        try {
            setSavingRefinedTests(true);
            setError("");
            setRefinedSaveMessage("");

            const data = await saveGeneratedTests(
                project._id,
                refinementResult.sourceFile || selectedFile.path,
                refinementResult.refinedTestCode,
                overwrite
            );

            if (!data.success) {
                throw new Error(
                    data.message || "Unable to save refined tests."
                );
            }

            setRefinedSaveConflict(false);

            setRefinedSaveMessage(
                `Refined tests saved successfully: ${data.testFilePath}`
            );

            await refreshProjectFiles();

        } catch (err) {
            if (err.response?.status === 409) {
                setRefinedSaveConflict(true);
                setRefinedSaveMessage(
                    "A test file already exists. Confirm before replacing it."
                );
            } else {
                setError(
                    err.response?.data?.message ||
                    err.message ||
                    "Unable to save refined tests."
                );
            }
        } finally {
            setSavingRefinedTests(false);
        }
    };

    // Load project files when a project is selected
    useEffect(() => {
        let cancelled = false;

        const loadFiles = async () => {
            try {
                setLoading(true);
                setError("");
                setFiles([]);
                setSelectedFile(null);
                setFileContent("");
                setGeneratedTest(null);
                setRunResult(null);
                setRefinementResult(null);
                setSaveMessage("");
                setRefinedSaveMessage("");

                const data = await getProjectFiles(project._id);

                if (cancelled) return;

                setFiles(data.files);

                // Select the first main Java source file
                const firstFile =
                    data.files.find(
                        file =>
                            file.type === "java" &&
                            file.sourceSet === "main"
                    ) ||
                    data.files.find(file => file.type === "config");

                if (firstFile) {
                    setSelectedFile(firstFile);

                    const contentData = await getProjectFileContent(
                        project._id,
                        firstFile.path
                    );

                    if (cancelled) return;

                    setFileContent(contentData.file.content);
                }

            } catch (err) {
                if (!cancelled) {
                    setError(
                        err.response?.data?.message ||
                        "Unable to load project files."
                    );
                }
            } finally {
                if (!cancelled) {
                    setLoading(false);
                }
            }
        };

        loadFiles();

        return () => {
            cancelled = true;
        };

    }, [project._id]);

    // Read a selected file
    const handleFileClick = async (file) => {
        try {
            setReadingFile(true);
            setError("");

            setSelectedFile(file);
            setGeneratedTest(null);
            setRunResult(null);
            setRefinementResult(null);

            setSaveConflict(false);
            setSaveMessage("");
            setRefinedSaveConflict(false);
            setRefinedSaveMessage("");

            setFileContent("");

            const data = await getProjectFileContent(
                project._id,
                file.path
            );

            setFileContent(data.file.content);

        } catch (err) {
            setError(
                err.response?.data?.message ||
                "Unable to read this file."
            );
        } finally {
            setReadingFile(false);
        }
    };

    // Generate initial JUnit 5 tests
    const handleGenerateTests = async () => {
        if (!isMainJavaFile) {
            return;
        }

        try {
            setGeneratingTests(true);
            setError("");
            setGeneratedTest(null);
            setSaveMessage("");
            setSaveConflict(false);

            const data = await generateTests(
                project._id,
                selectedFile.path
            );

            if (!data.success) {
                throw new Error(
                    data.message || "Test generation failed."
                );
            }

            setGeneratedTest(data);

        } catch (err) {
            setError(
                err.response?.data?.message ||
                err.message ||
                "Unable to generate tests."
            );
        } finally {
            setGeneratingTests(false);
        }
    };

    // Organize project files
    const mainFiles = files.filter(
        file => file.sourceSet === "main"
    );

    const testFiles = files.filter(
        file => file.sourceSet === "test"
    );

    const configFiles = files.filter(
        file => file.type === "config"
    );

    // Coverage metrics for the selected application class
    const selectedClassMetrics =
        runResult?.coverage?.targetClass?.metrics;

    const coverageCards = selectedClassMetrics
        ? [
            {
                label: "Instructions",
                metric: selectedClassMetrics.instructions
            },
            {
                label: "Branches",
                metric: selectedClassMetrics.branches
            },
            {
                label: "Lines",
                metric: selectedClassMetrics.lines
            },
            {
                label: "Methods",
                metric: selectedClassMetrics.methods
            }
        ]
        : [];

    // Coverage metrics returned by the refinement endpoint
    const refinementCoverageCards = refinementResult?.baselineCoverage
        ? [
            {
                label: "Instructions",
                metric: refinementResult.baselineCoverage.instructions
            },
            {
                label: "Branches",
                metric: refinementResult.baselineCoverage.branches
            },
            {
                label: "Lines",
                metric: refinementResult.baselineCoverage.lines
            }
        ]
        : [];

    // Extract the JUnit test summary from Maven output
    const testSummary = runResult?.output?.match(
        /Tests run:\s*\d+,\s*Failures:\s*\d+,\s*Errors:\s*\d+,\s*Skipped:\s*\d+/
    )?.[0];

    // Reusable file item
    const renderFile = (file) => (
        <button
            key={file.path}
            type="button"
            className={`file-item ${
                selectedFile?.path === file.path
                    ? "selected"
                    : ""
            }`}
            onClick={() => handleFileClick(file)}
        >
            <span className="file-icon">
                {file.type === "config" ? "⚙" : "☕"}
            </span>

            <span className="file-name">
                {file.name}
            </span>
        </button>
    );

    return (
        <section className="explorer-container ">
            {/* Explorer header */}
            <header className="explorer-header">
                <div>
                    <h2>{project.name}</h2>

                    <p>
                        Java Maven Project · Project Explorer
                    </p>
                </div>

                <button
                    type="button"
                    className="close-explorer btn"
                    onClick={onClose}
                >
                    Close Explorer
                </button>
            </header>

            {/* Error message */}
            {error && (
                <div className="explorer-error ">
                    {error}
                </div>
            )}

            {loading ? (
                <div className="explorer-loading ">
                    Loading Java project files...
                </div>
            ) : (
                <div className="explorer-layout">

                    {/* Left file explorer */}
                    <aside className="file-sidebar">

                        <div className="sidebar-title">
                            PROJECT FILES
                        </div>

                        {/* Configuration files */}
                        {configFiles.length > 0 && (
                            <div className="file-group">
                                <h4>Configuration</h4>

                                {configFiles.map(renderFile)}
                            </div>
                        )}

                        {/* Main Java source files */}
                        <div className="file-group">
                            <h4>Source Code</h4>

                            {mainFiles.map(renderFile)}

                            {mainFiles.length === 0 && (
                                <p className="empty-files">
                                    No main Java files found.
                                </p>
                            )}
                        </div>

                        {/* Test Java files */}
                        {testFiles.length > 0 && (
                            <div className="file-group">
                                <h4>Test Code</h4>

                                {testFiles.map(renderFile)}
                            </div>
                        )}

                        <div className="file-count">
                            {files.length} files detected
                        </div>

                    </aside>

                    {/* Right source code viewer */}
                    <main className="code-panel">

                        {/* Code toolbar */}
                        <div className="code-toolbar">

                            <div>
                                <span className="code-language">
                                    JAVA / XML
                                </span>

                                <strong>
                                    {selectedFile?.name ||
                                        "Select a file"}
                                </strong>

                                {selectedFile && (
                                    <span className="source-path">
                                        {selectedFile.path}
                                    </span>
                                )}
                            </div>

                            {/* Project testing actions */}
                            {isMainJavaFile && (
                                <div className="project-action-buttons">

                                    <button
                                        type="button"
                                        className="generate-tests-btn"
                                        onClick={handleGenerateTests}
                                        disabled={isBusy}
                                    >
                                        {generatingTests
                                            ? "Generating..."
                                            : "Generate Tests"}
                                    </button>

                                    <button
                                        type="button"
                                        className="run-tests-btn"
                                        onClick={handleRunTests}
                                        disabled={isBusy}
                                    >
                                        {runningTests
                                            ? "Running Maven..."
                                            : "Run Tests"}
                                    </button>

                                    <button
                                        type="button"
                                        className="refine-tests-btn"
                                        onClick={handleRefineTests}
                                        disabled={isBusy}
                                    >
                                        {refiningTests
                                            ? "Refining..."
                                            : "Refine Tests"}
                                    </button>

                                </div>
                            )}

                        </div>

                        {/* Original source code */}
                        {readingFile ? (
                            <div className="explorer-loading">
                                Reading file...
                            </div>
                        ) : selectedFile ? (
                            <pre className="source-code">
                                <code>{fileContent}</code>
                            </pre>
                        ) : (
                            <div className="empty-editor">
                                Select a file from the project explorer.
                            </div>
                        )}

                        {/* Maven execution results */}
                        {runResult && (
                            <div className="test-results-panel">

                                <h3>Test Execution Results</h3>

                                <div className={`test-status ${
                                    runResult.build?.passed
                                        ? "test-status-success"
                                        : "test-status-failure"
                                }`}>
                                    {runResult.build?.passed
                                        ? "Maven build successful"
                                        : "Maven build failed"}
                                </div>

                                <div className="test-result-summary">
                                    <p>
                                        <strong>Exit code:</strong>{" "}
                                        {runResult.build?.exitCode ?? "N/A"}
                                    </p>

                                    {testSummary && (
                                        <p>
                                            <strong>JUnit:</strong>{" "}
                                            {testSummary}
                                        </p>
                                    )}
                                </div>

                                {runResult.coverageWarning && (
                                    <p className="coverage-warning">
                                        {runResult.coverageWarning}
                                    </p>
                                )}

                                {selectedClassMetrics && (
                                    <>
                                        <h4>
                                            JaCoCo Coverage — Selected Class
                                        </h4>

                                        <div className="coverage-grid">
                                            {coverageCards.map(item => (
                                                <div
                                                    className="coverage-card"
                                                    key={item.label}
                                                >
                                                    <span className="coverage-label">
                                                        {item.label}
                                                    </span>

                                                    <strong className="coverage-value">
                                                        {item.metric?.percentage == null
                                                            ? "N/A"
                                                            : `${item.metric.percentage}%`}
                                                    </strong>

                                                    <span className="coverage-detail">
                                                        {item.metric
                                                            ? `${item.metric.covered} covered / ${item.metric.total} total`
                                                            : "Not measured"}
                                                    </span>
                                                </div>
                                            ))}
                                        </div>

                                        {runResult.coverage?.targetClass && (
                                            <p className="coverage-class-name">
                                                Class:{" "}
                                                {runResult.coverage.targetClass.name}
                                            </p>
                                        )}
                                    </>
                                )}

                                {runResult.coverage?.targetClass?.uncoveredLines?.length > 0 && (
                                    <div className="uncovered-lines">
                                        <h4>Uncovered Source Lines</h4>

                                        <ul>
                                            {runResult.coverage.targetClass.uncoveredLines.map(
                                                line => (
                                                    <li key={line.line}>
                                                        Line {line.line}:{" "}
                                                        {line.missedInstructions} missed instructions,{" "}
                                                        {line.missedBranches} missed branches
                                                    </li>
                                                )
                                            )}
                                        </ul>
                                    </div>
                                )}

                                <details className="test-output-details">
                                    <summary>View Maven output</summary>

                                    <pre>
                                        {runResult.output || "No standard output."}
                                        {runResult.errorOutput
                                            ? `\n${runResult.errorOutput}`
                                            : ""}
                                    </pre>
                                </details>

                            </div>
                        )}

                        {/* Initial generated test code */}
                        {generatedTest && (
                            <div className="generated-test-panel">

                                <div className="generated-test-header">
                                    <div>
                                        <h3>
                                            Generated JUnit 5 Tests
                                        </h3>

                                        <p>
                                            File: {generatedTest.testFileName}
                                        </p>

                                        <p>
                                            Model: {generatedTest.model}
                                        </p>
                                    </div>
                                </div>

                                <pre className="source-code generated-test-code">
                                    <code>
                                        {generatedTest.generatedTestCode}
                                    </code>
                                </pre>

                                <div className="generated-test-actions">
                                    <button
                                        type="button"
                                        className="generate-tests-btn"
                                        onClick={() =>
                                            handleSaveGeneratedTests(false)
                                        }
                                        disabled={isBusy}
                                    >
                                        {savingTests
                                            ? "Saving..."
                                            : "Save Generated Tests"}
                                    </button>
                                </div>

                                {saveMessage && (
                                    <p className="save-success-message">
                                        {saveMessage}
                                    </p>
                                )}

                                {saveConflict && (
                                    <div className="save-conflict-panel">
                                        <p>
                                            This test file already exists.
                                            Do you want to replace it?
                                        </p>

                                        <button
                                            type="button"
                                            className="generate-tests-btn"
                                            onClick={() =>
                                                handleSaveGeneratedTests(true)
                                            }
                                            disabled={isBusy}
                                        >
                                            Overwrite Existing Test
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => {
                                                setSaveConflict(false);
                                                setSaveMessage("");
                                            }}
                                            disabled={isBusy}
                                        >
                                            Cancel
                                        </button>
                                    </div>
                                )}

                            </div>
                        )}

                        {/* Coverage-guided refinement results */}
                        {refinementResult && (
                            <div className="refinement-panel">

                                <h3>
                                    Coverage-Guided Refinement
                                </h3>

                                <p>
                                    {refinementResult.message}
                                </p>

                                {!refinementResult.refinementNeeded ? (
                                    <div className="refinement-no-change">
                                        All measured application methods are
                                        covered. Additional test generation
                                        was not necessary.
                                    </div>
                                ) : (
                                    <>
                                        <p>
                                            <strong>Model:</strong>{" "}
                                            {refinementResult.model}
                                        </p>

                                        <p>
                                            <strong>Target file:</strong>{" "}
                                            {refinementResult.testFilePath}
                                        </p>

                                        <h4>Coverage Before Refinement</h4>

                                        <div className="coverage-grid">
                                            {refinementCoverageCards.map(item => (
                                                <div
                                                    className="coverage-card"
                                                    key={item.label}
                                                >
                                                    <span className="coverage-label">
                                                        {item.label}
                                                    </span>

                                                    <strong className="coverage-value">
                                                        {item.metric?.percentage == null
                                                            ? "N/A"
                                                            : `${item.metric.percentage}%`}
                                                    </strong>

                                                    <span className="coverage-detail">
                                                        {item.metric
                                                            ? `${item.metric.covered} covered / ${item.metric.total} total`
                                                            : "Not measured"}
                                                    </span>
                                                </div>
                                            ))}
                                        </div>

                                        {refinementResult.uncoveredMethods?.length > 0 && (
                                            <div className="uncovered-lines">
                                                <h4>
                                                    Methods Requiring Better Coverage
                                                </h4>

                                                {refinementResult.uncoveredMethods.map(
                                                    method => (
                                                        <p key={`${method.name}-${method.descriptor}`}>
                                                            <strong>
                                                                {method.name}
                                                            </strong>
                                                            {" "}— Instruction coverage:{" "}
                                                            {method.metrics.instructions?.percentage ?? "N/A"}%
                                                            {" "}— Branch coverage:{" "}
                                                            {method.metrics.branches?.percentage ?? "N/A"}%
                                                        </p>
                                                    )
                                                )}
                                            </div>
                                        )}

                                        <h4>Refined JUnit 5 Test Preview</h4>

                                        <pre className="source-code generated-test-code">
                                            <code>
                                                {refinementResult.refinedTestCode}
                                            </code>
                                        </pre>

                                        <div className="refinement-actions">
                                            <button
                                                type="button"
                                                className="save-refined-btn"
                                                onClick={() =>
                                                    handleSaveRefinedTests(false)
                                                }
                                                disabled={isBusy}
                                            >
                                                {savingRefinedTests
                                                    ? "Saving..."
                                                    : "Save Refined Tests"}
                                            </button>
                                        </div>

                                        {refinedSaveMessage && (
                                            <p className="save-success-message">
                                                {refinedSaveMessage}
                                            </p>
                                        )}

                                        {refinedSaveConflict && (
                                            <div className="save-conflict-panel">
                                                <p>
                                                    A test file already exists.
                                                    Do you want to replace it
                                                    with the refined version?
                                                </p>

                                                <button
                                                    type="button"
                                                    className="save-refined-btn"
                                                    onClick={() =>
                                                        handleSaveRefinedTests(true)
                                                    }
                                                    disabled={isBusy}
                                                >
                                                    Overwrite with Refined Tests
                                                </button>

                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setRefinedSaveConflict(false);
                                                        setRefinedSaveMessage("");
                                                    }}
                                                    disabled={isBusy}
                                                >
                                                    Cancel
                                                </button>
                                            </div>
                                        )}
                                    </>
                                )}

                            </div>
                        )}

                    </main>

                </div>
            )}

        </section>
    );
}

export default ProjectExplorer;
