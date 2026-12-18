import { BadRequestException, Body, Controller, Get, Headers, NotFoundException, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { activityInput, opportunityInput, reviewInput, stageSchema, taskInput, taskPatch } from "@sales-crm/validation";
import { z } from "zod";
import { AuthGuard, Current, parse, Session, unwrap } from "./auth";

const uuid = z.string().uuid();
const page = z.coerce.number().int().min(1).default(1);
const range = (p: number) => [(p - 1) * 50, p * 50 - 1] as const;
const snake = (o: object) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase()), v]));
/** Only the fields the caller actually sent, so defaults never overwrite data. */
const sent = (parsed: object, body: unknown) => Object.fromEntries(Object.entries(parsed).filter(([k]) => k in (body as object)));

@Controller("opportunities") @UseGuards(AuthGuard)
export class OpportunitiesController {
  @Get()
  async list(@Current() s: Session, @Headers("x-organisation-id") org: string, @Query("page") p?: string, @Query("stage") stage?: string, @Query("companyId") companyId?: string) {
    let q = s.db.from("opportunities").select("*, companies(name)").eq("organisation_id", parse(uuid, org)).order("created_at", { ascending: false }).range(...range(parse(page, p)));
    if (stage) q = q.eq("stage", parse(stageSchema, stage));
    if (companyId) q = q.eq("company_id", parse(uuid, companyId));
    return unwrap(await q);
  }

  @Post()
  async add(@Current() s: Session, @Headers("x-organisation-id") org: string, @Body() body: unknown) {
    const row = { ...snake(parse(opportunityInput, body)), organisation_id: parse(uuid, org), owner_id: s.userId };
    return unwrap(await s.db.from("opportunities").insert(row).select().single());
  }

  @Patch(":id")
  async edit(@Current() s: Session, @Headers("x-organisation-id") org: string, @Param("id") id: string, @Body() body: unknown) {
    const changes = snake(sent(parse(opportunityInput.partial(), body), body));
    const row = unwrap(await s.db.from("opportunities").update(changes).eq("organisation_id", parse(uuid, org)).eq("id", parse(uuid, id)).select().maybeSingle());
    if (!row) throw new NotFoundException();
    return row;
  }
}

@Controller("activities") @UseGuards(AuthGuard)
export class ActivitiesController {
  @Get()
  async list(@Current() s: Session, @Headers("x-organisation-id") org: string, @Query() f: Record<string, string>) {
    let q = s.db.from("activities").select("*").eq("organisation_id", parse(uuid, org)).order("occurred_at", { ascending: false }).range(...range(parse(page, f.page)));
    for (const k of ["companyId", "contactId", "opportunityId"]) if (f[k]) q = q.eq(k.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase()), parse(uuid, f[k]));
    return unwrap(await q);
  }

  @Post()
  async add(@Current() s: Session, @Headers("x-organisation-id") org: string, @Body() body: unknown) {
    const row = { ...snake(parse(activityInput, body)), organisation_id: parse(uuid, org), user_id: s.userId };
    return unwrap(await s.db.from("activities").insert(row).select().single());
  }
}

@Controller("tasks") @UseGuards(AuthGuard)
export class TasksController {
  @Get()
  async list(@Current() s: Session, @Headers("x-organisation-id") org: string, @Query("page") p?: string, @Query("status") status?: string) {
    let q = s.db.from("tasks").select("*").eq("organisation_id", parse(uuid, org)).order("due_at", { nullsFirst: false }).range(...range(parse(page, p)));
    if (status === "open") q = q.is("completed_at", null);
    if (status === "overdue") q = q.is("completed_at", null).lt("due_at", new Date().toISOString());
    return unwrap(await q);
  }

  @Post()
  async add(@Current() s: Session, @Headers("x-organisation-id") org: string, @Body() body: unknown) {
    const input = parse(taskInput, body);
    const row = { ...snake(input), organisation_id: parse(uuid, org), assigned_to: input.assignedTo ?? s.userId };
    return unwrap(await s.db.from("tasks").insert(row).select().single());
  }

  @Patch(":id")
  async edit(@Current() s: Session, @Headers("x-organisation-id") org: string, @Param("id") id: string, @Body() body: unknown) {
    const { completed, ...rest } = sent(parse(taskPatch, body), body) as z.infer<typeof taskPatch>;
    const changes = { ...snake(rest), ...(completed === undefined ? {} : { completed_at: completed ? new Date().toISOString() : null }) };
    const row = unwrap(await s.db.from("tasks").update(changes).eq("organisation_id", parse(uuid, org)).eq("id", parse(uuid, id)).select().maybeSingle());
    if (!row) throw new NotFoundException();
    return row;
  }
}

const KINDS = { companies: "companies", contacts: "contacts", opportunities: "opportunities" } as const;

@Controller("approvals") @UseGuards(AuthGuard)
export class ApprovalsController {
  /** Pending entries from other people that this user is allowed to see (their group, or all for admins). */
  @Get()
  async pending(@Current() s: Session, @Headers("x-organisation-id") org: string) {
    const organisation_id = parse(uuid, org);
    const out: Record<string, unknown> = {};
    for (const kind of Object.keys(KINDS)) {
      out[kind] = unwrap(await s.db.from(kind).select("*").eq("organisation_id", organisation_id).eq("approval_status", "pending").neq("owner_id", s.userId).order("created_at").limit(50));
    }
    return out;
  }

  @Post(":kind/:id")
  async review(@Current() s: Session, @Headers("x-organisation-id") org: string, @Param("kind") kind: string, @Param("id") id: string, @Body() body: unknown) {
    if (!(kind in KINDS)) throw new BadRequestException("Unknown type");
    const { decision, note } = parse(reviewInput, body);
    const row = unwrap(await s.db.from(kind).update({ approval_status: decision === "approve" ? "approved" : "rejected", review_note: note ?? null })
      .eq("organisation_id", parse(uuid, org)).eq("id", parse(uuid, id)).eq("approval_status", "pending").select().maybeSingle());
    if (!row) throw new NotFoundException();
    return row;
  }
}
