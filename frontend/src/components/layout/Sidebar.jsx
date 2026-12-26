
import { RiJavaFill } from "react-icons/ri";

import {
    FiGrid,
    FiFolder,
    FiActivity,
    FiSettings
} from "react-icons/fi";

import { NavLink } from "react-router-dom";

function Sidebar() {
    const menuItems = [
        {
            id: "dashboard",
            path: "/dashboard",
            label: "Dashboard",
            icon: <FiGrid />
        },
        {
            id: "projects",
            path: "/projects",
            label: "Projects",
            icon: <FiFolder />
        },
        {
            id: "testing",
            path: "/testing",
            label: "Testing Results",
            icon: <FiActivity />
        },
        {
            id: "settings",
            path: "/settings",
            label: "Settings",
            icon: <FiSettings />
        }
    ];

    return (
        <aside className="w-64 min-h-screen shrink-0 bg-[#18182B] text-white flex flex-col">

            {/* Logo */}
            <div className="px-6 py-6 border-b border-white/10">
                <div className="flex items-center gap-3">

                    <RiJavaFill className="text-3xl text-orange-400" />

                    <div>
                        <h1 className="text-2xl font-bold text-violet-300">
                            JavTes
                        </h1>

                        <p className="text-xs text-gray-400">
                            AI Testing Platform
                        </p>
                    </div>

                </div>
            </div>

            {/* Navigation */}
            <div className="px-4 py-6 flex-1">

                <p className="text-xs uppercase tracking-wider text-gray-500 font-semibold px-3 mb-3">
                    Main Menu
                </p>

                <ul className="menu gap-2 p-0">

                    {menuItems.map((item) => (
                        <li key={item.id}>

                            <NavLink
                                to={item.path}
                                end={item.path === "/projects"}
                                className={({ isActive }) =>
                                    `flex items-center gap-3 rounded-lg transition-colors ${
                                        isActive
                                            ? "bg-violet-600 text-white hover:bg-violet-700"
                                            : "text-gray-300 hover:bg-white/10"
                                    }`
                                }
                            >
                                <span className="text-lg">
                                    {item.icon}
                                </span>

                                <span>
                                    {item.label}
                                </span>

                            </NavLink>

                        </li>
                    ))}

                </ul>
            </div>

            {/* Footer */}
            <div className="p-4 border-t border-white/10">
                <p className="text-xs text-gray-500 text-center">
                    JavTes © 2026
                </p>
            </div>

        </aside>
    );
}

export default Sidebar;
