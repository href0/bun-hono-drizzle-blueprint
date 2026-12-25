import { crudPermissions } from '../../../core/security/rbac';

/** The API permissions of the project-comments module (D47): routes check `PROJECT_COMMENT_PERMISSIONS.<action>`. */
export const PROJECT_COMMENT_PERMISSIONS = crudPermissions('project-comments', 'project comments');
