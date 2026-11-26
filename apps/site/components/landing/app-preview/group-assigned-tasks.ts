import type { AssignedTask } from "./assigned-tasks";

export type AssignedTaskGroup = {
  id: string;
  title: string;
  tasks: AssignedTask[];
};

export function groupByProject(tasks: AssignedTask[]): AssignedTaskGroup[] {
  const groups = new Map<string, AssignedTaskGroup>();
  for (const task of tasks) {
    const group = groups.get(task.projectId) ?? {
      id: task.projectId,
      title: task.projectName,
      tasks: [],
    };
    group.tasks.push(task);
    groups.set(task.projectId, group);
  }
  return [...groups.values()];
}
