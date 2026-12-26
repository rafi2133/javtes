
import { useEffect, useState } from "react";
import {
    BrowserRouter,
    Routes,
    Route,
    useNavigate,
    useLocation,
    useParams
} from "react-router-dom";

import Landing from "./pages/Landing";
import Dashboard from "./pages/Dashboard";
import Projects from "./pages/Projects";
import ProjectDetails from "./pages/ProjectDetails";
import Settings from "./pages/Settings";

import MainLayout from "./components/layout/MainLayout";

import {
    getProjects,
    createProject,
    importProject,
    getProjectById
} from "./services/projectService";

const pageTitles = {
    dashboard: {
        title: "Dashboard",
        subtitle: "Overview of your Java testing workspace."
    },
    projects: {
        title: "Projects",
        subtitle: "Create, import, and manage Java projects."
    },
    testing: {
        title: "Testing Results",
        subtitle: "Review your Java testing activity."
    },
    settings: {
        title: "Settings",
        subtitle: "JavTes application configuration."
    }
};

// Fetch an individual project directly using its ID.
function ProjectDetailsRoute({ renderLayout }) {
    const { id } = useParams();
    const navigate = useNavigate();

    const [project, setProject] = useState(null);
    const [loadingProject, setLoadingProject] = useState(true);
    const [error, setError] = useState("");

    useEffect(() => {
        let isActive = true;

        const loadProject = async () => {
            try {
                setLoadingProject(true);
                setError("");
                setProject(null);

                const data = await getProjectById(id);

                if (!data.success || !data.project) {
                    throw new Error("Project not found.");
                }

                if (isActive) {
                    setProject(data.project);
                }
            } catch (err) {
                if (isActive) {
                    setError(
                        err.response?.data?.message ||
                        err.message ||
                        "Failed to load project."
                    );
                }
            } finally {
                if (isActive) {
                    setLoadingProject(false);
                }
            }
        };

        loadProject();

        return () => {
            isActive = false;
        };
    }, [id]);

    if (loadingProject) {
        return renderLayout(
            "projects",
            <p>Loading project...</p>
        );
    }

    if (error || !project) {
        return renderLayout(
            "projects",
            <div className="alert alert-warning">
                <span>{error || "Project not found."}</span>

                <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => navigate("/projects")}
                >
                    Back to Projects
                </button>
            </div>
        );
    }

    return renderLayout(
        "projects",
        <ProjectDetails
            project={project}
            onClose={() => navigate("/projects")}
        />,
        project
    );
}

function AppContent() {
    const navigate = useNavigate();
    const location = useLocation();

    const [projects, setProjects] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [success, setSuccess] = useState("");

    // Load all projects for Dashboard and Projects pages.
    const loadProjects = async () => {
        try {
            setLoading(true);
            setError("");

            const data = await getProjects();

            setProjects(data.projects || []);
        } catch (err) {
            setError(
                err.response?.data?.message ||
                "Unable to load projects."
            );
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        loadProjects();
    }, []);

    // Navigate between application pages.
    const handleNavigate = (page) => {
        const routes = {
            landing: "/",
            dashboard: "/dashboard",
            projects: "/projects",
            testing: "/testing",
            settings: "/settings"
        };

        navigate(routes[page] || "/dashboard");

        setError("");
        setSuccess("");
    };

    // Create a new project.
    const handleCreateProject = async (projectData) => {
        try {
            setError("");
            setSuccess("");

            await createProject(projectData);

            setSuccess("Project created successfully!");

            await loadProjects();

            return true;
        } catch (err) {
            setError(
                err.response?.data?.message ||
                "Unable to create project."
            );

            return false;
        }
    };

    // Import a Maven ZIP project.
    const handleImportProject = async (formData) => {
        try {
            setError("");
            setSuccess("");

            const result = await importProject(formData);

            setSuccess(
                result.message ||
                "Project imported successfully!"
            );

            await loadProjects();

            return true;
        } catch (err) {
            setError(
                err.response?.data?.message ||
                "Project import failed."
            );

            return false;
        }
    };

    // Determine the active sidebar page.
    const currentPath = location.pathname;

    const activePage = currentPath.startsWith("/projects/")
        ? "projects"
        : currentPath.split("/")[1] || "landing";

    // Shared application layout.
    const renderLayout = (page, content, project = null) => {
        const pageInfo = pageTitles[page] || pageTitles.dashboard;

        return (
            <MainLayout
                activePage={page}
                onNavigate={handleNavigate}
                title={project ? project.name : pageInfo.title}
                subtitle={
                    project
                        ? "Explore source files and generate Java tests."
                        : pageInfo.subtitle
                }
            >
                {error && (
                    <div className="alert alert-error mb-5">
                        <span>{error}</span>

                        <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            onClick={() => setError("")}
                        >
                            Dismiss
                        </button>
                    </div>
                )}

                {success && (
                    <div className="alert alert-success mb-5">
                        <span>{success}</span>

                        <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            onClick={() => setSuccess("")}
                        >
                            Dismiss
                        </button>
                    </div>
                )}

                {content}
            </MainLayout>
        );
    };

    // Open a project using its MongoDB ID.
    const openProject = (project) => {
        const id = project._id || project.id;

        if (id) {
            navigate(`/projects/${id}`);
        }
    };

    return (
        <Routes>
            {/* Landing Page */}
            <Route
                path="/"
                element={
                    <Landing
                        onGetStarted={() => navigate("/dashboard")}
                    />
                }
            />

            {/* Dashboard */}
            <Route
                path="/dashboard"
                element={renderLayout(
                    "dashboard",
                    <Dashboard
                        projects={projects}
                        loading={loading}
                        onNavigate={handleNavigate}
                        onOpenProject={openProject}
                    />
                )}
            />

            {/* Projects */}
            <Route
                path="/projects"
                element={renderLayout(
                    "projects",
                    <Projects
                        projects={projects}
                        loading={loading}
                        onCreateProject={handleCreateProject}
                        onImportProject={handleImportProject}
                        onOpenProject={openProject}
                    />
                )}
            />

            {/* Individual Project Details */}
            <Route
                path="/projects/:id"
                element={
                    <ProjectDetailsRoute
                        renderLayout={renderLayout}
                    />
                }
            />

            {/* Testing Results */}
            <Route
                path="/testing"
                element={renderLayout(
                    "testing",
                    <div className="card bg-base-100 shadow-sm">
                        <div className="card-body">
                            <h2 className="card-title text-amber-50">
                                Testing Results
                            </h2>

                            <p className="text-amber-50">
                                Testing results and coverage reports
                                will be displayed here.
                            </p>

                            <p className="text-sm text-base-content/60">
                                Open a project to generate and execute tests.
                            </p>
                        </div>
                    </div>
                )}
            />

            {/* Settings */}
            <Route
                path="/settings"
                element={renderLayout(
                    "settings",
                    <Settings />
                )}
            />

            {/* Unknown Routes */}
            <Route
                path="*"
                element={
                    <div className="p-8">
                        Page not found.
                    </div>
                }
            />
        </Routes>
    );
}

function App() {
    return (
        <BrowserRouter>
            <AppContent />
        </BrowserRouter>
    );
}

export default App;
