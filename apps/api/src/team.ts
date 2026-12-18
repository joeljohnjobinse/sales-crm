import { Body, Controller, Get, Headers, NotFoundException, Param, Patch, Post, UseGuards } from "@nestjs/common";
import { acceptInvitationInput, invitationInput, memberPatch, teamInput } from "@sales-crm/validation";
import { z } from "zod";
import { AuthGuard, Current, parse, Session, unwrap } from "./auth";

const uuid = z.string().uuid();
const snake = (o: object) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase()), v]));
const sent = (parsed: object, body: unknown) => Object.fromEntries(Object.entries(parsed).filter(([k]) => k in (body as object)));

@Controller("members") @UseGuards(AuthGuard)
export class MembersController {
  @Get()
  async list(@Current() s: Session, @Headers("x-organisation-id") org: string) {
    return unwrap(await s.db.from("organisation_members").select("user_id, role, active, team_id, profiles(full_name, email)").eq("organisation_id", parse(uuid, org)));
  }

  /** Admin only (enforced by row-level security). Role, active status and group. */
  @Patch(":userId")
  async edit(@Current() s: Session, @Headers("x-organisation-id") org: string, @Param("userId") userId: string, @Body() body: unknown) {
    const changes = snake(sent(parse(memberPatch, body), body));
    const row = unwrap(await s.db.from("organisation_members").update(changes).eq("organisation_id", parse(uuid, org)).eq("user_id", parse(uuid, userId)).select().maybeSingle());
    if (!row) throw new NotFoundException();
    return row;
  }
}

@Controller("teams") @UseGuards(AuthGuard)
export class TeamsController {
  @Get()
  async list(@Current() s: Session, @Headers("x-organisation-id") org: string) {
    return unwrap(await s.db.from("teams").select("*").eq("organisation_id", parse(uuid, org)).order("name"));
  }

  @Post()
  async add(@Current() s: Session, @Headers("x-organisation-id") org: string, @Body() body: unknown) {
    const row = { ...snake(parse(teamInput, body)), organisation_id: parse(uuid, org) };
    return unwrap(await s.db.from("teams").insert(row).select().single());
  }

  @Patch(":id")
  async edit(@Current() s: Session, @Headers("x-organisation-id") org: string, @Param("id") id: string, @Body() body: unknown) {
    const changes = snake(sent(parse(teamInput.partial(), body), body));
    const row = unwrap(await s.db.from("teams").update(changes).eq("organisation_id", parse(uuid, org)).eq("id", parse(uuid, id)).select().maybeSingle());
    if (!row) throw new NotFoundException();
    return row;
  }
}

@Controller("invitations") @UseGuards(AuthGuard)
export class InvitationsController {
  @Get()
  async list(@Current() s: Session, @Headers("x-organisation-id") org: string) {
    return unwrap(await s.db.from("invitations").select("*").eq("organisation_id", parse(uuid, org)).order("expires_at", { ascending: false }));
  }

  /** Returns the one-time token. Until email sending exists, the admin shares it by hand. */
  @Post()
  async invite(@Current() s: Session, @Headers("x-organisation-id") org: string, @Body() body: unknown) {
    const { email, role } = parse(invitationInput, body);
    return { token: unwrap(await s.db.rpc("create_invitation", { org: parse(uuid, org), p_email: email, p_role: role })) };
  }

  @Post("accept")
  async accept(@Current() s: Session, @Body() body: unknown) {
    const { token } = parse(acceptInvitationInput, body);
    return { organisationId: unwrap(await s.db.rpc("accept_invitation", { token })) };
  }

  @Post(":id/revoke")
  async revoke(@Current() s: Session, @Param("id") id: string) {
    unwrap(await s.db.rpc("revoke_invitation", { invitation: parse(uuid, id) }));
    return { revoked: true };
  }
}
