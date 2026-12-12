import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

type CompletedTasksResponse = {
  tasks: Array<{ id: string; statusName: string | null }>;
  total: number;
};

const from = "2030-03-10T00:00:00.000Z";
const to = "2030-03-11T00:00:00.000Z";

describe("API integration: completed tasks", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("lists the caller's tasks completed within the window, newest first", async () => {
    const member = await createWorkspaceMember();
    const { project, columns } = await createProjectFixture({
      workspaceId: member.workspace.id,
    });

    const base = {
      projectId: project.id,
      priority: "medium",
      position: 1,
      userId: member.user.id,
      createdAt: new Date("2030-03-01T09:00:00.000Z"),
    };
    const done = {
      ...base,
      status: "done",
      columnId: columns.done.id,
    };
    const [early, late, outside, reopened, createdDone] = await db
      .insert(schema.taskTable)
      .values([
        { ...done, title: "Finished early", number: 1 },
        { ...done, title: "Finished late", number: 2 },
        { ...done, title: "Finished the day before", number: 3 },
        {
          ...base,
          title: "Reopened",
          status: "to-do",
          columnId: columns.todo.id,
          number: 4,
        },
        {
          ...done,
          title: "Created as done",
          number: 5,
          createdAt: new Date("2030-03-10T12:00:00.000Z"),
        },
      ])
      .returning();

    const statusChange = (taskId: string, at: string) => ({
      taskId,
      type: "status_changed",
      userId: member.user.id,
      createdAt: new Date(at),
    });
    await db.insert(schema.activityTable).values([
      statusChange(early.id, "2030-03-10T08:00:00.000Z"),
      // An older change must not hide the latest one.
      statusChange(late.id, "2030-03-09T08:00:00.000Z"),
      statusChange(late.id, "2030-03-10T20:00:00.000Z"),
      statusChange(outside.id, "2030-03-09T23:59:59.000Z"),
      statusChange(reopened.id, "2030-03-10T10:00:00.000Z"),
    ]);

    mockAuthenticatedSession(member.user);
    const { app } = createApp();
    const response = await app.request(
      `/api/task/completed?workspaceId=${member.workspace.id}&from=${from}&to=${to}`,
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as CompletedTasksResponse;
    expect(body.total).toBe(3);
    expect(body.tasks.map((task) => task.id)).toEqual([
      late.id,
      createdDone.id,
      early.id,
    ]);
    expect(body.tasks[0]?.statusName).toBe(columns.done.name);
  });

  it("keeps tasks archived from a final column, dated when they were done", async () => {
    const member = await createWorkspaceMember();
    const { project, columns } = await createProjectFixture({
      workspaceId: member.workspace.id,
    });

    const archived = {
      projectId: project.id,
      priority: "medium",
      position: 1,
      userId: member.user.id,
      status: "archived",
      columnId: null,
      createdAt: new Date("2030-03-01T09:00:00.000Z"),
    };
    const [doneThenArchived, openThenArchived] = await db
      .insert(schema.taskTable)
      .values([
        { ...archived, title: "Done, then archived", number: 1 },
        { ...archived, title: "Archived without finishing", number: 2 },
      ])
      .returning();

    const statusChange = (
      taskId: string,
      oldStatus: string,
      newStatus: string,
      at: string,
    ) => ({
      taskId,
      type: "status_changed",
      userId: member.user.id,
      eventData: { oldStatus, newStatus },
      createdAt: new Date(at),
    });
    await db.insert(schema.activityTable).values([
      statusChange(
        doneThenArchived.id,
        "to-do",
        columns.done.slug,
        "2030-03-10T09:00:00.000Z",
      ),
      // Archived after the window; the task still counts on the day it was done.
      statusChange(
        doneThenArchived.id,
        columns.done.slug,
        "archived",
        "2030-03-12T09:00:00.000Z",
      ),
      statusChange(
        openThenArchived.id,
        "to-do",
        "archived",
        "2030-03-10T10:00:00.000Z",
      ),
    ]);

    mockAuthenticatedSession(member.user);
    const { app } = createApp();
    const response = await app.request(
      `/api/task/completed?workspaceId=${member.workspace.id}&from=${from}&to=${to}`,
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as CompletedTasksResponse;
    expect(body.total).toBe(1);
    expect(body.tasks.map((task) => task.id)).toEqual([doneThenArchived.id]);
  });

  it("keeps a task finished and archived through the API", async () => {
    const member = await createWorkspaceMember();
    const { project, columns } = await createProjectFixture({
      workspaceId: member.workspace.id,
    });
    const [task] = await db
      .insert(schema.taskTable)
      .values({
        projectId: project.id,
        title: "Finish, then archive",
        priority: "medium",
        position: 1,
        number: 1,
        userId: member.user.id,
        status: "to-do",
        columnId: columns.todo.id,
      })
      .returning();

    mockAuthenticatedSession(member.user);
    const { app } = createApp();
    const setStatus = (status: string) =>
      app.request(`/api/task/status/${task.id}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status }),
      });
    const statusChanges = () =>
      db.query.activityTable.findMany({
        where: (activity, { and, eq }) =>
          and(
            eq(activity.taskId, task.id),
            eq(activity.type, "status_changed"),
          ),
      });

    expect((await setStatus("done")).status).toBe(200);
    await vi.waitFor(async () => expect(await statusChanges()).toHaveLength(1));
    expect((await setStatus("archived")).status).toBe(200);
    await vi.waitFor(async () => expect(await statusChanges()).toHaveLength(2));

    const now = Date.now();
    const window = `from=${new Date(now - 3_600_000).toISOString()}&to=${new Date(now + 3_600_000).toISOString()}`;
    const response = await app.request(
      `/api/task/completed?workspaceId=${member.workspace.id}&${window}`,
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as CompletedTasksResponse;
    expect(body.tasks.map((item) => item.id)).toEqual([task.id]);
  });

  it("rejects a window that is not an ISO timestamp", async () => {
    const member = await createWorkspaceMember();
    mockAuthenticatedSession(member.user);
    const { app } = createApp();

    const response = await app.request(
      `/api/task/completed?workspaceId=${member.workspace.id}&from=yesterday&to=${to}`,
    );
    expect(response.status).toBe(400);
  });

  it("refuses a workspace the caller does not belong to", async () => {
    const member = await createWorkspaceMember();
    const outsider = await createWorkspaceMember();
    mockAuthenticatedSession(outsider.user);
    const { app } = createApp();

    const response = await app.request(
      `/api/task/completed?workspaceId=${member.workspace.id}&from=${from}&to=${to}`,
    );
    expect(response.status).toBe(404);
  });
});
