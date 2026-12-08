import { Body, Controller, Param, Put, UseGuards } from "@nestjs/common";
import {
  ActivityCapacityProjectionDto,
  UserEligibilityProjectionDto,
  assertUuid,
} from "./dto/projection.dto.js";
import { InternalRequestGuard } from "./security/internal-request.guard.js";
import { RegistrationService } from "./registration.service.js";

@Controller("internal")
@UseGuards(InternalRequestGuard)
export class InternalProjectionController {
  constructor(private readonly registrations: RegistrationService) {}

  @Put("activities/:id/capacity")
  upsertActivity(
    @Param("id") activityId: string,
    @Body() input: ActivityCapacityProjectionDto,
  ) {
    assertUuid(activityId, "activityId");
    return this.registrations.upsertActivityProjection(activityId, input);
  }

  @Put("accounts/:id/eligibility")
  upsertEligibility(
    @Param("id") userId: string,
    @Body() input: UserEligibilityProjectionDto,
  ) {
    assertUuid(userId, "userId");
    return this.registrations.upsertEligibilityProjection(userId, input);
  }
}
