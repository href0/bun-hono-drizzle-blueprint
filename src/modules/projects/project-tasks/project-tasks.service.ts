import { projectTasksRepository, ProjectTasksRepository } from './project-tasks.repository';
import { NotFoundError } from '../../../core/errors';
import type {
  CreateProjectTaskDto,
  ProjectTaskListQueryDto,
  UpdateProjectTaskDto,
} from './project-tasks.dto';
import { projectTaskNotFoundMessage } from './project-tasks.messages';
import type { ProjectTask } from '../../../database/schema';
// files:start
import { assertExportable, spreadsheetDownload, type SpreadsheetColumn } from '../../../core/files';
import type { Download } from '../../../core/response';
import type { ProjectTaskExportQueryDto } from './project-tasks.dto';

const EXPORT_COLUMNS: readonly SpreadsheetColumn<ProjectTask>[] = [
  { header: 'ID', kind: 'text', value: (task) => task.id, width: 38 },
  { header: 'Name', kind: 'text', value: (task) => task.name, width: 40 },
  { header: 'Created at', kind: 'instant', value: (task) => task.createdAt, width: 20 },
  { header: 'Updated at', kind: 'instant', value: (task) => task.updatedAt, width: 20 },
];
// files:end

export class ProjectTasksService {
  constructor(private readonly repository: ProjectTasksRepository = projectTasksRepository) {}

  async createProjectTask(projectId: string, dto: CreateProjectTaskDto): Promise<ProjectTask> {
    return this.repository.createForParent(projectId, { ...dto });
  }

  async listProjectTasks(
    projectId: string,
    query: ProjectTaskListQueryDto,
  ): Promise<{ records: ProjectTask[]; total: number }> {
    const { rows, total } = await this.repository.findProjectTaskList(projectId, query);
    return { records: rows, total };
  }

  // files:start
  /**
   * The project's tasks under the filters of its list, as Excel or CSV. Counted first: too many is
   * a 400 before anything is sent, and so is a project that is not the caller's (404).
   */
  async exportProjectTasks(projectId: string, query: ProjectTaskExportQueryDto): Promise<Download> {
    assertExportable(await this.repository.countProjectTaskExport(projectId, query));
    return spreadsheetDownload({
      format: query.format,
      name: 'project-tasks',
      columns: EXPORT_COLUMNS,
      timeZone: query.timezone,
      page: (cursor) => this.repository.findProjectTaskExportPage(projectId, query, cursor),
    });
  }
  // files:end

  async getProjectTaskById(id: string): Promise<ProjectTask> {
    const record = await this.repository.findById(id);
    if (!record) throw new NotFoundError(projectTaskNotFoundMessage(id));
    return record;
  }

  async updateProjectTask(id: string, dto: UpdateProjectTaskDto): Promise<ProjectTask> {
    const updated = await this.repository.updateById(id, dto);
    if (!updated) throw new NotFoundError(projectTaskNotFoundMessage(id));
    return updated;
  }

  async deleteProjectTask(id: string): Promise<void> {
    const deleted = await this.repository.softDeleteById(id);
    if (!deleted) throw new NotFoundError(projectTaskNotFoundMessage(id));
  }

  async restoreProjectTask(id: string): Promise<ProjectTask> {
    const restored = await this.repository.restoreById(id);
    if (!restored) throw new NotFoundError(projectTaskNotFoundMessage(id));
    return restored;
  }
}

export const projectTasksService = new ProjectTasksService();
