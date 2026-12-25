
import {
    FiFolder,
    FiUploadCloud,
    FiActivity,
    FiArrowRight
} from "react-icons/fi";

function Dashboard({
    projects = [],
    loading,
    onNavigate,
    onOpenProject
}) {
    const importedProjects = projects.filter(
        (project) => project.sourceType === "uploaded"
    );

    const activeProjects = projects.filter(
        (project) => project.status === "active"
    );

    const stats = [
        {
            title: "Total Projects",
            value: projects.length,
            icon: <FiFolder />,
            color: "text-violet-400",
            background: "bg-violet-500/10"
        },
        {
            title: "Imported Projects",
            value: importedProjects.length,
            icon: <FiUploadCloud />,
            color: "text-blue-400",
            background: "bg-blue-500/10"
        },
        {
            title: "Active Projects",
            value: activeProjects.length,
            icon: <FiActivity />,
            color: "text-emerald-400",
            background: "bg-emerald-500/10"
        }
    ];

    return (
        <div className="space-y-8 text-[#F8FAFC]">

            {/* Welcome */}
            <section>
                <h2 className="text-3xl font-bold">
                    Welcome to JavTes
                </h2>

                <p className="text-[#39424d] mt-2">
                    Manage your Java projects and generate
                    AI-assisted unit tests from one workspace.
                </p>
            </section>

            {/* Statistics */}
            <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-5">
                {stats.map((stat) => (
                    <div
                        key={stat.title}
                        className="bg-[#252B36] border border-white/10 rounded-xl p-6"
                    >
                        <div className="flex justify-between items-center">
                            <p className="text-[#CBD5E1]">
                                {stat.title}
                            </p>

                            <div className={`p-3 rounded-lg ${stat.background} ${stat.color}`}>
                                <span className="text-xl">
                                    {stat.icon}
                                </span>
                            </div>
                        </div>

                        <h3 className="text-3xl font-bold mt-5">
                            {loading ? "..." : stat.value}
                        </h3>
                    </div>
                ))}
            </section>

            {/* Quick Actions */}
            <section>
                <h3 className="text-xl font-bold mb-4">
                    Quick Actions
                </h3>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">

                    <button
                        onClick={() => onNavigate("projects")}
                        className="text-left bg-[#252B36] border border-white/10 hover:border-violet-500/60 rounded-xl p-6 transition"
                    >
                        <FiFolder className="text-3xl text-violet-400 mb-4" />

                        <h4 className="font-bold text-lg">
                            Manage Projects
                        </h4>

                        <p className="text-[#CBD5E1] text-sm mt-2">
                            Create new Java projects or import
                            existing Maven projects.
                        </p>

                        <span className="text-violet-400 text-sm mt-4 inline-flex items-center gap-2">
                            View Projects <FiArrowRight />
                        </span>
                    </button>

                    <button
                        onClick={() => onNavigate("testing")}
                        className="text-left bg-[#252B36] border border-white/10 hover:border-violet-500/60 rounded-xl p-6 transition"
                    >
                        <FiActivity className="text-3xl text-emerald-400 mb-4" />

                        <h4 className="font-bold text-lg">
                            Testing Workspace
                        </h4>

                        <p className="text-[#CBD5E1] text-sm mt-2">
                            Access your Java testing workflow
                            and review generated test results.
                        </p>

                        <span className="text-violet-400 text-sm mt-4 inline-flex items-center gap-2">
                            Explore Testing <FiArrowRight />
                        </span>
                    </button>

                </div>
            </section>

            {/* Recent Projects */}
            <section className="bg-[#252B36] border border-white/10 rounded-xl p-6">

                <div className="flex flex-wrap justify-between items-center gap-3 mb-5">
                    <div>
                        <h3 className="text-xl font-bold">
                            Recent Projects
                        </h3>

                        <p className="text-sm text-[#94A3B8] mt-1">
                            Your recently available Java projects.
                        </p>
                    </div>

                    <button
                        onClick={() => onNavigate("projects")}
                        className="btn btn-primary btn-sm"
                    >
                        View All Projects
                    </button>
                </div>

                {loading ? (
                    <p className="text-[#CBD5E1] py-6">
                        Loading projects...
                    </p>
                ) : projects.length === 0 ? (
                    <div className="text-center py-10">
                        <FiFolder className="text-4xl text-[#64748B] mx-auto mb-3" />

                        <p className="text-[#CBD5E1]">
                            No projects available yet.
                        </p>

                        <button
                            onClick={() => onNavigate("projects")}
                            className="btn btn-primary btn-sm mt-5"
                        >
                            Create Your First Project
                        </button>
                    </div>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="table text-[#F8FAFC]">
                            <thead>
                                <tr className="text-[#94A3B8] border-b border-white/10">
                                    <th>Project Name</th>
                                    <th>Language</th>
                                    <th>Type</th>
                                    <th>Status</th>
                                    <th>Action</th>
                                </tr>
                            </thead>

                            <tbody>
                                {projects.slice(0, 5).map((project) => (
                                    <tr
                                        key={project._id}
                                        className="border-b border-white/5 hover:bg-white/5"
                                    >
                                        <td className="font-semibold">
                                            {project.name}
                                        </td>

                                        <td>{project.language}</td>
                                        <td>{project.projectType}</td>

                                        <td>
                                            <span className="badge badge-success badge-outline">
                                                {project.status}
                                            </span>
                                        </td>

                                        <td>
                                            {project.sourceType === "uploaded" ? (
                                                <button
                                                    onClick={() => onOpenProject(project)}
                                                    className="btn btn-outline btn-xs"
                                                >
                                                    Open
                                                </button>
                                            ) : (
                                                <span className="text-xs text-[#94A3B8]">
                                                    No uploaded files
                                                </span>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </section>
        </div>
    );
}

export default Dashboard;
