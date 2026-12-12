import { and, count, eq, gte, isNull, lt, or, sql } from "drizzle-orm";
import db from "../../database";
import {
  activityTable,
  columnTable,
  projectTable,
  taskTable,
} from "../../database/schema";
import { projectAccessCondition } from "../../project-access/project-access-condition";
import {
  assignedStatusColumn,
  assignedTaskFields,
  taskIsDone,
} from "../assigned/assigned-task-fields";
import { attachTaskLabels } from "../assigned/attach-task-labels";
import { ASSIGNED_TASKS_LIMIT } from "./get-assigned-tasks";

// Tasks store no completion time. Every status change logs an activity, and a
// done task's latest one is the move that finished it. Archiving is skipped so
// an archived task keeps the date it was finished. Tasks created or imported
// straight into a final column never logged one.
const completedAt = sql<Date>`coalesce((
  select max(${activityTable.createdAt}) from ${activityTable}
  where ${activityTable.taskId} = ${taskTable.id}
    and ${activityTable.type} = 'status_changed'
    and ${activityTable.eventData} ->> 'newStatus' is distinct from 'archived'
), ${taskTable.createdAt})`;

// Archiving drops the task's column, so only the move that archived it records
// whether it was done.
const archivedFromDone = sql<boolean>`${taskTable.status} = 'archived' and exists (
  select 1 from ${columnTable}
  where ${columnTable.projectId} = ${taskTable.projectId}
    and ${columnTable.isFinal} = true
    and ${columnTable.slug} = (
      select ${activityTable.eventData} ->> 'oldStatus' from ${activityTable}
      where ${activityTable.taskId} = ${taskTable.id}
        and ${activityTable.type} = 'status_changed'
        and ${activityTable.eventData} ->> 'newStatus' = 'archived'
      order by ${activityTable.createdAt} desc
      limit 1
    )
)`;

async function getCompletedTasks(
  workspaceId: string,
  userId: string,
  from: Date,
  to: Date,
) {
  const doneAndMine = and(
    eq(projectTable.workspaceId, workspaceId),
    isNull(projectTable.archivedAt),
    eq(taskTable.userId, userId),
    or(taskIsDone, archivedFromDone),
    gte(completedAt, from),
    lt(completedAt, to),
    projectAccessCondition(userId, projectTable.id),
  );

  const [tasks, [totals]] = await Promise.all([
    db
      .select(assignedTaskFields)
      .from(taskTable)
      .innerJoin(projectTable, eq(taskTable.projectId, projectTable.id))
      .leftJoinLateral(assignedStatusColumn, sql`true`)
      .where(doneAndMine)
      .orderBy(sql`${completedAt} desc`, sql`${taskTable.id} asc`)
      .limit(ASSIGNED_TASKS_LIMIT),
    db
      .select({ total: count() })
      .from(taskTable)
      .innerJoin(projectTable, eq(taskTable.projectId, projectTable.id))
      .where(doneAndMine),
  ]);

  return {
    tasks: await attachTaskLabels(tasks),
    total: Number(totals?.total ?? 0),
  };
}

export default getCompletedTasks;
