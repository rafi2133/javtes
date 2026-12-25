
import {
    FiSettings,
    FiCpu,
    FiCode,
    FiDatabase,
    FiCheckCircle,
    FiActivity
} from "react-icons/fi";



function Settings() {

    const configurations = [
        {
            name: "AI Runtime",
            value: "Ollama",
            description: "Local AI model execution",
            icon: <FiCpu />
        },
        {
            name: "AI Model",
            value: "qwen2.5-coder:1.5b",
            description: "Local code generation model",
            icon: <FiCode />
        },
        {
            name: "Testing Framework",
            value: "JUnit 5",
            description: "Java unit test framework",
            icon: <FiCheckCircle />
        },
        {
            name: "Build Tool",
            value: "Apache Maven",
            description: "Project building and test execution",
            icon: <FiSettings />
        },
        {
            name: "Coverage Tool",
            value: "JaCoCo",
            description: "Java code coverage analysis",
            icon: <FiActivity />
        },
        {
            name: "Database",
            value: "MongoDB Atlas",
            description: "Cloud database for project records",
            icon: <FiDatabase />
        }
    ];

    return (
        <div className="space-y-8 text-[#F8FAFC]">

            <section>
                <div className="flex items-center gap-3">
                    <FiSettings className="text-3xl text-violet-400" />

                    <h2 className="text-3xl font-bold">
                        Settings
                    </h2>
                </div>

                <p className="text-[#627183] mt-2">
                    View the technologies and configuration
                    currently used by JavTes.
                </p>
            </section>

            {/* Application Information */}
            <section className="bg-[#252B36] border border-white/10 rounded-xl p-6">

                <h3 className="text-xl font-bold mb-2">
                    Application Information
                </h3>

                <p className="text-[#94A3B8] text-sm mb-6">
                    Current JavTes development environment.
                </p>

                <div className="space-y-4">
                    <div className="flex justify-between gap-4 border-b border-white/10 pb-4">
                        <span className="text-[#CBD5E1]">
                            Application Name
                        </span>

                        <span className="font-semibold">
                            JavTes
                        </span>
                    </div>

                    <div className="flex justify-between gap-4 border-b border-white/10 pb-4">
                        <span className="text-[#CBD5E1]">
                            Platform
                        </span>

                        <span className="font-semibold">
                            AI-Assisted Java Testing
                        </span>
                    </div>

                    <div className="flex justify-between gap-4">
                        <span className="text-[#CBD5E1]">
                            Application Version
                        </span>

                        <span className="font-semibold">
                            Development
                        </span>
                    </div>
                </div>
            </section>

            {/* Technology Configuration */}
            <section>
                <h3 className="text-xl font-bold mb-5">
                    Technology Configuration
                </h3>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">

                    {configurations.map((item) => (
                        <div
                            key={item.name}
                            className="bg-[#252B36] border border-white/10 rounded-xl p-6"
                        >
                            <div className="flex items-center gap-3 mb-4">
                                <div className="p-3 rounded-lg bg-violet-500/10 text-violet-400">
                                    <span className="text-xl">
                                        {item.icon}
                                    </span>
                                </div>

                                <div>
                                    <h4 className="font-bold">
                                        {item.name}
                                    </h4>

                                    <p className="text-xs text-[#94A3B8]">
                                        {item.description}
                                    </p>
                                </div>
                            </div>

                            <p className="text-lg font-semibold text-violet-300">
                                {item.value}
                            </p>
                        </div>
                    ))}

                </div>
            </section>

            <div className="alert border border-emerald-500/20 bg-emerald-500/10 text-[#D1FAE5]">
                <FiCheckCircle className="text-xl" />

                <span>
                    JavTes configuration information is displayed.
                    These settings are currently read-only.
                </span>
            </div>

        </div>
    );
}

export default Settings;
