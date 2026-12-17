import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import { CancelRegistrationDto } from "./dto/cancel-registration.dto.js";
import { assertUuid } from "./dto/projection.dto.js";
import { InternalRequestGuard } from "./security/internal-request.guard.js";
import { RegistrationService } from "./registration.service.js";

@Controller()
@UseGuards(InternalRequestGuard)
export class RegistrationController {
  constructor(private readonly registrations: RegistrationService) {}

  @Post("activities/:activityId/registrations")
  create(
    @Headers("x-minka-user-id") userId: string,
    @Param("activityId") activityId: string,
  ) {
    assertUuid(userId, "x-minka-user-id");
    assertUuid(activityId, "activityId");
    return this.registrations.create(userId, activityId);
  }

  @Get("registrations/me")
  getMine(@Headers("x-minka-user-id") userId: string) {
    assertUuid(userId, "x-minka-user-id");
    return this.registrations.getMine(userId);
  }

  @Delete("registrations/:registrationId")
  cancel(
    @Headers("x-minka-user-id") userId: string,
    @Param("registrationId") registrationId: string,
    @Body() input?: CancelRegistrationDto,
  ) {
    assertUuid(userId, "x-minka-user-id");
    assertUuid(registrationId, "registrationId");
    return this.registrations.cancel(userId, registrationId, input);
  }
}
