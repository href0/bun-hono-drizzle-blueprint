import { definePermissions } from '../../core/security/rbac';

/** Uploading only: who may read a file follows from the record that uses it (D131). */
export const FILE_PERMISSIONS = definePermissions('files', { create: 'Upload files' });
