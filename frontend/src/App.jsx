import { RiJavaFill } from "react-icons/ri";
import { useEffect, useState } from "react";
import {
    getProjects,
    createProject,
    importProject
} from "./services/projectService";

import "./App.css";
import ProjectExplorer from "./components/ProjectExplorer";

function App() {

    const [selectedProject, setSelectedProject] = useState(null);
    const [projects, setProjects] = useState([]);

    const [name, setName] = useState("");
    const [description, setDescription] = useState("");

    const [zipFile, setZipFile] = useState(null);
    const [importName, setImportName] = useState("");
    const [importDescription, setImportDescription] = useState("");

    const [loading, setLoading] = useState(true);
    const [submitting, setSubmitting] = useState(false);
    const [importing, setImporting] = useState(false);

    const [error, setError] = useState("");
    const [success, setSuccess] = useState("");

    // Load projects
    const loadProjects = async () => {
        try {
            setLoading(true);
            setError("");

            const data = await getProjects();
            setProjects(data.projects);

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

    // Create a project manually
    const handleSubmit = async (e) => {
        e.preventDefault();

        try {
            setSubmitting(true);
            setError("");
            setSuccess("");

            await createProject({
                name,
                description
            });

            setName("");
            setDescription("");

            setSuccess("Project created successfully!");

            await loadProjects();

        } catch (err) {
            setError(
                err.response?.data?.message ||
                "Unable to create project."
            );
        } finally {
            setSubmitting(false);
        }
    };

    // Import Maven project from ZIP
    const handleImport = async (e) => {
        e.preventDefault();

        if (!zipFile) {
            setError("Please select a ZIP file.");
            return;
        }

        const formData = new FormData();

        formData.append("projectZip", zipFile);
        formData.append("name", importName);
        formData.append("description", importDescription);

        try {
            setImporting(true);
            setError("");
            setSuccess("");

            const result = await importProject(formData);

            setSuccess(result.message);

            setZipFile(null);
            setImportName("");
            setImportDescription("");

            // Reset the file input
            e.target.reset();

            await loadProjects();

        } catch (err) {
            setError(
                err.response?.data?.message ||
                "Project import failed."
            );
        } finally {
            setImporting(false);
        }
    };

    return (
        <div className="app">

            <header className="header">


                <div className="flex items-center">
                    <p className="text-3xl"><RiJavaFill /></p>
                    <h1>  JavTes</h1>

                </div>
                <div className="aura text-[#b925cc] bg-[#152427]">
                    <div className="card  text-base-content">
                        <div className="card-body">
                            <p>AI-Assisted Java Testing Platform</p>
                        </div>
                    </div>
                </div>
            </header>

            <main className="container">

                <section className="welcome">
                    <h2>Project Dashboard</h2>
                    <p>
                        Manage your Java projects and
                        prepare them for AI-powered testing.
                    </p>
                </section>

                {/* Create project manually */}
                <section className="form-card">
                    <h3>Create New Project</h3>

                    <form onSubmit={handleSubmit}>
                        <input
                            type="text"
                            placeholder="Project name"
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            required
                        />

                        <textarea
                            placeholder="Project description"
                            value={description}
                            onChange={(e) =>
                                setDescription(e.target.value)
                            }
                        />

                        <button type="submit" disabled={submitting}>
                            {submitting
                                ? "Creating..."
                                : "Create Project"}
                        </button>
                    </form>
                </section>

                {/* Import Java project */}
                <section className="import-card">
                    <h3>Import Java Maven Project</h3>

                    <p>
                        Upload an existing Java Maven project
                        as a ZIP archive.
                    </p>

                    <form onSubmit={handleImport}>

                        <label>Project ZIP file</label>

                        <input
                            className="file-input"
                            type="file"
                            accept=".zip,application/zip"
                            onChange={(e) =>
                                setZipFile(e.target.files[0] || null)
                            }
                            required
                        />

                        <input
                            type="text"
                            placeholder="Project name"
                            value={importName}
                            onChange={(e) =>
                                setImportName(e.target.value)
                            }
                            required
                        />

                        <textarea
                            placeholder="Project description"
                            value={importDescription}
                            onChange={(e) =>
                                setImportDescription(e.target.value)
                            }
                        />

                        <button
                            className="import-button"
                            type="submit"
                            disabled={importing}
                        >
                            {importing
                                ? "Importing Project..."
                                : "Import Java Project"}
                        </button>

                    </form>

                    <small>
                        ZIP only · Maximum upload size: 20 MB
                    </small>
                </section>

                {/* Notifications */}
                {error && (
                    <p className="error">{error}</p>
                )}

                {success && (
                    <p className="success-message">{success}</p>
                )}

                {/* Project list */}
                <section className="projects-section">

                    <div className="section-heading">
                        <h3>Your Projects</h3>
                        <span>{projects.length} Projects</span>
                    </div>

                    {loading ? (
                        <p>Loading projects...</p>
                    ) : projects.length === 0 ? (
                        <p>No projects found.</p>
                    ) : (
                        <div className="project-grid">

                            {projects.map((project) => (
                                <article
                                    className="project-card"
                                    key={project._id}
                                >
                                    <h4>{project.name}</h4>

                                    <p>
                                        {project.description ||
                                            "No description provided."}
                                    </p>

                                    <div className="project-meta">
                                        <span>{project.language}</span>
                                        <span>{project.projectType}</span>
                                        <span className="status">
                                            {project.status}
                                        </span>
                                    </div>

                                    {project.sourceType === "uploaded" && (
                                        <button
                                            type="button"
                                            className="open-project-button"
                                            onClick={() => setSelectedProject(project)}
                                        >
                                            Open Project
                                        </button>
                                    )}

                                    {project.sourceType === "uploaded" && (
                                        <div className="import-info">
                                            <span>Imported project</span>
                                            <span>
                                                {project.sourceFileCount}
                                                {" "}Java files
                                            </span>
                                        </div>
                                    )}

                                </article>
                            ))}

                        </div>
                    )}

                </section>
                {selectedProject && (
                    <ProjectExplorer
                        project={selectedProject}
                        onClose={() => setSelectedProject(null)}
                    />
                )}
            </main>
        </div>
    );
}

export default App;
