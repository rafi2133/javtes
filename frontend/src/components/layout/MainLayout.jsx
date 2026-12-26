
import Sidebar from "./Sidebar";
import Navbar from "./Navbar";

function MainLayout({ title, subtitle, children }) {
    return (
        <div className="flex min-h-screen bg-[#1D232A] text-[#F8FAFC]">

            <Sidebar />

            <div className="flex-1 min-w-0 flex flex-col">

                <Navbar
                    title={title}
                    subtitle={subtitle}
                />

                <main className="flex-1 p-5 md:p-8">
                    {children}
                </main>

            </div>

        </div>
    );
}

export default MainLayout;
