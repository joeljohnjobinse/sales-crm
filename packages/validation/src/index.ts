import { z } from "zod";

const text = z.string().trim().min(1).max(200);
const email = z.string().trim().toLowerCase().email();
/** International format, e.g. +971501234567 */
const phone = z.string().regex(/^\+[1-9]\d{7,14}$/);

export const roleSchema = z.enum(["admin", "manager", "sales_rep"]);
export const stageSchema = z.enum(["new", "contacted", "qualified", "requirement_identified", "proposal", "negotiation", "won", "lost"]);

export const companyInput = z.object({
  name: text,
  website: z.string().url().regex(/^https?:\/\//i).optional(),
  industry: text.optional(),
  email: email.optional(),
  phone: phone.optional(),
}).strict();

export const contactFields = z.object({
  companyId: z.string().uuid().optional(),
  firstName: text.optional(),
  lastName: text.optional(),
  designation: text.optional(),
  email: email.optional(),
  phone: phone.optional(),
}).strict();

export const contactInput = contactFields.refine((c) => c.firstName || c.lastName || c.email || c.phone, "Add a name, email or phone");

export const opportunityInput = z.object({
  companyId: z.string().uuid(),
  primaryContactId: z.string().uuid().optional(),
  name: text,
  stage: stageSchema.default("new"),
  estimatedValue: z.number().nonnegative().optional(),
  currency: z.string().length(3).default("AED"),
  probability: z.number().int().min(0).max(100).optional(),
  expectedCloseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  nextAction: z.string().trim().max(500).optional(),
  description: z.string().trim().max(2000).optional(),
}).strict();

export const invitationInput = z.object({ email, role: roleSchema.default("sales_rep") }).strict();

export type CompanyInput = z.infer<typeof companyInput>;
export type ContactInput = z.infer<typeof contactInput>;
export type OpportunityInput = z.infer<typeof opportunityInput>;

const id = z.string().uuid();
const longText = z.string().trim().max(2000);

export const taskInput = z.object({
  title: text,
  assignedTo: id.optional(),
  companyId: id.optional(),
  contactId: id.optional(),
  opportunityId: id.optional(),
  priority: z.enum(["low", "normal", "high"]).default("normal"),
  dueAt: z.string().datetime({ offset: true }).optional(),
}).strict();

export const taskPatch = z.object({
  title: text.optional(),
  priority: z.enum(["low", "normal", "high"]).optional(),
  dueAt: z.string().datetime({ offset: true }).optional(),
  completed: z.boolean().optional(),
}).strict();

export const activityInput = z.object({
  type: z.enum(["call", "email", "meeting", "note", "follow_up", "other"]),
  description: longText.optional(),
  outcome: longText.optional(),
  companyId: id.optional(),
  contactId: id.optional(),
  opportunityId: id.optional(),
}).strict().refine((a) => a.companyId || a.contactId || a.opportunityId, "Link it to a company, contact or lead");

export const reviewInput = z.object({
  decision: z.enum(["approve", "reject"]),
  note: z.string().trim().max(500).optional(),
}).strict();

export const memberPatch = z.object({
  role: roleSchema.optional(),
  active: z.boolean().optional(),
  teamId: id.nullable().optional(),
}).strict();

export const teamInput = z.object({ name: text, managerId: id }).strict();
export const acceptInvitationInput = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
