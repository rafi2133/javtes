
import axios from "axios";

const API = axios.create({
    baseURL: import.meta.env.VITE_API_BASE_URL,
    timeout: 30000
});

// Retrieve all projects
export const getProjects = async () => {
    const response = await API.get("/projects");
    return response.data;
};

// Create a new project
export const createProject = async (projectData) => {
    const response = await API.post("/projects", projectData);
    return response.data;
};

// Import a Java Maven project
export const importProject = async (formData) => {
    const response = await API.post(
        "/projects/import",
        formData
    );

    return response.data;
};

// Retrieve files from an imported project
export const getProjectFiles = async (projectId) => {
    const response = await API.get(
        `/projects/${projectId}/files`
    );

    return response.data;
};

// Retrieve the content of a selected file
export const getProjectFileContent = async (
    projectId,
    filePath
) => {
    const response = await API.get(
        `/projects/${projectId}/files/content`,
        {
            params: {
                path: filePath
            }
        }
    );

    return response.data;
};

// Generate JUnit 5 tests
export const generateTests = async (projectId, filePath) => {
    const response = await API.post(
        `/projects/${projectId}/generate-tests`,
        { filePath },
        {
            timeout: 210000
        }
    );

    return response.data;
};

// Save generated or refined JUnit tests
export const saveGeneratedTests = async (
    projectId,
    filePath,
    generatedTestCode,
    overwrite = false
) => {
    const response = await API.post(
        `/projects/${projectId}/save-tests`,
        {
            filePath,
            generatedTestCode,
            overwrite
        }
    );

    return response.data;
};

// Execute Maven tests and retrieve JaCoCo coverage
export const runTests = async (projectId, filePath) => {
    const response = await API.post(
        `/projects/${projectId}/run-tests`,
        { filePath },
        {
            timeout: 210000
        }
    );

    return response.data;
};

// Generate coverage-guided refined JUnit tests
export const refineTests = async (projectId, filePath) => {
    const response = await API.post(
        `/projects/${projectId}/refine-tests`,
        { filePath },
        {
            // Refinement runs Maven first, then calls Ollama.
            timeout: 390000
        }
    );

    return response.data;
};
