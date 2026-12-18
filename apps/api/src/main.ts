import "reflect-metadata";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { InvitationsController, MembersController, TeamsController } from "./team";
import { ActivitiesController, ApprovalsController, OpportunitiesController, TasksController } from "./leads";
import { CompaniesController, ContactsController, MeController } from "./routes";

@Module({ controllers: [MeController, CompaniesController, ContactsController, OpportunitiesController, ActivitiesController, TasksController, ApprovalsController, MembersController, TeamsController, InvitationsController] })
class AppModule {}

async function main() {
  for (const key of ["SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY"]) {
    if (!process.env[key]) throw new Error(`Missing ${key}`);
  }
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix("api/v1");
  await app.listen(process.env.PORT ?? 3001);
}
main();
