import React from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { Eye, Lock } from "lucide-react";
import { useAdminAccess } from "../context/AdminAccessContext";
import { ADMIN_SECTIONS, isFormPage, isSubAdminsPage, sectionForPath } from "../utils/adminSections";

const Notice = ({ title, text }) => (
  <div className="max-w-md mx-auto mt-16 bg-white border border-gray-200 rounded-xl p-8 text-center">
    <Lock className="w-8 h-8 mx-auto text-gray-400" />
    <h1 className="mt-4 text-lg font-semibold text-gray-900">{title}</h1>
    <p className="mt-1 text-sm text-gray-500">{text}</p>
  </div>
);

/** Opens a page only if its section was given to the logged-in admin. */
export default function AdminSectionGuard() {
  const { pathname } = useLocation();
  const { isSubAdmin, canRead, canWrite } = useAdminAccess();

  if (!isSubAdmin) return <Outlet />;

  const section = sectionForPath(pathname);

  if (isSubAdminsPage(pathname) || (section && !canRead(section))) {
    // Login always lands on the dashboard; send them to a page they do have.
    const first = ADMIN_SECTIONS.find((s) => canRead(s.key));
    if (section === "dashboard" && first) return <Navigate to={first.path} replace />;
    return first ? (
      <Notice title="No access to this page" text="Ask the main admin to turn this section on for you." />
    ) : (
      <Notice title="No sections yet" text="Your account has no sections turned on. Ask the main admin for access." />
    );
  }

  if (section && !canWrite(section)) {
    if (isFormPage(pathname)) {
      return <Notice title="Read only" text="You can view this section but not add or edit anything in it." />;
    }
    const writable = ADMIN_SECTIONS.find((s) => s.key === section)?.writable;
    return (
      <>
        {writable && (
          <p className="mb-4 inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800">
            <Eye size={14} /> Read only
          </p>
        )}
        <Outlet />
      </>
    );
  }

  return <Outlet />;
}
