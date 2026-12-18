import { Body, ConflictException, Controller, Get, Headers, NotFoundException, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { companyInput, contactFields, contactInput } from "@sales-crm/validation";
import { z } from "zod";
import { AuthGuard, Current, parse, Session, unwrap } from "./auth";

const uuid = z.string().uuid();
const page = z.coerce.number().int().min(1).default(1);
const range = (p: number) => [(p - 1) * 50, p * 50 - 1] as const;
const snake = (o: object) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase()), v]));

@Controller() @UseGuards(AuthGuard)
export class MeController {
  @Get("me")
  async me(@Current() s: Session) {
    const rows = unwrap(await s.db.from("organisation_members").select("organisation_id, role, organisations(name)").eq("user_id", s.userId).eq("active", true));
    return { userId: s.userId, memberships: rows };
  }

  @Post("organisations")
  async create(@Current() s: Session, @Body() body: unknown) {
    const { name } = parse(z.object({ name: z.string().trim().min(1).max(200) }).strict(), body);
    return { id: unwrap(await s.db.rpc("create_organisation", { org_name: name })) };
  }
}

@Controller("companies") @UseGuards(AuthGuard)
export class CompaniesController {
  @Get()
  async list(@Current() s: Session, @Headers("x-organisation-id") org: string, @Query("page") p?: string, @Query("q") q?: string) {
    let query = s.db.from("companies").select("*").eq("organisation_id", parse(uuid, org)).order("name").range(...range(parse(page, p)));
    if (q) query = query.ilike("name", `%${String(q).replace(/[\\%_]/g, "\\$&")}%`);
    return unwrap(await query);
  }

  @Post()
  async add(@Current() s: Session, @Headers("x-organisation-id") org: string, @Body() body: unknown) {
    const row = { ...snake(parse(companyInput, body)), organisation_id: parse(uuid, org), owner_id: s.userId };
    return unwrap(await s.db.from("companies").insert(row).select().single());
  }

  @Patch(":id")
  async edit(@Current() s: Session, @Headers("x-organisation-id") org: string, @Param("id") id: string, @Body() body: unknown) {
    const changes = snake(parse(companyInput.partial(), body));
    const row = unwrap(await s.db.from("companies").update(changes).eq("organisation_id", parse(uuid, org)).eq("id", parse(uuid, id)).select().maybeSingle());
    if (!row) throw new NotFoundException();
    return row;
  }
}

@Controller("contacts") @UseGuards(AuthGuard)
export class ContactsController {
  @Get()
  async list(@Current() s: Session, @Headers("x-organisation-id") org: string, @Query("page") p?: string) {
    return unwrap(await s.db.from("contacts").select("*").eq("organisation_id", parse(uuid, org)).order("first_name").range(...range(parse(page, p))));
  }

  @Post()
  async add(@Current() s: Session, @Headers("x-organisation-id") org: string, @Body() body: unknown, @Query("allowDuplicate") allow?: string) {
    const input = parse(contactInput, body);
    const organisation_id = parse(uuid, org);
    if (allow !== "true") {
      const found = unwrap(await s.db.rpc("find_duplicate_contacts", { org: organisation_id, p_email: input.email ?? null, p_phone: input.phone ?? null }));
      if (found?.length) throw new ConflictException({ message: "Possible duplicate contact", matches: found });
    }
    const row = { ...snake(input), organisation_id, owner_id: s.userId };
    return unwrap(await s.db.from("contacts").insert(row).select().single());
  }

  @Patch(":id")
  async edit(@Current() s: Session, @Headers("x-organisation-id") org: string, @Param("id") id: string, @Body() body: unknown) {
    const changes = snake(parse(contactFields.partial(), body));
    const row = unwrap(await s.db.from("contacts").update(changes).eq("organisation_id", parse(uuid, org)).eq("id", parse(uuid, id)).select().maybeSingle());
    if (!row) throw new NotFoundException();
    return row;
  }
}
