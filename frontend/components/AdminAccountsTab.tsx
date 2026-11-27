"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";

import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Input,
  Label,
  Modal,
  Select,
  Spinner,
} from "@/components/ui";
import { apiRequest } from "@/lib/api";
import type { AdminUser, AdminUserList } from "@/lib/types";

type RoleFilter = "all" | "admin" | "student" | "banned";

function formatDateTime(value: string | null): string {
  if (!value) {
    return "Chưa từng";
  }
  return new Intl.DateTimeFormat("vi-VN", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(value));
}

export function AdminAccountsTab({
  currentUserId,
  onCountChange,
}: {
  currentUserId: string;
  onCountChange?: (count: number) => void;
}) {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("all");

  // --- Tạo tài khoản mới ---
  const [createOpen, setCreateOpen] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newFullName, setNewFullName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newIsAdmin, setNewIsAdmin] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // --- Chỉnh sửa tài khoản ---
  const [editingUser, setEditingUser] = useState<AdminUser | null>(null);
  const [editFullName, setEditFullName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editStudyGoal, setEditStudyGoal] = useState("");
  const [editPassword, setEditPassword] = useState("");
  const [editIsAdmin, setEditIsAdmin] = useState(false);
  const [editIsBanned, setEditIsBanned] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // --- Xóa tài khoản ---
  const [deletingUser, setDeletingUser] = useState<AdminUser | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const refresh = () => {
    setLoading(true);
    setError(null);
    setReloadKey((v) => v + 1);
  };

  useEffect(() => {
    if (!notice) {
      return;
    }
    const timer = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    let ignore = false;
    apiRequest<AdminUserList>("/admin/users")
      .then((data) => {
        if (ignore) {
          return;
        }
        setUsers(data.items);
        setError(null);
        onCountChange?.(data.total);
      })
      .catch((caught: unknown) => {
        if (ignore) {
          return;
        }
        setError(
          caught instanceof Error ? caught.message : "Không tải được danh sách tài khoản.",
        );
      })
      .finally(() => {
        if (!ignore) {
          setLoading(false);
        }
      });
    return () => {
      ignore = true;
    };
  }, [reloadKey, onCountChange]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter === "admin" && !u.is_admin) {
        return false;
      }
      if (roleFilter === "student" && u.is_admin) {
        return false;
      }
      if (roleFilter === "banned" && !u.is_banned) {
        return false;
      }
      if (!q) {
        return true;
      }
      return (
        u.email.toLowerCase().includes(q) ||
        (u.full_name ?? "").toLowerCase().includes(q) ||
        (u.phone ?? "").toLowerCase().includes(q)
      );
    });
  }, [users, search, roleFilter]);

  const statsSummary = useMemo(() => {
    const total = users.length;
    const admins = users.filter((u) => u.is_admin).length;
    const banned = users.filter((u) => u.is_banned).length;
    const activeStudents = users.filter((u) => !u.is_admin && !u.is_banned).length;
    return { total, admins, banned, activeStudents };
  }, [users]);

  const openCreateModal = () => {
    setNewEmail("");
    setNewPassword("");
    setNewFullName("");
    setNewPhone("");
    setNewIsAdmin(false);
    setCreateError(null);
    setCreateOpen(true);
  };

  const handleCreateUser = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (creating) {
      return;
    }
    const email = newEmail.trim().toLowerCase();
    if (!email) {
      setCreateError("Vui lòng nhập địa chỉ email.");
      return;
    }
    if (newPassword.length < 6) {
      setCreateError("Mật khẩu khởi tạo cần tối thiểu 6 ký tự.");
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const created = await apiRequest<AdminUser>("/admin/users", {
        method: "POST",
        body: {
          email,
          password: newPassword,
          full_name: newFullName.trim() || null,
          phone: newPhone.trim() || null,
          is_admin: newIsAdmin,
        },
      });
      setCreateOpen(false);
      setNotice(`Đã tạo tài khoản ${created.email} thành công.`);
      refresh();
    } catch (caught) {
      setCreateError(caught instanceof Error ? caught.message : "Không tạo được tài khoản.");
    } finally {
      setCreating(false);
    }
  };

  const openEditModal = (user: AdminUser) => {
    setEditingUser(user);
    setEditFullName(user.full_name ?? "");
    setEditPhone(user.phone ?? "");
    setEditStudyGoal(user.study_goal ?? "");
    setEditPassword("");
    setEditIsAdmin(user.is_admin);
    setEditIsBanned(user.is_banned);
    setEditError(null);
  };

  const handleSaveEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editingUser || savingEdit) {
      return;
    }
    if (editPassword.trim() && editPassword.trim().length < 6) {
      setEditError("Mật khẩu mới cần tối thiểu 6 ký tự.");
      return;
    }
    setSavingEdit(true);
    setEditError(null);
    try {
      const updated = await apiRequest<AdminUser>(`/admin/users/${editingUser.id}`, {
        method: "PATCH",
        body: {
          full_name: editFullName.trim(),
          phone: editPhone.trim(),
          study_goal: editStudyGoal.trim(),
          password: editPassword.trim() ? editPassword.trim() : null,
          is_admin: editIsAdmin,
          is_banned: editIsBanned,
          email_confirm: !editingUser.email_confirmed ? true : null,
        },
      });
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
      setEditingUser(null);
      setNotice(`Đã cập nhật tài khoản ${updated.email}.`);
    } catch (caught) {
      setEditError(caught instanceof Error ? caught.message : "Không cập nhật được tài khoản.");
    } finally {
      setSavingEdit(false);
    }
  };

  const handleQuickToggleBan = async (user: AdminUser) => {
    if (togglingId || user.id === currentUserId) {
      return;
    }
    setTogglingId(user.id);
    setError(null);
    try {
      const updated = await apiRequest<AdminUser>(`/admin/users/${user.id}`, {
        method: "PATCH",
        body: { is_banned: !user.is_banned },
      });
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
      setNotice(
        updated.is_banned
          ? `Đã khóa tài khoản ${updated.email}.`
          : `Đã mở khóa tài khoản ${updated.email}.`,
      );
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Không thay đổi được trạng thái khóa.",
      );
    } finally {
      setTogglingId(null);
    }
  };

  const confirmDeleteUser = async () => {
    if (!deletingUser || deletingBusy) {
      return;
    }
    setDeletingBusy(true);
    try {
      await apiRequest(`/admin/users/${deletingUser.id}`, { method: "DELETE" });
      const deletedEmail = deletingUser.email;
      setDeletingUser(null);
      setNotice(`Đã xóa vĩnh viễn tài khoản ${deletedEmail}.`);
      refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không xóa được tài khoản.");
      setDeletingUser(null);
    } finally {
      setDeletingBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {notice ? (
        <p role="status" className="rounded-lg bg-success-soft px-4 py-2.5 text-sm text-success">
          {notice}
        </p>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">
            Tổng tài khoản
          </p>
          <p className="mt-1 text-2xl font-semibold text-brand-900">{statsSummary.total}</p>
        </Card>
        <Card>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">
            Quản trị viên
          </p>
          <p className="mt-1 text-2xl font-semibold text-brand-900">{statsSummary.admins}</p>
        </Card>
        <Card>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">
            Học viên hoạt động
          </p>
          <p className="mt-1 text-2xl font-semibold text-success">
            {statsSummary.activeStudents}
          </p>
        </Card>
        <Card>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">
            Tài khoản đang khóa
          </p>
          <p className="mt-1 text-2xl font-semibold text-danger">{statsSummary.banned}</p>
        </Card>
      </div>

      <Card className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="w-full sm:max-w-xs">
            <Input
              type="search"
              placeholder="Tìm theo email, họ tên, SĐT..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <Select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value as RoleFilter)}
            className="w-full sm:w-44"
            aria-label="Lọc theo vai trò hoặc trạng thái"
          >
            <option value="all">Tất cả ({users.length})</option>
            <option value="admin">Quản trị viên ({statsSummary.admins})</option>
            <option value="student">
              Học viên ({users.length - statsSummary.admins})
            </option>
            <option value="banned">Đang bị khóa ({statsSummary.banned})</option>
          </Select>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={refresh} disabled={loading}>
            Làm mới
          </Button>
          <Button size="sm" onClick={openCreateModal}>
            + Tạo tài khoản mới
          </Button>
        </div>
      </Card>

      {error ? <ErrorState message={error} onRetry={refresh} /> : null}

      {loading ? (
        <div className="flex justify-center py-12">
          <Spinner label="Đang tải danh sách tài khoản..." />
        </div>
      ) : filteredUsers.length === 0 ? (
        <EmptyState
          title="Không tìm thấy tài khoản phù hợp"
          description="Thử thay đổi từ khóa tìm kiếm hoặc bộ lọc vai trò."
        />
      ) : (
        <Card className="overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-sm">
              <thead>
                <tr className="border-b border-line bg-surface/50 text-left text-xs uppercase tracking-wide text-muted">
                  <th className="px-4 py-3 font-medium">Tài khoản</th>
                  <th className="px-3 py-3 font-medium">Vai trò & Liên kết</th>
                  <th className="px-3 py-3 font-medium">Trạng thái</th>
                  <th className="px-3 py-3 font-medium">Hoạt động</th>
                  <th className="px-3 py-3 font-medium">Đăng nhập cuối</th>
                  <th className="px-4 py-3 text-right font-medium">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {filteredUsers.map((u) => {
                  const isSelf = u.id === currentUserId;
                  const displayName = u.full_name || "Chưa đặt tên";
                  return (
                    <tr key={u.id} className="border-b border-line last:border-0">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-700 text-xs font-semibold text-white">
                            {(u.full_name || u.email || "?").slice(0, 1).toUpperCase()}
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate font-semibold text-brand-900">
                                {displayName}
                              </span>
                              {isSelf ? <Badge tone="brand">Bạn</Badge> : null}
                            </div>
                            <p className="truncate text-xs text-muted">{u.email}</p>
                            {u.phone ? (
                              <p className="text-xs text-muted">SĐT: {u.phone}</p>
                            ) : null}
                          </div>
                        </div>
                      </td>

                      <td className="px-3 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone={u.is_admin ? "accent" : "muted"}>
                            {u.is_admin ? "Quản trị viên" : "Học viên"}
                          </Badge>
                          <Badge tone="muted">
                            {u.provider === "google" ? "Google" : "Email"}
                          </Badge>
                        </div>
                      </td>

                      <td className="px-3 py-3">
                        {u.is_banned ? (
                          <Badge tone="danger">Đã khóa</Badge>
                        ) : u.email_confirmed ? (
                          <Badge tone="success">Hoạt động</Badge>
                        ) : (
                          <Badge tone="accent">Chưa xác nhận email</Badge>
                        )}
                      </td>

                      <td className="px-3 py-3 text-xs text-muted">
                        <div>{u.session_count} phiên hỏi đáp</div>
                        <div>{u.attempt_count} lượt làm đề</div>
                      </td>

                      <td className="px-3 py-3 text-xs text-muted">
                        <div>{formatDateTime(u.last_sign_in_at)}</div>
                        {u.created_at ? (
                          <div className="text-[11px]">
                            Tạo: {formatDateTime(u.created_at)}
                          </div>
                        ) : null}
                      </td>

                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => openEditModal(u)}
                          >
                            Sửa
                          </Button>
                          {!isSelf ? (
                            <>
                              <Button
                                variant="secondary"
                                size="sm"
                                disabled={togglingId === u.id}
                                onClick={() => void handleQuickToggleBan(u)}
                              >
                                {u.is_banned ? "Mở khóa" : "Khóa"}
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setDeletingUser(u)}
                              >
                                <span className="text-danger">Xóa</span>
                              </Button>
                            </>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Modal Tạo tài khoản mới */}
      <Modal
        open={createOpen}
        title="Tạo tài khoản người dùng mới"
        onClose={() => (creating ? undefined : setCreateOpen(false))}
      >
        <form onSubmit={handleCreateUser} className="flex flex-col gap-4">
          <div>
            <Label htmlFor="create-user-email">Địa chỉ Email *</Label>
            <Input
              id="create-user-email"
              type="email"
              placeholder="hocvien@example.com"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              required
            />
          </div>

          <div>
            <Label htmlFor="create-user-password">Mật khẩu khởi tạo *</Label>
            <Input
              id="create-user-password"
              type="text"
              placeholder="Tối thiểu 6 ký tự"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="create-user-name">Họ và tên hiển thị</Label>
              <Input
                id="create-user-name"
                placeholder="Nguyễn Văn A"
                value={newFullName}
                onChange={(e) => setNewFullName(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="create-user-phone">Số điện thoại</Label>
              <Input
                id="create-user-phone"
                placeholder="0912 345 678"
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
              />
            </div>
          </div>

          <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-line bg-surface/50 px-3 py-2.5 text-sm">
            <input
              type="checkbox"
              checked={newIsAdmin}
              onChange={(e) => setNewIsAdmin(e.target.checked)}
              className="size-4 accent-[#1F4E79]"
            />
            <span>Cấp quyền Quản trị viên (Admin) cho tài khoản này</span>
          </label>

          {createError ? (
            <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
              {createError}
            </p>
          ) : null}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="secondary"
              onClick={() => setCreateOpen(false)}
              disabled={creating}
            >
              Hủy
            </Button>
            <Button type="submit" disabled={creating}>
              {creating ? "Đang tạo..." : "Tạo tài khoản"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Chỉnh sửa tài khoản */}
      <Modal
        open={editingUser !== null}
        title={`Chỉnh sửa tài khoản: ${editingUser?.email ?? ""}`}
        onClose={() => (savingEdit ? undefined : setEditingUser(null))}
      >
        {editingUser ? (
          <form onSubmit={handleSaveEdit} className="flex flex-col gap-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="edit-user-name">Họ và tên hiển thị</Label>
                <Input
                  id="edit-user-name"
                  placeholder="Nhập họ và tên..."
                  value={editFullName}
                  onChange={(e) => setEditFullName(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="edit-user-phone">Số điện thoại</Label>
                <Input
                  id="edit-user-phone"
                  placeholder="Nhập số điện thoại..."
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                />
              </div>
            </div>

            <div>
              <Label htmlFor="edit-user-goal">Mục tiêu học tập</Label>
              <Input
                id="edit-user-goal"
                placeholder="Mục tiêu luyện thi AWS SAA-C03..."
                value={editStudyGoal}
                onChange={(e) => setEditStudyGoal(e.target.value)}
              />
            </div>

            <div>
              <Label htmlFor="edit-user-password">
                Đặt mật khẩu mới{" "}
                <span className="font-normal text-muted">(để trống nếu giữ nguyên)</span>
              </Label>
              <Input
                id="edit-user-password"
                type="text"
                placeholder="Nhập mật khẩu mới tối thiểu 6 ký tự..."
                value={editPassword}
                onChange={(e) => setEditPassword(e.target.value)}
              />
            </div>

            <div className="flex flex-col gap-2 rounded-xl border border-line bg-surface/50 p-3 text-sm">
              <label className="flex cursor-pointer items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={editIsAdmin}
                  disabled={editingUser.id === currentUserId}
                  onChange={(e) => setEditIsAdmin(e.target.checked)}
                  className="size-4 accent-[#1F4E79]"
                />
                <span>
                  Quyền <strong>Quản trị viên (Admin)</strong>
                  {editingUser.id === currentUserId ? " (Tài khoản của bạn)" : ""}
                </span>
              </label>

              <label className="flex cursor-pointer items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={editIsBanned}
                  disabled={editingUser.id === currentUserId}
                  onChange={(e) => setEditIsBanned(e.target.checked)}
                  className="size-4 accent-[#1F4E79]"
                />
                <span className="text-danger">
                  Khóa tài khoản này (ngăn đăng nhập)
                </span>
              </label>
            </div>

            {editError ? (
              <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
                {editError}
              </p>
            ) : null}

            <div className="flex justify-end gap-2 pt-2">
              <Button
                variant="secondary"
                onClick={() => setEditingUser(null)}
                disabled={savingEdit}
              >
                Hủy
              </Button>
              <Button type="submit" disabled={savingEdit}>
                {savingEdit ? "Đang lưu..." : "Lưu thay đổi"}
              </Button>
            </div>
          </form>
        ) : null}
      </Modal>

      <ConfirmDialog
        open={deletingUser !== null}
        title="Xóa tài khoản người dùng?"
        description={`Tài khoản “${deletingUser?.email ?? ""}” cùng toàn bộ lịch sử trò chuyện và kết quả làm đề của người dùng này sẽ bị xóa vĩnh viễn. Thao tác này không thể hoàn tác.`}
        confirmLabel="Xóa tài khoản"
        busy={deletingBusy}
        onConfirm={() => void confirmDeleteUser()}
        onClose={() => (deletingBusy ? undefined : setDeletingUser(null))}
      />
    </div>
  );
}
