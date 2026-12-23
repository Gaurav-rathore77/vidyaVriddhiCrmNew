export type ConversationPermissions = {
  canManageAll: boolean;
  canAssignOthers: boolean;
  canAssignSelf: boolean;
  canUnassign: boolean;
  canChangeStatus: boolean;
};

/**
 * Maps the existing organization role model onto inbox actions.
 * owner/admin manage the whole tenant; member is a sales executive who may
 * claim an unassigned conversation and manage only their own assigned ones.
 */
export function getConversationPermissions(input: {
  role: string;
  userId: string;
  assignedUserId: string | null;
}): ConversationPermissions {
  const isAdmin = input.role === "owner" || input.role === "admin";
  const assignedToMe = input.assignedUserId === input.userId;
  const unassigned = input.assignedUserId === null;

  return {
    canManageAll: isAdmin,
    canAssignOthers: isAdmin,
    canAssignSelf: isAdmin || unassigned || assignedToMe,
    canUnassign: isAdmin || assignedToMe,
    canChangeStatus: isAdmin || assignedToMe,
  };
}
