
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

    const [generatingTests, setGeneratingTests] = useState(false);
    const [savingTests, setSavingTests] = useState(false);
    const [runningTests, setRunningTests] = useState(false);
    const [refiningTests, setRefiningTests] = useState(false);

    const [testPreview, setTestPreview] = useState(null);
    const [sourceFilePath, setSourceFilePath] = useState("");

    const [saveConflict, setSaveConflict] = useState(false);
    const [saveMessage, setSaveMessage] = useState("");

    const [testResults, setTestResults] = useState(null);
    const [refinementResult, setRefinementResult] = useState(null);

    const [error, setError] = useState("");


    // ------------------------------------------
    // CONVERT BACKEND FILE RESPONSE TO UI FILES
    // ------------------------------------------

    const normalizeProjectFiles = (data) => {
        if (
            !data ||
            data.success !== true ||
            !data.files ||
            typeof data.files !== "object"
        ) {
            throw new Error(
                data?.message ||
                "Backend returned an invalid project files response."
            );
        }

        const sourceFiles = (data.files.source || []).map(file => ({
            ...file,
            type: "java",
            sourceSet: "main"
        }));

        const testFiles = (data.files.tests || []).map(file => ({
            ...file,
            type: "java",
            sourceSet: "test"
        }));

        const configFiles = data.files.pom
            ? [{
                ...data.files.pom,
                type: "config",
                sourceSet: "config"
            }]
            : [];

        return [
            ...configFiles,
            ...sourceFiles,
            ...testFiles
        ];
    };


    // ------------------------------------------
    // LOAD PROJECT FILES
    // ------------------------------------------

    const refreshProjectFiles = async () => {
        const data = await getProjectFiles(project._id);
        const normalizedFiles = normalizeProjectFiles(data);

        setFiles(normalizedFiles);

        return normalizedFiles;
    };


    useEffect(() => {
        let cancelled = false;

        const loadFiles = async () => {
            try {
                setLoading(true);
                setError("");

                setFiles([]);
                setSelectedFile(null);
                setFileContent("");

                setTestPreview(null);
                setTestResults(null);
                setRefinementResult(null);

                const data = await getProjectFiles(project._id);

                if (cancelled) return;

                const normalizedFiles = normalizeProjectFiles(data);

                setFiles(normalizedFiles);

                const firstFile =
                    normalizedFiles.find(
                        file =>
                            file.type === "java" &&
                            file.sourceSet === "main"
                    ) ||
                    normalizedFiles.find(
                        file => file.type === "config"
                    ) ||
                    normalizedFiles.find(
                        file => file.type === "java"
                    );

                if (firstFile) {
                    setSelectedFile(firstFile);

                    const contentData = await getProjectFileContent(
                        project._id,
                        firstFile.path
                    );

                    if (cancelled) return;

                    setFileContent(contentData.content || "");
                }

            } catch (err) {
                if (!cancelled) {
                    setError(
                        err.response?.data?.message ||
                        err.message ||
                        "Unable to load project files."
                    );
                }
            } finally {
                if (!cancelled) {
                    setLoading(false);
                }
            }
        };

        if (project?._id) {
            loadFiles();
        }

        return () => {
            cancelled = true;
        };
    }, [project?._id]);


    // ------------------------------------------
    // READ SELECTED FILE
    // ------------------------------------------

    const handleFileClick = async (file) => {
        try {
            setReadingFile(true);
            setError("");

            setSelectedFile(file);
            setFileContent("");

            setTestPreview(null);
            setSaveConflict(false);
            setSaveMessage("");

            setRefinementResult(null);

            if (file.sourceSet === "main") {
                setSourceFilePath(file.path);
            }

            const data = await getProjectFileContent(
                project._id,
                file.path
            );

            setFileContent(data.content || "");

        } catch (err) {
            setError(
                err.response?.data?.message ||
                err.message ||
                "Unable to read this file."
            );
        } finally {
            setReadingFile(false);
        }
    };


    // ------------------------------------------
    // GENERATE JUNIT TESTS
    // POST /projects/:id/generate-tests
    // Body: { filePath }
    // ------------------------------------------

    const handleGenerateTests = async () => {
        if (
            !selectedFile ||
            selectedFile.type !== "java" ||
            selectedFile.sourceSet !== "main"
        ) {
            setError("Select a Java source file before generating tests.");
            return;
        }

        try {
            setGeneratingTests(true);
            setError("");

            setTestPreview(null);
            setTestResults(null);
            setRefinementResult(null);

            setSaveConflict(false);
            setSaveMessage("");

            setSourceFilePath(selectedFile.path);

            const data = await generateTests(
                project._id,
                selectedFile.path
            );

            if (!data.success) {
                throw new Error(
                    data.message || "Test generation failed."
                );
            }

            setTestPreview({
                type: "generated",
                code: data.generatedTestCode,
                testClassName: data.testClassName,
                testFilePath: data.testFilePath,
                model: data.model,
                validation: data.validation
            });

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


    // ------------------------------------------
    // SAVE GENERATED OR REFINED TESTS
    // Body: { filePath, generatedTestCode, overwrite }
    // ------------------------------------------

    const handleSaveTests = async (overwrite = false) => {
        if (!testPreview || !sourceFilePath) {
            setError("There is no test code available to save.");
            return;
        }

        try {
            setSavingTests(true);
            setError("");
            setSaveMessage("");

            const data = await saveGeneratedTests(
                project._id,
                sourceFilePath,
                testPreview.code,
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

            const refreshedFiles = await refreshProjectFiles();

            const savedFile = refreshedFiles.find(
                file => file.path === data.testFilePath
            );

            if (savedFile) {
                setSelectedFile(savedFile);
                setReadingFile(true);

                const contentData = await getProjectFileContent(
                    project._id,
                    savedFile.path
                );

                setFileContent(contentData.content || "");
            }

        } catch (err) {
            if (
                err.response?.status === 409 ||
                err.response?.data?.overwriteRequired
            ) {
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
            setReadingFile(false);
        }
    };


    // ------------------------------------------
    // RUN MAVEN TESTS AND READ JACOCO COVERAGE
    // Body: { filePath }
    // ------------------------------------------

    const handleRunTests = async () => {
        if (
            !selectedFile ||
            selectedFile.type !== "java" ||
            selectedFile.sourceSet !== "main"
        ) {
            setError(
                "Select a Java source file to run tests and inspect its coverage."
            );
            return;
        }

        try {
            setRunningTests(true);
            setError("");

            setTestResults(null);
            setRefinementResult(null);

            setSourceFilePath(selectedFile.path);

            const data = await runTests(
                project._id,
                selectedFile.path
            );

            if (!data.success) {
                throw new Error(
                    data.message || "Maven test execution failed."
                );
            }

            setTestResults(data);

        } catch (err) {
            setError(
                err.response?.data?.message ||
                err.message ||
                "Unable to run Maven tests."
            );
        } finally {
            setRunningTests(false);
        }
    };


    // ------------------------------------------
    // REFINE EXISTING TESTS
    // Body: { filePath }
    // ------------------------------------------

    const handleRefineTests = async () => {
        if (
            !selectedFile ||
            selectedFile.type !== "java" ||
            selectedFile.sourceSet !== "main"
        ) {
            setError(
                "Select a Java source file before refining tests."
            );
            return;
        }

        try {
            setRefiningTests(true);
            setError("");

            setTestPreview(null);
            setRefinementResult(null);

            setSourceFilePath(selectedFile.path);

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

            if (data.refinementNeeded && data.refinedTestCode) {
                setTestPreview({
                    type: "refined",
                    code: data.refinedTestCode,
                    testClassName: data.testClassName,
                    testFilePath: data.testFilePath,
                    model: "Local Ollama model",
                    validation: data.validation
                });
            } else {
                setTestPreview(null);
            }

        } catch (err) {
            setError(
                err.response?.data?.message ||
                err.message ||
                "Unable to refine existing tests."
            );
        } finally {
            setRefiningTests(false);
        }
    };


    // ------------------------------------------
    // RENDER FILE ITEM
    // ------------------------------------------

    // ------------------------------------------
    // RENDER FILE ITEM
    // ------------------------------------------

    const renderFile = (file) => {
        const isSelected = selectedFile?.path === file.path;

        return (
            <button
                type="button"
                key={file.path}
                onClick={() => handleFileClick(file)}
                aria-current={isSelected ? "true" : undefined}
                title={file.path}
                className={`
                group flex w-full items-center gap-3
                rounded-lg border px-3 py-2.5
                text-left text-sm
                transition-all duration-200
                focus:outline-none focus:ring-2 focus:ring-blue-500
                ${isSelected
                        ? "border-blue-500 bg-blue-500/10 text-blue-600 shadow-sm dark:text-blue-400 cursor-pointer"
                        : "border-transparent bg-transparent text-gray-600 hover:border-gray-200 hover:bg-gray-100 dark:text-gray-700 dark:hover:border-gray-700 dark:hover:bg-gray-400 cursor-pointer"
                    }
            `}
            >
                <span
                    className={`
                    flex h-8 w-8 shrink-0 items-center justify-center
                    rounded-md text-base
                    ${isSelected
                            ? "bg-blue-500 text-blue-800 dark:text-blue-800"
                            : "bg-gray-100 text-black dark:bg-gray-400 dark:text-gray-800"
                        }
                `}
                >
                    {file.type === "config" ? "⚙" : "J"}
                </span>

                <span className="min-w-0 flex-1 truncate font-medium">
                    {file.name}
                </span>

                {isSelected && (
                    <span className="shrink-0 text-xs font-semibold text-blue-600 dark:text-blue-800">
                        Selected
                    </span>
                )}
            </button>
        );
    };


    // ------------------------------------------
    // COVERAGE METRIC HELPERS
    // ------------------------------------------

    const getMetric = (coverage, metricName) => {
        if (!coverage) return null;

        const selectedClass = coverage.selectedClass;

        const metricAliases = {
            instructions: ["instructions", "instruction"],
            branches: ["branches", "branch"],
            lines: ["lines", "line"],
            methods: ["methods", "method"],
            complexity: ["complexity"]
        };

        const aliases = metricAliases[metricName] || [metricName];

        for (const alias of aliases) {
            const metric =
                selectedClass?.metrics?.[alias] ||
                selectedClass?.counters?.[alias] ||
                coverage.total?.[alias];

            if (metric) {
                return metric;
            }
        }

        return null;
    };


    const renderCoverageMetric = (label, metric) => {
        if (!metric) {
            return (
                <div className="coverage-metric" key={label}>
                    <span>{label}</span>
                    <strong>N/A</strong>
                </div>
            );
        }

        const percentage =
            metric.percentage === null ||
                metric.percentage === undefined
                ? "N/A"
                : `${metric.percentage}%`;

        return (
            <div className="coverage-metric" key={label}>
                <span>{label}</span>

                <strong>{percentage}</strong>

                <small>
                    {metric.covered ?? 0} covered /{" "}
                    {metric.total ?? 0} total
                </small>
            </div>
        );
    };


    const mainFiles = files.filter(
        file =>
            file.type === "java" &&
            file.sourceSet === "main"
    );

    const testFiles = files.filter(
        file =>
            file.type === "java" &&
            file.sourceSet === "test"
    );

    const configFiles = files.filter(
        file => file.type === "config"
    );


    // ------------------------------------------
    // INTERFACE
    // ------------------------------------------

    return (
        <section className="project-explorer">

            <div className="explorer-header">

                <div>
                    <h2>{project?.name || "Java Project"}</h2>

                    <p>
                        Browse source files, generate JUnit tests,
                        execute Maven tests and inspect coverage.
                    </p>
                </div>

                {onClose && (
                    <button
                        type="button"
                        className=" btn"
                        onClick={onClose}
                    >
                        Close
                    </button>
                )}

            </div>


            {error && (
                <div className="explorer-error">
                    {error}

                    <button
                        type="button"
                        onClick={() => setError("")}
                    >
                        ×
                    </button>
                </div>
            )}


            {loading ? (
                <div className="explorer-loading">
                    Loading Java project files...
                </div>
            ) : (
                <div className="explorer-layout">

                    {/* LEFT: PROJECT FILES */}

                    <aside className="file-sidebar">

                        <div className="sidebar-title">
                            PROJECT FILES
                        </div>


                        {configFiles.length > 0 && (
                            <div className="file-group">
                                <h4>Configuration</h4>

                                {configFiles.map(renderFile)}
                            </div>
                        )}


                        <div className="file-group">
                            <h4>Source Code</h4>

                            {mainFiles.map(renderFile)}

                            {mainFiles.length === 0 && (
                                <p className="empty-files">
                                    No main Java files found.
                                </p>
                            )}
                        </div>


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


                    {/* RIGHT: CODE AND TESTING */}

                    <main className="code-panel">

                        <div className="code-toolbar">

                            <div>
                                <span className="code-language">
                                    JAVA / XML
                                </span>

                                <strong>
                                    {selectedFile?.name || "Select a file"}
                                </strong>
                            </div>

                            {selectedFile && (
                                <span className="source-path">
                                    {selectedFile.path}
                                </span>
                            )}


                            {selectedFile?.type === "java" &&
                                selectedFile?.sourceSet === "main" && (
                                    <div className="explorer-actions">

                                        <button
                                            type="button"
                                            className="generate-tests-btn"
                                            onClick={handleGenerateTests}
                                            disabled={
                                                generatingTests ||
                                                readingFile ||
                                                runningTests ||
                                                refiningTests
                                            }
                                        >
                                            {generatingTests
                                                ? "Generating..."
                                                : "Generate Tests"}
                                        </button>

                                        <button
                                            type="button"
                                            className="run-tests-btn"
                                            onClick={handleRunTests}
                                            disabled={
                                                runningTests ||
                                                generatingTests ||
                                                refiningTests ||
                                                readingFile
                                            }
                                        >
                                            {runningTests
                                                ? "Running..."
                                                : "Run Tests"}
                                        </button>

                                        <button
                                            type="button"
                                            className="refine-tests-btn"
                                            onClick={handleRefineTests}
                                            disabled={
                                                refiningTests ||
                                                generatingTests ||
                                                runningTests ||
                                                readingFile
                                            }
                                        >
                                            {refiningTests
                                                ? "Refining..."
                                                : "Refine Tests"}
                                        </button>

                                    </div>
                                )}

                        </div>


                        {/* SELECTED FILE CONTENT */}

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


                        {/* GENERATED OR REFINED TEST PREVIEW */}

                        {testPreview && (
                            <div className="generated-test-panel">

                                <div className="generated-test-header">

                                    <div>
                                        <h3>
                                            {testPreview.type === "refined"
                                                ? "Refined JUnit 5 Tests"
                                                : "Generated JUnit 5 Tests"}
                                        </h3>

                                        <p>
                                            File:{" "}
                                            {testPreview.testFilePath ||
                                                testPreview.testClassName ||
                                                "Test file"}
                                        </p>

                                        {testPreview.model && (
                                            <p>
                                                Model: {testPreview.model}
                                            </p>
                                        )}

                                        {testPreview.validation && (
                                            <p>
                                                Validation:{" "}
                                                {testPreview.validation.passed
                                                    ? "Passed"
                                                    : "Not confirmed"}
                                            </p>
                                        )}
                                    </div>

                                </div>


                                <pre className="source-code generated-test-code">
                                    <code>{testPreview.code}</code>
                                </pre>


                                <div className="generated-test-actions">

                                    <button
                                        type="button"
                                        className="generate-tests-btn"
                                        onClick={() => handleSaveTests(false)}
                                        disabled={savingTests}
                                    >
                                        {savingTests
                                            ? "Saving..."
                                            : testPreview.type === "refined"
                                                ? "Save Refined Tests"
                                                : "Save Generated Tests"}
                                    </button>

                                </div>


                                {saveMessage && (
                                    <p className="save-message">
                                        {saveMessage}
                                    </p>
                                )}


                                {saveConflict && (
                                    <div className="save-conflict-panel">

                                        <p>
                                            A test file already exists.
                                            Do you want to replace it?
                                        </p>

                                        <button
                                            type="button"
                                            className="generate-tests-btn"
                                            onClick={() => handleSaveTests(true)}
                                            disabled={savingTests}
                                        >
                                            {savingTests
                                                ? "Saving..."
                                                : "Overwrite Existing Test"}
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => {
                                                setSaveConflict(false);
                                                setSaveMessage("");
                                            }}
                                            disabled={savingTests}
                                        >
                                            Cancel
                                        </button>

                                    </div>
                                )}

                            </div>
                        )}


                        {/* MAVEN TEST RESULTS */}

                        {testResults && (
                            <div className="test-results-panel">

                                <h3>Test Execution Results</h3>

                                <p>
                                    Status:{" "}
                                    <strong>
                                        {testResults.passed
                                            ? "PASSED"
                                            : "FAILED"}
                                    </strong>
                                </p>

                                <p>
                                    Exit code: {testResults.exitCode}
                                </p>

                                {testResults.timedOut && (
                                    <p>
                                        Maven execution timed out.
                                    </p>
                                )}

                                {testResults.outputExceeded && (
                                    <p>
                                        Maven output exceeded the configured limit.
                                    </p>
                                )}

                                {testResults.coverageWarning && (
                                    <p>
                                        {testResults.coverageWarning}
                                    </p>
                                )}


                                {testResults.coverage && (
                                    <div className="coverage-panel">

                                        <h4>JaCoCo Coverage</h4>

                                        {testResults.coverage.selectedClass && (
                                            <p>
                                                Selected class:{" "}
                                                {testResults.coverage.selectedClass.name}
                                            </p>
                                        )}

                                        <div className="coverage-grid">

                                            {renderCoverageMetric(
                                                "Instructions",
                                                getMetric(
                                                    testResults.coverage,
                                                    "instructions"
                                                )
                                            )}

                                            {renderCoverageMetric(
                                                "Branches",
                                                getMetric(
                                                    testResults.coverage,
                                                    "branches"
                                                )
                                            )}

                                            {renderCoverageMetric(
                                                "Lines",
                                                getMetric(
                                                    testResults.coverage,
                                                    "lines"
                                                )
                                            )}

                                            {renderCoverageMetric(
                                                "Methods",
                                                getMetric(
                                                    testResults.coverage,
                                                    "methods"
                                                )
                                            )}

                                        </div>

                                    </div>
                                )}


                                <h4>Maven Output</h4>

                                <pre className="test-output">
                                    {testResults.output || "No Maven output."}
                                </pre>

                                {testResults.errorOutput && (
                                    <>
                                        <h4>Error Output</h4>

                                        <pre className="test-output">
                                            {testResults.errorOutput}
                                        </pre>
                                    </>
                                )}

                            </div>
                        )}


                        {/* REFINEMENT RESULT */}

                        {refinementResult && (
                            <div className="refinement-result-panel">

                                <h3>Test Refinement</h3>

                                <p>
                                    {refinementResult.message}
                                </p>

                                {refinementResult.refinementNeeded === false && (
                                    <p>
                                        No additional tests are required
                                        based on the reported coverage.
                                    </p>
                                )}

                                {refinementResult.refinementPlan && (
                                    <>
                                        <h4>Refinement Plan</h4>

                                        <pre className="test-output">
                                            {refinementResult.refinementPlan}
                                        </pre>
                                    </>
                                )}

                                {refinementResult.planReview && (
                                    <>
                                        <h4>Plan Review</h4>

                                        <pre className="test-output">
                                            {refinementResult.planReview}
                                        </pre>
                                    </>
                                )}

                                {refinementResult.uncoveredMethods?.length > 0 && (
                                    <>
                                        <h4>Uncovered Methods</h4>

                                        <ul>
                                            {refinementResult.uncoveredMethods.map(
                                                (method, index) => (
                                                    <li key={`${method.name}-${index}`}>
                                                        {method.name}
                                                    </li>
                                                )
                                            )}
                                        </ul>
                                    </>
                                )}

                                {refinementResult.uncoveredLines?.length > 0 && (
                                    <>
                                        <h4>Uncovered Lines</h4>

                                        <p>
                                            {refinementResult.uncoveredLines
                                                .map(item => item.line)
                                                .join(", ")}
                                        </p>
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
