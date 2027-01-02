import React, { useEffect, useState } from "react";
import { Eye, EyeOff, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import PageHeader from "@/shared/components/admin/PageHeader";
import { Button } from "@/shared/components/ui/Button";
import Modal from "@/shared/components/ui/Modal";
import Toggle from "../components/Toggle";
import { adminService } from "../services/adminService";
import { ADMIN_SECTIONS } from "../utils/adminSections";

const GROUPS = [...new Set(ADMIN_SECTIONS.map((s) => s.group))].map((title) => ({
  title,
  sections: ADMIN_SECTIONS.filter((s) => s.group === title),
}));
const ALL_READ = Object.fromEntries(ADMIN_SECTIONS.map((s) => [s.key, "read"]));

const EMPTY_FORM = { id: null, fullName: "", email: "", password: "", permissions: {} };

const inputCls =
  "w-full border border-gray-300 rounded-lg px-3 py-2.5 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none";

const errorText = (err, fallback) => {
  const body = err?.response?.data;
  return body?.error?.details?.map((d) => d.message).join(", ") || body?.message || fallback;
};

const fmtDate = (value) =>
  value ? new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "Never";

const AccessSummary = ({ permissions }) => {
  const given = ADMIN_SECTIONS.filter((s) => permissions[s.key]);
  if (!given.length) return <span className="text-sm text-red-600">No sections</span>;
  return (
    <div className="flex flex-wrap gap-1.5 max-w-xl">
      {given.map((s) => {
        const write = permissions[s.key] === "write";
        return (
          <span
            key={s.key}
            className={`px-2 py-0.5 rounded-md text-xs font-medium ${
              write ? "bg-green-50 text-green-700" : "bg-gray-100 text-gray-700"
            }`}
          >
            {s.label} · {write ? "Read + Write" : "Read"}
          </span>
        );
      })}
    </div>
  );
};

const SectionRow = ({ section, level, onChange }) => (
  <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3">
    <div className="flex items-center gap-3">
      <Toggle
        checked={Boolean(level)}
        onChange={(on) => onChange(on ? "read" : undefined)}
        label={`${section.label} access`}
      />
      <span className={`text-sm font-medium ${level ? "text-gray-900" : "text-gray-500"}`}>{section.label}</span>
    </div>
    {level &&
      (section.writable ? (
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-gray-600">
            {level === "write" ? "Read + Write" : "Read only"}
          </span>
          <Toggle
            checked={level === "write"}
            onChange={(on) => onChange(on ? "write" : "read")}
            label={`${section.label} write access`}
          />
        </div>
      ) : (
        <span className="text-xs text-gray-500">View only section</span>
      ))}
  </div>
);

export default function AdminSubAdmins() {
  const [subAdmins, setSubAdmins] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState(null);

  const [form, setForm] = useState(null);
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      setSubAdmins(await adminService.getSubAdmins());
    } catch (err) {
      setError(errorText(err, "Could not load sub admins"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const openForm = (subAdmin) => {
    setForm(subAdmin ? { ...EMPTY_FORM, ...subAdmin } : EMPTY_FORM);
    setFormError("");
    setShowPassword(false);
  };

  const setField = (key) => (e) => setForm((prev) => ({ ...prev, [key]: e.target.value }));

  const setLevel = (key, level) =>
    setForm((prev) => {
      const { [key]: _removed, ...rest } = prev.permissions;
      return { ...prev, permissions: level ? { ...rest, [key]: level } : rest };
    });

  const replace = (saved) => setSubAdmins((prev) => prev.map((s) => (s.id === saved.id ? saved : s)));

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!Object.keys(form.permissions).length) {
      setFormError("Turn on at least one section");
      return;
    }
    const { id, fullName, email, password, permissions } = form;
    const payload = { fullName, email, permissions, ...(password ? { password } : {}) };
    setSaving(true);
    setFormError("");
    try {
      if (id) {
        replace(await adminService.updateSubAdmin(id, payload));
      } else {
        const created = await adminService.createSubAdmin(payload);
        setSubAdmins((prev) => [created, ...prev]);
      }
      setForm(null);
    } catch (err) {
      setFormError(errorText(err, "Could not save sub admin"));
    } finally {
      setSaving(false);
    }
  };

  const runOn = async (id, action, fallback) => {
    setBusyId(id);
    setError("");
    try {
      await action();
    } catch (err) {
      setError(errorText(err, fallback));
    } finally {
      setBusyId(null);
    }
  };

  const handleActive = (subAdmin, isActive) =>
    runOn(
      subAdmin.id,
      async () => replace(await adminService.updateSubAdmin(subAdmin.id, { isActive })),
      "Could not update sub admin"
    );

  const handleDelete = (subAdmin) => {
    if (!window.confirm(`Delete sub admin "${subAdmin.fullName}"? They will be logged out and cannot log in again.`)) {
      return;
    }
    runOn(
      subAdmin.id,
      async () => {
        await adminService.deleteSubAdmin(subAdmin.id);
        setSubAdmins((prev) => prev.filter((s) => s.id !== subAdmin.id));
      },
      "Could not delete sub admin"
    );
  };

  return (
    <div className="space-y-6 pb-8 max-w-[1600px] mx-auto">
      <PageHeader
        title="Sub Admins"
        description="Create admin accounts and choose which sections each one can open."
        actions={
          <Button
            variant="primary"
            className="bg-blue-600 hover:bg-[#143d27] border-none text-white gap-2"
            onClick={() => openForm(null)}
          >
            <Plus size={16} /> Add Sub Admin
          </Button>
        }
      />

      {error && (
        <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</div>
      )}

      <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
        <table className="w-full text-left">
          <thead>
            <tr className="bg-gray-800 text-sm text-white">
              <th className="px-6 py-3 font-medium">Sub admin</th>
              <th className="px-6 py-3 font-medium">Access</th>
              <th className="px-6 py-3 font-medium">Last login</th>
              <th className="px-6 py-3 font-medium">Active</th>
              <th className="px-6 py-3 font-medium text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {subAdmins.map((s) => (
              <tr key={s.id}>
                <td className="px-6 py-4">
                  <p className="text-sm font-semibold text-gray-900">{s.fullName}</p>
                  <p className="text-sm text-gray-500">{s.email}</p>
                </td>
                <td className="px-6 py-4">
                  <AccessSummary permissions={s.permissions} />
                </td>
                <td className="px-6 py-4 text-sm text-gray-600 whitespace-nowrap">{fmtDate(s.lastLoginAt)}</td>
                <td className="px-6 py-4">
                  <Toggle
                    checked={s.isActive}
                    disabled={busyId === s.id}
                    onChange={(on) => handleActive(s, on)}
                    label={`${s.fullName} active`}
                  />
                </td>
                <td className="px-6 py-4">
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      title="Edit"
                      aria-label={`Edit ${s.fullName}`}
                      onClick={() => openForm(s)}
                      className="p-2 text-blue-600 hover:bg-gray-100 rounded-lg"
                    >
                      <Pencil size={16} />
                    </button>
                    <button
                      type="button"
                      title="Delete"
                      aria-label={`Delete ${s.fullName}`}
                      disabled={busyId === s.id}
                      onClick={() => handleDelete(s)}
                      className="p-2 text-red-600 hover:bg-red-50 rounded-lg disabled:opacity-50"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {!subAdmins.length && !error && (
              <tr>
                <td colSpan="5" className="px-6 py-12 text-center text-sm text-gray-500">
                  {loading ? "Loading..." : "No sub admins yet."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <Modal
        isOpen={Boolean(form)}
        onClose={() => setForm(null)}
        title={form?.id ? "Edit Sub Admin" : "Add Sub Admin"}
        size="lg"
      >
        {form && (
          <form onSubmit={handleSubmit} className="space-y-6" autoComplete="off" data-lenis-prevent>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block text-sm font-medium text-gray-700">
                Name
                <input
                  className={`${inputCls} mt-1`}
                  value={form.fullName}
                  onChange={setField("fullName")}
                  minLength={2}
                  maxLength={80}
                  required
                />
              </label>
              <label className="block text-sm font-medium text-gray-700">
                Email
                <input
                  type="email"
                  className={`${inputCls} mt-1`}
                  value={form.email}
                  onChange={setField("email")}
                  autoComplete="off"
                  required
                />
              </label>
              <div className="sm:col-span-2">
                <label htmlFor="sub-admin-password" className="block text-sm font-medium text-gray-700">
                  {form.id ? "New password (leave empty to keep the current one)" : "Password (at least 8 characters)"}
                </label>
                <div className="relative mt-1">
                  <input
                    id="sub-admin-password"
                    type={showPassword ? "text" : "password"}
                    className={`${inputCls} pr-10`}
                    value={form.password}
                    onChange={setField("password")}
                    minLength={8}
                    maxLength={72}
                    autoComplete="new-password"
                    required={!form.id}
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between gap-4">
                <h3 className="text-sm font-semibold text-gray-900">Section access</h3>
                <div className="flex gap-4 text-sm font-medium text-blue-600">
                  <button
                    type="button"
                    className="hover:underline"
                    // Sections already on keep their level.
                    onClick={() => setForm((p) => ({ ...p, permissions: { ...ALL_READ, ...p.permissions } }))}
                  >
                    Turn all on
                  </button>
                  <button
                    type="button"
                    className="hover:underline"
                    onClick={() => setForm((p) => ({ ...p, permissions: {} }))}
                  >
                    Turn all off
                  </button>
                </div>
              </div>
              {GROUPS.map((group) => (
                <div key={group.title} className="mt-4">
                  <p className="text-xs font-semibold text-gray-500">{group.title}</p>
                  <div className="divide-y divide-gray-100">
                    {group.sections.map((section) => (
                      <SectionRow
                        key={section.key}
                        section={section}
                        level={form.permissions[section.key]}
                        onChange={(level) => setLevel(section.key, level)}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {formError && (
              <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {formError}
              </div>
            )}
            <div className="sticky -bottom-4 -mx-6 px-6 py-3 bg-white border-t border-gray-100 flex justify-end gap-3">
              <Button type="button" variant="outline" onClick={() => setForm(null)} disabled={saving}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                disabled={saving}
                className="bg-blue-600 hover:bg-[#143d27] border-none text-white gap-2"
              >
                {saving && <Loader2 size={16} className="animate-spin" />}
                {form.id ? "Save changes" : "Create sub admin"}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
