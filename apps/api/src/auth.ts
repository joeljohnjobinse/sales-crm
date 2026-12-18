import { BadRequestException, CanActivate, ConflictException, createParamDecorator, ExecutionContext, ForbiddenException, Injectable, InternalServerErrorException, UnauthorizedException } from "@nestjs/common";
import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

export type Session = { db: SupabaseClient; userId: string };

/** Verifies the token, then queries AS THAT USER so row-level security applies. */
@Injectable()
export class AuthGuard implements CanActivate {
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1];
    if (!token) throw new UnauthorizedException();
    const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_PUBLISHABLE_KEY!, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await db.auth.getUser(token);
    if (error || !data.user) throw new UnauthorizedException();
    req.session = { db, userId: data.user.id } satisfies Session;
    return true;
  }
}

export const Current = createParamDecorator((_: unknown, ctx: ExecutionContext): Session =>
  ctx.switchToHttp().getRequest().session);

export function parse<S extends z.ZodTypeAny>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) throw new BadRequestException(result.error.issues);
  return result.data;
}

export function unwrap<T>({ data, error }: { data: T; error: { code?: string; message: string } | null }): T {
  if (!error) return data;
  if (error.code === "42501") throw new ForbiddenException();
  if (error.code === "23505") throw new ConflictException("Already exists");
  if (error.code === "P0001" && error.message === "admin only") throw new ForbiddenException();
  if (error.code === "P0001") throw new BadRequestException(error.message);
  if (error.code?.startsWith("23")) throw new BadRequestException("Request not allowed");
  console.error(error);
  throw new InternalServerErrorException();
}
