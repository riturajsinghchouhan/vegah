import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { ACCESS_DENIED_EVENT } from "../../../services/adminApi";
import { adminService } from "../services/adminService";
import { sectionForPath } from "../utils/adminSections";

const AdminAccessContext = createContext(null);

/**
 * Who is logged in to the admin panel and which sections they may open.
 * ADMIN and SUPER_ADMIN have everything; a SUB_ADMIN has what they were given.
 *
 * This only decides what is shown. The server checks every call on its own.
 */
export function AdminAccessProvider({ children }) {
  const location = useLocation();
  const [profile, setProfile] = useState(null);
  const [status, setStatus] = useState("loading"); // loading | ready | error | signedOut
  const latest = useRef(0);

  const refresh = useCallback(async () => {
    const call = ++latest.current;
    try {
      const data = await adminService.getProfile();
      if (call !== latest.current) return;
      // Same answer, same object: pages do not re-render on every navigation.
      setProfile((prev) => (JSON.stringify(prev) === JSON.stringify(data) ? prev : data));
      setStatus("ready");
    } catch (err) {
      if (call !== latest.current) return;
      if (err?.response?.status === 401) setStatus("signedOut");
      // A blip while they are working keeps what was already known.
      else setStatus((prev) => (prev === "ready" ? prev : "error"));
    }
  }, []);

  // Access can be changed while they are logged in, so it is read again on
  // every page change, when they come back to the tab, and when a call is refused.
  useEffect(() => {
    refresh();
  }, [refresh, location.pathname]);

  useEffect(() => {
    window.addEventListener("focus", refresh);
    window.addEventListener(ACCESS_DENIED_EVENT, refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener(ACCESS_DENIED_EVENT, refresh);
    };
  }, [refresh]);

  const value = useMemo(() => {
    const isSubAdmin = profile?.role === "SUB_ADMIN";
    const levelOf = (section) => (isSubAdmin ? profile.permissions?.[section] : "write");
    return {
      profile,
      isSubAdmin,
      canRead: (section) => Boolean(levelOf(section)),
      canWrite: (section) => levelOf(section) === "write",
    };
  }, [profile]);

  if (status === "signedOut") {
    return <Navigate to="/admin/login" replace state={{ from: location.pathname }} />;
  }
  if (status !== "ready") {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-gray-50 text-sm text-gray-500">
        {status === "loading" ? (
          "Loading..."
        ) : (
          <>
            <p>Could not reach the server.</p>
            <button
              type="button"
              onClick={() => {
                setStatus("loading");
                refresh();
              }}
              className="px-4 py-2 bg-blue-600 text-white rounded-lg font-medium"
            >
              Try again
            </button>
          </>
        )}
      </div>
    );
  }
  return <AdminAccessContext.Provider value={value}>{children}</AdminAccessContext.Provider>;
}

export const useAdminAccess = () => useContext(AdminAccessContext);

/** Whether changes may be made on the page that is open. */
export const useCanWrite = () => {
  const { canWrite } = useAdminAccess();
  const section = sectionForPath(useLocation().pathname);
  return section ? canWrite(section) : true;
};

/** Shows its children only to someone who may make changes on this page. */
export const WriteOnly = ({ children }) => (useCanWrite() ? children : null);
