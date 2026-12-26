
import axios from "axios";

const API = axios.create({
    baseURL:
        import.meta.env.VITE_API_BASE_URL ||
        "http://localhost:5000/api",
    timeout: 30000,
    headers: {
        "Content-Type": "application/json"
    }
});

// ------------------------------------------
// PROJECT MANAGEMENT
// ------------------------------------------

export const getProjects = async () => {
    const response = await API.get("/projects");
    return response.data;
};

export const getProjectById = async (projectId) => {
    const response = await API.get(`/projects/${projectId}`);
    return response.data;
};

export const createProject = async (projectData) => {
    const response = await API.post("/projects", projectData);
    return response.data;
};

export const importProject = async (formData) => {
    const response = await API.post(
        "/projects/import",
        formData,
        {
            headers: {
                "Content-Type": "multipart/form-data"
            },
            timeout: 120000
        }
    );

    return response.data;
};

// ------------------------------------------
// PROJECT FILES
// ------------------------------------------

export const getProjectFiles = async (projectId) => {
    const response = await API.get(
        `/projects/${projectId}/files`
    );

    return response.data;
};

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

// ------------------------------------------
// AI TEST GENERATION
// ------------------------------------------

export const generateTests = async (
    projectId,
    filePath
) => {
    const response = await API.post(
        `/projects/${projectId}/generate-tests`,
        {
            filePath
        },
        {
            timeout: 600000
        }
    );

    return response.data;
};

// ------------------------------------------
// SAVE GENERATED OR REFINED TESTS
// ------------------------------------------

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
        },
        {
            timeout: 30000
        }
    );

    return response.data;
};

// ------------------------------------------
// MAVEN TEST EXECUTION AND JACOCO
// ------------------------------------------

export const runTests = async (
    projectId,
    filePath = null
) => {
    const response = await API.post(
        `/projects/${projectId}/run-tests`,
        {
            filePath
        },
        {
            timeout: 240000
        }
    );

    return response.data;
};

// ------------------------------------------
// COVERAGE-GUIDED TEST REFINEMENT
// ------------------------------------------

export const refineTests = async (
    projectId,
    filePath
) => {
    const response = await API.post(
        `/projects/${projectId}/refine-tests`,
        {
            filePath
        },
        {
            timeout: 600000
        }
    );

    return response.data;
};

export default API;
