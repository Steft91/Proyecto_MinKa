import { Controller, Get, Param, UseGuards } from "@nestjs/common";
import { IdentityService } from "./identity.service.js";
import { InternalRequestGuard } from "./internal-request.guard.js";
@Controller("internal/users")
@UseGuards(InternalRequestGuard)
export class InternalIdentityController {
  constructor(private readonly identity: IdentityService) {}
  @Get(":id/eligibility") eligibility(@Param("id") id: string) {
    return this.identity.eligibility(id);
  }
}
