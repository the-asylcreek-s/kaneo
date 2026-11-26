import messages from "../../../../../i18n/en-US.json";
import { AssignedTaskRow } from "./assigned-task-row";
import type { AssignedTask } from "./assigned-tasks";
import { groupByProject } from "./group-assigned-tasks";
import { PreviewPageHeader } from "./page-header";

const copy = messages.workspace;

// apps/web's My tasks: everything assigned to you, grouped by project.
export function MyTasksView({
  tasks,
  onTaskClick,
}: {
  tasks: AssignedTask[];
  onTaskClick: (task: AssignedTask) => void;
}) {
  const groups = groupByProject(tasks);

  return (
    <>
      <PreviewPageHeader title={copy.myTasks.pageTitle} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {groups.map((group) => (
          <section key={group.id}>
            <h2 className="flex h-9 items-center gap-2 border-b border-border/50 bg-muted/40 px-5 text-[13px]">
              <span className="font-semibold text-foreground">
                {group.title}
              </span>
              <span className="text-xs font-normal tabular-nums text-muted-foreground">
                {group.tasks.length}
              </span>
            </h2>
            <div className="flex flex-col px-4">
              {group.tasks.map((task) => (
                <AssignedTaskRow
                  key={task.id}
                  task={task}
                  showLabels
                  onTaskClick={onTaskClick}
                />
              ))}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}
