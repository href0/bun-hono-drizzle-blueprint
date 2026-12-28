import { definePermissions } from '../../../core/security/rbac';

/** No update: another file is another attachment. */
export const PROJECT_ATTACHMENT_PERMISSIONS = definePermissions('project-attachments', {
  read: 'Read project attachments',
  create: 'Attach files to projects',
  delete: 'Delete project attachments',
  restore: 'Restore project attachments',
});
